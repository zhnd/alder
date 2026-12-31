import { useDeferredValue, useState } from "react";

import { useOpenWorktree } from "@/modules/workbench/worktree";

import { useGitActions, useShowInGraph } from "../../navigation";
import { REPO_SECTIONS, useRepoSection } from "../../use-repo-section";
import type { RepoActions } from "./types";

export function useService() {
  const worktree = useOpenWorktree();
  const actions: RepoActions = { ...useGitActions(), showInGraph: useShowInGraph() };
  const { section } = useRepoSection();
  const filtered = REPO_SECTIONS.find((s) => s.value === section)?.filter ?? false;
  const [filterText, setFilterText] = useState("");
  const scopeKey = `${worktree}\0${section}`;
  const [filterFor, setFilterFor] = useState(scopeKey);
  if (filterFor !== scopeKey) {
    setFilterFor(scopeKey);
    if (filterText) setFilterText("");
  }
  const q = useDeferredValue(filterText.trim());
  return { worktree, actions, section, filtered, filterText, setFilterText, q: filtered ? q : "" };
}
