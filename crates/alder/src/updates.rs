//! Updates from the project's GitHub releases, done by the app on its own.
//!
//! An installed app looks for a newer release shortly after it starts and
//! every few hours (the updater plugin reads `latest.json` of the latest
//! release, `plugins.updater` in `tauri.conf.json`). A newer version is
//! downloaded quietly and kept, checked against the signing key; the page
//! shows that it is ready (`update-state`) and can restart into it
//! (`update_restart`), and otherwise it is installed when the app quits, so
//! the next start is the new version. "Check for Updates…" in the menu looks
//! at once and says what it found in a dialog.

use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::error::{CommandError, CommandResult};
use crate::state::StateFiles;

/// The first check waits for the app to settle; then one every few hours.
const FIRST_CHECK: Duration = Duration::from_secs(10);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// A request that stalls fails, instead of holding up every later check
/// (the updater sets no timeout of its own).
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// Sent to every window when [`UpdateState`] changes.
pub const EVENT: &str = "update-state";

/// Where the next version is, as the page shows it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum UpdateState {
    /// Nothing newer found (or not looked yet).
    #[default]
    Idle,
    /// A newer version is downloading.
    Downloading { version: String },
    /// Downloaded and checked: a restart, or quitting, installs it.
    Ready { version: String, current: String },
}

#[derive(Default)]
pub struct Updates {
    state: Mutex<UpdateState>,
    /// The downloaded update and its bytes, until installed.
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// One check at a time: another that comes meanwhile is dropped.
    checking: tokio::sync::Mutex<()>,
}

impl Updates {
    fn set<R: Runtime>(&self, app: &AppHandle<R>, state: UpdateState) {
        let mut current = self.state.lock();
        if *current != state {
            *current = state.clone();
            drop(current);
            let _ = app.emit(EVENT, state);
        }
    }

    /// Install the downloaded update, if there is one (when the app quits).
    pub fn install_pending(&self) {
        if let Some((update, bytes)) = self.ready.lock().take() {
            tracing::info!(version = %update.version, "installing the update");
            if let Err(e) = update.install(bytes) {
                tracing::error!("installing the update: {e}");
            }
        }
    }
}

/// Said when the app cannot replace itself where it runs.
const READ_ONLY: &str = "Alder 正在从磁盘映像或系统的临时隔离位置运行，在这里无法自动更新。\n\n请退出 Alder，把它拖到“应用程序”文件夹，再从那里打开。";

/// Look in the background, as long as the app runs (installed builds only:
/// a development build is not what the releases replace). An app that runs
/// where it cannot be replaced says so once, and does not look.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    if cfg!(debug_assertions) {
        return;
    }
    if read_only_bundle() {
        tracing::warn!("the app runs from a read-only place: no updates");
        app.dialog()
            .message(READ_ONLY)
            .title("Alder 无法自动更新")
            .kind(MessageDialogKind::Warning)
            .show(|_| {});
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            check(app.clone(), false).await;
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

/// Look for a newer version and download it. `asked`: the user asked (the
/// menu), so a dialog says what was found; a background check that fails
/// (offline) says nothing and the next one tries again.
pub async fn check<R: Runtime>(app: AppHandle<R>, asked: bool) {
    let updates = app.state::<Updates>();
    let say = |kind: MessageDialogKind, text: String| {
        if asked {
            app.dialog()
                .message(text)
                .title("检查更新")
                .kind(kind)
                .show(|_| {});
        }
    };
    if read_only_bundle() {
        return say(MessageDialogKind::Warning, READ_ONLY.to_owned());
    }
    // one check at a time; the one running may be a long download
    let Ok(_one) = updates.checking.try_lock() else {
        let text = match updates.state.lock().clone() {
            UpdateState::Downloading { version } => {
                format!("正在下载 Alder {version}，下载完成后侧边栏底部会出现更新按钮。")
            }
            _ => "正在检查更新，请稍后再试。".to_owned(),
        };
        return say(MessageDialogKind::Info, text);
    };
    let found = match app.updater_builder().timeout(CHECK_TIMEOUT).build() {
        Ok(updater) => updater.check().await,
        Err(e) => Err(e),
    };
    let mut update = match found {
        Ok(Some(update)) => update,
        Ok(None) => {
            let version = app.package_info().version.to_string();
            return say(
                MessageDialogKind::Info,
                format!("Alder {version} 已是最新版本。"),
            );
        }
        Err(e) => {
            tracing::warn!("checking for updates: {e}");
            return say(MessageDialogKind::Error, format!("检查更新失败：{e}"));
        }
    };
    let downloaded = |version: &str| {
        format!("Alder {version} 已下载。点侧边栏底部的更新按钮重启，或退出时自动安装。")
    };
    let ready = updates
        .ready
        .lock()
        .as_ref()
        .is_some_and(|(r, _)| r.version == update.version);
    if ready {
        return say(MessageDialogKind::Info, downloaded(&update.version));
    }
    let version = update.version.clone();
    update.timeout = Some(DOWNLOAD_TIMEOUT);
    updates.set(
        &app,
        UpdateState::Downloading {
            version: version.clone(),
        },
    );
    match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => {
            tracing::info!(%version, "update downloaded");
            let current = update.current_version.clone();
            *updates.ready.lock() = Some((update, bytes));
            say(MessageDialogKind::Info, downloaded(&version));
            updates.set(&app, UpdateState::Ready { version, current });
        }
        Err(e) => {
            tracing::warn!(%version, "downloading the update: {e}");
            // an update downloaded before stays ready
            let state = match updates.ready.lock().as_ref() {
                Some((r, _)) => UpdateState::Ready {
                    version: r.version.clone(),
                    current: r.current_version.clone(),
                },
                None => UpdateState::Idle,
            };
            updates.set(&app, state);
            say(MessageDialogKind::Error, format!("下载更新失败：{e}"));
        }
    }
}

/// Whether the app runs from a read-only place, where an update cannot
/// replace it: a disk image it was opened from, or the read-only copy macOS
/// runs of a downloaded app that was not moved out of its folder first (App
/// Translocation). Installing would fail there, and only in the log.
fn read_only_bundle() -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStrExt;
        // …/Alder.app/Contents/MacOS/alder
        let Some(bundle) = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.ancestors().nth(3).map(|p| p.to_path_buf()))
        else {
            return false;
        };
        let Ok(path) = std::ffi::CString::new(bundle.as_os_str().as_bytes()) else {
            return false;
        };
        let mut fs = std::mem::MaybeUninit::<libc::statfs>::uninit();
        // SAFETY: a valid C string, and a buffer statfs fills when it returns 0
        if unsafe { libc::statfs(path.as_ptr(), fs.as_mut_ptr()) } != 0 {
            return false;
        }
        let flags = unsafe { fs.assume_init() }.f_flags;
        flags & libc::MNT_RDONLY as u32 != 0
    }
    #[cfg(not(target_os = "macos"))]
    false
}

#[tauri::command]
pub fn update_state(updates: tauri::State<'_, Updates>) -> UpdateState {
    updates.state.lock().clone()
}

/// Install the downloaded update and start the new version.
#[tauri::command]
pub async fn update_restart<R: Runtime>(app: AppHandle<R>) -> CommandResult<()> {
    let updates = app.state::<Updates>();
    let Some((update, bytes)) = updates.ready.lock().take() else {
        return Err(CommandError::bad_request("no update is ready"));
    };
    // restarting skips the usual exit, which writes what is still pending
    app.state::<std::sync::Arc<StateFiles>>().flush();
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(std::io::Error::other)?
        .map_err(|e| {
            tracing::error!("installing the update: {e}");
            // the next check downloads it again
            updates.set(&app, UpdateState::Idle);
            CommandError::from(std::io::Error::other(e))
        })?;
    app.restart()
}
