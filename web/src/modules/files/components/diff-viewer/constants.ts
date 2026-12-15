import { Columns2, Rows2, Spline } from "lucide-react";

/** The diff layouts offered in Settings and the viewer overflow menu. */
export const DIFF_LAYOUTS = [
  { value: "split", label: "左右对比", icon: Columns2 },
  { value: "fluid", label: "流式", icon: Spline },
  { value: "unified", label: "上下合并", icon: Rows2 },
] as const;
