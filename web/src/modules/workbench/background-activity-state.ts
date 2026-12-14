export type BackgroundActivityState = "editing" | "ready";

export type BackgroundActivity = {
  state: BackgroundActivityState;
  /** Distinct file paths touched since the user last viewed this worktree (capped at 500). */
  files: number;
  /** True when git metadata (HEAD / index / refs) changed in this worktree. */
  gitChanged: boolean;
  /** Epoch ms of the most recent event. */
  lastAt: number;
};

/** Max concurrent background worktree watches per window to keep OS watch usage bounded. */
export const MAX_BACKGROUND_WATCHES = 8;
/** Quiet period after the last write before an inactive worktree is marked ready to review. */
export const DEFAULT_QUIET_MS = 6_000;
const MAX_TRACKED_PATHS = 500;

type InternalEntry = {
  state: BackgroundActivityState;
  paths: Set<string>;
  gitChanged: boolean;
  lastAt: number;
  timer: ReturnType<typeof setTimeout> | null;
};

const entries = new Map<string, InternalEntry>();
let snapshot: Readonly<Record<string, BackgroundActivity>> = {};
const listeners = new Set<() => void>();

function rebuildSnapshot() {
  const next: Record<string, BackgroundActivity> = {};
  for (const [wt, e] of entries) {
    next[wt] = {
      state: e.state,
      files: e.paths.size,
      gitChanged: e.gitChanged,
      lastAt: e.lastAt,
    };
  }
  snapshot = next;
  for (const l of listeners) l();
}

export function subscribeBackgroundActivity(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getBackgroundActivitySnapshot(): Readonly<Record<string, BackgroundActivity>> {
  return snapshot;
}

/**
 * Record lightweight filesystem / git activity on a background worktree.
 * Starts (or resets) a quiet timer so the tab transitions from `"editing"`
 * to `"ready"` once the agent finishes writing.
 */
export function noteBackgroundActivity(
  worktree: string,
  scope: "files" | "git" | "resync",
  paths: string[] | null,
  opts?: { quietMs?: number; onReady?: (activity: BackgroundActivity) => void },
) {
  const now = Date.now();
  let e = entries.get(worktree);
  if (!e) {
    e = { state: "editing", paths: new Set(), gitChanged: false, lastAt: now, timer: null };
    entries.set(worktree, e);
  }
  e.state = "editing";
  e.lastAt = now;
  if (scope === "git" || scope === "resync") {
    e.gitChanged = true;
  }
  if (paths) {
    for (const p of paths) {
      if (e.paths.size >= MAX_TRACKED_PATHS) break;
      e.paths.add(p);
    }
  }
  if (e.timer) clearTimeout(e.timer);
  const quietMs = opts?.quietMs ?? DEFAULT_QUIET_MS;
  e.timer = setTimeout(() => {
    const cur = entries.get(worktree);
    if (!cur) return;
    cur.timer = null;
    if (cur.state === "editing") {
      cur.state = "ready";
      rebuildSnapshot();
      const info = snapshot[worktree];
      if (info) opts?.onReady?.(info);
    }
  }, quietMs);
  rebuildSnapshot();
}

/** Clear unseen activity indicator when the user switches to or closes a worktree tab. */
export function clearBackgroundActivity(worktree: string) {
  const e = entries.get(worktree);
  if (!e) return;
  if (e.timer) clearTimeout(e.timer);
  entries.delete(worktree);
  rebuildSnapshot();
}

/** Reset all entries (for unit tests). */
export function resetBackgroundActivity() {
  for (const e of entries.values()) {
    if (e.timer) clearTimeout(e.timer);
  }
  entries.clear();
  rebuildSnapshot();
}
