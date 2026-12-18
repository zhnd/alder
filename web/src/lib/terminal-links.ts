import { toast } from "sonner";

import { api } from "@/api";

import { usePreferences } from "./state/preferences";

/**
 * External terminals that Alder can launch at a worktree or folder via the
 * Rust `open_terminal` command (allowlisted per OS, confined to authorized worktrees).
 */
export const TERMINALS = {
  terminal: { label: "系统终端" },
  iterm: { label: "iTerm" },
  ghostty: { label: "Ghostty" },
  warp: { label: "Warp" },
  kitty: { label: "kitty" },
  alacritty: { label: "Alacritty" },
} as const;

export type TerminalId = keyof typeof TERMINALS | "none";

/** The chosen terminal, to label and run "在 … 中打开终端"; null when disabled. */
export function useTerminal() {
  const terminal = usePreferences((s) => s.terminal);
  if (terminal === "none") return null;
  const info = TERMINALS[terminal] ?? TERMINALS.terminal;
  return {
    label: `在${info.label}中打开`,
    open: (worktree: string, path = ".") => {
      api
        .openTerminal(worktree, path, terminal)
        .catch((e) => toast.error("无法打开终端", { description: e instanceof Error ? e.message : String(e) }));
    },
  };
}
