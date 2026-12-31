//! Alder: read what your agents changed, across every git worktree.
//!
//! A Tauri app. The page (the Next.js static export in `web/out`) calls the
//! commands in `commands/` over Tauri's IPC; there is no HTTP server. File
//! bytes for previews come over the `alder` URL scheme (`raw.rs`), live
//! changes over a channel per window (`commands/watch.rs`), and what the app
//! remembers is kept in JSON files in its data folder (`state.rs`).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cli;
mod commands;
mod error;
mod raw;
mod state;
mod updates;
mod windows;

use std::sync::Arc;

use alder_core::Alder;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_window_state::StateFlags;
// installed builds only (`main`): a development build runs beside the installed app
#[cfg(debug_assertions)]
use tauri_plugin_single_instance as _;
use tracing_subscriber::EnvFilter;

use commands::checkpoints::Checkpoints;
use commands::review::Snapshots;
use commands::search::Searches;
use commands::watch::Watches;
use state::StateFiles;
use updates::Updates;

// The test-only WebDriver server must never ship.
#[cfg(all(feature = "e2e", not(debug_assertions)))]
compile_error!("the `e2e` feature (an embedded WebDriver server) is for development builds only");

fn main() {
    let builder = tauri::Builder::default();
    // end-to-end tests drive the window through WebDriver (`e2e/`)
    #[cfg(feature = "e2e")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    // a test instance must not move the development window's saved size and place
    let builder = if cfg!(feature = "e2e") {
        builder
    } else {
        builder.plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
                .build(),
        )
    };
    // One app at a time: two would each keep the saved state in memory and
    // overwrite each other's files. Another launch brings this one forward.
    // Installed builds only: a development build keeps its state apart
    // (`dev/`) and runs beside the installed app. First, as the plugin asks.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        cli::handle_instance(app, &args, &cwd);
    }));
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::new(Alder::default()))
        .manage(Watches::default())
        .manage(Searches::default())
        .manage(Updates::default())
        .manage(cli::PendingCli::default())
        .register_asynchronous_uri_scheme_protocol(raw::SCHEME, raw::handle)
        .setup(|app| {
            init_logging(app);
            if !cfg!(feature = "e2e")
                && let Ok(cwd) = std::env::current_dir()
            {
                let args: Vec<String> = std::env::args_os()
                    .map(|a| a.to_string_lossy().into_owned())
                    .collect();
                if let Some(intent) = cli::parse_args(&args, &cwd) {
                    app.state::<cli::PendingCli>().store(intent);
                }
            }
            // Keep E2E test runs completely out of the user's Dock and foreground focus on macOS
            // unless `E2E_SHOW_WINDOW=1` is set for visual debugging.
            #[cfg(all(feature = "e2e", target_os = "macos"))]
            if std::env::var_os("E2E_SHOW_WINDOW").is_none() {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
            // a development build keeps its own state, apart from the installed app's
            let mut data = app.path().app_data_dir()?;
            if cfg!(debug_assertions) {
                data.push("dev");
            }
            // an end-to-end test instance keeps its state in the test's own folder
            if cfg!(feature = "e2e")
                && let Some(dir) = std::env::var_os("ALDER_E2E_DATA")
            {
                data = dir.into();
            }
            let state_files = StateFiles::open(data.join("state"));
            let reviewed_json = state_files.get_value("changes-reviewed");
            let reviewed_file_exists = state_files.dir().join("changes-reviewed.json").exists();
            let snapshots = Snapshots::new(data.join("snapshots"));
            let checkpoints = Checkpoints::new(data.join("checkpoints"));
            app.manage(state_files);
            app.manage(snapshots.clone());
            app.manage(checkpoints);
            tauri::async_runtime::spawn_blocking(move || {
                let stats = snapshots.prune(reviewed_json.as_deref(), reviewed_file_exists);
                if stats.files > 0 || stats.dirs > 0 {
                    tracing::info!(
                        files = stats.files,
                        dirs = stats.dirs,
                        "pruned orphan review snapshots"
                    );
                }
            });
            app.set_menu(windows::menu(app.handle())?)?;
            windows::open(app.handle())?;
            updates::start(app.handle());
            Ok(())
        })
        .on_menu_event(|app, event| windows::on_menu(app, event.id().as_ref()))
        // a page that loads anew (a reload) or a window that closes drops its
        // subscriptions and stops its searches
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Started {
                webview.state::<Watches>().drop_webview(webview.label());
                webview.state::<Searches>().drop_webview(webview.label());
            }
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                window.state::<Watches>().destroy_webview(window.label());
                window.state::<Searches>().drop_webview(window.label());
                window
                    .state::<Arc<StateFiles>>()
                    .drop_webview(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::files::project,
            commands::files::worktrees,
            commands::files::tree,
            commands::files::paths,
            commands::files::fuzzy_paths,
            commands::files::file,
            commands::files::write_file,
            commands::files::create_file,
            commands::files::create_dir,
            commands::files::rename_path,
            commands::files::trash_paths,
            commands::files::changes,
            commands::files::diff,
            commands::files::line_changes,
            commands::review::snapshot_save,
            commands::review::snapshot_drop,
            commands::review::snapshot_drop_worktree,
            commands::review::diff_since_review,
            commands::review::snapshots_changed,
            commands::checkpoints::checkpoint_create,
            commands::checkpoints::checkpoint_list,
            commands::checkpoints::checkpoint_diff,
            commands::checkpoints::checkpoint_file_diff,
            commands::checkpoints::checkpoint_drop,
            commands::search::search,
            commands::search::search_cancel,
            commands::nav::goto_definition,
            commands::nav::find_references,
            commands::nav::file_symbols,
            commands::watch::watch,
            commands::watch::unwatch,
            commands::git::git_log,
            commands::git::git_commit,
            commands::git::git_patch,
            commands::git::git_file_history,
            commands::git::git_compare,
            commands::git::git_fork_point,
            commands::git::git_refs,
            commands::git::git_repo,
            commands::git::git_branches,
            commands::git::git_remote_branches,
            commands::git::git_tags,
            commands::git::git_stashes,
            commands::git::git_reflog,
            commands::git::git_tree_entries,
            commands::git::git_contributors,
            commands::git::git_line_history,
            commands::git::git_show,
            commands::git::git_blob,
            commands::git::git_blob_diff,
            commands::git::git_blame,
            commands::system::reveal,
            commands::system::open_terminal,
            commands::system::fonts,
            commands::system::font_faces,
            commands::system::quit_app,
            commands::system::set_app_icon,
            cli::take_cli_intent,
            state::state_load,
            state::state_get,
            state::state_set,
            state::state_remove,
            updates::update_state,
            updates::update_restart,
        ])
        .build(tauri::generate_context!())
        .expect("building the app");

    app.run(|app, event| match event {
        // the last saves may still wait for their write; a downloaded update
        // is installed, so the next start is the new version
        RunEvent::Exit => {
            app.state::<Arc<StateFiles>>().flush();
            app.state::<Updates>().install_pending();
        }
        // the Dock icon clicked while every window is minimized
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => windows::focus(app),
        _ => {}
    });
}

/// Logs go to the terminal in development. An installed app has none: it
/// writes `alder.log` in its log folder (`~/Library/Logs/<identifier>/` on
/// macOS), started anew on each run so it never grows; the previous run's
/// is kept as `alder.old.log` (what happened when it quit, such as
/// installing an update).
fn init_logging(app: &tauri::App) {
    let logs = tracing_subscriber::fmt().with_env_filter(
        EnvFilter::try_from_default_env().unwrap_or_else(|_| "alder=info,alder_core=info".into()),
    );
    if !cfg!(debug_assertions) {
        let file = app.path().app_log_dir().ok().and_then(|dir| {
            std::fs::create_dir_all(&dir).ok()?;
            let _ = std::fs::rename(dir.join("alder.log"), dir.join("alder.old.log"));
            std::fs::File::create(dir.join("alder.log")).ok()
        });
        if let Some(file) = file {
            logs.with_ansi(false)
                .with_writer(std::sync::Mutex::new(file))
                .init();
            return;
        }
    }
    logs.init();
}
