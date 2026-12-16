/**
 * A purchase order's status, as one pill. The colours walk the lifecycle:
 * Draft (grey outline) → Approved (primary plum) → Sent (blue-grey) →
 * Accepted (green) → Invoiced / Partially Paid / Paid (neutral-to-green
 * steps). Cancelled is muted (list amounts are struck through beside it).
 * Each has a dark-mode pair so it stays readable.
 */
import { cn } from "@/lib/utils";
import { PO_STATUS_LABELS } from "@shared/poStatus";

export const PO_STATUS_PILL_CLASSES: Record<string, string> = {
  draft: "border border-border bg-transparent text-muted-foreground",
  approved: "bg-[#87749A] text-white dark:bg-[#9C8AB0] dark:text-[#1E1A22]",
  sent: "bg-[#E3E8EE] text-[#3E4C5C] dark:bg-[#2B3440] dark:text-[#C9D3DE]",
  accepted: "bg-[#3B8160] text-white dark:bg-[#4E9A76] dark:text-[#0F1F17]",
  invoiced: "bg-[#ECEFEA] text-[#4A5A50] dark:bg-[#2A302C] dark:text-[#C3CEC6]",
  partially_paid: "bg-[#D6E9DD] text-[#2F5E45] dark:bg-[#22382B] dark:text-[#AFD5BD]",
  paid: "bg-[#BFDFCB] text-[#1F4D35] dark:bg-[#1D4430] dark:text-[#BDE3CB]",
  cancelled: "bg-muted text-muted-foreground/80",
};

export function POStatusPill({
  status,
  className,
  ...rest
}: { status: string | null | undefined; className?: string } & React.HTMLAttributes<HTMLSpanElement>) {
  const s = status ?? "draft";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap",
        PO_STATUS_PILL_CLASSES[s] ?? PO_STATUS_PILL_CLASSES.draft,
        className,
      )}
      data-status={s}
      {...rest}
    >
      {PO_STATUS_LABELS[s] ?? s.replace(/_/g, " ")}
    </span>
  );
}
