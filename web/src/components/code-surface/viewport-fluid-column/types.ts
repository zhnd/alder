import type { DiffLineAnnotation, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import type { ReactNode, RefObject } from "react";

import type { FluidBlockKind } from "../viewport-diff/libs";
import type { HunkExpansion } from "../viewport-diff/types";

export type FluidRuler = {
  lineTop(i: number): number;
  lineTops(positions: ArrayLike<number>): Float64Array;
  lines: number;
};

export type ViewportFluidColumnHandle = {
  scrollToLine: (lineNumber: number, align?: "start" | "center" | "auto") => void;
  setSelectedLines: (range: SelectedLineRange | null) => void;
  openSearch: () => void;
  getRuler: () => FluidRuler | null;
};

export type ViewportFluidColumnProps = {
  diff: FileDiffMetadata;
  side: "old" | "new";
  path: string;
  blocks: readonly { kind: FluidBlockKind; old: { at: number; count: number }; new: { at: number; count: number } }[];
  expandedHunks: Record<number, HunkExpansion>;
  onExpandHunk: (gapIndex: number, direction: "up" | "down" | "all") => void;
  wrap: boolean;
  lineHeight: number;
  diffIndicators: "bars" | "classic";
  className?: string;
  handleRef?: RefObject<ViewportFluidColumnHandle | null>;
  scrollerRef?: (el: HTMLDivElement | null) => void;
  enableGutterUtility?: boolean;
  onGutterUtilityClick?: (range: SelectedLineRange) => void;
  annotations?: DiffLineAnnotation[];
  renderAnnotation?: (annotation: DiffLineAnnotation) => ReactNode;
  onTokenClick?: (args: { tokenText: string; lineNumber: number; charOffset: number }, event: MouseEvent) => void;
};
