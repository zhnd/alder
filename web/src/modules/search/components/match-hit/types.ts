import type { SearchResult } from "@/api";

export type MatchHitProps = {
  path: string;
  match: SearchResult["files"][number]["matches"][number];
  active?: boolean;
  onOpen: (path: string, line: number) => void;
};
