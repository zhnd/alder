"use client";

import { Search, X } from "lucide-react";

import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { SEARCH_FIELD } from "@/lib/styles";
import { cn } from "@/lib/utils";

import { LocalBranches } from "../local-branches";
import { People } from "../people";
import { Reflog } from "../reflog";
import { RemoteBranches } from "../remote-branches";
import { Stashes } from "../stashes";
import { Tags } from "../tags";
import { useService } from "./use-service";

/**
 * Branches, remotes, tags, stashes or contributors (GitLens's side views,
 * read-only): one category at a time, picked in the header, so its list
 * gets the whole pane. The filter box narrows the ref lists.
 */
export function RepoPane() {
  const { worktree, actions, section, filtered, filterText, setFilterText, q } = useService();

  const filter = filtered ? (
    <InputGroup className={cn(SEARCH_FIELD, "h-8")}>
      <InputGroupAddon>
        <Search className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput
        value={filterText}
        onChange={(e) => setFilterText(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setFilterText("")}
        placeholder={section === "tags" ? "筛选标签" : section === "reflog" ? "筛选操作日志" : "筛选分支"}
        aria-label={section === "tags" ? "筛选标签" : section === "reflog" ? "筛选操作日志" : "筛选分支"}
        spellCheck={false}
        className="text-[13px]"
      />
      {filterText && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="清除筛选" onClick={() => setFilterText("")}>
            <X className="size-3.5" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  ) : undefined;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-3">
      {section === "local" && <LocalBranches worktree={worktree} q={q} filter={filter} actions={actions} />}
      {section === "remote" && <RemoteBranches worktree={worktree} q={q} filter={filter} actions={actions} />}
      {section === "tags" && <Tags worktree={worktree} q={q} filter={filter} actions={actions} />}
      {section === "stashes" && <Stashes worktree={worktree} actions={actions} />}
      {section === "reflog" && <Reflog worktree={worktree} q={q} filter={filter} actions={actions} />}
      {section === "people" && <People worktree={worktree} actions={actions} />}
    </div>
  );
}
