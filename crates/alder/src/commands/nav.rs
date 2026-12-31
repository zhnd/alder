//! Code navigation commands (`goto_definition`, `find_references`) powered by
//! Tree-sitter AST analysis, config-aware import resolution, and ranked ripgrep fallback.

use std::sync::Arc;

use alder_core::nav::{DefinitionResult, NavRequest, OutlineSymbol, ReferencesResult};
use tauri::{State, Webview};

use super::Core;
use super::search::Searches;
use crate::error::{CommandResult, blocking};

#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "snake_case")]
pub async fn goto_definition(
    core: Core<'_>,
    searches: State<'_, Searches>,
    webview: Webview,
    id: String,
    worktree: String,
    path: String,
    line: u64,
    col: u32,
    token: Option<String>,
    content: Option<String>,
) -> CommandResult<DefinitionResult> {
    let (cancel, _running) = searches.start(id, webview.label());
    let req = NavRequest {
        path,
        line,
        col,
        token,
        content,
    };
    let c = Arc::clone(&core);
    blocking(move || c.goto_definition(&c.authorize(&worktree)?, &req, &cancel)).await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "snake_case")]
pub async fn find_references(
    core: Core<'_>,
    searches: State<'_, Searches>,
    webview: Webview,
    id: String,
    worktree: String,
    path: String,
    line: u64,
    col: u32,
    token: Option<String>,
    content: Option<String>,
) -> CommandResult<ReferencesResult> {
    let (cancel, _running) = searches.start(id, webview.label());
    let req = NavRequest {
        path,
        line,
        col,
        token,
        content,
    };
    let c = Arc::clone(&core);
    blocking(move || c.find_references(&c.authorize(&worktree)?, &req, &cancel)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn file_symbols(
    core: Core<'_>,
    worktree: String,
    path: String,
    content: Option<String>,
) -> CommandResult<Vec<OutlineSymbol>> {
    let c = Arc::clone(&core);
    blocking(move || c.file_symbols(&c.authorize(&worktree)?, &path, content.as_deref())).await
}
