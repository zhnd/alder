import assert from "node:assert/strict";
import test from "node:test";

import { hostName, parseLogQuery, webBranchUrl, webCommitUrl, webDirUrl, webFileUrl } from "./git-links";

test("webFileUrl and webDirUrl build GitHub, GitLab, and CNB links with line anchors", () => {
  const gh = "https://github.com/org/repo";
  assert.equal(webFileUrl(gh, "main", "src/a b.ts"), "https://github.com/org/repo/blob/main/src/a%20b.ts");
  assert.equal(
    webFileUrl(gh, "main", "src/a.ts", { start: 12, end: 12 }),
    "https://github.com/org/repo/blob/main/src/a.ts#L12",
  );
  assert.equal(
    webFileUrl(gh, "main", "src/a.ts", { start: 20, end: 10 }),
    "https://github.com/org/repo/blob/main/src/a.ts#L10-L20",
  );
  assert.equal(webDirUrl(gh, "feat/x", "src/ui"), "https://github.com/org/repo/tree/feat%2Fx/src/ui");

  const gl = "https://gitlab.com/org/repo";
  assert.equal(
    webFileUrl(gl, "main", "src/a.ts", { start: 10, end: 20 }),
    "https://gitlab.com/org/repo/-/blob/main/src/a.ts#L10-20",
  );
  assert.equal(webCommitUrl(gl, "abc123"), "https://gitlab.com/org/repo/-/commit/abc123");
  assert.equal(webBranchUrl(gh, "main"), "https://github.com/org/repo/tree/main");
  assert.equal(hostName("https://cnb.cool/team/proj"), "CNB");
});

test("parseLogQuery extracts author, path, branch, sha, and free-text grep", () => {
  assert.deepEqual(parseLogQuery("@alice file:src/app.ts branch:main fix bug"), {
    author: "alice",
    path: "src/app.ts",
    branch: "main",
    grep: "fix bug",
  });
  assert.deepEqual(parseLogQuery("#deadbeef"), { sha: "deadbeef" });
});
