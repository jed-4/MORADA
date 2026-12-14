import { usePageTitle } from "@/components/layout/PageFrame";
import React from "react";
import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useCallback, useDeferredValue, useState, useEffect, useMemo, useRef } from "react";
import { defaultStatusKey } from "@/lib/statusChip";
import { useCommitOnDismiss } from "@/hooks/useCommitOnDismiss";

/**
 * What the group dialog holds when it isn't editing anything.
 *
 * Every close resets to THIS, explicitly. `groupForm.reset()` with no argument
 * restores react-hook-form's current defaults — and opening "Edit Group" calls
 * reset(values), which replaces those defaults with the group being edited. So
 * after editing Kitchen, "Add Group" and "Add Subgroup" opened pre-filled with
 * "Kitchen". Harmless while clicking outside discarded; once it commits, typing
 * only a description into Add Group and clicking away created a second Kitchen.
 */
const BLANK_GROUP_FORM = {
  name: "",
  description: "",
  order: 0,
  isCollapsed: false,
  defaultCostCode: undefined,
  defaultCostCategoryId: undefined,
} as const;
import { Input } from "@/components/ui/input";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  formulaToDisplay, evaluateQuantityFormula, isPlainNumber,
} from "@shared/quantityFormula";
import { ToastAction } from "@/components/ui/toast";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { StatusBadge } from "@/components/StatusBadge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card } from "@/components/ui/card";
import { 
  ArrowLeft,
  Lock,
  AlertTriangle,
  LockOpen,
  Unlock, 
  FileText, 
  Plus,
  Edit,
  Trash2,
  MoreHorizontal,
  MoreVertical,
  GitCompareArrows,
  FolderPlus,
  Loader2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  GripVertical,
  Filter,
  Download,
  Upload,
  Copy,
  Columns,
  Columns3,
  Layers,
  Flag,
  Check,
  Palette,
  ExternalLink,
  Archive
} from "lucide-react";
import { type Estimate, type EstimateItem, type EstimateSummary, type Project, type InsertEstimateItem, insertEstimateItemSchema, type EstimateGroup, type InsertEstimateGroup, insertEstimateGroupSchema, type FieldCategoryWithOptions, type FieldOption, type CompanySettings, type CostCode, type CostCategory, type EstimateTemplate, type Selection, type TakeoffMeasurement, type TakeoffCategory, type AssemblyWithComponents } from "@shared/schema";
import { computeEstimateItemPrice, isFixedPriceLine, round2, computeEstimateSummary, typedUnitCostIncTax } from "@shared/pricing";
import { estimateMoneyCents, groupRollupCents, lineMoneyCents, showZeroMarkupHint } from "@shared/estimateMoney";
import { EstimateSummaryBar } from "@/components/estimates/EstimateSummaryBar";
import {
  ClientShowToggles,
  EstimateClientView,
  EstimateScopeView,
  EstimateViewTabs,
  ScopeSummaryText,
  useClientShow,
  useScopeRows,
  viewHint,
} from "@/components/estimates/EstimateViews";
import type { EstimateViewMode } from "@shared/estimateViews";
import { useEstimateTreeMove } from "@/components/estimates/useEstimateTreeMove";
import { MoveToDialog } from "@/components/estimates/MoveToDialog";
import { validateMove as validateTreeMove, groupDepth as treeGroupDepth, outlineNumbers as treeOutlineNumbers, descendantGroupIds as treeDescendantGroupIds } from "@shared/estimateTree";
import { useForm, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { logActivity } from "@/lib/activityLogger";
import { ImportEstimateItemsDialog } from "@/components/estimates/ImportEstimateItemsDialog";
import { exportEstimateRows, downloadBlankImportTemplate, type EstimateExportRow } from "@/lib/estimateSpreadsheet";
import { formatGroupPath } from "@shared/import";
import { BulkEditDropdown } from "@/components/estimates/BulkEditDropdown";
import { AssemblyPickerDialog } from "@/components/estimates/AssemblyPickerDialog";
import { componentQuantityOf, isAssemblyLine, mergeInputEdits } from "@shared/assemblies";
import { detailProgress } from "@shared/detailTick";
import { SHEET_TOTAL_HEADER, sheetTotals } from "@shared/estimateSheetTotals";
import type { AssemblyDrift, PriceDrift } from "@shared/assemblyDrift";
import { formatInputs, formatQtyRule } from "@shared/assemblySheet";
import { DriftReviewDialog } from "@/components/estimates/DriftReviewDialog";
import { HiddenMarginDialog } from "@/components/estimates/HiddenMarginDialog";
import { computeClientLineValues } from "@shared/hiddenMargin";
import { EstimateBreadcrumb } from "@/components/estimates/EstimateBreadcrumb";
import { EstimateGroupCard } from "@/components/estimates/EstimateGroupCard";
import { EstimateGridHeader } from "@/components/estimates/EstimateGridHeader";
import { useEstimateTreeDnd, TreeDropOverlay } from "@/components/estimates/useEstimateTreeDnd";
import { ESTIMATE_DEFAULT_COLUMNS, EstimateColumnsPicker, useColumnResize } from "@/components/estimates/estimateColumns";
import { EstimateSelectionBar } from "@/components/estimates/EstimateSelectionBar";
import { linesForApply } from "@/components/estimates/templateGroupTree";
import { templateLoadedToast } from "@/components/estimates/templateLoadedToast";
import { startTakeoffPicks, recordTakeoffPick, takeoffTextToFormula, type TakeoffPicks } from "@shared/takeoffPicks";
import {
  EstimateItemRows,
  useStableGridCtx,
  useGridScrollWatcher,
  GridScrollRootContext,
  type EstimateGridCtx,
  type ColumnConfig,
} from "@/components/estimates/estimateGridRow";
import { useEstimateHistory, historyUndo, historyKey } from "@/components/estimates/useEstimateHistory";
import { EstimateLinePanel, type LinePanelLink } from "@/components/estimates/EstimateLinePanel";
import { EstimatePhoneView, usePhoneWidth } from "@/components/estimates/EstimatePhoneView";
import { EstimateExportSend, EstimateSaveIndicator } from "@/components/estimates/EstimateHeaderActions";
import { pickLinkedProposal, type ProposalLike } from "@/components/estimates/headerActionsModel";
import { buildPhoneGroups } from "@/components/estimates/phoneViewModel";
import { lastEditFor } from "@/components/estimates/linePanelModel";
import type { EstimateLineLinks } from "@shared/estimateLineLinks";
import type { HistoryListEntry } from "@shared/estimateHistory";
import { AddLineRow, type AddLineFields } from "@/components/estimates/AddLineRow";
import { nextAllowance } from "@/components/estimates/AllowanceToggle";
import { isLineBlock, matchUnit, parsePastedLines } from "@/components/estimates/pasteLines";
import { HISTORY_BATCH_HEADER } from "@shared/estimateHistory";
import { EstimateHistoryPopover } from "@/components/estimates/EstimateHistoryPopover";
import { CreateRFQDialog } from "@/components/rfq/CreateRFQDialog";
import { CreatePOFromEstimateDialog } from "@/components/estimates/CreatePOFromEstimateDialog";
import type { ContractPreflight } from "@shared/contractPreflight";
import { History, Package, Undo2, ChevronsUpDown, Search, ShoppingCart, Tag, Pencil, X, SlidersHorizontal, LayoutTemplate, Briefcase, RefreshCw } from "lucide-react";
import { PriceListItemPicker, priceListItemToLineFields, priceListSelectToast, lookupItemExGstCents, unitCarriesToEstimate, type PriceListLookupItem } from "@/components/estimates/PriceListItemPicker";
import { formatCents } from "@shared/money";
import { EmptyState } from "@/components/EmptyState";
import { ProjectIcon } from "@/components/ProjectIcon";
import {
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
// Table imports removed - now using CSS Grid for pixel-perfect alignment
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { RichTextEditor } from "@/components/RichTextEditor";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import { MultiUserSelect } from "@/components/MultiUserSelect";
import { GridRow, GridCell, GridHeaderRow, GridHeaderCell } from "@/components/estimates/GridRow";
import { EstimateGridLayoutProvider, useEstimateGridLayout } from "@/contexts/EstimateGridLayoutContext";
import { EstimateNotesPopover } from "@/components/estimates/EstimateNotesPopover";
import { EstimateStatusPill } from "@/components/estimates/EstimateStatusPill";
import { EstimateLockToggle, UnlockEstimateDialog } from "@/components/estimates/EstimateLockToggle";
import { DeleteEstimateDialog } from "@/components/estimates/DeleteEstimateDialog";
import { ContractNote, EstimateMetaLine, RevPicker, StatusPillTooltip, revLabel } from "@/components/estimates/EstimateHeaderParts";
import { applyEstimateUpdate } from "@/lib/estimateCache";
import {
  DELETE_BLOCKED_MESSAGE,
  WORKING_ESTIMATE_STATUSES,
  canonicalEstimateStatus,
  estimateDeletePolicy,
  estimateLifecycle,
  getEstimateStatus,
} from "@shared/estimateStatus";
import { EstimateChecklistPopover } from "@/components/estimates/EstimateChecklistPopover";
import EstimateEnotes from "@/components/estimates/EstimateEnotes";
import { LabourEstimatePanel } from "@/pages/LabourEstimate";
import Takeoff from "@/pages/Takeoff";
import { measurementsKey as takeoffMeasurementsKey } from "@/components/takeoff/takeoffScope";

interface EstimateDetailParams {
  id?: string;
  estimateId?: string;
  projectId?: string;
}

// Column configuration type - defined outside component to avoid re-creation

// Default columns - defined outside component to maintain stable reference
// Compact widths to fit more data on screen.
//
// What starts visible is the estimating loop: what the line is, how it's
// priced, and what the client pays. The derived views — unit inc, builder
// cost ex/inc, and per-line tax — start hidden, because the summary bar above
// already totals all of them and they were a third of the grid's width. Every
// one is a tick away in the column picker, and saved layouts are untouched;
// this only changes where a new company begins.
/**
 * What the estimate page says when you reach for something the contract has
 * frozen. It names the rule and the way around it, because "cannot be
 * modified" told an estimator neither.
 */
const LOCKED_EDIT_HINT =
  "This estimate is a contract, so its scope and prices are fixed. Raise a variation to change the work.";

// The column list, picker and resizing are shared with the template page:
// components/estimates/estimateColumns.tsx.
const DEFAULT_COLUMNS = ESTIMATE_DEFAULT_COLUMNS;

// Sortable Row Component for drag & drop - CSS Grid based
// Uses a wrapper to maintain height during drag and prevent layout collapse

function FormattedNumberInput({
  value,
  onChange,
  placeholder,
  className,
  isMonetary = false,
  "data-testid": testId,
}: {
  value: number;
  onChange: (val: number) => void;
  placeholder?: string;
  className?: string;
  isMonetary?: boolean;
  "data-testid"?: string;
}) {
  const [rawText, setRawText] = React.useState('');
  const [isFocused, setIsFocused] = React.useState(false);
  const formatDisplay = (n: number) => {
    if (n === 0) return '';
    return n.toLocaleString('en-AU', {
      minimumFractionDigits: isMonetary ? 2 : 0,
      maximumFractionDigits: isMonetary ? 2 : 4,
    });
  };
  const displayValue = isFocused ? rawText : formatDisplay(value);
  return (
    <Input
      type="text"
      inputMode="decimal"
      value={displayValue}
      placeholder={placeholder}
      className={className}
      data-testid={testId}
      onFocus={(e) => {
        setIsFocused(true);
        setRawText(value === 0 ? '' : String(value));
        setTimeout(() => e.target.select(), 0);
      }}
      onChange={(e) => {
        const str = e.target.value;
        setRawText(str);
        const stripped = str.replace(/,/g, '');
        const parsed = parseFloat(stripped);
        if (!isNaN(parsed)) {
          onChange(isMonetary ? Math.round(parsed * 100) / 100 : Math.round(parsed * 10000) / 10000);
        } else if (str === '' || str === '.') {
          onChange(0);
        }
      }}
      onBlur={() => {
        setIsFocused(false);
        const stripped = rawText.replace(/,/g, '');
        const parsed = parseFloat(stripped);
        if (isNaN(parsed) || parsed < 0) {
          onChange(0);
        } else {
          onChange(isMonetary ? Math.round(parsed * 100) / 100 : Math.round(parsed * 10000) / 10000);
        }
      }}
    />
  );
}



// One shared "nothing yet" list. `data: x = []` makes a NEW array on every
// render while a query is loading or disabled, which reads as "changed" to
// every memo downstream — the grid rows included.
const EMPTY_LIST: never[] = [];

// Note: SortableGroupRow removed - EstimateGroupCard now handles all group rendering with CSS Grid

export default function EstimateDetail() {
  const { id, estimateId, projectId: projectIdFromParams } = useParams<EstimateDetailParams>();
  const [location, setLocation] = useLocation();
  const { toast } = useToast();
  const { user } = useAuth();
  
  // Normalize estimate ID - prioritize estimateId (from project-scoped routes), fall back to id (from global routes)
  const effectiveEstimateId = estimateId || id;
  
  // Check if we're creating a new estimate (check location path since /estimates/new doesn't have :id param)
  const isNewEstimate = location === '/estimates/new' || location.includes('/estimates/new') || effectiveEstimateId === 'new';
  
  // Get project ID - prioritize route params for project-scoped routes, fall back to query params for backwards compatibility
  const urlParams = new URLSearchParams(window.location.search);
  const projectIdFromQuery = urlParams.get('projectId');
  const effectiveProjectId = projectIdFromParams || projectIdFromQuery;

  // Where "back" should go. Pages that can open an estimate from outside the
  // project (the All Projects estimates list) pass ?from=<path>; without it we
  // fall back to the project's own estimate list. Only same-origin absolute
  // paths are honoured, so the param can't be used to bounce elsewhere.
  const fromParam = urlParams.get('from');
  const backTarget =
    fromParam && fromParam.startsWith('/') && !fromParam.startsWith('//') ? fromParam : null;
  
  // Inline editing state
  const [isEditingName, setIsEditingName] = useState(false);
  // ?tab=takeoff opens straight on this estimate's take-off (the job's Take
  // off page links here: each estimate and revision has its own).
  const [estimateTab, setEstimateTab] = useState<'estimate' | 'enotes' | 'labour' | 'takeoff'>(
    () => (urlParams.get('tab') === 'takeoff' ? 'takeoff' : 'estimate'),
  );
  // Pricing | Scope | Client (revamp §4.2) — views of the Estimate tab.
  // ?view=scope|client opens straight on one, so a link can be shared.
  const [estimateView, setEstimateViewState] = useState<EstimateViewMode>(() => {
    const v = urlParams.get('view');
    return v === 'scope' || v === 'client' ? v : 'pricing';
  });
  const setEstimateView = (v: EstimateViewMode) => {
    setEstimateViewState(v);
    try {
      const url = new URL(window.location.href);
      if (v === 'pricing') url.searchParams.delete('view');
      else url.searchParams.set('view', v);
      window.history.replaceState(window.history.state, '', url.toString());
    } catch { /* noop */ }
  };
  const [clientShow, setClientShow] = useClientShow();
  // The other tabs are built the first time they're opened, then kept (so
  // switching back keeps their scroll and state). Building them hidden on
  // every open cost a dozen extra requests, contacts and labour included.
  const visitedTabsRef = useRef(new Set<string>());
  visitedTabsRef.current.add(estimateTab);
  /* Measuring on the Takeoff tab changes lines here on the server — a
     re-measure re-prices them, a new item links lines that were waiting for
     it — and this page's queries never go stale on their own. Coming back to
     the estimate is when to look again. */
  const lastTabRef = useRef(estimateTab);
  useEffect(() => {
    const cameFrom = lastTabRef.current;
    lastTabRef.current = estimateTab;
    if (estimateTab !== 'estimate' || cameFrom !== 'takeoff' || !effectiveEstimateId) return;
    queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
    queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
  }, [estimateTab, effectiveEstimateId]);
  const [editingName, setEditingName] = useState("");
  const [isEditingMarkup, setIsEditingMarkup] = useState(false);
  const [editingMarkup, setEditingMarkup] = useState("");
  const [isHiddenMarginOpen, setIsHiddenMarginOpen] = useState(false);
  
  // Add item modal state
  const [isAddItemOpen, setIsAddItemOpen] = useState(false);
  
  // Add group modal state
  const [isAddGroupOpen, setIsAddGroupOpen] = useState(false);
  
  // Import items modal state
  const [isImportOpen, setIsImportOpen] = useState(false);

  // Load from template modal state
  const [isTemplatePickerOpen, setIsTemplatePickerOpen] = useState(false);
  const [templateSearch, setTemplateSearch] = useState("");
  
  // New estimate creation state
  const [newEstimateName, setNewEstimateName] = useState("");

  // Inline editing state for table cells
  const [editingCell, setEditingCell] = useState<{ itemId: string; field: string } | null>(null);
  const [editingValue, setEditingValue] = useState<any>("");
  /**
   * How the open editor was entered, which is what decides where the caret
   * goes once it mounts.
   *
   * "replace" — opened by click, Enter or F2. The cell still holds its old
   * value, so select all of it and let the first keystroke replace it, the way
   * a spreadsheet does.
   *
   * "append" — opened by typing. That first keystroke has already been seeded
   * into the value, so selecting it would let the NEXT keystroke eat it. This
   * is what made tabbing across a row and typing swallow the first digit and
   * leave the old number highlighted.
   */
  const editorEntryRef = useRef<"replace" | "append">("replace");
  // Tracks a newly-created inline item that should auto-open name edit
  const pendingAutoFocusItemId = React.useRef<string | null>(null);
  // Set to true by handleInlineAddItem so the mutation-level onSuccess knows
  // to capture the new item's real id before the query refetch replaces it.
  const pendingInlineAddRef = React.useRef<boolean>(false);

  // State to track collapsed parent items
  const [collapsedItems, setCollapsedItems] = useState<Set<string>>(new Set());
  
  // State to hide add-line rows in groups
  const [hideAddLines, setHideAddLines] = useState(false);

  // State for bulk selection
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  // The cell the keyboard is on. Separate from editingCell: you can sit on a
  // cell without opening it, which is what makes arrow keys mean anything.
  const [activeCell, setActiveCell] = useState<{ itemId: string; field: string } | null>(null);
  const [selectedGroups, setSelectedGroups] = useState<Set<string>>(new Set());
  
  // Bulk action dialogs
  const [isBulkDeleteDialogOpen, setIsBulkDeleteDialogOpen] = useState(false);
  const [isBulkStatusDialogOpen, setIsBulkStatusDialogOpen] = useState(false);
  const [isBulkGroupDialogOpen, setIsBulkGroupDialogOpen] = useState(false);
  const [isBulkMarkupDialogOpen, setIsBulkMarkupDialogOpen] = useState(false);
  const [bulkMarkupValue, setBulkMarkupValue] = useState("");
  const [bulkActionStatus, setBulkActionStatus] = useState<string>('');
  const [bulkActionGroup, setBulkActionGroup] = useState<string>('');
  
  // RFQ dialog
  const [isCreateRFQOpen, setIsCreateRFQOpen] = useState(false);
  const [isCreatePOOpen, setIsCreatePOOpen] = useState(false);
  
  // Single item delete dialog
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);
  
  // Group delete dialog
  const [isDeleteGroupDialogOpen, setIsDeleteGroupDialogOpen] = useState(false);
  const [groupToDelete, setGroupToDelete] = useState<string | null>(null);
  const [isDeletingGroup, setIsDeletingGroup] = useState(false);
  
  // Group action handlers
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  /** The group whose description is open in the rich-text editor, and the draft. */
  const [editingGroupDescription, setEditingGroupDescription] = useState<{ groupId: string; value: string } | null>(null);
  const [parentGroupForNewSubgroup, setParentGroupForNewSubgroup] = useState<string | null>(null);
  const [preselectedGroupId, setPreselectedGroupId] = useState<string | null>(null);

  // Edit item dialog state
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [isAddNotesOpen, setIsAddNotesOpen] = useState(false);
  const [isEditNotesOpen, setIsEditNotesOpen] = useState(false);
  const [isAddDescOpen, setIsAddDescOpen] = useState(false);
  const [isEditDescOpen, setIsEditDescOpen] = useState(false);

  // Edit estimate dialog state
  const [isEditEstimateDialogOpen, setIsEditEstimateDialogOpen] = useState(false);
  const [editEstimateForm, setEditEstimateForm] = useState({ name: "", status: "" });

  // Column configuration state - use lazy initializer to deep clone DEFAULT_COLUMNS
  const [columns, setColumns] = useState<ColumnConfig[]>(() => 
    DEFAULT_COLUMNS.map(col => ({ ...col }))
  );

  // Track if preferences have been loaded and if user has modified any settings
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const isApplyingPreferencesRef = React.useRef(false);
  const hasUserModifiedRef = React.useRef(false);
  const lastAppliedPreferencesRef = React.useRef<string | null>(null);

  // Load user view preferences (columns + filters)
  // staleTime: Infinity prevents refetching, gcTime keeps data cached
  const { data: userPreferences, isError: preferencesError } = useQuery({
    queryKey: ["/api/user-view-preferences", "estimate_detail"],
    queryFn: async () => {
      const response = await fetch("/api/user-view-preferences/estimate_detail", {
        credentials: "include",
      });
      if (!response.ok) {
        if (response.status === 404) {
          return null;
        }
        throw new Error("Failed to fetch view preferences");
      }
      return response.json();
    },
    enabled: !!effectiveEstimateId && !isNewEstimate,
    staleTime: Infinity,
    gcTime: 1000 * 60 * 30,
  });

  // Apply loaded preferences - runs only once when preferences are first loaded
  // Uses ref-based guard to ensure it never runs more than once
  useEffect(() => {
    // Skip if already loaded preferences once (ref guard is most reliable)
    if (lastAppliedPreferencesRef.current !== null) {
      return;
    }
    
    // Wait for the query to settle
    if (userPreferences === undefined && !preferencesError) {
      return;
    }
    
    if (userPreferences?.preferences) {
      const prefs = userPreferences.preferences;
      lastAppliedPreferencesRef.current = JSON.stringify(prefs);
      
      if (prefs.columns) {
        // Drop any removed columns (e.g. the retired 'costCategoryId') from
        // saved prefs so they can never reappear from an old preference blob.
        const savedCols = (prefs.columns as ColumnConfig[]).filter(col => col.id !== 'costCategoryId');
        const savedColumnIds = new Set(savedCols.map(col => col.id));
        const newColumns = DEFAULT_COLUMNS.filter(col => !savedColumnIds.has(col.id));
        if (newColumns.length > 0) {
          const mergedColumns = DEFAULT_COLUMNS.map(col => ({ ...col }));
          savedCols.forEach((savedCol) => {
            const index = mergedColumns.findIndex(col => col.id === savedCol.id);
            if (index !== -1) {
              mergedColumns[index] = { ...savedCol };
            }
          });
          setColumns(mergedColumns);
        } else {
          setColumns(savedCols.map(col => ({ ...col })));
        }
      }
      if (prefs.filterType) setFilterType(prefs.filterType);
      if (prefs.filterStatus) setFilterStatus(prefs.filterStatus);
      if (prefs.filterGroup) setFilterGroup(prefs.filterGroup);
    } else {
      lastAppliedPreferencesRef.current = 'none';
    }
    
    setPreferencesLoaded(true);
  }, [userPreferences, preferencesError]);

  // Fetch estimate details
  const { data: estimate, isLoading: estimateLoading, error: estimateError } = useQuery<Estimate>({
    queryKey: ["/api/estimates", effectiveEstimateId],
    enabled: !isNewEstimate,
  });
  usePageTitle(estimate?.name ?? null);

  // Fetch estimate items
  const { data: items = EMPTY_LIST, isLoading: itemsLoading } = useQuery<EstimateItem[]>({
    queryKey: ["/api/estimates", effectiveEstimateId, "items"],
    enabled: !!effectiveEstimateId && !isNewEstimate,
  });

  // Totals come from the items cache (liveMoney below), not a separate
  // server summary — that round-trip is what flashed the old total after edits.

  // Fetch project details
  const projectId = isNewEstimate ? effectiveProjectId : estimate?.projectId;
  /* This estimate's own take-off measurements: each estimate and revision has
     its own (migration 0153), so a line can only follow those. Read-only here:
     the numbers are the take-off's, and this page only references them. */
  const { data: takeoffMeasurements = EMPTY_LIST } = useQuery<TakeoffMeasurement[]>({
    queryKey: takeoffMeasurementsKey(projectId ?? "", effectiveEstimateId ?? null),
    enabled: !!projectId && !!effectiveEstimateId && !isNewEstimate,
  });
  const { data: takeoffCategories = EMPTY_LIST } = useQuery<TakeoffCategory[]>({
    queryKey: ["/api/projects", projectId, "takeoff/categories"],
    enabled: !!projectId,
  });

  /* A formula is stored by id and shown by name. These three indexes are the
     translation both ways, plus what each measurement currently comes to. */
  const takeoffNames = useMemo(
    () => new Map(takeoffMeasurements.map((m) => [m.id, m.name] as const)),
    [takeoffMeasurements],
  );
  const takeoffByName = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const m of takeoffMeasurements) {
      const name = m.name.trim();
      if (!map.has(name)) map.set(name, []);
      map.get(name)!.push(m.id);
    }
    return map;
  }, [takeoffMeasurements]);
  const takeoffQuantities = useMemo(
    () => new Map(takeoffMeasurements.map((m) => [m.id, Number(m.quantity) || 0] as const)),
    [takeoffMeasurements],
  );
  /* Which item a name was picked from, so two measurements sharing a name still
     resolve to the one that was actually chosen from the list. Reset for every
     edit (handleCellEdit): a pick on one line must not decide another's. */
  const takeoffPicksRef = useRef<TakeoffPicks>(startTakeoffPicks(null, new Map()));
  // Re-picking a name can leave the cell's text as it was; the preview still
  // has to be worked out again.
  const [, bumpTakeoffPicks] = useState(0);

  const quantityPreview = useCallback(
    (text: string): { text: string; error?: string } => {
      const trimmed = (text ?? "").trim();
      if (!trimmed || isPlainNumber(trimmed)) return { text: "" };
      // Mid-reference — "{Wall ti" — is not an error, it is someone typing.
      const lastOpen = trimmed.lastIndexOf("{");
      if (lastOpen >= 0 && !trimmed.slice(lastOpen).includes("}")) return { text: "" };
      const converted = takeoffTextToFormula(trimmed, takeoffByName, takeoffPicksRef.current);
      if (!converted.ok) return { text: "", error: converted.error };
      const result = evaluateQuantityFormula(converted.formula, takeoffQuantities);
      return result.ok
        ? { text: String(result.value) }
        : { text: "", error: result.error };
    },
    [takeoffByName, takeoffQuantities],
  );

  const { data: project } = useQuery<Project>({
    queryKey: ["/api/projects", projectId],
    enabled: !!projectId,
  });

  // Fetch project selections to detect which estimate items already have a linked selection
  const { data: projectSelections = EMPTY_LIST } = useQuery<Selection[]>({
    queryKey: ["/api/selections", projectId],
    queryFn: () => fetch(`/api/selections?projectId=${projectId}`, { credentials: "include" }).then(r => r.json()),
    enabled: !!projectId && !isNewEstimate,
  });
  // Map: estimateItemId -> selection (for items that have already been pushed to Selections)
  const selectionByEstimateItemId = useMemo(() => {
    const map = new Map<string, Selection>();
    for (const sel of projectSelections) {
      if (sel.estimateItemId) map.set(sel.estimateItemId, sel);
    }
    return map;
  }, [projectSelections]);

  // Mutation: create a selection from an estimate item
  const createSelectionFromItemMutation = useMutation({
    mutationFn: async (estimateItemId: string) => {
      const res = await fetch("/api/selections/from-estimate-item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ estimateItemId }),
      });
      if (!res.ok) throw new Error("Failed to create selection");
      return res.json() as Promise<{ selection: Selection; created: boolean }>;
    },
    onSuccess: ({ selection, created }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/selections", projectId] });
      toast({ title: created ? "Selection created" : "Selection already exists", description: `Opening "${selection.name}"` });
      setLocation(`/selections/${selection.id}`);
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to create selection", variant: "destructive" });
    },
  });

  // Fetch estimate groups
  const { data: groups = EMPTY_LIST, isLoading: groupsLoading } = useQuery<EstimateGroup[]>({
    queryKey: ["/api/estimates", effectiveEstimateId, "groups"],
    enabled: !!effectiveEstimateId && !isNewEstimate,
  });

  // Fetch all revisions of this estimate (for version switcher)
  const { data: estimateVersions = [] } = useQuery<Estimate[]>({
    queryKey: ["/api/estimates", effectiveEstimateId, "versions"],
    enabled: !!effectiveEstimateId && !isNewEstimate,
  });

  // E-Notes stats for the compact progress bar in the tab bar
  const { data: enotesStats = [] } = useQuery<any[]>({
    queryKey: ["/api/estimates", effectiveEstimateId, "enotes"],
    queryFn: () => fetch(`/api/estimates/${effectiveEstimateId}/enotes`, { credentials: "include" }).then(r => r.json()),
    enabled: estimateTab === 'enotes' && !!effectiveEstimateId && !isNewEstimate,
  });
  /** Not-required rows are in neither number. */
  const detailStats = useMemo(() => detailProgress(Array.isArray(enotesStats) ? enotesStats : []), [enotesStats]);

  const getRevLabel = (v: number) => "Rev " + String.fromCharCode(64 + v);
  const latestRevisionNumber = estimateVersions.reduce(
    (max, v) => Math.max(max, v.version ?? 1),
    1,
  );

  // Fetch PO links for estimate items (which items have linked purchase orders)
  interface POLink {
    estimateItemId: string;
    poId: string;
    poNumber: string;
    poStatus: string;
    supplierName?: string | null;
  }
  const { data: poLinks = EMPTY_LIST } = useQuery<POLink[]>({
    queryKey: ["/api/estimates", effectiveEstimateId, "po-links"],
    enabled: !!effectiveEstimateId && !isNewEstimate,
  });
  const poLinkMap = useMemo(() => {
    const map = new Map<string, POLink[]>();
    for (const link of poLinks) {
      const existing = map.get(link.estimateItemId) || [];
      existing.push(link);
      map.set(link.estimateItemId, existing);
    }
    return map;
  }, [poLinks]);

  // Catalogue provenance for lines priced from a price list. Resolved in ONE request
  // for the whole estimate — the ids are sorted so the query key is stable while the
  // set of linked lines is unchanged, and the request simply doesn't fire when no
  // line is linked (the overwhelmingly common case today).
  const linkedPriceListIds = useMemo(
    () => Array.from(new Set(items.map(i => i.priceListItemId).filter(Boolean) as string[])).sort(),
    [items],
  );
  const { data: linkedPriceListItems = EMPTY_LIST } = useQuery<PriceListLookupItem[]>({
    queryKey: ["/api/price-list/items/by-ids", linkedPriceListIds.join(",")],
    queryFn: async () => {
      const res = await fetch(
        `/api/price-list/items/by-ids?ids=${encodeURIComponent(linkedPriceListIds.join(","))}`,
        { credentials: "include" },
      );
      if (!res.ok) return [];
      return res.json();
    },
    enabled: linkedPriceListIds.length > 0,
  });
  const priceListItemMap = useMemo(
    () => new Map(linkedPriceListItems.map(i => [i.id, i])),
    [linkedPriceListItems],
  );

  // Drift (phase 4): linked lines whose catalogue price moved, and assembly
  // lines whose Library recipe has a newer version. The key carries a
  // signature of the lines so an edit re-checks; staleTime 0 so coming back
  // from the price list or the Library re-checks too. Nothing to check — no
  // linked lines — means no request.
  const driftSignature = useMemo(() => {
    if (!items.some(i => i.priceListItemId || (i as any).assemblyId)) return "";
    let latest = "";
    for (const i of items) {
      const t = String((i as any).updatedAt ?? "");
      if (t > latest) latest = t;
    }
    return `${items.length}:${latest}`;
  }, [items]);
  const { data: drift } = useQuery<{ prices: PriceDrift[]; assemblies: AssemblyDrift[] }>({
    queryKey: ["/api/estimates", effectiveEstimateId, "drift", driftSignature],
    queryFn: async () => {
      const res = await fetch(`/api/estimates/${effectiveEstimateId}/drift`, { credentials: "include" });
      if (!res.ok) return { prices: [], assemblies: [] };
      return res.json();
    },
    enabled: !!effectiveEstimateId && !!driftSignature,
    staleTime: 0,
  });
  const driftByItem = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of drift?.prices ?? []) {
      map.set(p.itemId, `The price list now says ${formatCents(p.afterCents, { alwaysShowDecimals: true })} (this line has ${formatCents(p.beforeCents, { alwaysShowDecimals: true })}). Click to review.`);
    }
    for (const a of drift?.assemblies ?? []) {
      map.set(a.itemId, `This assembly changed in the Library (version ${a.fromVersion ?? "?"} → ${a.toVersion}). Click to review.`);
    }
    return map;
  }, [drift]);
  const driftCount = (drift?.prices.length ?? 0) + (drift?.assemblies.length ?? 0);

  // A line + its sub-items → a new Library assembly, linked (phase 5).
  const saveAsAssemblyMutation = useMutation({
    mutationFn: (itemId: string) =>
      apiRequest(`/api/estimate-items/${itemId}/save-as-assembly`, "POST", {}) as Promise<{ name: string; components: unknown[] }>,
    onSuccess: (a) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/assemblies"] });
      toast({
        title: `Saved "${a.name}" to your Library`,
        description: `${a.components.length} components, each per unit of this line. Change any to fixed or a recipe in Templates → Assemblies.`,
      });
    },
    onError: (e: Error) => toast({ title: "Couldn't save as an assembly", description: e.message, variant: "destructive" }),
  });
  const [driftOpen, setDriftOpen] = useState(false);
  const [driftFocus, setDriftFocus] = useState<string | null>(null);
  const applyDriftMutation = useMutation({
    mutationFn: (choice: { priceItemIds: string[]; assemblyLineIds: string[] }) =>
      apiRequest(`/api/estimates/${effectiveEstimateId}/drift/apply`, "POST", choice) as Promise<{ prices: number; assemblies: number; keptReferenced: string[] }>,
    onSuccess: (r) => {
      setDriftOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "drift"] });
      const parts = [
        r.assemblies ? `${r.assemblies} assembl${r.assemblies === 1 ? "y" : "ies"}` : "",
        r.prices ? `${r.prices} price${r.prices === 1 ? "" : "s"}` : "",
      ].filter(Boolean);
      toast({
        title: parts.length ? `Updated ${parts.join(" and ")}` : "Nothing to update",
        description: r.keptReferenced.length
          ? `Kept ${r.keptReferenced.join(", ")} — a purchase order or proposal points at ${r.keptReferenced.length === 1 ? "it" : "them"}, so ${r.keptReferenced.length === 1 ? "it stays" : "they stay"} as a line of ${r.keptReferenced.length === 1 ? "its" : "their"} own.`
          : undefined,
      });
    },
    onError: (e: Error) => toast({ title: "Couldn't update", description: e.message, variant: "destructive" }),
  });

  // Fetch estimate item status field category options
  const { data: estimateItemStatusCategory } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/estimate_item.status"],
  });

  // Fetch estimate item unit field category options
  const { data: estimateItemUnitCategory } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/estimate_item.unit"],
  });

  // Fetch company settings for tax rate
  const { data: companySettings } = useQuery<CompanySettings>({
    queryKey: ["/api/company-settings"],
  });

  // Fetch cost codes
  const { data: costCodes = EMPTY_LIST, isLoading: isLoadingCostCodes } = useQuery<CostCode[]>({
    queryKey: ["/api/cost-codes"],
  });

  // Fetch cost categories
  const { data: costCategories = EMPTY_LIST } = useQuery<CostCategory[]>({
    queryKey: ["/api/cost-categories"],
  });

  // Fetch estimate templates (for "Load from template" picker)
  // Names and counts only, and only once the picker opens. The chosen
  // template's lines are fetched when it's applied.
  type TemplateSummary = Omit<EstimateTemplate, "templateData"> & { itemCount: number; groupCount: number };
  const { data: estimateTemplates = EMPTY_LIST, isLoading: templatesLoading } = useQuery<TemplateSummary[]>({
    queryKey: ["/api/estimate-templates?summary=1"],
    enabled: isTemplatePickerOpen,
    staleTime: 0,
  });

  // Apply estimate template mutation
  const applyTemplateMutation = useMutation({
    mutationFn: async (templateId: string) => {
      const template: EstimateTemplate | null = await apiRequest(`/api/estimate-templates/${templateId}`, "GET");
      if (!template) throw new Error("Template not found");
      const templateData = (template.templateData as any[]) || [];
      // Each line's group goes as a PATH ("Kitchen > Joinery"), which the
      // import route turns into nested sections, so a template's subgroups
      // arrive as subgroups instead of being flattened. Lines go in the
      // template's own order: the route creates sections as it meets them.
      const lineItems = linesForApply(templateData as any[])
        .map(({ line: item, groupPath }: { line: any; groupPath: string }) => ({
          name: item.name,
          group: groupPath || item.parentGroupName || "",
          description: item.description || "",
          unitType: item.unit || "ea",
          // The quantity the template shows, not 1. A template line with no
          // quantity displays as 0 in the template grid, and applying used to
          // turn it into 1 — so a template of placeholder lines arrived with
          // every line at 1 (#8). An estimate line can't hold a blank quantity
          // (the column is NOT NULL), so blank lands as the 0 you saw.
          quantity: item.quantity ?? 0,
          // By NAME — `{Wall tiles} * 1.1`. The server swaps each name for
          // this project's take-off item of that name; one not measured yet
          // leaves the line waiting at 0 until it is.
          quantityFormula: item.quantityFormula || undefined,
          unitCostExTax: (item.unitPrice ?? 0) / 100, // template stores in cents
          markupPercent: item.markup ?? 0,
          allowance: item.allowance || "None",
          wastagePercent: item.wastagePercent ?? 0,
          type: item.type || "Material",
          costCode: item.costCodeTitle || "",
          // Carried from the template (#18). A line written before templates
          // stored these applies as it always did: visible, shown as a price.
          proposalVisible: item.proposalVisible ?? true,
          shownAs: item.shownAs || "price",
          // Assemblies: components arrive straight after their assembly line
          // (linesForApply), flagged as sub-items so the route hangs them under
          // it, with the link to the Library assembly. The server checks every
          // id belongs to this company before keeping it.
          isSubItem: !!item.parentItemId,
          assemblyId: item.assemblyId || undefined,
          assemblyVersion: item.assemblyVersion ?? undefined,
          assemblyComponentId: item.assemblyComponentId || undefined,
          assemblyQtyMode: item.assemblyQtyMode || undefined,
          assemblyQtyFactor: item.assemblyQtyFactor ?? undefined,
          assemblyQtyOverridden: item.assemblyQtyOverridden ?? undefined,
          // Named inputs (phase 3): the line's values, take-off links by NAME.
          assemblyQtyFormula: item.assemblyQtyFormula || undefined,
          assemblyQtyLabel: item.assemblyQtyLabel || undefined,
          assemblyInputs: Array.isArray(item.assemblyInputs) ? item.assemblyInputs : undefined,
        }));
      if (lineItems.length === 0) throw new Error("This template has no line items to import.");
      // The template's group rows carry what a line can't: the group's
      // description and its default cost code. The import route only ever built
      // groups from the names on lines, so neither reached the estimate.
      const groupDetails = templateData
        .filter((g: any) => g.isGroup && g.name)
        .map((g: any) => ({
          name: g.name,
          description: g.description || null,
          defaultCostCode: g.costCodeId || null,
        }));
      return await apiRequest(`/api/estimates/${effectiveEstimateId}/items/import`, "POST", {
        items: lineItems,
        groups: groupDetails,
      });
    },
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "groups"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      setIsTemplatePickerOpen(false);
      setTemplateSearch("");
      toast(templateLoadedToast(result?.takeoff));
    },
    onError: (error: any) => {
      toast({ title: "Failed to load template", description: error.message, variant: "destructive" });
    },
  });

  // Get tax rate from company settings (default to 10% if not set)
  const taxRate = companySettings?.taxRate ? parseFloat(companySettings.taxRate.toString()) : 10;

  // Save view preferences mutation
  const saveViewPreferencesMutation = useMutation({
    mutationFn: async (preferences: { columns: ColumnConfig[]; filterType: string; filterStatus: string; filterGroup: string }) => {
      return await apiRequest("/api/user-view-preferences", "POST", {
        viewKey: "estimate_detail",
        preferences,
      });
    },
  });

  // Filter state (declared here so preferences can set them)
  const [filterType, setFilterType] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  // The box updates on every key; the grid filters a beat behind, so typing
  // never waits on hundreds of rows re-filtering.
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Assembly picker (AssemblyPickerDialog)
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);
  
  // Undo / redo / History popover: server-side history (revamp PR 4).
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  // Item action handlers
  const handleDuplicateItem = async (itemId: string) => {
    if (!effectiveEstimateId) return;
    
    try {
      const result = await apiRequest(`/api/estimate-items/${itemId}/duplicate`, 'POST', {});
      
      await queryClient.refetchQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'items'] });
      await queryClient.refetchQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'summary'] });
      
      toast({
        title: "Item duplicated",
        description: "Successfully duplicated the item",
      });
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to duplicate item",
        variant: "destructive",
      });
    }
  };
  
  // Keyboard shortcuts (G = group, U = ungroup, D = duplicate)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in input/textarea
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
        return;
      }
      
      // G = Group selected items
      if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        if (selectedItems.size > 0 && !estimate?.isLocked) {
          setIsAddGroupOpen(true);
          toast({
            title: "Group Selected Items",
            description: `Creating group with ${selectedItems.size} items`,
          });
        }
      }
      
      // U = Ungroup selected items (remove from group)
      if (e.key === 'u' || e.key === 'U') {
        e.preventDefault();
        if (selectedItems.size > 0 && !estimate?.isLocked) {
          // Move selected items to "no group"
          setBulkActionGroup('none');
          setIsBulkGroupDialogOpen(true);
          toast({
            title: "Ungroup Items",
            description: `Moving ${selectedItems.size} items out of their groups`,
          });
        }
      }
      
      // D = Duplicate selected
      if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        if (selectedItems.size === 1 && !estimate?.isLocked) {
          const itemId = Array.from(selectedItems)[0];
          handleDuplicateItem(itemId);
        }
      }
      
      // Enter = Edit first selected item
      if (e.key === 'Enter' && selectedItems.size === 1 && !estimate?.isLocked) {
        e.preventDefault();
        const itemId = Array.from(selectedItems)[0];
        setEditingItemId(itemId);
        setIsEditDialogOpen(true);
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedItems, estimate?.isLocked, handleDuplicateItem, setEditingItemId, setIsEditDialogOpen, setBulkActionGroup, setIsBulkGroupDialogOpen]);

  // Mutation for updating individual group properties (including parentGroupId)
  const updateGroupMutation = useMutation({
    mutationFn: async ({ groupId, updates }: { groupId: string; updates: { parentGroupId?: string | null; order?: number; status?: string; proposalVisible?: boolean; description?: string | null } }) => {
      return apiRequest(`/api/estimate-groups/${groupId}`, "PATCH", updates);
    },
    onMutate: async ({ groupId, updates }) => {
      // Cancel outgoing refetches to prevent snap-back
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "groups"] });
      
      // Snapshot previous groups for rollback
      const previousGroups = queryClient.getQueryData(["/api/estimates", effectiveEstimateId, "groups"]) as any[];
      
      // Optimistically update cache IMMEDIATELY
      queryClient.setQueryData(
        ["/api/estimates", effectiveEstimateId, "groups"],
        (old: any) => {
          if (!Array.isArray(old)) return old;
          
          return old.map(group => {
            if (group.id === groupId) {
              return {
                ...group,
                ...updates
              };
            }
            return group;
          });
        }
      );
      
      return { previousGroups };
    },
    onSuccess: () => {
      // NO TOAST - keeps operations fast and silent
      // NO REFETCH - optimistic update is already applied
    },
    onError: (error: any, variables, context) => {
      // Rollback to previous state
      if (context?.previousGroups) {
        queryClient.setQueryData(
          ["/api/estimates", effectiveEstimateId, "groups"],
          context.previousGroups
        );
      }
      
      toast({
        title: "Failed to update group",
        description: error?.message || "Could not update group. Please try again.",
        variant: "destructive",
      });
      
      // Refetch on error to restore server state
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "groups"] });
    },
  });

  const applyGroupCostCodeMutation = useMutation({
    mutationFn: async (groupId: string) => {
      return apiRequest(`/api/estimate-groups/${groupId}/apply-cost-code`, "POST", {});
    },
    onSuccess: (data: any, groupId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      toast({
        title: "Applied to all items",
        description: `Updated ${data?.updated ?? 0} item${(data?.updated ?? 0) !== 1 ? 's' : ''} with cost code/category.`,
      });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to apply",
        description: error?.message || "Could not apply cost code/category to items.",
        variant: "destructive",
      });
    },
  });

  const updateFullGroupMutation = useMutation({
    mutationFn: async ({ groupId, data }: { groupId: string; data: any }) => {
      return apiRequest(`/api/estimate-groups/${groupId}`, "PATCH", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "groups"] });
      setIsAddGroupOpen(false);
      setEditingGroupId(null);
      groupForm.reset(BLANK_GROUP_FORM);
      toast({ title: "Group updated successfully." });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to update group",
        description: error?.message || "Could not update group.",
        variant: "destructive",
      });
    },
  });

  // Handle drag end for reordering items, groups, and cross-group moves
  // One way to move anything in the tree: drag, Move to…, keyboard.
  const treeMove = useEstimateTreeMove(effectiveEstimateId, { locked: !!estimate?.isLocked });
  const estimateHistory = useEstimateHistory(effectiveEstimateId, { locked: !!estimate?.isLocked, listOpen: isHistoryOpen });
  const outlineMap = useMemo(() => treeOutlineNumbers(groups as any), [groups]);
  const [moveToSubject, setMoveToSubject] = useState<{ id: string; type: 'group' | 'line'; name: string } | null>(null);
  const openMoveGroupTo = (groupId: string) => {
    const g = groups.find((x) => x.id === groupId);
    if (g) setMoveToSubject({ id: g.id, type: 'group', name: g.name });
  };
  const openMoveItemTo = (itemId: string) => {
    const it = items.find((x) => x.id === itemId);
    if (it) setMoveToSubject({ id: it.id, type: 'line', name: it.name });
  };

  const [filterGroup, setFilterGroup] = useState<string>('all');

  // Resizing state
  // Resizing is shared with the template page. Finishing a drag marks the
  // layout as the user's, which the debounced save below picks up.
  const markColumnsModified = React.useCallback(() => { hasUserModifiedRef.current = true; }, []);
  const { resizingColumn, startResize: startColumnResize } = useColumnResize(setColumns, markColumnsModified);

  // Auto-save preferences when columns or filters change (after user modifies them)
  useEffect(() => {
    // Skip save if user hasn't made any modifications (prevents save on initial load)
    if (!hasUserModifiedRef.current) {
      return;
    }
    
    if (preferencesLoaded && effectiveEstimateId && !isNewEstimate && !resizingColumn) {
      const timer = setTimeout(() => {
        saveViewPreferencesMutation.mutate({
          columns,
          filterType,
          filterStatus,
          filterGroup,
        });
      }, 1000); // Debounce for 1 second
      return () => clearTimeout(timer);
    }
  }, [columns, filterType, filterStatus, filterGroup, effectiveEstimateId, preferencesLoaded, isNewEstimate, resizingColumn]);

  // Early validation - show error if invalid ID for non-new estimates
  if (!effectiveEstimateId && !isNewEstimate) {
    return <div>Invalid estimate ID</div>;
  }

  // Fetch all projects for project selection
  const { data: projects = [], isLoading: projectsLoading } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
    enabled: isNewEstimate && !effectiveProjectId,
  });

  // Fetch estimate statuses from field settings
  const { data: estimateStatusCategory } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/estimate.status"],
  });
  const estimateStatuses = estimateStatusCategory?.options?.filter(o => o.isActive) ?? [];

  // Mutation for creating new estimate
  const createEstimateMutation = useMutation({
    mutationFn: async (data: { name: string; projectId: string }) => {
      return await apiRequest(`/api/estimates`, "POST", data);
    },
    onSuccess: async (newEstimate) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      toast({
        title: "Success",
        description: "New estimate created successfully.",
      });

      if (user?.id) {
        logActivity({
          projectId: newEstimate.projectId,
          userId: user.id,
          activityType: "estimate",
          action: "created",
          description: `created estimate '${newEstimate.name}'`,
          entityId: newEstimate.id,
          entityName: newEstimate.name,
          metadata: {}
        });
      }

      // Redirect to the newly created estimate
      setLocation(`/estimates/${newEstimate.id}`);
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to create estimate.",
        variant: "destructive",
      });
    },
  });

  // Handler for creating new estimate
  const handleCreateEstimate = () => {
    if (!newEstimateName.trim() || !effectiveProjectId) return;
    
    createEstimateMutation.mutate({
      name: newEstimateName.trim(),
      projectId: effectiveProjectId
    });
  };

  // For new estimates without project ID, show project selection
  if (isNewEstimate && !effectiveProjectId) {
    return (
      <div className="flex h-full flex-col" data-testid="new-estimate-project-picker">

        <div className="h-9 bg-background flex items-center px-2 gap-2 flex-shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 flex-shrink-0"
            onClick={() => setLocation("/estimates")}
            aria-label="Back to Estimates"
            data-testid="button-back-to-estimates"
          >
            <ArrowLeft className="w-3 h-3" />
          </Button>
          <h2 className="text-sm font-semibold">Which project is this estimate for?</h2>
        </div>

        <div className="flex-1 overflow-auto p-2">
          <div className="max-w-2xl mx-auto mt-2">
            {projectsLoading ? (
              <div className="space-y-2" data-testid="project-picker-loading">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="rounded-lg border border-border bg-card p-3 flex items-center gap-3">
                    <div className="w-8 h-8 rounded-md bg-muted animate-pulse flex-shrink-0" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3 bg-muted rounded animate-pulse w-1/3" />
                      <div className="h-2.5 bg-muted rounded animate-pulse w-2/3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : projects.length === 0 ? (
              <EmptyState
                icon={Briefcase}
                title="No projects yet"
                description="An estimate belongs to a project, so create one first."
                action={{
                  label: "Create a project",
                  onClick: () => setLocation("/projects"),
                  icon: Plus,
                  "data-testid": "button-create-first-project",
                }}
                variant="card"
                className="mt-6"
              />
            ) : (
              <div className="space-y-1.5">
                {projects.map((project) => (
                  <Card
                    key={project.id}
                    className="hover-elevate cursor-pointer p-3 flex items-center gap-3"
                    onClick={() => setLocation(`/estimates/new?projectId=${project.id}`)}
                    data-testid={`button-select-project-${project.id}`}
                  >
                    <div
                      className="w-8 h-8 rounded-md flex items-center justify-center flex-shrink-0"
                      style={{ backgroundColor: `${project.color || "#3b82f6"}1A` }}
                    >
                      <ProjectIcon
                        icon={project.icon || "Briefcase"}
                        color={project.color || "#3b82f6"}
                        className="w-4 h-4"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{project.name}</div>
                      {project.description ? (
                        <div className="text-data text-muted-foreground line-clamp-1">
                          {project.description}
                        </div>
                      ) : null}
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/50 flex-shrink-0" />
                  </Card>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Mutation for updating estimate assignees
  const updateAssigneesMutation = useMutation({
    mutationFn: async (assigneeIds: string[]) => {
      return await apiRequest(`/api/estimates/${effectiveEstimateId}`, "PATCH", { assigneeIds });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      toast({
        title: "Success",
        description: "Assignees updated successfully.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to update assignees.",
        variant: "destructive",
      });
    },
  });

  // Mutation for updating estimate name
  const updateEstimateMutation = useMutation({
    mutationFn: async (data: { name: string }) => {
      return await apiRequest(`/api/estimates/${effectiveEstimateId}`, "PATCH", data);
    },
    onSuccess: async (updatedEstimate) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      toast({
        title: "Success",
        description: "Estimate name updated successfully.",
      });

      if (updatedEstimate.projectId && user?.id) {
        logActivity({
          projectId: updatedEstimate.projectId,
          userId: user.id,
          activityType: "estimate",
          action: "updated",
          description: `updated estimate '${updatedEstimate.name}'`,
          entityId: updatedEstimate.id,
          entityName: updatedEstimate.name,
          metadata: {}
        });
      }
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to update estimate name.",
        variant: "destructive",
      });
      // Reset to original name on error
      setEditingName(estimate?.name || "");
    },
  });

  // Mutation for updating markup percentage
  const updateMarkupMutation = useMutation({
    mutationFn: async (data: { projectMarkupPercent: number }) => {
      return await apiRequest(`/api/estimates/${effectiveEstimateId}`, "PATCH", data);
    },
    // Optimistically apply the new margin to the estimate AND recompute the
    // summary locally, so the % chip and the totals update instantly instead of
    // waiting ~5s for the server round-trip (which caused the flicker/revert).
    onMutate: async (data) => {
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", effectiveEstimateId] });
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      const prevEstimate = queryClient.getQueryData(["/api/estimates", effectiveEstimateId]);
      const prevSummary = queryClient.getQueryData(["/api/estimates", effectiveEstimateId, "summary"]);
      queryClient.setQueryData(["/api/estimates", effectiveEstimateId], (old: any) =>
        old ? { ...old, projectMarkupPercent: data.projectMarkupPercent } : old,
      );
      const currentItems = queryClient.getQueryData<EstimateItem[]>(["/api/estimates", effectiveEstimateId, "items"]);
      if (currentItems) {
        const s = computeEstimateSummary(currentItems as any, {
          projectMarkupPercent: data.projectMarkupPercent,
          taxRate: estimate?.taxRate ?? 10,
          estimateId: effectiveEstimateId,
        });
        queryClient.setQueryData(["/api/estimates", effectiveEstimateId, "summary"], s);
      }
      return { prevEstimate, prevSummary };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
    },
    onError: (error: any, _vars, context: any) => {
      // Roll back the optimistic estimate + summary.
      if (context?.prevEstimate) queryClient.setQueryData(["/api/estimates", effectiveEstimateId], context.prevEstimate);
      if (context?.prevSummary) queryClient.setQueryData(["/api/estimates", effectiveEstimateId, "summary"], context.prevSummary);
      toast({
        title: "Error",
        description: error.message || "Failed to update margin.",
        variant: "destructive",
      });
      setEditingMarkup(estimate?.projectMarkupPercent?.toString() || "0");
    },
  });

  /**
   * Cost codes have their own writer because they are the one field that stays
   * editable on a CONTRACTED estimate — see the route for why. Going through
   * updateItemMutation would hit the locked-estimate guard and 409.
   */
  const costCodeMutation = useMutation({
    mutationFn: async ({ itemIds, costCode }: { itemIds: string[]; costCode: string | null }) => {
      return await apiRequest(`/api/estimates/${effectiveEstimateId}/items/cost-code`, "PATCH", { itemIds, costCode });
    },
    onMutate: async ({ itemIds, costCode }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      const previousItems = queryClient.getQueryData<EstimateItem[]>(["/api/estimates", effectiveEstimateId, "items"]);
      const ids = new Set(itemIds);
      queryClient.setQueryData<EstimateItem[]>(
        ["/api/estimates", effectiveEstimateId, "items"],
        (old) => old?.map((i) => (ids.has(i.id) ? { ...i, costCode: costCode ?? null } as EstimateItem : i)),
      );
      return { previousItems };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
    },
    onError: (error: any, _vars, context: any) => {
      if (context?.previousItems) {
        queryClient.setQueryData(["/api/estimates", effectiveEstimateId, "items"], context.previousItems);
      }
      toast({
        title: "Couldn't set the cost code",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const bulkMarkupMutation = useMutation({
    mutationFn: async ({ itemIds, markupPercent }: { itemIds: string[]; markupPercent: number }) => {
      return await apiRequest(`/api/estimates/${effectiveEstimateId}/items/bulk-markup`, "PATCH", { itemIds, markupPercent });
    },
    onSuccess: (_, { itemIds }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      setIsBulkMarkupDialogOpen(false);
      setSelectedItems(new Set());
      toast({
        title: "Markup updated",
        description: `Updated markup for ${itemIds.length} item${itemIds.length !== 1 ? 's' : ''}.`,
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to update markup.",
        variant: "destructive",
      });
    },
  });

  // Mutation for adding estimate items with optimistic updates
  const addItemMutation = useMutation({
    mutationFn: async (data: InsertEstimateItem) => {
      return await apiRequest(`/api/estimates/${effectiveEstimateId}/items`, "POST", data);
    },
    onMutate: async (newItem) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      
      // Snapshot the previous value
      const previousItems = queryClient.getQueryData(["/api/estimates", effectiveEstimateId, "items"]);
      
      // estimate_items stores DOLLARS (not cents). The optimistic row must use
      // the SAME units the grid reads, or the new line flashes 100× its real
      // values until the refetch lands.
      const optimisticItem = {
        ...newItem,
        id: `temp-${Date.now()}`,
        createdAt: new Date(),
        updatedAt: new Date(),
        unitCostExTax: typeof newItem.unitCostExTax === 'number' ? newItem.unitCostExTax : 0,
        quantity: typeof newItem.quantity === 'number' ? newItem.quantity : 1,
      };
      
      queryClient.setQueryData(["/api/estimates", effectiveEstimateId, "items"], (old: any) => {
        return old ? [...old, optimisticItem] : [optimisticItem];
      });
      
      return { previousItems };
    },
    onSuccess: (data: any) => {
      // Capture the real id BEFORE invalidation for ALL add paths.
      // The items-change useEffect fires once the refetch replaces the
      // optimistic item, finds this id, and sets editingCell → autoFocus.
      if (data?.id) {
        pendingAutoFocusItemId.current = data.id;
      }
      const wasInlineAdd = pendingInlineAddRef.current;
      pendingInlineAddRef.current = false;
      // Close dialog only on success (no-op when dialog isn't open)
      setIsAddItemOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      if (!wasInlineAdd) {
        // Show confirmation toast for dialog-based adds; inline-add is silent.
        toast({
          title: "Success",
          description: "Estimate item added successfully.",
        });
      }
    },
    onError: (error: any, variables, context) => {
      // Rollback on error
      if (context?.previousItems) {
        queryClient.setQueryData(["/api/estimates", effectiveEstimateId, "items"], context.previousItems);
      }
      pendingInlineAddRef.current = false;
      // Dialog stays open with form data intact
      toast({
        title: "Error",
        description: error.message || "Failed to add estimate item.",
        variant: "destructive",
      });
    },
  });

  // Mutation for adding estimate groups
  const addGroupMutation = useMutation({
    mutationFn: async (data: InsertEstimateGroup) => {
      return await apiRequest(`/api/estimates/${effectiveEstimateId}/groups`, "POST", data);
    },
    onSuccess: (created: EstimateGroup | null) => {
      // Show the new group at once — including the first group of an empty
      // estimate — rather than waiting on the refetch below.
      if (created?.id) {
        queryClient.setQueryData<EstimateGroup[]>(["/api/estimates", effectiveEstimateId, "groups"], (old) =>
          Array.isArray(old) ? (old.some((g) => g.id === created.id) ? old : [...old, created]) : [created],
        );
      }
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "groups"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      setIsAddGroupOpen(false);
      groupForm.reset(BLANK_GROUP_FORM);
      toast({
        title: "Success",
        description: "Estimate group added successfully.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to add estimate group.",
        variant: "destructive",
      });
    },
  });

  // ── Estimate workflow mutations: Draft → Approved → Contract ────────────
  // After a successful status change, the toast offers a "Recalculate budget"
  // action so users can pull the new Contract estimate's totals into the
  // Budget page without leaving the estimate.
  const recalcBudgetForCurrentProject = async () => {
    const projectId = estimate?.projectId;
    if (!projectId) return;
    try {
      await apiRequest(`/api/projects/${projectId}/budget/calculate`, "POST", {});
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/budget`] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "cost-summary"] });
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/budget-line-items`] });
      toast({ title: "Budget recalculated" });
    } catch (e: any) {
      toast({ title: "Recalculate failed", description: e?.message || "Try again from the Budget page.", variant: "destructive" });
    }
  };

  const offerBudgetRecalc = (title: string) => {
    toast({
      title,
      description: "Update the project budget to reflect this change.",
      action: (
        <ToastAction altText="Recalculate budget" onClick={recalcBudgetForCurrentProject}>
          Recalculate budget
        </ToastAction>
      ),
    });
  };

  const invalidateEstimateAndProject = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId] });
    queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
    if (estimate?.projectId) {
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${estimate.projectId}/estimates`] });
    }
  };

  // Stage 1 — Approve. Promotes the chosen revision to the project's selected
  // (live) estimate and stamps its canonical total onto contractPrice, but
  // leaves it UNLOCKED so it stays editable and the contract price tracks edits.
  // Recalculates the budget line items and labour-hours budget on the server.
  const approveMutation = useMutation({
    mutationFn: async (estimateId?: string) => {
      const id = estimateId ?? effectiveEstimateId;
      return apiRequest(`/api/estimates/${id}/approve`, "POST");
    },
    onSuccess: (data: any) => {
      if (data?.estimate?.id) applyEstimateUpdate(queryClient, data.estimate);
      invalidateEstimateAndProject();
      if (estimate?.projectId) {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", estimate.projectId] });
        queryClient.invalidateQueries({ queryKey: [`/api/projects/${estimate.projectId}/budget`] });
        queryClient.invalidateQueries({ queryKey: ["/api/projects", estimate.projectId, "cost-summary"] });
        queryClient.invalidateQueries({ queryKey: [`/api/projects/${estimate.projectId}/budget-line-items`] });
        queryClient.invalidateQueries({ queryKey: [`/api/projects/${estimate.projectId}/labour-hours-budget`] });
      }
      const warnings: string[] = data?.recalcWarnings ?? [];
      toast({
        title: "Estimate approved",
        description: warnings.length
          ? `This is now the live estimate — still editable, with the contract price tracking your edits. Recalc warnings: ${warnings.join(", ")}.`
          : "This is now the live estimate — still editable, with the contract price tracking your edits.",
      });
    },
    onError: (error: any) => toast({ title: "Error", description: error.message || "Failed to approve estimate.", variant: "destructive" }),
  });

  // Stage 2 — Mark as Contract. Locks the approved estimate as the signed
  // contract: freezes the contract price and makes the estimate (and the
  // downstream Costings) read-only until reverted.
  const contractMutation = useMutation({
    mutationFn: async (estimateId?: string) => {
      const id = estimateId ?? effectiveEstimateId;
      return apiRequest(`/api/estimates/${id}/contract`, "POST");
    },
    onSuccess: (data: any) => {
      if (data?.estimate?.id) applyEstimateUpdate(queryClient, data.estimate);
      invalidateEstimateAndProject();
      if (estimate?.projectId) {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", estimate.projectId] });
        queryClient.invalidateQueries({ queryKey: [`/api/projects/${estimate.projectId}/budget`] });
        queryClient.invalidateQueries({ queryKey: ["/api/projects", estimate.projectId, "cost-summary"] });
        queryClient.invalidateQueries({ queryKey: [`/api/projects/${estimate.projectId}/budget-line-items`] });
        queryClient.invalidateQueries({ queryKey: [`/api/projects/${estimate.projectId}/labour-hours-budget`] });
      }
      const warnings: string[] = data?.recalcWarnings ?? [];
      toast({
        title: "Marked as contract",
        description: warnings.length
          ? `The contract price is now locked and this estimate is read-only. Recalc warnings: ${warnings.join(", ")}.`
          : "The contract price is now locked and this estimate is read-only.",
      });
    },
    onError: (error: any) => toast({ title: "Error", description: error.message || "Failed to mark as contract.", variant: "destructive" }),
  });

  const revertMutation = useMutation({
    mutationFn: async ({ target, id }: { target: "draft" | "approved"; id?: string }) =>
      apiRequest(`/api/estimates/${id ?? effectiveEstimateId}/revert`, "POST", { target }),
    onSuccess: (data: any) => {
      if (data?.id) applyEstimateUpdate(queryClient, data);
      invalidateEstimateAndProject();
      if (estimate?.projectId) {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", estimate.projectId] });
      }
      offerBudgetRecalc("Estimate reverted");
    },
    onError: (error: any) => toast({ title: "Error", description: error.message || "Failed to revert estimate.", variant: "destructive" }),
  });

  // Manual lock — freezes an estimate's content so it can be sent knowing it
  // won't drift afterwards. This is the same snapshot "New revision" takes of
  // the revision it branches from, without having to branch. A CONTRACT
  // estimate is excluded: its lock is owned by the lifecycle and paired with a
  // frozen contract price, so it is released only via Revert to Approved.
  const lockMutation = useMutation({
    mutationFn: async (estimateId?: string) =>
      apiRequest(`/api/estimates/${estimateId ?? effectiveEstimateId}/lock`, "POST"),
    onSuccess: (data: any) => {
      if (data?.id) applyEstimateUpdate(queryClient, data);
      invalidateEstimateAndProject();
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "versions"] });
      toast({
        title: "Estimate locked",
        description: "The pricing is frozen. Unlock it if you need to make changes.",
      });
    },
    onError: (error: any) =>
      toast({ title: "Couldn't lock", description: error.message || "Failed to lock estimate.", variant: "destructive" }),
  });

  // Unlock takes an admin and a reason (revamp §1.2); the server logs both.
  const [unlockDialogOpen, setUnlockDialogOpen] = useState(false);
  const [isRevPickerOpen, setIsRevPickerOpen] = useState(false);
  const isAdminUser = !!(user as any)?.isAdminLike;
  const unlockMutation = useMutation({
    mutationFn: async ({ reason }: { reason: string }) =>
      apiRequest(`/api/estimates/${effectiveEstimateId}/unlock`, "POST", { reason }),
    onSuccess: (data: any) => {
      if (data?.id) applyEstimateUpdate(queryClient, data);
      invalidateEstimateAndProject();
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "versions"] });
      setUnlockDialogOpen(false);
      toast({ title: "Estimate unlocked", description: "It's editable again. The reason is in the activity log." });
    },
    onError: (error: any) =>
      toast({ title: "Couldn't unlock", description: String(error?.message ?? "Failed to unlock estimate.").replace(/^\d{3}:\s*/, ""), variant: "destructive" }),
  });

  const createVersionMutation = useMutation({
    mutationFn: async (sourceId?: string) => {
      const id = sourceId ?? effectiveEstimateId;
      const res = await apiRequest(`/api/estimates/${id}/version`, "POST");
      return res as unknown as Estimate;
    },
    onSuccess: (newVersion: Estimate) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      toast({ title: "New revision created", description: `${getRevLabel(newVersion.version)} is ready.` });
      setLocation(`/projects/${newVersion.projectId}/estimates/${newVersion.id}`);
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to create new revision.", variant: "destructive" });
    },
  });

  const renameRevisionMutation = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      return await apiRequest(`/api/estimates/${id}`, "PATCH", { name });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "versions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId] });
      toast({ title: "Revision renamed" });
    },
    onError: () => toast({ title: "Error", description: "Failed to rename.", variant: "destructive" }),
  });

  // setAsContractMutation removed: the single Approve action below now does
  // both promote-to-contract AND project.selectedEstimateId / contractPrice
  // / budget / labour-hours recalcs atomically on the server.

  // Approve confirmation dialog state. The dialog is wired to the per-row
  // 3-dot menu in the revisions popover (and to the Approve action in the
  // options popover for the active revision). Confirm calls
  // approveMutation.mutate(id).
  const [approveDialogRevisionId, setApproveDialogRevisionId] = useState<string | null>(null);

  // "Mark as Contract" confirmation dialog state (stage 2). Confirm calls
  // contractMutation.mutate(id), which locks + freezes the contract price.
  const [contractDialogRevisionId, setContractDialogRevisionId] = useState<string | null>(null);

  // Generic confirmation dialog (replaces native confirm() calls).
  const [confirmAction, setConfirmAction] = useState<{ title: string; description?: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);

  // Summary for the revision being marked as the contract — so the confirm
  // dialog can show the exact ex-GST + inc-GST totals that will be frozen.
  // Works for any target revision (per-row menu or the current estimate).
  const { data: contractDialogSummary } = useQuery<EstimateSummary>({
    queryKey: ["/api/estimates", contractDialogRevisionId, "summary"],
    enabled: contractDialogRevisionId !== null,
  });
  // Pre-flight: costed lines with no cost code. They still count in the
  // contract, but land in Uncategorised on the Budget and Forecast.
  const { data: contractPreflight, isFetching: contractPreflightLoading } = useQuery<ContractPreflight>({
    queryKey: ["/api/estimates", contractDialogRevisionId, "contract-preflight"],
    enabled: contractDialogRevisionId !== null,
    staleTime: 0,
  });
  const uncodedForContract = contractPreflight?.uncodedCount ?? 0;

  // Archive confirmation dialog state. Archiving sets the estimate's status
  // to "archived" via PATCH. We gate it behind a confirmation dialog so the
  // status change is deliberate (mirrors the Approve flow).
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
  const archiveMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/estimates/${effectiveEstimateId}`, "PATCH", { status: "archived" });
    },
    onSuccess: (data: any) => {
      // Write the new status into every cached copy — invalidating alone left
      // the header and list saying the old status (revamp §1.2).
      if (data?.id) applyEstimateUpdate(queryClient, data);
      invalidateEstimateAndProject();
      setArchiveDialogOpen(false);
      toast({ title: "Estimate archived" });
    },
    onError: (error: any) => toast({
      title: "Error",
      description: error.message || "Failed to archive estimate.",
      variant: "destructive",
    }),
  });

  // Working-stage status from the pill: Draft / Pricing / Review / Sent.
  const statusMutation = useMutation({
    mutationFn: async (status: string) =>
      apiRequest(`/api/estimates/${effectiveEstimateId}`, "PATCH", { status }),
    onSuccess: (data: any) => {
      if (data?.id) applyEstimateUpdate(queryClient, data);
      invalidateEstimateAndProject();
    },
    onError: (error: any) =>
      toast({ title: "Couldn't change status", description: String(error?.message ?? "Failed to update status.").replace(/^\d{3}:\s*/, ""), variant: "destructive" }),
  });

  // Delete (revamp §1.4): type-DELETE dialog, admins only, never approved or
  // contract. The server enforces both; the menu just doesn't offer it.
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const deleteRevisionMutation = useMutation({
    mutationFn: async (id: string) => {
      return await apiRequest(`/api/estimates/${id}`, "DELETE");
    },
    onSuccess: (_data, deletedId) => {
      setDeleteDialogOpen(false);
      queryClient.removeQueries({ queryKey: ["/api/estimates", deletedId] });
      queryClient.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).includes("estimates"),
      });
      toast({ title: "Revision deleted" });
      if (deletedId === effectiveEstimateId) {
        const other = [...estimateVersions].filter(v => v.id !== deletedId).sort((a, b) => b.version - a.version)[0];
        setLocation(other ? `/projects/${other.projectId}/estimates/${other.id}` : `/projects/${estimate?.projectId}/estimates`);
      }
    },
    onError: (error: any) =>
      toast({ title: "Couldn't delete", description: String(error?.message ?? "Failed to delete revision.").replace(/^\d{3}:\s*/, ""), variant: "destructive" }),
  });

  const [renamingRevisionId, setRenamingRevisionId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // Mutation for toggling group collapse state with optimistic updates
  const toggleGroupCollapseMutation = useMutation({
    mutationFn: async ({ groupId, isCollapsed }: { groupId: string; isCollapsed: boolean }) => {
      return await apiRequest(`/api/estimate-groups/${groupId}`, "PATCH", { isCollapsed });
    },
    onMutate: async ({ groupId, isCollapsed }) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "groups"] });
      
      // Snapshot the previous value
      const previousGroups = queryClient.getQueryData(["/api/estimates", effectiveEstimateId, "groups"]);
      
      // Optimistically update the cache
      queryClient.setQueryData(["/api/estimates", effectiveEstimateId, "groups"], (old: any) => {
        if (!old) return old;
        return old.map((g: any) => g.id === groupId ? { ...g, isCollapsed } : g);
      });
      
      return { previousGroups };
    },
    onError: (error: any, variables, context) => {
      // Rollback on error
      if (context?.previousGroups) {
        queryClient.setQueryData(["/api/estimates", effectiveEstimateId, "groups"], context.previousGroups);
      }
      toast({
        title: "Error",
        description: error.message || "Failed to toggle group collapse state.",
        variant: "destructive",
      });
    },
    // No onSettled - rely on optimistic update to avoid re-renders that disrupt drag-and-drop
  });

  // Mutation for updating estimate items
  const updateItemMutation = useMutation({
    mutationFn: async ({ itemId, data }: { itemId: string; data: Partial<InsertEstimateItem>; editContext?: { itemId: string; field: string; rawValue: string } }) => {
      return await apiRequest(`/api/estimate-items/${itemId}`, "PATCH", data);
    },
    onMutate: async ({ itemId, data }) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      
      // Snapshot the previous value
      const previousItems = queryClient.getQueryData<EstimateItem[]>(["/api/estimates", effectiveEstimateId, "items"]);
      
      // Keep dollar values as-is for optimistic update (cache stores dollars, same as API returns)
      const optimisticData: Record<string, any> = { ...data };
      const before = previousItems?.find((i) => i.id === itemId);
      // Named inputs arrive as [{ key, value, formula }]; the line keeps its
      // snapshot's labels, so merge exactly as the server will.
      if ((data as any).assemblyInputs !== undefined && isAssemblyLine(before)) {
        optimisticData.assemblyInputs = mergeInputEdits((before as any).assemblyInputs, (data as any).assemblyInputs);
      }
      
      // Optimistically update to the new value
      queryClient.setQueryData<EstimateItem[]>(
        ["/api/estimates", effectiveEstimateId, "items"],
        (old) => {
          if (!old) return old;
          const target = old.find(item => item.id === itemId);
          const nextQty = (data as any).quantity;
          // An assembly line's components follow its quantity. The server does
          // the real rescale; this only shows it now instead of after the
          // refetch (several seconds against Neon). Overridden ones stay put.
          const qtyMoved = nextQty !== undefined && !Number.isNaN(Number(nextQty));
          const rescale = isAssemblyLine(target) && (qtyMoved || optimisticData.assemblyInputs !== undefined);
          const lineQty = qtyMoved ? Number(nextQty) : Number(target?.quantity) || 0;
          const lineInputs = optimisticData.assemblyInputs ?? (target as any)?.assemblyInputs;
          return old.map(item => {
            if (item.id === itemId) return { ...item, ...optimisticData };
            if (rescale && item.parentItemId === itemId && (item as any).assemblyQtyMode && !(item as any).assemblyQtyOverridden) {
              const q = componentQuantityOf(
                { mode: (item as any).assemblyQtyMode, factor: (item as any).assemblyQtyFactor, formula: (item as any).assemblyQtyFormula },
                { quantity: lineQty, inputs: lineInputs },
              );
              return q === null ? item : { ...item, quantity: q };
            }
            return item;
          });
        }
      );
      
      // Return context with the previous value
      return { previousItems };
    },
    onSuccess: () => {
      // Only items + summary change on a cell edit. The old broad
      // ["/api/estimates"] invalidation was prefix-matched and refetched the
      // whole estimates list, this estimate, groups, versions, enotes and
      // po-links on every keystroke commit — pure churn.
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      // Linking a line to a take-off item (or unlinking it) changes the
      // "used by" note the take-off list shows against that measurement.
      if (projectId) {
        queryClient.invalidateQueries({
          queryKey: ["/api/projects", projectId, "takeoff/measurement-usage"],
        });
      }
    },
    onError: (error: any, variables, context) => {
      // Rollback to previous value on error
      if (context?.previousItems) {
        queryClient.setQueryData(["/api/estimates", effectiveEstimateId, "items"], context.previousItems);
      }
      // Re-open the cell with the value the user typed so a failed save never
      // silently discards their edit (it used to close the cell before firing,
      // so the typed value was lost and had to be retyped from scratch).
      const ec = (variables as any)?.editContext;
      if (ec) {
        setEditingCell({ itemId: ec.itemId, field: ec.field });
        setEditingValue(String(ec.rawValue ?? ''));
      }
      toast({
        title: "Couldn't save — your edit is still here",
        description: (error?.message || "Failed to update item.") + " Press Enter to try again, or Esc to discard.",
        variant: "destructive",
      });
    },
  });

  // Handlers for inline name editing
  const handleNameEdit = () => {
    if (estimate?.isLocked) {
      toast({
        title: "Locked by the contract",
        description: LOCKED_EDIT_HINT,
      });
      return;
    }
    setEditingName(estimate?.name || "");
    setIsEditingName(true);
  };

  const handleNameSave = () => {
    if (!isEditingName || !estimate) return;
    
    const trimmedName = editingName.trim();
    if (trimmedName === estimate.name) {
      // No changes, just exit edit mode
      setIsEditingName(false);
      return;
    }
    
    if (trimmedName === "") {
      toast({
        title: "Invalid Name",
        description: "Estimate name cannot be empty.",
        variant: "destructive",
      });
      setEditingName(estimate.name);
      return;
    }
    
    // Optimistic update
    setIsEditingName(false);
    updateEstimateMutation.mutate({ name: trimmedName });
  };

  const handleNameCancel = () => {
    setEditingName(estimate?.name || "");
    setIsEditingName(false);
  };

  // Handler to open the edit estimate dialog
  const handleOpenEditEstimateDialog = () => {
    if (!estimate) return;
    setEditEstimateForm({
      name: estimate.name,
      status: estimate.status || "draft"
    });
    setIsEditEstimateDialogOpen(true);
  };

  // Handler to save estimate changes from dialog. Note: "approved" and
  // "archived" status changes are handled inline by the status select
  // (they trigger the Approve / Archive confirmation flows respectively),
  // so they should never reach this save handler — but we guard anyway.
  const handleSaveEstimateEdit = () => {
    if (!estimate) return;
    const updates: { name?: string; status?: string } = {};

    if (editEstimateForm.name.trim() && editEstimateForm.name !== estimate.name) {
      updates.name = editEstimateForm.name.trim();
    }
    if (
      editEstimateForm.status &&
      editEstimateForm.status !== estimate.status &&
      editEstimateForm.status !== "approved" &&
      editEstimateForm.status !== "archived"
    ) {
      updates.status = editEstimateForm.status;
    }

    if (Object.keys(updates).length > 0) {
      updateEstimateMutation.mutate(updates);
    }
    setIsEditEstimateDialogOpen(false);
  };

  // When the user picks "approved" or "archived" inside the Edit Estimate
  // dialog, divert into the proper Approve / Archive confirmation flow
  // instead of saving the status change directly. This keeps the workflow
  // (locking, contract promotion, budget recalc, audit fields) consistent
  // with the Approve / Archive actions in the options menu.
  //
  // Before diverting, we persist any pending name edit so the user doesn't
  // silently lose unsaved changes if they cancel the confirmation dialog.
  const handleEditDialogStatusChange = (value: string) => {
    if (value !== "approved" && value !== "archived") {
      setEditEstimateForm(prev => ({ ...prev, status: value }));
      return;
    }
    if (estimate) {
      const trimmedName = editEstimateForm.name.trim();
      if (trimmedName && trimmedName !== estimate.name) {
        updateEstimateMutation.mutate({ name: trimmedName });
      }
    }
    setIsEditEstimateDialogOpen(false);
    if (value === "approved") {
      setApproveDialogRevisionId(effectiveEstimateId ?? null);
    } else {
      setArchiveDialogOpen(true);
    }
  };

  const handleNameKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleNameSave();
    } else if (e.key === "Escape") {
      e.preventDefault();
      handleNameCancel();
    }
  };

  // Handlers for inline markup editing
  const handleMarkupEdit = () => {
    if (estimate?.isLocked) {
      toast({
        title: "Locked by the contract",
        description: LOCKED_EDIT_HINT,
      });
      return;
    }
    setEditingMarkup(estimate?.projectMarkupPercent?.toString() || "0");
    setIsEditingMarkup(true);
  };

  const handleMarkupSave = () => {
    if (!isEditingMarkup || !estimate) return;
    
    const trimmedMarkup = editingMarkup.trim();
    const markupNumber = parseFloat(trimmedMarkup);
    
    // Validation
    if (trimmedMarkup === "" || isNaN(markupNumber)) {
      toast({
        title: "Invalid Percentage",
        description: "Please enter a valid number for markup percentage.",
        variant: "destructive",
      });
      setEditingMarkup(estimate.projectMarkupPercent?.toString() || "0");
      return;
    }
    
    if (markupNumber < 0 || markupNumber > 100) {
      toast({
        title: "Invalid Range",
        description: "Markup percentage must be between 0 and 100.",
        variant: "destructive",
      });
      setEditingMarkup(estimate.projectMarkupPercent?.toString() || "0");
      return;
    }
    
    if (markupNumber === estimate.projectMarkupPercent) {
      // No changes, just exit edit mode
      setIsEditingMarkup(false);
      return;
    }
    
    // Optimistic update
    setIsEditingMarkup(false);
    updateMarkupMutation.mutate({ projectMarkupPercent: markupNumber });
  };

  const handleMarkupCancel = () => {
    setEditingMarkup(estimate?.projectMarkupPercent?.toString() || "0");
    setIsEditingMarkup(false);
  };

  const handleMarkupKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleMarkupSave();
    } else if (e.key === "Escape") {
      e.preventDefault();
      handleMarkupCancel();
    }
  };

  // Handlers for inline cell editing
  const handleCellEdit = (item: EstimateItem, field: string) => {
    // Callers that seed a keystroke flip this straight after.
    editorEntryRef.current = "replace";
    // Wherever you click is where the keyboard now is, so arrows carry on from
    // there. Set before the lock check: a locked estimate is still navigable.
    setActiveCell({ itemId: item.id, field });

    // The cost code is the exception: it says which bucket a line reports under,
    // not what it costs, so it stays editable once the estimate is a contract.
    // Everything that moves money stays locked. See the /items/cost-code route.
    if (estimate?.isLocked && field !== "costCode") {
      toast({
        title: "Locked by the contract",
        description: LOCKED_EDIT_HINT,
      });
      return;
    }
    
    setEditingCell({ itemId: item.id, field });
    
    // Set initial value based on field type
    switch (field) {
      case 'quantity': {
        // A take-off-backed quantity opens as its formula, in words — editing
        // the number it produced would only throw the link away.
        const formula = (item as any).quantityFormula as string | null | undefined;
        takeoffPicksRef.current = startTakeoffPicks(formula, takeoffNames);
        if (formula) {
          setEditingValue(formulaToDisplay(formula, takeoffNames));
          break;
        }
        // Preserve up to 4 decimals so editing a small fractional qty (e.g.
        // 0.0065) doesn't pre-fill a rounded "0.01" and silently corrupt it.
        setEditingValue(parseFloat(item.quantity.toFixed(4)).toString());
        break;
      }
      case 'unitCostExTax':
        setEditingValue(parseFloat(item.unitCostExTax.toFixed(2)).toString());
        break;
      case 'builderCost':
        // Only ever reached on a flat line (see the cell): the amount IS the
        // line, so it opens with the amount rather than a derived figure.
        setEditingValue(parseFloat(calculatePricingValues(item).builderCost.toFixed(2)).toString());
        break;
      case 'unitCostIncTax':
        const unitCostIncTax = calculatePricingValues(item).unitCostIncTax;
        setEditingValue(parseFloat(unitCostIncTax.toFixed(2)).toString());
        break;
      case 'markup':
      case 'markupPercent':
        // Show markup percentage (10 = 10%)
        setEditingValue(item.markupPercent ?? estimate?.projectMarkupPercent ?? 0);
        break;
      case 'name':
        setEditingValue(item.name);
        break;
      case 'description':
        setEditingValue(item.description || '');
        break;
      case 'costCode':
        setEditingValue(item.costCode || '');
        break;
      case 'costCategoryId':
        setEditingValue((item as any).costCategoryId || '');
        break;
      case 'shownAs':
        setEditingValue(item.shownAs || '');
        break;
      case 'unitType':
        setEditingValue(item.unitType || '');
        break;
      case 'allowance':
        setEditingValue(item.allowance || 'None');
        break;
      default:
        setEditingValue('');
    }
  };

  const handleCellSave = (item: EstimateItem, field: string) => {
    if (!editingCell) return;
    
    // A cell left blank is a cell nobody filled in — the normal case being a
    // line just added, whose cells are all empty until you reach them. Close it
    // quietly and keep the stored value: there is nothing to save, and nothing
    // worth a destructive toast. Only fields that reject blank get this; a
    // description or note is legitimately cleared to empty.
    const rejectsBlank = field === 'quantity' || field === 'unitCostExTax'
      || field === 'unitCostIncTax' || field === 'markupPercent' || field === 'markup'
      || field === 'builderCost' || field === 'name';
    if (rejectsBlank && String(editingValue ?? "").trim() === "") {
      setEditingCell(null);
      return;
    }

    // A quantity that isn't a plain number is an expression over the take-off.
    // It is checked here for a straight answer, then sent as the formula — the
    // server evaluates it again and stores both it and what it came to.
    if (field === 'quantity' && !isPlainNumber(String(editingValue ?? ""))) {
      const text = String(editingValue ?? "").trim();
      // A line waiting for its take-off item opens as `{Wall tiles} * 1.1`,
      // which can't be converted until that item exists. Left as it was, it is
      // simply not an edit — unless an item was picked: choosing between two
      // of the same name changes the link without changing a letter.
      const currentFormula = (item as any).quantityFormula as string | null | undefined;
      if (currentFormula && !takeoffPicksRef.current.touched && text === formulaToDisplay(currentFormula, takeoffNames).trim()) {
        setEditingCell(null);
        return;
      }
      const converted = takeoffTextToFormula(text, takeoffByName, takeoffPicksRef.current);
      if (!converted.ok) {
        toast({ title: "Can't read that quantity", description: converted.error, variant: "destructive" });
        return;
      }
      const preview = evaluateQuantityFormula(converted.formula, takeoffQuantities);
      if (!preview.ok) {
        toast({ title: "Can't work that quantity out", description: preview.error, variant: "destructive" });
        return;
      }
      if (converted.formula === ((item as any).quantityFormula ?? null)) {
        setEditingCell(null);
        return;
      }
      updateItemMutation.mutate({
        itemId: item.id,
        data: { quantityFormula: converted.formula } as any,
      });
      setEditingCell(null);
      return;
    }

    // Validate based on field type
    if (field === 'quantity' || field === 'unitCostExTax' || field === 'unitCostIncTax' || field === 'markupPercent' || field === 'markup' || field === 'builderCost') {
      const numValue = parseFloat(editingValue);
      // Quantity and unit costs may be NEGATIVE (deduction / credit lines) — they
      // net correctly against positive lines. Markup stays non-negative.
      const allowNegative = field === 'quantity' || field === 'unitCostExTax' || field === 'unitCostIncTax'
        || field === 'builderCost';
      if (isNaN(numValue) || (!allowNegative && numValue < 0)) {
        toast({
          title: "Invalid Value",
          description: allowNegative ? "Please enter a valid number." : "Please enter a valid positive number.",
          variant: "destructive",
        });
        // Reset to original value
        if (field === 'unitCostExTax') {
          setEditingValue(parseFloat(item.unitCostExTax.toFixed(2)).toString());
        } else if (field === 'unitCostIncTax') {
          const unitCostIncTax = calculatePricingValues(item).unitCostIncTax;
          setEditingValue(parseFloat(unitCostIncTax.toFixed(2)).toString());
        } else if (field === 'markupPercent' || field === 'markup') {
          setEditingValue(String(item.markupPercent ?? 0));
        } else {
          setEditingValue((item as any)[field]);
        }
        return;
      }
    }
    
    if (field === 'name' && !editingValue.trim()) {
      toast({
        title: "Invalid Name",
        description: "Item name cannot be empty.",
        variant: "destructive",
      });
      setEditingValue(item.name);
      return;
    }
    
    // Prepare update data
    let valueToSave: any;
    let fieldToUpdate = field;
    
    if (field === 'unitCostExTax') {
      // Send actual dollar value to backend (backend will multiply by 100)
      valueToSave = parseFloat(editingValue);
      
      // Skip save if value hasn't meaningfully changed (within 0.0001 tolerance)
      if (Number.isFinite(item.unitCostExTax) && Number.isFinite(valueToSave) && 
          Math.abs(valueToSave - item.unitCostExTax) < 0.0001) {
        setEditingCell(null);
        return;
      }
    } else if (field === 'unitCostIncTax') {
      // Save the inc-GST price exactly as typed. This used to back-calculate
      // ex-GST and round it to the cent, and no cent value of ex reproduces one
      // inc price in eleven — typing $60 stored 54.55 and showed $60.01
      // everywhere (#11). The server remembers the typed price, derives ex-GST
      // from it, and prices the line from what was typed.
      const incTaxValue = parseFloat(editingValue);

      const currentIncTax = calculatePricingValues(item).unitCostIncTax;
      if (Math.abs(incTaxValue - currentIncTax) < 0.0005) {
        setEditingCell(null);
        return;
      }

      valueToSave = incTaxValue;
      fieldToUpdate = 'unitCostIncTax';
    } else if (field === 'builderCost') {
      /* A flat line — a lump sum with no unit cost, which is how an imported
         "Site Clean $454.55" arrives. Its amount lives in priceIncTax and was
         unreachable from the grid: qty and unit cost are 0 on such a line, and
         typing in either of them changed nothing at all. Typing here writes the
         amount, and 0 zeroes the line. */
      const exTax = parseFloat(editingValue);
      const rate = estimate?.taxRate ?? 10;
      valueToSave = round2(exTax * (1 + rate / 100));
      fieldToUpdate = 'priceIncTax';
      if (Math.abs(Number(valueToSave) - Number(item.priceIncTax ?? 0)) < 0.005) {
        setEditingCell(null);
        return;
      }
    } else if (field === 'markupPercent' || field === 'markup') {
      // Save markup as number (supports decimals like 12.5%)
      const markup = parseFloat(editingValue);
      valueToSave = Number.isNaN(markup) ? null : markup;
      fieldToUpdate = 'markupPercent'; // always update the markupPercent field
      
      // Check if value actually changed
      if (valueToSave === (item.markupPercent ?? null)) {
        setEditingCell(null);
        return;
      }
    } else if (field === 'quantity') {
      // Send actual value to backend (backend will multiply by 100)
      valueToSave = parseFloat(editingValue);

      // Check if value actually changed (compare actual to stored cents).
      // A line that was on the take-off always saves, even at the same number:
      // typing the figure by hand is how you take it OFF the take-off, and the
      // server clears the formula on the way through.
      if (
        !(item as any).quantityFormula
        && Math.abs(valueToSave - item.quantity) < 0.0001
      ) {
        setEditingCell(null);
        return;
      }
    } else {
      valueToSave = editingValue;
      if (valueToSave === (item as any)[field]) {
        setEditingCell(null);
        return;
      }
    }
    
    const updateData: Partial<InsertEstimateItem> = {
      [fieldToUpdate]: valueToSave
    };

    // Close the cell optimistically for snappiness, but remember what was typed
    // (in the ORIGINAL field the user was editing) so onError can re-open the
    // cell with their value if the save fails — no more silently-lost edits.
    const rawTyped = editingValue;
    setEditingCell(null);

    updateItemMutation.mutate({
      itemId: item.id,
      data: updateData,
      editContext: { itemId: item.id, field, rawValue: rawTyped },
    });
  };

  /**
   * A catalogue item was picked from the name cell's typeahead.
   *
   * Writes the name, unit, unit cost and the provenance link in ONE patch — the
   * server recomputes the cached price from whatever the patch contains, so
   * splitting these across mutations would briefly price the line at the old cost.
   */
  const handlePriceListSelect = (item: EstimateItem, picked: PriceListLookupItem) => {
    setEditingCell(null);
    setEditingValue('');
    updateItemMutation.mutate({
      itemId: item.id,
      data: priceListItemToLineFields(picked, { allowedUnits: estimateUnitNames }) as Partial<InsertEstimateItem>,
    });
    toast(priceListSelectToast(picked, estimateUnitNames));
  };

  /**
   * An assembly was picked from the name cell's typeahead: this line becomes the
   * assembly line, where it sits, with the components dropped in under it. A
   * quantity already on the line carries over (the server decides that).
   */
  const assemblyIntoLineMutation = useMutation({
    mutationFn: ({ item, assembly }: { item: EstimateItem; assembly: AssemblyWithComponents }) =>
      apiRequest(`/api/estimates/${effectiveEstimateId}/assemblies`, "POST", { assemblyId: assembly.id, intoItemId: item.id }),
    // The round trip is a couple of seconds on Neon; show the picked name at once
    // rather than the old one. Components appear when the refetch lands.
    onMutate: ({ item, assembly }) => {
      queryClient.setQueryData<EstimateItem[]>(["/api/estimates", effectiveEstimateId, "items"], (old) =>
        old?.map((i) => i.id === item.id
          ? { ...i, name: assembly.name, assemblyId: assembly.id, unitType: assembly.unitType, unitCostExTax: 0, priceIncTax: 0, priceListItemId: null }
          : i));
    },
    onSuccess:(lines: unknown[], { assembly }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId] });
      const n = Math.max(0, (lines?.length ?? 1) - 1);
      toast({
        title: `${assembly.name} added`,
        description: `${n} component${n === 1 ? "" : "s"} under this line, hidden from the client. Change its quantity and they rescale.`,
      });
    },
    onError: (e: Error) => toast({ title: "Couldn't add the assembly", description: e.message, variant: "destructive" }),
  });
  const handleAssemblySelect = (item: EstimateItem, assembly: AssemblyWithComponents) => {
    setEditingCell(null);
    setEditingValue('');
    assemblyIntoLineMutation.mutate({ item, assembly });
  };

  /** The units this estimate's own Field Settings list actually offers. */
  const estimateUnitNames = useMemo(
    () => (estimateItemUnitCategory?.options ?? []).map(o => o.name).filter(Boolean) as string[],
    [estimateItemUnitCategory],
  );

  /**
   * The dialog equivalent of handlePriceListSelect: fill the form from the catalogue
   * instead of patching the row. Nothing is saved until the dialog is submitted, so
   * a mis-click here is undone by cancelling, not by a second edit.
   */
  const applyPriceListItemToForm = (
    target: UseFormReturn<z.infer<typeof addItemFormSchema>>,
    picked: PriceListLookupItem,
  ) => {
    const fields = priceListItemToLineFields(picked, { allowedUnits: estimateUnitNames });
    const opts = { shouldDirty: true } as const;
    target.setValue('name', fields.name, opts);
    if (fields.unitType) target.setValue('unitType', fields.unitType, opts);
    target.setValue('unitCostExTax', fields.unitCostExTax, opts);
    if (fields.costCode) target.setValue('costCode', fields.costCode, opts);
    target.setValue('priceListItemId', picked.id, opts);
    toast(priceListSelectToast(picked, estimateUnitNames));
  };

  const handleCellCancel = () => {
    setEditingCell(null);
    setEditingValue('');
  };

  // Define editable fields in order for Tab navigation
  /**
   * Columns you can act on, and what Enter does there. Everything else
   * (builder cost, amounts, tax — all computed) is skipped by the cursor.
   *
   * "edit" opens an editor. "toggle" activates the cell's own control, which
   * is how the status / shown-as / allowance chips already cycle on click.
   */
  const INTERACTIVE_COLUMNS: Record<string, 'edit' | 'toggle'> = {
    costCode: 'edit',
    type: 'toggle',
    item: 'edit',
    description: 'edit',
    status: 'toggle',
    proposalVisible: 'toggle',
    shownAs: 'toggle',
    allowance: 'toggle',
    quantity: 'edit',
    unitType: 'edit',
    unitCostExTax: 'edit',
    unitCostIncTax: 'edit',
    markup: 'edit',
  };

  /**
   * Cells you type into, as opposed to the dropdown cells (cost code, unit,
   * type) that store an id or a listed option. Paste and "insert & next cell"
   * only open these for typing.
   */
  const TYPED_FIELDS = new Set(['name', 'description', 'quantity', 'unitCostExTax', 'unitCostIncTax', 'markup']);

  /** The field a column edits — only the item column differs from its id. */
  const fieldForColumn = (columnId: string) => (columnId === 'item' ? 'name' : columnId);

  /**
   * The cursor walks the columns in the order they are actually drawn, not a
   * hardcoded list. The old list ran name → quantity → unit → unit cost →
   * markup → cost code → description, which jumps back and forth across the
   * table and skips every chip.
   */
  const navigableColumns = (): string[] =>
    columns.filter(c => c.visible && INTERACTIVE_COLUMNS[c.id]).map(c => c.id);

  const editableFields = ['name', 'quantity', 'unitType', 'unitCostExTax', 'builderCost', 'markup', 'costCode', 'description'];

  /**
   * Every visible row, top to bottom, exactly as the grid draws it: ungrouped
   * items first, then each expanded group's items, with sub-items following
   * their parent. Collapsed groups are skipped because you can't see them.
   * Tab traversal and the cell cursor both walk this.
   */
  const getVisibleItemsInOrder = (): EstimateItem[] => {
    const { sortedGroups, groupedItems, ungroupedItems } = organizeItemsByGroups();
    const ordered: EstimateItem[] = [];
    const pushWithSubItems = (i: EstimateItem) => {
      ordered.push(i);
      items.filter(sub => sub.parentItemId === i.id).forEach(sub => ordered.push(sub));
    };
    ungroupedItems.forEach(pushWithSubItems);
    sortedGroups.forEach(group => {
      if (!group.isCollapsed && groupedItems[group.id]) {
        groupedItems[group.id].forEach(pushWithSubItems);
      }
    });
    return ordered;
  };

  /**
   * The cell the keyboard is "on", which is not the same as the cell being
   * edited. A spreadsheet always has a cursor somewhere: arrows move it, Enter
   * or typing promotes it to editing, Escape drops back to it. Without this
   * there is nothing for the arrow keys to move.
   */
  const moveActiveCell = (
    from: { itemId: string; field: string },
    direction: 'up' | 'down' | 'left' | 'right',
  ): { itemId: string; field: string } | null => {
    const ordered = getVisibleItemsInOrder();
    const cols = navigableColumns();
    const rowIndex = ordered.findIndex(i => i.id === from.itemId);
    const colIndex = cols.findIndex(c => fieldForColumn(c) === from.field);
    if (rowIndex === -1 || colIndex === -1) return null;

    if (direction === 'up' || direction === 'down') {
      const nextRow = rowIndex + (direction === 'down' ? 1 : -1);
      if (nextRow < 0 || nextRow >= ordered.length) return null;
      return { itemId: ordered[nextRow].id, field: from.field };
    }

    // Left/right wrap onto the neighbouring row, as Tab does in a spreadsheet.
    const nextCol = colIndex + (direction === 'right' ? 1 : -1);
    if (nextCol >= 0 && nextCol < cols.length) {
      return { itemId: from.itemId, field: fieldForColumn(cols[nextCol]) };
    }
    const wrapRow = rowIndex + (direction === 'right' ? 1 : -1);
    if (wrapRow < 0 || wrapRow >= ordered.length) return null;
    return {
      itemId: ordered[wrapRow].id,
      field: fieldForColumn(direction === 'right' ? cols[0] : cols[cols.length - 1]),
    };
  };

  /**
   * Carriage return: down one row and back to the leftmost column, so you can
   * run along a line and start the next one without reaching for the mouse.
   */
  const newLineCell = (from: { itemId: string; field: string }) => {
    const ordered = getVisibleItemsInOrder();
    const cols = navigableColumns();
    const rowIndex = ordered.findIndex(i => i.id === from.itemId);
    if (rowIndex === -1 || rowIndex + 1 >= ordered.length || cols.length === 0) return null;
    return { itemId: ordered[rowIndex + 1].id, field: fieldForColumn(cols[0]) };
  };

  /** The column currently under the cursor, so Enter knows what to do. */
  const columnForField = (field: string) =>
    navigableColumns().find(c => fieldForColumn(c) === field);

  /**
   * Enter on a cell. Editors open; chips activate their own control, which
   * keeps one implementation of the cycling rather than a keyboard copy.
   */
  const activateCell = (itemId: string, field: string) => {
    if (estimate?.isLocked) return;
    const item = items.find(i => i.id === itemId);
    const columnId = columnForField(field);
    if (!item || !columnId) return;

    // The allowance toggle has three options and no single button to click:
    // Enter / Space cycles it, as the old chip did.
    if (columnId === 'allowance') {
      updateItemMutation.mutate({ itemId, data: { allowance: nextAllowance(item.allowance) } });
      return;
    }
    if (INTERACTIVE_COLUMNS[columnId] === 'toggle') {
      const control = document.querySelector<HTMLElement>(
        `[data-testid="button-toggle-${columnId}-${itemId}"], [data-testid="button-toggle-${field}-${itemId}"], [data-testid="button-proposal-${itemId}"]`,
      );
      control?.click();
      return;
    }
    handleCellEdit(item, field);
  };
  
  /**
   * A price-list suggestion taken from the keyboard (frame 1 hints): Enter is
   * "insert & next cell" — the cell to the right opens for typing, so a qty
   * follows the name without a keystroke. Tab accepts and moves the cursor.
   */
  const handlePickerAccept = (item: EstimateItem, via: 'enter' | 'tab', shiftKey: boolean) => {
    const here = { itemId: item.id, field: 'name' };
    const next = moveActiveCell(here, shiftKey ? 'left' : 'right') ?? here;
    setActiveCell(next);
    if (via === 'enter' && next !== here) {
      if (TYPED_FIELDS.has(next.field)) {
        // After the pick's own write has been queued, so the editor opens on it.
        setTimeout(() => {
          const fresh = queryClient
            .getQueryData<EstimateItem[]>(["/api/estimates", effectiveEstimateId, "items"])
            ?.find(i => i.id === next.itemId);
          if (fresh) handleCellEdit(fresh, next.field);
        }, 0);
      }
    }
  };

  const handleCellKeyDown = (e: React.KeyboardEvent, item: EstimateItem, field: string) => {
    // Up/Down commit and move, so a column can be filled without leaving the
    // keyboard. Clicking a cell opens its editor, so without this the arrows
    // appeared dead — the grid-level handler only runs when nothing is open.
    // Left/Right stay as caret movement inside the text.
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      handleCellSave(item, field);
      const next = moveActiveCell({ itemId: item.id, field }, e.key === "ArrowDown" ? 'down' : 'up');
      setActiveCell(next ?? { itemId: item.id, field });
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      handleCellSave(item, field);
      // Commit and drop a row, the way a spreadsheet does — the cell below is
      // left selected, not open, so typing starts the next entry. Shift+Enter
      // also returns to the first column, to start the next line.
      const here = { itemId: item.id, field };
      const next = e.shiftKey ? newLineCell(here) : moveActiveCell(here, 'down');
      setActiveCell(next ?? here);
    } else if (e.key === "Escape") {
      e.preventDefault();
      handleCellCancel();
      setActiveCell({ itemId: item.id, field });
    } else if (e.key === "Tab") {
      // Tab moves, Enter acts. Committing and moving the cursor — rather than
      // opening the next cell — is what lets you run along a row through the
      // chips as well as the editors.
      e.preventDefault();
      handleCellSave(item, field);
      const next = moveActiveCell({ itemId: item.id, field }, e.shiftKey ? 'left' : 'right');
      setActiveCell(next ?? { itemId: item.id, field });
    }
  };

  // Form setup for adding items
  const addItemFormSchema = insertEstimateItemSchema.omit({ 
    estimateId: true,
    taxAmount: true, // Calculated by backend
    priceIncTax: true, // Calculated by backend
  }).extend({
    unitCostExTax: z.number().min(0, "Cost must be positive"),
    quantity: z.number().min(0, "Quantity must be 0 or greater"),
    markupPercent: z.number().min(0).optional().nullable(),
  });

  const form = useForm<z.infer<typeof addItemFormSchema>>({
    resolver: zodResolver(addItemFormSchema),
    defaultValues: {
      name: "",
      description: "",
      notes: "",
      type: "material",
      quantity: 1,
      unitType: "Unit",
      unitCostExTax: 0,
      markupPercent: 0,
      status: "pending",
      groupId: undefined,
      costCode: undefined,
      costCategoryId: undefined,
      allowance: "None",
      attachmentUrl: "",
      requestForQuote: false,
      isSelection: false,
      // A new line starts OFF the proposal: you choose what the client sees,
      // rather than hunting down everything that shouldn't be there. The inline
      // Add Line and the add-sub-item menu use the same default.
      proposalVisible: false,
      shownAs: "price",
      order: 0,
      trackLabourHours: false,
    },
  });

  // Reset trackLabourHours when type changes away from labour
  React.useEffect(() => {
    const subscription = form.watch((value, { name }) => {
      if (name === "type" && value.type !== "labour" && value.trackLabourHours) {
        form.setValue("trackLabourHours", false);
      }
    });
    return () => subscription.unsubscribe();
  }, [form]);

  // Separate form for editing items
  const editForm = useForm<z.infer<typeof addItemFormSchema>>({
    resolver: zodResolver(addItemFormSchema),
    defaultValues: {
      name: "",
      description: "",
      notes: "",
      type: "material",
      quantity: 1,
      unitType: "Unit",
      unitCostExTax: 0,
      markupPercent: 0,
      status: "pending",
      groupId: undefined,
      costCode: undefined,
      costCategoryId: undefined,
      allowance: "None",
      attachmentUrl: "",
      requestForQuote: false,
      isSelection: false,
      proposalVisible: true,
      shownAs: "price",
      order: 0,
      trackLabourHours: false,
    },
  });

  // Reset trackLabourHours when type changes away from labour in edit form
  React.useEffect(() => {
    const subscription = editForm.watch((value, { name }) => {
      if (name === "type" && value.type !== "labour" && value.trackLabourHours) {
        editForm.setValue("trackLabourHours", false);
      }
    });
    return () => subscription.unsubscribe();
  }, [editForm]);

  // Form setup for adding groups
  const addGroupFormSchema = insertEstimateGroupSchema.omit({ 
    estimateId: true 
  });

  const groupForm = useForm<z.infer<typeof addGroupFormSchema>>({
    resolver: zodResolver(addGroupFormSchema),
    defaultValues: BLANK_GROUP_FORM,
  });

  // Handlers for adding items
  const handleAddItem = () => {
    if (estimate?.isLocked) {
      toast({
        title: estimate?.status === "contract" ? "Locked by the contract" : "Estimate is locked",
        description: estimate?.status === "contract"
          ? `New items can't be added once the estimate is a contract. Raise a variation for work outside the signed scope.`
          : `Unlock the estimate to add items.`,
      });
      return;
    }
    setIsAddItemOpen(true);
  };

  const handleSubmitItem = (data: z.infer<typeof addItemFormSchema>) => {
    if (!estimate) return;
    
    // Backend will recalculate taxAmount and priceIncTax based on markup
    const itemData: InsertEstimateItem = {
      ...data,
      estimateId: estimate.id,
      taxAmount: 0, // Backend will recalculate
      priceIncTax: 0, // Backend will recalculate
    };
    
    addItemMutation.mutate(itemData);
  };

  const handleCloseAddItem = () => {
    setIsAddItemOpen(false);
    setPreselectedGroupId(null);
    form.reset();
  };

  // Handlers for adding groups
  const handleAddGroup = () => {
    if (estimate?.isLocked) {
      toast({
        title: estimate?.status === "contract" ? "Locked by the contract" : "Estimate is locked",
        description: estimate?.status === "contract"
          ? `New sections can't be added once the estimate is a contract. Raise a variation for work outside the signed scope.`
          : `Unlock the estimate to add sections.`,
      });
      return;
    }
    setIsAddGroupOpen(true);
  };

  // Helper function to escape CSV fields
  const escapeCsvField = (field: string): string => {
    return `"${field.replace(/"/g, '""')}"`;
  };

  // Handler for exporting estimate items to CSV
  const handleExportEstimate = () => {
    if (!estimate || !items) return;
    
    // Get all column headers (not filtering by visibility) and add Group column
    const headers = ['Group', ...columns.map(col => col.label)];
    const csvRows = [headers.join(',')];
    
    // Add data rows for items
    items.forEach((item) => {
      const row: string[] = [];
      
      // Add group name first
      const itemGroup = groups.find(g => g.id === item.groupId);
      row.push(escapeCsvField(itemGroup?.name || ''));
      
      columns.forEach(col => {
        switch (col.id) {
          case 'costCode':
            // Look up cost code and format as "CODE - TITLE"
            const matchedCode = costCodes.find(code => code.id === item.costCode);
            const displayCode = matchedCode ? `${matchedCode.code} - ${matchedCode.title}` : '';
            row.push(escapeCsvField(displayCode));
            break;
          case 'type':
            row.push(escapeCsvField(item.type || ''));
            break;
          case 'item':
            row.push(escapeCsvField(item.name || ''));
            break;
          case 'description':
            row.push(escapeCsvField(item.description || ''));
            break;
          case 'proposalVisible':
            row.push(item.proposalVisible ? 'Shown' : 'Hidden');
            break;
          case 'shownAs':
            row.push(escapeCsvField(item.shownAs || ''));
            break;
          case 'quantity':
            row.push(parseFloat((item.quantity || 0).toFixed(4)).toString());
            break;
          case 'allowance':
            row.push(escapeCsvField(item.allowance || 'None'));
            break;
          case 'unitType':
            row.push(escapeCsvField(item.unitType || ''));
            break;
          case 'unitCostExTax':
            row.push(item.unitCostExTax.toFixed(2));
            break;
          case 'unitCostIncTax':
            const pricingValsUnit = calculatePricingValues(item);
            row.push(pricingValsUnit.unitCostIncTax.toFixed(2));
            break;
          case 'builderCost':
            const pricingVals = calculatePricingValues(item);
            row.push(pricingVals.builderCost.toFixed(2));
            break;
          case 'builderCostIncTax':
            const pricingValsIncTax = calculatePricingValues(item);
            row.push(pricingValsIncTax.builderCostIncTax.toFixed(2));
            break;
          case 'markup':
            const pricingValues = calculatePricingValues(item);
            row.push(pricingValues.markupPercent?.toString() ?? '');
            break;
          case 'markupDollarAmount': {
            const pricingM = calculatePricingValues(item);
            row.push((pricingM.clientPriceExTax - pricingM.builderCost).toFixed(2));
            break;
          }
          case 'clientPriceExTax':
            const pricing1 = calculatePricingValues(item);
            row.push(pricing1.clientPriceExTax.toFixed(2));
            break;
          case 'clientTax':
            const pricing2 = calculatePricingValues(item);
            row.push(pricing2.clientTax.toFixed(2));
            break;
          case 'clientPriceIncTax':
            const pricing3 = calculatePricingValues(item);
            row.push(pricing3.clientPriceIncTax.toFixed(2));
            break;
          case 'notes':
            row.push(escapeCsvField(item.notes || ''));
            break;
          default:
            row.push('');
        }
      });
      
      csvRows.push(row.join(','));
    });
    
    // Create and download the file
    const csvContent = csvRows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    
    link.setAttribute('href', url);
    link.setAttribute('download', `${estimate.name.replace(/[^a-z0-9]/gi, '_')}_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    
    toast({
      title: "Success",
      description: `Exported ${items.length} items to CSV.`,
    });
  };

  // ── Round-trip Excel export ────────────────────────────────────────────────
  // Only the IMPORTABLE fields, with headers the importer auto-detects, so an
  // exported estimate re-imports cleanly (unlike the CSV dump above, which
  // includes computed columns the importer can't take back).
  const buildExportRows = (assemblyNames: Map<string, string> = new Map()): EstimateExportRow[] => {
    /* The section's full path, root first.
       Writing only the section's own name lost the nesting: re-importing put
       every subsection back at the top level, silently flattening the estimate
       the sheet came from. Visited-guarded, because a corrupt parent chain in
       legacy data must not hang an export. */
    const groupPathOf = (groupId: string | null | undefined): string => {
      const segments: string[] = [];
      const seen = new Set<string>();
      let current = groupId ? groups.find(g => g.id === groupId) : undefined;
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        segments.unshift(current.name);
        current = current.parentGroupId ? groups.find(g => g.id === current!.parentGroupId) : undefined;
      }
      return formatGroupPath(segments);
    };

    const totals = sheetTotals(items as any[], (it) => calculatePricingValues(it as any).builderCost);

    const rowFor = (it: EstimateItem): EstimateExportRow => {
      const code = costCodes.find(c => c.id === it.costCode);
      return {
        Group: groupPathOf(it.groupId),
        Item: it.name || '',
        Type: it.type || '',
        Description: it.description || '',
        Quantity: Number(it.quantity ?? 0),
        Unit: it.unitType || '',
        // Blank on an assembly line: its components carry the cost.
        'Unit Cost': isAssemblyLine(it) ? '' : Number(it.unitCostExTax ?? 0),
        'Markup %': it.markupPercent ?? '',
        'Wastage %': it.wastagePercent ?? 0,
        'Cost Code': code ? `${code.code} - ${code.title}` : '',
        Allowance: it.allowance || 'None',
        Notes: it.notes || '',
        // Sub-items used to export as ordinary rows, so re-importing promoted
        // every one of them to a line of its own. The flag plus the row order
        // below is the whole encoding: a sub-item belongs to the nearest
        // preceding row without it.
        'Sub-item': it.parentItemId ? 'Yes' : '',
        // Assemblies (shared/assemblySheet.ts): the LIBRARY assembly's name —
        // the line may be renamed — its inputs, and each component's rule.
        Assembly: (it as any).assemblyId ? assemblyNames.get((it as any).assemblyId) ?? it.name : '',
        Inputs: (it as any).assemblyId ? formatInputs((it as any).assemblyInputs) : '',
        'Qty Rule': it.parentItemId
          ? formatQtyRule(it as any, items.find(p => p.id === it.parentItemId) as any)
          : '',
        [SHEET_TOTAL_HEADER]: totals.get(it.id) ?? '',
      };
    };
    // Parent items in order, each followed by its sub-items.
    return items
      .filter(i => !i.parentItemId)
      .flatMap(item => [rowFor(item), ...items.filter(s => s.parentItemId === item.id).map(rowFor)]);
  };

  const handleExportEstimateXLSX = async () => {
    if (!estimate || !items) return;
    // Library names for assembly lines, archived ones included.
    let assemblyNames = new Map<string, string>();
    if (items.some(i => (i as any).assemblyId)) {
      const res = await fetch('/api/assemblies?includeArchived=true', { credentials: 'include' });
      if (res.ok) assemblyNames = new Map(((await res.json()) as Array<{ id: string; name: string }>).map(a => [a.id, a.name]));
    }
    const rows = buildExportRows(assemblyNames);
    await exportEstimateRows(rows, { name: estimate.name, sheetName: 'Estimate' });
    toast({ title: 'Exported to Excel', description: `${rows.length} lines. Re-imports cleanly via Import Items.` });
  };

  const handleDownloadImportTemplate = async () => {
    await downloadBlankImportTemplate();
    toast({ title: 'Template downloaded', description: 'Fill it in, then bring it in via Import Items.' });
  };

  // Handler for toggling group collapse
  const handleToggleGroupCollapse = (groupId: string, currentIsCollapsed: boolean) => {
    toggleGroupCollapseMutation.mutate({ 
      groupId, 
      isCollapsed: !currentIsCollapsed 
    });
  };

  // Handler for collapse/expand all groups
  const handleToggleAllGroups = async () => {
    if (!estimate || groups.length === 0) return;
    
    // Determine if we should collapse all or expand all
    // If any group is expanded, collapse all. Otherwise, expand all.
    const anyExpanded = groups.some(group => !group.isCollapsed);
    const targetState = anyExpanded; // true = collapse all, false = expand all
    
    // Optimistically update the cache immediately — no refetch to avoid reorder flicker
    queryClient.setQueryData(
      ["/api/estimates", effectiveEstimateId, "groups"],
      (old: any) => {
        if (!Array.isArray(old)) return old;
        return old.map(group => ({ ...group, isCollapsed: targetState }));
      }
    );
    
    // Fire API calls in parallel (fire-and-forget with error handling)
    const updatePromises = groups.map(group => 
      apiRequest(`/api/estimate-groups/${group.id}`, "PATCH", { isCollapsed: targetState })
    );
    
    try {
      await Promise.all(updatePromises);
    } catch (error: any) {
      // Rollback optimistic update on failure
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "groups"] });
      toast({
        title: "Error",
        description: error.message || "Failed to update groups.",
        variant: "destructive",
      });
    }
  };

  const handleSubmitGroup = (data: z.infer<typeof addGroupFormSchema>) => {
    if (!estimate) return;
    
    if (editingGroupId) {
      // Order is the tree's position now (0171) — never written from here.
      const { order: _order, ...rest } = data as any;
      updateFullGroupMutation.mutate({ groupId: editingGroupId, data: rest });
      const current = groups.find(g => g.id === editingGroupId)?.parentGroupId ?? null;
      const next = editGroupParentId === '__top__' ? null : editGroupParentId;
      if (next !== current) treeMove.moveToParent({ id: editingGroupId, type: 'group' }, next);
    } else {
      const groupData: InsertEstimateGroup = {
        ...data,
        estimateId: estimate.id,
        parentGroupId: parentGroupForNewSubgroup,
      };
      addGroupMutation.mutate(groupData);
    }
  };

  const handleCloseAddGroup = () => {
    setIsAddGroupOpen(false);
    setParentGroupForNewSubgroup(null);
    setEditingGroupId(null);
    groupForm.reset(BLANK_GROUP_FORM);
  };

  // ── Dismissing an edit dialog keeps the edit (#13) ─────────────────────────
  // The group, item and description dialogs all wired Radix's onOpenChange(false)
  // — which fires for a click outside and for the × as well as for Cancel — to
  // their discard path, so clicking back onto the grid threw away what you had
  // typed. See useCommitOnDismiss. formState.isDirty is read here, during render,
  // because react-hook-form only computes the formState fields a render touched.
  const groupFormDirty = groupForm.formState.isDirty;
  const groupDialogDismiss = useCommitOnDismiss({
    isDirty: () => groupFormDirty,
    commit: () => groupForm.handleSubmit(handleSubmitGroup)(),
    discard: handleCloseAddGroup,
  });

  const submitEditItem = (data: z.infer<typeof addItemFormSchema>) => {
    if (!editingItemId) return;
    // An assembly line has no money of its own and the server refuses any
    // (applyAssemblyPatchRules). The dialog shows no cost fields for one; leave
    // the form's copies of them out so a rename or new quantity always saves.
    const payload: Record<string, any> = { ...data };
    if (isAssemblyLine(items.find(i => i.id === editingItemId))) {
      delete payload.unitCostExTax;
      delete payload.unitCostIncTax;
      delete payload.markupPercent;
    }
    updateItemMutation.mutate(
      { itemId: editingItemId, data: payload as typeof data },
      {
        onSuccess: () => {
          setIsEditDialogOpen(false);
          setEditingItemId(null);
        },
      },
    );
  };
  const editFormDirty = editForm.formState.isDirty;
  const editItemDialogDismiss = useCommitOnDismiss({
    isDirty: () => editFormDirty,
    commit: () => editForm.handleSubmit(submitEditItem)(),
    discard: () => {
      setIsEditDialogOpen(false);
      setEditingItemId(null);
    },
  });

  const saveGroupDescription = () => {
    if (!editingGroupDescription) return;
    const { groupId, value } = editingGroupDescription;
    const group = groups.find(g => g.id === groupId);
    // Optimistic, so the dialog can close straight away.
    if (group && (group.description ?? "") !== value) {
      updateGroupMutation.mutate({ groupId, updates: { description: value } });
    }
    setEditingGroupDescription(null);
  };
  const groupDescriptionDialogDismiss = useCommitOnDismiss({
    isDirty: () => {
      if (!editingGroupDescription) return false;
      const group = groups.find(g => g.id === editingGroupDescription.groupId);
      return !!group && (group.description ?? "") !== editingGroupDescription.value;
    },
    commit: saveGroupDescription,
    discard: () => setEditingGroupDescription(null),
  });

  const descriptionDialogDismiss = useCommitOnDismiss({
    isDirty: () => {
      if (editingCell?.field !== 'description') return false;
      const item = items.find(i => i.id === editingCell.itemId);
      return !!item && (editingValue ?? "") !== (item.description ?? "");
    },
    commit: () => {
      const item = items.find(i => i.id === editingCell?.itemId);
      if (item) handleCellSave(item, 'description');
    },
    discard: () => {
      setEditingCell(null);
      setEditingValue("");
    },
  });

  // Edit Group's Parent field. Saved as a tree move, not a field write.
  const [editGroupParentId, setEditGroupParentId] = useState<string>('__top__');
  useEffect(() => {
    if (isAddGroupOpen && editingGroupId) {
      const group = groups.find(g => g.id === editingGroupId);
      if (group) {
        setEditGroupParentId(group.parentGroupId ?? '__top__');
        groupForm.reset({
          name: group.name,
          description: group.description || '',
          order: group.order || 0,
          isCollapsed: group.isCollapsed || false,
          defaultCostCode: group.defaultCostCode || undefined,
          defaultCostCategoryId: (group as any).defaultCostCategoryId || undefined,
        } as any);
      }
    }
  }, [isAddGroupOpen, editingGroupId, groups, groupForm]);

  const formatCurrency = (amount: number) => {
    const isWholeNumber = amount % 1 === 0;
    
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: 'AUD',
      minimumFractionDigits: isWholeNumber ? 0 : 2,
      maximumFractionDigits: 2
    }).format(amount);
  };

  // Helper function to calculate two-tier pricing values.
  // All math is delegated to computeEstimateItemPrice in shared/pricing.ts —
  // this is a thin adapter that just renames fields for the UI.
  const calculatePricingValues = (item: EstimateItem) => {
    const taxRate = estimate?.taxRate ?? 10;

    // Fixed-price line (PC sum / provisional allowance, unitCost === 0): the
    // typed priceIncTax is authoritative and there is no qty × unitCost and no
    // line markup. Deriving via computeEstimateItemPrice would render $0 — the
    // PC/PS-shows-$0 bug. Preserve the amount and split GST out of it, exactly
    // like resolveEstimateStoredPrice / the summary's fixed-price branch. Note
    // the builder's margin is NOT shown per row — it is a single summary line.
    if (isFixedPriceLine(item.unitCostExTax) && typedUnitCostIncTax((item as any).unitCostIncTax) === null) {
      // Same split the summary and group totals use (shared/estimateMoney.ts),
      // so this row's Amount always adds up to its group header.
      const m = lineMoneyCents(item as any, taxRate);
      const clientPriceIncTax = m.amountIncGstCents / 100;
      const clientPriceExTax = m.amountCents / 100;
      const clientTax = m.gstCents / 100;
      return {
        unitCostIncTax: 0,
        builderCost: clientPriceExTax,
        builderCostIncTax: clientPriceIncTax,
        markupPercent: 0,
        clientPriceExTax,
        clientTax,
        clientPriceIncTax,
      };
    }

    const priced = computeEstimateItemPrice({
      unitCostExTax: item.unitCostExTax,
      // A typed inc-GST price is authoritative — this is what the grid shows.
      unitCostIncTax: (item as any).unitCostIncTax,
      quantity: item.quantity,
      markupPercent: item.markupPercent,
      projectMarkupPercent: estimate?.projectMarkupPercent, // ignored; kept for compat
      taxRate,
      wastagePercent: (item as any).wastagePercent,
    });

    return {
      unitCostIncTax: priced.unitCostIncTax,
      builderCost: priced.builderCost,
      builderCostIncTax: priced.builderCostIncTax,
      markupPercent: priced.effectiveMarkupPercent,
      clientPriceExTax: priced.lineExTax,
      clientTax: priced.taxAmount,
      clientPriceIncTax: priced.lineIncTax,
    };
  };

  const formatQuantity = (quantity: number, unitType: string | null) => {
    // Display up to 4 decimals (the precision the qty input accepts) so small
    // fractional quantities like 0.0065 aren't misleadingly rounded to "0.01".
    // Trailing zeros are stripped so whole numbers stay clean (e.g. "2").
    const safeQty = Number.isFinite(quantity) ? quantity : 0;
    const actualQty = safeQty.toFixed(4).replace(/\.?0+$/, '');
    return `${actualQty}${unitType ? ` ${unitType}` : ''}`;
  };

  // Filter items based on current filter state
  const getFilteredItems = () => {
    return items.filter(item => {
      // Type filter
      if (filterType !== 'all' && item.type !== filterType) return false;
      
      // Status filter
      if (filterStatus !== 'all' && item.status !== filterStatus) return false;
      
      // Group filter
      if (filterGroup !== 'all') {
        if (filterGroup === 'ungrouped' && item.groupId) return false;
        if (filterGroup !== 'ungrouped' && item.groupId !== filterGroup) return false;
      }
      
      // Search filter - search by name, description, or cost code
      if (deferredSearchQuery.trim()) {
        const query = deferredSearchQuery.toLowerCase().trim();
        const nameMatch = item.name?.toLowerCase().includes(query);
        const descriptionMatch = item.description?.toLowerCase().includes(query);
        const costCodeMatch = item.costCode?.toLowerCase().includes(query);
        // Also search in matching cost code title
        const matchedCode = costCodes.find(code => code.id === item.costCode);
        const costCodeTitleMatch = matchedCode?.title?.toLowerCase().includes(query) || 
                                   matchedCode?.code?.toLowerCase().includes(query);
        
        if (!nameMatch && !descriptionMatch && !costCodeMatch && !costCodeTitleMatch) {
          return false;
        }
      }
      
      return true;
    });
  };

  // Calculate group totals (memoized for performance)
  // Hidden margin on allowances (shared/hiddenMargin.ts) — the same client
  // split the proposal prints. Null when the switch is off or nothing moves.
  const hiddenMarginLines = useMemo(() => {
    if (!estimate?.hideAllowanceMargin) return null;
    const v = computeClientLineValues(items as any, groups as any, {
      hideAllowanceMargin: estimate.hideAllowanceMargin,
      roundRedistributedGroups: estimate.roundRedistributedGroups,
      projectMarkupPercent: estimate.projectMarkupPercent,
      taxRate: estimate.taxRate,
      estimateId: estimate.id,
    });
    return v.active ? v.lines : null;
  }, [items, groups, estimate]);

  const groupTotalsMap = useMemo(() => {
    // One roll-up in integer cents (shared/estimateMoney.ts): the header beside
    // a group's name and its Amount cell read the same figure, markup included.
    const rollup = groupRollupCents(items as any, groups as any, estimate?.taxRate ?? 10);
    const totalsMap: Record<string, {
      builderCostExTax: number; builderCostIncTax: number; clientAmountExTax: number;
      clientTax: number; clientAmountIncTax: number; allPricedLinesZeroMarkup: boolean; lineCount: number;
      redistributedIncTax?: number | null;
    }> = {};
    // Net redistributed margin under a group, sub-groups included (cents).
    const redistributedUnder = (groupId: string, seen = new Set<string>()): number => {
      if (seen.has(groupId) || !hiddenMarginLines) return 0;
      seen.add(groupId);
      let c = 0;
      for (const it of items) if (it.groupId === groupId) c += hiddenMarginLines.get(it.id)?.redistributedIncTaxCents ?? 0;
      for (const g of groups) if (g.parentGroupId === groupId) c += redistributedUnder(g.id, seen);
      return c;
    };
    groups.forEach(group => {
      const t = rollup.get(group.id);
      totalsMap[group.id] = {
        builderCostExTax: (t?.costCents ?? 0) / 100,
        builderCostIncTax: (t?.costIncGstCents ?? 0) / 100,
        clientAmountExTax: (t?.amountCents ?? 0) / 100,
        clientTax: ((t?.amountIncGstCents ?? 0) - (t?.amountCents ?? 0)) / 100,
        clientAmountIncTax: (t?.amountIncGstCents ?? 0) / 100,
        allPricedLinesZeroMarkup: showZeroMarkupHint(t, estimate?.projectMarkupPercent),
        lineCount: t?.lineCount ?? 0,
        redistributedIncTax: hiddenMarginLines ? redistributedUnder(group.id) / 100 : null,
      };
    });
    return totalsMap;
  }, [items, groups, hiddenMarginLines, estimate?.taxRate, estimate?.projectMarkupPercent]);

  // The summary bar's figures, from the SAME items cache the rows render, so
  // an edit moves rows and totals together — no flash of the old server total.
  const scopeView = useScopeRows(groups as any, items as any);
  const clientViewOptions = useMemo(() => ({
    projectMarkupPercent: estimate?.projectMarkupPercent,
    taxRate: estimate?.taxRate,
    hideAllowanceMargin: estimate?.hideAllowanceMargin,
    roundRedistributedGroups: estimate?.roundRedistributedGroups,
    estimateId: estimate?.id,
  }), [estimate?.projectMarkupPercent, estimate?.taxRate, estimate?.hideAllowanceMargin, estimate?.roundRedistributedGroups, estimate?.id]);
  // The client's name for the Client view's "Prepared for" line.
  const { data: clientContact } = useQuery<{ id: string; name: string }>({
    queryKey: ["/api/contacts", project?.clientId],
    enabled: estimateView === 'client' && !!project?.clientId,
  });

  // Header Export PDF / Send to client (§4.1) hand over to the proposal
  // quoting this estimate. Read only once the project is known.
  const headerProjectId = estimate?.projectId ?? projectId ?? null;
  const { data: projectProposals } = useQuery<ProposalLike[]>({
    queryKey: ["/api/proposals", { projectId: headerProjectId }],
    queryFn: async () => {
      const res = await fetch(`/api/proposals?projectId=${encodeURIComponent(headerProjectId!)}`, { credentials: "include" });
      return res.ok ? res.json() : [];
    },
    enabled: !!headerProjectId && !!effectiveEstimateId,
  });
  const linkedProposal = useMemo(
    () => (effectiveEstimateId ? pickLinkedProposal(projectProposals, effectiveEstimateId, estimateVersions.map(v => v.id)) : null),
    [projectProposals, effectiveEstimateId, estimateVersions],
  );
  const { data: headerClient } = useQuery<{ id: string; name: string }>({
    queryKey: ["/api/contacts", project?.clientId],
    enabled: !!project?.clientId,
  });

  // Phone (§4.5): a read-only viewer at ≤640px — no grid, no editing, no drag.
  const isPhone = usePhoneWidth();
  const phoneGroups = useMemo(
    () => (isPhone ? buildPhoneGroups(groups as any, items as any, estimate?.taxRate) : []),
    [isPhone, groups, items, estimate?.taxRate],
  );

  // Line side panel (§4.3): selecting a line opens it; Esc or ✕ closes it.
  // Following activeCell means the keyboard moves it too.
  const [panelLineId, setPanelLineId] = useState<string | null>(null);
  useEffect(() => {
    if (activeCell?.itemId) setPanelLineId(activeCell.itemId);
  }, [activeCell?.itemId]);
  const panelLine = estimateView === 'pricing' && panelLineId ? items.find(i => i.id === panelLineId) ?? null : null;
  const { data: lineLinks } = useQuery<EstimateLineLinks>({
    queryKey: ["/api/estimates", effectiveEstimateId, "line-links"],
    enabled: !!panelLine && !!effectiveEstimateId,
  });
  const { data: panelHistory } = useQuery<HistoryListEntry[]>({
    queryKey: historyKey(effectiveEstimateId),
    enabled: !!panelLine && !!effectiveEstimateId,
  });
  // An edit to the open line (here or in the grid) → re-read "Last edited by".
  const panelLineStamp = panelLine ? String((panelLine as any).updatedAt ?? '') : '';
  useEffect(() => {
    if (panelLineStamp) queryClient.invalidateQueries({ queryKey: historyKey(effectiveEstimateId) });
  }, [panelLineStamp, effectiveEstimateId]);
  const panelLinks = useMemo<LinePanelLink[]>(() => {
    if (!panelLine) return [];
    const pos = (poLinkMap.get(panelLine.id) ?? []).map(p => ({
      id: p.poId, number: p.poNumber, label: p.supplierName ?? null, status: p.poStatus,
      href: `/purchase-orders/${p.poId}`,
    }));
    const rfqs = (lineLinks?.rfqs[panelLine.id] ?? []).map(r => ({
      id: r.id, number: r.number, label: r.title, status: r.status, href: `/rfqs/${r.id}`,
    }));
    return [...pos, ...rfqs];
  }, [panelLine, poLinkMap, lineLinks]);

  const liveMoney = useMemo(() => {
    if (!estimate) return null;
    return estimateMoneyCents(items as any, {
      projectMarkupPercent: estimate.projectMarkupPercent,
      taxRate: estimate.taxRate,
      estimateId: estimate.id,
    });
  }, [items, estimate?.id, estimate?.projectMarkupPercent, estimate?.taxRate]);

  // Auto-select group when adding item from group menu
  useEffect(() => {
    if (isAddItemOpen && preselectedGroupId) {
      const preselectedGroup = groups.find(g => g.id === preselectedGroupId);
      form.reset({
        name: "",
        description: "",
        notes: "",
        type: "material",
        quantity: 1,
        unitType: "Unit",
        unitCostExTax: undefined as any,
        markupPercent: 0,
        status: "pending",
        groupId: preselectedGroupId,
        costCode: preselectedGroup?.defaultCostCode || undefined,
        costCategoryId: (preselectedGroup as any)?.defaultCostCategoryId || undefined,
        allowance: "None",
        attachmentUrl: "",
        requestForQuote: false,
        isSelection: false,
        proposalVisible: false,
        trackLabourHours: false,
      });
    }
  }, [isAddItemOpen, preselectedGroupId, form, groups]);

  // Populate edit form when editing item changes
  React.useEffect(() => {
    if (editingItemId && items) {
      const item = items.find(i => i.id === editingItemId);
      if (item) {
        editForm.reset({
          name: item.name,
          description: item.description || '',
          type: item.type,
          quantity: item.quantity,
          unitType: item.unitType || 'Unit',
          unitCostExTax: item.unitCostExTax,
          unitCostIncTax: (item as any).unitCostIncTax ?? null,
          markupPercent: item.markupPercent || undefined,
          // No field for it here, but the schema defaults a missing wastage to
          // 0 — so saving any edit in this dialog wiped the line's wastage.
          wastagePercent: item.wastagePercent ?? 0,
          groupId: item.groupId || undefined,
          costCode: item.costCode || '',
          costCategoryId: (item as any).costCategoryId || undefined,
          status: item.status || 'pending',
          trackLabourHours: item.trackLabourHours || false,
          notes: item.notes || '',
          attachmentUrl: item.attachmentUrl || '',
          requestForQuote: item.requestForQuote || false,
          isSelection: item.isSelection || false,
          proposalVisible: item.proposalVisible ?? true,
          shownAs: item.shownAs || 'price',
          allowance: item.allowance || 'None',
          order: item.order || 0,
        });
        setIsEditNotesOpen(Boolean(item.notes));
        setIsEditDescOpen(Boolean(item.description));
      }
    }
  }, [editingItemId, items, editForm]);

  // Auto-focus name cell on a newly inline-added item once it appears in the list
  React.useEffect(() => {
    const targetId = pendingAutoFocusItemId.current;
    if (!targetId || !items) return;
    const item = items.find(i => i.id === targetId);
    if (!item) return;
    pendingAutoFocusItemId.current = null;
    setEditingCell({ itemId: item.id, field: 'name' });
    setEditingValue(item.name || '');
  }, [items]);

  // Helper function to get sub-items for a parent item
  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i] as const)), [items]);
  const getItem = (itemId: string) => itemsById.get(itemId);

  // Sub-items bucketed once per items change. getSubItems used to filter the
  // whole list per call — once per row, several times a render — and returned
  // a fresh array each time, which also defeated the row memo below.
  const subItemsByParent = useMemo(() => {
    const map = new Map<string, EstimateItem[]>();
    for (const item of items) {
      if (!item.parentItemId) continue;
      const list = map.get(item.parentItemId);
      if (list) list.push(item);
      else map.set(item.parentItemId, [item]);
    }
    map.forEach((list) => list.sort((a, b) => {
      const orderDiff = (a.order || 0) - (b.order || 0);
      if (orderDiff !== 0) return orderDiff;
      return a.id.localeCompare(b.id); // Stable sort by ID when order is same
    }));
    return map;
  }, [items]);
  const NO_SUB_ITEMS = useMemo<EstimateItem[]>(() => [], []);
  const getSubItems = (parentItemId: string): EstimateItem[] =>
    subItemsByParent.get(parentItemId) ?? NO_SUB_ITEMS;

  // Toggle parent item collapse
  const handleToggleItemCollapse = (itemId: string) => {
    setCollapsedItems(prev => {
      const newSet = new Set(prev);
      if (newSet.has(itemId)) {
        newSet.delete(itemId);
      } else {
        newSet.add(itemId);
      }
      return newSet;
    });
  };

  // Selection handlers
  const handleToggleSelection = (itemId: string) => {
    setSelectedItems(prev => {
      const newSet = new Set(prev);
      if (newSet.has(itemId)) {
        newSet.delete(itemId);
      } else {
        newSet.add(itemId);
      }
      return newSet;
    });
  };

  const handleSelectAll = () => {
    if (selectedItems.size === items.length) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(items.map(item => item.id)));
    }
  };

  const handleToggleGroupSelection = (groupId: string) => {
    // Get all items in this group
    const groupItems = items.filter(item => item.groupId === groupId);
    const groupItemIds = groupItems.map(item => item.id);
    
    setSelectedGroups(prev => {
      const newSet = new Set(prev);
      const isSelecting = !newSet.has(groupId);
      
      if (isSelecting) {
        newSet.add(groupId);
      } else {
        newSet.delete(groupId);
      }
      
      // Cascade selection to items in the group
      setSelectedItems(prevItems => {
        const newItemSet = new Set(prevItems);
        
        if (isSelecting) {
          // Add all group items to selection
          groupItemIds.forEach(itemId => newItemSet.add(itemId));
        } else {
          // Remove all group items from selection
          groupItemIds.forEach(itemId => newItemSet.delete(itemId));
        }
        
        return newItemSet;
      });
      
      return newSet;
    });
  };

  const handleClearSelection = () => {
    setSelectedItems(new Set());
    setSelectedGroups(new Set());
  };

  // Single item delete handler
  const confirmDeleteItem = async () => {
    if (!effectiveEstimateId || !itemToDelete) return;
    
    try {
      await apiRequest(`/api/estimate-items/${itemToDelete}`, 'DELETE');
      
      queryClient.invalidateQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'items'] });
      queryClient.invalidateQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'summary'] });
      
      setIsDeleteDialogOpen(false);
      setItemToDelete(null);
      
      toast({
        title: "Item deleted",
        description: "Successfully deleted the item",
      });
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delete item",
        variant: "destructive",
      });
    }
  };
  
  // Group delete handler
  const confirmDeleteGroup = async () => {
    if (!effectiveEstimateId || !groupToDelete || isDeletingGroup) return;
    
    setIsDeletingGroup(true);
    try {
      await apiRequest(`/api/estimate-groups/${groupToDelete}`, 'DELETE');
      
      // Force refetch instead of just invalidating
      await queryClient.refetchQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'groups'] });
      await queryClient.refetchQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'items'] });
      
      setIsDeleteGroupDialogOpen(false);
      setGroupToDelete(null);
      
      toast({
        title: "Group deleted",
        description: "Successfully deleted the group and moved items to Ungrouped",
      });
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delete group",
        variant: "destructive",
      });
    } finally {
      setIsDeletingGroup(false);
    }
  };
  
  // Group action handlers
  const handleEditGroup = (groupId: string) => {
    setEditingGroupId(groupId);
    setIsAddGroupOpen(true);
  };
  
  const handleDuplicateGroup = async (groupId: string) => {
    if (!effectiveEstimateId) return;
    
    try {
      await apiRequest(`/api/estimate-groups/${groupId}/duplicate`, 'POST', {});
      
      await queryClient.refetchQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'groups'] });
      await queryClient.refetchQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'items'] });
      
      toast({
        title: "Group duplicated",
        description: "Successfully duplicated the group",
      });
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to duplicate group",
        variant: "destructive",
      });
    }
  };
  
  const handleCopyGroup = (groupId: string) => {
    toast({
      title: "Copy group",
      description: "Copy group to another estimate - coming soon",
    });
  };
  
  const handleAddSubgroup = (parentGroupId: string) => {
    setParentGroupForNewSubgroup(parentGroupId);
    setIsAddGroupOpen(true);
  };
  
  const handleAddItemToGroup = (groupId: string) => {
    setPreselectedGroupId(groupId);
    setIsAddItemOpen(true);
  };

  // Inline add item handler - creates item with just a name
  /**
   * Create typed or pasted lines at the end of a group (revamp §3.2 / §3.3).
   * Every POST carries one history batch id, so a pasted block shows in
   * History as one change and undoes in one step. Not addItemMutation: that
   * opens the new line's name for editing, which would pull focus out of the
   * Add line row mid-entry.
   */
  const createLines = async (
    groupId: string | null,
    rows: Array<AddLineFields & { markupPercent?: number | null }>,
  ): Promise<{ batchId: string; created: number; failed: number; unitMisses: number }> => {
    const batchId = crypto.randomUUID();
    if (!effectiveEstimateId || rows.length === 0) return { batchId, created: 0, failed: 0, unitMisses: 0 };
    const key = ["/api/estimates", effectiveEstimateId, "items"];
    const current = queryClient.getQueryData<EstimateItem[]>(key) ?? items;
    const siblings = current.filter(i => (i.groupId ?? null) === groupId && !i.parentItemId);
    const maxOrder = siblings.reduce((max, i) => Math.max(max, i.order || 0), -1);
    const group = groupId ? groups.find(g => g.id === groupId) : undefined;
    let unitMisses = 0;
    const payloads: InsertEstimateItem[] = rows.map((r, idx) => {
      // A unit the estimate doesn't list would be dropped by the unit picker,
      // so it falls back to the default the blank line gets.
      const unit = r.unit ? matchUnit(r.unit, estimateUnitNames) : '';
      const known = unit && (estimateUnitNames.length === 0 || estimateUnitNames.includes(unit));
      if (unit && !known) unitMisses++;
      return {
        estimateId: effectiveEstimateId,
        name: r.name,
        groupId: groupId as any,
        type: 'Material',
        quantity: r.quantity,
        unitType: known ? unit : 'Unit',
        status: defaultStatusKey(estimateItemStatusCategory?.options) ?? 'incomplete',
        unitCostExTax: r.unitCostExTax,
        taxAmount: 0,
        priceIncTax: 0,
        allowance: 'None',
        allowanceStatus: 'pending',
        wastagePercent: 0,
        proposalVisible: false,
        requestForQuote: false,
        isSelection: false,
        trackLabourHours: false,
        order: maxOrder + 1 + idx,
        ...(r.markupPercent != null ? { markupPercent: r.markupPercent } : {}),
        ...(r.priceListItemId ? { priceListItemId: r.priceListItemId } : {}),
        costCode: r.costCode || group?.defaultCostCode || undefined,
        ...(group && (group as any).defaultCostCategoryId ? { costCategoryId: (group as any).defaultCostCategoryId } : {}),
      } as InsertEstimateItem;
    });
    // Show them at once; the refetch below swaps in the saved rows.
    await queryClient.cancelQueries({ queryKey: key });
    const stamp = Date.now();
    queryClient.setQueryData<EstimateItem[]>(key, (old) => [
      ...(old ?? []),
      ...payloads.map((p, i) => ({ ...p, id: `temp-${stamp}-${i}`, createdAt: new Date(), updatedAt: new Date() } as any)),
    ]);
    let created = 0;
    let failed = 0;
    // A few at a time: each is a round trip to Neon, and order is carried by
    // the `order` field, not by which request lands first.
    for (let i = 0; i < payloads.length; i += 4) {
      const results = await Promise.allSettled(
        payloads.slice(i, i + 4).map(p =>
          apiRequest(`/api/estimates/${effectiveEstimateId}/items`, "POST", p, { [HISTORY_BATCH_HEADER]: batchId }),
        ),
      );
      results.forEach(r => (r.status === 'fulfilled' ? created++ : failed++));
    }
    queryClient.invalidateQueries({ queryKey: key });
    queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
    queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "history"] });
    queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
    return { batchId, created, failed, unitMisses };
  };

  /** One line from the Add line row. Quiet on success: the row itself is the feedback. */
  const handleAddLineRowCreate = async (groupId: string, fields: AddLineFields) => {
    const r = await createLines(groupId, [fields]);
    if (r.failed) {
      toast({ title: "Couldn't add the line", description: "Nothing was saved. Try again.", variant: "destructive" });
      throw new Error("add line failed");
    }
    if (r.unitMisses) {
      toast({ title: "Unit not in your list", description: `"${fields.unit}" isn't one of this estimate's units, so the line uses "Unit". Add it in Field Settings to use it.` });
    }
  };

  /**
   * A block pasted from Excel / Sheets: one line per row, in the group the
   * cursor is in (or the Add line row's group). Confirmed with an Undo toast,
   * which reverts the whole paste through History.
   */
  const pasteLinesInto = (groupId: string | null, text: string): boolean => {
    if (estimate?.isLocked || !effectiveEstimateId) return false;
    const parsed = parsePastedLines(text);
    if (parsed.lines.length === 0) return false;
    const estimateId = effectiveEstimateId;
    const where = groupId ? (groups.find(g => g.id === groupId)?.name ?? 'the group') : 'Ungrouped';
    void (async () => {
      const r = await createLines(groupId, parsed.lines.map(l => ({
        name: l.name, quantity: l.quantity, unit: l.unit, unitCostExTax: l.rate, markupPercent: l.markupPercent,
      })));
      const notes = [
        parsed.skippedHeader ? 'Skipped the titles row.' : '',
        parsed.truncated ? `Only the first ${parsed.lines.length} rows were added.` : '',
        r.unitMisses ? `${r.unitMisses} unit${r.unitMisses === 1 ? '' : 's'} not in your list became "Unit".` : '',
        r.failed ? `${r.failed} row${r.failed === 1 ? '' : 's'} couldn't be saved.` : '',
      ].filter(Boolean).join(' ');
      toast({
        title: `Pasted ${r.created} line${r.created === 1 ? '' : 's'} into ${where}`,
        description: notes || 'Columns read as name · qty · unit · rate · markup.',
        variant: r.created === 0 ? 'destructive' : undefined,
        action: r.created > 0 ? (
          <ToastAction
            altText="Undo the paste"
            onClick={async () => {
              try {
                await historyUndo(queryClient, estimateId, r.batchId);
                toast({ title: 'Paste undone', description: `Removed ${r.created} line${r.created === 1 ? '' : 's'}.` });
              } catch (e: any) {
                toast({ title: "Couldn't undo the paste", description: e?.message?.includes('409') ? 'Something changed after it. Use History to undo step by step.' : (e?.message || 'Try History instead.'), variant: 'destructive' });
              }
            }}
          >
            Undo
          </ToastAction>
        ) : undefined,
      });
    })();
    return true;
  };

  /** Paste while the cell cursor is on the grid (not inside an editor). */
  const handleGridPaste = (e: React.ClipboardEvent) => {
    if (editingCell || !activeCell || estimate?.isLocked) return;
    const target = e.target as HTMLElement;
    if (target !== e.currentTarget && typeof target.closest === 'function' && target.closest('input, textarea, [contenteditable="true"]')) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const item = items.find(i => i.id === activeCell.itemId);
    if (!item) return;
    if (isLineBlock(text)) {
      if (pasteLinesInto(item.groupId ?? null, text)) e.preventDefault();
      return;
    }
    // One value: it goes into the cell under the cursor, opened for editing.
    // Typed cells only: a dropdown (cost code, unit) stores an id or a listed
    // option, and pasted text would be neither.
    if (TYPED_FIELDS.has(activeCell.field) && !(isAssemblyLine(item) && activeCell.field !== 'name' && activeCell.field !== 'quantity')) {
      e.preventDefault();
      handleCellEdit(item, activeCell.field);
      setEditingValue(text.replace(/\r?\n$/, '').trim());
      editorEntryRef.current = "append";
    }
  };

  const handleInlineAddItem = async (groupId: string, name: string) => {
    if (!effectiveEstimateId) return;
    
    // Get the group's items to determine the next order value
    const groupItems = items.filter(item => item.groupId === groupId);
    const maxOrder = groupItems.reduce((max, item) => Math.max(max, item.order || 0), -1);
    
    // Inherit defaults from the group
    const group = groups.find(g => g.id === groupId);
    
    const newItem: InsertEstimateItem = {
      estimateId: effectiveEstimateId,
      name: name,
      groupId: groupId,
      type: 'Material',
      quantity: 0,
      unitType: 'Unit',
      // The configured Field Settings default, not the column's "incomplete" —
      // that was never a status, and rendered as a hardcoded "Todo" (#21).
      status: defaultStatusKey(estimateItemStatusCategory?.options) ?? 'incomplete',
      unitCostExTax: 0,
      taxAmount: 0,
      priceIncTax: 0,
      allowance: 'None',
      allowanceStatus: 'pending',
      wastagePercent: 0,
      proposalVisible: false,
      requestForQuote: false,
      isSelection: false,
      trackLabourHours: false,
      order: maxOrder + 1,
      costCode: group?.defaultCostCode || undefined,
      ...(group && (group as any).defaultCostCategoryId ? { costCategoryId: (group as any).defaultCostCategoryId } : {}),
    };
    
    pendingInlineAddRef.current = true;
    addItemMutation.mutate(newItem);
  };
  
  const handleCopyItem = (itemId: string) => {
    toast({
      title: "Copy item",
      description: "Copy item to another estimate - coming soon",
    });
  };

  // Bulk action handlers
  const handleBulkDelete = async () => {
    if (!effectiveEstimateId) return;
    
    try {
      const itemIds = Array.from(selectedItems);
      const groupIds = Array.from(selectedGroups);
      
      const itemResults = await Promise.allSettled(
        itemIds.map(itemId =>
          apiRequest(`/api/estimate-items/${itemId}`, 'DELETE')
        )
      );
      
      const groupResults = await Promise.allSettled(
        groupIds.map(groupId =>
          apiRequest(`/api/estimate-groups/${groupId}`, 'DELETE')
        )
      );
      
      const succeeded = [...itemResults, ...groupResults].filter(r => r.status === 'fulfilled').length;
      const failed = [...itemResults, ...groupResults].filter(r => r.status === 'rejected').length;
      
      // Always invalidate to refresh the UI
      queryClient.invalidateQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'items'] });
      queryClient.invalidateQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'groups'] });
      queryClient.invalidateQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'summary'] });
      setSelectedItems(new Set());
      setSelectedGroups(new Set());
      setIsBulkDeleteDialogOpen(false);
      
      if (failed === 0) {
        const totalCount = itemIds.length + groupIds.length;
        const itemWord = totalCount === 1 ? 'item' : 'items';
        toast({
          title: "Deleted successfully",
          description: `Successfully deleted ${totalCount} ${itemWord}`,
        });
      } else if (succeeded > 0) {
        toast({
          title: "Partial success",
          description: `Deleted ${succeeded} of ${itemIds.length + groupIds.length} items. ${failed} failed.`,
          variant: "destructive",
        });
      } else {
        // All deletions failed - find first error message
        const allResults = [...itemResults, ...groupResults];
        const firstRejection = allResults.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        const errorMessage = firstRejection?.reason?.message || 
                            (firstRejection?.reason && String(firstRejection.reason)) ||
                            "All deletions failed";
        toast({
          title: "Delete failed",
          description: errorMessage,
          variant: "destructive",
        });
      }
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delete items",
        variant: "destructive",
      });
    }
  };

  const handleBulkChangeStatus = async () => {
    if (!effectiveEstimateId || !bulkActionStatus) return;
    
    try {
      const itemIds = Array.from(selectedItems);
      const results = await Promise.allSettled(
        itemIds.map(itemId =>
          apiRequest(`/api/estimate-items/${itemId}`, 'PATCH', {
            status: bulkActionStatus
          })
        )
      );
      
      const succeeded = results.filter(r => r.status === 'fulfilled').length;
      const failed = results.filter(r => r.status === 'rejected').length;
      
      queryClient.invalidateQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'items'] });
      setSelectedItems(new Set());
      setIsBulkStatusDialogOpen(false);
      setBulkActionStatus('');
      
      if (failed === 0) {
        toast({
          title: "Status updated",
          description: `Successfully updated ${succeeded} items`,
        });
      } else if (succeeded > 0) {
        toast({
          title: "Partial success",
          description: `Updated ${succeeded} items, ${failed} failed`,
          variant: "destructive",
        });
      } else {
        const firstError = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
        toast({
          title: "Update failed",
          description: firstError?.reason?.message || "Failed to update status",
          variant: "destructive",
        });
      }
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update status",
        variant: "destructive",
      });
    }
  };

  const handleBulkChangeGroup = async () => {
    if (!effectiveEstimateId) return;
    
    try {
      const itemIds = Array.from(selectedItems);
      const results = await Promise.allSettled(
        itemIds.map(itemId =>
          apiRequest(`/api/estimate-items/${itemId}`, 'PATCH', {
            groupId: bulkActionGroup === 'none' ? null : bulkActionGroup
          })
        )
      );
      
      const succeeded = results.filter(r => r.status === 'fulfilled').length;
      const failed = results.filter(r => r.status === 'rejected').length;
      
      queryClient.invalidateQueries({ queryKey: ['/api/estimates', effectiveEstimateId, 'items'] });
      setSelectedItems(new Set());
      setIsBulkGroupDialogOpen(false);
      setBulkActionGroup('');
      
      if (failed === 0) {
        toast({
          title: "Group updated",
          description: `Successfully moved ${succeeded} items`,
        });
      } else if (succeeded > 0) {
        toast({
          title: "Partial success",
          description: `Moved ${succeeded} items, ${failed} failed`,
          variant: "destructive",
        });
      } else {
        const firstError = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
        toast({
          title: "Move failed",
          description: firstError?.reason?.message || "Failed to change group",
          variant: "destructive",
        });
      }
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to change group",
        variant: "destructive",
      });
    }
  };

  // Column reordering functions (auto-saved via debounced useEffect)
  const moveColumnUp = (columnId: string) => {
    hasUserModifiedRef.current = true;
    setColumns(prev => {
      const index = prev.findIndex(col => col.id === columnId);
      if (index > 0) {
        const newColumns = [...prev];
        [newColumns[index - 1], newColumns[index]] = [newColumns[index], newColumns[index - 1]];
        return newColumns;
      }
      return prev;
    });
  };

  const moveColumnDown = (columnId: string) => {
    hasUserModifiedRef.current = true;
    setColumns(prev => {
      const index = prev.findIndex(col => col.id === columnId);
      if (index < prev.length - 1) {
        const newColumns = [...prev];
        [newColumns[index + 1], newColumns[index]] = [newColumns[index], newColumns[index + 1]];
        return newColumns;
      }
      return prev;
    });
  };

  // Helper function to render an item row with its sub-items - CSS Grid based
  // Accepts optional visibleCols parameter to ensure consistency with header columns

  // Organize items by groups for display (including sub-items and hierarchical groups)
  const organizeItemsByGroups = () => {
    const filteredItems = getFilteredItems();
    const groupedItems: { [key: string]: EstimateItem[] } = {};
    const ungroupedItems: EstimateItem[] = [];

    // Sort groups by order
    const allSortedGroups = [...groups].sort((a, b) => (a.order || 0) - (b.order || 0));
    
    // Separate parent groups and subgroups
    const parentGroups = allSortedGroups.filter(g => !g.parentGroupId);
    const subgroupsByParent: { [key: string]: EstimateGroup[] } = {};
    
    // Organize subgroups by their parent
    allSortedGroups.filter(g => g.parentGroupId).forEach(subgroup => {
      if (!subgroupsByParent[subgroup.parentGroupId!]) {
        subgroupsByParent[subgroup.parentGroupId!] = [];
      }
      subgroupsByParent[subgroup.parentGroupId!].push(subgroup);
    });

    // Initialize group containers for all groups (parent and sub)
    allSortedGroups.forEach(group => {
      groupedItems[group.id] = [];
    });

    // First, filter only parent items (items without parentItemId)
    const parentItems = filteredItems.filter(item => !item.parentItemId);
    
    // Organize parent items into groups
    parentItems.forEach(item => {
      if (item.groupId && groupedItems[item.groupId]) {
        groupedItems[item.groupId].push(item);
      } else {
        ungroupedItems.push(item);
      }
    });

    // Sort items within each group by order, then by ID for stability
    Object.keys(groupedItems).forEach(groupId => {
      groupedItems[groupId].sort((a, b) => {
        const orderDiff = (a.order || 0) - (b.order || 0);
        if (orderDiff !== 0) return orderDiff;
        return a.id.localeCompare(b.id); // Stable sort by ID when order is same
      });
    });

    // Sort ungrouped items by order, then by ID for stability
    ungroupedItems.sort((a, b) => {
      const orderDiff = (a.order || 0) - (b.order || 0);
      if (orderDiff !== 0) return orderDiff;
      return a.id.localeCompare(b.id); // Stable sort by ID when order is same
    });

    return {
      sortedGroups: parentGroups,
      subgroupsByParent,
      groupedItems,
      ungroupedItems
    };
  };

  // Memoized grouping. Without this, organizeItemsByGroups() (which sorts every
  // group, buckets every item, and allocates fresh arrays) re-ran on EVERY
  // keystroke of an inline cell edit — editingValue lives on the root component,
  // so each character typed re-rendered the whole grid AND re-did this work.
  // Now it only recomputes when the items, groups, or filters actually change.
  const organizedView = useMemo(
    () => organizeItemsByGroups(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, groups, filterType, filterStatus, filterGroup, deferredSearchQuery],
  );

  // Auto-hide scrollbars on the grid scroll container (macOS overlay style):
  // invisible while idle, shown while scrolling, hidden ~1s after the last
  // scroll — matching the MoradaDataTable standard. A callback ref attaches the
  // listener whenever the container mounts (e.g. after switching to this tab).
  const scrollAutohideCleanup = React.useRef<(() => void) | null>(null);
  const gridEl = React.useRef<HTMLDivElement | null>(null);
  // The scroll box as state, so off-screen rows can watch it (LazyRows).
  const [gridScrollEl, setGridScrollEl] = useState<HTMLDivElement | null>(null);
  const gridScrollWatcher = useGridScrollWatcher(gridScrollEl);
  const gridScrollRef = React.useCallback((el: HTMLDivElement | null) => {
    gridEl.current = el;
    setGridScrollEl(el);
    if (scrollAutohideCleanup.current) {
      scrollAutohideCleanup.current();
      scrollAutohideCleanup.current = null;
    }
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      el.dataset.scrolling = "true";
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { delete el.dataset.scrolling; }, 1000);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    scrollAutohideCleanup.current = () => {
      el.removeEventListener("scroll", onScroll);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Drag and drop (revamp PR 3, Pragmatic): one monitor for the page, the
  // drop line / tint drawn by <TreeDropOverlay>, every drop a tree move.
  const dndReadRef = useRef<() => any>(() => null);
  dndReadRef.current = () => ({
    groups, lines: items, selectedItems, selectedGroups, collapsedItems, outline: outlineMap,
  });
  const treeDnd = useEstimateTreeDnd({
    scrollEl: gridScrollEl,
    enabled: !estimate?.isLocked,
    read: () => dndReadRef.current(),
    describe: (subjects) => {
      const first = subjects[0];
      if (!first) return { title: '' };
      if (first.type === 'group') {
        const g = groups.find((x) => x.id === first.id);
        const t = groupTotalsMap[first.id];
        const n = t?.lineCount ?? 0;
        return { title: g?.name || 'Group', chip: `${n} ${n === 1 ? 'item' : 'items'}${t ? ` · ${formatCurrency(t.clientAmountExTax)}` : ''}` };
      }
      const it = items.find((x) => x.id === first.id);
      return {
        title: it?.name || 'Line',
        chip: it ? formatCurrency(calculatePricingValues(it).clientPriceExTax) : undefined,
        count: subjects.length,
      };
    },
    onDrop: (subjects, target, edge) => treeMove.moveMany(subjects, target, edge),
    onOpenGroup: (groupId) => handleToggleGroupCollapse(groupId, true),
  });

  // When an editor closes, focus falls to the body and the arrow keys stop
  // reaching the grid. Hand it back so the cursor keeps working. preventScroll
  // matters: focusing a scroll container otherwise jumps it to the top.
  useEffect(() => {
    if (!editingCell && activeCell && gridEl.current) {
      const el = gridEl.current;
      if (!el.contains(document.activeElement)) {
        el.focus({ preventScroll: true });
      }
    }
  }, [editingCell, activeCell]);

  /**
   * Every cell editor focuses through here, so click-entry and type-entry end
   * in the same predictable place instead of each input deciding for itself.
   */
  const handleEditorFocus = (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    // Seeded by a keystroke: leave the caret where the browser put it, after
    // the character we just wrote. Selecting here is what ate it.
    if (editorEntryRef.current === "append") return;
    e.target.select();
  };

  /**
   * Keys handled while a cell is selected but NOT being edited. Once an editor
   * is open it owns the keyboard and handleCellKeyDown takes over.
   */
  // ── Tree moves from the keyboard (revamp PR 2) ─────────────────────────────
  // On the window, not the grid: after ticking a row's checkbox, focus is on
  // the checkbox, which the grid's own key handler never sees. Never while
  // typing (inputs, editors) or with a dialog open. Alt+↑/↓ moves the active
  // cell's line or the one selected row; Tab / Shift+Tab indent / outdent the
  // selected row only when no cell is active, so Tab still walks cells.
  const treeKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  treeKeyRef.current = (e: KeyboardEvent) => {
    if (editingCell || estimate?.isLocked || e.defaultPrevented) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]'))) return;
    if (e.metaKey || e.ctrlKey) return;
    const selectedRow = (): { id: string; type: 'group' | 'line' } | null => {
      // Ticking a group ticks its lines too: one group means that group.
      if (selectedGroups.size === 1) {
        const [gid] = Array.from(selectedGroups);
        const inside = new Set([gid, ...treeDescendantGroupIds(groups as any, gid)]);
        const stray = Array.from(selectedItems).some(id => !inside.has(items.find(i => i.id === id)?.groupId ?? ''));
        return stray ? null : { id: gid, type: 'group' };
      }
      if (selectedGroups.size === 0 && selectedItems.size === 1) {
        const [iid] = Array.from(selectedItems);
        return { id: iid, type: 'line' };
      }
      return null;
    };
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const subject = activeCell ? { id: activeCell.itemId, type: 'line' as const } : selectedRow();
      if (!subject) return;
      e.preventDefault();
      treeMove.keyMove(subject, e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    if (e.key === 'Tab' && !e.altKey && !activeCell) {
      const subject = selectedRow();
      if (!subject) return;
      e.preventDefault();
      treeMove.keyMove(subject, e.shiftKey ? 'outdent' : 'indent');
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => treeKeyRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Esc always leaves edit mode (§3.1). The text editors handle it themselves;
  // the dropdown cells (cost code, type, category) open as a closed trigger
  // with focus still on <body>, so the grid's own handler never heard the key
  // and the cell stayed stuck open. This catches it on the window instead.
  const escapeKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  escapeKeyRef.current = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !editingCell || e.defaultPrevented) return;
    const t = e.target as HTMLElement | null;
    // A confirm dialog open over the grid owns its own Escape.
    if (typeof t?.closest === 'function' && t.closest('[role="alertdialog"]')) return;
    const here = editingCell;
    handleCellCancel();
    setActiveCell(here);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => escapeKeyRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleGridKeyDown = (e: React.KeyboardEvent) => {
    if (!activeCell) return;
    // Typing in the Add line row (or any field that isn't a cell editor) is
    // that field's business, not the cell cursor's.
    const keyTarget = e.target as HTMLElement;
    if (!editingCell && keyTarget !== e.currentTarget && typeof keyTarget.closest === 'function'
      && keyTarget.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (editingCell) {
      // An editor is open but the browser has not moved focus into its input
      // yet. On a grid this size the render that mounts it can outlast a fast
      // typist's next keystroke, and those characters landed here and were
      // dropped — the "first letter or two go missing" after clicking a cell.
      // e.target is the grid container only while focus is still outside the
      // editor; once the input has it, the event is the input's and merely
      // bubbles through here, so this cannot double up.
      if (e.target === e.currentTarget && e.key.length === 1) {
        e.preventDefault();
        setEditingValue((prev: any) => `${prev ?? ""}${e.key}`);
      }
      return;
    }

    const arrows: Record<string, 'up' | 'down' | 'left' | 'right'> = {
      ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    };

    if (arrows[e.key]) {
      e.preventDefault();
      setActiveCell(prev => (prev ? moveActiveCell(prev, arrows[e.key]) ?? prev : prev));
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const dir = e.shiftKey ? 'left' : 'right';
      setActiveCell(prev => (prev ? moveActiveCell(prev, dir) ?? prev : prev));
      return;
    }

    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      setActiveCell(prev => (prev ? newLineCell(prev) ?? prev : prev));
      return;
    }

    if (e.key === 'Enter' || e.key === 'F2' || e.key === ' ') {
      e.preventDefault();
      activateCell(activeCell.itemId, activeCell.field);
      return;
    }

    if (e.key === 'Escape') {
      setActiveCell(null);
      setPanelLineId(null);
      return;
    }

    // Type to replace: a printable key opens the cell so the keystroke starts
    // the value, rather than being swallowed. Chips have nothing to type into.
    if (e.key.length === 1 && !estimate?.isLocked) {
      const columnId = columnForField(activeCell.field);
      if (columnId && INTERACTIVE_COLUMNS[columnId] === 'edit') {
        const item = items.find(i => i.id === activeCell.itemId);
        if (item) {
          e.preventDefault();
          handleCellEdit(item, activeCell.field);
          setEditingValue(e.key);
          editorEntryRef.current = "append";
        }
      }
    }
  };

  // Render cell based on column ID - returns grid-compatible div elements
  // The grid rows are drawn by the shared renderer in
  // components/estimates/estimateGridRow.tsx, so the estimate-template page can
  // draw the identical grid. This bag is everything those renderers used to
  // close over when they lived in this file.
  const gridCtx: EstimateGridCtx = {
    editingCell, activeCell, editingValue, setEditingValue, setEditingCell, setActiveCell,
    handleCellEdit, handleCellSave, handleCellCancel, handleCellKeyDown, handleEditorFocus, handlePriceListSelect, handleAssemblySelect, handlePickerAccept,
    estimate, columns, costCodes, costCategories, priceListItemMap, poLinkMap,
    selectionByEstimateItemId, estimateItemStatusCategory, estimateItemUnitCategory,
    calculatePricingValues, formatCurrency, getSubItems, getItem,
    hiddenMargin: hiddenMarginLines,
    driftByItem, onOpenDrift: (itemId: string) => { setDriftFocus(itemId); setDriftOpen(true); },
    handleSaveAsAssembly: (item: EstimateItem) => saveAsAssemblyMutation.mutate(item.id),
    selectedItems, handleToggleSelection, collapsedItems, handleToggleItemCollapse,
    updateItemMutation, costCodeMutation, createSelectionFromItemMutation, handleDuplicateItem, handleCopyItem,
    handleMoveItemTo: openMoveItemTo,
    handleUngroupItem: (id: string) => treeMove.moveToParent({ id, type: 'line' }, null),
    form, setEditingItemId, setIsEditDialogOpen, setIsAddItemOpen,
    setItemToDelete, setIsDeleteDialogOpen, setLocation, toast,
    takeoff: {
      measurements: takeoffMeasurements,
      categories: takeoffCategories,
      names: takeoffNames,
      preview: quantityPreview,
      onPick: (name, id) => {
        recordTakeoffPick(takeoffPicksRef.current, name, id);
        bumpTakeoffPicks((n) => n + 1);
      },
      onAddInTakeoff: () => setEstimateTab('takeoff'),
    },
  };

  // Rows are memoised (EstimateItemRows): each one redraws only when its own
  // line, its cursor/selection slice, or something in `rowShared` changes.
  // Anything a cell DRAWS from must be listed here, or the row shows it stale.
  const stableGridCtx = useStableGridCtx(gridCtx);
  const rowShared = [
    estimate, columns, costCodes, costCategories, priceListItemMap, poLinkMap,
    selectionByEstimateItemId, estimateItemStatusCategory, estimateItemUnitCategory,
    driftByItem, takeoffMeasurements, takeoffCategories, takeoffNames, quantityPreview,
    createSelectionFromItemMutation.isPending,
  ];

  const renderItemWithSubItems = (
    item: EstimateItem,
    groupContext?: { isInGroup?: boolean; isLastInGroup?: boolean },
    gridTemplate?: string,
    visibleCols?: ColumnConfig[],
    rowIndex: number = 0
  ) => (
    <EstimateItemRows
      key={item.id}
      ctx={stableGridCtx}
      item={item}
      subItems={getSubItems(item.id)}
      groupContext={groupContext}
      gridTemplate={gridTemplate}
      visibleCols={visibleCols}
      rowIndex={rowIndex}
      shared={rowShared}
      editingCell={editingCell}
      activeCell={activeCell}
      editingValue={editingValue}
      selectedItems={selectedItems}
      collapsedItems={collapsedItems}
    />
  );


  if (estimateLoading) {
    return (
      <div className="flex h-full flex-col">
        <div className="border-b border-border p-4">
          <div className="flex items-center space-x-4">
            <Button variant="ghost" size="icon" onClick={() => setLocation("/estimates")} aria-label="Back to Estimates">
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <div className="h-6 bg-muted rounded w-48 animate-pulse"></div>
          </div>
        </div>
        <div className="flex-1 p-4">
          <div className="animate-pulse space-y-4">
            <div className="h-32 bg-muted rounded"></div>
            <div className="h-64 bg-muted rounded"></div>
          </div>
        </div>
      </div>
    );
  }

  if ((estimateError || !estimate) && !isNewEstimate) {
    return (
      <div className="flex h-full flex-col">
        <div className="border-b border-border p-4">
          <div className="flex items-center space-x-4">
            <Button variant="ghost" size="icon" onClick={() => setLocation("/estimates")} aria-label="Back to Estimates">
              <ArrowLeft className="w-4 h-4" />
            </Button>
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <h2 className="text-xl font-semibold mb-2">Estimate Not Found</h2>
            <p className="text-muted-foreground">
              The estimate you're looking for doesn't exist or has been removed.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Handle new estimate creation
  if (isNewEstimate) {
    return (
      <div className="flex h-full flex-col">
        {/* Header */}
        <div className="border-b border-border p-4">
          <div className="flex items-center space-x-4">
            <Button variant="ghost" size="icon" onClick={() => setLocation("/estimates")} aria-label="Back to Estimates">
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <h1 className="text-2xl font-semibold">New Estimate</h1>
          </div>
        </div>

        {/* Creation Form */}
        <div className="flex-1 p-6">
          <div className="max-w-md mx-auto">
            <div className="space-y-6">
              <div>
                <label className="text-sm font-medium mb-2 block">Project</label>
                <p className="text-base font-medium text-muted-foreground">
                  {project?.name || 'Loading project...'}
                </p>
              </div>
              
              <div className="space-y-2">
                <label htmlFor="estimate-name" className="text-sm font-medium block">
                  Estimate Name *
                </label>
                <Input
                  id="estimate-name"
                  placeholder="Enter estimate name..."
                  value={newEstimateName}
                  onChange={(e) => setNewEstimateName(e.target.value)}
                  data-testid="input-new-estimate-name"
                />
              </div>

              <div className="flex space-x-3">
                <Button
                  onClick={handleCreateEstimate}
                  disabled={!newEstimateName.trim() || createEstimateMutation.isPending}
                  data-testid="button-create-estimate"
                >
                  {createEstimateMutation.isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Creating...
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4 mr-2" />
                      Create Estimate
                    </>
                  )}
                </Button>
                <Button variant="outline" onClick={() => setLocation("/estimates")} data-testid="button-cancel-create-estimate">
                  Cancel
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isPhone && estimate && liveMoney) {
    return (
      <EstimatePhoneView
        name={estimate.name}
        projectName={project?.name ?? null}
        revLabel={getRevLabel(estimate.version ?? 1)}
        status={estimate.status}
        money={liveMoney}
        updatedAt={estimate.updatedAt as any}
        groups={phoneGroups}
        onBack={() => setLocation(projectId ? `/projects/${projectId}/estimates` : "/estimates")}
      />
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header — breadcrumb floats on the deep page canvas; summary sits in its own floating card */}
      <div className="flex-shrink-0">


      {/* Header (revamp §1.2–1.5, Figma frames 1 + 5): title row with the Rev
          picker, status pill and padlock; meta line; contract note. */}
      {estimate && (() => {
        const life = estimateLifecycle(estimate.status);
        const isContract = life === "contract";
        const isApproved = life === "approved";
        const isArchived = life === "archived";
        const deleteBlocked = !estimateDeletePolicy(estimate, { isAdmin: true }).ok;
        const canDelete = !deleteBlocked && isAdminUser;
        const extraStatuses = estimateStatuses.filter(
          (o) => !getEstimateStatus(o.key) && !["working", "locked"].includes(o.key),
        );
        const pill = <EstimateStatusPill status={estimate.status} options={estimateStatuses} data-testid="pill-estimate-status" />;
        return (
          <div className="flex flex-col gap-[7px] border-b border-[hsl(var(--sheet-border))] pb-3 pl-3 pr-3 pt-3" data-testid="estimate-header">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 flex-shrink-0"
                onClick={() => setLocation(backTarget ?? `/projects/${project?.id}/estimates`)}
                data-testid="button-back-to-estimates"
                aria-label="Back to Estimates"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </Button>
              {isEditingName ? (
                <Input
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  onKeyDown={handleNameKeyDown}
                  onBlur={handleNameSave}
                  className="h-7 max-w-[320px] border-0 border-b border-primary bg-transparent p-0 px-1 text-xl font-semibold focus-visible:ring-0 focus-visible:ring-offset-0"
                  data-testid="input-estimate-name"
                  autoFocus
                />
              ) : (
                <span
                  className="min-w-0 cursor-pointer truncate text-xl font-semibold text-foreground transition-colors hover:text-primary"
                  data-testid="text-estimate-title"
                  onClick={handleNameEdit}
                  title="Click to rename"
                >
                  {estimate.name || "Estimate"}
                </span>
              )}
              <RevPicker
                current={estimate as any}
                versions={estimateVersions as any}
                open={isRevPickerOpen}
                onOpenChange={setIsRevPickerOpen}
                onSelect={(v) => setLocation(`/projects/${v.projectId}/estimates/${v.id}`)}
                onNewRevision={() => createVersionMutation.mutate(undefined)}
              />
              {life === "draft" ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="shrink-0 rounded-[5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="button-estimate-status" title="Change status">
                      {pill}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-44">
                    {WORKING_ESTIMATE_STATUSES.map((key) => (
                      <DropdownMenuItem
                        key={key}
                        onSelect={() => key !== canonicalEstimateStatus(estimate.status) && statusMutation.mutate(key)}
                        data-testid={`status-option-${key}`}
                      >
                        <EstimateStatusPill status={key} />
                      </DropdownMenuItem>
                    ))}
                    {extraStatuses.map((o) => (
                      <DropdownMenuItem key={o.key} onSelect={() => o.key !== estimate.status && statusMutation.mutate(o.key)} data-testid={`status-option-${o.key}`}>
                        <EstimateStatusPill status={o.key} options={estimateStatuses} />
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <div className="px-2 py-1 text-[11px] leading-snug text-muted-foreground">
                      Approved comes from the Approve button.
                    </div>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <span className="shrink-0">{pill}</span>
              )}
              {!isContract && (
                <EstimateLockToggle
                  locked={!!estimate.isLocked}
                  canUnlock={isAdminUser}
                  pending={lockMutation.isPending || unlockMutation.isPending}
                  onLock={() => lockMutation.mutate(undefined)}
                  onUnlockRequest={() => setUnlockDialogOpen(true)}
                />
              )}
              <span className="flex-1" />
              {effectiveEstimateId && <EstimateNotesPopover estimateId={effectiveEstimateId} />}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    className="flex h-7 w-7 items-center justify-center rounded-md border text-xs hover-elevate active-elevate-2"
                    data-testid="button-estimate-options"
                    title="Estimate settings"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-64 p-3" align="end">
              <p className="text-table font-medium text-muted-foreground uppercase tracking-wide mb-2">Builder Margin</p>
              <div className="relative mb-3">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  defaultValue={estimate?.projectMarkupPercent || 0}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                  onBlur={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v) && v !== (estimate?.projectMarkupPercent || 0)) {
                      updateMarkupMutation.mutate({ projectMarkupPercent: v });
                    }
                  }}
                  disabled={estimate?.isLocked}
                  className="h-8 text-sm pr-7"
                  data-testid="input-builder-margin-popover"
                />
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">%</span>
              </div>
              <button
                className="flex items-center justify-between w-full px-2 h-8 mb-3 text-sm rounded-md border border-border hover-elevate active-elevate-2"
                onClick={() => setIsHiddenMarginOpen(true)}
                data-testid="button-hidden-margin"
              >
                <span>Hidden margin</span>
                <span className="text-xs text-muted-foreground">{estimate?.hideAllowanceMargin ? "On" : "Off"}</span>
              </button>
              <p className="text-table font-medium text-muted-foreground uppercase tracking-wide mb-2">Import / Export</p>
              <div className="flex flex-col gap-1 mb-3">
                <button
                  className="flex items-center gap-2 px-2 h-8 text-sm rounded-md border border-border hover-elevate active-elevate-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  onClick={() => setIsImportOpen(true)}
                  disabled={estimate?.isLocked}
                  data-testid="button-import-from-popover"
                >
                  <Upload className="w-3.5 h-3.5" /> Import from Excel
                </button>
                <button
                  className="flex items-center gap-2 px-2 h-8 text-sm rounded-md border border-border hover-elevate active-elevate-2"
                  onClick={handleExportEstimateXLSX}
                  data-testid="button-export-xlsx"
                >
                  <Download className="w-3.5 h-3.5" /> Export to Excel
                </button>
                <button
                  className="flex items-center gap-2 px-2 h-8 text-sm rounded-md border border-border hover-elevate active-elevate-2"
                  onClick={handleDownloadImportTemplate}
                  data-testid="button-download-template"
                >
                  <FileText className="w-3.5 h-3.5" /> Download import template
                </button>
              </div>
              <p className="text-table font-medium text-muted-foreground uppercase tracking-wide mb-2">Assignees</p>
              <MultiUserSelect
                value={estimate?.assigneeIds || []}
                onValueChange={(assigneeIds) => updateAssigneesMutation.mutate(assigneeIds)}
                placeholder="Assignees"
                disabled={estimate?.isLocked}
                className="w-full"
                data-testid="select-estimate-assignees"
              />
              <Separator className="my-3" />
              <div className="flex flex-col gap-0.5">
                <button
                  className="flex items-center gap-2 px-2 py-1.5 text-xs rounded-md hover-elevate w-full text-left"
                  onClick={handleOpenEditEstimateDialog}
                  data-testid="button-edit-estimate"
                >
                  <Edit className="w-3.5 h-3.5 text-muted-foreground" />
                  Edit estimate details
                </button>
                <button
                  className="flex items-center gap-2 px-2 py-1.5 text-xs rounded-md hover-elevate w-full text-left disabled:opacity-40 disabled:cursor-not-allowed"
                  onClick={() => setIsImportOpen(true)}
                  disabled={estimate?.isLocked}
                  data-testid="button-import-estimate"
                >
                  <Upload className="w-3.5 h-3.5 text-muted-foreground" />
                  Import items
                </button>
                <button
                  className="flex items-center gap-2 px-2 py-1.5 text-xs rounded-md hover-elevate w-full text-left disabled:opacity-40 disabled:cursor-not-allowed"
                  onClick={() => setIsTemplatePickerOpen(true)}
                  disabled={estimate?.isLocked}
                  data-testid="button-load-template"
                >
                  <LayoutTemplate className="w-3.5 h-3.5 text-muted-foreground" />
                  Load from template
                </button>
                <button
                  className="flex items-center gap-2 px-2 py-1.5 text-xs rounded-md hover-elevate w-full text-left disabled:opacity-40 disabled:cursor-not-allowed"
                  onClick={() => setIsCatalogOpen(true)}
                  disabled={estimate?.isLocked}
                  data-testid="button-open-catalog"
                >
                  <Package className="w-3.5 h-3.5 text-muted-foreground" />
                  Add assembly
                </button>
                <button
                  className="flex items-center gap-2 px-2 py-1.5 text-xs rounded-md hover-elevate w-full text-left"
                  onClick={() => setHideAddLines(v => !v)}
                  data-testid="button-toggle-add-lines"
                >
                  {hideAddLines
                    ? <Eye className="w-3.5 h-3.5 text-muted-foreground" />
                    : <EyeOff className="w-3.5 h-3.5 text-muted-foreground" />}
                  {hideAddLines ? 'Show "Add Line" rows' : 'Hide "Add Line" rows'}
                </button>
              </div>
                </PopoverContent>
              </Popover>
              <EstimateSaveIndicator />
              <EstimateExportSend
                projectId={headerProjectId}
                proposal={linkedProposal}
                clientName={headerClient?.name ?? null}
                totalCents={liveMoney?.totalCents ?? null}
                estimateName={estimate?.name ?? ''}
              />
              {/* Two stages (Jed's ruling): Approve, then Mark as Contract. */}
              {life === "draft" && (
                <Button
                  size="sm"
                  className="h-7 px-3 text-xs"
                  onClick={() => setApproveDialogRevisionId(effectiveEstimateId ?? null)}
                  disabled={approveMutation.isPending}
                  data-testid="button-approve-estimate"
                >
                  Approve
                </Button>
              )}
              {isApproved && (
                <Button
                  size="sm"
                  className="h-7 gap-1.5 px-3 text-xs"
                  onClick={() => setContractDialogRevisionId(effectiveEstimateId ?? null)}
                  disabled={contractMutation.isPending}
                  data-testid="button-mark-contract"
                >
                  <Lock className="h-3 w-3" />
                  Mark as Contract
                </Button>
              )}
              {isContract && (
                <StatusPillTooltip text="The signed contract. Revert to Approved is in the ⋮ menu.">
                  <span
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-[hsl(152_37%_37%)] pl-2.5 pr-3 text-xs font-semibold text-white"
                    data-testid="state-contracted"
                  >
                    <Check className="h-3 w-3" />
                    Contracted
                  </span>
                </StatusPillTooltip>
              )}
              {effectiveEstimateId && (
                <EstimateHistoryPopover
                  open={isHistoryOpen}
                  onOpenChange={setIsHistoryOpen}
                  entries={estimateHistory.list.data}
                  loading={estimateHistory.list.isLoading}
                  locked={!!estimate.isLocked}
                  onUndoTo={(batchId) => void estimateHistory.undoTo(batchId)}
                  anchor={<span className="inline-flex" />}
                />
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                    aria-label="More"
                    data-testid="button-estimate-more"
                  >
                    <MoreVertical className="h-3.5 w-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem onSelect={() => setIsHistoryOpen(true)} data-testid="menu-estimate-history">
                    <History className="mr-2 h-3.5 w-3.5" />
                    History
                    <span className="ml-auto text-[11px] text-muted-foreground">⌘Z</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setTimeout(() => setIsRevPickerOpen(true), 0)} data-testid="menu-estimate-revisions">
                    <Layers className="mr-2 h-3.5 w-3.5" />
                    Revisions
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => createVersionMutation.mutate(undefined)}
                    disabled={createVersionMutation.isPending}
                    data-testid="menu-estimate-duplicate"
                  >
                    <Copy className="mr-2 h-3.5 w-3.5" />
                    Duplicate as new revision
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => setLocation(`/projects/${estimate?.projectId ?? projectId}/estimates/${effectiveEstimateId}/compare`)}
                    disabled={estimateVersions.length < 2 || !(estimate?.projectId ?? projectId)}
                    data-testid="menu-estimate-compare"
                  >
                    <GitCompareArrows className="mr-2 h-3.5 w-3.5" />
                    Compare revisions
                  </DropdownMenuItem>
                  {(isApproved || isContract || isArchived) && <DropdownMenuSeparator />}
                  {isApproved && (
                    <DropdownMenuItem onSelect={() => revertMutation.mutate({ target: "draft" })} data-testid="button-revert-to-draft">
                      <Undo2 className="mr-2 h-3.5 w-3.5" />
                      Revert to Draft
                    </DropdownMenuItem>
                  )}
                  {isContract && (
                    <DropdownMenuItem onSelect={() => revertMutation.mutate({ target: "approved" })} data-testid="button-revert-to-approved">
                      <Undo2 className="mr-2 h-3.5 w-3.5" />
                      Revert to Approved
                    </DropdownMenuItem>
                  )}
                  {isArchived && (
                    <DropdownMenuItem onSelect={() => statusMutation.mutate("draft")} data-testid="menu-estimate-restore">
                      <Undo2 className="mr-2 h-3.5 w-3.5" />
                      Restore to Draft
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  {!isArchived && (
                    <DropdownMenuItem
                      onSelect={() => setArchiveDialogOpen(true)}
                      disabled={archiveMutation.isPending}
                      data-testid="button-archive-estimate"
                    >
                      <Archive className="mr-2 h-3.5 w-3.5" />
                      Archive
                    </DropdownMenuItem>
                  )}
                  {canDelete ? (
                    <DropdownMenuItem
                      onSelect={() => setDeleteDialogOpen(true)}
                      className="text-destructive focus:text-destructive"
                      data-testid="menu-estimate-delete"
                    >
                      <Trash2 className="mr-2 h-3.5 w-3.5" />
                      Delete…
                    </DropdownMenuItem>
                  ) : (
                    <StatusPillTooltip text={deleteBlocked ? DELETE_BLOCKED_MESSAGE : "Only an admin can delete an estimate."}>
                      <div>
                        <DropdownMenuItem disabled className="text-destructive" data-testid="menu-estimate-delete">
                          <Trash2 className="mr-2 h-3.5 w-3.5" />
                          Delete…
                        </DropdownMenuItem>
                      </div>
                    </StatusPillTooltip>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="pl-8">
              <EstimateMetaLine
                estimate={estimate as any}
                project={project ?? null}
                groupCount={groups.length}
                lineCount={items.length}
              />
            </div>
            {(isApproved || isContract) && project?.id && (
              <div className="pl-8">
                <ContractNote status={estimate.status} version={estimate.version} projectId={project.id} />
              </div>
            )}
          </div>
        );
      })()}

      </div>{/* end header card */}

      {/* Main Content — floating card on the deep page canvas; only table content scrolls horizontally */}
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">

        {/* Tab navigation — Bills-style compact pill tabs */}
        <div className="h-9 flex items-center border-b border-border bg-muted/30 flex-shrink-0 px-2 gap-1">
          {(['estimate', 'enotes', 'labour'] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setEstimateTab(tab)}
              className={
                estimateTab === tab
                  ? 'h-6 px-3 text-xs font-medium rounded-md bg-primary text-primary-foreground transition-colors'
                  : 'h-6 px-3 text-xs font-medium rounded-md hover-elevate text-muted-foreground transition-colors'
              }
            >
              {tab === 'estimate' ? 'Estimate' : tab === 'enotes' ? 'Details' : 'Labour'}
            </button>
          ))}
          <button
            onClick={() => setEstimateTab('takeoff')}
            className={
              estimateTab === 'takeoff'
                ? 'h-6 px-3 text-xs font-medium rounded-md bg-primary text-primary-foreground transition-colors'
                : 'h-6 px-3 text-xs font-medium rounded-md hover-elevate text-muted-foreground transition-colors'
            }
            data-testid="tab-takeoff"
          >
            Takeoff
          </button>
          {/* Spacer + E-Notes progress bar + Checklist bar */}
          <div className="flex-1" />
          {estimateTab === 'enotes' && enotesStats.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground px-2">
              <span className="tabular-nums">{detailStats.done}/{detailStats.total}</span>
              <div className="w-20 bg-muted rounded-full h-1.5 overflow-hidden">
                <div className="bg-primary h-full rounded-full transition-all"
                  style={{ width: `${detailStats.total > 0 ? (detailStats.done / detailStats.total) * 100 : 0}%` }} />
              </div>
              <span className="text-data">done</span>
            </div>
          )}
          {effectiveEstimateId && project?.id && (
            <EstimateChecklistPopover estimateId={effectiveEstimateId} projectId={project.id} wide />
          )}
        </div>

        <div className={estimateTab !== 'enotes' ? 'hidden' : 'flex-1 flex flex-col min-h-0'}>
          {!visitedTabsRef.current.has('enotes') ? null : effectiveEstimateId && !isNewEstimate ? (
            <EstimateEnotes estimateId={effectiveEstimateId} />
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">Save the estimate first to access Details.</div>
          )}
        </div>

        <div className={estimateTab !== 'labour' ? 'hidden' : 'flex-1 flex flex-col min-h-0'}>
          {!visitedTabsRef.current.has('labour') ? null : project?.id ? (
            <LabourEstimatePanel projectId={project.id} />
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">Loading project…</div>
          )}
        </div>

        <div className={estimateTab !== 'takeoff' ? 'hidden' : 'flex-1 flex flex-col min-h-0'}>
          {!visitedTabsRef.current.has('takeoff') ? null : project?.id ? (
            /* This estimate's own take-off (each estimate and revision has its own). */
            <Takeoff projectId={project.id} estimateId={effectiveEstimateId ?? undefined} />
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">Loading project…</div>
          )}
        </div>

        <div className={estimateTab !== 'estimate' ? 'hidden' : 'flex-1 flex flex-col min-h-0'}>

        {/* Scope / Client views get their own quiet toolbar: no editing tools. */}
        {estimateView !== 'pricing' && (
          <div className="flex items-center gap-2 px-4 h-[34px] border-b border-border bg-background flex-shrink-0" data-testid="estimate-view-toolbar">
            <EstimateViewTabs value={estimateView} onChange={setEstimateView} />
            <span className="ml-2 text-[11.5px] text-muted-foreground/80 truncate hidden md:inline">{viewHint(estimateView)}</span>
            <div className="flex-1" />
            {estimateView === 'scope' && <ScopeSummaryText summary={scopeView.summary} />}
            {estimateView === 'client' && <ClientShowToggles show={clientShow} onChange={setClientShow} />}
            {estimateView === 'scope' && (
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
                <Input
                  placeholder="Search scope..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-6 w-44 pl-7 pr-3 text-xs bg-card border border-border rounded-md placeholder:text-muted-foreground"
                  data-testid="input-search-scope"
                />
              </div>
            )}
          </div>
        )}

        {/* Toolbar row — does NOT scroll horizontally */}
        <div className={estimateView !== 'pricing' ? 'hidden' : "flex items-center justify-between gap-2 px-4 py-1.5 border-b border-border bg-background flex-shrink-0"}>
              {/* Left: Controls + Filter Chips */}
              <div className="flex items-center gap-1.5 flex-1">
                <EstimateViewTabs value={estimateView} onChange={setEstimateView} />
                <div className="w-px h-4 bg-border mx-1" />
                {/* Group Expand/Collapse - Icon only */}
                {groups.length > 0 && (
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          className="h-6 w-6 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-center"
                          onClick={handleToggleAllGroups}
                          data-testid="button-toggle-all-groups"
                        >
                          {groups.some(group => !group.isCollapsed) ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>{groups.some(group => !group.isCollapsed) ? 'Collapse all groups' : 'Expand all groups'}</TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                )}
                
                {/* Search Input */}
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
                  <Input
                    placeholder="Search items..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-6 w-48 pl-7 pr-3 text-xs bg-card border border-border rounded-md placeholder:text-muted-foreground"
                    data-testid="input-search-items"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-1 top-1/2 -translate-y-1/2 h-4 w-4 flex items-center justify-center text-muted-foreground hover:text-foreground"
                      data-testid="button-clear-search"
                    >
                      ×
                    </button>
                  )}
                </div>
                
                {/* Updates available: catalogue prices or Library recipes moved on. */}
                {driftCount > 0 && (
                  <button
                    className="h-6 px-2 text-xs border rounded-md flex items-center gap-1 bg-amber-light text-foreground border-amber/40 hover-elevate"
                    onClick={() => { setDriftFocus(null); setDriftOpen(true); }}
                    title="Prices or assemblies in the Library have changed since these lines were priced"
                    data-testid="button-drift-review"
                  >
                    <RefreshCw className="h-3 w-3 text-amber" />
                    {driftCount} update{driftCount === 1 ? "" : "s"}
                  </button>
                )}
                <DriftReviewDialog
                  open={driftOpen}
                  onOpenChange={setDriftOpen}
                  prices={drift?.prices ?? []}
                  assemblies={drift?.assemblies ?? []}
                  onApply={(choice) => applyDriftMutation.mutate(choice)}
                  pending={applyDriftMutation.isPending}
                  locked={!!estimate?.isLocked}
                  focusItemId={driftFocus}
                />
                {estimate && (
                  <HiddenMarginDialog
                    open={isHiddenMarginOpen}
                    onOpenChange={setIsHiddenMarginOpen}
                    estimate={estimate}
                    items={items}
                    groups={groups}
                  />
                )}

                {/* Filters — one button + popover (Type / Status / Group) */}
                {(() => {
                  const activeFilterCount =
                    (filterType !== 'all' ? 1 : 0) +
                    (filterStatus !== 'all' ? 1 : 0) +
                    (filterGroup !== 'all' ? 1 : 0);
                  const hasActiveFilters = activeFilterCount > 0;
                  return (
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          className={`relative h-6 w-6 text-xs border rounded-md flex items-center justify-center hover-elevate active-elevate-2 transition-colors ${
                            hasActiveFilters ? 'bg-primary/10 text-primary border-primary/20' : 'border-border text-foreground'
                          }`}
                          data-testid="button-filter"
                          title={hasActiveFilters ? `Filter (${activeFilterCount})` : 'Filter'}
                          aria-label="Filter"
                        >
                          <Filter className="w-3 h-3" />
                          {hasActiveFilters && (
                            <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-primary text-primary-foreground text-[9px] leading-[14px] font-semibold text-center" data-testid="badge-filter-count">
                              {activeFilterCount}
                            </span>
                          )}
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-64 p-3 space-y-3" data-testid="popover-estimate-filters">
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">Type</p>
                          <Select value={filterType} onValueChange={(v) => { hasUserModifiedRef.current = true; setFilterType(v); }}>
                            <SelectTrigger className="h-8 text-xs" data-testid="filter-type"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All Types</SelectItem>
                              {Array.from(new Set(items.map(item => item.type))).map(type => (
                                <SelectItem key={type} value={type}>{type}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">Status</p>
                          <Select value={filterStatus} onValueChange={(v) => { hasUserModifiedRef.current = true; setFilterStatus(v); }}>
                            <SelectTrigger className="h-8 text-xs" data-testid="filter-status"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All Status</SelectItem>
                              {estimateItemStatusCategory?.options?.filter((opt: any) => opt.isActive).map((option: any) => (
                                <SelectItem key={option.key} value={option.key}>{option.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">Group</p>
                          <Select value={filterGroup} onValueChange={(v) => { hasUserModifiedRef.current = true; setFilterGroup(v); }}>
                            <SelectTrigger className="h-8 text-xs" data-testid="filter-group"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All Groups</SelectItem>
                              <SelectItem value="ungrouped">Ungrouped</SelectItem>
                              {groups.filter(g => !g.parentGroupId).map(g => (
                                <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        {hasActiveFilters && (
                          <button
                            className="w-full h-7 text-xs rounded-md border border-border hover-elevate active-elevate-2"
                            onClick={() => { hasUserModifiedRef.current = true; setFilterType('all'); setFilterStatus('all'); setFilterGroup('all'); }}
                            data-testid="button-clear-filters"
                          >
                            Clear filters
                          </button>
                        )}
                      </PopoverContent>
                    </Popover>
                  );
                })()}
              </div>

              {/* Right: Controls */}
              <div className="flex items-center gap-1.5">
                <EstimateColumnsPicker
                  columns={columns}
                  onChange={(next) => { hasUserModifiedRef.current = true; setColumns(next); }}
                />

                <button
                  className="h-6 px-2 text-xs font-medium bg-card border border-border rounded-md text-foreground hover:bg-muted/50 transition-colors flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                  data-testid="button-add-group"
                  onClick={handleAddGroup}
                  disabled={estimate?.isLocked}
                >
                  <FolderPlus className="w-3 h-3" />
                  <span>Group</span>
                </button>

                <button
                  className="h-6 px-2.5 text-xs font-semibold bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                  data-testid="button-add-item"
                  onClick={handleAddItem}
                  disabled={estimate?.isLocked}
                >
                  <Plus className="w-3 h-3" />
                  <span>New Item</span>
                </button>
              </div>
        </div>
        {/* Scrollable content area — only this scrolls horizontally */}
        {estimateView === 'scope' && (
          <EstimateScopeView groups={groups as any} lines={items as any} search={searchQuery} />
        )}
        {estimateView === 'client' && estimate && (
          <EstimateClientView
            groups={groups as any}
            lines={items as any}
            options={clientViewOptions}
            show={clientShow}
            companyName={companySettings?.companyName || companySettings?.nickname || null}
            title={project?.name ? `${project.name} — ${estimate.name}` : estimate.name}
            preparedFor={[clientContact?.name ? `Prepared for ${clientContact.name}` : null, project?.location || null].filter(Boolean).join(' · ') || null}
            revLabel={`Rev ${String.fromCharCode(64 + (estimate.version ?? 1))}`}
            date={estimate.updatedAt}
          />
        )}
        <div className={estimateView !== 'pricing' ? 'hidden' : "flex flex-1 min-h-0"}>
        <div
          ref={gridScrollRef}
          className="flex-1 min-w-0 overflow-auto min-h-0 dt-autohide-scrollbar focus:outline-none"
          tabIndex={0}
          onKeyDown={handleGridKeyDown}
          onPaste={handleGridPaste}
          data-testid="estimate-grid-scroll"
        >
          <GridScrollRootContext.Provider value={gridScrollWatcher}>
          <div className="inline-block min-w-full">
            <div className="bg-background">
              {itemsLoading || groupsLoading ? (
                  <div className="animate-pulse space-y-3">
                    {[...Array(3)].map((_, i) => (
                      <div key={i} className="h-32 bg-muted rounded-lg"></div>
                    ))}
                  </div>
                ) : items.length === 0 && groups.length === 0 ? (
                  <EmptyState
                    icon={FileText}
                    title="Nothing in this estimate yet"
                    description="Add a group to organise items, or start adding items directly."
                    action={{
                      label: "Add Item",
                      onClick: handleAddItem,
                      icon: Plus,
                      disabled: estimate?.isLocked,
                      "data-testid": "button-add-first-item",
                    }}
                    secondaryActions={[
                      {
                        label: "Add Group",
                        onClick: handleAddGroup,
                        icon: FolderPlus,
                        disabled: estimate?.isLocked,
                        "data-testid": "button-add-first-group",
                      },
                      {
                        label: "Import Items",
                        onClick: () => setIsImportOpen(true),
                        icon: Upload,
                        disabled: estimate?.isLocked,
                        "data-testid": "button-import-items",
                      },
                      {
                        label: "Load Template",
                        onClick: () => setIsTemplatePickerOpen(true),
                        icon: LayoutTemplate,
                        disabled: estimate?.isLocked,
                        "data-testid": "button-load-template-empty",
                      },
                      {
                        label: "Assembly",
                        onClick: () => setIsCatalogOpen(true),
                        icon: Package,
                        disabled: estimate?.isLocked,
                        "data-testid": "button-open-catalog",
                      },
                    ]}
                    variant="inline"
                    className="py-16"
                  />
                ) : (
                  <>
                    <div className="space-y-4">
{(() => {
                      const { sortedGroups, subgroupsByParent, groupedItems, ungroupedItems } = organizedView;

                      const tableWidth = columns.filter(col => col.visible).reduce((sum, col) => sum + col.widthPx, 0) + 80 + 40;
                      
                      // Generate CSS Grid template (no 32px handle column — handle floats in dead zone)
                      const visibleCols = columns.filter(col => col.visible);
                      const gridTemplate = `40px ${visibleCols.map(c => `${c.widthPx}px`).join(' ')} 80px`;
                      
                      // Get all subgroups for passing to EstimateGroupCard
                      const allSubgroups = groups.filter(g => g.parentGroupId);
                      
                      return (
                        <div style={{ minWidth: `${tableWidth}px` }}>
                          {/* Column headings — shared with the template page */}
                          <EstimateGridHeader
                            visibleCols={visibleCols}
                            gridTemplate={gridTemplate}
                            tableWidth={tableWidth}
                            allSelected={selectedItems.size > 0 && selectedItems.size === items.length}
                            onSelectAll={handleSelectAll}
                            selectAllDisabled={estimate?.isLocked}
                            onResizeStart={(columnId, e) => startColumnResize(columnId, e, columns.find((c) => c.id === columnId)?.widthPx ?? 100)}
                            resizingColumn={resizingColumn}
                          />
                          
                          <div className="space-y-2 py-2">
                            {/* Ungrouped items - CSS Grid based */}
                            {ungroupedItems.length > 0 && (
                              <Card className="rounded-md overflow-hidden" style={{ minWidth: `${tableWidth}px` }}>
                                <div role="grid" style={{ width: `${tableWidth}px`, minWidth: `${tableWidth}px` }}>
                                  {ungroupedItems.map((item, idx) => renderItemWithSubItems(item, undefined, gridTemplate, visibleCols, idx))}
                                </div>
                              </Card>
                            )}
                            
                            {/* Grouped items using EstimateGroupCard */}
                            {sortedGroups.map((group, groupIndex) => {
                              return (
                                <EstimateGroupCard
                                  key={`group-${group.id}`}
                                  group={group}
                                  groupedItems={groupedItems}
                                  columns={columns}
                                  tableWidth={tableWidth}
                                  gridTemplate={gridTemplate}
                                  visibleCols={visibleCols}
                                  handleToggleGroupCollapse={handleToggleGroupCollapse}
                                  renderItemRow={renderItemWithSubItems}
                                  onDeleteGroup={(groupId) => {
                                    setGroupToDelete(groupId);
                                    setIsDeleteGroupDialogOpen(true);
                                  }}
                                  onEditGroup={handleEditGroup}
                                  onEditGroupDescription={(groupId) => {
                                    const group = groups.find(g => g.id === groupId);
                                    setEditingGroupDescription({ groupId, value: group?.description ?? "" });
                                  }}
                                  onDuplicateGroup={handleDuplicateGroup}
                                  onCopyGroup={handleCopyGroup}
                                  onAddSubgroup={handleAddSubgroup}
                                  onMoveTo={openMoveGroupTo}
                                  outlineMap={outlineMap}
                                  onMakeTopLevel={(id) => treeMove.moveToParent({ id, type: 'group' }, null)}
                                  onAddItemToGroup={handleAddItemToGroup}
                                  onInlineAddItem={handleInlineAddItem}
                                  renderAddLineRow={(groupId, rowTemplate, rowCols) => (
                                    <AddLineRow
                                      key={`add-${groupId}`}
                                      groupId={groupId}
                                      gridTemplate={rowTemplate}
                                      tableWidth={tableWidth}
                                      visibleCols={rowCols}
                                      units={estimateUnitNames}
                                      onCreate={handleAddLineRowCreate}
                                      onPasteLines={pasteLinesInto}
                                      onFocusRow={() => setActiveCell(null)}
                                    />
                                  )}
                                  isLocked={estimate?.isLocked || false}
                                  selectedItems={selectedItems}
                                  selectedGroups={selectedGroups}
                                  onToggleGroupSelection={handleToggleGroupSelection}
                                  nestingLevel={0}
                                  groupTotals={groupTotalsMap[group.id]}
                                  groupTotalsMap={groupTotalsMap}
                                  formatCurrency={formatCurrency}
                                  subgroups={allSubgroups}
                                  allGroups={groups}
                                  onCreateFrom={() => toast({ title: "Create from Group", description: "Coming soon" })}
                                  hideAddLines={hideAddLines}
                                  groupIndex={groupIndex}
                                  onApplyCostCode={(groupId) => applyGroupCostCodeMutation.mutate(groupId)}
                                  costCodes={costCodes}
                                  costCategories={costCategories}
                                  onUpdateStatus={(groupId, status) =>
                                    updateGroupMutation.mutate({ groupId, updates: { status } })
                                  }
                                  onToggleProposalVisible={(groupId, next) =>
                                    updateGroupMutation.mutate({
                                      groupId,
                                      updates: { proposalVisible: next },
                                    })
                                  }
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </>
              )}
            </div>{/* end table card */}
          </div>
          </GridScrollRootContext.Provider>
        </div>
        {panelLine && estimate && (() => {
          const pl = panelLine.priceListItemId ? priceListItemMap.get(panelLine.priceListItemId) : undefined;
          const code = panelLine.costCode ? costCodes.find(c => c.id === panelLine.costCode) : undefined;
          const contractLock = estimate.status === 'contract';
          const lockedMsg = contractLock ? "Locked — this estimate is a contract." : "Locked — unlock the estimate to edit.";
          const closePanel = () => { setPanelLineId(null); setActiveCell(null); document.querySelector<HTMLElement>('[data-testid="estimate-grid-scroll"]')?.focus(); };
          return (
            <EstimateLinePanel
              line={panelLine as any}
              lines={items as any}
              groupName={groups.find(g => g.id === panelLine.groupId)?.name ?? null}
              taxRate={estimate.taxRate}
              locked={!!estimate.isLocked}
              lockedReason={lockedMsg}
              allowanceLockedReason={contractLock ? "Allowances are locked once the estimate is a contract. Raise a variation to change what's included." : lockedMsg}
              costCodeLabel={code ? `${code.code} - ${code.title}` : null}
              supplierName={
                (panelLine.priceListItemId ? lineLinks?.priceListSuppliers[panelLine.priceListItemId] : undefined)
                ?? poLinkMap.get(panelLine.id)?.[0]?.supplierName ?? null
              }
              priceSource={{ listName: pl?.listName ?? null, found: !!pl, drifted: !!drift?.prices.some(p => p.itemId === panelLine.id) }}
              links={panelLinks}
              lastEdit={lastEditFor(panelLine.id, panelHistory)}
              onSave={(data) => updateItemMutation.mutate({ itemId: panelLine.id, data: data as any })}
              onCostCode={(costCode) => costCodeMutation.mutate({ itemIds: [panelLine.id], costCode })}
              onReviewDrift={() => { setDriftFocus(panelLine.id); setDriftOpen(true); }}
              onBlocked={(reason) => toast({ title: contractLock ? "Locked by the contract" : "Estimate is locked", description: reason })}
              onClose={closePanel}
            />
          );
        })()}
        </div>
        </div>
      </div>

      {/* Pinned money summary — the single source of truth for the totals. */}
      {/* Internal figures (cost, GP) — never on the Scope or Client views. */}
      {liveMoney && estimateView === 'pricing' && <EstimateSummaryBar money={liveMoney} hiddenMargin={!!estimate?.hideAllowanceMargin} />}

      <TreeDropOverlay store={treeDnd.store} />

      <MoveToDialog
        open={!!moveToSubject}
        onOpenChange={(o) => { if (!o) setMoveToSubject(null); }}
        subject={moveToSubject}
        groups={groups as any}
        lines={items as any}
        onPick={(parentId) => { if (moveToSubject) treeMove.moveToParent({ id: moveToSubject.id, type: moveToSubject.type }, parentId); }}
      />

      {/* Add Item Dialog */}
      <Dialog open={isAddItemOpen} onOpenChange={setIsAddItemOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col p-0 rounded-xl">
          <DialogHeader className="px-6 pt-6 pb-0">
            <DialogTitle>Add Estimate Item</DialogTitle>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(handleSubmitItem)} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Item Name</FormLabel>
                    <FormControl>
                      <PriceListItemPicker
                        value={field.value ?? ""}
                        onChange={field.onChange}
                        onSelect={(picked) => applyPriceListItemToForm(form, picked)}
                        placeholder="e.g. Premium Kitchen Cabinets — or search your price lists"
                        data-testid="input-item-name"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <div>
                <button
                  type="button"
                  onClick={() => setIsAddDescOpen(v => !v)}
                  className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors mb-2"
                >
                  <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isAddDescOpen ? 'rotate-90' : ''}`} />
                  Description (Optional)
                </button>
                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem className={isAddDescOpen ? '' : 'hidden'}>
                      <FormControl>
                        <Textarea placeholder="Additional details about this item..." {...field} value={field.value || ""} data-testid="input-item-description" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="groupId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Group (Optional)</FormLabel>
                      <Select 
                        onValueChange={(value) => field.onChange(value === "none" ? undefined : value)} 
                        value={field.value || "none"}
                      >
                        <FormControl>
                          <SelectTrigger data-testid="select-item-group">
                            <SelectValue placeholder="None" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="none">None (ungrouped)</SelectItem>
                          {groups.map((group) => (
                            <SelectItem key={group.id} value={group.id}>
                              {group.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="costCode"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Cost Code (Optional)</FormLabel>
                      <FormControl>
                        <CostCodeSelect
                          value={field.value || ''}
                          onValueChange={(value) => {
                            field.onChange(value || undefined);
                            if (value) {
                              const code = costCodes.find(c => c.id === value);
                              if (code?.categoryId && !form.getValues('costCategoryId')) {
                                form.setValue('costCategoryId' as any, code.categoryId);
                              }
                            }
                          }}
                          placeholder="None"
                          data-testid="select-item-costcode"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name={"costCategoryId" as any}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Category (Optional)</FormLabel>
                    <Select
                      value={field.value || 'none'}
                      onValueChange={(v) => field.onChange(v === 'none' ? undefined : v)}
                    >
                      <FormControl>
                        <SelectTrigger data-testid="select-item-category">
                          <SelectValue placeholder="None" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {costCategories.map(cat => (
                          <SelectItem key={cat.id} value={cat.id}>{cat.code} - {cat.title}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="type"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Type</FormLabel>
                      <Select onValueChange={field.onChange} defaultValue={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-item-type">
                            <SelectValue placeholder="Select type" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="material">Material</SelectItem>
                          <SelectItem value="labour">Labour</SelectItem>
                          <SelectItem value="equipment">Equipment</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="status"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Status</FormLabel>
                      <Select onValueChange={field.onChange} defaultValue={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-item-status">
                            <SelectValue placeholder="Select status" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {estimateItemStatusCategory?.options?.filter((opt: any) => opt.isActive).map((option: any) => (
                            <SelectItem key={option.key} value={option.key}>
                              {option.name}
                            </SelectItem>
                          )) || (
                            <>
                              <SelectItem value="pending">Pending</SelectItem>
                              <SelectItem value="quoted">Quoted</SelectItem>
                              <SelectItem value="confirmed">Confirmed</SelectItem>
                            </>
                          )}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Labour Hours Tracking - Only for Labour items */}
              {form.watch("type") === "labour" && (
                <FormField
                  control={form.control}
                  name="trackLabourHours"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-start space-x-3 space-y-0 rounded-md border p-4">
                      <FormControl>
                        <Checkbox
                          checked={field.value || false}
                          onCheckedChange={field.onChange}
                          data-testid="checkbox-track-labour-hours"
                        />
                      </FormControl>
                      <div className="space-y-1 leading-none">
                        <FormLabel className="cursor-pointer">
                          Track labour hours for this item
                        </FormLabel>
                        <p className="text-sm text-muted-foreground">
                          Include this item in the labour hours budget tracking system
                        </p>
                      </div>
                    </FormItem>
                  )}
                />
              )}

              <Separator className="my-4" />

              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="quantity"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Quantity</FormLabel>
                      <FormControl>
                        <FormattedNumberInput
                          value={field.value ?? 0}
                          onChange={field.onChange}
                          placeholder="1"
                          data-testid="input-item-quantity"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="unitType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Unit</FormLabel>
                      <Select onValueChange={field.onChange} defaultValue={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-item-unit">
                            <SelectValue placeholder="Unit" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {estimateItemUnitCategory?.options
                            ?.filter(opt => opt.isActive)
                            .sort((a, b) => a.sortOrder - b.sortOrder)
                            .map(option => (
                              <SelectItem key={option.id} value={option.name}>
                                {option.name}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Pricing Section */}
              <div className="space-y-4">
                <h4 className="text-sm font-medium">Pricing</h4>
                
                <div className="grid grid-cols-3 gap-4">
                  <FormField
                    control={form.control}
                    name="unitCostExTax"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Unit cost ex. tax *</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">$</span>
                            <FormattedNumberInput
                              value={field.value ?? 0}
                              onChange={(v) => {
                                // An ex-GST cost typed here is authoritative, so a remembered
                                // inc-GST price no longer describes the line. Only on a real change:
                                // this input can report its own value back without an edit.
                                if (Math.abs((Number(v) || 0) - (Number(field.value) || 0)) > 0.0001) {
                                  form.setValue("unitCostIncTax" as any, null, { shouldDirty: true });
                                }
                                field.onChange(v);
                              }}
                              isMonetary
                              placeholder="0.00"
                              className="pl-6"
                              data-testid="input-item-builder-cost"
                            />
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div>
                    <label className="text-sm font-medium mb-2 block">Unit tax</label>
                    <div className="h-9 flex items-center px-3 text-sm text-muted-foreground">
                      ${(() => {
                        const unitCost = form.watch("unitCostExTax") || 0;
                        const taxRate = estimate?.taxRate ?? 10;
                        const tax = Math.round(unitCost * taxRate / 100 * 100) / 100;
                        return tax.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                      })()}
                    </div>
                  </div>

                  <div>
                    <label className="text-sm font-medium mb-2 block">Unit cost inc. tax *</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm z-10">$</span>
                      <FormattedNumberInput
                        value={(() => {
                          // The typed inc-GST price when there is one; otherwise ex × (1 + GST).
                          const typed = form.watch("unitCostIncTax" as any) as number | null | undefined;
                          if (typed != null && typed !== 0) return typed;
                          const unitCost = form.watch("unitCostExTax") || 0;
                          const taxRate = estimate?.taxRate ?? 10;
                          return Math.round(unitCost * (1 + taxRate / 100) * 100) / 100;
                        })()}
                        onChange={(incTax) => {
                          // Remember the price as typed. Converting it to ex-GST and rounding to
                          // the cent — what this did — can't represent one inc price in eleven,
                          // so $60 became $60.01 (#11). The server derives ex-GST from it.
                          const taxRate = estimate?.taxRate ?? 10;
                          const typed = Number(incTax) || 0;
                          const current = (form.getValues("unitCostIncTax" as any) as number | null | undefined)
                            ?? Math.round((Number(form.getValues("unitCostExTax")) || 0) * (1 + taxRate / 100) * 100) / 100;
                          if (Math.abs(typed - current) < 0.005) return;
                          form.setValue("unitCostIncTax" as any, typed || null, { shouldDirty: true });
                          form.setValue("unitCostExTax", typed / (1 + taxRate / 100), { shouldDirty: true });
                        }}
                        isMonetary
                        placeholder="0.00"
                        className="pl-6"
                        data-testid="input-item-unit-cost-inc-tax"
                      />
                    </div>
                  </div>
                </div>

                <FormField
                  control={form.control}
                  name="markupPercent"
                  render={({ field }) => (
                    <FormItem className="max-w-[200px]">
                      <FormLabel>Markup</FormLabel>
                      <div className="flex gap-2">
                        <FormControl>
                          <Input 
                            type="number" 
                            step="0.1" 
                            min="0"
                            placeholder="20"
                            className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            {...field}
                            value={field.value ?? ''}
                            onChange={(e) => {
                              const value = e.target.value;
                              field.onChange(value === '' ? undefined : parseFloat(value) || 0);
                            }}
                            data-testid="input-item-markup"
                          />
                        </FormControl>
                        <span className="flex items-center text-sm text-muted-foreground">%</span>
                      </div>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <Separator className="my-4" />

              <div>
                <button
                  type="button"
                  onClick={() => setIsAddNotesOpen(v => !v)}
                  className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors mb-2"
                >
                  <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isAddNotesOpen ? 'rotate-90' : ''}`} />
                  Internal Notes (Optional)
                </button>
                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem className={isAddNotesOpen ? '' : 'hidden'}>
                      <FormControl>
                        <Textarea placeholder="Internal notes for the team..." {...field} value={field.value || ""} data-testid="input-item-notes" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="allowance"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Allowance</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger data-testid="select-item-allowance">
                          <SelectValue placeholder="Select allowance type" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="None">None</SelectItem>
                        <SelectItem value="Prime Cost">Prime Cost</SelectItem>
                        <SelectItem value="Provisional Sum">Provisional Sum</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="attachmentUrl"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Attachment URL (Optional)</FormLabel>
                    <FormControl>
                      <Input placeholder="https://..." {...field} value={field.value || ""} data-testid="input-item-attachment" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="requestForQuote"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                      <FormControl>
                        <input
                          type="checkbox"
                          checked={field.value}
                          onChange={(e) => field.onChange(e.target.checked)}
                          className="h-4 w-4 mt-1"
                          data-testid="checkbox-request-for-quote"
                        />
                      </FormControl>
                      <div className="space-y-1 leading-none">
                        <FormLabel>Request for Quote</FormLabel>
                      </div>
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="isSelection"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                      <FormControl>
                        <input
                          type="checkbox"
                          checked={field.value}
                          onChange={(e) => field.onChange(e.target.checked)}
                          className="h-4 w-4 mt-1"
                          data-testid="checkbox-is-selection"
                        />
                      </FormControl>
                      <div className="space-y-1 leading-none">
                        <FormLabel>Link to Selections</FormLabel>
                      </div>
                    </FormItem>
                  )}
                />
              </div>

              <Separator className="my-4" />

              <div className="space-y-4">
                <h4 className="text-sm font-medium">Proposal Settings</h4>
                
                <FormField
                  control={form.control}
                  name="proposalVisible"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                      <FormControl>
                        <input
                          type="checkbox"
                          checked={field.value}
                          onChange={(e) => field.onChange(e.target.checked)}
                          className="h-4 w-4 mt-1"
                          data-testid="checkbox-visible-in-proposal"
                        />
                      </FormControl>
                      <div className="space-y-1 leading-none">
                        <FormLabel>Show in client proposal</FormLabel>
                      </div>
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="shownAs"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Show as in proposal</FormLabel>
                      <Select onValueChange={field.onChange} defaultValue={field.value || undefined}>
                        <FormControl>
                          <SelectTrigger data-testid="select-show-as-in-proposal">
                            <SelectValue placeholder="Select display format" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="empty">Empty (no price)</SelectItem>
                          <SelectItem value="price">Show price</SelectItem>
                          <SelectItem value="included">Included</SelectItem>
                          <SelectItem value="excluded">Excluded</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              </div>

              {/* Sticky summary bar */}
              {(() => {
                const qty = form.watch("quantity") || 0;
                const unitCost = form.watch("unitCostExTax") || 0;
                const markup = form.watch("markupPercent") || 0;
                const taxRate = estimate?.taxRate ?? 10;
                const priced = computeEstimateItemPrice({ unitCostExTax: unitCost, unitCostIncTax: form.watch("unitCostIncTax" as any) as any, quantity: qty, markupPercent: markup, projectMarkupPercent: 0, taxRate });
                const round2 = (n: number) => Math.round(n * 100) / 100;
                const fmt = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
                return (
                  <div className="border-t bg-muted/30 px-6 py-3 shrink-0">
                    <div className="grid grid-cols-4 gap-2">
                      <div>
                        <p className="text-[10px] text-muted-foreground">Builder ex Tax</p>
                        <p className="text-sm font-semibold">{fmt(priced.builderCost)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted-foreground">Builder inc Tax</p>
                        <p className="text-sm font-semibold">{fmt(round2(priced.builderCost * (1 + taxRate / 100)))}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted-foreground">Client ex Tax</p>
                        <p className="text-sm font-semibold">{fmt(priced.lineExTax)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted-foreground">Client inc Tax</p>
                        <p className="text-sm font-semibold text-primary">{fmt(priced.lineIncTax)}</p>
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div className="flex justify-end gap-2 px-6 py-4 border-t bg-background shrink-0">
                <Button type="button" variant="outline" onClick={handleCloseAddItem} data-testid="button-cancel-add-item">
                  Cancel
                </Button>
                <Button type="submit" disabled={addItemMutation.isPending} data-testid="button-submit-add-item">
                  {addItemMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Adding...</>) : "Add item"}
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Edit Item Dialog */}
      {(() => {
        const editingItem = items.find(item => item.id === editingItemId);
        if (!editingItem) return null;
        
        return (
          <Dialog open={isEditDialogOpen} onOpenChange={editItemDialogDismiss.onOpenChange}>
            <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col rounded-xl p-0" {...editItemDialogDismiss.contentProps}>
              <DialogHeader className="px-6 pt-6 pb-4 border-b shrink-0">
                <DialogTitle>Edit Estimate Item</DialogTitle>
              </DialogHeader>
              <Form {...editForm}>
                <form onSubmit={editForm.handleSubmit(submitEditItem)} className="flex flex-col flex-1 overflow-hidden">
                  <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
                  <FormField
                    control={editForm.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Item Name</FormLabel>
                        <FormControl>
                          <PriceListItemPicker
                            value={field.value ?? ""}
                            onChange={field.onChange}
                            onSelect={(picked) => applyPriceListItemToForm(editForm, picked)}
                            linked={!!editForm.watch('priceListItemId')}
                            placeholder="e.g. Premium Kitchen Cabinets — or search your price lists"
                            data-testid="input-edit-item-name"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  
                  <div>
                    <button
                      type="button"
                      onClick={() => setIsEditDescOpen(v => !v)}
                      className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors mb-2"
                    >
                      <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isEditDescOpen ? 'rotate-90' : ''}`} />
                      Description (Optional)
                    </button>
                    <FormField
                      control={editForm.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem className={isEditDescOpen ? '' : 'hidden'}>
                          <FormControl>
                            <Textarea placeholder="Additional details about this item..." {...field} value={field.value || ""} data-testid="input-edit-item-description" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={editForm.control}
                      name="groupId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Group (Optional)</FormLabel>
                          <Select 
                            onValueChange={(value) => field.onChange(value === "none" ? undefined : value)} 
                            value={field.value || "none"}
                          >
                            <FormControl>
                              <SelectTrigger data-testid="select-edit-item-group">
                                <SelectValue placeholder="None" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="none">None (ungrouped)</SelectItem>
                              {groups.map((group) => (
                                <SelectItem key={group.id} value={group.id}>
                                  {group.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={editForm.control}
                      name="costCode"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Cost Code (Optional)</FormLabel>
                          <FormControl>
                            <CostCodeSelect
                              value={field.value || ''}
                              onValueChange={(value) => {
                                field.onChange(value || undefined);
                                if (value) {
                                  const code = costCodes.find(c => c.id === value);
                                  if (code?.categoryId && !editForm.getValues('costCategoryId' as any)) {
                                    editForm.setValue('costCategoryId' as any, code.categoryId);
                                  }
                                }
                              }}
                              placeholder="None"
                              data-testid="select-edit-item-costcode"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <FormField
                    control={editForm.control}
                    name={"costCategoryId" as any}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Category (Optional)</FormLabel>
                        <Select
                          value={field.value || 'none'}
                          onValueChange={(v) => field.onChange(v === 'none' ? undefined : v)}
                        >
                          <FormControl>
                            <SelectTrigger data-testid="select-edit-item-category">
                              <SelectValue placeholder="None" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="none">None</SelectItem>
                            {costCategories.map(cat => (
                              <SelectItem key={cat.id} value={cat.id}>{cat.code} - {cat.title}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={editForm.control}
                      name="type"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Type</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger data-testid="select-edit-item-type">
                                <SelectValue placeholder="Select type" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="material">Material</SelectItem>
                              <SelectItem value="labour">Labour</SelectItem>
                              <SelectItem value="equipment">Equipment</SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={editForm.control}
                      name="status"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Status</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger data-testid="select-edit-item-status">
                                <SelectValue placeholder="Select status" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {estimateItemStatusCategory?.options?.filter((opt: any) => opt.isActive).map((option: any) => (
                                <SelectItem key={option.key} value={option.key}>
                                  {option.name}
                                </SelectItem>
                              )) || (
                                <>
                                  <SelectItem value="pending">Pending</SelectItem>
                                  <SelectItem value="quoted">Quoted</SelectItem>
                                  <SelectItem value="confirmed">Confirmed</SelectItem>
                                </>
                              )}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  {/* Labour Hours Tracking - Only for Labour items */}
                  {editForm.watch("type") === "labour" && (
                    <FormField
                      control={editForm.control}
                      name="trackLabourHours"
                      render={({ field }) => (
                        <FormItem className="flex flex-row items-start space-x-3 space-y-0 rounded-md border p-4">
                          <FormControl>
                            <Checkbox
                              checked={field.value || false}
                              onCheckedChange={field.onChange}
                              data-testid="checkbox-edit-track-labour-hours"
                            />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel className="cursor-pointer">
                              Track labour hours for this item
                            </FormLabel>
                            <p className="text-sm text-muted-foreground">
                              Include this item in the labour hours budget tracking system
                            </p>
                          </div>
                        </FormItem>
                      )}
                    />
                  )}

                  <Separator className="my-4" />

                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={editForm.control}
                      name="quantity"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Quantity</FormLabel>
                          <FormControl>
                            <FormattedNumberInput
                              value={field.value ?? 0}
                              onChange={field.onChange}
                              placeholder="1"
                              data-testid="input-edit-item-quantity"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={editForm.control}
                      name="unitType"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Unit</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger data-testid="select-edit-item-unit">
                                <SelectValue placeholder="Unit" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {estimateItemUnitCategory?.options
                                ?.filter(opt => opt.isActive)
                                .sort((a, b) => a.sortOrder - b.sortOrder)
                                .map(option => (
                                  <SelectItem key={option.id} value={option.name}>
                                    {option.name}
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  {/* Pricing Section. An assembly line has none of its own: the
                      fields used to be offered here and the save then failed. */}
                  {isAssemblyLine(editingItem) ? (
                  <div className="space-y-1.5" data-testid="edit-item-assembly-pricing">
                    <h4 className="text-sm font-medium">Pricing</h4>
                    <p className="text-sm text-muted-foreground">
                      Priced by its components. To change the cost or markup, edit the components under this line.
                    </p>
                  </div>
                  ) : (
                  <div className="space-y-4">
                    <h4 className="text-sm font-medium">Pricing</h4>
                    
                    <div className="grid grid-cols-3 gap-4">
                      <FormField
                        control={editForm.control}
                        name="unitCostExTax"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Unit cost ex. tax *</FormLabel>
                            <FormControl>
                              <div className="relative">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">$</span>
                                <FormattedNumberInput
                                  value={field.value ?? 0}
                                  onChange={(v) => {
                                    // An ex-GST cost typed here is authoritative, so a remembered
                                    // inc-GST price no longer describes the line. Only on a real change:
                                    // this input can report its own value back without an edit.
                                    if (Math.abs((Number(v) || 0) - (Number(field.value) || 0)) > 0.0001) {
                                      editForm.setValue("unitCostIncTax" as any, null, { shouldDirty: true });
                                    }
                                    field.onChange(v);
                                  }}
                                  isMonetary
                                  placeholder="0.00"
                                  className="pl-6"
                                  data-testid="input-edit-item-builder-cost"
                                />
                              </div>
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <div>
                        <label className="text-sm font-medium mb-2 block">Unit tax</label>
                        <div className="h-9 flex items-center px-3 text-sm text-muted-foreground">
                          ${(() => {
                            const unitCost = editForm.watch("unitCostExTax") || 0;
                            const taxRate = estimate?.taxRate ?? 10;
                            // With a typed inc-GST price, GST is inc − ex so the two add up.
                            const typed = editForm.watch("unitCostIncTax" as any) as number | null | undefined;
                            const tax = typed
                              ? Math.round((typed - Math.round(typed / (1 + taxRate / 100) * 100) / 100) * 100) / 100
                              : Math.round(unitCost * taxRate / 100 * 100) / 100;
                            return tax.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                          })()}
                        </div>
                      </div>

                      <div>
                        <label className="text-sm font-medium mb-2 block">Unit cost inc. tax *</label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm z-10">$</span>
                          <FormattedNumberInput
                            value={(() => {
                              // The typed inc-GST price when there is one; otherwise ex × (1 + GST).
                              const typed = editForm.watch("unitCostIncTax" as any) as number | null | undefined;
                              if (typed != null && typed !== 0) return typed;
                              const unitCost = editForm.watch("unitCostExTax") || 0;
                              const taxRate = estimate?.taxRate ?? 10;
                              return Math.round(unitCost * (1 + taxRate / 100) * 100) / 100;
                            })()}
                            onChange={(incTax) => {
                              // Remember the price as typed. Converting it to ex-GST and rounding to
                              // the cent — what this did — can't represent one inc price in eleven,
                              // so $60 became $60.01 (#11). The server derives ex-GST from it.
                              const taxRate = estimate?.taxRate ?? 10;
                              const typed = Number(incTax) || 0;
                              const current = (editForm.getValues("unitCostIncTax" as any) as number | null | undefined)
                                ?? Math.round((Number(editForm.getValues("unitCostExTax")) || 0) * (1 + taxRate / 100) * 100) / 100;
                              if (Math.abs(typed - current) < 0.005) return;
                              editForm.setValue("unitCostIncTax" as any, typed || null, { shouldDirty: true });
                              editForm.setValue("unitCostExTax", typed / (1 + taxRate / 100), { shouldDirty: true });
                            }}
                            isMonetary
                            placeholder="0.00"
                            className="pl-6"
                            data-testid="input-edit-item-unit-cost-inc-tax"
                          />
                        </div>
                      </div>
                    </div>

                    <FormField
                      control={editForm.control}
                      name="markupPercent"
                      render={({ field }) => (
                        <FormItem className="max-w-[200px]">
                          <FormLabel>Markup</FormLabel>
                          <div className="flex gap-2">
                            <FormControl>
                              <Input 
                                type="number" 
                                step="0.1" 
                                min="0"
                                placeholder="20"
                                className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                {...field}
                                value={field.value ?? ''}
                                onChange={(e) => {
                                  const value = e.target.value;
                                  field.onChange(value === '' ? undefined : parseFloat(value) || 0);
                                }}
                                data-testid="input-edit-item-markup"
                              />
                            </FormControl>
                            <span className="flex items-center text-sm text-muted-foreground">%</span>
                          </div>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                  )}


                  <Separator className="my-4" />

                  <div>
                    <button
                      type="button"
                      onClick={() => setIsEditNotesOpen(v => !v)}
                      className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors mb-2"
                    >
                      <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isEditNotesOpen ? 'rotate-90' : ''}`} />
                      Internal Notes (Optional)
                    </button>
                    <FormField
                      control={editForm.control}
                      name="notes"
                      render={({ field }) => (
                        <FormItem className={isEditNotesOpen ? '' : 'hidden'}>
                          <FormControl>
                            <Textarea placeholder="Internal notes for the team..." {...field} value={field.value || ""} data-testid="input-edit-item-notes" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <FormField
                    control={editForm.control}
                    name="allowance"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Allowance</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger data-testid="select-edit-item-allowance">
                              <SelectValue placeholder="Select allowance type" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="None">None</SelectItem>
                            <SelectItem value="Prime Cost">Prime Cost</SelectItem>
                            <SelectItem value="Provisional Sum">Provisional Sum</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={editForm.control}
                    name="attachmentUrl"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Attachment URL (Optional)</FormLabel>
                        <FormControl>
                          <Input placeholder="https://..." {...field} value={field.value || ""} data-testid="input-edit-item-attachment" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={editForm.control}
                      name="requestForQuote"
                      render={({ field }) => (
                        <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                          <FormControl>
                            <input
                              type="checkbox"
                              checked={field.value}
                              onChange={(e) => field.onChange(e.target.checked)}
                              className="h-4 w-4 mt-1"
                              data-testid="checkbox-edit-request-for-quote"
                            />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>Request for Quote</FormLabel>
                          </div>
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={editForm.control}
                      name="isSelection"
                      render={({ field }) => (
                        <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                          <FormControl>
                            <input
                              type="checkbox"
                              checked={field.value}
                              onChange={(e) => field.onChange(e.target.checked)}
                              className="h-4 w-4 mt-1"
                              data-testid="checkbox-edit-is-selection"
                            />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>Link to Selections</FormLabel>
                          </div>
                        </FormItem>
                      )}
                    />
                  </div>

                  <Separator className="my-4" />

                  <div className="space-y-4">
                    <h4 className="text-sm font-medium">Proposal Settings</h4>
                    
                    <FormField
                      control={editForm.control}
                      name="proposalVisible"
                      render={({ field }) => (
                        <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                          <FormControl>
                            <input
                              type="checkbox"
                              checked={field.value}
                              onChange={(e) => field.onChange(e.target.checked)}
                              className="h-4 w-4 mt-1"
                              data-testid="checkbox-edit-visible-in-proposal"
                            />
                          </FormControl>
                          <div className="space-y-1 leading-none">
                            <FormLabel>Show in client proposal</FormLabel>
                          </div>
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={editForm.control}
                      name="shownAs"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Show as in proposal</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value || undefined}>
                            <FormControl>
                              <SelectTrigger data-testid="select-edit-show-as-in-proposal">
                                <SelectValue placeholder="Select display format" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="empty">Empty (no price)</SelectItem>
                              <SelectItem value="price">Show price</SelectItem>
                              <SelectItem value="included">Included</SelectItem>
                              <SelectItem value="excluded">Excluded</SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  </div>
                  {/* Sticky summary bar */}
                  {(() => {
                    const qty = editForm.watch("quantity") || 0;
                    const unitCost = editForm.watch("unitCostExTax") || 0;
                    const markupRaw = editForm.watch("markupPercent");
                    const markup = markupRaw != null ? markupRaw : (editingItem?.markupPercent ?? estimate?.projectMarkupPercent ?? 0);
                    const taxRate = estimate?.taxRate ?? 10;
                    const round2 = (n: number) => Math.round(n * 100) / 100;
                    // An assembly line shows what its components come to at the
                    // quantity in the form — the same rescale the save will do.
                    const rollup = isAssemblyLine(editingItem)
                      ? getSubItems(editingItem.id).map(c => {
                          const a = c as any;
                          const q = a.assemblyQtyMode && !a.assemblyQtyOverridden
                            ? componentQuantityOf(
                                { mode: a.assemblyQtyMode, factor: a.assemblyQtyFactor, formula: a.assemblyQtyFormula },
                                { quantity: Number(qty) || 0, inputs: (editingItem as any).assemblyInputs },
                              )
                            : null;
                          return calculatePricingValues(q === null ? c : { ...c, quantity: q });
                        })
                      : null;
                    const priced = rollup
                      ? {
                          builderCost: round2(rollup.reduce((s, p) => s + p.builderCost, 0)),
                          lineExTax: round2(rollup.reduce((s, p) => s + p.clientPriceExTax, 0)),
                          lineIncTax: round2(rollup.reduce((s, p) => s + p.clientPriceIncTax, 0)),
                        }
                      : computeEstimateItemPrice({ unitCostExTax: unitCost, unitCostIncTax: editForm.watch("unitCostIncTax" as any) as any, quantity: qty, markupPercent: markup, projectMarkupPercent: 0, taxRate });
                    const fmt = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
                    return (
                      <div className="border-t bg-muted/30 px-6 py-3 shrink-0">
                        <div className="grid grid-cols-4 gap-2">
                          <div>
                            <p className="text-[10px] text-muted-foreground">Builder ex Tax</p>
                            <p className="text-sm font-semibold">{fmt(priced.builderCost)}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground">Builder inc Tax</p>
                            <p className="text-sm font-semibold">{fmt(round2(priced.builderCost * (1 + taxRate / 100)))}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground">Client ex Tax</p>
                            <p className="text-sm font-semibold">{fmt(priced.lineExTax)}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground">Client inc Tax</p>
                            <p className="text-sm font-semibold text-primary">{fmt(priced.lineIncTax)}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                  <div className="flex justify-end gap-2 px-6 py-4 border-t bg-background shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setIsEditDialogOpen(false);
                        setEditingItemId(null);
                      }}
                      data-testid="button-cancel-edit-item"
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={updateItemMutation.isPending} data-testid="button-submit-edit-item">
                      {updateItemMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : "Save Changes"}
                    </Button>
                  </div>
                </form>
              </Form>
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* Add Group Dialog */}
      <Dialog open={isAddGroupOpen} onOpenChange={groupDialogDismiss.onOpenChange}>
        <DialogContent className="max-w-md rounded-xl" {...groupDialogDismiss.contentProps}>
          <DialogHeader>
            <DialogTitle>{editingGroupId ? 'Edit Group' : parentGroupForNewSubgroup ? 'Add Subgroup' : 'Add Estimate Group'}</DialogTitle>
          </DialogHeader>
          <Form {...groupForm}>
            <form onSubmit={groupForm.handleSubmit(handleSubmitGroup)} className="space-y-4">
              {parentGroupForNewSubgroup && (
                <div className="rounded-md bg-muted p-3">
                  <p className="text-sm text-muted-foreground">Parent Group:</p>
                  <p className="text-sm font-medium">
                    {groups.find(g => g.id === parentGroupForNewSubgroup)?.name || 'Unknown Group'}
                  </p>
                </div>
              )}
              
              <FormField
                control={groupForm.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{parentGroupForNewSubgroup ? 'Subgroup Name' : 'Group Name'}</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g. Kitchen Work" {...field} data-testid="input-group-name" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <FormField
                control={groupForm.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Description (Optional)</FormLabel>
                    <FormControl>
                      {/* Rich text, matching the in-grid editor — both write the
                          group's description, and the proposal prints it. */}
                      <RichTextEditor
                        content={field.value || ""}
                        onChange={field.onChange}
                        placeholder="Describe this stage of the work — this appears on the proposal..."
                        data-testid="input-group-description"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={groupForm.control}
                name="defaultCostCode"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Default Cost Code (Optional)</FormLabel>
                    <FormControl>
                      <CostCodeSelect
                        value={field.value || ''}
                        onValueChange={(value) => field.onChange(value || undefined)}
                        placeholder="None"
                        data-testid="select-group-default-cost-code"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {editingGroupId && (() => {
                const subject = groups.find(g => g.id === editingGroupId);
                const options = groups.filter(g => g.id !== editingGroupId);
                return (
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Parent</label>
                    <Select value={editGroupParentId} onValueChange={setEditGroupParentId}>
                      <SelectTrigger data-testid="select-group-parent"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__top__">Top level</SelectItem>
                        {options.map(g => {
                          const ok = !subject || validateTreeMove(
                            { groups: groups as any, lines: [] },
                            { itemId: subject.id, itemType: 'group', newParentId: g.id },
                          ).ok;
                          const depth = treeGroupDepth(groups as any, g.id);
                          return (
                            <SelectItem key={g.id} value={g.id} disabled={!ok}>
                              <span style={{ paddingLeft: (depth - 1) * 12 }}>{g.name}</span>
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">Groups nest 3 levels deep at most.</p>
                  </div>
                );
              })()}

              <div className="flex justify-end space-x-2 pt-4">
                <Button type="button" variant="outline" onClick={handleCloseAddGroup} data-testid="button-cancel-add-group">
                  Cancel
                </Button>
                <Button type="submit" disabled={addGroupMutation.isPending || updateFullGroupMutation.isPending} data-testid="button-submit-add-group">
                  {editingGroupId
                    ? (updateFullGroupMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : "Save Changes")
                    : (addGroupMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Adding...</>) : "Add Group")}
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Group Description Editor Dialog — the text the proposal prints under
          the group, so it is edited as rich text like line descriptions. */}
      <Dialog
        open={!!editingGroupDescription}
        onOpenChange={groupDescriptionDialogDismiss.onOpenChange}
      >
        <DialogContent className="max-w-2xl rounded-xl" {...groupDescriptionDialogDismiss.contentProps}>
          <DialogHeader>
            <DialogTitle>
              {(() => {
                const group = groups.find(g => g.id === editingGroupDescription?.groupId);
                return group ? `${group.name} — Description` : "Group Description";
              })()}
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <RichTextEditor
              content={editingGroupDescription?.value ?? ""}
              onChange={(html) =>
                setEditingGroupDescription(prev => (prev ? { ...prev, value: html } : prev))
              }
              placeholder="Describe this stage of the work — this appears on the proposal..."
              data-testid="richtext-edit-group-description"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setEditingGroupDescription(null)}
              data-testid="button-cancel-group-description"
            >
              Cancel
            </Button>
            <Button onClick={saveGroupDescription} data-testid="button-save-group-description">
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Description Editor Dialog */}
      <Dialog 
        open={editingCell?.field === 'description'} 
        onOpenChange={descriptionDialogDismiss.onOpenChange}
      >
        <DialogContent className="max-w-2xl rounded-xl" {...descriptionDialogDismiss.contentProps}>
          <DialogHeader>
            <DialogTitle>Edit Description</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <RichTextEditor
              content={editingValue}
              onChange={(html) => setEditingValue(html)}
              placeholder="Enter description..."
              data-testid={editingCell ? `richtext-edit-description-${editingCell.itemId}` : 'richtext-edit-description'}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={(e) => {
                e.stopPropagation();
                setEditingCell(null);
                setEditingValue("");
              }}
              data-testid={editingCell ? `button-cancel-description-${editingCell.itemId}` : 'button-cancel-description'}
            >
              Cancel
            </Button>
            <Button
              onClick={(e) => {
                e.stopPropagation();
                if (editingCell) {
                  const item = items.find(i => i.id === editingCell.itemId);
                  if (item) {
                    handleCellSave(item, 'description');
                  }
                }
              }}
              data-testid={editingCell ? `button-save-description-${editingCell.itemId}` : 'button-save-description'}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Import Items Dialog */}
      {effectiveEstimateId && !isNewEstimate && (
        <ImportEstimateItemsDialog
          open={isImportOpen}
          onClose={() => setIsImportOpen(false)}
          estimateId={effectiveEstimateId}
          onImportComplete={() => {
            queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "items"] });
            queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "groups"] });
            queryClient.invalidateQueries({ queryKey: ["/api/estimates", effectiveEstimateId, "summary"] });
          }}
        />
      )}

      {/* Load from Template Dialog */}
      <Dialog
        open={isTemplatePickerOpen}
        onOpenChange={(open) => {
          // Not while a template is going in: closing would hide the only sign
          // that anything is happening, and the lines would appear later from
          // nowhere.
          if (!open && applyTemplateMutation.isPending) return;
          if (!open) { setIsTemplatePickerOpen(false); setTemplateSearch(""); }
        }}
      >
        <DialogContent className="rounded-xl max-w-lg">
          <DialogHeader>
            <DialogTitle>Load from Template</DialogTitle>
            <DialogDescription>
              Choose an estimate template to import its groups and items into this estimate.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-muted-foreground" />
              <input
                className="w-full pl-8 pr-3 py-2 text-sm border border-input rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                placeholder="Search templates..."
                value={templateSearch}
                onChange={(e) => setTemplateSearch(e.target.value)}
              />
            </div>
            <div className="max-h-72 overflow-y-auto space-y-1 pr-1">
              {estimateTemplates
                .filter(t => !t.isArchived && (
                  t.name.toLowerCase().includes(templateSearch.toLowerCase()) ||
                  (t.description ?? "").toLowerCase().includes(templateSearch.toLowerCase()) ||
                  (t.category ?? "").toLowerCase().includes(templateSearch.toLowerCase())
                ))
                .sort((a, b) => a.name.localeCompare(b.name))
                .map(template => {
                  const itemCount = template.itemCount ?? 0;
                  const groupCount = template.groupCount ?? 0;
                  // Applying is a long round trip for a big template, and the
                  // picker used to show nothing while it ran — the screen looked
                  // frozen (#17). The template being applied says so; the rest
                  // dim, and every button stays disabled so it can't double-apply.
                  const isApplyingThis = applyTemplateMutation.isPending && applyTemplateMutation.variables === template.id;
                  return (
                    <button
                      key={template.id}
                      className={`w-full text-left px-3 py-2.5 rounded-md hover-elevate border border-transparent hover:border-border transition-colors ${
                        applyTemplateMutation.isPending && !isApplyingThis ? "opacity-50" : ""
                      } ${isApplyingThis ? "border-border bg-muted/40" : ""}`}
                      onClick={() => applyTemplateMutation.mutate(template.id)}
                      disabled={applyTemplateMutation.isPending}
                      aria-busy={isApplyingThis}
                      data-testid={`button-apply-template-${template.id}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{template.name}</p>
                          {template.description && (
                            <p className="text-xs text-muted-foreground truncate">{template.description}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          {template.category && (
                            <span className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                              {template.category}
                            </span>
                          )}
                          {isApplyingThis ? (
                            <span className="flex items-center gap-1.5 text-xs font-medium whitespace-nowrap" data-testid="text-applying-template">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Applying {itemCount} items…
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground whitespace-nowrap">
                              {groupCount > 0 && `${groupCount}g `}{itemCount} items
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              {templatesLoading && (
                <p className="text-sm text-muted-foreground text-center py-6">Loading templates…</p>
              )}
              {!templatesLoading && estimateTemplates.filter(t => !t.isArchived).length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">No estimate templates found.</p>
              )}
              {estimateTemplates.filter(t => !t.isArchived).length > 0 &&
                estimateTemplates.filter(t => !t.isArchived && (
                  t.name.toLowerCase().includes(templateSearch.toLowerCase()) ||
                  (t.description ?? "").toLowerCase().includes(templateSearch.toLowerCase()) ||
                  (t.category ?? "").toLowerCase().includes(templateSearch.toLowerCase())
                )).length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">No templates match your search.</p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setIsTemplatePickerOpen(false); setTemplateSearch(""); }}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Estimate Dialog */}
      <Dialog open={isEditEstimateDialogOpen} onOpenChange={setIsEditEstimateDialogOpen}>
        <DialogContent className="rounded-xl max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Estimate</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <label className="text-sm font-medium">Name</label>
              <Input
                value={editEstimateForm.name}
                onChange={(e) => setEditEstimateForm(prev => ({ ...prev, name: e.target.value }))}
                placeholder="Estimate name"
                data-testid="input-edit-estimate-name"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Status</label>
              <Select
                value={editEstimateForm.status}
                onValueChange={handleEditDialogStatusChange}
              >
                <SelectTrigger data-testid="select-edit-estimate-status">
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  {estimateStatuses.map((status) => (
                    <SelectItem key={status.key} value={status.key}>
                      <div className="flex items-center gap-2">
                        {status.color && (
                          <div 
                            className="w-2 h-2 rounded-full" 
                            style={{ backgroundColor: status.color }} 
                          />
                        )}
                        {status.name}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button 
              variant="outline" 
              onClick={() => setIsEditEstimateDialogOpen(false)}
              data-testid="button-cancel-edit-estimate"
            >
              Cancel
            </Button>
            <Button 
              onClick={handleSaveEstimateEdit}
              data-testid="button-save-edit-estimate"
            >
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Group Delete Confirmation Dialog */}
      <Dialog open={isDeleteGroupDialogOpen} onOpenChange={setIsDeleteGroupDialogOpen}>
        <DialogContent className="rounded-xl">
          <DialogHeader>
            <DialogTitle>Delete Group</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Are you sure you want to delete this group? All items in this group will be moved to "Ungrouped". This action cannot be undone.
          </p>
          <DialogFooter>
            <Button 
              variant="outline" 
              onClick={() => {
                setIsDeleteGroupDialogOpen(false);
                setGroupToDelete(null);
              }}
              data-testid="button-cancel-delete-group"
            >
              Cancel
            </Button>
            <Button 
              variant="destructive" 
              onClick={confirmDeleteGroup}
              data-testid="button-confirm-delete-group"
              disabled={isDeletingGroup}
            >
              {isDeletingGroup ? "Deleting..." : "Delete Group"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Single Item Delete Confirmation Dialog */}
      <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <DialogContent className="rounded-xl">
          <DialogHeader>
            <DialogTitle>Delete Item</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Are you sure you want to delete this item? This action cannot be undone.
          </p>
          <DialogFooter>
            <Button 
              variant="outline" 
              onClick={() => {
                setIsDeleteDialogOpen(false);
                setItemToDelete(null);
              }}
              data-testid="button-cancel-delete"
            >
              Cancel
            </Button>
            <Button 
              variant="destructive" 
              onClick={confirmDeleteItem}
              data-testid="button-confirm-delete"
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation Dialog */}
      <Dialog open={isBulkDeleteDialogOpen} onOpenChange={setIsBulkDeleteDialogOpen}>
        <DialogContent className="rounded-xl">
          <DialogHeader>
            <DialogTitle>Delete {selectedGroups.size > 0 ? 'Groups and Items' : 'Items'}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Are you sure you want to delete {selectedItems.size > 0 && `${selectedItems.size} item${selectedItems.size !== 1 ? 's' : ''}`}
            {selectedItems.size > 0 && selectedGroups.size > 0 && ' and '}
            {selectedGroups.size > 0 && `${selectedGroups.size} group${selectedGroups.size !== 1 ? 's' : ''}`}? This action cannot be undone.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsBulkDeleteDialogOpen(false)} data-testid="button-cancel-bulk-delete">
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleBulkDelete} data-testid="button-confirm-bulk-delete">
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Change Status Dialog */}
      <Dialog open={isBulkStatusDialogOpen} onOpenChange={setIsBulkStatusDialogOpen}>
        <DialogContent className="rounded-xl">
          <DialogHeader>
            <DialogTitle>Change Status</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-sm text-muted-foreground">
              Select a status for {selectedItems.size} item{selectedItems.size !== 1 ? 's' : ''}:
            </p>
            <Select value={bulkActionStatus} onValueChange={setBulkActionStatus}>
              <SelectTrigger data-testid="select-bulk-status">
                <SelectValue placeholder="Select status" />
              </SelectTrigger>
              <SelectContent>
                {estimateItemStatusCategory?.options?.filter((opt: any) => opt.isActive).map((option: any) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.name}
                  </SelectItem>
                )) || (
                  <>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="quoted">Quoted</SelectItem>
                    <SelectItem value="confirmed">Confirmed</SelectItem>
                  </>
                )}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsBulkStatusDialogOpen(false)} data-testid="button-cancel-bulk-status">
              Cancel
            </Button>
            <Button onClick={handleBulkChangeStatus} disabled={!bulkActionStatus} data-testid="button-confirm-bulk-status">
              Update Status
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Change Group Dialog */}
      <Dialog open={isBulkGroupDialogOpen} onOpenChange={setIsBulkGroupDialogOpen}>
        <DialogContent className="rounded-xl">
          <DialogHeader>
            <DialogTitle>Move to Group</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-sm text-muted-foreground">
              Select a group for {selectedItems.size} item{selectedItems.size !== 1 ? 's' : ''}:
            </p>
            <Select value={bulkActionGroup} onValueChange={setBulkActionGroup}>
              <SelectTrigger data-testid="select-bulk-group">
                <SelectValue placeholder="Select group" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None (ungrouped)</SelectItem>
                {groups.map((group) => (
                  <SelectItem key={group.id} value={group.id}>
                    {group.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsBulkGroupDialogOpen(false)} data-testid="button-cancel-bulk-group">
              Cancel
            </Button>
            <Button onClick={handleBulkChangeGroup} disabled={!bulkActionGroup} data-testid="button-confirm-bulk-group">
              Move Items
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      
      {/* Bulk Markup Dialog */}
      <Dialog open={isBulkMarkupDialogOpen} onOpenChange={setIsBulkMarkupDialogOpen}>
        <DialogContent className="rounded-xl max-w-sm">
          <DialogHeader>
            <DialogTitle>Set Markup %</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-sm text-muted-foreground">
              Set per-item markup for {selectedItems.size} selected item{selectedItems.size !== 1 ? 's' : ''}:
            </p>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min="0"
                max="1000"
                step="0.1"
                placeholder="e.g. 15"
                value={bulkMarkupValue}
                onChange={(e) => setBulkMarkupValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const pct = parseFloat(bulkMarkupValue);
                    if (!isNaN(pct) && pct >= 0) {
                      bulkMarkupMutation.mutate({ itemIds: Array.from(selectedItems), markupPercent: pct });
                    }
                  }
                }}
                data-testid="input-bulk-markup-percent"
                autoFocus
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsBulkMarkupDialogOpen(false)} data-testid="button-cancel-bulk-markup">
              Cancel
            </Button>
            <Button
              onClick={() => {
                const pct = parseFloat(bulkMarkupValue);
                if (!isNaN(pct) && pct >= 0) {
                  bulkMarkupMutation.mutate({ itemIds: Array.from(selectedItems), markupPercent: pct });
                }
              }}
              disabled={bulkMarkupMutation.isPending || bulkMarkupValue === "" || isNaN(parseFloat(bulkMarkupValue)) || parseFloat(bulkMarkupValue) < 0}
              data-testid="button-confirm-bulk-markup"
            >
              {bulkMarkupMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Applying...</>) : "Apply"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create RFQ Dialog */}
      <CreateRFQDialog
        open={isCreateRFQOpen}
        onOpenChange={setIsCreateRFQOpen}
        estimateId={effectiveEstimateId || ""}
        projectId={estimate?.projectId || ""}
        selectedItemIds={selectedItems}
        estimateItems={items}
        estimateName={estimate?.name || ""}
      />
      
      {/* Create PO from Estimate Dialog */}
      <CreatePOFromEstimateDialog
        open={isCreatePOOpen}
        onOpenChange={setIsCreatePOOpen}
        estimateId={effectiveEstimateId || ""}
        projectId={estimate?.projectId || ""}
        selectedItemIds={selectedItems}
        estimateItems={items}
        estimateName={estimate?.name || ""}
      />
      
      {/* Assemblies: pick one from the Library and drop it in as one line with its components. */}
      {effectiveEstimateId && !isNewEstimate && (
        <AssemblyPickerDialog
          open={isCatalogOpen}
          onOpenChange={setIsCatalogOpen}
          estimateId={effectiveEstimateId}
          groups={groups}
        />
      )}
      
      {/* Floating bulk action pill — shared with the template page */}
      <EstimateSelectionBar
        itemCount={selectedItems.size}
        groupCount={selectedGroups.size}
        onClear={handleClearSelection}
        onDelete={() => setIsBulkDeleteDialogOpen(true)}
        deleteDisabled={estimate?.isLocked}
      >
        {selectedItems.size > 0 && effectiveEstimateId && (
          <BulkEditDropdown
            estimateId={effectiveEstimateId}
            selectedItemIds={Array.from(selectedItems)}
            groups={groups}
            unitOptions={(estimateItemUnitCategory?.options as any) || []}
            statusOptions={(estimateItemStatusCategory?.options as any) || []}
            taxRate={Number(estimate?.taxRate ?? 10)}
            // Not disabled on a contract any more: it drops to cost code
            // only, which is the one field a locked estimate accepts.
            lockedToCostCode={!!estimate?.isLocked}
            onComplete={() => setSelectedItems(new Set())}
          />
        )}
        {selectedItems.size > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                // POs are raised FROM the contract: creating one never edits
                // the estimate, so a locked contract still allows it. Other
                // locked estimates (superseded revisions) do not.
                disabled={!!estimate?.isLocked && estimate?.status !== "contract"}
                data-testid="button-create-from-estimate"
              >
                <Plus className="w-3 h-3 mr-1" />
                Create
                <ChevronDown className="w-3 h-3 ml-1" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" side="top">
              <DropdownMenuItem onClick={() => setIsCreatePOOpen(true)}>
                <ShoppingCart className="w-3.5 h-3.5 mr-2" />
                Purchase Order
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setIsCreateRFQOpen(true)} disabled={!!estimate?.isLocked}>
                <Package className="w-3.5 h-3.5 mr-2" />
                RFQ
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </EstimateSelectionBar>

      {/* Generic confirmation dialog (replaces native confirm() calls). */}
      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => { if (!o) setConfirmAction(null); }}
        title={confirmAction?.title ?? ""}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel ?? "Confirm"}
        destructive={confirmAction?.destructive}
        onConfirm={() => { confirmAction?.run(); setConfirmAction(null); }}
      />

      {/* Stage 1 — Approve confirmation. Promotes the revision to the project's
          live (still-editable) selected estimate and stamps the contract
          price. The estimate stays unlocked so you can keep refining it. */}
      <Dialog
        open={approveDialogRevisionId !== null}
        onOpenChange={(open) => { if (!open) setApproveDialogRevisionId(null); }}
      >
        <DialogContent data-testid="dialog-approve-estimate">
          <DialogHeader>
            <DialogTitle>
              {project?.selectedEstimateId && project.selectedEstimateId !== approveDialogRevisionId
                ? "Switch the live estimate to this revision?"
                : "Approve this revision?"}
            </DialogTitle>
            <DialogDescription>
              {project?.selectedEstimateId && project.selectedEstimateId !== approveDialogRevisionId
                ? "This makes this revision the project's live estimate. It stays editable, and the contract price, budget and labour-hours budget update live as you change it. You can lock it later with “Mark as Contract”."
                : "This makes the estimate the project's live estimate. It stays editable — the contract price, budget and labour-hours budget update live as you change it. When you're ready to lock it in, use “Mark as Contract”."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setApproveDialogRevisionId(null)}
              disabled={approveMutation.isPending}
              data-testid="button-approve-cancel"
            >
              Cancel
            </Button>
            <Button
              variant="default"
              onClick={() => {
                const id = approveDialogRevisionId;
                if (!id) return;
                approveMutation.mutate(id, {
                  onSuccess: () => setApproveDialogRevisionId(null),
                });
              }}
              disabled={approveMutation.isPending}
              data-testid="button-approve-confirm"
            >
              {approveMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Approving…</>) : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Stage 2 — Mark as Contract confirmation. Locks the approved estimate
          as the signed contract and freezes the contract price. */}
      <Dialog
        open={contractDialogRevisionId !== null}
        onOpenChange={(open) => { if (!open) setContractDialogRevisionId(null); }}
      >
        <DialogContent data-testid="dialog-mark-contract">
          <DialogHeader>
            <DialogTitle>Mark this estimate as the contract?</DialogTitle>
            <DialogDescription>
              This locks the estimate as the signed contract and freezes the contract price at the total below. All line-item pricing, cost codes and allowances are captured exactly as they are right now. The estimate and the project's Costings become read-only. You can undo this later with “Revert to Approved”.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-md border p-4 space-y-2" data-testid="contract-totals">
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm text-muted-foreground">Subtotal (ex GST)</span>
              <span className="text-sm font-medium tabular-nums" data-testid="contract-total-exgst">
                {contractDialogSummary ? formatCurrency(contractDialogSummary.totalExTax) : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm text-muted-foreground">GST</span>
              <span className="text-sm font-medium tabular-nums" data-testid="contract-total-gst">
                {contractDialogSummary ? formatCurrency(contractDialogSummary.taxAmount) : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 border-t pt-2">
              <span className="text-sm font-semibold">Contract price (inc GST)</span>
              <span className="text-base font-semibold tabular-nums text-foreground" data-testid="contract-total-incgst">
                {contractDialogSummary ? formatCurrency(contractDialogSummary.total) : "—"}
              </span>
            </div>
          </div>
          {uncodedForContract > 0 && contractPreflight && (
            <div
              className="flex gap-3 rounded-md border border-[hsl(var(--amber))] bg-[hsl(var(--amber-light))] p-3 text-sm"
              data-testid="contract-uncoded-warning"
            >
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0 text-[hsl(var(--amber))]" />
              <div className="space-y-1">
                <p className="font-medium" data-testid="contract-uncoded-count">
                  {uncodedForContract === 1 ? "1 line has" : `${uncodedForContract} lines have`} no cost code
                  {" "}({formatCurrency(contractPreflight.uncodedCostCents / 100)} ex GST)
                </p>
                <p className="text-muted-foreground">
                  {contractPreflight.categoryOnlyCount > 0
                    ? `They still count in the contract price, but the Budget and Forecast can't track them against a cost code: lines with a category land on that category's row (${contractPreflight.categoryOnlyCount}), the rest in Uncategorised.`
                    : "They still count in the contract price, but on the Budget and Forecast screens they fall into Uncategorised instead of their own cost code."}
                </p>
              </div>
            </div>
          )}
          <DialogFooter>
            {uncodedForContract > 0 ? (
              <>
                <Button
                  variant="ghost"
                  onClick={() => {
                    const id = contractDialogRevisionId;
                    if (!id) return;
                    contractMutation.mutate(id, {
                      onSuccess: () => setContractDialogRevisionId(null),
                    });
                  }}
                  disabled={contractMutation.isPending}
                  data-testid="button-contract-confirm-anyway"
                >
                  {contractMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Locking…</>) : "Mark as Contract anyway"}
                </Button>
                <Button
                  variant="default"
                  onClick={() => setContractDialogRevisionId(null)}
                  disabled={contractMutation.isPending}
                  data-testid="button-contract-go-back"
                >
                  Go back &amp; fix
                </Button>
              </>
            ) : (
            <>
            <Button
              variant="ghost"
              onClick={() => setContractDialogRevisionId(null)}
              disabled={contractMutation.isPending}
              data-testid="button-contract-cancel"
            >
              Cancel
            </Button>
            <Button
              variant="default"
              onClick={() => {
                const id = contractDialogRevisionId;
                if (!id) return;
                contractMutation.mutate(id, {
                  onSuccess: () => setContractDialogRevisionId(null),
                });
              }}
              disabled={contractMutation.isPending || (contractPreflightLoading && !contractPreflight)}
              data-testid="button-contract-confirm"
            >
              {contractMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Locking…</>) : "Mark as Contract"}
            </Button>
            </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Archive confirmation dialog. Mirrors the Approve flow so changing
          status to "archived" — whether from the options menu or the Edit
          Estimate dialog — is always a deliberate, confirmed action. */}
      <UnlockEstimateDialog
        open={unlockDialogOpen}
        onOpenChange={setUnlockDialogOpen}
        label={`${estimate?.name ?? "estimate"} — ${revLabel(estimate?.version)}`}
        pending={unlockMutation.isPending}
        onConfirm={(reason) => unlockMutation.mutate({ reason })}
      />
      <DeleteEstimateDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        name={estimate?.name ?? "Estimate"}
        revLabel={revLabel(estimate?.version)}
        lineCount={items.length}
        contractRevLabel={(() => {
          const c = estimateVersions.find((v) => estimateLifecycle(v.status) === "contract");
          return c ? revLabel(c.version) : null;
        })()}
        pending={deleteRevisionMutation.isPending}
        onConfirm={() => effectiveEstimateId && deleteRevisionMutation.mutate(effectiveEstimateId)}
      />
      <Dialog open={archiveDialogOpen} onOpenChange={setArchiveDialogOpen}>
        <DialogContent data-testid="dialog-archive-estimate">
          <DialogHeader>
            <DialogTitle>Archive this estimate?</DialogTitle>
            <DialogDescription>
              The estimate will be marked as archived and hidden from active
              workflows. You can bring it back any time with Restore to Draft
              in the ⋮ menu.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setArchiveDialogOpen(false)}
              disabled={archiveMutation.isPending}
              data-testid="button-archive-cancel"
            >
              Cancel
            </Button>
            <Button
              variant="default"
              onClick={() => archiveMutation.mutate()}
              disabled={archiveMutation.isPending}
              data-testid="button-archive-confirm"
            >
              {archiveMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Archiving…</>) : "Archive"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}