import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { api, keys } from "@/api";

import { sharedStorage } from "@/lib/state/storage";

type ProjectsStore = {
  /** Canonical paths of the user's projects, in order. */
  paths: string[];
  /** Add a project at the end (no-op when it is already there). */
  add: (path: string) => void;
  remove: (path: string) => void;
};

const shared = sharedStorage("projects");

/**
 * The user's projects, saved with the app's other state and shared by every
 * window. Every command names the project or worktree path it is about, and
 * the app checks it.
 */
export const useProjects = create<ProjectsStore>()(
  persist(
    (set, get) => ({
      paths: [],
      // every `set` is a storage write: only call it when the list changed
      add: (path) => {
        if (!get().paths.includes(path)) set({ paths: [...get().paths, path] });
      },
      remove: (path) => {
        if (get().paths.includes(path)) set({ paths: get().paths.filter((p) => p !== path) });
      },
    }),
    { name: "projects", version: 1, storage: shared.storage },
  ),
);

shared.listen(useProjects);

/** A saved project as the app found it: `error` says why it could not (folder gone, git refused it). */
export type ProjectEntry = {
  /** Short id of the path, the `project` location parameter. */
  id: string;
  path: string;
  name: string;
  /** A git repository; false for a plain folder, which has its files only (no changes, history or worktrees). */
  git: boolean;
  error: string | null;
};

/**
 * Short stable id of a project path: FNV-1a over its bytes, lower 48 bits
 * in hex. Saved pages name projects by it, so it must not change.
 */
export function projectId(path: string): string {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(path)) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return (h & 0xffffffffffffn).toString(16).padStart(12, "0");
}

const baseName = (path: string) =>
  path
    .split("/")
    .filter(Boolean)
    .pop()
    ?.replace(/\.git$/, "") ?? path;

/**
 * Check every saved project. A project the app refuses stays in the list
 * with its error, for the UI to show.
 */
async function checkProjects(paths: string[]): Promise<ProjectEntry[]> {
  return Promise.all(
    paths.map(async (path) => {
      const entry = { id: projectId(path), path, name: baseName(path), git: true };
      try {
        const project = await api.project(path);
        return { ...entry, name: project.name, git: project.git, error: null };
      } catch (e) {
        return { ...entry, error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
}

/** The saved projects, checked. */
export function useProjectList() {
  const paths = useProjects((s) => s.paths);
  return useQuery({ queryKey: [...keys.projects, paths], queryFn: () => checkProjects(paths) });
}

/** A project of the list by id, or undefined. */
export function useProjectEntry(id: string | null): ProjectEntry | undefined {
  const list = useProjectList().data;
  return id ? list?.find((p) => p.id === id) : undefined;
}
