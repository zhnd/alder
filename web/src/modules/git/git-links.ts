import type { LogFilter } from "@/api";

/** GitHub uses /commit/<sha>; GitLab, CNB and most others /-/commit/<sha>. */
function style(web: string) {
  return /\/\/(www\.)?github\.com\//.test(web) ? "" : "/-";
}

export function webCommitUrl(web: string, sha: string) {
  return `${web}${style(web)}/commit/${sha}`;
}

function encodeRefSegments(ref: string): string {
  return ref.split("/").map(encodeURIComponent).join("/");
}

export function webFileUrl(web: string, sha: string, path: string, lines?: { start: number; end: number } | null) {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const base = `${web}${style(web)}/blob/${encodeRefSegments(sha)}/${encoded}`;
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
  return `${web}${style(web)}/tree/${encodeRefSegments(ref)}${encoded ? `/${encoded}` : ""}`;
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

function stripQuotes(s: string): string {
  return s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s;
}

/**
 * GitLens / Fork / WebStorm style search: plain words match the message,
 * `@name` / `author:` the author, `file:` / `path:` a path, `#abc123` /
 * `commit:` a commit id, `branch:` one branch's history, `diff:` (`-S`) /
 * `diff~:` (`-G`) diff content, and `after:` / `since:` / `before:` / `until:`
 * date boundaries. Quoted values (`diff:"foo bar"`, `after:"7 days ago"`) are
 * supported.
 */
export function parseLogQuery(q: string): LogFilter {
  const f: LogFilter = {};
  const words: string[] = [];
  const tokens = q.trim().match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  for (const raw of tokens) {
    // Ignore bare dangling syntax prefixes while the user is still typing after clicking a chip
    if (/^(?:@|#|(?:author|file|path|commit|branch|diff~|diff|after|since|before|until):)$/i.test(raw)) {
      continue;
    }
    const m = raw.match(/^(author|file|path|commit|branch|diff~|diff|after|since|before|until):(.+)$/i);
    if (raw.startsWith("@") && raw.length > 1) {
      f.author = stripQuotes(raw.slice(1));
    } else if (raw.startsWith("#") && /^#[0-9a-f]{4,64}$/i.test(raw)) {
      f.sha = raw.slice(1);
    } else if (m) {
      const k = m[1].toLowerCase();
      const v = stripQuotes(m[2]);
      if (!v) continue;
      if (k === "author") f.author = v;
      else if (k === "commit") f.sha = v;
      else if (k === "branch") f.branch = v;
      else if (k === "diff") f.diff = v;
      else if (k === "diff~") f.diff_regex = v;
      else if (k === "after" || k === "since") f.since = v;
      else if (k === "before" || k === "until") f.until = v;
      else f.path = v;
    } else {
      const word = stripQuotes(raw);
      if (word) words.push(word);
    }
  }
  if (words.length) f.grep = words.join(" ");
  return f;
}

/** Replace or remove a `since:`/`after:` token in a graph search query. */
export function replaceQueryDatePreset(query: string, sinceValue: string | null): string {
  const tokens = query.trim().match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  const kept = tokens.filter((t) => !/^(after|since|before|until):/i.test(t));
  if (sinceValue) {
    kept.push(/\s/.test(sinceValue) ? `after:"${sinceValue}"` : `after:${sinceValue}`);
  }
  return kept.join(" ");
}

/** Branch page on the web host. */
export function webBranchUrl(web: string, branch: string) {
  return `${web}${style(web)}/tree/${branch.split("/").map(encodeURIComponent).join("/")}`;
}
