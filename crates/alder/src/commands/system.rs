//! The machine the app runs on: "reveal in Finder" and the installed fonts.

use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use super::Core;
use crate::error::{CommandError, CommandResult, blocking};
use crate::state::StateFiles;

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
