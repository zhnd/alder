import type { RefObject } from "react";

export type LineBlameTarget = {
  lineNumber: number;
  lineElement: HTMLElement;
};

export type LineBlameHandle = {
  enter: (target: LineBlameTarget) => void;
  leave: () => void;
};

export type Props = {
  handleRef: RefObject<LineBlameHandle | null>;
  worktree: string;
  path: string;
  scroller: HTMLElement | null;
  host: HTMLElement | null;
  wrap: boolean;
  editActive: boolean;
};

export type BlameCharRect = {
  right: number;
  top: number;
  height: number;
};

export type BlameOverlayLayoutInput = {
  host: { left: number; top: number };
  viewport: { left: number; top: number; width: number; height: number };
  line: { left: number; top: number; paddingLeft: number };
  lastChar: BlameCharRect | null;
  lineHeight: number;
  gap: number;
  rightPadding: number;
  minWidth: number;
  minLeftPadding: number;
};

export type BlameOverlayLayout = {
  left: number;
  top: number;
  maxWidth: number;
};

export type BlameTooltipCommit = {
  sha: string;
  shortSha: string;
  author: string;
  summary: string;
  absTime: string;
  /** File path at this commit (handles renames when opening the commit file diff). */
  targetPath: string;
};

export type BlameLineInfo = {
  text: string;
  commit: BlameTooltipCommit | null;
};

export type ActiveBlameOverlay = BlameLineInfo &
  BlameOverlayLayout & {
    lineNumber: number;
    lineHeight: number;
  };
