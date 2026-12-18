import { useFileHistoryEntries } from "../../use-file-history";
import type { Props } from "./types";

export function useService({ worktree, path, range }: Props) {
  const { entries, loaded, error, onEndReached, loadingMore } = useFileHistoryEntries(worktree, path, range);
  const name = path.split("/").pop();
  return { entries, loaded, error, name, onEndReached, loadingMore };
}
