//! Go-to-definition orchestration across concentric scope rings:
//! Ring 0: same-file local scope & top-level declarations
//! Ring 1: config-aware imports, barrel/re-export chains, receiver type hints, Go same-package
//! Ring 2: language-scoped ripgrep + AST verification & relevance ranking

mod follow;

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use crate::pathlist::PathList;
use crate::{Result, paths};

use self::follow::{decl_to_hit, file_hit, find_in_go_package};
pub(crate) use self::follow::{follow_import_binding, follow_import_target};
use super::cursor::analyze_cursor;
use super::fallback::{self, FallbackDefQuery};
use super::lang::{Lang, ParsedFile, is_init_py, read_bounded_source};
use super::model::{CursorSymbol, CursorTarget, FileAnalysis};
use super::resolve::ResolverCtx;
use super::text::is_identifier;
use super::{DefinitionHit, DefinitionResult, DefinitionSource, NavRequest};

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
    if let Some(local) = analysis.find_local_decl(&sym.name, sym.cursor_byte, req.line) {
        return vec![decl_to_hit(&req.path, local, DefinitionSource::Local)];
    }

    if let Some(imp) = analysis.find_import_by_local(&sym.name) {
        let hits = follow_import_binding(root, resolver, lang, &req.path, imp, None);
        if !hits.is_empty() {
            return hits;
        }
    }

    if let Some(top) = analysis.find_top_level_decl(&sym.name, req.line) {
        return vec![decl_to_hit(&req.path, top, DefinitionSource::Local)];
    }

    if lang == Lang::Go {
        let pkg_hits = find_in_go_package(root, resolver, &req.path, &sym.name);
        if !pkg_hits.is_empty() {
            return pkg_hits;
        }
    }

    Vec::new()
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
    Ok(read_bounded_source(&abs))
}
