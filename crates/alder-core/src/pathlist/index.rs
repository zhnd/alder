//! Lazy directory span indexing and direct-children slicing over a presorted
//! [`super::PathList`].

/// One directory in a [`super::PathList`], pointing to the contiguous slice of entries
/// under it (guaranteed by `PathList`'s DFS tree ordering).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DirSpan {
    /// Directory path relative to worktree root, without trailing slash.
    pub path: String,
    /// Inclusive start index in `PathList::paths`.
    pub start: usize,
    /// Exclusive end index in `PathList::paths`.
    pub end: usize,
    /// Total number of non-directory file entries inside this directory subtree.
    pub file_count: usize,
}

/// Build contiguous `[start..end)` spans and recursive file counts for every unique directory
/// in a presorted `PathList::paths` slice in one linear pass.
pub(crate) fn build_dir_spans(paths: &[String]) -> Vec<DirSpan> {
    struct Frame {
        seg: String,
        path: String,
        start: usize,
        file_count: usize,
    }

    let mut stack: Vec<Frame> = Vec::new();
    let mut out: Vec<DirSpan> = Vec::new();

    for (idx, raw) in paths.iter().enumerate() {
        let is_empty_dir = raw.ends_with('/');
        let dir_slice = if is_empty_dir {
            &raw[..raw.len() - 1]
        } else {
            match raw.rsplit_once('/') {
                Some((parent, _)) => parent,
                None => "",
            }
        };

        let mut segs: Vec<&str> = Vec::new();
        if !dir_slice.is_empty() {
            segs.extend(dir_slice.split('/'));
        }

        let mut common = 0usize;
        while common < stack.len() && common < segs.len() && stack[common].seg == segs[common] {
            common += 1;
        }

        while stack.len() > common {
            let popped = stack.pop().unwrap();
            if let Some(parent) = stack.last_mut() {
                parent.file_count += popped.file_count;
            }
            out.push(DirSpan {
                path: popped.path,
                start: popped.start,
                end: idx,
                file_count: popped.file_count,
            });
        }

        for &seg in &segs[common..] {
            let full = match stack.last() {
                Some(parent) => format!("{}/{seg}", parent.path),
                None => seg.to_owned(),
            };
            stack.push(Frame {
                seg: seg.to_owned(),
                path: full,
                start: idx,
                file_count: 0,
            });
        }

        if !is_empty_dir && let Some(leaf) = stack.last_mut() {
            leaf.file_count += 1;
        }
    }

    let end = paths.len();
    while let Some(popped) = stack.pop() {
        if let Some(parent) = stack.last_mut() {
            parent.file_count += popped.file_count;
        }
        out.push(DirSpan {
            path: popped.path,
            start: popped.start,
            end,
            file_count: popped.file_count,
        });
    }

    out
}

pub(crate) fn direct_children_in_slice(
    slice: &[String],
    dir: &str,
    files_first: bool,
    limit: usize,
) -> (Vec<(String, bool)>, usize) {
    let prefix = if dir.is_empty() {
        String::new()
    } else {
        format!("{dir}/")
    };
    let mut subfolders: Vec<String> = Vec::new();
    let mut files: Vec<String> = Vec::new();
    let mut last_sub: Option<&str> = None;

    for raw in slice {
        let Some(rest) = raw.strip_prefix(&prefix) else {
            continue;
        };
        if rest.is_empty() {
            continue;
        }
        if let Some(slash) = rest.find('/') {
            let name = &rest[..slash];
            if !name.is_empty() && last_sub != Some(name) {
                last_sub = Some(name);
                subfolders.push(if prefix.is_empty() {
                    name.to_owned()
                } else {
                    format!("{prefix}{name}")
                });
            }
        } else {
            files.push(raw.clone());
        }
    }

    let total = subfolders.len() + files.len();
    if limit == 0 {
        return (Vec::new(), total);
    }

    let mut out = Vec::with_capacity(total.min(limit));
    if files_first {
        // Inline preview: prioritize direct files, but reserve up to 2 slots for subfolders
        // when both files and subfolders exist so subdirectories remain discoverable.
        let sub_reserve = if !files.is_empty() && !subfolders.is_empty() && total > limit {
            subfolders.len().min(2).min(limit)
        } else {
            0
        };
        let file_cap = limit.saturating_sub(sub_reserve);
        for f in files.into_iter().take(file_cap) {
            out.push((f, false));
        }
        let rem = limit.saturating_sub(out.len());
        for d in subfolders.into_iter().take(rem) {
            out.push((d, true));
        }
    } else {
        // Explicit folder browse (`dir/`): Explorer order (subfolders first, then files).
        for d in subfolders.into_iter().take(limit) {
            out.push((d, true));
        }
        let rem = limit.saturating_sub(out.len());
        for f in files.into_iter().take(rem) {
            out.push((f, false));
        }
    }
    (out, total)
}
