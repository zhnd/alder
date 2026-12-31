"use client";

import { Button } from "@/components/ui/button";

import type { ProjectMissingProps } from "./types";
import { useService } from "./use-service";

/** The project this window shows is in the list, but the app could not find it (moved, deleted, no longer a repository). */
export function ProjectMissing(props: ProjectMissingProps) {
  const { project } = props;
  const { retry, remove } = useService(props);
  return (
    <div className="m-auto max-w-[34rem] px-10 py-16">
      <h1 className="font-heading text-[24px] font-semibold tracking-tight">找不到 {project.name}</h1>
      <p className="mt-3 font-mono text-[13px] break-all text-muted-foreground">{project.path}</p>
      <p className="mt-4 text-[14px] leading-[1.75] text-muted-foreground">
        这个文件夹不存在了，或者 git
        打不开它。如果是磁盘重新挂载或路径已恢复，可点击重试；移动过的话从列表移除后重新添加。
      </p>
      <p className="mt-2 font-mono text-[12.5px] text-muted-foreground/80">{project.error}</p>
      <div className="mt-6 flex items-center gap-2">
        <Button variant="default" size="sm" onClick={retry}>
          重试检查
        </Button>
        <Button variant="outline" size="sm" onClick={remove}>
          从列表移除
        </Button>
      </div>
    </div>
  );
}
