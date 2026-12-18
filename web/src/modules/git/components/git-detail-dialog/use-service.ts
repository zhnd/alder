import { useWorktree } from "@/modules/workbench/worktree";

import { useCloseDetail, useDetailParams } from "../../navigation";

export function useService() {
  const { worktree } = useWorktree();
  const { commit, commitTree, detailPath, revision, compare, compareTo, compareMode, committedOnly } =
    useDetailParams();
  const close = useCloseDetail();
  const open = !!worktree && (!!commit || (!!revision && !!detailPath) || (!!compare && !!detailPath));
  const onOpenChange = (o: boolean) => !o && close();
  return {
    worktree,
    commit,
    commitTree,
    detailPath,
    revision,
    compare,
    compareTo,
    compareMode,
    committedOnly,
    open,
    onOpenChange,
  };
}
