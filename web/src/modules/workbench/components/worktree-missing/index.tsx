"use client";

import { Button } from "@/components/ui/button";

import type { WorktreeMissingProps } from "./types";
import { useService } from "./use-service";

/** The worktree this tab shows is gone (`git worktree remove`, or its folder deleted): shown in place of the view. */
export function WorktreeMissing(props: WorktreeMissingProps) {
  const { worktree } = props;
  const { close, retry } = useService(props);
  const name = worktree.split("/").filter(Boolean).pop() ?? worktree;
  return (
    <div className="m-auto max-w-136 px-10 py-16">
      <h1 className="font-heading text-[24px] font-semibold tracking-tight">找不到工作区 {name}</h1>
      <p className="mt-3 font-mono text-[13px] break-all text-muted-foreground">{worktree}</p>
      <p className="mt-4 text-[14px] leading-[1.75] text-muted-foreground">
        这个工作区已经被删除（比如 agent 运行了 git worktree remove），或者不再是 git 工作区。
      </p>
      <div className="mt-6 flex items-center gap-2">
        <Button variant="default" size="sm" onClick={retry}>
          重试检查
        </Button>
        <Button variant="outline" size="sm" onClick={close}>
          关闭这个标签
        </Button>
      </div>
    </div>
  );
}
