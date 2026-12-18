import type { ReactNode } from "react";

import type { RepoActions } from "../repo-pane/types";

export type Props = {
  worktree: string;
  q: string;
  filter?: ReactNode;
  actions: RepoActions;
};
