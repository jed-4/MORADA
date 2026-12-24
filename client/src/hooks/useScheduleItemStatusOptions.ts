import { useQuery } from "@tanstack/react-query";
import { type FieldCategoryWithOptions } from "@shared/schema";

const NONE: FieldCategoryWithOptions["options"] = [];

/** The company's schedule item statuses, as set up in Field Settings. The only place their names and colours come from. */
export function useScheduleItemStatusOptions() {
  const { data } = useQuery<FieldCategoryWithOptions[]>({ queryKey: ["/api/field-categories"] });
  return { statusOptions: data?.find((c) => c.key === "schedule_item.status")?.options ?? NONE };
}
