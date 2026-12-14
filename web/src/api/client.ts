// Calling the app's Rust commands (Tauri `invoke`), and the errors they reject with.

import { convertFileSrc, invoke } from "@tauri-apps/api/core";

import type { CommandError } from "@/generated/CommandError";
import type { ErrorKind } from "@/generated/ErrorKind";

export class ApiError extends Error {
  constructor(
    public kind: ErrorKind,
    message: string,
    /** What the app says is wrong, when the page acts on it: `project_missing`, `worktree_missing`. */
    public code: string | null = null,
  ) {
    super(message);
  }
}

const isCommandError = (e: unknown): e is CommandError =>
  typeof e === "object" && e !== null && "kind" in e && "message" in e;

/**
 * Run a command. Its arguments keep their Rust names (`old_path`). A command
 * cannot be stopped once sent, so `signal` (from TanStack Query) is not
 * passed on: the answer to a request no one waits for any more is dropped.
 */
export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    if (isCommandError(e)) throw new ApiError(e.kind, e.message, e.code);
    throw new ApiError("internal", e instanceof Error ? e.message : String(e));
  }
}

/**
 * A URL of the app's `alder` scheme, which serves what `<img>` and the PDF
 * viewer load (crates/alder/src/raw.rs): `alder://localhost/<path>`, or
 * `http://alder.localhost/<path>` on Windows.
 */
export const schemeUrl = (path: string, params: Record<string, string | null | undefined>) =>
  `${convertFileSrc(path, "alder")}?${qs(params)}`;

const qs = (params: Record<string, string | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null) s.set(k, v);
  return s.toString();
};
