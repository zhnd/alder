//! What a file read when it was marked reviewed, so that once the agent
//! changes it again the review can show only what changed since (GitHub's
//! "changed since last view"). Kept in the app's data folder, one file per
//! reviewed file, `snapshots/<worktree>/<path>.json` with both names hashed;
//! the repository is never written to.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use alder_core::fs::FileContent;
use alder_core::git::FileDiff;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::State;

use super::Core;
use crate::error::{CommandResult, blocking};
use crate::state::write_atomic;

/// Larger files are not kept: their review falls back to the diff against HEAD.
pub(super) const MAX_BYTES: usize = 4 * 1024 * 1024;

/// Where the snapshots live, serialized by `lock` so concurrent saves and startup pruning never race.
#[derive(Clone)]
pub struct Snapshots {
    dir: PathBuf,
    lock: Arc<Mutex<()>>,
}

impl Snapshots {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            lock: Arc::new(Mutex::new(())),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Snapshot {
    /// The reviewed file's root-relative path (the file name is only its hash).
    path: String,
    /// The file's text when reviewed; `None` when it did not exist (a deleted file).
    content: Option<String>,
    /// When it was reviewed, in milliseconds since the Unix epoch.
    at: f64,
}

/// FNV-1a: short, stable names for paths of any length and character.
pub(super) fn hash(s: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in s.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x100_0000_01b3);
    }
    format!("{h:016x}")
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct PruneStats {
    pub files: usize,
    pub dirs: usize,
}

impl Snapshots {
    fn worktree_dir(&self, worktree: &str) -> PathBuf {
        self.dir.join(hash(worktree))
    }

    fn file(&self, worktree: &str, path: &str) -> PathBuf {
        self.worktree_dir(worktree)
            .join(format!("{}.json", hash(path)))
    }

    /// Remove snapshot files and directories that are no longer referenced by
    /// `changes-reviewed` (or belong to a worktree removed from disk while its
    /// parent folder still exists).
    pub fn prune(&self, reviewed_json: Option<&str>, reviewed_file_exists: bool) -> PruneStats {
        let _guard = self.lock.lock();
        let keep = match build_keep_map(reviewed_json, reviewed_file_exists) {
            Some(keep) => keep,
            None => return PruneStats::default(),
        };
        let Ok(entries) = std::fs::read_dir(&self.dir) else {
            return PruneStats::default();
        };

        let mut stats = PruneStats::default();
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(ft) = entry.file_type() else { continue };
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if ft.is_file() {
                if name.ends_with(".tmp") && std::fs::remove_file(&path).is_ok() {
                    stats.files += 1;
                }
                continue;
            }
            if !ft.is_dir() {
                continue;
            }
            let Some(allowed_files) = keep.get(&name) else {
                let count = count_files(&path);
                if std::fs::remove_dir_all(&path).is_ok() {
                    stats.dirs += 1;
                    stats.files += count;
                }
                continue;
            };
            let Ok(children) = std::fs::read_dir(&path) else {
                continue;
            };
            let mut remaining = 0usize;
            for child in children.flatten() {
                let cpath = child.path();
                let Ok(cft) = child.file_type() else {
                    remaining += 1;
                    continue;
                };
                if !cft.is_file() {
                    remaining += 1;
                    continue;
                }
                let cname = child.file_name();
                let Some(cname) = cname.to_str() else {
                    remaining += 1;
                    continue;
                };
                let drop_file = if cname.ends_with(".tmp") {
                    true
                } else if let Some(stem) = cname.strip_suffix(".json") {
                    !allowed_files.contains(stem)
                } else {
                    false
                };
                if drop_file {
                    if std::fs::remove_file(&cpath).is_ok() {
                        stats.files += 1;
                    } else {
                        remaining += 1;
                    }
                } else {
                    remaining += 1;
                }
            }
            if remaining == 0 && std::fs::remove_dir(&path).is_ok() {
                stats.dirs += 1;
            }
        }
        stats
    }
}

fn build_keep_map(
    reviewed_json: Option<&str>,
    reviewed_file_exists: bool,
) -> Option<HashMap<String, HashSet<String>>> {
    let Some(text) = reviewed_json else {
        // If the state file exists on disk but failed JSON validation, keep snapshots untouched.
        return (!reviewed_file_exists).then(HashMap::new);
    };
    let parsed: serde_json::Value = serde_json::from_str(text).ok()?;
    let by_worktree = parsed
        .get("state")
        .and_then(|s| s.get("byWorktree"))
        .and_then(|m| m.as_object())?;
    let mut keep = HashMap::new();
    for (worktree, entry) in by_worktree {
        let wt = Path::new(worktree);
        if !wt.exists() && wt.parent().is_some_and(Path::exists) {
            continue;
        }
        let mut hashes = HashSet::new();
        for field in ["paths", "stale"] {
            if let Some(arr) = entry.get(field).and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(p) = item.as_str() {
                        hashes.insert(hash(p));
                    }
                }
            }
        }
        if !hashes.is_empty() {
            keep.insert(hash(worktree), hashes);
        }
    }
    Some(keep)
}

fn count_files(dir: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .count()
}

/// The snapshot in `file` if it is `path`'s.
fn load(file: &Path, path: &str) -> Option<Snapshot> {
    let text = std::fs::read_to_string(file).ok()?;
    let snap: Snapshot = serde_json::from_str(&text).ok()?;
    // two paths with the same hash: not this file's
    (snap.path == path).then_some(snap)
}

fn remove(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Keep what the file reads now (`None`: it does not exist).
#[tauri::command(rename_all = "snake_case")]
pub async fn snapshot_save(
    core: Core<'_>,
    snapshots: State<'_, Snapshots>,
    worktree: String,
    path: String,
    content: Option<String>,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    let snaps = snapshots.inner().clone();
    blocking(move || {
        let root = c.authorize(&worktree)?;
        let file = snaps.file(&root.to_string_lossy(), &path);
        let _guard = snaps.lock.lock();
        if content.as_ref().is_some_and(|c| c.len() > MAX_BYTES) {
            return Ok(remove(&file)?);
        }
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0.0, |d| d.as_millis() as f64);
        let json = serde_json::to_string(&Snapshot { path, content, at })
            .map_err(std::io::Error::other)?;
        Ok(write_atomic(&file, &json)?)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn snapshot_drop(
    core: Core<'_>,
    snapshots: State<'_, Snapshots>,
    worktree: String,
    path: String,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    let snaps = snapshots.inner().clone();
    blocking(move || {
        let root = c.authorize(&worktree)?;
        let file = snaps.file(&root.to_string_lossy(), &path);
        let _guard = snaps.lock.lock();
        Ok(remove(&file)?)
    })
    .await
}

/// Forget every snapshot of a worktree (works even after the worktree was deleted on disk).
#[tauri::command(rename_all = "snake_case")]
pub async fn snapshot_drop_worktree(
    core: Core<'_>,
    snapshots: State<'_, Snapshots>,
    worktree: String,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    let snaps = snapshots.inner().clone();
    blocking(move || {
        let canonical = c.authorize(&worktree).ok();
        let _guard = snaps.lock.lock();
        let mut dirs = vec![snaps.worktree_dir(&worktree)];
        if let Some(root) = canonical {
            let d = snaps.worktree_dir(&root.to_string_lossy());
            if d != dirs[0] {
                dirs.push(d);
            }
        }
        for dir in dirs {
            match std::fs::remove_dir_all(&dir) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                _ => {}
            }
        }
        Ok(())
    })
    .await
}

/// The file reviewed earlier against the working tree now.
#[derive(Serialize, ts_rs::TS)]
#[ts(export)]
pub struct SinceReview {
    /// When the file was reviewed, in milliseconds since the Unix epoch.
    at: f64,
    diff: FileDiff,
    /// The file reads again as it did when reviewed (an edit undone).
    unchanged: bool,
}

/// What changed in a file since it was reviewed; `None` when no snapshot was kept.
#[tauri::command(rename_all = "snake_case")]
pub async fn diff_since_review(
    core: Core<'_>,
    snapshots: State<'_, Snapshots>,
    worktree: String,
    path: String,
) -> CommandResult<Option<SinceReview>> {
    let c = Arc::clone(&core);
    let snaps = snapshots.inner().clone();
    blocking(move || {
        let root = c.authorize(&worktree)?;
        let file = snaps.file(&root.to_string_lossy(), &path);
        let Some(snap) = load(&file, &path) else {
            return Ok(None);
        };
        let diff = c.diff_against(&root, &path, snap.content.clone())?;
        let now = match &diff.new {
            Some(FileContent::Text { content, .. }) => Some(Some(content.as_str())),
            Some(_) => None,
            None => Some(None),
        };
        let unchanged = now == Some(snap.content.as_deref());
        Ok(Some(SinceReview {
            at: snap.at,
            diff,
            unchanged,
        }))
    })
    .await
}

/// Which of `paths` read otherwise than when they were reviewed. After a time
/// nobody watched the worktree (another worktree's tab was shown, the app was
/// closed), the change stream could not say which reviewed files the agent
/// changed meanwhile: the page asks here, so that only those marks turn into
/// "changed since reviewed". A path without a snapshot is left out; one that
/// cannot be read as text is reported, to be looked at again.
#[tauri::command(rename_all = "snake_case")]
pub async fn snapshots_changed(
    core: Core<'_>,
    snapshots: State<'_, Snapshots>,
    worktree: String,
    paths: Vec<String>,
) -> CommandResult<Vec<String>> {
    let c = Arc::clone(&core);
    let snaps = snapshots.inner().clone();
    blocking(move || {
        let root = c.authorize(&worktree)?;
        let key = root.to_string_lossy();
        Ok(paths
            .into_iter()
            .filter(|path| {
                let file = snaps.file(&key, path);
                let Some(snap) = load(&file, path) else {
                    return false;
                };
                let now = match c.read_file(&root, path) {
                    Ok(FileContent::Text { content, .. }) => Some(content),
                    Err(alder_core::Error::NotFound(_)) => None,
                    _ => return true,
                };
                now != snap.content
            })
            .collect())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alder-review-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_snap(snaps: &Snapshots, wt: &str, path: &str) {
        let file = snaps.file(wt, path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, "{}").unwrap();
    }

    #[test]
    fn hash_is_stable() {
        // file names on disk depend on it: it must never change
        assert_eq!(hash(""), "cbf29ce484222325");
        assert_eq!(hash("a"), "af63dc4c8601ec8c");
    }

    #[test]
    fn prune_keeps_reviewed_and_stale_and_drops_orphans() {
        let root = temp_dir("prune");
        let wt_keep = root.join("wt-keep");
        let wt_deleted = root.join("wt-deleted");
        std::fs::create_dir_all(&wt_keep).unwrap();
        // wt_deleted intentionally absent while its parent `root` exists

        let snaps = Snapshots::new(root.join("snapshots"));
        let keep_str = wt_keep.to_str().unwrap();
        let del_str = wt_deleted.to_str().unwrap();

        write_snap(&snaps, keep_str, "a.ts");
        write_snap(&snaps, keep_str, "b.ts");
        write_snap(&snaps, keep_str, "orphan.ts");
        std::fs::write(snaps.worktree_dir(keep_str).join("leftover.json.tmp"), "").unwrap();
        write_snap(&snaps, del_str, "c.ts");
        write_snap(&snaps, "/some/unlisted/wt", "d.ts");
        std::fs::write(snaps.dir.join("stray.json.tmp"), "").unwrap();

        let reviewed_json = serde_json::json!({
            "state": {
                "byWorktree": {
                    keep_str: { "paths": ["a.ts"], "stale": ["b.ts"], "at": 1 },
                    del_str: { "paths": ["c.ts"], "stale": [], "at": 2 }
                }
            },
            "version": 1
        })
        .to_string();

        let stats = snaps.prune(Some(&reviewed_json), true);
        assert_eq!(stats, PruneStats { files: 5, dirs: 2 });
        assert!(snaps.file(keep_str, "a.ts").exists());
        assert!(snaps.file(keep_str, "b.ts").exists());
        assert!(!snaps.file(keep_str, "orphan.ts").exists());
        assert!(
            !snaps
                .worktree_dir(keep_str)
                .join("leftover.json.tmp")
                .exists()
        );
        assert!(!snaps.worktree_dir(del_str).exists());
        assert!(!snaps.worktree_dir("/some/unlisted/wt").exists());
        assert!(!snaps.dir.join("stray.json.tmp").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn prune_removes_empty_worktree_dir_and_guards_corrupt_state() {
        let root = temp_dir("guard");
        let wt = root.join("wt");
        std::fs::create_dir_all(&wt).unwrap();
        let wt_str = wt.to_str().unwrap();

        let snaps = Snapshots::new(root.join("snapshots"));
        write_snap(&snaps, wt_str, "orphan.ts");

        // Corrupt state file on disk (reviewed_json=None, file_exists=true) => do nothing
        let stats = snaps.prune(None, true);
        assert_eq!(stats, PruneStats::default());
        assert!(snaps.file(wt_str, "orphan.ts").exists());

        // Valid state with empty worktree entry => removes file and now-empty dir
        let reviewed_json = serde_json::json!({
            "state": { "byWorktree": { wt_str: { "paths": [], "stale": [], "at": 1 } } },
            "version": 1
        })
        .to_string();
        let stats = snaps.prune(Some(&reviewed_json), true);
        assert_eq!(stats, PruneStats { files: 1, dirs: 1 });
        assert!(!snaps.worktree_dir(wt_str).exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
