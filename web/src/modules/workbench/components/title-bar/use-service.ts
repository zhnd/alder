import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";

import { queries } from "@/api";

import { useLivePause } from "../../live-pause-store";
import { useGoTo } from "../../navigation";
import { useProjectEntry } from "../../projects-store";
import { useIsGit, useWorktree } from "../../worktree";

export function useService() {
  const pathname = usePathname();
  const { project, worktree } = useWorktree();
  const goTo = useGoTo();
  const onWorktree = (path: string) => project && goTo({ project, worktree: path });
  const entry = useProjectEntry(project);
  // a project the app could not find has no worktrees to list
  const found = !!entry && !entry.error;
  // a plain folder is its own one worktree, with no branch or upstream
  const git = useIsGit();
  const upstream = useQuery({ ...queries.repo(worktree ?? ""), enabled: !!worktree && git }).data?.upstream ?? null;
  const paused = useLivePause((s) => s.paused);
  const pending = useLivePause((s) => s.pending.length);
  const pendingOther = useLivePause((s) => s.pendingOther);
  const pause = useLivePause((s) => s.pause);
  const resume = useLivePause((s) => s.resume);
  const pausedLabel =
    pending > 0 ? `已暂停 · ${pending} 个文件有新改动` : pendingOther ? "已暂停 · 有新的 git 变动" : "已暂停更新";
  const showCommentsInBar = !!worktree && pathname !== "/changes";
  return {
    project,
    worktree,
    onWorktree,
    upstream,
    found,
    git,
    paused,
    pausedLabel,
    pause,
    resume,
    showCommentsInBar,
  };
}
