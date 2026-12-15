import { fontFamilyValue } from "@/lib/fonts";

import { type FontSlot, slotConfig } from "../../constants";
import type { LocalFamily, LocalFontsStatus } from "../../local-fonts-store";
import type { FontRow } from "./types";

type BuildInput = {
  slot: FontSlot;
  query: string;
  status: LocalFontsStatus;
  families: LocalFamily[];
  /** Code fonts: list every installed family, not only the monospaced ones. */
  showAll: boolean;
  installed: (name: string) => boolean;
};

/** The list's rows: system, then installed (or common) fonts, filtered by the query. */
export function buildRows({ slot, query, status, families, showAll, installed }: BuildInput): FontRow[] {
  const cfg = slotConfig(slot);
  const q = query.trim().toLowerCase();
  const match = (...texts: (string | undefined)[]) => !q || texts.some((t) => t?.toLowerCase().includes(q));
  const rows: FontRow[] = [];
  const group = (label: string, items: FontRow[]) => {
    if (items.length > 0) rows.push({ kind: "heading", key: `h:${label}`, label }, ...items);
  };
  const font = (key: string, value: string, label: string, extra?: { note?: string; disabled?: boolean }): FontRow => ({
    kind: "font",
    key,
    value,
    label,
    family: fontFamilyValue(value || cfg.fallback, cfg.generic),
    ...extra,
  });

  group(
    "系统",
    cfg.system
      .filter((o) => match(o.value, o.label))
      .map((o) =>
        font(
          `s:${o.value}`,
          o.value === cfg.fallback ? "" : o.value,
          o.label ?? o.value,
          o.value === cfg.fallback ? { note: "默认" } : {},
        ),
      ),
  );

  if (status === "loaded") {
    const monoOnly = cfg.monoOnly && !showAll;
    group(
      monoOnly ? "本机等宽字体" : "本机字体",
      families.filter((f) => (!monoOnly || f.mono) && match(f.name)).map((f) => font(`l:${f.name}`, f.name, f.name)),
    );
    if (cfg.monoOnly) {
      rows.push({
        kind: "action",
        key: "toggle-mono",
        action: "toggle-mono",
        label: showAll ? "只显示等宽字体" : "显示全部本机字体",
      });
    }
  } else {
    group(
      "常用",
      cfg.common
        .filter((o) => match(o.value, o.label))
        .map((o) => {
          const has = installed(o.value);
          return font(`c:${o.value}`, o.value, o.label ?? o.value, {
            disabled: !has,
            note: has ? undefined : "未安装",
          });
        }),
    );
    rows.push({
      kind: "note",
      key: "status",
      label: status === "failed" ? "无法读取本机字体，可以直接输入字体名" : "正在读取本机字体…",
    });
  }

  // a name typed that the list does not hold exactly: use it as is
  const typed = query.trim();
  const exact = rows.some((r) => r.kind === "font" && (r.label.toLowerCase() === q || r.value.toLowerCase() === q));
  if (typed && !exact) {
    rows.push({ kind: "action", key: "use-typed", action: "use-typed", value: typed, label: `使用「${typed}」` });
  }
  return rows;
}

/** Rows that can be chosen (moved to with ↑↓). */
export function isSelectable(row: FontRow) {
  return row.kind === "action" || (row.kind === "font" && !row.disabled);
}
