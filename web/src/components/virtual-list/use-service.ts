import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef } from "react";

import type { VirtualListProps } from "./types";

export function useService<T>({
  items,
  getKey,
  estimateSize,
  onEndReached,
  scrollToKey,
}: Pick<VirtualListProps<T>, "items" | "getKey" | "estimateSize" | "onEndReached" | "scrollToKey">) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => estimateSize,
    getItemKey: (i) => getKey(items[i]),
    overscan: 8,
  });
  const visible = virtual.getVirtualItems();
  const last = visible.at(-1)?.index ?? 0;
  useEffect(() => {
    if (onEndReached && items.length > 0 && last >= items.length - 8) onEndReached();
  }, [last, items.length, onEndReached]);

  const lastScrolledKey = useRef<string | null>(null);
  useEffect(() => {
    if (!scrollToKey) {
      lastScrolledKey.current = null;
      return;
    }
    if (lastScrolledKey.current === scrollToKey) return;
    const idx = items.findIndex((item) => getKey(item) === scrollToKey);
    if (idx < 0) return;
    const isInitial = lastScrolledKey.current === null;
    lastScrolledKey.current = scrollToKey;
    virtual.scrollToIndex(idx, { align: isInitial ? "center" : "auto" });
  }, [scrollToKey, items, getKey, virtual]);

  return { scroller, totalSize: virtual.getTotalSize(), measureElement: virtual.measureElement, visible };
}
