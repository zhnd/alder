import { computeOverviewMarkers, type OverviewMarker, type OverviewMarkerKind } from "../find-bar/libs";
import type { GutterDiffKind, LineSelection } from "./types";

const TEXT_NODE = 3;

export type DomNodeLike = {
  readonly nodeType: number;
  readonly data?: string;
  readonly textContent?: string | null;
  readonly childNodes: ArrayLike<DomNodeLike>;
};

export type TextRectLike = {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
};

type CaretPositionLike = { readonly offsetNode: Node | null; readonly offset: number };
type DocumentWithCaret = Document & {
  caretPositionFromPoint?: (x: number, y: number) => CaretPositionLike | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

function nodeTextLength(node: DomNodeLike): number {
  if (node.nodeType === TEXT_NODE) return (node.data ?? node.textContent ?? "").length;
  return (node.textContent ?? "").length;
}

/**
 * Convert a DOM boundary `(container, offset)` inside `root` into a 0-based UTF-16
 * character offset from the start of `root`'s text content, or `null` if `container`
 * is not inside `root`.
 */
export function domBoundaryToCharOffset(root: DomNodeLike, container: DomNodeLike, offset: number): number | null {
  let chars = 0;
  const walk = (node: DomNodeLike): number | null => {
    if (node === container) {
      if (node.nodeType === TEXT_NODE) {
        const len = (node.data ?? node.textContent ?? "").length;
        return chars + Math.max(0, Math.min(offset, len));
      }
      const limit = Math.max(0, Math.min(offset, node.childNodes.length));
      for (let i = 0; i < limit; i++) {
        chars += nodeTextLength(node.childNodes[i]);
      }
      return chars;
    }
    if (node.nodeType === TEXT_NODE) {
      chars += (node.data ?? node.textContent ?? "").length;
      return null;
    }
    for (let i = 0; i < node.childNodes.length; i++) {
      const hit = walk(node.childNodes[i]);
      if (hit !== null) return hit;
    }
    return null;
  };
  return walk(root);
}

/**
 * Determine whether a pointer click `(clientX, clientY)` landed to the right of the
 * final visual text line of a `[data-line]` element (e.g. empty trailing space on a short line).
 */
export function isPointPastLineTextEnd(rects: ArrayLike<TextRectLike>, clientX: number, clientY: number): boolean {
  let lastRowTop = -Infinity;
  let lastRowBottom = -Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (r.height <= 0 && r.width <= 0) continue;
    if (r.top > lastRowTop) {
      lastRowTop = r.top;
      lastRowBottom = r.bottom;
    } else if (r.bottom > lastRowBottom && r.top >= lastRowTop - 2) {
      lastRowBottom = r.bottom;
    }
  }
  if (!Number.isFinite(lastRowTop)) return false;

  // Find the rightmost edge across all inline fragments belonging to the last visual row.
  let lastRowRight = -Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (r.height <= 0 && r.width <= 0) continue;
    if (r.bottom > lastRowTop + 1 && r.top <= lastRowBottom + 1 && r.right > lastRowRight) {
      lastRowRight = r.right;
    }
  }
  if (!Number.isFinite(lastRowRight)) return false;

  // On a single-row line, any click past `lastRowRight` is past the end of the line.
  // On a wrapped line, require `clientY` to be on (or below) the last visual row so clicks
  // past an earlier wrapped row do not jump all the way to the logical line end.
  return clientY >= lastRowTop - 2 && clientX >= lastRowRight;
}

function caretBoundaryAtPoint(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
  const d = doc as DocumentWithCaret;
  if (typeof d.caretPositionFromPoint === "function") {
    const pos = d.caretPositionFromPoint(x, y);
    if (pos?.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
  }
  if (typeof d.caretRangeFromPoint === "function") {
    const range = d.caretRangeFromPoint(x, y);
    if (range) return { node: range.startContainer, offset: range.startOffset };
  }
  return null;
}

function isPastRenderedText(lineEl: HTMLElement, clientX: number, clientY: number): boolean {
  const range = lineEl.ownerDocument.createRange();
  range.selectNodeContents(lineEl);
  return isPointPastLineTextEnd(range.getClientRects(), clientX, clientY);
}

/**
 * Resolve the 0-based UTF-16 character offset clicked inside a `ViewportCode` `[data-line]`
 * element so lazily mounting `EditableCodeView` places the caret where the user clicked
 * instead of jumping to column 0.
 */
export function resolveClickedCharacterOffset(
  lineEl: HTMLElement,
  lineTextLength: number,
  clientX: number,
  clientY: number,
  selection: Selection | null,
): number {
  if (lineTextLength <= 0) return 0;
  const clamp = (n: number) => Math.max(0, Math.min(lineTextLength, n));
  const hasPoint = clientX !== 0 || clientY !== 0;

  if (hasPoint) {
    const hit = caretBoundaryAtPoint(lineEl.ownerDocument, clientX, clientY);
    if (hit && lineEl.contains(hit.node)) {
      const offset = domBoundaryToCharOffset(lineEl, hit.node, hit.offset);
      if (offset !== null) {
        // WebKit can report `(lineEl, 0)` when clicking in trailing whitespace past the text.
        if (offset === 0 && hit.node === lineEl && hit.offset === 0 && isPastRenderedText(lineEl, clientX, clientY)) {
          return lineTextLength;
        }
        return clamp(offset);
      }
    }
  }

  if (selection?.isCollapsed && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    if (lineEl.contains(range.startContainer)) {
      const offset = domBoundaryToCharOffset(lineEl, range.startContainer, range.startOffset);
      if (offset !== null) {
        if (
          offset === 0 &&
          range.startContainer === lineEl &&
          range.startOffset === 0 &&
          hasPoint &&
          isPastRenderedText(lineEl, clientX, clientY)
        ) {
          return lineTextLength;
        }
        return clamp(offset);
      }
    }
  }

  if (hasPoint && isPastRenderedText(lineEl, clientX, clientY)) {
    return lineTextLength;
  }
  return 0;
}

/** Exact CSS width for the line-number gutter, shared by `ViewportCode` and `EditableCodeView` so entering edit mode never shifts horizontally. */
export function computeGutterWidth(digits: number, enableGutterUtility: boolean): string {
  // pl-2 (8px) + optional comment button (16px + 4px margin) + digits + pr-3 (12px)
  return `calc(${digits}ch + ${enableGutterUtility ? "40px" : "20px"})`;
}

/** Compute gutter digit width and stable horizontal `minWidth` for `ViewportCode`. */
export function computeCodeMetrics(
  lineCount: number,
  maxLineLength: number,
  wrap: boolean,
): { digits: number; contentMinWidth: string } {
  const digits = Math.max(3, String(Math.max(1, lineCount)).length);
  const contentMinWidth = wrap ? "100%" : `max(100%, ${maxLineLength + digits + 10}ch)`;
  return { digits, contentMinWidth };
}

/** Compute next single or Shift-extended line selection in `ViewportCode`. */
export function computeNextCodeSelection(
  lineNumber: number,
  shiftKey: boolean,
  anchorLine: number | null,
): LineSelection {
  if (shiftKey && anchorLine !== null) {
    return { start: Math.min(anchorLine, lineNumber), end: Math.max(anchorLine, lineNumber) };
  }
  return { start: lineNumber, end: lineNumber };
}

/** Resolve the line range for clicking the gutter `+` comment button (reuses active selection if clicked inside it). */
export function computeCodeCommentRange(lineNumber: number, selection: LineSelection | null): LineSelection {
  if (selection) {
    const lo = Math.min(selection.start, selection.end);
    const hi = Math.max(selection.start, selection.end);
    if (lineNumber >= lo && lineNumber <= hi) {
      return { start: lo, end: hi };
    }
  }
  return { start: lineNumber, end: lineNumber };
}

/** Build bucketed overview ruler markers from source-view git gutter changes and comment lines. */
export function buildCodeOverviewMarkers(
  gutterDiff: ReadonlyMap<number, GutterDiffKind> | undefined,
  annotatedLines: ReadonlySet<number> | undefined,
  lineCount: number,
): OverviewMarker[] {
  if (lineCount <= 0) return [];
  const entries: { rowIndex: number; kind: OverviewMarkerKind }[] = [];
  if (gutterDiff) {
    for (const [line, kind] of gutterDiff) {
      entries.push({
        rowIndex: line - 1,
        kind: kind === "add" ? "addition" : kind === "mod" ? "modified" : "deletion",
      });
    }
  }
  if (annotatedLines) {
    for (const line of annotatedLines) {
      entries.push({ rowIndex: line - 1, kind: "comment" });
    }
  }
  return computeOverviewMarkers(entries, lineCount);
}

/**
 * Resolve the exact 0-based UTF-16 character offset of a Cmd/Alt+clicked `[data-char]`
 * token span. Uses caret hit-testing within `lineEl` when available so unstyled multi-token
 * spans (e.g. `foo.bar`) resolve to the exact clicked identifier, falling back cleanly to
 * the span's `data-char` start for synthetic clicks or out-of-span coordinates.
 */
export function resolveTokenCharOffset(
  tokenEl: HTMLElement,
  lineEl: HTMLElement | null,
  clientX: number,
  clientY: number,
): number {
  const spanStart = Number(tokenEl.dataset.char);
  const safeStart = Number.isFinite(spanStart) ? spanStart : 0;
  if (!lineEl || (clientX === 0 && clientY === 0)) return safeStart;

  const lineLen = lineEl.textContent?.length ?? 0;
  if (lineLen <= 0) return safeStart;

  const resolved = resolveClickedCharacterOffset(lineEl, lineLen, clientX, clientY, window.getSelection());
  const spanEnd = safeStart + (tokenEl.textContent?.length ?? 0);
  if (resolved < safeStart || resolved > spanEnd) return safeStart;
  return resolved;
}
