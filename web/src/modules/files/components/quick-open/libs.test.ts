import assert from "node:assert/strict";
import test from "node:test";

import type { FuzzyPathResult } from "@/api";

import {
  buildFileResultsView,
  countTextLines,
  isLikelyCommitSha,
  parentFolderInput,
  parseQuickOpenInput,
  splitLineSuffix,
} from "./libs";

test("parseQuickOpenInput routes all 5 modes including @: symbol grouping and :line", () => {
  assert.deepEqual(parseQuickOpenInput(">wrap", false, true), {
    mode: "command",
    query: "wrap",
    line: null,
    symbolGroupByKind: false,
  });
  assert.deepEqual(parseQuickOpenInput("@:render", false, true), {
    mode: "symbol",
    query: "render",
    line: null,
    symbolGroupByKind: true,
  });
  assert.deepEqual(parseQuickOpenInput("#abc123", false, true), {
    mode: "commit",
    query: "abc123",
    line: null,
    symbolGroupByKind: false,
  });
  // Non-git workspace treats `#` as plain file query
  assert.equal(parseQuickOpenInput("#readme", false, false).mode, "file");
  assert.deepEqual(parseQuickOpenInput(":42", false, true), {
    mode: "line",
    query: "",
    line: 42,
    symbolGroupByKind: false,
  });
  assert.deepEqual(parseQuickOpenInput("99", true, true), {
    mode: "line",
    query: "",
    line: 99,
    symbolGroupByKind: false,
  });
  assert.deepEqual(parseQuickOpenInput("find-bar/libs:15", false, true), {
    mode: "file",
    query: "find-bar/libs",
    line: 15,
    symbolGroupByKind: false,
  });
});

test("buildFileResultsView ranks strong folder matches first and deduplicates inline child files", () => {
  const result: FuzzyPathResult = {
    folder_browse: false,
    total: 10,
    folders: [
      {
        path: "web/src/components/find-bar",
        score: 480,
        positions: [19, 20, 21, 22, 23, 24, 25, 26],
        file_count: 2,
        direct_count: 2,
        children: [
          { path: "web/src/components/find-bar/index.tsx", is_dir: false },
          { path: "web/src/components/find-bar/libs.ts", is_dir: false },
        ],
      },
    ],
    hits: [
      { path: "web/src/components/find-bar/index.tsx", score: 300, positions: [] },
      { path: "web/src/other/find-bar-extra.ts", score: 350, positions: [] },
    ],
  };

  const view = buildFileResultsView(result);
  assert.equal(view.foldersFirst, true);
  assert.equal(view.firstValue, "folder:web/src/components/find-bar");
  // Child file already displayed under folder is deduplicated out of flat `files`
  assert.deepEqual(
    view.files.map((f) => f.path),
    ["web/src/other/find-bar-extra.ts"],
  );
  assert.deepEqual(view.itemActions.get("child-file:web/src/components/find-bar/libs.ts"), {
    kind: "file",
    path: "web/src/components/find-bar/libs.ts",
  });
});

test("parentFolderInput, countTextLines, nested folder_browse dedup, and isLikelyCommitSha handle edge cases cleanly", () => {
  assert.equal(parentFolderInput("web/src/modules/files"), "web/src/modules/");
  assert.equal(parentFolderInput("web"), "/");
  assert.equal(parentFolderInput(""), "");
  assert.equal(countTextLines("a\nb\nc"), 3);
  assert.equal(countTextLines(""), 1);
  assert.equal(countTextLines(null), null);

  // Nested same-name folders in folder_browse should not duplicate keys between primary children & otherFolders
  const nestedBrowse = buildFileResultsView({
    folder_browse: true,
    total: 2,
    hits: [],
    folders: [
      {
        path: "a/foo",
        score: 400,
        positions: [2, 3, 4],
        file_count: 2,
        direct_count: 1,
        children: [{ path: "a/foo/foo", is_dir: true }],
      },
      {
        path: "a/foo/foo",
        score: 390,
        positions: [6, 7, 8],
        file_count: 2,
        direct_count: 2,
        children: [],
      },
      {
        path: "b/foo",
        score: 380,
        positions: [2, 3, 4],
        file_count: 1,
        direct_count: 1,
        children: [],
      },
    ],
  });
  assert.deepEqual(
    nestedBrowse.otherFolders.map((f) => f.path),
    ["b/foo"],
  );

  // Avoid misclassifying common English hex-letter words as SHAs
  assert.equal(isLikelyCommitSha("dead"), false);
  assert.equal(isLikelyCommitSha("cafe"), false);
  assert.equal(isLikelyCommitSha("face"), false);
  assert.equal(isLikelyCommitSha("a1b2"), true);
  assert.equal(isLikelyCommitSha("deadbeef"), true);

  assert.deepEqual(splitLineSuffix("src/app.ts:42"), { query: "src/app.ts", line: 42 });
  assert.deepEqual(splitLineSuffix("app:42:7"), { query: "app", line: 42 });
  assert.deepEqual(splitLineSuffix("app"), { query: "app", line: null });
});
