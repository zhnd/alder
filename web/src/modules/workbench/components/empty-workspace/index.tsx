"use client";

import { ActionRow } from "../action-row";
import { AddActionIcon } from "../add-action-icon";
import { Group } from "../group";
import { PathForm } from "../path-form";
import { ProjectInitial } from "../project-initial";
import { WorktreeArt } from "../worktree-art";
import type { EmptyWorkspaceProps } from "./types";
import { useService } from "./use-service";

/**
 * No worktree open. Left: what Alder is for and what to do next, as rows of
 * actions (Zed / VS Code welcome pages); the projects come first when there
 * are some. Right: the one picture on the page, drawn in the commit graph's
 * own language: agents' worktrees branching off main, each with its changes.
 */
export function EmptyWorkspace(props: EmptyWorkspaceProps) {
  const { projects, onProject } = props;
  const { adder } = useService(props);
  if (!projects) return <div className="flex-1" />;
  const has = projects.length > 0;

  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto">
      <div className="m-auto grid w-full max-w-[64rem] items-center gap-x-16 gap-y-12 px-10 py-16 lg:grid-cols-[minmax(0,27rem)_1fr]">
        <div>
          {/* two lines that never break inside: a wrapped Chinese line strands its last character */}
          <h1 className="font-heading text-[32px] leading-[1.3] font-semibold tracking-tight">
            <span className="block whitespace-nowrap">每个 agent 改了什么，</span>
            <span className="block whitespace-nowrap">在这里一眼看清</span>
          </h1>
          <p className="mt-4 text-[15px] leading-[1.75] text-muted-foreground">
            Alder 打开一个 git 仓库的所有工作区，实时列出每个工作区里改动的文件、提交和分支；不是 git
            仓库的文件夹也能打开，浏览文件和搜索内容。它从不改动 .git 状态，只在你主动保存或操作文件树时修改工作区文件。
          </p>

          {has && (
            <Group title="项目">
              {projects.map((p) => (
                <ActionRow key={p.id} onClick={() => onProject(p.id)} title={p.path}>
                  <ProjectInitial name={p.name} />
                  <span className="font-medium">{p.name}</span>
                  <span className="ml-auto min-w-0 truncate font-mono text-[11.5px] text-muted-foreground">
                    {p.path.replace(/^\/(Users|home)\/[^/]+/, "~")}
                  </span>
                </ActionRow>
              ))}
            </Group>
          )}

          <Group title={has ? "添加" : "开始"}>
            {adder.actions.map((a) => (
              <ActionRow key={a.key} onClick={a.run} disabled={a.disabled}>
                <AddActionIcon action={a} className="text-muted-foreground group-hover:text-foreground" />
                <span className="shrink-0 font-medium">{a.label}</span>
                <span className="ml-auto min-w-0 truncate pl-4 text-[13px] text-muted-foreground">{a.hint}</span>
              </ActionRow>
            ))}
            {adder.typing && (
              <PathForm onSubmit={adder.addPath} onCancel={adder.stopTyping} busy={adder.busy} className="mt-2 pl-2" />
            )}
          </Group>
        </div>

        <WorktreeArt className="hidden w-full max-w-[28rem] justify-self-center text-foreground lg:block" />
      </div>
    </div>
  );
}
