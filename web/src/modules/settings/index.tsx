"use client";

import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

import { AppearanceSection, DiffSection, EditorSection, FontSection, ShortcutsSection } from "./components";
import { SECTIONS, type SectionId } from "./constants";
import { useService } from "./use-service";

/** Each section's settings. */
const SECTION_VIEWS: Record<SectionId, () => React.JSX.Element> = {
  appearance: AppearanceSection,
  font: FontSection,
  editor: EditorSection,
  diff: DiffSection,
  shortcuts: ShortcutsSection,
};

/**
 * Settings (⌘,): sections on the left, fixed header with close button and
 * scrollable settings body on the right. Every change applies at once and to
 * every window; there is nothing to save.
 */
export function SettingsDialog() {
  const { open, setOpen, section, setSection, activeSection, shortcutHint } = useService();
  const Section = SECTION_VIEWS[section];
  const ActiveIcon = activeSection.icon;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        tabIndex={-1}
        className="flex h-[min(600px,84vh)] w-[min(820px,92vw)] max-w-none gap-0 overflow-hidden p-0 outline-none focus:outline-none sm:max-w-none"
        aria-describedby={undefined}
        // move focus onto the dialog container itself (not leaving focus behind on the background view)
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        <aside className="flex w-48 shrink-0 flex-col border-r border-border/70 bg-muted/35 dark:bg-chrome">
          <div className="flex h-12 shrink-0 items-center justify-between px-4">
            <DialogTitle className="font-heading text-[14.5px] font-semibold tracking-tight">设置</DialogTitle>
            <Kbd className="text-[11px]">{shortcutHint}</Kbd>
          </div>
          <nav aria-label="设置分类" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2">
            {SECTIONS.map(({ id, label, icon: Icon }) => {
              const active = id === section;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setSection(id)}
                  className={cn(
                    "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors",
                    active
                      ? "bg-chrome-active font-medium text-foreground"
                      : "text-muted-foreground hover:bg-chrome-hover hover:text-foreground",
                  )}
                >
                  <Icon
                    className={cn("size-4 shrink-0 stroke-[1.6]", active ? "text-foreground" : "text-muted-foreground")}
                  />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </nav>
          <div className="shrink-0 border-t border-border/60 px-4 py-2.5 text-[11.5px] whitespace-nowrap text-muted-foreground/85">
            自动保存 · 多窗口同步
          </div>
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-popover">
          <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border/70 px-6">
            <div className="flex min-w-0 items-center gap-2">
              <ActiveIcon className="size-4 shrink-0 stroke-[1.7] text-muted-foreground" />
              <h2 className="shrink-0 font-heading text-[14.5px] font-semibold tracking-tight">
                {activeSection.label}
              </h2>
              <span className="truncate text-[12.5px] text-muted-foreground">{activeSection.description}</span>
            </div>
            <DialogClose asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="关闭"
                className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" />
                <span className="sr-only">关闭</span>
              </Button>
            </DialogClose>
          </header>
          <div key={section} className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <Section />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
