//! Cross-file import, barrel/re-export, object-spread, type-alias unwrap,
//! and Go same-package definition following.

use std::collections::HashSet;
use std::path::Path;

use crate::paths;

use super::super::extract::extract_file_analysis;
use super::super::lang::{Lang, is_init_py, read_bounded_source};
use super::super::model::{DeclInfo, FileAnalysis, ImportBinding};
use super::super::resolve::{ResolverCtx, parent_dir};
use super::super::type_hint::extract_primary_type_name;
use super::super::{DefinitionHit, DefinitionSource, NavSymbolKind};

const MAX_REEXPORT_DEPTH: usize = 5;

pub(crate) fn follow_import_binding(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    lang: Lang,
    from_path: &str,
    imp: &ImportBinding,
    container_hint: Option<&str>,
) -> Vec<DefinitionHit> {
    let mut visited = HashSet::new();
    follow_import_target(
        root,
        resolver,
        lang,
        from_path,
        &imp.specifier,
        imp.imported_name.as_deref(),
        imp.is_namespace,
        imp.is_default,
        container_hint,
        &mut visited,
        0,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn follow_import_target(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    lang: Lang,
    from_path: &str,
    specifier: &str,
    target_symbol: Option<&str>,
    is_namespace: bool,
    is_default: bool,
    container_hint: Option<&str>,
    visited: &mut HashSet<String>,
    depth: usize,
) -> Vec<DefinitionHit> {
    if depth > MAX_REEXPORT_DEPTH {
        return Vec::new();
    }
    let targets = resolver.resolve_specifier(Some(lang), from_path, specifier);
    if targets.is_empty() {
        return Vec::new();
    }

    // Pure namespace import with no target symbol (`import * as ns from "./x"` clicked on `ns`)
    if is_namespace && target_symbol.is_none() {
        return targets.into_iter().map(file_hit).collect();
    }

    let mut out = Vec::new();
    for target_path in &targets {
        let visit_key = format!(
            "{}:{}:{}",
            target_path,
            target_symbol.unwrap_or("*"),
            container_hint.unwrap_or("")
        );
        if !visited.insert(visit_key) {
            continue;
        }
        let Ok(Some(abs)) = paths::resolve(root, target_path) else {
            continue;
        };
        let Some(content) = read_bounded_source(&abs) else {
            continue;
        };
        let target_lang = Lang::from_path(target_path).unwrap_or(lang);
        let Some(analysis) = extract_file_analysis(&content, target_lang, is_init_py(target_path))
        else {
            continue;
        };

        if let Some(sym) = target_symbol {
            // 1. Direct container member (`api.search`, `Alder::authorize`)
            if let Some(container) = container_hint
                && let Some(member) = analysis.find_member(container, sym, None)
            {
                out.push(decl_to_hit(target_path, member, DefinitionSource::Import));
                continue;
            }
            // 2. Direct exported/top-level symbol (`export function foo`, Rust `pub fn resolve`)
            if container_hint.is_none()
                && let Some(decl) = analysis.find_exported_or_top_decl(sym, is_default)
            {
                out.push(decl_to_hit(target_path, decl, DefinitionSource::Import));
                continue;
            }
            // 3. Re-exports & object spreads (`export * from`, `pub use log::*;`, `{ ...searchApi }`)
            out.extend(follow_reexports(
                root,
                resolver,
                target_lang,
                target_path,
                &analysis,
                sym,
                container_hint,
                visited,
                depth,
            ));

            // 4. Rust 1-hop type-alias unwrap (`pub type Core<'a> = State<'a, Arc<Alder>>;`)
            if out.is_empty()
                && let Some(container) = container_hint
                && let Some(alias_decl) = analysis.find_exported_or_top_decl(container, false)
                && alias_decl.kind == NavSymbolKind::Type
                && let Some((_, rhs)) = alias_decl.text.split_once('=')
                && let Some(unwrapped) = extract_primary_type_name(rhs)
                && unwrapped != container
            {
                if let Some(member) = analysis.find_member(&unwrapped, sym, None) {
                    out.push(decl_to_hit(target_path, member, DefinitionSource::TypeHint));
                } else if let Some(imp) = analysis.find_import_by_local(&unwrapped) {
                    out.extend(follow_import_target(
                        root,
                        resolver,
                        target_lang,
                        target_path,
                        &imp.specifier,
                        Some(sym),
                        false,
                        false,
                        Some(&unwrapped),
                        visited,
                        depth + 1,
                    ));
                }
            }

            // 5. Local re-export via separate import (`import { foo } from "./impl"; export { foo };`)
            if out.is_empty()
                && container_hint.is_none()
                && let Some(imp) = analysis.find_import_by_local(sym)
            {
                out.extend(follow_import_target(
                    root,
                    resolver,
                    target_lang,
                    target_path,
                    &imp.specifier,
                    imp.imported_name.as_deref().or(Some(sym)),
                    imp.is_namespace,
                    imp.is_default,
                    None,
                    visited,
                    depth + 1,
                ));
            }
        } else if is_default
            && let Some(first_exp) = analysis
                .declarations
                .iter()
                .find(|d| d.exported && !d.is_local)
        {
            out.push(decl_to_hit(
                target_path,
                first_exp,
                DefinitionSource::Import,
            ));
        }
    }

    // Fall back to file line 1 only for default/namespace module imports (e.g. `use crate::paths;`)
    if out.is_empty()
        && targets.len() == 1
        && (is_default || is_namespace)
        && container_hint.is_none()
    {
        out.push(file_hit(targets.into_iter().next().unwrap()));
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn follow_reexports(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    target_lang: Lang,
    target_path: &str,
    analysis: &FileAnalysis,
    sym: &str,
    container_hint: Option<&str>,
    visited: &mut HashSet<String>,
    depth: usize,
) -> Vec<DefinitionHit> {
    let mut out = Vec::new();
    for re in &analysis.re_exports {
        if re.is_local_spread {
            if let Some(local_imp) = analysis.find_import_by_local(&re.specifier) {
                out.extend(follow_import_target(
                    root,
                    resolver,
                    target_lang,
                    target_path,
                    &local_imp.specifier,
                    Some(sym),
                    false,
                    false,
                    local_imp.imported_name.as_deref(),
                    visited,
                    depth + 1,
                ));
            }
            continue;
        }

        let matches_re = match re.exported_name.as_deref() {
            Some(exp) => exp == sym || container_hint == Some(exp),
            None => true,
        };
        if !matches_re {
            continue;
        }
        let next_sym = if re.exported_name.as_deref() == Some(sym) {
            re.original_name.as_deref().unwrap_or(sym)
        } else {
            sym
        };
        let next_container =
            if container_hint.is_some() && re.exported_name.as_deref() == container_hint {
                re.original_name.as_deref().or(container_hint)
            } else {
                container_hint
            };
        let nested = follow_import_target(
            root,
            resolver,
            target_lang,
            target_path,
            &re.specifier,
            Some(next_sym),
            false,
            false,
            next_container,
            visited,
            depth + 1,
        );
        if !nested.is_empty() {
            out.extend(nested);
            if re.exported_name.is_some() {
                break;
            }
        }
    }
    out
}

pub(super) fn find_in_go_package(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    from_path: &str,
    name: &str,
) -> Vec<DefinitionHit> {
    let dir = parent_dir(from_path);
    let mut hits = Vec::new();
    for p in resolver.go_files_in_dir(dir) {
        if p == from_path {
            continue;
        }
        let Ok(Some(abs)) = paths::resolve(root, &p) else {
            continue;
        };
        let Some(content) = read_bounded_source(&abs) else {
            continue;
        };
        if let Some(analysis) = extract_file_analysis(&content, Lang::Go, false)
            && let Some(decl) = analysis.find_top_level_decl(name, 0)
        {
            hits.push(decl_to_hit(&p, decl, DefinitionSource::SamePackage));
        }
    }
    hits
}

pub(super) fn decl_to_hit(path: &str, decl: &DeclInfo, source: DefinitionSource) -> DefinitionHit {
    DefinitionHit {
        path: path.to_owned(),
        line: decl.line,
        col: decl.col,
        end_col: decl.end_col,
        text: decl.text.clone(),
        kind: decl.kind,
        container: decl.container.clone(),
        source,
    }
}

pub(super) fn file_hit(path: String) -> DefinitionHit {
    DefinitionHit {
        text: path.clone(),
        path,
        line: 1,
        col: 0,
        end_col: 0,
        kind: NavSymbolKind::File,
        container: None,
        source: DefinitionSource::Import,
    }
}
