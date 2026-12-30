/**
 * The pieces every RFQ screen shares: reading the data, the paths, and how a
 * status, a date and a difference against the estimate look.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useDefectTradeOptions } from "@/hooks/useDefectTradeOptions";
import { cn } from "@/lib/utils";
import { formatCents, type Cents } from "@shared/money";
import {
  formatRfqDate, rfqEstimateCents, rfqFigures, rfqNumberText, sumRfqItemsCents, supplierRfqs, SUPPLIER_STATUS_LABEL,
  type RfqFigures, type SupplierRfq, type SupplierRfqStatus,
} from "@shared/rfqSummary";
import { isPastDue, RFQ_STATUS_LABEL } from "@shared/rfqStatus";
import type { Rfq, RfqItem, RfqQuote, RfqRecipient } from "@shared/schema";

// ── data ──────────────────────────────────────────────────────────────────

export interface RfqBundle { rfq: Rfq; items: RfqItem[]; recipients: RfqRecipient[]; quotes: RfqQuote[] }

/** Every RFQ query sits under "/api/rfqs", so one call refreshes them all. */
export function refreshRfqs() {
  queryClient.invalidateQueries({ queryKey: ["/api/rfqs"] });
  queryClient.invalidateQueries({ queryKey: ["/api/rfq-quotes"] });
  queryClient.invalidateQueries({ queryKey: ["/api/rfq-recipients"] });
}

export function useRfqBundle(id: string | undefined) {
  const query = useQuery<RfqBundle>({
    queryKey: ["/api/rfqs", id, "bundle"],
    queryFn: () => apiRequest(`/api/rfqs/${id}/bundle`, "GET"),
    enabled: !!id,
  });
  const view = useMemo(() => {
    if (!query.data) return null;
    const { items, recipients, quotes } = query.data;
    const rfq = { ...query.data.rfq, rfqNumber: rfqNumberText(query.data.rfq.rfqNumber) };
    const rows = supplierRfqs(recipients, quotes);
    const itemsTotal = sumRfqItemsCents(items);
    return { rfq, items, rows, itemsTotal, figures: rfqFigures(rows, rfqEstimateCents(rfq, itemsTotal)) };
  }, [query.data]);
  return { ...query, view };
}
export type RfqView = NonNullable<ReturnType<typeof useRfqBundle>["view"]>;

// ── paths ─────────────────────────────────────────────────────────────────

/** `inProject` = the project in the address bar; without one, the company-wide list's path. */
export const rfqListPath = (inProject?: string) => (inProject ? `/projects/${inProject}/rfqs` : "/rfqs");
export const rfqPath = (id: string, inProject?: string) => `${rfqListPath(inProject)}/${id}`;
export const supplierRfqPath = (id: string, key: string, inProject?: string) => `${rfqPath(id, inProject)}/suppliers/${key}`;

// ── money and dates ───────────────────────────────────────────────────────

export const money = (c: Cents) => formatCents(c, { alwaysShowDecimals: true });

/** "$450 under" in green, "$120 over" in red. */
export function vsText(diff: Cents): string {
  return diff === 0 ? "On estimate" : `${formatCents(Math.abs(diff))} ${diff < 0 ? "under" : "over"}`;
}
export const vsTone = (diff: Cents) => (diff < 0 ? "text-[hsl(var(--mdt-on))]" : diff > 0 ? "text-[hsl(var(--mdt-danger))]" : "text-muted-foreground");

export function VsEstimate({ diff, className }: { diff: Cents | null; className?: string }) {
  if (diff === null) return <span className={cn("text-[hsl(var(--mdt-faint))]", className)}>—</span>;
  return <span className={cn("tabular-nums", vsTone(diff), className)}>{vsText(diff)}</span>;
}

/** Where the response date stands. An awarded or declined RFQ is closed, not late. */
export function dueState(rfq: Pick<Rfq, "dueDate" | "status">): "open" | "closed" | "overdue" | null {
  if (rfq.status === "accepted" || rfq.status === "declined") return "closed";
  if (!rfq.dueDate) return null;
  return isPastDue(rfq.dueDate) ? "overdue" : "open";
}

export function DueText({ rfq, prefix = "" }: { rfq: Pick<Rfq, "dueDate" | "status">; prefix?: string }) {
  if (!rfq.dueDate) return <span className="text-[hsl(var(--mdt-faint))]">{prefix ? "No due date" : "—"}</span>;
  return <span className={cn("whitespace-nowrap tabular-nums", dueState(rfq) === "overdue" && "text-[hsl(var(--mdt-danger))]")}>{prefix}{formatRfqDate(rfq.dueDate)}</span>;
}

/** The purple Accept button. Darker than --primary, whose white text falls just short of AA (4.2:1); this is 4.8:1. */
export const ACCEPT_FILL = "border-[#7E6A92] bg-[#7E6A92] text-white hover:bg-[#725F86] hover:text-white";

// ── status ────────────────────────────────────────────────────────────────

const BLUE = "bg-[#5B8DB8]", AMBER = "bg-[#C99A4B]", GREEN = "bg-[hsl(var(--mdt-on))]", RED = "bg-[hsl(var(--mdt-danger))]", GREY = "bg-[hsl(var(--mdt-faint))]";
const RFQ_DOT: Record<string, string> = {
  draft: GREY, sent: AMBER, confirmed: AMBER, quoted: BLUE, accepted: GREEN, declined: RED, expired: RED,
};
const SUPPLIER_DOT: Record<SupplierRfqStatus, string> = {
  not_sent: GREY, tracked_only: AMBER, sent: AMBER, viewed: AMBER, quoted: BLUE, awarded: GREEN, declined: RED, no_response: RED,
};

function Dot({ color, label, className }: { color: string; label: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 whitespace-nowrap", className)}>
      <span className={cn("h-[7px] w-[7px] flex-shrink-0 rounded-full", color)} aria-hidden />
      {label}
    </span>
  );
}
export const RfqStatusDot = ({ status, className }: { status: string; className?: string }) => (
  <Dot color={RFQ_DOT[status] ?? GREY} label={RFQ_STATUS_LABEL[status as keyof typeof RFQ_STATUS_LABEL] ?? status} className={className} />
);
export const SupplierStatusDot = ({ status, className }: { status: SupplierRfqStatus; className?: string }) => (
  <Dot color={SUPPLIER_DOT[status]} label={SUPPLIER_STATUS_LABEL[status]} className={className} />
);

/** The quote someone could accept: it has a price, nobody has won yet, and it hasn't been turned down. */
export const canAccept = (row: SupplierRfq, figures: RfqFigures) =>
  !!row.quote && !figures.awarded && row.status !== "declined";

/** Suppliers a chase email can go to: sent through Morada, no answer yet. */
export const canChase = (row: SupplierRfq) =>
  !!row.recipient && !row.recipient.isExternal && !!row.recipient.supplierEmail && (row.status === "sent" || row.status === "viewed");

export function quoteFiles(quote: RfqQuote | null): { name: string; url: string }[] {
  return Array.isArray(quote?.attachments) ? (quote!.attachments as { name: string; url: string }[]).filter((f) => f?.url) : [];
}

export function FileChip({ name, url, className }: { name: string; url: string; className?: string }) {
  return (
    <a
      href={url} target="_blank" rel="noreferrer" title={name}
      onClick={(e) => e.stopPropagation()}
      className={cn("inline-flex max-w-full items-center rounded border border-[hsl(var(--sheet-border))] px-1.5 py-0.5 text-xs text-foreground hover:bg-[hsl(var(--mdt-hover))]", className)}
    >
      <span className="truncate">{name}</span>
    </a>
  );
}

// ── fields ────────────────────────────────────────────────────────────────

export const FIELD =
  "flex h-[34px] w-full items-center gap-1.5 rounded-md border border-[hsl(var(--sheet-border))] bg-transparent px-2.5 text-left text-[13px] outline-none focus:border-primary focus-visible:ring-1 focus-visible:ring-primary/40";
/** The same controls as plain text in a details list, showing they're editable on hover. */
export const QUIET_FIELD =
  "-mx-1.5 inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-left text-xs outline-none hover:bg-[hsl(var(--mdt-group))] focus-visible:ring-1 focus-visible:ring-primary/40";

/** A calendar day, kept as local midnight like every other date in the app. */
export function RfqDateField({ value, onChange, placeholder = "Set date", className = FIELD, testId }: {
  value: Date | string | null | undefined;
  onChange: (d: Date | null) => void;
  placeholder?: string;
  className?: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const date = value ? new Date(value) : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={className} data-testid={testId}>
          <span className={date ? "tabular-nums" : "text-muted-foreground"}>{date ? formatRfqDate(date) : placeholder}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar mode="single" selected={date} defaultMonth={date} onSelect={(d) => { onChange(d ?? null); setOpen(false); }} initialFocus />
        {date && (
          <button type="button" className="w-full border-t py-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => { onChange(null); setOpen(false); }}>
            Clear date
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Pick a name from a list, or type your own. "" clears it. */
export function RfqNameField({ value, options, onChange, placeholder, className = FIELD, testId }: {
  value: string | null | undefined;
  options: string[];
  onChange: (v: string | null) => void;
  placeholder: string;
  className?: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const typed = q.trim();
  const shown = options.filter((o) => o.toLowerCase().includes(typed.toLowerCase()));
  const isNew = !!typed && !options.some((o) => o.toLowerCase() === typed.toLowerCase());
  const pick = (v: string | null) => { onChange(v); setOpen(false); setQ(""); };
  const item = "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-muted";
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <button type="button" className={className} data-testid={testId}>
          <span className={cn("min-w-0 flex-1 truncate", !value && "text-muted-foreground")}>{value || placeholder}</span>
          <ChevronDown className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-1.5" align="start">
        <input
          autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search or type your own"
          onKeyDown={(e) => { if (e.key === "Enter" && typed) { e.preventDefault(); pick(isNew ? typed : shown[0] ?? typed); } }}
          className="mb-1 h-8 w-full rounded bg-muted/60 px-2 text-[13px] outline-none"
          data-testid={testId && `${testId}-search`}
        />
        <div className="max-h-60 overflow-y-auto">
          {shown.map((o) => (
            <button key={o} type="button" className={item} onClick={() => pick(o)}>
              <span className="flex-1 truncate">{o}</span>{o === value && <Check className="h-3 w-3" />}
            </button>
          ))}
          {isNew && <button type="button" className={item} onClick={() => pick(typed)}>Use “{typed}”</button>}
          {!shown.length && !isNew && <p className="px-2 py-2 text-xs text-muted-foreground">Type a name to use it.</p>}
          {value && <button type="button" className={cn(item, "text-muted-foreground")} onClick={() => pick(null)}>Clear</button>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function useTradeNames(): string[] {
  const options = useDefectTradeOptions();
  return options.map((o) => o.label);
}

/** The project's scope stages, in their own order. */
export function useStageNames(projectId: string | null | undefined): string[] {
  const { data = [] } = useQuery<{ name: string; displayOrder?: number | null }[]>({
    queryKey: ["/api/projects", projectId, "scope-stages"],
    queryFn: () => apiRequest(`/api/projects/${projectId}/scope-stages`, "GET"),
    enabled: !!projectId,
  });
  return useMemo(() => data.map((s) => s.name).filter(Boolean), [data]);
}
