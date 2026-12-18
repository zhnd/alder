import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type PanelImperativeHandle, useDefaultLayout } from "react-resizable-panels";

import { api, keys, type LogScope, queries } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { layoutStorage, usePreferences } from "@/lib/state/preferences";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { GRAPH_DATE_COL, GRAPH_ROW_HEIGHT } from "../../constants";
import { parseLogQuery } from "../../git-links";
import { updateGitView, useGitView } from "../../git-view-store";
import { lanePositions } from "../../graph";
import { useComparePair, useDetailParams, useGitActions } from "../../navigation";
import { useGraphRows } from "../../use-graph-rows";

export function useService() {
  const worktree = useOpenWorktree();
  const actions = useGitActions();
  const navigate = useNavigate();
  const openComparePair = useComparePair();
  // the commit / file shown in the detail dialog, highlighted here
  const {
    commit: openCommit,
    detailPath: openPath,
    compare: openCompare,
    compareTo: openCompareTo,
  } = useDetailParams();
  // search (committed after typing pauses, see GraphSearch) and scope are kept
  // per worktree; the side bar sets the search too (a branch or an author)
  const query = useGitView(worktree, (s) => s.graphQuery);
  const scope = useGitView(worktree, (s) => s.logScope);
  // merges folded: only first parents, so each merge is one row and what it brought in stays out
  const firstParent = useGitView(worktree, (s) => s.firstParent === true);
  const includeStashes = useGitView(worktree, (s) => s.includeStashes === true);
  const filter = useMemo(() => {
    const f = parseLogQuery(query);
    if (firstParent) f.first_parent = true;
    if (scope === "all" && includeStashes) f.include_stashes = true;
    return f;
  }, [query, firstParent, scope, includeStashes]);
  const toggleFirstParent = () => updateGitView(worktree, { firstParent: !firstParent });
  const toggleIncludeStashes = () => updateGitView(worktree, { includeStashes: !includeStashes });
  const { q, rows } = useGraphRows(worktree, scope, filter);
  const listScopeKey = `${worktree}\n${scope}\n${query}\n${firstParent}\n${includeStashes}`;
  const [picked, setSelected] = useState<string | null>(openCommit);
  const [compareSecond, setCompareSecond] = useState<string | null>(null);
  const [pickedFor, setPickedFor] = useState(listScopeKey);
  if (pickedFor !== listScopeKey) {
    setPickedFor(listScopeKey);
    setSelected(openCommit);
    setCompareSecond(null);
  }
  useEffect(() => {
    if (openCommit) {
      setSelected(openCommit);
      setCompareSecond(null);
    }
  }, [openCommit]);
  // derive the effective selection immediately during render so the right panel never flashes empty for a frame
  const pickedIndex = picked ? rows.findIndex((r) => r.commit.sha === picked) : -1;
  const selected =
    picked && (pickedIndex >= 0 || (picked === openCommit && q.hasNextPage)) ? picked : (rows[0]?.commit.sha ?? null);
  const selectedIndex = selected ? rows.findIndex((r) => r.commit.sha === selected) : -1;

  // Keep a ref to selected so onSelectRow has a stable identity and memoized CommitRows don't all re-render
  const selectedRef = useRef<string | null>(selected);
  selectedRef.current = selected;
  const onSelectRow = useCallback((sha: string, multi: boolean) => {
    const current = selectedRef.current;
    if (multi && current && sha !== current) {
      setCompareSecond((prev) => (prev === sha ? null : sha));
    } else {
      setCompareSecond(null);
      setSelected(sha);
    }
  }, []);

  const comparePair = useMemo(() => {
    if (!selected || !compareSecond || selected === compareSecond) return null;
    const aIdx = rows.findIndex((r) => r.commit.sha === selected);
    const bIdx = rows.findIndex((r) => r.commit.sha === compareSecond);
    if (aIdx < 0 || bIdx < 0) return null;
    // rows are newest-first, so larger index = older commit (base)
    return aIdx > bIdx ? { base: selected, target: compareSecond } : { base: compareSecond, target: selected };
  }, [rows, selected, compareSecond]);

  const compareOpenPath =
    comparePair && openCompare === comparePair.base && openCompareTo === comparePair.target ? openPath : null;

  const onOpenCompareFile = useCallback(
    (path: string) => {
      if (!comparePair) return;
      navigate({
        compare: comparePair.base,
        compareTo: comparePair.target,
        compareMode: "direct",
        committedOnly: "1",
        detailPath: path,
        commit: null,
      });
    },
    [comparePair, navigate],
  );

  const onOpenCompareView = useCallback(() => {
    if (!comparePair) return;
    openComparePair(comparePair.base, comparePair.target, "direct");
  }, [comparePair, openComparePair]);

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
    const idx = Math.max(0, Math.min(rows.length - 1, i));
    const r = rows[idx];
    if (!r) return;
    setSelected(r.commit.sha);
    virtual.scrollToIndex(idx, { align: "auto" });
  };

  const headIndex = useMemo(() => rows.findIndex((r) => r.isHead), [rows]);
  const jumpToHead = () => {
    if (headIndex < 0) return;
    setCompareSecond(null);
    const r = rows[headIndex];
    if (!r) return;
    setSelected(r.commit.sha);
    virtual.scrollToIndex(headIndex, { align: "center" });
    scroller.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") {
      setCompareSecond(null);
      select(selectedIndex + 1);
    } else if (e.key === "ArrowUp") {
      setCompareSecond(null);
      select(selectedIndex - 1);
    } else if (e.key === "ArrowLeft" && selectedIndex >= 0) {
      // step to the first parent commit in the loaded rows
      const parentSha = rows[selectedIndex]?.commit.parents[0];
      const idx = parentSha ? rows.findIndex((r) => r.commit.sha === parentSha) : -1;
      if (idx >= 0) {
        setCompareSecond(null);
        select(idx);
      } else return;
    } else if (e.key === "ArrowRight" && selected && selectedIndex > 0) {
      // step to the nearest child commit in the loaded rows
      let childIdx = -1;
      for (let i = selectedIndex - 1; i >= 0; i--) {
        if (rows[i].commit.parents.includes(selected)) {
          childIdx = i;
          break;
        }
      }
      if (childIdx >= 0) {
        setCompareSecond(null);
        select(childIdx);
      } else return;
    } else if (e.key === "Escape" && compareSecond) {
      setCompareSecond(null);
    } else if (e.key === "Enter") {
      if (comparePair) onOpenCompareView();
      else if (selected) actions.openCommit(selected);
      else return;
    } else return;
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
    includeStashes,
    toggleIncludeStashes,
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
    compareSecond,
    comparePair,
    compareOpenPath,
    clearCompare: () => setCompareSecond(null),
    onOpenCompareFile,
    onOpenCompareView,
    onSelectRow,
    hasHead: headIndex >= 0,
    jumpToHead,
    scroller,
    totalSize: virtual.getTotalSize(),
    visible,
    laneXs,
    onKeyDown,
  };
}
