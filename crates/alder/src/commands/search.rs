//! Content search. The page cancels a search it no longer needs (a newer
//! query, a closed view) by its id, which stops the walk; a page that
//! reloads or a window that closes cancels its own.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use alder_core::search::{SearchQuery, SearchResult};
use parking_lot::Mutex;
use tauri::{State, Webview};

use super::Core;
use crate::error::{CommandResult, blocking};

/// The searches running now, by the id the page gave them, with the
/// webview that asked and the flag that stops each.
#[derive(Default)]
pub struct Searches(Mutex<HashMap<String, (String, Arc<AtomicBool>)>>);

impl Searches {
    /// Register a cancellable operation for `webview` and return its cancel flag + cleanup guard.
    pub(crate) fn start(&self, id: String, webview: &str) -> (Arc<AtomicBool>, Running<'_>) {
        let cancel = Arc::new(AtomicBool::new(false));
        self.0
            .lock()
            .insert(id.clone(), (webview.to_owned(), cancel.clone()));
        (cancel, Running { searches: self, id })
    }

    /// Stop every search of a webview: no one is left to read the answer.
    pub fn drop_webview(&self, label: &str) {
        for (webview, cancel) in self.0.lock().values() {
            if webview == label {
                cancel.store(true, Ordering::Relaxed);
            }
        }
    }
}

/// Forgets the search when it ends, however it ends.
pub(crate) struct Running<'a> {
    searches: &'a Searches,
    id: String,
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.searches.0.lock().remove(&self.id);
    }
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "snake_case")]
pub async fn search(
    core: Core<'_>,
    searches: State<'_, Searches>,
    webview: Webview,
    id: String,
    worktree: String,
    q: String,
    regex: bool,
    case_sensitive: bool,
    whole_word: bool,
    dir: Option<String>,
    path_filter: Option<String>,
    changed_only: Option<bool>,
) -> CommandResult<SearchResult> {
    let (cancel, _running) = searches.start(id, webview.label());
    let query = SearchQuery {
        q,
        regex,
        case_sensitive,
        whole_word,
        dir,
        path_filter,
        changed_only: changed_only.unwrap_or(false),
    };
    let c = Arc::clone(&core);
    blocking(move || c.search(&c.authorize(&worktree)?, &query, &cancel)).await
}

#[tauri::command(rename_all = "snake_case")]
pub fn search_cancel(searches: State<'_, Searches>, id: String) {
    if let Some((_, cancel)) = searches.0.lock().get(&id) {
        cancel.store(true, Ordering::Relaxed);
    }
}
