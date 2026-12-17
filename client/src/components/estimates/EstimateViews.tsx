/**
 * The estimate's Pricing | Client views (revamp §4.2, frames 3a/3b).
 *
 * Pricing is the editable grid (EstimateDetail). Client is a
 * read-only rendering of the same groups and lines; the maths lives in
 * shared/estimateViews.ts.
 */
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { formatCents } from "@shared/money";
import { formatAuDate } from "@shared/estimateDates";
import {
  ESTIMATE_VIEW_TABS,
  buildClientDocument,
  type ClientDocOptions,
  type EstimateViewMode,
  type ViewGroup,
  type ViewLine,
} from "@shared/estimateViews";
import { cn } from "@/lib/utils";

const money = (cents: number) => formatCents(cents, { alwaysShowDecimals: true });

// ───────────────────────────── tabs ─────────────────────────────

export function EstimateViewTabs({ value, onChange }: { value: EstimateViewMode; onChange: (v: EstimateViewMode) => void }) {
  return (
    <div className="flex items-center gap-0.5" role="tablist" aria-label="Estimate view" data-testid="estimate-view-tabs">
      {ESTIMATE_VIEW_TABS.map((t) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className={cn(
              "h-6 px-[9px] rounded-[5px] text-xs transition-colors",
              on ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
            )}
            data-testid={`tab-view-${t.id}`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export const viewHint = (v: EstimateViewMode) => ESTIMATE_VIEW_TABS.find((t) => t.id === v)?.hint ?? "";

// ───────────────────────────── client view ─────────────────────────────

export interface ClientShow {
  groupTotals: boolean;
  lineItems: boolean;
  quantities: boolean;
}

const SHOW_KEY = "estimate-client-view-show";

export function useClientShow(): [ClientShow, (next: ClientShow) => void] {
  const [show, setShow] = useState<ClientShow>(() => {
    try {
      const raw = window.localStorage.getItem(SHOW_KEY);
      if (raw) return { groupTotals: true, lineItems: false, quantities: false, ...JSON.parse(raw) };
    } catch { /* storage disabled */ }
    return { groupTotals: true, lineItems: false, quantities: false };
  });
  const set = (next: ClientShow) => {
    setShow(next);
    try { window.localStorage.setItem(SHOW_KEY, JSON.stringify(next)); } catch { /* noop */ }
  };
  return [show, set];
}

export function ClientShowToggles({ show, onChange }: { show: ClientShow; onChange: (s: ClientShow) => void }) {
  const chip = (key: keyof ClientShow, label: string, disabled = false) => (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={show[key]}
      onClick={() => onChange({ ...show, [key]: !show[key] })}
      className={cn(
        "h-[18px] px-1.5 rounded-[4px] text-[10.5px] font-medium transition-colors disabled:opacity-40",
        show[key] && !disabled ? "bg-[hsl(var(--primary-light))] text-primary" : "bg-muted text-muted-foreground hover:text-foreground",
      )}
      data-testid={`toggle-show-${key}`}
    >
      {label}
    </button>
  );
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[11.5px] text-muted-foreground">Show:</span>
      {chip("groupTotals", "Group totals")}
      {chip("lineItems", "Line items")}
      {chip("quantities", "Quantities", !show.lineItems)}
    </div>
  );
}

export function EstimateClientView({
  groups, lines, options, show, companyName, title, preparedFor, revLabel, date, onOpenLine, scrollRef,
}: {
  /** Round 9b §3: the scroll box, so Pricing ↔ Client can keep your place. */
  scrollRef?: (el: HTMLDivElement | null) => void;
  /** Click a line to open it in the side panel (round 2 §6). */
  onOpenLine?: (id: string) => void;
  groups: ViewGroup[];
  lines: ViewLine[];
  options: ClientDocOptions;
  show: ClientShow;
  companyName: string | null;
  title: string;
  preparedFor: string | null;
  revLabel: string;
  date: string | Date | null | undefined;
}) {
  const doc = useMemo(() => buildClientDocument(groups, lines, options), [groups, lines, options]);

  return (
    <div ref={scrollRef} className="flex-1 overflow-auto min-h-0 bg-background py-7 px-4" data-testid="estimate-client-view">
      <div className="mx-auto max-w-[720px] bg-card rounded-lg shadow-sm border border-border/60 px-14 py-11">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-[11px] font-semibold tracking-[0.08em] uppercase text-foreground">{companyName || ""}</span>
          <span className="text-[11px] text-muted-foreground">Estimate · {revLabel}{date ? ` · ${formatAuDate(date)}` : ""}</span>
        </div>
        <h2 className="mt-7 text-[22px] font-semibold text-foreground" data-testid="text-client-doc-title">{title}</h2>
        {preparedFor && <p className="mt-1.5 text-[13px] text-muted-foreground">{preparedFor}</p>}

        <div className="mt-6">
          {doc.sections.length === 0 && <p className="py-6 text-sm text-muted-foreground">Nothing priced yet.</p>}
          {doc.sections.map((s) => (
            <div key={s.id} className="py-3 border-b border-border" data-testid={`client-section-${s.id}`} data-view-anchor={s.id}>
              <div className="flex items-start gap-3">
                <span className="w-[26px] shrink-0 pt-0.5 text-[11px] tabular-nums text-muted-foreground">{s.number}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-semibold text-foreground">{s.name}</div>
                  {s.description && <div className="mt-0.5 text-xs text-muted-foreground whitespace-pre-line">{s.description}</div>}
                </div>
                {show.groupTotals && (
                  <span className="text-[14px] font-medium tabular-nums text-foreground" data-testid={`client-section-total-${s.id}`}>{money(s.exTaxCents)}</span>
                )}
              </div>
              {show.lineItems && s.lines.length > 0 && (
                <div className="mt-2 pl-[38px] space-y-1">
                  {s.lines.map((l) => (
                    <div
                      key={l.id}
                      className={cn("flex items-baseline gap-3 text-xs", onOpenLine && "cursor-pointer hover:bg-muted/30 rounded")}
                      onClick={onOpenLine ? () => onOpenLine(l.id) : undefined}
                      data-testid={`client-line-${l.id}`}
                    >
                      <span className="min-w-0 flex-1 text-foreground">{l.name}</span>
                      {show.quantities && <span className="text-muted-foreground tabular-nums">{l.qty}</span>}
                      <span className="w-24 text-right tabular-nums text-muted-foreground">{l.priceLabel ?? money(l.exTaxCents)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="mt-4 space-y-1.5 text-[13px]">
          <div className="flex justify-between text-foreground"><span>Subtotal (ex GST)</span><span className="tabular-nums" data-testid="text-client-subtotal">{money(doc.subtotalExTaxCents)}</span></div>
          <div className="flex justify-between text-foreground"><span>GST</span><span className="tabular-nums" data-testid="text-client-gst">{money(doc.gstCents)}</span></div>
          <div className="flex justify-between items-baseline border-t border-foreground/80 pt-1.5">
            <span className="text-[15px] font-semibold text-foreground">Total (inc GST)</span>
            <span className="text-[19px] font-semibold tabular-nums text-foreground" data-testid="text-client-total">{money(doc.totalCents)}</span>
          </div>
        </div>

        {doc.allowances.count > 0 && (
          <div className="mt-5 rounded-md bg-muted/60 px-3 py-2.5 text-xs text-muted-foreground" data-testid="text-client-allowances">
            Includes {doc.allowances.count} {doc.allowances.count === 1 ? "allowance" : "allowances"}
            {" "}({[
              doc.allowances.pcIncTaxCents ? `PC ${money(doc.allowances.pcIncTaxCents)}` : null,
              doc.allowances.psIncTaxCents ? `PS ${money(doc.allowances.psIncTaxCents)}` : null,
            ].filter(Boolean).join(" · ")} inc GST). Final cost adjusts to your selections.
          </div>
        )}
      </div>
    </div>
  );
}
