import type { ReactNode } from "react";

/** A titled settings group rendered as a subtle bordered surface with thin internal dividers. */
export function SettingsSection({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      {(title || action) && (
        <div className="mb-2 flex items-center justify-between gap-3 px-0.5">
          {title ? <h3 className="text-[12px] font-medium text-muted-foreground">{title}</h3> : <span />}
          {action}
        </div>
      )}
      <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70 bg-background/60 dark:bg-background/30">
        {children}
      </div>
    </section>
  );
}
