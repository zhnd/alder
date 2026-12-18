import { EDITORS, type EditorId } from "@/lib/editor-links";
import { type AutoSave, usePreferences } from "@/lib/state/preferences";
import { TERMINALS, type TerminalId } from "@/lib/terminal-links";

import { AUTO_SAVE, TAB_SIZES } from "../../constants";
import type { SettingFieldGroup } from "../setting-field";

const EDITOR_OPTIONS = [
  ...Object.entries(EDITORS).map(([value, e]) => ({ value, label: e.label })),
  { value: "none", label: "不显示" },
];

const TERMINAL_OPTIONS = [
  ...Object.entries(TERMINALS).map(([value, t]) => ({ value, label: t.label })),
  { value: "none", label: "不显示" },
];

export function useService() {
  const wrap = usePreferences((s) => s.wrap);
  const blame = usePreferences((s) => s.blame);
  const stickyLines = usePreferences((s) => s.stickyLines);
  const tabSize = usePreferences((s) => s.tabSize);
  const editor = usePreferences((s) => s.editor);
  const terminal = usePreferences((s) => s.terminal);
  const autoSave = usePreferences((s) => s.autoSave);
  const set = usePreferences((s) => s.set);

  const groups: readonly SettingFieldGroup[] = [
    {
      title: "显示与编辑",
      items: [
        {
          id: "setting-wrap",
          kind: "switch",
          label: "自动换行",
          description: "长行在代码和差异视图里折行显示，不横向滚动",
          checked: wrap,
          onChange: (v) => set("wrap", v),
        },
        {
          id: "setting-blame",
          kind: "switch",
          label: "逐行追溯",
          description: "在文件左侧显示每行最后由哪个提交修改",
          checked: blame,
          onChange: (v) => set("blame", v),
        },
        {
          id: "setting-sticky-lines",
          kind: "switch",
          label: "作用域吸顶（Sticky Lines）",
          description: "滚动长代码或 Diff 时，在顶部固定当前所在的函数、类或标题行",
          checked: stickyLines,
          onChange: (v) => set("stickyLines", v),
        },
        {
          id: "tab-size",
          kind: "segmented",
          label: "Tab 宽度",
          description: "一个 Tab 字符占几列，代码、差异和 Markdown 代码块通用",
          value: String(tabSize),
          options: TAB_SIZES,
          onChange: (v) => set("tabSize", Number(v)),
        },
      ],
    },
    {
      title: "保存与外部集成",
      items: [
        {
          id: "auto-save",
          kind: "segmented",
          label: "自动保存",
          description:
            "切走时：焦点离开编辑器或窗口时保存；停止输入后：停止输入 1 秒后保存。编辑期间文件被 agent 改过时不会自动保存，标题栏会提示",
          value: autoSave,
          options: AUTO_SAVE,
          onChange: (v) => set("autoSave", v as AutoSave),
        },
        {
          id: "external-editor",
          kind: "select",
          label: "外部编辑器",
          description: "文件标题栏和右键菜单里「在…中打开」用的编辑器，需要本机已安装",
          value: editor,
          options: EDITOR_OPTIONS,
          triggerClassName: "w-44",
          onChange: (v) => set("editor", v as EditorId),
        },
        {
          id: "external-terminal",
          kind: "select",
          label: "外部终端",
          description: "工作区标签页与文件树右键菜单里「在终端中打开」使用的终端应用",
          value: terminal,
          options: TERMINAL_OPTIONS,
          triggerClassName: "w-44",
          onChange: (v) => set("terminal", v as TerminalId),
        },
      ],
    },
  ];

  return { groups };
}
