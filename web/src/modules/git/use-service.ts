import { useFileParams } from "@/modules/files/navigation";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { useGitView } from "./git-view-store";

export function useService() {
  const worktree = useOpenWorktree();
  // the switch at the top of the main area picks graph or compare (kept per worktree)
  const main = useGitView(worktree, (s) => s.main);
  const sideTab = useGitView(worktree, (s) => s.sideTab);
  const path = useFileParams().path;
  const showFileHistory = sideTab === "file" && !!path;
  return { worktree, main, path, showFileHistory };
}
