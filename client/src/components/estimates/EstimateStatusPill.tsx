import { cn } from "@/lib/utils";
import { ESTIMATE_STATUSES, getEstimateStatus, titleCaseStatus, type EstimateStatusTone } from "@shared/estimateStatus";
import { resolveStatusChip, type FieldStatusOption } from "@/lib/statusChip";

/**
 * The one estimate status pill (estimates revamp §1.2): soft tint, a dot, the
 * label in Title Case. Header, revisions list, list view and board all use it.
 *
 * A status from ESTIMATE_STATUSES takes its label and tone from there. A
 * status a company added in Field Settings takes its name and colour from
 * there (through the contrast-checked chip resolver).
 */
const TONE_CLASS: Record<EstimateStatusTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  action: "bg-status-action-bg text-status-action",
  warning: "bg-status-warning-bg text-status-warning",
  info: "bg-status-info-bg text-status-info",
  success: "bg-status-success-bg text-status-success",
};

export function EstimateStatusPill({
  status,
  options,
  className,
  "data-testid": testId,
}: {
  status: string | null | undefined;
  /** Field Settings options — only used for statuses outside the shared list. */
  options?: FieldStatusOption[];
  className?: string;
  "data-testid"?: string;
}) {
  // A standard key → the shared label. A key the company defined in Field
  // Settings (its own, or a legacy one like "working") → its configured name.
  // A legacy key with no Field Settings entry → the shared label it maps to.
  const raw = (status ?? "").trim().toLowerCase();
  const exact = ESTIMATE_STATUSES.some((s) => s.key === raw);
  const configured = options?.some((o) => o.key === status);
  const def = exact || !configured ? getEstimateStatus(status) : null;
  const base = cn(
    "inline-flex h-5 items-center gap-[5px] rounded-[5px] pl-[7px] pr-2 text-[11px] font-medium leading-none whitespace-nowrap",
    className,
  );
  const tid = testId ?? `pill-estimate-status-${def?.key ?? status ?? "draft"}`;
  const dot = <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />;

  if (def) {
    return (
      <span className={cn(base, TONE_CLASS[def.tone])} data-testid={tid} data-status={def.key}>
        {dot}
        {def.label}
      </span>
    );
  }

  const option = options?.find((o) => o.key === status);
  if (option && options) {
    const chip = resolveStatusChip(option.key, options);
    const style = chip.paint ? { backgroundColor: chip.paint.background, color: chip.paint.foreground } : undefined;
    return (
      <span
        className={cn(base, !chip.paint && (TONE_CLASS[chip.tone as EstimateStatusTone] ?? TONE_CLASS.neutral))}
        style={style}
        data-testid={tid}
        data-status={status ?? ""}
      >
        {dot}
        {titleCaseStatus(chip.label ?? option.name ?? option.key)}
      </span>
    );
  }

  return (
    <span className={cn(base, TONE_CLASS.neutral)} data-testid={tid} data-status={status ?? ""}>
      {dot}
      {titleCaseStatus(status) || "Draft"}
    </span>
  );
}
