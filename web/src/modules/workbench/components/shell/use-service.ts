import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { queries } from "@/api";
import { locationString, useLocationStore, useOpenLocation } from "@/lib/state/location";
import { useDefinitionStore } from "@/modules/files/definition";
import { useGuardWindowClose } from "@/modules/files/draft-store";
import { useQuickOpenStore } from "@/modules/files/quick-open-store";
import { useSettingsStore } from "@/modules/settings/settings-store";
import { GIT_ROUTES } from "../../constants";
import { useWorktreeEvents } from "../../events";
import { useMissing } from "../../missing-store";
import { useGoTo } from "../../navigation";
import { useProjectTabs } from "../../project-tabs-store";
import { projectId, useProjectList, useProjects } from "../../projects-store";
import { savedPage, useSession } from "../../session-store";
import { useGlobalShortcuts } from "../../shortcuts";
import { useFollowUpdates } from "../../update-store";
import { useCliIntent } from "../../use-cli";
import { useMenu } from "../../use-menu";
import { useWindowTheme } from "../../use-window-theme";
import { useIsGit, useWorktree } from "../../worktree";

export function useService() {
  const { project, worktree } = useWorktree();
  const projects = useProjectList();
  const worktreeGone = useMissing((s) => !!worktree && s.worktrees.includes(worktree));

  const [restoringTo, setRestoringTo] = useState<string | null>(null);
  const clearRestoring = useCallback(() => setRestoringTo(null), []);

  useWorktreeEvents(worktreeGone ? null : worktree);
  useGlobalShortcuts();
  useMenu();
  const { checking: cliChecking } = useCliIntent(clearRestoring);
  useGuardWindowClose();
  useWindowTheme();
  useFollowUpdates();
  const pathname = usePathname();
  useDefaultWorktree(cliChecking, restoringTo, setRestoringTo);
  // On the way to the saved page: until its view is in place, the view at
  // hand (the Files view, the page the window loads) would get the saved
  // worktree and load its data for nothing, the whole path list included.
  const restoring = cliChecking || (restoringTo !== null && restoringTo !== pathname);
  useRememberPage(restoring);
  const goTo = useGoTo();
  const onProject = (id: string) => goTo({ project: id });

  // quick open's code loads on first use, then it stays mounted (close animation)
  const quickOpen = useQuickOpenStore((s) => s.open);
  const [quickOpenLoaded, setQuickOpenLoaded] = useState(false);
  if (quickOpen && !quickOpenLoaded) setQuickOpenLoaded(true);
  // ...or once the window has settled, closed, so the first ⌘P opens at once
  // (~70 ms instead of ~0.4 s, up to 2 s on a busy start: fetching its code
  // was not the slow part, mounting was). It reads the path list, which the
  // Files view loads anyway; elsewhere that is ~15 MB in a 30k-file worktree.
  useEffect(() => {
    const t = setTimeout(() => setQuickOpenLoaded(true), 2_000);
    return () => clearTimeout(t);
  }, []);
  // the same for settings, which open with or without a worktree
  const settings = useSettingsStore((s) => s.open);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  if (settings && !settingsLoaded) setSettingsLoaded(true);
  const definitionsOpen = useDefinitionStore((s) => s.definitions !== null);
  const referencesOpen = useDefinitionStore((s) => s.references !== null);

  // the saved projects, checked: names, paths, and which are missing
  const ready = projects.isSuccess && !restoring;
  // the project this window shows, when the app could not find it
  const missing = projects.data?.find((p) => p.id === project && p.error) ?? null;
  const missingWorktree = !missing && worktreeGone ? worktree : null;
  // a valid project is selected, waiting for its main worktree to resolve: show skeleton instead of EmptyWorkspace
  const resolvingWorktree = !!project && !missing && !worktree && !!projects.data?.some((p) => p.id === project);
  // a view about git in a plain folder: a notice instead
  const notGit = !useIsGit() && GIT_ROUTES.includes(pathname);

  return {
    worktree,
    projects: projects.data,
    onProject,
    quickOpenLoaded,
    settingsLoaded,
    definitionsOpen,
    referencesOpen,
    ready,
    missing,
    missingWorktree,
    resolvingWorktree,
    notGit,
  };
}

/** Remember each worktree's page, so a new tab or switching back lands there. */
function useRememberPage(restoring: boolean) {
  const { project, worktree } = useWorktree();
  const pathname = usePathname();
  const params = useLocationStore((s) => s.params);
  const remember = useSession((s) => s.remember);
  useEffect(() => {
    if (worktree && !restoring) remember(project, worktree, locationString(pathname, params));
  }, [project, worktree, pathname, params, remember, restoring]);
}

/**
 * Without a project in this window: the last page (a new window), else the
 * first open project tab, else none (the start page lists the projects);
 * then, without a worktree, that project's main worktree. A worktree that is
 * gone stays: the view says so. Returns the route of the last page while
 * the window is on its way there.
 */
function useDefaultWorktree(
  cliChecking: boolean,
  restoringTo: string | null,
  setRestoringTo: (route: string | null) => void,
) {
  const open = useOpenLocation();
  const pathname = usePathname();
  const replaceAll = useLocationStore((s) => s.replaceAll);
  const { project, worktree } = useWorktree();
  const projects = useProjectList();
  const tabs = useProjectTabs((s) => s.open);
  const entry = projects.data?.find((p) => p.id === project);
  const worktrees = useQuery({ ...queries.worktrees(entry?.path ?? ""), enabled: !!entry && !entry.error });

  useEffect(() => {
    if (cliChecking) return;
    const list = projects.data;
    if (!list) return;
    // Also recognize newly added project paths (e.g. from CLI launch) while `useProjectList` is still refetching
    const projectKnown =
      !!project &&
      (list.some((p) => p.id === project) || useProjects.getState().paths.some((p) => projectId(p) === project));
    if (projectKnown) return;
    const last = project ? null : savedPage("last");
    const lastProject = last && new URLSearchParams(last.split("?")[1] ?? "").get("project");
    if (last && list.some((p) => p.id === lastProject)) {
      setRestoringTo(last.split("?")[0] || "/");
      return open(last, "replace");
    }
    const first = tabs.find((id) => list.some((p) => p.id === id));
    replaceAll(first ? { project: first } : {});
  }, [cliChecking, projects.data, tabs, project, open, replaceAll, setRestoringTo]);

  useEffect(() => {
    if (cliChecking) return;
    const list = worktrees.data;
    if (!project || !list || worktree) return;
    const main = list.find((w) => w.is_main && !w.bare) ?? list.find((w) => !w.bare);
    if (main) replaceAll({ project, worktree: main.path });
  }, [cliChecking, worktrees.data, project, worktree, replaceAll]);

  // arrived: nothing to wait for any more; and never hold the window for long
  // should the route not come (the window then shows what it has)
  useEffect(() => {
    if (restoringTo === null) return;
    if (pathname === restoringTo) return setRestoringTo(null);
    const t = setTimeout(() => setRestoringTo(null), 3_000);
    return () => clearTimeout(t);
  }, [pathname, restoringTo, setRestoringTo]);
}
