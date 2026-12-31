import type { DiffLineAnnotation, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import type { ReactNode, RefObject } from "react";

export type InlineDiffMode = "word" | "char" | "none";

export type DiffSide = "deletions" | "additions";

export type DiffLineSelection = SelectedLineRange;

export type HunkExpansion = {
  /** Number of lines revealed downward from the top of the collapsed gap. */
  down: number;
  /** Number of lines revealed upward from the bottom of the collapsed gap. */
  up: number;
};

export type SeparatorRow = {
  type: "separator";
  key: string;
  gapIndex: number;
  remaining: number;
  /** True when there is a hunk above this gap (can expand downward from it). */
  canExpandDown: boolean;
  /** True when there is a hunk below this gap (can expand upward from it). */
  canExpandUp: boolean;
  /** True when expanding this gap can reveal lines (full diff or lazy hydration available). */
  expandable: boolean;
  /** 1-based inclusive line range covered by this collapsed gap on each side (for auto-expanding on jump). */
  oldRange: readonly [number, number];
  newRange: readonly [number, number];
  hunkContext?: string;
};

export type UnifiedLineRow = {
  type: "unified";
  key: string;
  kind: "context" | "deletion" | "addition";
  oldLine: number | null;
  newLine: number | null;
  oldIdx: number | null;
  newIdx: number | null;
  /** Paired opposite-side index for visible-line inline word/char diffing. */
  pairIdx: number | null;
};

export type SplitCell = {
  kind: "context" | "deletion" | "addition";
  lineNumber: number;
  lineIndex: number;
};

export type SplitLineRow = {
  type: "split";
  key: string;
  left: SplitCell | null;
  right: SplitCell | null;
  /** True when both left (deletion) and right (addition) form a modified line pair. */
  paired: boolean;
};

export type DiffDisplayRow = SeparatorRow | UnifiedLineRow | SplitLineRow;

export type FluidLineRow = {
  type: "line";
  key: string;
  lineNumber: number;
  lineIndex: number;
  kind: "context" | "addition" | "deletion" | "modified";
};

export type FluidDisplayRow = SeparatorRow | FluidLineRow;

export type ViewportDiffHandle = {
  scrollToLine: (lineNumber: number, side?: DiffSide, align?: "start" | "center" | "auto") => void;
  setSelectedLines: (range: DiffLineSelection | null) => void;
  clearSelectedLines: () => void;
  openSearch: () => void;
  expandHunk: (gapIndex: number, direction: "up" | "down" | "all", count?: number) => void;
  collapseAllHunks: () => void;
};

export type ViewportDiffProps = {
  diff: FileDiffMetadata;
  diffStyle: "split" | "unified";
  wrap: boolean;
  lineHeight: number;
  lineDiffType: InlineDiffMode;
  diffIndicators: "bars" | "classic";
  className?: string;
  handleRef?: RefObject<ViewportDiffHandle | null>;
  scrollerRef?: (el: HTMLDivElement | null) => void;
  selectedLines?: DiffLineSelection | null;
  onLineSelected?: (range: DiffLineSelection | null) => void;
  enableGutterUtility?: boolean;
  onGutterUtilityClick?: (range: DiffLineSelection) => void;
  annotations?: DiffLineAnnotation[];
  renderAnnotation?: (annotation: DiffLineAnnotation) => ReactNode;
  onTokenClick?: (
    args: { tokenText: string; lineNumber: number; charOffset: number; side: DiffSide },
    event: MouseEvent,
  ) => void;
  expandedHunks?: Record<number, HunkExpansion>;
  onExpandHunk?: (gapIndex: number, direction: "up" | "down" | "all", count?: number) => void;
  /** Optional notification when any collapsed context gap has been expanded or re-collapsed. */
  onHasExpandedChange?: (expanded: boolean) => void;
  /** Optional lazy loader for partial patch diffs (e.g. CommitView) when user expands a collapsed region. */
  onHydrate?: () => Promise<void>;
  hydrating?: boolean;
};
