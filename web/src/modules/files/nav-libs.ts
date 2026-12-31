import type { DefinitionSource, NavSymbolKind, ReferenceHit, ReferenceScope } from "@/api";

export const NAV_KIND_BADGE: Record<NavSymbolKind, { label: string; short: string }> = {
  function: { label: "函数", short: "fn" },
  method: { label: "方法", short: "m" },
  class: { label: "类", short: "C" },
  interface: { label: "接口", short: "I" },
  type: { label: "类型", short: "T" },
  enum: { label: "枚举", short: "E" },
  struct: { label: "结构体", short: "S" },
  trait: { label: "Trait", short: "Tr" },
  module: { label: "模块", short: "mod" },
  const: { label: "常量", short: "v" },
  variable: { label: "变量", short: "x" },
  field: { label: "字段", short: "f" },
  file: { label: "文件", short: "file" },
};

export const SOURCE_LABEL: Record<DefinitionSource, string> = {
  import: "导入",
  local: "同文件",
  type_hint: "类型推断",
  same_package: "同包",
  workspace: "全局",
};

export const SCOPE_LABEL: Record<ReferenceScope, string> = {
  local: "局部作用域",
  file: "当前文件",
  package: "同包",
  workspace: "全仓库",
};

export type ReferenceSectionId = "definitions" | "direct" | "textual";

export type MergedLineHit = {
  key: string;
  fileKey: string;
  path: string;
  line: number;
  text: string;
  /** Sorted, non-overlapping 0-based UTF-16 column ranges `[start, end]`. */
  ranges: [number, number][];
  isImport: boolean;
  hitCount: number;
};

export type ReferenceFileGroup = {
  key: string;
  sectionId: ReferenceSectionId;
  path: string;
  lines: MergedLineHit[];
  hitCount: number;
};

export type ReferenceSection = {
  id: ReferenceSectionId;
  label: string;
  files: ReferenceFileGroup[];
  lineCount: number;
  hitCount: number;
};

export type ReferenceRow =
  | { kind: "section"; key: string; id: ReferenceSectionId; label: string; count: number }
  | { kind: "file"; key: string; group: ReferenceFileGroup; open: boolean }
  | { kind: "line"; key: string; hit: MergedLineHit };

export type SnippetPart = string | { key: number; text: string };

const LEAD_CONTEXT = 14;
const TRIM_THRESHOLD = 22;

export function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export function dirname(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}

/**
 * Splits a code line into plain and highlighted segments. Leading indentation is
 * dropped, and when the first match sits deep into a long line we anchor the
 * window shortly before it so the matched identifier stays visible in narrow panels.
 */
export function snippetParts(text: string, ranges: readonly [number, number][]): SnippetPart[] {
  const indent = text.length - text.trimStart().length;
  const firstStart = ranges[0] ? Math.max(ranges[0][0] - indent, 0) : 0;
  const trim = firstStart > TRIM_THRESHOLD ? firstStart - LEAD_CONTEXT : 0;
  const offset = indent + trim;
  const shown = text.slice(offset);
  const out: SnippetPart[] = trim > 0 ? ["…"] : [];
  let at = 0;
  for (const [s0, e0] of ranges) {
    const s = Math.max(s0 - offset, 0);
    const e = Math.min(Math.max(e0 - offset, 0), shown.length);
    if (e <= at) continue;
    if (s > at) out.push(shown.slice(at, s));
    out.push({ key: s, text: shown.slice(Math.max(s, at), e) });
    at = e;
  }
  if (at < shown.length) out.push(shown.slice(at));
  return out;
}

/** Splits `text` into plain and case-insensitively matched segments for filter highlighting. */
export function highlightFilterParts(text: string, query: string): SnippetPart[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [text];
  const lower = text.toLowerCase();
  const out: SnippetPart[] = [];
  let at = 0;
  let idx = lower.indexOf(needle, at);
  while (idx >= 0) {
    if (idx > at) out.push(text.slice(at, idx));
    out.push({ key: idx, text: text.slice(idx, idx + needle.length) });
    at = idx + needle.length;
    idx = lower.indexOf(needle, at);
  }
  if (at < text.length) out.push(text.slice(at));
  return out.length > 0 ? out : [text];
}

export function importHitCount(hits: readonly ReferenceHit[]): number {
  let n = 0;
  for (const h of hits) if (h.kind === "import") n++;
  return n;
}

function insertRange(ranges: [number, number][], start: number, end: number) {
  if (end <= start) return;
  ranges.push([start, end]);
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  // Merge any overlapping ranges in place
  let write = 0;
  for (let i = 0; i < ranges.length; i++) {
    const cur = ranges[i];
    if (write > 0 && cur[0] <= ranges[write - 1][1]) {
      ranges[write - 1][1] = Math.max(ranges[write - 1][1], cur[1]);
    } else {
      ranges[write++] = cur;
    }
  }
  ranges.length = write;
}

function groupSectionFiles(
  sectionId: ReferenceSectionId,
  hits: readonly ReferenceHit[],
  needle: string,
): ReferenceFileGroup[] {
  const byPath = new Map<string, { fileKey: string; lines: Map<number, MergedLineHit> }>();

  for (const h of hits) {
    const fileKey = `${sectionId}:${h.path}`;
    let fileEntry = byPath.get(h.path);
    if (!fileEntry) {
      fileEntry = { fileKey, lines: new Map() };
      byPath.set(h.path, fileEntry);
    }
    const existing = fileEntry.lines.get(h.line);
    if (existing) {
      insertRange(existing.ranges, h.col, h.end_col);
      existing.hitCount += 1;
      existing.isImport = existing.isImport && h.kind === "import";
    } else {
      const ranges: [number, number][] = [];
      insertRange(ranges, h.col, h.end_col);
      fileEntry.lines.set(h.line, {
        key: `${sectionId}:${h.path}:${h.line}`,
        fileKey,
        path: h.path,
        line: h.line,
        text: h.text,
        ranges,
        isImport: h.kind === "import",
        hitCount: 1,
      });
    }
  }

  const groups: ReferenceFileGroup[] = [];
  for (const [path, entry] of byPath) {
    const pathMatches = !needle || path.toLowerCase().includes(needle);
    const lines: MergedLineHit[] = [];
    for (const line of entry.lines.values()) {
      if (pathMatches || line.text.toLowerCase().includes(needle)) {
        lines.push(line);
      }
    }
    if (lines.length === 0) continue;
    const hitCount = lines.reduce((sum, l) => sum + l.hitCount, 0);
    groups.push({ key: entry.fileKey, sectionId, path, lines, hitCount });
  }
  return groups;
}

/**
 * Partitions AST-verified references into semantic sections, groups by file,
 * merges multiple occurrences on the same line, and applies optional filtering.
 */
export function buildReferenceSections(
  hits: readonly ReferenceHit[],
  options: { hideImports: boolean; query: string },
): ReferenceSection[] {
  const definitions: ReferenceHit[] = [];
  const direct: ReferenceHit[] = [];
  const textual: ReferenceHit[] = [];

  for (const h of hits) {
    if (options.hideImports && h.kind === "import") continue;
    if (h.kind === "definition") {
      definitions.push(h);
    } else if (h.confidence === "exact" || h.confidence === "direct") {
      direct.push(h);
    } else {
      textual.push(h);
    }
  }

  const needle = options.query.trim().toLowerCase();
  const specs: { id: ReferenceSectionId; label: string; list: ReferenceHit[] }[] = [
    { id: "definitions", label: "定义", list: definitions },
    { id: "direct", label: "直接引用", list: direct },
    { id: "textual", label: "其他同名匹配", list: textual },
  ];

  const sections: ReferenceSection[] = [];
  for (const spec of specs) {
    if (spec.list.length === 0) continue;
    const files = groupSectionFiles(spec.id, spec.list, needle);
    if (files.length === 0) continue;
    const lineCount = files.reduce((sum, f) => sum + f.lines.length, 0);
    const hitCount = files.reduce((sum, f) => sum + f.hitCount, 0);
    sections.push({ id: spec.id, label: spec.label, files, lineCount, hitCount });
  }
  return sections;
}

/** Flattens grouped sections into virtual-list rows plus flat navigation metadata. */
export function flattenReferenceRows(sections: readonly ReferenceSection[], collapsed: ReadonlySet<string>) {
  const rows: ReferenceRow[] = [];
  const allLines: MergedLineHit[] = [];
  const allFileKeys: string[] = [];
  const uniquePaths = new Set<string>();

  for (const section of sections) {
    rows.push({
      kind: "section",
      key: `section:${section.id}`,
      id: section.id,
      label: section.label,
      count: section.hitCount,
    });
    for (const group of section.files) {
      allFileKeys.push(group.key);
      uniquePaths.add(group.path);
      const open = !collapsed.has(group.key);
      rows.push({ kind: "file", key: group.key, group, open });
      for (const hit of group.lines) {
        allLines.push(hit);
        if (open) rows.push({ kind: "line", key: hit.key, hit });
      }
    }
  }

  return {
    rows,
    allLines,
    allFileKeys,
    uniqueFileCount: uniquePaths.size,
    totalHits: sections.reduce((sum, s) => sum + s.hitCount, 0),
  };
}

export type AnchorPoint = { x: number; y: number };

/**
 * Computes fixed viewport coordinates for a compact cursor-anchored popover.
 * Prefers placing below the clicked token (`top`), flips above using `bottom`
 * when space below is tight so the popover hugs the clicked token regardless of
 * actual content height, and clamps cleanly inside viewport margins.
 */
export function computePopoverPosition(
  anchor: AnchorPoint | undefined,
  viewport: { width: number; height: number },
  popover: { width: number; height: number },
  margin = 12,
): { left: number; top?: number; bottom?: number; maxHeight: number } {
  const width = Math.min(popover.width, Math.max(240, viewport.width - margin * 2));
  if (!anchor) {
    const top = Math.max(margin, Math.round(Math.min(viewport.height * 0.16, 120)));
    return {
      left: Math.max(margin, Math.round((viewport.width - width) / 2)),
      top,
      maxHeight: Math.max(160, viewport.height - top - margin),
    };
  }

  const gap = 10;
  const spaceBelow = viewport.height - anchor.y - gap - margin;
  const spaceAbove = anchor.y - gap - margin;
  const placeAbove = spaceBelow < Math.min(popover.height, 220) && spaceAbove > spaceBelow;
  const left = Math.max(margin, Math.min(anchor.x - 24, viewport.width - width - margin));

  if (placeAbove) {
    const maxHeight = Math.max(140, Math.min(popover.height, spaceAbove));
    const bottom = Math.max(margin, Math.min(viewport.height - anchor.y + gap, viewport.height - margin - 60));
    return { left: Math.round(left), bottom: Math.round(bottom), maxHeight: Math.round(maxHeight) };
  }

  const maxHeight = Math.max(140, Math.min(popover.height, spaceBelow));
  const top = Math.max(margin, Math.min(anchor.y + gap, viewport.height - margin - 60));
  return { left: Math.round(left), top: Math.round(top), maxHeight: Math.round(maxHeight) };
}
