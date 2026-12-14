import assert from "node:assert/strict";
import test from "node:test";

import {
  clearBackgroundActivity,
  getBackgroundActivitySnapshot,
  noteBackgroundActivity,
  resetBackgroundActivity,
} from "./background-activity-state";

test("background activity transitions from editing to ready after quiet window and clears cleanly", async () => {
  resetBackgroundActivity();
  let readyFired = 0;

  noteBackgroundActivity("/wt/a", "files", ["src/a.ts", "src/b.ts"], {
    quietMs: 30,
    onReady: () => {
      readyFired += 1;
    },
  });
  assert.equal(getBackgroundActivitySnapshot()["/wt/a"]?.state, "editing");
  assert.equal(getBackgroundActivitySnapshot()["/wt/a"]?.files, 2);
  assert.equal(getBackgroundActivitySnapshot()["/wt/a"]?.gitChanged, false);

  // Another touch resets the quiet timer and adds gitChanged
  noteBackgroundActivity("/wt/a", "git", null, {
    quietMs: 30,
    onReady: () => {
      readyFired += 1;
    },
  });
  assert.equal(getBackgroundActivitySnapshot()["/wt/a"]?.gitChanged, true);

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(readyFired, 1);
  assert.equal(getBackgroundActivitySnapshot()["/wt/a"]?.state, "ready");

  clearBackgroundActivity("/wt/a");
  assert.equal(getBackgroundActivitySnapshot()["/wt/a"], undefined);
  resetBackgroundActivity();
});
