import { queryClient } from "@/lib/queryClient";
import type { Schedule, ScheduleItem } from "@shared/schema";

const SCHEDULE_PATH = /^\/projects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/schedule\/?$/i;

export const projectScheduleKey = (projectId: string | undefined, category: string) =>
  ["/api/projects", projectId, "schedule", { category }] as const;

/**
 * A project's schedule. The first time, the items come with it: asking for
 * them only once the schedule's id was known made opening the page two waits
 * in a row.
 */
export async function fetchProjectSchedule(projectId: string, category: string): Promise<Schedule | null> {
  const first = !queryClient.getQueryData(projectScheduleKey(projectId, category));
  const res = await fetch(`/api/projects/${projectId}/schedule?category=${category}${first ? "&include=items" : ""}`, { credentials: "include" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to fetch schedule");
  const { items, ...row } = await res.json();
  if (Array.isArray(items)) queryClient.setQueryData<ScheduleItem[]>([`/api/schedules/${row.id}/items`], items);
  return row;
}

/**
 * A tab opened straight onto a schedule. Left to itself everything queues:
 * the sign-in check, then the project page's code, then the schedule's, then
 * its data. None needs the one before, so they all start here, as a proposal
 * does (proposalWarmup.ts). The server still decides who may read what.
 */
export function warmScheduleFromUrl(pathname: string = window.location.pathname): void {
  const projectId = SCHEDULE_PATH.exec(pathname)?.[1];
  if (!projectId) return;
  const quiet = () => {};
  import("@/pages/Dashboard").catch(quiet);
  import("@/pages/Schedule").catch(quiet);
  queryClient
    .prefetchQuery({ queryKey: projectScheduleKey(projectId, "construction"), queryFn: () => fetchProjectSchedule(projectId, "construction") })
    .catch(quiet);
  // The statuses, which every row is drawn with.
  queryClient.prefetchQuery({ queryKey: ["/api/field-categories"] }).catch(quiet);
}
