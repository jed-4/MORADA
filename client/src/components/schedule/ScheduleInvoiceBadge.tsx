import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Receipt } from "lucide-react";
import { useProject } from "@/contexts/ProjectContext";
import { usePermission } from "@/hooks/use-permission";
import { SCHEDULE_INVOICES_KEY } from "@shared/scheduleVisibility";
import { cn } from "@/lib/utils";

/** A client invoice linked to a schedule item (client_invoices.schedule_item_id). */
export interface ScheduleInvoiceLink {
  scheduleItemId: string;
  invoiceId: string;
  invoiceNumber: string | null;
  name: string;
  status: string;
  totalAmount: number;
}

export const scheduleInvoiceLinksKey = (projectId: string | undefined) => [`/api/projects/${projectId}/schedule-invoice-links`];

/**
 * The job's invoices linked to schedule items, by item. Only fetched for people
 * whose role includes "View Schedule Invoices" — the server refuses everyone else, and
 * the schedule payload itself never carries invoice details.
 */
export function useScheduleInvoiceLinks(projectIdOverride?: string) {
  const { currentProject } = useProject();
  const projectId = projectIdOverride ?? (currentProject && !currentProject.isBusiness ? currentProject.id : undefined);
  const canView = usePermission(SCHEDULE_INVOICES_KEY, "view");
  const { data = [] } = useQuery<ScheduleInvoiceLink[]>({
    queryKey: scheduleInvoiceLinksKey(projectId),
    enabled: !!projectId && canView,
  });
  const byItem = useMemo(() => {
    const map = new Map<string, ScheduleInvoiceLink[]>();
    for (const l of data) map.set(l.scheduleItemId, [...(map.get(l.scheduleItemId) ?? []), l]);
    return map;
  }, [data]);
  return { projectId, canView, byItem };
}

const shortMoney = (cents: number) => {
  const d = Math.abs(cents) / 100;
  return d >= 1000 ? `$${Math.round(d / 1000)}k` : `$${Math.round(d)}`;
};
const STATUS_LABEL: Record<string, string> = { draft: "Draft", approved: "Approved", sent: "Sent", partial: "Part paid", paid: "Paid", overdue: "Overdue" };

/** "Claim 3 · $174k · Draft". */
export const invoiceLinkText = (l: { invoiceNumber: string | null; name: string; totalAmount: number; status: string }) =>
  `${l.invoiceNumber || l.name || "Invoice"} · ${shortMoney(l.totalAmount)} · ${STATUS_LABEL[l.status] ?? l.status}`;

/** The job's claims tied to one schedule item, as "6702-CI-06 · $29k" chips that open them. Or nothing. */
export function ScheduleItemInvoiceBadges({ itemId, className }: { itemId: string; className?: string }) {
  const { projectId, byItem } = useScheduleInvoiceLinks();
  const links = byItem.get(itemId);
  if (!projectId || !links?.length) return null;
  return (
    <>
      {links.map((l) => (
        <Link
          key={l.invoiceId}
          href={`/projects/${projectId}/client-invoices/${l.invoiceId}`}
          onClick={(e) => e.stopPropagation()}
          title={`${invoiceLinkText(l)} · ${l.name}. Claimed when this item finishes.`}
          className={cn("inline-flex h-[18px] flex-shrink-0 items-center gap-1 whitespace-nowrap rounded border border-[#E2D9EB] bg-[#F5F2F8] px-1.5 text-[10.5px] leading-none text-[#5E4479] hover:underline dark:border-primary/40 dark:bg-primary/20 dark:text-[#D5CAE0]", className)}
          data-testid={`badge-schedule-invoice-${l.invoiceId}`}
        >
          <Receipt className="h-2.5 w-2.5" />
          {l.invoiceNumber || l.name || "Invoice"} · {shortMoney(l.totalAmount)}
        </Link>
      ))}
    </>
  );
}
