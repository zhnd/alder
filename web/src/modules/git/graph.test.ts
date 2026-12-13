import assert from "node:assert/strict";
import test from "node:test";
import type { CommitSummary } from "@/api";

import { LANE_COLORS, lanePositions, layoutPages, rowShape, SWIMLANE_WIDTH } from "./graph";

function commit(sha: string, parents: string[], refs: CommitSummary["refs"] = []): CommitSummary {
  return {
    sha,
    parents,
    subject: `commit ${sha}`,
    author: "Dev",
    email: "dev@example.com",
    time: 1_700_000_000,
    refs,
  };
}

test("layoutPages matches single-page layout incrementally and preserves row references", () => {
  // History (topological, newest first):
  // c5 (HEAD, main) -> [c4, c3] (merge)
  // c4 -> [c2]
  // c3 -> [c2]
  // c2 -> [c1]
  // c1 -> []
  const c5 = commit("c5", ["c4", "c3"], [{ name: "main", kind: "head" }]);
  const c4 = commit("c4", ["c2"]);
  const c3 = commit("c3", ["c2"]);
  const c2 = commit("c2", ["c1"]);
  const c1 = commit("c1", []);

  const colors = new Map([["main", LANE_COLORS[3]]]);
  const single = layoutPages([[c5, c4, c3, c2, c1]], colors);
  const page1 = [c5, c4];
  const page2 = [c3, c2, c1];
  const twoPages = layoutPages([page1, page2], colors);

  assert.equal(twoPages.length, single.length);
  assert.deepEqual(twoPages, single);
  assert.equal(single[0].isHead, true);
  assert.equal(single[0].output[0].color, LANE_COLORS[3]);

  // Appending a third page reuses the exact row objects from page1 & page2
  const again = layoutPages([page1, page2, [commit("c0", [])]], colors);
  assert.equal(again[0], twoPages[0]);
  assert.equal(again[2], twoPages[2]);

  // Changing ref colors invalidates and recomputes
  const recolored = layoutPages([page1, page2], new Map([["main", LANE_COLORS[1]]]));
  assert.notEqual(recolored[0], twoPages[0]);
  assert.equal(recolored[0].output[0].color, LANE_COLORS[1]);
});

test("lanePositions folds passing-only lanes into narrow bundles and interns identical arrays", () => {
  // c1 branches to 4 lanes, then commits occur on lane 0 and lane 3 while lanes 1 & 2 only pass through
  const tip = commit("tip", ["a", "b", "c", "d"]);
  const onA = commit("a", ["a2"]);
  const onD = commit("d", ["d2"]);
  const rows = layoutPages([[tip, onA, onD]], new Map());

  // Check rows 1..2 where lanes 1 and 2 (indices for b and c) only pass straight through
  const xs1 = lanePositions(rows.slice(1));
  const xs2 = lanePositions(rows.slice(1));
  assert.equal(xs1, xs2, "identical positions return same interned array");
  // Lane 0 is active (11px), lanes 1 & 2 are folded (<= 3px each), lane 3 is active (11px)
  assert.equal(xs1[0], SWIMLANE_WIDTH);
  assert.ok(xs1[1] - xs1[0] <= 3);
  assert.ok(xs1[2] - xs1[1] <= 3);
  assert.equal(xs1[3] - xs1[2], SWIMLANE_WIDTH);
});

test("rowShape marks passing folded lanes as faint and classifies circle kinds", () => {
  const cHead = commit("c3", ["c2", "c1"], [{ name: "main", kind: "head" }]);
  const cMerge = commit("c2", ["c1", "c0"]);
  const cNode = commit("c1", ["c0"]);
  const cRoot = commit("c0", []);
  const rows = layoutPages([[cHead, cMerge, cNode, cRoot]], new Map());

  const headShape = rowShape(rows[0]);
  assert.equal(headShape.circle.kind, "head");
  assert.equal(rowShape(rows[1]).circle.kind, "merge");
  assert.equal(rowShape(rows[2]).circle.kind, "node");

  // With a folded passing lane, straight paths in that lane are marked faint
  const branch = commit("br", ["p0", "p1", "p2"]);
  const work = commit("p0", ["p0b"]);
  const branchedRows = layoutPages([[branch, work]], new Map());
  const xs = lanePositions([branchedRows[1]]);
  const shape = rowShape(branchedRows[1], xs);
  assert.ok(shape.paths.some((p) => p.faint === true));
});
