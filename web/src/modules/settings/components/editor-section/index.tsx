"use client";

import { Segmented } from "@/components/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

import { AUTO_SAVE, TAB_SIZES } from "../../constants";
import { SettingRow } from "../setting-row";
import { SettingsSection } from "../settings-section";
import { useService } from "./use-service";

export function EditorSection() {
  const { wrap, blame, tabSize, editor, autoSave, editors, setWrap, setBlame, setTabSize, setEditor, setAutoSave } =
    useService();
  return (
    <SettingsSection title="编辑器">
      <SettingRow label="自动换行" description="长行在代码和差异视图里折行显示，不横向滚动" htmlFor="setting-wrap">
        <Switch id="setting-wrap" checked={wrap} onCheckedChange={setWrap} />
      </SettingRow>
      <SettingRow label="逐行追溯" description="在文件左侧显示每行最后由哪个提交修改" htmlFor="setting-blame">
        <Switch id="setting-blame" checked={blame} onCheckedChange={setBlame} />
      </SettingRow>
      <SettingRow
        label="自动保存"
        description="切走时：焦点离开编辑器或窗口时保存；停止输入后：停止输入 1 秒后保存。编辑期间文件被 agent 改过时不会自动保存，标题栏会提示"
      >
        <Segmented label="自动保存" value={autoSave} options={AUTO_SAVE} onChange={setAutoSave} />
      </SettingRow>
      <SettingRow label="Tab 宽度" description="一个 Tab 字符占几列，代码、差异和 Markdown 代码块通用">
        <Segmented label="Tab 宽度" value={tabSize} options={TAB_SIZES} onChange={setTabSize} />
      </SettingRow>
      <SettingRow label="外部编辑器" description="文件标题栏和右键菜单里「在…中打开」用的编辑器，需要本机已安装">
        <Select value={editor} onValueChange={setEditor}>
          <SelectTrigger aria-label="外部编辑器" className="w-44 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            {editors.map((e) => (
              <SelectItem key={e.value} value={e.value}>
                {e.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
    </SettingsSection>
  );
}
