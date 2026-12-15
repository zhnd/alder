//! Projects, worktrees and a worktree's files: the path list, one directory,
//! one file, git status and a file's diff against HEAD; and the editor's and
//! file tree's changes: saving a file, creating, renaming and trashing.

use std::path::PathBuf;
use std::sync::Arc;

use alder_core::projects::Project;
use alder_core::worktree::Worktree;
use alder_core::{fs, fuzzy, git, linediff, pathlist};

use super::Core;
use crate::error::{CommandResult, blocking};

/// The project at a path (any folder inside it): an error when the folder is
/// gone or not in a git repository. `~/` stands for the home folder, as typed.
#[tauri::command(rename_all = "snake_case")]
pub async fn project(core: Core<'_>, path: String) -> CommandResult<Project> {
    let c = Arc::clone(&core);
    let path = expand_tilde(PathBuf::from(path));
    blocking(move || c.project(&path)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn worktrees(core: Core<'_>, project: String) -> CommandResult<Vec<Worktree>> {
    let c = Arc::clone(&core);
    blocking(move || c.worktrees(project.as_ref())).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn tree(
    core: Core<'_>,
    worktree: String,
    path: String,
) -> CommandResult<Vec<fs::DirEntry>> {
    let c = Arc::clone(&core);
    blocking(move || c.list_dir(&c.authorize(&worktree)?, &path)).await
}

#[tauri::command(rename_all = "snake_case")]
/// Every path of the worktree; `None` when it is still the list of version
/// `known`, the one the page already has (most file events change no path,
/// and the list of a large worktree is megabytes).
pub async fn paths(
    core: Core<'_>,
    worktree: String,
    known: Option<u64>,
) -> CommandResult<Option<Arc<pathlist::PathList>>> {
    let c = Arc::clone(&core);
    blocking(move || {
        let list = c.all_paths(&c.authorize(&worktree)?)?;
        Ok((known != Some(list.version)).then_some(list))
    })
    .await
}

/// Fuzzy-search worktree file paths in Rust so Quick Open avoids loading
/// hundreds of thousands of paths into the webview.
#[tauri::command(rename_all = "snake_case")]
pub async fn fuzzy_paths(
    core: Core<'_>,
    worktree: String,
    query: String,
    limit: Option<usize>,
) -> CommandResult<fuzzy::FuzzyPathResult> {
    let c = Arc::clone(&core);
    blocking(move || c.fuzzy_paths(&c.authorize(&worktree)?, &query, limit.unwrap_or(60))).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn file(
    core: Core<'_>,
    worktree: String,
    path: String,
) -> CommandResult<fs::FileContent> {
    let c = Arc::clone(&core);
    blocking(move || c.read_file(&c.authorize(&worktree)?, &path)).await
}

/// Save a file's text from the editor: an existing file only, never in `.git`.
/// With `expected` (the text the edits started from), it fails with the code
/// `file_changed` when the file no longer reads as that.
#[tauri::command(rename_all = "snake_case")]
pub async fn write_file(
    core: Core<'_>,
    worktree: String,
    path: String,
    content: String,
    expected: Option<String>,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    blocking(move || {
        c.write_file(
            &c.authorize(&worktree)?,
            &path,
            &content,
            expected.as_deref(),
        )
    })
    .await
}

/// Create an empty file from the file tree.
#[tauri::command(rename_all = "snake_case")]
pub async fn create_file(core: Core<'_>, worktree: String, path: String) -> CommandResult<()> {
    let c = Arc::clone(&core);
    blocking(move || c.create_file(&c.authorize(&worktree)?, &path)).await
}

/// Create a folder from the file tree.
#[tauri::command(rename_all = "snake_case")]
pub async fn create_dir(core: Core<'_>, worktree: String, path: String) -> CommandResult<()> {
    let c = Arc::clone(&core);
    blocking(move || c.create_dir(&c.authorize(&worktree)?, &path)).await
}

/// Rename or move a file or folder from the file tree.
#[tauri::command(rename_all = "snake_case")]
pub async fn rename_path(
    core: Core<'_>,
    worktree: String,
    from: String,
    to: String,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    blocking(move || c.rename_path(&c.authorize(&worktree)?, &from, &to)).await
}

/// Move files and folders to the system trash from the file tree.
#[tauri::command(rename_all = "snake_case")]
pub async fn trash_paths(
    core: Core<'_>,
    worktree: String,
    paths: Vec<String>,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    // an end-to-end test instance trashes into its own folder, not the user's trash
    let instead: Option<PathBuf> = if cfg!(feature = "e2e") {
        std::env::var_os("ALDER_E2E_TRASH").map(PathBuf::from)
    } else {
        None
    };
    blocking(move || c.trash_paths(&c.authorize(&worktree)?, &paths, instead.as_deref())).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn changes(core: Core<'_>, worktree: String) -> CommandResult<Arc<Vec<git::Change>>> {
    let c = Arc::clone(&core);
    blocking(move || c.changes(&c.authorize(&worktree)?)).await
}

/// The working tree's file against HEAD, with the lines that changed.
#[tauri::command(rename_all = "snake_case")]
pub async fn diff(
    core: Core<'_>,
    worktree: String,
    path: String,
    old_path: Option<String>,
) -> CommandResult<git::FileDiff> {
    let c = Arc::clone(&core);
    blocking(move || c.diff(&c.authorize(&worktree)?, &path, old_path.as_deref())).await
}

/// Only the changed line blocks against HEAD (for the source view's gutter bars),
/// without sending old/new file texts over IPC.
#[tauri::command(rename_all = "snake_case")]
pub async fn line_changes(
    core: Core<'_>,
    worktree: String,
    path: String,
    old_path: Option<String>,
) -> CommandResult<Option<linediff::LineChanges>> {
    let c = Arc::clone(&core);
    blocking(move || c.line_changes(&c.authorize(&worktree)?, &path, old_path.as_deref())).await
}

/// `~/code/app` -> `$HOME/code/app`.
fn expand_tilde(path: PathBuf) -> PathBuf {
    match (path.strip_prefix("~"), std::env::home_dir()) {
        (Ok(rest), Some(home)) => home.join(rest),
        _ => path,
    }
}
