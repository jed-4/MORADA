/**
 * Timesheets Summary (Business → Overview) — Figma "Morada UI Review" 102:353.
 *
 * This week (or last), Mon–Sun: hours logged, awaiting approval, approved,
 * then the approval queue. Hours are the same `duration` figure the
 * Timesheets page totals (shared/dashboardTimesheets.ts), so they agree.
 *
 * Approve uses the Timesheets page's own bulk route, and only shows for
 * people allowed to approve. A shift of 5h+ with no break is "Needs review":
 * Review only, never a one-click approve.
 *
 * Settings (period, awaiting-only, group by project) are per user per dashboard.
 */
import { useMemo, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { addDays, format, startOfWeek, subWeeks } from "date-fns";
import { ArrowRight } from "lucide-react";
import type { WidgetChromeProps, WidgetProps, Widget } from "@/types/widgets";
import type { AssignablePerson } from "@shared/assignable";
import { summariseWeek, type QueueRow, type TsEntry, type TsSummary } from "@shared/dashboardTimesheets";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { FoldedShell } from "./BusinessActiveProjectsWidget";
import {
  EditHeading,
  EditRow,
  EditSurface,
  EditSwitch,
  EmptyState,
  ResetLink,
  RowSkeletons,
  Segmented,
  StandardMenuItems,
  saveFolded,
  useLiveDraft,
  useWidgetPrefs,
  useWidgetWidth,
} from "./widgetKit";

// ── Settings ────────────────────────────────────────────────────────────────

export interface TsSettings {
  period: "this" | "last";
  awaitingOnly: boolean;
  groupByProject: boolean;
}
export const DEFAULT_TS: TsSettings = { period: "this", awaitingOnly: true, groupByProject: false };
export function readTs(raw: unknown): TsSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  return {
    period: r.period === "last" ? "last" : "this",
    awaitingOnly: typeof r.awaitingOnly === "boolean" ? r.awaitingOnly : DEFAULT_TS.awaitingOnly,
    groupByProject: r.groupByProject === true,
  };
}

const ymd = (d: Date) => format(d, "yyyy-MM-dd");

function weekOf(period: TsSettings["period"]) {
  const base = startOfWeek(new Date(), { weekStartsOn: 1 });
  const start = period === "last" ? subWeeks(base, 1) : base;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  return { start, end: days[6], days, keys: days.map(ymd) };
}

function useTimesheets(widget: Widget, viewId?: string) {
  const { prefs, save, loaded } = useWidgetPrefs(widget, viewId, readTs);
  const wk = weekOf(prefs.period);
  // A day either side, then filtered to local days — the Timesheets page does the same.
  const q = useQuery<TsEntry[]>({
    queryKey: [`/api/timesheets?startDate=${ymd(addDays(wk.start, -1))}&endDate=${ymd(addDays(wk.end, 1))}`],
    enabled: loaded,
  });
  const summary = useMemo(
    () => (q.data ? summariseWeek(q.data, wk.keys, { groupBy: prefs.groupByProject ? "project" : "person", awaitingOnly: prefs.awaitingOnly }) : null),
    [q.data, wk.keys.join(), prefs.groupByProject, prefs.awaitingOnly], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return { prefs, save, q, wk, summary };
}

const h = (n: number) => `${n.toFixed(1)}h`;

// ── Pieces ──────────────────────────────────────────────────────────────────

function Stat({ label, value, sub, tone, testId }: { label: string; value: ReactNode; sub: string; tone?: "primary"; testId: string }) {
  return (
    <div className="min-w-0 flex-1 px-3 py-2 first:pl-0" data-testid={testId}>
      <div className="text-[11px] text-bp-muted">{label}</div>
      <div className={cn("text-[20px] font-semibold leading-7 tabular-nums", tone === "primary" ? "text-primary" : "text-bp-card-foreground")}>{value}</div>
      <div className="truncate text-[11px] text-bp-muted">{sub}</div>
    </div>
  );
}

function DayBars({ s, keys }: { s: TsSummary; keys: string[] }) {
  const today = ymd(new Date());
  const max = Math.max(8, ...s.days.map((d) => d.hours));
  return (
    <div className="flex h-[88px] items-end gap-2 pt-2" data-testid="ts-days">
      {s.days.map((d, i) => {
        const future = keys[i] > today;
        const isToday = keys[i] === today;
        return (
          <div key={d.key} className="flex flex-1 flex-col items-center gap-1">
            <span className="text-[10px] tabular-nums text-bp-muted">{d.hours > 0 ? d.hours.toFixed(1) : ""}</span>
            <div className="flex h-[48px] w-full items-end">
              <div
                className={cn("w-full rounded-sm", isToday ? "bg-primary" : future ? "bg-bp-subtle" : "bg-primary/30")}
                style={{ height: future || d.hours === 0 ? 3 : Math.max(4, (d.hours / max) * 48) }}
              />
            </div>
            <span className={cn("text-[10.5px]", isToday ? "font-medium text-bp-card-foreground" : "text-bp-muted")}>
              {format(new Date(`${keys[i]}T00:00:00`), "EEE")}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function initials(name: string) {
  const p = name.split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() || "?";
}

function Chip({ status }: { status: QueueRow["status"] }) {
  const map = {
    review: ["Needs review", "bg-amber-light text-status-warning"],
    submitted: ["Submitted", "bg-primary/10 text-primary"],
    approved: ["Approved", "bg-sage-light text-status-success"],
    draft: ["Draft", "bg-bp-subtle text-bp-muted"],
  } as const;
  const [label, cls] = map[status];
  return <span className={cn("inline-flex h-5 items-center whitespace-nowrap rounded-full px-2 text-[11px]", cls)}>{label}</span>;
}

// ── Edit ────────────────────────────────────────────────────────────────────

function EditPanel({ prefs, onChange }: { prefs: TsSettings; onChange: (s: TsSettings) => void }) {
  const { draft, change } = useLiveDraft(prefs, onChange);
  return (
    <div data-testid="ts-edit">
      <EditHeading>Period</EditHeading>
      <EditRow label="Week">
        <Segmented
          value={draft.period}
          options={[{ value: "this", label: "This week" }, { value: "last", label: "Last week" }]}
          onChange={(v) => change({ ...draft, period: v })}
          label="Week"
          testId="ts-edit-period"
        />
      </EditRow>
      <EditHeading>Queue</EditHeading>
      <EditRow label="Awaiting approval only" hint="hide people already approved">
        <EditSwitch checked={draft.awaitingOnly} onChange={(v) => change({ ...draft, awaitingOnly: v })} testId="ts-edit-awaiting" />
      </EditRow>
      <EditRow label="Group by project" hint="instead of by person">
        <EditSwitch checked={draft.groupByProject} onChange={(v) => change({ ...draft, groupByProject: v })} testId="ts-edit-group" />
      </EditRow>
      <ResetLink onClick={() => change(DEFAULT_TS)} testId="ts-edit-reset" />
    </div>
  );
}

// ── Menu + folded ───────────────────────────────────────────────────────────

export function TimesheetsMenuItems({ widget, onUpdate, onOpenEdit }: WidgetChromeProps & { onOpenEdit: () => void }) {
  return <StandardMenuItems onOpenEdit={onOpenEdit} onFold={() => saveFolded(widget, onUpdate, true)} />;
}

export function TimesheetsFoldedRow({ widget, onUpdate, onRemove, dashboardViewId }: WidgetChromeProps & { onRemove?: () => void }) {
  const { summary } = useTimesheets(widget, dashboardViewId);
  return (
    <FoldedShell
      title={widget.title || "Timesheets"}
      summary={
        summary ? (
          <span className="tabular-nums" data-testid="ts-folded-summary">
            {h(summary.logged)} logged
            {summary.awaitingPeople > 0 && (
              <span className="text-primary"> · • {summary.awaitingPeople} to approve</span>
            )}
          </span>
        ) : (
          <span className="text-bp-muted">Loading…</span>
        )
      }
      onUnfold={() => saveFolded(widget, onUpdate, false)}
      onRemove={onRemove}
      testId="ts-folded"
    />
  );
}

// ── The widget ──────────────────────────────────────────────────────────────

export default function BusinessTimesheetsWidget({ widget, isConfiguring, onCloseConfig, dashboardViewId }: WidgetProps) {
  const { prefs, save, q, wk, summary } = useTimesheets(widget, dashboardViewId);
  const isMobile = useIsMobile();
  const [ref, , mode] = useWidgetWidth();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { data: users = [] } = useQuery<AssignablePerson[]>({ queryKey: ["/api/users/assignable"] });
  const { data: projects = [] } = useQuery<{ id: string; name: string; address?: string | null }[]>({ queryKey: ["/api/projects"] });
  const { data: canApprove = false } = useQuery<boolean>({ queryKey: ["/api/user/can-approve-timesheets"] });

  const approve = useMutation({
    mutationFn: (ids: string[]) => apiRequest("/api/timesheets/bulk-action", "POST", { ids, action: "changeStatus", status: "approved" }),
    onSuccess: (_r, ids) => {
      void queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] });
      void queryClient.invalidateQueries({ predicate: (qq) => String(qq.queryKey[0]).startsWith("/api/timesheets") });
      toast({ title: `Approved ${ids.length} ${ids.length === 1 ? "timesheet" : "timesheets"}` });
    },
    onError: (e: any) => toast({ title: "Couldn't approve", description: e?.message, variant: "destructive" }),
  });

  const userName = (id: string) => {
    const u = users.find((x) => x.id === id);
    return u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.displayName || u.email || "Unknown" : "Unknown";
  };
  const projectName = (id: string) => (id === "business" ? "Business" : projects.find((p) => p.id === id)?.name ?? "Project");

  const sameMonth = wk.start.getMonth() === wk.end.getMonth();
  const weekLabel = `${prefs.period === "this" ? "This week" : "Last week"} · ${format(wk.start, sameMonth ? "EEE d" : "EEE d MMM")}–${format(wk.end, "EEE d MMM")}`;
  const edit = (
    <EditSurface open={!!isConfiguring} onClose={() => onCloseConfig?.()} phone={isMobile} title="Edit Timesheets Summary" testId="ts-edit">
      <EditPanel prefs={prefs} onChange={save} />
    </EditSurface>
  );

  let body: ReactNode;
  if (!summary) {
    body = q.isError ? (
      <div className="py-6 text-center text-[13px] text-muted-foreground">Couldn't load timesheets</div>
    ) : (
      <div data-testid="ts-skeleton">
        <div className="mb-3 flex gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex-1 space-y-1.5">
              <Skeleton className="h-2.5 w-16" />
              <Skeleton className="h-5 w-14" />
              <Skeleton className="h-2 w-20" />
            </div>
          ))}
        </div>
        <RowSkeletons rows={4} testId="ts-skeleton-rows" />
      </div>
    );
  } else if (summary.logged === 0 && summary.queue.length === 0) {
    body = <EmptyState title={prefs.period === "this" ? "No hours logged yet this week" : "No hours logged last week"} body="Hours show here as your team clocks on or submits timesheets." testId="ts-empty" />;
  } else {
    const s = summary;
    const pct = s.logged > 0 ? Math.round((s.approved / s.logged) * 100) : 0;
    const approvable = s.queue.filter((r) => r.status === "submitted");
    const approvableIds = approvable.flatMap((r) => r.submittedIds);
    const compact = mode === "compact" || isMobile;
    const rows = s.queue.slice(0, compact ? 4 : 6);
    const lastLogged = [...s.days].reverse().find((d) => d.hours > 0);
    body = (
      <>
        <div className={cn("flex divide-x divide-bp-border", compact && "flex-wrap")} data-testid="ts-stats">
          <Stat label="Hours logged" value={h(s.logged)} sub={prefs.period === "last" ? "Mon–Sun" : lastLogged ? `Mon–${format(new Date(`${lastLogged.key}T00:00:00`), "EEE")} so far` : "none yet"} testId="ts-stat-logged" />
          <Stat
            label="Awaiting approval"
            value={s.awaitingCount}
            sub={s.awaitingCount ? `${h(s.awaitingHours)} across ${s.awaitingPeople} ${s.awaitingPeople === 1 ? "person" : "people"}` : "all caught up"}
            tone={s.awaitingCount > 0 ? "primary" : undefined}
            testId="ts-stat-awaiting"
          />
          <Stat label="Approved" value={h(s.approved)} sub={`${pct}% of logged`} testId="ts-stat-approved" />
        </div>
        {mode === "wide" && !isMobile && <DayBars s={s} keys={wk.keys} />}
        <div className="mt-2 flex items-center justify-between pb-1 pt-1">
          <span className="text-[10.5px] uppercase tracking-[0.06em] text-bp-muted">
            {prefs.awaitingOnly ? "Approval queue" : prefs.groupByProject ? "By project" : "By person"}
          </span>
          {canApprove && approvableIds.length > 0 && (
            <button
              type="button"
              disabled={approve.isPending}
              onClick={() => approve.mutate(approvableIds)}
              className="text-[12px] font-medium text-primary hover:underline disabled:opacity-50"
              data-testid="ts-approve-all"
            >
              Approve all submitted ({approvable.length})
            </button>
          )}
        </div>
        {rows.length === 0 ? (
          <div className="py-3 text-center text-[12px] text-bp-muted">Nothing waiting for approval</div>
        ) : (
          <div className="divide-y divide-bp-border" data-testid="ts-queue">
            {rows.map((r) => {
              const isProject = prefs.groupByProject;
              const name = isProject ? projectName(r.key) : userName(r.key);
              const sub = isProject
                ? `${r.userIds.length} ${r.userIds.length === 1 ? "person" : "people"}`
                : `${r.projectIds.length} ${r.projectIds.length === 1 ? "job" : "jobs"}${r.projectIds.length === 1 ? ` · ${projectName(r.projectIds[0])}` : ""}`;
              return (
                <div key={r.key} className="group flex h-[38px] items-center gap-3 rounded px-1 hover:bg-bp-subtle" data-testid={`ts-row-${r.key}`}>
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-medium text-primary">
                    {initials(name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-bp-card-foreground">{name}</span>
                    <span className="block truncate text-[11px] text-bp-muted">{sub}</span>
                  </span>
                  <span className="w-[48px] shrink-0 text-right text-[13px] tabular-nums text-bp-card-foreground">{h(r.hours)}</span>
                  <span className="relative flex w-[104px] shrink-0 justify-end">
                    <span className={cn(!isMobile && "group-hover:invisible")}><Chip status={r.status} /></span>
                    {!isMobile && (
                      <span className="absolute inset-y-0 right-0 hidden items-center gap-1 group-hover:flex">
                        {r.status === "submitted" && canApprove ? (
                          <Button size="sm" className="h-6 px-2.5 text-[12px]" disabled={approve.isPending} onClick={() => approve.mutate(r.submittedIds)} data-testid={`ts-approve-${r.key}`}>
                            Approve
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" className="h-6 px-2.5 text-[12px]" onClick={() => navigate("/timesheets")} data-testid={`ts-review-${r.key}`}>
                            Review
                          </Button>
                        )}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        <div className="flex items-center justify-between pt-2 text-[11px] text-bp-muted">
          <span>{s.queue.length > rows.length ? `+${s.queue.length - rows.length} more` : `Week closes ${format(wk.end, "EEE d MMM")}`}</span>
          <button type="button" onClick={() => navigate("/timesheets")} className="flex items-center gap-1 text-[12px] text-primary hover:underline" data-testid="ts-all">
            View all timesheets <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      </>
    );
  }

  return (
    <div ref={ref} className="relative px-4 pb-3 pt-0.5" data-testid="timesheets-summary" data-mode={isMobile ? "phone" : mode}>
      <div className="mb-1.5 text-[12px] text-muted-foreground" data-testid="ts-week">{weekLabel}</div>
      {body}
      {edit}
    </div>
  );
}
