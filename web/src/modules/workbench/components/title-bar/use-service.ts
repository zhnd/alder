import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { queries } from "@/api";

import { useTouches } from "../../activity";
import { useLivePause } from "../../live-pause-store";
import { useGoTo } from "../../navigation";
import { useProjectEntry } from "../../projects-store";
import { useIsGit, useWorktree } from "../../worktree";

/** Keep the contextual "pause live updates" button visible briefly while files are actively changing. */
const ACTIVE_WINDOW_MS = 15_000;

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

  const touches = useTouches(worktree);
  const latestTouch = touches[0]?.at ?? 0;
  const [recentlyActive, setRecentlyActive] = useState(false);

  useEffect(() => {
    if (!worktree || latestTouch === 0) {
      setRecentlyActive(false);
      return;
    }
    const remaining = latestTouch + ACTIVE_WINDOW_MS - Date.now();
    if (remaining <= 0) {
      setRecentlyActive(false);
      return;
    }
    setRecentlyActive(true);
    const timer = window.setTimeout(() => setRecentlyActive(false), remaining);
    return () => window.clearTimeout(timer);
  }, [worktree, latestTouch]);

  const showCommentsInBar = !!worktree && pathname !== "/changes";
  const showPauseButton = !!worktree && (paused || recentlyActive);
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
    showPauseButton,
    showCommentsInBar,
  };
}
