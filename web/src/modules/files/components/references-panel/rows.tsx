"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { memo } from "react";

import { CHIP } from "@/lib/styles";
import { cn } from "@/lib/utils";

import {
  basename,
  dirname,
  highlightFilterParts,
  type MergedLineHit,
  type ReferenceFileGroup,
  snippetParts,
} from "../../nav-libs";

function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  return (
    <>
      {highlightFilterParts(text, query).map((p, i) =>
        typeof p === "string" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: static filter parts
          <span key={i}>{p}</span>
        ) : (
          <mark key={p.key} className="rounded-[2px] bg-signal-soft text-foreground">
            {p.text}
          </mark>
        ),
      )}
    </>
  );
}

export const SectionRow = memo(function SectionRow({ label, count }: { label: string; count: number }) {
  return (
    <div className="flex h-full items-center gap-1.5 px-2 pt-1 text-[11px] font-medium text-muted-foreground select-none">
      <span>{label}</span>
      <span className="tabular-nums opacity-75">({count})</span>
    </div>
  );
});

export const FileRow = memo(function FileRow({
  group,
  open,
  filterQuery,
  onToggle,
}: {
  group: ReferenceFileGroup;
  open: boolean;
  filterQuery: string;
  onToggle: (fileKey: string) => void;
}) {
  const Chevron = open ? ChevronDown : ChevronRight;
  const dir = dirname(group.path);
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => onToggle(group.key)}
      title={group.path}
      className="flex h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left hover:bg-chrome-hover"
    >
      <Chevron className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex h-7 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden leading-7">
        <span className="min-w-0 max-w-full truncate text-[12.5px] font-medium text-foreground">
          <HighlightedText text={basename(group.path)} query={filterQuery} />
        </span>
        {dir && (
          <span className="min-w-14 flex-1 basis-0 truncate text-left text-[11.5px] text-muted-foreground [direction:rtl]">
            {"\u200e"}
            <HighlightedText text={dir} query={filterQuery} />
          </span>
        )}
      </span>
      <span className="ml-auto shrink-0 rounded-full bg-chrome-active px-1.5 text-[11px] text-muted-foreground tabular-nums">
        {group.hitCount}
      </span>
    </button>
  );
});

export const LineRow = memo(function LineRow({
  hit,
  active,
  filterQuery,
  onOpen,
}: {
  hit: MergedLineHit;
  active: boolean;
  filterQuery: string;
  onOpen: (hit: MergedLineHit) => void;
}) {
  const parts = snippetParts(hit.text, hit.ranges);
  return (
    <button
      type="button"
      onClick={() => onOpen(hit)}
      title={`${hit.path}:${hit.line}\n${hit.text.trim()}`}
      className={cn(
        "flex h-6.5 w-full items-center gap-1.5 rounded-md pr-2 pl-5.5 text-left font-mono text-[12px] hover:bg-chrome-hover",
        active && "bg-signal-soft hover:bg-signal-soft",
      )}
    >
      <span className="w-8 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">{hit.line}</span>
      <span className="min-w-0 flex-1 truncate whitespace-pre text-foreground/80">
        {parts.map((p, i) =>
          typeof p === "string" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: static snippet parts
            <span key={i}>
              <HighlightedText text={p} query={filterQuery} />
            </span>
          ) : (
            <mark key={p.key} className="rounded-[2px] bg-git-mod/25 text-foreground">
              {p.text}
            </mark>
          ),
        )}
      </span>
      {hit.hitCount > 1 && (
        <span
          className="shrink-0 rounded bg-chrome-active px-1 font-sans text-[10px] text-muted-foreground tabular-nums"
          title={`此行共有 ${hit.hitCount} 处匹配`}
        >
          ×{hit.hitCount}
        </span>
      )}
      {hit.isImport && (
        <span className={cn(CHIP, "shrink-0 bg-muted/70 font-sans text-[10px] text-muted-foreground")}>导入</span>
      )}
    </button>
  );
});
