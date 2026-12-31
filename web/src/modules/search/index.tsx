"use client";

import { Editor } from "@/modules/files/components/editor";
import { Panels } from "@/modules/workbench/components/panels";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { SearchPane } from "./components";

/** Route `/search`: content search beside the editor. Keyed by worktree to cancel pending debounces cleanly. */
export function Search() {
  const worktree = useOpenWorktree();
  return <Panels side={<SearchPane key={worktree} />} main={<Editor />} mainLabel="编辑区" />;
}
