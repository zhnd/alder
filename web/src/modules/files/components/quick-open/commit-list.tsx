import { GitCommitHorizontal } from "lucide-react";

import type { CommitSummary } from "@/api";
import { CommandGroup, CommandItem } from "@/components/ui/command";

import { cmdkVal } from "./libs";

export function QuickOpenCommitList({
  commitId,
  commitItems,
  commitsLoading,
  onOpenCommit,
}: {
  commitId: string | null;
  commitItems: CommitSummary[];
  commitsLoading: boolean;
  onOpenCommit: (sha: string) => void;
}) {
  if (commitsLoading && commitItems.length === 0) {
    return <div className="py-6 text-center text-sm text-muted-foreground">正在查找提交…</div>;
  }
  if (commitItems.length === 0 && !commitId) {
    return <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的提交</div>;
  }
  return (
    <>
      {commitId && !commitItems.some((c) => c.sha.startsWith(commitId.toLowerCase())) && (
        <CommandGroup heading="直接打开提交">
          <CommandItem value="open-commit" onSelect={() => onOpenCommit(commitId)} className="gap-2.5">
            <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
            <span>
              打开提交 <span className="font-mono text-signal">{commitId}</span>
            </span>
          </CommandItem>
        </CommandGroup>
      )}
      {commitItems.length > 0 && (
        <CommandGroup heading={`提交（${commitItems.length}）`}>
          {commitItems.map((c) => (
            <CommandItem
              key={c.sha}
              value={cmdkVal("commit", c.sha)}
              onSelect={() => onOpenCommit(c.sha)}
              className="gap-2.5"
            >
              <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="shrink-0 font-mono text-[12px] text-signal">{c.sha.slice(0, 7)}</span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{c.subject}</span>
              <span className="ml-auto shrink-0 text-[11.5px] text-muted-foreground">{c.author}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </>
  );
}
