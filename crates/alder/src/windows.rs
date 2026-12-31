//! Windows and the menu bar.

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, Runtime, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

/// Run in every page before its own scripts: the styles need the platform
/// before the first paint (on macOS the title bar leaves room for the
/// window buttons).
const PLATFORM_SCRIPT: &str = concat!(
    "document.documentElement.dataset.platform = ",
    "navigator.userAgent.includes('Mac') ? 'macos' : 'other';"
);

/// How long a new window waits, hidden, for its page to show it.
const SHOW_AFTER: Duration = Duration::from_secs(3);

/// Whether this process is running an automated E2E test in silent background
/// mode (hidden window, no focus stealing). Pass `E2E_SHOW_WINDOW=1` to view.
fn e2e_headless() -> bool {
    cfg!(feature = "e2e") && std::env::var_os("E2E_SHOW_WINDOW").is_none()
}

/// Open a new window on the start page. Each window has its own view (its
/// location); everything saved is shared.
///
/// The window starts hidden and the page shows it once it has drawn in its
/// theme (`components/show-window.tsx`): the webview is white until then,
/// which flashed in the dark theme. Should the page never get that far, the
/// window shows anyway shortly after.
pub fn open<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    // the first window keeps one label, so its size and position are restored
    let label = if app.webview_windows().is_empty() {
        "main".to_owned()
    } else {
        format!("window-{}", NEXT.fetch_add(1, Ordering::Relaxed))
    };
    let headless = e2e_headless();
    // Hidden WKWebView suspends requestAnimationFrame; back it with a single coalesced
    // 32ms timer in headless E2E so libraries that schedule DOM work via rAF (e.g.
    // @pierre/diffs edit) run identically to a visible window without spamming timers.
    let init_script = if headless {
        format!(
            "{PLATFORM_SCRIPT}window.__alderE2EHeadless=true;\
             (()=>{{let q=new Map(),n=1,t=0;\
             window.requestAnimationFrame=(cb)=>{{const id=n++;q.set(id,cb);\
             if(!t)t=window.setTimeout(()=>{{t=0;const r=q;q=new Map();const now=performance.now();\
             for(const f of r.values()){{try{{f(now);}}catch{{}}}}}},32);return id;}};\
             window.cancelAnimationFrame=(id)=>{{q.delete(id);}};}})();"
        )
    } else {
        PLATFORM_SCRIPT.to_owned()
    };
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("Alder")
        .inner_size(1440.0, 900.0)
        .min_inner_size(720.0, 480.0)
        .zoom_hotkeys_enabled(true)
        // Always start hidden; in headless E2E mode the window stays hidden
        // forever with Accessory policy so it never appears or steals focus/cursor.
        .visible(false)
        .focused(!headless)
        .initialization_script(&init_script);
    // the page draws the title bar, around the window buttons (globals.css `.title-bar`)
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 22.0));
    let window = builder.build()?;
    if !headless {
        let late = window.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(SHOW_AFTER).await;
            if !late.is_visible().unwrap_or(true) {
                tracing::warn!(window = late.label(), "the page did not show its window");
                let _ = late.show();
            }
        });
    }
    Ok(window)
}

/// Bring the app forward: its last window, or a new one when none is open
/// (another launch of the app, which the single-instance lock turned away;
/// the Dock icon clicked while every window is minimized).
#[cfg_attr(all(debug_assertions, not(target_os = "macos")), allow(dead_code))]
pub fn focus<R: Runtime>(app: &AppHandle<R>) {
    let window = app.webview_windows().into_values().next();
    match window {
        Some(w) => {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        None => {
            if let Err(e) = open(app) {
                tracing::error!("opening a window: {e}");
            }
        }
    }
}

pub const NEW_WINDOW: &str = "new-window";
pub const CLOSE_WINDOW: &str = "close-window";
pub const CHECK_UPDATE: &str = "check-update";
pub const QUIT_APP: &str = "quit";

/// Menu items the page carries out, in the window that has the focus: the
/// app sends their id as the `menu` event (`web/src/modules/workbench/use-menu.ts`).
const PAGE_ITEMS: [&str; 6] = [
    "quick-open",
    "save",
    "open-project",
    "settings",
    "toggle-live",
    "close-tab",
];

/// The event the page's menu items are sent as.
const MENU_EVENT: &str = "menu";

/// The menu bar: the standard items (the Edit menu is what makes copy and
/// paste work in the page), a new window, "check for updates", and the
/// page's own commands (quick open, open a project, settings, pausing live
/// updates, saving the edited file), which the page has no buttons for.
pub fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let sep = || PredefinedMenuItem::separator(app);
    let app_menu = Submenu::with_items(
        app,
        "Alder",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("关于 Alder"), None)?,
            &MenuItem::with_id(app, CHECK_UPDATE, "检查更新…", true, None::<&str>)?,
            &sep()?,
            &MenuItem::with_id(app, "settings", "设置…", true, Some("CmdOrCtrl+,"))?,
            &sep()?,
            &PredefinedMenuItem::services(app, Some("服务"))?,
            &sep()?,
            &PredefinedMenuItem::hide(app, Some("隐藏 Alder"))?,
            &PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?,
            &PredefinedMenuItem::show_all(app, Some("全部显示"))?,
            &sep()?,
            &MenuItem::with_id(app, QUIT_APP, "退出 Alder", true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "文件",
        true,
        &[
            &MenuItem::with_id(app, NEW_WINDOW, "新建窗口", true, Some("CmdOrCtrl+N"))?,
            &MenuItem::with_id(app, "open-project", "打开项目…", true, Some("CmdOrCtrl+O"))?,
            &sep()?,
            &MenuItem::with_id(app, "quick-open", "快速打开…", true, Some("CmdOrCtrl+P"))?,
            &sep()?,
            &MenuItem::with_id(app, "save", "保存", true, Some("CmdOrCtrl+S"))?,
            &sep()?,
            &MenuItem::with_id(app, "close-tab", "关闭标签页", true, Some("CmdOrCtrl+W"))?,
            &MenuItem::with_id(
                app,
                CLOSE_WINDOW,
                "关闭窗口",
                true,
                Some("CmdOrCtrl+Shift+W"),
            )?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("撤销"))?,
            &PredefinedMenuItem::redo(app, Some("重做"))?,
            &sep()?,
            &PredefinedMenuItem::cut(app, Some("剪切"))?,
            &PredefinedMenuItem::copy(app, Some("拷贝"))?,
            &PredefinedMenuItem::paste(app, Some("粘贴"))?,
            &PredefinedMenuItem::select_all(app, Some("全选"))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "显示",
        true,
        &[
            &MenuItem::with_id(
                app,
                "toggle-live",
                "暂停 / 继续实时更新",
                true,
                Some("CmdOrCtrl+Shift+L"),
            )?,
            &sep()?,
            &PredefinedMenuItem::fullscreen(app, Some("进入全屏幕"))?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "窗口",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("最小化"))?,
            &PredefinedMenuItem::maximize(app, Some("缩放"))?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

pub fn on_menu<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match id {
        NEW_WINDOW => {
            if let Err(e) = open(app) {
                tracing::error!("opening a window: {e}");
            }
        }
        CLOSE_WINDOW => {
            let focused = app
                .webview_windows()
                .into_values()
                .find(|w| w.is_focused().unwrap_or(false));
            if let Some(w) = focused {
                let _ = w.close();
            }
        }
        CHECK_UPDATE => {
            tauri::async_runtime::spawn(crate::updates::check(app.clone(), true));
        }
        QUIT_APP => {
            let target_win = app
                .webview_windows()
                .into_values()
                .find(|w| w.is_focused().unwrap_or(false))
                .or_else(|| app.webview_windows().into_values().next());
            match target_win {
                Some(w) => {
                    let target = EventTarget::webview_window(w.label());
                    if let Err(e) = app.emit_to(target, MENU_EVENT, QUIT_APP) {
                        tracing::error!("sending quit to window: {e}");
                        app.exit(0);
                    }
                }
                None => {
                    app.exit(0);
                }
            }
        }
        id if PAGE_ITEMS.contains(&id) => {
            let focused = app
                .webview_windows()
                .into_values()
                .find(|w| w.is_focused().unwrap_or(false));
            if let Some(w) = focused {
                let target = EventTarget::webview_window(w.label());
                if let Err(e) = app.emit_to(target, MENU_EVENT, id) {
                    tracing::error!("sending the menu item {id} to its window: {e}");
                }
            }
        }
        _ => {}
    }
}
