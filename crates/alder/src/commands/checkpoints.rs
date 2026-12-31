//! Worktree-wide agent-turn checkpoints stored in the app's own data folder
//! (`checkpoints/<worktree_hash>/<id>.json`), never writing inside the repo.
//! Only files currently changed relative to HEAD are snapshotted at capture
//! time (plus the HEAD sha), so unchanged files in huge repos resolve lazily
//! from git objects.

use std::collections::{BTreeSet, HashMap};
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
use super::review::{MAX_BYTES, hash};
use crate::error::{CommandResult, blocking};
use crate::state::write_atomic;

/// Keep at most this many checkpoints per worktree (oldest pruned on create).
const MAX_CHECKPOINTS_PER_WORKTREE: usize = 20;
/// Cap files snapshotted per checkpoint so giant bulk-change states stay bounded.
const MAX_CHECKPOINT_FILES: usize = 500;
/// Maximum bytes hashed when fingerprinting a binary/oversized file for checkpoint equality.
const MAX_BINARY_HASH_BYTES: u64 = 64 * 1024 * 1024;
const INDEX_FILE: &str = "index.json";

static CHECKPOINT_SEQ: AtomicU64 = AtomicU64::new(0);

/// Worktree-wide turn checkpoints stored in the app's own data folder.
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
    /// Size + FNV-1a content fingerprint for binary/oversized files changed at capture time
    /// so unchanged binary files are not falsely reported as modified.
    #[serde(default)]
    binary_hashes: HashMap<String, (u64, u64)>,
}

impl CheckpointData {
    fn summary(&self) -> CheckpointSummary {
        CheckpointSummary {
            id: self.id.clone(),
            label: self.label.clone(),
            created_at: self.created_at,
            head: self.head.clone(),
            file_count: self.files.len() + self.binary_hashes.len(),
        }
    }
}

fn fnv1a_bytes(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn hash_worktree_file(root: &Path, rel: &str) -> Option<(u64, u64)> {
    use std::io::Read;
    let abs = alder_core::paths::resolve(root, rel).ok()??;
    let meta = std::fs::metadata(&abs).ok()?;
    if !meta.is_file() || meta.len() > MAX_BINARY_HASH_BYTES {
        return None;
    }
    let mut file = std::fs::File::open(&abs).ok()?;
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut buf = [0u8; 32 * 1024];
    loop {
        let n = file.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            h ^= u64::from(b);
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    Some((meta.len(), h))
}

fn load_checkpoint(file: &Path) -> Option<CheckpointData> {
    let raw = std::fs::read_to_string(file).ok()?;
    serde_json::from_str(&raw).ok()
}

fn sort_summaries(list: &mut [CheckpointSummary]) {
    list.sort_by(|a, b| {
        b.created_at
            .total_cmp(&a.created_at)
            .then_with(|| b.id.cmp(&a.id))
    });
}

fn save_index(dir: &Path, list: &[CheckpointSummary]) -> std::io::Result<()> {
    let json = serde_json::to_string(list).map_err(std::io::Error::other)?;
    write_atomic(&dir.join(INDEX_FILE), &json)
}

/// Read the lightweight `index.json` metadata manifest; if absent (or corrupt),
/// rebuild it once from the existing `<id>.json` files and persist it.
fn load_or_build_index(dir: &Path) -> Vec<CheckpointSummary> {
    let index_path = dir.join(INDEX_FILE);
    if let Ok(raw) = std::fs::read_to_string(&index_path)
        && let Ok(mut list) = serde_json::from_str::<Vec<CheckpointSummary>>(&raw)
    {
        sort_summaries(&mut list);
        return list;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.file_name().and_then(|n| n.to_str()) == Some(INDEX_FILE)
            || path.extension().and_then(|e| e.to_str()) != Some("json")
        {
            continue;
        }
        if let Some(data) = load_checkpoint(&path) {
            out.push(data.summary());
        }
    }
    sort_summaries(&mut out);
    if !out.is_empty() {
        let _ = save_index(dir, &out);
    }
    out
}

fn list_checkpoints_inner(cp: &Checkpoints, canonical_worktree: &str) -> Vec<CheckpointSummary> {
    let _guard = cp.lock.lock();
    load_or_build_index(&cp.worktree_dir(canonical_worktree))
}

fn create_checkpoint_inner(
    core: &alder_core::Alder,
    cp: &Checkpoints,
    worktree: &str,
    label: Option<String>,
) -> alder_core::Result<CheckpointSummary> {
    let root = core.authorize(worktree)?;
    let canonical = root.to_string_lossy().into_owned();
    let head = core.head_sha(&root)?;
    let changes = core.changes(&root)?;
    let mut files = HashMap::new();
    let mut binary_hashes = HashMap::new();
    for ch in changes.iter().take(MAX_CHECKPOINT_FILES) {
        if ch.kind == ChangeKind::Deleted {
            files.insert(ch.path.clone(), None);
            continue;
        }
        match alder_core::git::worktree_file(&root, &ch.path) {
            Ok(Some(FileContent::Text { content, .. })) if content.len() <= MAX_BYTES => {
                files.insert(ch.path.clone(), Some(content));
            }
            Ok(Some(FileContent::Binary { .. } | FileContent::TooLarge { .. }))
            | Ok(Some(FileContent::Text { .. })) => {
                if let Some(sig) = hash_worktree_file(&root, &ch.path) {
                    binary_hashes.insert(ch.path.clone(), sig);
                }
            }
            Ok(None) => {
                files.insert(ch.path.clone(), None);
            }
            Err(_) => {}
        }
    }

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let seq = CHECKPOINT_SEQ.fetch_add(1, Ordering::Relaxed);
    let id = format!("{now_ms}-{seq}");
    let created_at = now_ms as f64;

    let _guard = cp.lock.lock();
    let dir = cp.worktree_dir(&canonical);
    let mut index = load_or_build_index(&dir);

    let clean_label = label
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("检查点 #{}", index.len() + 1));

    let data = CheckpointData {
        id: id.clone(),
        label: clean_label,
        created_at,
        head,
        files,
        binary_hashes,
    };
    let summary = data.summary();
    let json = serde_json::to_string(&data).map_err(|e| alder_core::Error::Io(e.into()))?;
    let dest = dir.join(format!("{id}.json"));
    write_atomic(&dest, &json).map_err(alder_core::Error::Io)?;

    // Keep at most MAX_CHECKPOINTS_PER_WORKTREE checkpoints per worktree using the metadata index.
    index.push(summary.clone());
    sort_summaries(&mut index);
    if index.len() > MAX_CHECKPOINTS_PER_WORKTREE {
        for old in index.drain(MAX_CHECKPOINTS_PER_WORKTREE..) {
            let _ = std::fs::remove_file(dir.join(format!("{}.json", old.id)));
        }
    }
    if let Err(e) = save_index(&dir, &index) {
        tracing::warn!("saving checkpoint index {}: {e}", dir.display());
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
    if let Some(&(size, _)) = cp.binary_hashes.get(path) {
        return Ok(Some(FileContent::Binary { size }));
    }
    if let Some(head) = cp.head.as_deref() {
        return core.file_at(root, head, path);
    }
    Ok(None)
}

fn binary_sides_equal(
    core: &alder_core::Alder,
    root: &Path,
    cp: &CheckpointData,
    rel: &str,
    old_size: u64,
    new_size: u64,
) -> bool {
    if old_size != new_size {
        return false;
    }
    let old_sig = if let Some(&sig) = cp.binary_hashes.get(rel) {
        Some(sig)
    } else if let Some(head) = cp.head.as_deref() {
        core.read_raw_at(root, head, rel)
            .ok()
            .map(|raw| (raw.len() as u64, fnv1a_bytes(&raw)))
    } else {
        None
    };
    match (old_sig, hash_worktree_file(root, rel)) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

fn checkpoint_diff_inner(
    core: &alder_core::Alder,
    cp: &Checkpoints,
    worktree: &str,
    id: &str,
) -> alder_core::Result<CheckpointDiff> {
    let root = core.authorize(worktree)?;
    let canonical = root.to_string_lossy();
    let path = cp
        .file(&canonical, id)
        .ok_or_else(|| alder_core::Error::BadRequest(format!("invalid checkpoint id: {id}")))?;
    let data = {
        let _guard = cp.lock.lock();
        load_checkpoint(&path)
    }
    .ok_or_else(|| alder_core::Error::NotFound(format!("checkpoint not found: {id}")))?;

    let mut candidates: BTreeSet<String> = data.files.keys().cloned().collect();
    candidates.extend(data.binary_hashes.keys().cloned());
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
            (
                Some(FileContent::Binary { size: a } | FileContent::TooLarge { size: a, .. }),
                Some(FileContent::Binary { size: b } | FileContent::TooLarge { size: b, .. }),
            ) if binary_sides_equal(core, &root, &data, &rel, *a, *b) => continue,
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
        .file(&root.to_string_lossy(), id)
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
        let root = c.authorize(&worktree)?;
        Ok(list_checkpoints_inner(&cp, &root.to_string_lossy()))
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
    core: Core<'_>,
    checkpoints: State<'_, Checkpoints>,
    worktree: String,
    id: String,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    let cp = checkpoints.inner().clone();
    blocking(move || {
        let root = c.authorize(&worktree)?;
        let canonical = root.to_string_lossy();
        let Some(file) = cp.file(&canonical, &id) else {
            return Err(alder_core::Error::BadRequest(format!(
                "invalid checkpoint id: {id}"
            )));
        };
        let _guard = cp.lock.lock();
        let _ = std::fs::remove_file(file);
        let dir = cp.worktree_dir(&canonical);
        let mut index = load_or_build_index(&dir);
        let before = index.len();
        index.retain(|s| s.id != id);
        if index.len() != before {
            let _ = save_index(&dir, &index);
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("alder-checkpoints-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn checkpoints_diff_across_edits_new_files_and_commits() {
        let root = temp_dir("diff");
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

        // Verify metadata index.json is written, rebuilt if missing, and binary equality works
        let cp_dir = cps.worktree_dir(wt_str);
        assert!(cp_dir.join(INDEX_FILE).exists());
        assert_eq!(list_checkpoints_inner(&cps, wt_str).len(), 1);
        std::fs::remove_file(cp_dir.join(INDEX_FILE)).unwrap();
        assert_eq!(list_checkpoints_inner(&cps, wt_str).len(), 1);
        assert!(cp_dir.join(INDEX_FILE).exists());

        std::fs::write(repo.join("img.bin"), b"\x00\x01\x02\x03").unwrap();
        let cp_bin = create_checkpoint_inner(&core, &cps, wt_str, Some("Bin".into())).unwrap();
        // Unchanged binary file must not show up as Modified
        let bin_same = checkpoint_diff_inner(&core, &cps, wt_str, &cp_bin.id).unwrap();
        assert!(
            bin_same.files.is_empty(),
            "unchanged binary should be skipped: {:?}",
            bin_same.files
        );
        // Same-size modified binary file must show up as Modified
        std::fs::write(repo.join("img.bin"), b"\x00\x01\x02\x04").unwrap();
        let bin_diff = checkpoint_diff_inner(&core, &cps, wt_str, &cp_bin.id).unwrap();
        assert_eq!(bin_diff.files.len(), 1);
        assert_eq!(bin_diff.files[0].path, "img.bin");
        assert_eq!(bin_diff.files[0].kind, ChangeKind::Modified);

        let _ = std::fs::remove_dir_all(&root);
    }
}
