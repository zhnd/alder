import { useEditor } from "@/lib/editor-links";
import { useRemoteFileLink } from "@/modules/git/navigation";
import { useIsGit } from "@/modules/workbench/worktree";

export function useService() {
  return { editor: useEditor(), git: useIsGit(), remote: useRemoteFileLink() };
}
