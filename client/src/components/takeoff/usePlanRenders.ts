/**
 * The pre-rendered page images for a take-off plan (revamp §4.6).
 *
 * While the server is still rendering (or hasn't started — the first ask
 * queues it), this polls every few seconds; once the images are ready or the
 * render failed it stops. Callers fall back to pdf.js whenever a page has no
 * image, so a slow or failed render never blocks anything.
 */
import { useQuery } from "@tanstack/react-query";
import type { RenderedImage, TakeoffRenderManifest, TakeoffRendersResponse } from "@shared/takeoffRenders";

const POLL_MS = 3000;
/** Stop polling after ~3 minutes; pdf.js carries on regardless. */
const MAX_POLLS = 60;

export const planRendersKey = (projectId: string, planId: string) =>
  [`/api/projects/${projectId}/takeoff/plans/${planId}/renders`] as const;

export function usePlanRenders(projectId: string, planId: string) {
  const q = useQuery<TakeoffRendersResponse>({
    queryKey: planRendersKey(projectId, planId),
    staleTime: 60_000,
    refetchInterval: (query) => {
      const d = query.state.data;
      if (d && (d.status === "ready" || d.status === "failed")) return false;
      return query.state.dataUpdateCount < MAX_POLLS ? POLL_MS : false;
    },
  });
  return q.data ?? null;
}

/** Thumbnail / preview for one page, or null (use pdf.js). */
export function pageImage(
  renders: TakeoffRendersResponse | null,
  pageNumber: number,
  kind: "thumb" | "preview",
): RenderedImage | null {
  if (!renders || renders.status !== "ready") return null;
  const p = renders.pages.find((x) => x.pageNumber === pageNumber);
  return p ? p[kind] : null;
}

/** True when every page of the plan has images, so pdf.js isn't needed for thumbnails. */
export function allPagesRendered(renders: TakeoffRendersResponse | null): renders is TakeoffRenderManifest {
  return !!renders && renders.status === "ready" && renders.pageCount > 0 && renders.pages.length === renders.pageCount;
}
