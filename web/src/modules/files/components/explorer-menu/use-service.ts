import { useEditor } from "@/lib/editor-links";
import { useTerminal } from "@/lib/terminal-links";
import { useRemoteFileLink } from "@/modules/git/navigation";
import { useIsGit } from "@/modules/workbench/worktree";

export function useService() {
  return { editor: useEditor(), terminal: useTerminal(), git: useIsGit(), remote: useRemoteFileLink() };
}
