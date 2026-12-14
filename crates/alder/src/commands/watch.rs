//! The live change stream: a window subscribes to a worktree and receives
//! each change over a channel until it unsubscribes, reloads or closes.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use alder_core::watch::{ChangeEvent, ChangeScope};
use parking_lot::Mutex;
use tauri::async_runtime::JoinHandle;
use tauri::ipc::Channel;
use tauri::{State, Webview};
use tokio::sync::broadcast::error::RecvError;

use super::Core;
use crate::error::{CommandResult, blocking};

/// Every subscription, by id, with the webview it delivers to.
#[derive(Default)]
pub struct Watches {
    next: AtomicU64,
    subs: Mutex<HashMap<u64, Subscription>>,
}

struct Subscription {
    webview: String,
    task: JoinHandle<()>,
}

impl Watches {
    /// End every subscription of a webview: it is loading a new page (its
    /// channels are gone with the old one) or it closed.
    pub fn drop_webview(&self, label: &str) {
        self.subs.lock().retain(|_, s| {
            let keep = s.webview != label;
            if !keep {
                s.task.abort();
            }
            keep
        });
    }
}

/// Start sending the worktree's changes to `on_event`; returns the id to
/// pass to [`unwatch`]. Payloads stay small: the page refetches what it shows.
#[tauri::command(rename_all = "snake_case")]
pub async fn watch(
    core: Core<'_>,
    watches: State<'_, Watches>,
    webview: Webview,
    worktree: String,
    on_event: Channel<ChangeEvent>,
) -> CommandResult<u64> {
    let c = Arc::clone(&core);
    let watch = blocking(move || c.watch(&c.authorize(&worktree)?)).await?;
    let mut rx = watch.subscribe();
    let task = tauri::async_runtime::spawn(async move {
        let _alive = watch; // the subscription owns the watch: ending it stops watching
        loop {
            let ev = match rx.recv().await {
                Ok(ev) => ev,
                // fell behind: the page refetches everything
                Err(RecvError::Lagged(_)) => ChangeEvent {
                    scope: ChangeScope::Resync,
                    paths: None,
                },
                Err(RecvError::Closed) => break,
            };
            if on_event.send(ev).is_err() {
                break;
            }
        }
    });
    let id = watches.next.fetch_add(1, Ordering::Relaxed) + 1;
    watches.subs.lock().insert(
        id,
        Subscription {
            webview: webview.label().to_owned(),
            task,
        },
    );
    Ok(id)
}

#[tauri::command(rename_all = "snake_case")]
pub fn unwatch(watches: State<'_, Watches>, id: u64) {
    if let Some(s) = watches.subs.lock().remove(&id) {
        s.task.abort();
    }
}
