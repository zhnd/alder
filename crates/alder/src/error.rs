//! The error every command rejects with, as the page receives it.

use alder_core::Error;
use serde::Serialize;

/// What went wrong, in a form the page can act on.
#[derive(Debug, Clone, Copy, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    NotFound,
    Forbidden,
    BadRequest,
    Internal,
}

/// The rejection value of a failed command.
#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct CommandError {
    pub kind: ErrorKind,
    pub message: String,
    /// What the page acts on: `project_missing` and `worktree_missing`
    /// replace the view with a notice; `file_changed` is a save refused
    /// because the file changed on disk since the edits started.
    pub code: Option<String>,
}

pub type CommandResult<T> = Result<T, CommandError>;

impl From<Error> for CommandError {
    fn from(e: Error) -> Self {
        let kind = match &e {
            Error::NotFound(_) | Error::ProjectMissing(_) | Error::WorktreeMissing(_) => {
                ErrorKind::NotFound
            }
            Error::Forbidden(_) => ErrorKind::Forbidden,
            Error::BadRequest(_) | Error::Changed(_) => ErrorKind::BadRequest,
            Error::Git(_) | Error::Io(_) => ErrorKind::Internal,
        };
        if matches!(kind, ErrorKind::Internal) {
            tracing::error!("{e}");
        }
        let code = match &e {
            Error::ProjectMissing(_) => Some("project_missing".into()),
            Error::WorktreeMissing(_) => Some("worktree_missing".into()),
            Error::Changed(_) => Some("file_changed".into()),
            _ => None,
        };
        Self {
            kind,
            message: e.to_string(),
            code,
        }
    }
}

impl From<std::io::Error> for CommandError {
    fn from(e: std::io::Error) -> Self {
        Error::Io(e).into()
    }
}

impl CommandError {
    pub fn bad_request(message: impl Into<String>) -> Self {
        Error::BadRequest(message.into()).into()
    }
}

/// Run blocking core work (disk, git) off the async runtime: commands are
/// async, so a slow one never holds up the others or the window.
pub async fn blocking<T, F>(f: F) -> CommandResult<T>
where
    F: FnOnce() -> alder_core::Result<T> + Send + 'static,
    T: Send + 'static,
{
    let started = std::time::Instant::now();
    let result = tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| CommandError::from(std::io::Error::other(e)))?
        .map_err(Into::into);
    // `RUST_LOG=alder=debug` times every command; the closure's type names it
    // (`alder::commands::files::paths::{{closure}}...`)
    tracing::debug!(
        command = command_name(std::any::type_name::<F>()),
        ms = started.elapsed().as_millis(),
        ok = result.is_ok(),
        "command"
    );
    result
}

/// `alder::commands::files::paths::{{closure}}::{{closure}}` -> `files::paths`.
fn command_name(closure: &str) -> &str {
    let path = closure.split("::{{closure}}").next().unwrap_or(closure);
    path.strip_prefix("alder::commands::").unwrap_or(path)
}
