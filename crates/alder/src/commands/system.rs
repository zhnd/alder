//! The machine the app runs on: "reveal in Finder" and the installed fonts.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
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

/// Open an external terminal application at a folder (or a file's parent folder)
/// inside an authorized worktree. Only allowlisted terminal identifiers are accepted.
#[tauri::command(rename_all = "snake_case")]
pub async fn open_terminal(
    core: Core<'_>,
    worktree: String,
    path: String,
    terminal: String,
) -> CommandResult<()> {
    let c = Arc::clone(&core);
    blocking(move || {
        let root = c.authorize(&worktree)?;
        let target = if path.is_empty() || path == "." {
            root
        } else {
            alder_core::paths::resolve_existing(&root, &path)?
        };
        let dir = if !target.is_dir() {
            target.parent().map(Path::to_path_buf).unwrap_or(target)
        } else {
            target
        };
        launch_terminal(&dir, &terminal)
    })
    .await
}

#[cfg(target_os = "windows")]
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{unc}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

fn launch_terminal(dir: &Path, terminal: &str) -> alder_core::Result<()> {
    use std::process::Command;

    #[cfg(target_os = "macos")]
    {
        let app_name = match terminal {
            "terminal" | "default" => "Terminal",
            "iterm" => "iTerm",
            "ghostty" => "Ghostty",
            "warp" => "Warp",
            "kitty" => "kitty",
            "alacritty" => "Alacritty",
            other => {
                return Err(alder_core::Error::BadRequest(format!(
                    "unsupported terminal: {other}"
                )));
            }
        };
        let out = Command::new("open")
            .args(["-a", app_name, "--"])
            .arg(dir)
            .output()?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            if stderr.contains("Unable to find application") {
                return Err(alder_core::Error::NotFound(format!(
                    "未找到终端应用 {app_name}"
                )));
            }
            return Err(
                std::io::Error::other(format!("无法启动 {app_name}: {}", stderr.trim())).into(),
            );
        }
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let dir = strip_verbatim_prefix(dir);
        let mut cmd = match terminal {
            "terminal" | "default" | "wt" => {
                // Pass `.` with `current_dir(&dir)` so NTFS folder names containing `;`
                // are never parsed by Windows Terminal's `;` subcommand delimiter.
                let mut c = Command::new("wt");
                c.args(["-d", "."]).current_dir(&dir);
                c
            }
            "powershell" => {
                let mut c = Command::new("cmd");
                c.args(["/C", "start", "", "powershell", "-NoExit"])
                    .current_dir(&dir)
                    .creation_flags(CREATE_NO_WINDOW);
                c
            }
            "cmd" => {
                let mut c = Command::new("cmd");
                c.args(["/C", "start", "", "cmd"])
                    .current_dir(&dir)
                    .creation_flags(CREATE_NO_WINDOW);
                c
            }
            other => {
                return Err(alder_core::Error::BadRequest(format!(
                    "unsupported terminal: {other}"
                )));
            }
        };
        cmd.spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                alder_core::Error::NotFound(format!("未找到终端程序 ({terminal})"))
            } else {
                e.into()
            }
        })?;
        Ok(())
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let bin = match terminal {
            "terminal" | "default" => "x-terminal-emulator",
            "ghostty" => "ghostty",
            "kitty" => "kitty",
            "alacritty" => "alacritty",
            other => {
                return Err(alder_core::Error::BadRequest(format!(
                    "unsupported terminal: {other}"
                )));
            }
        };
        Command::new(bin).current_dir(dir).spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                alder_core::Error::NotFound(format!("未找到终端程序 {bin}"))
            } else {
                e.into()
            }
        })?;
        Ok(())
    }
}

/// A font family installed on this machine.
#[derive(Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FontFamily {
    name: String,
    /// Every glyph is as wide as the others: offered for code first.
    mono: bool,
}

/// One loadable face of an installed font family, served over `alder://localhost/font`
/// so WKWebView can render user-installed fonts (`~/Library/Fonts`) via `@font-face`
/// despite macOS WebKit's local-font fingerprinting restriction.
#[derive(Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FontFaceInfo {
    /// Index into the cached face list for this family.
    pub index: usize,
    pub weight: u16,
    pub italic: bool,
}

struct StoredFontFace {
    path: PathBuf,
    weight: u16,
    italic: bool,
    mime: &'static str,
}

struct FontIndex {
    families: Vec<FontFamily>,
    /// Lowercase family name -> deduplicated loadable faces.
    faces: HashMap<String, Vec<StoredFontFace>>,
}

static FONT_INDEX: OnceLock<FontIndex> = OnceLock::new();

fn font_index() -> &'static FontIndex {
    FONT_INDEX.get_or_init(build_font_index)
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
    blocking(|| Ok(font_index().families.clone())).await
}

/// Loadable font faces for one installed family (for dynamic `@font-face` loading).
#[tauri::command]
pub async fn font_faces(family: String) -> CommandResult<Vec<FontFaceInfo>> {
    blocking(move || {
        let key = family.trim().to_lowercase();
        let list = font_index()
            .faces
            .get(&key)
            .map(|faces| {
                faces
                    .iter()
                    .enumerate()
                    .map(|(index, f)| FontFaceInfo {
                        index,
                        weight: f.weight,
                        italic: f.italic,
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(list)
    })
    .await
}

/// Maximum size for a single local font file served to WebKit (25 MiB).
const MAX_FONT_BYTES: u64 = 25 * 1024 * 1024;

/// Read one cached local font face's bytes for `alder://localhost/font`.
/// Only serves files discovered by `fontdb::Database::load_system_fonts`.
pub(crate) fn read_font_face(family: &str, index: usize) -> Option<(Vec<u8>, &'static str)> {
    let key = family.trim().to_lowercase();
    let face = font_index().faces.get(&key)?.get(index)?;
    let meta = std::fs::metadata(&face.path).ok()?;
    if meta.len() > MAX_FONT_BYTES {
        return None;
    }
    let bytes = std::fs::read(&face.path).ok()?;
    Some((bytes, face.mime))
}

fn font_mime(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "woff2" => Some("font/woff2"),
        "woff" => Some("font/woff"),
        "otf" => Some("font/otf"),
        "ttf" => Some("font/ttf"),
        _ => None,
    }
}

fn build_font_index() -> FontIndex {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let mut families: BTreeMap<String, bool> = BTreeMap::new();
    let mut faces: HashMap<String, Vec<StoredFontFace>> = HashMap::new();
    for face in db.faces() {
        let Some((primary, _)) = face.families.first() else {
            continue;
        };
        // hidden system fonts (".SF NS") are not meant for pages
        if primary.is_empty() || primary.starts_with('.') {
            continue;
        }
        *families.entry(primary.clone()).or_default() |= face.monospaced;

        let path = match &face.source {
            fontdb::Source::File(p) | fontdb::Source::SharedFile(p, _) => p,
            fontdb::Source::Binary(_) => continue,
        };
        let Some(mime) = font_mime(path) else {
            continue;
        };
        let weight = face.weight.0;
        let italic = matches!(face.style, fontdb::Style::Italic | fontdb::Style::Oblique);
        for (name, _) in &face.families {
            if name.is_empty() || name.starts_with('.') {
                continue;
            }
            let entry = faces.entry(name.to_lowercase()).or_default();
            if !entry
                .iter()
                .any(|f| f.weight == weight && f.italic == italic)
            {
                entry.push(StoredFontFace {
                    path: path.clone(),
                    weight,
                    italic,
                    mime,
                });
            }
        }
    }
    FontIndex {
        families: families
            .into_iter()
            .map(|(name, mono)| FontFamily { name, mono })
            .collect(),
        faces,
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{ICON_DARK, ICON_LIGHT, font_mime, read_font_face};

    #[test]
    fn font_mime_matches_supported_extensions() {
        assert_eq!(
            font_mime(Path::new("BerkeleyMono-Regular.otf")),
            Some("font/otf")
        );
        assert_eq!(font_mime(Path::new("MonoLisa.TTF")), Some("font/ttf"));
        assert_eq!(font_mime(Path::new("font.woff2")), Some("font/woff2"));
        assert_eq!(font_mime(Path::new("Sarasa-SuperTTC.ttc")), None);
        assert_eq!(font_mime(Path::new("readme.txt")), None);
    }

    #[test]
    fn read_font_face_rejects_unknown_family() {
        assert!(read_font_face("__alder_nonexistent_font_family__", 0).is_none());
    }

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
