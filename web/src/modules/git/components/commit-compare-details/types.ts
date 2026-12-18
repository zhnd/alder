export type Props = {
  worktree: string;
  base: string;
  target: string;
  openPath: string | null;
  onClear: () => void;
  onOpenInCompare: () => void;
  onOpenFile: (path: string) => void;
};
