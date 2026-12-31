import type { KeyboardEvent } from "react";

import { useDebouncedInput } from "@/lib/use-debounced-input";

import type { FontSearchInputProps } from "./types";

export function useService({ value, onQuery, onKey }: FontSearchInputProps) {
  const [text, setText, flush] = useDebouncedInput(value, onQuery, 80);
  const clear = () => flush("");
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && text.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      flush("");
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
    e.preventDefault();
    if (text !== value) flush();
    onKey(e.key, text);
  };
  return { text, setText, clear, onKeyDown };
}
