//! What a file read when it was marked reviewed, so that once the agent
//! changes it again the review can show only what changed since (GitHub's
//! "changed since last view"). Kept in the app's data folder, one file per
//! reviewed file, `snapshots/<worktree>/<path>.json` with both names hashed;
//! the repository is never written to.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use alder_core::fs::FileContent;
use alder_core::git::{ChangeKind, FileDiff};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::State;

use super::Core;
use crate::error::{CommandResult, blocking};
use crate::state::write_atomic;

/// Larger files are not kept: their review falls back to the diff against HEAD.
const MAX_BYTES: usize = 4 * 1024 * 1024;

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
fn hash(s: &str) -> String {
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
    snapshots: State<'_, Snapshots>,
    worktree: String,
    path: String,
    content: Option<String>,
) -> CommandResult<()> {
    let file = snapshots.file(&worktree, &path);
    let lock = Arc::clone(&snapshots.lock);
    blocking(move || {
        let _guard = lock.lock();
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
    snapshots: State<'_, Snapshots>,
    worktree: String,
    path: String,
) -> CommandResult<()> {
    let file = snapshots.file(&worktree, &path);
    let lock = Arc::clone(&snapshots.lock);
    blocking(move || {
        let _guard = lock.lock();
        Ok(remove(&file)?)
    })
    .await
}

/// Forget every snapshot of a worktree.
#[tauri::command(rename_all = "snake_case")]
pub async fn snapshot_drop_worktree(
    snapshots: State<'_, Snapshots>,
    worktree: String,
) -> CommandResult<()> {
    let dir = snapshots.worktree_dir(&worktree);
    let lock = Arc::clone(&snapshots.lock);
    blocking(move || {
        let _guard = lock.lock();
        match std::fs::remove_dir_all(&dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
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
    let file = snapshots.file(&worktree, &path);
    let c = Arc::clone(&core);
    blocking(move || {
        let Some(snap) = load(&file, &path) else {
            return Ok(None);
        };
        let root = c.authorize(&worktree)?;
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
    let files: Vec<(String, PathBuf)> = paths
        .into_iter()
        .map(|p| {
            let file = snapshots.file(&worktree, &p);
            (p, file)
        })
        .collect();
    let c = Arc::clone(&core);
    blocking(move || {
        let root = c.authorize(&worktree)?;
        Ok(files
            .into_iter()
            .filter(|(path, file)| {
                let Some(snap) = load(file, path) else {
                    return false;
                };
                let now = match c.read_file(&root, path) {
                    Ok(FileContent::Text { content, .. }) => Some(content),
                    Err(alder_core::Error::NotFound(_)) => None,
                    _ => return true,
                };
                now != snap.content
            })
            .map(|(path, _)| path)
            .collect())
    })
    .await
}

// ---- agent-turn checkpoints ------------------------------------------------

/// Keep at most this many checkpoints per worktree (oldest pruned on create).
const MAX_CHECKPOINTS_PER_WORKTREE: usize = 20;
/// Cap files snapshotted per checkpoint so giant bulk-change states stay bounded.
const MAX_CHECKPOINT_FILES: usize = 500;

static CHECKPOINT_SEQ: AtomicU64 = AtomicU64::new(0);

/// Worktree-wide turn checkpoints stored in the app's own data folder
/// (`checkpoints/<worktree_hash>/<id>.json`), never writing inside the repo.
#[derive(Clone)]
pub struct Checkpoints {
    dir: PathBuf,
    lock: Arc<Mutex<()>>,
}

impl Checkpoints {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            lock: Arc::new(Mutex::new(())),
        }
    }

    fn worktree_dir(&self, worktree: &str) -> PathBuf {
        self.dir.join(hash(worktree))
    }

    fn file(&self, worktree: &str, id: &str) -> Option<PathBuf> {
        valid_checkpoint_id(id).then(|| self.worktree_dir(worktree).join(format!("{id}.json")))
    }
}

fn valid_checkpoint_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
pub struct CheckpointSummary {
    pub id: String,
    pub label: String,
    pub created_at: f64,
    pub head: Option<String>,
    pub file_count: usize,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct CheckpointFile {
    pub path: String,
    pub kind: ChangeKind,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct CheckpointDiff {
    pub checkpoint: CheckpointSummary,
    pub files: Vec<CheckpointFile>,
}

#[derive(Serialize, Deserialize)]
struct CheckpointData {
    id: String,
    label: String,
    created_at: f64,
    head: Option<String>,
    /// Working-tree text of each changed file at capture time (`None` = deleted).
    /// Unchanged files are resolved on demand from `head`, keeping capture O(changed).
    files: HashMap<String, Option<String>>,
}

impl CheckpointData {
    fn summary(&self) -> CheckpointSummary {
        CheckpointSummary {
            id: self.id.clone(),
            label: self.label.clone(),
            created_at: self.created_at,
            head: self.head.clone(),
            file_count: self.files.len(),
        }
    }
}

fn load_checkpoint(file: &Path) -> Option<CheckpointData> {
    let raw = std::fs::read_to_string(file).ok()?;
    serde_json::from_str(&raw).ok()
}

fn list_checkpoints_inner(cp: &Checkpoints, worktree: &str) -> Vec<CheckpointSummary> {
    let _guard = cp.lock.lock();
    let dir = cp.worktree_dir(worktree);
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Some(data) = load_checkpoint(&path) {
            out.push(data.summary());
        }
    }
    out.sort_by(|a, b| {
        b.created_at
            .total_cmp(&a.created_at)
            .then_with(|| b.id.cmp(&a.id))
    });
    out
}

fn create_checkpoint_inner(
    core: &alder_core::Alder,
    cp: &Checkpoints,
    worktree: &str,
    label: Option<String>,
) -> alder_core::Result<CheckpointSummary> {
    let root = core.authorize(worktree)?;
    let head = core.head_sha(&root)?;
    let changes = core.changes(&root)?;
    let mut files = HashMap::new();
    for ch in changes.iter().take(MAX_CHECKPOINT_FILES) {
        if ch.kind == ChangeKind::Deleted {
            files.insert(ch.path.clone(), None);
            continue;
        }
        match alder_core::git::worktree_file(&root, &ch.path) {
            Ok(Some(FileContent::Text { content, .. })) if content.len() <= MAX_BYTES => {
                files.insert(ch.path.clone(), Some(content));
            }
            Ok(None) => {
                files.insert(ch.path.clone(), None);
            }
            _ => {}
        }
    }

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let seq = CHECKPOINT_SEQ.fetch_add(1, Ordering::Relaxed);
    let id = format!("{now_ms}-{seq}");
    let created_at = now_ms as f64;

    let _guard = cp.lock.lock();
    let dir = cp.worktree_dir(worktree);
    let mut existing: Vec<(f64, PathBuf)> = std::fs::read_dir(&dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) != Some("json") {
                return None;
            }
            let d = load_checkpoint(&p)?;
            Some((d.created_at, p))
        })
        .collect();

    let clean_label = label
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("检查点 #{}", existing.len() + 1));

    let data = CheckpointData {
        id: id.clone(),
        label: clean_label,
        created_at,
        head,
        files,
    };
    let summary = data.summary();
    let json = serde_json::to_string(&data).map_err(|e| alder_core::Error::Io(e.into()))?;
    let dest = dir.join(format!("{id}.json"));
    write_atomic(&dest, &json).map_err(alder_core::Error::Io)?;

    // Keep at most MAX_CHECKPOINTS_PER_WORKTREE checkpoints per worktree.
    existing.push((created_at, dest));
    if existing.len() > MAX_CHECKPOINTS_PER_WORKTREE {
        existing.sort_by(|a, b| a.0.total_cmp(&b.0));
        let drop_count = existing.len() - MAX_CHECKPOINTS_PER_WORKTREE;
        for (_, old) in existing.into_iter().take(drop_count) {
            let _ = std::fs::remove_file(old);
        }
    }
    Ok(summary)
}

fn checkpoint_old_side(
    core: &alder_core::Alder,
    root: &Path,
    cp: &CheckpointData,
    path: &str,
) -> alder_core::Result<Option<FileContent>> {
    if let Some(entry) = cp.files.get(path) {
        return Ok(entry.as_ref().map(|content| FileContent::Text {
            size: content.len() as u64,
            content: content.clone(),
            lossy: false,
            symlink: false,
        }));
    }
    if let Some(head) = cp.head.as_deref() {
        return core.file_at(root, head, path);
    }
    Ok(None)
}

fn checkpoint_diff_inner(
    core: &alder_core::Alder,
    cp: &Checkpoints,
    worktree: &str,
    id: &str,
) -> alder_core::Result<CheckpointDiff> {
    let root = core.authorize(worktree)?;
    let path = cp
        .file(worktree, id)
        .ok_or_else(|| alder_core::Error::BadRequest(format!("invalid checkpoint id: {id}")))?;
    let data = {
        let _guard = cp.lock.lock();
        load_checkpoint(&path)
    }
    .ok_or_else(|| alder_core::Error::NotFound(format!("checkpoint not found: {id}")))?;

    let mut candidates: BTreeSet<String> = data.files.keys().cloned().collect();
    for ch in core.changes(&root)?.iter() {
        candidates.insert(ch.path.clone());
    }
    let cur_head = core.head_sha(&root)?;
    if let (Some(cp_head), Some(now_head)) = (data.head.as_deref(), cur_head.as_deref())
        && cp_head != now_head
        && let Ok(committed) = core.changed_paths_between(&root, cp_head, now_head)
    {
        candidates.extend(committed);
    }

    let mut files = Vec::new();
    for rel in candidates {
        let old = checkpoint_old_side(core, &root, &data, &rel)?;
        let new = alder_core::git::worktree_file(&root, &rel)?;
        let kind = match (&old, &new) {
            (None, None) => continue,
            (
                Some(FileContent::Text { content: a, .. }),
                Some(FileContent::Text { content: b, .. }),
            ) if a == b => continue,
            (None, Some(_)) => ChangeKind::Added,
            (Some(_), None) => ChangeKind::Deleted,
            _ => ChangeKind::Modified,
        };
        files.push(CheckpointFile { path: rel, kind });
    }
    Ok(CheckpointDiff {
        checkpoint: data.summary(),
        files,
    })
}

fn checkpoint_file_diff_inner(
    core: &alder_core::Alder,
    cp: &Checkpoints,
    worktree: &str,
    id: &str,
    rel: &str,
) -> alder_core::Result<FileDiff> {
    let root = core.authorize(worktree)?;
    let path = cp
        .file(worktree, id)
        .ok_or_else(|| alder_core::Error::BadRequest(format!("invalid checkpoint id: {id}")))?;
    let data = {
        let _guard = cp.lock.lock();
        load_checkpoint(&path)
    }
    .ok_or_else(|| alder_core::Error::NotFound(format!("checkpoint not found: {id}")))?;
    let old = checkpoint_old_side(core, &root, &data, rel)?;
    let new = alder_core::git::worktree_file(&root, rel)?;
    Ok(FileDiff::new(rel.to_string(), None, old, new))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn checkpoint_create(
    core: Core<'_>,
    checkpoints: State<'_, Checkpoints>,
    worktree: String,
    label: Option<String>,
) -> CommandResult<CheckpointSummary> {
    let c = Arc::clone(&core);
    let cp = checkpoints.inner().clone();
    blocking(move || create_checkpoint_inner(&c, &cp, &worktree, label)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn checkpoint_list(
    core: Core<'_>,
    checkpoints: State<'_, Checkpoints>,
    worktree: String,
) -> CommandResult<Vec<CheckpointSummary>> {
    let c = Arc::clone(&core);
    let cp = checkpoints.inner().clone();
    blocking(move || {
        let _ = c.authorize(&worktree)?;
        Ok(list_checkpoints_inner(&cp, &worktree))
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn checkpoint_diff(
    core: Core<'_>,
    checkpoints: State<'_, Checkpoints>,
    worktree: String,
    id: String,
) -> CommandResult<CheckpointDiff> {
    let c = Arc::clone(&core);
    let cp = checkpoints.inner().clone();
    blocking(move || checkpoint_diff_inner(&c, &cp, &worktree, &id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn checkpoint_file_diff(
    core: Core<'_>,
    checkpoints: State<'_, Checkpoints>,
    worktree: String,
    id: String,
    path: String,
) -> CommandResult<FileDiff> {
    let c = Arc::clone(&core);
    let cp = checkpoints.inner().clone();
    blocking(move || checkpoint_file_diff_inner(&c, &cp, &worktree, &id, &path)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn checkpoint_drop(
    checkpoints: State<'_, Checkpoints>,
    worktree: String,
    id: String,
) -> CommandResult<()> {
    let cp = checkpoints.inner().clone();
    blocking(move || {
        let Some(file) = cp.file(&worktree, &id) else {
            return Err(alder_core::Error::BadRequest(format!(
                "invalid checkpoint id: {id}"
            )));
        };
        let _guard = cp.lock.lock();
        let _ = std::fs::remove_file(file);
        Ok(())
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

    #[test]
    fn checkpoints_diff_across_edits_new_files_and_commits() {
        let root = temp_dir("checkpoints");
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        let git = |args: &[&str]| {
            let st = std::process::Command::new("git")
                .args([
                    "-c",
                    "user.name=t",
                    "-c",
                    "user.email=t@t",
                    "-c",
                    "commit.gpgsign=false",
                ])
                .args(args)
                .current_dir(&repo)
                .status()
                .unwrap();
            assert!(st.success(), "git {args:?} failed");
        };
        git(&["init", "-q", "-b", "main"]);
        std::fs::write(repo.join("a.txt"), "base-a\n").unwrap();
        std::fs::write(repo.join("b.txt"), "base-b\n").unwrap();
        std::fs::write(repo.join("c.txt"), "base-c\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-qm", "init"]);

        // Turn 1: agent edits a.txt and leaves b.txt/c.txt clean
        std::fs::write(repo.join("a.txt"), "turn1-a\n").unwrap();
        let wt = repo.canonicalize().unwrap();
        let wt_str = wt.to_str().unwrap();
        let core = alder_core::Alder::default();
        let cps = Checkpoints::new(root.join("checkpoints"));

        let cp = create_checkpoint_inner(&core, &cps, wt_str, Some("Round 1".into())).unwrap();
        assert_eq!(cp.label, "Round 1");
        assert_eq!(cp.file_count, 1);

        // Immediately after capture, nothing changed since checkpoint
        let empty = checkpoint_diff_inner(&core, &cps, wt_str, &cp.id).unwrap();
        assert!(empty.files.is_empty());

        // Turn 2: agent edits a.txt again, modifies b.txt (previously clean), creates d.txt, leaves c.txt untouched
        std::fs::write(repo.join("a.txt"), "turn2-a\n").unwrap();
        std::fs::write(repo.join("b.txt"), "turn2-b\n").unwrap();
        std::fs::write(repo.join("d.txt"), "new-d\n").unwrap();

        let diff = checkpoint_diff_inner(&core, &cps, wt_str, &cp.id).unwrap();
        let summary: Vec<(&str, ChangeKind)> = diff
            .files
            .iter()
            .map(|f| (f.path.as_str(), f.kind))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("a.txt", ChangeKind::Modified),
                ("b.txt", ChangeKind::Modified),
                ("d.txt", ChangeKind::Added),
            ]
        );

        // File diff for a.txt compares checkpoint's "turn1-a\n" against "turn2-a\n"
        let fd = checkpoint_file_diff_inner(&core, &cps, wt_str, &cp.id, "a.txt").unwrap();
        assert!(matches!(
            fd.old,
            Some(FileContent::Text { ref content, .. }) if content == "turn1-a\n"
        ));
        assert!(matches!(
            fd.new,
            Some(FileContent::Text { ref content, .. }) if content == "turn2-a\n"
        ));

        // Even if the agent commits turn 2 (moving HEAD), checkpoint diff still sees all 3 files
        git(&["add", "."]);
        git(&["commit", "-qm", "turn 2"]);
        let after_commit = checkpoint_diff_inner(&core, &cps, wt_str, &cp.id).unwrap();
        assert_eq!(after_commit.files.len(), 3);

        let _ = std::fs::remove_dir_all(&root);
    }
}
