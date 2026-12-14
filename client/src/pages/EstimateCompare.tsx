/**
 * Compare revisions (revamp §4.4, frame 6): /projects/:projectId/estimates/:estimateId/compare?from=&to=
 *
 * Rev picker (from → to), a KPI strip (total, ex GST, GP, margin, lines —
 * each with its change), then a diff table by top-level group: Old | New |
 * Change. A group opens to its line diffs — added in green, removed struck
 * through, changed with what moved. "Changes only" (on by default) hides
 * unchanged groups and lines. The maths: shared/estimateCompare.ts.
 */
import { Fragment, useMemo, useState } from "react";
import { gstRuleFor } from "@shared/pricing";
import { useLocation, useParams, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ChevronRight, Download, GitCompareArrows, Minus, Plus } from "lucide-react";
import { formatCents } from "@shared/money";
import {
  compareEstimates,
  comparisonCsv,
  signedCents,
  signedPercentOf,
  type CompareLineRow,
  type CompareSide,
} from "@shared/estimateCompare";
import { usePageTitle } from "@/components/layout/PageFrame";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface EstimateRow {
  id: string;
  name: string;
  version?: number | null;
  status?: string | null;
  projectMarkupPercent?: number | null;
  taxRate?: number | null;
  projectId?: string | null;
}

const revLabel = (v: number | null | undefined) => `Rev ${String.fromCharCode(64 + (v ?? 1))}`;
const money = (c: number | null) => (c === null ? "—" : formatCents(c, { alwaysShowDecimals: true }));

function useSide(id: string | null, estimate: EstimateRow | undefined) {
  const items = useQuery<any[]>({ queryKey: ["/api/estimates", id, "items"], enabled: !!id });
  const groups = useQuery<any[]>({ queryKey: ["/api/estimates", id, "groups"], enabled: !!id });
  const side = useMemo<CompareSide | null>(() => {
    if (!estimate || !items.data || !groups.data) return null;
    return {
      groups: groups.data,
      lines: items.data,
      projectMarkupPercent: estimate.projectMarkupPercent,
      taxRate: estimate.taxRate,
      estimateId: estimate.id,
      gstRule: gstRuleFor(estimate),
    };
  }, [estimate, items.data, groups.data]);
  return { side, loading: items.isLoading || groups.isLoading };
}

export default function EstimateCompare() {
  const { projectId, estimateId } = useParams<{ projectId: string; estimateId: string }>();
  const search = useSearch();
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(search);

  const { data: versions = [], isLoading: versionsLoading } = useQuery<EstimateRow[]>({
    queryKey: ["/api/estimates", estimateId, "versions"],
    enabled: !!estimateId,
  });
  const sorted = useMemo(() => [...versions].sort((a, b) => (a.version ?? 1) - (b.version ?? 1)), [versions]);

  // Default: the revision before this one → this one.
  const here = sorted.find((v) => v.id === estimateId);
  const toId = params.get("to") ?? estimateId;
  const toRow = sorted.find((v) => v.id === toId) ?? here;
  const fromId = params.get("from")
    ?? [...sorted].reverse().find((v) => (v.version ?? 1) < (toRow?.version ?? 1))?.id
    ?? sorted.find((v) => v.id !== toRow?.id)?.id
    ?? null;
  const fromRow = sorted.find((v) => v.id === fromId);

  const setPair = (from: string, to: string) =>
    setLocation(`/projects/${projectId}/estimates/${estimateId}/compare?from=${from}&to=${to}`, { replace: true });

  const A = useSide(fromRow?.id ?? null, fromRow);
  const B = useSide(toRow?.id ?? null, toRow);
  const comparison = useMemo(() => (A.side && B.side ? compareEstimates(A.side, B.side) : null), [A.side, B.side]);

  const [changesOnly, setChangesOnly] = useState(true);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const title = here ? `Compare revisions — ${here.name}` : "Compare revisions";
  usePageTitle(title);

  const back = () => setLocation(`/projects/${projectId}/estimates/${estimateId}`);
  const oldLabel = revLabel(fromRow?.version);
  const newLabel = revLabel(toRow?.version);

  const exportCsv = () => {
    if (!comparison) return;
    const blob = new Blob([comparisonCsv(comparison, oldLabel, newLabel)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(here?.name ?? "estimate").replace(/[^\w\- ]+/g, "")} ${oldLabel} to ${newLabel} changes.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const visibleGroups = comparison?.groups.filter((g) => !changesOnly || g.status !== "same") ?? [];
  const hiddenGroups = (comparison?.groups.length ?? 0) - visibleGroups.length;
  const marginChanged = comparison ? comparison.margin.changeCents !== 0 || comparison.margin.oldPercent !== comparison.margin.newPercent : false;

  return (
    <div className="flex flex-col min-h-0 flex-1 overflow-auto" data-testid="page-estimate-compare">
      {/* Header */}
      <div className="px-5 pt-4 pb-3 border-b border-border">
        <div className="flex items-center gap-3 flex-wrap">
          <button onClick={back} className="h-7 w-7 inline-flex items-center justify-center rounded-md hover:bg-muted text-muted-foreground" aria-label="Back to the estimate" data-testid="button-compare-back">
            <ArrowLeft className="w-4 h-4" />
          </button>
          <GitCompareArrows className="w-4 h-4 text-muted-foreground" />
          <h1 className="text-lg font-semibold">Compare revisions</h1>
          {sorted.length >= 2 && (
            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-1 py-0.5">
              <RevSelect value={fromRow?.id} rows={sorted} exclude={toRow?.id} onChange={(id) => setPair(id, toRow!.id)} testId="select-compare-from" />
              <ArrowRight className="w-3 h-3 text-muted-foreground" />
              <RevSelect value={toRow?.id} rows={sorted} exclude={fromRow?.id} onChange={(id) => setPair(fromRow!.id, id)} testId="select-compare-to" />
            </span>
          )}
          {here && <span className="text-xs text-muted-foreground">{here.name}</span>}
          <div className="ml-auto flex items-center gap-4">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Switch checked={changesOnly} onCheckedChange={setChangesOnly} data-testid="switch-changes-only" />
              Changes only
            </label>
            <button onClick={exportCsv} disabled={!comparison} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50" data-testid="button-export-changes">
              <Download className="w-3.5 h-3.5" /> Export change summary
            </button>
          </div>
        </div>

        {comparison && (
          <div className="mt-4 flex flex-wrap gap-x-10 gap-y-3" data-testid="compare-kpis">
            <Kpi label="Total inc GST" value={money(comparison.newMoney.totalCents)}
              change={signedCents(comparison.newMoney.totalCents - comparison.oldMoney.totalCents)}
              sub={signedPercentOf(comparison.newMoney.totalCents - comparison.oldMoney.totalCents, comparison.oldMoney.totalCents)}
              delta={comparison.newMoney.totalCents - comparison.oldMoney.totalCents} costLike testId="kpi-total" />
            <Kpi label="Ex GST" value={money(comparison.newMoney.exGstCents)}
              change={signedCents(comparison.newMoney.exGstCents - comparison.oldMoney.exGstCents)}
              delta={comparison.newMoney.exGstCents - comparison.oldMoney.exGstCents} costLike testId="kpi-ex-gst" />
            <Kpi label="Gross profit" value={money(comparison.newMoney.gpCents)}
              change={signedCents(comparison.newMoney.gpCents - comparison.oldMoney.gpCents)}
              delta={comparison.newMoney.gpCents - comparison.oldMoney.gpCents} testId="kpi-gp" />
            <Kpi label="Margin" value={`${comparison.newMoney.gpPercent}%`}
              change={pts(comparison.newMoney.gpPercent - comparison.oldMoney.gpPercent)}
              delta={comparison.newMoney.gpPercent - comparison.oldMoney.gpPercent} testId="kpi-margin" />
            <div data-testid="kpi-lines">
              <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Lines</div>
              <div className="flex items-baseline gap-2">
                <span className="text-xl font-semibold tabular-nums">{comparison.lines.newCount}</span>
                <span className="text-xs text-muted-foreground">
                  +{comparison.lines.added} added · {comparison.lines.removed} removed · {comparison.lines.changed} changed
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Body */}
      {versionsLoading || A.loading || B.loading ? (
        <div className="p-6 space-y-2 animate-pulse">{[0, 1, 2, 3].map((i) => <div key={i} className="h-8 bg-muted rounded" />)}</div>
      ) : sorted.length < 2 ? (
        <div className="p-10 text-center text-sm text-muted-foreground" data-testid="text-compare-single">
          This estimate has one revision, so there's nothing to compare yet. Use ⋮ → Duplicate as new revision to start Rev B.
        </div>
      ) : !comparison ? null : (
        <table className="w-full text-sm" data-testid="table-compare">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b border-border">
              <th className="text-left font-medium px-5 py-2">Group / line</th>
              <th className="text-right font-medium px-3 py-2 w-[150px]">{oldLabel}</th>
              <th className="text-right font-medium px-3 py-2 w-[150px]">{newLabel}</th>
              <th className="text-right font-medium px-5 py-2 w-[150px]">Change</th>
            </tr>
          </thead>
          <tbody>
            {visibleGroups.map((g) => {
              const isOpen = open.has(g.key);
              const lines = g.lines.filter((l) => !changesOnly || l.status !== "same");
              return (
                <Fragment key={g.key}>
                  <tr
                    className={`border-b border-border cursor-pointer hover:bg-muted/30 ${isOpen ? "bg-muted/20" : ""}`}
                    onClick={() => toggle(g.key)}
                    data-testid={`compare-group-${g.name}`}
                  >
                    <td className="px-5 py-2.5">
                      <span className="flex items-center gap-2">
                        <ChevronRight className={`w-3.5 h-3.5 text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`} />
                        <span className="w-6 text-muted-foreground tabular-nums">{g.number}</span>
                        <span className={`font-semibold ${g.status === "removed" ? "line-through text-muted-foreground" : ""}`}>{g.name}</span>
                        {g.status === "added" && g.number !== "—" && <span className="text-[11px] text-status-success">new group</span>}
                        {g.status === "removed" && g.name !== "Other items" && <span className="text-[11px] text-status-danger">removed</span>}
                      </span>
                    </td>
                    <td className="text-right px-3 tabular-nums text-muted-foreground">{money(g.oldCents)}</td>
                    <td className="text-right px-3 tabular-nums font-medium">{money(g.newCents)}</td>
                    <td className="text-right px-5"><ChangeChip cents={g.changeCents} /></td>
                  </tr>
                  {isOpen && lines.map((l) => <LineRow key={l.key} row={l} />)}
                  {isOpen && lines.length === 0 && (
                    <tr className="border-b border-border"><td colSpan={4} className="px-5 py-2 pl-16 text-xs text-muted-foreground">No line changes.</td></tr>
                  )}
                </Fragment>
              );
            })}
            {(!changesOnly || marginChanged) && comparison.newMoney.showBuilderMargin !== false && (
              <tr className="border-b border-border" data-testid="compare-builder-margin">
                <td className="px-5 py-2.5">
                  <span className="flex items-center gap-2">
                    <span className="w-3.5" />
                    <span className="w-6 text-muted-foreground">—</span>
                    <span className="font-semibold">
                      Builder margin {comparison.margin.oldPercent !== comparison.margin.newPercent
                        ? `${comparison.margin.oldPercent}% → ${comparison.margin.newPercent}%`
                        : `${comparison.margin.newPercent}%`}
                    </span>
                  </span>
                </td>
                <td className="text-right px-3 tabular-nums text-muted-foreground">{money(comparison.margin.oldCents)}</td>
                <td className="text-right px-3 tabular-nums font-medium">{money(comparison.margin.newCents)}</td>
                <td className="text-right px-5"><ChangeChip cents={comparison.margin.changeCents} /></td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {comparison && changesOnly && hiddenGroups > 0 && (
        <p className="px-5 py-3 text-xs text-muted-foreground" data-testid="text-hidden-groups">
          {hiddenGroups} unchanged group{hiddenGroups === 1 ? "" : "s"} hidden · turn off "Changes only" to show {hiddenGroups === 1 ? "it" : "them"}
        </p>
      )}
      {comparison && comparison.groups.every((g) => g.status === "same") && !marginChanged && (
        <p className="px-5 py-6 text-sm text-muted-foreground" data-testid="text-no-changes">No differences between {oldLabel} and {newLabel}.</p>
      )}
    </div>
  );
}

function pts(d: number) {
  const r = Math.round(d * 10) / 10;
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r).toFixed(1)} pts`;
}

function Kpi({ label, value, change, sub, delta, costLike, testId }: {
  label: string; value: string; change: string; sub?: string | null; delta: number; costLike?: boolean; testId: string;
}) {
  // A price going up is amber (worth a look), profit going up is green.
  const tone = delta === 0 ? "text-muted-foreground" : costLike ? (delta > 0 ? "text-status-warning" : "text-status-success") : (delta > 0 ? "text-status-success" : "text-status-danger");
  return (
    <div data-testid={testId}>
      <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-xl font-semibold tabular-nums">{value}</span>
        <span className={`text-xs tabular-nums ${tone}`}>{change}{sub ? ` (${sub})` : ""}</span>
      </div>
    </div>
  );
}

function ChangeChip({ cents }: { cents: number }) {
  if (cents === 0) return <span className="text-xs text-muted-foreground tabular-nums">—</span>;
  const cls = cents > 0 ? "bg-status-warning-bg text-status-warning" : "bg-status-success-bg text-status-success";
  return <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium tabular-nums ${cls}`}>{signedCents(cents)}</span>;
}

function LineRow({ row }: { row: CompareLineRow }) {
  const bg = row.status === "added" ? "bg-status-success-bg/50" : row.status === "removed" ? "bg-status-danger-bg/50" : "";
  const Icon = row.status === "added" ? Plus : row.status === "removed" ? Minus : null;
  const iconCls = row.status === "added" ? "bg-status-success-bg text-status-success" : row.status === "removed" ? "bg-status-danger-bg text-status-danger" : "bg-status-warning-bg text-status-warning";
  const changeCls = row.changeCents > 0 ? "text-status-warning" : row.changeCents < 0 ? (row.status === "removed" ? "text-status-danger" : "text-status-success") : "text-muted-foreground";
  return (
    <tr className={`border-b border-border/70 ${bg}`} data-testid={`compare-line-${row.status}-${row.name}`}>
      <td className="px-5 py-2 pl-[68px]">
        <span className="flex items-center gap-2 min-w-0">
          <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] ${iconCls}`}>
            {Icon ? <Icon className="w-2.5 h-2.5" /> : "~"}
          </span>
          {row.path && <span className="text-xs text-muted-foreground shrink-0">{row.path} ›</span>}
          <span className={`truncate ${row.status === "removed" ? "line-through text-muted-foreground" : ""}`}>{row.name}</span>
          {row.detail && <span className="text-[11px] text-muted-foreground truncate">{row.detail}</span>}
        </span>
      </td>
      <td className={`text-right px-3 tabular-nums text-muted-foreground ${row.status === "removed" ? "line-through" : ""}`}>{money(row.oldCents)}</td>
      <td className="text-right px-3 tabular-nums">{money(row.newCents)}</td>
      <td className={`text-right px-5 tabular-nums ${changeCls}`}>{row.changeCents === 0 ? "—" : signedCents(row.changeCents)}</td>
    </tr>
  );
}

function RevSelect({ value, rows, exclude, onChange, testId }: {
  value: string | undefined; rows: EstimateRow[]; exclude: string | undefined; onChange: (id: string) => void; testId: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-6 w-auto gap-1 border-0 bg-transparent px-1.5 text-xs font-semibold shadow-none" data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {rows.map((r) => (
          <SelectItem key={r.id} value={r.id} disabled={r.id === exclude}>
            {revLabel(r.version)}{r.status === "contract" ? " · contract" : r.status === "approved" ? " · approved" : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
