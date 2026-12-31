import type { OutlineSymbol, OutlineSymbolKind } from "@/api";
import { CommandGroup, CommandItem } from "@/components/ui/command";

import { SYMBOL_BADGE } from "../../symbols";
import { HighlightedText } from "../highlighted-path";
import { cmdkVal } from "./libs";

type SymbolHitItem = {
  symbol: OutlineSymbol;
  positions: number[];
};

function SymbolRow({
  symbol: s,
  positions,
  currentPath,
  onOpen,
}: {
  symbol: OutlineSymbol;
  positions: number[];
  currentPath: string;
  onOpen: (path: string, line: number) => void;
}) {
  const badge = SYMBOL_BADGE[s.kind];
  return (
    <CommandItem
      value={cmdkVal("sym", `${s.kind}:${s.name}:${s.line}`)}
      onSelect={() => onOpen(currentPath, s.line)}
      className="gap-2.5"
    >
      <span
        title={badge.label}
        className="flex h-4 min-w-6 shrink-0 items-center justify-center rounded bg-chrome-active px-1 font-mono text-[10.5px] font-medium text-muted-foreground"
      >
        {badge.short}
      </span>
      <HighlightedText text={s.name} positions={positions} className="min-w-0 truncate font-mono text-[13px]" />
      {s.container && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{s.container}</span>}
      <span
        data-slot="command-shortcut"
        className="ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums"
      >
        :{s.line}
      </span>
    </CommandItem>
  );
}

export function QuickOpenSymbolList({
  currentPath,
  symbolLoading,
  symbolHits,
  symbolGroups,
  onOpen,
}: {
  currentPath: string | null;
  symbolLoading: boolean;
  symbolHits: SymbolHitItem[];
  symbolGroups: { kind: OutlineSymbolKind; items: SymbolHitItem[] }[] | null;
  onOpen: (path: string, line: number) => void;
}) {
  if (!currentPath) {
    return <div className="py-6 text-center text-sm text-muted-foreground">请先打开一个文件再查找符号</div>;
  }
  if (symbolLoading) {
    return <div className="py-6 text-center text-sm text-muted-foreground">正在解析文件符号…</div>;
  }
  if (symbolHits.length === 0) {
    return <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的符号</div>;
  }
  if (symbolGroups) {
    return (
      <>
        {symbolGroups.map(({ kind, items }) => (
          <CommandGroup key={kind} heading={`${SYMBOL_BADGE[kind].label}（${items.length}）`}>
            {items.map(({ symbol, positions }) => (
              <SymbolRow
                key={`${symbol.kind}:${symbol.name}:${symbol.line}`}
                symbol={symbol}
                positions={positions}
                currentPath={currentPath}
                onOpen={onOpen}
              />
            ))}
          </CommandGroup>
        ))}
      </>
    );
  }
  return (
    <CommandGroup
      heading={`${currentPath.split("/").pop()} 中的符号（${symbolHits.length > 120 ? `前 120 / ${symbolHits.length}` : symbolHits.length}）`}
    >
      {symbolHits.slice(0, 120).map(({ symbol, positions }) => (
        <SymbolRow
          key={`${symbol.kind}:${symbol.name}:${symbol.line}`}
          symbol={symbol}
          positions={positions}
          currentPath={currentPath}
          onOpen={onOpen}
        />
      ))}
    </CommandGroup>
  );
}
