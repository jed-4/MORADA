import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { type FieldCategoryWithOptions } from "@shared/schema";
import { taskStatusLabel } from "@shared/taskStatusLabel";

export function useTaskStatusOptions() {
  const { data: fieldCategories = [], isLoading, isError } = useQuery<FieldCategoryWithOptions[]>({
    queryKey: ["/api/field-categories"],
  });
  
  // Stable between renders: callbacks and memos downstream depend on it.
  const statusOptions = useMemo(
    () => fieldCategories.find(cat => cat.key === "task.status")?.options ?? [],
    [fieldCategories],
  );
  
  // Create lookup maps for easy access
  const statusMap = statusOptions.reduce((acc, option) => {
    acc[option.key] = option;
    return acc;
  }, {} as Record<string, typeof statusOptions[0]>);
  
  // Fallback status data for loading/missing states
  const defaultStatuses = {
    "todo": { key: "todo", name: "To Do", color: "#6B7280" },
    "in-progress": { key: "in-progress", name: "In Progress", color: "#F59E0B" },
    "done": { key: "done", name: "Done", color: "#10B981" }
  };
  
  const getStatusInfo = (statusKey: string) => {
    return statusMap[statusKey] || defaultStatuses[statusKey as keyof typeof defaultStatuses] || {
      key: statusKey,
      // Never the raw key: an orphaned custom option reads "Unknown status".
      name: taskStatusLabel(statusKey, statusOptions),
      color: "#6B7280"
    };
  };
  
  return {
    statusOptions,
    statusMap,
    getStatusInfo,
    isLoading,
    isError,
    hasLoadedButNoOptions: !isLoading && !isError && statusOptions.length === 0
  };
}