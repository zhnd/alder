//! Git metadata path classification and lazily-loaded per-directory `.gitignore`
//! matching used inside the raw `notify` callback.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use ignore::Match;
use ignore::gitignore::{Gitignore, GitignoreBuilder};

/// Whether the root-relative `path`'s file name is `name`.
pub(super) fn is_named(path: &str, name: &str) -> bool {
    path.rsplit('/').next() == Some(name)
}

/// Paths inside a worktree's own git dir that change what `status` / HEAD report.
pub(super) fn is_git_state(inner: &Path) -> bool {
    inner == Path::new("index")
        || inner == Path::new("HEAD")
        || inner.starts_with("refs")
        || inner.starts_with("logs")
        || inner == Path::new("packed-refs")
}

/// Paths inside a linked worktree's shared `common_dir` (the main repo's `.git`)
/// that affect this worktree: shared refs, reflogs under `logs/refs`, and
/// `packed-refs`. Excludes the main checkout's `index`/`HEAD`, `objects/`, and
/// sibling worktrees under `worktrees/`.
pub(super) fn is_common_git_state(inner: &Path) -> bool {
    inner.starts_with("refs")
        || inner.starts_with(Path::new("logs").join("refs"))
        || inner == Path::new("packed-refs")
}

/// Lazily loaded `.gitignore` matchers per directory, applied the way git
/// does: a path is ignored if it, or any of its parent directories, is matched
/// by the nearest `.gitignore` that has an opinion (deeper files win, `!`
/// re-includes). `info/exclude` applies at the root.
pub(super) struct IgnoreCache {
    root: PathBuf,
    excludes: Vec<PathBuf>,
    per_dir: HashMap<PathBuf, Gitignore>,
}

impl IgnoreCache {
    /// `git_dir` `None`: a plain folder, ruled by its `.gitignore` files alone.
    pub(super) fn new(root: &Path, git_dir: Option<&Path>) -> Self {
        let Some(git_dir) = git_dir else {
            return Self {
                root: root.to_path_buf(),
                excludes: Vec::new(),
                per_dir: HashMap::new(),
            };
        };
        let mut excludes = vec![git_dir.join("info/exclude")];
        // linked worktree: info/exclude is in the common dir (.git/worktrees/<n>/../..)
        if git_dir.parent().is_some_and(|p| p.ends_with("worktrees"))
            && let Some(common) = git_dir.parent().and_then(Path::parent)
        {
            excludes.push(common.join("info/exclude"));
        }
        Self {
            root: root.to_path_buf(),
            excludes,
            per_dir: HashMap::new(),
        }
    }

    pub(super) fn clear(&mut self) {
        self.per_dir.clear();
    }

    fn matcher(&mut self, dir_rel: &Path) -> &Gitignore {
        if !self.per_dir.contains_key(dir_rel) {
            let dir = self.root.join(dir_rel);
            let mut b = GitignoreBuilder::new(&dir);
            b.add(dir.join(".gitignore"));
            if dir_rel.as_os_str().is_empty() {
                for e in &self.excludes {
                    b.add(e);
                }
            }
            let gi = b.build().unwrap_or_else(|_| Gitignore::empty());
            self.per_dir.insert(dir_rel.to_path_buf(), gi);
        }
        &self.per_dir[dir_rel]
    }

    pub(super) fn is_ignored(&mut self, rel: &Path, is_dir: bool) -> bool {
        let comps: Vec<_> = rel.components().collect();
        let mut prefix = PathBuf::new();
        for (i, c) in comps.iter().enumerate() {
            prefix.push(c);
            let last = i + 1 == comps.len();
            let abs = self.root.join(&prefix);
            // nearest .gitignore with an opinion about `prefix` decides
            for depth in (0..=i).rev() {
                let dir_rel: PathBuf = comps[..depth].iter().collect();
                match self.matcher(&dir_rel).matched(&abs, !last || is_dir) {
                    Match::Ignore(_) => return true, // a parent dir ignored => all inside
                    Match::Whitelist(_) => break,
                    Match::None => {}
                }
            }
        }
        false
    }
}
