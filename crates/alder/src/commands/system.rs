//! The machine the app runs on: "reveal in Finder" and the installed fonts.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use super::Core;
use crate::error::{CommandError, CommandResult, blocking};
use crate::state::StateFiles;

const ICON_DARK: &[u8] = include_bytes!("../../icons/icon.png");
const ICON_LIGHT: &[u8] = include_bytes!("../../icons/icon-light.png");
/// 0 = unset, 1 = light, 2 = dark
static LAST_ICON: AtomicU8 = AtomicU8::new(0);

/// Select a worktree's file in Finder (the OS file manager).
#[tauri::command(rename_all = "snake_case")]
pub async fn reveal(
    app: AppHandle,
    core: Core<'_>,
    worktree: String,
    path: String,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    let target =
        blocking(move || alder_core::paths::resolve_existing(&c.authorize(&worktree)?, &path))
            .await?;
    app.opener()
        .reveal_item_in_dir(target)
        .map_err(|e| CommandError::from(std::io::Error::other(e)))
}

/// A font family installed on this machine.
#[derive(Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FontFamily {
    name: String,
    /// Every glyph is as wide as the others: offered for code first.
    mono: bool,
}

/// Flush any pending state files (including hot-exit drafts) and exit the app.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.state::<Arc<StateFiles>>().flush();
    app.exit(0);
}

/// Switch the running application's Dock / taskbar icon between light and dark
/// variants to follow the active UI theme.
#[tauri::command]
pub fn set_app_icon(app: AppHandle, dark: bool) -> CommandResult<()> {
    // Headless E2E runs stay invisible (ActivationPolicy::Accessory) and never touch the Dock.
    if cfg!(feature = "e2e") {
        let _ = (app, dark);
        return Ok(());
    }
    let next = if dark { 2 } else { 1 };
    if LAST_ICON.swap(next, Ordering::Relaxed) == next {
        return Ok(());
    }
    let bytes = if dark { ICON_DARK } else { ICON_LIGHT };
    apply_app_icon(&app, bytes)
}

#[cfg(target_os = "macos")]
fn apply_app_icon(app: &AppHandle, bytes: &'static [u8]) -> CommandResult<()> {
    use std::ffi::c_void;

    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};

    app.run_on_main_thread(move || unsafe {
        let data_alloc: *mut AnyObject = msg_send![class!(NSData), alloc];
        let data: *mut AnyObject = msg_send![
            data_alloc,
            initWithBytesNoCopy: bytes.as_ptr().cast::<c_void>(),
            length: bytes.len(),
            freeWhenDone: Bool::NO
        ];
        if data.is_null() {
            return;
        }
        let img_alloc: *mut AnyObject = msg_send![class!(NSImage), alloc];
        let image: *mut AnyObject = msg_send![img_alloc, initWithData: data];
        let _: () = msg_send![data, release];
        if !image.is_null() {
            let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let _: () = msg_send![ns_app, setApplicationIconImage: image];
            let _: () = msg_send![image, release];
        }
    })
    .map_err(|e| CommandError::from(std::io::Error::other(e)))
}

#[cfg(not(target_os = "macos"))]
fn apply_app_icon(app: &AppHandle, bytes: &'static [u8]) -> CommandResult<()> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::ALPHA);
    let mut reader = decoder
        .read_info()
        .map_err(|e| CommandError::from(std::io::Error::other(e)))?;
    let mut buf = vec![0; reader.output_buffer_size().unwrap_or(0)];
    let info = reader
        .next_frame(&mut buf)
        .map_err(|e| CommandError::from(std::io::Error::other(e)))?;
    buf.truncate(info.buffer_size());
    let icon = tauri::image::Image::new_owned(buf, info.width, info.height);
    for window in app.webview_windows().values() {
        let _ = window.set_icon(icon.clone());
    }
    Ok(())
}

/// The installed font families, by name. Read once per run (a few hundred
/// milliseconds), off the async runtime.
#[tauri::command]
pub async fn fonts() -> CommandResult<Vec<FontFamily>> {
    static FONTS: OnceLock<Vec<FontFamily>> = OnceLock::new();
    blocking(|| Ok(FONTS.get_or_init(read_fonts).clone())).await
}

fn read_fonts() -> Vec<FontFamily> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let mut families: BTreeMap<String, bool> = BTreeMap::new();
    for face in db.faces() {
        let Some((name, _)) = face.families.first() else {
            continue;
        };
        // hidden system fonts (".SF NS") are not meant for pages
        if name.is_empty() || name.starts_with('.') {
            continue;
        }
        *families.entry(name.clone()).or_default() |= face.monospaced;
    }
    families
        .into_iter()
        .map(|(name, mono)| FontFamily { name, mono })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{ICON_DARK, ICON_LIGHT};

    #[test]
    fn embedded_icons_are_valid_pngs() {
        const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
        assert!(ICON_DARK.starts_with(PNG_MAGIC));
        assert!(ICON_LIGHT.starts_with(PNG_MAGIC));
        assert_ne!(ICON_DARK, ICON_LIGHT);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_nsimage_decodes_both_embedded_icons() {
        use std::ffi::c_void;

        use objc2::runtime::{AnyObject, Bool};
        use objc2::{class, msg_send};

        for bytes in [ICON_DARK, ICON_LIGHT] {
            unsafe {
                let data_alloc: *mut AnyObject = msg_send![class!(NSData), alloc];
                let data: *mut AnyObject = msg_send![
                    data_alloc,
                    initWithBytesNoCopy: bytes.as_ptr().cast::<c_void>(),
                    length: bytes.len(),
                    freeWhenDone: Bool::NO
                ];
                assert!(!data.is_null());
                let img_alloc: *mut AnyObject = msg_send![class!(NSImage), alloc];
                let image: *mut AnyObject = msg_send![img_alloc, initWithData: data];
                let _: () = msg_send![data, release];
                assert!(!image.is_null(), "NSImage failed to decode embedded PNG");
                let _: () = msg_send![image, release];
            }
        }
    }
}
