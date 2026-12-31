"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { WelcomeRow } from "../welcome-row";
import { WelcomeSection } from "../welcome-section";
import { LETTER } from "./constants";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * Nothing open: an iA Writer-style page. A title, one plain sentence about the
 * state of the worktree, then what you can open. Text first, no cards.
 */
export function Welcome(props: Props) {
  const { changes, recent, onOpen, onOpenChange } = props;
  const { projectName, current, branch, git, shownChanges, openChanges } = useService(props);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <article className="mx-auto max-w-[36rem] px-10 pt-[12vh] pb-20">
        <h1 className="font-heading text-[34px] leading-[1.15] font-semibold tracking-[-0.01em]">{projectName}</h1>
        <p className="mt-2 font-mono text-[13px] break-all text-muted-foreground">{branch}</p>

        {!git ? (
          <p className="mt-8 text-[16px] leading-[1.8] text-foreground/80">
            这个文件夹不在 git 仓库里：可以浏览文件、搜索内容，文件有变动时文件树会实时更新；没有改动对比和提交历史。
          </p>
        ) : changes === undefined ? (
          <div className="mt-8 space-y-2.5" role="status" aria-label="正在读取工作区状态">
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        ) : (
          <p className="mt-8 text-[16px] leading-[1.8] text-foreground/80">
            {changes.length > 0 ? (
              <>
                这个工作区有 <span className="font-semibold text-foreground">{changes.length} 个文件</span>
                相对 HEAD 有改动
                {current?.head && (
                  <>
                    ，HEAD 在 <span className="font-mono text-[14px]">{current.head.slice(0, 7)}</span>
                  </>
                )}
                。agent 继续写入时，改动会实时出现在这里。
              </>
            ) : (
              <>工作区是干净的。agent 开始写入文件后，改动会实时出现在这里和左侧的「改动」里。</>
            )}
          </p>
        )}

        {shownChanges.length > 0 && (
          <WelcomeSection title="改动">
            {shownChanges.map((c) => {
              const [letter, tone] = LETTER[c.kind];
              return (
                <WelcomeRow key={c.path} path={c.path} onClick={() => onOpenChange(c)}>
                  <span className={cn("w-3 font-mono text-[11.5px] font-semibold", tone)}>{letter}</span>
                </WelcomeRow>
              );
            })}
            {changes && changes.length > shownChanges.length && (
              <button
                type="button"
                onClick={openChanges}
                className="py-1 text-left text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                还有 {changes.length - shownChanges.length} 个，前往「改动」查看 →
              </button>
            )}
          </WelcomeSection>
        )}

        {recent.length > 0 && (
          <WelcomeSection title="最近打开">
            {recent.map((p) => (
              <WelcomeRow key={p} path={p} onClick={() => onOpen(p)} />
            ))}
          </WelcomeSection>
        )}
      </article>
    </div>
  );
}
