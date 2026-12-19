/**
 * The estimate's Pricing | Client views (revamp §4.2, frames 3a/3b).
 *
 * Pricing is the editable grid (EstimateDetail). Client is the Estimate and
 * Allowances pages of the proposal quoting it, drawn as HTML so it is instant:
 * the rows, prices and totals come from shared/proposalEstimateModel.ts, which
 * the PDF itself is drawn from. Which proposal, and its settings: useClientMirror.
 */
import { useMemo } from "react";
import { Link } from "wouter";
import { FileText, RotateCcw } from "lucide-react";
import type { Contact, EstimateGroup, EstimateItem, Estimate, Project, Proposal } from "@shared/schema";
import { formatCents } from "@shared/money";
import { plainName } from "@shared/notePreview";
import { formatAuDate } from "@shared/estimateDates";
import { ESTIMATE_VIEW_TABS, type EstimateViewMode } from "@shared/estimateViews";
import {
  buildAllowancesDocument,
  buildEstimateDocument,
  docMoney,
  mirrorTotals,
  type DocGroup,
} from "@shared/proposalEstimateModel";
import { rowsInPrintedOrder } from "@shared/printedOrder";
import { substitutePlaceholders } from "@/components/proposals/pdf/placeholders";
import { pdfHasText, pdfPlainText } from "@/components/pdf/shared/pdfText";
import { proposalStatusLabel } from "@/components/proposals/ProposalStatusChip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sanitizeNoteHtml } from "@/lib/sanitize";
import { cn } from "@/lib/utils";
import type { ClientMirror, ClientMirrorProposal, ClientSettings, ClientShow } from "./useClientMirror";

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

// ───────────────────────────── client view ─────────────────────────────

const CHIPS: { key: keyof ClientShow; label: string; needsLines?: boolean }[] = [
  { key: "groupTotals", label: "Group totals" },
  { key: "lineItems", label: "Line items" },
  { key: "descriptions", label: "Descriptions", needsLines: true },
  { key: "quantities", label: "Quantities", needsLines: true },
  { key: "allowancePricing", label: "Allowance pricing", needsLines: true },
];

const proposalName = (p: ClientMirrorProposal) => p.proposalNumber || p.name || "Proposal";

/** Which proposal this mirrors — a link to it, and a picker when there are several. */
export function ClientMirrorBar({ mirror, projectId }: { mirror: ClientMirror; projectId: string | null }) {
  const { proposal, linked, loading } = mirror;
  if (!proposal) {
    return (
      <span className="min-w-0 truncate text-[11.5px] text-muted-foreground" data-testid="text-client-mirror-default">
        {loading ? "Looking for a linked proposal…" : "Default proposal settings — no proposal uses this estimate yet"}
      </span>
    );
  }
  const href = projectId ? `/projects/${projectId}/proposals/${proposal.id}` : `/proposals/${proposal.id}`;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Link
        href={href}
        className="inline-flex h-[22px] min-w-0 items-center gap-1 rounded-full border border-primary/25 bg-[hsl(var(--primary-light))] px-2 text-[11.5px] font-medium text-primary hover:border-primary/50"
        title="Open the proposal to change these settings"
        data-testid="link-client-mirror"
      >
        <FileText className="h-3 w-3 shrink-0" />
        <span className="truncate">Matching {proposalName(proposal)}</span>
      </Link>
      {linked.length > 1 && (
        <Select value={proposal.id} onValueChange={(id) => { if (id) mirror.pick(id); }}>
          <SelectTrigger className="h-[22px] w-auto shrink-0 gap-1 whitespace-nowrap rounded-full px-2 text-[11.5px]" aria-label="Proposal to match" data-testid="select-client-mirror">
            <SelectValue>{linked.length} proposals</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {linked.map((p) => (
              <SelectItem key={p.id} value={p.id} className="text-xs">
                {proposalName(p)} · {proposalStatusLabel(p.status ?? "draft")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

/** Show: chips. Preview only — "Reset" puts the proposal's own settings back. */
export function ClientShowToggles({ mirror }: { mirror: ClientMirror }) {
  const { show, toggle, overridden, reset, proposal } = mirror;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11.5px] text-muted-foreground" title="For this preview only. Nothing is saved.">Show:</span>
      {CHIPS.map(({ key, label, needsLines }) => {
        const disabled = !!needsLines && !show.lineItems;
        const on = show[key] && !disabled;
        return (
          <button
            key={key}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => toggle(key)}
            className={cn(
              "h-[18px] shrink-0 whitespace-nowrap rounded-[4px] px-1.5 text-[10.5px] font-medium transition-colors disabled:opacity-40",
              on ? "bg-[hsl(var(--primary-light))] text-primary" : "bg-muted text-muted-foreground hover:text-foreground",
            )}
            data-testid={`toggle-show-${key}`}
          >
            {label}
          </button>
        );
      })}
      {overridden && (
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-[18px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] border border-border px-1.5 text-[10.5px] font-medium text-foreground hover:bg-muted"
          data-testid="button-client-show-reset"
        >
          <RotateCcw className="h-2.5 w-2.5" />
          {proposal ? "Reset to proposal" : "Reset to default"}
        </button>
      )}
    </div>
  );
}

const RICH = "text-[13px] leading-relaxed text-foreground [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2 [&_ul]:list-disc [&_ul]:pl-5";

function Rich({ html, className, testId }: { html: string | null | undefined; className?: string; testId?: string }) {
  if (!html || !pdfHasText(html)) return null;
  const isHtml = /<[a-z][^>]*>/i.test(html);
  return isHtml ? (
    <div className={cn(RICH, className)} dangerouslySetInnerHTML={{ __html: sanitizeNoteHtml(html) }} data-testid={testId} />
  ) : (
    <p className={cn(RICH, "whitespace-pre-line", className)} data-testid={testId}>{html}</p>
  );
}

function AllowanceBadge({ kind }: { kind: string }) {
  return (
    <span className="shrink-0 rounded-[3px] bg-[hsl(var(--primary-light))] px-1.5 py-px text-[10px] font-medium text-primary" data-testid="badge-allowance-kind">
      {kind}
    </span>
  );
}

export function EstimateClientView({
  estimate, groups, items, settings, proposal, printed, loading, failed, project, client, companyName, companyPhone, title, preparedFor, revLabel, date, onOpenLine, scrollRef,
}: {
  /** Round 9b §3: the scroll box, so Pricing ↔ Client can keep your place. */
  scrollRef?: (el: HTMLDivElement | null) => void;
  /** Click a line to open it in the side panel (round 2 §6). */
  onOpenLine?: (id: string) => void;
  estimate: Estimate;
  groups: EstimateGroup[];
  items: EstimateItem[];
  /** How the proposal prints it (or the defaults), with the Show chips applied. */
  settings: ClientSettings;
  proposal: ClientMirrorProposal | null;
  /** The words of the proposal's stored PDF, whose row order the Allowances follow. */
  printed: ClientMirror["printed"];
  loading: boolean;
  failed: boolean;
  project?: Project;
  client?: Contact;
  companyName: string | null;
  companyPhone?: string | null;
  title: string;
  preparedFor: string | null;
  revLabel: string;
  date: string | Date | null | undefined;
}) {
  const { showGst, content, section, allowances } = settings;
  const doc = useMemo(
    () => buildEstimateDocument({ content, pricingMode: settings.pricingMode, showGst, estimate, groups, items }),
    [content, settings.pricingMode, showGst, estimate, groups, items],
  );
  const schedule = useMemo(() => {
    if (!allowances) return null;
    const built = buildAllowancesDocument({
      content: allowances.content,
      sectionId: allowances.sectionId,
      typed: settings.typedAllowances,
      estimateData: { estimate, groups, items },
    });
    return { ...built, rows: (printed.runs && rowsInPrintedOrder(built.rows, printed.runs)) ?? built.rows };
  }, [allowances, settings.typedAllowances, estimate, groups, items, printed.runs]);
  const totals = mirrorTotals(doc.totals, proposal, items.length);

  // {{client.name}} and friends read as they will on the document.
  const fill = (text: string | null | undefined) =>
    text
      ? substitutePlaceholders(text, {
          proposal: (proposal ?? { name: title }) as unknown as Proposal,
          project,
          client,
          companyName: companyName || undefined,
          companyPhone: companyPhone || undefined,
          estimateTotalIncGstCents: Math.round(totals.incTax * 100),
        })
      : "";
  const introOf = (s: ClientSettings["section"]) => {
    const html = (s as { descriptionHtml?: string | null } | null)?.descriptionHtml;
    return fill(pdfHasText(html) ? html : s?.description);
  };

  const { columns } = doc;
  const cell = "w-[78px] shrink-0 tabular-nums";

  const renderLine = (item: EstimateItem) => {
    const badge = doc.badge(item);
    const status = doc.status(item);
    const pricing = doc.allowancePricing(item);
    return (
      <div
        key={item.id}
        className={cn("flex items-start gap-3 border-t border-border/60 py-1.5 text-xs first:border-t-0", onOpenLine && "cursor-pointer hover:bg-muted/30")}
        onClick={onOpenLine ? () => onOpenLine(item.id) : undefined}
        data-testid={`client-line-${item.id}`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start gap-x-2 gap-y-0.5">
            <span className="min-w-0 flex-1 break-words text-foreground">{plainName(item.name) || "Untitled"}</span>
            {badge && <AllowanceBadge kind={badge} />}
            {status && (
              <span
                className={cn(
                  "shrink-0 rounded-[3px] px-1.5 py-px text-[10px] font-medium",
                  status === "Included" ? "bg-[#3B8160]/10 text-[#3B8160] dark:text-[#83C9A2]" : "bg-[#AE3737]/10 text-[#AE3737] dark:text-[#DA998B]",
                )}
                data-testid={`client-line-status-${item.id}`}
              >
                {status}
              </span>
            )}
          </div>
          {doc.toggles.description && pdfHasText(item.description) && (
            <p className="mt-0.5 whitespace-pre-line break-words text-[11px] leading-snug text-muted-foreground">{pdfPlainText(item.description)}</p>
          )}
          {pricing && (
            <p className="mt-0.5 text-right text-[11px] tabular-nums text-muted-foreground" data-testid={`client-line-allowance-${item.id}`}>{pricing}</p>
          )}
        </div>
        {columns.map((c) => (
          <span key={c.key} className={cn(cell, "text-muted-foreground", c.align === "right" && "text-right")}>{c.value(item)}</span>
        ))}
      </div>
    );
  };

  const renderGroup = (g: DocGroup<EstimateItem, EstimateGroup>, depth: number) => (
    <div key={g.id} className={depth === 0 ? "border-b border-border py-3" : "mt-2 border-l border-border pl-3"} data-testid={`client-section-${g.id}`} data-view-anchor={g.id}>
      <div className="flex items-baseline gap-3">
        <div className={cn("min-w-0 flex-1 font-semibold text-foreground", depth === 0 ? "text-[14px]" : "text-[12.5px]")}>{g.label}</div>
        {g.total && (
          <span className={cn("shrink-0 font-medium tabular-nums text-foreground", depth === 0 ? "text-[14px]" : "text-[12.5px]")} data-testid={`client-section-total-${g.id}`}>{g.total}</span>
        )}
      </div>
      {doc.toggles.groupDescriptions !== false && <Rich html={g.group?.description} className="mt-0.5 text-xs text-muted-foreground" />}
      {g.rows.length > 0 && (
        <div className="mt-1.5 overflow-x-auto">
          <div className={columns.length > 2 ? "min-w-[560px]" : undefined}>
            {columns.length > 0 && (
              <div className="flex gap-3 pb-0.5 text-[10.5px] font-medium text-muted-foreground">
                <span className="flex-1" />
                {columns.map((c) => <span key={c.key} className={cn(cell, c.align === "right" && "text-right")}>{c.label}</span>)}
              </div>
            )}
            {g.rows.map(renderLine)}
          </div>
        </div>
      )}
      {g.children.map((c) => renderGroup(c, depth + 1))}
    </div>
  );

  const cols = schedule?.columns;
  const scheduleColumns = cols && schedule
    ? [
        cols.quantity && { key: "qty", label: "Qty", right: true, value: (r: (typeof schedule.rows)[number]) => (typeof r.quantity === "number" ? String(r.quantity) : "") },
        cols.unit && { key: "unit", label: "Unit", right: false, value: (r: (typeof schedule.rows)[number]) => r.unit || "" },
        cols.unitCostExTax && { key: "uex", label: "Unit (ex GST)", right: true, value: (r: (typeof schedule.rows)[number]) => (typeof r.unitExCents === "number" ? money(r.unitExCents) : "") },
        cols.unitCostIncTax && { key: "uinc", label: "Unit (inc GST)", right: true, value: (r: (typeof schedule.rows)[number]) => (typeof r.unitIncCents === "number" ? money(r.unitIncCents) : "") },
        cols.amountExTax && { key: "aex", label: "Amount (ex GST)", right: true, value: (r: (typeof schedule.rows)[number]) => (typeof r.amountExCents === "number" ? money(r.amountExCents) : "") },
        cols.amountIncTax && { key: "ainc", label: "Amount (inc GST)", right: true, value: (r: (typeof schedule.rows)[number]) => (typeof r.amountCents === "number" ? money(r.amountCents) : "") },
      ].filter((c): c is Exclude<typeof c, false> => !!c)
    : [];

  return (
    <div ref={scrollRef} className="flex-1 overflow-auto min-h-0 bg-background px-3 py-4 sm:px-4 sm:py-7" data-testid="estimate-client-view">
      <div className="mx-auto max-w-[760px] rounded-lg border border-border/60 bg-card px-5 py-6 shadow-sm sm:px-12 sm:py-10">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-[11px] font-semibold tracking-[0.08em] uppercase text-foreground">{companyName || ""}</span>
          <span className="text-[11px] text-muted-foreground">Estimate · {revLabel}{date ? ` · ${formatAuDate(date)}` : ""}</span>
        </div>
        <h2 className="mt-7 text-[22px] font-semibold text-foreground" data-testid="text-client-doc-title">{title}</h2>
        {preparedFor && <p className="mt-1.5 text-[13px] text-muted-foreground">{preparedFor}</p>}

        {loading ? (
          <div className="mt-8 space-y-3" data-testid="client-view-loading">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-muted/60" />)}
          </div>
        ) : (
          <>
            {failed && (
              <p className="mt-4 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground" data-testid="text-client-mirror-failed">
                Couldn't load this proposal's settings, so its intro and allowances may be missing here. Refresh to try again.
              </p>
            )}
            {totals.sentTotal !== null && proposal && (
              <p className="mt-4 rounded-md bg-amber-light px-3 py-2 text-xs text-[#8A5A12] dark:text-[#D5B772]" data-testid="text-client-mirror-moved">
                {proposalName(proposal)} went out at {docMoney(totals.sentTotal)} inc GST. The estimate has changed since; this shows it as it is now.
              </p>
            )}

            <Rich html={introOf(section)} className="mt-5" testId="text-client-intro" />
            {typeof content.estimateDescription === "string" && pdfHasText(content.estimateDescription) && (
              <p className={cn(RICH, "mt-3 whitespace-pre-line")} data-testid="text-client-estimate-description">{pdfPlainText(fill(content.estimateDescription))}</p>
            )}

            <div className="mt-5">
              {doc.groups.length === 0 && <p className="py-6 text-sm text-muted-foreground">Nothing priced yet.</p>}
              {doc.groups.map((g) => renderGroup(g, 0))}
            </div>

            <div className="mt-4 space-y-1.5 text-[13px]">
              {showGst && (
                <>
                  <div className="flex justify-between text-foreground"><span>Subtotal (ex GST)</span><span className="tabular-nums" data-testid="text-client-subtotal">{docMoney(totals.exTax)}</span></div>
                  <div className="flex justify-between text-foreground"><span>GST ({totals.taxRate}%)</span><span className="tabular-nums" data-testid="text-client-gst">{docMoney(totals.gst)}</span></div>
                </>
              )}
              <div className="flex justify-between items-baseline border-t border-foreground/80 pt-1.5">
                <span className="text-[15px] font-semibold text-foreground">{showGst ? "Total (inc GST)" : "Total"}</span>
                <span className="text-[19px] font-semibold tabular-nums text-foreground" data-testid="text-client-total">{docMoney(showGst ? totals.incTax : totals.exTax)}</span>
              </div>
            </div>

            {schedule && schedule.rows.length > 0 && (
              <div className="mt-9" data-testid="client-allowances">
                <h3 className="text-[15px] font-semibold text-foreground">{allowances?.section?.name || "Allowances"}</h3>
                <Rich html={introOf(allowances?.section ?? null)} className="mt-2" />
                <Rich html={fill(allowances?.content.allowancesText as string | undefined)} className="mt-2" />
                {/* Held until the sent document's order is known, so rows never jump. */}
                {printed.loading && (
                  <div className="mt-2 space-y-2" data-testid="client-allowances-loading">
                    {[0, 1, 2].map((i) => <div key={i} className="h-7 animate-pulse rounded bg-muted/60" />)}
                  </div>
                )}
                <div className={cn("mt-2 overflow-x-auto", printed.loading && "hidden")}>
                  <table className={cn("w-full text-xs", scheduleColumns.length > 1 && "min-w-[520px]")}>
                    <thead>
                      <tr className="border-b border-border text-[10.5px] text-muted-foreground">
                        <th className="py-1.5 pr-2 text-left font-medium">Item</th>
                        {scheduleColumns.map((c) => <th key={c.key} className={cn("whitespace-nowrap py-1.5 pl-3 font-medium", c.right ? "text-right" : "text-left")}>{c.label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {schedule.rows.map((r, i) => (
                        <tr key={i} className="border-b border-border/60 align-top" data-testid={`client-allowance-${i}`}>
                          <td className="py-2 pr-2">
                            <div className="flex flex-wrap items-start gap-x-2 gap-y-0.5">
                              <span className="text-foreground">{plainName(r.name)}</span>
                              {cols?.allowanceType && r.kind && <AllowanceBadge kind={r.kind} />}
                            </div>
                            {cols?.notes && pdfHasText(r.notes) && (
                              <p className="mt-0.5 whitespace-pre-line text-[11px] leading-snug text-muted-foreground">{pdfPlainText(r.notes)}</p>
                            )}
                          </td>
                          {scheduleColumns.map((c) => <td key={c.key} className={cn("whitespace-nowrap py-2 pl-3 tabular-nums text-foreground", c.right && "text-right")}>{c.value(r)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {schedule.totalCents > 0 && (
                  <div className="flex justify-between pt-2 text-[13px] font-semibold text-foreground">
                    <span>Total allowances (inc GST)</span>
                    <span className="tabular-nums" data-testid="text-client-allowances-total">{money(schedule.totalCents)}</span>
                  </div>
                )}
                <p className="mt-2 text-[11px] italic text-muted-foreground">
                  Allowances are provisional. Final amounts are reconciled against actual costs and may vary.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
