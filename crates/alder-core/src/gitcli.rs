//! Thin wrapper over the `git` binary.
//!
//! Used where git's own implementation is the fastest / most correct option:
//! `status` (fsmonitor + untracked cache) and `worktree list`. Object reads go
//! through gix instead, to avoid a process spawn per file.

use std::io::{Read, Write};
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
        // keep git's messages and tracking strings (ahead/behind/gone) in English
        // without forcing LC_CTYPE=C, which breaks UTF-8 case folding in --grep/--author
        .env_remove("LC_ALL")
        .env("LC_MESSAGES", "C")
        .env("LANGUAGE", "C")
        .args(["-c", "core.quotepath=off"])
        .args(args);
    #[cfg(target_os = "macos")]
    if std::env::var_os("LC_CTYPE").is_none() && std::env::var_os("LANG").is_none() {
        cmd.env("LC_CTYPE", "UTF-8");
    }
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

/// Maximum stderr bytes captured from a capped git invocation.
const MAX_STDERR_BYTES: u64 = 64 * 1024;

/// Like [`run`], but stops reading stdout once `max_bytes` is exceeded,
/// terminating the child process rather than buffering unbounded output.
/// Returns `(bytes, truncated)`.
pub fn run_capped(cwd: &Path, args: &[&str], max_bytes: usize) -> Result<(Vec<u8>, bool)> {
    let mut child = git_command(cwd, args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = child.stdout.take().expect("stdout is piped");
    let stderr = child.stderr.take().expect("stderr is piped");
    let err_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.take(MAX_STDERR_BYTES).read_to_end(&mut buf);
        buf
    });
    let mut buf = Vec::new();
    let read_res = stdout
        .take(max_bytes.saturating_add(1) as u64)
        .read_to_end(&mut buf);
    if buf.len() > max_bytes {
        buf.truncate(max_bytes);
        let _ = child.kill();
        let _ = child.wait();
        let _ = err_reader.join();
        return Ok((buf, true));
    }
    if let Err(err) = read_res {
        let _ = child.kill();
        let _ = child.wait();
        let _ = err_reader.join();
        return Err(err.into());
    }
    let status = child.wait()?;
    let stderr_bytes = err_reader.join().unwrap_or_default();
    if !status.success() {
        let msg = String::from_utf8_lossy(&stderr_bytes).trim().to_string();
        return Err(Error::Git(if msg.is_empty() {
            format!("git {} failed ({})", args.join(" "), status)
        } else {
            msg
        }));
    }
    Ok((buf, false))
}

/// Stream stdout line-by-line (reusing one buffer), stopping early as soon as
/// `on_line` returns `ControlFlow::Break(())` or `max_lines` lines are scanned.
/// Terminates and reaps the child process cleanly on early stop or IO error.
pub fn run_lines_until<F>(cwd: &Path, args: &[&str], max_lines: usize, mut on_line: F) -> Result<()>
where
    F: FnMut(&str) -> std::ops::ControlFlow<()>,
{
    use std::io::BufRead;
    let mut child = git_command(cwd, args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = child.stdout.take().expect("stdout is piped");
    let stderr = child.stderr.take().expect("stderr is piped");
    let err_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.take(MAX_STDERR_BYTES).read_to_end(&mut buf);
        buf
    });
    let mut reader = std::io::BufReader::new(stdout);
    let mut line_buf = Vec::new();
    let mut stopped_early = false;
    let mut scanned = 0usize;
    loop {
        line_buf.clear();
        match reader.read_until(b'\n', &mut line_buf) {
            Ok(0) => break,
            Ok(_) => {}
            Err(err) => {
                drop(reader);
                let _ = child.kill();
                let _ = child.wait();
                let _ = err_reader.join();
                return Err(err.into());
            }
        }
        while matches!(line_buf.last(), Some(b'\n' | b'\r')) {
            line_buf.pop();
        }
        let line = String::from_utf8_lossy(&line_buf);
        scanned += 1;
        if on_line(&line).is_break() || scanned >= max_lines {
            stopped_early = true;
            break;
        }
    }
    drop(reader);
    if stopped_early {
        let _ = child.kill();
        let _ = child.wait();
        let _ = err_reader.join();
        return Ok(());
    }
    let status = child.wait()?;
    let stderr_bytes = err_reader.join().unwrap_or_default();
    if !status.success() {
        let msg = String::from_utf8_lossy(&stderr_bytes).trim().to_string();
        return Err(Error::Git(if msg.is_empty() {
            format!("git {} failed ({})", args.join(" "), status)
        } else {
            msg
        }));
    }
    Ok(())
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
