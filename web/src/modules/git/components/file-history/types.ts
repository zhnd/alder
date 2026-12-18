export type Props = {
  worktree: string;
  path: string;
  range: { start: number; end: number } | null;
  onClearRange?: () => void;
  selected: string | null;
  onOpen: (sha: string, path: string) => void;
  onOpenRevision: (sha: string, path: string) => void;
  /** Hide the built-in title row when hosted inside a sidebar with its own header. */
  hideHeader?: boolean;
};
