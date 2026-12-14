import { useQuery } from "@tanstack/react-query";

import { queries } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { useCommentAnchors } from "@/modules/changes/use-comment-anchors";
import { useOpenFileComment, useReviewComments } from "@/modules/changes/use-review-comments";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { confirmDiscard, useDraftStore } from "../../draft-store";
import { useEditorTabs } from "../../editor-store";
import { hasSource, previewKind } from "../../libs";
import { lineParam, useFileParams, useOpenDiff, useOpenFile } from "../../navigation";
import type { LineRange } from "../../viewer";
import type { Mode } from "./types";

export function useService() {
  const worktree = useOpenWorktree();
  const { path, lines, oldPath, diff, source } = useFileParams();
  const navigate = useNavigate();
  const changes = useQuery(queries.changes(worktree));
  const changed = new Map((changes.data ?? []).map((c) => [c.path, c.kind]));
  const change = changes.data?.find((c) => c.path === path);
  const showDiff = diff && !!change;
  // images, PDFs, Markdown and SVG show as what they are; Markdown and SVG can switch to their source
  const kind = path ? previewKind(path) : null;
  const mode: Mode = showDiff ? "diff" : kind && !(source && hasSource(kind)) ? "preview" : "source";
  const modes: Mode[] = [
    ...(kind ? (["preview"] as const) : []),
    ...(!kind || hasSource(kind) ? (["source"] as const) : []),
    ...(change ? (["diff"] as const) : []),
  ];
  const setMode = (next: Mode) => {
    if (!path) return;
    if (next === "diff") return change && openDiff(path, change.old_path);
    navigate({ diff: null, oldPath: null, source: next === "source" && kind ? "1" : null });
  };
  const tabs = useEditorTabs(worktree, path);
  const openFile = useOpenFile();
  const openDiff = useOpenDiff();

  // files with unsaved edits, for the tabs' dot: subscribe only to dirty path keys, not draft text
  const prefix = `${worktree}\n`;
  const dirtyKeys = useDraftStore((s) =>
    Object.keys(s.drafts)
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length))
      .join("\0"),
  );
  const dirty = new Set(dirtyKeys ? dirtyKeys.split("\0") : []);

  const closeTab = async (closing: string) => {
    if (!(await confirmDiscard(worktree, [closing]))) return;
    const next = tabs.close(closing);
    if (next !== undefined) navigate({ path: next, line: null, oldPath: null, diff: null, source: null });
  };

  const closeOthers = async (keep: string) => {
    const others = tabs.tabs.map((t) => t.path).filter((p) => p !== keep);
    if (!(await confirmDiscard(worktree, others))) return;
    tabs.closeOthers(keep);
    if (path !== keep) navigate({ path: keep, line: null, oldPath: null, diff: null, source: null });
  };

  const closeRight = async (keep: string) => {
    const idx = tabs.tabs.findIndex((t) => t.path === keep);
    if (idx < 0 || idx === tabs.tabs.length - 1) return;
    const right = tabs.tabs.slice(idx + 1).map((t) => t.path);
    if (!(await confirmDiscard(worktree, right))) return;
    tabs.closeRight(keep);
    if (path && right.includes(path)) navigate({ path: keep, line: null, oldPath: null, diff: null, source: null });
  };

  const closeUnchanged = async () => {
    const changedSet = new Set(changed.keys());
    const closing = tabs.tabs.map((t) => t.path).filter((p) => !changedSet.has(p));
    if (closing.length === 0 || !(await confirmDiscard(worktree, closing))) return;
    tabs.closeUnchanged(changedSet);
    if (path && closing.includes(path)) {
      const remaining = tabs.tabs.find((t) => changedSet.has(t.path))?.path ?? null;
      navigate({ path: remaining, line: null, oldPath: null, diff: null, source: null });
    }
  };

  const closeAll = async () => {
    if (
      !(await confirmDiscard(
        worktree,
        tabs.tabs.map((t) => t.path),
      ))
    )
      return;
    tabs.closeAll();
    navigate({ path: null, line: null, oldPath: null, diff: null, source: null });
  };

  const selectLines = (r: LineRange | null) => navigate({ line: lineParam(r) });
  const outdated = useCommentAnchors(worktree, showDiff && path ? path : "", showDiff ? oldPath : null);
  const diffComments = useReviewComments(worktree, path ?? "", outdated);
  const openFileComment = useOpenFileComment(worktree);

  return {
    worktree,
    path,
    lines,
    oldPath,
    changes: changes.data,
    changed,
    change,
    kind,
    mode,
    modes,
    setMode,
    tabs,
    openFile,
    openDiff,
    closeTab,
    closeOthers,
    closeRight,
    closeUnchanged,
    closeAll,
    selectLines,
    dirty,
    diffComments,
    outdated,
    onAddFileComment: () => path && openFileComment(path),
  };
}
