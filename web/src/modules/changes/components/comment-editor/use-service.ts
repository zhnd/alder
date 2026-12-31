import { type KeyboardEvent, useRef, useState } from "react";

import { suggestionBlock } from "../../libs";

import type { CommentEditorProps } from "./types";

export function useService({ initial = "", onChange, onSave, onCancel, code }: CommentEditorProps) {
  const [text, setRawText] = useState(initial);
  const box = useRef<HTMLTextAreaElement>(null);

  const setText = (next: string) => {
    setRawText(next);
    onChange?.(next);
  };

  /** Put a suggestion block holding the commented lines at the caret, and select its code to rewrite. */
  const suggest = () => {
    if (code === undefined) return;
    const el = box.current;
    const at = el ? el.selectionStart : text.length;
    const before = text.slice(0, at);
    const lead = before === "" || before.endsWith("\n") ? "" : "\n";
    const block = suggestionBlock(code);
    const next = `${before}${lead}${block}\n${text.slice(at)}`;
    setText(next);
    const codeStart = before.length + lead.length + "```suggestion\n".length;
    const codeEnd = codeStart + code.replace(/\n$/, "").length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(codeStart, codeEnd);
    });
  };
  const empty = text.trim() === "";
  const save = () => {
    if (!empty) onSave(text.trim());
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    // typing is the box's: keep ⌥↓, F7, ⌥Z and the like from reaching the workbench's shortcuts
    e.stopPropagation();
    if (e.key.toLowerCase() === "g" && (e.metaKey || e.ctrlKey) && !e.shiftKey && code !== undefined) {
      e.preventDefault();
      suggest();
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };
  return { text, setText, empty, save, onKeyDown, box, suggest, canSuggest: code !== undefined };
}
