//! JS / TS specifier resolution with memoized `tsconfig.json`, `package.json` `#imports`,
//! and monorepo workspace package manifests.

use std::collections::HashMap;
use std::path::Path;

use serde_json::Value;

use crate::paths;

use super::jsonc::strip_jsonc;
use super::{JS_INDEX_FILES, ResolverCtx, join_normalized, parent_dir};

#[derive(Clone)]
pub(super) struct TsConfigPaths {
    pub base_dir: String,
    pub base_url_dir: Option<String>,
    pub paths: Vec<(String, Vec<String>)>,
}

#[derive(Clone)]
pub(super) struct WorkspacePkg {
    pub dir: String,
    pub main_entry: Option<String>,
    pub subpath_exports: Vec<(String, String)>,
}

pub(super) fn resolve(ctx: &ResolverCtx<'_>, from_path: &str, spec: &str) -> Option<String> {
    // 1. Relative specifier (`./`, `../`, `.`, `..`)
    if spec.starts_with("./") || spec.starts_with("../") || spec == "." || spec == ".." {
        let joined = join_normalized(parent_dir(from_path), spec);
        if joined.is_empty() {
            for idx in JS_INDEX_FILES {
                let cand = &idx[1..];
                if ctx.has(cand) {
                    return Some(cand.to_owned());
                }
            }
            return None;
        }
        return ctx.try_js_base(&joined);
    }

    // 2. Nearest tsconfig.json / jsconfig.json (`paths` + `baseUrl`, cached by dir)
    if let Some(cfg) = nearest_tsconfig(ctx, from_path) {
        for (pattern, targets) in &cfg.paths {
            if let Some(captured) = match_wildcard_pattern(pattern, spec) {
                for target_tpl in targets {
                    let replaced = match captured {
                        Some(cap) => target_tpl.replacen('*', cap, 1),
                        None => target_tpl.clone(),
                    };
                    let base = join_normalized(&cfg.base_dir, &replaced);
                    if let Some(found) = ctx.try_js_base(&base) {
                        return Some(found);
                    }
                }
            }
        }
        if let Some(base_url_dir) = &cfg.base_url_dir {
            let base = join_normalized(base_url_dir, spec);
            if let Some(found) = ctx.try_js_base(&base) {
                return Some(found);
            }
        }
    }

    // 3. Node `#imports` in nearest package.json (cached by dir)
    if spec.starts_with('#')
        && let Some(found) = resolve_hash_import(ctx, from_path, spec)
    {
        return Some(found);
    }

    // 4. Monorepo workspace package (`@org/pkg` or `@org/pkg/sub`, cached once per request)
    if let Some(found) = resolve_workspace_package(ctx, spec) {
        return Some(found);
    }

    // 5. Fallback: strip `@/` or `~/` and match nearest suffix
    let tail = spec
        .strip_prefix("@/")
        .or_else(|| spec.strip_prefix("~/"))
        .unwrap_or(spec);
    if !tail.is_empty() && (spec.starts_with("@/") || spec.starts_with("~/") || tail.contains('/'))
    {
        return ctx.nearest_suffix(tail, from_path, true);
    }
    None
}

fn nearest_tsconfig(ctx: &ResolverCtx<'_>, from_path: &str) -> Option<TsConfigPaths> {
    let start_dir = parent_dir(from_path).to_owned();
    if let Some(cached) = ctx.tsconfigs.borrow().get(&start_dir) {
        return cached.clone();
    }

    let mut dir = start_dir.clone();
    let mut found = None;
    loop {
        for name in ["tsconfig.json", "jsconfig.json"] {
            let rel = if dir.is_empty() {
                name.to_owned()
            } else {
                format!("{dir}/{name}")
            };
            if ctx.has(&rel) {
                found = parse_tsconfig_chain(ctx.root, &rel, 0);
                break;
            }
        }
        if found.is_some() || dir.is_empty() {
            break;
        }
        dir = parent_dir(&dir).to_owned();
    }
    ctx.tsconfigs.borrow_mut().insert(start_dir, found.clone());
    found
}

fn parse_tsconfig_chain(root: &Path, rel: &str, depth: usize) -> Option<TsConfigPaths> {
    if depth > 4 {
        return None;
    }
    let abs = paths::resolve(root, rel).ok()??;
    let raw = std::fs::read_to_string(abs).ok()?;
    let val: Value = serde_json::from_str(&strip_jsonc(&raw)).ok()?;
    let cfg_dir = parent_dir(rel).to_owned();

    let mut base_url_dir: Option<String> = None;
    let mut paths_out: Vec<(String, Vec<String>)> = Vec::new();

    if let Some(ext) = val.get("extends").and_then(Value::as_str)
        && (ext.starts_with("./") || ext.starts_with("../"))
    {
        let mut ext_rel = join_normalized(&cfg_dir, ext);
        if !ext_rel.ends_with(".json") {
            ext_rel.push_str(".json");
        }
        if let Some(parent_cfg) = parse_tsconfig_chain(root, &ext_rel, depth + 1) {
            base_url_dir = parent_cfg.base_url_dir;
            paths_out = parent_cfg.paths;
        }
    }

    let opts = val.get("compilerOptions");
    if let Some(bu) = opts.and_then(|o| o.get("baseUrl")).and_then(Value::as_str) {
        base_url_dir = Some(join_normalized(&cfg_dir, bu));
    }
    if let Some(map) = opts.and_then(|o| o.get("paths")).and_then(Value::as_object) {
        let mut own = Vec::new();
        for (k, v) in map {
            if let Some(arr) = v.as_array() {
                let targets: Vec<String> = arr
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
                if !targets.is_empty() {
                    own.push((k.clone(), targets));
                }
            }
        }
        if !own.is_empty() {
            paths_out = own;
        }
    }

    let base_dir = base_url_dir.clone().unwrap_or(cfg_dir);
    Some(TsConfigPaths {
        base_dir,
        base_url_dir,
        paths: paths_out,
    })
}

fn resolve_hash_import(ctx: &ResolverCtx<'_>, from_path: &str, spec: &str) -> Option<String> {
    let start_dir = parent_dir(from_path).to_owned();
    let rules = {
        let cached = ctx.pkg_imports.borrow().get(&start_dir).cloned();
        match cached {
            Some(r) => r,
            None => {
                let loaded = load_nearest_pkg_imports(ctx, &start_dir);
                ctx.pkg_imports
                    .borrow_mut()
                    .insert(start_dir, loaded.clone());
                loaded
            }
        }
    };
    for (pat, target) in &rules {
        if let Some(cap) = match_wildcard_pattern(pat, spec) {
            let replaced = match cap {
                Some(c) => target.replacen('*', c, 1),
                None => target.clone(),
            };
            if let Some(found) = ctx.try_js_base(&replaced) {
                return Some(found);
            }
        }
    }
    None
}

fn load_nearest_pkg_imports(ctx: &ResolverCtx<'_>, start_dir: &str) -> Vec<(String, String)> {
    let mut dir = start_dir.to_owned();
    loop {
        let rel = if dir.is_empty() {
            "package.json".to_owned()
        } else {
            format!("{dir}/package.json")
        };
        if ctx.has(&rel) {
            let mut rules = Vec::new();
            if let Ok(Some(abs)) = paths::resolve(ctx.root, &rel)
                && let Ok(raw) = std::fs::read_to_string(abs)
                && let Ok(val) = serde_json::from_str::<Value>(&raw)
                && let Some(imports) = val.get("imports").and_then(Value::as_object)
            {
                for (pat, target) in imports {
                    if let Some(t_str) = extract_export_target(target) {
                        rules.push((pat.clone(), join_normalized(&dir, &t_str)));
                    }
                }
            }
            return rules;
        }
        if dir.is_empty() {
            break;
        }
        dir = parent_dir(&dir).to_owned();
    }
    Vec::new()
}

fn resolve_workspace_package(ctx: &ResolverCtx<'_>, spec: &str) -> Option<String> {
    let (pkg_name, subpath) = if spec.starts_with('@') {
        let mut it = spec.splitn(3, '/');
        let scope = it.next()?;
        let name = it.next()?;
        let sub = it.next().unwrap_or("");
        (format!("{scope}/{name}"), sub)
    } else {
        match spec.split_once('/') {
            Some((name, sub)) => (name.to_owned(), sub),
            None => (spec.to_owned(), ""),
        }
    };

    if ctx.ws_packages.borrow().is_none() {
        *ctx.ws_packages.borrow_mut() = Some(scan_workspace_packages(ctx));
    }
    let pkg = ctx.ws_packages.borrow().as_ref()?.get(&pkg_name)?.clone();

    if subpath.is_empty() {
        if let Some(entry) = &pkg.main_entry {
            let base = join_normalized(&pkg.dir, entry);
            if let Some(found) = ctx.try_js_base(&base) {
                return Some(found);
            }
        }
        for fallback in ["src/index", "index"] {
            let base = join_normalized(&pkg.dir, fallback);
            if let Some(found) = ctx.try_js_base(&base) {
                return Some(found);
            }
        }
        return None;
    }

    let key = format!("./{subpath}");
    for (pat, target) in &pkg.subpath_exports {
        if let Some(cap) = match_wildcard_pattern(pat, &key) {
            let replaced = match cap {
                Some(c) => target.replacen('*', c, 1),
                None => target.clone(),
            };
            let base = join_normalized(&pkg.dir, &replaced);
            if let Some(found) = ctx.try_js_base(&base) {
                return Some(found);
            }
        }
    }
    for prefix in ["", "src/"] {
        let base = join_normalized(&pkg.dir, &format!("{prefix}{subpath}"));
        if let Some(found) = ctx.try_js_base(&base) {
            return Some(found);
        }
    }
    None
}

fn scan_workspace_packages(ctx: &ResolverCtx<'_>) -> HashMap<String, WorkspacePkg> {
    let mut out = HashMap::new();
    let mut checked = 0usize;
    for p in ctx.all() {
        if !(p == "package.json" || p.ends_with("/package.json")) {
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
        let Ok(val) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let Some(name) = val.get("name").and_then(Value::as_str) else {
            continue;
        };
        let main_entry = val
            .get("exports")
            .and_then(|e| e.get("."))
            .and_then(extract_export_target)
            .or_else(|| val.get("exports").and_then(extract_export_target))
            .or_else(|| val.get("module").and_then(Value::as_str).map(str::to_owned))
            .or_else(|| val.get("main").and_then(Value::as_str).map(str::to_owned))
            .or_else(|| val.get("types").and_then(Value::as_str).map(str::to_owned));

        let mut subpath_exports = Vec::new();
        if let Some(exports) = val.get("exports").and_then(Value::as_object) {
            for (pat, target) in exports {
                if pat != "."
                    && let Some(t) = extract_export_target(target)
                {
                    subpath_exports.push((pat.clone(), t));
                }
            }
        }
        out.insert(
            name.to_owned(),
            WorkspacePkg {
                dir: parent_dir(p).to_owned(),
                main_entry,
                subpath_exports,
            },
        );
    }
    out
}

fn match_wildcard_pattern<'a>(pattern: &str, spec: &'a str) -> Option<Option<&'a str>> {
    if let Some((prefix, suffix)) = pattern.split_once('*') {
        if spec.starts_with(prefix)
            && spec.ends_with(suffix)
            && spec.len() >= prefix.len() + suffix.len()
        {
            return Some(Some(&spec[prefix.len()..spec.len() - suffix.len()]));
        }
        None
    } else if pattern == spec {
        Some(None)
    } else {
        None
    }
}

fn extract_export_target(val: &Value) -> Option<String> {
    if let Some(s) = val.as_str() {
        return Some(s.to_owned());
    }
    let obj = val.as_object()?;
    for key in ["import", "default", "types", "require", "browser", "node"] {
        if let Some(v) = obj.get(key)
            && let Some(found) = extract_export_target(v)
        {
            return Some(found);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pathlist::PathList;
    use std::fs;

    #[test]
    fn resolves_tsconfig_extends_hash_imports_and_workspace_packages() {
        let dir = std::env::temp_dir().join(format!(
            "alder-res-js-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(dir.join("packages/ui/src")).unwrap();
        fs::create_dir_all(dir.join("apps/web/src/lib")).unwrap();
        fs::write(
            dir.join("tsconfig.base.json"),
            r#"{ "compilerOptions": { "paths": { "@base/*": ["./apps/web/src/*"] } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join("apps/web/tsconfig.json"),
            r#"{ "extends": "../../tsconfig.base.json" }"#,
        )
        .unwrap();
        fs::write(
            dir.join("apps/web/package.json"),
            r##"{ "name": "web", "imports": { "#lib/*": "./src/lib/*" } }"##,
        )
        .unwrap();
        fs::write(
            dir.join("packages/ui/package.json"),
            r#"{ "name": "@acme/ui", "exports": { ".": "./src/index.ts", "./btn": "./src/button.tsx" } }"#,
        )
        .unwrap();
        fs::write(dir.join("packages/ui/src/index.ts"), "export {};").unwrap();
        fs::write(dir.join("packages/ui/src/button.tsx"), "export {};").unwrap();
        fs::write(dir.join("apps/web/src/lib/util.ts"), "export {};").unwrap();
        fs::write(dir.join("apps/web/src/main.ts"), "").unwrap();

        let root = dir.canonicalize().unwrap();
        let list: PathList = crate::pathlist::list_all(&root).unwrap();
        let ctx = ResolverCtx::new(&root, &list);

        assert_eq!(
            resolve(&ctx, "apps/web/src/main.ts", "#lib/util.js").as_deref(),
            Some("apps/web/src/lib/util.ts")
        );
        assert_eq!(
            resolve(&ctx, "apps/web/src/main.ts", "@acme/ui").as_deref(),
            Some("packages/ui/src/index.ts")
        );
        assert_eq!(
            resolve(&ctx, "apps/web/src/main.ts", "@acme/ui/btn").as_deref(),
            Some("packages/ui/src/button.tsx")
        );
        let _ = fs::remove_dir_all(&root);
    }
}
