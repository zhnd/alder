//! Alder core: everything except the app around it.
//!
//! All methods on [`Alder`] are synchronous and may block on disk or git;
//! the app's commands call them on the blocking pool (`spawn_blocking`).

mod error;
pub mod fs;
pub mod fuzzy;
pub mod git;
mod gitcli;
pub mod history;
pub mod linediff;
pub mod nav;
pub mod pathlist;
pub mod paths;
pub mod projects;
pub mod search;
pub mod watch;
pub mod worktree;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use parking_lot::{Mutex, RwLock};

pub use error::{Error, Result};
use projects::Project;
use watch::{Watch, WatchHub};
use worktree::Worktree;

/// One side of [`Alder::blob_diff`].
pub enum DiffSide {
    /// The file does not exist on this side.
    Missing,
    /// A blob, by its object id.
    Blob(String),
    /// The working tree's file.
    Worktree,
}

/// Holds no project list: every command names its project or worktree path,
/// which is checked here (see [`Alder::authorize`]).
#[derive(Default)]
pub struct Alder {
    /// Canonical worktree roots already checked to be git worktrees, so the
    /// check (one `git worktree list`) runs once per worktree, not per command.
    roots: RwLock<HashSet<PathBuf>>,
    /// Maps raw (possibly symlinked) client paths to their canonical root so
    /// [`Self::forget`] can evict canonical entries after a worktree is deleted.
    raw_to_canonical: Mutex<HashMap<PathBuf, PathBuf>>,
    /// Opened repositories, one per worktree root (gix handles are cheap to
    /// clone into thread-locals, expensive to open).
    repos: Mutex<HashMap<PathBuf, gix::ThreadSafeRepository>>,
    watches: WatchHub,
}

impl Alder {
    // ---- projects and worktrees -----------------------------------------

    /// The project a path belongs to (any folder inside a repository works:
    /// the project is the repository), or the folder itself when it is not
    /// in a git repository; an error when there is no such folder.
    pub fn project(&self, path: &Path) -> Result<Project> {
        let path = path
            .canonicalize()
            .ok()
            .filter(|p| p.is_dir())
            .ok_or_else(|| {
                Error::ProjectMissing(format!("no such directory: {}", path.display()))
            })?;
        if !worktree::in_repository(&path) {
            return Ok(Project::at(path, false));
        }
        let main = worktree::main_root(&path).map_err(|e| {
            Error::ProjectMissing(format!("not a git repository: {} ({e})", path.display()))
        })?;
        Ok(Project::at(main, true))
    }

    /// The worktrees of the project at `path`; a plain folder is its own
    /// one worktree.
    pub fn worktrees(&self, path: &Path) -> Result<Vec<Worktree>> {
        let project = self.project(path)?;
        if !project.git {
            return Ok(vec![Worktree::folder(project.path)]);
        }
        worktree::list(&project.path)
    }

    /// Map a client-supplied worktree path to its canonical root, or refuse
    /// it (404) when it is neither an existing git worktree nor a folder
    /// outside any repository. A git worktree is checked once; a removed one
    /// fails at `canonicalize`. A plain folder is checked every time (a few
    /// `stat` calls), so one that becomes a repository is checked as one.
    pub fn authorize(&self, worktree: &str) -> Result<PathBuf> {
        let missing = || Error::WorktreeMissing(format!("not a git worktree: {worktree}"));
        let raw = Path::new(worktree);
        let Ok(path) = raw.canonicalize() else {
            self.forget(raw);
            return Err(missing());
        };
        if raw != path {
            self.raw_to_canonical
                .lock()
                .insert(raw.to_path_buf(), path.clone());
        }
        if self.roots.read().contains(&path) {
            return Ok(path);
        }
        if !worktree::in_repository(&path) {
            return if path.is_dir() {
                Ok(path)
            } else {
                Err(missing())
            };
        }
        // run from inside: git lists every worktree of the repository, this one included
        let listed = worktree::list(&path).map_err(|_| missing())?;
        if !listed
            .iter()
            .any(|w| w.path == path && !w.bare && !w.prunable)
        {
            return Err(missing());
        }
        self.roots.write().insert(path.clone());
        Ok(path)
    }

    fn forget(&self, path: &Path) {
        let canonical = self.raw_to_canonical.lock().remove(path);
        let mut roots = self.roots.write();
        roots.remove(path);
        if let Some(ref c) = canonical {
            roots.remove(c);
        }
        drop(roots);
        let mut repos = self.repos.lock();
        repos.remove(path);
        if let Some(ref c) = canonical {
            repos.remove(c);
        }
    }

    // ---- read-only views (root must come from `authorize`) --------------

    pub fn list_dir(&self, root: &Path, rel: &str) -> Result<Vec<fs::DirEntry>> {
        fs::list_dir(root, rel)
    }

    pub fn read_file(&self, root: &Path, rel: &str) -> Result<fs::FileContent> {
        fs::read_file(root, rel)
    }

    /// Save a file's text from the editor (an existing file only); with
    /// `expected`, only if the file still reads as that.
    pub fn write_file(
        &self,
        root: &Path,
        rel: &str,
        content: &str,
        expected: Option<&str>,
    ) -> Result<()> {
        fs::write_file(root, rel, content, expected)
    }

    /// Create an empty file (its folder must exist, the name must be free).
    pub fn create_file(&self, root: &Path, rel: &str) -> Result<()> {
        fs::create_file(root, rel)
    }

    /// Create a folder (its parent must exist, the name must be free).
    pub fn create_dir(&self, root: &Path, rel: &str) -> Result<()> {
        fs::create_dir(root, rel)
    }

    /// Rename or move a file or folder within the worktree.
    pub fn rename_path(&self, root: &Path, from: &str, to: &str) -> Result<()> {
        fs::rename(root, from, to)
    }

    /// Move files and folders to the system trash, or into `instead` (end-to-end tests).
    pub fn trash_paths(&self, root: &Path, rels: &[String], instead: Option<&Path>) -> Result<()> {
        match instead {
            Some(dir) => fs::trash_into(root, rels, dir),
            None => fs::trash(root, rels),
        }
    }

    /// A file's bytes, for previews (images, PDFs).
    pub fn read_raw(&self, root: &Path, rel: &str) -> Result<Vec<u8>> {
        fs::read_raw(root, rel)
    }

    /// Every non-ignored path in the worktree, presorted for @pierre/trees.
    /// Cached while the worktree is watched; creates/removes update the cached
    /// list for the paths they name, and only a burst too large to follow (or
    /// a changed `.gitignore`) walks the whole worktree again.
    pub fn all_paths(&self, root: &Path) -> Result<Arc<pathlist::PathList>> {
        let Some(watch) = self.watches.get(root) else {
            return Ok(Arc::new(pathlist::list_all(root)?));
        };
        if let Ok(cached) = watch.cached_paths() {
            return Ok(cached);
        }
        let _flight = watch.paths_flight.lock(); // one walk at a time; others reuse it
        let stale = match watch.cached_paths() {
            Ok(cached) => return Ok(cached),
            Err(stale) => stale,
        };
        let fresh = Arc::new(match &stale.base {
            Some((last, changed)) => pathlist::patch(root, last, changed)?,
            None => pathlist::list_all(root)?,
        });
        watch.store_paths(stale.generation, fresh.clone());
        Ok(fresh)
    }

    /// Fuzzy-search files and folders in the cached `PathList` without
    /// sending the entire path list to the webview.
    pub fn fuzzy_paths(
        &self,
        root: &Path,
        query: &str,
        limit: usize,
    ) -> Result<fuzzy::FuzzyPathResult> {
        let list = self.all_paths(root)?;
        Ok(fuzzy::filter_path_list(&list, query, limit))
    }

    /// Changes against HEAD; none in a plain folder.
    pub fn changes(&self, root: &Path) -> Result<Arc<Vec<git::Change>>> {
        if !worktree::in_repository(root) {
            return Ok(Arc::default());
        }
        let Some(watch) = self.watches.get(root) else {
            return Ok(Arc::new(git::status(root)?)); // nobody watching: no cache
        };
        if let Ok(cached) = watch.cached_status() {
            return Ok(cached);
        }
        // git status can take ~1 s in a big repo: run it once, let concurrent
        // callers wait and take the result from the cache.
        let _flight = watch.status_flight.lock();
        let stale = match watch.cached_status() {
            Ok(cached) => return Ok(cached),
            Err(stale) => stale,
        };
        // only some files changed: ask git about those alone
        let patched = match &stale.base {
            Some((last, changed)) => git::status_patch(root, last, changed)?,
            None => None,
        };
        let fresh = Arc::new(match patched {
            Some(changes) => changes,
            None => git::status(root)?,
        });
        watch.store_status(stale.generation, fresh.clone());
        Ok(fresh)
    }

    /// `path` as it was in revision `rev` (a commit id or ref): the read-only
    /// "open file at revision". `None` when the file did not exist there.
    pub fn file_at(&self, root: &Path, rev: &str, path: &str) -> Result<Option<fs::FileContent>> {
        let Some((repo, id)) = self.object_id_at(root, rev, path)? else {
            return Ok(None);
        };
        Ok(Some(read_blob_content(&repo, id)?))
    }

    /// `path`'s bytes in revision `rev`, for image previews (the raw route);
    /// refused past [`fs::MAX_RAW_BYTES`] before decompressing the object.
    pub fn read_raw_at(&self, root: &Path, rev: &str, path: &str) -> Result<Vec<u8>> {
        let (repo, id) = self
            .object_id_at(root, rev, path)?
            .ok_or_else(|| Error::NotFound(format!("{path} at {rev}")))?;
        read_blob_raw(&repo, id)
    }

    /// A blob's bytes by object id, for image previews of commits and
    /// comparisons; refused past [`fs::MAX_RAW_BYTES`] before decompressing.
    pub fn read_raw_blob(&self, root: &Path, oid: &str) -> Result<Vec<u8>> {
        let id = gix::ObjectId::from_hex(oid.as_bytes())
            .map_err(|_| Error::BadRequest(format!("invalid object id: {oid}")))?;
        let repo = self.repo(root)?;
        read_blob_raw(&repo, id)
    }

    /// Blame a working-tree file or a historical revision, enforcing the same
    /// size and binary guards for historical blobs via `gix` before spawning `git blame`.
    pub fn blame(
        &self,
        root: &Path,
        path: &str,
        revision: Option<&str>,
        ignore_whitespace: bool,
        ignore_revs: bool,
    ) -> Result<history::Blame> {
        if let Some(rev) = revision {
            let (repo, id) = self
                .object_id_at(root, rev, path)?
                .ok_or_else(|| Error::NotFound(format!("{path} at {rev}")))?;
            let header = repo.find_header(id).map_err(Error::git)?;
            if header.size() > fs::MAX_TEXT_BYTES {
                return Err(Error::BadRequest(format!(
                    "file is too large to blame: {} bytes (limit {})",
                    header.size(),
                    fs::MAX_TEXT_BYTES
                )));
            }
            let obj = repo.find_object(id).map_err(Error::git)?;
            let data = &obj.data;
            if data[..data.len().min(8 * 1024)].contains(&0) {
                return Err(Error::BadRequest(format!(
                    "binary file cannot be blamed: {path}"
                )));
            }
        }
        history::blame(root, path, revision, ignore_whitespace, ignore_revs)
    }

    /// List one directory level of the repository tree as it was in revision `rev`.
    /// Reads only that single Git tree object via `gix` (O(entries in one dir)), so it
    /// stays instant even on million-file monorepos.
    pub fn tree_at(&self, root: &Path, rev: &str, dir: Option<&str>) -> Result<Vec<fs::DirEntry>> {
        const MAX_TREE_ENTRIES: usize = 10_000;
        check_rev(rev)?;
        let clean_dir = match dir.map(str::trim).filter(|d| !d.is_empty()) {
            Some(d) => {
                let norm = paths::normalize_rel(root, d)?;
                let parts: Vec<String> = Path::new(&norm)
                    .components()
                    .filter_map(|c| match c {
                        std::path::Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
                        _ => None,
                    })
                    .collect();
                if parts.is_empty() {
                    None
                } else {
                    Some(parts.join("/"))
                }
            }
            None => None,
        };
        let repo = self.repo(root)?;
        let commit = repo
            .rev_parse_single(rev)
            .map_err(|_| Error::NotFound(format!("revision {rev}")))?
            .object()
            .map_err(Error::git)?
            .peel_to_commit()
            .map_err(Error::git)?;
        let root_tree = commit.tree().map_err(Error::git)?;
        let tree = match clean_dir.as_deref() {
            Some(d) => {
                let entry = root_tree
                    .lookup_entry_by_path(d)
                    .map_err(Error::git)?
                    .ok_or_else(|| Error::NotFound(format!("{d} at {rev}")))?;
                if !entry.mode().is_tree() {
                    return Err(Error::BadRequest(format!(
                        "{d} is not a directory at {rev}"
                    )));
                }
                entry
                    .object()
                    .map_err(Error::git)?
                    .peel_to_tree()
                    .map_err(Error::git)?
            }
            None => root_tree,
        };
        let mut entries = Vec::new();
        for item in tree.iter() {
            let entry = item.map_err(Error::git)?;
            // Skip gitlink submodules (mode 160000): they are not readable blobs in this repository
            if entry.mode().is_commit() {
                continue;
            }
            let name = String::from_utf8_lossy(entry.filename()).into_owned();
            let path = match clean_dir.as_deref() {
                Some(d) => format!("{d}/{name}"),
                None => name.clone(),
            };
            let kind = if entry.mode().is_tree() {
                fs::EntryKind::Dir
            } else if entry.mode().is_link() {
                fs::EntryKind::Symlink
            } else {
                fs::EntryKind::File
            };
            entries.push(fs::DirEntry { name, path, kind });
            if entries.len() >= MAX_TREE_ENTRIES {
                break;
            }
        }
        entries.sort_by_cached_key(|e| {
            (
                !matches!(e.kind, fs::EntryKind::Dir),
                e.name.to_lowercase(),
                e.name.clone(),
            )
        });
        Ok(entries)
    }

    fn object_id_at(
        &self,
        root: &Path,
        rev: &str,
        path: &str,
    ) -> Result<Option<(gix::Repository, gix::ObjectId)>> {
        let clean = paths::normalize_rel(root, path)?;
        check_rev(rev)?;
        let repo = self.repo(root)?;
        let id = {
            let commit = repo
                .rev_parse_single(rev)
                .map_err(|_| Error::NotFound(format!("revision {rev}")))?
                .object()
                .map_err(Error::git)?
                .peel_to_commit()
                .map_err(Error::git)?;
            let tree = commit.tree().map_err(Error::git)?;
            let Some(entry) = tree.lookup_entry_by_path(&clean).map_err(Error::git)? else {
                return Ok(None);
            };
            if !(entry.mode().is_blob() || entry.mode().is_link()) {
                return Ok(None);
            }
            entry.id().detach()
        };
        Ok(Some((repo, id)))
    }

    /// A blob by object id (for expanding context in commit diffs).
    pub fn blob(&self, root: &Path, oid: &str) -> Result<fs::FileContent> {
        let id = gix::ObjectId::from_hex(oid.as_bytes())
            .map_err(|_| Error::BadRequest(format!("invalid object id: {oid}")))?;
        let repo = self.repo(root)?;
        read_blob_content(&repo, id)
    }

    /// Content search; `cancel` is polled so an abandoned search stops early.
    /// When `query.changed_only` is set, restricts directly to non-deleted working-tree changes.
    pub fn search(
        &self,
        root: &Path,
        query: &search::SearchQuery,
        cancel: &std::sync::atomic::AtomicBool,
    ) -> Result<search::SearchResult> {
        if query.changed_only {
            let paths: Vec<String> = self
                .changes(root)?
                .iter()
                .filter(|c| c.kind != git::ChangeKind::Deleted)
                .map(|c| c.path.clone())
                .collect();
            return search::search_in_paths(root, query, &paths, cancel);
        }
        search::search(root, query, cancel)
    }

    /// Tree-sitter-powered go-to-definition (local scope, import/re-export chains,
    /// receiver type hints, and ranked language-scoped fallback).
    pub fn goto_definition(
        &self,
        root: &Path,
        req: &nav::NavRequest,
        cancel: &std::sync::atomic::AtomicBool,
    ) -> Result<nav::DefinitionResult> {
        let list = self.all_paths(root)?;
        nav::goto_definition(root, &list, req, cancel)
    }

    /// Tree-sitter-powered find-references (local/file/package scoped when non-exported,
    /// import-affinity ranked & comment/string-filtered across the workspace when exported).
    pub fn find_references(
        &self,
        root: &Path,
        req: &nav::NavRequest,
        cancel: &std::sync::atomic::AtomicBool,
    ) -> Result<nav::ReferencesResult> {
        let list = self.all_paths(root)?;
        nav::find_references(root, &list, req, cancel)
    }

    /// Tree-sitter-powered in-file symbol outline for Quick Open `@` (with Markdown/CSS fallback).
    pub fn file_symbols(
        &self,
        root: &Path,
        path: &str,
        content: Option<&str>,
    ) -> Result<Vec<nav::OutlineSymbol>> {
        nav::file_symbols(root, path, content)
    }

    pub fn diff(&self, root: &Path, rel: &str, old_rel: Option<&str>) -> Result<git::FileDiff> {
        let repo = self.repo(root)?;
        git::diff(&repo, root, rel, old_rel)
    }

    /// Only the changed line blocks between HEAD and the working tree for `rel`,
    /// omitting both file texts (used by the source view's gutter bars).
    pub fn line_changes(
        &self,
        root: &Path,
        rel: &str,
        old_rel: Option<&str>,
    ) -> Result<Option<linediff::LineChanges>> {
        Ok(self.diff(root, rel, old_rel)?.changes)
    }

    /// A file's diff between two blobs, or a blob and the working tree (a
    /// commit's file, a comparison's).
    pub fn blob_diff(
        &self,
        root: &Path,
        rel: &str,
        old_rel: Option<&str>,
        old: &DiffSide,
        new: &DiffSide,
    ) -> Result<git::FileDiff> {
        let side = |s: &DiffSide| match s {
            DiffSide::Missing => Ok(None),
            DiffSide::Blob(oid) => self.blob(root, oid).map(Some),
            DiffSide::Worktree => git::worktree_file(root, rel),
        };
        Ok(git::FileDiff::new(
            rel.to_string(),
            old_rel.map(str::to_string),
            side(old)?,
            side(new)?,
        ))
    }

    /// Current HEAD commit sha, or `None` on an unborn branch / plain folder.
    pub fn head_sha(&self, root: &Path) -> Result<Option<String>> {
        if !worktree::in_repository(root) {
            return Ok(None);
        }
        let repo = self.repo(root)?;
        Ok(repo.head_commit().ok().map(|c| c.id().to_string()))
    }

    /// Root-relative paths changed between two commit shas (`git diff-tree -r --name-only -z`).
    pub fn changed_paths_between(&self, root: &Path, from: &str, to: &str) -> Result<Vec<String>> {
        if !worktree::in_repository(root) {
            return Ok(Vec::new());
        }
        let ok = |s: &str| {
            !s.is_empty()
                && !s.starts_with('-')
                && s.len() <= 64
                && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        };
        if !ok(from) || !ok(to) {
            return Err(Error::BadRequest("invalid commit revision".into()));
        }
        let out = gitcli::run(
            root,
            &[
                "diff-tree",
                "-r",
                "--no-commit-id",
                "--name-only",
                "-z",
                from,
                to,
            ],
        )?;
        Ok(out
            .split(|b| *b == 0)
            .filter(|s| !s.is_empty())
            .map(|s| String::from_utf8_lossy(s).into_owned())
            .collect())
    }

    /// The working tree's file against a text the page kept (the file as
    /// it was reviewed); `old` `None` is a file that did not exist then.
    pub fn diff_against(
        &self,
        root: &Path,
        rel: &str,
        old: Option<String>,
    ) -> Result<git::FileDiff> {
        let old = old.map(|content| fs::FileContent::Text {
            size: content.len() as u64,
            content,
            lossy: false,
            symlink: false,
        });
        Ok(git::FileDiff::new(
            rel.to_string(),
            None,
            old,
            git::worktree_file(root, rel)?,
        ))
    }

    /// Start (or join) the fs watch for a root. Keep the `Arc` alive for as
    /// long as you want events. Also prunes idle `gix` repository handles whose
    /// watches have already ended so switching across many repositories never
    /// accumulates pack caches indefinitely.
    pub fn watch(&self, root: &Path) -> Result<Arc<Watch>> {
        self.prune_idle_repos(Some(root));
        if let Some(w) = self.watches.get(root) {
            return Ok(w);
        }
        if !worktree::in_repository(root) {
            return self.watches.acquire(root, None, None); // a plain folder: its files only
        }
        let git_dir = PathBuf::from(gitcli::run_string(
            root,
            &["rev-parse", "--absolute-git-dir"],
        )?);
        let git_dir = git_dir.canonicalize().unwrap_or(git_dir);
        // For linked worktrees, refs/heads, refs/remotes, refs/tags, and packed-refs live in
        // --git-common-dir rather than --absolute-git-dir.
        let common_dir = gitcli::run_string(root, &["rev-parse", "--git-common-dir"])
            .ok()
            .map(PathBuf::from)
            .map(|p| if p.is_absolute() { p } else { root.join(p) })
            .map(|p| p.canonicalize().unwrap_or(p))
            .filter(|c| c != &git_dir);
        self.watches
            .acquire(root, Some(&git_dir), common_dir.as_deref())
    }

    fn prune_idle_repos(&self, keep: Option<&Path>) {
        self.repos
            .lock()
            .retain(|path, _| keep.is_some_and(|k| k == path) || self.watches.get(path).is_some());
    }

    fn repo(&self, root: &Path) -> Result<gix::Repository> {
        if let Some(r) = self.repos.lock().get(root) {
            return Ok(r.to_thread_local());
        }
        // Open outside `self.repos` so disk/packfile I/O on one worktree never blocks others.
        let ts = gix::ThreadSafeRepository::open(root).map_err(Error::git)?;
        let mut repos = self.repos.lock();
        let cached = repos.entry(root.to_path_buf()).or_insert(ts);
        Ok(cached.to_thread_local())
    }
}

/// Read a git blob as [`fs::FileContent`], checking its uncompressed header
/// size before inflating the object so multi-hundred-MB blobs never allocate.
pub(crate) fn read_blob_content(
    repo: &gix::Repository,
    id: gix::ObjectId,
) -> Result<fs::FileContent> {
    let header = repo.find_header(id).map_err(Error::git)?;
    if header.kind() != gix::object::Kind::Blob {
        return Err(Error::BadRequest(format!("not a blob: {id}")));
    }
    let size = header.size();
    if size > fs::MAX_TEXT_BYTES {
        return Ok(fs::FileContent::TooLarge {
            size,
            limit: fs::MAX_TEXT_BYTES,
        });
    }
    let obj = repo.find_object(id).map_err(Error::git)?;
    Ok(fs::classify(obj.detach().data))
}

/// Read raw bytes of a git blob for media previews, checking its header size
/// against [`fs::MAX_RAW_BYTES`] before decompressing.
fn read_blob_raw(repo: &gix::Repository, id: gix::ObjectId) -> Result<Vec<u8>> {
    let header = repo.find_header(id).map_err(Error::git)?;
    if header.kind() != gix::object::Kind::Blob {
        return Err(Error::BadRequest(format!("not a blob: {id}")));
    }
    let size = header.size();
    if size > fs::MAX_RAW_BYTES {
        return Err(Error::BadRequest(format!(
            "too large to preview: {size} bytes (limit {})",
            fs::MAX_RAW_BYTES
        )));
    }
    let obj = repo.find_object(id).map_err(Error::git)?;
    Ok(obj.detach().data)
}

fn check_rev(rev: &str) -> Result<()> {
    let ok = !rev.is_empty()
        && !rev.starts_with('-')
        && rev.len() <= 256
        && rev
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._/-~^@+".contains(c));
    if ok {
        Ok(())
    } else {
        Err(Error::BadRequest(format!("invalid revision: {rev}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A folder outside git opens as a project of its own: one worktree,
    /// its files (its .gitignore still applies), no changes.
    #[test]
    fn plain_folder_is_a_project() {
        let dir = std::env::temp_dir().join(format!("alder-plain-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("node_modules/x")).unwrap();
        fs::write(dir.join("src/a.txt"), "hello").unwrap();
        fs::write(dir.join("node_modules/x/b.js"), "").unwrap();
        fs::write(dir.join(".gitignore"), "node_modules\n").unwrap();
        let canonical = dir.canonicalize().unwrap();
        assert!(
            !worktree::in_repository(&canonical),
            "temp dir must be outside git"
        );

        let alder = Alder::default();
        let project = alder.project(&dir.join("src/..")).unwrap();
        assert!(!project.git);
        assert_eq!(project.path, canonical);
        let worktrees = alder.worktrees(&dir).unwrap();
        assert_eq!(worktrees.len(), 1);
        assert!(worktrees[0].is_main && worktrees[0].branch.is_none());

        let root = alder.authorize(dir.to_str().unwrap()).unwrap();
        assert_eq!(root, canonical);
        assert!(alder.changes(&root).unwrap().is_empty());
        assert_eq!(
            alder.all_paths(&root).unwrap().paths,
            ["src/a.txt", ".gitignore"]
        );
        drop(alder.watch(&root).unwrap());

        // a file is not a folder to open
        assert!(alder.project(&dir.join("src/a.txt")).is_err());
        assert!(
            alder
                .authorize(dir.join("src/a.txt").to_str().unwrap())
                .is_err()
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /// A bare repo with a linked worktree is recognized as a git project and lists its linked worktree.
    #[test]
    fn bare_repo_lists_linked_worktree() {
        let base = std::env::temp_dir().join(format!("alder-bare-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let bare = base.join("repo.git");
        let wt = base.join("wt-main");
        fs::create_dir_all(&bare).unwrap();
        let git = |cwd: &Path, args: &[&str]| {
            let st = std::process::Command::new("git")
                .current_dir(cwd)
                .args(args)
                .status()
                .unwrap();
            assert!(st.success(), "git {args:?} failed");
        };
        git(&bare, &["init", "--bare", "-q"]);
        git(
            &bare,
            &["worktree", "add", "-q", "-b", "main", wt.to_str().unwrap()],
        );
        let core = Alder::default();
        let project = core.project(&wt).unwrap();
        assert!(project.git);
        let list = core.worktrees(&project.path).unwrap();
        assert!(
            list.iter()
                .any(|w| w.path == wt.canonicalize().unwrap() && !w.bare),
            "expected linked worktree in bare repo list: {list:?}"
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn tree_at_lists_commit_directory_lazily() {
        let root = std::env::temp_dir().join(format!("alder-tree-at-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("src/nested")).unwrap();
        fs::write(root.join("README.md"), "hi\n").unwrap();
        fs::write(root.join("src/a.rs"), "fn a() {}\n").unwrap();
        fs::write(root.join("src/nested/b.rs"), "fn b() {}\n").unwrap();
        let git = |args: &[&str]| {
            let st = std::process::Command::new("git")
                .current_dir(&root)
                .args([
                    "-c",
                    "user.name=t",
                    "-c",
                    "user.email=t@t",
                    "-c",
                    "commit.gpgsign=false",
                ])
                .args(args)
                .status()
                .unwrap();
            assert!(st.success(), "git {args:?} failed");
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["add", "."]);
        git(&["commit", "-qm", "init"]);

        let core = Alder::default();
        let canon = core.authorize(root.to_str().unwrap()).unwrap();
        let top = core.tree_at(&canon, "HEAD", None).unwrap();
        assert_eq!(top.len(), 2);
        assert_eq!(top[0].name, "src");
        assert!(matches!(top[0].kind, crate::fs::EntryKind::Dir));
        assert_eq!(top[1].name, "README.md");

        let sub = core.tree_at(&canon, "HEAD", Some("src")).unwrap();
        assert_eq!(sub.len(), 2);
        assert_eq!(sub[0].path, "src/nested");
        assert_eq!(sub[1].path, "src/a.rs");

        // Slash and dot normalization
        assert_eq!(core.tree_at(&canon, "HEAD", Some("/")).unwrap().len(), 2);
        assert_eq!(
            core.tree_at(&canon, "HEAD", Some("./src/")).unwrap()[1].path,
            "src/a.rs"
        );

        assert!(core.tree_at(&canon, "HEAD", Some("README.md")).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn forget_cleans_canonical_entries_for_deleted_symlinked_worktree() {
        let base = std::env::temp_dir().join(format!("alder-forget-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let real = base.join("real");
        let link = base.join("link");
        fs::create_dir_all(&real).unwrap();
        let st = std::process::Command::new("git")
            .current_dir(&real)
            .args(["init", "-q", "-b", "main"])
            .status()
            .unwrap();
        assert!(st.success());
        std::os::unix::fs::symlink(&real, &link).unwrap();

        let core = Alder::default();
        let canon = core.authorize(link.to_str().unwrap()).unwrap();
        let _ = core.repo(&canon).unwrap();
        assert!(core.roots.read().contains(&canon));
        assert!(core.repos.lock().contains_key(&canon));

        // Remove the symlink + target; next authorize(link) must evict canonical caches.
        fs::remove_file(&link).unwrap();
        fs::remove_dir_all(&real).unwrap();
        assert!(core.authorize(link.to_str().unwrap()).is_err());
        assert!(!core.roots.read().contains(&canon));
        assert!(!core.repos.lock().contains_key(&canon));

        let _ = fs::remove_dir_all(&base);
    }
}
