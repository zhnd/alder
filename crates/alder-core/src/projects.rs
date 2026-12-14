//! A project: a git repository, or a plain folder outside any repository,
//! that the user keeps in Alder's list.
//!
//! The core keeps no list of its own. The page holds the user's projects (in
//! the app's saved state) and names a project or worktree path in every
//! command; the core checks it is a git worktree or a folder outside git and
//! refuses it if not.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
pub struct Project {
    pub name: String,
    /// Canonical path of the main worktree (or the bare repo dir), or of
    /// the folder.
    pub path: PathBuf,
    /// A git repository; `false` for a plain folder, which has its files
    /// only: no changes, history or other worktrees.
    pub git: bool,
}

impl Project {
    pub fn at(path: PathBuf, git: bool) -> Self {
        Self {
            git,
            name: path
                .file_name()
                .map(|n| n.to_string_lossy().trim_end_matches(".git").to_string())
                .unwrap_or_else(|| path.display().to_string()),
            path,
        }
    }
}
