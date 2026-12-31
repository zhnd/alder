//! The commands the page calls (`invoke`), one module per area. Every
//! command that touches the disk or runs git is async and does the work on
//! the blocking pool, so slow ones never hold up the others.
//!
//! Arguments keep their Rust names (`rename_all = "snake_case"`): the page
//! passes `old_path`, not `oldPath`, like the generated types it reads.

pub mod checkpoints;
pub mod files;
pub mod git;
pub mod nav;
pub mod review;
pub mod search;
pub mod system;
pub mod watch;

use std::sync::Arc;

use alder_core::Alder;

/// The core, shared by every command.
pub type Core<'a> = tauri::State<'a, Arc<Alder>>;
