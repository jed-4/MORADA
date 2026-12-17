/**
 * The estimate on a phone (revamp §4.5, frame 7): a read-only viewer.
 * Summary card (total, status, rev, GP), group totals that open to line
 * cards, and a footer saying editing is on desktop. No editing, no drag.
 */
import { useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Lock, Monitor, TrendingUp } from "lucide-react";
import { getEstimateStatus, isArchivedEstimate } from "@shared/estimateStatus";
import { formatAuDateTime, formatUpdated } from "@shared/estimateDates";
import type { EstimateMoneyCents } from "@shared/estimateMoney";
import { formatCents } from "@shared/money";
import type { PhoneGroup } from "./phoneViewModel";
import { PhoneDetailsList } from "./PhoneDetailsList";
import { PhoneLabourList } from "./PhoneLabourList";

export type PhoneTab = "estimate" | "details" | "labour";
export const PHONE_TABS: { key: PhoneTab; label: string }[] = [
  { key: "estimate", label: "Estimate" },
  { key: "details", label: "Details" },
  { key: "labour", label: "Labour" },
];

/** The phone's tab from the desktop's ?tab= value (takeoff and anything else → Estimate). */
export function phoneTabOf(t: string | null | undefined): PhoneTab {
  return t === "details" || t === "labour" ? t : "estimate";
}

/** Keep ?tab= in step (replaceState, no history entry), the same param the desktop reads. */
function writeTabParam(t: PhoneTab) {
  try {
    const url = new URL(window.location.href);
    if (t === "estimate") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(window.history.state, "", url.toString());
  } catch { /* noop */ }
}

export const PHONE_MAX_WIDTH = 640;

/** True at ≤640px wide (the brief's phone breakpoint), kept live on resize. */
export function usePhoneWidth(): boolean {
  const query = `(max-width: ${PHONE_MAX_WIDTH}px)`;
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const on = () => setPhone(mql.matches);
    on();
    mql.addEventListener("change", on);
    return () => mql.removeEventListener("change", on);
  }, [query]);
  return phone;
}


export function EstimatePhoneView({
  name, projectName, revLabel, status, statusReady = true, money, updatedAt, groups, onBack,
  estimateId, projectId, tab: tabProp, onTabChange,
}: {
  name: string;
  projectName: string | null;
  revLabel: string;
  /** The resolved status key (resolveEstimateStatusKey with the company's names). */
  status: string | null | undefined;
  /** Round 6 §13: false until the status names are in — no chip, a skeleton. */
  statusReady?: boolean;
  money: EstimateMoneyCents;
  updatedAt: string | Date | null | undefined;
  groups: PhoneGroup[];
  onBack: () => void;
  estimateId: string;
  projectId: string | null | undefined;
  /** The page's tab (EstimateDetail's estimateTab, seeded from ?tab=). */
  tab?: string;
  onTabChange?: (t: PhoneTab) => void;
}) {
  const [localTab, setLocalTab] = useState<PhoneTab>(() => phoneTabOf(tabProp ?? (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("tab") : null)));
  const tab = tabProp !== undefined ? phoneTabOf(tabProp) : localTab;
  const selectTab = (t: PhoneTab) => {
    setLocalTab(t);
    onTabChange?.(t);
    writeTabParam(t);
  };
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  // The shared status list (round 3 §12): Pricing / Review / Sent read right too.
  const statusLabel = getEstimateStatus(status)?.label ?? "Draft";
  const archived = isArchivedEstimate(status);
  const fmt = (c: number) => formatCents(c, { alwaysShowDecimals: true });

  return (
    <div className="flex flex-col min-h-0 flex-1 bg-background" data-testid="estimate-phone-view">
      <div className="flex-1 overflow-y-auto">
        {archived && (
          // Same banner as desktop (round 3 §21).
          <div className="flex items-start gap-2 border-b border-[#E5E2DC] dark:border-[#36332F] bg-[#F1EFEA] dark:bg-[#36332F] px-3 py-2 text-[13px]" role="status" data-testid="phone-banner-archived">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6B6561] dark:text-muted-foreground" />
            <span>
              <span className="font-semibold text-foreground">Archived · read-only</span>
              {updatedAt && <span className="text-[#6B6561] dark:text-muted-foreground"> — archived {formatAuDateTime(updatedAt)}.</span>}
            </span>
          </div>
        )}
        <div className="px-3 pt-2 pb-3">
          <button onClick={onBack} className="flex items-center gap-0.5 text-sm text-primary py-1" data-testid="button-phone-back">
            <ChevronLeft className="w-4 h-4" /> Estimates
          </button>
          <div className="mt-2 rounded-xl border border-border bg-card p-4 shadow-sm" data-testid="phone-summary">
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {projectName && <span className="rounded bg-muted px-1.5 py-0.5 font-medium">{projectName}</span>}
              <span className="rounded bg-muted px-1.5 py-0.5 font-semibold">{revLabel}</span>
              {statusReady ? (
                <span className="rounded bg-[hsl(var(--primary-light))] text-primary px-1.5 py-0.5" data-testid="phone-status-chip">● {statusLabel}</span>
              ) : (
                <span className="inline-block h-[18px] w-14 animate-pulse rounded bg-muted" aria-label="Loading status" data-testid="phone-status-loading" />
              )}
            </div>
            <h1 className="mt-2 text-lg font-semibold leading-tight">{name}</h1>
            <div className="mt-1 text-3xl font-semibold tabular-nums tracking-tight" data-testid="text-phone-total">{fmt(money.totalCents)}</div>
            <div className="text-xs text-muted-foreground tabular-nums">inc GST · {fmt(money.exGstCents)} ex GST</div>
            <div className="mt-3 flex items-center justify-between text-xs">
              <span className={`flex items-center gap-1 tabular-nums ${money.gpCents < 0 ? "text-status-danger" : "text-status-success"}`} data-testid="text-phone-gp">
                <TrendingUp className="w-3.5 h-3.5" /> GP {fmt(money.gpCents)} · {money.gpPercent}%
              </span>
              {updatedAt && <span className="text-muted-foreground" title={formatAuDateTime(updatedAt)}>Updated {formatUpdated(updatedAt)}</span>}
            </div>
          </div>
        </div>

        {/* Round 9 (Figma 4b): Estimate · Details · Labour, under the header. */}
        <div className="flex min-w-0 items-end gap-5 overflow-x-auto border-b border-[#E5E2DC] px-4 dark:border-[#36332F]" role="tablist" data-testid="phone-tabs">
          {PHONE_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => selectTab(t.key)}
              className={`-mb-px flex-shrink-0 whitespace-nowrap border-b-2 pb-2 pt-1.5 text-[13px] ${tab === t.key ? "border-[#87749A] font-medium text-[#2C2825] dark:text-foreground" : "border-transparent text-[#6B6561] dark:text-[#A39E98]"}`}
              data-testid={`phone-tab-${t.key}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === "details" && <PhoneDetailsList estimateId={estimateId} />}
        {tab === "labour" && (projectId
          ? <PhoneLabourList projectId={projectId} />
          : <p className="px-4 py-8 text-center text-[13px] text-[#6B6561] dark:text-[#A39E98]" data-testid="phone-labour-empty">No labour yet — open on desktop to set it up.</p>)}
        {tab === "estimate" && (
        <div className="bg-card" data-testid="phone-estimate-groups">
          {groups.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing in this estimate yet.</p>}
          {groups.map((g) => {
            const isOpen = open.has(g.id);
            return (
              <div key={g.id} className="border-b border-border">
                <button
                  onClick={() => toggle(g.id)}
                  className={`w-full flex items-center gap-2 px-3 py-2.5 text-left ${isOpen ? "bg-muted/30" : ""}`}
                  aria-expanded={isOpen}
                  data-testid={`phone-group-${g.number}`}
                >
                  {isOpen ? <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" /> : <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
                  {/* Round 5 §11/§22: the name gets the full width (two lines, then
                      …) and the amount sits under it; no item count. */}
                  <span className="flex-1 min-w-0">
                    <span className="font-medium line-clamp-2 break-words" data-testid={`phone-group-name-${g.number}`}>{g.number !== "—" ? `${g.number}  ` : ""}{g.name}</span>
                    <span className="mt-0.5 block text-[13px] font-semibold tabular-nums" data-testid={`phone-group-amount-${g.number}`}>{fmt(g.cents)}</span>
                  </span>
                </button>
                {isOpen && (
                  <div className="px-3 pb-3 space-y-2 bg-muted/30">
                    {g.lines.map((l) => (
                      <div key={l.id} className="rounded-lg border border-border bg-card px-3 py-2.5" data-testid={`phone-line-${l.id}`}>
                        {l.path && <div className="text-[11px] text-muted-foreground">{l.path}</div>}
                        <div className="flex items-start gap-2">
                          <span className="flex-1 min-w-0 text-sm font-medium">{l.name}</span>
                          <span className="text-sm font-semibold tabular-nums">{fmt(l.cents)}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="truncate">{l.detail}</span>
                          {l.tag && (
                            <span className={`shrink-0 rounded px-1 text-[10px] font-semibold ${l.tag === "PC" ? "bg-[hsl(var(--primary-light))] text-primary" : "bg-status-warning-bg text-status-warning"}`}>
                              {l.tag}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                    {g.lines.length === 0 && <p className="text-xs text-muted-foreground py-1">No lines.</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        )}
        {/* In the flow, after the list (round 3 §22) — it never sits over a row. */}
        <div className="flex items-center gap-2 px-4 py-4 pb-24 text-xs text-muted-foreground" data-testid="text-phone-footer">
          <Monitor className="w-3.5 h-3.5" /> View only on phone — edit on desktop
        </div>
      </div>
    </div>
  );
}
