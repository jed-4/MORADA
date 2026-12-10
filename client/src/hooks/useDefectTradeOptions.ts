import { useQuery } from "@tanstack/react-query";
import type { FieldOption } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";

export function useDefectTradeOptions() {
  const { data } = useQuery<FieldOption[]>({
    // Under "/api/field-options" so an edit in Field Settings refreshes it.
    queryKey: ["/api/field-options", "defect.trade"],
    queryFn: () => apiRequest("/api/field-options?categoryKey=defect.trade", "GET"),
  });

  return data?.map((option) => ({
    value: option.key,
    label: option.name,
    color: option.color || "000000",
  })) || [];
}
