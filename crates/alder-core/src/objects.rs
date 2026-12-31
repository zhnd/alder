//! Direct `gix` object & tree reads (historical files, lazy commit directories,
//! raw media blobs, and pre-blame size/binary guards).

use std::path::Path;

use crate::{Error, Result, fs, paths};

/// Validate a git revision string safe to pass to `gix::rev_parse_single`.
pub(crate) fn check_rev(rev: &str) -> Result<()> {
    let ok = !rev.is_empty()
        && !rev.starts_with('-')
        && rev.len() <= 256
        && rev
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._/-~^@+".contains(c));
    if ok {
        Ok(())
    } else {
        Err(Error::BadRequest(format!("invalid revision: {rev}")))
    }
}

/// Resolve `path` to a blob or symlink object id inside revision `rev`.
pub(crate) fn object_id_at(
    repo: &gix::Repository,
    root: &Path,
    rev: &str,
    path: &str,
) -> Result<Option<gix::ObjectId>> {
    let clean = paths::normalize_rel(root, path)?;
    check_rev(rev)?;
    let commit = repo
        .rev_parse_single(rev)
        .map_err(|_| Error::NotFound(format!("revision {rev}")))?
        .object()
        .map_err(Error::git)?
        .peel_to_commit()
        .map_err(Error::git)?;
    let tree = commit.tree().map_err(Error::git)?;
    let Some(entry) = tree.lookup_entry_by_path(&clean).map_err(Error::git)? else {
        return Ok(None);
    };
    if !(entry.mode().is_blob() || entry.mode().is_link()) {
        return Ok(None);
    }
    Ok(Some(entry.id().detach()))
}

/// List one directory level of the repository tree as it was in revision `rev`.
/// Reads only that single Git tree object via `gix` (O(entries in one dir)), so it
/// stays instant even on million-file monorepos.
pub(crate) fn tree_at(
    repo: &gix::Repository,
    root: &Path,
    rev: &str,
    dir: Option<&str>,
) -> Result<Vec<fs::DirEntry>> {
    const MAX_TREE_ENTRIES: usize = 10_000;
    check_rev(rev)?;
    let clean_dir = match dir.map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => {
            let norm = paths::normalize_rel(root, d)?;
            if norm.is_empty() { None } else { Some(norm) }
        }
        None => None,
    };
    let commit = repo
        .rev_parse_single(rev)
        .map_err(|_| Error::NotFound(format!("revision {rev}")))?
        .object()
        .map_err(Error::git)?
        .peel_to_commit()
        .map_err(Error::git)?;
    let root_tree = commit.tree().map_err(Error::git)?;
    let tree = match clean_dir.as_deref() {
        Some(d) => {
            let entry = root_tree
                .lookup_entry_by_path(d)
                .map_err(Error::git)?
                .ok_or_else(|| Error::NotFound(format!("{d} at {rev}")))?;
            if !entry.mode().is_tree() {
                return Err(Error::BadRequest(format!(
                    "{d} is not a directory at {rev}"
                )));
            }
            entry
                .object()
                .map_err(Error::git)?
                .peel_to_tree()
                .map_err(Error::git)?
        }
        None => root_tree,
    };
    let mut entries = Vec::new();
    for item in tree.iter() {
        let entry = item.map_err(Error::git)?;
        // Skip gitlink submodules (mode 160000): they are not readable blobs in this repository
        if entry.mode().is_commit() {
            continue;
        }
        let name = String::from_utf8_lossy(entry.filename()).into_owned();
        let path = match clean_dir.as_deref() {
            Some(d) => format!("{d}/{name}"),
            None => name.clone(),
        };
        let kind = if entry.mode().is_tree() {
            fs::EntryKind::Dir
        } else if entry.mode().is_link() {
            fs::EntryKind::Symlink
        } else {
            fs::EntryKind::File
        };
        entries.push(fs::DirEntry { name, path, kind });
        if entries.len() >= MAX_TREE_ENTRIES {
            break;
        }
    }
    entries.sort_by_cached_key(|e| {
        (
            !matches!(e.kind, fs::EntryKind::Dir),
            e.name.to_lowercase(),
            e.name.clone(),
        )
    });
    Ok(entries)
}

/// Read a git blob as [`fs::FileContent`], checking its uncompressed header
/// size before inflating the object so multi-hundred-MB blobs never allocate.
pub(crate) fn read_blob_content(
    repo: &gix::Repository,
    id: gix::ObjectId,
) -> Result<fs::FileContent> {
    let header = repo.find_header(id).map_err(Error::git)?;
    if header.kind() != gix::object::Kind::Blob {
        return Err(Error::BadRequest(format!("not a blob: {id}")));
    }
    let size = header.size();
    if size > fs::MAX_TEXT_BYTES {
        return Ok(fs::FileContent::TooLarge {
            size,
            limit: fs::MAX_TEXT_BYTES,
        });
    }
    let obj = repo.find_object(id).map_err(Error::git)?;
    Ok(fs::classify(obj.detach().data))
}

/// Read raw bytes of a git blob for media previews, checking its header size
/// against [`fs::MAX_RAW_BYTES`] before decompressing.
pub(crate) fn read_blob_raw(repo: &gix::Repository, id: gix::ObjectId) -> Result<Vec<u8>> {
    let header = repo.find_header(id).map_err(Error::git)?;
    if header.kind() != gix::object::Kind::Blob {
        return Err(Error::BadRequest(format!("not a blob: {id}")));
    }
    let size = header.size();
    if size > fs::MAX_RAW_BYTES {
        return Err(Error::BadRequest(format!(
            "too large to preview: {size} bytes (limit {})",
            fs::MAX_RAW_BYTES
        )));
    }
    let obj = repo.find_object(id).map_err(Error::git)?;
    Ok(obj.detach().data)
}

/// Enforce size and binary guards on a historical blob before spawning `git blame`.
pub(crate) fn guard_blame_blob(
    repo: &gix::Repository,
    id: gix::ObjectId,
    path: &str,
) -> Result<()> {
    let header = repo.find_header(id).map_err(Error::git)?;
    if header.size() > fs::MAX_TEXT_BYTES {
        return Err(Error::BadRequest(format!(
            "file is too large to blame: {} bytes (limit {})",
            header.size(),
            fs::MAX_TEXT_BYTES
        )));
    }
    let obj = repo.find_object(id).map_err(Error::git)?;
    let data = &obj.data;
    if data[..data.len().min(8 * 1024)].contains(&0) {
        return Err(Error::BadRequest(format!(
            "binary file cannot be blamed: {path}"
        )));
    }
    Ok(())
}
