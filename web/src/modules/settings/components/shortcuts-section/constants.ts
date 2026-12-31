export type ShortcutItem = {
  /** Action description shown on the left. */
  label: string;
  /** macOS key tokens (`⌘`, `⌥`, `⌃`, `⇧` are mapped automatically on Windows/Linux). */
  keys: readonly string[];
  /** Optional explicit Windows/Linux override when modifier mapping isn't 1:1. */
  winKeys?: readonly string[];
  /** Optional secondary shortcut alternative. */
  alt?: readonly string[];
  /** Optional explicit Windows/Linux override for `alt`. */
  winAlt?: readonly string[];
};

export type ShortcutGroup = {
  title: string;
  items: readonly ShortcutItem[];
};

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: "导航与查找",
    items: [
      { label: "快速打开文件、目录或提交（/ 浏览目录 · # 搜提交 · Tab 进入 · ⌘↵ 定位）", keys: ["⌘", "P"] },
      { label: "打开命令面板", keys: ["⌘", "⇧", "P"] },
      { label: "转到当前文件中的符号（@: 按类型分组）", keys: ["⌘", "⇧", "O"] },
      { label: "全局内容搜索", keys: ["⌘", "⇧", "F"] },
      { label: "下一个 / 上一个搜索或引用命中", keys: ["F4"], alt: ["⇧", "F4"] },
      { label: "在当前文件、Diff 或 Markdown 预览中查找", keys: ["⌘", "F"] },
      {
        label: "查找下一个 / 上一个匹配项（支持 ⌘E 填入选中文本）",
        keys: ["⌘", "G"],
        alt: ["⌘", "⇧", "G"],
      },
      {
        label: "切换查找选项（大小写 / 全字 / 正则 / 选中行）",
        keys: ["⌥", "⌘", "C/W/R/L"],
        winKeys: ["Alt", "C/W/R/L"],
      },
      { label: "跳到指定行", keys: ["⌃", "G"] },
      { label: "跳到定义 / 查找所有引用", keys: ["⌘", "点击"], alt: ["⌥", "点击"] },
      { label: "跳转历史后退 / 前进", keys: ["⌃", "-"], alt: ["⌃", "⇧", "-"] },
    ],
  },
  {
    title: "改动审阅",
    items: [
      { label: "标为已阅并跳到下一个未阅文件", keys: ["R"] },
      { label: "上一个 / 下一个改动文件", keys: ["["], alt: ["⌥", "↑/↓"] },
      { label: "上一处 / 下一处改动块", keys: ["P"], alt: ["N"] },
      { label: "在代码或 Diff 视图中步进改动块", keys: ["F7"], alt: ["⇧", "F7"] },
      { label: "切换差异布局（左右 / 流式 / 上下）", keys: ["M"] },
      { label: "切换「只看审阅后的修改 / 全部改动」", keys: ["V"] },
      { label: "评论框中提交 / 插入修改建议块", keys: ["⌘", "↵"], alt: ["⌘", "G"] },
      { label: "暂停或继续实时更新", keys: ["⌘", "⇧", "L"] },
    ],
  },
  {
    title: "窗口、标签与视图",
    items: [
      { label: "切换视图（文件 / 改动 / 搜索 / Git）", keys: ["⌘", "1–4"] },
      {
        label: "直接打开文件 / 改动 / Git 视图",
        keys: ["⌘", "⇧", "E"],
        alt: ["⌃", "⇧", "G"],
      },
      {
        label: "快速切换项目 / 工作区",
        keys: ["⌃", "⌘", "P"],
        winKeys: ["Ctrl", "Alt", "P"],
        alt: ["⌃", "⌘", "W"],
        winAlt: ["Ctrl", "Alt", "W"],
      },
      { label: "显示或隐藏侧栏", keys: ["⌘", "B"] },
      {
        label: "切换标签页",
        keys: ["⌃", "Tab"],
        alt: ["⌘", "⌥", "←/→"],
        winAlt: ["Ctrl", "⇧", "Tab"],
      },
      { label: "智能关闭弹窗 / 引用面板 / 标签页", keys: ["⌘", "W"] },
      { label: "重新打开已关闭的标签页", keys: ["⌘", "⇧", "T"] },
      { label: "移至废纸篓（文件树选中项）", keys: ["⌘", "⌫"], winKeys: ["Delete"] },
      { label: "切换自动换行 / 逐行追溯", keys: ["⌥", "Z"], alt: ["⌥", "B"] },
      { label: "保存文件 / 打开项目 / 设置", keys: ["⌘", "S"], alt: ["⌘", "O"] },
      { label: "打开设置 / 调整界面缩放", keys: ["⌘", ","], alt: ["⌘", "+/−/0"] },
    ],
  },
  {
    title: "提交历史（Git 视图）",
    items: [
      { label: "选择上一条 / 下一条提交", keys: ["↑"], alt: ["↓"] },
      { label: "跳到父提交 / 子提交", keys: ["←"], alt: ["→"] },
      { label: "选中两个提交直接对比", keys: ["⌘", "点击"], alt: ["⇧", "点击"] },
      { label: "打开选中提交的完整 diff", keys: ["↵"] },
    ],
  },
];

const WIN_KEY: Record<string, string> = {
  "⌘": "Ctrl",
  "⌃": "Ctrl",
  "⌥": "Alt",
  "⇧": "Shift",
};

/** Translate macOS modifier symbols for Windows/Linux displays. */
export function displayKey(token: string, mac: boolean): string {
  return mac ? token : (WIN_KEY[token] ?? token);
}
