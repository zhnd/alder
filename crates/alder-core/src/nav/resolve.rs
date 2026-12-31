//! Module and import path resolution powered by `oxc_resolver` (JS/TS/tsconfig/exports)
//! plus lightweight path-list lookup for relative, Rust, Python, and C/C++ imports.

use std::collections::HashSet;
use std::path::Path;

use oxc_resolver::{ResolveOptions, Resolver, TsconfigDiscovery};
use tree_sitter::{Node, Tree};

use crate::pathlist::PathList;
use crate::paths;

use super::lang::{Lang, is_string_kind};

const JS_EXTENSIONS: &[&str] = &[
    ".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte",
    ".css", ".scss", ".json",
];

const FALLBACK_EXTENSIONS: &[&str] = &[
    "", ".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".rs", ".py",
    ".pyi", ".go", ".c", ".h", ".cc", ".cpp", ".hpp", ".java", ".json",
];

const INDEX_FILES: &[&str] = &[
    "/index.ts",
    "/index.tsx",
    "/index.js",
    "/index.jsx",
    "/mod.rs",
    "/__init__.py",
];

pub(super) struct ResolverCtx<'a> {
    root: &'a Path,
    paths: &'a PathList,
    oxc: Resolver,
}

impl<'a> ResolverCtx<'a> {
    pub fn new(root: &'a Path, paths: &'a PathList) -> Self {
        let options = ResolveOptions {
            tsconfig: Some(TsconfigDiscovery::Auto),
            extensions: JS_EXTENSIONS.iter().map(|s| (*s).to_owned()).collect(),
            extension_alias: vec![
                (
                    ".js".into(),
                    vec![".ts".into(), ".tsx".into(), ".d.ts".into(), ".js".into()],
                ),
                (".jsx".into(), vec![".tsx".into(), ".jsx".into()]),
                (".mjs".into(), vec![".mts".into(), ".mjs".into()]),
                (".cjs".into(), vec![".cts".into(), ".cjs".into()]),
            ],
            condition_names: vec![
                "types".into(),
                "import".into(),
                "require".into(),
                "node".into(),
                "default".into(),
            ],
            main_fields: vec![
                "types".into(),
                "typings".into(),
                "module".into(),
                "main".into(),
            ],
            symlinks: true,
            ..ResolveOptions::default()
        };
        Self {
            root,
            paths,
            oxc: Resolver::new(options),
        }
    }

    pub fn resolve_specifier(
        &self,
        lang: Option<Lang>,
        from_path: &str,
        spec: &str,
    ) -> Option<String> {
        let spec = spec.trim();
        if spec.is_empty() {
            return None;
        }
        if lang.is_some_and(Lang::is_js_like) {
            if let Some(found) = self.resolve_js(from_path, spec) {
                return Some(found);
            }
            // Fallback for `@/` or `~/` when no tsconfig exists
            if let Some(tail) = spec.strip_prefix("@/").or_else(|| spec.strip_prefix("~/")) {
                return self.try_base(tail);
            }
            return None;
        }
        if lang == Some(Lang::Rust)
            && let Some(found) = self.resolve_rust(from_path, spec)
        {
            return Some(found);
        }
        if lang == Some(Lang::Python)
            && let Some(found) = self.resolve_python(from_path, spec)
        {
            return Some(found);
        }
        self.resolve_relative(from_path, spec)
    }

    fn resolve_js(&self, from_path: &str, spec: &str) -> Option<String> {
        let abs_from = paths::resolve(self.root, from_path).ok().flatten()?;
        let res = self.oxc.resolve_file(&abs_from, spec).ok()?;
        let canonical = res.path().canonicalize().ok()?;
        let rel = paths::to_rel(self.root, &canonical)?;
        // Skip third-party node_modules while allowing symlinked monorepo workspace packages
        if rel.starts_with("node_modules/") || rel.contains("/node_modules/") {
            return None;
        }
        Some(rel)
    }

    fn resolve_rust(&self, from_path: &str, spec: &str) -> Option<String> {
        let dir = parent_dir(from_path);
        if let Some(rest) = spec.strip_prefix("self::") {
            let rel = rest.replace("::", "/");
            return self.try_rust_mod(&join_normalized(dir, &rel));
        }
        if let Some(rest) = spec.strip_prefix("super::") {
            let mut base = dir;
            let mut tail = rest;
            base = parent_dir(base);
            while let Some(next) = tail.strip_prefix("super::") {
                base = parent_dir(base);
                tail = next;
            }
            let rel = tail.replace("::", "/");
            return self.try_rust_mod(&join_normalized(base, &rel));
        }
        if let Some(rest) = spec.strip_prefix("crate::") {
            let crate_src = find_rust_src_root(from_path)?;
            let rel = rest.replace("::", "/");
            return self.try_rust_mod(&join_normalized(crate_src, &rel));
        }
        None
    }

    fn try_rust_mod(&self, base: &str) -> Option<String> {
        // Walk from full path upward by stripping trailing symbol segments (`crate::foo::Bar` -> `foo.rs`)
        let mut cur = base;
        loop {
            for cand in [format!("{cur}.rs"), format!("{cur}/mod.rs")] {
                if self.paths.contains_file(&cand) {
                    return Some(cand);
                }
            }
            match cur.rsplit_once('/') {
                Some((parent, _)) if !parent.is_empty() => cur = parent,
                _ => return None,
            }
        }
    }

    fn resolve_python(&self, from_path: &str, spec: &str) -> Option<String> {
        let dots = spec.bytes().take_while(|&b| b == b'.').count();
        let tail = spec[dots..].replace('.', "/");
        if dots > 0 {
            let mut base = parent_dir(from_path);
            for _ in 1..dots {
                base = parent_dir(base);
            }
            let joined = if tail.is_empty() {
                base.to_owned()
            } else {
                join_normalized(base, &tail)
            };
            return self.try_base(&joined);
        }
        self.try_base(&tail)
    }

    fn resolve_relative(&self, from_path: &str, spec: &str) -> Option<String> {
        let joined = join_normalized(parent_dir(from_path), spec);
        self.try_base(&joined).or_else(|| self.try_base(spec))
    }

    fn try_base(&self, base: &str) -> Option<String> {
        let clean = base.trim_matches('/');
        if clean.is_empty() {
            return None;
        }
        for ext in FALLBACK_EXTENSIONS {
            let cand = format!("{clean}{ext}");
            if self.paths.contains_file(&cand) {
                return Some(cand);
            }
        }
        for idx in INDEX_FILES {
            let cand = format!("{clean}{idx}");
            if self.paths.contains_file(&cand) {
                return Some(cand);
            }
        }
        None
    }
}

/// Extract import/use/include specifier strings from `tree` so `goto_definition` can check
/// directly imported files first and `find_references` can detect direct importers.
pub(super) fn extract_import_specifiers(tree: &Tree, source: &str, lang: Lang) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let root = tree.root_node();
    let mut cursor = root.walk();

    for child in root.children(&mut cursor) {
        match child.kind() {
            "import_statement" | "export_statement" if lang.is_js_like() => {
                if let Some(src) = child.child_by_field_name("source")
                    && let Some(spec) = unquote_node(src, source)
                    && seen.insert(spec.clone())
                {
                    out.push(spec);
                }
            }
            "use_declaration" if lang == Lang::Rust => {
                let raw = &source[child.byte_range()];
                for prefix in ["crate::", "self::", "super::"] {
                    if let Some(pos) = raw.find(prefix) {
                        let tail = &raw[pos..];
                        let end = tail.find([';', '{', ' ', '\n', '\r']).unwrap_or(tail.len());
                        let spec = tail[..end].trim_end_matches("::").to_owned();
                        if !spec.is_empty() && seen.insert(spec.clone()) {
                            out.push(spec);
                        }
                    }
                }
            }
            "mod_item" if lang == Lang::Rust && child.child_by_field_name("body").is_none() => {
                if let Some(name) = child.child_by_field_name("name") {
                    let spec = format!("self::{}", &source[name.byte_range()]);
                    if seen.insert(spec.clone()) {
                        out.push(spec);
                    }
                }
            }
            "import_from_statement" if lang == Lang::Python => {
                if let Some(m) = child.child_by_field_name("module_name") {
                    let spec = source[m.byte_range()].trim().to_owned();
                    if !spec.is_empty() && seen.insert(spec.clone()) {
                        out.push(spec);
                    }
                }
            }
            "preproc_include" if matches!(lang, Lang::C | Lang::Cpp) => {
                if let Some(p) = child.child_by_field_name("path")
                    && let Some(spec) = unquote_node(p, source)
                    && seen.insert(spec.clone())
                {
                    out.push(spec);
                }
            }
            _ => {}
        }
    }
    out
}

pub(super) fn unquote_node(node: Node<'_>, source: &str) -> Option<String> {
    let raw = source.get(node.byte_range())?.trim();
    if raw.len() >= 2
        && ((raw.starts_with('"') && raw.ends_with('"'))
            || (raw.starts_with('\'') && raw.ends_with('\''))
            || (raw.starts_with('`') && raw.ends_with('`'))
            || (raw.starts_with('<') && raw.ends_with('>')))
    {
        Some(raw[1..raw.len() - 1].to_owned())
    } else if is_string_kind(node.kind()) {
        Some(raw.to_owned())
    } else {
        None
    }
}

pub(super) fn parent_dir(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

pub(super) fn shared_prefix_len(a: &str, b: &str) -> usize {
    a.split('/')
        .zip(b.split('/'))
        .take_while(|(x, y)| x == y)
        .count()
}

fn find_rust_src_root(from_path: &str) -> Option<&str> {
    if let Some(pos) = from_path.rfind("/src/") {
        return Some(&from_path[..pos + 4]);
    }
    from_path.starts_with("src/").then_some("src")
}

fn join_normalized(dir: &str, rel: &str) -> String {
    let mut parts: Vec<&str> = if dir.is_empty() {
        Vec::new()
    } else {
        dir.split('/').filter(|s| !s.is_empty()).collect()
    };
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
