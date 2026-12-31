//! Visibility-scoped & import-affinity-ranked reference lookup.

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use crate::Result;
use crate::pathlist::PathList;

use super::cursor::analyze_cursor;
use super::definition::{follow_import_target, load_source};
use super::fallback::{self, WorkspaceRefQuery};
use super::lang::{Lang, ParsedFile, is_init_py};
use super::model::{CursorSymbol, CursorTarget};
use super::occurrences::find_occurrences_parsed;
use super::resolve::ResolverCtx;
use super::text::is_identifier;
use super::{NavRequest, ReferenceConfidence, ReferenceHit, ReferenceScope, ReferencesResult};

pub fn find_references(
    root: &Path,
    path_list: &PathList,
    req: &NavRequest,
    cancel: &AtomicBool,
) -> Result<ReferencesResult> {
    let started = Instant::now();
    let resolver = ResolverCtx::new(root, path_list);
    let lang = Lang::from_path(&req.path);
    let source = load_source(root, req)?;

    let mut symbol = req
        .token
        .as_deref()
        .unwrap_or("")
        .trim()
        .trim_matches(|c| matches!(c, '\'' | '"' | '`' | ';' | ',' | ')'))
        .to_owned();

    let mut defined_in: Option<String> = None;
    let mut same_dir_only = false;

    if let (Some(l), Some(src)) = (lang, source.as_deref())
        && req.line > 0
        && let Some(parsed) = ParsedFile::parse(src, l, is_init_py(&req.path))
        && let Some((CursorTarget::Symbol(sym), Some(analysis))) =
            analyze_cursor(&parsed, req.line, req.col)
    {
        let CursorSymbol {
            name,
            qualifier,
            on_declaration,
            on_import,
            cursor_byte,
            ..
        } = *sym;
        symbol = name.clone();

        // 1. Local variable / parameter -> restrict strictly to its enclosing lexical scope
        let local_decl = on_declaration.clone().filter(|d| d.is_local).or_else(|| {
            qualifier
                .is_none()
                .then(|| analysis.find_local_decl(&name, cursor_byte, 0).cloned())
                .flatten()
        });

        if let Some(decl) = local_decl {
            let occs = find_occurrences_parsed(
                &parsed,
                &analysis,
                &[&name],
                Some((decl.scope_start, decl.scope_end)),
                false,
            );
            return Ok(single_file_result(
                name,
                ReferenceScope::Local,
                &req.path,
                occs,
                started,
            ));
        }

        // 2. Non-exported file-private top-level declaration
        let file_decl = on_declaration
            .filter(|d| !d.is_local && d.container.is_none())
            .or_else(|| {
                (qualifier.is_none()
                    && on_import.is_none()
                    && analysis.find_import_by_local(&name).is_none())
                .then(|| analysis.find_top_level_decl(&name, 0).cloned())
                .flatten()
            });

        if let Some(decl) = file_decl {
            defined_in = Some(req.path.clone());
            if !decl.exported {
                if l == Lang::Go {
                    same_dir_only = true;
                } else {
                    let occs = find_occurrences_parsed(&parsed, &analysis, &[&name], None, true);
                    return Ok(single_file_result(
                        name,
                        ReferenceScope::File,
                        &req.path,
                        occs,
                        started,
                    ));
                }
            }
        } else {
            // 3. Imported symbol -> resolve canonical defining file and original exported name
            let imp = on_import.or_else(|| {
                qualifier
                    .as_deref()
                    .and_then(|q| analysis.find_import_by_local(q).cloned())
                    .or_else(|| analysis.find_import_by_local(&name).cloned())
            });
            if let Some(imp) = imp {
                if !imp.is_namespace
                    && let Some(orig) = imp.imported_name.as_deref()
                    && orig != "default"
                {
                    symbol = orig.to_owned();
                }
                let mut visited = HashSet::new();
                let target_hits = follow_import_target(
                    root,
                    &resolver,
                    l,
                    &req.path,
                    &imp.specifier,
                    Some(&symbol),
                    false,
                    imp.is_default,
                    None,
                    &mut visited,
                    0,
                );
                if let Some(first) = target_hits.first() {
                    defined_in = Some(first.path.clone());
                }
            }
        }
    }

    if !is_identifier(&symbol) {
        return Ok(ReferencesResult {
            token: symbol,
            scope: ReferenceScope::Workspace,
            defined_in,
            hits: Vec::new(),
            total: 0,
            truncated: false,
            elapsed_ms: started.elapsed().as_millis() as u64,
        });
    }

    let ws = fallback::search_references_workspace(
        root,
        &resolver,
        &WorkspaceRefQuery {
            lang,
            from_path: &req.path,
            symbol: &symbol,
            defined_in: defined_in.as_deref(),
            same_dir_only,
        },
        cancel,
    )?;

    Ok(ReferencesResult {
        token: symbol,
        scope: if same_dir_only {
            ReferenceScope::Package
        } else {
            ReferenceScope::Workspace
        },
        defined_in,
        hits: ws.hits,
        total: ws.total,
        truncated: ws.truncated,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

fn single_file_result(
    token: String,
    scope: ReferenceScope,
    path: &str,
    occs: Vec<super::model::AstOccurrence>,
    started: Instant,
) -> ReferencesResult {
    let hits: Vec<ReferenceHit> = occs
        .into_iter()
        .map(|o| ReferenceHit {
            path: path.to_owned(),
            line: o.line,
            col: o.col,
            end_col: o.end_col,
            text: o.text,
            kind: o.kind,
            confidence: ReferenceConfidence::Exact,
        })
        .collect();
    let total = hits.len();
    ReferencesResult {
        token,
        scope,
        defined_in: Some(path.to_owned()),
        hits,
        total,
        truncated: false,
        elapsed_ms: started.elapsed().as_millis() as u64,
    }
}
