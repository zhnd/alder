"use client";

import dynamic from "next/dynamic";

import { PaneSkeleton } from "@/components/pane";
import { cn } from "@/lib/utils";

import { ActivityBar } from "../activity-bar";
import { EmptyWorkspace } from "../empty-workspace";
import { NotGit } from "../not-git";
import { ISLAND } from "../panels/constants";
import { ProjectMissing } from "../project-missing";
import { TitleBar } from "../title-bar";
import { WorktreeMissing } from "../worktree-missing";
import type { ShellProps } from "./types";
import { useService } from "./use-service";

// What opens over the views loads when first needed; `ssr: false` gives each
// its own Suspense boundary, so loading one never blanks the page around it.
const GitDetailDialog = dynamic(
  () => import("@/modules/git/components/git-detail-dialog").then((m) => m.GitDetailDialog),
  { ssr: false },
);
const QuickOpen = dynamic(() => import("@/modules/files/components/quick-open").then((m) => m.QuickOpen), {
  ssr: false,
});
const DefinitionPicker = dynamic(
  () => import("@/modules/files/components/definition-picker").then((m) => m.DefinitionPicker),
  { ssr: false },
);
const ReferencesPanel = dynamic(
  () => import("@/modules/files/components/references-panel").then((m) => m.ReferencesPanel),
  { ssr: false },
);
const SettingsDialog = dynamic(() => import("@/modules/settings").then((m) => m.SettingsDialog), { ssr: false });

/**
 * Title bar, activity bar and what opens over the views. The
 * view itself (the page) reads its location and data on its own. It renders
 * once the saved projects have been checked, so names,
 * paths and missing projects are known.
 */
export function Shell({ children }: ShellProps) {
  const {
    worktree,
    projects,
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
  } = useService();
  // the first check of the saved projects takes a few milliseconds: nothing until then
  if (!ready) return null;

  return (
    <div className="flex h-screen flex-col bg-canvas">
      <TitleBar />
      <div className="flex min-h-0 flex-1 pr-2.5 pb-2.5">
        {missing ? (
          <div className="flex min-h-0 flex-1 pl-2.5">
            <section className={cn(ISLAND, "flex flex-1")}>
              <ProjectMissing project={missing} />
            </section>
          </div>
        ) : missingWorktree ? (
          <div className="flex min-h-0 flex-1 pl-2.5">
            <section className={cn(ISLAND, "flex flex-1")}>
              <WorktreeMissing worktree={missingWorktree} />
            </section>
          </div>
        ) : worktree ? (
          <>
            <ActivityBar />
            {notGit ? (
              <section className={cn(ISLAND, "flex flex-1")}>
                <NotGit />
              </section>
            ) : (
              <>
                {children}
                {referencesOpen && <ReferencesPanel />}
              </>
            )}
          </>
        ) : resolvingWorktree ? (
          <div className="flex min-h-0 flex-1 pl-2.5">
            <section className={cn(ISLAND, "flex-1")}>
              <PaneSkeleton rows={8} className="p-6" />
            </section>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 pl-2.5">
            <section className={cn(ISLAND, "flex-1")}>
              <EmptyWorkspace projects={projects} onProject={onProject} />
            </section>
          </div>
        )}
      </div>
      <GitDetailDialog />
      {worktree && !missing && !missingWorktree && quickOpenLoaded && <QuickOpen />}
      {worktree && !missing && !missingWorktree && definitionsOpen && <DefinitionPicker />}
      {settingsLoaded && <SettingsDialog />}
    </div>
  );
}
