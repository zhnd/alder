//! Go (`go.mod`), Python, C/C++, Java, and generic specifier resolvers.

use crate::paths;

use super::{ResolverCtx, join_normalized, parent_dir};

pub(super) fn resolve_go(ctx: &ResolverCtx<'_>, from_path: &str, spec: &str) -> Vec<String> {
    let Some((mod_dir, module_path)) = nearest_go_mod(ctx, from_path) else {
        return Vec::new();
    };
    let Some(sub) = spec
        .strip_prefix(&module_path)
        .map(|s| s.trim_start_matches('/'))
    else {
        return Vec::new();
    };
    let pkg_dir = if sub.is_empty() {
        mod_dir
    } else {
        join_normalized(&mod_dir, sub)
    };
    ctx.go_files_in_dir(&pkg_dir)
}

fn nearest_go_mod(ctx: &ResolverCtx<'_>, from_path: &str) -> Option<(String, String)> {
    let start_dir = parent_dir(from_path).to_owned();
    if let Some(cached) = ctx.go_mods.borrow().get(&start_dir) {
        return cached.clone();
    }

    let mut dir = start_dir.clone();
    let mut found = None;
    loop {
        let rel = if dir.is_empty() {
            "go.mod".to_owned()
        } else {
            format!("{dir}/go.mod")
        };
        if ctx.has(&rel) {
            if let Ok(Some(abs)) = paths::resolve(ctx.root, &rel)
                && let Ok(raw) = std::fs::read_to_string(abs)
                && let Some(module_path) = parse_go_module(&raw)
            {
                found = Some((dir, module_path));
            }
            break;
        }
        if dir.is_empty() {
            break;
        }
        dir = parent_dir(&dir).to_owned();
    }
    ctx.go_mods.borrow_mut().insert(start_dir, found.clone());
    found
}

fn parse_go_module(go_mod: &str) -> Option<String> {
    for line in go_mod.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("module ") {
            let m = rest.split_whitespace().next()?.trim_matches('"');
            if !m.is_empty() {
                return Some(m.to_owned());
            }
        }
    }
    None
}

pub(super) fn resolve_python(ctx: &ResolverCtx<'_>, from_path: &str, spec: &str) -> Option<String> {
    let dots = spec.chars().take_while(|&c| c == '.').count();
    let rest = &spec[dots..];
    let rel_path = rest.replace('.', "/");

    let try_py = |base: &str| -> Option<String> {
        let base = base.trim_matches('/');
        if base.is_empty() {
            return None;
        }
        for suffix in [".py", "/__init__.py", ".pyi"] {
            let cand = format!("{base}{suffix}");
            if ctx.has(&cand) {
                return Some(cand);
            }
        }
        None
    };

    if dots > 0 {
        let mut dir = parent_dir(from_path).to_owned();
        for _ in 1..dots {
            dir = parent_dir(&dir).to_owned();
        }
        if rel_path.is_empty() {
            let init = join_normalized(&dir, "__init__.py");
            return ctx.has(&init).then_some(init);
        }
        return try_py(&join_normalized(&dir, &rel_path));
    }

    if let Some(p) = try_py(&rel_path) {
        return Some(p);
    }
    if let Some(p) = try_py(&format!("src/{rel_path}")) {
        return Some(p);
    }
    ctx.nearest_suffix(&rel_path, from_path, false)
}

pub(super) fn resolve_c_cpp(ctx: &ResolverCtx<'_>, from_path: &str, spec: &str) -> Option<String> {
    let clean = spec.trim_matches(|c| c == '"' || c == '<' || c == '>');
    if clean.is_empty() {
        return None;
    }
    let rel = join_normalized(parent_dir(from_path), clean);
    if ctx.has(&rel) {
        return Some(rel);
    }
    if ctx.has(clean) {
        return Some(clean.to_owned());
    }
    ctx.nearest_suffix(clean, from_path, false)
}

pub(super) fn resolve_java(ctx: &ResolverCtx<'_>, from_path: &str, spec: &str) -> Option<String> {
    let clean = spec.trim().trim_end_matches(".*");
    if clean.is_empty() {
        return None;
    }
    let rel = format!("{}.java", clean.replace('.', "/"));
    ctx.nearest_suffix(&rel, from_path, false)
}

pub(super) fn resolve_generic(
    ctx: &ResolverCtx<'_>,
    from_path: &str,
    spec: &str,
) -> Option<String> {
    if spec.starts_with("./") || spec.starts_with("../") || spec == "." || spec == ".." {
        let joined = join_normalized(parent_dir(from_path), spec);
        return ctx.try_general_base(&joined);
    }
    let tail = spec
        .strip_prefix("@/")
        .or_else(|| spec.strip_prefix("~/"))
        .unwrap_or(spec);
    if tail.contains('/') || spec.starts_with("@/") || spec.starts_with("~/") {
        return ctx.nearest_suffix(tail, from_path, false);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pathlist::PathList;

    #[test]
    fn resolves_python_cpp_and_java_paths() {
        let list = PathList::new(
            vec![
                "include/util.hpp".into(),
                "src/com/acme/Service.java".into(),
                "src/pkg/__init__.py".into(),
                "src/pkg/sub/mod.py".into(),
            ],
            false,
        );
        let root = std::path::Path::new(".");
        let ctx = ResolverCtx::new(root, &list);

        assert_eq!(
            resolve_python(&ctx, "src/pkg/sub/mod.py", "..").as_deref(),
            Some("src/pkg/__init__.py")
        );
        assert_eq!(
            resolve_python(&ctx, "app.py", "pkg.sub.mod").as_deref(),
            Some("src/pkg/sub/mod.py")
        );
        assert_eq!(
            resolve_c_cpp(&ctx, "src/main.cpp", "\"util.hpp\"").as_deref(),
            Some("include/util.hpp")
        );
        assert_eq!(
            resolve_java(&ctx, "src/com/acme/App.java", "com.acme.Service").as_deref(),
            Some("src/com/acme/Service.java")
        );
    }
}
