import { useQuery } from "@tanstack/react-query";
import { type FieldCategoryWithOptions } from "@shared/schema";
import { FileEdit, Eye, CheckCircle2, LockKeyhole, ShoppingCart, PackageCheck, LucideIcon } from "lucide-react";

export interface SelectionStatusOption {
  key: string;
  name: string;
  color: string;
  icon: LucideIcon;
  description: string;
  bgClass: string;
  textClass: string;
  isTerminal?: boolean;
}

const defaultStatuses: Record<string, SelectionStatusOption> = {
  draft: {
    key: "draft",
    name: "Draft",
    color: "#6B7280",
    icon: FileEdit,
    description: "Selection is being prepared, not visible to clients",
    bgClass: "bg-muted",
    textClass: "text-secondary"
  },
  open: {
    key: "open",
    name: "Open",
    color: "#3B82F6",
    icon: Eye,
    description: "Selection is open for client to view and choose",
    bgClass: "bg-blue-100 dark:bg-blue-900/30",
    textClass: "text-status-info dark:text-blue-400"
  },
  pending_client: {
    key: "pending_client",
    name: "Pending client",
    color: "#3B82F6",
    icon: Eye,
    description: "Waiting for the client to approve",
    bgClass: "bg-status-info-bg",
    textClass: "text-status-info"
  },
  pending_builder: {
    key: "pending_builder",
    name: "Pending builder",
    color: "#D5B772",
    icon: Eye,
    description: "The client has approved; waiting for the team",
    bgClass: "bg-status-warning-bg",
    textClass: "text-status-warning"
  },
  approved: {
    key: "approved",
    name: "Approved",
    color: "#10B981",
    icon: CheckCircle2,
    description: "Client has approved their selection",
    bgClass: "bg-green-100 dark:bg-green-900/30",
    textClass: "text-status-success dark:text-green-400"
  },
  completed: {
    key: "completed",
    name: "Completed",
    color: "#8B5CF6",
    icon: LockKeyhole,
    description: "Selection is complete and finalized",
    bgClass: "bg-purple-100 dark:bg-purple-900/30",
    textClass: "text-purple-600 dark:text-purple-400"
  },
  ordered: {
    key: "ordered",
    name: "Ordered",
    color: "#4a90d4",
    icon: ShoppingCart,
    description: "Selection has been converted to a Purchase Order",
    bgClass: "bg-[#4a90d4]/10 dark:bg-[#4a90d4]/20",
    textClass: "text-[#4a90d4]",
    isTerminal: true,
  },
  received: {
    key: "received",
    name: "Received",
    color: "#68b088",
    icon: PackageCheck,
    description: "Ordered item has been received on site",
    bgClass: "bg-[#68b088]/10 dark:bg-[#68b088]/20",
    textClass: "text-[#68b088]",
    isTerminal: true,
  },
};

export function useSelectionStatusOptions() {
  const { data: fieldCategories = [], isLoading, isError } = useQuery<FieldCategoryWithOptions[]>({
    queryKey: ["/api/field-categories"],
  });
  
  const statusCategory = fieldCategories.find(cat => cat.key === "selection.status");
  const apiStatusOptions = statusCategory?.options || [];
  
  const statusOptions: SelectionStatusOption[] = Object.keys(defaultStatuses).map(key => {
    const apiOption = apiStatusOptions.find(opt => opt.key === key);
    const defaults = defaultStatuses[key];
    return {
      ...defaults,
      name: apiOption?.name || defaults.name,
      color: apiOption?.color || defaults.color,
    };
  });
  
  const statusMap = statusOptions.reduce((acc, option) => {
    acc[option.key] = option;
    return acc;
  }, {} as Record<string, SelectionStatusOption>);
  
  const getStatusInfo = (statusKey: string): SelectionStatusOption => {
    return statusMap[statusKey] || defaultStatuses.draft;
  };
  
  const getStatusLabel = (statusKey: string): string => {
    return getStatusInfo(statusKey).name;
  };
  
  const getStatusColorClass = (statusKey: string): string => {
    const info = getStatusInfo(statusKey);
    return `${info.bgClass} ${info.textClass}`;
  };
  
  return {
    statusOptions,
    statusMap,
    getStatusInfo,
    getStatusLabel,
    getStatusColorClass,
    isLoading,
    isError,
    defaultStatuses
  };
}
