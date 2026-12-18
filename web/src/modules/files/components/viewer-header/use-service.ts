import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/api";
import { useEditor } from "@/lib/editor-links";

import { usePreferences } from "@/lib/state/preferences";
import { useLineHistory, useRemoteFileLink, useShowFileHistory } from "@/modules/git/navigation";
import { useIsGit } from "@/modules/workbench/worktree";

import { useOpenFile, useRevealInExplorer } from "../../navigation";
import type { Props } from "./types";

export function useService({ path, lines }: Props) {
  const reveal = useRevealInExplorer();
  const openFile = useOpenFile();
  const showFileHistory = useShowFileHistory();
  const lineHistory = useLineHistory();
  // a plain folder has no history or blame
  const git = useIsGit();
  const wrap = usePreferences((s) => s.wrap);
  const blame = usePreferences((s) => s.blame);
  const toggleWrap = usePreferences((s) => s.toggleWrap);
  const toggleBlame = usePreferences((s) => s.toggleBlame);
  const parts = path.split("/");
  const [copied, setCopied] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const copyTarget = lines
    ? lines.end > lines.start
      ? `${path}:${lines.start}-${lines.end}`
      : `${path}:${lines.start}`
    : path;
  const copyLabel = lines ? `复制路径与行号（${copyTarget}）` : "复制相对路径";
  const copy = async () => {
    await navigator.clipboard.writeText(copyTarget);
    setCopied(true);
    toast.success(lines ? "已复制路径与行号" : "已复制相对路径", { description: copyTarget });
    setTimeout(() => setCopied(false), 1500);
  };
  const refTarget = lines
    ? lines.end > lines.start
      ? `@${path}#L${lines.start}-L${lines.end}`
      : `@${path}#L${lines.start}`
    : null;
  const copyRef = async () => {
    if (!refTarget) return;
    await navigator.clipboard.writeText(refTarget);
    setCopiedRef(true);
    toast.success("已复制代码引用，可直接粘贴给 agent", { description: refTarget });
    setTimeout(() => setCopiedRef(false), 1500);
  };
  const editor = useEditor();
  const remote = useRemoteFileLink();
  const remoteUrl = remote ? remote.fileUrl(path, lines) : null;
  const openRemote = () => {
    if (remoteUrl) void api.openUrl(remoteUrl);
  };
  const copyRemote = async () => {
    if (!remote || !remoteUrl) return;
    try {
      await navigator.clipboard.writeText(remoteUrl);
      toast.success(`已复制 ${remote.host} 链接`);
    } catch (e) {
      toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) });
    }
  };
  return {
    editor,
    remoteHost: remote?.host ?? null,
    openRemote,
    copyRemote,
    git,
    reveal,
    openFile,
    showFileHistory,
    lineHistory,
    wrap,
    blame,
    toggleWrap,
    toggleBlame,
    parts,
    copied,
    copyLabel,
    copy,
    refTarget,
    copiedRef,
    copyRef,
  };
}
