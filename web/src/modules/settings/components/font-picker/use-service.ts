import { useEffect, useState } from "react";

import {
  ensureLocalFont,
  fontFamilyValue,
  fontNames,
  isFontAvailable,
  isFontPending,
  useFontLoadVersion,
} from "@/lib/fonts";
import { usePreferences } from "@/lib/state/preferences";

import { type FontOption, slotConfig } from "../../constants";
import { useLocalFonts } from "../../local-fonts-store";
import type { FontPickerProps } from "./types";

export function useService({ slot }: FontPickerProps) {
  const cfg = slotConfig(slot);
  const font = usePreferences((s) => s[cfg.setting]);
  useFontLoadVersion();
  const [open, setOpen] = useState(false);
  const onOpenChange = (next: boolean) => {
    // the machine's fonts, read the first time a list opens
    if (next) useLocalFonts.getState().load();
    setOpen(next);
  };

  const named: readonly FontOption[] = [...cfg.system, ...cfg.common];
  const label =
    font === ""
      ? (named.find((o) => o.value === cfg.fallback)?.label ?? cfg.fallback)
      : (named.find((o) => o.value === font)?.label ?? font);
  // a chosen name this machine does not have falls back to the default: say so
  const first = fontNames(font)[0] ?? "";
  useEffect(() => {
    if (first) void ensureLocalFont(first);
  }, [first]);
  const missing = first !== "" && !isFontPending(first) && !isFontAvailable(first);

  return {
    open,
    onOpenChange,
    close: () => setOpen(false),
    name: cfg.name,
    label,
    family: fontFamilyValue(font || cfg.fallback, cfg.generic),
    missing,
  };
}
