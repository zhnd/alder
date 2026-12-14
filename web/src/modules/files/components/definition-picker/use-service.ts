import { useOpenWorktree } from "@/modules/workbench/worktree";

import { useDefinitionStore, useFindReferences } from "../../definition";
import { useOpenFile } from "../../navigation";

export function useService() {
  const worktree = useOpenWorktree();
  const name = useDefinitionStore((s) => s.name);
  const candidates = useDefinitionStore((s) => s.candidates);
  const close = useDefinitionStore((s) => s.close);
  const openFile = useOpenFile();
  const findReferences = useFindReferences(worktree);
  const onOpen = (path: string, line: number) => {
    close();
    openFile(path, line);
  };
  const onFindReferences = () => {
    if (name) findReferences(name);
  };
  return { name, candidates, close, onOpen, onFindReferences };
}
