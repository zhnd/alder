import { create } from "zustand";

type PickerStore = {
  projectOpen: boolean;
  worktreeOpen: boolean;
  setProjectOpen: (open: boolean) => void;
  setWorktreeOpen: (open: boolean) => void;
  openProject: () => void;
  openWorktree: () => void;
};

/** Transient open state for the title bar's project and worktree switchers (shared with shortcuts & Command Palette). */
export const usePickerStore = create<PickerStore>()((set) => ({
  projectOpen: false,
  worktreeOpen: false,
  setProjectOpen: (projectOpen) =>
    set((s) => (s.projectOpen === projectOpen ? s : { projectOpen, worktreeOpen: false })),
  setWorktreeOpen: (worktreeOpen) =>
    set((s) => (s.worktreeOpen === worktreeOpen ? s : { worktreeOpen, projectOpen: false })),
  openProject: () => set((s) => (s.projectOpen && !s.worktreeOpen ? s : { projectOpen: true, worktreeOpen: false })),
  openWorktree: () => set((s) => (s.worktreeOpen && !s.projectOpen ? s : { worktreeOpen: true, projectOpen: false })),
}));
