//! Tree-sitter-powered in-file symbol outline for Quick Open `@` (`⌘⇧O`),
//! with lightweight fallback for Markdown headings and CSS/SCSS selectors.

use std::path::Path;

use crate::{Result, paths};

use super::extract::extract_file_analysis;
use super::lang::{Lang, MAX_PARSE_BYTES, is_init_py};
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
            let Ok(meta) = std::fs::metadata(&abs) else {
                return Ok(Vec::new());
            };
            if !meta.is_file() || meta.len() > MAX_PARSE_BYTES as u64 {
                return Ok(Vec::new());
            }
            let Ok(raw) = std::fs::read_to_string(abs) else {
                return Ok(Vec::new());
            };
            owned = raw;
            &owned
        }
    };

    Ok(extract_outline_symbols(source, path))
}

/// Pure outline extractor: uses Tree-sitter for supported code languages and
/// lightweight scanners for Markdown headings & CSS/SCSS/LESS selectors.
pub fn extract_outline_symbols(source: &str, path: &str) -> Vec<OutlineSymbol> {
    if let Some(lang) = Lang::from_path(path) {
        // Guard against single-line minified JS/TS bundles
        if is_likely_minified(source) {
            return Vec::new();
        }
        if let Some(analysis) = extract_file_analysis(source, lang, is_init_py(path)) {
            let mut out = Vec::new();
            for d in analysis.declarations {
                if d.is_local {
                    continue;
                }
                // Skip non-exported uncontained plain variables/fields to keep outline clean
                let kind = match d.kind {
                    NavSymbolKind::Function => OutlineSymbolKind::Function,
                    NavSymbolKind::Method => OutlineSymbolKind::Method,
                    NavSymbolKind::Class => OutlineSymbolKind::Class,
                    NavSymbolKind::Interface => OutlineSymbolKind::Interface,
                    NavSymbolKind::Type | NavSymbolKind::Module => OutlineSymbolKind::Type,
                    NavSymbolKind::Enum => OutlineSymbolKind::Enum,
                    NavSymbolKind::Struct => OutlineSymbolKind::Struct,
                    NavSymbolKind::Trait => OutlineSymbolKind::Trait,
                    NavSymbolKind::Const => {
                        if d.exported || d.container.is_none() {
                            OutlineSymbolKind::Const
                        } else {
                            continue;
                        }
                    }
                    NavSymbolKind::Variable => {
                        if d.exported && d.container.is_none() {
                            OutlineSymbolKind::Const
                        } else {
                            continue;
                        }
                    }
                    NavSymbolKind::Field | NavSymbolKind::File => continue,
                };
                out.push(OutlineSymbol {
                    name: d.name,
                    kind,
                    line: d.line,
                    container: d.container,
                });
                if out.len() >= MAX_OUTLINE_SYMBOLS {
                    break;
                }
            }
            return out;
        }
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

fn is_likely_minified(source: &str) -> bool {
    let mut non_empty = 0usize;
    let mut long_lines = 0usize;
    for line in source.lines().take(20) {
        if !line.trim().is_empty() {
            non_empty += 1;
            if line.len() > 2_000 {
                long_lines += 1;
            }
        }
    }
    non_empty > 0 && long_lines * 2 >= non_empty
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
        let hashes = line.bytes().take_while(|&b| b == b'#').count();
        if (1..=6).contains(&hashes) && line.as_bytes().get(hashes) == Some(&b' ') {
            let title = line[hashes + 1..].trim().trim_end_matches('#').trim();
            if !title.is_empty() {
                out.push(OutlineSymbol {
                    name: format!("{} {title}", &line[..hashes]),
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
        let indent = line
            .bytes()
            .take_while(|&b| b == b' ' || b == b'\t')
            .count();
        let trimmed = line.trim();
        if indent <= 2
            && (trimmed.starts_with('.') || trimmed.starts_with('#') || trimmed.starts_with('@'))
            && let Some((sel, _)) = trimmed.split_once('{')
        {
            let name = sel.trim();
            if !name.is_empty() && !name.contains(',') {
                out.push(OutlineSymbol {
                    name: name.to_owned(),
                    kind: OutlineSymbolKind::Type,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_ts_rust_python_markdown_and_css_outlines() {
        let ts = "/* function ignored() {} */\nexport interface Auth { token: string }\nexport class Client {\n  async login() {}\n}\nexport const helper = () => 1;\n";
        let syms = extract_outline_symbols(ts, "src/auth.ts");
        let pairs: Vec<(&str, OutlineSymbolKind)> =
            syms.iter().map(|s| (s.name.as_str(), s.kind)).collect();
        assert_eq!(
            pairs,
            vec![
                ("Auth", OutlineSymbolKind::Interface),
                ("Client", OutlineSymbolKind::Class),
                ("login", OutlineSymbolKind::Method),
                ("helper", OutlineSymbolKind::Function),
            ]
        );
        assert_eq!(syms[2].container.as_deref(), Some("Client"));

        let rs = "pub struct App;\nimpl App {\n    pub fn run(&self) {}\n}\nfn helper() {}\n";
        let rs_syms = extract_outline_symbols(rs, "src/main.rs");
        assert_eq!(
            rs_syms
                .iter()
                .map(|s| (s.name.as_str(), s.kind, s.container.as_deref()))
                .collect::<Vec<_>>(),
            vec![
                ("App", OutlineSymbolKind::Struct, None),
                ("run", OutlineSymbolKind::Method, Some("App")),
                ("helper", OutlineSymbolKind::Function, None),
            ]
        );

        let md = "# Title\n```md\n## Ignored\n```\n## Section\n";
        let md_syms = extract_outline_symbols(md, "README.md");
        assert_eq!(md_syms.len(), 2);
        assert_eq!(md_syms[0].name, "# Title");
        assert_eq!(md_syms[1].name, "## Section");

        let css = ".card {\n  color: red;\n}\n@media (dark) {\n}\n";
        let css_syms = extract_outline_symbols(css, "app.css");
        assert_eq!(css_syms.len(), 2);
        assert_eq!(css_syms[0].name, ".card");
    }

    #[test]
    fn skips_minified_bundles() {
        let min = format!("function a(){{}}{}", "const x=1;".repeat(400));
        assert!(extract_outline_symbols(&min, "dist/bundle.js").is_empty());
    }
}
