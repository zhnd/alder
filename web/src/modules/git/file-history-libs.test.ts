import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FileHistoryEntry } from "@/api";

import {
  getHistoryStepState,
  resolveCommitHistoryScope,
  resolveSelectedHistoryEntry,
  stepHistoryEntry,
} from "./file-history-libs";

const entry = (sha: string, path = "src/a.ts"): FileHistoryEntry => ({
  sha,
  parents: [],
  author: "Alice",
  email: "alice@example.com",
  time: 1_700_000_000,
  subject: `Commit ${sha}`,
  refs: [],
  path,
  status: "M",
});

const ENTRIES = [entry("c3"), entry("c2"), entry("c1", "src/old-a.ts")];

describe("git file-history-libs", () => {
  it("resolveSelectedHistoryEntry matches selected sha or falls back to newest entry", () => {
    assert.equal(resolveSelectedHistoryEntry([], "c2"), null);
    assert.deepEqual(resolveSelectedHistoryEntry(ENTRIES, "c2"), { entry: ENTRIES[1], index: 1 });
    assert.deepEqual(resolveSelectedHistoryEntry(ENTRIES, "missing"), { entry: ENTRIES[0], index: 0 });
    assert.deepEqual(resolveSelectedHistoryEntry(ENTRIES, null), { entry: ENTRIES[0], index: 0 });
  });

  it("getHistoryStepState and stepHistoryEntry navigate newer (-1) and older (+1) commits cleanly", () => {
    assert.deepEqual(getHistoryStepState(ENTRIES, "c3"), {
      index: 0,
      total: 3,
      newer: null,
      older: ENTRIES[1],
    });
    assert.deepEqual(getHistoryStepState(ENTRIES, "c2"), {
      index: 1,
      total: 3,
      newer: ENTRIES[0],
      older: ENTRIES[2],
    });
    assert.deepEqual(getHistoryStepState(ENTRIES, "c1"), {
      index: 2,
      total: 3,
      newer: ENTRIES[1],
      older: null,
    });
    assert.deepEqual(getHistoryStepState(ENTRIES, "unknown"), {
      index: -1,
      total: 3,
      newer: null,
      older: null,
    });

    assert.equal(stepHistoryEntry(ENTRIES, "c2", -1)?.sha, "c3");
    assert.equal(stepHistoryEntry(ENTRIES, "c2", 1)?.sha, "c1");
    assert.equal(stepHistoryEntry(ENTRIES, "c3", -1), null);
    assert.equal(stepHistoryEntry(ENTRIES, "c1", 1), null);
  });

  it("resolveCommitHistoryScope prefers context historyPath and line, falling back to detailPath", () => {
    assert.deepEqual(resolveCommitHistoryScope({ historyPath: "src/new.ts", line: 42 }, "src/old.ts"), {
      historyPath: "src/new.ts",
      focusLine: 42,
    });
    assert.deepEqual(resolveCommitHistoryScope(null, "src/old.ts"), {
      historyPath: "src/old.ts",
      focusLine: null,
    });
  });
});
