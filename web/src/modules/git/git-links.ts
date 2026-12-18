import type { LogFilter } from "@/api";

/** GitHub uses /commit/<sha>; GitLab, CNB and most others /-/commit/<sha>. */
function style(web: string) {
  return /\/\/(www\.)?github\.com\//.test(web) ? "" : "/-";
}

export function webCommitUrl(web: string, sha: string) {
  return `${web}${style(web)}/commit/${sha}`;
}

export function webFileUrl(web: string, sha: string, path: string, lines?: { start: number; end: number } | null) {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const base = `${web}${style(web)}/blob/${encodeURIComponent(sha)}/${encoded}`;
  if (!lines || lines.start <= 0) return base;
  const lo = Math.min(lines.start, lines.end);
  const hi = Math.max(lines.start, lines.end);
  if (lo === hi) return `${base}#L${lo}`;
  // GitHub and CNB use #L10-L20; GitLab uses #L10-20
  const isGitLab = /gitlab/i.test(web);
  return isGitLab ? `${base}#L${lo}-${hi}` : `${base}#L${lo}-L${hi}`;
}

export function webDirUrl(web: string, ref: string, dir: string) {
  const encoded = dir.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `${web}${style(web)}/tree/${encodeURIComponent(ref)}${encoded ? `/${encoded}` : ""}`;
}

export function hostName(web: string) {
  try {
    const h = new URL(web).hostname;
    if (h.includes("github")) return "GitHub";
    if (h.includes("gitlab")) return "GitLab";
    if (h.includes("cnb.cool")) return "CNB";
    return h;
  } catch {
    return "远程仓库";
  }
}

/**
 * GitLens-style search: plain words match the message, `@name` / `author:`
 * the author, `file:` / `path:` a path, `#abc123` / `commit:` a commit id,
 * `branch:` one branch's history.
 */
export function parseLogQuery(q: string): LogFilter {
  const f: LogFilter = {};
  const words: string[] = [];
  for (const t of q.trim().split(/\s+/).filter(Boolean)) {
    const m = t.match(/^(author|file|path|commit|branch):(.+)$/i);
    if (t.startsWith("@") && t.length > 1) f.author = t.slice(1);
    else if (t.startsWith("#") && /^#[0-9a-f]{4,64}$/i.test(t)) f.sha = t.slice(1);
    else if (m) {
      const k = m[1].toLowerCase();
      if (k === "author") f.author = m[2];
      else if (k === "commit") f.sha = m[2];
      else if (k === "branch") f.branch = m[2];
      else f.path = m[2];
    } else words.push(t);
  }
  if (words.length) f.grep = words.join(" ");
  return f;
}

/** Branch page on the web host. */
export function webBranchUrl(web: string, branch: string) {
  return `${web}${style(web)}/tree/${branch.split("/").map(encodeURIComponent).join("/")}`;
}
