/**
 * Round 9 (Figma 4b): the Labour tab on a phone — read-only. The shared
 * category picker and header (CategoryRail), the same chips as desktop
 * (read-only), and a plain Item | Hours list.
 *
 * Reads only, through the Labour tab's own cache: the bundle is loaded with
 * prefetchLabour (the page's fetcher, so its include= param and the cache
 * entries it fills are identical), and the categories / tasks queries use the
 * page's keys.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { labourEstimateKey, prefetchLabour } from "@/pages/LabourEstimate";
import { defaultLabourLayout, labourStatusLabel, type LabourLayout } from "@shared/labourLayout";
import { labourCategoryStatus } from "@shared/detailCategory";
import type { LabourEstimate, LabourEstimateTask } from "@shared/schema";
import { CategoryHeader, CategoryPhonePicker } from "./CategoryRail";
import { CategoryRequiredChip, CategoryStatusChip } from "./CategoryChips";
import { TableSkeleton } from "./TableSkeleton";
import {
  defaultGroupKey,
  labourChipText,
  labourTaskHoursText,
  phoneLabourItems,
  type PhoneLabourCategory,
} from "./phoneCategoryModel";

const LABOUR_INFO = "Shared across all revisions of this project";

/** GET only; throws on a non-2xx so the query errors instead of rendering an error body. */
async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(`${r.status}: ${r.statusText}`);
  return r.json();
}

const EMPTY = "No labour yet — open on desktop to set it up.";

export function PhoneLabourList({ projectId }: { projectId: string }) {
  // The Labour page's bundle (one GET, fills the categories + tasks caches too).
  useEffect(() => { if (projectId) prefetchLabour(projectId); }, [projectId]);
  const { data: estimate, status: estimateStatus } = useQuery<LabourEstimate | null>({
    queryKey: labourEstimateKey(projectId),
    enabled: false, // filled by prefetchLabour above
  });
  // The company's Labour status labels (LabourEstimate's labourMetaKey; filled by the bundle).
  const { data: meta } = useQuery<{ layout: LabourLayout }>({
    queryKey: ["/api/projects", projectId, "labour-estimate", "meta"],
    enabled: false,
  });
  const layout = meta?.layout ?? defaultLabourLayout();

  const { data: categories = [], isLoading: catsLoading, isError: catsError } = useQuery<(PhoneLabourCategory & { totalHours: number })[]>({
    queryKey: ["/api/labour-estimates", estimate?.id, "categories"],
    queryFn: () => getJson(`/api/labour-estimates/${estimate!.id}/categories`),
    enabled: !!estimate?.id,
  });

  const { required, notRequired } = phoneLabourItems(categories);
  const [picked, setPicked] = useState("");
  const all = [...required, ...notRequired];
  const current = all.find((c) => c.key === picked) ?? all.find((c) => c.key === defaultGroupKey(required, notRequired));
  const currentCat = categories.find((c) => c.id === current?.key);

  const { data: tasks = [], isLoading: tasksLoading } = useQuery<LabourEstimateTask[]>({
    queryKey: ["/api/labour-estimate-categories", current?.key ?? null, "tasks"],
    queryFn: () => getJson(`/api/labour-estimate-categories/${current!.key}/tasks`),
    enabled: !!current?.key,
  });

  const muted = "text-[#6B6561] dark:text-[#A39E98]";
  if (estimateStatus === "pending" || (estimate?.id && catsLoading)) {
    return <div className="pt-2"><TableSkeleton rows={6} testId="phone-labour-skeleton" /></div>;
  }
  if (estimateStatus === "error" || catsError) {
    return <p className={cn("px-4 py-8 text-center text-[13px]", muted)} data-testid="phone-labour-error">Couldn't load Labour — try again in a moment.</p>;
  }
  if (!estimate || !current || !currentCat) {
    return <p className={cn("px-4 py-8 text-center text-[13px]", muted)} data-testid="phone-labour-empty">{EMPTY}</p>;
  }

  const statusKey = labourCategoryStatus(currentCat.status);
  return (
    <div className="min-w-0" data-testid="phone-labour">
      <div className="px-4 pt-3">
        <CategoryPhonePicker
          items={required}
          notRequired={notRequired}
          selectedKey={current.key}
          onSelect={setPicked}
          testIdPrefix="phone-labour"
        />
      </div>
      <div className="mx-4 mt-3 min-w-0 overflow-hidden rounded-lg border border-[#E5E2DC] bg-card dark:border-[#36332F]">
        <CategoryHeader
          testIdPrefix="phone-labour"
          title={current.name}
          muted={!current.required}
          chip={labourChipText(current.hours)}
          chipStruck={!current.required}
          info={LABOUR_INFO}
          right={
            <>
              {current.required && (
                <CategoryStatusChip
                  complete={statusKey === "complete"}
                  label={labourStatusLabel(layout, statusKey)}
                  testId="phone-labour-category-status"
                />
              )}
              <CategoryRequiredChip required={current.required} onChange={() => {}} readOnly testId="phone-labour-category-required" />
            </>
          }
        />
        <div className="flex h-8 items-center border-y border-[#E5E2DC] px-5 text-[11px] font-medium uppercase tracking-wide text-[#898680] dark:border-[#36332F] dark:text-[#A39E98]">
          <span className="min-w-0 flex-1">Item</span>
          <span className="flex-shrink-0">Hours</span>
        </div>
        {tasksLoading ? (
          <TableSkeleton rows={4} testId="phone-labour-tasks-skeleton" />
        ) : tasks.length === 0 ? (
          <p className="px-5 py-4 text-[13px] text-[#898680] dark:text-[#A39E98]">No items in this category.</p>
        ) : (
          tasks.map((t) =>
            t.subHeading ? (
              <div key={t.id} className="flex h-8 items-end border-b border-[#E5E2DC] px-5 pb-1 text-[11px] font-medium uppercase tracking-wide text-[#898680] dark:border-[#36332F] dark:text-[#A39E98]" data-testid={`phone-labour-subheading-${t.id}`}>
                <span className="min-w-0 truncate">{t.subHeading}</span>
              </div>
            ) : (
              <div key={t.id} className="flex h-11 items-center gap-3 border-b border-[#E5E2DC] px-5 last:border-b-0 dark:border-[#36332F]" data-testid={`phone-labour-row-${t.id}`}>
                <span className={cn("min-w-0 flex-1 truncate text-[13px]", current.required ? "text-[#2C2825] dark:text-foreground" : "text-[#898680] dark:text-[#A39E98]")} title={t.description}>
                  {t.description || "—"}
                </span>
                <span className="flex-shrink-0 text-[13px] tabular-nums text-[#6B6561] dark:text-[#A39E98]">{labourTaskHoursText(t)}</span>
              </div>
            ),
          )
        )}
      </div>
    </div>
  );
}
