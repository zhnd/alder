import type { ReactNode } from "react";

export type VirtualListProps<T> = {
  items: T[];
  getKey: (item: T) => string;
  /** Typical row height in px (before it is measured). */
  estimateSize: number;
  renderItem: (item: T) => ReactNode;
  onEndReached?: () => void;
  /** Optional item key to scroll into view when it changes or first loads. */
  scrollToKey?: string | null;
  footer?: ReactNode;
  className?: string;
};
