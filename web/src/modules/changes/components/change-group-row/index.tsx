"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { memo } from "react";

import { GROUP_TITLE } from "../../constants";
import type { ChangeGroup } from "../../types";

type Props = {
  menuKey: string;
  group: ChangeGroup;
  count: number;
  open: boolean;
  onToggle: (group: ChangeGroup) => void;
};

/** A group's header in the Changes side bar (VS Code's "Staged Changes" / "Changes"): its name and file count. */
export const ChangeGroupRow = memo(function ChangeGroupRow({ menuKey, group, count, open, onToggle }: Props) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      data-menu-key={menuKey}
      onClick={() => onToggle(group)}
      aria-expanded={open}
      className="flex h-7 w-full items-center gap-1 rounded-md pr-2 pl-1 text-left text-[12px] font-medium text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
    >
      <Chevron className="size-3.5 shrink-0 opacity-70" />
      <span className="truncate">{GROUP_TITLE[group]}</span>
      <span className="ml-auto shrink-0 text-[11.5px] font-normal tabular-nums">{count}</span>
    </button>
  );
});
