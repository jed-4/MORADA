import { useParams, Link } from "wouter";
import { LabourHoursCell, LabourProgressInput, LabourRoleCell, LabourStatusChip, useLabourRoles } from "@/components/budget/LabourForecastCells";
import { ForecastSetupPopover } from "@/components/budget/ForecastSetupPopover";
import { ForecastPurchaseOrdersDialog } from "@/components/budget/ForecastPurchaseOrdersDialog";
import { useMemo, useState, useEffect, useRef, type CSSProperties } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/morada-data-table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MoradaDataTable, PropertiesPanel, fromColumnDefs, useMoradaTableState } from "@/components/morada-data-table";
import { useIsDark, financialRowTints, financialRowBgStyle, FinancialTotalsBar, FinancialTableLegend } from "@/components/morada-data-table/financialTableChrome";
import { usePageTitle } from "@/hooks/usePageTitle";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { RefreshCw, DollarSign, AlertCircle, AlertTriangle, Clock, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns3, Eye, EyeOff, ArrowUp, ArrowDown, ArrowUpDown, TrendingUp, ClipboardCheck, Check } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNowStrict, differenceInCalendarDays } from "date-fns";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { CostCategory, CostCode, LabourHoursBudget, Project } from "@shared/schema";
import type { ContractMetrics } from "@shared/projectMetrics";
import type { ProjectCostRow, ProjectCostTotals, ProjectCostSummaryOnly, BudgetTone as SharedBudgetTone } from "@shared/projectCost";
import { budgetTone as sharedBudgetTone, labourCostingStatus } from "@shared/projectCost";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/EmptyState";
import { usePermission, useBudgetAccess, useLabourHoursCategoryScope } from "@/hooks/use-permission";
import { useAuth } from "@/hooks/use-auth";
import { TimesheetDialog } from "@/components/TimesheetDialog";
import type { Timesheet } from "@shared/schema";

type BudgetTone = SharedBudgetTone;

/** Forecast tab extras served with cost-summary (server/services/projectCostService.ts). */
type ForecastMeta = {
  completeKeys: string[];
  lastReview: {
    reviewedAt: string;
    reviewedByName: string | null;
    contractCents: number;
    forecastCostCents: number;
    forecastMarginCents: number;
    note: string | null;
  } | null;
  possibleDoubleCounts: { billId: string; billNumber: string; billTotalIncCents: number; poId: string; poLabel: string }[];
  /** Rows with any PO, open or closed (older servers omit it). */
  purchaseOrderRowKeys?: string[];
  /** Draft POs — not in any figure, shown as a muted note (older servers omit it). */
  draftPurchaseOrders?: {
    totalExCents: number;
    byRowKey: Record<string, number>;
    list: { id: string; label: string; totalExCents: number }[];
  };
};

const CHANGE_SOURCE_LABEL = { bill: "A bill", po: "A purchase order", timesheet: "An approved timesheet" } as const;

/** Hover text for the orange "Changed — re-confirm" badge. */
function changedTitle(item: ProjectCostRow): string {
  const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-AU") : "?");
  const what = item.lastChange ? CHANGE_SOURCE_LABEL[item.lastChange.source] : "Something";
  return `${what} on this code changed on ${when(item.lastChange?.at)}, after it was marked complete on ${when(item.completedAt)}. Check it, then click to re-confirm.`;
}

/** A forecast older than this many days gets an amber "review due" chip. */
const FORECAST_REVIEW_DUE_DAYS = 30;

type HoursSort = { id: string; dir: "asc" | "desc" } | null;

/**
 * Grouping the hours table cost tanstack's built-in sorting, which would
 * reorder the flat row list and scatter the category headers. This sorts
 * within each group instead, so clicking a header still works.
 */
function HoursSortHeader({
  label,
  id,
  sort,
  onSort,
  align,
}: {
  label: string;
  id: string;
  sort: HoursSort;
  onSort: (id: string) => void;
  align?: "right";
}) {
  const dir = sort?.id === id ? sort.dir : null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onSort(id);
      }}
      data-sort-state={dir ?? "none"}
      className={cn(
        "group/sort flex items-center gap-1 w-full min-w-0 uppercase tracking-wide",
        align === "right" && "justify-end",
      )}
    >
      <span className="truncate">{label}</span>
      <span className="flex-shrink-0">
        {dir === "asc" && <ArrowUp className="w-3 h-3 text-primary" />}
        {dir === "desc" && <ArrowDown className="w-3 h-3 text-primary" />}
        {!dir && <ArrowUpDown className="w-3 h-3 opacity-0 group-hover/sort:opacity-40" />}
      </span>
    </button>
  );
}

/**
 * A run of labelled figures joined by operators ("Original + Variations =
 * Revised"), so each header line reads as a sum that visibly adds up.
 */
function HeaderSum({
  parts,
}: {
  parts: Array<{
    op?: string;
    label: string;
    value: string;
    note?: string;
    color?: string;
    strong?: boolean;
    testid?: string;
  }>;
}) {
  return (
    <>
      {parts.map((p) => (
        <span key={p.label} className="contents">
          {p.op && <span className="text-muted-foreground">{p.op}</span>}
          <span className="flex items-center gap-1.5" data-testid={p.testid}>
            <span className="text-muted-foreground">{p.label}</span>
            <span className={cn("tabular-nums", p.strong ? "font-bold" : "font-semibold", p.color ?? "text-foreground")}>
              {p.value}
            </span>
            {p.note && <span className="text-[10px] text-muted-foreground">({p.note})</span>}
          </span>
        </span>
      ))}
    </>
  );
}

const PHASE_LABELS: Record<string, string> = {
  lead: "Lead",
  pre_construction: "Pre-Construction",
  construction: "Construction",
  post_construction: "Post-Construction",
  archive: "Archive",
};

export default function BudgetPage() {
  const { projectId } = useParams();
  const pageTitle = usePageTitle({ pageName: "Budget" });
  const { isLoading: authLoading, user: authUser } = useAuth();
  const canViewLabour = usePermission("financial.budget_labour", "view");
  // Set when this role sees only some cost categories' hours — the server
  // already filtered them; the page just says so.
  const labourCategoryScope = useLabourHoursCategoryScope();
  // A role with "Summary Only" and no "View" on the cost budget: the server
  // answers cost-summary with % used and status per category, and refuses
  // every dollar route. The page follows what the server sent
  // (costSummary.access), so the rule is enforced there, not here.
  const budgetAccess = useBudgetAccess();
  const canViewActuals = budgetAccess !== "none";
  const isDark = useIsDark();

  // Costs = cost to date (budget vs bills + approved timesheets, no POs).
  // Forecast = the live WIP: committed POs, forecast final cost per code,
  // Complete ticks, margin and the "reviewed" stamp.
  // ?tab=forecast&code=<costCodeId> (the Scope page's labour line) opens the
  // Forecast tab at that cost code's row. Read once, on arrival.
  const [deepLink] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    const tab = p.get("tab");
    return { tab: tab === "forecast" || tab === "hours" ? tab : null, code: p.get("code") };
  });
  const [activeTab, setActiveTab] = useState<"costs" | "forecast" | "hours">(deepLink.tab ?? "costs");
  const { toast } = useToast();

  // If the currently active tab is not accessible, switch to the first accessible one.
  // This also handles the initial render where permissions load asynchronously.
  useEffect(() => {
    if ((activeTab === "costs" || activeTab === "forecast") && !canViewActuals && canViewLabour) {
      setActiveTab("hours");
    } else if (activeTab === "hours" && !canViewLabour && canViewActuals) {
      setActiveTab("costs");
    }
  }, [canViewActuals, canViewLabour, activeTab]);

  const [hideEmptyCostCodes, setHideEmptyCostCodes] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('budget-hide-empty-cost-codes');
      return saved ? JSON.parse(saved) : false;
    } catch { return false; }
  });
  // Whether the financial header is expanded to show full detail. Persisted in
  // localStorage, mirroring the "hide empty cost codes" toggle.
  const [headerExpanded, setHeaderExpanded] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('budget-header-expanded');
      return saved ? JSON.parse(saved) : false;
    } catch { return false; }
  });
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  // Kept separate from the costs tab so collapsing a category on one tab does
  // not silently reshape the other.
  const [collapsedHourCategories, setCollapsedHourCategories] = useState<Set<string>>(new Set());
  // Sorting applies within each category; null falls back to cost code order.
  const [hoursSort, setHoursSort] = useState<HoursSort>(null);

  // Cycles asc → desc → back to cost code order.
  const toggleHoursSort = (id: string) =>
    setHoursSort((prev) => {
      if (prev?.id !== id) return { id, dir: "asc" };
      if (prev.dir === "asc") return { id, dir: "desc" };
      return null;
    });

  // Fetch project to get current phase
  const { data: project } = useQuery<Project>({
    queryKey: ["/api/projects", projectId],
    enabled: !!projectId,
  });

  // The project's cost, row by row, from the one server calculation
  // (shared/projectCost.ts). Every cost figure on this page comes from here, and
  // the totals are the sum of the rows. Ex GST cents, cost only.
  const { data: costSummary, isLoading: costLoading } = useQuery<
    | {
        access: "full";
        rows: ProjectCostRow[];
        totals: ProjectCostTotals;
        billsWithoutLines: { billId: string; cents: number }[];
        forecast?: ForecastMeta;
      }
    | ProjectCostSummaryOnly
  >({
    queryKey: ["/api/projects", projectId, "cost-summary"],
    queryFn: () => apiRequest(`/api/projects/${projectId}/cost-summary`, "GET"),
    enabled: !!projectId && canViewActuals,
  });
  const summaryOnly = costSummary?.access === "summary";
  const fullCost = costSummary && costSummary.access !== "summary" ? costSummary : undefined;
  const forecastMeta = fullCost?.forecast;
  const poRowKeys = useMemo(() => new Set(forecastMeta?.purchaseOrderRowKeys ?? []), [forecastMeta?.purchaseOrderRowKeys]);
  // The Forecast tab is dollars throughout — never for a Summary Only role.
  useEffect(() => {
    if (activeTab === "forecast" && summaryOnly) setActiveTab("costs");
  }, [activeTab, summaryOnly]);

  const invalidateCost = () =>
    queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "cost-summary"] });

  const completeMutation = useMutation({
    mutationFn: ({ key, complete }: { key: string; complete: boolean; reconfirm?: boolean }) =>
      apiRequest(`/api/projects/${projectId}/cost-forecast/complete`, "PUT", { key, complete }),
    onSuccess: async (_r, { reconfirm }) => {
      await invalidateCost();
      if (reconfirm) toast({ title: "Re-confirmed complete", description: "Forecast stays at what it actually cost." });
    },
    onError: (e: Error) => toast({ title: "Couldn't update", description: e.message, variant: "destructive" }),
  });

  const reviewMutation = useMutation({
    mutationFn: () => apiRequest(`/api/projects/${projectId}/cost-forecast/reviews`, "POST", {}),
    onSuccess: () => {
      invalidateCost();
      toast({ title: "Forecast marked as reviewed" });
    },
    onError: (e: Error) => toast({ title: "Couldn't save the review", description: e.message, variant: "destructive" }),
  });

  const { data: labourHours = [], isLoading: labourHoursLoading, isFetching: labourHoursFetching } = useQuery<LabourHoursBudget[]>({
    queryKey: [`/api/projects/${projectId}/labour-hours-budget`],
    enabled: !!projectId && canViewLabour,
  });

  const { data: allCostCodes = [] } = useQuery<CostCode[]>({
    queryKey: ["/api/cost-codes"],
    enabled: canViewLabour || canViewActuals,
  });

  const { data: allCostCategories = [] } = useQuery<CostCategory[]>({
    queryKey: ["/api/cost-categories"],
    enabled: canViewLabour || canViewActuals,
  });

  const { data: contractMetrics } = useQuery<ContractMetrics>({
    queryKey: ["/api/projects", projectId, "contract-metrics"],
    queryFn: () => apiRequest(`/api/projects/${projectId}/contract-metrics`, "GET"),
    // The contract price is only shown beside the margin, which Summary Only hides.
    enabled: !!projectId && canViewActuals && budgetAccess === "full" && !summaryOnly,
  });

  // Drill-down: which cost code's Bills are being inspected (null = closed).
  const [actualDrill, setActualDrill] = useState<{ costCodeId: string | null; title: string } | null>(null);
  const { data: drillData, isLoading: drillLoading } = useQuery<{
    total: number;
    bills: Array<{
      billId: string;
      billNumber: string | null;
      billType: string | null;
      status: string | null;
      billDate: string | null;
      supplierName: string;
      lineTotal: number;
      /** No line items yet — counted at its ex-GST subtotal under Uncategorized. */
      noLineItems?: boolean;
      lines: Array<{ id: string; description: string; total: number }>;
    }>;
  }>({
    queryKey: ["/api/projects", projectId, "budget-actuals", actualDrill?.costCodeId ?? "uncategorized"],
    queryFn: () =>
      apiRequest(
        `/api/projects/${projectId}/budget-actuals${actualDrill?.costCodeId ? `?costCodeId=${actualDrill.costCodeId}` : ""}`,
        "GET",
      ),
    enabled: !!projectId && !!actualDrill,
  });

  // Drill-down: which cost code's Labour is being inspected (null = closed).
  const [labourDrill, setLabourDrill] = useState<{ costCodeId: string | null; title: string } | null>(null);
  // Labour Hours drill-down: the timesheets behind a cost code's Pending or
  // Approved hours.
  const [hoursDrill, setHoursDrill] = useState<{ costCodeId: string; title: string; status: "submitted" | "approved" } | null>(null);
  const { data: hoursDrillData, isLoading: hoursDrillLoading } = useQuery<{
    totalHours: number;
    entries: Array<{
      timesheetId: string;
      workerName: string;
      isSubcontractor: boolean;
      date: string | null;
      hours: number;
      status: string;
      poStatus: string | null;
      description: string | null;
      isSplit: boolean;
    }>;
  }>({
    queryKey: ["/api/projects", projectId, "labour-hours-entries", hoursDrill?.costCodeId, hoursDrill?.status],
    queryFn: () =>
      apiRequest(
        `/api/projects/${projectId}/labour-hours-entries?costCodeId=${hoursDrill!.costCodeId}&status=${hoursDrill!.status}`,
        "GET",
      ),
    enabled: !!projectId && !!hoursDrill,
  });

  // A timesheet opened from the labour drill-down. Fetched on demand — the
  // drill-down only carries a summary of each one.
  const [openTimesheetId, setOpenTimesheetId] = useState<string | null>(null);
  const { data: openTimesheet } = useQuery<Timesheet>({
    queryKey: ["/api/timesheets", openTimesheetId],
    queryFn: () => apiRequest(`/api/timesheets/${openTimesheetId}`, "GET"),
    enabled: !!openTimesheetId,
  });
  // GET /api/timesheets/:id strips the pay rate for non-admin roles; saving
  // from a rate-less copy would wipe it, so those users get a read-only view.
  const timesheetEditable = (() => {
    const role = String((authUser as { roleName?: string } | null | undefined)?.roleName ?? "").toLowerCase();
    return role.includes("admin") || role.includes("owner") || role.includes("general manager");
  })();
  const closeTimesheet = () => {
    setOpenTimesheetId(null);
    queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "cost-summary"] });
    queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "labour-actuals"] });
    queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "labour-hours-entries"] });
    queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/labour-hours-budget`] });
  };
  const { data: labourDrillData, isLoading: labourDrillLoading } = useQuery<{
    total: number;
    entries: Array<{
      timesheetId: string;
      workerName: string;
      date: string;
      hours: number;
      rateCents: number;
      costCents: number;
      status: string;
    }>;
  }>({
    queryKey: ["/api/projects", projectId, "labour-actuals", labourDrill?.costCodeId ?? "uncategorized"],
    queryFn: () =>
      apiRequest(
        `/api/projects/${projectId}/labour-actuals${labourDrill?.costCodeId ? `?costCodeId=${labourDrill.costCodeId}` : ""}`,
        "GET",
      ),
    enabled: !!projectId && !!labourDrill,
  });

  // Drill-down: which row's Variations are being inspected (null = closed).
  // `key` is the cost-summary row key (a cost code id, or "variations").
  const [variationDrill, setVariationDrill] = useState<{ key: string; title: string } | null>(null);
  // Forecast → Committed: the POs behind a row, with Close / Reopen.
  const [poDrill, setPoDrill] = useState<{ key: string; title: string } | null>(null);
  const { data: variationDrillData, isLoading: variationDrillLoading } = useQuery<{
    total: number;
    lines: Array<{
      id: string;
      variationId: string;
      variationNumber: string;
      variationName: string;
      name: string | null;
      description: string;
      quantity: number;
      unitType: string;
      unitCostExTax: number;
      costCents: number;
    }>;
  }>({
    queryKey: ["/api/projects", projectId, "variation-costs", variationDrill?.key],
    queryFn: () =>
      apiRequest(`/api/projects/${projectId}/variation-costs?key=${encodeURIComponent(variationDrill!.key)}`, "GET"),
    enabled: !!projectId && !!variationDrill,
  });

  const formatCurrency = (cents: number) => {
    const dollars = cents / 100;
    const isWholeNumber = dollars % 1 === 0;
    
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: 'AUD',
      minimumFractionDigits: isWholeNumber ? 0 : 2,
      maximumFractionDigits: 2
    }).format(dollars);
  };

  const formatHours = (hours: string | number) => {
    const numHours = typeof hours === 'string' ? parseFloat(hours) : hours;
    return `${numHours.toFixed(1)}hrs`;
  };

  const getVarianceColor = (variance: number) => {
    if (variance > 0) return "text-[hsl(var(--bp-green))]";
    if (variance < 0) return "text-[hsl(var(--bp-coral))]";
    return "text-muted-foreground";
  };

  // How much of the budget has been consumed, banded:
  //   <95% under · 95–99% nearly there · 100–105% just over · >105% over.
  // Spend against no budget is its own state, not "over": most projects carry
  // unbudgeted cost codes, and colouring them all red makes the page read as
  // one solid wall of failure and stops meaning anything.
  // Banding lives in shared/projectCost.ts so the Summary Only view agrees.
  const budgetTone = sharedBudgetTone;

  const TONE_CLASS: Record<BudgetTone, string> = {
    under: "bg-[hsl(var(--status-success-bg))] text-[hsl(var(--status-success-fg))]",
    near: "bg-[hsl(var(--status-warning-bg))] text-[hsl(var(--status-warning-fg))]",
    at: "bg-[hsl(var(--status-caution-bg))] text-[hsl(var(--status-caution-fg))]",
    over: "bg-[hsl(var(--status-danger-bg))] text-[hsl(var(--status-danger-fg))]",
    unbudgeted: "bg-[hsl(var(--status-info-bg))] text-[hsl(var(--status-info-fg))]",
    neutral: "bg-muted text-muted-foreground",
  };

  // Solid fill for the % Used bar, so the bar agrees with its row's chips.
  const TONE_BAR: Record<BudgetTone, string> = {
    under: "[&>div]:bg-[hsl(var(--status-success-fg))]",
    near: "[&>div]:bg-[hsl(var(--status-warning-fg))]",
    at: "[&>div]:bg-[hsl(var(--status-caution-fg))]",
    over: "[&>div]:bg-[hsl(var(--status-danger-fg))]",
    unbudgeted: "[&>div]:bg-[hsl(var(--status-info-fg))]",
    neutral: "",
  };

  const TONE_LABEL: Record<BudgetTone, string> = {
    under: "Under",
    near: "Near",
    at: "At limit",
    over: "Over",
    unbudgeted: "Unbudgeted",
    neutral: "—",
  };

  const renderVarianceChip = (value: string, budgeted: number, used: number) => (
    <span
      className={cn(
        "inline-flex items-center justify-end px-2 h-5 rounded-md text-xs font-semibold tabular-nums",
        TONE_CLASS[budgetTone(budgeted, used)],
      )}
    >
      {value}
    </span>
  );

  // The drill-down previously printed the raw enum ("awaiting_payment") in a
  // plain outline badge. Paid is the state people scan for, so it carries the
  // only solid tone.
  const BILL_STATUS: Record<string, { label: string; tone: string }> = {
    paid: { label: "Paid", tone: "bg-[hsl(var(--status-success-bg))] text-[hsl(var(--status-success-fg))]" },
    awaiting_payment: { label: "Unpaid", tone: "bg-[hsl(var(--status-warning-bg))] text-[hsl(var(--status-warning-fg))]" },
    awaiting_approval: { label: "Approval", tone: "bg-muted text-muted-foreground" },
    needs_review: { label: "Review", tone: "bg-muted text-muted-foreground" },
    draft: { label: "Draft", tone: "bg-muted text-muted-foreground" },
  };

  const renderBillStatusChip = (status: string) => {
    const meta = BILL_STATUS[status] ?? {
      label: status.replace(/_/g, " "),
      tone: "bg-muted text-muted-foreground",
    };
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center w-full h-5 rounded-md text-[10px] font-medium capitalize",
          meta.tone,
        )}
      >
        {meta.label}
      </span>
    );
  };

  const renderStatusChip = (budgeted: number, used: number) => {
    const tone = budgetTone(budgeted, used);
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center w-[68px] h-5 rounded-md text-[10px] font-medium",
          TONE_CLASS[tone],
        )}
      >
        {TONE_LABEL[tone]}
      </span>
    );
  };

  const renderCategoryAmountChip = (value: number, variance = false) => {
    const tone = variance
      ? value > 0
        ? "bg-[hsl(var(--status-success-bg))] text-[hsl(var(--status-success-fg))]"
        : value < 0
          ? "bg-[hsl(var(--status-danger-bg))] text-[hsl(var(--status-danger-fg))]"
          : "bg-muted text-muted-foreground"
      : "bg-[hsl(var(--bp-subtle))] text-foreground";
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center px-2 h-5 rounded-md text-xs font-semibold tabular-nums",
          tone,
        )}
      >
        {formatCurrency(value)}
      </span>
    );
  };

  const totalBudgetedHours = labourHours.reduce((sum, item) => sum + parseFloat(item.budgetedHours || "0"), 0);
  const totalPendingHours = labourHours.reduce((sum, item) => sum + parseFloat(item.pendingHours || "0"), 0);
  const totalApprovedHours = labourHours.reduce((sum, item) => sum + parseFloat(item.approvedHours || "0"), 0);
  const totalActualHours = totalPendingHours + totalApprovedHours;
  const hoursRemaining = totalBudgetedHours - totalActualHours;
  const hoursPercentUsed = totalBudgetedHours > 0 ? Math.round((totalActualHours / totalBudgetedHours) * 100) : 0;

  // ── Cost table ─────────────────────────────────────────────────────────────
  // Rows come straight from the server (one per cost code, plus category-only,
  // uncoded-variation and Uncategorized rows), already labelled. The page only
  // groups them — by category ID, never by a label it builds itself.
  const costItems = fullCost?.rows ?? [];
  // Labour codes forecast from hours (Settings → Budget roles).
  const hasLabour = costItems.some((r) => r.labour);
  const { data: labourRolesData } = useLabourRoles(activeTab === "forecast" && hasLabour);
  const labourRoles = labourRolesData?.roles ?? [];
  const costTotals: ProjectCostTotals = fullCost?.totals ?? {
    originalBudgetCents: 0,
    variationsCents: 0,
    revisedBudgetCents: 0,
    billsCents: 0,
    labourCents: 0,
    spentCents: 0,
    committedCents: 0,
    remainingCents: 0,
    forecastFinalCents: 0,
  };
  // Cost to date (Costs tab): what's left of the budget after what's been
  // SPENT — bills + approved timesheets. Purchase orders are not in it.
  const toDateRemainingCents = costTotals.revisedBudgetCents - costTotals.spentCents;

  /** Group key + label for a row. Rows with no category share one "Other" group, listed last. */
  const NO_CATEGORY = "none";
  const groupOf = (r: ProjectCostRow) =>
    r.categoryId ? { key: r.categoryId, label: r.categoryLabel || "Unknown category" } : { key: NO_CATEGORY, label: "Other" };

  type CostSums = Pick<
    ProjectCostRow,
    "originalBudgetCents" | "variationsCents" | "revisedBudgetCents" | "billsCents" | "labourCents" | "spentCents" | "committedCents" | "remainingCents" | "forecastFinalCents"
  >;
  type CostRow =
    | ({ kind: "category"; id: string; groupKey: string; label: string; count: number; completeCount: number; changedCount: number } & CostSums)
    | { kind: "item"; id: string; item: ProjectCostRow; zebra: boolean };

  const costRows = useMemo<CostRow[]>(() => {
    const groups = new Map<string, { label: string; items: ProjectCostRow[] }>();
    costItems.forEach((item) => {
      const g = groupOf(item);
      if (!groups.has(g.key)) groups.set(g.key, { label: g.label, items: [] });
      groups.get(g.key)!.items.push(item);
    });
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const sorted = Array.from(groups.entries()).sort((a, b) => {
      if (a[0] === NO_CATEGORY) return 1;
      if (b[0] === NO_CATEGORY) return -1;
      return collator.compare(a[1].label, b[1].label);
    });
    const sum = (items: ProjectCostRow[], k: keyof CostSums) => items.reduce((s, i) => s + i[k], 0);
    const rows: CostRow[] = [];
    let itemIdx = 0;
    sorted.forEach(([groupKey, { label, items }]) => {
      // Server order within a group: cost codes by code, then the fixed rows.
      rows.push({
        kind: "category",
        id: `cat-${groupKey}`,
        groupKey,
        label,
        count: items.length,
        completeCount: items.filter((i) => i.complete).length,
        changedCount: items.filter((i) => i.completionStatus === "changed_after_complete").length,
        originalBudgetCents: sum(items, "originalBudgetCents"),
        variationsCents: sum(items, "variationsCents"),
        revisedBudgetCents: sum(items, "revisedBudgetCents"),
        billsCents: sum(items, "billsCents"),
        labourCents: sum(items, "labourCents"),
        spentCents: sum(items, "spentCents"),
        committedCents: sum(items, "committedCents"),
        remainingCents: sum(items, "remainingCents"),
        forecastFinalCents: sum(items, "forecastFinalCents"),
      });
      if (!collapsedCategories.has(groupKey)) {
        items.forEach((item) => {
          rows.push({ kind: "item", id: item.key, item, zebra: itemIdx % 2 === 1 });
          itemIdx++;
        });
      }
    });
    return rows;
  }, [costItems, collapsedCategories]);

  // Deep link: open the code's category, scroll its row into view, flash it.
  const deepLinkDone = useRef(false);
  useEffect(() => {
    const code = deepLink.code;
    if (deepLinkDone.current || !code || activeTab !== "forecast") return;
    const item = costItems.find((i) => i.key === code);
    if (!item) return;
    const groupKey = groupOf(item).key;
    if (collapsedCategories.has(groupKey)) {
      setCollapsedCategories((prev) => { const n = new Set(prev); n.delete(groupKey); return n; });
      return;
    }
    deepLinkDone.current = true;
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="budget-forecast-table-row-${CSS.escape(code)}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      el.style.outline = "2px solid hsl(var(--primary))";
      el.style.outlineOffset = "-2px";
      window.setTimeout(() => { el.style.outline = ""; el.style.outlineOffset = ""; }, 2500);
    });
  }, [deepLink.code, activeTab, costItems, collapsedCategories, costRows]);

  const allCategoryKeys = useMemo(
    () => Array.from(new Set(costItems.map((r) => groupOf(r).key))),
    [costItems],
  );

  // Forecast setup → "127 · … has no role": open its category, scroll the
  // Forecast row into view and flash it, so the Role cell is right there.
  const goToForecastRow = (costCodeId: string) => {
    const item = costItems.find((r) => r.costCodeId === costCodeId);
    if (item) {
      const key = groupOf(item).key;
      setCollapsedCategories((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
    // After the category opens and the row renders.
    window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="budget-forecast-table-row-${CSS.escape(costCodeId)}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.add("bp-row-flash");
      window.setTimeout(() => el.classList.remove("bp-row-flash"), 1600);
    }, 60);
  };

  const allCollapsed = allCategoryKeys.length > 0 && allCategoryKeys.every((k) => collapsedCategories.has(k));

  const toggleCollapseAll = () => {
    setCollapsedCategories(allCollapsed ? new Set() : new Set(allCategoryKeys));
  };

  /** A row's figure, whether it is a category subtotal or a single row. */
  const sumsOf = (r: CostRow): CostSums => (r.kind === "category" ? r : r.item);

  /** A money cell. Category rows show a chip; item rows show plain text, or a drill-down link when `onDrill` is given and the value isn't zero. */
  const moneyColumn = (
    id: string,
    label: string,
    field: keyof CostSums,
    opts: {
      width?: number; strong?: boolean; tone?: string;
      onDrill?: (item: ProjectCostRow) => void;
      /** Also link a $0 cell when this says so (e.g. a row whose POs are all closed). */
      drillWhenZero?: (item: ProjectCostRow) => boolean;
    } = {},
  ): ColumnDef<CostRow, unknown> => ({
    id,
    header: label,
    enableSorting: false,
    cell: ({ row }) => {
      const r = row.original;
      const value = sumsOf(r)[field];
      if (r.kind === "category") return renderCategoryAmountChip(value);
      // A finished (Complete) code reads as settled: grey figures.
      const done = r.item.completionStatus === "complete";
      if (opts.onDrill && (value !== 0 || opts.drillWhenZero?.(r.item))) {
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              opts.onDrill!(r.item);
            }}
            className={cn(
              "text-xs tabular-nums underline-offset-2 hover:underline",
              done ? "text-muted-foreground/60" : "text-[hsl(var(--bp-purple))]",
            )}
            data-testid={`button-${id}-${r.id}`}
          >
            {formatCurrency(value)}
          </button>
        );
      }
      return (
        <span
          className={cn(
            "text-xs tabular-nums",
            done ? "text-muted-foreground/60" : value === 0 ? "text-muted-foreground" : opts.tone,
            opts.strong && value !== 0 && !done && "font-semibold",
          )}
          data-testid={`text-${id}-${r.id}`}
        >
          {formatCurrency(value)}
        </span>
      );
    },
    size: opts.width ?? 110,
    meta: { defaultWidth: opts.width ?? 110, align: "right", headerLabel: label },
  });

  /**
   * Complete — one status per cost code, shared by the Costs and Forecast
   * tabs. Ticked, the code is forecast at what it actually cost. It never
   * blocks a bill, PO or timesheet; one saved after the tick shows an orange
   * "Changed — re-confirm" badge beside the code instead.
   */
  const completeColumn: ColumnDef<CostRow, unknown> = {
    id: "complete",
    header: "Complete",
    enableSorting: false,
    cell: ({ row }) => {
      const r = row.original;
      if (r.kind === "category") {
        return (
          <span className="text-[10px] tabular-nums text-muted-foreground">
            {r.completeCount}/{r.count}
            {r.changedCount > 0 && (
              <span
                className="ml-1.5 inline-flex items-center gap-0.5 font-medium text-[hsl(30_70%_38%)]"
                title={`${r.changedCount} changed since marked complete — re-confirm`}
                data-testid={`text-changed-count-${r.id}`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[hsl(var(--amber))]" />
                {r.changedCount}
              </span>
            )}
          </span>
        );
      }
      return (
        <div className="flex justify-center" onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={r.item.complete}
            disabled={completeMutation.isPending}
            onCheckedChange={(v) => completeMutation.mutate({ key: r.item.key, complete: v === true })}
            aria-label={`Mark ${r.item.label} complete`}
            title={
              r.item.completedAt
                ? `Complete since ${new Date(r.item.completedAt).toLocaleDateString("en-AU")} — forecast at what it actually cost`
                : "Complete: forecast this code at what it actually cost"
            }
            className={cn(r.item.completionStatus === "changed_after_complete" && "border-[hsl(var(--amber))] data-[state=checked]:bg-[hsl(var(--amber))]")}
            data-testid={`checkbox-complete-${r.id}`}
          />
        </div>
      );
    },
    size: 90,
    meta: { defaultWidth: 90, align: "center", headerLabel: "Complete" },
  };

  const costColumns = useMemo<ColumnDef<CostRow, unknown>[]>(() => [
    {
      id: "category",
      header: "Cost Code",
      enableSorting: false,
      cell: ({ row }) => {
        const r = row.original;
        if (r.kind === "category") {
          const isCollapsed = collapsedCategories.has(r.groupKey);
          return (
            <div className="flex items-center gap-1.5 text-xs">
              {isCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--bp-purple))]" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--bp-purple))]" />
              )}
              <span className="font-semibold uppercase tracking-wide">{r.label}</span>
              <Badge variant="secondary" className="h-4 px-1.5 text-data">{r.count}</Badge>
            </div>
          );
        }
        const item = r.item;
        const done = item.completionStatus === "complete";
        const changed = item.completionStatus === "changed_after_complete";
        return (
          <div className="flex min-w-0 items-center gap-1.5 pl-5 text-xs">
            <span className={cn("truncate font-medium", done && "text-muted-foreground/70")}>{item.label}</span>
            {item.costCodeArchived && (
              <Badge
                variant="secondary"
                className="h-4 flex-shrink-0 px-1 text-[10px] font-normal text-muted-foreground"
                title="This cost code is archived: it's hidden from pickers for new lines, but lines on it still count here."
                data-testid={`badge-archived-${r.id}`}
              >
                Archived
              </Badge>
            )}
            {activeTab === "forecast" && <LabourStatusChip row={item} />}
            {done && (
              <Check
                className="h-3 w-3 flex-shrink-0 text-muted-foreground/70"
                aria-label="Complete"
                data-testid={`icon-complete-${r.id}`}
              />
            )}
            {changed && (
              // Amber dot: something on this code changed after it was ticked
              // Complete. Hover says what; click re-confirms.
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  completeMutation.mutate({ key: item.key, complete: true, reconfirm: true });
                }}
                disabled={completeMutation.isPending}
                className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full hover:bg-[hsl(var(--amber))]/25 disabled:opacity-60"
                title={changedTitle(item)}
                aria-label={`Changed — re-confirm ${item.label}`}
                data-testid={`button-reconfirm-${r.id}`}
              >
                <span className="h-2 w-2 rounded-full bg-[hsl(var(--amber))]" />
              </button>
            )}
          </div>
        );
      },
      size: 260,
      meta: { defaultWidth: 260, flex: true, headerLabel: "Cost Code" },
    },
    moneyColumn("original", "Original", "originalBudgetCents"),
    moneyColumn("variations", "Variations", "variationsCents", {
      onDrill: (item) => setVariationDrill({ key: item.key, title: item.label }),
    }),
    moneyColumn("revised", "Revised", "revisedBudgetCents", { strong: true }),
    moneyColumn("bills", "Bills", "billsCents", {
      // Bills sit on a cost code, or on Uncategorized (no code / no lines yet).
      onDrill: (item) =>
        (item.kind === "costCode" || item.kind === "uncategorised") &&
        setActualDrill({ costCodeId: item.costCodeId, title: item.label }),
    }),
    moneyColumn("labour", "Labour", "labourCents", {
      onDrill: (item) =>
        (item.kind === "costCode" || item.kind === "uncategorised") &&
        setLabourDrill({ costCodeId: item.costCodeId, title: item.label }),
    }),
    moneyColumn("spent", "Spent", "spentCents", { width: 120, strong: true }),
    // Cost to date only. Purchase orders (committed) live on the Forecast tab.
    {
      id: "remaining",
      header: "Remaining",
      enableSorting: false,
      cell: ({ row }) => {
        const s = sumsOf(row.original);
        // Revised budget − spent: what's left of this code's budget.
        return (
          <span data-testid={`text-remaining-${row.original.id}`}>
            {renderVarianceChip(formatCurrency(s.revisedBudgetCents - s.spentCents), s.revisedBudgetCents, s.spentCents)}
          </span>
        );
      },
      size: 110,
      meta: { defaultWidth: 110, align: "right", headerLabel: "Remaining" },
    },
    {
      id: "status",
      header: "Status",
      enableSorting: false,
      cell: ({ row }) => {
        const s = sumsOf(row.original);
        const done = row.original.kind === "item" && row.original.item.completionStatus === "complete";
        return <span className={cn(done && "opacity-50")}>{renderStatusChip(s.revisedBudgetCents, s.spentCents)}</span>;
      },
      size: 90,
      meta: { defaultWidth: 90, align: "right", headerLabel: "Status" },
    },
    completeColumn,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [collapsedCategories, completeMutation.isPending, activeTab]);

  // Draft POs are never committed, but a muted "Draft POs $x (not in
  // forecast)" under the Committed figure means nothing raised gets missed.
  const draftPoByKey = forecastMeta?.draftPurchaseOrders?.byRowKey;
  const withDraftPoNote = (col: ColumnDef<CostRow, unknown>): ColumnDef<CostRow, unknown> => ({
    ...col,
    cell: (ctx: any) => {
      const base = (col.cell as any)(ctx);
      const r = ctx.row.original as CostRow;
      const draft = r.kind === "item" ? draftPoByKey?.[r.item.key] ?? 0 : 0;
      if (!draft) return base;
      return (
        <span className="flex flex-col items-end leading-none gap-px">
          {base}
          <span
            className="text-[10px] leading-[10px] text-muted-foreground/80 text-right whitespace-normal"
            title="Draft POs aren't approved yet, so they're not in Committed or the forecast"
            data-testid={`text-draft-pos-${r.id}`}
          >
            Draft POs {formatCurrency(draft)} (not in forecast)
          </span>
        </span>
      );
    },
  });

  // ── Forecast table ─────────────────────────────────────────────────────────
  // Same rows, read forward: what each code is expected to cost in the end.
  // Not complete → the larger of budget and spent + committed (work to come
  // is assumed to use its budget). Complete → what it actually cost.
  const forecastColumns = useMemo<ColumnDef<CostRow, unknown>[]>(() => [
    costColumns[0],
    moneyColumn("f-revised", "Budget", "revisedBudgetCents", { strong: true }),
    moneyColumn("f-spent", "Spent", "spentCents", { width: 120 }),
    // Open POs not yet billed + subbie hours waiting for a PO.
    withDraftPoNote(moneyColumn("f-committed", "Committed (POs)", "committedCents", {
      width: 120,
      tone: "text-[hsl(var(--amber))] font-medium",
      // POs sit on a cost code, or on Uncategorized (no code / no lines).
      onDrill: (item) =>
        (item.kind === "costCode" || item.kind === "uncategorised") &&
        setPoDrill({ key: item.key, title: item.label }),
      // Closed POs commit $0 — still openable, so they can be reopened.
      drillWhenZero: (item) => poRowKeys.has(item.key),
    })),
    // Labour codes only: role (project override), hours, and the linked
    // % done ⇄ hours-to-go inputs that drive their Forecast cost.
    ...(hasLabour ? ([
      {
        id: "f-role",
        header: "Role",
        enableSorting: false,
        cell: ({ row }) => (row.original.kind === "item" ? <LabourRoleCell row={row.original.item} projectId={projectId!} roles={labourRoles} /> : null),
        size: 150,
        meta: { defaultWidth: 150, headerLabel: "Role" },
      },
      {
        id: "f-hours",
        header: "Hours",
        enableSorting: false,
        cell: ({ row }) => (row.original.kind === "item" ? <LabourHoursCell row={row.original.item} /> : null),
        size: 100,
        meta: { defaultWidth: 100, align: "right", headerLabel: "Hours (spent / budget)" },
      },
      {
        id: "f-pct",
        header: "% done",
        enableSorting: false,
        cell: ({ row }) => (row.original.kind === "item" && row.original.item.labour
          ? <LabourProgressInput row={row.original.item} projectId={projectId!} field="percentComplete" />
          : null),
        size: 74,
        meta: { defaultWidth: 74, align: "right", headerLabel: "% done" },
      },
      {
        id: "f-togo",
        header: "Hrs to go",
        enableSorting: false,
        cell: ({ row }) => (row.original.kind === "item" && row.original.item.labour
          ? <LabourProgressInput row={row.original.item} projectId={projectId!} field="remainingHours" />
          : null),
        size: 84,
        meta: { defaultWidth: 84, align: "right", headerLabel: "Hrs to go" },
      },
    ] as ColumnDef<CostRow, unknown>[]) : []),
    moneyColumn("f-forecast", "Forecast cost", "forecastFinalCents", { width: 120, strong: true }),
    {
      id: "f-variance",
      header: "Over / under",
      enableSorting: false,
      cell: ({ row }) => {
        const s = sumsOf(row.original);
        // Positive = saving against budget, negative = overrun.
        const v = s.revisedBudgetCents - s.forecastFinalCents;
        if (row.original.kind === "category") return renderCategoryAmountChip(v, true);
        return (
          <span
            className={cn("text-xs tabular-nums font-semibold", v === 0 ? "text-muted-foreground" : getVarianceColor(v))}
            data-testid={`text-f-variance-${row.original.id}`}
          >
            {v === 0 ? "—" : `${v > 0 ? "+" : "−"}${formatCurrency(Math.abs(v))}`}
          </span>
        );
      },
      size: 110,
      meta: { defaultWidth: 110, align: "right", headerLabel: "Over / under" },
    },
    completeColumn,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [costColumns, completeMutation.isPending, poRowKeys, draftPoByKey, hasLabour, labourRoles, projectId]);

  const filteredLabourHours = hideEmptyCostCodes
    ? labourHours.filter(item => {
        const budgeted = parseFloat(item.budgetedHours || "0");
        const pending = parseFloat(item.pendingHours || "0");
        const approved = parseFloat(item.approvedHours || "0");
        return budgeted !== 0 || pending !== 0 || approved !== 0;
      })
    : labourHours;

  // labour_hours_budget caches the cost code title but not its number, so the
  // code (and its category) has to be looked up to order rows the way the cost
  // codes page does.
  const costCodeMeta = useMemo(() => {
    const categoryById = new Map(allCostCategories.map((c) => [c.id, c]));
    const meta = new Map<string, { code: string; categoryCode: string; categoryTitle: string }>();
    allCostCodes.forEach((cc) => {
      const category = cc.categoryId ? categoryById.get(cc.categoryId) : undefined;
      meta.set(cc.id, {
        code: cc.code,
        categoryCode: category?.code ?? "",
        categoryTitle: category?.title ?? "Uncategorized",
      });
    });
    return meta;
  }, [allCostCodes, allCostCategories]);

  // Codes read as numbers ("100", "119"); anything else falls back to lexical.
  const compareCode = (a: string, b: string) => {
    const aNum = parseFloat(a);
    const bNum = parseFloat(b);
    if (!isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
    return a.localeCompare(b);
  };

  type HoursRow =
    | {
        kind: "category";
        id: string;
        categoryTitle: string;
        count: number;
        budgeted: number;
        pending: number;
        approved: number;
      }
    | { kind: "item"; id: string; item: LabourHoursBudget; code: string; zebra: boolean };

  const hoursSortValue = (
    e: { item: LabourHoursBudget; code: string },
    id: string,
  ): number | string => {
    const budgeted = parseFloat(e.item.budgetedHours || "0");
    const pending = parseFloat(e.item.pendingHours || "0");
    const approved = parseFloat(e.item.approvedHours || "0");
    const total = pending + approved;
    switch (id) {
      case "budgeted": return budgeted;
      case "pending": return pending;
      case "approved": return approved;
      case "total": return total;
      case "variance": return budgeted - total;
      case "percentUsed": return budgeted > 0 ? (total / budgeted) * 100 : 0;
      default: {
        const code = parseFloat(e.code);
        return isNaN(code) ? (e.item.costCodeTitle || "") : code;
      }
    }
  };

  const hoursRows = useMemo<HoursRow[]>(() => {
    type Entry = { item: LabourHoursBudget; code: string; categoryCode: string; categoryTitle: string };
    const groups = new Map<string, { categoryCode: string; entries: Entry[] }>();

    filteredLabourHours.forEach((item) => {
      const meta = item.costCodeId ? costCodeMeta.get(item.costCodeId) : undefined;
      // Fall back to the cached category title when the code has since been
      // deleted, so the row still lands in a sensible group.
      const categoryTitle = meta?.categoryTitle ?? item.categoryTitle ?? "Uncategorized";
      const entry: Entry = {
        item,
        code: meta?.code ?? "",
        categoryCode: meta?.categoryCode ?? "",
        categoryTitle,
      };
      if (!groups.has(categoryTitle)) {
        groups.set(categoryTitle, { categoryCode: entry.categoryCode, entries: [] });
      }
      const group = groups.get(categoryTitle)!;
      if (!group.categoryCode && entry.categoryCode) group.categoryCode = entry.categoryCode;
      group.entries.push(entry);
    });

    const sortedGroups = Array.from(groups.entries()).sort((a, b) => {
      // Uncategorized has no code to sort on, so it sits at the bottom.
      if (a[0] === "Uncategorized") return 1;
      if (b[0] === "Uncategorized") return -1;
      if (a[1].categoryCode && b[1].categoryCode) return compareCode(a[1].categoryCode, b[1].categoryCode);
      return a[0].localeCompare(b[0]);
    });

    const rows: HoursRow[] = [];
    let itemIdx = 0;
    sortedGroups.forEach(([categoryTitle, group]) => {
      const byCostCode = (a: Entry, b: Entry) => {
        if (a.code && b.code) return compareCode(a.code, b.code);
        if (a.code) return -1;
        if (b.code) return 1;
        return (a.item.costCodeTitle || "").localeCompare(b.item.costCodeTitle || "");
      };
      const entries = [...group.entries].sort((a, b) => {
        if (!hoursSort) return byCostCode(a, b);
        const av = hoursSortValue(a, hoursSort.id);
        const bv = hoursSortValue(b, hoursSort.id);
        const cmp =
          typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av).localeCompare(String(bv));
        // Ties keep cost code order so the list never jumps around.
        return (hoursSort.dir === "asc" ? cmp : -cmp) || byCostCode(a, b);
      });
      rows.push({
        kind: "category",
        id: `hours-cat-${categoryTitle}`,
        categoryTitle,
        count: entries.length,
        budgeted: entries.reduce((sum, e) => sum + parseFloat(e.item.budgetedHours || "0"), 0),
        pending: entries.reduce((sum, e) => sum + parseFloat(e.item.pendingHours || "0"), 0),
        approved: entries.reduce((sum, e) => sum + parseFloat(e.item.approvedHours || "0"), 0),
      });
      if (collapsedHourCategories.has(categoryTitle)) return;
      entries.forEach((e) => {
        rows.push({ kind: "item", id: e.item.id, item: e.item, code: e.code, zebra: itemIdx % 2 === 1 });
        itemIdx++;
      });
    });
    return rows;
  }, [filteredLabourHours, costCodeMeta, collapsedHourCategories, hoursSort]);

  const hourCategoryTitles = useMemo(
    () => hoursRows.filter((r) => r.kind === "category").map((r) => (r as { categoryTitle: string }).categoryTitle),
    [hoursRows],
  );
  const allHourCategoriesCollapsed =
    hourCategoryTitles.length > 0 && hourCategoryTitles.every((t) => collapsedHourCategories.has(t));

  const toggleHoursCollapseAll = () => {
    setCollapsedHourCategories(allHourCategoriesCollapsed ? new Set() : new Set(hourCategoryTitles));
  };

  const renderHoursChip = (value: number, variance = false) => {
    const tone = variance
      ? value > 0
        ? "bg-[hsl(var(--status-success-bg))] text-[hsl(var(--status-success-fg))]"
        : value < 0
          ? "bg-[hsl(var(--status-danger-bg))] text-[hsl(var(--status-danger-fg))]"
          : "bg-muted text-muted-foreground"
      : "bg-[hsl(var(--bp-subtle))] text-foreground";
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center px-2 h-5 rounded-md text-xs font-semibold tabular-nums",
          tone,
        )}
      >
        {formatHours(value)}
      </span>
    );
  };

  // Pending / Approved hours open the timesheets behind them (when there are any).
  const renderHoursDrillCell = (
    r: HoursRow,
    value: number,
    status: "submitted" | "approved",
    colour: string,
    testId: string,
  ) => {
    const costCodeId = r.kind === "category" ? null : r.item.costCodeId;
    if (!costCodeId || value <= 0) {
      return (
        <span className={cn("text-xs tabular-nums", colour)} data-testid={testId}>
          {formatHours(value)}
        </span>
      );
    }
    const title = r.kind === "category" ? "" : `${r.code ? `${r.code} - ` : ""}${r.item.costCodeTitle || ""}`;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setHoursDrill({ costCodeId, title, status });
        }}
        className={cn("text-xs tabular-nums underline-offset-2 hover:underline", colour)}
        title={status === "submitted" ? "View pending timesheets" : "View approved timesheets"}
        data-testid={testId}
      >
        {formatHours(value)}
      </button>
    );
  };

  const labourHoursColumns = useMemo<ColumnDef<HoursRow, unknown>[]>(() => {
    const hoursOf = (r: HoursRow, field: "budgetedHours" | "pendingHours" | "approvedHours") =>
      r.kind === "category"
        ? field === "budgetedHours"
          ? r.budgeted
          : field === "pendingHours"
            ? r.pending
            : r.approved
        : parseFloat(r.item[field] || "0");
    const totalOf = (r: HoursRow) => hoursOf(r, "pendingHours") + hoursOf(r, "approvedHours");
    const varianceOf = (r: HoursRow) => hoursOf(r, "budgetedHours") - totalOf(r);

    return [
      {
        id: "costCode",
        header: () => (
          <HoursSortHeader
            label="Cost Code"
            id="costCode"
            sort={hoursSort}
            onSort={toggleHoursSort}
            
          />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          if (r.kind === "category") {
            const isCollapsed = collapsedHourCategories.has(r.categoryTitle);
            return (
              <div className="flex items-center gap-1.5 text-xs">
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--bp-purple))]" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--bp-purple))]" />
                )}
                <span className="font-semibold uppercase tracking-wide truncate">{r.categoryTitle}</span>
                <Badge variant="secondary" className="h-4 px-1.5 text-data">{r.count}</Badge>
              </div>
            );
          }
          const title = r.item.costCodeTitle || "Uncategorized";
          // budget_line_items stores titles as "121 - Cleaning & Handover"; if
          // hours rows ever do the same, don't print the code twice.
          const titleHasCode = !!r.code && title.trimStart().startsWith(r.code);
          return (
            <div className="flex items-center gap-2 pl-5 min-w-0">
              {r.code && !titleHasCode && (
                <span className="text-xs tabular-nums text-muted-foreground shrink-0">{r.code}</span>
              )}
              <span className="text-xs font-medium truncate">{title}</span>
            </div>
          );
        },
        size: 260,
        meta: { defaultWidth: 260, flex: true, headerLabel: "Cost Code" },
      },
      {
        id: "budgeted",
        header: () => (
          <HoursSortHeader
            label="Budgeted"
            id="budgeted"
            sort={hoursSort}
            onSort={toggleHoursSort}
            align="right"
          />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const value = hoursOf(r, "budgetedHours");
          if (r.kind === "category") return renderHoursChip(value);
          return (
            <span className="text-xs tabular-nums" data-testid={`text-budgeted-${r.id}`}>
              {formatHours(value)}
            </span>
          );
        },
        size: 100,
        meta: { defaultWidth: 100, align: "right", headerLabel: "Budgeted" },
      },
      {
        id: "pending",
        header: () => (
          <HoursSortHeader
            label="Pending"
            id="pending"
            sort={hoursSort}
            onSort={toggleHoursSort}
            align="right"
          />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const value = hoursOf(r, "pendingHours");
          if (r.kind === "category") return renderHoursChip(value);
          return renderHoursDrillCell(r, value, "submitted", "text-[hsl(var(--bp-amber))]", `text-pending-${r.id}`);
        },
        size: 100,
        meta: { defaultWidth: 100, align: "right", headerLabel: "Pending" },
      },
      {
        id: "approved",
        header: () => (
          <HoursSortHeader
            label="Approved"
            id="approved"
            sort={hoursSort}
            onSort={toggleHoursSort}
            align="right"
          />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const value = hoursOf(r, "approvedHours");
          if (r.kind === "category") return renderHoursChip(value);
          return renderHoursDrillCell(r, value, "approved", "", `text-approved-${r.id}`);
        },
        size: 100,
        meta: { defaultWidth: 100, align: "right", headerLabel: "Approved" },
      },
      {
        id: "total",
        header: () => (
          <HoursSortHeader
            label="Total"
            id="total"
            sort={hoursSort}
            onSort={toggleHoursSort}
            align="right"
          />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const value = totalOf(r);
          if (r.kind === "category") return renderHoursChip(value);
          return (
            <span className="text-xs tabular-nums font-medium" data-testid={`text-total-${r.id}`}>
              {formatHours(value)}
            </span>
          );
        },
        size: 100,
        meta: { defaultWidth: 100, align: "right", headerLabel: "Total" },
      },
      {
        id: "variance",
        header: () => (
          <HoursSortHeader
            label="Variance"
            id="variance"
            sort={hoursSort}
            onSort={toggleHoursSort}
            align="right"
          />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const budgeted = hoursOf(r, "budgetedHours");
          const total = totalOf(r);
          return (
            <span data-testid={`text-variance-${r.id}`}>
              {renderVarianceChip(formatHours(budgeted - total), budgeted, total)}
            </span>
          );
        },
        size: 100,
        meta: { defaultWidth: 100, align: "right", headerLabel: "Variance" },
      },
      {
        id: "percentUsed",
        header: () => (
          <HoursSortHeader
            label="% Used"
            id="percentUsed"
            sort={hoursSort}
            onSort={toggleHoursSort}
            align="right"
          />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const budgeted = hoursOf(r, "budgetedHours");
          const percentUsed = budgeted > 0 ? Math.round((totalOf(r) / budgeted) * 100) : 0;
          const tone = budgetTone(budgeted, totalOf(r));
          return (
            // The bar fills whatever room the column is given, so widening the
            // column widens the bar. Progress clamps at 100, so the number
            // beside it carries the overrun.
            <div className="flex items-center gap-2 w-full min-w-0">
              <Progress
                value={percentUsed}
                className={cn("flex-1 min-w-0 h-1.5", TONE_BAR[tone])}
              />
              <span className="text-xs tabular-nums shrink-0 w-9 text-right">{percentUsed}%</span>
            </div>
          );
        },
        size: 140,
        meta: { defaultWidth: 140, align: "right", headerLabel: "% Used" },
      } satisfies ColumnDef<HoursRow, unknown> & { meta: DataTableColumnMeta },
    ];
  }, [collapsedHourCategories, hoursSort]);

  const handleToggleEmpty = (checked: boolean) => {
    setHideEmptyCostCodes(checked);
    try { localStorage.setItem('budget-hide-empty-cost-codes', JSON.stringify(checked)); } catch {}
  };

  const toggleHeaderExpanded = () => {
    setHeaderExpanded((prev) => {
      const next = !prev;
      try { localStorage.setItem('budget-header-expanded', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  // Always-live figures without a manual Recalculate button, and without
  // writing anything just because the page was opened: GET
  // /projects/:id/labour-hours-budget works the hours out on read and only
  // rewrites its stored rows when an input changed. (This page used to POST
  // /labour-hours-budget/recalculate on every load.)
  const isRecalculating = labourHoursFetching;

  // ── Tables ──────────────────────────────────────────────────────────────
  // The page builds its own category rows (with their subtotals) and orders
  // them, so the tables don't sort or group — header clicks would scatter the
  // items away from their category. Properties (show/hide, widths) still work.
  const noSort = <T,>(cols: ReturnType<typeof fromColumnDefs<T>>) => cols.map((c) => ({ ...c, sortValue: undefined }));
  const costTableColumns = useMemo(() => noSort(fromColumnDefs(costColumns, { primary: "category" })), [costColumns]);
  const forecastTableColumns = useMemo(() => noSort(fromColumnDefs(forecastColumns, { primary: "category" })), [forecastColumns]);
  const hoursTableColumns = useMemo(() => noSort(fromColumnDefs(labourHoursColumns)), [labourHoursColumns]);
  const costTableState = useMoradaTableState({ storageKey: "budget-costs", viewKey: "all", defaultGroupBy: "none", defaultSortBy: "page", columns: costTableColumns, legacyScope: "budget-costs-v3" });
  const forecastTableState = useMoradaTableState({ storageKey: "budget-forecast", viewKey: "all", defaultGroupBy: "none", defaultSortBy: "page", columns: forecastTableColumns, legacyScope: "budget-forecast-v1" });
  const hoursTableState = useMoradaTableState({ storageKey: "budget-hours", viewKey: "all", defaultGroupBy: "none", defaultSortBy: "page", columns: hoursTableColumns, legacyScope: "budget-hours-v2" });
  const toggleCostCategory = (row: CostRow) => {
    if (row.kind !== "category") return;
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(row.groupKey)) next.delete(row.groupKey);
      else next.add(row.groupKey);
      return next;
    });
  };

  if (canViewActuals && costLoading) {
    return (
      <div className="flex flex-col h-full">
        <div className="h-9 bg-background flex items-center px-2 gap-4 flex-shrink-0">
          <Skeleton className="h-5 w-24" />
        </div>
        <div className="h-9 bg-background flex items-center px-2 border-b border-border flex-shrink-0">
          <Skeleton className="h-6 w-32" />
        </div>
        <div className="p-2 space-y-2">
          <div className="grid gap-2 grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (!canViewActuals && !canViewLabour) {
    return (
      <EmptyState
        icon={AlertCircle}
        title="No budget access"
        description="You don't have permission to view the budget. Contact your administrator to request access."
        variant="inline"
        className="h-full"
        data-testid="page-budget-no-access"
      />
    );
  }

  // Row banding tints — warm muted in light mode, subtle foreground overlay in
  // dark mode (where --muted ≈ --card). Shared with the Monthly Actuals view.
  const rowTints = financialRowTints(isDark);
  /**
   * Costs / Forecast row background. A Complete code that changed after its
   * tick is tinted amber with an amber left edge until it's re-confirmed.
   */
  const costRowStyle = (row: CostRow): CSSProperties => {
    if (row.kind === "category") return financialRowBgStyle(rowTints.category);
    if (row.item.completionStatus === "changed_after_complete") {
      const tint = isDark ? "hsl(var(--amber) / 0.2)" : "hsl(var(--amber) / 0.2)";
      // The table draws --mdt-row-edge on the row's sticky left edge.
      return {
        backgroundColor: tint,
        ["--mdt-row-bg"]: `linear-gradient(${tint}, ${tint}), hsl(var(--card))`,
        ["--mdt-row-edge"]: "inset 3px 0 0 hsl(var(--amber))",
      } as CSSProperties;
    }
    return financialRowBgStyle(row.zebra ? rowTints.zebra : null);
  };

  // ── Financial header figures (ex GST) ──────────────────────────────────────
  // Two bands that never mix: COST (budget vs spend, no margin anywhere) and
  // MARGIN (the client's contract price against cost). Cost figures are the
  // table totals, so the header always equals the sum of the table.
  //
  // The contract comes only from contract-metrics. If that hasn't loaded (or
  // failed) the margin shows "—" rather than quietly using a cost figure as if
  // it were the client's price.
  const contractKnown = !!contractMetrics;
  const originalContractCents = contractMetrics?.originalContractPriceExGstCents ?? 0;
  const contractVariationsCents = contractMetrics?.approvedVariationsExGstCents ?? 0;
  const revisedContractCents = contractMetrics?.revisedContractPriceExGstCents ?? 0;
  // Planned: the margin priced in — contract less the cost budget.
  const plannedMarginCents = revisedContractCents - costTotals.revisedBudgetCents;
  // Forecast: contract less what the job looks like costing. Per row, the
  // larger of its budget and spent + committed — overruns cut margin, rows
  // still under budget assume the budget gets spent.
  const forecastMarginCents = revisedContractCents - costTotals.forecastFinalCents;
  const pctOfContract = (cents: number) =>
    contractKnown && revisedContractCents > 0 ? (cents / revisedContractCents) * 100 : null;
  const plannedMarginPct = pctOfContract(plannedMarginCents);
  const forecastMarginPct = pctOfContract(forecastMarginCents);
  // Gross profit to date (Costs tab): the whole job's revised contract price
  // ex GST less what has actually been spent — bills + labour. Nothing from
  // the Forecast tab (committed POs, Complete ticks, budgets) feeds it, so the
  // two tabs can't move each other.
  const grossProfitToDateCents = revisedContractCents - costTotals.spentCents;
  const grossProfitToDatePct = pctOfContract(grossProfitToDateCents);
  const money = (cents: number, known = true) => (known ? formatCurrency(cents) : "—");
  const pct = (value: number | null) => (value === null ? "—" : `${value.toFixed(1)}%`);
  // Cost to date: how much of the budget has been spent.
  const spentPctOfBudget = costTotals.revisedBudgetCents > 0
    ? Math.round((costTotals.spentCents / costTotals.revisedBudgetCents) * 100)
    : null;

  // "Reviewed 12 days ago" — and how far the margin has moved since.
  const lastReview = forecastMeta?.lastReview ?? null;
  const reviewAgeDays = lastReview ? differenceInCalendarDays(new Date(), new Date(lastReview.reviewedAt)) : null;
  const reviewDue = reviewAgeDays === null || reviewAgeDays > FORECAST_REVIEW_DUE_DAYS;
  const marginMovedCents = lastReview && contractKnown ? forecastMarginCents - lastReview.forecastMarginCents : null;
  const doubleCounts = forecastMeta?.possibleDoubleCounts ?? [];

  return (
    <div className="flex flex-col h-full" data-testid="page-budget">
      {/* TAB ROW */}
      <div className="bg-background border-b border-border flex-shrink-0">
        <div className="flex h-10 items-stretch justify-between gap-2 px-2">
          {/* LEFT: tabs */}
          <div className="flex items-stretch">
            {canViewActuals && (
              <button
                onClick={() => setActiveTab("costs")}
                className={cn(
                  "relative h-full px-3 text-[12px] font-medium transition-colors flex items-center gap-1",
                  activeTab === "costs"
                    ? "text-[hsl(var(--bp-purple))]"
                    : "text-muted-foreground hover:text-foreground",
                )}
                data-testid="tab-costs"
              >
                <DollarSign className="w-3 h-3" />
                <span>Costs</span>
                {activeTab === "costs" && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[hsl(var(--bp-purple))] rounded-t-sm" />
                )}
              </button>
            )}
            {canViewActuals && !summaryOnly && (
              <button
                onClick={() => setActiveTab("forecast")}
                className={cn(
                  "relative h-full px-3 text-[12px] font-medium transition-colors flex items-center gap-1",
                  activeTab === "forecast"
                    ? "text-[hsl(var(--bp-purple))]"
                    : "text-muted-foreground hover:text-foreground",
                )}
                data-testid="tab-forecast"
              >
                <TrendingUp className="w-3 h-3" />
                <span>Forecast</span>
                {activeTab === "forecast" && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[hsl(var(--bp-purple))] rounded-t-sm" />
                )}
              </button>
            )}
            {canViewLabour && (
              <button
                onClick={() => setActiveTab("hours")}
                className={cn(
                  "relative h-full px-3 text-[12px] font-medium transition-colors flex items-center gap-1",
                  activeTab === "hours"
                    ? "text-[hsl(var(--bp-purple))]"
                    : "text-muted-foreground hover:text-foreground",
                )}
                data-testid="tab-labour-hours"
              >
                <Clock className="w-3 h-3" />
                <span>Labour Hours</span>
                {activeTab === "hours" && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[hsl(var(--bp-purple))] rounded-t-sm" />
                )}
              </button>
            )}
          </div>

          {/* RIGHT: refresh indicator + columns picker */}
          <div className="flex items-center gap-2">
            {isRecalculating && (
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-muted-foreground" data-testid="indicator-recalculating" />
            )}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  size="icon"
                  variant="outline"
                  data-testid="button-columns"
                  title="Show or hide columns"
                  aria-label="Show or hide columns"
                >
                  <Columns3 className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-auto p-0">
                {activeTab === "costs" && summaryOnly ? (
                  <div className="p-3 text-xs text-muted-foreground">No columns in the budget summary.</div>
                ) : (
                  <div className="w-72 p-3" data-testid="panel-budget-properties">
                    {activeTab === "costs" ? (
                      <PropertiesPanel columns={costTableColumns} state={costTableState} />
                    ) : activeTab === "forecast" ? (
                      <PropertiesPanel columns={forecastTableColumns} state={forecastTableState} />
                    ) : (
                      <PropertiesPanel columns={hoursTableColumns} state={hoursTableState} />
                    )}
                  </div>
                )}
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* HERO SUMMARY — the headline figure gets the size, the rest support it.
            Previously all four sat at 12px inside the 40px tab row, so nothing
            read as the number that matters. Doubles as the expand affordance. */}
        <button
          type="button"
          onClick={toggleHeaderExpanded}
          className="w-full flex items-center gap-5 px-4 py-2.5 border-b border-border bg-[hsl(var(--bp-subtle))] hover-elevate text-left"
          data-testid="button-header-toggle"
          aria-expanded={headerExpanded}
          title={headerExpanded ? "Hide detail" : "Show detail"}
        >
          {activeTab === "costs" && summaryOnly && costSummary?.access === "summary" && (
            <div className="flex flex-col leading-none">
              <span className="text-[9px] uppercase tracking-wide text-muted-foreground mb-1">Budget used</span>
              <span className="text-3xl font-bold tabular-nums leading-none text-foreground" data-testid="header-summary-used">
                {costSummary.total.usedPct === null ? "—" : `${costSummary.total.usedPct}%`}
              </span>
            </div>
          )}
          {activeTab === "costs" && canViewActuals && !summaryOnly && (
            <>
              <div className="flex flex-col leading-none">
                <span className="text-[9px] uppercase tracking-wide text-muted-foreground mb-1">Budget spent</span>
                <span
                  className="text-3xl font-bold tabular-nums leading-none text-foreground"
                  data-testid="header-spent-percent"
                >
                  {spentPctOfBudget === null ? "—" : `${spentPctOfBudget}%`}
                </span>
              </div>
              <div className="h-8 w-px bg-border flex-shrink-0" />
              <div className="flex items-center gap-6 min-w-0 flex-wrap">
                {[
                  { label: "Revised Budget", value: formatCurrency(costTotals.revisedBudgetCents), color: "text-foreground" },
                  { label: "Spent", value: formatCurrency(costTotals.spentCents), color: "text-foreground" },
                  { label: "Remaining", value: formatCurrency(toDateRemainingCents), color: getVarianceColor(toDateRemainingCents) },
                ].map((stat) => (
                  <div key={stat.label} className="flex flex-col leading-tight">
                    <span className="text-[9px] uppercase tracking-wide text-muted-foreground">
                      {stat.label} <span className="normal-case font-normal">ex GST</span>
                    </span>
                    <span className={cn("text-sm font-semibold tabular-nums", stat.color)}>{stat.value}</span>
                  </div>
                ))}
              </div>
              {/* Gross profit to date — revised contract ex GST less bills +
                  labour. Deliberately NOT the Forecast tab's margin: nothing
                  set on the Forecast tab changes this figure. */}
              <div
                className="ml-auto flex items-center gap-4 pl-4 border-l border-border flex-shrink-0"
                title="Revised contract price ex GST, less bills and labour spent to date"
              >
                <div className="flex flex-col leading-tight items-end">
                  <span className="text-[9px] uppercase tracking-wide text-muted-foreground">
                    Gross profit <span className="normal-case font-normal">ex GST</span>
                  </span>
                  <span
                    className={cn(
                      "text-sm font-semibold tabular-nums",
                      contractKnown ? getVarianceColor(grossProfitToDateCents) : "text-muted-foreground",
                    )}
                    data-testid="header-costs-margin-amount"
                  >
                    {money(grossProfitToDateCents, contractKnown)}
                  </span>
                </div>
                <div className="flex flex-col leading-none items-end">
                  <span className="text-[9px] uppercase tracking-wide text-muted-foreground mb-1">GP</span>
                  <span
                    className={cn(
                      "text-3xl font-bold tabular-nums leading-none",
                      contractKnown ? getVarianceColor(grossProfitToDateCents) : "text-muted-foreground",
                    )}
                    data-testid="header-costs-margin-percent"
                  >
                    {pct(grossProfitToDatePct)}
                  </span>
                </div>
              </div>
            </>
          )}

          {activeTab === "forecast" && canViewActuals && !summaryOnly && (
            <>
              <div className="flex flex-col leading-none">
                <span className="text-[9px] uppercase tracking-wide text-muted-foreground mb-1">Forecast margin</span>
                <span
                  className={cn(
                    "text-3xl font-bold tabular-nums leading-none",
                    contractKnown ? getVarianceColor(forecastMarginCents) : "text-muted-foreground",
                  )}
                  data-testid="header-margin-percent"
                >
                  {pct(forecastMarginPct)}
                </span>
              </div>
              <div className="h-8 w-px bg-border flex-shrink-0" />
              <div className="flex items-center gap-6 min-w-0 flex-wrap">
                {[
                  { label: "Revised Contract", value: money(revisedContractCents, contractKnown), color: "text-foreground" },
                  { label: "Forecast Cost", value: formatCurrency(costTotals.forecastFinalCents), color: "text-foreground" },
                  {
                    label: "Forecast Margin",
                    value: money(forecastMarginCents, contractKnown),
                    color: contractKnown ? getVarianceColor(forecastMarginCents) : "text-muted-foreground",
                  },
                  {
                    label: "Planned Margin",
                    value: `${money(plannedMarginCents, contractKnown)} (${pct(plannedMarginPct)})`,
                    color: "text-muted-foreground",
                  },
                ].map((stat) => (
                  <div key={stat.label} className="flex flex-col leading-tight">
                    {/* Every figure on the Budget page is ex GST. It is stated on
                        each one because the same labels appear inc GST on the
                        CASH dashboard, and an unlabelled pair looks like a bug. */}
                    <span className="text-[9px] uppercase tracking-wide text-muted-foreground">
                      {stat.label} <span className="normal-case font-normal">ex GST</span>
                    </span>
                    <span className={cn("text-sm font-semibold tabular-nums", stat.color)}>{stat.value}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {activeTab === "hours" && canViewLabour && (
            <>
              <div className="flex flex-col leading-none">
                <span className="text-[9px] uppercase tracking-wide text-muted-foreground mb-1">Efficiency</span>
                <span
                  className="text-3xl font-bold tabular-nums leading-none text-foreground"
                  data-testid="header-efficiency-percent"
                >
                  {hoursPercentUsed}%
                </span>
              </div>
              <div className="h-8 w-px bg-border flex-shrink-0" />
              <div className="flex items-center gap-6 min-w-0 flex-wrap">
                {[
                  { label: "Budgeted", value: formatHours(totalBudgetedHours), color: "text-foreground" },
                  { label: "Approved", value: formatHours(totalApprovedHours), color: "text-foreground" },
                  { label: "Remaining", value: formatHours(hoursRemaining), color: getVarianceColor(hoursRemaining) },
                ].map((stat) => (
                  <div key={stat.label} className="flex flex-col leading-tight">
                    <span className="text-[9px] uppercase tracking-wide text-muted-foreground">{stat.label}</span>
                    <span className={cn("text-sm font-semibold tabular-nums", stat.color)}>{stat.value}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          <ChevronDown
            className={cn(
              "h-4 w-4 text-muted-foreground transition-transform flex-shrink-0",
              !(activeTab === "costs" && canViewActuals && !summaryOnly) && "ml-auto",
              headerExpanded && "rotate-180",
            )}
          />
        </button>

        {/* EXPANDED DETAIL — Costs (cost to date): budget, spent, remaining,
            and the gross profit sum. */}
        {headerExpanded && activeTab === "costs" && canViewActuals && !summaryOnly && (
          <div
            className="px-3 pb-2.5 pt-1.5 flex flex-col gap-2 text-[11px] bg-[hsl(var(--bp-subtle))] border-t border-border"
            data-testid="header-detail-costs"
          >
          <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
            <span className="w-16 flex-shrink-0 text-[9px] uppercase tracking-wide text-muted-foreground font-semibold">
              Cost
              <span className="block normal-case font-normal">ex GST</span>
            </span>
            <HeaderSum
              parts={[
                { label: "Original budget", value: formatCurrency(costTotals.originalBudgetCents), testid: "stat-budget-original" },
                { op: "+", label: "Variations", value: formatCurrency(costTotals.variationsCents), testid: "stat-budget-variations" },
                { op: "=", label: "Revised budget", value: formatCurrency(costTotals.revisedBudgetCents), strong: true, testid: "stat-budget" },
              ]}
            />
            <span className="text-muted-foreground">·</span>
            <HeaderSum
              parts={[
                {
                  label: "Spent",
                  value: formatCurrency(costTotals.spentCents),
                  note: `Bills ${formatCurrency(costTotals.billsCents)} · Labour ${formatCurrency(costTotals.labourCents)}`,
                  testid: "stat-spent",
                },
                {
                  op: "·",
                  label: "Remaining",
                  value: formatCurrency(toDateRemainingCents),
                  color: getVarianceColor(toDateRemainingCents),
                  strong: true,
                  testid: "stat-remaining",
                },
              ]}
            />
          </div>
          <div className="flex items-center gap-x-3 gap-y-1 flex-wrap" data-testid="band-gross-profit">
            <span className="w-16 flex-shrink-0 text-[9px] uppercase tracking-wide text-muted-foreground font-semibold">
              Profit
              <span className="block normal-case font-normal">ex GST</span>
            </span>
            <HeaderSum
              parts={[
                {
                  label: "Revised contract",
                  value: money(revisedContractCents, contractKnown),
                  note: contractKnown
                    ? `Original ${formatCurrency(originalContractCents)} · Variations ${formatCurrency(contractVariationsCents)}`
                    : undefined,
                  testid: "stat-gp-contract",
                },
                { op: "−", label: "Spent", value: formatCurrency(costTotals.spentCents), testid: "stat-gp-spent" },
                {
                  op: "=",
                  label: "Gross profit",
                  value: `${money(grossProfitToDateCents, contractKnown)} (${pct(grossProfitToDatePct)})`,
                  color: contractKnown ? getVarianceColor(grossProfitToDateCents) : "text-muted-foreground",
                  strong: true,
                  testid: "stat-gp",
                },
              ]}
            />
            {!contractKnown && <span className="text-muted-foreground italic">Contract price unavailable</span>}
          </div>
          </div>
        )}

        {/* EXPANDED DETAIL — Forecast. Three lines, each a sum that adds up. */}
        {headerExpanded && activeTab === "forecast" && canViewActuals && !summaryOnly && (
          <div
            className="px-3 pb-2.5 pt-1.5 flex flex-col gap-2 text-[11px] bg-[hsl(var(--bp-subtle))] border-t border-border"
            data-testid="header-detail-forecast"
          >
            {/* Contract — the client's price, ex GST */}
            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap" data-testid="band-contract">
              <span className="w-16 flex-shrink-0 text-[9px] uppercase tracking-wide text-muted-foreground font-semibold">
                Contract
                <span className="block normal-case font-normal">ex GST</span>
              </span>
              <HeaderSum
                parts={[
                  { label: "Original", value: money(originalContractCents, contractKnown), testid: "chip-contract-original" },
                  { op: "+", label: "Variations", value: money(contractVariationsCents, contractKnown), testid: "chip-contract-variations" },
                  { op: "=", label: "Revised contract", value: money(revisedContractCents, contractKnown), strong: true, testid: "chip-contract-revised" },
                ]}
              />
              {!contractKnown && (
                <span className="text-muted-foreground italic">Contract price unavailable</span>
              )}
            </div>

            {/* Cost — budget against spend. Cost only: no markup, no margin. */}
            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap" data-testid="band-cost">
              <span className="w-16 flex-shrink-0 text-[9px] uppercase tracking-wide text-muted-foreground font-semibold">
                Cost
                <span className="block normal-case font-normal">ex GST</span>
              </span>
              <HeaderSum
                parts={[
                  { label: "Original budget", value: formatCurrency(costTotals.originalBudgetCents), testid: "stat-budget-original" },
                  { op: "+", label: "Variations", value: formatCurrency(costTotals.variationsCents), testid: "stat-budget-variations" },
                  { op: "=", label: "Revised budget", value: formatCurrency(costTotals.revisedBudgetCents), strong: true, testid: "stat-budget" },
                ]}
              />
              <span className="text-muted-foreground">·</span>
              <HeaderSum
                parts={[
                  {
                    label: "Spent",
                    value: formatCurrency(costTotals.spentCents),
                    note: `Bills ${formatCurrency(costTotals.billsCents)} · Labour ${formatCurrency(costTotals.labourCents)}`,
                    testid: "stat-spent",
                  },
                  {
                    op: "+",
                    label: "Committed",
                    value: formatCurrency(costTotals.committedCents),
                    note: forecastMeta?.draftPurchaseOrders?.totalExCents
                      ? `Draft POs ${formatCurrency(forecastMeta.draftPurchaseOrders.totalExCents)} (not in forecast)`
                      : undefined,
                    testid: "stat-committed",
                  },
                  {
                    op: "→",
                    label: "Forecast cost",
                    value: formatCurrency(costTotals.forecastFinalCents),
                    strong: true,
                    testid: "stat-forecast-cost",
                  },
                ]}
              />
            </div>

            {/* Margin — contract against cost */}
            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap" data-testid="bar-gross-margin">
              <span className="w-16 flex-shrink-0 text-[9px] uppercase tracking-wide text-muted-foreground font-semibold">
                Margin
                <span className="block normal-case font-normal">ex GST</span>
              </span>
              <div
                className="flex items-center gap-1.5"
                data-testid="margin-planned"
                title="Revised contract less revised budget — the margin priced into the job"
              >
                <span className="text-muted-foreground">Planned</span>
                <span className={cn("font-semibold tabular-nums", contractKnown ? getVarianceColor(plannedMarginCents) : "text-muted-foreground")}>
                  {money(plannedMarginCents, contractKnown)}
                </span>
                <span className="text-muted-foreground tabular-nums">({pct(plannedMarginPct)})</span>
              </div>
              <span className="text-muted-foreground">·</span>
              <div
                className="flex items-center gap-1.5"
                data-testid="margin-forecast"
                title="Revised contract less forecast final cost. Each cost code is forecast at the larger of its budget and spent + committed — or, once ticked Complete, at what it actually cost."
              >
                <span className="text-muted-foreground">Forecast</span>
                <span className={cn("font-semibold tabular-nums", contractKnown ? getVarianceColor(forecastMarginCents) : "text-muted-foreground")}>
                  {money(forecastMarginCents, contractKnown)}
                </span>
                <span className="text-muted-foreground tabular-nums">({pct(forecastMarginPct)})</span>
                <span className="text-[10px] text-muted-foreground">
                  on forecast cost {formatCurrency(costTotals.forecastFinalCents)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* EXPANDED DETAIL — Labour Hours */}
        {headerExpanded && activeTab === "hours" && canViewLabour && (
          <div
            className="px-3 pb-2.5 pt-1.5 flex items-center gap-x-3 gap-y-1 flex-wrap text-[11px] bg-[hsl(var(--bp-subtle))] border-t border-border"
            data-testid="header-detail-hours"
          >
            <span className="w-16 flex-shrink-0 text-[9px] uppercase tracking-wide text-muted-foreground font-semibold">
              Hours
            </span>
            {[
              { label: "Budgeted", value: formatHours(totalBudgetedHours), color: "text-foreground", testid: "stat-hours-budgeted" },
              { label: "Pending", value: formatHours(totalPendingHours), color: "text-[hsl(var(--bp-amber))]", testid: "stat-hours-pending" },
              { label: "Approved", value: formatHours(totalApprovedHours), color: "text-foreground", testid: "stat-hours-approved" },
              { label: "Remaining", value: formatHours(hoursRemaining), color: getVarianceColor(hoursRemaining), testid: "stat-hours-remaining" },
              { label: "Efficiency", value: `${hoursPercentUsed}%`, color: "text-foreground", testid: "stat-hours-efficiency" },
            ].map((stat) => (
              <div key={stat.label} className="flex items-center gap-1.5" data-testid={stat.testid}>
                <span className="text-muted-foreground">{stat.label}</span>
                <span className={cn("font-semibold tabular-nums", stat.color)}>{stat.value}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-hidden p-2">
        {activeTab === "costs" && costSummary?.access === "summary" && (
          <Card className="flex flex-col h-full rounded-none border-0 shadow-none bg-transparent" data-testid="card-budget-summary">
            <CardHeader className="py-1.5 px-3">
              <CardTitle className="text-sm">Budget Summary</CardTitle>
              <p className="text-xs text-muted-foreground">
                How far through its budget each category is, counting spent and committed cost. Your role shows the summary only.
              </p>
            </CardHeader>
            <CardContent className="p-0 flex-1 min-h-0 overflow-y-auto">
              {costSummary.categories.length === 0 ? (
                <EmptyState
                  icon={AlertCircle}
                  title="No budget breakdown available"
                  description="The budget is built automatically from the Contract estimate, approved variations, bills and timesheets."
                  variant="inline"
                  className="py-8"
                />
              ) : (
                <div className="divide-y divide-border">
                  {costSummary.categories.map((c) => (
                    <div key={c.key} className="flex items-center gap-3 px-3 py-2" data-testid={`summary-row-${c.key}`}>
                      <span className="text-sm flex-1 min-w-0 truncate">{c.label}</span>
                      <Progress
                        value={Math.min(c.usedPct ?? 0, 100)}
                        className={cn("h-1.5 w-32 flex-shrink-0", TONE_BAR[c.tone])}
                      />
                      <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">
                        {c.usedPct === null ? "—" : `${c.usedPct}%`}
                      </span>
                      <span
                        className={cn(
                          "inline-flex items-center justify-center w-[68px] h-5 rounded-md text-[10px] font-medium flex-shrink-0",
                          TONE_CLASS[c.tone],
                        )}
                      >
                        {TONE_LABEL[c.tone]}
                      </span>
                    </div>
                  ))}
                  <div className="flex items-center gap-3 px-3 py-2 font-semibold" data-testid="summary-row-total">
                    <span className="text-sm flex-1">Whole project</span>
                    <Progress
                      value={Math.min(costSummary.total.usedPct ?? 0, 100)}
                      className={cn("h-1.5 w-32 flex-shrink-0", TONE_BAR[costSummary.total.tone])}
                    />
                    <span className="w-12 text-right text-xs tabular-nums">
                      {costSummary.total.usedPct === null ? "—" : `${costSummary.total.usedPct}%`}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center justify-center w-[68px] h-5 rounded-md text-[10px] font-medium flex-shrink-0",
                        TONE_CLASS[costSummary.total.tone],
                      )}
                    >
                      {TONE_LABEL[costSummary.total.tone]}
                    </span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
        {activeTab === "costs" && canViewActuals && !summaryOnly && (
          <>
            {/* Cost Code Breakdown Table */}
            <Card className="flex flex-col h-full rounded-none border-0 shadow-none bg-transparent">
              <CardHeader className="py-1.5 px-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <CardTitle className="text-sm">Cost Code Breakdown</CardTitle>
                  {allCategoryKeys.length > 0 && (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={toggleCollapseAll}
                      className="h-7 w-7"
                      title={allCollapsed ? "Expand all" : "Collapse all"}
                      aria-label={allCollapsed ? "Expand all" : "Collapse all"}
                      data-testid="button-collapse-all"
                    >
                      {allCollapsed ? (
                        <ChevronsUpDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronsDownUp className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
                {costLoading ? (
                  <div className="p-3 space-y-2">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Skeleton key={i} className="h-10 w-full" />
                    ))}
                  </div>
                ) : costItems.length === 0 ? (
                  <EmptyState
                    icon={AlertCircle}
                    title="No budget breakdown available"
                    description="The budget breakdown is built automatically from the Contract estimate, approved variations, bills and timesheets."
                    variant="inline"
                    className="py-8"
                  />
                ) : (
                  <>
                    <div className="flex-1 min-h-0 flex flex-col">
                      <MoradaDataTable
                        rows={costRows}
                        rowKey={(row) => row.id}
                        columns={costTableColumns}
                        state={costTableState}
                        groups={[]}
                        sorts={[]}
                        ownProperties
                        testId="budget-costs-table"
                        onRowClick={toggleCostCategory}
                        rowStyle={costRowStyle}
                      />
                    </div>
                    <FinancialTotalsBar
                      segments={[
                        { label: "Original", value: formatCurrency(costTotals.originalBudgetCents) },
                        { label: "Variations", value: formatCurrency(costTotals.variationsCents) },
                        { label: "Revised", value: formatCurrency(costTotals.revisedBudgetCents) },
                        { label: "Bills", value: formatCurrency(costTotals.billsCents) },
                        { label: "Labour", value: formatCurrency(costTotals.labourCents) },
                        { label: "Spent", value: formatCurrency(costTotals.spentCents) },
                        {
                          label: "Remaining",
                          value: formatCurrency(toDateRemainingCents),
                          color: getVarianceColor(toDateRemainingCents),
                        },
                      ]}
                    />
                    <FinancialTableLegend />
                  </>
                )}
              </CardContent>
            </Card>
          </>
        )}

        {activeTab === "forecast" && canViewActuals && !summaryOnly && (
          <Card className="flex flex-col h-full rounded-none border-0 shadow-none bg-transparent" data-testid="card-forecast">
            <CardHeader className="py-1.5 px-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <CardTitle className="text-sm">Forecast by Cost Code</CardTitle>
                  {/* Reviewed stamp: when someone last checked this forecast,
                      and how far the margin has moved since. */}
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 h-5 px-2 rounded-md text-[10px] font-medium",
                      reviewDue
                        ? "bg-[hsl(var(--status-warning-bg))] text-[hsl(var(--status-warning-fg))]"
                        : "bg-[hsl(var(--status-success-bg))] text-[hsl(var(--status-success-fg))]",
                    )}
                    title={lastReview?.note ?? undefined}
                    data-testid="chip-forecast-reviewed"
                  >
                    <ClipboardCheck className="w-3 h-3" />
                    {lastReview
                      ? `Reviewed ${reviewAgeDays === 0 ? "today" : `${formatDistanceToNowStrict(new Date(lastReview.reviewedAt))} ago`}${lastReview.reviewedByName ? ` by ${lastReview.reviewedByName}` : ""}`
                      : "Never reviewed"}
                  </span>
                  {marginMovedCents !== null && marginMovedCents !== 0 && (
                    <span
                      className={cn("text-[10px] font-medium tabular-nums", getVarianceColor(marginMovedCents))}
                      data-testid="text-margin-moved"
                    >
                      margin {marginMovedCents > 0 ? "+" : "−"}{formatCurrency(Math.abs(marginMovedCents))} since
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <ForecastSetupPopover
                    state={{
                      labour: labourCostingStatus(costItems),
                      hasPurchaseOrders: poRowKeys.size > 0,
                      draftPurchaseOrders: forecastMeta?.draftPurchaseOrders?.list ?? [],
                      hasFixedPrice: costItems.some((r) => r.fixedPriceCents > 0),
                      reviewed: !!lastReview,
                    }}
                    onGoToCode={goToForecastRow}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => reviewMutation.mutate()}
                    disabled={reviewMutation.isPending}
                    title="Record that this forecast has been checked and is right as of now"
                    data-testid="button-mark-reviewed"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    {reviewMutation.isPending ? "Saving…" : "Mark reviewed"}
                  </Button>
                  {allCategoryKeys.length > 0 && (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={toggleCollapseAll}
                      className="h-7 w-7"
                      title={allCollapsed ? "Expand all" : "Collapse all"}
                      aria-label={allCollapsed ? "Expand all" : "Collapse all"}
                      data-testid="button-forecast-collapse-all"
                    >
                      {allCollapsed ? <ChevronsUpDown className="h-3.5 w-3.5" /> : <ChevronsDownUp className="h-3.5 w-3.5" />}
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            {doubleCounts.length > 0 && (
              <div
                className="mx-3 mb-2 flex items-start gap-2 rounded-md border p-2.5 text-xs"
                style={{ backgroundColor: "hsl(var(--amber-light))", borderColor: "hsl(var(--amber))" }}
                data-testid="banner-possible-double-count"
              >
                <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: "hsl(var(--amber))" }} />
                <div>
                  <p className="font-medium">Possibly counted twice</p>
                  {doubleCounts.map((d) => (
                    <p key={d.billId} className="text-muted-foreground mt-0.5">
                      <Link href={`/bills/${d.billId}`} className="underline underline-offset-2 text-foreground">{d.billNumber}</Link>
                      {" "}({formatCurrency(d.billTotalIncCents)} inc GST) isn't matched to a PO, and {d.poLabel} has exactly that left to bill.
                      It counts as spent and again as committed. Match the bill to the PO to fix it.
                    </p>
                  ))}
                </div>
              </div>
            )}
            <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
              {costLoading ? (
                <div className="p-3 space-y-2">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <Skeleton key={i} className="h-10 w-full" />
                  ))}
                </div>
              ) : costItems.length === 0 ? (
                <EmptyState
                  icon={AlertCircle}
                  title="No forecast available"
                  description="The forecast starts from the Contract estimate and adds bills, timesheets and open purchase orders as the job runs."
                  variant="inline"
                  className="py-8"
                />
              ) : (
                <>
                  <div className="flex-1 min-h-0 flex flex-col">
                    <MoradaDataTable
                      rows={costRows}
                      rowKey={(row) => row.id}
                      columns={forecastTableColumns}
                      state={forecastTableState}
                      groups={[]}
                      sorts={[]}
                      ownProperties
                      testId="budget-forecast-table"
                      onRowClick={toggleCostCategory}
                      rowStyle={costRowStyle}
                    />
                  </div>
                  <FinancialTotalsBar
                    segments={[
                      { label: "Budget", value: formatCurrency(costTotals.revisedBudgetCents) },
                      { label: "Spent", value: formatCurrency(costTotals.spentCents) },
                      { label: "Committed", value: formatCurrency(costTotals.committedCents) },
                      ...(forecastMeta?.draftPurchaseOrders?.totalExCents
                        ? [{ label: "Draft POs (not in forecast)", value: formatCurrency(forecastMeta.draftPurchaseOrders.totalExCents), color: "text-muted-foreground" }]
                        : []),
                      { label: "Forecast cost", value: formatCurrency(costTotals.forecastFinalCents) },
                      {
                        label: "Over / under",
                        value: formatCurrency(costTotals.revisedBudgetCents - costTotals.forecastFinalCents),
                        color: getVarianceColor(costTotals.revisedBudgetCents - costTotals.forecastFinalCents),
                      },
                    ]}
                  />
                  <p className="px-3 py-1.5 text-[10px] text-muted-foreground border-t border-border">
                    Each cost code is forecast at its budget until it costs more than that. Tick <span className="font-medium">Complete</span> once a code is finished and it is forecast at what it actually cost, so any saving counts.
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        )}

        {activeTab === "hours" && canViewLabour && (
          <>
            {/* Labour Hours Breakdown Table */}
            <Card className="flex flex-col h-full rounded-none border-0 shadow-none bg-transparent">
              <CardHeader className="py-1.5 px-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <CardTitle className="text-sm">Hours by Cost Code</CardTitle>
                    {labourCategoryScope && (
                      <p className="text-xs text-muted-foreground" data-testid="text-hours-category-scope">
                        Showing your role's cost categories only
                      </p>
                    )}
                  </div>
                  {labourHours.length > 0 && (
                    <div className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={toggleHoursCollapseAll}
                        className="h-7 w-7"
                        title={allHourCategoriesCollapsed ? "Expand all" : "Collapse all"}
                        aria-label={allHourCategoriesCollapsed ? "Expand all" : "Collapse all"}
                        data-testid="button-hours-collapse-all"
                      >
                        {allHourCategoriesCollapsed ? (
                          <ChevronsUpDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronsDownUp className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleToggleEmpty(!hideEmptyCostCodes)}
                        aria-pressed={hideEmptyCostCodes}
                        className={cn("h-7 w-7", hideEmptyCostCodes && "bg-muted text-foreground")}
                        title={hideEmptyCostCodes ? "Show empty cost codes" : "Hide empty cost codes"}
                        aria-label={hideEmptyCostCodes ? "Show empty cost codes" : "Hide empty cost codes"}
                        data-testid="button-hide-empty"
                      >
                        {hideEmptyCostCodes ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
                {labourHoursLoading ? (
                  <div className="p-3 space-y-2">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Skeleton key={i} className="h-10 w-full" />
                    ))}
                  </div>
                ) : labourHours.length === 0 ? (
                  <EmptyState
                    icon={Clock}
                    title="No labour hours budget"
                    description="The hours budget is generated automatically from estimates and timesheets."
                    variant="inline"
                    className="py-8"
                  />
                ) : filteredLabourHours.length === 0 ? (
                  <div className="text-center py-8 text-xs text-muted-foreground">
                    {hideEmptyCostCodes
                      ? "All cost codes have zero hours. Turn off \"Hide empty\" to see all."
                      : "No labour hours data available."}
                  </div>
                ) : (
                  <>
                    <div className="flex-1 min-h-0 flex flex-col">
                      <MoradaDataTable
                        rows={hoursRows}
                        rowKey={(row) => row.id}
                        columns={hoursTableColumns}
                        state={hoursTableState}
                        groups={[]}
                        sorts={[]}
                        ownProperties
                        testId="budget-hours-table"
                        onRowClick={(row) => {
                          if (row.kind === "category") {
                            setCollapsedHourCategories((prev) => {
                              const next = new Set(prev);
                              if (next.has(row.categoryTitle)) next.delete(row.categoryTitle);
                              else next.add(row.categoryTitle);
                              return next;
                            });
                          }
                        }}
                        rowStyle={(row) =>
                          row.kind === "category"
                            ? financialRowBgStyle(rowTints.category)
                            : financialRowBgStyle(row.zebra ? rowTints.zebra : null)
                        }
                      />
                    </div>
                    <FinancialTotalsBar
                      segments={[
                        { label: "Budgeted", value: formatHours(totalBudgetedHours) },
                        { label: "Pending", value: formatHours(totalPendingHours), color: "text-[hsl(var(--bp-amber))]" },
                        { label: "Approved", value: formatHours(totalApprovedHours) },
                        { label: "Total", value: formatHours(totalActualHours) },
                        {
                          label: "Variance",
                          value: formatHours(hoursRemaining),
                          color: getVarianceColor(hoursRemaining),
                        },
                        { label: "% Used", value: `${hoursPercentUsed}%` },
                      ]}
                    />
                    <FinancialTableLegend />
                  </>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {projectId && (
        <ForecastPurchaseOrdersDialog projectId={projectId} row={poDrill} onClose={() => setPoDrill(null)} />
      )}

      <Dialog open={!!actualDrill} onOpenChange={(o) => { if (!o) setActualDrill(null); }}>
        <DialogContent className="max-w-2xl gap-0 p-0 overflow-hidden" data-testid="dialog-actual-drill">
          <DialogHeader className="px-4 py-3 border-b border-border">
            <DialogTitle className="text-sm font-semibold">{actualDrill?.title}</DialogTitle>
            <DialogDescription className="text-xs">
              Bills contributing to this cost code
            </DialogDescription>
          </DialogHeader>

          {drillLoading ? (
            <div className="p-4 space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : !drillData || drillData.bills.length === 0 ? (
            <p className="text-sm text-muted-foreground py-10 text-center">
              No bills found for this cost code.
            </p>
          ) : (
            <>
              <div className="max-h-[60vh] overflow-y-auto divide-y divide-border">
                {drillData.bills.map((b) => (
                  <Link
                    key={b.billId}
                    href={`/projects/${projectId}/bills/${b.billId}`}
                    onClick={() => setActualDrill(null)}
                    className="flex items-center gap-3 px-4 py-2.5 hover-elevate"
                    data-testid={`drill-bill-${b.billId}`}
                  >
                    {/* Supplier leads: it is what identifies the row. */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-medium truncate">{b.supplierName || "—"}</span>
                        {b.billType === "credit" && (
                          <Badge variant="secondary" className="h-4 px-1.5 text-data flex-shrink-0">Credit</Badge>
                        )}
                        {b.noLineItems && (
                          <Badge
                            variant="outline"
                            className="h-4 px-1.5 text-data flex-shrink-0"
                            title="This bill has no line items yet, so it's counted at its total (ex GST) until it's coded"
                          >
                            No lines yet
                          </Badge>
                        )}
                      </div>
                      {b.billDate && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {new Date(b.billDate).toLocaleDateString("en-AU")}
                        </p>
                      )}
                    </div>

                    {/* Status gets its own column so the chips line up down the
                        list instead of floating after variable-length text. */}
                    <div className="w-20 flex-shrink-0 flex justify-end">
                      {b.status && renderBillStatusChip(b.status)}
                    </div>

                    <span
                      className={cn(
                        "w-24 flex-shrink-0 text-right text-sm font-semibold tabular-nums",
                        b.lineTotal < 0 && "text-[hsl(var(--status-danger-fg))]",
                      )}
                    >
                      {formatCurrency(b.lineTotal)}
                    </span>
                  </Link>
                ))}
              </div>

              <div className="flex items-center justify-between px-4 py-2.5 border-t border-border bg-[hsl(var(--bp-subtle))]">
                <span className="text-xs uppercase tracking-wide text-muted-foreground font-semibold">Total</span>
                <span className="text-sm font-bold tabular-nums" data-testid="text-drill-total">
                  {formatCurrency(drillData.total)}
                </span>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!labourDrill} onOpenChange={(o) => { if (!o) setLabourDrill(null); }}>
        <DialogContent className="max-w-2xl" data-testid="dialog-labour-drill">
          <DialogHeader>
            <DialogTitle>Labour costs — {labourDrill?.title}</DialogTitle>
            <DialogDescription>
              Timesheets contributing to this cost code's labour spend.
            </DialogDescription>
          </DialogHeader>
          {labourDrillLoading ? (
            <div className="space-y-2 py-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : !labourDrillData || labourDrillData.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">
              No timesheets found for this cost code.
            </p>
          ) : (
            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {labourDrillData.entries.map((e, idx) => (
                <button
                  type="button"
                  key={`${e.timesheetId}-${idx}`}
                  onClick={() => setOpenTimesheetId(e.timesheetId)}
                  className="block w-full text-left p-2.5 border rounded-md hover-elevate"
                  title="Open timesheet"
                  data-testid={`drill-labour-${e.timesheetId}-${idx}`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-medium">{e.workerName}</span>
                        {e.status && (
                          <Badge variant="outline" className="text-data">{e.status}</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {e.date ? new Date(e.date).toLocaleDateString("en-AU") : "—"}
                        {` · ${Number((Number(e.hours) || 0).toFixed(2))} hrs @ ${formatCurrency(e.rateCents)}/hr`}
                      </p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums">
                      {formatCurrency(e.costCents)}
                    </span>
                  </div>
                </button>
              ))}
              <div className="flex items-center justify-between gap-2 pt-2 border-t">
                <span className="text-sm font-semibold">Total</span>
                <span className="text-sm font-bold tabular-nums" data-testid="text-labour-drill-total">
                  {formatCurrency(labourDrillData.total)}
                </span>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!hoursDrill} onOpenChange={(o) => { if (!o) setHoursDrill(null); }}>
        <DialogContent className="max-w-2xl" data-testid="dialog-hours-drill">
          <DialogHeader>
            <DialogTitle>
              {hoursDrill?.status === "submitted" ? "Pending hours" : "Approved hours"} — {hoursDrill?.title}
            </DialogTitle>
            <DialogDescription>
              {hoursDrill?.status === "submitted"
                ? "Submitted timesheets waiting for approval on this cost code."
                : "Approved timesheets counted against this cost code's hours."}
            </DialogDescription>
          </DialogHeader>
          {hoursDrillLoading ? (
            <div className="space-y-2 py-2">
              {[1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : !hoursDrillData || hoursDrillData.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">No timesheets found.</p>
          ) : (
            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {hoursDrillData.entries.map((e, idx) => (
                <button
                  type="button"
                  key={`${e.timesheetId}-${idx}`}
                  onClick={() => setOpenTimesheetId(e.timesheetId)}
                  className="block w-full text-left p-2.5 border rounded-md hover-elevate"
                  title="Open timesheet"
                  data-testid={`drill-hours-${e.timesheetId}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-medium">{e.workerName}</span>
                        {e.isSubcontractor && <Badge variant="outline" className="text-data">Subbie</Badge>}
                        {e.poStatus === "on_po" && <Badge variant="outline" className="text-data">On PO</Badge>}
                        {e.poStatus === "awaiting_po" && <Badge variant="outline" className="text-data">Awaiting PO</Badge>}
                        {e.poStatus === "paid" && <Badge variant="outline" className="text-data">Paid</Badge>}
                        {e.isSplit && <Badge variant="outline" className="text-data">Split</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">
                        {e.date ? new Date(e.date).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney" }) : "—"}
                        {e.description ? ` · ${e.description}` : ""}
                      </p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums flex-shrink-0">{formatHours(e.hours)}</span>
                  </div>
                </button>
              ))}
              <div className="flex items-center justify-between gap-2 pt-2 border-t">
                <span className="text-sm font-semibold">Total</span>
                <span className="text-sm font-bold tabular-nums" data-testid="text-hours-drill-total">
                  {formatHours(hoursDrillData.totalHours)}
                </span>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {openTimesheetId && openTimesheet && (
        <TimesheetDialog
          open
          onOpenChange={(o) => { if (!o) closeTimesheet(); }}
          timesheet={openTimesheet}
          defaultProjectId={projectId}
          readonly={!timesheetEditable}
        />
      )}

      <Dialog open={!!variationDrill} onOpenChange={(o) => { if (!o) setVariationDrill(null); }}>
        <DialogContent className="max-w-2xl gap-0 p-0 overflow-hidden" data-testid="dialog-variation-drill">
          <DialogHeader className="px-4 py-3 border-b border-border">
            <DialogTitle className="text-sm font-semibold">{variationDrill?.title}</DialogTitle>
            <DialogDescription className="text-xs">
              Approved variation lines on this cost code, at builder cost (ex GST, no markup)
            </DialogDescription>
          </DialogHeader>

          {variationDrillLoading ? (
            <div className="p-4 space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : !variationDrillData || variationDrillData.lines.length === 0 ? (
            <p className="text-sm text-muted-foreground py-10 text-center">
              No approved variation lines on this cost code.
            </p>
          ) : (
            <>
              <div className="max-h-[60vh] overflow-y-auto divide-y divide-border">
                {variationDrillData.lines.map((l) => (
                  <Link
                    key={l.id}
                    href={`/projects/${projectId}/variations/${l.variationId}`}
                    onClick={() => setVariationDrill(null)}
                    className="flex items-center gap-3 px-4 py-2.5 hover-elevate"
                    data-testid={`drill-variation-${l.id}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{l.name || l.description || "—"}</div>
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">
                        {l.variationNumber} · {l.variationName}
                        {` · ${l.quantity} ${l.unitType} @ ${formatCurrency(Math.round((Number(l.unitCostExTax) || 0) * 100))}`}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "w-24 flex-shrink-0 text-right text-sm font-semibold tabular-nums",
                        l.costCents < 0 && "text-[hsl(var(--status-danger-fg))]",
                      )}
                    >
                      {formatCurrency(l.costCents)}
                    </span>
                  </Link>
                ))}
              </div>
              <div className="flex items-center justify-between px-4 py-2.5 border-t border-border bg-[hsl(var(--bp-subtle))]">
                <span className="text-xs uppercase tracking-wide text-muted-foreground font-semibold">Total</span>
                <span className="text-sm font-bold tabular-nums" data-testid="text-variation-drill-total">
                  {formatCurrency(variationDrillData.total)}
                </span>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
