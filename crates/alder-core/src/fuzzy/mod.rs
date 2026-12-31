//! Optimal fuzzy file & folder matcher for Quick Open (`⌘P`).
//!
//! Runs directly against `alder-core`'s cached `PathList` (and its lazy `DirSpan`
//! index) so Quick Open never needs to transfer hundreds of thousands of paths
//! into the webview.

mod dp;
mod query;

use std::cmp::Ordering;

use serde::Serialize;

use self::dp::{Scratch, score_target};
use self::query::parse_tokens;
use crate::pathlist::{DirSpan, PathList};

/// Maximum file results returned for a single Quick Open query.
const MAX_LIMIT: usize = 200;
/// Maximum matched folders returned in normal query mode.
const MAX_FOLDER_HITS: usize = 8;
/// How many top matched folders get their direct children populated inline.
const AUTO_EXPAND_FOLDERS: usize = 3;
/// Max inline preview children per auto-expanded folder.
const INLINE_CHILD_LIMIT: usize = 8;
/// Maximum folders returned in explicit `dir/` browse mode.
const MAX_BROWSE_FOLDERS: usize = 5;

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FuzzyPathHit {
    pub path: String,
    pub score: f64,
    /// Matched indices as UTF-16 code-unit offsets (matching JS `path[i]`).
    pub positions: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FolderChild {
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FuzzyFolderHit {
    /// Relative directory path without trailing slash (`""` for worktree root in `/` browse).
    pub path: String,
    pub score: f64,
    /// Matched indices in `path` as UTF-16 code-unit offsets.
    pub positions: Vec<u32>,
    /// Total number of non-directory files anywhere inside this folder.
    pub file_count: usize,
    /// Total number of direct children (files + immediate subfolders) inside this folder.
    pub direct_count: usize,
    /// Direct children surfaced automatically under this folder.
    pub children: Vec<FolderChild>,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FuzzyPathResult {
    pub hits: Vec<FuzzyPathHit>,
    pub folders: Vec<FuzzyFolderHit>,
    /// True when the query ended with `/` (explicit folder browse mode).
    pub folder_browse: bool,
    /// Total number of files (excluding empty-directory entries) in the worktree.
    pub total: usize,
}

/// Filter a cached [`PathList`] against `query`, returning top file matches and
/// matched folders (with automatic direct children).
pub fn filter_path_list(list: &PathList, query: &str, limit: usize) -> FuzzyPathResult {
    let limit = limit.min(MAX_LIMIT);
    let total = list.file_count();
    let normalized = query.trim().replace('\\', "/");
    let stripped = if normalized == "./" {
        "/"
    } else {
        normalized.strip_prefix("./").unwrap_or(&normalized)
    };
    let trimmed = stripped.trim();

    if trimmed.is_empty() || limit == 0 {
        return FuzzyPathResult {
            hits: Vec::new(),
            folders: Vec::new(),
            folder_browse: false,
            total,
        };
    }

    let root_anchored = trimmed.starts_with('/');
    let folder_browse = trimmed.ends_with('/');
    let body = trimmed.trim_start_matches('/').trim_end_matches('/').trim();

    if folder_browse && body.is_empty() {
        let (children, direct_count) = list.direct_children("", 0, list.paths.len(), false, limit);
        let root_hit = FuzzyFolderHit {
            path: String::new(),
            score: 1000.0,
            positions: Vec::new(),
            file_count: total,
            direct_count,
            children: children
                .into_iter()
                .map(|(path, is_dir)| FolderChild { path, is_dir })
                .collect(),
        };
        return FuzzyPathResult {
            hits: Vec::new(),
            folders: vec![root_hit],
            folder_browse: true,
            total,
        };
    }

    let parsed = parse_tokens(body, root_anchored);
    if parsed.is_empty() {
        return FuzzyPathResult {
            hits: Vec::new(),
            folders: Vec::new(),
            folder_browse,
            total,
        };
    }

    let mut scratch = Scratch::default();
    let dirs = list.dirs();

    // Score matching directories without cloning positions until Top-K winners are chosen.
    let mut dir_matches: Vec<(usize, f64)> = Vec::new();
    for (idx, dir) in dirs.iter().enumerate() {
        if let Some(score) = score_target(&dir.path, &parsed, &mut scratch) {
            dir_matches.push((idx, score));
        }
    }
    let cmp_dir = |a: &(usize, f64), b: &(usize, f64)| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(Ordering::Equal)
            .then_with(|| dirs[a.0].path.len().cmp(&dirs[b.0].path.len()))
            .then_with(|| dirs[a.0].path.cmp(&dirs[b.0].path))
    };
    let dir_cap = if folder_browse {
        MAX_BROWSE_FOLDERS
    } else {
        MAX_FOLDER_HITS
    };
    if dir_matches.len() > dir_cap {
        dir_matches.select_nth_unstable_by(dir_cap, cmp_dir);
        dir_matches.truncate(dir_cap);
    }
    dir_matches.sort_by(cmp_dir);

    if folder_browse {
        let folders = dir_matches
            .into_iter()
            .enumerate()
            .map(|(rank, (idx, score))| {
                let d: &DirSpan = &dirs[idx];
                let _ = score_target(&d.path, &parsed, &mut scratch);
                let positions = scratch.positions.clone();
                let child_cap = if rank == 0 { limit } else { INLINE_CHILD_LIMIT };
                let (children, direct_count) =
                    list.direct_children(&d.path, d.start, d.end, false, child_cap);
                FuzzyFolderHit {
                    path: d.path.clone(),
                    score,
                    positions,
                    file_count: d.file_count,
                    direct_count,
                    children: children
                        .into_iter()
                        .map(|(path, is_dir)| FolderChild { path, is_dir })
                        .collect(),
                }
            })
            .collect();
        return FuzzyPathResult {
            hits: Vec::new(),
            folders,
            folder_browse: true,
            total,
        };
    }

    let folders: Vec<FuzzyFolderHit> = dir_matches
        .into_iter()
        .enumerate()
        .map(|(rank, (idx, score))| {
            let d: &DirSpan = &dirs[idx];
            let _ = score_target(&d.path, &parsed, &mut scratch);
            let positions = scratch.positions.clone();
            let child_cap = if rank < AUTO_EXPAND_FOLDERS {
                INLINE_CHILD_LIMIT
            } else {
                0
            };
            let (children, direct_count) =
                list.direct_children(&d.path, d.start, d.end, true, child_cap);
            FuzzyFolderHit {
                path: d.path.clone(),
                score,
                positions,
                file_count: d.file_count,
                direct_count,
                children: children
                    .into_iter()
                    .map(|(path, is_dir)| FolderChild { path, is_dir })
                    .collect(),
            }
        })
        .collect();

    // Score matching files with lightweight (index, score) pairs, select Top-K in O(N),
    // then extract highlight positions only for the winners.
    let mut file_matches: Vec<(usize, f64)> = Vec::new();
    for (idx, path) in list.paths.iter().enumerate() {
        if path.ends_with('/') {
            continue;
        }
        if let Some(score) = score_target(path, &parsed, &mut scratch) {
            file_matches.push((idx, score));
        }
    }

    let cmp_file = |a: &(usize, f64), b: &(usize, f64)| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(Ordering::Equal)
            .then_with(|| list.paths[a.0].len().cmp(&list.paths[b.0].len()))
            .then_with(|| list.paths[a.0].cmp(&list.paths[b.0]))
    };
    if file_matches.len() > limit {
        file_matches.select_nth_unstable_by(limit, cmp_file);
        file_matches.truncate(limit);
    }
    file_matches.sort_by(cmp_file);

    let hits: Vec<FuzzyPathHit> = file_matches
        .into_iter()
        .map(|(idx, score)| {
            let path = &list.paths[idx];
            let _ = score_target(path, &parsed, &mut scratch);
            FuzzyPathHit {
                path: path.clone(),
                score,
                positions: scratch.positions.clone(),
            }
        })
        .collect();

    FuzzyPathResult {
        hits,
        folders,
        folder_browse: false,
        total,
    }
}

/// Convenience helper for slices (used in unit tests).
pub fn filter_paths(paths: &[String], query: &str, limit: usize) -> FuzzyPathResult {
    let list = PathList::new(paths.to_vec(), false);
    filter_path_list(&list, query, limit)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(list: &[&str]) -> Vec<String> {
        list.iter().map(|v| (*v).to_owned()).collect()
    }

    #[test]
    fn skips_empty_queries_and_directories_and_ranks_basename_first() {
        let paths = s(&[
            "btn/other.ts",
            "empty/",
            "src/button/index.ts",
            "src/components/button.tsx",
            "src/ui/MyButton.tsx",
        ]);

        let empty = filter_paths(&paths, "   ", 50);
        assert!(empty.hits.is_empty());
        assert!(empty.folders.is_empty());
        assert_eq!(empty.total, 4);

        let res = filter_paths(&paths, "btn", 50);
        assert_eq!(res.total, 4);
        assert_eq!(res.hits[0].path, "src/components/button.tsx");
        assert!(!res.hits.iter().any(|h| h.path.ends_with('/')));
        assert_eq!(res.folders[0].path, "btn");
        assert_eq!(res.folders[0].children.len(), 1);
        assert_eq!(res.folders[0].children[0].path, "btn/other.ts");
    }

    #[test]
    fn optimal_dp_aligns_segment_instead_of_greedy_earlier_char() {
        let paths = s(&[
            "web/src/components/code-surface/find-bar/index.tsx",
            "web/src/components/code-surface/find-bar/libs.ts",
            "web/src/components/code-surface/find-bar/types.ts",
        ]);
        let res = filter_paths(&paths, "find-bar", 20);
        assert_eq!(
            res.folders[0].path,
            "web/src/components/code-surface/find-bar"
        );
        let start = "web/src/components/code-surface/".len() as u32;
        assert_eq!(
            res.folders[0].positions,
            (start..start + 8).collect::<Vec<_>>()
        );
        assert_eq!(res.folders[0].file_count, 3);
        assert_eq!(res.folders[0].direct_count, 3);
        assert_eq!(res.folders[0].children.len(), 3);
        assert_eq!(
            res.folders[0].children[0].path,
            "web/src/components/code-surface/find-bar/index.tsx"
        );
    }

    #[test]
    fn trailing_slash_browses_folder_and_root() {
        let paths = s(&[
            "crates/alder/src/main.rs",
            "web/src/components/find-bar/index.tsx",
            "web/src/components/find-bar/libs.ts",
            "README.md",
        ]);

        let browse = filter_paths(&paths, "find-bar/", 50);
        assert!(browse.folder_browse);
        assert!(browse.hits.is_empty());
        assert_eq!(browse.folders[0].path, "web/src/components/find-bar");
        assert_eq!(browse.folders[0].children.len(), 2);

        let root = filter_paths(&paths, "/", 50);
        assert!(root.folder_browse);
        assert_eq!(root.folders.len(), 1);
        assert_eq!(root.folders[0].path, "");
        assert_eq!(root.folders[0].direct_count, 3);
        assert!(root.folders[0].children[0].is_dir);

        let dot_root = filter_paths(&paths, "./", 50);
        assert!(dot_root.folder_browse);
        assert_eq!(dot_root.folders[0].path, "");
        assert_eq!(dot_root.folders[0].direct_count, 3);
    }

    #[test]
    fn supports_multi_token_slash_paths_and_root_anchor() {
        let paths = s(&[
            "crates/alder/src/main.rs",
            "web/src/modules/files/components/quick-open/index.tsx",
            "web/src/modules/files/index.tsx",
            "web/src/modules/git/index.tsx",
        ]);

        let multi = filter_paths(&paths, "index quick", 20);
        assert_eq!(
            multi.hits[0].path,
            "web/src/modules/files/components/quick-open/index.tsx"
        );

        let slash = filter_paths(&paths, "quick-open/index", 20);
        assert_eq!(
            slash.hits[0].path,
            "web/src/modules/files/components/quick-open/index.tsx"
        );

        let anchored = filter_paths(&paths, "/crates", 20);
        assert_eq!(anchored.hits.len(), 1);
        assert_eq!(anchored.hits[0].path, "crates/alder/src/main.rs");
        assert!(
            anchored
                .folders
                .iter()
                .all(|f| f.path.starts_with("crates"))
        );

        let dotted = filter_paths(&paths, "./crates\\alder\\src\\main.rs", 20);
        assert_eq!(dotted.hits[0].path, "crates/alder/src/main.rs");
    }

    #[test]
    fn tracks_exact_utf16_positions_for_unicode_paths() {
        let paths = s(&["src/app.ts", "文档/架构设计.md"]);
        let res = filter_paths(&paths, "架设", 10);
        assert_eq!(res.hits.len(), 1);
        assert_eq!(res.hits[0].path, "文档/架构设计.md");
        assert_eq!(res.hits[0].positions, vec![3, 5]);
    }

    #[test]
    fn handles_large_monorepo_pathlist_quickly() {
        let mut paths = Vec::with_capacity(100_000);
        for pkg in 0..50 {
            for comp in 0..100 {
                for f in 0..20 {
                    paths.push(format!(
                        "packages/pkg-{pkg:02}/components/comp-{comp:03}/file-{f:02}.tsx"
                    ));
                }
            }
        }
        let list = PathList::new(paths, false);
        let res = filter_path_list(&list, "comp-042", 80);
        assert_eq!(res.total, 100_000);
        assert!(!res.folders.is_empty());
        assert!(res.folders[0].path.ends_with("comp-042"));
        assert_eq!(res.folders[0].file_count, 20);
        assert_eq!(res.folders[0].children.len(), INLINE_CHILD_LIMIT);

        let browse = filter_path_list(&list, "pkg-12/comp-042/", 80);
        assert!(browse.folder_browse);
        assert_eq!(
            browse.folders[0].path,
            "packages/pkg-12/components/comp-042"
        );
        assert_eq!(browse.folders[0].children.len(), 20);
    }
}
