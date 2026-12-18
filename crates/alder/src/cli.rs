//! Command-line launch arguments for opening Alder directly at a folder,
//! changed files, a file (with optional `:line`), blame, or commit log.
//!
//! Supported forms (both on initial start and forwarded through
//! `tauri-plugin-single-instance` when Alder is already running):
//!
//! - `alder <dir-or-file[:line]>`
//! - `alder changes [dir]`
//! - `alder open <file[:line]>`
//! - `alder blame <file[:line]>`
//! - `alder log [dir] [sha]`

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime, State};

pub const CLI_EVENT: &str = "cli-open";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum CliIntentKind {
    Open,
    Changes,
    Blame,
    Log,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct CliIntent {
    pub kind: CliIntentKind,
    /// Existing directory to open as (or locate inside) a project/worktree.
    pub dir: String,
    /// Optional canonicalized file path inside `dir`.
    pub file: Option<String>,
    /// Optional 1-based line number parsed from `path:line`.
    pub line: Option<u32>,
    /// Optional commit SHA for `alder log <sha>`.
    pub sha: Option<String>,
}

/// Holds a launch intent until the webview mounts and calls `take_cli_intent`.
#[derive(Default)]
pub struct PendingCli(Mutex<Option<CliIntent>>);

impl PendingCli {
    pub fn store(&self, intent: CliIntent) {
        if let Ok(mut guard) = self.0.lock() {
            *guard = Some(intent);
        }
    }

    pub fn take(&self) -> Option<CliIntent> {
        self.0.lock().ok().and_then(|mut guard| guard.take())
    }
}

/// Read and clear any pending launch intent captured at startup or before the
/// webview finished mounting.
#[tauri::command(rename_all = "snake_case")]
pub fn take_cli_intent(pending: State<'_, PendingCli>) -> Option<CliIntent> {
    pending.take()
}

/// Called from `tauri-plugin-single-instance` when a second process is invoked:
/// focus an existing window and deliver any CLI intent to it.
#[cfg_attr(debug_assertions, allow(dead_code))]
pub fn handle_instance<R: Runtime>(app: &AppHandle<R>, args: &[String], cwd: &str) {
    let intent = parse_args(args, Path::new(cwd));
    // Check whether a mounted window already exists BEFORE `windows::focus` opens a brand-new one.
    // A freshly opened window has not mounted its JS event listener yet, so it must consume the
    // intent via `take_cli_intent` instead of missing an early `emit_to`.
    let existing = app
        .webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false))
        .or_else(|| app.webview_windows().into_values().next());
    if let (None, Some(intent)) = (&existing, &intent) {
        app.state::<PendingCli>().store(intent.clone());
    }
    crate::windows::focus(app);
    if let (Some(w), Some(intent)) = (existing, intent) {
        let target = EventTarget::webview_window(w.label());
        if let Err(e) = app.emit_to(target, CLI_EVENT, &intent) {
            tracing::error!("sending cli-open event: {e}");
            app.state::<PendingCli>().store(intent);
        }
    }
}

/// Parse `argv` (with `args[0]` being the executable) relative to `cwd`.
pub fn parse_args(args: &[String], cwd: &Path) -> Option<CliIntent> {
    let mut raw: Vec<&str> = Vec::new();
    let mut after_sep = false;
    for arg in args.iter().skip(1).map(String::as_str) {
        if arg.is_empty() {
            continue;
        }
        if !after_sep {
            if arg == "--" {
                after_sep = true;
                continue;
            }
            if arg.starts_with('-') {
                continue;
            }
        }
        raw.push(arg);
    }
    if raw.is_empty() {
        return None;
    }

    let (kind, rest) = match raw[0] {
        "changes" => (CliIntentKind::Changes, &raw[1..]),
        "open" => (CliIntentKind::Open, &raw[1..]),
        "blame" => (CliIntentKind::Blame, &raw[1..]),
        "log" => (CliIntentKind::Log, &raw[1..]),
        _ => (CliIntentKind::Open, &raw[..]),
    };

    match kind {
        CliIntentKind::Changes => {
            let target = rest.first().copied().unwrap_or(".");
            let (dir, _) = resolve_path(target, cwd)?;
            Some(CliIntent {
                kind,
                dir,
                file: None,
                line: None,
                sha: None,
            })
        }
        CliIntentKind::Log => {
            let mut dir_arg: Option<&str> = None;
            let mut sha_arg: Option<String> = None;
            for &arg in rest {
                if is_commit_sha(arg) && !resolve_candidate(arg, cwd).exists() {
                    sha_arg = Some(arg.to_string());
                } else if dir_arg.is_none() {
                    dir_arg = Some(arg);
                }
            }
            let (dir, _) = resolve_path(dir_arg.unwrap_or("."), cwd)?;
            Some(CliIntent {
                kind,
                dir,
                file: None,
                line: None,
                sha: sha_arg,
            })
        }
        CliIntentKind::Open | CliIntentKind::Blame => {
            let spec = rest.first().copied().unwrap_or(".");
            // Try the literal path first so existing filenames containing `:digits` (e.g. `log-12:30`) open as-is.
            if let Some((dir, file)) = resolve_path(spec, cwd) {
                return Some(CliIntent {
                    kind,
                    dir,
                    file,
                    line: None,
                    sha: None,
                });
            }
            let (path_str, line) = split_line_suffix(spec);
            let (dir, file) = resolve_path(path_str, cwd)?;
            Some(CliIntent {
                kind,
                dir,
                file,
                line,
                sha: None,
            })
        }
    }
}

fn is_commit_sha(s: &str) -> bool {
    (4..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Split trailing `:line` (or `:line:col`, allowing `:0` columns), keeping Windows drive prefixes (`C:\...`) intact.
fn split_line_suffix(spec: &str) -> (&str, Option<u32>) {
    let mut base = spec;
    let mut nums: Vec<u32> = Vec::new();
    for _ in 0..2 {
        let Some((head, tail)) = base.rsplit_once(':') else {
            break;
        };
        if head.is_empty() {
            break;
        }
        // Protect Windows drive letters like `C:` when followed by a slash or nothing else
        if head.len() == 1
            && head.as_bytes()[0].is_ascii_alphabetic()
            && (tail.starts_with('\\') || tail.starts_with('/'))
        {
            break;
        }
        if !tail.is_empty()
            && tail.bytes().all(|b| b.is_ascii_digit())
            && let Ok(n) = tail.parse::<u32>()
        {
            nums.push(n);
            base = head;
            continue;
        }
        break;
    }
    let line = match nums.as_slice() {
        [line] if *line > 0 => Some(*line),
        [_col, line] if *line > 0 => Some(*line),
        _ => None,
    };
    (base, line)
}

fn resolve_candidate(raw: &str, cwd: &Path) -> PathBuf {
    let p = PathBuf::from(raw);
    if p.is_absolute() { p } else { cwd.join(p) }
}

fn resolve_path(raw: &str, cwd: &Path) -> Option<(String, Option<String>)> {
    let cand = resolve_candidate(raw, cwd);
    let canon = std::fs::canonicalize(cand).ok()?;
    if canon.is_dir() {
        Some((canon.to_string_lossy().into_owned(), None))
    } else if canon.is_file() {
        let dir = canon.parent()?.to_string_lossy().into_owned();
        let file = canon.to_string_lossy().into_owned();
        Some((dir, Some(file)))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn splits_line_and_column_suffixes() {
        assert_eq!(split_line_suffix("src/lib.rs:42"), ("src/lib.rs", Some(42)));
        assert_eq!(
            split_line_suffix("src/lib.rs:42:7"),
            ("src/lib.rs", Some(42))
        );
        assert_eq!(
            split_line_suffix("src/lib.rs:10:0"),
            ("src/lib.rs", Some(10))
        );
        assert_eq!(split_line_suffix("a:10"), ("a", Some(10)));
        assert_eq!(split_line_suffix("src/lib.rs"), ("src/lib.rs", None));
        assert_eq!(
            split_line_suffix("C:\\repo\\a.rs"),
            ("C:\\repo\\a.rs", None)
        );
    }

    #[test]
    fn parses_subcommands_paths_and_ignores_flags() {
        let root = std::env::temp_dir().join(format!("alder-cli-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("src")).unwrap();
        let file = root.join("src/main.rs");
        fs::write(&file, "fn main() {}\n").unwrap();
        let canon_root = fs::canonicalize(&root).unwrap();
        let canon_src = fs::canonicalize(root.join("src")).unwrap();
        let canon_file = fs::canonicalize(&file).unwrap();

        // macOS Finder -psn flag only -> None
        assert_eq!(
            parse_args(&["alder".into(), "-psn_0_12345".into()], &root),
            None
        );

        // `alder changes`
        let ch = parse_args(&["alder".into(), "changes".into()], &root).unwrap();
        assert_eq!(ch.kind, CliIntentKind::Changes);
        assert_eq!(ch.dir, canon_root.to_string_lossy());

        // `alder blame src/main.rs:12`
        let bl = parse_args(
            &["alder".into(), "blame".into(), "src/main.rs:12".into()],
            &root,
        )
        .unwrap();
        assert_eq!(bl.kind, CliIntentKind::Blame);
        assert_eq!(bl.dir, canon_src.to_string_lossy());
        assert_eq!(
            bl.file.as_deref(),
            Some(canon_file.to_string_lossy().as_ref())
        );
        assert_eq!(bl.line, Some(12));

        // `alder log deadbeef`
        let lg = parse_args(&["alder".into(), "log".into(), "deadbeef".into()], &root).unwrap();
        assert_eq!(lg.kind, CliIntentKind::Log);
        assert_eq!(lg.dir, canon_root.to_string_lossy());
        assert_eq!(lg.sha.as_deref(), Some("deadbeef"));

        // Non-existent path -> None
        assert_eq!(
            parse_args(&["alder".into(), "does-not-exist-xyz.rs".into()], &root),
            None
        );

        let _ = fs::remove_dir_all(&root);
    }
}
