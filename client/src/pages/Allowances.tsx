import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useState, useMemo, useEffect } from "react";
import { useProject } from "@/contexts/ProjectContext";
import { Button } from "@/components/ui/button";
import { useAllowanceStatusOptions } from "@/hooks/useAllowanceStatusOptions";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Separator } from "@/components/ui/separator";
import { EmptyState } from "@/components/EmptyState";
import { DataTableFilterBar } from "@/components/data-table/DataTableFilterBar";
import {
  MoradaDataTable, MoradaTableToolbar, MoradaViewTabs, ToolbarButton, useMoradaTableState,
  type MoradaColumn, type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  DollarSign,
  Search,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  MoreVertical,
  FolderOpen,
  X,
  Eye,
  EyeOff,
} from "lucide-react";
import { type Estimate } from "@shared/schema";

// ───────────────────────────────────────────────────────────────────────
// Types
// ───────────────────────────────────────────────────────────────────────

type EstimateItem = {
  id: string;
  estimateId: string;
  name: string;
  allowance: string;
  allowanceStatus: string;
  pcMarkupPercent: number | null;
  unitCostExTax: number;
  quantity: number;
  priceIncTax: number;
  estimateName: string;
  estimateVersion: number;
  groupName?: string | null;
  groupOrder?: number | null;
  notes?: string | null;
  description?: string | null;
};

type AllowanceWithCosts = {
  item: EstimateItem;
  actualCost: number;
  variance: number;
};

// ───────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────

const STATUS_PRIORITY: Record<string, number> = {
  overdue: 0,
  pending: 1,
  quoted: 2,
  in_progress: 2,
  approved: 3,
  ordered: 4,
  invoiced: 5,
  finalized: 5,
};

function statusPriority(statusKey: string): number {
  return STATUS_PRIORITY[statusKey.toLowerCase()] ?? 99;
}

/**
 * Is this allowance's final cost known?
 *
 * Only a settled allowance has a variance. An allowance still out for pricing
 * has no actual yet, and counting its estimate against a $0 actual reported the
 * whole job as a saving on day one: a job with $177k of allowances and nothing
 * bought yet showed "−$177k under budget".
 *
 * Two ways to be settled. Normally a cost has landed against it. But an
 * allowance deliberately closed at nothing — the "not included" case — is
 * settled at $0 and IS a real saving of its full amount, so the end statuses
 * count even with no cost against them. Approved and ordered do not: a price
 * agreed is not a price paid, and the actual can still move.
 */
function isSettled(statusKey: string, actualCost: number): boolean {
  if (actualCost > 0) return true;
  const k = (statusKey || "").toLowerCase();
  return k.includes("invoiced") || k.includes("finalized") || k.includes("finalised");
}

function getStatusToneClass(statusName: string): string {
  const n = statusName.toLowerCase();
  if (n.includes("overdue")) return "bg-[hsl(var(--coral-bg))] text-[hsl(var(--coral))]";
  if (n.includes("pending")) return "bg-[hsl(var(--amber-bg))] text-[hsl(var(--amber))]";
  if (n.includes("quoted") || n.includes("progress")) return "bg-primary/10 text-primary";
  if (
    n.includes("approved") ||
    n.includes("ordered") ||
    n.includes("invoiced") ||
    n.includes("finalized")
  )
    return "bg-[hsl(var(--sage-bg))] text-[hsl(var(--sage))]";
  return "bg-muted/40 text-muted-foreground";
}

function formatCurrency(cents: number): string {
  const dollars = cents / 100;
  const isWhole = dollars % 1 === 0;
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

function formatVariance(varianceCents: number): { text: string; tone: "under" | "over" | "none" } {
  if (varianceCents === 0) return { text: formatCurrency(0), tone: "none" };
  const abs = Math.abs(varianceCents);
  // "under" means actual < estimate (good). variance = actual - estimate, so negative = under
  if (varianceCents < 0) return { text: `−${formatCurrency(abs)}`, tone: "under" };
  return { text: `+${formatCurrency(abs)}`, tone: "over" };
}

const GROUP_STATE_KEY = "allowances-group-state";

// ───────────────────────────────────────────────────────────────────────
// Stat card
// ───────────────────────────────────────────────────────────────────────

interface StatCardProps {
  value: string;
  label: string;
  variant: "default" | "primary" | "amber" | "sage" | "coral" | "muted";
  testId?: string;
}

function StatCard({ value, label, variant, testId }: StatCardProps) {
  const variantClasses: Record<typeof variant, string> = {
    default: "bg-card border-border text-foreground",
    primary: "bg-primary/10 border-primary/30 text-primary",
    amber: "bg-[hsl(var(--amber-bg))] border-[hsl(var(--amber))]/30 text-[hsl(var(--amber))]",
    sage: "bg-[hsl(var(--sage-bg))] border-[hsl(var(--sage))]/30 text-[hsl(var(--sage))]",
    coral: "bg-[hsl(var(--coral-bg))] border-[hsl(var(--coral))]/30 text-[hsl(var(--coral))]",
    muted: "bg-muted/30 border-border text-muted-foreground",
  };
  return (
    <div
      className={`rounded-lg border px-3 py-2 md:w-[148px] ${variantClasses[variant]}`}
      data-testid={testId}
    >
      <div className="text-[15px] font-bold leading-tight tabular-nums">{value}</div>
      <div className="text-[8px] font-semibold uppercase tracking-wide opacity-90 mt-1">{label}</div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────
// Status popover badge
// ───────────────────────────────────────────────────────────────────────

interface StatusBadgePopoverProps {
  itemId: string;
  currentStatus: string;
  statusOptions: { key: string; name: string; color?: string | null }[];
  getStatusInfo: (key: string) => { key: string; name: string; color?: string | null };
  onChange: (newStatus: string) => void;
  disabled?: boolean;
}

function StatusBadgePopover({
  itemId,
  currentStatus,
  statusOptions,
  getStatusInfo,
  onChange,
  disabled,
}: StatusBadgePopoverProps) {
  const [open, setOpen] = useState(false);
  const info = getStatusInfo(currentStatus);
  const tone = getStatusToneClass(info.name);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => e.stopPropagation()}
          className={`inline-flex items-center rounded text-[10px] font-medium px-1.5 py-0.5 ${tone} hover-elevate active-elevate-2 disabled:opacity-50`}
          data-testid={`badge-status-${itemId}`}
        >
          {info.name}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="p-1 w-40"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col gap-0.5">
          {statusOptions.map((opt) => {
            const optTone = getStatusToneClass(opt.name);
            const isCurrent = opt.key === currentStatus;
            return (
              <button
                key={opt.key}
                type="button"
                disabled={disabled}
                onClick={() => {
                  if (!isCurrent) onChange(opt.key);
                  setOpen(false);
                }}
                className={`flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover-elevate active-elevate-2 disabled:opacity-50`}
                data-testid={`status-option-${itemId}-${opt.key}`}
              >
                <span className={`inline-block rounded text-[10px] font-medium px-1.5 py-0.5 ${optTone}`}>
                  {opt.name}
                </span>
                {isCurrent && <span className="text-[10px] text-muted-foreground">Current</span>}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The estimate group an allowance sits in, as shown in the grouped list. */
function groupKeyOf(a: { item: { groupName?: string | null } }): string {
  return a.item.groupName?.trim() || "Ungrouped";
}

// ───────────────────────────────────────────────────────────────────────
// Main page
// ───────────────────────────────────────────────────────────────────────

export default function Allowances() {
  const { projectId } = useParams<{ projectId: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { currentProject } = useProject();
  const { statusOptions, getStatusInfo } = useAllowanceStatusOptions();

  const [searchTerm, setSearchTerm] = useState("");
  // Funnel filters (status / group / budget), remembered per project in this
  // browser so leaving an allowance and coming back keeps your place. Search
  // and the PC/PS toggle are not remembered.
  type SavedFilters = { status: string[]; groups: string[]; budget: string[] };
  const filtersKey = `allowances-filters-${projectId}`;
  const readSavedFilters = (): SavedFilters => {
    try {
      const raw = localStorage.getItem(filtersKey);
      if (raw) {
        const v = JSON.parse(raw) as Partial<SavedFilters>;
        return {
          status: Array.isArray(v.status) ? v.status : [],
          groups: Array.isArray(v.groups) ? v.groups : [],
          budget: Array.isArray(v.budget) ? v.budget : [],
        };
      }
    } catch { /* ignore */ }
    return { status: [], groups: [], budget: [] };
  };
  const [savedFilters, setSavedFilters] = useState<SavedFilters>(readSavedFilters);
  // Project switch: load that project's filters.
  useEffect(() => { setSavedFilters(readSavedFilters()); }, [filtersKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try { localStorage.setItem(filtersKey, JSON.stringify(savedFilters)); } catch { /* ignore */ }
  }, [filtersKey, savedFilters]);
  const statusFilters = savedFilters.status;
  const groupFilters = savedFilters.groups;
  const budgetFilters = savedFilters.budget;
  const setStatusFilters = (v: string[]) => setSavedFilters((f) => ({ ...f, status: v }));
  const setGroupFilters = (v: string[]) => setSavedFilters((f) => ({ ...f, groups: v }));
  const setBudgetFilters = (v: string[]) => setSavedFilters((f) => ({ ...f, budget: v }));
  const [typeFilter, setTypeFilter] = useState<"all" | "pc" | "ps">("all");
  const [selectedEstimateId, setSelectedEstimateId] = useState<string | null>(null);
  const [showSummaryCards, setShowSummaryCards] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem("allowances-cards-visible");
      return raw === null ? true : raw === "true";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    localStorage.setItem("allowances-cards-visible", String(showSummaryCards));
  }, [showSummaryCards]);

  // Fetch estimates
  const { data: estimates = [], isLoading: estimatesLoading } = useQuery<Estimate[]>({
    queryKey: ["/api/estimates", projectId],
    queryFn: async () => {
      const response = await fetch(`/api/estimates?projectId=${projectId}`);
      if (!response.ok) throw new Error("Failed to fetch estimates");
      return response.json();
    },
    enabled: !!projectId,
  });

  // Fetch allowances
  const { data: allowances = [], isLoading } = useQuery<AllowanceWithCosts[]>({
    queryKey: ["/api/projects", projectId, "allowances"],
    queryFn: async () => {
      const response = await fetch(`/api/projects/${projectId}/allowances`);
      if (!response.ok) throw new Error("Failed to fetch allowances");
      return response.json();
    },
  });

  // Reset selected estimate when project changes
  useEffect(() => {
    setSelectedEstimateId(null);
  }, [projectId]);

  // Initialise selected estimate from localStorage or default to working
  useEffect(() => {
    if (estimates.length > 0 && !selectedEstimateId) {
      const storageKey = `allowances-selected-estimate-${projectId}`;
      const stored = localStorage.getItem(storageKey);
      const exists = stored && estimates.some((e) => e.id === stored);
      if (exists) {
        setSelectedEstimateId(stored);
      } else {
        const working = estimates.find((e) => e.status === "working");
        const defId = working?.id || estimates[0].id;
        setSelectedEstimateId(defId);
        localStorage.setItem(storageKey, defId);
      }
    }
  }, [estimates, selectedEstimateId, projectId]);

  const handleEstimateChange = (id: string) => {
    setSelectedEstimateId(id);
    localStorage.setItem(`allowances-selected-estimate-${projectId}`, id);
  };

  const updateStatusMutation = useMutation({
    mutationFn: async ({ itemId, status }: { itemId: string; status: string }) => {
      return apiRequest(`/api/estimate-items/${itemId}`, "PATCH", { allowanceStatus: status });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "allowances"] });
      toast({ title: "Status updated" });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to update status.", variant: "destructive" });
    },
  });

  // ── Derived data ─────────────────────────────────────────────────────

  // Filter by selected estimate first (these counts feed PC/PS toggle)
  const estimateScoped = useMemo(() => {
    // Drop any row without its estimate item: Sentry caught the page crashing
    // ("reading 'allowance'") on one, transiently, during a refetch.
    const rows = allowances.filter((a) => !!a?.item);
    if (!selectedEstimateId) return rows;
    return rows.filter((a) => a.item.estimateId === selectedEstimateId);
  }, [allowances, selectedEstimateId]);

  const pcCount = estimateScoped.filter((a) => a.item.allowance === "Prime Cost").length;
  const psCount = estimateScoped.filter((a) => a.item.allowance === "Provisional Sum").length;
  const totalCount = pcCount + psCount;

  // Apply other filters
  const filtered = useMemo(() => {
    return estimateScoped.filter((a) => {
      if (searchTerm) {
        const t = searchTerm.toLowerCase();
        if (
          !a.item.name.toLowerCase().includes(t) &&
          !(a.item.groupName?.toLowerCase().includes(t)) &&
          !(a.item.notes?.toLowerCase().includes(t))
        )
          return false;
      }
      if (statusFilters.length > 0 && !statusFilters.includes(a.item.allowanceStatus)) return false;
      if (groupFilters.length > 0 && !groupFilters.includes(groupKeyOf(a))) return false;
      if (budgetFilters.length > 0) {
        // Either chosen budget condition matches (OR within the facet).
        const over = a.actualCost > (a.item.priceIncTax || 0);
        const noCost = (a.actualCost || 0) === 0;
        const hit = (budgetFilters.includes("over") && over) || (budgetFilters.includes("no-cost") && noCost);
        if (!hit) return false;
      }
      if (typeFilter === "pc" && a.item.allowance !== "Prime Cost") return false;
      if (typeFilter === "ps" && a.item.allowance !== "Provisional Sum") return false;
      return true;
    });
  }, [estimateScoped, searchTerm, statusFilters, groupFilters, budgetFilters, typeFilter]);

  // Group options for the funnel: the estimate groups present, in estimate order.
  const groupOptions = useMemo(() => {
    const order = new Map<string, number>();
    for (const a of estimateScoped) {
      const k = groupKeyOf(a);
      const o = typeof a.item.groupOrder === "number" ? a.item.groupOrder : Number.MAX_SAFE_INTEGER;
      if (!order.has(k) || o < order.get(k)!) order.set(k, o);
    }
    return Array.from(order.entries())
      .sort((x, y) => {
        if (x[0] === "Ungrouped") return 1;
        if (y[0] === "Ungrouped") return -1;
        return x[1] - y[1] || x[0].localeCompare(y[0]);
      })
      .map(([k]) => ({ value: k, label: k }));
  }, [estimateScoped]);

  // How many estimate groups the filtered list spans (footer).
  const groupCount = useMemo(() => new Set(filtered.map(groupKeyOf)).size, [filtered]);

  // Stats for summary strip
  const stats = useMemo(() => {
    let totalEstimate = 0;
    let totalActual = 0;
    let outstanding = 0;
    let overBudget = 0;
    // The estimate of the settled allowances only — what the actual is allowed
    // to be compared against. See isSettled.
    let settledEstimate = 0;
    let settledCount = 0;
    estimateScoped.forEach(({ item, actualCost }) => {
      const est = item.priceIncTax || 0;
      totalEstimate += est;
      totalActual += actualCost;
      if (isSettled(item.allowanceStatus, actualCost)) {
        settledEstimate += est;
        settledCount += 1;
      }
      const statusName = getStatusInfo(item.allowanceStatus).name.toLowerCase();
      if (statusName.includes("pending") || statusName.includes("quoted")) {
        outstanding += est;
      }
      if (actualCost > est) overBudget += actualCost - est;
    });
    return {
      totalEstimate,
      totalActual,
      outstanding,
      overBudget,
      settledEstimate,
      settledCount,
      totalCount: estimateScoped.length,
    };
  }, [estimateScoped, getStatusInfo]);

  // Status options to use (configured or fallback to spec)
  const filterStatusOptions =
    statusOptions.length > 0
      ? statusOptions
      : [
          { key: "pending", name: "Pending", color: "#F59E0B" },
          { key: "quoted", name: "Quoted", color: "#3B82F6" },
          { key: "approved", name: "Approved", color: "#10B981" },
          { key: "ordered", name: "Ordered", color: "#10B981" },
          { key: "invoiced", name: "Invoiced", color: "#10B981" },
        ];
  const filterStatusOptionsKey = filterStatusOptions.map((o) => `${o.key}:${o.name}:${o.color}`).join("|");

  // ── MoradaDataTable ──────────────────────────────────────────────────────
  const isMobile = useIsMobile();
  const groupOrderKeys = useMemo(() => groupOptions.map((o) => o.value), [groupOptions]);
  const tableColumns = useMemo<MoradaColumn<AllowanceWithCosts>[]>(() => [
    {
      id: "name", label: "Description", width: "flex", minWidth: 240, primary: true,
      sortValue: (a) => a.item.name,
      cell: (a) => <span className="truncate" data-testid={`text-name-${a.item.id}`}>{a.item.name}</span>,
    },
    {
      id: "group", label: "Group", width: 160, groupedBy: "group", hiddenByDefault: true,
      sortValue: (a) => groupKeyOf(a),
      cell: (a) => <span className="truncate text-muted-foreground">{groupKeyOf(a)}</span>,
    },
    {
      id: "type", label: "Type", width: 64, groupedBy: "type",
      sortValue: (a) => a.item.allowance,
      cell: (a) => {
        const isPC = a.item.allowance === "Prime Cost";
        return (
          <span className={`inline-block rounded text-[10px] font-medium px-1.5 py-0.5 ${isPC ? "bg-primary/10 text-primary" : "bg-[hsl(var(--amber-bg))] text-[hsl(var(--amber))]"}`}>
            {isPC ? "PC" : "PS"}
          </span>
        );
      },
    },
    {
      id: "status", label: "Status", width: 130, groupedBy: "status",
      sortValue: (a) => statusPriority(a.item.allowanceStatus),
      cell: (a) => (
        <span onClick={(e) => e.stopPropagation()}>
          <StatusBadgePopover
            itemId={a.item.id}
            currentStatus={a.item.allowanceStatus}
            statusOptions={filterStatusOptions}
            getStatusInfo={getStatusInfo}
            onChange={(status) => updateStatusMutation.mutate({ itemId: a.item.id, status })}
            disabled={updateStatusMutation.isPending}
          />
        </span>
      ),
    },
    {
      id: "estimate", label: "Estimate", width: 110, align: "right",
      sortValue: (a) => a.item.priceIncTax || 0,
      cell: (a) => <span className="text-muted-foreground" data-testid={`text-estimate-${a.item.id}`}>{formatCurrency(a.item.priceIncTax || 0)}</span>,
    },
    {
      id: "markup", label: "Markup", width: 80, align: "right",
      sortValue: (a) => (a.item.allowance === "Prime Cost" ? a.item.pcMarkupPercent || 0 : null),
      cell: (a) => a.item.allowance === "Prime Cost"
        ? <span className="text-muted-foreground">{a.item.pcMarkupPercent || 0}%</span>
        : <span className="text-muted-foreground/40">—</span>,
    },
    {
      id: "actual", label: "Actual", width: 110, align: "right",
      sortValue: (a) => (a.actualCost > 0 ? a.actualCost : null),
      cell: (a) => (
        <span className={a.actualCost > 0 ? "text-foreground" : "text-muted-foreground/40"} data-testid={`text-actual-${a.item.id}`}>
          {a.actualCost > 0 ? formatCurrency(a.actualCost) : "—"}
        </span>
      ),
    },
    {
      id: "variance", label: "Variance", width: 110, align: "right",
      sortValue: (a) => (a.actualCost > 0 ? a.variance : null),
      cell: (a) => {
        const v = formatVariance(a.variance);
        const has = a.actualCost > 0;
        return (
          <span
            className={`font-semibold ${!has ? "text-muted-foreground/40" : v.tone === "under" ? "text-[hsl(var(--sage))]" : v.tone === "over" ? "text-[hsl(var(--coral))]" : "text-muted-foreground"}`}
            data-testid={`text-variance-${a.item.id}`}
          >
            {has ? v.text : "—"}
          </span>
        );
      },
    },
    {
      id: "notes", label: "Notes", width: 200,
      cell: (a) => <span className="text-xs text-muted-foreground/70 truncate">{a.item.notes || ""}</span>,
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [filterStatusOptionsKey, updateStatusMutation.isPending]);
  // EST / ACT / variance on each group row, measured the same way as the footer.
  const groupSummary = (_k: string, rows: AllowanceWithCosts[]) => {
    const est = rows.reduce((n, a) => n + (a.item.priceIncTax || 0), 0);
    const act = rows.reduce((n, a) => n + a.actualCost, 0);
    const settledEst = rows.reduce((n, a) => n + (isSettled(a.item.allowanceStatus, a.actualCost) ? (a.item.priceIncTax || 0) : 0), 0);
    const v = formatVariance(act - settledEst);
    return (
      <>
        <span>EST <span className="text-foreground font-medium">{formatCurrency(est)}</span></span>
        {act > 0 && <span>ACT <span className="text-foreground font-medium">{formatCurrency(act)}</span></span>}
        <span className={`font-semibold ${v.tone === "under" ? "text-[hsl(var(--sage))]" : v.tone === "over" ? "text-[hsl(var(--coral))]" : ""}`}>{v.text}</span>
      </>
    );
  };
  const tableGroups = useMemo<MoradaGroupOption<AllowanceWithCosts>[]>(() => [
    { id: "group", label: "Estimate group", key: groupKeyOf, groupLabel: (k) => k, allKeys: () => groupOrderKeys, summary: groupSummary },
    {
      id: "status", label: "Status", key: (a) => a.item.allowanceStatus || "",
      groupLabel: (k) => (k ? getStatusInfo(k).name : "No status"),
      tone: (k) => filterStatusOptions.find((o) => o.key === k)?.color || undefined,
      allKeys: () => filterStatusOptions.map((o) => o.key),
      summary: groupSummary,
    },
    {
      id: "type", label: "Type", key: (a) => a.item.allowance || "",
      groupLabel: (k) => (k === "Prime Cost" ? "Prime Cost" : k === "Provisional Sum" ? "Provisional Sum" : k || "Other"),
      allKeys: () => ["Prime Cost", "Provisional Sum"],
      summary: groupSummary,
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [groupOrderKeys, filterStatusOptionsKey]);
  const tableSorts = useMemo<MoradaSortOption<AllowanceWithCosts>[]>(() => [
    {
      // The page's long-standing order: what needs doing first, then by name.
      id: "status", label: "Status, then name", columnId: "status",
      compare: (x, y) => statusPriority(x.item.allowanceStatus) - statusPriority(y.item.allowanceStatus) || x.item.name.localeCompare(y.item.name),
    },
    { id: "name", label: "Name (A–Z)", columnId: "name", compare: (x, y) => x.item.name.localeCompare(y.item.name) },
    { id: "estimate", label: "Estimate (largest first)", columnId: "estimate", descending: true, compare: (x, y) => (y.item.priceIncTax || 0) - (x.item.priceIncTax || 0) },
    {
      id: "over", label: "Most over budget first", columnId: "variance", descending: true,
      compare: (x, y) => (y.actualCost > 0 ? y.variance : -Infinity) - (x.actualCost > 0 ? x.variance : -Infinity) || 0,
    },
  ], []);
  const tableState = useMoradaTableState({
    storageKey: "allowances",
    viewKey: typeFilter,
    columns: tableColumns,
    // People who'd switched off "Group items" keep a flat list.
    defaultGroupBy: (() => { try { return localStorage.getItem("allowances-group-items") === "false" ? "none" : "group"; } catch { return "group"; } })(),
    defaultSortBy: "status",
  });

  if (!currentProject) {
    return (
      <EmptyState
        icon={DollarSign}
        title="No Project Selected"
        description="Please select a project to view allowances."
        variant="inline"
        className="h-full py-16"
      />
    );
  }


  // Against the settled estimate, not the whole allowance budget: the unsettled
  // ones have no actual to compare and would each read as a saving of their
  // full amount.
  const grandVariance = formatVariance(stats.totalActual - stats.settledEstimate);

  return (
    <div className="mdt-scope flex flex-col h-full min-h-0 bg-card rounded-lg border overflow-hidden">
      {/* Summary strip (60px) */}
      {showSummaryCards && (
        <div className="grid grid-cols-2 gap-2 px-4 py-2 md:flex md:flex-wrap md:items-center md:gap-3 md:px-8 md:min-h-[60px] border-b border-border flex-shrink-0">
          <StatCard
            value={formatCurrency(stats.totalEstimate)}
            label="Total Estimate"
            variant="default"
            testId="stat-total-estimate"
          />
          <StatCard
            value={formatCurrency(stats.totalActual)}
            label="Total Actual"
            variant="sage"
            testId="stat-total-actual"
          />
          <StatCard
            value={formatCurrency(stats.outstanding)}
            label="Outstanding"
            variant="amber"
            testId="stat-outstanding"
          />
          <StatCard
            value={formatCurrency(stats.overBudget)}
            label="Over Budget"
            variant="coral"
            testId="stat-over-budget"
          />
          <StatCard value={String(pcCount)} label="PC Items" variant="primary" testId="stat-pc-count" />
          <StatCard value={String(psCount)} label="PS Items" variant="muted" testId="stat-ps-count" />
        </div>
      )}

      <MoradaTableToolbar
        state={tableState}
        columns={tableColumns}
        groups={tableGroups}
        sorts={tableSorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder="Search allowances"
        testIdPrefix="allowances"
        className={isMobile ? "pt-3" : "px-8 pt-2"}
        left={
          <MoradaViewTabs
            tabs={[
              { id: "all", label: "All", count: totalCount },
              { id: "pc", label: "Prime Cost", count: pcCount },
              { id: "ps", label: "Provisional Sum", count: psCount },
            ]}
            active={typeFilter}
            onChange={(id) => setTypeFilter(id as "all" | "pc" | "ps")}
          />
        }
        filters={
              <DataTableFilterBar
                facets={[
                  {
                    key: "status",
                    label: "Status",
                    allLabel: "All statuses",
                    selected: statusFilters,
                    onChange: setStatusFilters,
                    options: filterStatusOptions.map((o) => ({ value: o.key, label: o.name })),
                  },
                  {
                    key: "group",
                    label: "Group",
                    allLabel: "All groups",
                    searchable: true,
                    selected: groupFilters,
                    onChange: setGroupFilters,
                    options: groupOptions,
                  },
                  {
                    key: "budget",
                    label: "Budget",
                    allLabel: "Any",
                    selected: budgetFilters,
                    onChange: setBudgetFilters,
                    options: [
                      { value: "over", label: "Over budget" },
                      { value: "no-cost", label: "No cost yet" },
                    ],
                  },
                ]}
              />
        }
        actions={
          <Popover>
            <PopoverTrigger asChild>
              <ToolbarButton icon={MoreVertical} label="" bordered aria-label="Options" data-testid="button-toolbar-options" />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 p-3">
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setShowSummaryCards((v) => !v);
                }}
                className="w-full flex items-center gap-2 rounded px-2 py-1.5 text-left text-[12px] hover-elevate active-elevate-2"
                data-testid="button-toggle-summary-cards"
              >
                {showSummaryCards ? (
                  <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
                )}
                <span className="flex-1">Show summary cards</span>
                <span
                  className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded border ${
                    showSummaryCards ? "bg-primary border-primary text-white" : "border-border"
                  }`}
                >
                  {showSummaryCards && (
                    <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M2 6l3 3 5-6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
              </button>
              <Separator className="my-2" />
              <div className="space-y-2">
                <label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Estimate version
                </label>
                <Select
                  value={selectedEstimateId || ""}
                  onValueChange={handleEstimateChange}
                  disabled={estimatesLoading || estimates.length === 0}
                >
                  <SelectTrigger
                    className="w-full h-8 text-[12px] bg-card border-border rounded-md"
                    data-testid="select-estimate"
                  >
                    <SelectValue placeholder="Select estimate" />
                  </SelectTrigger>
                  <SelectContent>
                    {estimates.map((est) => (
                      <SelectItem key={est.id} value={est.id} data-testid={`estimate-option-${est.id}`}>
                        {est.name} (v{est.version})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </PopoverContent>
          </Popover>
        }
      />

      {/* Table */}
      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-4"}>
        {isLoading ? (
          <div className="px-4 py-12 text-center text-sm text-muted-foreground">Loading allowances…</div>
        ) : (
          <MoradaDataTable
            rows={filtered}
            rowKey={(a) => a.item.id}
            columns={tableColumns}
            state={tableState}
            groups={tableGroups}
            sorts={tableSorts}
            testId="allowances-table"
            onRowClick={(a) => setLocation(`/projects/${projectId}/allowances/${a.item.id}`)}
            rowMenu={(a) => (
              <DropdownMenuItem onClick={() => setLocation(`/projects/${projectId}/allowances/${a.item.id}`)} data-testid={`button-actions-${a.item.id}`}>
                Open
              </DropdownMenuItem>
            )}
            mobileCard={{
              title: (a) => <span className="truncate">{a.item.name}</span>,
              meta: (a) => (
                <span className="truncate">
                  {[a.item.allowance === "Prime Cost" ? "PC" : "PS", getStatusInfo(a.item.allowanceStatus).name, groupKeyOf(a)].join(" · ")}
                </span>
              ),
              trailing: (a) => (
                <span className="text-[13px] tabular-nums text-muted-foreground">{formatCurrency(a.item.priceIncTax || 0)}</span>
              ),
            }}
            emptyState={
              <EmptyState
                icon={DollarSign}
                title={allowances.length === 0 ? "No Allowances Yet" : "No Matching Allowances"}
                description={
                  allowances.length === 0
                    ? "Add Prime Cost or Provisional Sum items in your estimates to track allowances here."
                    : searchTerm || statusFilters.length || groupFilters.length || budgetFilters.length || typeFilter !== "all"
                      ? "Try adjusting your search or filters."
                      : "No allowances found for the selected estimate."
                }
                variant="inline"
                className="py-16"
              />
            }
          />
        )}
      </div>

      {/* Sticky grand total footer (48px) */}
      <div className="flex-none h-12 flex items-center gap-4 px-4 md:px-8 border-t border-border bg-muted/30 flex-shrink-0 overflow-x-auto">
        <div className="text-xs text-muted-foreground" data-testid="text-footer-summary">
          {filtered.length} item{filtered.length === 1 ? "" : "s"} across {groupCount} group
          {groupCount === 1 ? "" : "s"}
        </div>
        <div className="ml-auto flex items-center gap-8">
          <div className="text-right">
            <div className="text-[9px] font-semibold uppercase text-muted-foreground tracking-wide">
              Total Estimate
            </div>
            <div className="text-[13px] font-bold text-foreground tabular-nums" data-testid="text-grand-estimate">
              {formatCurrency(stats.totalEstimate)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[9px] font-semibold uppercase text-muted-foreground tracking-wide">
              Total Actual
            </div>
            <div
              className="text-[13px] font-bold tabular-nums text-[hsl(var(--sage))]"
              data-testid="text-grand-actual"
            >
              {formatCurrency(stats.totalActual)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[9px] font-semibold uppercase text-muted-foreground tracking-wide">
              Total Variance
            </div>
            <div
              className={`text-[13px] font-bold tabular-nums ${
                grandVariance.tone === "over"
                  ? "text-[hsl(var(--coral))]"
                  : grandVariance.tone === "under"
                    ? "text-[hsl(var(--sage))]"
                    : "text-foreground"
              }`}
              data-testid="text-grand-variance"
            >
              {grandVariance.text}
            </div>
            {/* Without this the row reads as a contradiction — a $177k estimate
                beside a $98k actual and a variance of neither. Say what the
                number is measured over. */}
            <div className="text-[9px] text-muted-foreground tabular-nums" data-testid="text-grand-variance-basis">
              {stats.settledCount === stats.totalCount
                ? "all settled"
                : `on ${stats.settledCount} of ${stats.totalCount} settled`}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
