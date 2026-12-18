"use client";

import { cn } from "@/lib/utils";

import type { VirtualListProps } from "./types";
import { useService } from "./use-service";

export type { VirtualListProps } from "./types";

/**
 * A scrolling list that renders only the visible items, for rows whose
 * height varies (each is measured once shown). `onEndReached` fires near the
 * bottom, for lists loaded page by page.
 */
export function VirtualList<T>({
  items,
  getKey,
  estimateSize,
  renderItem,
  onEndReached,
  scrollToKey,
  footer,
  className,
}: VirtualListProps<T>) {
  const { scroller, totalSize, measureElement, visible } = useService({
    items,
    getKey,
    estimateSize,
    onEndReached,
    scrollToKey,
  });

  return (
    <div ref={scroller} className={cn("min-h-0 flex-1 overflow-y-auto", className)}>
      <ul className="relative" style={{ height: totalSize }}>
        {visible.map((v) => (
          <li
            key={v.key}
            data-index={v.index}
            ref={measureElement}
            className="absolute inset-x-0 top-0"
            style={{ transform: `translateY(${v.start}px)` }}
          >
            {renderItem(items[v.index])}
          </li>
        ))}
      </ul>
      {footer}
    </div>
  );
}
