// The app's Rust commands: one module per area, gathered here. The types are
// generated from the Rust types (ts-rs, `pnpm generate-types`).

import { eventsApi } from "./events";
import { filesApi, reviewApi } from "./files";
import { gitApi } from "./git";
import { navApi } from "./nav";
import { projectsApi } from "./projects";
import { searchApi } from "./search";
import { systemApi } from "./system";

export const api = {
  ...projectsApi,
  ...systemApi,
  ...filesApi,
  ...reviewApi,
  ...searchApi,
  ...navApi,
  ...gitApi,
  ...eventsApi,
};

export type { Blame } from "@/generated/Blame";
export type { BlameCommit } from "@/generated/BlameCommit";
export type { BranchInfo } from "@/generated/BranchInfo";
export type { Change } from "@/generated/Change";
export type { ChangeEvent } from "@/generated/ChangeEvent";
export type { ChangeKind } from "@/generated/ChangeKind";
export type { ChangeScope } from "@/generated/ChangeScope";
export type { CheckpointDiff } from "@/generated/CheckpointDiff";
export type { CheckpointFile } from "@/generated/CheckpointFile";
export type { CheckpointSummary } from "@/generated/CheckpointSummary";
export type { CliIntent } from "@/generated/CliIntent";
export type { CliIntentKind } from "@/generated/CliIntentKind";
export type { CommitDetail } from "@/generated/CommitDetail";
export type { CommitFile } from "@/generated/CommitFile";
export type { CommitPatch } from "@/generated/CommitPatch";
export type { CommitSummary } from "@/generated/CommitSummary";
export type { Compare } from "@/generated/Compare";
export type { CompareMode } from "@/generated/CompareMode";
export type { Contributor } from "@/generated/Contributor";
export type { Contributors } from "@/generated/Contributors";
export type { DefinitionHit } from "@/generated/DefinitionHit";
export type { DefinitionResult } from "@/generated/DefinitionResult";
export type { DefinitionSource } from "@/generated/DefinitionSource";
export type { DirEntry } from "@/generated/DirEntry";
export type { EntryKind } from "@/generated/EntryKind";
export type { FileContent } from "@/generated/FileContent";
export type { FileDiff } from "@/generated/FileDiff";
export type { FileHistoryEntry } from "@/generated/FileHistoryEntry";
export type { FileHistoryPage } from "@/generated/FileHistoryPage";
export type { FileMatches } from "@/generated/FileMatches";
export type { FolderChild } from "@/generated/FolderChild";
export type { FontFaceInfo } from "@/generated/FontFaceInfo";
export type { FontFamily } from "@/generated/FontFamily";
export type { ForkPoint } from "@/generated/ForkPoint";
export type { FuzzyFolderHit } from "@/generated/FuzzyFolderHit";
export type { FuzzyPathHit } from "@/generated/FuzzyPathHit";
export type { FuzzyPathResult } from "@/generated/FuzzyPathResult";
export type { LineChanges } from "@/generated/LineChanges";
export type { LineMatch } from "@/generated/LineMatch";
export type { Listing } from "@/generated/Listing";
export type { LogFilter } from "@/generated/LogFilter";
export type { LogPage } from "@/generated/LogPage";
export type { LogScope } from "@/generated/LogScope";
export type { NavSymbolKind } from "@/generated/NavSymbolKind";
export type { OutlineSymbol } from "@/generated/OutlineSymbol";
export type { OutlineSymbolKind } from "@/generated/OutlineSymbolKind";
export type { PathList } from "@/generated/PathList";
export type { Project } from "@/generated/Project";
export type { ReferenceConfidence } from "@/generated/ReferenceConfidence";
export type { ReferenceHit } from "@/generated/ReferenceHit";
export type { ReferenceKind } from "@/generated/ReferenceKind";
export type { ReferenceScope } from "@/generated/ReferenceScope";
export type { ReferencesResult } from "@/generated/ReferencesResult";
export type { RefKind } from "@/generated/RefKind";
export type { RefLabel } from "@/generated/RefLabel";
export type { ReflogEntry } from "@/generated/ReflogEntry";
export type { RepoInfo } from "@/generated/RepoInfo";
export type { SearchResult } from "@/generated/SearchResult";
export type { SinceReview } from "@/generated/SinceReview";
export type { StashInfo } from "@/generated/StashInfo";
export type { StateEntry } from "@/generated/StateEntry";
export type { StateSetResult } from "@/generated/StateSetResult";
export type { TagInfo } from "@/generated/TagInfo";
export type { UpdateState } from "@/generated/UpdateState";
export type { UpstreamStatus } from "@/generated/UpstreamStatus";
export type { Worktree } from "@/generated/Worktree";
export { ApiError } from "./client";
export { keys } from "./keys";
export type { NavQuery } from "./nav";
export { queries } from "./queries";
export type { SearchOptions } from "./search";
