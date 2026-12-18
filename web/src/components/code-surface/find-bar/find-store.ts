import { create } from "zustand";

import { type FindOptions, pushFindHistory } from "./libs";

type FindStore = {
  options: FindOptions;
  history: string[];
  setOptions: (next: FindOptions) => void;
  setQuery: (query: string) => void;
  toggleOption: (key: "matchCase" | "wholeWord" | "regex") => void;
  pushHistory: (query: string) => void;
};

const INITIAL_OPTIONS: FindOptions = {
  query: "",
  matchCase: false,
  wholeWord: false,
  regex: false,
};

/**
 * In-memory shared in-file find state (query, flags, MRU search history) across
 * code, diff, commit, and preview viewers — matching VS Code & WebStorm where
 * pressing ⌘F in the next file remembers your query, toggles, and ↑/↓ history.
 */
export const useFindStore = create<FindStore>()((set) => ({
  options: INITIAL_OPTIONS,
  history: [],
  setOptions: (options) => set({ options }),
  setQuery: (query) => set((s) => (s.options.query === query ? s : { options: { ...s.options, query } })),
  toggleOption: (key) => set((s) => ({ options: { ...s.options, [key]: !s.options[key] } })),
  pushHistory: (query) =>
    set((s) => {
      if (!query || s.history[0] === query) return s;
      return { history: pushFindHistory(s.history, query) };
    }),
}));
