//! Git history, read-only (GitLens-style views).

use std::sync::Arc;

use alder_core::history::{self, LogFilter, LogScope};
use alder_core::{DiffSide, fs, git};
use serde::Serialize;

use super::Core;
use crate::error::{CommandResult, blocking};

/// Run `f` with the worktree's checked root, off the async runtime.
async fn with_root<T, F>(core: Core<'_>, worktree: String, f: F) -> CommandResult<T>
where
    F: FnOnce(&alder_core::Alder, &std::path::Path) -> alder_core::Result<T> + Send + 'static,
    T: Send + 'static,
{
    let c = Arc::clone(&core);
    blocking(move || f(&c, &c.authorize(&worktree)?)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_log(
    core: Core<'_>,
    worktree: String,
    scope: LogScope,
    skip: usize,
    limit: usize,
    filter: LogFilter,
) -> CommandResult<history::LogPage> {
    with_root(core, worktree, move |_, root| {
        history::log(root, scope, skip, limit, &filter)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_commit(
    core: Core<'_>,
    worktree: String,
    sha: String,
) -> CommandResult<history::CommitDetail> {
    with_root(core, worktree, move |_, root| history::commit(root, &sha)).await
}

/// A commit's patch; `ignore_whitespace` and `context` are git's `-w` and `-U<n>`.
#[tauri::command(rename_all = "snake_case")]
pub async fn git_patch(
    core: Core<'_>,
    worktree: String,
    sha: String,
    path: Option<String>,
    ignore_whitespace: bool,
    context: Option<u32>,
) -> CommandResult<history::CommitPatch> {
    with_root(core, worktree, move |_, root| {
        let opts = history::PatchOptions {
            ignore_whitespace,
            context,
        };
        history::commit_patch(root, &sha, path.as_deref(), opts)
    })
    .await
}

#[derive(Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FileHistoryPage {
    entries: Vec<history::FileHistoryEntry>,
    more: bool,
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_file_history(
    core: Core<'_>,
    worktree: String,
    path: String,
    skip: usize,
    limit: usize,
) -> CommandResult<FileHistoryPage> {
    with_root(core, worktree, move |_, root| {
        let (entries, more) = history::file_history(root, &path, skip, limit)?;
        Ok(FileHistoryPage { entries, more })
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_compare(
    core: Core<'_>,
    worktree: String,
    base: String,
    target: Option<String>,
    with_uncommitted: bool,
    mode: Option<history::CompareMode>,
) -> CommandResult<history::Compare> {
    with_root(core, worktree, move |_, root| {
        history::compare(
            root,
            &base,
            target.as_deref(),
            with_uncommitted,
            mode.unwrap_or_default(),
        )
    })
    .await
}

/// Where HEAD forked from `base`, and the ids of its own commits since.
#[tauri::command(rename_all = "snake_case")]
pub async fn git_fork_point(
    core: Core<'_>,
    worktree: String,
    base: String,
) -> CommandResult<history::ForkPoint> {
    with_root(core, worktree, move |_, root| {
        history::fork_point(root, &base)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_refs(
    core: Core<'_>,
    worktree: String,
    q: String,
) -> CommandResult<Vec<history::RefLabel>> {
    with_root(core, worktree, move |_, root| history::refs(root, &q, 60)).await
}

#[derive(Serialize, ts_rs::TS)]
#[ts(export)]
pub struct RepoInfo {
    /// https URL of origin, for "open on GitHub / GitLab / CNB".
    web: Option<String>,
    /// Suggested base to compare against (origin/HEAD, main, master).
    default_base: Option<String>,
    /// Current branch vs its upstream (ahead = unpushed, behind = unpulled).
    upstream: Option<history::UpstreamStatus>,
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_repo(core: Core<'_>, worktree: String) -> CommandResult<RepoInfo> {
    with_root(core, worktree, move |_, root| {
        Ok(RepoInfo {
            web: history::remote_web(root),
            default_base: history::default_base(root),
            upstream: history::upstream_status(root),
        })
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_branches(
    core: Core<'_>,
    worktree: String,
    q: String,
) -> CommandResult<Listing<history::BranchInfo>> {
    with_root(core, worktree, move |_, root| {
        let (items, total) = history::branches(root, &q, 500)?;
        Ok(Listing { items, total })
    })
    .await
}

#[derive(Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Listing<T> {
    items: Vec<T>,
    /// Matches before the limit.
    total: usize,
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_remote_branches(
    core: Core<'_>,
    worktree: String,
    q: String,
) -> CommandResult<Listing<history::BranchInfo>> {
    with_root(core, worktree, move |_, root| {
        let (items, total) = history::remote_branches(root, &q, 100)?;
        Ok(Listing { items, total })
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_tags(
    core: Core<'_>,
    worktree: String,
    q: String,
) -> CommandResult<Listing<history::TagInfo>> {
    with_root(core, worktree, move |_, root| {
        let (items, total) = history::tags(root, &q, 100)?;
        Ok(Listing { items, total })
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_stashes(
    core: Core<'_>,
    worktree: String,
) -> CommandResult<Vec<history::StashInfo>> {
    with_root(core, worktree, move |_, root| history::stashes(root)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_reflog(
    core: Core<'_>,
    worktree: String,
    limit: Option<usize>,
) -> CommandResult<Vec<history::ReflogEntry>> {
    with_root(core, worktree, move |_, root| {
        history::reflog(root, limit.unwrap_or(200))
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_tree_entries(
    core: Core<'_>,
    worktree: String,
    revision: String,
    dir: Option<String>,
) -> CommandResult<Vec<fs::DirEntry>> {
    with_root(core, worktree, move |c, root| {
        c.tree_at(root, &revision, dir.as_deref())
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_contributors(
    core: Core<'_>,
    worktree: String,
    days: Option<u32>,
) -> CommandResult<history::Contributors> {
    with_root(core, worktree, move |_, root| {
        history::contributors(root, days)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_line_history(
    core: Core<'_>,
    worktree: String,
    path: String,
    start: u32,
    end: u32,
) -> CommandResult<Vec<history::CommitSummary>> {
    with_root(core, worktree, move |_, root| {
        history::line_history(root, &path, start, end)
    })
    .await
}

/// A file as it was in a revision; `None` when it did not exist there.
#[tauri::command(rename_all = "snake_case")]
pub async fn git_show(
    core: Core<'_>,
    worktree: String,
    revision: String,
    path: String,
) -> CommandResult<Option<fs::FileContent>> {
    with_root(core, worktree, move |c, root| {
        c.file_at(root, &revision, &path)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_blob(
    core: Core<'_>,
    worktree: String,
    oid: String,
) -> CommandResult<fs::FileContent> {
    with_root(core, worktree, move |c, root| c.blob(root, &oid)).await
}

/// A file's diff between two blobs, or a blob and the working tree: a
/// commit's file, a comparison's. A side is a blob id, `worktree` (the
/// working tree's file, new side only) or absent (no such file there).
#[tauri::command(rename_all = "snake_case")]
pub async fn git_blob_diff(
    core: Core<'_>,
    worktree: String,
    path: String,
    old_path: Option<String>,
    old: Option<String>,
    new: Option<String>,
) -> CommandResult<git::FileDiff> {
    let side = |s: Option<String>| match s {
        None => DiffSide::Missing,
        Some(s) if s.is_empty() => DiffSide::Missing,
        Some(s) if s == "worktree" => DiffSide::Worktree,
        Some(oid) => DiffSide::Blob(oid),
    };
    let (old, new) = (side(old), side(new));
    with_root(core, worktree, move |c, root| {
        c.blob_diff(root, &path, old_path.as_deref(), &old, &new)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn git_blame(
    core: Core<'_>,
    worktree: String,
    path: String,
    revision: Option<String>,
    ignore_whitespace: Option<bool>,
    ignore_revs: Option<bool>,
) -> CommandResult<history::Blame> {
    with_root(core, worktree, move |_, root| {
        history::blame(
            root,
            &path,
            revision.as_deref(),
            ignore_whitespace.unwrap_or(true),
            ignore_revs.unwrap_or(true),
        )
    })
    .await
}
