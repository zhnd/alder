import type { SearchResult } from "@/api";

export type ResultsProps = {
  snapshotKey: string;
  data: SearchResult;
  stale: boolean;
  hasFilters: boolean;
  onClearFilters: () => void;
  onOpen: (path: string, line: number) => void;
};

export type ResultRow =
  | { kind: "file"; key: string; file: SearchResult["files"][number]; open: boolean }
  | { kind: "match"; key: string; path: string; match: SearchResult["files"][number]["matches"][number] };
