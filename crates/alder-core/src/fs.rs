//! Filesystem access: one directory level at a time, file contents with limits,
//! and writing a file's text when the user saves it in the editor.

use std::fs;
use std::io::Read;
use std::path::Path;

use ignore::WalkBuilder;
use serde::Serialize;

use crate::{Error, Result, paths};

/// Files larger than this are not sent to the page.
pub const MAX_TEXT_BYTES: u64 = 4 * 1024 * 1024;
/// How much of a file is sniffed for NUL bytes to decide "binary".
const SNIFF_BYTES: usize = 8 * 1024;

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum EntryKind {
    Dir,
    File,
    Symlink,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct DirEntry {
    pub name: String,
    /// Root-relative path, `/`-separated.
    pub path: String,
    pub kind: EntryKind,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FileContent {
    Text {
        size: u64,
        content: String,
        /// The bytes were not valid UTF-8 and were shown with replacement
        /// characters: saving this text would corrupt the file, so it is not editable.
        lossy: bool,
        /// The text is a symlink's target path (as stored by git mode 120000),
        /// not a regular file's contents: read-only so saving never overwrites the target.
        symlink: bool,
    },
    Binary {
        size: u64,
    },
    TooLarge {
        size: u64,
        limit: u64,
    },
}

/// List one directory level, honoring .gitignore / .git/info/exclude.
/// Dirs first, then case-insensitive name order.
pub fn list_dir(root: &Path, rel: &str) -> Result<Vec<DirEntry>> {
    let dir = paths::resolve_existing(root, rel)?;
    let mut entries = Vec::new();
    let walker = WalkBuilder::new(&dir)
        .max_depth(Some(1))
        .hidden(false) // show dotfiles; only gitignored paths are hidden
        .follow_links(false)
        .require_git(crate::worktree::in_repository(root))
        .filter_entry(|e| e.file_name() != ".git")
        .build();
    for item in walker {
        let Ok(entry) = item else { continue };
        if entry.depth() == 0 {
            continue;
        }
        let Some(ft) = entry.file_type() else {
            continue;
        };
        let kind = if ft.is_symlink() {
            EntryKind::Symlink
        } else if ft.is_dir() {
            EntryKind::Dir
        } else {
            EntryKind::File
        };
        let Some(path) = paths::to_rel(root, entry.path()) else {
            continue;
        };
        entries.push(DirEntry {
            name: entry.file_name().to_string_lossy().into_owned(),
            path,
            kind,
        });
    }
    entries.sort_by(|a, b| {
        let a_dir = matches!(a.kind, EntryKind::Dir);
        let b_dir = matches!(b.kind, EntryKind::Dir);
        b_dir
            .cmp(&a_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

/// Largest file served as is for a preview (images, PDFs).
pub const MAX_RAW_BYTES: u64 = 50 * 1024 * 1024;

/// A file's bytes, for previews; refused past [`MAX_RAW_BYTES`].
pub fn read_raw(root: &Path, rel: &str) -> Result<Vec<u8>> {
    let path = paths::resolve_existing(root, rel)?;
    let meta = fs::metadata(&path)?;
    if !meta.is_file() {
        return Err(Error::BadRequest(format!("not a file: {rel}")));
    }
    if meta.len() > MAX_RAW_BYTES {
        return Err(Error::BadRequest(format!(
            "too large to preview: {} bytes (limit {MAX_RAW_BYTES})",
            meta.len()
        )));
    }
    Ok(fs::read(&path)?)
}

pub fn read_file(root: &Path, rel: &str) -> Result<FileContent> {
    let path = paths::resolve_existing(root, rel)?;
    read_path(&path)
}

/// Read a path already validated by the caller (or `None` if it is gone).
pub(crate) fn read_path(path: &Path) -> Result<FileContent> {
    let size = fs::metadata(path)?.len();
    if size > MAX_TEXT_BYTES {
        // still sniff, so a huge binary is reported as binary
        let mut head = vec![0u8; SNIFF_BYTES];
        let n = fs::File::open(path)?.read(&mut head)?;
        if head[..n].contains(&0) {
            return Ok(FileContent::Binary { size });
        }
        return Ok(FileContent::TooLarge {
            size,
            limit: MAX_TEXT_BYTES,
        });
    }
    Ok(classify(fs::read(path)?))
}

pub(crate) fn classify(bytes: Vec<u8>) -> FileContent {
    let size = bytes.len() as u64;
    if bytes[..bytes.len().min(SNIFF_BYTES)].contains(&0) {
        return FileContent::Binary { size };
    }
    if size > MAX_TEXT_BYTES {
        return FileContent::TooLarge {
            size,
            limit: MAX_TEXT_BYTES,
        };
    }
    let (content, lossy) = match String::from_utf8(bytes) {
        Ok(s) => (s, false), // zero-copy in the common case
        Err(e) => (String::from_utf8_lossy(e.as_bytes()).into_owned(), true),
    };
    FileContent::Text {
        size,
        content,
        lossy,
        symlink: false,
    }
}

/// Replace an existing file's text: what the editor saves. Only a regular
/// file that already exists, never one inside `.git`, at most
/// [`MAX_TEXT_BYTES`]. Writing in place keeps the file's permissions and
/// writes through a symlink to its target (which must be in the worktree).
/// With `expected` (the text the edits started from), the file must still
/// read as that, or nothing is written ([`Error::Changed`]): the agent changed
/// it meanwhile.
pub fn write_file(root: &Path, rel: &str, content: &str, expected: Option<&str>) -> Result<()> {
    let path = paths::resolve_existing(root, rel)?;
    if in_git_dir(root, &path) {
        return Err(Error::Forbidden(format!("not writable: {rel}")));
    }
    let meta = fs::metadata(&path)?;
    if !meta.is_file() {
        return Err(Error::BadRequest(format!("not a file: {rel}")));
    }
    if content.len() as u64 > MAX_TEXT_BYTES {
        return Err(Error::BadRequest(format!(
            "too large to save: {} bytes (limit {MAX_TEXT_BYTES})",
            content.len()
        )));
    }
    if let Some(expected) = expected
        && (meta.len() != expected.len() as u64 || fs::read(&path)? != expected.as_bytes())
    {
        return Err(Error::Changed(rel.to_string()));
    }
    fs::write(&path, content)?;
    Ok(())
}

/// Create an empty file; refused when something already has that name.
pub fn create_file(root: &Path, rel: &str) -> Result<()> {
    let path = paths::resolve_entry(root, rel)?;
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| exists_error(e, rel))?;
    Ok(())
}

/// Create a folder (its parent must exist); refused when the name is taken.
pub fn create_dir(root: &Path, rel: &str) -> Result<()> {
    let path = paths::resolve_entry(root, rel)?;
    fs::create_dir(&path).map_err(|e| exists_error(e, rel))?;
    Ok(())
}

/// Rename or move a file or folder (a symlink itself, not its target). The
/// destination's folder must exist and the name must be free, except for a
/// change of case only, which a case-insensitive disk sees as the same name.
pub fn rename(root: &Path, from: &str, to: &str) -> Result<()> {
    let source = paths::resolve_entry(root, from)?;
    let target = paths::resolve_entry(root, to)?;
    let meta = fs::symlink_metadata(&source).map_err(|_| Error::NotFound(from.to_string()))?;
    if meta.is_dir() && target.starts_with(&source) && target != source {
        return Err(Error::BadRequest(format!(
            "cannot move a folder into itself: {to}"
        )));
    }
    if let Ok(existing) = fs::symlink_metadata(&target)
        && !same_entry(&meta, &existing)
    {
        return Err(Error::BadRequest(format!("already exists: {to}")));
    }
    fs::rename(&source, &target)?;
    Ok(())
}

/// Move files and folders to the system trash (Finder can put them back).
pub fn trash(root: &Path, rels: &[String]) -> Result<()> {
    let mut targets = Vec::with_capacity(rels.len());
    for rel in rels {
        let path = paths::resolve_entry(root, rel)?;
        fs::symlink_metadata(&path).map_err(|_| Error::NotFound(rel.clone()))?;
        targets.push(path);
    }
    trash_context()
        .delete_all(&targets)
        .map_err(|e| Error::Io(std::io::Error::other(format!("moving to the trash: {e}"))))
}

/// Like [`trash`], but into `dir` instead of the system trash: end-to-end
/// tests, which must not fill the user's trash. A name already there gets a
/// number.
pub fn trash_into(root: &Path, rels: &[String], dir: &Path) -> Result<()> {
    let mut targets = Vec::with_capacity(rels.len());
    for rel in rels {
        let path = paths::resolve_entry(root, rel)?;
        fs::symlink_metadata(&path).map_err(|_| Error::NotFound(rel.clone()))?;
        targets.push(path);
    }
    fs::create_dir_all(dir)?;
    for path in targets {
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let mut dest = dir.join(&name);
        for i in 2.. {
            if fs::symlink_metadata(&dest).is_err() {
                break;
            }
            dest = dir.join(format!("{name} {i}"));
        }
        fs::rename(&path, &dest)?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn trash_context() -> trash::TrashContext {
    use trash::macos::{DeleteMethod, TrashContextExtMacos};
    let mut ctx = trash::TrashContext::default();
    // the default asks Finder through AppleScript, which needs the user's permission
    ctx.set_delete_method(DeleteMethod::NsFileManager);
    ctx
}

#[cfg(not(target_os = "macos"))]
fn trash_context() -> trash::TrashContext {
    trash::TrashContext::default()
}

fn exists_error(e: std::io::Error, rel: &str) -> Error {
    if e.kind() == std::io::ErrorKind::AlreadyExists {
        Error::BadRequest(format!("already exists: {rel}"))
    } else {
        e.into()
    }
}

#[cfg(unix)]
fn same_entry(a: &fs::Metadata, b: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev() && a.ino() == b.ino()
}

#[cfg(not(unix))]
fn same_entry(_: &fs::Metadata, _: &fs::Metadata) -> bool {
    false
}

/// Whether a resolved path is git's own data: `.git` anywhere in it.
fn in_git_dir(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root).is_ok_and(paths::has_git_component)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("alder-fs-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".git")).unwrap();
        dir.canonicalize().unwrap()
    }

    #[test]
    fn write_replaces_an_existing_file() {
        let root = scratch("write");
        fs::write(root.join("a.txt"), "old").unwrap();
        write_file(&root, "a.txt", "new\n", Some("old")).unwrap();
        assert_eq!(fs::read_to_string(root.join("a.txt")).unwrap(), "new\n");
        // changed since: refused, nothing written
        assert!(matches!(
            write_file(&root, "a.txt", "mine", Some("old")),
            Err(Error::Changed(_))
        ));
        write_file(&root, "a.txt", "new\n", None).unwrap();
        assert_eq!(fs::read_to_string(root.join("a.txt")).unwrap(), "new\n");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn write_refuses_missing_git_and_escaping_paths() {
        let root = scratch("refuse");
        fs::write(root.join(".git/config"), "x").unwrap();
        fs::create_dir(root.join("dir")).unwrap();
        assert!(matches!(
            write_file(&root, "missing.txt", "x", None),
            Err(Error::NotFound(_))
        ));
        assert!(matches!(
            write_file(&root, ".git/config", "y", None),
            Err(Error::Forbidden(_))
        ));
        assert!(matches!(
            write_file(&root, "../x", "y", None),
            Err(Error::Forbidden(_))
        ));
        assert!(matches!(
            write_file(&root, "dir", "y", None),
            Err(Error::BadRequest(_))
        ));
        assert_eq!(fs::read_to_string(root.join(".git/config")).unwrap(), "x");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn create_rename_and_refuse() {
        let root = scratch("ops");
        create_dir(&root, "src").unwrap();
        create_file(&root, "src/a.txt").unwrap();
        assert!(root.join("src/a.txt").is_file());
        assert!(matches!(
            create_file(&root, "src/a.txt"),
            Err(Error::BadRequest(_))
        ));
        assert!(matches!(
            create_dir(&root, "src"),
            Err(Error::BadRequest(_))
        ));
        assert!(matches!(
            create_file(&root, "missing/a.txt"),
            Err(Error::NotFound(_))
        ));
        assert!(matches!(
            create_file(&root, ".git/x"),
            Err(Error::Forbidden(_))
        ));
        assert!(matches!(
            create_file(&root, "../x"),
            Err(Error::Forbidden(_))
        ));
        assert!(matches!(create_dir(&root, ""), Err(Error::BadRequest(_))));

        rename(&root, "src/a.txt", "b.txt").unwrap();
        assert!(root.join("b.txt").is_file() && !root.join("src/a.txt").exists());
        create_file(&root, "c.txt").unwrap();
        assert!(matches!(
            rename(&root, "b.txt", "c.txt"),
            Err(Error::BadRequest(_))
        ));
        assert!(matches!(
            rename(&root, "src", "src/inner"),
            Err(Error::BadRequest(_))
        ));
        assert!(matches!(
            rename(&root, "b.txt", ".git/b.txt"),
            Err(Error::Forbidden(_))
        ));
        assert!(matches!(
            rename(&root, "nothing", "x"),
            Err(Error::NotFound(_))
        ));
        rename(&root, "src", "lib").unwrap();
        assert!(root.join("lib").is_dir());
        fs::remove_dir_all(&root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn rename_moves_a_symlink_not_its_target() {
        let root = scratch("link");
        fs::write(root.join("target.txt"), "x").unwrap();
        std::os::unix::fs::symlink("target.txt", root.join("link")).unwrap();
        rename(&root, "link", "link2").unwrap();
        assert!(root.join("target.txt").is_file());
        assert!(
            fs::symlink_metadata(root.join("link2"))
                .unwrap()
                .file_type()
                .is_symlink()
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn trash_refuses_git_and_missing_paths() {
        let root = scratch("trash");
        assert!(matches!(
            trash(&root, &[".git".into()]),
            Err(Error::Forbidden(_))
        ));
        assert!(matches!(
            trash(&root, &["nothing".into()]),
            Err(Error::NotFound(_))
        ));
        assert!(matches!(
            trash(&root, &["".into()]),
            Err(Error::BadRequest(_))
        ));
        assert!(matches!(
            trash(&root, &[".GIT".into()]),
            Err(Error::Forbidden(_))
        ));
        assert!(matches!(
            create_file(&root, ".Git/evil"),
            Err(Error::Forbidden(_))
        ));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join(".git"), root.join("gitlink")).unwrap();
            assert!(matches!(
                create_file(&root, "gitlink/evil"),
                Err(Error::Forbidden(_))
            ));
            assert!(matches!(
                trash(&root, &["gitlink/HEAD".into()]),
                Err(Error::Forbidden(_))
            ));
        }
        assert!(root.join(".git").is_dir());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn trash_into_moves_and_numbers_names() {
        let root = scratch("trash-into");
        let bin = root.join("bin");
        fs::write(root.join("a.txt"), "1").unwrap();
        trash_into(&root, &["a.txt".into()], &bin).unwrap();
        fs::write(root.join("a.txt"), "2").unwrap();
        trash_into(&root, &["a.txt".into()], &bin).unwrap();
        assert!(!root.join("a.txt").exists());
        assert_eq!(fs::read_to_string(bin.join("a.txt")).unwrap(), "1");
        assert_eq!(fs::read_to_string(bin.join("a.txt 2")).unwrap(), "2");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn invalid_utf8_reads_as_lossy() {
        assert!(matches!(
            classify(b"ok".to_vec()),
            FileContent::Text { lossy: false, .. }
        ));
        assert!(matches!(
            classify(vec![b'a', 0xff, b'b']),
            FileContent::Text { lossy: true, .. }
        ));
        let mut big_bin = vec![b'x'; (MAX_TEXT_BYTES as usize) + 16];
        big_bin[10] = 0;
        assert!(matches!(classify(big_bin), FileContent::Binary { .. }));
    }
}
