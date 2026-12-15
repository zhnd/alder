"use client";

import { Segmented } from "@/components/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

import {
  COLOR_OPTIONS,
  DIFF_STYLE_OPTIONS,
  FILE_VIEW_OPTIONS,
  INDICATOR_OPTIONS,
  INLINE_OPTIONS,
  INTENSITY_OPTIONS,
  PROMPT_FORMAT_OPTIONS,
} from "../../constants";
import { SettingRow } from "../setting-row";
import { SettingsSection } from "../settings-section";
import { useService } from "./use-service";

export function DiffSection() {
  const {
    diffStyle,
    fileView,
    promptFormat,
    ignoreWhitespace,
    context,
    contexts,
    inline,
    indicators,
    colors,
    intensity,
    setDiffStyle,
    setFileView,
    setPromptFormat,
    setIgnoreWhitespace,
    setContext,
    setInline,
    setIndicators,
    setColors,
    setIntensity,
  } = useService();
  return (
    <SettingsSection title="差异">
      <SettingRow label="差异布局" description="改动前后左右并排，或合并成一栏上下显示">
        <Segmented label="差异布局" value={diffStyle} options={DIFF_STYLE_OPTIONS} onChange={setDiffStyle} />
      </SettingRow>
      <SettingRow
        label="忽略空白"
        description="只有空白不同的行算作没改：缩进、行尾空格、行内多余的空格（同 git diff -w）"
        htmlFor="setting-ws"
      >
        <Switch id="setting-ws" checked={ignoreWhitespace} onCheckedChange={setIgnoreWhitespace} />
      </SettingRow>
      <SettingRow label="上下文行数" description="每处改动前后显示几行未改的代码，其余折叠，可点开">
        <Select value={context} onValueChange={setContext}>
          <SelectTrigger aria-label="上下文行数" className="w-28 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            {contexts.map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
      <SettingRow label="行内差异" description="改动的行里，标出具体改了哪些词或字符">
        <Segmented label="行内差异" value={inline} options={INLINE_OPTIONS} onChange={setInline} />
      </SettingRow>
      <SettingRow label="改动标记" description="改动的行在行号旁标一条色条，或像 git diff 那样标 + 和 −">
        <Segmented label="改动标记" value={indicators} options={INDICATOR_OPTIONS} onChange={setIndicators} />
      </SettingRow>
      <SettingRow
        label="配色"
        description="新增和删除的颜色；蓝 / 橙在红绿色弱时也容易分清，文件列表里的改动颜色跟着变"
      >
        <Segmented label="配色" value={colors} options={COLOR_OPTIONS} onChange={setColors} />
      </SettingRow>
      <SettingRow label="底色强度" description="改动的行和改动的词的底色深浅">
        <Segmented label="底色强度" value={intensity} options={INTENSITY_OPTIONS} onChange={setIntensity} />
      </SettingRow>
      <SettingRow label="改动文件列表" description="改动视图、提交详情和分支对比里的改动文件，按路径平铺或按目录成树">
        <Segmented label="改动文件列表" value={fileView} options={FILE_VIEW_OPTIONS} onChange={setFileView} />
      </SettingRow>
      <SettingRow label="提示词格式" description="复制审阅评论发给 coding agent 时使用的导出格式">
        <Segmented label="提示词格式" value={promptFormat} options={PROMPT_FORMAT_OPTIONS} onChange={setPromptFormat} />
      </SettingRow>
    </SettingsSection>
  );
}
