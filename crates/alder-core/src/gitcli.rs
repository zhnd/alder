//! Thin wrapper over the `git` binary.
//!
//! Used where git's own implementation is the fastest / most correct option:
//! `status` (fsmonitor + untracked cache) and `worktree list`. Object reads go
//! through gix instead, to avoid a process spawn per file.

use std::io::Write;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};

use crate::{Error, Result};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn git_command(cwd: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(cwd)
        // read-only tool: never take index.lock, so we can't block the agent's git
        .env("GIT_OPTIONAL_LOCKS", "0")
        // keep git's porcelain/tracking output (e.g. ahead/behind/gone) in English
        .env("LC_ALL", "C")
        .args(["-c", "core.quotepath=off"])
        .args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

pub fn run(cwd: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let out = git_command(cwd, args).stdin(Stdio::null()).output()?;
    if !out.status.success() {
        let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(Error::Git(if msg.is_empty() {
            format!("git {} failed ({})", args.join(" "), out.status)
        } else {
            msg
        }));
    }
    Ok(out.stdout)
}

/// `run` with `input` on stdin, written from another thread so that a large
/// output cannot block git while it still reads.
pub fn run_with_input(cwd: &Path, args: &[&str], input: Vec<u8>) -> Result<Vec<u8>> {
    let mut child = git_command(cwd, args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdin = child.stdin.take().expect("stdin is piped");
    let writer = std::thread::spawn(move || stdin.write_all(&input));
    let out = child.wait_with_output()?;
    // a write error after git exited early is reported by git's own status below
    let _ = writer.join();
    if !out.status.success() {
        let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(Error::Git(if msg.is_empty() {
            format!("git {} failed ({})", args.join(" "), out.status)
        } else {
            msg
        }));
    }
    Ok(out.stdout)
}

pub fn run_string(cwd: &Path, args: &[&str]) -> Result<String> {
    let bytes = run(cwd, args)?;
    Ok(String::from_utf8_lossy(&bytes).trim_end().to_string())
}
