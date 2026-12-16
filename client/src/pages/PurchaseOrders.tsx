import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useLocation, useParams } from "wouter";
import { format } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import {
  Plus,
  Search,
  ShoppingCart,
  Loader2,
  Filter,
  ClipboardList,
  CircleDot,
  Truck,
  FolderOpen,
  Clock,
  Hash,
  DollarSign,
  Check,
  CheckCheck,
  Ban,
  Copy,
  Trash2,
  ExternalLink,
} from "lucide-react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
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
  type MoradaBulkAction,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/EmptyState";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SiXero } from "react-icons/si";
import { StatusBadge } from "@/components/StatusBadge";
import { DeliveryStatusChip } from "@/components/purchase-orders/PODeliveriesSection";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { PurchaseOrder, Project, Contact, CostCode } from "@shared/schema";
import { cn } from "@/lib/utils";
import { PO_STATUS_LABELS, PO_STATUSES, isDraftPOStatus } from "@shared/poStatus";
import { POStatusPill } from "@/components/purchase-orders/POStatusPill";
import { usePermission } from "@/hooks/use-permission";
import { Checkbox } from "@/components/ui/checkbox";

// Every status, in lifecycle order, for the Status filter. The default view
// shows everything except Cancelled.
const STATUS_OPTIONS = PO_STATUSES.map((key) => ({ key, label: PO_STATUS_LABELS[key] ?? key }));
const DEFAULT_STATUSES = PO_STATUSES.filter((k) => k !== "cancelled");

// Approve / Send in bulk need the approve permission (the server checks it too).
const BULK_STATUSES: Array<{ key: string; label: string; icon?: typeof CheckCheck; className?: string; needsApprove?: boolean }> = [
  { key: "approved", label: "Approved", needsApprove: true },
  { key: "sent", label: "Sent", needsApprove: true },
  { key: "accepted", label: "Accepted" },
  { key: "invoiced", label: "Invoiced", className: "text-status-warning" },
  { key: "partially_paid", label: "Partially Paid", className: "text-status-warning" },
  { key: "paid", label: "Paid", icon: CheckCheck, className: "text-status-success" },
  { key: "cancelled", label: "Cancelled", icon: Ban, className: "text-destructive" },
];

type POType = "all" | "main" | "site";

function formatCurrency(cents: number): string {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 2,
  }).format(cents / 100);
}

export default function PurchaseOrders({ embedded }: { embedded?: boolean } = {}) {
  const [, setLocation] = useLocation();
  const params = useParams<{ projectId?: string }>();
  const projectIdFromUrl = params.projectId;
  const isProjectContext = !!projectIdFromUrl;
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedType, setSelectedType] = useState<POType>("all");
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>(DEFAULT_STATUSES);
  const statusFilterIsDefault =
    selectedStatuses.length === DEFAULT_STATUSES.length && DEFAULT_STATUSES.every((k) => selectedStatuses.includes(k));
  const toggleStatus = (key: string) =>
    setSelectedStatuses((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));
  const canApprove = usePermission("financial.purchase_orders", "approve");
  const [selectedSupplier, setSelectedSupplier] = useState<{ key: string; name: string; contactId?: string; userId?: string } | null>(null);
  const [supplierFilterSearch, setSupplierFilterSearch] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [isProjectDialogOpen, setIsProjectDialogOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ title: string; description?: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);
  const [newPOProjectId, setNewPOProjectId] = useState<string>("");
  const [isSitePODialogOpen, setIsSitePODialogOpen] = useState(false);
  const [confirmedSitePO, setConfirmedSitePO] = useState<{ poNumber: string; id: string } | null>(null);
  const [sitePOSupplierId, setSitePOSupplierId] = useState<string>("");
  const [sitePOSupplierName, setSitePOSupplierName] = useState<string>("");
  const [sitePOCostCodeId, setSitePOCostCodeId] = useState<string>("");
  const [sitePOAmount, setSitePOAmount] = useState<string>("");
  const [sitePODescription, setSitePODescription] = useState<string>("");

  useEffect(() => {
    if (projectIdFromUrl) {
      setSelectedProjectId(projectIdFromUrl);
    }
  }, [projectIdFromUrl]);

  const { data: projectCostCodes = [] } = useQuery<CostCode[]>({
    queryKey: ["/api/projects", projectIdFromUrl, "cost-codes"],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectIdFromUrl}/cost-codes`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: !!projectIdFromUrl,
  });

  const createPoMutation = useMutation({
    mutationFn: async (data: { projectId: string; type: string; gstMode: string }) => {
      return apiRequest("/api/purchase-orders", "POST", data);
    },
    onSuccess: (newPO: PurchaseOrder) => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchase-orders"] });
      setIsProjectDialogOpen(false);
      setNewPOProjectId("");
      const basePath = `/projects/${newPO.projectId}/purchase-orders/${newPO.id}`;
      setLocation(basePath);
    },
    onError: (error: Error) => {
      toast({
        title: "Error creating purchase order",
        description: error.message || "Failed to create purchase order",
        variant: "destructive",
      });
    },
  });

  const queryParams: Record<string, string> = {};
  if (selectedProjectId) {
    queryParams.projectId = selectedProjectId;
  }

  const { data: purchaseOrders = [], isLoading } = useQuery<PurchaseOrder[]>({
    queryKey: ["/api/purchase-orders", queryParams],
    queryFn: async () => {
      const p = new URLSearchParams(queryParams);
      const queryString = p.toString();
      const url = queryString ? `/api/purchase-orders?${queryString}` : "/api/purchase-orders";
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) {
        throw new Error(`${response.status}: ${response.statusText}`);
      }
      return response.json();
    },
  });

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  const { data: contacts = [] } = useQuery<Contact[]>({
    queryKey: ["/api/contacts"],
  });

  const suppliers = useMemo(() => {
    return contacts.filter(c => c.contactType === "supplier" || c.contactType === "trade");
  }, [contacts]);

  // Team-member subcontractors that can also act as PO suppliers (avoids duplicate Xero contacts).
  const { data: assignableUsers = [] } = useQuery<Array<{
    id: string;
    displayName?: string;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    isSubcontractor?: boolean;
  }>>({
    queryKey: ["/api/users/assignable"],
  });

  const projectsMap = useMemo(() => {
    return new Map(projects.map(p => [p.id, p]));
  }, [projects]);

  const currentProject = useMemo(() => {
    return projectIdFromUrl ? projectsMap.get(projectIdFromUrl) : null;
  }, [projectIdFromUrl, projectsMap]);

  const suppliersMap = useMemo(() => {
    return new Map(suppliers.map(s => [s.id, s]));
  }, [suppliers]);

  const supplierUsersMap = useMemo(() => {
    const m = new Map<string, string>();
    assignableUsers.forEach((u) => {
      if (!u.isSubcontractor) return;
      const name =
        u.displayName ||
        `${u.firstName || ""} ${u.lastName || ""}`.trim() ||
        u.email ||
        "Team member";
      m.set(u.id, name);
    });
    return m;
  }, [assignableUsers]);

  // Combined + de-duplicated list for the filter popover.
  // Includes supplier/trade contacts AND subcontractor team users. When the same
  // person exists in both sources we merge into one entry that carries BOTH the
  // contactId and the userId, so selecting it still matches POs regardless of
  // whether the PO links via supplierId or supplierUserId.
  const supplierFilterOptions = useMemo(() => {
    const merged = new Map<string, { key: string; name: string; contactId?: string; userId?: string }>();
    const upsert = (name: string, ids: { contactId?: string; userId?: string }) => {
      const key = name.trim().toLowerCase();
      if (!key) return;
      const existing = merged.get(key);
      if (existing) {
        if (ids.contactId && !existing.contactId) existing.contactId = ids.contactId;
        if (ids.userId && !existing.userId) existing.userId = ids.userId;
      } else {
        merged.set(key, { key, name, ...ids });
      }
    };
    suppliers.forEach((c) => upsert(c.name, { contactId: c.id }));
    assignableUsers.forEach((u) => {
      if (!u.isSubcontractor) return;
      const name =
        u.displayName ||
        `${u.firstName || ""} ${u.lastName || ""}`.trim() ||
        u.email ||
        "Team member";
      upsert(name, { userId: u.id });
    });
    return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [suppliers, assignableUsers]);

  // Resolve the display name of a PO's supplier whether it points at a contact or a user.
  const supplierNameForPO = (po: PurchaseOrder): string => {
    const anyPo = po as any;
    if (anyPo.supplierId) return suppliersMap.get(anyPo.supplierId)?.name || "";
    if (anyPo.supplierUserId) return supplierUsersMap.get(anyPo.supplierUserId) || "";
    if (anyPo.supplierName) return anyPo.supplierName as string;
    return "";
  };

  const baseFilteredPOs = useMemo(() => {
    return purchaseOrders.filter((po) => {
      if (selectedSupplier) {
        const anyPo = po as any;
        const matchesContact =
          !!selectedSupplier.contactId && anyPo.supplierId === selectedSupplier.contactId;
        const matchesUser =
          !!selectedSupplier.userId && anyPo.supplierUserId === selectedSupplier.userId;
        if (!matchesContact && !matchesUser) {
          return false;
        }
      }
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        const project = po.projectId ? projectsMap.get(po.projectId) : null;
        const supplierName = supplierNameForPO(po);
        return (
          po.poNumber?.toLowerCase().includes(term) ||
          po.title?.toLowerCase().includes(term) ||
          po.description?.toLowerCase().includes(term) ||
          project?.name?.toLowerCase().includes(term) ||
          supplierName.toLowerCase().includes(term)
        );
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchaseOrders, selectedSupplier, searchTerm, projectsMap, suppliersMap, supplierUsersMap]);

  const filteredByType = useMemo(() => {
    if (selectedType === "all") return baseFilteredPOs;
    return baseFilteredPOs.filter(po => po.poType === selectedType);
  }, [baseFilteredPOs, selectedType]);

  const filteredPOs = useMemo(() => {
    // pending_approval is the pre-May-2026 draft: filter it with Draft.
    return filteredByType.filter(po => selectedStatuses.includes(isDraftPOStatus(po.status) ? "draft" : po.status));
  }, [filteredByType, selectedStatuses]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: filteredByType.length };
    STATUS_OPTIONS.forEach(s => {
      counts[s.key] = filteredByType.filter(po => (isDraftPOStatus(po.status) ? "draft" : po.status) === s.key).length;
    });
    return counts;
  }, [filteredByType]);

  const typeCounts = useMemo(() => {
    const typeFiltered = baseFilteredPOs.filter(po =>
      selectedStatuses.includes(isDraftPOStatus(po.status) ? "draft" : po.status)
    );
    return {
      all: typeFiltered.length,
      main: typeFiltered.filter(po => po.poType === "main").length,
      site: typeFiltered.filter(po => po.poType === "site").length,
    };
  }, [baseFilteredPOs, selectedStatuses]);

  const totals = useMemo(() => {
    return {
      total: filteredPOs.reduce((sum, po) => sum + (po.total || 0), 0),
      sent: filteredPOs.filter(po => po.status === "sent").reduce((sum, po) => sum + (po.total || 0), 0),
      paid: filteredPOs.filter(po => po.status === "paid").reduce((sum, po) => sum + (po.total || 0), 0),
    };
  }, [filteredPOs]);

  const bulkStatusMutation = useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: string }) =>
      apiRequest("/api/purchase-orders/bulk-status", "POST", { ids, status }),
    onSuccess: (result: { updated: number; skipped: number }, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchase-orders"] });
      const label = PO_STATUS_LABELS[vars.status] ?? vars.status;
      toast({
        title: `${result.updated} purchase order${result.updated !== 1 ? "s" : ""} updated to ${label}`,
        description: result.skipped > 0
          ? `${result.skipped} left as ${result.skipped !== 1 ? "they were" : "it was"}: already ${label}, further along, paid or cancelled.`
          : undefined,
      });
    },
    onError: (err: Error) => toast({
      title: "Failed to update purchase orders",
      description: err.message,
      variant: "destructive",
    }),
  });

  const duplicatePoMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/purchase-orders/${id}/duplicate`, "POST"),
    onSuccess: (newPo: PurchaseOrder) => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchase-orders"] });
      toast({ title: "Purchase order duplicated", description: newPo.poNumber || undefined });
    },
    onError: (err: Error) => toast({
      title: "Failed to duplicate purchase order",
      description: err.message,
      variant: "destructive",
    }),
  });

  const deletePoMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/purchase-orders/${id}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchase-orders"] });
      toast({ title: "Purchase order deleted" });
    },
    // A paid/partially-paid PO is refused with 409 and an explanatory
    // `message`; throwIfResNotOk keeps only the short label, so read the
    // detail off the payload.
    onError: (err: any) => toast({
      title: err?.payload?.error || "Failed to delete purchase order",
      description: err?.payload?.message || err.message,
      variant: "destructive",
    }),
  });

  const handleDuplicatePO = (id: string) => {
    duplicatePoMutation.mutate(id);
  };

  const handleDeletePO = (po: PurchaseOrder) => {
    const label = po.poNumber || po.title || "this purchase order";
    setConfirmAction({
      title: `Delete ${label}?`,
      description: "This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
      run: () => deletePoMutation.mutate(po.id),
    });
  };

  const createSitePOMutation = useMutation({
    mutationFn: async (data: {
      projectId: string;
      supplierId?: string;
      supplierName?: string;
      costCodeId: string;
      total: number;
      description: string;
      poType: string;
      status: string;
      requiresApproval: boolean;
    }) => {
      return apiRequest("/api/purchase-orders", "POST", data);
    },
    onSuccess: (newPO: PurchaseOrder) => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchase-orders"] });
      setIsSitePODialogOpen(false);
      resetSitePOForm();
      setConfirmedSitePO({ poNumber: newPO.poNumber || '', id: newPO.id });
    },
    onError: (error: Error) => {
      toast({
        title: "Error creating site PO",
        description: error.message || "Failed to create site purchase order",
        variant: "destructive",
      });
    },
  });

  function resetSitePOForm() {
    setSitePOSupplierId("");
    setSitePOSupplierName("");
    setSitePOCostCodeId("");
    setSitePOAmount("");
    setSitePODescription("");
  }

  function handleCreateSitePO() {
    if (!projectIdFromUrl) return;
    if (!sitePOCostCodeId) {
      toast({ title: "Cost code required", description: "Please select a cost code", variant: "destructive" });
      return;
    }
    const amountInDollars = parseFloat(sitePOAmount);
    if (!sitePOAmount || isNaN(amountInDollars) || amountInDollars < 0) {
      toast({ title: "Valid amount required", description: "Please enter the amount inc. GST", variant: "destructive" });
      return;
    }
    if (!sitePODescription.trim()) {
      toast({ title: "Description required", description: "Please describe what is being purchased", variant: "destructive" });
      return;
    }
    createSitePOMutation.mutate({
      projectId: projectIdFromUrl,
      supplierId: sitePOSupplierId || undefined,
      supplierName: !sitePOSupplierId ? sitePOSupplierName || undefined : undefined,
      costCodeId: sitePOCostCodeId,
      total: Math.round(amountInDollars * 100),
      description: sitePODescription.trim(),
      poType: 'site',
      status: 'draft',
      requiresApproval: false,
    });
  }

  const handleNewPO = () => {
    if (isProjectContext && projectIdFromUrl) {
      createPoMutation.mutate({
        projectId: projectIdFromUrl,
        type: "main",
        gstMode: "exclusive",
      });
    } else {
      setNewPOProjectId(projects.length > 0 ? projects[0].id : "");
      setIsProjectDialogOpen(true);
    }
  };

  const handleCreatePOWithProject = () => {
    if (!newPOProjectId) {
      toast({
        title: "Project required",
        description: "Please select a project for this purchase order",
        variant: "destructive",
      });
      return;
    }
    createPoMutation.mutate({
      projectId: newPOProjectId,
      type: "main",
      gstMode: "exclusive",
    });
  };

  const handleRowClick = (poId: string) => {
    const basePath = isProjectContext
      ? `/projects/${projectIdFromUrl}/purchase-orders/${poId}`
      : `/purchase-orders/${poId}`;
    setLocation(basePath);
  };

  // ── Table column defs ───────────────────────────────────────────────
  const poColumns = useMemo<ColumnDef<PurchaseOrder, unknown>[]>(() => {
    const cols: (ColumnDef<PurchaseOrder, unknown> & { meta?: DataTableColumnMeta })[] = [
      {
        id: "poNumber",
        header: "PO Number",
        accessorFn: (po) => po.poNumber || "",
        cell: ({ row }) => (
          <span className="font-medium text-primary truncate" data-testid={`cell-po-number-${row.original.id}`}>
            {row.original.poNumber}
          </span>
        ),
        size: 140,
        meta: { defaultWidth: 120, headerLabel: "PO Number" },
      },
      {
        id: "name",
        header: "Name",
        accessorFn: (po) => po.title || "",
        cell: ({ row }) => (
          <span className="font-medium truncate" data-testid={`cell-name-${row.original.id}`}>
            {row.original.title || (row.original.poType === "site" && row.original.description
              ? <span className="font-normal">{row.original.description}</span>
              : <span className="text-muted-foreground italic font-normal">Untitled</span>)}
          </span>
        ),
        size: 180,
        meta: { defaultWidth: 240, flex: true, headerLabel: "Name" },
      },
      {
        id: "type",
        header: "Type",
        accessorFn: (po) => po.poType || "",
        cell: ({ row }) => (
          <Badge
            variant="outline"
            className={`text-data uppercase font-medium ${
              row.original.poType === "site"
                ? "bg-amber-light border-amber/30 text-amber"
                : "bg-status-info-bg border-status-info/30 text-status-info"
            }`}
          >
            {row.original.poType === "site" ? "Site" : "Std"}
          </Badge>
        ),
        size: 90,
        meta: { defaultWidth: 90, headerLabel: "Type" },
      },
      {
        id: "project",
        header: "Project",
        accessorFn: (po) => (po.projectId ? projectsMap.get(po.projectId)?.name || "" : ""),
        cell: ({ row }) => {
          const project = row.original.projectId ? projectsMap.get(row.original.projectId) : null;
          return (
            <span className="truncate" data-testid={`cell-project-${row.original.id}`}>
              {project?.name || <Dash />}
            </span>
          );
        },
        size: 160,
        meta: { defaultWidth: 160, headerLabel: "Project" },
      },
      {
        id: "supplier",
        header: "Supplier",
        accessorFn: (po) => supplierNameForPO(po),
        cell: ({ row }) => {
          const name = supplierNameForPO(row.original);
          return (
            <span className="truncate" data-testid={`cell-supplier-${row.original.id}`}>
              {name || <Dash />}
            </span>
          );
        },
        size: 160,
        meta: { defaultWidth: 160, headerLabel: "Supplier" },
      },
      {
        id: "date",
        header: "Date",
        accessorFn: (po) => (po.poDate ? new Date(po.poDate).getTime() : 0),
        cell: ({ row }) => (
          <span className="text-muted-foreground" data-testid={`cell-date-${row.original.id}`}>
            {row.original.poDate ? format(new Date(row.original.poDate), "dd MMM yyyy") : <Dash />}
          </span>
        ),
        size: 100,
        meta: { defaultWidth: 100, headerLabel: "Date" },
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (po) => po.status,
        cell: ({ row }) => (
          <POStatusPill
            status={row.original.status}
            data-testid={`badge-status-${row.original.id}`}
          />
        ),
        size: 110,
        meta: { defaultWidth: 110, headerLabel: "Status" },
      },
      {
        id: "delivery",
        header: "Delivery",
        accessorFn: (po) => (po as any).deliveryStatus ?? "none",
        cell: ({ row }) => {
          const s = (row.original as any).deliveryStatus ?? "none";
          if (s === "none" && (row.original.status === "draft" || row.original.status === "cancelled")) {
            return <Dash />;
          }
          return <DeliveryStatusChip status={s} />;
        },
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Delivery" },
      },
      {
        id: "amount",
        header: "Amount",
        accessorFn: (po) => po.total || 0,
        cell: ({ row }) => (
          <span
            className={cn(
              "font-semibold tabular-nums",
              row.original.status === "cancelled" && "line-through font-normal text-muted-foreground",
            )}
            title={row.original.status === "cancelled" ? "Cancelled — not counted anywhere" : undefined}
            data-testid={`cell-amount-${row.original.id}`}
          >
            {formatCurrency(row.original.total || 0)}
          </span>
        ),
        size: 110,
        meta: { defaultWidth: 110, align: "right", headerLabel: "Amount" },
      },
      {
        id: "xero",
        header: "Xero",
        accessorFn: (po) => ((po as any).xeroPurchaseOrderId ? 1 : 0),
        cell: ({ row }) => {
          const xeroId = (row.original as any).xeroPurchaseOrderId as string | null;
          const xeroNum = (row.original as any).xeroPurchaseOrderNumber as string | null;
          const xeroStatus = (row.original as any).xeroStatus as string | null;
          if (!xeroId) {
            return <Dash />;
          }
          const statusLabel = xeroStatus
            ? xeroStatus.charAt(0) + xeroStatus.slice(1).toLowerCase()
            : null;
          return (
            <span
              className="inline-flex items-center gap-1 min-w-0"
              title={
                xeroNum
                  ? `Xero PO ${xeroNum}${xeroStatus ? ` — ${xeroStatus}` : ""}`
                  : "Linked to Xero"
              }
              data-testid={`cell-xero-${row.original.id}`}
            >
              <SiXero className="w-3 h-3 text-[#13B5EA] flex-shrink-0" />
              <span className="truncate text-muted-foreground">
                {xeroNum || "Linked"}
                {statusLabel ? ` · ${statusLabel}` : ""}
              </span>
            </span>
          );
        },
        size: 140,
        meta: { defaultWidth: 140, headerLabel: "Xero" },
      },
    ];
    return cols;
  }, [projectsMap, suppliersMap, supplierUsersMap]);

  const isMobile = useIsMobile();
  const tableColumns = useMemo(
    () => fromColumnDefs(poColumns).map((c) =>
      c.id === "status" ? { ...c, groupedBy: "status" }
        : c.id === "project" ? { ...c, groupedBy: "project" }
        : c.id === "supplier" ? { ...c, groupedBy: "supplier" }
        : c.id === "type" ? { ...c, groupedBy: "type" } : c),
    [poColumns],
  );
  const groups = useMemo<MoradaGroupOption<PurchaseOrder>[]>(() => {
    const g: MoradaGroupOption<PurchaseOrder>[] = [
      {
        id: "status", label: "Status", icon: CircleDot, key: (po) => po.status,
        groupLabel: (k) => PO_STATUS_LABELS[k] ?? k, allKeys: () => STATUS_OPTIONS.slice(1).map((o) => o.key),
      },
      {
        id: "type", label: "Type", icon: ClipboardList, key: (po) => (po.poType === "site" ? "site" : "main"),
        groupLabel: (k) => (k === "site" ? "Site purchase orders" : "Standard purchase orders"), allKeys: () => ["site", "main"],
      },
      { id: "supplier", label: "Supplier", icon: Truck, key: (po) => supplierNameForPO(po) || "", groupLabel: (k) => k || "No supplier" },
    ];
    if (!isProjectContext) {
      g.push({
        id: "project", label: "Project", icon: FolderOpen, key: (po) => po.projectId || "",
        groupLabel: (k) => (k ? projectsMap.get(k)?.name ?? "Unknown project" : "No project"),
      });
    }
    return g;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isProjectContext, projectsMap, suppliersMap, supplierUsersMap]);
  const sorts = useMemo<MoradaSortOption<PurchaseOrder>[]>(() => [
    {
      id: "newest", label: "Newest first", icon: Clock, descending: true, columnId: "date",
      compare: (a, b) => new Date(b.poDate ?? b.createdAt ?? 0).getTime() - new Date(a.poDate ?? a.createdAt ?? 0).getTime(),
    },
    {
      id: "number", label: "PO number", icon: Hash, columnId: "poNumber",
      compare: (a, b) => (a.poNumber || "").localeCompare(b.poNumber || "", undefined, { numeric: true }),
    },
    { id: "amount", label: "Biggest first", icon: DollarSign, descending: true, columnId: "amount", compare: (a, b) => (b.total || 0) - (a.total || 0) },
  ], []);
  const state = useMoradaTableState({
    storageKey: "purchase-orders",
    viewKey: "all",
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "newest",
    legacyScope: "purchase-orders",
    legacyConfigKey: "purchase-orders-column-config-v1",
  });
  // Bulk status is for standard POs only, as before: a site PO moves on its own.
  const bulkTo = (status: string) => (rows: PurchaseOrder[]) => {
    const ids = rows.filter((po) => po.poType !== "site").map((po) => po.id);
    if (ids.length === 0) {
      toast({ title: "Site POs aren't changed in bulk", description: "Open the site PO to change its status." });
      return;
    }
    bulkStatusMutation.mutate({ ids, status });
  };
  const bulkActions: MoradaBulkAction<PurchaseOrder>[] = BULK_STATUSES.filter((b) => !b.needsApprove || canApprove).map((b) => ({
    id: b.key,
    label: b.label,
    icon: b.icon,
    destructive: b.key === "cancelled",
    run: bulkTo(b.key),
  }));

  const draftCount = statusCounts.draft ?? 0;
  const statusFilter = (
    <Popover>
      <PopoverTrigger asChild>
        <ToolbarButton
          icon={CircleDot}
          label={isMobile ? undefined : "Status"}
          bordered={isMobile}
          active={!statusFilterIsDefault}
          badge={!statusFilterIsDefault ? selectedStatuses.length : undefined}
          aria-label="Filter by status"
          data-testid="button-status-filter"
        />
      </PopoverTrigger>
      <PopoverContent className="w-56 p-2" align="start">
        <div className="px-1 pb-1 text-xs font-medium text-muted-foreground">Status</div>
        {STATUS_OPTIONS.map((o) => (
          <label
            key={o.key}
            className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs hover:bg-muted"
            data-testid={`status-filter-${o.key}`}
          >
            <Checkbox checked={selectedStatuses.includes(o.key)} onCheckedChange={() => toggleStatus(o.key)} />
            <POStatusPill status={o.key} />
            <span className="ml-auto tabular-nums text-muted-foreground">{statusCounts[o.key] ?? 0}</span>
          </label>
        ))}
        <div className="mt-1 flex justify-between border-t px-1 pt-1.5 text-[11px]">
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setSelectedStatuses(DEFAULT_STATUSES)}>
            Everything but Cancelled
          </button>
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setSelectedStatuses([...PO_STATUSES])}>
            All
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
  // "3 drafts not yet approved" — a quiet link that filters to them.
  const draftsLink = draftCount > 0 && !(selectedStatuses.length === 1 && selectedStatuses[0] === "draft") ? (
    <button
      type="button"
      className="whitespace-nowrap text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      onClick={() => setSelectedStatuses(["draft"])}
      data-testid="link-drafts-not-approved"
    >
      {draftCount} draft{draftCount === 1 ? "" : "s"} not yet approved
    </button>
  ) : null;
  const filtersActive = !!selectedSupplier;

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-purchase-orders">
      {!embedded && (
        <MoradaPageHeader
          crumbs={[isProjectContext && currentProject
            ? { label: currentProject.name, href: `/projects/${projectIdFromUrl}` }
            : { label: "All projects" }]}
          title="Purchase orders"
          count={purchaseOrders.length}
          subtitle="Orders to suppliers and trades, matched to their bills."
        />
      )}
      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder="Search purchase orders"
        testIdPrefix="purchase-orders"
        left={<div className="flex items-center gap-3">{statusFilter}{draftsLink}</div>}
        filters={
          <Popover>
            <PopoverTrigger asChild>
              <ToolbarButton
                icon={Filter}
                label={isMobile ? undefined : selectedSupplier ? selectedSupplier.name : "Supplier"}
                bordered={isMobile}
                active={filtersActive}
                badge={filtersActive ? 1 : undefined}
                aria-label="Filter by supplier"
                data-testid="button-filter"
              />
            </PopoverTrigger>
            <PopoverContent className="w-64 p-3" align="end">
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">Supplier or Trade</div>
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
                  <Input
                    type="text"
                    placeholder="Search..."
                    value={supplierFilterSearch}
                    onChange={(e) => setSupplierFilterSearch(e.target.value)}
                    className="h-7 pl-7 text-xs"
                    data-testid="input-supplier-filter-search"
                  />
                </div>
                <div className="space-y-1 max-h-64 overflow-y-auto">
                  <button
                    onClick={() => setSelectedSupplier(null)}
                    className={`w-full text-left px-2 py-1.5 text-sm rounded hover:bg-muted transition-colors ${
                      !selectedSupplier ? "bg-primary/10 text-primary font-medium" : ""
                    }`}
                    data-testid="filter-supplier-all"
                  >
                    All
                  </button>
                  {(() => {
                    const term = supplierFilterSearch.trim().toLowerCase();
                    const matches = supplierFilterOptions.filter((o) => o.name.toLowerCase().includes(term));
                    if (matches.length === 0) {
                      return <div className="px-2 py-3 text-xs text-muted-foreground text-center">No matches</div>;
                    }
                    return matches.map((opt) => {
                      const isActive = selectedSupplier?.key === opt.key;
                      return (
                        <button
                          key={opt.key}
                          onClick={() => setSelectedSupplier(opt)}
                          className={`w-full text-left px-2 py-1.5 text-sm rounded hover:bg-muted transition-colors truncate ${
                            isActive ? "bg-primary/10 text-primary font-medium" : ""
                          }`}
                          data-testid={`filter-supplier-${opt.key}`}
                        >
                          {opt.name}
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>
            </PopoverContent>
          </Popover>
        }
        actions={
          <>
            {isProjectContext && (
              <ToolbarButton
                icon={createSitePOMutation.isPending ? Loader2 : ClipboardList}
                label={createSitePOMutation.isPending ? "Creating…" : "Site PO"}
                bordered
                disabled={createSitePOMutation.isPending}
                onClick={() => setIsSitePODialogOpen(true)}
                data-testid="button-new-site-po"
              />
            )}
            <ToolbarPrimaryButton
              icon={createPoMutation.isPending ? Loader2 : Plus}
              onClick={handleNewPO}
              disabled={createPoMutation.isPending}
              data-testid="button-new-po"
            >
              {createPoMutation.isPending ? "Creating…" : "New PO"}
            </ToolbarPrimaryButton>
          </>
        }
      />

      {/* Totals for what's showing. Inc GST, as the amounts are. */}
      {filteredPOs.length > 0 && (
        <div className={`flex items-center justify-end gap-x-5 gap-y-1 flex-wrap pt-3 text-xs text-muted-foreground flex-shrink-0 ${isMobile ? "px-4" : "px-8"}`}>
          <span data-testid="text-total-value">Total <span className="font-semibold text-foreground tabular-nums">{formatCurrency(totals.total)}</span></span>
          <span data-testid="text-sent-value">Sent <span className="font-semibold text-foreground tabular-nums">{formatCurrency(totals.sent)}</span></span>
          <span data-testid="text-paid-value">Paid <span className="font-semibold text-foreground tabular-nums">{formatCurrency(totals.paid)}</span></span>
        </div>
      )}

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
        <MoradaDataTable
          rows={filteredPOs}
          rowKey={(po) => po.id}
          columns={tableColumns}
          state={state}
          groups={groups}
          sorts={sorts}
          testId="purchase-orders-table"
          onRowClick={(po) => handleRowClick(po.id)}
          hoverActions={(po) => (
            <button type="button" className={HOVER_PILL} onClick={() => handleRowClick(po.id)} data-testid={`button-open-po-${po.id}`}>
              <ExternalLink className="h-3 w-3" />Open
            </button>
          )}
          rowMenu={(po) => (
            <>
              <DropdownMenuItem onClick={() => handleRowClick(po.id)} data-testid={`menu-open-${po.id}`}>
                <ExternalLink className="w-3.5 h-3.5 mr-2" />Open
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => handleDuplicatePO(po.id)}
                disabled={duplicatePoMutation.isPending}
                data-testid={`menu-duplicate-${po.id}`}
              >
                <Copy className="w-3.5 h-3.5 mr-2" />Duplicate
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => handleDeletePO(po)}
                disabled={deletePoMutation.isPending}
                className="text-destructive focus:text-destructive"
                data-testid={`menu-delete-${po.id}`}
              >
                <Trash2 className="w-3.5 h-3.5 mr-2" />Delete
              </DropdownMenuItem>
            </>
          )}
          bulkActions={bulkActions}
          onAdd={handleNewPO}
          addLabel="New PO"
          mobileCard={{
            icon: (po) => po.poType === "site"
              ? <ClipboardList className="h-4 w-4 text-amber" />
              : <ShoppingCart className="h-4 w-4 text-muted-foreground" />,
            title: (po) => <span>{po.poNumber} · {po.title || po.description || "Untitled"}</span>,
            meta: (po) => (
              <span className="flex items-center gap-1.5 min-w-0">
                <POStatusPill status={po.status} />
                <span className={cn("tabular-nums", po.status === "cancelled" && "line-through")}>{formatCurrency(po.total || 0)}</span>
                {supplierNameForPO(po) && <span className="truncate text-muted-foreground">· {supplierNameForPO(po)}</span>}
              </span>
            ),
          }}
          emptyState={isLoading ? "Loading purchase orders…" : searchTerm || !statusFilterIsDefault || selectedSupplier ? "No purchase orders match your filters." : (
            <EmptyState
              variant="inline"
              icon={ShoppingCart}
              title="No Purchase Orders"
              description="Create your first purchase order to start tracking orders to suppliers."
              action={{
                label: createPoMutation.isPending ? "Creating..." : "New Purchase Order",
                onClick: handleNewPO,
                icon: Plus,
                loading: createPoMutation.isPending,
                "data-testid": "button-empty-new-po",
              }}
              className="py-10"
            />
          )}
        />
      </div>

      {/* Site PO Creation Dialog */}
      <Dialog open={isSitePODialogOpen} onOpenChange={(open) => { setIsSitePODialogOpen(open); if (!open) resetSitePOForm(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New Site Purchase Order</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="spo-supplier">Supplier</Label>
              <Select value={sitePOSupplierId} onValueChange={(v) => { setSitePOSupplierId(v === "__manual__" ? "" : v); if (v !== "__manual__") setSitePOSupplierName(""); }}>
                <SelectTrigger id="spo-supplier" data-testid="select-spo-supplier">
                  <SelectValue placeholder="Select supplier (optional)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__manual__">Enter name manually</SelectItem>
                  {suppliers.map(s => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!sitePOSupplierId && (
                <Input
                  placeholder="Supplier name"
                  value={sitePOSupplierName}
                  onChange={e => setSitePOSupplierName(e.target.value)}
                  className="text-sm"
                  data-testid="input-spo-supplier-name"
                />
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="spo-costcode">Cost Code <span className="text-destructive">*</span></Label>
              <Select value={sitePOCostCodeId} onValueChange={setSitePOCostCodeId}>
                <SelectTrigger id="spo-costcode" data-testid="select-spo-costcode">
                  <SelectValue placeholder="Select cost code" />
                </SelectTrigger>
                <SelectContent>
                  {projectCostCodes.map(cc => (
                    <SelectItem key={cc.id} value={cc.id}>{cc.code ? `${cc.code} — ${cc.title}` : cc.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="spo-amount">Amount (inc. GST) <span className="text-destructive">*</span></Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">$</span>
                <Input
                  id="spo-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={sitePOAmount}
                  onChange={e => setSitePOAmount(e.target.value)}
                  className="pl-7 text-sm"
                  data-testid="input-spo-amount"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="spo-description">Description <span className="text-destructive">*</span></Label>
              <Textarea
                id="spo-description"
                placeholder="What is being purchased and why? e.g. 'Timber for frame repairs — approved by PM'"
                value={sitePODescription}
                onChange={e => setSitePODescription(e.target.value)}
                rows={3}
                className="text-sm resize-none"
                data-testid="textarea-spo-description"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setIsSitePODialogOpen(false); resetSitePOForm(); }} disabled={createSitePOMutation.isPending}>
              Cancel
            </Button>
            <Button
              onClick={handleCreateSitePO}
              disabled={createSitePOMutation.isPending || !sitePOCostCodeId || !sitePOAmount || !sitePODescription.trim()}
              className="bg-amber hover:bg-amber/90 text-white"
              data-testid="button-submit-site-po"
            >
              {createSitePOMutation.isPending ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating...</>
              ) : (
                "Create Site PO"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Site PO Confirmation Dialog */}
      <Dialog open={!!confirmedSitePO} onOpenChange={(open) => { if (!open) setConfirmedSitePO(null); }}>
        <DialogContent className="sm:max-w-sm text-center">
          <div className="flex flex-col items-center gap-4 py-4">
            <div className="w-14 h-14 rounded-full bg-status-success-bg flex items-center justify-center">
              <Check className="w-7 h-7 text-status-success" />
            </div>
            <div>
              <h2 className="text-lg font-semibold mb-1">Site PO Created</h2>
              <p className="text-sm text-muted-foreground">PO number generated successfully</p>
            </div>
            <div className="bg-muted rounded-md px-6 py-4 w-full text-center">
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">PO Number</div>
              <div className="text-3xl font-bold font-mono tracking-widest text-primary">{confirmedSitePO?.poNumber}</div>
            </div>
            <p className="text-sm text-muted-foreground text-center max-w-xs">
              Give this number to the supplier to include on their invoice.
            </p>
          </div>
          <DialogFooter className="sm:justify-center gap-2">
            <Button variant="outline" onClick={() => setConfirmedSitePO(null)}>Close</Button>
            <Button
              onClick={() => {
                if (confirmedSitePO) handleRowClick(confirmedSitePO.id);
                setConfirmedSitePO(null);
              }}
              className="bg-primary"
            >
              View Site PO
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Project Selection Dialog */}
      <Dialog open={isProjectDialogOpen} onOpenChange={setIsProjectDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Purchase Order</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="project">Select Project</Label>
              <Select value={newPOProjectId} onValueChange={setNewPOProjectId}>
                <SelectTrigger id="project" data-testid="select-project">
                  <SelectValue placeholder="Choose a project" />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsProjectDialogOpen(false)}
              disabled={createPoMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreatePOWithProject}
              disabled={!newPOProjectId || createPoMutation.isPending}
              className="bg-primary hover:bg-primary/90"
              data-testid="button-create-po"
            >
              {createPoMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Creating...
                </>
              ) : (
                "Create Purchase Order"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => {
          if (!o) setConfirmAction(null);
        }}
        title={confirmAction?.title ?? ""}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel ?? "Confirm"}
        destructive={confirmAction?.destructive}
        onConfirm={() => {
          confirmAction?.run();
          setConfirmAction(null);
        }}
      />
    </div>
  );
}
