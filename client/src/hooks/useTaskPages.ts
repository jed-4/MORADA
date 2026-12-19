import { useEffect, useMemo } from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import type { Task } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";

export interface TaskPage {
  items: Task[];
  total: number;
  counts: { open: number; overdue: number; recurringHidden: number };
  nextCursor: string | null;
}

/**
 * Tasks a page at a time. `upTo` keeps fetching by itself until that many are
 * loaded (a board or grouped list needs them all to be true); otherwise call
 * `more` as the list is scrolled.
 */
export function useTaskPages(query: string, { limit, upTo = 0, enabled = true }: { limit: number; upTo?: number; enabled?: boolean }) {
  const { data, isLoading, isError, isPlaceholderData, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = useInfiniteQuery({
    queryKey: ["/api/tasks", "page", query, limit],
    queryFn: ({ pageParam }): Promise<TaskPage> =>
      apiRequest(`/api/tasks?${query}&limit=${limit}${pageParam ? `&cursor=${pageParam}` : ""}`, "GET"),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  });
  const tasks = useMemo(() => {
    // A task added or finished between pages can shift one onto two of them.
    const seen = new Map<string, Task>();
    data?.pages.forEach((p) => p.items.forEach((t) => seen.set(t.id, t)));
    return Array.from(seen.values());
  }, [data]);
  const more = () => { if (hasNextPage && !isFetchingNextPage && !isPlaceholderData) void fetchNextPage(); };
  const wantsMore = enabled && hasNextPage && !isFetchingNextPage && !isFetchNextPageError && !isPlaceholderData && tasks.length < upTo;
  useEffect(() => { if (wantsMore) void fetchNextPage(); }, [wantsMore, fetchNextPage]);
  return {
    tasks, more, isLoading, isError, isFetchingMore: isFetchingNextPage,
    total: data?.pages[0]?.total ?? 0,
    counts: data?.pages[0]?.counts,
  };
}
