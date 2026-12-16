import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/morada-data-table";
import {
  MoradaDataTable,
  MoradaPageHeader,
  MoradaTableToolbar,
  ToolbarButton,
  ToolbarPrimaryButton,
  Dash,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaBulkAction,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { usePageTitle } from "@/hooks/usePageTitle";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Plus,
  Upload,
  Pencil,
  Archive,
  GitMerge,
  Clock,
  Ban,
  FolderInput,
  FolderTree,
  HardHat,
  Truck,
  ArrowDown01,
  ArrowDownAZ,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import type { CostCategory, CostCode } from "@shared/schema";
import EntityFormDialog from "@/components/EntityFormDialog";
import ImportCostCodesDialog from "@/components/ImportCostCodesDialog";
import MergeEntityDialog from "@/components/MergeEntityDialog";
import { DeleteCostCodeDialog } from "@/components/DeleteCostCodeDialog";
import BulkXeroMappingDialog from "@/components/BulkXeroMappingDialog";
import { EmptyState } from "@/components/EmptyState";

const TABLE_STORAGE_KEY = "cost-codes";
const LEGACY_STORAGE_KEY = "cost-codes-column-config-v1";

// Uncategorized has no row of its own, so it needs a stable stand-in group key.
const UNCATEGORIZED_KEY = "__uncategorized__";

// Codes read as numbers ("100", "119"); anything non-numeric falls back to
// lexical so a mixed list still lands somewhere predictable.
const byCode = <T extends { code: string }>(a: T, b: T) => {
  const aNum = parseFloat(a.code);
  const bNum = parseFloat(b.code);
  if (!isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
  return a.code.localeCompare(b.code);
};

type CostCodeRow = CostCode & { xeroTrackingOptionName?: string };

export default function CostCodes() {
  const { toast } = useToast();
  const pageTitle = usePageTitle({ pageName: "Cost Codes" });
  const [searchTerm, setSearchTerm] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [isAddCategoryOpen, setIsAddCategoryOpen] = useState(false);
  const [isAddCostCodeOpen, setIsAddCostCodeOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isMergeOpen, setIsMergeOpen] = useState(false);
  const [selectedCodeForMerge, setSelectedCodeForMerge] = useState<CostCode | null>(null);
  const [isEditCategoryOpen, setIsEditCategoryOpen] = useState(false);
  const [selectedCategoryForEdit, setSelectedCategoryForEdit] = useState<CostCategory | null>(null);
  const [isMergeCategoryOpen, setIsMergeCategoryOpen] = useState(false);
  const [selectedCategoryForMerge, setSelectedCategoryForMerge] = useState<CostCategory | null>(null);
  const [isEditCostCodeOpen, setIsEditCostCodeOpen] = useState(false);
  const [selectedCostCodeForEdit, setSelectedCostCodeForEdit] = useState<CostCode | null>(null);
  const [isBulkXeroMappingOpen, setIsBulkXeroMappingOpen] = useState(false);
  const isMobile = useIsMobile();

  const { data: categories = [], isLoading: categoriesLoading } = useQuery<CostCategory[]>({
    queryKey: ["/api/cost-categories"],
  });

  // Archived codes too, so "Show archived" can show them. (GET /api/cost-codes
  // alone returns active codes only — what pickers want.)
  const { data: codes = [], isLoading: codesLoading } = useQuery<CostCode[]>({
    queryKey: ["/api/cost-codes", "include-archived"],
    queryFn: () => apiRequest("/api/cost-codes?include=archived", "GET"),
  });
  const activeCodeCount = codes.filter((c) => !c.isArchived && c.isActive !== false).length;
  const [codeToDelete, setCodeToDelete] = useState<CostCode | null>(null);

  const { data: xeroStatus } = useQuery<{ connected?: boolean; trackingCategory1Id?: string }>({
    queryKey: ["/api/xero/status"],
  });
  const xeroConnected = xeroStatus?.connected === true && !!xeroStatus?.trackingCategory1Id;

  const archiveMutation = useMutation({
    mutationFn: (codeId: string) =>
      apiRequest(`/api/cost-codes/${codeId}/archive`, "POST"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/cost-codes"] });
      toast({
        title: "Cost code archived",
        description: "The cost code has been archived successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to archive cost code.",
        variant: "destructive",
      });
    },
  });

  const archiveCategoryMutation = useMutation({
    mutationFn: (categoryId: string) =>
      apiRequest(`/api/cost-categories/${categoryId}/archive`, "POST"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/cost-categories"] });
      toast({
        title: "Category archived",
        description: "The cost category has been archived successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to archive category.",
        variant: "destructive",
      });
    },
  });

  const toggleTimesheetMutation = useMutation({
    mutationFn: ({ id, availableInTimesheets }: { id: string; availableInTimesheets: boolean }) =>
      apiRequest(`/api/cost-codes/${id}`, "PATCH", { availableInTimesheets }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/cost-codes"] });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update cost code.",
        variant: "destructive",
      });
    },
  });

  const bulkToggleTimesheetMutation = useMutation({
    mutationFn: async ({ codeIds, availableInTimesheets }: { codeIds: string[]; availableInTimesheets: boolean }) => {
      await Promise.all(
        codeIds.map(id => apiRequest(`/api/cost-codes/${id}`, "PATCH", { availableInTimesheets }))
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/cost-codes"] });
      toast({
        title: "Bulk update completed",
        description: "Timesheet availability updated for selected codes.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update some cost codes.",
        variant: "destructive",
      });
    },
  });

  const bulkMoveCategoryMutation = useMutation({
    mutationFn: async ({ codeIds, categoryId }: { codeIds: string[]; categoryId: string | null }) => {
      await Promise.all(
        codeIds.map(id => apiRequest(`/api/cost-codes/${id}`, "PATCH", { categoryId }))
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/cost-codes"] });
      toast({
        title: "Bulk move completed",
        description: "Selected codes moved to new category.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to move some cost codes.",
        variant: "destructive",
      });
    },
  });

  // Which code the asset register's vehicle day-rate charges land on in job
  // budgets (one per company). Unset = they show as a "Vehicles & plant" line.
  const { data: vehicleChargeSetting } = useQuery<{ costCodeId: string | null }>({ queryKey: ["/api/vehicle-charge-cost-code"] });
  const vehicleChargeCodeId = vehicleChargeSetting?.costCodeId ?? null;
  const setVehicleChargeCode = useMutation({
    mutationFn: (costCodeId: string | null) => apiRequest("/api/vehicle-charge-cost-code", "PUT", { costCodeId }),
    onSuccess: (_r, costCodeId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/vehicle-charge-cost-code"] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({
        title: costCodeId ? "Vehicle charges will land on this code" : "Vehicle charges will show as their own line",
        description: "Applies to every job's budget straight away.",
      });
    },
    onError: () => toast({ title: "Couldn't save that", variant: "destructive" }),
  });

  const bulkToggleLabourMutation = useMutation({
    mutationFn: async ({ codeIds, isLabour }: { codeIds: string[]; isLabour: boolean }) => {
      await apiRequest(`/api/cost-codes/bulk-update`, "PATCH", { codeIds, updates: { isLabour } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/cost-codes"] });
      toast({
        title: "Bulk update completed",
        description: "Labour tag updated for selected codes.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update some cost codes.",
        variant: "destructive",
      });
    },
  });

  const bulkArchiveMutation = useMutation({
    mutationFn: async (codeIds: string[]) => {
      await Promise.all(
        codeIds.map(id => apiRequest(`/api/cost-codes/${id}/archive`, "POST"))
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/cost-codes"] });
      toast({
        title: "Bulk archive completed",
        description: "Selected codes have been archived.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to archive some cost codes.",
        variant: "destructive",
      });
    },
  });

  const q = searchTerm.trim().toLowerCase();
  const codeMatches = (code: CostCode) =>
    !q || code.code.toLowerCase().includes(q) || code.title.toLowerCase().includes(q);

  // A category shows when it matches the search or holds a code that does;
  // with no search, every (active) category shows, even an empty one, so a
  // category you just made can be found and filled.
  const filteredCategories = categories.filter(category => {
    if (!showArchived && !category.isActive) return false;
    if (q) {
      const matchesCategory = category.code.toLowerCase().includes(q) || category.title.toLowerCase().includes(q);
      const hasCodes = codes.some(code => code.categoryId === category.id && codeMatches(code));
      return matchesCategory || hasCodes;
    }
    return true;
  }).sort(byCode);

  const rows = useMemo(
    () => (codes as CostCodeRow[]).filter(code => {
      if (!showArchived) {
        if (code.isArchived) return false;
        // An archived category hides its codes too, as it always has.
        if (code.categoryId && categories.find(c => c.id === code.categoryId)?.isActive === false) return false;
      }
      return codeMatches(code);
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [codes, categories, showArchived, q],
  );

  const categoryById = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories]);
  const categoryLabel = (id: string) => {
    if (id === UNCATEGORIZED_KEY) return "Uncategorized";
    const c = categoryById.get(id);
    return c ? `${c.code} · ${c.title}${c.isActive ? "" : " (archived)"}` : "Unknown category";
  };

  const isLoading = categoriesLoading || codesLoading;

  const columnDefs = useMemo<ColumnDef<CostCodeRow, unknown>[]>(() => [
    {
      id: "code",
      header: "Code",
      accessorFn: (c) => c.code,
      cell: ({ row }) => (
        <span className="font-medium tabular-nums" data-testid={`cell-code-${row.original.id}`}>
          {row.original.code}
        </span>
      ),
      meta: { defaultWidth: 100, headerLabel: "Code" } satisfies DataTableColumnMeta,
    },
    {
      id: "title",
      header: "Title",
      accessorFn: (c) => c.title,
      cell: ({ row }) => (
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate" data-testid={`cell-title-${row.original.id}`}>
            {row.original.title}
          </span>
          {row.original.isArchived && (
            <Badge variant="secondary" className="text-data">Archived</Badge>
          )}
          {row.original.isSynced && (
            <Badge variant="outline" className="text-data">Synced</Badge>
          )}
          {row.original.isLabour && (
            <Badge variant="outline" className="gap-1 text-data" data-testid={`badge-labour-${row.original.id}`}>
              <HardHat className="h-3 w-3" /> Labour
            </Badge>
          )}
          {row.original.id === vehicleChargeCodeId && (
            <Badge
              variant="outline"
              className="gap-1 text-data"
              title="Vehicle and plant day-rate charges land on this code in each job's budget"
              data-testid={`badge-vehicle-charges-${row.original.id}`}
            >
              <Truck className="h-3 w-3" /> Vehicle charges
            </Badge>
          )}
        </div>
      ),
      meta: { defaultWidth: 280, flex: true, headerLabel: "Title" } satisfies DataTableColumnMeta,
    },
    {
      id: "category",
      header: "Category",
      accessorFn: (c) => (c.categoryId ? categoryLabel(c.categoryId) : ""),
      cell: ({ row }) =>
        row.original.categoryId ? (
          <span className="truncate">{categoryLabel(row.original.categoryId)}</span>
        ) : (
          <Dash />
        ),
      meta: { defaultWidth: 200, headerLabel: "Category" } satisfies DataTableColumnMeta,
    },
    {
      id: "xero",
      header: "Xero",
      accessorFn: (c) => c.xeroTrackingOptionName ?? "",
      cell: ({ row }) =>
        row.original.xeroTrackingOptionName ? (
          <Badge variant="outline" className="text-data" data-testid={`cell-xero-${row.original.id}`}>
            {row.original.xeroTrackingOptionName}
          </Badge>
        ) : (
          <Dash />
        ),
      meta: { defaultWidth: 140, headerLabel: "Xero" } satisfies DataTableColumnMeta,
    },
    {
      id: "timesheet",
      header: "Timesheet",
      accessorFn: (c) => (c.availableInTimesheets ? 1 : 0),
      cell: ({ row }) =>
        row.original.availableInTimesheets ? (
          <Badge variant="outline" className="gap-1 text-data" data-testid={`cell-timesheet-${row.original.id}`}>
            <Clock className="h-3 w-3" /> Yes
          </Badge>
        ) : (
          <Badge variant="secondary" className="gap-1 text-data" data-testid={`cell-timesheet-${row.original.id}`}>
            <Ban className="h-3 w-3" /> No
          </Badge>
        ),
      meta: { defaultWidth: 110, align: "center", headerLabel: "Timesheet" } satisfies DataTableColumnMeta,
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [vehicleChargeCodeId, categoryById]);

  const tableColumns = useMemo(
    () => fromColumnDefs(columnDefs, { primary: "title" }).map(c => (c.id === "category" ? { ...c, groupedBy: "category" } : c)),
    [columnDefs],
  );

  const groups = useMemo<MoradaGroupOption<CostCodeRow>[]>(() => [
    {
      id: "category",
      label: "Category",
      icon: FolderTree,
      key: (c) => c.categoryId || UNCATEGORIZED_KEY,
      groupLabel: categoryLabel,
      // Every category in code order, Uncategorized last.
      allKeys: () => [
        ...filteredCategories.map(c => c.id),
        ...(rows.some(c => !c.categoryId) ? [UNCATEGORIZED_KEY] : []),
      ],
      keepEmpty: true,
      menu: (key) => {
        const category = categoryById.get(key);
        if (!category) return null;
        return (
          <>
            <DropdownMenuItem
              onClick={() => { setSelectedCategoryForEdit(category); setIsEditCategoryOpen(true); }}
              data-testid={`menu-edit-category-${category.id}`}
            >
              <Pencil className="h-4 w-4 mr-2" />Edit category
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => { setSelectedCategoryForMerge(category); setIsMergeCategoryOpen(true); }}
              disabled={!category.isActive}
              data-testid={`menu-merge-category-${category.id}`}
            >
              <GitMerge className="h-4 w-4 mr-2" />Merge category
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => archiveCategoryMutation.mutate(category.id)}
              disabled={!category.isActive}
              data-testid={`menu-archive-category-${category.id}`}
            >
              <Archive className="h-4 w-4 mr-2" />Archive category
            </DropdownMenuItem>
          </>
        );
      },
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [filteredCategories, rows, categoryById]);

  const sorts = useMemo<MoradaSortOption<CostCodeRow>[]>(() => [
    { id: "code", label: "Code", icon: ArrowDown01, compare: byCode, columnId: "code" },
    { id: "title", label: "Title A–Z", icon: ArrowDownAZ, compare: (a, b) => a.title.localeCompare(b.title), columnId: "title" },
  ], []);

  const state = useMoradaTableState({
    storageKey: TABLE_STORAGE_KEY,
    viewKey: "all",
    columns: tableColumns,
    // Codes live in their categories (100 Preliminaries → 101, 102…), so this
    // page opens grouped, like it always has.
    defaultGroupBy: "category",
    defaultSortBy: "code",
    legacyScope: TABLE_STORAGE_KEY,
    legacyConfigKey: LEGACY_STORAGE_KEY,
  });

  const ids = (rs: CostCodeRow[]) => rs.map(r => r.id);
  const pickerItem = "w-full flex items-center gap-2 px-2 py-1.5 rounded text-[13px] text-left hover:bg-muted";
  const bulkActions = useMemo<MoradaBulkAction<CostCodeRow>[]>(() => [
    {
      id: "timesheets",
      label: "Timesheets",
      icon: Clock,
      renderPicker: (rs, close) => (
        <>
          <button type="button" className={pickerItem} data-testid="menu-bulk-add-timesheets"
            onClick={() => { bulkToggleTimesheetMutation.mutate({ codeIds: ids(rs), availableInTimesheets: true }); close(); }}>
            <Clock className="h-4 w-4" />Add to Timesheets
          </button>
          <button type="button" className={pickerItem} data-testid="menu-bulk-remove-timesheets"
            onClick={() => { bulkToggleTimesheetMutation.mutate({ codeIds: ids(rs), availableInTimesheets: false }); close(); }}>
            <Ban className="h-4 w-4" />Remove from Timesheets
          </button>
        </>
      ),
    },
    {
      id: "labour",
      label: "Labour",
      icon: HardHat,
      renderPicker: (rs, close) => (
        <>
          <button type="button" className={pickerItem} data-testid="menu-bulk-mark-labour"
            onClick={() => { bulkToggleLabourMutation.mutate({ codeIds: ids(rs), isLabour: true }); close(); }}>
            <HardHat className="h-4 w-4" />Mark as Labour
          </button>
          <button type="button" className={pickerItem} data-testid="menu-bulk-unmark-labour"
            onClick={() => { bulkToggleLabourMutation.mutate({ codeIds: ids(rs), isLabour: false }); close(); }}>
            <Ban className="h-4 w-4" />Remove Labour Tag
          </button>
        </>
      ),
    },
    {
      id: "move",
      label: "Move to",
      icon: FolderInput,
      renderPicker: (rs, close) => (
        <div className="max-h-72 overflow-y-auto" data-testid="select-bulk-move-category">
          <button type="button" className={pickerItem}
            onClick={() => { bulkMoveCategoryMutation.mutate({ codeIds: ids(rs), categoryId: null }); close(); }}>
            Uncategorized
          </button>
          {categories.filter(cat => cat.isActive).sort(byCode).map(cat => (
            <button key={cat.id} type="button" className={pickerItem}
              onClick={() => { bulkMoveCategoryMutation.mutate({ codeIds: ids(rs), categoryId: cat.id }); close(); }}>
              <span className="tabular-nums text-muted-foreground">{cat.code}</span>
              <span className="truncate">{cat.title}</span>
            </button>
          ))}
        </div>
      ),
    },
    {
      id: "archive",
      label: "Archive",
      icon: Archive,
      destructive: true,
      run: (rs) => {
        const live = rs.filter(r => !r.isArchived);
        if (live.length) bulkArchiveMutation.mutate(ids(live));
      },
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [categories]);

  const openEdit = (code: CostCode) => {
    setSelectedCostCodeForEdit(code);
    setIsEditCostCodeOpen(true);
  };

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-cost-codes">
      <MoradaPageHeader
        title="Cost Codes"
        count={activeCodeCount}
        countTitle={`${activeCodeCount} codes`}
        subtitle="The codes every estimate, bill, PO and timesheet is costed against, grouped by category."
      />

      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder="Search codes"
        testIdPrefix="cost-codes"
        filters={
          <ToolbarButton
            icon={Archive}
            label={isMobile ? undefined : "Archived"}
            bordered={isMobile}
            aria-label="Show archived"
            active={showArchived}
            onClick={() => setShowArchived(!showArchived)}
            aria-pressed={showArchived}
            data-testid="checkbox-show-archived"
          />
        }
        actions={
          <>
            {xeroConnected && (
              <ToolbarButton label="Map to Xero" onClick={() => setIsBulkXeroMappingOpen(true)} data-testid="button-map-xero" />
            )}
            <ToolbarButton icon={Upload} label="Import" onClick={() => setIsImportOpen(true)} data-testid="button-import-csv" />
            <ToolbarButton icon={Plus} label="Category" onClick={() => setIsAddCategoryOpen(true)} data-testid="button-add-category" />
            <ToolbarPrimaryButton icon={Plus} onClick={() => setIsAddCostCodeOpen(true)} data-testid="button-add-code">
              New code
            </ToolbarPrimaryButton>
          </>
        }
      />

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
        {isLoading ? (
          <div className="text-center py-8 text-muted-foreground text-sm">Loading cost codes...</div>
        ) : (
          <MoradaDataTable
            rows={rows}
            rowKey={(c) => c.id}
            columns={tableColumns}
            state={state}
            groups={groups}
            sorts={sorts}
            testId="cost-codes-table"
            rowMuted={(c) => !!c.isArchived}
            onRowClick={openEdit}
            bulkActions={bulkActions}
            rowMenu={(code) => (
              <>
                <DropdownMenuItem onClick={() => openEdit(code)} data-testid={`menu-edit-${code.id}`}>
                  <Pencil className="h-4 w-4 mr-2" />Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => toggleTimesheetMutation.mutate({ id: code.id, availableInTimesheets: !code.availableInTimesheets })}
                  data-testid={`menu-toggle-timesheet-${code.id}`}
                >
                  {code.availableInTimesheets
                    ? <><Ban className="h-4 w-4 mr-2" />Remove from Timesheets</>
                    : <><Clock className="h-4 w-4 mr-2" />Add to Timesheets</>}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setVehicleChargeCode.mutate(code.id === vehicleChargeCodeId ? null : code.id)}
                  disabled={code.isArchived && code.id !== vehicleChargeCodeId}
                  data-testid={`menu-vehicle-charges-${code.id}`}
                >
                  <Truck className="h-4 w-4 mr-2" />
                  {code.id === vehicleChargeCodeId ? "Stop using for vehicle charges" : "Use for vehicle charges"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => { setSelectedCodeForMerge(code); setIsMergeOpen(true); }}
                  disabled={code.isArchived}
                  data-testid={`menu-merge-${code.id}`}
                >
                  <GitMerge className="h-4 w-4 mr-2" />Merge
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => archiveMutation.mutate(code.id)}
                  disabled={code.isArchived}
                  data-testid={`menu-archive-${code.id}`}
                >
                  <Archive className="h-4 w-4 mr-2" />Archive
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setCodeToDelete(code)}
                  className="text-destructive focus:text-destructive"
                  data-testid={`menu-delete-${code.id}`}
                >
                  <Trash2 className="h-4 w-4 mr-2" />Delete
                </DropdownMenuItem>
              </>
            )}
            onAdd={() => setIsAddCostCodeOpen(true)}
            addLabel="New code"
            mobileCard={{
              title: (c) => <span><span className="tabular-nums text-muted-foreground mr-1.5">{c.code}</span>{c.title}</span>,
              meta: (c) => (
                <span className="truncate">
                  {c.availableInTimesheets ? "In timesheets" : "Not in timesheets"}
                  {c.isLabour ? " · Labour" : ""}
                  {c.xeroTrackingOptionName ? ` · Xero: ${c.xeroTrackingOptionName}` : ""}
                </span>
              ),
            }}
            emptyState={
              <EmptyState
                title={searchTerm ? "No cost codes match your search." : "No cost codes yet."}
                description={searchTerm ? undefined : "Add a category, then add codes to it."}
                variant="card"
              />
            }
          />
        )}
      </div>

      <EntityFormDialog
        kind="category"
        mode="add"
        open={isAddCategoryOpen}
        onOpenChange={setIsAddCategoryOpen}
      />
      <EntityFormDialog
        kind="costCode"
        mode="add"
        open={isAddCostCodeOpen}
        onOpenChange={setIsAddCostCodeOpen}
      />
      <ImportCostCodesDialog open={isImportOpen} onOpenChange={setIsImportOpen} />
      <MergeEntityDialog
        kind="costCode"
        open={isMergeOpen}
        onOpenChange={setIsMergeOpen}
        entity={selectedCodeForMerge}
      />
      <DeleteCostCodeDialog code={codeToDelete} onOpenChange={(o) => !o && setCodeToDelete(null)} />
      <EntityFormDialog
        kind="category"
        mode="edit"
        open={isEditCategoryOpen}
        onOpenChange={setIsEditCategoryOpen}
        entity={selectedCategoryForEdit}
      />
      <MergeEntityDialog
        kind="category"
        open={isMergeCategoryOpen}
        onOpenChange={setIsMergeCategoryOpen}
        entity={selectedCategoryForMerge}
      />
      <EntityFormDialog
        kind="costCode"
        mode="edit"
        open={isEditCostCodeOpen}
        onOpenChange={setIsEditCostCodeOpen}
        entity={selectedCostCodeForEdit}
      />
      <BulkXeroMappingDialog
        open={isBulkXeroMappingOpen}
        onOpenChange={setIsBulkXeroMappingOpen}
      />
    </div>
  );
}
