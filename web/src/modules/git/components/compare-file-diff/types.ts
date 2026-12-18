import type { CompareMode } from "@/api";

export type Props = {
  worktree: string;
  base: string;
  target: string | null;
  mode: CompareMode;
  committedOnly: boolean;
  path: string;
};
