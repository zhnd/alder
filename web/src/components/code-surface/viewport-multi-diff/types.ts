import type { FileDiffMetadata } from "@pierre/diffs";
import type { ReactNode, RefObject } from "react";

import type { InlineDiffMode } from "../viewport-diff/types";

export type ViewportMultiDiffHandle = {
  scrollToFile: (path: string) => void;
  openSearch: () => void;
};

export type ViewportMultiDiffProps = {
  files: readonly FileDiffMetadata[];
  defaultCollapsed?: boolean;
  header?: ReactNode;
  diffStyle: "split" | "unified";
  wrap: boolean;
  lineHeight: number;
  lineDiffType: InlineDiffMode;
  diffIndicators: "bars" | "classic";
  className?: string;
  handleRef?: RefObject<ViewportMultiDiffHandle | null>;
  scrollerRef?: (el: HTMLDivElement | null) => void;
  /** Optional lazy blob loader to upgrade a partial patch file diff to a full diff on expand. */
  onHydrateFile?: (diff: FileDiffMetadata) => Promise<FileDiffMetadata | null>;
};
