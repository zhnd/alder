//! Config-aware module and import specifier resolver with per-request memoization.
//!
//! Uses `PathList::contains_file` (O(log N) binary search on the cached lex index)
//! and `PathList::direct_files_in_dir` (O(log N + k)) so zero 300k-entry HashSets
//! are allocated per navigation request, and caches parsed `tsconfig.json`,
//! `package.json`, `Cargo.toml`, and `go.mod` lookups across multi-file walks.

mod js_ts;
pub(crate) mod jsonc;
mod others;
mod rust;

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::Path;

use crate::pathlist::PathList;

use super::lang::Lang;

pub(super) const JS_EXTENSIONS: &[&str] = &[
    "", ".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte",
    ".css", ".scss", ".json",
];

pub(super) const JS_INDEX_FILES: &[&str] = &[
    "/index.ts",
    "/index.tsx",
    "/index.mts",
    "/index.js",
    "/index.jsx",
    "/index.mjs",
    "/index.d.ts",
];

pub(super) const GENERAL_EXTENSIONS: &[&str] = &[
    "", ".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".rs", ".py", ".pyi", ".go", ".c",
    ".h", ".cc", ".cpp", ".hpp", ".java", ".vue", ".svelte", ".css", ".scss", ".json",
];

pub(super) const GENERAL_INDEX_FILES: &[&str] = &[
    "/index.ts",
    "/index.tsx",
    "/index.js",
    "/index.jsx",
    "/mod.rs",
    "/__init__.py",
];

/// Request-scoped module resolver with memoized project config caches.
pub struct ResolverCtx<'a> {
    root: &'a Path,
    paths: &'a PathList,
    /// Directory -> parsed nearest tsconfig/jsconfig (None = no config above that dir).
    tsconfigs: RefCell<HashMap<String, Option<js_ts::TsConfigPaths>>>,
    /// Directory -> parsed nearest package.json `#imports` rules.
    pkg_imports: RefCell<HashMap<String, Vec<(String, String)>>>,
    /// Lazy workspace JS/TS packages indexed by package name (`@org/pkg` -> manifest info).
    ws_packages: RefCell<Option<HashMap<String, js_ts::WorkspacePkg>>>,
    /// Lazy workspace Rust crates indexed by normalized crate name (`alder_core` -> `crates/alder-core/src`).
    ws_crates: RefCell<Option<HashMap<String, String>>>,
    /// Directory -> nearest `(go_mod_dir, module_prefix)`.
    go_mods: RefCell<HashMap<String, Option<(String, String)>>>,
}

impl<'a> ResolverCtx<'a> {
    pub fn new(root: &'a Path, paths: &'a PathList) -> Self {
        Self {
            root,
            paths,
            tsconfigs: RefCell::new(HashMap::new()),
            pkg_imports: RefCell::new(HashMap::new()),
            ws_packages: RefCell::new(None),
            ws_crates: RefCell::new(None),
            go_mods: RefCell::new(HashMap::new()),
        }
    }

    pub fn has(&self, path: &str) -> bool {
        self.paths.contains_file(path)
    }

    pub fn all(&self) -> &'a [String] {
        &self.paths.paths
    }

    /// Return all `.go` files directly inside `dir` (non-test files first), O(log N + k).
    pub fn go_files_in_dir(&self, dir: &str) -> Vec<String> {
        let mut out: Vec<String> = self
            .paths
            .direct_files_in_dir(dir)
            .into_iter()
            .filter(|p| p.ends_with(".go"))
            .map(str::to_owned)
            .collect();
        out.sort_by_key(|p| (p.ends_with("_test.go"), p.clone()));
        out
    }

    /// Return all direct files in `dir` matching `lang` (O(log N + k)).
    pub fn direct_files_for_lang(&self, dir: &str, lang: Option<Lang>) -> Vec<String> {
        self.paths
            .direct_files_in_dir(dir)
            .into_iter()
            .filter(|p| lang.is_none_or(|l| l.matches_path(p)))
            .map(str::to_owned)
            .collect()
    }

    /// Resolve an import/module specifier written in `from_path` to candidate file path(s).
    pub fn resolve_specifier(
        &self,
        lang: Option<Lang>,
        from_path: &str,
        specifier: &str,
    ) -> Vec<String> {
        let spec = specifier.trim();
        if spec.is_empty() {
            return Vec::new();
        }
        match lang {
            Some(l) if l.is_js_like() => {
                js_ts::resolve(self, from_path, spec).into_iter().collect()
            }
            Some(Lang::Rust) => rust::resolve(self, from_path, spec),
            Some(Lang::Go) => others::resolve_go(self, from_path, spec),
            Some(Lang::Python) => others::resolve_python(self, from_path, spec)
                .into_iter()
                .collect(),
            Some(l) if l.is_c_like() => others::resolve_c_cpp(self, from_path, spec)
                .into_iter()
                .collect(),
            Some(Lang::Java) => others::resolve_java(self, from_path, spec)
                .into_iter()
                .collect(),
            _ => others::resolve_generic(self, from_path, spec)
                .into_iter()
                .collect(),
        }
    }

    /// Try resolving a base path with JS/TS extensions, ESM `.js`->`.ts` rewrite, and index files.
    pub(super) fn try_js_base(&self, base: &str) -> Option<String> {
        let base = base.trim_matches('/');
        if base.is_empty() {
            return None;
        }
        for (from_ext, replacements) in [
            (".js", &[".ts", ".tsx", ".js", ".jsx"][..]),
            (".jsx", &[".tsx", ".jsx"][..]),
            (".mjs", &[".mts", ".mjs"][..]),
            (".cjs", &[".cts", ".cjs"][..]),
        ] {
            if let Some(stem) = base.strip_suffix(from_ext) {
                if self.has(base) {
                    return Some(base.to_owned());
                }
                for rep in replacements {
                    let cand = format!("{stem}{rep}");
                    if self.has(&cand) {
                        return Some(cand);
                    }
                }
                for idx in JS_INDEX_FILES {
                    let cand = format!("{stem}{idx}");
                    if self.has(&cand) {
                        return Some(cand);
                    }
                }
            }
        }
        for ext in JS_EXTENSIONS {
            let cand = format!("{base}{ext}");
            if self.has(&cand) {
                return Some(cand);
            }
        }
        for idx in JS_INDEX_FILES {
            let cand = format!("{base}{idx}");
            if self.has(&cand) {
                return Some(cand);
            }
        }
        None
    }

    pub(super) fn try_general_base(&self, base: &str) -> Option<String> {
        let base = base.trim_matches('/');
        if base.is_empty() {
            return None;
        }
        for ext in GENERAL_EXTENSIONS {
            let cand = format!("{base}{ext}");
            if self.has(&cand) {
                return Some(cand);
            }
        }
        for idx in GENERAL_INDEX_FILES {
            let cand = format!("{base}{idx}");
            if self.has(&cand) {
                return Some(cand);
            }
        }
        None
    }

    /// Nearest suffix match in the worktree (prefers longest shared directory prefix with `from_path`).
    pub(super) fn nearest_suffix(
        &self,
        tail: &str,
        from_path: &str,
        js_only: bool,
    ) -> Option<String> {
        let tail = tail.trim_matches('/');
        if tail.is_empty() {
            return None;
        }
        let exts = if js_only {
            JS_EXTENSIONS
        } else {
            GENERAL_EXTENSIONS
        };
        let idxs = if js_only {
            JS_INDEX_FILES
        } else {
            GENERAL_INDEX_FILES
        };

        let mut targets: Vec<String> = Vec::with_capacity(exts.len() + idxs.len() + 2);
        if js_only && let Some(stem) = tail.strip_suffix(".js") {
            targets.push(format!("{stem}.ts"));
            targets.push(format!("{stem}.tsx"));
        }
        for ext in exts {
            targets.push(format!("{tail}{ext}"));
        }
        for idx in idxs {
            targets.push(format!("{tail}{idx}"));
        }

        if !from_path.contains('/') {
            for t in &targets {
                if self.has(t) {
                    return Some(t.clone());
                }
            }
        }

        let slashed: Vec<String> = targets.iter().map(|t| format!("/{t}")).collect();
        let from_parts: Vec<&str> = from_path.split('/').collect();
        let mut best: Option<&str> = None;
        let mut best_shared = 0usize;

        for p in self.all() {
            if p.ends_with('/') {
                continue;
            }
            if !targets.iter().any(|t| p == t) && !slashed.iter().any(|s| p.ends_with(s)) {
                continue;
            }
            let shared = shared_prefix_len(&from_parts, p);
            let better = match best {
                None => true,
                Some(prev) => {
                    shared > best_shared || (shared == best_shared && p.len() < prev.len())
                }
            };
            if better {
                best = Some(p.as_str());
                best_shared = shared;
            }
        }
        best.map(str::to_owned)
    }
}

/// Normalize a relative path built from directory segments and a relative specifier.
pub fn join_normalized(from_dir: &str, rel: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    if !from_dir.is_empty() {
        parts.extend(from_dir.split('/').filter(|s| !s.is_empty()));
    }
    for seg in rel.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

pub fn parent_dir(path: &str) -> &str {
    match path.rsplit_once('/') {
        Some((dir, _)) => dir,
        None => "",
    }
}

pub fn shared_prefix_len(from_parts: &[&str], other: &str) -> usize {
    let mut shared = 0usize;
    for (a, b) in from_parts.iter().zip(other.split('/')) {
        if *a == b {
            shared += 1;
        } else {
            break;
        }
    }
    shared
}
