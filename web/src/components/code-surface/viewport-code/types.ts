import type { ReactNode, RefObject } from "react";

export type GutterDiffKind = "add" | "mod" | "del-top" | "del-below";

export type LineSelection = { start: number; end: number };

export type ViewportCodeHandle = {
  scrollToLine: (lineNumber: number, align?: "start" | "center" | "auto") => void;
  setSelectedLines: (range: LineSelection | null) => void;
  clearSelectedLines: () => void;
  openSearch: () => void;
};

export type ViewportCodeProps = {
  code: string;
  path: string;
  wrap: boolean;
  lineHeight: number;
  className?: string;
  handleRef?: RefObject<ViewportCodeHandle | null>;
  scrollerRef?: (el: HTMLDivElement | null) => void;
  /** Optional 1-based line → Git gutter bar kind. */
  gutterDiff?: ReadonlyMap<number, GutterDiffKind>;
  /** Called when the user clicks a Git gutter change bar (WebStorm micro-diff popup). */
  onGutterDiffClick?: (lineNumber: number, anchorTop: number) => void;
  /** Controlled or initial line selection (1-based inclusive). */
  selectedLines?: LineSelection | null;
  onLineSelected?: (range: LineSelection | null) => void;
  onLineEnter?: (info: { lineNumber: number; lineElement: HTMLElement }) => void;
  onLineLeave?: () => void;
  onTokenClick?: (info: { tokenText: string; lineNumber: number; charOffset: number }, event: MouseEvent) => void;
  /** Called on a plain click inside code content (no modifiers, collapsed selection) to activate lazy editing at the clicked line and UTF-16 column. */
  onCodeClick?: (lineNumber: number, character: number) => void;
  enableGutterUtility?: boolean;
  onGutterUtilityClick?: (range: LineSelection) => void;
  /** 1-based line numbers that have inline annotations (comment threads). */
  annotatedLines?: ReadonlySet<number>;
  renderAnnotation?: (lineNumber: number) => ReactNode;
};
