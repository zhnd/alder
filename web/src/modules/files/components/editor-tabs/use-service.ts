import { toast } from "sonner";

import { api } from "@/api";
import { useEditor } from "@/lib/editor-links";
import { useTabStrip } from "@/lib/use-tab-strip";
import { useRemoteFileLink, useShowFileHistory } from "@/modules/git/navigation";
import { useIsGit } from "@/modules/workbench/worktree";

import { useRevealInExplorer } from "../../navigation";
import type { Props } from "./types";

export function useService({ worktree, tabs, active, changed }: Props) {
  const strip = useTabStrip(active);
  const revealInExplorer = useRevealInExplorer();
  const showFileHistory = useShowFileHistory();
  const remote = useRemoteFileLink();
  const git = useIsGit();
  const editor = useEditor();
  const names = tabs.map((t) => t.path.split("/").pop()!);
  const dup = (name: string) => names.filter((n) => n === name).length > 1;
  const hasUnchanged = tabs.some((t) => !changed.has(t.path));

  const copyText = (text: string, label: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => toast.success(label))
      .catch((e) => toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) }));
  };

  const revealFinder = (relPath: string) => {
    api.reveal(worktree, relPath).catch((e) => toast.error("无法在 Finder 中显示", { description: e.message }));
  };

  const revealTree = (relPath: string) => revealInExplorer(relPath);

  const openRemote = (relPath: string) => {
    if (remote) void api.openUrl(remote.fileUrl(relPath));
  };

  return {
    strip,
    names,
    dup,
    hasUnchanged,
    git,
    editor,
    remote,
    openRemote,
    showFileHistory,
    copyText,
    revealFinder,
    revealTree,
  };
}
