import { SECTIONS } from "./constants";
import { useSettingsStore } from "./settings-store";

export function useService() {
  const open = useSettingsStore((s) => s.open);
  const setOpen = useSettingsStore((s) => s.setOpen);
  const section = useSettingsStore((s) => s.section);
  const setSection = useSettingsStore((s) => s.setSection);
  const activeSection = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  const mac = typeof document === "undefined" || document.documentElement.dataset.platform === "macos";
  const shortcutHint = mac ? "⌘," : "Ctrl+,";
  return { open, setOpen, section, setSection, activeSection, shortcutHint };
}
