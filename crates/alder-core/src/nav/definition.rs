//! Go-to-definition orchestration across concentric scope rings:
//! Ring 0: same-file local scope & top-level declarations
//! Ring 1: config-aware imports, barrel/re-export chains, receiver type hints, Go same-package
//! Ring 2: language-scoped ripgrep + AST verification & relevance ranking

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use crate::pathlist::PathList;
use crate::{Result, paths};

use super::cursor::analyze_cursor;
use super::extract::extract_file_analysis;
use super::fallback::{self, FallbackDefQuery};
use super::lang::{Lang, MAX_PARSE_BYTES, ParsedFile, is_init_py};
use super::model::{CursorSymbol, CursorTarget, DeclInfo, FileAnalysis};
use super::resolve::{ResolverCtx, parent_dir};
use super::text::is_identifier;
use super::type_hint::extract_primary_type_name;
use super::{DefinitionHit, DefinitionResult, DefinitionSource, NavRequest, NavSymbolKind};

const MAX_REEXPORT_DEPTH: usize = 5;

pub fn goto_definition(
    root: &Path,
    path_list: &PathList,
    req: &NavRequest,
    cancel: &AtomicBool,
) -> Result<DefinitionResult> {
    let started = Instant::now();
    let resolver = ResolverCtx::new(root, path_list);
    let lang = Lang::from_path(&req.path);
    let source = load_source(root, req)?;

    if let (Some(l), Some(src)) = (lang, source.as_deref())
        && req.line > 0
        && let Some(parsed) = ParsedFile::parse(src, l, is_init_py(&req.path))
        && let Some((target, analysis_opt)) = analyze_cursor(&parsed, req.line, req.col)
    {
        return resolve_ast_target(
            root,
            &resolver,
            l,
            req,
            target,
            analysis_opt,
            cancel,
            started,
        );
    }

    fallback_without_ast(root, &resolver, lang, req, cancel, started)
}

#[allow(clippy::too_many_arguments)]
fn resolve_ast_target(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    lang: Lang,
    req: &NavRequest,
    target: CursorTarget,
    analysis_opt: Option<FileAnalysis>,
    cancel: &AtomicBool,
    started: Instant,
) -> Result<DefinitionResult> {
    let elapsed = || started.elapsed().as_millis() as u64;
    match target {
        CursorTarget::None => Ok(DefinitionResult {
            token: String::new(),
            hits: Vec::new(),
            on_declaration: false,
            elapsed_ms: elapsed(),
        }),
        CursorTarget::ImportPath { specifier } => {
            let hits = resolver
                .resolve_specifier(Some(lang), &req.path, &specifier)
                .into_iter()
                .map(file_hit)
                .collect();
            Ok(DefinitionResult {
                token: specifier,
                hits,
                on_declaration: false,
                elapsed_ms: elapsed(),
            })
        }
        CursorTarget::Symbol(sym) => {
            let analysis = analysis_opt.expect("Symbol target always has FileAnalysis");
            let sym = *sym;

            // 1. Clicking directly on an import binding (`import { foo as bar } from "./x"`)
            if let Some(imp) = &sym.on_import {
                let hits = follow_import_binding(root, resolver, lang, &req.path, imp, None);
                if !hits.is_empty() {
                    return Ok(DefinitionResult {
                        token: sym.name,
                        hits,
                        on_declaration: false,
                        elapsed_ms: elapsed(),
                    });
                }
            }

            // 2. Clicking directly on a declaration site -> signal UI to switch to Find References
            if let Some(decl) = &sym.on_declaration {
                return Ok(DefinitionResult {
                    token: sym.name,
                    hits: vec![decl_to_hit(&req.path, decl, DefinitionSource::Local)],
                    on_declaration: true,
                    elapsed_ms: elapsed(),
                });
            }

            // 3. Qualified vs unqualified concentric resolution
            let resolved = if sym.qualifier.is_some() {
                resolve_qualified(root, resolver, lang, req, &sym, &analysis)
            } else {
                resolve_unqualified(root, resolver, lang, req, &sym, &analysis)
            };
            if !resolved.is_empty() {
                return Ok(DefinitionResult {
                    token: sym.name,
                    hits: resolved,
                    on_declaration: false,
                    elapsed_ms: elapsed(),
                });
            }

            // 4. Ranked language-scoped ripgrep + AST fallback
            let hits = fallback::search_definition_candidates(
                root,
                resolver,
                &FallbackDefQuery {
                    name: &sym.name,
                    from_path: &req.path,
                    click_line: req.line,
                    lang: Some(lang),
                    qualifier: sym.qualifier.as_deref(),
                    receiver_type: sym.receiver_type.as_deref(),
                },
                cancel,
            )?;
            Ok(DefinitionResult {
                token: sym.name,
                hits,
                on_declaration: false,
                elapsed_ms: elapsed(),
            })
        }
    }
}

fn resolve_qualified(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    lang: Lang,
    req: &NavRequest,
    sym: &CursorSymbol,
    analysis: &FileAnalysis,
) -> Vec<DefinitionHit> {
    let Some(qual) = sym.qualifier.as_deref() else {
        return Vec::new();
    };

    // 3a. Rust full module path (`crate::a::b::Item`, `super::x::Y`, `self::m::f`)
    if lang == Lang::Rust
        && let Some(first) = sym.qualifier_chain.first()
        && matches!(first.as_str(), "crate" | "super" | "self")
    {
        let full_mod = sym.qualifier_chain.join("::");
        let mut visited = HashSet::new();
        let hits = follow_import_target(
            root,
            resolver,
            lang,
            &req.path,
            &full_mod,
            Some(&sym.name),
            false,
            false,
            None,
            &mut visited,
            0,
        );
        if !hits.is_empty() {
            return hits;
        }
    }

    // 3b. Qualifier matches an import (`api.search`, `paths::resolve`, `pkg.Func`)
    if let Some(imp) = analysis.find_import_by_local(qual) {
        let mut visited = HashSet::new();
        let container_hint = if imp.is_namespace {
            None
        } else {
            imp.imported_name.as_deref()
        };
        let hits = follow_import_target(
            root,
            resolver,
            lang,
            &req.path,
            &imp.specifier,
            Some(&sym.name),
            false,
            false,
            container_hint,
            &mut visited,
            0,
        );
        if !hits.is_empty() {
            return hits;
        }
    }

    // 3c. Qualifier is a local object / enum / class / struct in current file
    if let Some(member) = analysis.find_member(qual, &sym.name, Some(req.line)) {
        return vec![decl_to_hit(&req.path, member, DefinitionSource::Local)];
    }

    // 3d. Receiver type hint (`core.search()` -> `Alder`, `this.save()` -> enclosing class)
    if let Some(rt) = sym.receiver_type.as_deref() {
        if let Some(member) = analysis.find_member(rt, &sym.name, Some(req.line)) {
            return vec![decl_to_hit(&req.path, member, DefinitionSource::TypeHint)];
        }
        if let Some(type_imp) = analysis.find_import_by_local(rt) {
            let mut visited = HashSet::new();
            let target_type = type_imp.imported_name.as_deref().unwrap_or(rt);
            let hits = follow_import_target(
                root,
                resolver,
                lang,
                &req.path,
                &type_imp.specifier,
                Some(&sym.name),
                false,
                false,
                Some(target_type),
                &mut visited,
                0,
            );
            if !hits.is_empty() {
                return hits
                    .into_iter()
                    .map(|mut h| {
                        h.source = DefinitionSource::TypeHint;
                        h
                    })
                    .collect();
            }
        }
    }

    Vec::new()
}

fn resolve_unqualified(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    lang: Lang,
    req: &NavRequest,
    sym: &CursorSymbol,
    analysis: &FileAnalysis,
) -> Vec<DefinitionHit> {
    // 4a. Enclosing local scope (shadows imports)
    if let Some(local) = analysis.find_local_decl(&sym.name, sym.cursor_byte, req.line) {
        return vec![decl_to_hit(&req.path, local, DefinitionSource::Local)];
    }

    // 4b. File imports (`import { useService } from "./use-service"`, `use crate::paths::resolve;`)
    if let Some(imp) = analysis.find_import_by_local(&sym.name) {
        let hits = follow_import_binding(root, resolver, lang, &req.path, imp, None);
        if !hits.is_empty() {
            return hits;
        }
    }

    // 4c. Top-level declarations in the current file
    if let Some(top) = analysis.find_top_level_decl(&sym.name, req.line) {
        return vec![decl_to_hit(&req.path, top, DefinitionSource::Local)];
    }

    // 4d. Go same-package sibling files
    if lang == Lang::Go {
        let pkg_hits = find_in_go_package(root, resolver, &req.path, &sym.name);
        if !pkg_hits.is_empty() {
            return pkg_hits;
        }
    }

    Vec::new()
}

pub(crate) fn follow_import_binding(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    lang: Lang,
    from_path: &str,
    imp: &super::model::ImportBinding,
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
        let Ok(content) = std::fs::read_to_string(&abs) else {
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

fn find_in_go_package(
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
        let Ok(content) = std::fs::read_to_string(&abs) else {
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

fn fallback_without_ast(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    lang: Option<Lang>,
    req: &NavRequest,
    cancel: &AtomicBool,
    started: Instant,
) -> Result<DefinitionResult> {
    let raw_tok = req.token.as_deref().unwrap_or("").trim();
    let token = raw_tok
        .trim_matches(|c| matches!(c, '\'' | '"' | '`' | ';' | ',' | ')'))
        .to_owned();
    let elapsed = || started.elapsed().as_millis() as u64;

    if token.is_empty() {
        return Ok(DefinitionResult {
            token,
            hits: Vec::new(),
            on_declaration: false,
            elapsed_ms: elapsed(),
        });
    }

    if token.starts_with("./")
        || token.starts_with("../")
        || token.starts_with("@/")
        || token.starts_with("~/")
        || token == "."
        || token == ".."
    {
        let targets = resolver.resolve_specifier(lang, &req.path, &token);
        if !targets.is_empty() {
            return Ok(DefinitionResult {
                token,
                hits: targets.into_iter().map(file_hit).collect(),
                on_declaration: false,
                elapsed_ms: elapsed(),
            });
        }
    }

    if !is_identifier(&token) {
        return Ok(DefinitionResult {
            token,
            hits: Vec::new(),
            on_declaration: false,
            elapsed_ms: elapsed(),
        });
    }

    let hits = fallback::search_definition_candidates(
        root,
        resolver,
        &FallbackDefQuery {
            name: &token,
            from_path: &req.path,
            click_line: req.line,
            lang,
            qualifier: None,
            receiver_type: None,
        },
        cancel,
    )?;
    Ok(DefinitionResult {
        token,
        hits,
        on_declaration: false,
        elapsed_ms: elapsed(),
    })
}

pub(crate) fn load_source(root: &Path, req: &NavRequest) -> Result<Option<String>> {
    if let Some(c) = &req.content {
        return Ok(Some(c.clone()));
    }
    if req.path.is_empty() {
        return Ok(None);
    }
    let Some(abs) = paths::resolve(root, &req.path)? else {
        return Ok(None);
    };
    let Ok(meta) = std::fs::metadata(&abs) else {
        return Ok(None);
    };
    if !meta.is_file() || meta.len() > MAX_PARSE_BYTES as u64 {
        return Ok(None);
    }
    Ok(std::fs::read_to_string(abs).ok())
}

fn decl_to_hit(path: &str, decl: &DeclInfo, source: DefinitionSource) -> DefinitionHit {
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

fn file_hit(path: String) -> DefinitionHit {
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
