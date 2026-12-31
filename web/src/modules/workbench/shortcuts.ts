"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { hasModalDialog } from "@/lib/dialog";
import { useHistoryStep, useNavigate } from "@/lib/state/location";
import { usePreferences } from "@/lib/state/preferences";
import { useEditorStore } from "@/modules/files/editor-store";
import { useFileParams } from "@/modules/files/navigation";
import { useQuickOpenStore } from "@/modules/files/quick-open-store";
import { focusSearch } from "@/modules/search/search-store";

import { usePickerStore } from "./picker-store";
import { useSideBar } from "./side-bar-store";
import { useIsGit, useWorktree } from "./worktree";

/**
 * Global shortcuts, VS Code bindings where the browser lets us have them.
 * ⌘F belongs to the code views (each opens its own find panel), F7 to diffs,
 * ⌥↓ / ⌥↑ to the change review. ⌘⇧P opens the command palette; ⌘P (quick
 * open), ⌘O, ⌘, (settings), ⌘⇧L (pause live updates) and ⌘W (smart close)
 * are menu bar items (`use-menu.ts`), which take the keys before the page sees them.
 */
export function useGlobalShortcuts() {
  const pathname = usePathname();
  const navigate = useNavigate();
  const stepHistory = useHistoryStep();
  const { worktree } = useWorktree();
  const git = useIsGit();
  const { path } = useFileParams();
  const toggleWrap = usePreferences((s) => s.toggleWrap);
  const toggleBlame = usePreferences((s) => s.toggleBlame);
  const showQuickOpen = useQuickOpenStore((s) => s.show);
  const showSideBar = useSideBar((s) => s.show);
  const toggleSideBar = useSideBar((s) => s.toggle);
  const openProjectPicker = usePickerStore((s) => s.openProject);
  const openWorktreeSwitcher = usePickerStore((s) => s.openWorktree);

  useEffect(() => {
    /** Show a view and the side bar; the search box selects itself when it appears. */
    const showView = (route: string) => {
      showSideBar();
      if (route !== pathname) navigate({}, route);
      else if (route === "/search") focusSearch();
    };
    const stepTab = (dir: 1 | -1) => {
      if (!worktree) return;
      const tabs = useEditorStore.getState().byWorktree[worktree]?.tabs ?? [];
      if (tabs.length < 2) return;
      const i = path ? tabs.findIndex((t) => t.path === path) : -1;
      const next = tabs[(Math.max(i, 0) + dir + tabs.length) % tabs.length];
      if (next)
        navigate(
          { path: next.path, line: null, oldPath: null, diff: null, source: null },
          pathname === "/search" ? "/search" : "/",
        );
    };
    const onKey = (e: KeyboardEvent) => {
      const isMac = typeof document === "undefined" || document.documentElement.dataset.platform === "macos";
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const key = e.key.toLowerCase();
      const pathNodes = e.composedPath();
      const inFormField = pathNodes.some(
        (node) =>
          node instanceof HTMLElement &&
          (node.tagName === "INPUT" ||
            node.tagName === "TEXTAREA" ||
            node.tagName === "SELECT" ||
            node.isContentEditable),
      );
      const hasDialog = hasModalDialog();
      const quickOpenActive = useQuickOpenStore.getState().open;

      // Allow Quick Open mode switching (⌘⇧P / ⌘⇧O) when no other modal is open
      if (
        mod &&
        !e.altKey &&
        worktree &&
        e.shiftKey &&
        (key === "p" || key === "o") &&
        (!hasDialog || quickOpenActive)
      ) {
        e.preventDefault();
        showQuickOpen(key === "p" ? ">" : "@");
        return;
      }
      // Do not hijack shortcuts underneath an open modal dialog
      if (hasDialog) return;

      // ⌃⌘P (macOS) / Ctrl+Alt+P (Windows/Linux): quick project switcher (Tower ⌘⇧O equivalent without conflicting with Symbols)
      const pickerMod = (e.ctrlKey && e.metaKey && !e.altKey) || (e.ctrlKey && e.altKey && !e.metaKey);
      if (pickerMod && !e.shiftKey && key === "p") {
        e.preventDefault();
        openProjectPicker();
        return;
      }
      // ⌃⌘W (macOS) / Ctrl+Alt+W (Windows/Linux): quick worktree switcher
      if (pickerMod && !e.shiftKey && key === "w" && worktree && git) {
        e.preventDefault();
        openWorktreeSwitcher();
        return;
      }

      // ⌥Z: toggle word wrap (e.code: ⌥Z types "Ω" on macOS)
      if (!inFormField && e.altKey && !mod && e.code === "KeyZ") {
        e.preventDefault();
        toggleWrap();
        return;
      }
      // ⌥B: toggle file blame (GitLens)
      if (!inFormField && e.altKey && !mod && e.code === "KeyB" && git) {
        e.preventDefault();
        toggleBlame();
        return;
      }
      // ⌃Tab / ⌃⇧Tab: cycle open editor tabs (VS Code)
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab" && worktree) {
        e.preventDefault();
        e.stopPropagation();
        stepTab(e.shiftKey ? -1 : 1);
        return;
      }
      // ⌘⌥← / ⌘⌥→: switch to previous / next editor tab (macOS VS Code); stopPropagation
      // on capture prevents the file tree from also collapsing/moving on ArrowLeft/Right
      if (e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        e.stopPropagation();
        stepTab(e.key === "ArrowRight" ? 1 : -1);
        return;
      }
      // ⌃- / ⌃⇧-: jump history back / forward (VS Code)
      if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "-" || e.key === "_" || e.code === "Minus")) {
        e.preventDefault();
        stepHistory(e.shiftKey ? 1 : -1);
        return;
      }
      // ⌃G: go to line in the open file (skip inside form inputs so CommentEditor's ⌃G suggestion works)
      if (!inFormField && e.ctrlKey && !e.metaKey && !e.shiftKey && key === "g" && worktree && path) {
        e.preventDefault();
        showQuickOpen(":");
        return;
      }
      // ⌃⇧G (macOS): jump to Changes view (skip when FindBar is open on non-macOS to avoid Find Previous clash)
      if (!inFormField && key === "g" && e.shiftKey && e.ctrlKey && !e.metaKey && !e.altKey && worktree && git) {
        if (isMac || !document.querySelector("[data-search-panel]")) {
          e.preventDefault();
          e.stopPropagation();
          showView("/changes");
          return;
        }
      }
      if (!mod || e.altKey || !worktree) return;
      if (key === "t" && e.shiftKey) {
        // ⌘⇧T: reopen the most recently closed editor tab (VS Code)
        const reopened = useEditorStore.getState().popClosed(worktree);
        if (reopened) {
          e.preventDefault();
          navigate(
            { path: reopened, line: null, oldPath: null, diff: null, source: null },
            pathname === "/search" ? "/search" : "/",
          );
        }
      } else if (key === "f" && e.shiftKey) {
        e.preventDefault();
        showView("/search");
      } else if (key === "e" && e.shiftKey) {
        e.preventDefault();
        showView("/");
      } else if (key === "h" && e.shiftKey && git) {
        e.preventDefault();
        showView("/git");
      } else if (key === "b" && !e.shiftKey) {
        e.preventDefault();
        toggleSideBar();
      } else if (!e.shiftKey && (key === "1" || key === "2" || key === "3" || key === "4")) {
        const routes = git ? ["/", "/changes", "/search", "/git"] : ["/", "/search"];
        const target = routes[Number(key) - 1];
        if (target) {
          e.preventDefault();
          showView(target);
        }
      }
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        stepHistory(-1);
      } else if (e.button === 4) {
        e.preventDefault();
        stepHistory(1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [
    pathname,
    navigate,
    stepHistory,
    worktree,
    git,
    path,
    toggleWrap,
    toggleBlame,
    showQuickOpen,
    showSideBar,
    toggleSideBar,
    openProjectPicker,
    openWorktreeSwitcher,
  ]);
}
