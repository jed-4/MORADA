import { useTaskFieldOptions } from "@/hooks/useTaskFieldOptions";
import { companyTaskStatus } from "@shared/taskStatus";
import { taskStatusLabel } from "@shared/taskStatusLabel";

export function useTaskStatusOptions() {
  const { status: statusOptions, isLoading, isError } = useTaskFieldOptions();

  // Create lookup maps for easy access
  const statusMap = statusOptions.reduce((acc, option) => {
    acc[option.key] = option;
    return acc;
  }, {} as Record<string, typeof statusOptions[0]>);
  
  // The company's own option, whatever spelling the task carries. Nothing is
  // made up: before the options load there's a name and no colour of its own.
  const getStatusInfo = (statusKey: string) => {
    const key = companyTaskStatus(statusKey, statusOptions);
    return statusMap[key] || { key, name: taskStatusLabel(key, statusOptions), color: "#6B7280" };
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