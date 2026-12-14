import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { type PanelImperativeHandle, useDefaultLayout } from "react-resizable-panels";

import { api, keys, type LogScope, queries } from "@/api";
import { layoutStorage, usePreferences } from "@/lib/state/preferences";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { GRAPH_DATE_COL, GRAPH_ROW_HEIGHT } from "../../constants";
import { parseLogQuery } from "../../git-links";
import { updateGitView, useGitView } from "../../git-view-store";
import { lanePositions } from "../../graph";
import { useDetailParams, useGitActions } from "../../navigation";
import { useGraphRows } from "../../use-graph-rows";

export function useService() {
  const worktree = useOpenWorktree();
  const actions = useGitActions();
  // the commit / file shown in the detail dialog, highlighted here
  const { commit: openCommit, detailPath: openPath } = useDetailParams();
  // search (committed after typing pauses, see GraphSearch) and scope are kept
  // per worktree; the side bar sets the search too (a branch or an author)
  const query = useGitView(worktree, (s) => s.graphQuery);
  const scope = useGitView(worktree, (s) => s.logScope);
  // merges folded: only first parents, so each merge is one row and what it brought in stays out
  const firstParent = useGitView(worktree, (s) => s.firstParent === true);
  const filter = useMemo(
    () => (firstParent ? { ...parseLogQuery(query), first_parent: true } : parseLogQuery(query)),
    [query, firstParent],
  );
  const toggleFirstParent = () => updateGitView(worktree, { firstParent: !firstParent });
  const { q, rows } = useGraphRows(worktree, scope, filter);
  const listScopeKey = `${worktree}\n${scope}\n${query}\n${firstParent}`;
  const [picked, setSelected] = useState<string | null>(openCommit);
  const [pickedFor, setPickedFor] = useState(listScopeKey);
  if (pickedFor !== listScopeKey) {
    setPickedFor(listScopeKey);
    setSelected(openCommit);
  }
  useEffect(() => {
    if (openCommit) setSelected(openCommit);
  }, [openCommit]);
  // derive the effective selection immediately during render so the right panel never flashes empty for a frame
  const pickedIndex = picked ? rows.findIndex((r) => r.commit.sha === picked) : -1;
  const selected =
    picked && (pickedIndex >= 0 || (picked === openCommit && q.hasNextPage)) ? picked : (rows[0]?.commit.sha ?? null);
  const selectedIndex = selected ? rows.findIndex((r) => r.commit.sha === selected) : -1;

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => GRAPH_ROW_HEIGHT,
    overscan: 20,
  });
  const visible = virtual.getVirtualItems();
  const firstIndex = visible[0]?.index ?? 0;
  const lastIndex = visible.at(-1)?.index ?? 0;
  // lane positions shared by the rows on screen: lanes only passing by are folded
  // (same positions give the same array, so rows re-render only when they change)
  const laneXs = useMemo(() => lanePositions(rows.slice(firstIndex, lastIndex + 1)), [rows, firstIndex, lastIndex]);
  useEffect(() => {
    if (q.hasNextPage && !q.isFetchingNextPage && lastIndex >= rows.length - 40) q.fetchNextPage();
  }, [lastIndex, rows.length, q]);
  // keep state aligned when the list reloads with a different first commit
  useEffect(() => {
    if (selected && selected !== picked) setSelected(selected);
  }, [selected, picked]);

  const select = (i: number) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
    if (!r) return;
    setSelected(r.commit.sha);
    virtual.scrollToIndex(rows.indexOf(r), { align: "auto" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") select(selectedIndex + 1);
    else if (e.key === "ArrowUp") select(selectedIndex - 1);
    else if (e.key === "Enter" && selected) actions.openCommit(selected);
    else return;
    e.preventDefault();
  };

  const onScopeChange = (v: string) => updateGitView(worktree, { logScope: v as LogScope });

  // Fork point (Tower): in the current branch's unfiltered graph, the commits it shares with its base are greyed
  const forkOn = useGitView(worktree, (s) => s.forkPoint !== false);
  const forkApplies = scope === "current" && !query;
  const repo = useQuery(queries.repo(worktree));
  const base = repo.data?.default_base ?? null;
  const fork = useQuery({
    queryKey: keys.forkPoint(worktree, base ?? ""),
    queryFn: () => api.forkPoint(worktree, base ?? ""),
    enabled: !!base && forkApplies,
    retry: false,
  });
  const forkData = forkApplies ? (fork.data ?? null) : null;
  // a branch with no commits of its own, or too many to list, is shown as is
  const own = useMemo(
    () => (forkData && !forkData.own_truncated && forkData.own.length > 0 ? new Set(forkData.own) : null),
    [forkData],
  );
  const dimmed = forkOn && own ? own : null;
  const toggleFork = () => updateGitView(worktree, { forkPoint: !forkOn });

  // the worktree's uncommitted changes, as a row above the commits (GitLens / GitKraken "work in progress")
  const changes = useQuery(queries.changes(worktree));
  const uncommitted = query ? 0 : (changes.data?.length ?? 0);

  const layout = useDefaultLayout({ id: "git-graph", storage: layoutStorage, onlySaveAfterUserInteractions: true });
  const detailsPanel = useRef<PanelImperativeHandle | null>(null);
  const [detailsCollapsed, setDetailsCollapsed] = useState(false);
  const toggleDetails = () => {
    const p = detailsPanel.current;
    if (!p) return;
    if (p.isCollapsed()) p.expand();
    else p.collapse();
  };

  const dateCol = GRAPH_DATE_COL[usePreferences((s) => s.timeFormat)];
  return {
    firstParent,
    toggleFirstParent,
    forkData,
    forkOn,
    dimmed,
    toggleFork,
    uncommitted,
    dateCol,
    layout,
    detailsPanel,
    detailsCollapsed,
    setDetailsCollapsed,
    toggleDetails,
    worktree,
    actions,
    openCommit,
    openPath,
    query,
    scope,
    onScopeChange,
    q,
    rows,
    selected,
    setSelected,
    scroller,
    totalSize: virtual.getTotalSize(),
    visible,
    laneXs,
    onKeyDown,
  };
}
