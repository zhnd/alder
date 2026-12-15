import type { ChangeKind } from "@/api";

export const LETTER: Record<ChangeKind, [string, string]> = {
  added: ["A", "text-git-add"],
  untracked: ["U", "text-git-add"],
  modified: ["M", "text-git-mod"],
  type_changed: ["T", "text-git-mod"],
  renamed: ["R", "text-git-mod"],
  copied: ["C", "text-git-mod"],
  deleted: ["D", "text-git-del"],
  conflicted: ["!", "text-git-del"],
};
