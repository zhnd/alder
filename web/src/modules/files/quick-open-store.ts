import { create } from "zustand";

type QuickOpenStore = {
  open: boolean;
  /** Prefill, e.g. ":" for Go to Line (⌃G). */
  prefill: string | undefined;
  /** Incremented on every `show()` call so switching modes while open resets the box. */
  seq: number;
  show: (prefill?: string) => void;
  setOpen: (open: boolean) => void;
};

/** Quick open (⌘P, ⌃G). */
export const useQuickOpenStore = create<QuickOpenStore>()((set) => ({
  open: false,
  prefill: undefined,
  seq: 0,
  show: (prefill) => set((s) => ({ open: true, prefill, seq: s.seq + 1 })),
  setOpen: (open) => set({ open }),
}));
