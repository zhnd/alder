"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { REPO_SECTIONS } from "../../use-repo-section";
import { useService } from "./use-service";

/** Which category the repository tab shows; one at a time, so it gets the whole pane. */
export function SectionPicker() {
  const { section, setSection } = useService();
  return (
    <Select value={section} onValueChange={setSection}>
      <SelectTrigger
        size="sm"
        aria-label="仓库内容"
        className="-ml-1.5 h-7 gap-1 rounded-lg border-0 bg-transparent px-1.5 text-[13.5px] font-semibold text-foreground shadow-none hover:bg-chrome-hover dark:bg-transparent dark:hover:bg-chrome-hover"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {REPO_SECTIONS.map((s) => (
          <SelectItem key={s.value} value={s.value} className="text-[13px]">
            {s.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
