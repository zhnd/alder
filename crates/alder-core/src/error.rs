use std::io;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("not found: {0}")]
    NotFound(String),
    /// The project's folder is gone or no longer a git repository.
    #[error("project not found: {0}")]
    ProjectMissing(String),
    /// The worktree's folder is gone or no longer a git worktree.
    #[error("worktree not found: {0}")]
    WorktreeMissing(String),
    #[error("forbidden: {0}")]
    Forbidden(String),
    #[error("bad request: {0}")]
    BadRequest(String),
    /// A save expected the file to read as it did when the edits started,
    /// and something else changed it since.
    #[error("changed on disk: {0}")]
    Changed(String),
    #[error("git: {0}")]
    Git(String),
    #[error(transparent)]
    Io(#[from] io::Error),
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    pub(crate) fn git(e: impl std::fmt::Display) -> Self {
        Error::Git(e.to_string())
    }
}
