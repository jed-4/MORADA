import { builtinStatusRows } from "@shared/estimateStatusList";
import { cn } from "@/lib/utils";
import { ESTIMATE_STATUSES, canonicalEstimateStatus, getEstimateStatus, resolveEstimateStatusKey, titleCaseStatus, type EstimateStatusTone } from "@shared/estimateStatus";
import { resolveStatusChip, type FieldStatusOption } from "@/lib/statusChip";
import { HEADER_CHIP, HEADER_CHIP_DOT } from "./HeaderChip";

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
/** The chip variant keeps the grey ground; only the dot carries the tone. */
export const ESTIMATE_STATUS_DOT_CLASS: Record<EstimateStatusTone, string> = {
  neutral: "bg-[#898680]",
  action: "bg-status-action",
  warning: "bg-status-warning",
  info: "bg-status-info",
  success: "bg-status-success",
};

export function EstimateStatusPill({
  status,
  options,
  className,
  variant = "pill",
  "data-testid": testId,
}: {
  status: string | null | undefined;
  /** Field Settings options — only used for statuses outside the shared list. */
  options?: FieldStatusOption[];
  className?: string;
  /** "chip": the header's shared grey chip with a coloured dot (round 2 §4). */
  variant?: "pill" | "chip";
  "data-testid"?: string;
}) {
  const chip = variant === "chip";
  // A standard key → the shared label. A key the company defined in Field
  // Settings (its own, or a legacy one like "working") → its configured name.
  // A legacy key with no Field Settings entry → the shared label it maps to.
  const raw = (status ?? "").trim().toLowerCase();
  const exact = ESTIMATE_STATUSES.some((s) => s.key === raw);
  const configured = options?.some((o) => o.key === status);
  // Archived and Contract are lifecycle states, never a company's own name:
  // a Field Settings "Archive" reads as "Archived" (round 3 §5).
  const lifecycleKey = ["archived", "contract"].includes(canonicalEstimateStatus(status));
  // A legacy key the company renamed to a working stage ("locked" → "Sent")
  // reads as that stage — the same answer the board and filter use (round 5).
  const renamed = options ? resolveEstimateStatusKey(status, options) : null;
  const def = renamed && renamed !== canonicalEstimateStatus(status)
    ? getEstimateStatus(renamed)
    : exact || !configured || lifecycleKey ? getEstimateStatus(status) : null;
  const base = cn(
    chip ? HEADER_CHIP : "inline-flex h-5 items-center gap-[5px] rounded-[5px] pl-[7px] pr-2 text-[11px] font-medium leading-none whitespace-nowrap",
    className,
  );
  const toneClass = (tone: EstimateStatusTone) => (chip ? "" : TONE_CLASS[tone]);
  const dotFor = (tone: EstimateStatusTone, color?: string) => (
    <span
      aria-hidden
      className={cn(HEADER_CHIP_DOT, chip ? (color ? "" : ESTIMATE_STATUS_DOT_CLASS[tone]) : "bg-current")}
      style={chip && color ? { backgroundColor: color } : undefined}
    />
  );
  const tid = testId ?? `pill-estimate-status-${def?.key ?? status ?? "draft"}`;

  if (def) {
    // Round 9b §4: a built-in keeps its key and tone; the company may rename it
    // and give its dot a colour (Field Settings → Estimate Statuses).
    const own = options ? builtinStatusRows(options).find((r) => r.key === def.key) : null;
    return (
      <span className={cn(base, toneClass(def.tone))} data-testid={tid} data-status={def.key}>
        {dotFor(def.tone, own?.color ?? undefined)}
        {own?.label ?? def.label}
      </span>
    );
  }

  const option = options?.find((o) => o.key === status);
  if (option && options) {
    const resolved = resolveStatusChip(option.key, options);
    const tone = (TONE_CLASS[resolved.tone as EstimateStatusTone] ? resolved.tone : "neutral") as EstimateStatusTone;
    const style = !chip && resolved.paint ? { backgroundColor: resolved.paint.background, color: resolved.paint.foreground } : undefined;
    return (
      <span
        className={cn(base, !resolved.paint && toneClass(tone))}
        style={style}
        data-testid={tid}
        data-status={status ?? ""}
      >
        {dotFor(tone, resolved.paint?.foreground)}
        {titleCaseStatus(resolved.label ?? option.name ?? option.key)}
      </span>
    );
  }

  return (
    <span className={cn(base, toneClass("neutral"))} data-testid={tid} data-status={status ?? ""}>
      {dotFor("neutral")}
      {titleCaseStatus(status) || "Draft"}
    </span>
  );
}
