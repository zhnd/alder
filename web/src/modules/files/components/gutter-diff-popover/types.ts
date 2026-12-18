export type GutterDiffPopupState = {
  blockIndex: number;
  anchorTop: number;
};

export type Props = {
  worktree: string;
  path: string;
  oldPath: string | null;
  blocks: readonly [number, number, number, number][];
  state: GutterDiffPopupState;
  host: HTMLElement | null;
  onStep: (nextIndex: number) => void;
  onOpenFullDiff: () => void;
  onClose: () => void;
};
