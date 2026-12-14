import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";

import { ShowWindow } from "@/components/show-window";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import "./globals.css";

// iA Writer typefaces (SIL OFL 1.1, see app/fonts/LICENSE-iA-Writer-fonts.md),
// bundled so the static export needs no network.
const quattro = localFont({
  src: [
    { path: "./fonts/iAWriterQuattroS-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/iAWriterQuattroS-Italic.woff2", weight: "400", style: "italic" },
    { path: "./fonts/iAWriterQuattroS-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-quattro",
  display: "swap",
});
const mono = localFont({
  src: [
    { path: "./fonts/iAWriterMonoS-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/iAWriterMonoS-Italic.woff2", weight: "400", style: "italic" },
    { path: "./fonts/iAWriterMonoS-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-ia-mono",
  display: "swap",
});
const duo = localFont({
  src: [
    { path: "./fonts/iAWriterDuoS-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/iAWriterDuoS-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-duo",
  display: "swap",
});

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
    <html lang="zh-CN" suppressHydrationWarning className={cn(quattro.variable, mono.variable, duo.variable)}>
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
