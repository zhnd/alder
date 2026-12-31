import { DIFF_CONTEXTS, type DiffOptions } from "@/lib/diff-options";
import { type Preferences, type PromptFormat, usePreferences } from "@/lib/state/preferences";

import {
  COLOR_OPTIONS,
  DIFF_STYLE_OPTIONS,
  FILE_VIEW_OPTIONS,
  INDICATOR_OPTIONS,
  INLINE_OPTIONS,
  INTENSITY_OPTIONS,
  PROMPT_FORMAT_OPTIONS,
} from "../../constants";
import type { SettingFieldGroup } from "../setting-field";

const CONTEXT_OPTIONS = DIFF_CONTEXTS.map((n) => ({ value: String(n), label: `${n} 行` }));

export function useService() {
  const diffStyle = usePreferences((s) => s.diffStyle);
  const fileView = usePreferences((s) => s.fileView);
  const promptFormat = usePreferences((s) => s.promptFormat);
  const ignoreWhitespace = usePreferences((s) => s.diffIgnoreWhitespace);
  const context = usePreferences((s) => s.diffContext);
  const inline = usePreferences((s) => s.diffInline);
  const indicators = usePreferences((s) => s.diffIndicators);
  const colors = usePreferences((s) => s.diffColors);
  const intensity = usePreferences((s) => s.diffIntensity);
  const set = usePreferences((s) => s.set);

  const groups: readonly SettingFieldGroup[] = [
    {
      title: "显示与对比",
      items: [
        {
          id: "diff-style",
          kind: "segmented",
          label: "差异布局",
          description: "改动前后左右并排、两栏自由滚动加连线（流式），或合并成一栏上下显示",
          value: diffStyle,
          options: DIFF_STYLE_OPTIONS,
          onChange: (v) => set("diffStyle", v as Preferences["diffStyle"]),
        },
        {
          id: "setting-ws",
          kind: "switch",
          label: "忽略空白",
          description: "只有空白不同的行算作没改：缩进、行尾空格、行内多余的空格（同 git diff -w）",
          checked: ignoreWhitespace,
          onChange: (v) => set("diffIgnoreWhitespace", v),
        },
        {
          id: "diff-context",
          kind: "select",
          label: "上下文行数",
          description: "每处改动前后显示几行未改的代码，其余折叠，可点开",
          value: String(context),
          options: CONTEXT_OPTIONS,
          triggerClassName: "w-28",
          onChange: (v) => set("diffContext", Number(v)),
        },
        {
          id: "diff-inline",
          kind: "segmented",
          label: "行内差异",
          description: "改动的行里，标出具体改了哪些词或字符",
          value: inline,
          options: INLINE_OPTIONS,
          onChange: (v) => set("diffInline", v as DiffOptions["diffInline"]),
        },
      ],
    },
    {
      title: "标记与配色",
      items: [
        {
          id: "diff-indicators",
          kind: "segmented",
          label: "改动标记",
          description: "改动的行在行号旁标一条色条，或像 git diff 那样标 + 和 −",
          value: indicators,
          options: INDICATOR_OPTIONS,
          onChange: (v) => set("diffIndicators", v as DiffOptions["diffIndicators"]),
        },
        {
          id: "diff-colors",
          kind: "segmented",
          label: "配色",
          description: "新增和删除的颜色；蓝 / 橙在红绿色弱时也容易分清，文件列表里的改动颜色跟着变",
          value: colors,
          options: COLOR_OPTIONS,
          onChange: (v) => set("diffColors", v as DiffOptions["diffColors"]),
        },
        {
          id: "diff-intensity",
          kind: "segmented",
          label: "底色强度",
          description: "改动的行和改动的词的底色深浅",
          value: intensity,
          options: INTENSITY_OPTIONS,
          onChange: (v) => set("diffIntensity", v as DiffOptions["diffIntensity"]),
        },
      ],
    },
    {
      title: "文件列表与审阅",
      items: [
        {
          id: "file-view",
          kind: "segmented",
          label: "改动文件列表",
          description: "改动视图、提交详情和分支对比里的改动文件，按路径平铺或按目录成树",
          value: fileView,
          options: FILE_VIEW_OPTIONS,
          onChange: (v) => set("fileView", v as Preferences["fileView"]),
        },
        {
          id: "prompt-format",
          kind: "segmented",
          label: "提示词格式",
          description: "复制审阅评论发给 coding agent 时使用的导出格式",
          value: promptFormat,
          options: PROMPT_FORMAT_OPTIONS,
          onChange: (v) => set("promptFormat", v as PromptFormat),
        },
      ],
    },
  ];

  return { groups, indicators, inline };
}
