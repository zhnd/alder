"use client";

import { ViewportFluidColumn } from "@/components/code-surface/viewport-fluid-column";

import { FluidLinks } from "../fluid-links";
import type { Props } from "./types";
import { useService } from "./use-service";

/** Width of the gutter between the columns, where the lines run. */
const GUTTER = 56;

/**
 * A diff as Kaleidoscope's Fluid view draws it: the old file on the left and
 * the new one on the right, each as it is (no padding to line them up),
 * scrolled together, with lines across the gutter joining each change's two
 * sides. Changed lines are tinted by kind: added, deleted, changed. A file
 * added or deleted has one side only, shown alone.
 */
export function FluidDiff(props: Props) {
  const {
    handles,
    diff,
    path,
    oldName,
    blocks,
    expandedHunks,
    onExpandHunk,
    wrap,
    lineHeight,
    indicators,
    newAnnotations,
    hasComments,
    onGutterUtilityClick,
    renderAnnotation,
    onTokenClick,
    setContainer,
    left,
    right,
    setLeft,
    setRight,
    rulers,
    at,
    only,
  } = useService(props);

  if (only) {
    return (
      <ViewportFluidColumn
        handleRef={handles[only]}
        scrollerRef={setContainer}
        diff={diff}
        side={only}
        path={only === "old" ? oldName : path}
        blocks={blocks}
        expandedHunks={expandedHunks}
        onExpandHunk={onExpandHunk}
        wrap={wrap}
        lineHeight={lineHeight}
        diffIndicators={indicators}
        enableGutterUtility={only === "new" && hasComments}
        onGutterUtilityClick={only === "new" ? onGutterUtilityClick : undefined}
        annotations={only === "new" ? newAnnotations : undefined}
        renderAnnotation={only === "new" ? renderAnnotation : undefined}
        onTokenClick={only === "new" ? onTokenClick : undefined}
      />
    );
  }

  return (
    <div ref={setContainer} className="relative flex min-h-0 flex-1">
      <ViewportFluidColumn
        handleRef={handles.old}
        scrollerRef={setLeft}
        diff={diff}
        side="old"
        path={oldName}
        blocks={blocks}
        expandedHunks={expandedHunks}
        onExpandHunk={onExpandHunk}
        wrap={wrap}
        lineHeight={lineHeight}
        diffIndicators={indicators}
      />
      <div
        aria-hidden
        className="shrink-0 border-x border-border/70 bg-muted/45 dark:bg-canvas/50"
        style={{ width: GUTTER }}
      />
      <ViewportFluidColumn
        handleRef={handles.new}
        scrollerRef={setRight}
        diff={diff}
        side="new"
        path={path}
        blocks={blocks}
        expandedHunks={expandedHunks}
        onExpandHunk={onExpandHunk}
        wrap={wrap}
        lineHeight={lineHeight}
        diffIndicators={indicators}
        enableGutterUtility={hasComments}
        onGutterUtilityClick={onGutterUtilityClick}
        annotations={newAnnotations}
        renderAnnotation={renderAnnotation}
        onTokenClick={onTokenClick}
      />
      <FluidLinks left={left} right={right} rulers={rulers} blocks={blocks} gutter={GUTTER} at={at} />
    </div>
  );
}
