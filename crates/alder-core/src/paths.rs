//! Path confinement. Every path that comes from a client goes through here.
//!
//! Rules: the relative path may only contain normal components (no `..`, no
//! absolute prefix), and once symlinks are resolved it must still live under
//! the worktree root. Roots are always stored canonicalized.

use std::path::{Component, Path, PathBuf};

use crate::{Error, Result};

/// Validate `rel` lexically and join it to `root`. Does not touch the disk.
pub fn join(root: &Path, rel: &str) -> Result<PathBuf> {
    let rel = rel.trim_start_matches('/');
    let rel_path = Path::new(rel);
    for c in rel_path.components() {
        match c {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err(Error::Forbidden(format!("illegal path: {rel}"))),
        }
    }
    Ok(root.join(rel_path))
}

/// Validate `rel` lexically and return a normalized root-relative string
/// (leading `/` and `.` segments stripped) safe to pass to git CLI pathspecs and `gix` tree lookups.
pub fn normalize_rel(root: &Path, rel: &str) -> Result<String> {
    let joined = join(root, rel)?;
    let rel_path = joined.strip_prefix(root).unwrap_or(Path::new(""));
    let mut out = String::new();
    for c in rel_path.components() {
        if let Component::Normal(s) = c {
            if !out.is_empty() {
                out.push('/');
            }
            out.push_str(&s.to_string_lossy());
        }
    }
    Ok(out)
}

/// Join and resolve symlinks; the result must stay inside `root`.
/// Returns `Ok(None)` when the path does not exist.
pub fn resolve(root: &Path, rel: &str) -> Result<Option<PathBuf>> {
    let joined = join(root, rel)?;
    match joined.canonicalize() {
        Ok(p) if p.starts_with(root) => Ok(Some(p)),
        Ok(_) => Err(Error::Forbidden(format!("path escapes worktree: {rel}"))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Like [`resolve`] but a missing path is an error.
pub fn resolve_existing(root: &Path, rel: &str) -> Result<PathBuf> {
    resolve(root, rel)?.ok_or_else(|| Error::NotFound(rel.to_string()))
}

/// Whether any component of `rel` is `.git` (ASCII case-insensitive for macOS/Windows).
pub fn has_git_component(rel: &Path) -> bool {
    rel.components().any(|c| {
        c.as_os_str()
            .to_str()
            .is_some_and(|s| s.eq_ignore_ascii_case(".git"))
    })
}

/// A path to create, rename or delete: the entry itself, not what a final
/// symlink points to. Its parent folder must exist and resolve inside `root`;
/// the path must name something below the root and nothing in `.git` (even via
/// symlinks or case-insensitive `.GIT` spellings). The entry itself may or may
/// not exist.
pub fn resolve_entry(root: &Path, rel: &str) -> Result<PathBuf> {
    let joined = join(root, rel)?;
    let rel_path = joined.strip_prefix(root).unwrap_or(Path::new(""));
    if has_git_component(rel_path) {
        return Err(Error::Forbidden(format!("not writable: {rel}")));
    }
    let Some(name) = rel_path.file_name() else {
        return Err(Error::BadRequest(format!(
            "not a path in the worktree: {rel}"
        )));
    };
    let parent = rel_path.parent().unwrap_or(Path::new(""));
    let parent = resolve_existing(root, &parent.to_string_lossy())?;
    if !parent.is_dir() {
        return Err(Error::BadRequest(format!("not in a folder: {rel}")));
    }
    // Re-check canonicalized parent in case a symlink in the worktree pointed into `.git`
    let canonical_parent_rel = parent.strip_prefix(root).unwrap_or(&parent);
    if has_git_component(canonical_parent_rel) {
        return Err(Error::Forbidden(format!("not writable: {rel}")));
    }
    Ok(parent.join(name))
}

/// `root`-relative path with `/` separators, as sent to clients.
pub fn to_rel(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let mut out = String::new();
    for (i, c) in rel.components().enumerate() {
        if i > 0 {
            out.push('/');
        }
        out.push_str(&c.as_os_str().to_string_lossy());
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal() {
        let root = Path::new("/repo");
        assert!(join(root, "../etc/passwd").is_err());
        assert!(join(root, "a/../../b").is_err());
        assert!(join(root, "a/b.rs").is_ok());
        // a leading slash is treated as root-relative, not absolute
        assert_eq!(
            join(root, "/src/main.rs").unwrap(),
            Path::new("/repo/src/main.rs")
        );
    }

    #[test]
    fn rel_uses_forward_slashes() {
        let root = Path::new("/repo");
        assert_eq!(to_rel(root, Path::new("/repo/a/b.rs")).unwrap(), "a/b.rs");
        assert_eq!(to_rel(root, Path::new("/other")), None);
        assert_eq!(normalize_rel(root, "./src/./a.rs").unwrap(), "src/a.rs");
        assert_eq!(normalize_rel(root, "/src/a.rs").unwrap(), "src/a.rs");
        assert_eq!(normalize_rel(root, ".").unwrap(), "");
    }
}
