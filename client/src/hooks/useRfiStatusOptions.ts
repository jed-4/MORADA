import { useQuery } from "@tanstack/react-query";
import { FieldCategoryWithOptions } from "@shared/schema";

export interface RfiStatusOption {
  key: string;
  name: string;
  color: string;
}

/**
 * The statuses the database accepts (rfi_status enum in shared/schema.ts):
 * draft | submitted | under_review | answered | closed.
 *
 * Used whenever the company has no "rfi.status" list in Field Settings — which
 * is the normal case, since nothing seeds one. Before this fallback the status
 * dropdown on an RFI rendered EMPTY (blank trigger, no options), so a status
 * could never be changed, and the old defaults offered "sent" / "pending",
 * which the enum would have rejected anyway.
 *
 * Module scope so the array is stable across renders (RFIs.tsx memoises on it).
 */
const DEFAULT_RFI_STATUSES: RfiStatusOption[] = [
  { key: "draft", name: "Draft", color: "#6B7280" },
  { key: "submitted", name: "Sent", color: "#3B82F6" },
  { key: "under_review", name: "Under review", color: "#F59E0B" },
  { key: "answered", name: "Answered", color: "#10B981" },
  { key: "closed", name: "Closed", color: "#8B5CF6" },
];

export function useRfiStatusOptions() {
  const { data: fieldCategories = [], isLoading, isError } = useQuery<FieldCategoryWithOptions[]>({
    queryKey: ["/api/field-categories"],
  });

  const rfiStatusCategory = fieldCategories.find((cat) => cat.key === "rfi.status");
  const customOptions: RfiStatusOption[] = (rfiStatusCategory?.options ?? []).map((o) => ({
    key: o.key,
    name: o.name,
    color: o.color || "#6B7280",
  }));
  const statusOptions: RfiStatusOption[] = customOptions.length > 0 ? customOptions : DEFAULT_RFI_STATUSES;

  const statusMap = statusOptions.reduce((acc, option) => {
    acc[option.key] = option;
    return acc;
  }, {} as Record<string, RfiStatusOption>);

  const getStatusInfo = (statusKey: string): RfiStatusOption => {
    return (
      statusMap[statusKey] ||
      DEFAULT_RFI_STATUSES.find((s) => s.key === statusKey) || {
        key: statusKey,
        name: statusKey.replace(/[-_]/g, " ").replace(/\b\w/g, (l) => l.toUpperCase()),
        color: "#6B7280",
      }
    );
  };

  return {
    statusOptions,
    statusMap,
    getStatusInfo,
    isLoading,
    isError,
    /** True when the company has no custom list — the defaults are in use. */
    usingDefaults: customOptions.length === 0,
  };
}
