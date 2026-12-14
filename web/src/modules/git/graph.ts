/*---------------------------------------------------------------------------------------------
 *  Swimlane layout and drawing ported from Visual Studio Code's Source Control Graph:
 *  src/vs/workbench/contrib/scm/browser/scmHistory.ts
 *  (toISCMHistoryItemViewModelArray, renderSCMHistoryItemGraph).
 *
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License (https://github.com/microsoft/vscode/blob/main/LICENSE.txt).
 *
 *  Changes for Alder: pure data instead of DOM (paths/circles returned as
 *  values and drawn by React), parents looked up through a Map instead of a
 *  linear scan (100k-commit repos), theme colors replaced by fixed hues,
 *  incoming/outgoing pseudo-items dropped.
 *--------------------------------------------------------------------------------------------*/

import type { CommitSummary } from "@/api";

export const SWIMLANE_HEIGHT = 26;
export const SWIMLANE_WIDTH = 11;
const SWIMLANE_CURVE_RADIUS = 5;
const CIRCLE_RADIUS = 4;

/** VS Code's scmGraph.foreground1..5. */
export const LANE_COLORS = ["#FFB000", "#DC267F", "#994F00", "#40B0A6", "#B66DFF"];
/** scmGraph.historyItemRefColor / RemoteRefColor (chartsBlue / chartsPurple). */
export const REF_COLOR = "#3794ff";
export const REMOTE_REF_COLOR = "#b180d7";

type Lane = { id: string; color: string };

export type GraphRow = {
  commit: CommitSummary;
  isHead: boolean;
  input: Lane[];
  output: Lane[];
};

/** What one row hands to the next: the lanes leaving it and the last color used. */
type LayoutState = { lanes: Lane[]; colorIndex: number };

const START: LayoutState = { lanes: [], colorIndex: -1 };

/**
 * Lay out a run of commits, continuing from `state` (the lanes and color
 * left by the commit before them). One view model per commit: the lanes
 * entering the row (input) and leaving it (output). Commits must be in
 * topological order, newest first.
 */
function layoutRun(
  commits: CommitSummary[],
  headRefColor: Map<string, string>,
  state: LayoutState,
): { rows: GraphRow[]; state: LayoutState } {
  const rows: GraphRow[] = [];
  // merge parents are looked up within this run (they come after their child)
  const byId = new Map(commits.map((c) => [c.sha, c]));
  let colorIndex = state.colorIndex;
  const nextColor = () => {
    colorIndex = (colorIndex + 1) % LANE_COLORS.length;
    return LANE_COLORS[colorIndex];
  };
  // lanes of commits carrying a colored ref (current branch, upstream) keep that color
  const labelColor = (c: CommitSummary | undefined) => {
    for (const r of c?.refs ?? []) {
      const color = headRefColor.get(r.name);
      if (color) return color;
    }
    return undefined;
  };

  let lanes = state.lanes;
  for (const commit of commits) {
    const isHead = commit.refs.some((r) => r.kind === "head" || r.kind === "detached_head");
    const input = lanes.map((l) => ({ ...l }));
    const output: Lane[] = [];
    let firstParentAdded = false;

    // first parent continues the lane this commit arrived on
    if (commit.parents.length > 0) {
      for (const node of input) {
        if (node.id === commit.sha) {
          if (!firstParentAdded) {
            output.push({ id: commit.parents[0], color: labelColor(commit) ?? node.color });
            firstParentAdded = true;
          }
          continue;
        }
        output.push({ ...node });
      }
    }

    // remaining (or all, for a branch tip) parents open new lanes
    for (let i = firstParentAdded ? 1 : 0; i < commit.parents.length; i++) {
      const color = (i === 0 ? labelColor(commit) : labelColor(byId.get(commit.parents[i]))) ?? nextColor();
      output.push({ id: commit.parents[i], color });
    }

    rows.push({ commit, isHead, input, output });
    lanes = output;
  }
  return { rows, state: { lanes, colorIndex } };
}

/** A page laid out after a given previous page with given ref colors. */
type PageLayout = { after: readonly CommitSummary[] | null; colors: string; rows: GraphRow[]; state: LayoutState };
const pageLayouts = new WeakMap<readonly CommitSummary[], PageLayout>();

/**
 * Lay out the log page by page. Each laid-out page is cached by its commits
 * array, so loading the next page lays out only that page, continuing from
 * the previous page's last lanes; rows already laid out keep their objects
 * (memoized rows do not re-render, colors do not shift). Pages are reused
 * only after the same previous page and with the same ref colors.
 */
export function layoutPages(
  pages: readonly (readonly CommitSummary[])[],
  headRefColor: Map<string, string>,
): GraphRow[] {
  const colors = [...headRefColor].join(";");
  const out: GraphRow[][] = [];
  let state = START;
  let after: readonly CommitSummary[] | null = null;
  for (const commits of pages) {
    let page = pageLayouts.get(commits);
    if (!page || page.after !== after || page.colors !== colors) {
      const run = layoutRun(commits as CommitSummary[], headRefColor, state);
      page = { after, colors, ...run };
      pageLayouts.set(commits, page);
    }
    out.push(page.rows);
    state = page.state;
    after = commits;
  }
  return out.flat();
}

export type GraphShape = {
  width: number;
  /** `faint`: a lane only passing by (folded), drawn lighter. */
  paths: { d: string; color: string; faint?: boolean }[];
  circle: { cx: number; cy: number; color: string; kind: "node" | "merge" | "head" };
};

function findLastIndex(lanes: Lane[], id: string) {
  for (let i = lanes.length - 1; i >= 0; i--) if (lanes[i].id === id) return i;
  return -1;
}

/** What one row draws, by lane index (before lanes are placed on x). */
type RowSegments = {
  circleIndex: number;
  circleColor: string;
  /** Lanes passing straight through. */
  straight: { i: number; color: string }[];
  /** Lanes shifting left (a lane to their left ended): | / ‾ / | */
  shifts: { from: number; to: number; color: string }[];
  /** Other lanes ending on this commit: /‾ */
  converging: { from: number; color: string }[];
  /** Merge parents branching out of this commit: ‾\ */
  mergesOut: { to: number; color: string }[];
  /** | into the node (from above), | out of the node (to the parent). */
  into: string | null;
  out: string | null;
};

/** The lane logic of VS Code's renderSCMHistoryItemGraph, as data. */
function rowSegments(row: GraphRow): RowSegments {
  const { commit, input, output } = row;
  const inputIndex = input.findIndex((n) => n.id === commit.sha);
  const circleIndex = inputIndex !== -1 ? inputIndex : input.length;
  const circleColor =
    circleIndex < output.length
      ? output[circleIndex].color
      : circleIndex < input.length
        ? input[circleIndex].color
        : REF_COLOR;
  const seg: RowSegments = {
    circleIndex,
    circleColor,
    straight: [],
    shifts: [],
    converging: [],
    mergesOut: [],
    into: inputIndex !== -1 ? input[inputIndex].color : null,
    out: commit.parents.length > 0 ? circleColor : null,
  };
  let outIdx = 0;
  for (let index = 0; index < input.length; index++) {
    const color = input[index].color;
    if (input[index].id === commit.sha) {
      if (index !== circleIndex) seg.converging.push({ from: index, color });
      else outIdx++;
    } else if (outIdx < output.length && input[index].id === output[outIdx].id) {
      if (index === outIdx) seg.straight.push({ i: index, color });
      else seg.shifts.push({ from: index, to: outIdx, color });
      outIdx++;
    }
  }
  for (let i = 1; i < commit.parents.length; i++) {
    const p = findLastIndex(output, commit.parents[i]);
    if (p !== -1) seg.mergesOut.push({ to: p, color: output[p].color });
  }
  return seg;
}

/** Spacing of folded lanes (only passing by), and the most a run of them may take. */
const FOLDED_WIDTH = 3;
const BUNDLE_WIDTH = 9;

/**
 * Where each lane index sits on x, shared by the rows on screen (so lanes line
 * up from row to row). Lanes that carry a node or end / start at one in these
 * rows get the full lane width; lanes only passing through (straight, or
 * shifting left when a lane before them ends) are folded to a few pixels, so wide history (dozens of long-running branches)
 * (consecutive folded lanes share one narrow bundle) keeps the graph narrow
 * while every node stays visible (GitLens lane
 * folding, JetBrains "long edges").
 */
export function lanePositions(rows: GraphRow[]): number[] {
  const active = new Set<number>([0]);
  let lanes = 1;
  for (const row of rows) {
    const seg = rowSegments(row);
    lanes = Math.max(lanes, row.input.length, row.output.length, seg.circleIndex + 1);
    active.add(seg.circleIndex);
    // a lane shifting left does not need the room: its curve tightens to fit
    for (const c of seg.converging) active.add(c.from);
    for (const m of seg.mergesOut) active.add(m.to);
  }
  // a run of folded lanes between two active ones becomes one narrow bundle
  const xs: number[] = [];
  let x = 0;
  for (let i = 0; i < lanes; ) {
    if (active.has(i)) {
      x += SWIMLANE_WIDTH;
      xs.push(x);
      i++;
      continue;
    }
    let end = i;
    while (end < lanes && !active.has(end)) end++;
    const step = Math.min(FOLDED_WIDTH, BUNDLE_WIDTH / (end - i));
    for (; i < end; i++) {
      x += step;
      xs.push(x);
    }
  }
  return internPositions(xs);
}

/** Same positions, same array: rows taking it as a prop do not re-render while it holds. */
const interned = new Map<string, number[]>();
function internPositions(xs: number[]) {
  const key = xs.join(",");
  const hit = interned.get(key);
  if (hit) return hit;
  if (interned.size > 64) interned.clear();
  interned.set(key, xs);
  return xs;
}

/**
 * SVG geometry for one row (VS Code renderSCMHistoryItemGraph, as data), with
 * lanes placed at `xs` (see lanePositions; without it, every lane full width).
 */
export function rowShape(row: GraphRow, xs?: number[]): GraphShape {
  const H = SWIMLANE_HEIGHT;
  const W = SWIMLANE_WIDTH;
  const R = SWIMLANE_CURVE_RADIUS;
  const mid = H / 2;
  const xOf = (i: number) => xs?.[i] ?? (xs?.length ? xs[xs.length - 1] + W * (i - xs.length + 1) : W * (i + 1));
  const folded = (i: number) => !!xs && xOf(i) - (i > 0 ? xOf(i - 1) : 0) < W;
  const seg = rowSegments(row);
  const cx = xOf(seg.circleIndex);
  const paths: GraphShape["paths"] = [];

  for (const s of seg.straight) paths.push({ color: s.color, d: `M ${xOf(s.i)} 0 V ${H}`, faint: folded(s.i) });
  for (const s of seg.shifts) {
    const x = xOf(s.from);
    const x2 = xOf(s.to);
    // folded lanes are close together: the curve tightens to the room there is
    const r = Math.max(0.5, Math.min(R, (x - x2) / 2));
    paths.push({
      color: s.color,
      d: [
        `M ${x} 0`,
        `V ${mid - r}`,
        `A ${r} ${r} 0 0 1 ${x - r} ${mid}`,
        `H ${x2 + r}`,
        `A ${r} ${r} 0 0 0 ${x2} ${mid + r}`,
        `V ${H}`,
      ].join(" "),
      faint: folded(s.from) && folded(s.to),
    });
  }
  for (const c of seg.converging) {
    const x = xOf(c.from);
    // (VS Code ends this arc at y=W because its rows are 2W tall; ours are taller)
    paths.push({ color: c.color, d: `M ${x} 0 A ${W} ${W} 0 0 1 ${x - W} ${mid} H ${cx}` });
  }
  for (const m of seg.mergesOut) {
    const x = xOf(m.to);
    paths.push({ color: m.color, d: `M ${x - W} ${mid} A ${W} ${W} 0 0 1 ${x} ${H} M ${x - W} ${mid} H ${cx}` });
  }
  if (seg.into) paths.push({ color: seg.into, d: `M ${cx} 0 V ${mid}` });
  if (seg.out) paths.push({ color: seg.out, d: `M ${cx} ${mid} V ${H}` });

  const last = Math.max(row.input.length, row.output.length, 1) - 1;
  return {
    width: Math.max(xOf(last), cx) + W,
    paths,
    circle: {
      cx,
      cy: mid,
      color: seg.circleColor,
      kind: row.isHead ? "head" : row.commit.parents.length > 1 ? "merge" : "node",
    },
  };
}

export { CIRCLE_RADIUS };
