import { useState } from "react";
import { toast } from "sonner";

import { useAddProject } from "../../hooks/use-add-project";
import { useGoTo } from "../../navigation";
import { useProjectTabs } from "../../project-tabs-store";
import { type ProjectEntry, useProjectList, useProjects } from "../../projects-store";
import { useWorktree } from "../../worktree";

export function useService() {
  const [open, setOpen] = useState(false);
  const { project } = useWorktree();
  const goTo = useGoTo();
  const projects = useProjectList();
  const tabs = useProjectTabs((s) => s.open);
  const closeTabs = useProjectTabs((s) => s.close);
  const removeProject = useProjects((s) => s.remove);
  const select = (id: string) => {
    if (id !== project) goTo({ project: id });
    setOpen(false);
  };
  const adder = useAddProject((p) => select(p.id));

  // the open ones first, in tab order, then the rest in the saved order
  const list = projects.data ?? [];
  const opened = list.filter((p) => tabs.includes(p.id) || p.id === project);
  const others = list.filter((p) => !opened.includes(p));

  const remove = (p: ProjectEntry) => {
    removeProject(p.path);
    closeTabs([p.id]);
    if (p.id === project) goTo(null);
    toast(`已移除 ${p.name}`, { description: "只是从 Alder 移除，磁盘上的文件不受影响" });
  };

  // while typing a path, Escape gives up the path, not the whole menu
  const escapeKeyDown = (e: KeyboardEvent) => {
    if (!adder.typing) return;
    e.preventDefault();
    adder.stopTyping();
  };

  return { open, setOpen, project, opened, others, adder, remove, select, escapeKeyDown };
}
