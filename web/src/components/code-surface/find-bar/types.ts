import type { FindOptions, OverviewMarker, OverviewTick } from "./libs";

export type FindBarProps = {
  open: boolean;
  options: FindOptions;
  matchCount: number;
  activeIndex: number;
  invalidRegex: boolean;
  regexError?: string | null;
  truncated: boolean;
  /** Whether the viewer currently has a multi-line (or line) selection available for scoped find. */
  hasSelection?: boolean;
  /** Whether search is currently scoped to the selected lines (`⌥⌘L`). */
  inSelection?: boolean;
  onToggleInSelection?: () => void;
  /** Search history (MRU, newest first) for `↑`/`↓` navigation inside the input. */
  history?: readonly string[];
  onCommitHistory?: (query: string) => void;
  onChange: (next: FindOptions) => void;
  onStep: (delta: 1 | -1) => void;
  onClose: () => void;
  focusSeq: number;
};

export type FindOverviewRulerProps = {
  ticks: readonly OverviewTick[];
  onJump: (matchIndex: number) => void;
  /** Optional permanent change/comment markers (WebStorm / VS Code overview ruler). */
  markers?: readonly OverviewMarker[];
  onJumpRow?: (rowIndex: number) => void;
};
