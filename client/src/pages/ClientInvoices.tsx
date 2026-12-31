import { displayNumber } from "@shared/documentNumbers";
import { allowanceRows, type ProjectAllowancesResponse } from "@shared/contractedEstimate";
import { useState, useMemo, type ReactNode } from "react";
import { usePermission } from "@/hooks/use-permission";
import { isClaimIssued, isClaimShared } from "@shared/claimSchedule";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/morada-data-table";
import {
  MoradaDataTable,
  MoradaPageHeader,
  MoradaTableToolbar,
  MoradaViewTabs,
  ToolbarButton,
  ToolbarPrimaryButton,
  Dash,
  HOVER_PILL,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLocation, useParams } from "wouter";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import {
  Plus,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  Lock,
  CircleDot,
  FolderOpen,
  Hash,
  Clock,
  CalendarClock,
  ExternalLink,
  Pencil,
  Copy,
  Trash2,
} from "lucide-react";
import { type ClientInvoice, type Project, type Variation } from "@shared/schema";
import { ProjectIcon } from "@/components/ProjectIcon";
import { StatusBadge } from "@/components/StatusBadge";
import { usePageTitle } from "@/hooks/usePageTitle";
import { format, isPast } from "date-fns";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/formatters";
import { effectiveInvoiceStatus } from "@/lib/invoiceStatus";
import { summariseInvoices, isIssuedInvoice, invoiceBalanceCents, remainingToInvoiceCents } from "@shared/invoiceMetrics";
import { isApprovedVariationStatus } from "@shared/projectMetrics";
import { EmptyState } from "@/components/EmptyState";

// ── Status chip colours ────────────────────────────────────────────────────

const STATUS_OPTIONS = [
  { value: "all",     label: "All statuses" },
  { value: "draft",   label: "Draft" },
  { value: "approved", label: "Approved" },
  { value: "sent",    label: "Sent" },
  { value: "partial", label: "Partial" },
  { value: "paid",    label: "Paid" },
  { value: "overdue", label: "Overdue" },
];

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", approved: "Approved", sent: "Sent", partial: "Partial", paid: "Paid", overdue: "Overdue",
};

function StatusChip({ status }: { status: string }) {
  return <StatusBadge status={status} label={STATUS_LABEL[status]} />;
}

// ── Column configuration ───────────────────────────────────────────────────

type ColumnKey =
  | "invoice_number" | "name" | "status"
  | "invoice_date"   | "due_date" | "total" | "paid"
  | "due"            | "xero"    | "seen";

interface ColumnConfig {
  key: ColumnKey;
  label: string;
  visible: boolean;
  required?: boolean;
  align?: "left" | "right" | "center";
  inactive?: boolean;
  defaultWidth: number;
  minWidth: number;
}

const DEFAULT_COLUMNS: ColumnConfig[] = [
  { key: "invoice_number", label: "Invoice #",   visible: true,  required: true,  defaultWidth: 88,  minWidth: 60 },
  { key: "name",           label: "Name",         visible: true,  required: true,  defaultWidth: 220, minWidth: 120 },
  { key: "status",         label: "Status",       visible: true,                   defaultWidth: 80,  minWidth: 60 },
  { key: "invoice_date",   label: "Invoice Date", visible: true,                   defaultWidth: 84,  minWidth: 60 },
  { key: "due_date",       label: "Due Date",     visible: true,                   defaultWidth: 84,  minWidth: 60 },
  { key: "total",          label: "Total",        visible: true,  align: "right",  defaultWidth: 104, minWidth: 80 },
  { key: "paid",           label: "Paid",         visible: true,  align: "right",  defaultWidth: 104, minWidth: 80 },
  { key: "due",            label: "Due",          visible: true,  align: "right",  defaultWidth: 96,  minWidth: 80 },
  { key: "xero",           label: "Xero",         visible: true,  align: "center", defaultWidth: 40,  minWidth: 32 },
  { key: "seen",           label: "Seen",         visible: true,  align: "center", defaultWidth: 40,  minWidth: 32, inactive: true },
];

const SORTABLE_COLUMNS = new Set<ColumnKey>([
  "invoice_number", "name", "status", "invoice_date", "due_date", "total", "paid", "due",
]);

const PROJECT_COL_WIDTH = 160;

// ── Main component ─────────────────────────────────────────────────────────

function ClientInvoicesInner({ embedded }: { embedded?: boolean } = {}) {
  const [, setLocation] = useLocation();
  const params = useParams<{ projectId?: string }>();
  const projectIdFromUrl = params.projectId || "";
  usePageTitle({ pageName: "Client Invoices" });

  const [selectedStatus, setSelectedStatus] = useState<string>("all");
  const [searchQuery, setSearchQuery]       = useState("");

  // ── Queries ───────────────────────────────────────────────────────────────

  // Status filtering happens client-side against the DERIVED status (see
  // effectiveInvoiceStatus) — "overdue" is never stored, so a server-side
  // ?status=overdue filter would always return nothing.
  const queryParams: Record<string, string> = {};
  if (projectIdFromUrl) queryParams.projectId = projectIdFromUrl;

  const { data: invoices = [], isLoading: invoicesLoading } = useQuery<ClientInvoice[]>({
    queryKey: ["/api/client-invoices", queryParams],
    queryFn: async () => {
      const qs = new URLSearchParams(queryParams).toString();
      const url = qs ? `/api/client-invoices?${qs}` : "/api/client-invoices";
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
  });

  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });

  /* Sharing the payment schedule with the client.
     Freezes every unsent claim at its current total, so the client sees what
     is coming while the builder goes on editing the drafts. Gated on Send
     rather than Edit — telling a client a number is a commitment of the same
     kind as issuing the claim. See shared/claimSchedule.ts. */
  const canSendInvoices = usePermission("projects.invoices", "send");
  const unsharedUnissuedCount = useMemo(
    () => invoices.filter((i: any) => !isClaimIssued(i) && !isClaimShared(i)).length,
    [invoices],
  );
  const shareScheduleMutation = useMutation({
    mutationFn: async () =>
      apiRequest(`/api/projects/${projectIdFromUrl}/share-payment-schedule`, "POST"),
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      const n = result?.shared ?? 0;
      toast({
        title: n === 0 ? "Nothing to share" : `Shared ${n} ${n === 1 ? "claim" : "claims"}`,
        description: n === 0
          ? "Every claim on this job has already been sent."
          : "The client can see these amounts and dates. Editing the claims won't change what they see.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Couldn't share the payment schedule",
        description: error?.message || undefined,
        variant: "destructive",
      });
    },
  });

  const { data: projectVariations = [] } = useQuery<Variation[]>({
    queryKey: ["/api/variations", { projectId: projectIdFromUrl, status: "approved" }],
    enabled: !!projectIdFromUrl,
    queryFn: async () => {
      const res = await fetch(`/api/variations?projectId=${projectIdFromUrl}&status=approved`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });

  const { data: projectAllowances = [] } = useQuery<ProjectAllowancesResponse, Error, any[]>({
    queryKey: ["/api/projects", projectIdFromUrl, "allowances"],
    enabled: !!projectIdFromUrl,
    select: allowanceRows,
  });

  // ── Derived state ─────────────────────────────────────────────────────────

  const currentProject = useMemo(
    () => (projectIdFromUrl ? projects.find((p) => p.id === projectIdFromUrl) : null),
    [projects, projectIdFromUrl]
  );

  // Live original contract price (inc-GST cents) from the selected estimate,
  // not the stamped project.contractPrice snapshot. Only relevant when scoped
  // to a single project.
  const { data: contractMetrics } = useQuery<{ originalContractPriceIncGstCents: number }>({
    queryKey: ["/api/projects", projectIdFromUrl, "contract-metrics"],
    queryFn: () =>
      fetch(`/api/projects/${projectIdFromUrl}/contract-metrics`, { credentials: "include" }).then((r) => r.json()),
    enabled: !!projectIdFromUrl,
  });

  const getProject = (projectId: string) => projects.find((p) => p.id === projectId);

  const isDueDateOverdue = (dueDate: Date | string | null | undefined, status: string) =>
    !(!dueDate || status === "paid") && isPast(new Date(dueDate));

  const filteredInvoices = useMemo(() => {
    let list = invoices.filter((inv) => {
      // Filter on the DERIVED status so "Overdue" actually matches invoices
      // past their due date (the stored status never holds "overdue").
      if (selectedStatus !== "all" && effectiveInvoiceStatus(inv) !== selectedStatus) return false;
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return (
        (inv.invoiceNumber || "").toLowerCase().includes(q) ||
        (inv.name || "").toLowerCase().includes(q) ||
        (getProject(inv.projectId)?.name || "").toLowerCase().includes(q)
      );
    });

    return list;
  }, [invoices, searchQuery, selectedStatus, projects]);

  const statusCounts = useMemo(() =>
    STATUS_OPTIONS.reduce((acc, s) => ({
      ...acc,
      [s.value]: s.value === "all" ? invoices.length : invoices.filter((i) => effectiveInvoiceStatus(i) === s.value).length,
    }), {} as Record<string, number>),
  [invoices]);

  const financials = useMemo(() => {
    // Canonical invoice money (shared with the CASH Invoices Summary widget).
    // "Invoiced" counts ISSUED invoices only — a draft has not been sent to the
    // client, so counting it drove "% of contract" to 100% and "To Invoice" to
    // $0.00 on jobs with real money still to bill.
    const summary = summariseInvoices(filteredInvoices);
    const invoicedTotal = summary.invoicedCents;
    const draftTotal    = summary.draftCents;
    // Money received, part payments included; cancelled invoices never count
    // (they used to). Open question 4: should "Paid" be this or fully-paid only?
    const paidTotal     = summary.collectedCents;
    // Only issued invoices are a real receivable — drafts (not yet owed) and paid
    // (zero balance) are excluded so this reconciles with the per-row "Due" column.
    const balanceTotal  = summary.outstandingCents;

    // Original contract (inc-GST cents) from /contract-metrics: the frozen sum,
    // else the contract estimate; $0 before a contract exists. Was: fell back
    // to projects.contractPrice, the working estimate's cached total.
    const contractPriceCents = contractMetrics?.originalContractPriceIncGstCents ?? 0;
    // Approved variations total (inc-GST cents) — drives the revised contract price.
    const approvedVariationsTotal = projectVariations
      .filter((v) => isApprovedVariationStatus(v.status))
      .reduce((s, v) => s + (v.totalAmount ?? 0), 0);

    // getProjectAllowances re-resolves each line and returns item.priceIncTax
    // already in CENTS (server/storage.ts: `priceIncTax: priceInCents`). It was
    // being multiplied by 100 again here as if it were dollars, rendering
    // allowances 100x too large in the header.
    const allowanceCents = (a: any) => Math.round(Number(a?.item?.priceIncTax ?? 0));
    const finalizedAllowances = projectAllowances
      .filter((a) => a.item?.allowanceStatus === "finalized")
      .reduce((s, a) => s + allowanceCents(a), 0);
    const pendingAllowances = projectAllowances
      .filter((a) => a.item?.allowanceStatus !== "finalized")
      .reduce((s, a) => s + allowanceCents(a), 0);
    const allowancesTotal    = finalizedAllowances + pendingAllowances;
    const allowancesVariation = finalizedAllowances - pendingAllowances;

    const projectTotal = contractPriceCents + approvedVariationsTotal;
    const base = projectTotal > 0 ? projectTotal : invoicedTotal;
    // "To Invoice" = remaining CONTRACT scope. Cost-plus invoices bill actual
    // costs (labour/bills/selections + margin), not contract scope, so they
    // must not reduce the contract remainder — only progress-payment invoices
    // count against the contract + approved variations total.
    const contractInvoicedTotal = summary.contractInvoicedCents;
    // Shared with the CASH dashboard (5c rounding tolerance included).
    const toInvoiceTotal = remainingToInvoiceCents(projectTotal, contractInvoicedTotal);

    const paidPct      = base > 0 ? Math.round((paidTotal    / base) * 100) : 0;
    const invoicedPct  = base > 0 ? Math.round((invoicedTotal / base) * 100) : 0;
    const remainingPct = base > 0 ? Math.round((balanceTotal  / base) * 100) : 0;

    return {
      count: filteredInvoices.length,
      invoicedTotal, draftTotal, paidTotal, balanceTotal, toInvoiceTotal,
      contractPriceCents, approvedVariationsTotal,
      allowancesTotal, finalizedAllowances, pendingAllowances, allowancesVariation,
      projectTotal, paidPct, invoicedPct, remainingPct,
    };
  }, [filteredInvoices, currentProject, contractMetrics, projectVariations, projectAllowances]);

  // ── Column management ─────────────────────────────────────────────────────

  // (moved below renderCell — column defs are built from DEFAULT_COLUMNS + renderCell)

  // ── Row actions ───────────────────────────────────────────────────────────

  const { toast } = useToast();
  // Invoice pending delete confirmation (drives the AlertDialog).
  const [deleteTarget, setDeleteTarget] = useState<ClientInvoice | null>(null);

  const duplicateMutation = useMutation({
    mutationFn: async (id: string) =>
      (await apiRequest(`/api/client-invoices/${id}/duplicate`, "POST")) as ClientInvoice & {
        skippedClaims?: string[];
        adjustedClaims?: string[];
      },
    onSuccess: (copy) => {
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      queryClient.invalidateQueries({ queryKey: ["/api/invoice-variations/by-project"] });
      queryClient.invalidateQueries({ queryKey: ["/api/invoice-allowances/by-project"] });
      // Claims already billed across the project are dropped (or trimmed to
      // what's left) rather than copied — duplicating used to re-bill them
      // outright. Name them so the change is visible rather than silent.
      const notes: string[] = [];
      if (copy.skippedClaims?.length) {
        notes.push(`${copy.skippedClaims.join(", ")} not copied — already claimed in full.`);
      }
      if (copy.adjustedClaims?.length) {
        notes.push(`Reduced to the unclaimed balance: ${copy.adjustedClaims.join(", ")}.`);
      }
      toast({
        title: "Invoice duplicated",
        description: [`Created draft ${copy.invoiceNumber || ""}`.trim(), ...notes].join(" "),
      });
    },
    onError: (err: any) => {
      toast({ title: "Failed to duplicate invoice", description: err?.payload?.message || err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiRequest(`/api/client-invoices/${id}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      // Deleting an invoice cascades its variation/allowance claim links, which
      // frees those lines to be claimed again. Drop the cached cross-invoice
      // claim lists (staleTime: Infinity) so the pickers see them as available.
      queryClient.invalidateQueries({ queryKey: ["/api/invoice-variations/by-project"] });
      queryClient.invalidateQueries({ queryKey: ["/api/invoice-allowances/by-project"] });
      toast({ title: "Invoice deleted" });
    },
    onError: (err: any) => {
      toast({ title: "Failed to delete invoice", description: err?.payload?.message || err.message, variant: "destructive" });
    },
    onSettled: () => setDeleteTarget(null),
  });

  // ── Navigation ────────────────────────────────────────────────────────────

  const handleRowClick = (id: string) =>
    projectIdFromUrl
      ? setLocation(`/projects/${projectIdFromUrl}/client-invoices/${id}`)
      : setLocation(`/client-invoices/${id}`);

  const handleCreateInvoice = () =>
    projectIdFromUrl
      ? setLocation(`/projects/${projectIdFromUrl}/client-invoices/new`)
      : setLocation("/client-invoices/new");

  const hasProjectContext = !!(projectIdFromUrl && currentProject);

  // ── Date renderer — two stacked lines ─────────────────────────────────────

  const renderDate = (
    date: Date | string | null | undefined,
    overdue = false
  ) => {
    if (!date) return <Dash />;
    const d = new Date(date);
    return (
      <span className={cn("tabular-nums", overdue ? "text-destructive font-medium" : "text-foreground")}>
        {format(d, "d MMM yyyy")}
      </span>
    );
  };

  // ── Cell content renderer ─────────────────────────────────────────────────

  const renderCell = (col: ColumnConfig, invoice: ClientInvoice): ReactNode => {
    const overdue = isDueDateOverdue(invoice.dueDate, invoice.status);
    const alignClass = col.align === "right" ? "justify-end" : col.align === "center" ? "justify-center" : "";

    let content: ReactNode;
    switch (col.key) {
      case "invoice_number":
        content = (
          <span className="whitespace-nowrap tabular-nums font-semibold text-foreground" data-testid={`cell-number-${invoice.id}`}>
            {displayNumber(invoice.invoiceNumber) || <span className="text-muted-foreground italic font-normal">No number</span>}
          </span>
        );
        break;
      case "name":
        content = (
          <span className="text-foreground truncate" data-testid={`cell-name-${invoice.id}`}>
            {invoice.name || invoice.invoiceNumber || <Dash />}
          </span>
        );
        break;
      case "status":
        content = <span data-testid={`cell-status-${invoice.id}`}><StatusChip status={effectiveInvoiceStatus(invoice)} /></span>;
        break;
      case "invoice_date":
        content = <div data-testid={`cell-invoice-date-${invoice.id}`}>{renderDate(invoice.invoiceDate)}</div>;
        break;
      case "due_date":
        content = <div data-testid={`cell-due-date-${invoice.id}`}>{renderDate(invoice.dueDate, overdue)}</div>;
        break;
      case "total":
        content = (
          <span className="font-medium tabular-nums" data-testid={`cell-total-${invoice.id}`}>
            {formatCurrency(invoice.totalAmount)}
          </span>
        );
        break;
      case "paid":
        content = (
          <span className="font-medium tabular-nums text-status-success" data-testid={`cell-paid-${invoice.id}`}>
            {invoice.paidAmount > 0 ? formatCurrency(invoice.paidAmount) : <Dash />}
          </span>
        );
        break;
      case "due":
        content = invoice.status === "draft" ? (
          <span data-testid={`cell-due-${invoice.id}`}><Dash /></span>
        ) : (
          <span
            className={cn("font-medium tabular-nums", invoice.balanceAmount <= 0 ? "text-status-success" : "")}
            data-testid={`cell-due-${invoice.id}`}
          >
            {invoice.balanceAmount <= 0 ? "Paid" : formatCurrency(invoice.balanceAmount)}
          </span>
        );
        break;
      case "xero":
        content = invoice.xeroInvoiceId ? (
          <span
            title={`Synced with Xero${(invoice as any).xeroInvoiceNumber ? ` (${(invoice as any).xeroInvoiceNumber})` : ""}`}
            data-testid={`cell-xero-${invoice.id}`}
          >
            <RefreshCw className="w-3 h-3" style={{ color: "hsl(var(--sage))" }} />
          </span>
        ) : (
          <span title="Not synced with Xero" data-testid={`cell-xero-${invoice.id}`}>
            <RefreshCw className="w-3 h-3 text-muted-foreground/30" />
          </span>
        );
        break;
      case "seen":
        content = (
          <span title="Email view tracking coming soon" data-testid={`cell-seen-${invoice.id}`}>
            <Eye className="w-3 h-3 text-muted-foreground/30" />
          </span>
        );
        break;
      default:
        content = null;
    }

    return (
      <div className={cn("flex items-center w-full min-w-0", alignClass)}>
        {content}
      </div>
    );
  };

  // ── TanStack column defs ─────────────────────────────────────────────────
  const columnDefs = useMemo<ColumnDef<ClientInvoice, unknown>[]>(() => {
    const defs: ColumnDef<ClientInvoice, unknown>[] = DEFAULT_COLUMNS.map((col) => ({
      id: col.key,
      header: col.label,
      enableSorting: SORTABLE_COLUMNS.has(col.key),
      size: col.defaultWidth,
      minSize: col.minWidth,
      accessorFn: (inv) => {
        switch (col.key) {
          case "invoice_number": return inv.invoiceNumber || "";
          case "name":           return inv.name || "";
          case "status":         return effectiveInvoiceStatus(inv) || "";
          case "invoice_date":   return inv.invoiceDate ? new Date(inv.invoiceDate).getTime() : 0;
          case "due_date":       return inv.dueDate ? new Date(inv.dueDate).getTime() : 0;
          case "total":          return inv.totalAmount;
          case "paid":           return inv.paidAmount;
          case "due":            return isIssuedInvoice(inv.status) ? invoiceBalanceCents(inv) : 0;
          default:               return "";
        }
      },
      cell: ({ row }) => renderCell(col, row.original),
      meta: {
        defaultWidth: col.key === "name" ? 240 : col.key === "invoice_number" ? 130 : col.key === "invoice_date" || col.key === "due_date" ? 104 : col.defaultWidth,
        minWidth: col.key === "invoice_number" ? 124 : undefined,
        align: col.align,
        headerLabel: col.label,
        flex: col.key === "name",
        // "Seen" has no data behind it yet (email tracking isn't built).
        defaultHidden: col.key === "seen",
      } satisfies DataTableColumnMeta,
    }));

    if (!projectIdFromUrl) {
      defs.push({
        id: "project",
        header: "Project",
        enableSorting: false,
        size: PROJECT_COL_WIDTH,
        minSize: 100,
        cell: ({ row }) => {
          const proj = getProject(row.original.projectId);
          if (!proj) return <Dash />;
          return (
            <div className="flex items-center gap-1.5 min-w-0" data-testid={`cell-project-${row.original.id}`}>
              <ProjectIcon icon={proj.icon || "Briefcase"} color={proj.color || "#3b82f6"} className="w-3 h-3 flex-shrink-0" />
              <span className="text-muted-foreground truncate">{proj.name}</span>
            </div>
          );
        },
        meta: { defaultWidth: PROJECT_COL_WIDTH, headerLabel: "Project" } satisfies DataTableColumnMeta,
      });
    }

    return defs;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdFromUrl, projects]);

  const isMobile = useIsMobile();
  const tableColumns = useMemo(
    () => fromColumnDefs(columnDefs, { primary: "name" }).map((c) =>
      c.id === "status" ? { ...c, groupedBy: "status" } : c.id === "project" ? { ...c, groupedBy: "project" } : c),
    [columnDefs],
  );
  const groups = useMemo<MoradaGroupOption<ClientInvoice>[]>(() => {
    const g: MoradaGroupOption<ClientInvoice>[] = [
      {
        id: "status", label: "Status", icon: CircleDot, key: (inv) => effectiveInvoiceStatus(inv),
        groupLabel: (k) => STATUS_LABEL[k] ?? k, allKeys: () => STATUS_OPTIONS.slice(1).map((o) => o.value),
      },
    ];
    if (!projectIdFromUrl) {
      g.push({ id: "project", label: "Project", icon: FolderOpen, key: (inv) => inv.projectId, groupLabel: (k) => getProject(k)?.name ?? "Unknown project" });
    }
    return g;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdFromUrl, projects]);
  const dateMs = (d: Date | string | null | undefined, missing: number) => (d ? new Date(d).getTime() : missing);
  const sorts = useMemo<MoradaSortOption<ClientInvoice>[]>(() => [
    {
      id: "number", label: "Invoice number", icon: Hash, columnId: "invoice_number",
      compare: (a, b) => (a.invoiceNumber || "").localeCompare(b.invoiceNumber || "", undefined, { numeric: true }),
    },
    {
      id: "newest", label: "Newest first", icon: Clock, descending: true, columnId: "invoice_date",
      compare: (a, b) => dateMs(b.invoiceDate, -Infinity) - dateMs(a.invoiceDate, -Infinity),
    },
    {
      id: "due", label: "Due soonest", icon: CalendarClock, columnId: "due_date",
      compare: (a, b) => dateMs(a.dueDate, Infinity) - dateMs(b.dueDate, Infinity),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], []);
  const state = useMoradaTableState({
    storageKey: "client-invoices",
    viewKey: selectedStatus,
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "number",
    legacyScope: "client-invoices",
    legacyConfigKey: "client-invoices-column-config-v1",
  });
  const viewTabs = STATUS_OPTIONS.map((o) => ({
    id: o.value,
    label: o.value === "all" ? "All" : o.label,
    count: statusCounts[o.value] ?? 0,
  }));

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-client-invoices">

      {!embedded && (
        <MoradaPageHeader
          crumbs={[hasProjectContext
            ? { label: currentProject!.name, href: `/projects/${projectIdFromUrl}` }
            : { label: "All projects" }]}
          title="Client invoices"
          count={invoices.length}
          subtitle="Progress claims to the client, and what's been paid. Inc GST."
        />
      )}

      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={searchQuery}
        onSearch={setSearchQuery}
        searchPlaceholder="Search invoices"
        testIdPrefix="client-invoices"
        left={<MoradaViewTabs tabs={viewTabs} active={selectedStatus} onChange={setSelectedStatus} />}
        actions={
          <>
            {/* Share the whole payment schedule in one go — what a builder
                actually does at contract signing, rather than telling the
                client about each claim as it comes. Re-running it re-freezes
                every unsent claim at today's amount, which is also how a round
                of approved variations gets pushed through. */}
            {hasProjectContext && canSendInvoices && unsharedUnissuedCount > 0 && (
              <ToolbarButton
                icon={shareScheduleMutation.isPending ? Loader2 : Eye}
                label={isMobile ? "Share" : "Share schedule with client"}
                bordered
                disabled={shareScheduleMutation.isPending}
                onClick={() => shareScheduleMutation.mutate()}
                data-testid="button-share-payment-schedule"
              />
            )}
            <ToolbarPrimaryButton icon={Plus} onClick={handleCreateInvoice} data-testid="button-create-invoice">
              New invoice
            </ToolbarPrimaryButton>
          </>
        }
      />

      {/* Finance summary — the figures and their rules are unchanged. */}
      <div className={cn("mt-3 rounded-lg overflow-hidden flex-shrink-0", isMobile ? "mx-4" : "mx-8")}>

        {/* Row 2 — Finance summary (lilac, bottom section of card) */}
        {!invoicesLoading && (
        <div className="bg-primary/10 flex items-center px-5 py-3 gap-8 flex-wrap">

          {/* Left — total project value: big number first, label below */}
          {hasProjectContext && (
            <>
              <div className="flex flex-col">
                <span className="text-2xl font-bold tabular-nums leading-tight">
                  {formatCurrency(financials.projectTotal)}
                </span>
                {/* Invoice money is inc GST throughout; /budget shows the same
                    contract ex GST, so the basis is stated on both. */}
                <span className="text-table text-muted-foreground mt-0.5">Total <span className="text-muted-foreground/70">inc GST</span></span>
              </div>

              {/* Middle — breakdown lines with dot separators */}
              <div className="flex flex-col gap-0.5 text-xs">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-muted-foreground">Contract Price</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span className="tabular-nums font-medium">
                    {financials.contractPriceCents > 0
                      ? formatCurrency(financials.contractPriceCents)
                      : <span className="text-muted-foreground/60 italic">not set</span>}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-muted-foreground">Variations</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span className="tabular-nums">
                    {financials.approvedVariationsTotal > 0
                      ? <span className="text-status-success">+{formatCurrency(financials.approvedVariationsTotal)}</span>
                      : <span className="text-muted-foreground/50">—</span>}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-muted-foreground">Allowances</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span className="tabular-nums">
                    {financials.allowancesTotal === 0
                      ? <span className="text-muted-foreground/50">—</span>
                      : financials.allowancesVariation !== 0
                      ? <span className={financials.allowancesVariation > 0 ? "text-status-warning" : "text-status-success"}>
                          {financials.allowancesVariation > 0 ? "+" : ""}{formatCurrency(financials.allowancesVariation)}
                        </span>
                      : <span className="text-muted-foreground">{formatCurrency(financials.allowancesTotal)}</span>}
                  </span>
                </div>
              </div>

              <div className="w-px self-stretch bg-primary/30 mx-1" />
            </>
          )}

          {/* Right — invoices stats: group label + compact columns, pushed to far right */}
          <div className="flex flex-col gap-1 ml-auto">
            <span className="text-data uppercase tracking-widest font-medium text-muted-foreground/70">Invoices</span>
            <div className="flex items-end gap-x-6 gap-y-2 flex-wrap">
              <div className="flex flex-col">
                <span className="text-data text-muted-foreground">Paid</span>
                <span className="text-base font-bold tabular-nums text-status-success leading-tight">
                  {formatCurrency(financials.paidTotal)}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="text-data text-muted-foreground">Invoiced</span>
                <span className="text-base font-bold tabular-nums leading-tight">
                  {formatCurrency(financials.invoicedTotal)}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="text-data text-muted-foreground">Outstanding</span>
                <span className={cn(
                  "text-base font-bold tabular-nums leading-tight",
                  financials.balanceTotal <= 0
                    ? "text-status-success"
                    : financials.paidTotal > 0
                    ? "text-status-warning"
                    : "text-foreground"
                )}>
                  {formatCurrency(financials.balanceTotal)}
                </span>
              </div>
              {hasProjectContext && financials.projectTotal > 0 && (
                <div className="flex flex-col">
                  <span className="text-data text-muted-foreground">To Invoice</span>
                  <span className={cn(
                    "text-base font-bold tabular-nums leading-tight",
                    financials.toInvoiceTotal === 0
                      ? "text-muted-foreground/60"
                      : "text-foreground"
                  )}>
                    {formatCurrency(financials.toInvoiceTotal)}
                  </span>
                </div>
              )}
              {!hasProjectContext && (
                <div className="flex flex-col">
                  <span className="text-data text-muted-foreground">Count</span>
                  <span className="text-base font-bold tabular-nums leading-tight">{financials.count}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      </div>{/* end finance summary */}

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
        <MoradaDataTable
          rows={filteredInvoices}
          rowKey={(inv) => inv.id}
          columns={tableColumns}
          state={state}
          groups={groups}
          sorts={sorts}
          testId="client-invoices-table"
          onRowClick={(inv) => handleRowClick(inv.id)}
          hoverActions={(inv) => (
            <button type="button" className={HOVER_PILL} onClick={() => handleRowClick(inv.id)} data-testid={`button-view-${inv.id}`}>
              <ExternalLink className="h-3 w-3" />Open
            </button>
          )}
          rowMenu={(inv) => (
            <>
              <DropdownMenuItem onClick={() => handleRowClick(inv.id)} data-testid={`menu-edit-${inv.id}`}>
                <Pencil className="h-4 w-4 mr-2" />Edit
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => duplicateMutation.mutate(inv.id)}
                disabled={duplicateMutation.isPending}
                data-testid={`menu-duplicate-${inv.id}`}
              >
                <Copy className="h-4 w-4 mr-2" />Duplicate
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setDeleteTarget(inv)}
                data-testid={`menu-delete-${inv.id}`}
              >
                <Trash2 className="h-4 w-4 mr-2" />Delete
              </DropdownMenuItem>
            </>
          )}
          onAdd={handleCreateInvoice}
          addLabel="New invoice"
          mobileCard={{
            icon: () => <FileText className="h-4 w-4 text-muted-foreground" />,
            title: (inv) => <span>{inv.invoiceNumber || "No number"} · {inv.name || ""}</span>,
            meta: (inv) => (
              <span className="flex items-center gap-1.5 min-w-0">
                <StatusChip status={effectiveInvoiceStatus(inv)} />
                <span className="tabular-nums">{formatCurrency(inv.totalAmount)}</span>
                {!projectIdFromUrl && <span className="truncate text-muted-foreground">· {getProject(inv.projectId)?.name}</span>}
              </span>
            ),
          }}
          emptyState={invoicesLoading ? "Loading invoices…" : invoices.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No invoices yet"
              action={{
                label: "Create First Invoice",
                onClick: handleCreateInvoice,
                icon: Plus,
                "data-testid": "button-add-first-invoice",
              }}
              variant="inline"
            />
          ) : "No matching invoices."}
        />
      </div>

      {/* Delete confirmation — deleting an invoice permanently removes its
          lines, claim links, and payment history. */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent data-testid="dialog-delete-invoice">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.invoiceNumber || "this invoice"}?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure? This permanently deletes the invoice and all of its
              information — line items, claim links, and payment records. This
              cannot be undone.
              {deleteTarget?.xeroInvoiceId && (
                <> The linked Xero invoice will NOT be deleted — void it in Xero separately.</>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
              disabled={deleteMutation.isPending}
              data-testid="button-confirm-delete"
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete Invoice"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Client invoices follow "Progress Claims" (projects.invoices) for the team —
 * the server refuses the data without it, so say so rather than show an error.
 * Clients reach their own invoices through the portal pages, not this one.
 */
export default function ClientInvoices(props: { embedded?: boolean } = {}) {
  const canView = usePermission("projects.invoices", "view");
  if (!canView) {
    return (
      <EmptyState
        icon={Lock}
        title="No access to client invoices"
        description="Your role doesn't include Progress Claims. Ask an admin if you need it."
        variant="inline"
        className="h-full"
        data-testid="invoices-page-denied"
      />
    );
  }
  return <ClientInvoicesInner {...props} />;
}
