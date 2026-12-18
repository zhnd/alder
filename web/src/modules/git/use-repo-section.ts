import { usePreferences } from "@/lib/state/preferences";

/** The repository tab's categories, in menu order; `filter` when the filter box applies. */
export const REPO_SECTIONS = [
  { value: "local", label: "本地分支", filter: true },
  { value: "remote", label: "远程分支", filter: true },
  { value: "tags", label: "标签", filter: true },
  { value: "stashes", label: "Stash", filter: false },
  { value: "reflog", label: "操作日志", filter: true },
  { value: "people", label: "贡献者", filter: false },
] as const;

export type RepoSection = (typeof REPO_SECTIONS)[number]["value"];

/** The category the repository tab shows (a preference, the same in every worktree). */
export function useRepoSection() {
  const stored = usePreferences((s) => s.repoSection);
  const set = usePreferences((s) => s.set);
  const section: RepoSection = REPO_SECTIONS.some((s) => s.value === stored) ? (stored as RepoSection) : "local";
  return { section, setSection: (value: string) => set("repoSection", value) };
}
