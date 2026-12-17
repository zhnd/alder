import { QueryCache, QueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ApiError } from "@/api";
import { useLocationStore } from "@/lib/state/location";
import { usePreferences } from "@/lib/state/preferences";
import { useHydrated } from "@/lib/state/storage";
import { useCommentsStore } from "@/modules/changes/comments-store";
import { useReviewedStore } from "@/modules/changes/reviewed-store";
import { useDraftStore } from "@/modules/files/draft-store";
import { useEditorStore } from "@/modules/files/editor-store";
import { useGitViewStore } from "@/modules/git/git-view-store";
import { useSearchStore } from "@/modules/search/search-store";

import { noticeFound, noticeMissing } from "./missing-store";
import { useProjectTabs } from "./project-tabs-store";
import { useProjects } from "./projects-store";
import { useSession } from "./session-store";
import { useWorktreeTabs } from "./worktree-tabs-store";

export function useService() {
  const [client] = useState(() => {
    const client: QueryClient = new QueryClient({
      // a request that finds its project or worktree gone puts a notice in place of the view
      queryCache: new QueryCache({
        onError: (error, query) => noticeMissing(error, query, client),
        onSuccess: (_, query) => noticeFound(query),
      }),
      defaultOptions: {
        queries: {
          // Freshness comes from the change stream (events.ts), not polling.
          staleTime: Infinity,
          // Reclaim inactive file/diff/patch/path payloads after 30 s instead of the 5 min default;
          // active mounted views stay pinned regardless of gcTime.
          gcTime: 30_000,
          refetchOnWindowFocus: false,
          // once, but not when the app says the project or worktree is gone
          retry: (failures, error) => failures < 1 && !(error instanceof ApiError && error.code),
        },
      },
    });
    return client;
  });
  // The saved stores load from the app asynchronously: render once they
  // all have, so nothing flashes its defaults first (zustand docs, "useHydration").
  const preferences = useHydrated(usePreferences);
  const projects = useHydrated(useProjects);
  const session = useHydrated(useSession);
  const editor = useHydrated(useEditorStore);
  const drafts = useHydrated(useDraftStore);
  const reviewed = useHydrated(useReviewedStore);
  const comments = useHydrated(useCommentsStore);
  const gitView = useHydrated(useGitViewStore);
  const search = useHydrated(useSearchStore);
  const worktreeTabs = useHydrated(useWorktreeTabs);
  const projectTabs = useHydrated(useProjectTabs);
  const location = useHydrated(useLocationStore);
  const hydrated = !!(
    preferences &&
    projects &&
    session &&
    editor &&
    drafts &&
    reviewed &&
    comments &&
    gitView &&
    search &&
    worktreeTabs &&
    projectTabs &&
    location
  );
  return { client, hydrated };
}
