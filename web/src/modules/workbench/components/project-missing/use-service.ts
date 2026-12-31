import { useQueryClient } from "@tanstack/react-query";

import { keys } from "@/api";

import { useGoTo } from "../../navigation";
import { useProjectTabs } from "../../project-tabs-store";
import { useProjects } from "../../projects-store";
import type { ProjectMissingProps } from "./types";

export function useService({ project }: ProjectMissingProps) {
  const qc = useQueryClient();
  const removeProject = useProjects((s) => s.remove);
  const closeTabs = useProjectTabs((s) => s.close);
  const goTo = useGoTo();
  const retry = () => {
    void qc.invalidateQueries({ queryKey: keys.projects });
  };
  const remove = () => {
    removeProject(project.path);
    closeTabs([project.id]);
    goTo(null);
  };
  return { retry, remove };
}
