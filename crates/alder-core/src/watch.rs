//! Filesystem watching, shared per worktree and only alive while someone listens.
//!
//! Design for big monorepos (1M+ files, mostly node_modules / build output):
//! - plain `notify` watcher: no up-front scan of the tree (the old
//!   debouncer-full FileIdMap cache walked every file before the first event);
//! - every raw event is filtered *in the callback* against all `.gitignore`
//!   levels, so build storms in ignored dirs cost a few hash lookups and never
//!   reach the debounce queue;
//! - our own debounce thread batches what is left (150 ms quiet, 1 s max).
//!
//! One `Arc<Watch>` per root; each subscribed window holds a clone, the hub only a
//! `Weak`, so the watcher stops when the last viewer leaves. While alive it
//! caches `git status` and the path list, invalidated by its own events.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Weak};
use std::thread;
use std::time::{Duration, Instant};

use ignore::Match;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use notify::event::ModifyKind;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::Serialize;
use tokio::sync::broadcast;

use crate::git::Change;
use crate::pathlist::PathList;
use crate::{Error, Result, paths};

/// Emit after this much quiet...
const DEBOUNCE: Duration = Duration::from_millis(150);
/// ...but never hold a batch longer than this under a continuous stream.
const MAX_BATCH_DELAY: Duration = Duration::from_secs(1);
/// Above this many paths in one batch we just say "everything changed".
const MAX_PATHS_PER_EVENT: usize = 256;
const CHANNEL_CAPACITY: usize = 64;

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum ChangeScope {
    /// Working-tree files changed.
    Files,
    /// Git metadata changed (index / HEAD / refs): commit, checkout, add, ...
    Git,
    /// Receiver fell behind; refetch everything.
    Resync,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct ChangeEvent {
    pub scope: ChangeScope,
    /// Root-relative paths; `None` means "unknown / too many".
    pub paths: Option<Vec<String>>,
}

// ---- caches ----------------------------------------------------------------

/// Above this many paths changed since the last value, compute afresh
/// instead of updating the last value for each of them.
const MAX_PATCH_PATHS: usize = 256;

/// A cached value tagged with the change generation it was computed at, so a
/// result computed while files were changing is never stored. When only some
/// paths changed, the last value is kept with them, so the next caller can
/// update it for those paths instead of starting over (a `git status` limited
/// to them takes ~15 ms where the whole one takes ~200 ms in a large repository).
struct Cached<T> {
    generation: u64,
    value: Option<Arc<T>>,
    /// The last value and the paths changed since; `None` when it must be
    /// computed afresh.
    stale: Option<(Arc<T>, BTreeSet<String>)>,
    /// While `value` and `stale` are both `None` (a full scan is in flight),
    /// record small `touch()` bursts here so `store()` can turn the finished
    /// scan into a `stale` base instead of discarding it (preventing livelock
    /// under continuous agent edits). Cleared on `invalidate()` or overflow.
    in_flight: Option<(u64, BTreeSet<String>)>,
}

impl<T> Default for Cached<T> {
    fn default() -> Self {
        Self {
            generation: 0,
            value: None,
            stale: None,
            in_flight: None,
        }
    }
}

impl<T> Cached<T> {
    /// Anything may have changed: the next caller computes afresh.
    fn invalidate(&mut self) {
        self.value = None;
        self.stale = None;
        self.in_flight = None;
        self.generation += 1;
    }

    /// `paths` changed: keep the last value to update for them, unless too
    /// many paths changed since it was computed.
    fn touch(&mut self, paths: &BTreeSet<String>) {
        let prev_gen = self.generation;
        self.generation += 1;
        let base = match (self.value.take(), self.stale.take()) {
            (Some(value), _) => Some((value, BTreeSet::new())),
            (None, stale) => stale,
        };
        if let Some((value, mut changed)) = base {
            changed.extend(paths.iter().cloned());
            self.stale = (changed.len() <= MAX_PATCH_PATHS).then_some((value, changed));
            self.in_flight = None;
        } else {
            // No cached value yet (a full scan may be running at `prev_gen` or earlier):
            // accumulate touched paths so `store(scan_gen, v)` can populate `stale`.
            match &mut self.in_flight {
                Some((_, changed)) => {
                    changed.extend(paths.iter().cloned());
                    if changed.len() > MAX_PATCH_PATHS {
                        self.in_flight = None;
                    }
                }
                None => {
                    if paths.len() <= MAX_PATCH_PATHS {
                        self.in_flight = Some((prev_gen, paths.clone()));
                    }
                }
            }
        }
    }

    fn get(&self) -> std::result::Result<Arc<T>, Stale<T>> {
        self.value.clone().ok_or_else(|| Stale {
            generation: self.generation,
            base: self
                .stale
                .as_ref()
                .map(|(value, changed)| (value.clone(), changed.iter().cloned().collect())),
        })
    }

    fn store(&mut self, generation: u64, value: Arc<T>) {
        if self.generation == generation {
            self.value = Some(value);
            self.stale = None;
            self.in_flight = None;
        } else if self.value.is_none()
            && self.stale.is_none()
            && self
                .in_flight
                .as_ref()
                .is_some_and(|(base_gen, _)| *base_gen <= generation)
            && let Some((_, changed)) = self.in_flight.take()
        {
            // Only `touch()` calls happened since this scan started (no `invalidate()` or
            // overflow): keep the finished scan as a stale base so the next caller patches
            // incrementally instead of re-running a full scan.
            self.stale = Some((value, changed));
        }
    }
}

/// What a caller needs when the cache has no current value: the generation to
/// store its result at, and the last value with the paths changed since, when
/// updating it is enough.
pub(crate) struct Stale<T> {
    pub(crate) generation: u64,
    pub(crate) base: Option<(Arc<T>, Vec<String>)>,
}

#[derive(Default)]
struct Caches {
    /// Changed by any change; computed afresh after git's own state changes.
    status: Cached<Vec<Change>>,
    /// Changed only by creates / removes / renames.
    paths: Cached<PathList>,
}

pub struct Watch {
    tx: broadcast::Sender<ChangeEvent>,
    caches: Arc<Mutex<Caches>>,
    /// Single-flight for `git status` (can take ~1 s in big repos): concurrent
    /// callers wait for the one in progress instead of each spawning git.
    pub(crate) status_flight: Mutex<()>,
    pub(crate) paths_flight: Mutex<()>,
    _watcher: RecommendedWatcher,
}

impl Watch {
    pub fn subscribe(&self) -> broadcast::Receiver<ChangeEvent> {
        self.tx.subscribe()
    }

    /// Cached status, or what [`Watch::store_status`] needs to replace it.
    pub(crate) fn cached_status(&self) -> Result<Arc<Vec<Change>>, Stale<Vec<Change>>> {
        self.caches.lock().status.get()
    }

    /// Store a status computed at `generation`; dropped if files changed meanwhile.
    pub(crate) fn store_status(&self, generation: u64, v: Arc<Vec<Change>>) {
        self.caches.lock().status.store(generation, v);
    }

    pub(crate) fn cached_paths(&self) -> Result<Arc<PathList>, Stale<PathList>> {
        self.caches.lock().paths.get()
    }

    pub(crate) fn store_paths(&self, generation: u64, v: Arc<PathList>) {
        self.caches.lock().paths.store(generation, v);
    }
}

// ---- hub -------------------------------------------------------------------

#[derive(Default)]
pub struct WatchHub {
    watches: Mutex<HashMap<PathBuf, Weak<Watch>>>,
}

impl WatchHub {
    pub fn get(&self, root: &Path) -> Option<Arc<Watch>> {
        self.watches.lock().get(root).and_then(Weak::upgrade)
    }

    /// Get the live watch for `root`, starting one if needed. The hub lock is
    /// never held while a watcher starts, so other commands never wait on it.
    /// `git_dir` is `None` for a plain folder, which has only its files to watch.
    pub fn acquire(
        &self,
        root: &Path,
        git_dir: Option<&Path>,
        common_dir: Option<&Path>,
    ) -> Result<Arc<Watch>> {
        if let Some(w) = self.get(root) {
            return Ok(w);
        }
        let fresh = Arc::new(start(root, git_dir, common_dir)?);
        let mut map = self.watches.lock();
        if let Some(w) = map.get(root).and_then(Weak::upgrade) {
            return Ok(w); // lost a race; `fresh` drops and stops its watcher
        }
        map.retain(|_, w| w.strong_count() > 0);
        map.insert(root.to_path_buf(), Arc::downgrade(&fresh));
        Ok(fresh)
    }
}

// ---- watcher ---------------------------------------------------------------

/// What survived filtering in one raw event.
struct Hit {
    rel: Option<String>,
    git: bool,
    structural: bool,
}

fn start(root: &Path, git_dir: Option<&Path>, common_dir: Option<&Path>) -> Result<Watch> {
    let started = Instant::now();
    let (tx, _) = broadcast::channel(CHANNEL_CAPACITY);
    let caches: Arc<Mutex<Caches>> = Arc::default();
    let (hits_tx, hits_rx) = mpsc::channel::<Hit>();

    // 1. raw events -> filtered hits (runs on notify's thread)
    let mut ignores = IgnoreCache::new(root, git_dir);
    let root_c = root.to_path_buf();
    let git_dir_c = git_dir.map(Path::to_path_buf);
    let common_dir_c = common_dir.map(Path::to_path_buf);
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if matches!(ev.kind, EventKind::Access(_)) {
            return;
        }
        let structural = matches!(
            ev.kind,
            EventKind::Create(_)
                | EventKind::Remove(_)
                | EventKind::Modify(ModifyKind::Name(_))
                | EventKind::Any
        );
        for p in &ev.paths {
            if let Some(inner) = git_dir_c.as_deref().and_then(|g| p.strip_prefix(g).ok()) {
                if is_git_state(inner) {
                    let _ = hits_tx.send(Hit {
                        rel: None,
                        git: true,
                        structural: false,
                    });
                }
                continue;
            }
            if let Some(inner) = common_dir_c.as_deref().and_then(|c| p.strip_prefix(c).ok()) {
                if is_common_git_state(inner) {
                    let _ = hits_tx.send(Hit {
                        rel: None,
                        git: true,
                        structural: false,
                    });
                }
                continue;
            }
            let Ok(rel) = p.strip_prefix(&root_c) else {
                continue;
            };
            if rel.as_os_str().is_empty() || paths::has_git_component(rel) {
                continue;
            }
            if rel.file_name().is_some_and(|n| n == ".gitignore") {
                ignores.clear(); // rules changed: rebuild lazily
            }
            let is_dir = p.is_dir()
                || matches!(
                    ev.kind,
                    EventKind::Remove(notify::event::RemoveKind::Folder)
                );
            if ignores.is_ignored(rel, is_dir) {
                continue;
            }
            let _ = hits_tx.send(Hit {
                rel: paths::to_rel(&root_c, p),
                git: false,
                structural,
            });
        }
    })
    .map_err(|e| Error::Io(std::io::Error::other(e)))?;

    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| Error::Io(std::io::Error::other(e)))?;
    // A linked worktree's git dir lives in the main repo's .git/worktrees/<name>,
    // while shared refs/tags/packed-refs live in common_dir (the main repo's .git).
    if let Some(git_dir) = git_dir
        && !git_dir.starts_with(root)
    {
        watcher
            .watch(git_dir, RecursiveMode::Recursive)
            .map_err(|e| Error::Io(std::io::Error::other(e)))?;
    }
    if let Some(common_dir) = common_dir
        && !common_dir.starts_with(root)
        && git_dir.is_none_or(|g| !common_dir.starts_with(g))
    {
        // Watch only shared ref metadata in common_dir, never objects/ or other worktrees' index/HEAD.
        watcher
            .watch(common_dir, RecursiveMode::NonRecursive)
            .map_err(|e| Error::Io(std::io::Error::other(e)))?;
        for sub in ["refs", "logs/refs"] {
            let dir = common_dir.join(sub);
            if dir.is_dir() {
                watcher
                    .watch(&dir, RecursiveMode::Recursive)
                    .map_err(|e| Error::Io(std::io::Error::other(e)))?;
            }
        }
    }

    // 2. hits -> debounced batches. Ends when the watcher (and its sender) drops.
    let tx_c = tx.clone();
    let caches_c = caches.clone();
    thread::Builder::new()
        .name("alder-debounce".into())
        .spawn(move || debounce_loop(hits_rx, tx_c, caches_c))
        .map_err(Error::Io)?;

    tracing::info!(root = %root.display(), ms = started.elapsed().as_millis(), "watch started");
    Ok(Watch {
        tx,
        caches,
        status_flight: Mutex::new(()),
        paths_flight: Mutex::new(()),
        _watcher: watcher,
    })
}

fn debounce_loop(
    rx: mpsc::Receiver<Hit>,
    tx: broadcast::Sender<ChangeEvent>,
    caches: Arc<Mutex<Caches>>,
) {
    // block for the first hit of a batch
    while let Ok(first) = rx.recv() {
        let batch_start = Instant::now();
        let mut files = BTreeSet::new();
        let mut overflow = false;
        let (mut git, mut structural) = (false, false);
        let mut add = |h: Hit| {
            git |= h.git;
            structural |= h.structural;
            if let Some(r) = h.rel {
                if files.len() >= MAX_PATHS_PER_EVENT {
                    overflow = true;
                } else {
                    files.insert(r);
                }
            }
        };
        add(first);
        loop {
            let left = MAX_BATCH_DELAY.saturating_sub(batch_start.elapsed());
            match rx.recv_timeout(DEBOUNCE.min(left)) {
                Ok(h) => add(h),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
            if batch_start.elapsed() >= MAX_BATCH_DELAY {
                break;
            }
        }

        {
            let mut c = caches.lock();
            // ignore rules move whole sets of files in or out of both lists;
            // attributes change the `generated` flag of any changed file
            let ignores = files.iter().any(|p| is_named(p, ".gitignore"));
            let attributes = files.iter().any(|p| is_named(p, ".gitattributes"));
            if git || overflow || ignores || attributes {
                c.status.invalidate(); // commit / add / checkout... or too much to follow
            } else {
                c.status.touch(&files);
            }
            if overflow || ignores {
                c.paths.invalidate();
            } else if structural {
                c.paths.touch(&files);
            }
        }
        if !files.is_empty() || overflow {
            let paths = (!overflow).then(|| files.into_iter().collect());
            let _ = tx.send(ChangeEvent {
                scope: ChangeScope::Files,
                paths,
            });
        }
        if git {
            let _ = tx.send(ChangeEvent {
                scope: ChangeScope::Git,
                paths: None,
            });
        }
    }
}

/// Whether the root-relative `path`'s file name is `name`.
fn is_named(path: &str, name: &str) -> bool {
    path.rsplit('/').next() == Some(name)
}

/// Paths inside a worktree's own git dir that change what `status` / HEAD report.
fn is_git_state(inner: &Path) -> bool {
    inner == Path::new("index")
        || inner == Path::new("HEAD")
        || inner.starts_with("refs")
        || inner.starts_with("logs")
        || inner == Path::new("packed-refs")
}

/// Paths inside a linked worktree's shared `common_dir` (the main repo's `.git`)
/// that affect this worktree: shared refs, reflogs under `logs/refs`, and
/// `packed-refs`. Excludes the main checkout's `index`/`HEAD`, `objects/`, and
/// sibling worktrees under `worktrees/`.
fn is_common_git_state(inner: &Path) -> bool {
    inner.starts_with("refs")
        || inner.starts_with(Path::new("logs").join("refs"))
        || inner == Path::new("packed-refs")
}

// ---- gitignore, every level ------------------------------------------------

/// Lazily loaded `.gitignore` matchers per directory, applied the way git
/// does: a path is ignored if it, or any of its parent directories, is matched
/// by the nearest `.gitignore` that has an opinion (deeper files win, `!`
/// re-includes). `info/exclude` applies at the root.
struct IgnoreCache {
    root: PathBuf,
    excludes: Vec<PathBuf>,
    per_dir: HashMap<PathBuf, Gitignore>,
}

impl IgnoreCache {
    /// `git_dir` `None`: a plain folder, ruled by its `.gitignore` files alone.
    fn new(root: &Path, git_dir: Option<&Path>) -> Self {
        let Some(git_dir) = git_dir else {
            return Self {
                root: root.to_path_buf(),
                excludes: Vec::new(),
                per_dir: HashMap::new(),
            };
        };
        let mut excludes = vec![git_dir.join("info/exclude")];
        // linked worktree: info/exclude is in the common dir (.git/worktrees/<n>/../..)
        if git_dir.parent().is_some_and(|p| p.ends_with("worktrees"))
            && let Some(common) = git_dir.parent().and_then(Path::parent)
        {
            excludes.push(common.join("info/exclude"));
        }
        Self {
            root: root.to_path_buf(),
            excludes,
            per_dir: HashMap::new(),
        }
    }

    fn clear(&mut self) {
        self.per_dir.clear();
    }

    fn matcher(&mut self, dir_rel: &Path) -> &Gitignore {
        if !self.per_dir.contains_key(dir_rel) {
            let dir = self.root.join(dir_rel);
            let mut b = GitignoreBuilder::new(&dir);
            b.add(dir.join(".gitignore"));
            if dir_rel.as_os_str().is_empty() {
                for e in &self.excludes {
                    b.add(e);
                }
            }
            let gi = b.build().unwrap_or_else(|_| Gitignore::empty());
            self.per_dir.insert(dir_rel.to_path_buf(), gi);
        }
        &self.per_dir[dir_rel]
    }

    fn is_ignored(&mut self, rel: &Path, is_dir: bool) -> bool {
        let comps: Vec<_> = rel.components().collect();
        let mut prefix = PathBuf::new();
        for (i, c) in comps.iter().enumerate() {
            prefix.push(c);
            let last = i + 1 == comps.len();
            let abs = self.root.join(&prefix);
            // nearest .gitignore with an opinion about `prefix` decides
            for depth in (0..=i).rev() {
                let dir_rel: PathBuf = comps[..depth].iter().collect();
                match self.matcher(&dir_rel).matched(&abs, !last || is_dir) {
                    Match::Ignore(_) => return true, // a parent dir ignored => all inside
                    Match::Whitelist(_) => break,
                    Match::None => {}
                }
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn nested_gitignore_levels() {
        let root = std::env::temp_dir().join(format!("alder-ign-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("apps/web/.next")).unwrap();
        fs::create_dir_all(root.join(".git/info")).unwrap();
        fs::write(root.join(".gitignore"), "node_modules\n*.log\n").unwrap();
        fs::write(root.join("apps/web/.gitignore"), ".next/\n!keep.log\n").unwrap();
        let mut ig = IgnoreCache::new(&root, Some(&root.join(".git")));
        assert!(ig.is_ignored(Path::new("node_modules/x/y.js"), false));
        assert!(ig.is_ignored(Path::new("apps/web/node_modules/a.js"), false));
        assert!(ig.is_ignored(Path::new("apps/web/.next"), true));
        assert!(ig.is_ignored(Path::new("apps/web/.next/cache/a"), false));
        assert!(ig.is_ignored(Path::new("apps/web/debug.log"), false));
        assert!(!ig.is_ignored(Path::new("apps/web/keep.log"), false));
        assert!(!ig.is_ignored(Path::new("apps/web/src/page.tsx"), false));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cached_touch_during_full_scan_populates_stale() {
        let mut cache: Cached<u32> = Cached::default();
        let stale = cache.get().err().unwrap();
        assert_eq!(stale.generation, 0);
        assert!(stale.base.is_none());

        cache.touch(&BTreeSet::from(["a.rs".to_string()]));
        cache.touch(&BTreeSet::from(["b.rs".to_string()]));
        cache.store(stale.generation, Arc::new(42));

        let next = cache.get().err().unwrap();
        assert_eq!(next.generation, 2);
        let (val, changed) = next.base.expect("finished scan should seed stale base");
        assert_eq!(*val, 42);
        assert_eq!(changed, vec!["a.rs".to_string(), "b.rs".to_string()]);
    }

    #[test]
    fn cached_invalidate_then_touch_discards_pre_invalidate_scan() {
        let mut cache: Cached<u32> = Cached::default();
        let old_scan = cache.get().err().unwrap();
        assert_eq!(old_scan.generation, 0);

        cache.invalidate();
        let new_scan = cache.get().err().unwrap();
        assert_eq!(new_scan.generation, 1);

        cache.touch(&BTreeSet::from(["c.rs".to_string()]));
        // Old scan predates invalidate() and must be discarded without clearing in_flight.
        cache.store(old_scan.generation, Arc::new(1));
        assert!(cache.get().err().unwrap().base.is_none());

        // New scan started after invalidate() and must still seed stale.
        cache.store(new_scan.generation, Arc::new(2));
        let (val, changed) = cache.get().err().unwrap().base.unwrap();
        assert_eq!(*val, 2);
        assert_eq!(changed, vec!["c.rs".to_string()]);
    }

    #[test]
    fn common_git_state_filters_out_main_checkout_and_objects() {
        assert!(is_common_git_state(Path::new("refs/heads/main")));
        assert!(is_common_git_state(Path::new("refs/tags/v1.0.0")));
        assert!(is_common_git_state(Path::new("logs/refs/heads/main")));
        assert!(is_common_git_state(Path::new("packed-refs")));

        assert!(!is_common_git_state(Path::new("index")));
        assert!(!is_common_git_state(Path::new("HEAD")));
        assert!(!is_common_git_state(Path::new("logs/HEAD")));
        assert!(!is_common_git_state(Path::new("objects/ab/123456")));
        assert!(!is_common_git_state(Path::new("worktrees/other/index")));
    }
}
