import { useEffect } from "react";
import { toast } from "sonner";

import { useAddProject } from "../../hooks/use-add-project";
import { useGoTo } from "../../navigation";
import { usePickerStore } from "../../picker-store";
import { useProjectTabs } from "../../project-tabs-store";
import { type ProjectEntry, useProjectList, useProjects } from "../../projects-store";
import { useWorktree } from "../../worktree";

export function useService() {
  const open = usePickerStore((s) => s.projectOpen);
  const setOpen = usePickerStore((s) => s.setProjectOpen);
  const { project } = useWorktree();
  const goTo = useGoTo();
  const projects = useProjectList();
  const tabs = useProjectTabs((s) => s.open);
  const addTab = useProjectTabs((s) => s.add);
  const closeTabs = useProjectTabs((s) => s.close);
  const addProject = useProjects((s) => s.add);
  const removeProject = useProjects((s) => s.remove);
  const select = (id: string) => {
    if (id !== project) goTo({ project: id });
    setOpen(false);
  };
  const adder = useAddProject((p) => select(p.id));

  const list = projects.data ?? [];
  const current = list.find((p) => p.id === project) ?? null;

  useEffect(() => {
    if (project && list.some((p) => p.id === project)) addTab(project);
  }, [project, list, addTab]);

  // the recently opened ones first, then the rest in saved order
  const opened = list.filter((p) => tabs.includes(p.id) || p.id === project);
  const others = list.filter((p) => !opened.includes(p));

  const remove = (p: ProjectEntry) => {
    const wasActive = p.id === project;
    removeProject(p.path);
    closeTabs([p.id]);
    if (wasActive) {
      const next = opened.find((x) => x.id !== p.id) ?? others.find((x) => x.id !== p.id);
      goTo(next ? { project: next.id } : null);
    }
    toast(`已移除 ${p.name}`, {
      description: "只是从 Alder 移除，磁盘上的文件不受影响",
      action: {
        label: "撤销",
        onClick: () => {
          addProject(p.path);
          addTab(p.id);
          if (wasActive) goTo({ project: p.id });
        },
      },
    });
  };

  // while typing a path, Escape gives up the path, not the whole menu
  const escapeKeyDown = (e: KeyboardEvent) => {
    if (!adder.typing) return;
    e.preventDefault();
    adder.stopTyping();
  };

  return { open, setOpen, project, current, opened, others, adder, remove, select, escapeKeyDown };
}
