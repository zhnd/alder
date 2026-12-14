import { useEffect } from "react";
import { toast } from "sonner";

import { useTabStrip } from "@/lib/use-tab-strip";

import { useGoTo } from "../../navigation";
import { useProjectTabs } from "../../project-tabs-store";
import { useProjectList, useProjects } from "../../projects-store";
import { useWorktree } from "../../worktree";
import type { ProjectTab } from "./types";

export function useService() {
  const { project } = useWorktree();
  const goTo = useGoTo();
  const list = useProjectList().data;
  const open = useProjectTabs((s) => s.open);
  const add = useProjectTabs((s) => s.add);
  const closeTabs = useProjectTabs((s) => s.close);
  const removeProject = useProjects((s) => s.remove);

  const byId = new Map(list?.map((p) => [p.id, p]));
  // the shown project always has a tab, even just after another window closed it;
  // a project removed from the list (here or in another window) loses its tab
  const ids = project && !open.includes(project) ? [...open, project] : open;
  const tabs: ProjectTab[] = ids.flatMap((id) => byId.get(id) ?? []);

  // showing a project opens its tab
  useEffect(() => {
    if (project && list?.some((p) => p.id === project)) add(project);
  }, [project, list, add]);

  /** Close tabs (`keep`: all but these); when the shown one closes, show its right neighbour, else the left, else none. */
  const close = (targets: string[], keep = false) => {
    const closing = (id: string) => targets.includes(id) !== keep;
    if (project && closing(project)) {
      const i = tabs.findIndex((t) => t.id === project);
      const remaining = tabs.filter((t) => !closing(t.id));
      const next = tabs.slice(i + 1).find((t) => !closing(t.id)) ?? remaining[remaining.length - 1];
      goTo(next ? { project: next.id } : null);
    }
    closeTabs(targets, keep);
  };

  const remove = (tab: ProjectTab) => {
    close([tab.id]);
    removeProject(tab.path);
    toast(`已移除 ${tab.name}`, { description: "只是从 Alder 移除，磁盘上的文件不受影响" });
  };

  const strip = useTabStrip(project);

  return {
    tabs,
    project,
    strip,
    select: (id: string) => id !== project && goTo({ project: id }),
    closeTab: (id: string) => close([id]),
    closeOthers: (id: string) => close([id], true),
    remove,
  };
}
