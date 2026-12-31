import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { toast } from "sonner";

import { ApiError, api, keys } from "@/api";
import { hasModalDialog } from "@/lib/dialog";

import { applyHunkUndo, useHunkUndoStore } from "../../hunk-undo-store";
import { extractBlockSide, revertBlock } from "../diff-viewer/libs";
import type { Props } from "./types";

export function useService({ worktree, path, oldPath, blocks, state, host, onStep, onClose }: Props) {
  const qc = useQueryClient();
  const [reverting, setReverting] = useState(false);

  const q = useQuery({
    queryKey: keys.diff(worktree, path),
    queryFn: () => api.diff(worktree, path, oldPath),
    gcTime: 15_000,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !hasModalDialog()) {
        e.preventDefault();
        onClose();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-gutter-diff-popover]") || target.closest("[data-gutter-diff-line]")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [onClose]);

  const idx = Math.max(0, Math.min(state.blockIndex, blocks.length - 1));
  const block = blocks[idx] ?? null;

  const oldText = q.data?.old === null ? "" : q.data?.old?.kind === "text" ? q.data.old.content : null;
  const newText = q.data?.new?.kind === "text" ? q.data.new.content : null;
  const oldSnippet = block && oldText !== null ? extractBlockSide(oldText, block[0], block[1]) : null;
  const kind: "add" | "del" | "mod" = !block
    ? "mod"
    : block[1] === block[0]
      ? "add"
      : block[3] === block[2]
        ? "del"
        : "mod";

  const copyOld = useCallback(async () => {
    if (!oldSnippet) return;
    try {
      await navigator.clipboard.writeText(oldSnippet);
      toast.success("已复制旧代码");
    } catch (err) {
      toast.error("复制失败", { description: err instanceof Error ? err.message : String(err) });
    }
  }, [oldSnippet]);

  const canRevert =
    block !== null &&
    oldText !== null &&
    newText !== null &&
    q.data?.new?.kind === "text" &&
    !q.data.new.lossy &&
    !q.data.new.symlink;

  const revert = useCallback(async () => {
    if (reverting || !canRevert || !block || oldText === null || newText === null) return;
    const after = revertBlock(oldText, newText, block);
    if (after === newText) return;
    setReverting(true);
    const refresh = () => {
      qc.invalidateQueries({ queryKey: keys.file(worktree, path) });
      qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
      qc.invalidateQueries({ queryKey: keys.lineChanges(worktree, path) });
      qc.invalidateQueries({ queryKey: keys.changes(worktree) });
      qc.invalidateQueries({ queryKey: ["blame", worktree, path] });
    };
    try {
      await api.writeFile(worktree, path, after, newText);
      const label = `第 ${idx + 1} 处改动`;
      const entry = useHunkUndoStore.getState().push(worktree, path, { label, before: newText, after });
      refresh();
      onClose();
      toast.success(`已还原${label}`, {
        description: "通知消失后仍可在顶栏点「撤销还原」",
        action: {
          label: "撤销",
          onClick: () => {
            void applyHunkUndo(worktree, path, entry).then((res) => {
              refresh();
              if (res.status === "ok") toast.success(`已撤销「${entry.label}」的还原`);
              else if (res.status === "conflict")
                toast.error("文件在还原后已被修改（如 Agent 并行编辑），无法安全撤销");
              else toast.error("无法撤销还原", { description: res.message });
            });
          },
        },
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === "file_changed") {
        toast.error("文件已在磁盘上被修改，未执行还原");
        qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
      } else {
        toast.error("还原改动块失败", { description: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      setReverting(false);
    }
  }, [reverting, canRevert, block, oldText, newText, qc, worktree, path, idx, onClose]);

  const step = (dir: 1 | -1) => {
    if (blocks.length < 2) return;
    onStep((idx + dir + blocks.length) % blocks.length);
  };

  // Measure host height in layout effect (never trigger synchronous reflow during render)
  const [top, setTop] = useState(24);
  useLayoutEffect(() => {
    const hostRect = host?.getBoundingClientRect();
    let anchorY = state.anchorTop;
    if (block && host) {
      const targetLine = block[2] + 1;
      const gutterEl = host.querySelector<HTMLElement>(`[data-gutter-diff-line="${targetLine}"]`);
      if (gutterEl) anchorY = gutterEl.getBoundingClientRect().top;
    }
    const relTop = hostRect ? anchorY - hostRect.top + 24 : 24;
    const maxTop = hostRect ? Math.max(12, hostRect.height - 240) : relTop;
    setTop(Math.max(8, Math.min(maxTop, Math.round(relTop))));
  }, [host, state.anchorTop, block]);

  return {
    loading: !q.data && !q.error,
    error: q.error,
    idx,
    total: blocks.length,
    kind,
    oldSnippet,
    canRevert,
    reverting,
    copyOld,
    revert,
    step,
    top,
  };
}
