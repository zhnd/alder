"use client";

import { Panels } from "@/modules/workbench/components/panels";

import { CompareView, FileHistoryView, GitPane, GraphView } from "./components";
import { useService } from "./use-service";

/** Route `/git`: repository and file history beside the commit graph, compare, or inline file-history diff. */
export function Git() {
  const { worktree, main, path, showFileHistory } = useService();
  return (
    <Panels
      side={<GitPane />}
      main={
        showFileHistory && worktree && path ? (
          <FileHistoryView worktree={worktree} path={path} />
        ) : main === "compare" ? (
          <CompareView />
        ) : (
          <GraphView key={worktree} />
        )
      }
      mainLabel="Git"
    />
  );
}
