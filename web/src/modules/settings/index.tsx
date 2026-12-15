"use client";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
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
 * Settings (⌘,): sections on the left, their settings on the right. Every
 * change applies at once and to every window; there is nothing to save.
 */
export function SettingsDialog() {
  const { open, setOpen, section, setSection } = useService();
  const Section = SECTION_VIEWS[section];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        tabIndex={-1}
        className="flex h-[min(520px,84vh)] w-[min(760px,94vw)] max-w-none gap-0 overflow-hidden p-0 outline-none focus:outline-none sm:max-w-none"
        aria-describedby={undefined}
        // move focus onto the dialog container itself (not leaving focus behind on the background view)
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        <nav aria-label="设置分类" className="flex w-44 shrink-0 flex-col gap-0.5 border-r bg-chrome p-2">
          <DialogTitle className="px-2 pt-1.5 pb-3 font-heading text-[15px] font-semibold">设置</DialogTitle>
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={id === section}
              onClick={() => setSection(id)}
              className={cn(
                "flex h-8 items-center gap-2 rounded-md px-2 text-left text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground",
                id === section && "bg-chrome-active text-foreground",
              )}
            >
              <Icon className="size-4 stroke-[1.6]" />
              {label}
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">
          <Section />
        </div>
      </DialogContent>
    </Dialog>
  );
}
