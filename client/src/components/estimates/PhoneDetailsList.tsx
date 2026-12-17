/**
 * Round 9 (Figma 4b): the Details tab on a phone — read-only. The shared
 * category picker and header (CategoryRail), the same chips as desktop
 * (read-only), and a plain list of items with their Required tick.
 * Reads only: the same query keys as EstimateEnotes, so the caches are shared.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { CategoryHeader, CategoryPhonePicker } from "./CategoryRail";
import { CategoryRequiredChip, CategoryStatusChip } from "./CategoryChips";
import { TableSkeleton } from "./TableSkeleton";
import {
  defaultGroupKey,
  detailChipText,
  detailItemMuted,
  detailItemTicked,
  phoneDetailGroups,
  type PhoneCategoryState,
  type PhoneDetailRow,
} from "./phoneCategoryModel";

const DETAILS_INFO = "This revision's Details. Each revision keeps its own copy.";

/** GET only; throws on a non-2xx so the query errors instead of rendering an error body. */
async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(`${r.status}: ${r.statusText}`);
  return r.json();
}

/** The read-only Required tick (plum fill when ticked). */
export function PhoneTick({ checked, testId }: { checked: boolean; testId?: string }) {
  return (
    <span
      role="img"
      aria-label={checked ? "Required" : "Not required"}
      className={cn(
        "flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-[4px] border",
        checked ? "border-[#87749A] bg-[#87749A] text-white" : "border-[#C9C4BD] bg-card dark:border-[#5A5550]",
      )}
      data-testid={testId}
      data-checked={checked ? "true" : "false"}
    >
      {checked && <Check className="h-3 w-3" strokeWidth={3} />}
    </span>
  );
}

export function PhoneDetailsList({ estimateId }: { estimateId: string }) {
  // Same keys as EstimateEnotes (enotesKey / catStateKey) and prefetchDetails.
  const enotesKey = ["/api/estimates", estimateId, "enotes"];
  const { data: rows = [], isLoading, isError } = useQuery<PhoneDetailRow[]>({
    queryKey: enotesKey,
    queryFn: () => getJson<PhoneDetailRow[]>(`/api/estimates/${estimateId}/enotes`),
    enabled: !!estimateId,
  });
  const catStateKey = ["/api/estimates", estimateId, "enotes", "category-state"];
  const { data: catState = [] } = useQuery<PhoneCategoryState[]>({
    queryKey: catStateKey,
    queryFn: () => getJson<PhoneCategoryState[]>(`/api/estimates/${estimateId}/enotes/category-state`),
    enabled: !!estimateId,
  });

  const { required, notRequired } = phoneDetailGroups(rows, catState);
  const [picked, setPicked] = useState("");
  const all = [...required, ...notRequired];
  const current = all.find((g) => g.key === picked) ?? all.find((g) => g.key === defaultGroupKey(required, notRequired));

  if (isLoading) return <div className="pt-2"><TableSkeleton rows={6} testId="phone-details-skeleton" /></div>;
  if (isError) return <p className="px-4 py-8 text-center text-[13px] text-[#6B6561] dark:text-[#A39E98]" data-testid="phone-details-error">Couldn't load Details — try again in a moment.</p>;
  if (!current) {
    return <p className="px-4 py-8 text-center text-[13px] text-[#6B6561] dark:text-[#A39E98]" data-testid="phone-details-empty">No Details yet — open on desktop to set them up.</p>;
  }

  const toItem = (g: typeof current) => ({ key: g.key, name: g.name, status: g.status, right: g.right });
  return (
    <div className="min-w-0" data-testid="phone-details">
      <div className="px-4 pt-3">
        <CategoryPhonePicker
          items={required.map(toItem)}
          notRequired={notRequired.map(toItem)}
          selectedKey={current.key}
          onSelect={setPicked}
          testIdPrefix="phone-details"
        />
      </div>
      <div className="mx-4 mt-3 min-w-0 overflow-hidden rounded-lg border border-[#E5E2DC] bg-card dark:border-[#36332F]">
        <CategoryHeader
          testIdPrefix="phone-details"
          title={current.name}
          muted={!current.required}
          chip={detailChipText(current.done, current.total)}
          info={DETAILS_INFO}
          right={
            <>
              {current.required && (
                <CategoryStatusChip
                  complete={current.status === "complete"}
                  label={current.status === "complete" ? "Complete" : "Not complete"}
                  testId="phone-details-category-status"
                />
              )}
              <CategoryRequiredChip required={current.required} onChange={() => {}} readOnly testId="phone-details-category-required" />
            </>
          }
        />
        <div className="flex h-8 items-center border-y border-[#E5E2DC] px-5 text-[11px] font-medium uppercase tracking-wide text-[#898680] dark:border-[#36332F] dark:text-[#A39E98]">
          <span className="min-w-0 flex-1">Item</span>
          <span className="flex-shrink-0">Required</span>
        </div>
        {current.rows.length === 0 ? (
          <p className="px-5 py-4 text-[13px] text-[#898680] dark:text-[#A39E98]">No items in this category.</p>
        ) : (
          current.rows.map((r) => {
            const muted = detailItemMuted(current.required, r);
            const name = String(r.categoryName ?? "").trim();
            return (
              <div key={r.id} className="flex h-11 items-center gap-3 border-b border-[#E5E2DC] px-5 last:border-b-0 dark:border-[#36332F]" data-testid={`phone-details-row-${r.id}`}>
                <span className={cn("min-w-0 flex-1 truncate text-[13px]", muted ? "text-[#898680] dark:text-[#A39E98]" : "text-[#2C2825] dark:text-foreground")} title={name}>
                  {name || "—"}
                </span>
                <PhoneTick checked={detailItemTicked(r)} testId={`phone-details-tick-${r.id}`} />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
