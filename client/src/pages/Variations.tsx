import { useState, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { usePageTitle } from "@/hooks/usePageTitle";
import { PinRowButton } from "@/components/widgets/PinRowButton";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/data-table/DataTable";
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
import { StatusBadge } from "@/components/StatusBadge";
import { format } from "date-fns";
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

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", sent: "Sent", action: "Action",
  pending: "Pending", approved: "Approved", rejected: "Rejected",
};

// "action" is a custom variation status that maps to the sky "Action required" tone.
function StatusChip({ status }: { status: string }) {
  const tone = status === "action" ? "action" : undefined;
  return <StatusBadge status={status} label={STATUS_LABEL[status]} tone={tone} />;
}

const TABLE_STORAGE_KEY = "variations";
const LEGACY_STORAGE_KEY = "variations-column-config-v2";
const SELECT_COL_WIDTH = 32;

interface ColumnSpec {
  id: string;
  label: string;
  required?: boolean;
  defaultWidth: number;
  defaultVisible?: boolean;
}

const ALL_COLUMNS: ColumnSpec[] = [
  { id: "number",       label: "Number",            required: true,  defaultWidth: 80,  defaultVisible: true  },
  { id: "name",         label: "Name",              required: true,  defaultWidth: 200, defaultVisible: true  },
  { id: "project",      label: "Project",                            defaultWidth: 150, defaultVisible: true  },
  { id: "status",       label: "Status",                             defaultWidth: 110, defaultVisible: true  },
  { id: "total",        label: "Total",                              defaultWidth: 90,  defaultVisible: true  },
  { id: "paid",         label: "Paid",                               defaultWidth: 90,  defaultVisible: false },
  { id: "balance",      label: "Balance Due",                        defaultWidth: 100, defaultVisible: false },
  { id: "seen",         label: "Seen",                               defaultWidth: 60,  defaultVisible: false },
  { id: "deadline",     label: "Approval Deadline",                  defaultWidth: 120, defaultVisible: false },
  { id: "relatedItems", label: "Related",                            defaultWidth: 150, defaultVisible: false },
];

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
              <p className="font-medium text-sm truncate" data-testid={`kanban-card-name-${variation.id}`}>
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

  const formatCurrency = (amount: number) => {
    const dollars = amount / 100;
    const isWholeNumber = dollars % 1 === 0;
    return new Intl.NumberFormat("en-AU", {
      style: "currency",
      currency: "AUD",
      minimumFractionDigits: isWholeNumber ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(dollars);
  };

  const formatDate = (date: Date | string | null | undefined) => {
    if (!date) return "-";
    return format(new Date(date), "dd MMM yyyy");
  };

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
        v.description?.toLowerCase().includes(searchTerm.toLowerCase());
      return matchesSearch;
    });
  }, [variations, searchTerm, selectedStatus]);

  // ── DataTable column defs ───────────────────────────────────────────────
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
        size: 80,
        meta: { defaultWidth: 130, headerLabel: "Number" },
      },
      {
        id: "name",
        header: "Name",
        accessorFn: (v) => v.name || "",
        cell: ({ row }) => (
          <span className="truncate" data-testid={`cell-name-${row.original.id}`}>
            {row.original.name}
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
        cell: ({ row }) => <StatusChip status={row.original.status} />,
        size: 110,
        meta: { defaultWidth: 110, headerLabel: "Status" },
      },
      {
        id: "total",
        header: "Total",
        accessorFn: (v) => v.totalAmount,
        cell: ({ row }) => (
          <span className="font-medium tabular-nums" data-testid={`cell-total-${row.original.id}`}>
            {formatCurrency(row.original.totalAmount)}
          </span>
        ),
        size: 90,
        meta: { defaultWidth: 90, align: "right", headerLabel: "Total" },
      },
      {
        id: "paid",
        header: "Paid",
        accessorFn: (v) => v.paidAmount,
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular-nums" data-testid={`cell-paid-${row.original.id}`}>
            {row.original.paidAmount > 0 ? formatCurrency(row.original.paidAmount) : <Dash />}
          </span>
        ),
        size: 90,
        meta: { defaultWidth: 90, align: "right", headerLabel: "Paid", defaultHidden: true },
      },
      {
        id: "balance",
        header: "Balance Due",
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
        meta: { defaultWidth: 100, align: "right", headerLabel: "Balance Due", defaultHidden: true },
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
            ? `Client viewed ${format(new Date(viewedAt), "d MMM yyyy 'at' h:mm a")}`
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
              <div className="flex items-center justify-between px-3 py-2 bg-muted rounded-md">
                <h3 className="font-medium text-sm" data-testid={`kanban-column-${statusOption.key}`}>
                  {statusOption.label}
                </h3>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tabular-nums" data-testid={`kanban-total-${statusOption.key}`}>
                    {formatCurrency(columnVariations.reduce((s, v) => s + (v.totalAmount || 0), 0))}
                  </span>
                  <Badge variant="secondary" data-testid={`kanban-count-${statusOption.key}`}>
                    {columnVariations.length}
                  </Badge>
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

  const projectName = projectIdFromUrl ? getProject(projectIdFromUrl)?.name : undefined;
  const viewTabs = STATUS_OPTIONS.map((o) => ({ id: o.key, label: o.label, count: statusCounts[o.key as keyof typeof statusCounts] }));
  const pad = isMobile ? "px-4" : "px-8";

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-variations">
      {!embedded && (
        <MoradaPageHeader
          crumbs={[projectName ? { label: projectName, href: `/projects/${projectIdFromUrl}` } : { label: "All projects" }]}
          title="Variations"
          count={variations.length}
          subtitle="Changes to the contract price, from draft through client approval."
        />
      )}
      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder="Search variations"
        testIdPrefix="variations"
        className={isMobile ? (embedded ? "pt-3" : undefined) : embedded ? "px-8 pt-2" : "px-8"}
        left={<MoradaViewTabs tabs={viewTabs} active={selectedStatus} onChange={setSelectedStatus} />}
        filters={
          <ToolbarButton
            icon={SquareKanban}
            label={isMobile ? undefined : "Board"}
            bordered={isMobile}
            active={currentView === "kanban"}
            aria-pressed={currentView === "kanban"}
            aria-label={currentView === "kanban" ? "Back to table" : "Board view"}
            onClick={() => setCurrentView(currentView === "kanban" ? "table" : "kanban")}
            data-testid="button-kanban-view"
          />
        }
        actions={
          <ToolbarPrimaryButton icon={Plus} onClick={handleAddVariation} data-testid="button-add-variation">
            New variation
          </ToolbarPrimaryButton>
        }
      />

      {/* The money position: total (rejected left out), paid, still owed. Inc GST.
          The tabs carry each status's count; the bar under the table carries
          each status's total. */}
      {variations.length > 0 && (
        <div className={cn("flex items-center justify-end gap-x-5 gap-y-1 flex-wrap pt-3 text-xs flex-shrink-0", pad)}>
          <div className="flex items-center gap-1.5" title="All variations except rejected" data-testid="text-total-all">
            <span className="text-muted-foreground">Total</span>
            <span className="font-semibold tabular-nums">{formatCurrency(statusTotals.all)}</span>
          </div>
          <div className="flex items-center gap-1.5" data-testid="text-total-paid">
            <span className="text-muted-foreground">Paid</span>
            <span className="font-semibold tabular-nums text-status-success">{formatCurrency(paymentTotals.paid)}</span>
          </div>
          <div className="flex items-center gap-1.5" title="Approved variations not yet paid" data-testid="text-total-balance-due">
            <span className="text-muted-foreground">Balance due</span>
            <span className={cn("font-semibold tabular-nums", paymentTotals.due > 0 && "text-destructive")}>
              {formatCurrency(paymentTotals.due)}
            </span>
          </div>
          <span className="text-muted-foreground/70">inc GST</span>
        </div>
      )}

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-3 pb-6"}>
        {currentView === "kanban" ? (
          <div className="flex-1 min-h-0 overflow-auto">
            <KanbanView />
          </div>
        ) : (
          <MoradaDataTable
            rows={filteredVariations as VariationRow[]}
            rowKey={(v) => v.id}
            columns={tableColumns}
            state={state}
            groups={groups}
            sorts={sorts}
            testId="variations-table"
            onRowClick={(v) => handleRowClick(v.id)}
            hoverActions={(v) => (
              <button type="button" className={HOVER_PILL} onClick={() => handleRowClick(v.id)} data-testid={`button-open-variation-${v.id}`}>
                <ExternalLink className="h-3 w-3" />Open
              </button>
            )}
            bulkActions={bulkActions}
            onAdd={handleAddVariation}
            addLabel="New variation"
            mobileCard={{
              title: (v) => <span>{v.variationNumber} · {v.name}</span>,
              meta: (v) => (
                <span className="flex items-center gap-1.5 min-w-0">
                  <StatusChip status={v.status} />
                  <span className="tabular-nums">{formatCurrency(v.totalAmount)}</span>
                  {!projectIdFromUrl && <span className="truncate text-muted-foreground">· {getProjectName(v.projectId)}</span>}
                </span>
              ),
            }}
            emptyState={variationsLoading ? "Loading variations…" : variations.length === 0 ? "No variations yet." : "No matching variations."}
          />
        )}

        {/* Every status's total, whatever tab is open. Inc GST. */}
        {currentView === "table" && variations.length > 0 && (
          <div
            className="flex-shrink-0 mt-3 flex items-center gap-x-5 gap-y-1 flex-wrap px-3 py-2 rounded-md bg-muted/60 text-xs"
            data-testid="variations-status-totals"
          >
            {STATUS_OPTIONS.slice(1).map((status) => (
              <div key={status.key} className="flex items-center gap-1.5" data-testid={`status-total-${status.key}`}>
                <span className="text-muted-foreground">{status.label}</span>
                <span
                  className={cn(
                    "font-semibold tabular-nums",
                    status.key === "approved" && "text-status-success",
                    status.key === "rejected" && "text-muted-foreground",
                  )}
                >
                  {formatCurrency(statusTotals[status.key] ?? 0)}
                </span>
              </div>
            ))}
            <span className="ml-auto text-muted-foreground/70">inc GST</span>
          </div>
        )}
      </div>
    </div>
  );
}
