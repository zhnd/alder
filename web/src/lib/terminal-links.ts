import { toast } from "sonner";

import { api } from "@/api";

import { usePreferences } from "./state/preferences";

/**
 * External terminals that Alder can launch at a worktree or folder via the
 * Rust `open_terminal` command (allowlisted per OS, confined to authorized worktrees).
 */
export const TERMINALS = {
  terminal: { label: "系统终端", platforms: ["macos", "other"] },
  iterm: { label: "iTerm", platforms: ["macos"] },
  ghostty: { label: "Ghostty", platforms: ["macos", "other"] },
  warp: { label: "Warp", platforms: ["macos"] },
  kitty: { label: "kitty", platforms: ["macos", "other"] },
  alacritty: { label: "Alacritty", platforms: ["macos", "other"] },
  wt: { label: "Windows Terminal", platforms: ["other"] },
  powershell: { label: "PowerShell", platforms: ["other"] },
  cmd: { label: "命令提示符 (cmd)", platforms: ["other"] },
} as const;

export type TerminalId = keyof typeof TERMINALS | "none";

/** Return terminal options supported on the current OS platform. */
export function terminalOptionsForPlatform(): { value: TerminalId; label: string }[] {
  const platform =
    typeof document !== "undefined" && document.documentElement.dataset.platform === "macos" ? "macos" : "other";
  const supported = (
    Object.entries(TERMINALS) as [keyof typeof TERMINALS, (typeof TERMINALS)[keyof typeof TERMINALS]][]
  )
    .filter(([, meta]) => (meta.platforms as readonly string[]).includes(platform))
    .map(([value, meta]) => ({ value: value as TerminalId, label: meta.label }));
  return [...supported, { value: "none", label: "不显示" }];
}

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
