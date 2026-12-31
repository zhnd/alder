//! Incremental `PathList` patching for small filesystem change bursts: drops
//! affected subtrees, rescans only what changed on disk, and merges new entries
//! in sorted order in O(N + K log N).

use std::cmp::Ordering;
use std::collections::HashSet;
use std::path::Path;

use ignore::WalkBuilder;

use super::sort::{Entry, compare_entries, compare_path_to_entry};
use super::{MAX_PATHS, PathList, build, list_all};
use crate::{Result, paths, worktree};

/// Past this many new entries [`patch`] sorts the whole list once.
pub(super) const MAX_PATCH_INSERTS: usize = 2_000;

/// `last` (an earlier [`list_all`]) brought up to date after the root-relative
/// `changed` paths were created, removed or renamed: each is dropped with
/// everything under it, then what is on disk now is added back (a folder by
/// walking just that folder, under the same ignore rules). The watcher only
/// reports paths that are not ignored, and a changed `.gitignore` makes it
/// ask for a whole walk instead. A truncated list is walked again.
pub fn patch(root: &Path, last: &PathList, changed: &[String]) -> Result<PathList> {
    if last.truncated {
        return list_all(root);
    }
    let changed_roots = collapse_prefixes(changed);
    if changed_roots.is_empty() {
        return Ok(PathList::new(last.paths.clone(), false));
    }
    let changed_set: HashSet<&str> = changed_roots.iter().map(String::as_str).collect();
    let changed_at = |path: &str| {
        if changed_set.contains(path) {
            return true;
        }
        let mut cur = path;
        while let Some((parent, _)) = cur.rsplit_once('/') {
            if changed_set.contains(parent) {
                return true;
            }
            cur = parent;
        }
        false
    };
    let mut kept: Vec<String> = last
        .paths
        .iter()
        .filter(|p| !changed_at(p.strip_suffix('/').unwrap_or(p)))
        .cloned()
        .collect();
    let Some(found) = on_disk(root, &changed_roots, MAX_PATHS) else {
        return list_all(root);
    };
    // Folders that may have become empty or stopped being empty: an empty one
    // is listed as `dir/`, one holding anything is implied by its entries.
    let mut dirs: HashSet<String> = found
        .iter()
        .filter(|(_, is_dir)| *is_dir)
        .map(|(p, _)| p.clone())
        .collect();
    for rel in &changed_roots {
        let mut dir = rel.as_str();
        while let Some((parent, _)) = dir.rsplit_once('/') {
            dir = parent;
            if !dirs.contains(dir) && root.join(dir).is_dir() {
                dirs.insert(dir.to_string());
            }
        }
    }
    let mut holding: HashSet<String> = HashSet::new();
    let mut note = |path: &str| {
        let mut dir = path;
        while let Some((parent, _)) = dir.rsplit_once('/') {
            dir = parent;
            if dirs.contains(dir) && !holding.contains(dir) {
                holding.insert(dir.to_string());
            }
        }
    };
    for p in &kept {
        note(p.strip_suffix('/').unwrap_or(p));
    }
    for (p, _) in &found {
        note(p);
    }
    let mut listed_empty: HashSet<String> = HashSet::new();
    kept.retain(|p| match p.strip_suffix('/') {
        Some(dir) if dirs.contains(dir) => {
            let empty = !holding.contains(dir);
            if empty {
                listed_empty.insert(dir.to_string());
            }
            empty
        }
        _ => true,
    });
    let mut added: Vec<(String, bool)> = found.into_iter().filter(|(_, is_dir)| !is_dir).collect();
    added.extend(
        dirs.into_iter()
            .filter(|d| !holding.contains(d) && !listed_empty.contains(d))
            .map(|d| (d, true)),
    );
    added.sort_unstable();
    added.dedup();
    if kept.len() + added.len() > MAX_PATHS {
        return list_all(root);
    }
    if added.is_empty() {
        return Ok(PathList::new(kept, false));
    }
    if added.len() > MAX_PATCH_INSERTS {
        let mut entries: Vec<(String, bool)> = kept
            .into_iter()
            .map(|p| match p.strip_suffix('/') {
                Some(dir) => (dir.to_string(), true),
                None => (p, false),
            })
            .collect();
        entries.extend(added);
        return Ok(build(entries, false));
    }
    let mut added: Vec<Entry> = added.into_iter().map(|(p, d)| Entry::new(p, d)).collect();
    added.sort_unstable_by(compare_entries);
    // Find every insertion index with O(K log N) lazy comparisons, then merge
    // in a single O(N + K) pass instead of shifting `kept` on every insert.
    let mut positions = Vec::with_capacity(added.len());
    let mut at = 0;
    for e in &added {
        at += kept[at..].partition_point(|p| compare_path_to_entry(p, e) == Ordering::Less);
        positions.push(at);
    }
    let mut merged = Vec::with_capacity(kept.len() + added.len());
    let mut kept_it = kept.into_iter();
    let mut consumed = 0;
    for (idx, e) in positions.into_iter().zip(added) {
        if idx > consumed {
            merged.extend(kept_it.by_ref().take(idx - consumed));
            consumed = idx;
        }
        merged.push(if e.is_dir {
            format!("{}/", e.path)
        } else {
            e.path
        });
    }
    merged.extend(kept_it);
    Ok(PathList::new(merged, false))
}

/// Normalize changed paths and drop any path already covered by an ancestor in the list.
pub(super) fn collapse_prefixes(changed: &[String]) -> Vec<String> {
    let mut norm: Vec<&str> = changed
        .iter()
        .map(|s| s.trim_end_matches('/'))
        .filter(|s| !s.is_empty())
        .collect();
    norm.sort_unstable();
    let mut out: Vec<String> = Vec::with_capacity(norm.len());
    for p in norm {
        if out.last().is_some_and(|prev| is_at_or_under(p, prev)) {
            continue;
        }
        out.push(p.to_string());
    }
    out
}

/// Whether `path` is `dir` or inside it (both root-relative).
fn is_at_or_under(path: &str, dir: &str) -> bool {
    path.strip_prefix(dir)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// What [`list_all`] would list at and under each of `changed` now: files,
/// and folders (marked `true`) whether or not they hold anything. Returns
/// `None` if walking exceeds `max_entries`, so the caller falls back to a full walk.
fn on_disk(root: &Path, changed: &[String], max_entries: usize) -> Option<Vec<(String, bool)>> {
    let in_repo = worktree::in_repository(root);
    let mut found = Vec::new();
    for rel in changed {
        if paths::has_git_component(Path::new(rel)) {
            continue;
        }
        let abs = root.join(rel);
        let Ok(meta) = abs.symlink_metadata() else {
            continue;
        };
        if found.len() >= max_entries {
            return None;
        }
        if !meta.is_dir() {
            found.push((rel.clone(), false));
            continue;
        }
        found.push((rel.clone(), true));
        for entry in WalkBuilder::new(&abs)
            .hidden(false)
            .follow_links(false)
            .require_git(in_repo)
            .filter_entry(|e| e.file_name() != ".git")
            .build()
            .flatten()
        {
            if entry.depth() == 0 {
                continue;
            }
            if found.len() >= max_entries {
                return None;
            }
            let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
            if let Some(rel) = paths::to_rel(root, entry.path()) {
                found.push((rel, is_dir));
            }
        }
    }
    Some(found)
}
