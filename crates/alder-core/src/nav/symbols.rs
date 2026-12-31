//! In-file symbol outline for Quick Open `@` (`⌘⇧O`), powered by `tree-sitter-tags`
//! with lightweight scanners for Markdown headings and CSS/SCSS selectors.

use std::path::Path;

use crate::{Result, paths};

use super::lang::{Lang, extract_tags, read_bounded_source};
use super::{NavSymbolKind, OutlineSymbol, OutlineSymbolKind};

const MAX_OUTLINE_SYMBOLS: usize = 2_000;
const MAX_FALLBACK_LINES: usize = 25_000;
const MAX_FALLBACK_LINE_LEN: usize = 1_000;

/// Extract navigable outline symbols for `path` (from unsaved `content` when provided,
/// otherwise reading `path` from disk).
pub fn file_symbols(root: &Path, path: &str, content: Option<&str>) -> Result<Vec<OutlineSymbol>> {
    let owned;
    let source = match content {
        Some(c) => c,
        None => {
            let Some(abs) = paths::resolve(root, path)? else {
                return Ok(Vec::new());
            };
            let Some(raw) = read_bounded_source(&abs) else {
                return Ok(Vec::new());
            };
            owned = raw;
            &owned
        }
    };
    Ok(extract_outline_symbols(source, path))
}

/// Pure outline extractor: uses `tree-sitter-tags` for supported languages and
/// lightweight line scanners for Markdown headings & CSS/SCSS/LESS selectors.
pub fn extract_outline_symbols(source: &str, path: &str) -> Vec<OutlineSymbol> {
    if let Some(lang) = Lang::from_path(path) {
        return extract_tags(source, lang, None)
            .into_iter()
            .filter(|t| t.is_definition)
            .filter_map(|t| {
                let kind = match t.kind {
                    NavSymbolKind::Function => OutlineSymbolKind::Function,
                    NavSymbolKind::Method => OutlineSymbolKind::Method,
                    NavSymbolKind::Class => OutlineSymbolKind::Class,
                    NavSymbolKind::Interface => OutlineSymbolKind::Interface,
                    NavSymbolKind::Type | NavSymbolKind::Module => OutlineSymbolKind::Type,
                    NavSymbolKind::Enum => OutlineSymbolKind::Enum,
                    NavSymbolKind::Struct => OutlineSymbolKind::Struct,
                    NavSymbolKind::Trait => OutlineSymbolKind::Trait,
                    NavSymbolKind::Const => OutlineSymbolKind::Const,
                    NavSymbolKind::Variable | NavSymbolKind::Field | NavSymbolKind::File => {
                        return None;
                    }
                };
                Some(OutlineSymbol {
                    name: t.name,
                    kind,
                    line: t.line,
                    container: None,
                })
            })
            .take(MAX_OUTLINE_SYMBOLS)
            .collect();
    }

    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".md") || lower.ends_with(".mdx") || lower.ends_with(".markdown") {
        return extract_markdown_headings(source);
    }
    if lower.ends_with(".css") || lower.ends_with(".scss") || lower.ends_with(".less") {
        return extract_css_selectors(source);
    }
    Vec::new()
}

fn extract_markdown_headings(source: &str) -> Vec<OutlineSymbol> {
    let mut out = Vec::new();
    let mut in_fence = false;
    for (i, line) in source.lines().take(MAX_FALLBACK_LINES).enumerate() {
        if line.len() > MAX_FALLBACK_LINE_LEN {
            continue;
        }
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
        if (1..=6).contains(&hashes) && trimmed.as_bytes().get(hashes) == Some(&b' ') {
            let title = trimmed[hashes + 1..].trim().trim_end_matches('#').trim();
            if !title.is_empty() {
                out.push(OutlineSymbol {
                    name: title.to_owned(),
                    kind: OutlineSymbolKind::Heading,
                    line: i as u64 + 1,
                    container: None,
                });
                if out.len() >= MAX_OUTLINE_SYMBOLS {
                    break;
                }
            }
        }
    }
    out
}

fn extract_css_selectors(source: &str) -> Vec<OutlineSymbol> {
    let mut out = Vec::new();
    for (i, line) in source.lines().take(MAX_FALLBACK_LINES).enumerate() {
        if line.len() > MAX_FALLBACK_LINE_LEN {
            continue;
        }
        let trimmed = line.trim();
        if let Some(sel) = trimmed.strip_suffix('{') {
            let name = sel.trim();
            if !name.is_empty() && !name.starts_with("/*") && !name.starts_with("//") {
                out.push(OutlineSymbol {
                    name: name.to_owned(),
                    kind: OutlineSymbolKind::Class,
                    line: i as u64 + 1,
                    container: None,
                });
                if out.len() >= MAX_OUTLINE_SYMBOLS {
                    break;
                }
            }
        }
    }
    out
}
