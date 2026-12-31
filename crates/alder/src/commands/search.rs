//! Content search. The page cancels a search it no longer needs (a newer
//! query, a closed view) by its id, which stops the walk; a page that
//! reloads or a window that closes cancels its own.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use alder_core::search::{SearchQuery, SearchResult};
use parking_lot::Mutex;
use tauri::{State, Webview};

use super::Core;
use crate::error::{CommandResult, blocking};

struct ActiveSearch {
    token: u64,
    cancel: Arc<AtomicBool>,
}

/// The searches running now, keyed by `(webview_label, id)` with a monotonic
/// token so overlapping operations with the same id cancel the older one
/// cleanly and an older `Running::drop` never removes a newer entry.
#[derive(Default)]
pub struct Searches {
    next_token: AtomicU64,
    active: Mutex<HashMap<(String, String), ActiveSearch>>,
}

impl Searches {
    /// Register a cancellable operation for `webview` and return its cancel flag + cleanup guard.
    pub(crate) fn start(&self, id: String, webview: &str) -> (Arc<AtomicBool>, Running<'_>) {
        let token = self.next_token.fetch_add(1, Ordering::Relaxed) + 1;
        let cancel = Arc::new(AtomicBool::new(false));
        let key = (webview.to_owned(), id);
        if let Some(prev) = self.active.lock().insert(
            key.clone(),
            ActiveSearch {
                token,
                cancel: cancel.clone(),
            },
        ) {
            prev.cancel.store(true, Ordering::Relaxed);
        }
        (
            cancel,
            Running {
                searches: self,
                key,
                token,
            },
        )
    }

    /// Stop every search of a webview: no one is left to read the answer.
    pub fn drop_webview(&self, label: &str) {
        for ((webview, _), entry) in self.active.lock().iter() {
            if webview == label {
                entry.cancel.store(true, Ordering::Relaxed);
            }
        }
    }
}

/// Forgets the search when it ends, however it ends.
pub(crate) struct Running<'a> {
    searches: &'a Searches,
    key: (String, String),
    token: u64,
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        let mut active = self.searches.active.lock();
        if active.get(&self.key).is_some_and(|e| e.token == self.token) {
            active.remove(&self.key);
        }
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
pub fn search_cancel(searches: State<'_, Searches>, webview: Webview, id: String) {
    if let Some(entry) = searches
        .active
        .lock()
        .get(&(webview.label().to_owned(), id))
    {
        entry.cancel.store(true, Ordering::Relaxed);
    }
}
