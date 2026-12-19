import { useQuery } from "@tanstack/react-query";
import type { FieldOption } from "@shared/schema";

interface TaskFieldOptions { status: FieldOption[]; priority: FieldOption[]; labels: FieldOption[] }

const NONE: TaskFieldOptions = { status: [], priority: [], labels: [] };

/**
 * The status, priority and label choices for tasks, on their own: the full
 * field settings are far bigger than a task list needs to open. Cached under
 * "/api/field-categories" so a change in Field Settings refreshes these too.
 */
export function useTaskFieldOptions() {
  const { data, isLoading, isError } = useQuery<TaskFieldOptions>({
    queryKey: ["/api/field-categories", "task-options"],
    queryFn: async () => {
      const res = await fetch("/api/task-field-options", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch task options");
      return res.json();
    },
    // Someone else, or another tab, may have changed Field Settings.
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
  return { ...(data ?? NONE), isLoading, isError };
}
