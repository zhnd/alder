import { useMemo, useState } from "react";

import { useOpenWorktree } from "@/modules/workbench/worktree";

import {
  type DefinitionPickerMode,
  useDefinitionStore,
  useFindReferences,
  useGoToDefinition,
  useOpenGlobalReferences,
} from "../../definition";
import { useOpenFile } from "../../navigation";
import { groupReferences, importHitCount } from "./libs";

export function useService() {
  const worktree = useOpenWorktree();
  const mode = useDefinitionStore((s) => s.mode);
  const name = useDefinitionStore((s) => s.name);
  const origin = useDefinitionStore((s) => s.origin);
  const candidates = useDefinitionStore((s) => s.candidates);
  const references = useDefinitionStore((s) => s.references);
  const close = useDefinitionStore((s) => s.close);
  const openFile = useOpenFile();
  const goToDefinition = useGoToDefinition(worktree);
  const findReferences = useFindReferences(worktree);
  const openGlobalReferences = useOpenGlobalReferences(worktree);

  const [hideImports, setHideImports] = useState(false);

  const refHits = references?.hits ?? [];
  const importCount = useMemo(() => importHitCount(refHits), [refHits]);
  const refGroups = useMemo(() => groupReferences(refHits, hideImports), [refHits, hideImports]);
  const visibleRefCount = useMemo(() => refGroups.reduce((sum, g) => sum + g.hits.length, 0), [refGroups]);

  const onOpen = (path: string, line: number) => {
    close();
    openFile(path, line);
  };

  const onSwitchMode = (next: DefinitionPickerMode) => {
    if (next === mode || !origin) return;
    if (next === "references") {
      void findReferences(origin);
    } else {
      void goToDefinition(origin);
    }
  };

  const onOpenGlobalSearch = () => {
    if (name) openGlobalReferences(name);
  };

  const toggleHideImports = () => setHideImports((v) => !v);

  return {
    mode,
    name,
    canSwitchMode: origin !== null,
    candidates,
    references,
    refGroups,
    importCount,
    visibleRefCount,
    hideImports,
    toggleHideImports,
    close,
    onOpen,
    onSwitchMode,
    onOpenGlobalSearch,
  };
}
