import type { FindOptions } from "./libs";

export type FindBarProps = {
  open: boolean;
  options: FindOptions;
  matchCount: number;
  activeIndex: number;
  invalidRegex: boolean;
  truncated: boolean;
  onChange: (next: FindOptions) => void;
  onStep: (delta: 1 | -1) => void;
  onClose: () => void;
  focusSeq: number;
};
