import { useState, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { usePageTitle } from "@/hooks/usePageTitle";
import { PinRowButton } from "@/components/widgets/PinRowButton";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/morada-data-table";
import {
  MoradaDataTable,
  MoradaTableToolbar,
  ToolbarButton,
  ToolbarPrimaryButton,
  Dash,
  HOVER_PILL,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaBulkAction,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  Plus,
  SquareKanban,
  Eye,
  EyeOff,
  GripVertical,
  CheckCheck,
  Ban,
  CircleDot,
  FolderOpen,
  Hash,
  DollarSign,
  CalendarClock,
  Clock,
  FileText,
  ExternalLink,
} from "lucide-react";
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  useDroppable,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type Variation, type Project } from "@shared/schema";
import { ProjectIcon } from "@/components/ProjectIcon";
import { EmptyState } from "@/components/EmptyState";
import { PageCrumbActions } from "@/components/layout/PageFrame";
import { PageTabs } from "@/components/layout/PageToolbar";
import {
  useVariationCrumbs, variationDate, variationDateTime, variationMoney, VariationStatusDot, VARIATION_STATUS_LABEL as STATUS_LABEL,
} from "@/components/variations/variationUi";
import { cn } from "@/lib/utils";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

const STATUS_OPTIONS = [
  { key: "all", label: "All" },
  { key: "draft", label: "Draft" },
  { key: "action", label: "Action" },
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
];

const TABLE_STORAGE_KEY = "variations";
const LEGACY_STORAGE_KEY = "variations-column-config-v2";

/** When it went to the client, or when it was raised if it hasn't. */
const rowDate = (v: Variation) => v.portalSentAt ?? v.createdAt;

/** The variations breadcrumb, for the page itself (not when it's a panel on another page). */
function ListCrumbs({ projectId }: { projectId?: string }) {
  useVariationCrumbs(projectId);
  return null;
}

/** Status filter on a phone: pills that scroll sideways, with room past the last one. */
function StatusPills({ tabs, active, onChange }: { tabs: { id: string; label: string; count: number }[]; active: string; onChange: (id: string) => void }) {
  return (
    <div role="tablist" className="flex min-w-0 items-center gap-1.5 overflow-x-auto overscroll-x-contain px-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="variation-status-pills">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === active}
          onClick={(e) => { e.currentTarget.scrollIntoView({ block: "nearest", inline: "center" }); onChange(t.id); }}
          className={cn(
            "flex-shrink-0 whitespace-nowrap rounded-[5px] border px-2.5 py-[3px] text-xs",
            t.id === active
              ? "border-primary bg-primary/10 font-semibold text-primary dark:text-foreground"
              : "border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-tint))] text-muted-foreground",
          )}
          data-testid={`tab-${t.id}`}
        >
          {t.label} <span className="tabular-nums">{t.count}</span>
        </button>
      ))}
      <span aria-hidden className="w-3 flex-shrink-0" />
    </div>
  );
}

// ─── Kanban DnD helper components ─────────────────────────────────────────────

interface KanbanCardProps {
  variation: Variation & { isSeen?: boolean };
  columnId: string;
  onCardClick: (id: string) => void;
  projectIdFromUrl: string;
  getProject: (id: string) => Project | undefined;
  getProjectName: (id: string) => string;
  formatCurrency: (v: number) => string;
  formatDate: (d: Date | string | null | undefined) => string;
}

function DraggableKanbanCard({ variation, columnId, onCardClick, projectIdFromUrl, getProject, getProjectName, formatCurrency, formatDate }: KanbanCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: variation.id,
    data: { columnId },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div ref={setNodeRef} style={style} {...attributes}>
      <Card
        className={cn("p-3 cursor-pointer hover-elevate", isDragging && "opacity-40")}
        onClick={() => !isDragging && onCardClick(variation.id)}
        data-testid={`kanban-card-${variation.id}`}
        style={{ position: "relative", ...(isDragging ? {} : {}) }}
      >
        <div className="space-y-2">
          <div className="flex items-start gap-2">
            <div
              {...listeners}
              className="cursor-grab active:cursor-grabbing mt-0.5 text-muted-foreground/40 shrink-0"
              onClick={e => e.stopPropagation()}
            >
              <GripVertical className="w-3 h-3" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm break-words pr-5" data-testid={`kanban-card-name-${variation.id}`}>
                {variation.name}
              </p>
              <div className="absolute top-1 right-1" onClick={(e) => e.stopPropagation()}>
                <PinRowButton
                  projectId={variation.projectId}
                  itemType="variation"
                  itemId={variation.id}
                  itemName={variation.name || variation.variationNumber || "Variation"}
                />
              </div>
              <p className="text-xs text-muted-foreground" data-testid={`kanban-card-number-${variation.id}`}>
                {variation.variationNumber}
              </p>
            </div>
          </div>
          {!projectIdFromUrl && (
            <div className="flex items-center gap-2 ml-5" data-testid={`kanban-card-project-${variation.id}`}>
              <ProjectIcon
                icon={getProject(variation.projectId)?.icon || "Briefcase"}
                color={getProject(variation.projectId)?.color || "#3b82f6"}
                className="w-4 h-4"
              />
              <span className="text-xs text-muted-foreground truncate">
                {getProjectName(variation.projectId)}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between pt-2 border-t ml-5">
            <span className="text-sm font-semibold" data-testid={`kanban-card-total-${variation.id}`}>
              {formatCurrency(variation.totalAmount)}
            </span>
            {variation.approvalDeadline && (
              <span className="text-xs text-muted-foreground" data-testid={`kanban-card-deadline-${variation.id}`}>
                {formatDate(variation.approvalDeadline)}
              </span>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

function DroppableColumn({ id, children }: { id: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex flex-col gap-2 min-h-[60px] rounded-md p-1 -m-1 transition-colors",
        isOver && "bg-primary/5 ring-1 ring-inset ring-primary/20"
      )}
    >
      {children}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function Variations({ embedded }: { embedded?: boolean } = {}) {
  const [, setLocation] = useLocation();
  const params = useParams<{ projectId?: string }>();
  const projectIdFromUrl = params.projectId || "";
  usePageTitle({ pageName: "Variations" });
  const { toast } = useToast();

  const [currentView, setCurrentView] = useState<"table" | "kanban">("table");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState("");

  // Kanban DnD state
  const [activeKanbanId, setActiveKanbanId] = useState<string | null>(null);

  // Every status is fetched and the tab filters on the page: asking the
  // server for one status emptied the other tabs' counts and totals.
  const queryParams: Record<string, string> = {};
  if (projectIdFromUrl) queryParams.projectId = projectIdFromUrl;

  const { data: variations = [], isLoading: variationsLoading } = useQuery<Variation[]>({
    queryKey: ["/api/variations", queryParams],
    queryFn: async () => {
      const p = new URLSearchParams(queryParams);
      const qs = p.toString();
      const url = qs ? `/api/variations?${qs}` : "/api/variations";
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) throw new Error(`${response.status}: ${response.statusText}`);
      return response.json();
    },
  });

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  const { data: invoiceLinks = [] } = useQuery<Array<{ variationId: string; invoiceId: string; invoiceNumber: string | null }>>({
    queryKey: ["/api/invoice-variations/by-project", projectIdFromUrl],
    queryFn: async () => {
      if (!projectIdFromUrl) return [];
      const res = await fetch(`/api/invoice-variations/by-project?projectId=${projectIdFromUrl}`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: !!projectIdFromUrl,
  });

  const invoiceLinkMap = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const link of invoiceLinks) {
      if (!map[link.variationId]) map[link.variationId] = [];
      if (link.invoiceNumber) map[link.variationId].push(link.invoiceNumber);
    }
    return map;
  }, [invoiceLinks]);

  const toggleSeenMutation = useMutation({
    mutationFn: async ({ id, isSeen }: { id: string; isSeen: boolean }) => {
      return apiRequest(`/api/variations/${id}`, "PATCH", { isSeen });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/variations"] });
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiRequest(`/api/variations/${id}`, "PATCH", { status }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/variations"] });
      queryClient.invalidateQueries({ predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "/api/projects" });
    },
    onError: (error: Error) => toast({ title: "Failed to update status", description: error.message, variant: "destructive" }),
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: string }) =>
      apiRequest("/api/variations/bulk-status", "POST", { ids, status }),
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/variations"] });
      queryClient.invalidateQueries({ predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "/api/projects" });
      toast({ title: `${vars.ids.length} variation${vars.ids.length !== 1 ? "s" : ""} updated to ${STATUS_LABEL[vars.status] ?? vars.status}` });
    },
    onError: (error: Error) => toast({ title: "Failed to update variations", description: error.message, variant: "destructive" }),
  });

  const getProject = (projectId: string) => projects.find((p) => p.id === projectId);
  const getProjectName = (projectId: string) => getProject(projectId)?.name || "Unknown Project";

  const formatCurrency = variationMoney;
  const formatDate = (date: Date | string | null | undefined) => variationDate(date) ?? "-";

  const handleRowClick = (variationId: string) => {
    if (projectIdFromUrl) {
      setLocation(`/projects/${projectIdFromUrl}/variations/${variationId}`);
    } else {
      setLocation(`/variations/${variationId}`);
    }
  };

  const handleAddVariation = () => {
    if (projectIdFromUrl) {
      setLocation(`/projects/${projectIdFromUrl}/variations/new`);
    } else {
      setLocation(`/variations/new`);
    }
  };

  const statusCounts = useMemo(() => ({
    all: variations.length,
    draft: variations.filter((v) => v.status === "draft").length,
    action: variations.filter((v) => v.status === "action").length,
    pending: variations.filter((v) => v.status === "pending").length,
    approved: variations.filter((v) => v.status === "approved").length,
    rejected: variations.filter((v) => v.status === "rejected").length,
  }), [variations]);

  // Inc-GST cents per status. "all" leaves rejected out — a rejected
  // variation is money the job will never see.
  const statusTotals = useMemo(() => {
    const t: Record<string, number> = { all: 0, draft: 0, action: 0, pending: 0, approved: 0, rejected: 0 };
    for (const v of variations) {
      t[v.status] = (t[v.status] ?? 0) + (v.totalAmount || 0);
      if (v.status !== "rejected") t.all += v.totalAmount || 0;
    }
    return t;
  }, [variations]);

  // Only an APPROVED variation is owed — a draft or pending one hasn't been
  // agreed, so its "balance" is just its price, not money outstanding.
  const owedOn = (v: Variation) => (v.status === "approved" ? Math.max(0, v.balanceAmount || 0) : 0);
  const balanceLabel = (v: Variation) =>
    owedOn(v) > 0 ? formatCurrency(owedOn(v)) : v.paidAmount > 0 ? "Paid" : "-";

  // Money in vs still owed, from the client invoices that claim each
  // variation (variations.paid_amount / balance_amount, kept in step by the
  // invoice payment sync). Balance due counts APPROVED variations only — a
  // draft or pending one isn't owed yet, and a rejected one never will be.
  const paymentTotals = useMemo(() => {
    let paid = 0;
    let due = 0;
    for (const v of variations) {
      paid += v.paidAmount || 0;
      due += owedOn(v);
    }
    return { paid, due };
  }, [variations]);

  const filteredVariations = useMemo(() => {
    return variations.filter((v) => {
      if (selectedStatus !== "all" && v.status !== selectedStatus) return false;
      const matchesSearch =
        v.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        v.variationNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        v.introductionText?.toLowerCase().includes(searchTerm.toLowerCase());
      return matchesSearch;
    });
  }, [variations, searchTerm, selectedStatus]);

  // ── Table column defs ───────────────────────────────────────────────
  type VariationRow = Variation & { isSeen?: boolean };

  const variationColumns = useMemo<ColumnDef<VariationRow, unknown>[]>(() => {
    const cols: (ColumnDef<VariationRow, unknown> & { meta?: DataTableColumnMeta })[] = [
      {
        id: "number",
        header: "Number",
        accessorFn: (v) => v.variationNumber || "",
        cell: ({ row }) => (
          <span className="font-medium" data-testid={`cell-number-${row.original.id}`}>
            {row.original.variationNumber}
          </span>
        ),
        size: 150,
        meta: { defaultWidth: 150, headerLabel: "Number" },
      },
      {
        id: "name",
        header: "Name",
        accessorFn: (v) => v.name || "",
        cell: ({ row }) => (
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate" data-testid={`cell-name-${row.original.id}`}>{row.original.name}</span>
            {!!row.original.daysChanged && (
              <span className="flex-shrink-0 text-xs text-muted-foreground" title="Days added to the programme">
                {row.original.daysChanged > 0 ? "+" : ""}{row.original.daysChanged}d EOT
              </span>
            )}
          </span>
        ),
        size: 200,
        meta: { defaultWidth: 280, flex: true, headerLabel: "Name" },
      },
    ];

    if (!projectIdFromUrl) {
      cols.push({
        id: "project",
        header: "Project",
        accessorFn: (v) => getProjectName(v.projectId),
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5 min-w-0" data-testid={`cell-project-${row.original.id}`}>
            <ProjectIcon
              icon={getProject(row.original.projectId)?.icon || "Briefcase"}
              color={getProject(row.original.projectId)?.color || "#3b82f6"}
              className="w-3 h-3 flex-shrink-0"
            />
            <span className="truncate">{getProjectName(row.original.projectId)}</span>
          </div>
        ),
        size: 150,
        meta: { defaultWidth: 150, headerLabel: "Project" },
      });
    }

    cols.push(
      {
        id: "status",
        header: "Status",
        accessorFn: (v) => v.status,
        cell: ({ row }) => <VariationStatusDot status={row.original.status} />,
        size: 110,
        meta: { defaultWidth: 110, headerLabel: "Status" },
      },
      {
        id: "date",
        header: "Date",
        accessorFn: (v) => new Date(rowDate(v)).getTime(),
        cell: ({ row }) => (
          <span
            className="whitespace-nowrap tabular-nums text-muted-foreground"
            title={row.original.portalSentAt ? "Sent to the client" : "Raised"}
            data-testid={`cell-date-${row.original.id}`}
          >
            {formatDate(rowDate(row.original))}
          </span>
        ),
        size: 105,
        meta: { defaultWidth: 112, headerLabel: "Date" },
      },
      {
        id: "total",
        header: "Total (inc GST)",
        accessorFn: (v) => v.totalAmount,
        cell: ({ row }) => (
          <span className={cn("font-semibold tabular-nums", row.original.totalAmount < 0 && "text-[hsl(var(--mdt-danger))]")} data-testid={`cell-total-${row.original.id}`}>
            {formatCurrency(row.original.totalAmount)}
          </span>
        ),
        size: 90,
        meta: { defaultWidth: 150, align: "right", headerLabel: "Total (inc GST)" },
      },
      {
        id: "paid",
        header: "Paid (inc GST)",
        accessorFn: (v) => v.paidAmount,
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular-nums" data-testid={`cell-paid-${row.original.id}`}>
            {row.original.paidAmount > 0 ? formatCurrency(row.original.paidAmount) : <Dash />}
          </span>
        ),
        size: 90,
        meta: { defaultWidth: 130, align: "right", headerLabel: "Paid (inc GST)", defaultHidden: true },
      },
      {
        id: "balance",
        header: "Balance due (inc GST)",
        accessorFn: (v) => v.balanceAmount,
        cell: ({ row }) => (
          <span
            className={cn(
              "font-medium tabular-nums",
              owedOn(row.original) > 0
                ? "text-destructive"
                : row.original.paidAmount > 0
                  ? "text-status-success"
                  : "text-muted-foreground",
            )}
            data-testid={`cell-balance-${row.original.id}`}
          >
            {/* Fully paid reads "Paid"; nothing owed and nothing paid (a $0
                variation) is a dash rather than a green $0. */}
            {balanceLabel(row.original) === "-" ? <Dash /> : balanceLabel(row.original)}
          </span>
        ),
        size: 100,
        meta: { defaultWidth: 160, align: "right", headerLabel: "Balance due (inc GST)", defaultHidden: true },
      },
      {
        id: "seen",
        header: "Seen",
        enableSorting: false,
        cell: ({ row }) => {
          // Set automatically the first time the client opens their portal
          // link; still click-toggleable as a manual override.
          const viewedAt = (row.original as any).portalViewedAt as string | null | undefined;
          const title = viewedAt
            ? `Client viewed ${variationDateTime(viewedAt)}`
            : row.original.isSeen
              ? "Marked as seen"
              : "Client hasn't opened this yet";
          return (
            <button
              type="button"
              title={title}
              onClick={(e) => {
                e.stopPropagation();
                toggleSeenMutation.mutate({ id: row.original.id, isSeen: !row.original.isSeen });
              }}
              className={cn(
                "p-0.5 rounded hover-elevate",
                row.original.isSeen ? "text-foreground" : "text-muted-foreground/40",
              )}
              data-testid={`button-seen-${row.original.id}`}
            >
              {row.original.isSeen
                ? <Eye className="w-3.5 h-3.5" />
                : <EyeOff className="w-3.5 h-3.5" />}
            </button>
          );
        },
        size: 60,
        meta: { defaultWidth: 60, align: "center", headerLabel: "Seen by client", defaultHidden: true },
      },
      {
        id: "deadline",
        header: "Approval Deadline",
        accessorFn: (v) => (v.approvalDeadline ? new Date(v.approvalDeadline).getTime() : 0),
        cell: ({ row }) => (
          <span className="text-muted-foreground" data-testid={`cell-deadline-${row.original.id}`}>
            {row.original.approvalDeadline ? formatDate(row.original.approvalDeadline) : <Dash />}
          </span>
        ),
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Approval Deadline", defaultHidden: true },
      },
    );

    if (projectIdFromUrl) {
      cols.push({
        id: "relatedItems",
        header: "Related",
        enableSorting: false,
        cell: ({ row }) => {
          const links = invoiceLinkMap[row.original.id] || [];
          return (
            <span className="truncate text-muted-foreground" data-testid={`cell-related-${row.original.id}`}>
              {links.length > 0 ? links.join(", ") : <Dash />}
            </span>
          );
        },
        size: 150,
        meta: { defaultWidth: 150, headerLabel: "Related", defaultHidden: true },
      });
    }

    return cols;
  }, [projectIdFromUrl, projects, invoiceLinkMap, toggleSeenMutation]);

  // ─── Kanban DnD sensors & handlers ──────────────────────────────────────────
  const kanbanSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleKanbanDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveKanbanId(null);
    if (!over) return;

    const activeVariation = filteredVariations.find(v => v.id === active.id);
    if (!activeVariation) return;

    let targetStatus: string | undefined;
    const overData = over.data?.current as
      | { sortable?: { containerId?: string }; columnId?: string }
      | undefined;
    if (overData?.sortable?.containerId) {
      targetStatus = overData.sortable.containerId;
    } else if (overData?.columnId) {
      targetStatus = overData.columnId;
    } else {
      const col = STATUS_OPTIONS.find(s => s.key === over.id);
      if (col) targetStatus = col.key;
    }

    if (targetStatus && activeVariation.status !== targetStatus) {
      // Approved variations are locked (server-enforced) — rejection needs a
      // reason, which the drag interaction can't capture.
      if (activeVariation.status === "approved") {
        toast({
          title: "Approved variations are locked",
          description: "Open the variation and use Reject to make changes.",
          variant: "destructive",
        });
        return;
      }
      updateStatusMutation.mutate({ id: activeVariation.id, status: targetStatus });
    }
  };

  const activeKanbanVariation = activeKanbanId ? filteredVariations.find(v => v.id === activeKanbanId) : null;

  const KanbanView = () => (
    <DndContext
      sensors={kanbanSensors}
      onDragStart={e => setActiveKanbanId(e.active.id as string)}
      onDragEnd={handleKanbanDragEnd}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4" data-testid="kanban-view">
        {STATUS_OPTIONS.slice(1).map((statusOption) => {
          const columnVariations = filteredVariations.filter((v) => v.status === statusOption.key);
          return (
            <div key={statusOption.key} className="flex flex-col gap-3">
              <div className="flex items-center justify-between px-3 py-2 bg-[hsl(var(--sheet-band))] rounded-md">
                <h3 className="font-medium text-sm" data-testid={`kanban-column-${statusOption.key}`}>
                  {statusOption.label}
                </h3>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tabular-nums" data-testid={`kanban-total-${statusOption.key}`}>
                    {formatCurrency(columnVariations.reduce((s, v) => s + (v.totalAmount || 0), 0))}
                  </span>
                  <span className="text-xs tabular-nums text-[hsl(var(--mdt-faint))]" data-testid={`kanban-count-${statusOption.key}`}>
                    {columnVariations.length}
                  </span>
                </div>
              </div>
              <SortableContext
                id={statusOption.key}
                items={columnVariations.map(v => v.id)}
                strategy={verticalListSortingStrategy}
              >
                <DroppableColumn id={statusOption.key}>
                  {columnVariations.map((variation) => (
                    <DraggableKanbanCard
                      key={variation.id}
                      variation={variation}
                      columnId={statusOption.key}
                      onCardClick={handleRowClick}
                      projectIdFromUrl={projectIdFromUrl}
                      getProject={getProject}
                      getProjectName={getProjectName}
                      formatCurrency={formatCurrency}
                      formatDate={formatDate}
                    />
                  ))}
                </DroppableColumn>
              </SortableContext>
            </div>
          );
        })}
      </div>
      <DragOverlay>
        {activeKanbanVariation && (
          <Card className="p-3 shadow-lg opacity-90 w-56">
            <p className="font-medium text-sm truncate">{activeKanbanVariation.name}</p>
            <p className="text-xs text-muted-foreground">{activeKanbanVariation.variationNumber}</p>
            <p className="text-sm font-semibold mt-1.5">{formatCurrency(activeKanbanVariation.totalAmount)}</p>
          </Card>
        )}
      </DragOverlay>
    </DndContext>
  );

  const isMobile = useIsMobile();
  const tableColumns = useMemo(
    () => fromColumnDefs(variationColumns).map((c) =>
      c.id === "status" ? { ...c, groupedBy: "status" } : c.id === "project" ? { ...c, groupedBy: "project" } : c),
    [variationColumns],
  );
  const groups = useMemo<MoradaGroupOption<VariationRow>[]>(() => {
    const g: MoradaGroupOption<VariationRow>[] = [
      {
        id: "status", label: "Status", icon: CircleDot, key: (v) => v.status,
        groupLabel: (k) => STATUS_LABEL[k] ?? k, allKeys: () => STATUS_OPTIONS.slice(1).map((o) => o.key),
      },
    ];
    if (!projectIdFromUrl) {
      g.push({ id: "project", label: "Project", icon: FolderOpen, key: (v) => v.projectId, groupLabel: (k) => getProjectName(k) });
    }
    return g;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdFromUrl, projects]);
  const sorts = useMemo<MoradaSortOption<VariationRow>[]>(() => [
    {
      id: "number", label: "Number", icon: Hash, columnId: "number",
      compare: (a, b) => (a.variationNumber || "").localeCompare(b.variationNumber || "", undefined, { numeric: true }),
    },
    { id: "total", label: "Biggest first", icon: DollarSign, descending: true, columnId: "total", compare: (a, b) => (b.totalAmount || 0) - (a.totalAmount || 0) },
    {
      id: "deadline", label: "Approval deadline", icon: CalendarClock, columnId: "deadline",
      compare: (a, b) => (a.approvalDeadline ? new Date(a.approvalDeadline).getTime() : Infinity) - (b.approvalDeadline ? new Date(b.approvalDeadline).getTime() : Infinity),
    },
  ], []);
  const state = useMoradaTableState({
    storageKey: TABLE_STORAGE_KEY,
    viewKey: selectedStatus,
    columns: tableColumns,
    // Decided 13 Dec: Variations opens grouped by Status.
    defaultGroupBy: "status",
    defaultSortBy: "number",
    legacyScope: TABLE_STORAGE_KEY,
    legacyConfigKey: LEGACY_STORAGE_KEY,
  });
  const bulkTo = (status: string) => (rows: VariationRow[]) => bulkStatusMutation.mutate({ ids: rows.map((r) => r.id), status });
  const bulkActions: MoradaBulkAction<VariationRow>[] = [
    { id: "approve", label: "Approve", icon: CheckCheck, run: bulkTo("approved") },
    { id: "pending", label: "Pending", icon: Clock, run: bulkTo("pending") },
    { id: "draft", label: "Draft", icon: FileText, run: bulkTo("draft") },
    { id: "reject", label: "Reject", icon: Ban, destructive: true, run: bulkTo("rejected") },
  ];

  const viewTabs = STATUS_OPTIONS.map((o) => ({ id: o.key, label: o.label, count: statusCounts[o.key as keyof typeof statusCounts] }));
  const signTone = (cents: number) => cents < 0 && "text-[hsl(var(--mdt-danger))]";

  const addButton = (
    <ToolbarPrimaryButton icon={Plus} onClick={handleAddVariation} data-testid="button-add-variation">
      {isMobile ? "New" : "New variation"}
    </ToolbarPrimaryButton>
  );

  const empty = variationsLoading ? (
    <div className="space-y-3 px-5" aria-busy="true" aria-label="Loading variations">
      {[60, 45, 55, 40].map((w) => <div key={w} className="h-4 animate-pulse rounded bg-muted/60" style={{ width: `${w}%` }} />)}
    </div>
  ) : variations.length === 0 ? (
    <EmptyState
      variant="inline"
      icon={FileText}
      title="No variations yet"
      description="Price a change to the contract and send it to the client to approve."
      className="py-4"
      action={{ label: "New variation", onClick: handleAddVariation, icon: Plus, "data-testid": "button-empty-new-variation" }}
    />
  ) : "No matching variations.";

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-variations">
      {!embedded && <ListCrumbs projectId={projectIdFromUrl || undefined} />}
      {isMobile && !embedded && <PageCrumbActions>{addButton}</PageCrumbActions>}
      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder="Search variations…"
        testIdPrefix="variations"
        left={isMobile
          ? <StatusPills tabs={viewTabs} active={selectedStatus} onChange={setSelectedStatus} />
          : <PageTabs tabs={viewTabs} active={selectedStatus} onChange={setSelectedStatus} />}
        filters={
          <ToolbarButton
            icon={SquareKanban}
            label={isMobile ? undefined : "Board"}
            active={currentView === "kanban"}
            aria-pressed={currentView === "kanban"}
            aria-label={currentView === "kanban" ? "Back to table" : "Board view"}
            onClick={() => setCurrentView(currentView === "kanban" ? "table" : "kanban")}
            data-testid="button-kanban-view"
          />
        }
        actions={isMobile && !embedded ? undefined : addButton}
      />

      {/* The money position: total (rejected left out), paid, still owed. Inc GST.
          The tabs carry each status's count; the bar under the table carries
          each status's total. */}
      {variations.length > 0 && (
        <div className="flex flex-shrink-0 flex-wrap items-center gap-x-5 gap-y-0.5 border-b border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-tint))] px-4 py-[7px] text-xs md:justify-end md:px-[18px]" data-testid="variations-summary">
          <div className="flex items-center gap-1.5" title="All variations except rejected" data-testid="text-total-all">
            <span className="text-muted-foreground">Total</span>
            <span className={cn("font-semibold tabular-nums", signTone(statusTotals.all))}>{formatCurrency(statusTotals.all)}</span>
          </div>
          <div className="flex items-center gap-1.5" data-testid="text-total-paid">
            <span className="text-muted-foreground">Paid</span>
            <span className="font-semibold tabular-nums text-[hsl(var(--mdt-on))]">{formatCurrency(paymentTotals.paid)}</span>
          </div>
          <div className="flex items-center gap-1.5" title="Approved variations not yet paid" data-testid="text-total-balance-due">
            <span className="text-muted-foreground">Balance due</span>
            <span className={cn("font-semibold tabular-nums", paymentTotals.due > 0 && "text-[hsl(var(--mdt-danger))]")}>
              {formatCurrency(paymentTotals.due)}
            </span>
          </div>
          <span className="text-[hsl(var(--mdt-faint))]">inc GST</span>
        </div>
      )}

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto" : "flex-1 min-h-0 flex flex-col"}>
        {currentView === "kanban" ? (
          <div className="flex-1 min-h-0 overflow-auto p-4">
            {KanbanView()}
          </div>
        ) : (
          <MoradaDataTable
            rows={filteredVariations as VariationRow[]}
            rowKey={(v) => v.id}
            columns={tableColumns}
            state={state}
            groups={groups}
            sorts={sorts}
            tintedGroups
            rowHeight={36}
            testId="variations-table"
            onRowClick={(v) => handleRowClick(v.id)}
            hoverActions={(v) => (
              <button type="button" className={HOVER_PILL} onClick={() => handleRowClick(v.id)} data-testid={`button-open-variation-${v.id}`}>
                <ExternalLink className="h-3 w-3" />Open
              </button>
            )}
            bulkActions={bulkActions}
            onAdd={isMobile ? undefined : handleAddVariation}
            addLabel="New variation"
            mobileCard={{
              // Drawn whole in the title, so the two lines share one left edge.
              title: (v) => (
                <span className="flex flex-col gap-1">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0 break-words text-[13px] font-semibold leading-[18px]">{v.variationNumber} · {v.name}</span>
                    <span className={cn("flex-shrink-0 text-[13px] font-bold leading-[18px] tabular-nums", signTone(v.totalAmount))}>{formatCurrency(v.totalAmount)}</span>
                  </span>
                  <span className="flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <VariationStatusDot status={v.status} className="text-[11px]" />
                      <span className="flex-shrink-0">· {formatDate(rowDate(v))}</span>
                      {!projectIdFromUrl && <span className="truncate">· {getProjectName(v.projectId)}</span>}
                    </span>
                    <span className="flex-shrink-0 text-[hsl(var(--mdt-faint))]">inc GST</span>
                  </span>
                </span>
              ),
            }}
            emptyState={empty}
          />
        )}
      </div>

      {/* Every status's total, whatever tab is open. Inc GST. */}
      {currentView === "table" && variations.length > 0 && !isMobile && (
        <div
          className="flex flex-shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-tint))] px-[18px] py-2 text-xs"
          data-testid="variations-status-totals"
        >
          {STATUS_OPTIONS.slice(1).map((status) => (
            <div key={status.key} className="flex items-center gap-1.5" data-testid={`status-total-${status.key}`}>
              <span className="text-muted-foreground">{status.label}</span>
              <span className={cn("font-semibold tabular-nums", signTone(statusTotals[status.key] ?? 0), status.key === "approved" && "text-[hsl(var(--mdt-on))]")}>
                {formatCurrency(statusTotals[status.key] ?? 0)}
              </span>
            </div>
          ))}
          <span className="ml-auto text-[hsl(var(--mdt-faint))]">All totals inc GST</span>
        </div>
      )}
    </div>
  );
}
