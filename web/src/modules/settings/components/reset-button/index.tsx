import { RotateCcw } from "lucide-react";

/** "恢复默认" aligned at the right of a section group header; shown only when values differ from defaults. */
export function ResetButton({ show, onClick }: { show: boolean; onClick: () => void }) {
  if (!show) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground"
    >
      <RotateCcw className="size-3" />
      恢复默认
    </button>
  );
}
