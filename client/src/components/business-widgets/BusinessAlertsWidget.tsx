/**
 * Alerts & Reminders (Business → Overview) — Figma "Morada UI Review" 99:353.
 * Absorbs the old Vehicles & Assets Due widget.
 *
 * One calm list from every dated source (/api/business/alerts): asset rego,
 * insurance and services; the company's licence + insurances; contractors'
 * certificates; overdue client invoices and claim stages coming due; bills to
 * approve; variations unsigned 10+ days; overdue tasks and your reminders.
 *
 * Grouped Urgent / Coming up · next N days. Hover a row: Open · Snooze 7d ·
 * Dismiss (per person; a dismissed alert comes back if its date changes).
 * Amounts only for financial roles — the server leaves them out otherwise.
 *
 * Settings (categories, lookahead) are per user per dashboard.
 */
import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  Bell,
  CheckSquare,
  FileText,
  GitBranch,
  MoreHorizontal,
  Receipt,
  ShieldCheck,
  Truck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { Widget, WidgetChromeProps, WidgetProps } from "@/types/widgets";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  ALERT_CATEGORIES,
  alertAmount,
  alertFingerprint,
  filterAlerts,
  type AlertCategory,
  type AlertRow,
  type AlertsResponse,
} from "@shared/dashboardAlerts";
import { FoldedShell } from "./BusinessActiveProjectsWidget";
import { useGstBasis } from "./gstBasis";
import {
  EditHeading,
  EditRow,
  EditSurface,
  EditSwitch,
  EmptyState,
  FilterPills,
  ResetLink,
  RowSkeletons,
  Segmented,
  StandardMenuItems,
  dollars,
  saveFolded,
  useLiveDraft,
  useWidgetPrefs,
  useWidgetWidth,
} from "./widgetKit";

// ── Settings ────────────────────────────────────────────────────────────────

const LOOKAHEADS = [7, 14, 30] as const;
type Lookahead = (typeof LOOKAHEADS)[number];

export interface AlertSettings {
  categories: Record<AlertCategory, boolean>;
  lookahead: Lookahead;
  /** Settings version. 2 = saved since Tasks & Reminders defaulted off. */
  v: number;
}
const SETTINGS_VERSION = 2;
// Tasks & Reminders starts OFF: overdue repeating tasks (thousands of
// "Sign On"s) would bury the real alerts. Anyone can turn it on in Edit.
export const DEFAULT_ALERTS: AlertSettings = {
  categories: { assets: true, money: true, variations: true, compliance: true, tasks: false },
  lookahead: 14,
  v: SETTINGS_VERSION,
};
export function readAlerts(raw: unknown): AlertSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const c = r.categories && typeof r.categories === "object" ? r.categories : {};
  const categories = { ...DEFAULT_ALERTS.categories };
  for (const k of ALERT_CATEGORIES) if (typeof c[k] === "boolean") categories[k] = c[k];
  // Saved before v2: Edit wrote every category out, so `tasks: true` there
  // was the old default, not a choice. Turn it off once; it saves as v2 the
  // next time anything changes, so turning it back on sticks.
  if (r.v !== SETTINGS_VERSION) categories.tasks = false;
  if (!ALERT_CATEGORIES.some((k) => categories[k])) Object.assign(categories, DEFAULT_ALERTS.categories);
  return {
    categories,
    lookahead: LOOKAHEADS.includes(r.lookahead) ? r.lookahead : DEFAULT_ALERTS.lookahead,
    v: SETTINGS_VERSION,
  };
}

const CATEGORY_ROWS: { k: AlertCategory; label: string; hint: string }[] = [
  { k: "assets", label: "Vehicles & Assets", hint: "rego, insurance, services" },
  { k: "money", label: "Claims & Bills", hint: "overdue invoices, claims due, bills to approve" },
  { k: "variations", label: "Variations", hint: "sent and unsigned 10+ days" },
  { k: "compliance", label: "Compliance & Licences", hint: "your licence + insurances, contractors' certificates" },
  { k: "tasks", label: "Tasks & Reminders", hint: "overdue tasks and your reminders" },
];

const ALERTS_KEY = ["/api/business/alerts"] as const;

function useAlerts(widget: Widget, viewId?: string) {
  const { prefs, save } = useWidgetPrefs(widget, viewId, readAlerts);
  const q = useQuery<AlertsResponse>({ queryKey: ALERTS_KEY, staleTime: 60_000 });
  const rows = q.data ? filterAlerts(q.data.rows, prefs.categories, prefs.lookahead) : null;
  return { prefs, save, q, rows };
}

const ICON: Record<string, LucideIcon> = {
  asset_compliance: Truck,
  asset_service: Wrench,
  company_compliance: ShieldCheck,
  contact_insurance: ShieldCheck,
  client_invoice: FileText,
  claim_stage: FileText,
  bill: Receipt,
  variation: GitBranch,
  task: CheckSquare,
  reminder: Bell,
};

// ── Row ─────────────────────────────────────────────────────────────────────

function useAlertActions() {
  const { toast } = useToast();
  const mutate = useMutation({
    mutationFn: (b: { alertKey: string; action: "snooze" | "dismiss" | "restore"; fingerprint?: string }) =>
      apiRequest("/api/business/alerts/state", "POST", b),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ALERTS_KEY }),
  });
  const act = (row: AlertRow, action: "snooze" | "dismiss") => {
    // Off the list straight away; Undo puts it back.
    queryClient.setQueryData<AlertsResponse>(ALERTS_KEY, (d) => (d ? { ...d, rows: d.rows.filter((r) => r.key !== row.key) } : d));
    mutate.mutate({ alertKey: row.key, action, fingerprint: alertFingerprint(row) });
    toast({
      title: action === "snooze" ? "Snoozed for 7 days" : "Dismissed",
      description: row.title,
      action: (
        <ToastAction altText="Undo" onClick={() => mutate.mutate({ alertKey: row.key, action: "restore" })} data-testid="alerts-undo">
          Undo
        </ToastAction>
      ),
    });
  };
  return act;
}

function Row({
  row,
  canMoney,
  phone,
  compact,
  onOpen,
  onAct,
}: {
  row: AlertRow;
  canMoney: boolean;
  phone: boolean;
  /** Narrow: title over context, so neither is cut to nothing. */
  compact: boolean;
  onOpen: () => void;
  onAct: (a: "snooze" | "dismiss") => void;
}) {
  const Icon = ICON[row.source] ?? Bell;
  const late = row.urgent;
  const { basis } = useGstBasis();
  const amt = canMoney ? alertAmount(row, basis) : null;
  const amtTitle = amt ? (amt.basis === "ex" ? "Ex GST" : "Inc GST — what's owed or payable") : undefined;
  const amtText = amt && (
    <>
      {dollars(amt.cents / 100)}
      <span className="text-[10.5px] text-bp-muted"> {amt.basis} GST</span>
    </>
  );
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className="group flex min-h-9 cursor-pointer items-center gap-2.5 rounded px-1.5 hover:bg-bp-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid={`alert-row-${row.key}`}
    >
      <Icon className={cn("h-3.5 w-3.5 shrink-0", late ? "text-destructive" : "text-bp-muted")} />
      {compact ? (
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13px] text-bp-card-foreground">{row.title}</span>
          <span className="block truncate text-[11px] text-bp-muted">
            {row.context}
            {amt && <span className="tabular-nums" title={amtTitle} data-testid={`alert-amount-${row.key}`}> · {amtText}</span>}
          </span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate text-[13px]">
          <span className="text-bp-card-foreground">{row.title}</span>
          <span className="text-bp-muted"> · {row.context}</span>
        </span>
      )}
      <span className={cn("flex shrink-0 items-center gap-3", !phone && "group-hover:hidden group-focus-within:hidden")}>
        {!compact && amt && (
          <span className="text-[12.5px] tabular-nums text-muted-foreground" title={amtTitle} data-testid={`alert-amount-${row.key}`}>
            {amtText}
          </span>
        )}
        <span className={cn("text-right text-[12px] tabular-nums", !compact && "w-[96px]", late ? "text-destructive" : "text-muted-foreground")}>{row.label}</span>
      </span>
      {phone ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-bp-muted"
              aria-label="Alert actions"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={onOpen}>Open</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAct("snooze")}>Snooze 7 days</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAct("dismiss")}>Dismiss</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="hidden shrink-0 items-center gap-1 group-hover:flex group-focus-within:flex">
          <Button size="sm" className="h-6 px-2.5 text-[12px]" onClick={(e) => { e.stopPropagation(); onOpen(); }} data-testid={`alert-open-${row.key}`}>
            Open
          </Button>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[12px]" onClick={(e) => { e.stopPropagation(); onAct("snooze"); }} data-testid={`alert-snooze-${row.key}`}>
            Snooze 7d
          </Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[12px] text-muted-foreground" onClick={(e) => { e.stopPropagation(); onAct("dismiss"); }} data-testid={`alert-dismiss-${row.key}`}>
            Dismiss
          </Button>
        </span>
      )}
    </div>
  );
}

function Group({ title, dot, children, testId }: { title: ReactNode; dot?: boolean; children: ReactNode; testId: string }) {
  return (
    <div data-testid={testId}>
      <div className="flex items-center gap-1.5 pb-0.5 pt-2 text-[10.5px] font-medium uppercase tracking-[0.06em] text-bp-muted">
        {dot && <span className="h-1.5 w-1.5 rounded-full bg-destructive" />}
        {title}
      </div>
      <div className="divide-y divide-bp-border">{children}</div>
    </div>
  );
}

// ── Edit ────────────────────────────────────────────────────────────────────

function EditPanel({ prefs, onChange }: { prefs: AlertSettings; onChange: (s: AlertSettings) => void }) {
  const { draft, change } = useLiveDraft(prefs, onChange);
  const onCount = ALERT_CATEGORIES.filter((k) => draft.categories[k]).length;
  return (
    <div data-testid="alerts-edit">
      <EditHeading>Show</EditHeading>
      {CATEGORY_ROWS.map((r) => (
        <EditRow key={r.k} label={r.label} hint={r.hint}>
          <EditSwitch
            checked={draft.categories[r.k]}
            onChange={(v) => {
              if (!v && onCount === 1) return;
              change({ ...draft, categories: { ...draft.categories, [r.k]: v } });
            }}
            testId={`alerts-edit-cat-${r.k}`}
          />
        </EditRow>
      ))}
      <EditHeading>Coming up</EditHeading>
      <EditRow label="Look ahead">
        <Segmented
          value={draft.lookahead}
          options={LOOKAHEADS.map((n) => ({ value: n, label: `${n} days` }))}
          onChange={(v) => change({ ...draft, lookahead: v as Lookahead })}
          label="Look ahead"
          testId="alerts-edit-lookahead"
        />
      </EditRow>
      <ResetLink onClick={() => change(DEFAULT_ALERTS)} testId="alerts-edit-reset" />
    </div>
  );
}

// ── Menu + folded ───────────────────────────────────────────────────────────

export function AlertsMenuItems({ widget, onUpdate, onOpenEdit }: WidgetChromeProps & { onOpenEdit: () => void }) {
  return <StandardMenuItems onOpenEdit={onOpenEdit} onFold={() => saveFolded(widget, onUpdate, true)} />;
}

export function AlertsFoldedRow({ widget, onUpdate, onRemove, dashboardViewId }: WidgetChromeProps & { onRemove?: () => void }) {
  const { rows } = useAlerts(widget, dashboardViewId);
  const urgent = rows?.filter((r) => r.urgent).length ?? 0;
  const coming = rows ? rows.length - urgent : 0;
  return (
    <FoldedShell
      title={widget.title || "Alerts & Reminders"}
      summary={
        rows ? (
          <span className="tabular-nums" data-testid="alerts-folded-summary">
            {urgent > 0 ? <span className="text-destructive">• {urgent} urgent</span> : "0 urgent"}
            <span className="text-muted-foreground"> · {coming} coming up</span>
          </span>
        ) : (
          <span className="text-bp-muted">Loading…</span>
        )
      }
      onUnfold={() => saveFolded(widget, onUpdate, false)}
      onRemove={onRemove}
      testId="alerts-folded"
    />
  );
}

// ── The widget ──────────────────────────────────────────────────────────────

type Pill = "all" | "urgent" | "coming";

export default function BusinessAlertsWidget({ widget, isConfiguring, onCloseConfig, dashboardViewId }: WidgetProps) {
  const { prefs, save, q, rows } = useAlerts(widget, dashboardViewId);
  const isMobile = useIsMobile();
  const [ref, , mode] = useWidgetWidth();
  const [pill, setPill] = useState<Pill>("all");
  const [showAll, setShowAll] = useState(false);
  const [, navigate] = useLocation();
  const act = useAlertActions();

  const edit = (
    <EditSurface open={!!isConfiguring} onClose={() => onCloseConfig?.()} phone={isMobile} title="Edit Alerts & Reminders" testId="alerts-edit">
      <EditPanel prefs={prefs} onChange={save} />
    </EditSurface>
  );

  let body: ReactNode;
  if (!rows) {
    body = q.isError ? (
      <div className="py-6 text-center text-[13px] text-muted-foreground">Couldn't load alerts</div>
    ) : (
      <div data-testid="alerts-skeleton">
        <div className="mb-2 flex gap-2">
          <Skeleton className="h-5 w-12 rounded-full" />
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
        <RowSkeletons rows={5} testId="alerts-skeleton-rows" />
      </div>
    );
  } else if (rows.length === 0) {
    body = <EmptyState title="All clear — nothing needs your attention" body={`Nothing overdue, and nothing due in the next ${prefs.lookahead} days.`} testId="alerts-empty" />;
  } else {
    const canMoney = !!q.data?.canMoney;
    const urgent = rows.filter((r) => r.urgent);
    const coming = rows.filter((r) => !r.urgent);
    const cap = showAll ? Infinity : mode === "compact" || isMobile ? 5 : mode === "wide" ? 8 : 7;
    const open = (r: AlertRow) => navigate(r.href);
    const list = (rs: AlertRow[]) =>
      rs.map((r) => <Row key={r.key} row={r} canMoney={canMoney} phone={isMobile} compact={isMobile || mode === "compact"} onOpen={() => open(r)} onAct={(a) => act(r, a)} />);
    const urgentShown = pill === "coming" ? [] : urgent;
    const comingShown = pill === "urgent" ? [] : coming;
    // Share the cap: urgent first.
    const u = urgentShown.slice(0, cap);
    const c = comingShown.slice(0, Math.max(0, cap - u.length));
    const hidden = urgentShown.length + comingShown.length - u.length - c.length;
    const twoCol = mode === "wide" && !isMobile && pill === "all" && urgent.length > 0 && coming.length > 0;
    const urgentGroup = u.length > 0 && (
      <Group title="Urgent" dot testId="alerts-group-urgent">{list(twoCol ? urgentShown.slice(0, cap) : u)}</Group>
    );
    const comingGroup = (twoCol ? comingShown.length : c.length) > 0 && (
      <Group title={`Coming up · next ${prefs.lookahead} days`} testId="alerts-group-coming">{list(twoCol ? comingShown.slice(0, cap) : c)}</Group>
    );
    const twoColHidden = twoCol ? Math.max(0, urgentShown.length - cap) + Math.max(0, comingShown.length - cap) : hidden;
    body = (
      <>
        <FilterPills
          value={pill}
          onChange={setPill}
          options={[
            { value: "all" as Pill, label: "All", count: rows.length },
            { value: "urgent" as Pill, label: "Urgent", count: urgent.length },
            { value: "coming" as Pill, label: "Coming up", count: coming.length },
          ]}
          testId="alerts-pill"
        />
        {twoCol ? (
          <div className="grid grid-cols-2 gap-6">
            {urgentGroup}
            {comingGroup}
          </div>
        ) : (
          <>
            {urgentGroup}
            {comingGroup}
          </>
        )}
        {u.length === 0 && c.length === 0 && (
          <div className="py-4 text-center text-[12px] text-bp-muted">{pill === "urgent" ? "Nothing urgent" : "Nothing coming up"}</div>
        )}
        {(twoColHidden > 0 || showAll) && (
          <button type="button" onClick={() => setShowAll((s) => !s)} className="mt-1.5 text-[12px] text-primary hover:underline" data-testid="alerts-more">
            {showAll ? "Show less" : `Show ${twoColHidden} more`}
          </button>
        )}
      </>
    );
  }

  return (
    <div ref={ref} className="relative px-4 pb-3 pt-0.5" data-testid="alerts-reminders" data-mode={isMobile ? "phone" : mode}>
      {body}
      {edit}
    </div>
  );
}
