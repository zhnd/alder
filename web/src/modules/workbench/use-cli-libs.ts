import type { CliIntent, Worktree } from "@/api";

export function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

/** Return `file` relative to `root` (forward-slash separated), or `null` if outside `root`. */
export function relativeTo(root: string, file: string): string | null {
  const r = normalizeSlashes(root);
  const f = normalizeSlashes(file);
  if (f.startsWith(`${r}/`)) return f.slice(r.length + 1);
  return null;
}

/** Pick the deepest non-bare worktree containing `dir`, falling back to main or project root. */
export function pickCliWorktree(worktrees: readonly Worktree[], dir: string, projectPath: string): string {
  const dirNorm = normalizeSlashes(dir);
  const matched = worktrees
    .filter((w) => !w.bare)
    .filter((w) => {
      const wNorm = normalizeSlashes(w.path);
      return dirNorm === wNorm || dirNorm.startsWith(`${wNorm}/`);
    })
    .sort((a, b) => b.path.length - a.path.length)[0];
  return (
    matched?.path ??
    worktrees.find((w) => w.is_main && !w.bare)?.path ??
    worktrees.find((w) => !w.bare)?.path ??
    projectPath
  );
}

/** Compute target route, location params, and optional file to pin/blame for a CLI intent. */
export function resolveCliTarget(
  intent: CliIntent,
  projectIdValue: string,
  worktreePath: string,
  isGit: boolean,
): {
  route: string;
  params: Record<string, string>;
  relPath: string | null;
  enableBlame: boolean;
} {
  const relPath = intent.file ? relativeTo(worktreePath, intent.file) : null;
  const params: Record<string, string> = { project: projectIdValue, worktree: worktreePath };

  if (intent.kind === "changes" && isGit) {
    return { route: "/changes", params, relPath: null, enableBlame: false };
  }
  if (intent.kind === "log" && isGit) {
    if (intent.sha) params.commit = intent.sha;
    return { route: "/git", params, relPath: null, enableBlame: false };
  }
  if (relPath) {
    params.path = relPath;
    if (intent.line && intent.line > 0) params.line = String(intent.line);
    return { route: "/", params, relPath, enableBlame: intent.kind === "blame" && isGit };
  }
  return { route: "/", params, relPath: null, enableBlame: false };
}
