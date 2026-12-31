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
/// Every path of the worktree encoded as raw UTF-8 bytes
/// (`[u64 le version][u8 flags][NUL-separated paths]`), or an empty buffer when
/// it is still version `known`. Skips JSON string escaping and `JSON.parse` on
/// large monorepos.
pub async fn paths(
    core: Core<'_>,
    worktree: String,
    known: Option<u64>,
) -> CommandResult<tauri::ipc::Response> {
    let c = Arc::clone(&core);
    let bytes = blocking(move || {
        let list = c.all_paths(&c.authorize(&worktree)?)?;
        if known == Some(list.version) {
            return Ok(Vec::new());
        }
        Ok(encode_path_list(&list))
    })
    .await?;
    Ok(tauri::ipc::Response::new(bytes))
}

fn encode_path_list(list: &pathlist::PathList) -> Vec<u8> {
    let payload_len: usize = list
        .paths
        .iter()
        .map(|p| p.len() + 1)
        .sum::<usize>()
        .saturating_sub(1);
    let mut buf = Vec::with_capacity(9 + payload_len);
    buf.extend_from_slice(&list.version.to_le_bytes());
    buf.push(u8::from(list.truncated));
    for (i, path) in list.paths.iter().enumerate() {
        if i > 0 {
            buf.push(0);
        }
        buf.extend_from_slice(path.as_bytes());
    }
    buf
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_path_list_header_and_nul_delimited_paths() {
        let empty = pathlist::PathList::from_parts(Vec::new(), false, 12345);
        let bytes = encode_path_list(&empty);
        assert_eq!(bytes.len(), 9);
        assert_eq!(u64::from_le_bytes(bytes[0..8].try_into().unwrap()), 12345);
        assert_eq!(bytes[8], 0);

        let populated = pathlist::PathList::from_parts(
            vec!["a.rs".into(), "src/中文.ts".into(), "empty/".into()],
            true,
            9_007_199_254_740_991,
        );
        let bytes = encode_path_list(&populated);
        assert_eq!(
            u64::from_le_bytes(bytes[0..8].try_into().unwrap()),
            9_007_199_254_740_991
        );
        assert_eq!(bytes[8], 1);
        assert_eq!(
            std::str::from_utf8(&bytes[9..]).unwrap(),
            "a.rs\0src/中文.ts\0empty/"
        );
    }
}
