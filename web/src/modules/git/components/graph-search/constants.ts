export const DATE_PRESETS = [
  { label: "今天", value: "1 day ago" },
  { label: "近 7 天", value: "7 days ago" },
  { label: "近 30 天", value: "30 days ago" },
  { label: "近 90 天", value: "90 days ago" },
] as const;

export const QUERY_TOKENS = [
  { label: "@作者", token: "@", hint: "按提交者筛选" },
  { label: "file:", token: "file:", hint: "按文件或目录路径" },
  { label: "diff:", token: "diff:", hint: "按改动内容字面量 (-S)" },
  { label: "diff~:", token: "diff~:", hint: "按改动内容正则 (-G)" },
  { label: "branch:", token: "branch:", hint: "按分支历史" },
  { label: "#提交号", token: "#", hint: "按 SHA 定位" },
] as const;
