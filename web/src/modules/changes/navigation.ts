"use client";

import { useCallback } from "react";

import { useLocationParam, useNavigate } from "@/lib/state/location";

import type { ChangeGroup } from "./types";

/** The changed file under review in the Changes view (`change`); null means the first one. */
export function useReviewedPath() {
  return useLocationParam("change");
}

/** The side bar group the file under review was opened from (`changeGroup`); null means its first group. */
export function useReviewedGroup() {
  return useLocationParam("changeGroup") as ChangeGroup | null;
}

/** Review another changed file, as one group shows it (switches to the Changes view if needed). */
export function useReview() {
  const navigate = useNavigate();
  return useCallback(
    (path: string, group: ChangeGroup | null = null) =>
      navigate(
        { change: path, changeGroup: group, commit: null, commitTree: null, detailPath: null, revision: null },
        "/changes",
      ),
    [navigate],
  );
}
