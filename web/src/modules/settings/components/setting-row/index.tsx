import type { SettingRowProps } from "./types";

/** One setting: label and description on the left, its control on the right. */
export function SettingRow({ label, description, htmlFor, children }: SettingRowProps) {
  return (
    <div className="flex items-center justify-between gap-6 px-4 py-3.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {htmlFor ? (
            <label htmlFor={htmlFor} className="text-[13px] font-medium">
              {label}
            </label>
          ) : (
            <span className="text-[13px] font-medium">{label}</span>
          )}
        </div>
        {description && <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
