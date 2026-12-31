//! Rust module path resolution (`crate::`, `super::`, `self::`, `mod`, workspace `Cargo.toml`).

use std::collections::HashMap;

use crate::paths;

use super::{ResolverCtx, join_normalized, parent_dir};

pub(super) fn resolve(ctx: &ResolverCtx<'_>, from_path: &str, spec: &str) -> Vec<String> {
    let clean = spec.trim_start_matches("::");
    let segs: Vec<&str> = clean.split("::").filter(|s| !s.is_empty()).collect();
    if segs.is_empty() {
        return Vec::new();
    }

    let first = segs[0];
    let rest = &segs[1..];

    match first {
        "crate" => find_crate_src_dir(ctx, from_path)
            .map(|src| resolve_from_dir(ctx, &src, rest, true))
            .unwrap_or_default(),
        "self" => {
            let mod_dir = module_dir(from_path);
            resolve_from_dir(ctx, &mod_dir, rest, false)
        }
        "super" => {
            let mut dir = module_dir(from_path);
            let mut idx = 0usize;
            while idx < segs.len() && segs[idx] == "super" {
                dir = parent_dir(&dir).to_owned();
                idx += 1;
            }
            resolve_from_dir(ctx, &dir, &segs[idx..], true)
        }
        other => {
            let mod_dir = module_dir(from_path);
            let local = resolve_from_dir(ctx, &mod_dir, &segs, false);
            if !local.is_empty() {
                return local;
            }
            if let Some(src_dir) = workspace_crate_src_dir(ctx, other) {
                return resolve_from_dir(ctx, &src_dir, rest, true);
            }
            find_crate_src_dir(ctx, from_path)
                .map(|src| resolve_from_dir(ctx, &src, &segs, true))
                .unwrap_or_default()
        }
    }
}

/// Directory containing child modules of `from_path`.
fn module_dir(from_path: &str) -> String {
    let file = from_path.rsplit('/').next().unwrap_or(from_path);
    let dir = parent_dir(from_path);
    if matches!(file, "lib.rs" | "main.rs" | "mod.rs") {
        dir.to_owned()
    } else if let Some(stem) = file.strip_suffix(".rs") {
        if dir.is_empty() {
            stem.to_owned()
        } else {
            format!("{dir}/{stem}")
        }
    } else {
        dir.to_owned()
    }
}

fn find_crate_src_dir(ctx: &ResolverCtx<'_>, from_path: &str) -> Option<String> {
    let mut dir = parent_dir(from_path).to_owned();
    loop {
        let cargo = if dir.is_empty() {
            "Cargo.toml".to_owned()
        } else {
            format!("{dir}/Cargo.toml")
        };
        if ctx.has(&cargo) {
            let src = if dir.is_empty() {
                "src".to_owned()
            } else {
                format!("{dir}/src")
            };
            if ctx.has(&format!("{src}/lib.rs")) || ctx.has(&format!("{src}/main.rs")) {
                return Some(src);
            }
        }
        if dir.is_empty() {
            break;
        }
        dir = parent_dir(&dir).to_owned();
    }
    None
}

fn resolve_from_dir(
    ctx: &ResolverCtx<'_>,
    base_dir: &str,
    segs: &[&str],
    allow_root_entry: bool,
) -> Vec<String> {
    let mut out = Vec::new();
    let push_if = |out: &mut Vec<String>, p: String| {
        if ctx.has(&p) && !out.contains(&p) {
            out.push(p);
        }
    };

    if segs.is_empty() {
        if allow_root_entry {
            push_if(&mut out, join_normalized(base_dir, "lib.rs"));
            push_if(&mut out, join_normalized(base_dir, "main.rs"));
            push_if(&mut out, join_normalized(base_dir, "mod.rs"));
            if !base_dir.is_empty() {
                push_if(&mut out, format!("{base_dir}.rs"));
            }
        }
        return out;
    }

    for len in (1..=segs.len()).rev() {
        let sub = segs[..len].join("/");
        let joined = join_normalized(base_dir, &sub);
        push_if(&mut out, format!("{joined}.rs"));
        push_if(&mut out, format!("{joined}/mod.rs"));
        if !out.is_empty() {
            return out;
        }
    }

    if allow_root_entry {
        push_if(&mut out, join_normalized(base_dir, "lib.rs"));
        push_if(&mut out, join_normalized(base_dir, "main.rs"));
        push_if(&mut out, join_normalized(base_dir, "mod.rs"));
        if !base_dir.is_empty() {
            push_if(&mut out, format!("{base_dir}.rs"));
        }
    }
    out
}

fn workspace_crate_src_dir(ctx: &ResolverCtx<'_>, crate_name: &str) -> Option<String> {
    if ctx.ws_crates.borrow().is_none() {
        *ctx.ws_crates.borrow_mut() = Some(scan_workspace_crates(ctx));
    }
    let norm = crate_name.replace('-', "_");
    ctx.ws_crates.borrow().as_ref()?.get(&norm).cloned()
}

fn scan_workspace_crates(ctx: &ResolverCtx<'_>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let mut checked = 0usize;
    for p in ctx.all() {
        if !(p == "Cargo.toml" || p.ends_with("/Cargo.toml")) {
            continue;
        }
        checked += 1;
        if checked > 128 {
            break;
        }
        let Ok(Some(abs)) = paths::resolve(ctx.root, p) else {
            continue;
        };
        let Ok(raw) = std::fs::read_to_string(abs) else {
            continue;
        };
        if let Some(pkg_name) = parse_cargo_package_name(&raw) {
            let dir = parent_dir(p);
            let src = if dir.is_empty() {
                "src".to_owned()
            } else {
                format!("{dir}/src")
            };
            if ctx.has(&format!("{src}/lib.rs")) || ctx.has(&format!("{src}/main.rs")) {
                out.insert(pkg_name.replace('-', "_"), src);
            }
        }
    }
    out
}

fn parse_cargo_package_name(toml: &str) -> Option<String> {
    let mut in_pkg = false;
    for line in toml.lines() {
        let t = line.trim();
        if t.starts_with('[') {
            in_pkg = t == "[package]";
            continue;
        }
        if in_pkg
            && let Some(rest) = t.strip_prefix("name")
            && let Some(val) = rest.trim_start().strip_prefix('=')
        {
            let cleaned = val.split('#').next().unwrap_or("").trim();
            let unquoted = cleaned.trim_matches('"').trim_matches('\'');
            if !unquoted.is_empty() {
                return Some(unquoted.to_owned());
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cargo_package_name_ignoring_other_sections_and_comments() {
        let toml = r#"
[workspace]
name = "ignored"
[package]
name = "alder-core" # inline comment
version = "0.2.0"
"#;
        assert_eq!(
            parse_cargo_package_name(toml).as_deref(),
            Some("alder-core")
        );
    }
}
