import { Columns2, Rows2, Spline } from "lucide-react";

/** The diff layouts offered in Settings and the viewer overflow menu. */
export const DIFF_LAYOUTS = [
  { value: "split", label: "左右对比", icon: Columns2 },
  { value: "fluid", label: "流式", icon: Spline },
  { value: "unified", label: "上下合并", icon: Rows2 },
] as const;

/** Inline diff granularity choices exposed in the viewer overflow menu. */
export const DIFF_INLINE_MODES = [
  { value: "word", label: "按词高亮" },
  { value: "char", label: "按字符高亮" },
  { value: "none", label: "关闭行内差异" },
] as const;
