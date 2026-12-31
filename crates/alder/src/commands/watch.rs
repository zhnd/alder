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
/// A per-webview generation counter closes the race where a webview reloads or
/// closes while `watch()` is awaiting `blocking(...)`.
#[derive(Default)]
pub struct Watches {
    next: AtomicU64,
    inner: Arc<Mutex<WatchesInner>>,
}

#[derive(Default)]
struct WatchesInner {
    subs: HashMap<u64, Subscription>,
    generations: HashMap<String, u64>,
}

struct Subscription {
    webview: String,
    task: JoinHandle<()>,
}

impl Watches {
    fn start_generation(&self, label: &str) -> u64 {
        let mut guard = self.inner.lock();
        *guard.generations.entry(label.to_owned()).or_insert(1)
    }

    /// End every subscription of a webview that is reloading (its channels are
    /// gone with the old page) and bump its generation to cancel in-flight starts.
    pub fn drop_webview(&self, label: &str) {
        let mut guard = self.inner.lock();
        let entry = guard.generations.entry(label.to_owned()).or_insert(1);
        *entry = entry.wrapping_add(1);
        guard.subs.retain(|_, s| {
            let keep = s.webview != label;
            if !keep {
                s.task.abort();
            }
            keep
        });
    }

    /// Permanently end every subscription of a destroyed window and drop its
    /// generation entry so closed windows never accumulate in memory.
    pub fn destroy_webview(&self, label: &str) {
        let mut guard = self.inner.lock();
        guard.generations.remove(label);
        guard.subs.retain(|_, s| {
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
    let label = webview.label().to_owned();
    let generation = watches.start_generation(&label);
    let c = Arc::clone(&core);
    let watch = blocking(move || c.watch(&c.authorize(&worktree)?)).await?;
    let mut guard = watches.inner.lock();
    if guard.generations.get(&label).copied() != Some(generation) {
        // Webview reloaded or closed while watch() was starting: drop immediately instead of leaking
        return Ok(0);
    }
    let id = watches.next.fetch_add(1, Ordering::Relaxed) + 1;
    let cleanup = Arc::downgrade(&watches.inner);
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
        if let Some(inner) = cleanup.upgrade() {
            inner.lock().subs.remove(&id);
        }
    });
    guard.subs.insert(
        id,
        Subscription {
            webview: label,
            task,
        },
    );
    Ok(id)
}

#[tauri::command(rename_all = "snake_case")]
pub fn unwatch(watches: State<'_, Watches>, id: u64) {
    if let Some(s) = watches.inner.lock().subs.remove(&id) {
        s.task.abort();
    }
}
