"use client";

import { CodeView } from "@pierre/diffs/react";

import { FluidLinks } from "../fluid-links";
import type { Props } from "./types";
import { useService } from "./use-service";

/** Width of the gutter between the columns, where the lines run. */
const GUTTER = 56;

// no scroll anchoring: the browser would nudge a column as its rows are redrawn, and the other would follow
const COLUMN =
  "min-h-0 min-w-0 flex-1 overflow-auto bg-code-bg outline-none [overflow-anchor:none] focus-visible:outline-none";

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
    items,
    options,
    renderAnnotation,
    setContainer,
    left,
    right,
    setLeft,
    setRight,
    rulers,
    blocks,
    at,
    only,
  } = useService(props);
  if (only)
    return (
      <CodeView
        ref={handles[only]}
        containerRef={setContainer}
        className={COLUMN}
        items={items[only]}
        options={options[only]}
        renderAnnotation={only === "new" ? renderAnnotation : undefined}
      />
    );
  return (
    <div ref={setContainer} className="relative flex min-h-0 flex-1">
      <CodeView ref={handles.old} containerRef={setLeft} className={COLUMN} items={items.old} options={options.old} />
      <div
        aria-hidden
        className="shrink-0 border-x border-border/70 bg-muted/45 dark:bg-canvas/50"
        style={{ width: GUTTER }}
      />
      <CodeView
        ref={handles.new}
        containerRef={setRight}
        className={COLUMN}
        items={items.new}
        options={options.new}
        renderAnnotation={renderAnnotation}
      />
      <FluidLinks left={left} right={right} rulers={rulers} blocks={blocks} gutter={GUTTER} at={at} />
    </div>
  );
}
