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

export type ReferenceGroup = {
  id: "definitions" | "direct" | "textual";
  label: string;
  hits: ReferenceHit[];
};

export function importHitCount(hits: readonly ReferenceHit[]): number {
  let n = 0;
  for (const h of hits) if (h.kind === "import") n++;
  return n;
}

/**
 * Partition AST-verified references into definitions, high-confidence direct
 * usages (same scope / defining file / importing files), and remaining textual
 * matches in the same language.
 */
export function groupReferences(hits: readonly ReferenceHit[], hideImports: boolean): ReferenceGroup[] {
  const definitions: ReferenceHit[] = [];
  const direct: ReferenceHit[] = [];
  const textual: ReferenceHit[] = [];

  for (const h of hits) {
    if (hideImports && h.kind === "import") continue;
    if (h.kind === "definition") {
      definitions.push(h);
    } else if (h.confidence === "exact" || h.confidence === "direct") {
      direct.push(h);
    } else {
      textual.push(h);
    }
  }

  const groups: ReferenceGroup[] = [];
  if (definitions.length > 0) groups.push({ id: "definitions", label: "定义", hits: definitions });
  if (direct.length > 0) groups.push({ id: "direct", label: "直接引用", hits: direct });
  if (textual.length > 0) groups.push({ id: "textual", label: "其他同名匹配", hits: textual });
  return groups;
}

export function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}
