import type { Metadata, Viewport } from "next";
import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";

import { ShowWindow } from "@/components/show-window";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

import "./globals.css";

export const metadata: Metadata = {
  title: "Alder",
  description: "Read what your agents changed, across every worktree",
};

// The theme follows the system unless the settings fix one (next-themes keeps it
// in localStorage and sets it before the page draws); the workbench gives the
// window the same theme (modules/workbench/use-window-theme.ts).
export const viewport: Viewport = { colorScheme: "light dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>
        {/* The window's top edge drags it in every state, also before the workbench
            renders (see globals.css); beneath everything, so the title bar is over it. */}
        <div className="window-drag-strip" data-tauri-drag-region aria-hidden />
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <TooltipProvider delayDuration={400}>{children}</TooltipProvider>
          <Toaster position="bottom-right" />
        </ThemeProvider>
        <ShowWindow />
      </body>
    </html>
  );
}
