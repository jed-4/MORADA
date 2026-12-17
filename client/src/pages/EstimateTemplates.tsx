import { TableSkeleton } from "@/components/estimates/TableSkeleton";
import { useState, useRef, useMemo, useEffect, useCallback, type ReactNode } from "react";
import { parseLabourPaste, describeRoles, MAX_PASTE_ROWS } from "@/lib/parseLabourPaste";
import { parseDetailsPaste, describeDetailsRoles } from "@/lib/parseDetailsPaste";
import { Link, useLocation, useSearch } from "wouter";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/morada-data-table";
import { PageToolbar, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { CategoryRail, CategoryRailRow, CategoryHeader, type RailStatus } from "@/components/estimates/CategoryRail";
import { AddLineGhost } from "@/components/estimates/AddLineGhost";
import { TemplateBadge, TemplateMoreMenu, templateMetaLine, downloadTemplateCsv } from "@/components/estimates/TemplateChrome";
import { ToastAction } from "@/components/ui/toast";
import { usePermission } from "@/hooks/use-permission";
import { templateItemStartsRequired } from "@shared/detailCategory";
import { labourHours, formatHours } from "@shared/labourRules";
import { MoradaPageHeader } from "@/components/morada-data-table";
import {
  MoradaDataTable,
  MoradaTableToolbar,
  MoradaViewTabs,
  ToolbarButton,
  ToolbarPrimaryButton,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { LineItemTable } from "@/components/LineItemTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { type EstimateTemplate, type CostCode } from "@shared/schema";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Calculator,
  ExternalLink,
  Tag,
  Plus,
  Search,
  Edit3,
  Trash2,
  Copy,
  Upload,
  Loader2,
  FileSpreadsheet,
  AlertCircle,
  GripVertical,
  StickyNote,
  ArrowLeft,
  Clock,
  X,
  CopyPlus,
  FolderInput,
  Pencil as PencilIcon,
  Star,
  MoreHorizontal,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { DetailColumnsForm } from "@/components/estimates/DetailColumnsForm";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { BulkSelectionBar, selectAllState } from "@/components/estimates/BulkSelectionBar";
import { useTemplateCrud } from "@/components/templates/useTemplateCrud";
import { format } from "date-fns";
import * as XLSX from "xlsx";
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { moveGroup, orderGroups } from "@shared/templateGroupOrder";

/**
 * A draggable row in a Details or Labour groups panel. The whole row is the
 * handle; the sensor's 6px activation distance keeps a plain click selecting
 * the group rather than starting a drag.
 */
function SortableGroupRow({ id, children }: { id: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
        position: "relative",
        zIndex: isDragging ? 10 : undefined,
      }}
      {...attributes}
      {...listeners}
      data-testid={`sortable-group-${id}`}
    >
      {children}
    </div>
  );
}

/**
 * A draggable item row in the Details or Labour list. Only the grip starts a
 * drag — the rest of the row is click-to-edit cells, which a whole-row handle
 * would swallow.
 */
function SortableItemRow({ id, className, style, select, children }: {
  id: string;
  className?: string;
  style?: React.CSSProperties;
  /** Bulk-select box, drawn beside the grip in the first column. */
  select?: { checked: boolean; anySelected: boolean; onClick: (e: React.MouseEvent) => void };
  children: (handle: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const grip = (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-label="Drag to reorder"
      title="Drag to reorder"
      className="flex h-5 w-4 items-center justify-center text-muted-foreground/40 opacity-0 transition-opacity hover:text-muted-foreground focus-visible:opacity-100 group-hover/sortrow:opacity-100 cursor-grab active:cursor-grabbing touch-none"
      data-testid={`drag-item-${id}`}
    >
      <GripVertical className="h-3.5 w-3.5" />
    </button>
  );
  const handle = select ? (
    <div className="flex items-center gap-1">
      <Checkbox
        checked={select.checked}
        onClick={select.onClick}
        className={`transition-opacity ${select.anySelected ? "" : "opacity-0 group-hover/sortrow:opacity-100 focus-visible:opacity-100"}`}
        aria-label="Select row"
        title="Select (Shift+click for a range)"
        data-testid={`template-select-${id}`}
      />
      {grip}
    </div>
  ) : grip;
  return (
    <div
      ref={setNodeRef}
      className={`group/sortrow ${className ?? ""}`}
      style={{
        ...style,
        transform: CSS.Transform.toString(transform),
        transition,
        position: "relative",
        zIndex: isDragging ? 10 : undefined,
        background: isDragging ? "hsl(var(--card))" : select?.checked ? "hsl(var(--primary) / 0.07)" : undefined,
        boxShadow: isDragging ? "0 2px 8px rgba(0,0,0,0.08)" : undefined,
      }}
      data-testid={`sortable-item-${id}`}
    >
      {children(handle)}
    </div>
  );
}

/** Bulk bar button that opens a box to set one value on every selected row. */
function TemplateBulkValue({ label, onApply, testId, numeric, allowEmpty }: {
  label: string;
  onApply: (v: string) => void;
  testId: string;
  numeric?: boolean;
  /** An empty value is allowed and means "clear" (sub-heading). */
  allowEmpty?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const trimmed = value.trim();
  const valid = numeric
    ? trimmed !== "" && Number.isFinite(Number(trimmed)) && Number(trimmed) >= 0
    : allowEmpty || trimmed !== "";
  const apply = () => {
    if (!valid) return;
    onApply(trimmed);
    setOpen(false);
    setValue("");
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 text-xs" data-testid={testId}>{label}</Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-2">
        <form className="flex items-center gap-1.5" onSubmit={e => { e.preventDefault(); apply(); }}>
          <Input
            autoFocus
            inputMode={numeric ? "decimal" : undefined}
            value={value}
            onChange={e => setValue(e.target.value)}
            placeholder={allowEmpty ? `${label} (blank clears)` : label}
            className="h-7 text-sm"
            data-testid={`${testId}-input`}
          />
          <Button type="submit" size="sm" className="h-7 text-xs" disabled={!valid} data-testid={`${testId}-apply`}>Set</Button>
        </form>
        {numeric && trimmed !== "" && !valid && (
          <p className="text-[11px] text-destructive mt-1">Enter a number, 0 or more.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Bulk bar "Move to" menu over the template's other groups. */
function TemplateBulkMove({ groups, onMove }: { groups: string[]; onMove: (group: string) => void }) {
  if (groups.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" data-testid="tpl-bulk-move">
          <FolderInput className="w-3 h-3" /> Move to
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52 max-h-72 overflow-y-auto">
        {groups.map(g => (
          <DropdownMenuItem key={g} className="text-xs" onSelect={() => onMove(g)}>{g}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Rows in the order they show: by sortOrder, ties kept as the server sent them. */
const bySortOrder = <T extends { sortOrder?: number }>(rows: T[]) =>
  rows.map((r, i) => [r, i] as const)
    .sort((a, b) => ((a[0].sortOrder ?? 0) - (b[0].sortOrder ?? 0)) || (a[1] - b[1]))
    .map(([r]) => r);

/**
 * r9: where a Details template group sits in the rail. A group is in the
 * Required section when at least one of its items "Starts as Required", the
 * same split the estimate makes once the template is applied. Placeholder rows
 * (no item name) only hold an empty group open and don't count.
 */
function detailsTemplateGroupStatus(rows: Array<{ categoryName?: string | null; isRequired?: boolean | null }>): RailStatus {
  return rows.some(r => r.categoryName && templateItemStartsRequired(r.isRequired)) ? "open" : "not_required";
}

/**
 * An always-there text box (a template's own text column): saves on blur, and
 * on unmount if you navigated away while it still had unsaved text.
 */
function BlurTextCell({ value, onCommit, disabled, className, placeholder }: {
  value: string;
  onCommit: (next: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const draftRef = useRef(value);
  draftRef.current = draft;
  const valueRef = useRef(value);
  valueRef.current = value;
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  useEffect(() => { if (!focused.current) setDraft(value); }, [value]);
  useEffect(() => () => {
    if (focused.current && draftRef.current !== valueRef.current) commitRef.current(draftRef.current);
  }, []);
  return (
    <Input
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      onFocus={() => { focused.current = true; }}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { focused.current = false; if (draft !== value) onCommit(draft); }}
      className={className}
    />
  );
}

/** Mutation scope per template row: TanStack v5 runs a scope's mutations one at a time. */
const enoteRowScope = (id: string) => `enote-template-row-${id}`;
const labourRowScope = (id: string) => `labour-template-row-${id}`;

/**
 * One queue per template row (keyed by the scope above): a row's saves go to
 * the server one at a time, in the order they were made, so two quick edits
 * to one row can never land out of order or overwrite each other. Different
 * rows still save in parallel.
 */
const rowQueues = new Map<string, Promise<unknown>>();
function queueForRow<T>(scope: string, run: () => Promise<T>): Promise<T> {
  const prev = rowQueues.get(scope) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(run);
  rowQueues.set(scope, next);
  const clear = () => { if (rowQueues.get(scope) === next) rowQueues.delete(scope); };
  next.then(clear, clear);
  return next;
}

/** One inline save on one template row. `customField` sets a single key of customFields. */
type RowPatch = { id: string; data: Record<string, any>; customField?: { key: string; value: unknown } };
const patchTouches = (p: RowPatch) => [...Object.keys(p.data), ...(p.customField ? [`customFields.${p.customField.key}`] : [])];
const applyRowPatch = (row: any, p: RowPatch) => {
  const next = { ...row, ...p.data };
  if (p.customField) next.customFields = { ...(row.customFields ?? {}), [p.customField.key]: p.customField.value };
  return next;
};

const SAVE_FAILED_TITLE = "Couldn't save — your change is kept, try again";

/**
 * The inline-cell save for a Details or Labour template row.
 *  - Optimistic: every cache the row can be on screen from (the company list
 *    AND the open template's own rows) is cancelled, then patched.
 *  - Serialised per row (queueForRow); customFields is built from the latest
 *    cached row when the request is SENT, never from the row the cell rendered.
 *  - A failure says so (destructive toast with Try again) and never rolls the
 *    list back to a snapshot — that would wipe edits made since. The caches are
 *    refetched once nothing else is saving, and the failed value is put back on
 *    top so it stays visible for the retry.
 *  - Nothing reports "saved" until the server answered OK.
 */
function useTemplateRowSave({ mutationKey, url, scopeOf, cacheKeys, invalidate }: {
  mutationKey: string[];
  url: (id: string) => string;
  scopeOf: (id: string) => string;
  cacheKeys: () => unknown[][];
  invalidate: () => Promise<unknown>;
}) {
  const { toast } = useToast();
  const failed = useRef<RowPatch[]>([]);
  const retry = useRef<(p: RowPatch) => void>(() => undefined);
  const patchCaches = (p: RowPatch) => {
    for (const key of cacheKeys()) {
      queryClient.setQueryData<any[]>(key, old => (Array.isArray(old) ? old.map(r => (r.id === p.id ? applyRowPatch(r, p) : r)) : old));
    }
  };
  const latestRow = (id: string) => {
    for (const key of cacheKeys()) {
      const hit = queryClient.getQueryData<any[]>(key)?.find?.(r => r.id === id);
      if (hit) return hit;
    }
    return undefined;
  };
  const mutation = useMutation({
    mutationKey,
    mutationFn: (p: RowPatch) => queueForRow(scopeOf(p.id), () => {
      const body: Record<string, any> = { ...p.data };
      if (p.customField) {
        // Read at send time: earlier edits to this row are already saved (same
        // queue) and later ones are already in the cache.
        const row = latestRow(p.id);
        body.customFields = { ...(row?.customFields ?? {}), [p.customField.key]: p.customField.value };
      }
      return apiRequest(url(p.id), "PATCH", body);
    }),
    onMutate: async (p: RowPatch) => {
      // Covers the open template's rows key too, so an in-flight refetch can't
      // land over this optimistic value.
      await Promise.all(cacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));
      patchCaches(p);
    },
    onSuccess: (_d, p) => {
      const done = new Set(patchTouches(p));
      failed.current = failed.current.filter(f => f.id !== p.id || !patchTouches(f).some(k => done.has(k)));
    },
    onError: (_e, p) => {
      failed.current.push(p);
      toast({
        title: SAVE_FAILED_TITLE,
        variant: "destructive",
        action: (
          <ToastAction altText="Try again" onClick={() => { failed.current = failed.current.filter(f => f !== p); retry.current(p); }}>
            Try again
          </ToastAction>
        ),
      });
    },
    onSettled: async () => {
      // Refetch once this row-save burst is over (this one still counts).
      if (queryClient.isMutating({ mutationKey }) > 1) return;
      await invalidate();
      failed.current.forEach(patchCaches);
    },
  });
  retry.current = mutation.mutate;
  return mutation;
}

/**
 * An inline edit box that commits on blur / Enter, puts the text back on Esc,
 * and — so a value typed and then navigated away from isn't lost — commits on
 * unmount too if it was never settled. Unchanged text sends nothing.
 */
function EditCell({ initial, onCommit, onDone, className, testId }: {
  initial: string;
  onCommit: (value: string) => void;
  onDone: () => void;
  className?: string;
  testId?: string;
}) {
  const [value, setValue] = useState(initial);
  const latest = useRef(initial);
  latest.current = value;
  const initialRef = useRef(initial);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const settled = useRef(false);
  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    if (save && latest.current !== initialRef.current) commitRef.current(latest.current);
    onDone();
  };
  useEffect(() => {
    settled.current = false;
    return () => {
      // Unmounted mid-edit (closed the template, switched tab, left the page).
      if (settled.current) return;
      settled.current = true;
      if (latest.current !== initialRef.current) commitRef.current(latest.current);
    };
  }, []);
  return (
    <Input
      autoFocus
      value={value}
      onChange={e => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={e => {
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
      }}
      className={className}
      data-testid={testId}
    />
  );
}

interface TemplateItem {
  groupName?: string;
  name: string;
  description?: string;
  costCodeId?: string;
  costCodeTitle?: string;
  unit?: string;
  quantity?: number;
  unitPrice?: number;
  markup?: number;
  sortOrder: number;
  isGroup: boolean;
  parentGroupName?: string;
}

interface ColumnMapping {
  groupName: string;
  name: string;
  description: string;
  costCode: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  markup: string;
}

interface LabourTemplate {
  id: string;
  categoryName: string;
  description: string;
  subHeading?: string;
  numMen: number;
  hoursPerMan: number;
  sortOrder: number;
}

interface EnoteTemplateWithRequired {
  id: string;
  groupName: string;
  categoryName: string;
  brainstormNotes?: string;
  isRequired: boolean;
  sortOrder: number;
}

interface EnoteTemplate {
  id: string;
  groupName: string;
  categoryName: string;
  brainstormNotes?: string;
  sortOrder: number;
}

export default function EstimateTemplates() {
  const [, navigate] = useLocation();
  // ?tab=details | labour opens that tab (Settings → Checklist & labour templates).
  const [activeTab, setActiveTab] = useState<'items' | 'labour' | 'enotes'>(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    return t === "details" || t === "enotes" ? "enotes" : t === "labour" ? "labour" : "items";
  });
  const [isAddingTemplate, setIsAddingTemplate] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<EstimateTemplate | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  // Shared group state (Labour + E-Notes)
  const [selectedGroup, setSelectedGroup] = useState<string>("");
  const [newGroupName, setNewGroupName] = useState("");
  // r9 template editor (Details + Labour): toolbar search, the ⋮ menu's
  // "Hide not required", the rail's Not required section, Properties panel.
  const [editorSearch, setEditorSearch] = useState("");
  const [hideNotRequired, setHideNotRequired] = useState(false);
  const [notRequiredOpen, setNotRequiredOpen] = useState(false);
  const [detailsColumnsOpen, setDetailsColumnsOpen] = useState(false);
  // Labour Hours tab state
  const [editingLabourCell, setEditingLabourCell] = useState<{ id: string; field: string } | null>(null);
  const [hiddenSubHeadings, setHiddenSubHeadings] = useState<Set<string>>(new Set());
  // E-Notes tab state
  const [editingEnoteCell, setEditingEnoteCell] = useState<{ id: string; field: string } | null>(null);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawData, setRawData] = useState<any[][]>([]);
  const [headerIndices, setHeaderIndices] = useState<Map<string, number>>(new Map());
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({
    groupName: "",
    name: "",
    description: "",
    costCode: "",
    unit: "",
    quantity: "",
    unitPrice: "",
    markup: "",
  });
  const [previewData, setPreviewData] = useState<any[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState("");
  const [unitPriceIncludesGst, setUnitPriceIncludesGst] = useState<boolean>(false);
  const [templateCategory, setTemplateCategory] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const { user } = useAuth();

  const [formData, setFormData] = useState({
    name: "",
    description: "",
    category: "",
  });

  const { data: templates = [], isLoading } = useQuery<EstimateTemplate[]>({
    queryKey: ["/api/estimate-templates"],
  });

  // Labour Hours tab queries — fetch all at once, filter client-side by selectedGroup
  const { data: allLabourTemplates = [], isLoading: allLabourTemplatesLoading } = useQuery<LabourTemplate[]>({
    queryKey: ["/api/labour-task-templates"],
    queryFn: () => fetch("/api/labour-task-templates", { credentials: "include" }).then(r => r.json()),
    enabled: activeTab === 'labour' || activeTab === 'enotes',
  });

  /* Which labour template is open, reachable from the mutations above. The
     state itself lives further down with the rest of the labour tab, and a ref
     keeps these callbacks from having to be re-created on every change. */
  const openLabourSetRef = useRef<string | null>(null);
  /** Same, for the Details tab (its paste and its row caches). */
  const openDetailsSetRef = useRef<string | null>(null);
  /** The open Details template's rows, for the group-wide rename/delete. */
  const detailsRowsRef = useRef<any[]>([]);
  /** The open template's rows, for the group-wide rename/delete above. */
  const labourRowsRef = useRef<any[]>([]);

  const addLabourTemplateMutation = useMutation({
    mutationFn: (data: { description: string; categoryName: string; subHeading?: string; numMen?: number; hoursPerMan?: number }) =>
      apiRequest("/api/labour-task-templates", "POST", {
        ...data,
        templateSetId: openLabourSet?.id ?? null,
        sortOrder: allLabourTemplates.filter(t => t.categoryName === data.categoryName).length,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates"] });
      queryClient.invalidateQueries({ queryKey: ["/api/labour-template-sets"] });
    },
    onError: () => toast({ title: "Failed to add template item", variant: "destructive" }),
  });

  /**
   * The rows on screen come from the OPEN TEMPLATE's own query
   * (["/api/labour-template-sets", id, "rows"]), not from the company-wide
   * ["/api/labour-task-templates"] list. Editing and deleting only ever touched
   * the company list, so a delete left the row sitting there and an edit
   * reverted on the next refetch — the row WAS deleted, you just could not tell.
   * Both caches are written here, and both are invalidated.
   */
  const patchLabourCaches = (mutator: (rows: any[]) => any[]) => {
    const companyKey = ["/api/labour-task-templates"];
    const prevCompany = queryClient.getQueryData<LabourTemplate[]>(companyKey);
    queryClient.setQueryData<LabourTemplate[]>(companyKey, old => (old ? mutator(old) : old) as any);

    const setKey = ["/api/labour-template-sets", openLabourSetRef.current, "rows"];
    const prevSet = openLabourSetRef.current
      ? queryClient.getQueryData<LabourTemplate[]>(setKey)
      : undefined;
    if (openLabourSetRef.current) {
      queryClient.setQueryData<LabourTemplate[]>(setKey, old => (old ? mutator(old) : old) as any);
    }
    return { prevCompany, prevSet, companyKey, setKey };
  };

  const restoreLabourCaches = (ctx: any) => {
    if (!ctx) return;
    queryClient.setQueryData(ctx.companyKey, ctx.prevCompany);
    if (ctx.prevSet !== undefined) queryClient.setQueryData(ctx.setKey, ctx.prevSet);
  };

  const invalidateLabourCaches = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates"] });
    // Prefix-matched, so it covers the open template's rows query as well.
    queryClient.invalidateQueries({ queryKey: ["/api/labour-template-sets"] });
  };

  /** The caches a labour template row can be on screen from: company list + the open template's rows. */
  const labourRowCacheKeys = () => [
    ["/api/labour-task-templates"],
    ["/api/labour-template-sets", openLabourSetRef.current, "rows"],
  ];

  // Inline saves on a labour template row: patch + cancel both caches,
  // serialised per row (scope labour-template-row-<id>), toast on failure.
  const updateLabourTemplateMutation = useTemplateRowSave({
    mutationKey: ["labour-template-row"],
    url: id => `/api/labour-task-templates/${id}`,
    scopeOf: labourRowScope,
    cacheKeys: labourRowCacheKeys,
    invalidate: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/labour-template-sets"] }),
    ]),
  });

  const deleteLabourTemplateMutation = useMutation({
    mutationFn: (id: string) => queueForRow(labourRowScope(id), () => apiRequest(`/api/labour-task-templates/${id}`, "DELETE")),
    onMutate: async (id) => {
      await Promise.all(labourRowCacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));
      patchLabourCaches(rows => rows.filter(t => t.id !== id));
    },
    // No snapshot rollback (it would undo edits made since): the refetch in
    // onSettled brings the row back.
    onError: () => toast({ title: "Couldn't delete that row", description: "It's back in the list. Try again.", variant: "destructive" }),
    onSettled: () => invalidateLabourCaches(),
  });

  // E-Notes tab queries — always load so group panel works in both Labour and E-Notes
  const { data: enoteTemplates = [], isLoading: enoteTemplatesLoading } = useQuery<EnoteTemplate[]>({
    queryKey: ["/api/enote-templates"],
    enabled: activeTab === 'labour' || activeTab === 'enotes',
  });

  const addEnoteTemplateMutation = useMutation({
    mutationFn: (data: { groupName: string; categoryName: string; brainstormNotes?: string }) =>
      // templateSetId is null unless a saved template is open, so the Labour
      // tab's group box keeps writing to the unsaved list exactly as before.
      // r9: a new item starts Not required unless it's marked. The column
      // defaults to true, so say false explicitly.
      apiRequest("/api/enote-templates", "POST", {
        ...data,
        isRequired: false,
        templateSetId: openDetailsSet?.id ?? null,
        sortOrder: enoteTemplates.length,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/enote-templates"] });
      queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
    },
    onError: () => toast({ title: "Failed to add Detail template", variant: "destructive" }),
  });

  /** The caches a Details template row can be on screen from: company list + the open template's rows. */
  const enoteRowCacheKeys = () => [
    ["/api/enote-templates"],
    ["/api/enote-template-sets", openDetailsSetRef.current, "rows"],
  ];
  const invalidateEnoteCaches = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["/api/enote-templates"] }),
    // Prefix-matched: the open template's rows and the list's counts.
    queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] }),
  ]);

  // Inline saves on a Details template row. The rows on screen in an open
  // template come from ["/api/enote-template-sets", id, "rows"]; this used to
  // patch only ["/api/enote-templates"], so edits didn't show and custom
  // fields overwrote each other. Scope: enote-template-row-<id>.
  const updateEnoteTemplateMutation = useTemplateRowSave({
    mutationKey: ["enote-template-row"],
    url: id => `/api/enote-templates/${id}`,
    scopeOf: enoteRowScope,
    cacheKeys: enoteRowCacheKeys,
    invalidate: invalidateEnoteCaches,
  });

  const deleteEnoteTemplateMutation = useMutation({
    mutationFn: (id: string) => queueForRow(enoteRowScope(id), () => apiRequest(`/api/enote-templates/${id}`, "DELETE")),
    onMutate: async (id) => {
      await Promise.all(enoteRowCacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));
      for (const key of enoteRowCacheKeys()) {
        queryClient.setQueryData<any[]>(key, old => (Array.isArray(old) ? old.filter(t => t.id !== id) : old));
      }
    },
    onError: () => toast({ title: "Couldn't delete that row", description: "It's back in the list. Try again.", variant: "destructive" }),
    onSettled: () => invalidateEnoteCaches(),
  });

  // ── Named Template Sets (saved from estimates) ──────────────────────────────
  const { data: enoteTemplateSets = [] } = useQuery<Array<{ id: string; name: string; createdAt: string; isDefault?: boolean }>>({
    queryKey: ["/api/enote-template-sets"],
  });
  const [editingSetId, setEditingSetId] = useState<string | null>(null);
  const [editingSetName, setEditingSetName] = useState("");
  const createSetMutation = useMutation({
    mutationFn: (name: string) => apiRequest("/api/enote-template-sets", "POST", { name }),
    onSuccess: (set: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
      // Drop straight into the new one — creating a template and then having to
      // find it in the list is a pointless extra step.
      openTemplateSet("enotes", { id: set.id, name: set.name });
    },
    onError: () => toast({ title: "Failed to create template", variant: "destructive" }),
  });

  const renameSetMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      apiRequest(`/api/enote-template-sets/${id}`, "PATCH", { name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
      setEditingSetId(null);
    },
  });
  const deleteSetMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/enote-template-sets/${id}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] }),
    onError: (e) => toast({
      title: "Couldn't delete",
      description: String((e as Error)?.message ?? "").startsWith("409") ? "That's the default template. Make another one the default first." : undefined,
      variant: "destructive",
    }),
  });
  // r7 B5: duplicate a template set (its rows and column layout) / make one the default.
  const duplicateSetMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/enote-template-sets/${id}/duplicate`, "POST"),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] }); toast({ title: "Template duplicated" }); },
    onError: () => toast({ title: "Couldn't duplicate", variant: "destructive" }),
  });
  const setDefaultSetMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/enote-template-sets/${id}/default`, "POST"),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] }); toast({ title: "Default template changed" }); },
    onError: () => toast({ title: "Couldn't change the default", variant: "destructive" }),
  });
  const [renamingSet, setRenamingSet] = useState<{ id: string; name: string } | null>(null);

  // ── Group order (company-wide, migration 0084) ─────────────────────────────
  // Both groups panels used to sort alphabetically. The order is now whatever the
  // user drags it into, saved once for the whole company. See templateGroupOrder.
  const { data: groupOrderData } = useQuery<{ groupNames: string[] }>({
    queryKey: ["/api/template-group-order"],
    enabled: activeTab === 'labour' || activeTab === 'enotes',
  });
  const savedGroupOrder = groupOrderData?.groupNames;

  const saveGroupOrderMutation = useMutation({
    mutationFn: (groupNames: string[]) => apiRequest("/api/template-group-order", "PUT", { groupNames }),
    onMutate: async (groupNames) => {
      await queryClient.cancelQueries({ queryKey: ["/api/template-group-order"] });
      const prev = queryClient.getQueryData<{ groupNames: string[] }>(["/api/template-group-order"]);
      queryClient.setQueryData(["/api/template-group-order"], { groupNames });
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      queryClient.setQueryData(["/api/template-group-order"], ctx?.prev);
      toast({ title: "Couldn't save the group order", variant: "destructive" });
    },
  });

  const groupDragSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // Derived: all distinct groups (from E-Notes + Labour), in the company order
  const allGroups = useMemo(() => {
    const enoteGroupNames = new Set(enoteTemplates.map((t: any) => t.groupName));
    const labourCats = Array.from(new Set(allLabourTemplates.map(t => t.categoryName)));
    const names = Array.from(new Set([...Array.from(enoteGroupNames), ...labourCats])).filter(Boolean) as string[];
    return orderGroups(names, savedGroupOrder);
  }, [enoteTemplates, allLabourTemplates, savedGroupOrder]);

  // Items for the currently selected group
  const groupLabourItems = useMemo(() =>
    allLabourTemplates.filter(t => t.categoryName === selectedGroup),
    [allLabourTemplates, selectedGroup]
  );
  // ── Details: a library of templates you open, not one list ─────────────────
  // The saved templates were already here — enote_template_sets, with their rows
  // scoped by templateSetId, savable from a job and appliable to one. They were
  // just relegated to a strip at the bottom that you could rename but not open,
  // while the big editor above always edited the rows belonging to NO template.
  // That is why it looked like a single open template: it was.
  const [openDetailsSet, setOpenDetailsSet] = useState<{ id: string | null; name: string } | null>(null);

  const { data: openDetailsRows = [], isLoading: openDetailsRowsLoading } = useQuery<EnoteTemplate[]>({
    queryKey: ["/api/enote-template-sets", openDetailsSet?.id, "rows"],
    queryFn: () =>
      fetch(`/api/enote-template-sets/${openDetailsSet!.id}/rows`, { credentials: "include" }).then(r => r.json()),
    enabled: activeTab === 'enotes' && !!openDetailsSet?.id,
  });

  // A null id is the unsaved list — the rows that belong to no template.
  const detailsRows: any[] = openDetailsSet?.id
    ? (openDetailsRows as any[])
    : (enoteTemplates as any[]).filter((t: any) => !t.templateSetId);
  detailsRowsRef.current = detailsRows;
  // Round 9b §5.2: while the open template's rows load, the editor shows a
  // skeleton and a grey count — never "0 categories · 0 items".
  const detailsRowsLoading = openDetailsSet?.id ? openDetailsRowsLoading : enoteTemplatesLoading;

  /** The company's own Details columns — the same set the estimate's list uses. */
  const { data: detailFieldDefs = [] } = useQuery<any[]>({
    queryKey: ["/api/detail-field-defs"],
  });
  /**
   * The company's OWN columns on the template grid. Built-in definitions
   * (Required, RFI, Done…) map to real columns, not customFields — Required is
   * the grid's own "Starts as Required" column below.
   */
  const templateFieldDefs = useMemo(() => detailFieldDefs.filter((d: any) => !d.builtinKey), [detailFieldDefs]);
  const detailsGridTemplate = useMemo(
    () => ["38px", "1fr", "1fr", "112px", ...templateFieldDefs.map((d: any) => (d.type === "checkbox" ? "64px" : "140px")), "32px"].join(" "),
    [templateFieldDefs],
  );

  // Columns are company-wide, so adding one here adds it to every estimate's
  // Details list too — that is the point: the template carries the default.
  const addDetailFieldDef = useMutation({
    mutationFn: (data: { label: string; type: string; options: string[] }) =>
      apiRequest("/api/detail-field-defs", "POST", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/detail-field-defs"] }),
    onError: () => toast({ title: "Could not add the column", variant: "destructive" }),
  });
  const removeDetailFieldDef = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/detail-field-defs/${id}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/detail-field-defs"] }),
    onError: () => toast({ title: "Could not remove the column", variant: "destructive" }),
  });

  const detailsGroups = useMemo(
    () => orderGroups(Array.from(new Set(detailsRows.map((t: any) => t.groupName))).filter(Boolean) as string[], savedGroupOrder),
    [detailsRows, savedGroupOrder],
  );

  const detailsGroupItems = useMemo(
    () => bySortOrder(detailsRows.filter((t: any) => t.groupName === selectedGroup)),
    [detailsRows, selectedGroup],
  );

  const reorderDetailsItemsMutation = useMutation({
    mutationFn: (updates: { id: string; sortOrder: number }[]) =>
      apiRequest("/api/enote-templates/reorder", "PATCH", { updates }),
    onMutate: async (updates) => {
      const keys = [
        ["/api/enote-templates"],
        ["/api/enote-template-sets", openDetailsSet?.id, "rows"],
      ];
      const next = new Map(updates.map(u => [u.id, u.sortOrder]));
      const prev = await Promise.all(keys.map(async key => {
        await queryClient.cancelQueries({ queryKey: key });
        const before = queryClient.getQueryData<any[]>(key);
        queryClient.setQueryData<any[]>(key, old =>
          old?.map(t => (next.has(t.id) ? { ...t, sortOrder: next.get(t.id) } : t)));
        return [key, before] as const;
      }));
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      ctx?.prev.forEach(([key, before]) => queryClient.setQueryData<any[] | undefined>(key, before));
      toast({ title: "Couldn't save the new order", variant: "destructive" });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/enote-templates"] });
      queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
    },
  });

  const handleDetailsItemDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id || editorSearch.trim()) return;
    const ids = detailsGroupItems.filter((t: any) => t.categoryName).map((t: any) => t.id as string);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    reorderDetailsItemsMutation.mutate(arrayMove(ids, from, to).map((id, i) => ({ id, sortOrder: i })));
  };

  // ── Labour: the same library shape, on its own storage (migration 0065) ────
  // Until 0065 a company had exactly ONE labour template, and its "groups" were
  // borrowed from the Details rows — adding a labour group actually wrote an
  // enote_templates row. Labour now has its own sets and its own categories.
  const [openLabourSet, setOpenLabourSet] = useState<{ id: string | null; name: string } | null>(null);

  openLabourSetRef.current = openLabourSet?.id ?? null;
  openDetailsSetRef.current = openDetailsSet?.id ?? null;

  /* Renaming and deleting a group. The panel had neither — a group could be
     made and never touched again. Both work across the open template's rows:
     the "group" is just the categoryName they carry. */
  const [renamingLabourGroup, setRenamingLabourGroup] = useState<string | null>(null);
  const [labourGroupRenameValue, setLabourGroupRenameValue] = useState("");
  const [labourGroupToDelete, setLabourGroupToDelete] = useState<string | null>(null);

  // One request each (bulk-action "move" / "delete"), not one per row: a
  // half-applied rename used to leave a group split in two.
  const renameLabourGroupMutation = useMutation({
    mutationFn: async ({ from, to }: { from: string; to: string }) => {
      const ids = bySortOrder((labourRowsRef.current ?? []).filter((t: any) => t.categoryName === from)).map((t: any) => t.id);
      if (ids.length === 0) return null;
      return apiRequest("/api/labour-task-templates/bulk-action", "POST", { action: "move", ids, categoryName: to });
    },
    onMutate: async ({ from, to }) => {
      await Promise.all(labourRowCacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));
      patchLabourCaches(rows => rows.map(t => (t.categoryName === from ? { ...t, categoryName: to } : t)));
    },
    onError: () => toast({ title: "Couldn't rename that category", description: "Nothing was changed. Try again.", variant: "destructive" }),
    onSettled: () => invalidateLabourCaches(),
  });

  const deleteLabourGroupMutation = useMutation({
    mutationFn: async (group: string) => {
      const ids = (labourRowsRef.current ?? []).filter((t: any) => t.categoryName === group).map((t: any) => t.id);
      if (ids.length === 0) return null;
      return apiRequest("/api/labour-task-templates/bulk-action", "POST", { action: "delete", ids });
    },
    onMutate: async (group) => {
      await Promise.all(labourRowCacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));
      patchLabourCaches(rows => rows.filter(t => t.categoryName !== group));
    },
    onError: () => toast({ title: "Couldn't delete that category", description: "Nothing was deleted. Try again.", variant: "destructive" }),
    onSettled: () => invalidateLabourCaches(),
  });

  /* The same two for a Details template's groups (the rail had neither). */
  const [renamingDetailsGroup, setRenamingDetailsGroup] = useState<string | null>(null);
  const [detailsGroupRenameValue, setDetailsGroupRenameValue] = useState("");
  const [detailsGroupToDelete, setDetailsGroupToDelete] = useState<string | null>(null);
  const patchEnoteCaches = (mutator: (rows: any[]) => any[]) => {
    for (const key of enoteRowCacheKeys()) {
      queryClient.setQueryData<any[]>(key, old => (Array.isArray(old) ? mutator(old) : old));
    }
  };

  const renameDetailsGroupMutation = useMutation({
    mutationFn: async ({ from, to }: { from: string; to: string }) => {
      const ids = bySortOrder((detailsRowsRef.current ?? []).filter((t: any) => t.groupName === from)).map((t: any) => t.id);
      if (ids.length === 0) return null;
      return apiRequest("/api/enote-templates/bulk-action", "POST", { action: "move", ids, groupName: to });
    },
    onMutate: async ({ from, to }) => {
      await Promise.all(enoteRowCacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));
      patchEnoteCaches(rows => rows.map(t => (t.groupName === from ? { ...t, groupName: to } : t)));
    },
    onError: () => toast({ title: "Couldn't rename that category", description: "Nothing was changed. Try again.", variant: "destructive" }),
    onSettled: () => invalidateEnoteCaches(),
  });

  const deleteDetailsGroupMutation = useMutation({
    mutationFn: async (group: string) => {
      const ids = (detailsRowsRef.current ?? []).filter((t: any) => t.groupName === group).map((t: any) => t.id);
      if (ids.length === 0) return null;
      return apiRequest("/api/enote-templates/bulk-action", "POST", { action: "delete", ids });
    },
    onMutate: async (group) => {
      await Promise.all(enoteRowCacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));
      patchEnoteCaches(rows => rows.filter(t => t.groupName !== group));
    },
    onError: () => toast({ title: "Couldn't delete that category", description: "Nothing was deleted. Try again.", variant: "destructive" }),
    onSettled: () => invalidateEnoteCaches(),
  });

  /* A sub-heading renamed across its rows: one bulk "update", not a PATCH per row. */
  const renameSubHeadingMutation = useMutation({
    mutationFn: ({ ids, to }: { ids: string[]; to: string }) =>
      apiRequest("/api/labour-task-templates/bulk-action", "POST", { action: "update", ids, changes: { subHeading: to || null } }),
    onMutate: async ({ ids, to }) => {
      await Promise.all(labourRowCacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));
      const set = new Set(ids);
      patchLabourCaches(rows => rows.map(t => (set.has(t.id) ? { ...t, subHeading: to || null } : t)));
    },
    onError: () => toast({ title: SAVE_FAILED_TITLE, variant: "destructive" }),
    onSettled: () => invalidateLabourCaches(),
  });

  const { data: labourTemplateSets = [] } = useQuery<any[]>({
    queryKey: ["/api/labour-template-sets"],
    enabled: activeTab === 'labour',
  });

  const { data: openLabourRows = [], isLoading: openLabourRowsLoading } = useQuery<LabourTemplate[]>({
    queryKey: ["/api/labour-template-sets", openLabourSet?.id, "rows"],
    queryFn: () =>
      fetch(`/api/labour-template-sets/${openLabourSet!.id}/rows`, { credentials: "include" }).then(r => r.json()),
    enabled: activeTab === 'labour' && !!openLabourSet?.id,
  });

  const labourRows: any[] = openLabourSet?.id
    ? (openLabourRows as any[])
    : (allLabourTemplates as any[]).filter((t: any) => !t.templateSetId);

  labourRowsRef.current = labourRows;
  const labourRowsLoading = openLabourSet?.id ? openLabourRowsLoading : allLabourTemplatesLoading;

  const pasteLabourRowsMutation = useMutation({
    mutationFn: (rows: Array<{ description: string; numMen: number; hoursPerMan: number }>) =>
      apiRequest("/api/labour-task-templates/bulk", "POST", {
        rows,
        categoryName: selectedGroupRef.current,
        templateSetId: openLabourSetRef.current,
      }),
    onSuccess: () => invalidateLabourCaches(),
    onError: () => toast({ title: "Couldn't add those rows", variant: "destructive" }),
  });

  /**
   * Paste a block straight out of a spreadsheet, the same way the project's
   * Labour estimate does — same parser, same column sniffing, same limits. A
   * template is built from a spreadsheet as often as a job is, and this tab had
   * no way to do it: every row was typed in one at a time.
   *
   * The listener is on `document` because focus is usually on <body> after
   * clicking about, which is why it needs the guards: an editable target keeps
   * its own paste, the labour panel has to be the one on screen, and the text
   * has to actually be a block (a tab or a newline) rather than a stray word.
   */
  const labourPasteRef = useRef<HTMLDivElement>(null);
  const detailsPasteRef = useRef<HTMLDivElement>(null);
  const selectedGroupRef = useRef<string>("");
  selectedGroupRef.current = selectedGroup;

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (activeTab !== 'labour' || !selectedGroupRef.current) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (!labourPasteRef.current || labourPasteRef.current.offsetParent === null) return;

      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text.includes("\t") && !text.includes("\n")) return;

      const parsed = parseLabourPaste(text);
      if (parsed.rows.length === 0) return;
      e.preventDefault();

      if (parsed.rows.length > MAX_PASTE_ROWS) {
        toast({
          title: "That paste is too big",
          description: `${parsed.rows.length} rows — the limit is ${MAX_PASTE_ROWS}. Paste it in a few goes.`,
          variant: "destructive",
        });
        return;
      }

      // Say how the columns were read, so a wrong guess is obvious now rather
      // than after the template has been applied to a job.
      const notes: string[] = [];
      const layout = describeRoles(parsed.roles);
      if (layout) notes.push(`read as ${layout}`);
      if (parsed.skippedHeader) notes.push("header row skipped");
      if (parsed.skippedBlank) notes.push(`${parsed.skippedBlank} row(s) had no description`);
      if (parsed.extraColumns > 0) notes.push(`${parsed.extraColumns} extra column(s) ignored`);

      pasteLabourRowsMutation.mutate(parsed.rows, {
        onSuccess: () => toast({
          title: `Added ${parsed.rows.length} row${parsed.rows.length === 1 ? "" : "s"} to ${selectedGroupRef.current}`,
          description: notes.length ? notes.join(" · ") : undefined,
        }),
      });
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [activeTab, pasteLabourRowsMutation, toast]);

  const pasteDetailsRowsMutation = useMutation({
    mutationFn: (rows: Array<{ categoryName: string; brainstormNotes: string; isRequired: boolean }>) =>
      apiRequest("/api/enote-templates/bulk", "POST", {
        // r9: pasted items start Not required, like typed ones. The server
        // only makes a row optional on an explicit false.
        rows: rows.map(r => ({ ...r, isRequired: false })),
        groupName: selectedGroupRef.current,
        templateSetId: openDetailsSetRef.current,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/enote-templates"] });
      queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
    },
    onError: () => toast({ title: "Couldn't add those rows", variant: "destructive" }),
  });

  /**
   * The same paste for Details as the Labour tab has. A Details list is built
   * from a spreadsheet as often as a labour one — this tab just had no way to
   * do it, so every line was typed in one at a time.
   *
   * Guards match the labour handler: an editable target keeps its own paste,
   * the Details panel has to be the one on screen, a group has to be selected
   * to paste into, and the text has to be a block rather than a stray word.
   */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (activeTab !== 'enotes' || !selectedGroupRef.current) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (!detailsPasteRef.current || detailsPasteRef.current.offsetParent === null) return;

      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text.includes("\t") && !text.includes("\n")) return;

      const parsed = parseDetailsPaste(text);
      if (parsed.rows.length === 0) return;
      e.preventDefault();

      if (parsed.rows.length > MAX_PASTE_ROWS) {
        toast({
          title: "That paste is too big",
          description: `${parsed.rows.length} rows — the limit is ${MAX_PASTE_ROWS}. Paste it in a few goes.`,
          variant: "destructive",
        });
        return;
      }

      const notes: string[] = [];
      const layout = describeDetailsRoles(parsed.roles);
      if (layout) notes.push(`read as ${layout}`);
      if (parsed.skippedHeader) notes.push("header row skipped");
      if (parsed.skippedBlank) notes.push(`${parsed.skippedBlank} row(s) had no item`);
      if (parsed.extraColumns > 0) notes.push(`${parsed.extraColumns} extra column(s) ignored`);

      pasteDetailsRowsMutation.mutate(parsed.rows, {
        onSuccess: () => toast({
          title: `Added ${parsed.rows.length} row${parsed.rows.length === 1 ? "" : "s"} to ${selectedGroupRef.current}`,
          description: notes.length ? notes.join(" · ") : undefined,
        }),
      });
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [activeTab, pasteDetailsRowsMutation, toast]);

  const labourGroups = useMemo(
    () => orderGroups(Array.from(new Set(labourRows.map((t: any) => t.categoryName))).filter(Boolean) as string[], savedGroupOrder),
    [labourRows, savedGroupOrder],
  );

  /**
   * A drag in either panel reorders the COMPANY list. The panel only shows the
   * open template's groups, so the move is made against every group name known
   * here, which keeps groups this template doesn't have in their places.
   */
  const handleGroupDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const everyName = orderGroups(
      Array.from(new Set([...allGroups, ...detailsGroups, ...labourGroups])),
      savedGroupOrder,
    );
    saveGroupOrderMutation.mutate(moveGroup(everyName, String(active.id), String(over.id)));
  };

  // A group with no real task in it is a placeholder row carrying only the
  // category name — the same trick the Details side uses to hold an empty group.
  const labourGroupTasks = useMemo(
    () => bySortOrder(labourRows.filter((t: any) => t.categoryName === selectedGroup && t.description)),
    [labourRows, selectedGroup],
  );

  /**
   * Drag an item within its group. The group's rows are renumbered 0..n-1 in
   * their new order and written in one request; both caches the screen can be
   * reading from are patched first so the row stays where it was dropped.
   */
  const reorderLabourItemsMutation = useMutation({
    mutationFn: (updates: { id: string; sortOrder: number }[]) =>
      apiRequest("/api/labour-task-templates/reorder", "PATCH", { updates }),
    onMutate: async (updates) => {
      await queryClient.cancelQueries({ queryKey: ["/api/labour-task-templates"] });
      await queryClient.cancelQueries({ queryKey: ["/api/labour-template-sets"] });
      const next = new Map(updates.map(u => [u.id, u.sortOrder]));
      return patchLabourCaches(rows => rows.map(t => (next.has(t.id) ? { ...t, sortOrder: next.get(t.id) } : t)));
    },
    onError: (_e, _v, ctx) => {
      restoreLabourCaches(ctx);
      toast({ title: "Couldn't save the new order", variant: "destructive" });
    },
    onSettled: () => invalidateLabourCaches(),
  });

  const handleLabourItemDragEnd = ({ active, over }: DragEndEvent) => {
    // Search results span categories: there is no one order to write.
    if (!over || active.id === over.id || editorSearch.trim()) return;
    const ids = labourGroupTasks.map((t: any) => t.id as string);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    reorderLabourItemsMutation.mutate(arrayMove(ids, from, to).map((id, i) => ({ id, sortOrder: i })));
  };

  // ── Bulk select (Details + Labour items) ──────────────────────────────────
  // One selection for whichever list is on screen; changing tab, template or
  // group clears it so the bar never acts on rows you can't see.
  const [tplSel, setTplSel] = useState<Set<string>>(() => new Set());
  const tplLastIdx = useRef<number | null>(null);
  /** Result of the last bulk edit, shown in the bar until the selection changes. */
  const [tplNote, setTplNote] = useState<string | null>(null);
  useEffect(() => { setTplNote(null); }, [tplSel]);
  const clearTplSel = useCallback(() => { setTplSel(new Set()); tplLastIdx.current = null; }, []);
  useEffect(() => { clearTplSel(); }, [activeTab, selectedGroup, openLabourSet?.id, openDetailsSet?.id, editorSearch, hideNotRequired, clearTplSel]);

  // ── r9 template editor: rail status, search, Hide not required ────────────
  const editorQuery = editorSearch.trim().toLowerCase();
  const editorSearching = editorQuery.length > 0;
  /** Details: Required when a group has an item that Starts as Required, as on the estimate. */
  const detailsStatusOf = useMemo(() => {
    const map = new Map<string, RailStatus>();
    detailsGroups.forEach(g => map.set(g, detailsTemplateGroupStatus(detailsRows.filter((t: any) => t.groupName === g))));
    return map;
  }, [detailsGroups, detailsRows]);
  const detailsRequiredGroups = detailsGroups.filter(g => detailsStatusOf.get(g) !== "not_required");
  const detailsNotRequiredGroups = detailsGroups.filter(g => detailsStatusOf.get(g) === "not_required");
  /**
   * An open template always shows a category, as Details on an estimate does:
   * the first Required one, else the first Not required one (opening that
   * section). Selection only — nothing is written.
   */
  useEffect(() => {
    const groups = activeTab === "labour" && openLabourSet ? labourGroups
      : activeTab === "enotes" && openDetailsSet ? detailsGroups : null;
    if (!groups || groups.length === 0) return;
    if (selectedGroup && groups.includes(selectedGroup)) return;
    if (activeTab === "labour") { setSelectedGroup(groups[0]); return; }
    const firstRequired = detailsRequiredGroups[0];
    if (firstRequired) { setSelectedGroup(firstRequired); return; }
    if (hideNotRequired) return;
    setSelectedGroup(detailsNotRequiredGroups[0] ?? groups[0]);
    setNotRequiredOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, openLabourSet?.id, openDetailsSet?.id, labourGroups, detailsGroups, detailsStatusOf, selectedGroup, hideNotRequired]);
  /** Hidden by the ⋮ menu's "Hide not required": the group is left out of the rail and the sheet. */
  const detailsGroupHidden = (g: string) => hideNotRequired && detailsStatusOf.get(g) === "not_required";
  const detailsVisibleItems = useMemo(() => {
    if (!editorSearching) return detailsGroupHidden(selectedGroup) ? [] : detailsGroupItems.filter((t: any) => t.categoryName);
    const order = new Map(detailsGroups.map((g, i) => [g, i]));
    return bySortOrder(detailsRows.filter((t: any) =>
      t.categoryName && !detailsGroupHidden(t.groupName)
      && `${t.categoryName} ${t.brainstormNotes ?? ""}`.toLowerCase().includes(editorQuery)))
      .sort((a: any, b: any) => (order.get(a.groupName) ?? 0) - (order.get(b.groupName) ?? 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorSearching, editorQuery, detailsGroupItems, detailsRows, detailsGroups, selectedGroup, hideNotRequired, detailsStatusOf]);
  /** Labour templates have no Required flag (labour_task_templates has none), so every category is Required. */
  const labourVisibleTasks = useMemo(() => {
    if (!editorSearching) return labourGroupTasks;
    const order = new Map(labourGroups.map((g, i) => [g, i]));
    return bySortOrder(labourRows.filter((t: any) =>
      t.description && `${t.description} ${t.subHeading ?? ""}`.toLowerCase().includes(editorQuery)))
      .sort((a: any, b: any) => (order.get(a.categoryName) ?? 0) - (order.get(b.categoryName) ?? 0));
  }, [editorSearching, editorQuery, labourGroupTasks, labourRows, labourGroups]);

  const tplVisibleIds = useMemo<string[]>(
    () => activeTab === 'labour'
      ? labourVisibleTasks.map((t: any) => t.id)
      : activeTab === 'enotes'
        ? detailsVisibleItems.map((t: any) => t.id)
        : [],
    [activeTab, labourVisibleTasks, detailsVisibleItems],
  );
  const tplSelectedIds = useMemo(() => tplVisibleIds.filter(id => tplSel.has(id)), [tplVisibleIds, tplSel]);
  const tplSelectProps = (idx: number) => ({
    checked: tplSel.has(tplVisibleIds[idx]),
    anySelected: tplSelectedIds.length > 0,
    onClick: (e: React.MouseEvent) => {
      e.preventDefault(); // we own the checked state, not Radix
      e.stopPropagation();
      const id = tplVisibleIds[idx];
      setTplSel(prev => {
        const next = new Set(prev);
        const from = tplLastIdx.current;
        if (e.shiftKey && from !== null && from !== idx) {
          const [a, b] = from < idx ? [from, idx] : [idx, from];
          for (let i = a; i <= b; i++) next.add(tplVisibleIds[i]);
        } else if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      tplLastIdx.current = idx;
    },
  });
  const toggleTplSelectAll = () => {
    const state = selectAllState(tplSel, tplVisibleIds);
    setTplSel(state === true ? new Set() : new Set(tplVisibleIds));
  };
  const tplSelectAllBox = (
    <span className="flex items-center">
      <Checkbox
        checked={selectAllState(tplSel, tplVisibleIds)}
        onClick={e => { e.preventDefault(); toggleTplSelectAll(); }}
        aria-label="Select all rows in this group"
        title="Select all"
        data-testid="template-select-all"
      />
    </span>
  );

  type TplBulkBody = {
    kind: "labour" | "details";
    action: "update" | "delete" | "duplicate" | "move";
    ids: string[];
    changes?: { numMen?: number; hoursPerMan?: number; subHeading?: string | null };
    target?: string;
    /** Toast text only. */
    label?: string;
  };
  const tplBulkMutation = useMutation({
    mutationFn: ({ kind, action, ids, changes, target }: TplBulkBody) =>
      kind === "labour"
        ? apiRequest("/api/labour-task-templates/bulk-action", "POST", { action, ids, changes, categoryName: target })
        : apiRequest("/api/enote-templates/bulk-action", "POST", { action, ids, groupName: target }),
    onMutate: async (body) => {
      if (body.kind !== "labour" || body.action !== "update" || !body.changes) return undefined;
      await queryClient.cancelQueries({ queryKey: ["/api/labour-task-templates"] });
      const ids = new Set(body.ids);
      return patchLabourCaches(rows => rows.map(t => (ids.has(t.id) ? { ...t, ...body.changes } : t)));
    },
    onSuccess: (res: any, body) => {
      const n = res?.count ?? body.ids.length;
      const what = `${n} ${body.kind === "labour" ? "task" : "row"}${n === 1 ? "" : "s"}`;
      if (body.action === "delete") toast({ title: `Deleted ${what}` });
      else if (body.action === "duplicate") toast({ title: `Duplicated ${what}`, description: "The copies are at the bottom of this group." });
      else if (body.action === "move") toast({ title: `Moved ${what} to ${body.target}` });
      else setTplNote(body.label ?? `Updated ${what}`);
      if (body.action !== "update") clearTplSel();
    },
    onError: (_e, body, ctx) => {
      if (body.kind === "labour") restoreLabourCaches(ctx);
      toast({ title: "Couldn't update the selected rows", description: "Nothing was changed. Try again.", variant: "destructive" });
    },
    onSettled: (_r, _e, body) => {
      if (body.kind === "labour") invalidateLabourCaches();
      else {
        queryClient.invalidateQueries({ queryKey: ["/api/enote-templates"] });
        queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
      }
    },
  });

  const labourSetCounts = useMemo(() => {
    const map = new Map<string, number>();
    (allLabourTemplates as any[]).forEach((t: any) => {
      if (!t.templateSetId) return;
      map.set(t.templateSetId, (map.get(t.templateSetId) ?? 0) + (t.description ? 1 : 0));
    });
    return map;
  }, [allLabourTemplates]);

  const createLabourSetMutation = useMutation({
    mutationFn: (name: string) => apiRequest("/api/labour-template-sets", "POST", { name }),
    onSuccess: (set: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-template-sets"] });
      openTemplateSet("labour", { id: set.id, name: set.name });
    },
    onError: () => toast({ title: "Failed to create template", variant: "destructive" }),
  });

  const deleteLabourSetMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/labour-template-sets/${id}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-template-sets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates"] });
    },
  });

  /** How many groups/categories a saved template holds, for the list. */
  const setRowCounts = useMemo(() => {
    const map = new Map<string, number>();
    (enoteTemplates as any[]).forEach((t: any) => {
      if (!t.templateSetId) return;
      map.set(t.templateSetId, (map.get(t.templateSetId) ?? 0) + (t.categoryName ? 1 : 0));
    });
    return map;
  }, [enoteTemplates]);

  const groupEnoteItems = useMemo(() =>
    enoteTemplates.filter((t: any) => t.groupName === selectedGroup),
    [enoteTemplates, selectedGroup]
  );

  // Fetch cost codes for import matching
  const { data: costCodes = [] } = useQuery<CostCode[]>({
    queryKey: ["/api/cost-codes"],
  });

  // Normalize string for matching: lowercase, collapse whitespace, normalize dashes
  const normalizeForMatch = (str: string): string => {
    return str
      .toLowerCase()
      .trim()
      .replace(/[\u2013\u2014]/g, '-') // Replace en-dash and em-dash with hyphen
      .replace(/\s+/g, ' ') // Collapse multiple spaces
      .replace(/\s*-\s*/g, '-'); // Remove spaces around hyphens
  };

  // Create a map for cost code matching (case-insensitive by code)
  const costCodeMatchMap = useMemo(() => {
    const map = new Map<string, CostCode>();
    costCodes.forEach((cc) => {
      const normalizedCode = normalizeForMatch(cc.code);
      const normalizedTitle = normalizeForMatch(cc.title);
      
      // Index by normalized code
      map.set(normalizedCode, cc);
      // Also index by "code - title" format
      map.set(`${normalizedCode}-${normalizedTitle}`, cc);
      // Also just by title for flexible matching
      map.set(normalizedTitle, cc);
      // Index with space separator too
      map.set(`${normalizedCode} - ${normalizedTitle}`, cc);
    });
    return map;
  }, [costCodes]);

  const matchCostCode = (costCodeStr: string | undefined): { id?: string; display?: string } => {
    if (!costCodeStr) return {};
    const normalized = normalizeForMatch(costCodeStr);
    
    // Direct match
    let matched = costCodeMatchMap.get(normalized);
    
    // If no match, try extracting just the code portion (before first space or dash-title)
    if (!matched) {
      const codeOnlyMatch = normalized.match(/^[\d\w.-]+/);
      if (codeOnlyMatch) {
        matched = costCodeMatchMap.get(normalizeForMatch(codeOnlyMatch[0]));
      }
    }
    
    if (matched) {
      return { 
        id: matched.id, 
        display: `${matched.code} - ${matched.title}` 
      };
    }
    // Return just the display with no ID if no match found
    return { display: costCodeStr.trim() };
  };

  const {
    createMutation,
    updateMutation,
    deleteMutation,
    duplicateMutation,
    confirmDelete,
    setConfirmDelete,
  } = useTemplateCrud<EstimateTemplate>({
    apiBase: "/api/estimate-templates",
    toasts: { created: "Your new estimate template has been created." },
    duplicatePayload: (template) => {
      const { id, createdAt, updatedAt, isArchived, ...rest } = template;
      return {
        ...rest,
        name: `${template.name} (Copy)`,
        createdBy: user?.id,
        createdByName: user?.firstName && user?.lastName
          ? `${user.firstName} ${user.lastName}`
          : user?.email,
      };
    },
    onCreateSuccess: (template) => {
      setIsAddingTemplate(false);
      setFormData({ name: "", description: "", category: "" });
      navigate(`/estimate-templates/${template.id}`);
    },
    onUpdateSuccess: () => {
      setEditingTemplate(null);
      setFormData({ name: "", description: "", category: "" });
    },
  });

  /** POST-body enrichment shared by manual create and the XLSX import. */
  const buildCreatePayload = (data: { name: string; description?: string; category?: string; templateData?: TemplateItem[] }) => ({
    ...data,
    templateData: data.templateData || [],
    createdBy: user?.id,
    createdByName: user?.firstName && user?.lastName
      ? `${user.firstName} ${user.lastName}`
      : user?.email,
  });

  const autoDetectColumns = (headers: string[]) => {
    const mapping: ColumnMapping = {
      groupName: "",
      name: "",
      description: "",
      costCode: "",
      unit: "",
      quantity: "",
      unitPrice: "",
      markup: "",
    };

    headers.forEach((header) => {
      if (!header || typeof header !== 'string') return;
      const normalized = header.toLowerCase().trim();
      
      if (normalized.includes('group') || normalized.includes('category') || normalized.includes('stage')) {
        mapping.groupName = header;
      } else if (normalized.includes('item') || normalized.includes('name') || normalized.includes('task')) {
        mapping.name = header;
      } else if (normalized.includes('description') || normalized.includes('desc')) {
        mapping.description = header;
      } else if (normalized.includes('cost') && normalized.includes('code')) {
        mapping.costCode = header;
      } else if (normalized === 'unit' || normalized.includes('uom')) {
        mapping.unit = header;
      } else if (normalized.includes('qty') || normalized.includes('quantity')) {
        mapping.quantity = header;
      } else if (normalized.includes('rate') || normalized.includes('price') || normalized.includes('unit cost')) {
        mapping.unitPrice = header;
      } else if (normalized.includes('markup') || normalized.includes('margin')) {
        mapping.markup = header;
      }
    });

    return mapping;
  };

  const handleFileSelect = (file: File) => {
    if (!file.name.endsWith(".xlsx") && !file.name.endsWith(".xls") && !file.name.endsWith(".csv")) {
      toast({
        title: "Invalid file type",
        description: "Please upload an Excel file (.xlsx, .xls) or CSV file.",
        variant: "destructive",
      });
      return;
    }
    setSelectedFile(file);
    setImportError(null);
    
    const baseName = file.name.replace(/\.(xlsx|xls|csv)$/i, "");
    setTemplateName(baseName);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws, { header: 1 });

        const rawHeaders = data[0] as any[];
        const rows = data.slice(1) as any[][];

        const validHeaders: string[] = [];
        const indices = new Map<string, number>();
        
        rawHeaders.forEach((h: any, index: number) => {
          const normalized = h ? String(h).trim() : '';
          if (normalized.length > 0) {
            validHeaders.push(normalized);
            indices.set(normalized, index);
          }
        });

        if (validHeaders.length === 0) {
          setImportError("No valid headers found in file.");
          return;
        }

        setHeaders(validHeaders);
        setHeaderIndices(indices);
        setRawData(rows);

        const detectedMapping = autoDetectColumns(validHeaders);
        setColumnMapping(detectedMapping);

        updatePreview(rows, detectedMapping, indices);
      } catch (err) {
        setImportError("Failed to parse file. Please ensure it's a valid Excel or CSV file.");
      }
    };
    reader.readAsBinaryString(file);
  };

  const updatePreview = (rows: any[][], mapping: ColumnMapping, indices: Map<string, number>) => {
    const mapped = rows
      .filter(row => row.some(cell => cell))
      .map((row, idx) => {
        const getColumnValue = (fieldName: keyof ColumnMapping) => {
          const headerName = mapping[fieldName];
          if (!headerName) return "";
          const columnIndex = indices.get(headerName);
          return columnIndex !== undefined ? (row[columnIndex] || "") : "";
        };

        return {
          groupName: getColumnValue('groupName'),
          name: getColumnValue('name'),
          description: getColumnValue('description'),
          costCode: getColumnValue('costCode'),
          unit: getColumnValue('unit'),
          quantity: getColumnValue('quantity'),
          unitPrice: getColumnValue('unitPrice'),
          markup: getColumnValue('markup'),
          sortOrder: idx,
        };
      });

    setPreviewData(mapped);
  };

  const handleColumnMappingChange = (field: keyof ColumnMapping, value: string) => {
    const newMapping = { ...columnMapping, [field]: value === "__none__" ? "" : value };
    setColumnMapping(newMapping);
    updatePreview(rawData, newMapping, headerIndices);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFileSelect(file);
  };

  const formatCurrency = (cents: number | undefined) => {
    if (!cents) return "$0.00";
    return `$${(cents / 100).toFixed(2)}`;
  };

  const handleImport = () => {
    if (!templateName.trim()) {
      setImportError("Please enter a template name.");
      return;
    }
    if (previewData.length === 0) {
      setImportError("No data to import.");
      return;
    }
    if (!columnMapping.name) {
      setImportError("Please map the Item Name column.");
      return;
    }

    const templateItems: TemplateItem[] = previewData
      .filter(row => row.name)
      .map((row, idx) => {
        // Match cost code to company cost codes
        const costCodeMatch = matchCostCode(row.costCode ? String(row.costCode) : undefined);
        
        return {
          id: crypto.randomUUID(), // CRITICAL: Generate unique ID for each item
          groupName: row.groupName ? String(row.groupName).trim() : undefined,
          name: String(row.name).trim(),
          description: row.description ? String(row.description).trim() : undefined,
          costCodeId: costCodeMatch.id,
          costCodeTitle: costCodeMatch.display,
          unit: row.unit ? String(row.unit).trim() : undefined,
          // Keep the quantity the sheet had. `row.quantity ? … : undefined`
          // treated a 0 as missing, and `|| 1` turned anything unparseable into
          // 1 — so zero-quantity placeholder lines were stored with no quantity
          // at all, then applied as 1. A 0 stays 0; only a blank or non-numeric
          // cell is left unset.
          quantity: (() => {
            if (row.quantity == null || String(row.quantity).trim() === "") return undefined;
            const n = parseFloat(String(row.quantity));
            return Number.isFinite(n) ? n : undefined;
          })(),
          unitPrice: row.unitPrice ? (() => {
            let price = parseFloat(String(row.unitPrice)) || 0;
            if (unitPriceIncludesGst) {
              price = price / 1.1;
            }
            return Math.round(price * 100);
          })() : undefined,
          markup: row.markup ? parseFloat(String(row.markup)) || 0 : undefined,
          sortOrder: idx,
          isGroup: false,
        };
      });

    createMutation.mutate(buildCreatePayload({
      name: templateName.trim(),
      description: `Imported from ${selectedFile?.name}`,
      category: templateCategory || undefined,
      templateData: templateItems,
    }), {
      onSuccess: () => {
        setIsImportDialogOpen(false);
        setSelectedFile(null);
        setPreviewData([]);
        setHeaders([]);
        setTemplateName("");
        setTemplateCategory("");
        setColumnMapping({
          groupName: "",
          name: "",
          description: "",
          costCode: "",
          unit: "",
          quantity: "",
          unitPrice: "",
          markup: "",
        });
      },
    });
  };

  const handleOpenAdd = () => {
    setFormData({ name: "", description: "", category: "" });
    setIsAddingTemplate(true);
  };

  const handleOpenEdit = (template: EstimateTemplate) => {
    setFormData({
      name: template.name,
      description: template.description || "",
      category: template.category || "",
    });
    setEditingTemplate(template);
  };

  const handleSave = () => {
    if (!formData.name.trim()) {
      toast({
        title: "Validation error",
        description: "Template name is required.",
        variant: "destructive",
      });
      return;
    }

    if (editingTemplate) {
      updateMutation.mutate({
        id: editingTemplate.id,
        data: {
          name: formData.name.trim(),
          description: formData.description.trim() || undefined,
          category: formData.category || undefined,
        },
      });
    } else {
      createMutation.mutate(buildCreatePayload({
        name: formData.name.trim(),
        description: formData.description.trim() || undefined,
        category: formData.category || undefined,
      }));
    }
  };

  const filteredTemplates = templates
    .filter(template =>
      template.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      template.description?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      template.category?.toLowerCase().includes(searchTerm.toLowerCase())
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  const getItemCount = (template: EstimateTemplate) => {
    const data = template.templateData as TemplateItem[] | null;
    return data?.length || 0;
  };

  type LabourTemplateRow = { id: string | null; name: string; createdAt: string | null; count: number };

  const labourTemplateRows = useMemo<LabourTemplateRow[]>(() => {
    const unsavedCount = (allLabourTemplates as any[]).filter((t: any) => !t.templateSetId && t.description).length;
    const saved = (labourTemplateSets as any[]).map((set: any) => ({
      id: set.id as string,
      name: set.name as string,
      createdAt: set.createdAt as string,
      count: labourSetCounts.get(set.id) ?? 0,
    }));
    // Same rule as Details: only offer the unnamed list while it holds something.
    return unsavedCount > 0
      ? [{ id: null, name: "Unsaved list", createdAt: null, count: unsavedCount }, ...saved]
      : saved;
  }, [labourTemplateSets, allLabourTemplates, labourSetCounts]);

  const labourTemplateColumns = useMemo<ColumnDef<LabourTemplateRow, unknown>[]>(() => [
    {
      id: "name",
      header: "Name",
      accessorFn: (t) => t.name,
      cell: ({ row }) => (
        <span className="text-xs font-semibold" data-testid={`labour-template-${row.original.id ?? 'unsaved'}`}>
          {row.original.name}
        </span>
      ),
      size: 280,
      meta: { defaultWidth: 280, headerLabel: "Name", flex: true } satisfies DataTableColumnMeta,
    },
    {
      id: "count",
      header: "Tasks",
      accessorFn: (t) => t.count,
      cell: ({ row }) => <span className="text-xs tabular-nums">{row.original.count}</span>,
      size: 90,
      meta: { defaultWidth: 90, headerLabel: "Tasks", align: "right" } satisfies DataTableColumnMeta,
    },
    {
      id: "created",
      header: "Created",
      accessorFn: (t) => t.createdAt ?? "",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {row.original.createdAt ? format(new Date(row.original.createdAt), "d MMM yyyy") : "—"}
        </span>
      ),
      size: 120,
      meta: { defaultWidth: 120, headerLabel: "Created" } satisfies DataTableColumnMeta,
    },
  ], []);

  type DetailsTemplateRow = { id: string | null; name: string; createdAt: string | null; count: number; isDefault?: boolean };

  const detailsTemplateRows = useMemo<DetailsTemplateRow[]>(() => {
    const unsavedCount = (enoteTemplates as any[]).filter((t: any) => !t.templateSetId && t.categoryName).length;
    const saved = enoteTemplateSets.map((set: any) => ({
      id: set.id as string,
      name: set.name as string,
      createdAt: set.createdAt as string,
      count: setRowCounts.get(set.id) ?? 0,
      isDefault: !!set.isDefault,
    }));
    // The unsaved list is only worth showing while it still holds something —
    // otherwise it is a permanent empty row at the top of every company's list.
    return unsavedCount > 0
      ? [{ id: null, name: "Unsaved list", createdAt: null, count: unsavedCount }, ...saved]
      : saved;
  }, [enoteTemplateSets, enoteTemplates, setRowCounts]);

  const detailsTemplateColumns = useMemo<ColumnDef<DetailsTemplateRow, unknown>[]>(() => [
    {
      id: "name",
      header: "Name",
      accessorFn: (t) => t.name,
      cell: ({ row }) => (
        <span className="flex items-center gap-1.5 text-xs font-semibold" data-testid={`details-template-${row.original.id ?? 'unsaved'}`}>
          {row.original.name}
          {row.original.isDefault && (
            <span className="rounded bg-[#F2EEF7] px-1.5 py-0.5 text-[10px] font-medium text-[#87749A]" data-testid={`details-template-default-${row.original.id}`}>Default</span>
          )}
        </span>
      ),
      size: 280,
      meta: { defaultWidth: 280, headerLabel: "Name", flex: true } satisfies DataTableColumnMeta,
    },
    {
      id: "count",
      header: "Categories",
      accessorFn: (t) => t.count,
      cell: ({ row }) => <span className="text-xs tabular-nums">{row.original.count}</span>,
      size: 100,
      meta: { defaultWidth: 100, headerLabel: "Categories", align: "right" } satisfies DataTableColumnMeta,
    },
    {
      id: "created",
      header: "Created",
      accessorFn: (t) => t.createdAt ?? "",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {row.original.createdAt ? format(new Date(row.original.createdAt), "d MMM yyyy") : "—"}
        </span>
      ),
      size: 120,
      meta: { defaultWidth: 120, headerLabel: "Created" } satisfies DataTableColumnMeta,
    },
  ], []);

  const templateColumns = useMemo<ColumnDef<EstimateTemplate, unknown>[]>(() => [
    {
      id: "name",
      header: "Name",
      accessorFn: (t) => t.name || "",
      cell: ({ row }) => (
        <span className="text-xs font-semibold" data-testid={`cell-name-${row.original.id}`}>
          {row.original.name}
        </span>
      ),
      size: 240,
      meta: { defaultWidth: 240, headerLabel: "Name", flex: true } satisfies DataTableColumnMeta,
    },
    {
      id: "description",
      header: "Description",
      accessorFn: (t) => t.description || "",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground line-clamp-1" data-testid={`cell-desc-${row.original.id}`}>
          {row.original.description || "—"}
        </span>
      ),
      size: 320,
      meta: { defaultWidth: 320, headerLabel: "Description" } satisfies DataTableColumnMeta,
    },
    {
      id: "category",
      header: "Category",
      accessorFn: (t) => t.category || "",
      cell: ({ row }) => row.original.category ? (
        <Badge
          variant="secondary"
          className={`h-4 px-1.5 text-data ${getCategoryColor(row.original.category)}`}
          data-testid={`cell-category-${row.original.id}`}
        >
          {row.original.category}
        </Badge>
      ) : <span className="text-xs text-muted-foreground">—</span>,
      size: 120,
      meta: { defaultWidth: 120, headerLabel: "Category" } satisfies DataTableColumnMeta,
    },
    {
      id: "items",
      header: "Items",
      accessorFn: (t) => getItemCount(t),
      cell: ({ row }) => (
        <span className="text-xs tabular-nums" data-testid={`cell-items-${row.original.id}`}>
          {getItemCount(row.original)}
        </span>
      ),
      size: 80,
      meta: { defaultWidth: 80, align: "right", headerLabel: "Items" } satisfies DataTableColumnMeta,
    },
    {
      id: "updated",
      header: "Updated",
      accessorFn: (t) => new Date(t.updatedAt).getTime(),
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground" data-testid={`cell-updated-${row.original.id}`}>
          {format(new Date(row.original.updatedAt), "MMM d, yyyy")}
        </span>
      ),
      size: 120,
      meta: { defaultWidth: 120, headerLabel: "Updated" } satisfies DataTableColumnMeta,
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], []);

  // ---- MoradaDataTable: one state per list ---------------------------------
  const isMobile = useIsMobile();
  const pill = "inline-flex items-center gap-1 h-6 px-2 rounded-md border border-border bg-card text-xs text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]";

  const itemsColumns = useMemo(() => {
    const cols = fromColumnDefs(templateColumns);
    const cat = cols.find((c) => c.id === "category");
    if (cat) cat.groupedBy = "category";
    return cols;
  }, [templateColumns]);
  const itemsGroups = useMemo<MoradaGroupOption<EstimateTemplate>[]>(() => [
    { id: "category", label: "Category", icon: Tag, key: (t) => t.category || "__none__", groupLabel: (k) => (k === "__none__" ? "No category" : k) },
  ], []);
  const itemsSorts = useMemo<MoradaSortOption<EstimateTemplate>[]>(() => [
    { id: "name", label: "Name A–Z", compare: (a, b) => a.name.localeCompare(b.name), columnId: "name" },
    { id: "updated", label: "Recently updated", compare: (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(), descending: true },
  ], []);
  const itemsState = useMoradaTableState({
    storageKey: "estimate-templates",
    viewKey: "all",
    columns: itemsColumns,
    defaultGroupBy: "none",
    defaultSortBy: "name",
    legacyScope: "estimate-templates",
    legacyConfigKey: "estimate-templates-column-config-v1",
  });

  // Labour + Details libraries: the "Unsaved list" row (id null) stays on top.
  type SetRow = { id: string | null; name: string; createdAt: string | null; count: number };
  const setSorts = useMemo<MoradaSortOption<SetRow>[]>(() => [
    { id: "name", label: "Name A–Z", compare: (a, b) => (a.id === null ? -1 : b.id === null ? 1 : a.name.localeCompare(b.name)), columnId: "name" },
    {
      id: "created",
      label: "Newest first",
      compare: (a, b) => (a.id === null ? -1 : b.id === null ? 1 : (b.createdAt ? new Date(b.createdAt).getTime() : 0) - (a.createdAt ? new Date(a.createdAt).getTime() : 0)),
      descending: true,
    },
  ], []);
  const noGroups = useMemo<MoradaGroupOption<SetRow>[]>(() => [], []);
  const labourColumns = useMemo(() => fromColumnDefs(labourTemplateColumns), [labourTemplateColumns]);
  const labourState = useMoradaTableState({
    storageKey: "labour-templates",
    viewKey: "all",
    columns: labourColumns,
    defaultGroupBy: "none",
    defaultSortBy: "name",
    legacyScope: "labour-templates",
  });
  const detailsColumns = useMemo(() => fromColumnDefs(detailsTemplateColumns), [detailsTemplateColumns]);
  const detailsState = useMoradaTableState({
    storageKey: "details-templates",
    viewKey: "all",
    columns: detailsColumns,
    defaultGroupBy: "none",
    defaultSortBy: "name",
    legacyScope: "details-templates",
  });
  const newLabourTemplate = () => {
    const name = window.prompt("Name this Labour template");
    if (name?.trim()) createLabourSetMutation.mutate(name.trim());
  };
  const newDetailsTemplate = () => {
    const name = window.prompt("Name this Details template");
    if (name?.trim()) createSetMutation.mutate(name.trim());
  };

  // ── r9 template editor (Figma frame 5) ─────────────────────────────────────
  /**
   * Editing a template is a page of its own as far as the breadcrumb goes:
   * Templates › Estimate templates › <name>. The open set rides in the URL
   * (?set=) so the middle crumb — and the browser's Back — return to the list.
   */
  const urlSearch = useSearch();
  const hasSetParam = new URLSearchParams(urlSearch).has("set");
  const listHref = (tab: typeof activeTab) => `/estimate-templates?tab=${tab === "enotes" ? "details" : tab}`;
  const resetEditor = () => {
    setSelectedGroup("");
    setEditorSearch("");
    setNotRequiredOpen(false);
    setRenamingLabourGroup(null);
    setRenamingDetailsGroup(null);
  };
  const openTemplateSet = (kind: "labour" | "enotes", set: { id: string | null; name: string }) => {
    if (kind === "labour") setOpenLabourSet(set); else setOpenDetailsSet(set);
    resetEditor();
    navigate(`${listHref(kind)}&set=${encodeURIComponent(set.id ?? "unsaved")}`);
  };
  const closeTemplateSet = () => {
    setOpenLabourSet(null);
    setOpenDetailsSet(null);
    resetEditor();
    if (hasSetParam) navigate(listHref(activeTab));
  };
  useEffect(() => {
    // The crumb (or Back) took ?set= off the URL: show the list again.
    if (!hasSetParam && (openLabourSet || openDetailsSet)) {
      setOpenLabourSet(null);
      setOpenDetailsSet(null);
      resetEditor();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSetParam]);
  // A refresh or a shared link lands with ?set=<id> and nothing open: open it
  // once the sets have loaded. An id that isn't there falls back to the list.
  const setParam = new URLSearchParams(urlSearch).get("set");
  useEffect(() => {
    if (!setParam || setParam === "unsaved") return;
    if (activeTab === "labour" && !openLabourSet) {
      const s = (labourTemplateSets as any[]).find(x => x.id === setParam);
      if (s) setOpenLabourSet({ id: s.id, name: s.name });
    } else if (activeTab === "enotes" && !openDetailsSet) {
      const s = (enoteTemplateSets as any[]).find(x => x.id === setParam);
      if (s) setOpenDetailsSet({ id: s.id, name: s.name });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setParam, activeTab, labourTemplateSets, enoteTemplateSets]);
  const openEditorSet = activeTab === "labour" ? openLabourSet : activeTab === "enotes" ? openDetailsSet : null;

  /**
   * No client-side gate existed on this page; the server's requireTemplateManage
   * (estimates.templates.manage, edit) is what decides. Use the same check so
   * the editor doesn't offer edits the server will refuse.
   */
  const canEdit = usePermission("estimates.templates.manage", "edit");

  const selectEditorGroup = (g: string) => { setEditorSearch(""); setSelectedGroup(g); };
  const toggleHideNotRequired = () => {
    setHideNotRequired(h => {
      const next = !h;
      if (next && activeTab === "enotes" && detailsStatusOf.get(selectedGroup) === "not_required") setSelectedGroup("");
      return next;
    });
  };
  const addLabourCategory = () => {
    const name = newGroupName.trim();
    if (!name) return;
    if (!labourGroups.includes(name)) addLabourTemplateMutation.mutate({ description: "", categoryName: name });
    selectEditorGroup(name);
    setNewGroupName("");
  };
  const addDetailsCategory = () => {
    const name = newGroupName.trim();
    if (!name) return;
    // The placeholder row holds the empty group open (isRequired: false, so
    // a new category sits under Not required until an item is marked).
    if (!detailsGroups.includes(name)) {
      addEnoteTemplateMutation.mutate({ groupName: name, categoryName: "" });
      setNotRequiredOpen(true);
    }
    selectEditorGroup(name);
    setNewGroupName("");
  };

  /** Hides the rail's Not required section while "Hide not required" is on. */
  const HIDE_NOT_REQUIRED = "[&_[data-testid$='-not-required-toggle']]:hidden";

  const templateTitleBar = (prefix: string, set: { id: string | null; name: string }, createdAt: string | null | undefined, categories: number, items: number, onBack: () => void, loading = false) => (
    <div className="flex flex-shrink-0 items-start gap-2 border-b border-[#EFECE7] bg-card px-3 py-2.5 dark:border-[#36332F]" data-testid={`${prefix}-title-bar`}>
      <Button variant="ghost" size="icon" className="mt-px h-6 w-6 flex-shrink-0" onClick={onBack} aria-label="Back to the templates" data-testid={prefix === "labour-template" ? "button-labour-back" : "button-details-back"}>
        <ArrowLeft className="h-3.5 w-3.5" />
      </Button>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-[15px] font-semibold text-[#2C2825] dark:text-foreground" data-testid={`${prefix}-name`}>{set.name}</h1>
          <TemplateBadge className="flex-shrink-0" />
          {!set.id && <Badge variant="outline" className="flex-shrink-0 text-[10px]">Unsaved list</Badge>}
        </div>
        {loading ? (
          <span className="mt-1.5 block h-3 w-40 animate-pulse rounded bg-muted" aria-label="Loading" data-testid={`${prefix}-meta-loading`} />
        ) : (
        <p className="mt-0.5 truncate text-[12px] text-[#898680]" data-testid={`${prefix}-meta`}>
          {templateMetaLine({
            kind: "Estimate template",
            counts: [[categories, "category", "categories"], [items, "item"]],
            createdAt: createdAt ?? null,
          })}
        </p>
        )}
      </div>
    </div>
  );

  const railMenu = (group: string, testIdBase: string, onRename: () => void, onDelete: () => void) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          className="flex h-6 w-6 items-center justify-center rounded text-[#898680] hover:bg-[#E9E5DF] dark:hover:bg-[#36332F]"
          aria-label={`Options for ${group}`}
          data-testid={`button-${testIdBase}-menu-${group}`}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onRename} data-testid={`menu-rename-${testIdBase}-${group}`}>
          <Edit3 className="mr-2 h-4 w-4" /> Rename category
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onDelete} className="text-destructive" data-testid={`menu-delete-${testIdBase}-${group}`}>
          <Trash2 className="mr-2 h-4 w-4" /> Delete category
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const railRenameBox = (group: string, testId: string, onCommit: (next: string) => void, onDone: () => void) => (
    <div className="px-1 py-0.5" onPointerDown={e => e.stopPropagation()}>
      <EditCell initial={group} onCommit={onCommit} onDone={onDone} className="h-7 text-xs" testId={testId} />
    </div>
  );

  const newCategoryFooter = (onAdd: () => void, testId: string) => (
    <div className="flex flex-shrink-0 gap-1 border-t border-[#EFECE7] p-2 dark:border-[#36332F]">
      <Input
        value={newGroupName}
        onChange={e => setNewGroupName(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") onAdd(); }}
        placeholder="New category…"
        className="h-7 border-0 bg-transparent text-xs shadow-none focus-visible:ring-0"
        data-testid={testId}
      />
      <Button size="icon" variant="ghost" className="h-7 w-7 flex-shrink-0" onClick={onAdd} disabled={!newGroupName.trim()} aria-label="Add category">
        <Plus className="h-3 w-3" />
      </Button>
    </div>
  );

  const railLoading = (
    <div className="space-y-1.5 px-2 py-2" data-testid="groups-loading">
      {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-6 animate-pulse rounded bg-muted" />)}
    </div>
  );

  const railEmpty = (
    <div className="space-y-1.5 px-2 py-2" data-testid="groups-empty-state">
      <p className="text-xs font-medium text-foreground">No categories yet</p>
      {canEdit && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Type a name in <span className="font-medium text-foreground">New category…</span> at the
          bottom of this panel and press <kbd className="rounded border border-border bg-muted px-1 py-0.5 text-[10px] font-medium">Enter</kbd>.
        </p>
      )}
    </div>
  );

  const labourHoursOf = (g: string) => labourHours(labourRows.filter((t: any) => t.categoryName === g));
  const labourCountOf = (g: string) => labourRows.filter((t: any) => t.categoryName === g && t.description).length;
  const labourRailRow = (group: string) => {
    if (renamingLabourGroup === group) {
      return (
        <SortableGroupRow key={group} id={group}>
          {railRenameBox(group, `input-rename-labour-group-${group}`, raw => {
            const next = raw.trim();
            if (!next || next === group) return;
            renameLabourGroupMutation.mutate({ from: group, to: next });
            if (selectedGroup === group) setSelectedGroup(next);
          }, () => setRenamingLabourGroup(null))}
        </SortableGroupRow>
      );
    }
    const hrs = labourHoursOf(group);
    return (
      <SortableGroupRow key={group} id={group}>
        <CategoryRailRow
          name={group}
          status="open"
          right={hrs > 0 ? `${formatHours(hrs)} h` : String(labourCountOf(group))}
          selected={!editorSearching && selectedGroup === group}
          onSelect={() => selectEditorGroup(group)}
          testId={`labour-group-${group}`}
          menu={canEdit ? railMenu(group, "labour-group",
            () => setRenamingLabourGroup(group),
            () => setLabourGroupToDelete(group)) : undefined}
        />
      </SortableGroupRow>
    );
  };

  const detailsCountOf = (g: string) => detailsRows.filter((t: any) => t.groupName === g && t.categoryName).length;
  const detailsRailRow = (group: string) => {
    if (renamingDetailsGroup === group) {
      return (
        <SortableGroupRow key={group} id={group}>
          {railRenameBox(group, `input-rename-details-group-${group}`, raw => {
            const next = raw.trim();
            if (!next || next === group) return;
            renameDetailsGroupMutation.mutate({ from: group, to: next });
            if (selectedGroup === group) setSelectedGroup(next);
          }, () => setRenamingDetailsGroup(null))}
        </SortableGroupRow>
      );
    }
    return (
      <SortableGroupRow key={group} id={group}>
        <CategoryRailRow
          name={group}
          status={detailsStatusOf.get(group) ?? "not_required"}
          right={String(detailsCountOf(group))}
          selected={!editorSearching && selectedGroup === group}
          onSelect={() => selectEditorGroup(group)}
          testId={`details-group-${group}`}
          menu={canEdit ? railMenu(group, "details-group",
            () => setRenamingDetailsGroup(group),
            () => setDetailsGroupToDelete(group)) : undefined}
        />
      </SortableGroupRow>
    );
  };

  /** The Details Properties panel: the company's own columns (was the "Columns" button). */
  const detailsColumnsPanel = (
    <>
      {templateFieldDefs.length === 0 ? (
        <div className="pb-2 text-[11px] text-muted-foreground">No columns of your own yet.</div>
      ) : (
        <div className="space-y-0.5 pb-2">
          {templateFieldDefs.map((d: any) => (
            <div key={d.id} className="flex items-center gap-2 rounded px-1 py-0.5 hover-elevate">
              <span className="flex-1 truncate text-xs">{d.label}</span>
              {canEdit && (
                <button
                  className="flex-shrink-0 text-muted-foreground/50 hover:text-destructive"
                  onClick={() => removeDetailFieldDef.mutate(d.id)}
                  title="Remove this column"
                  data-testid={`remove-detail-column-${d.id}`}>
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {canEdit && (
        <div className="border-t border-border pt-2">
          <DetailColumnsForm onAdd={(label, type, options) => addDetailFieldDef.mutate({ label, type, options })} />
        </div>
      )}
    </>
  );

  const getCategoryColor = (category: string | null) => {
    switch (category?.toLowerCase()) {
      case "residential": return "bg-status-success-bg text-status-success";
      case "commercial": return "bg-status-info-bg text-status-info";
      case "renovation": return "bg-status-warning-bg text-status-warning";
      default: return "bg-muted text-secondary dark:text-muted";
    }
  };

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-estimate-templates">
      <MoradaPageHeader
        crumbs={openEditorSet
          ? [{ label: "Templates", href: "/templates" }, { label: "Estimate templates", href: listHref(activeTab) }]
          : [{ label: "Templates", href: "/templates" }]}
        title={openEditorSet ? openEditorSet.name : "Estimate templates"}
      />

      {(() => {
        const tabs = (
          <MoradaViewTabs
            tabs={[
              { id: "items", label: "Estimate items", count: templates.length },
              { id: "labour", label: "Labour hours", count: labourTemplateRows.length },
              { id: "enotes", label: "Details", count: detailsTemplateRows.length },
            ]}
            active={activeTab}
            onChange={(id) => setActiveTab(id as typeof activeTab)}
          />
        );
        const editing = (activeTab === "labour" && openLabourSet) || (activeTab === "enotes" && openDetailsSet);
        if (editing) {
          // r9: a template editor keeps Search and the ⋮ (Properties lives
          // there); the estimate's save / review / client chrome stays off.
          const prefix = activeTab === "labour" ? "labour-template" : "details-template";
          return (
            <PageToolbar
              tabs={tabs}
              search={<ToolbarSearchInput value={editorSearch} onChange={setEditorSearch} placeholder="Search items…" testId={`${prefix}-search`} />}
              right={activeTab === "enotes" ? (
                <>
                  {/* The Details Status pill's options live in Field Settings. */}
                  <button type="button" className="h-6 rounded-md px-2 text-xs text-[#6B6561] hover:bg-[#F2EFEA] dark:text-[#A39E98] dark:hover:bg-[#2A2724]"
                    onClick={() => navigate("/field-settings?category=enote.status")}
                    data-testid="button-details-status-options">
                    Status options
                  </button>
                  <Popover open={detailsColumnsOpen} onOpenChange={setDetailsColumnsOpen}>
                    <PopoverAnchor asChild>
                      <span className="flex items-center">
                        <TemplateMoreMenu
                          testIdPrefix="details-template"
                          // Opened after the menu has closed and handed focus back.
                          onProperties={() => setTimeout(() => setDetailsColumnsOpen(true), 0)}
                          hideNotRequired={hideNotRequired}
                          onToggleHideNotRequired={toggleHideNotRequired}
                          onExport={() => downloadTemplateCsv(openEditorSet?.name ?? "Details template",
                            ["Category", "Item", "Default notes", "Starts as Required"],
                            bySortOrder(detailsRows.filter((t: any) => t.categoryName))
                              .sort((a: any, b: any) => detailsGroups.indexOf(a.groupName) - detailsGroups.indexOf(b.groupName))
                              .map((t: any) => [t.groupName, t.categoryName, t.brainstormNotes ?? "", t.isRequired === true ? "Yes" : "No"]))}
                        />
                      </span>
                    </PopoverAnchor>
                    {/* A Popover rather than a menu: it holds a form. */}
                    <PopoverContent align="end" className="w-56 p-2" onOpenAutoFocus={e => e.preventDefault()} onFocusOutside={e => e.preventDefault()} data-testid="details-template-properties">
                      <div className="pb-1.5 text-[11px] font-medium uppercase tracking-wide text-[#898680]">Columns</div>
                      {detailsColumnsPanel}
                    </PopoverContent>
                  </Popover>
                </>
              ) : (
                <TemplateMoreMenu
                  testIdPrefix="labour-template"
                  hideNotRequired={hideNotRequired}
                  onToggleHideNotRequired={toggleHideNotRequired}
                  onExport={() => downloadTemplateCsv(openEditorSet?.name ?? "Labour template",
                    ["Category", "Sub-heading", "Task", "No. men", "Hours per man", "Total hours"],
                    bySortOrder(labourRows.filter((t: any) => t.description))
                      .sort((a: any, b: any) => labourGroups.indexOf(a.categoryName) - labourGroups.indexOf(b.categoryName))
                      .map((t: any) => [t.categoryName, t.subHeading ?? "", t.description, t.numMen ?? 0, t.hoursPerMan ?? 0, (Number(t.numMen) || 0) * (Number(t.hoursPerMan) || 0)]))}
                />
              )}
              testId="toolbar-templates"
            />
          );
        }
        const bar = { left: tabs, testIdPrefix: "templates" };
        if (activeTab === "labour") {
          return (
            <MoradaTableToolbar
              {...bar}
              state={labourState}
              columns={labourColumns}
              groups={noGroups}
              sorts={setSorts}
              actions={
                <ToolbarPrimaryButton icon={Plus} onClick={newLabourTemplate} data-testid="button-new-labour-template">
                  New template
                </ToolbarPrimaryButton>
              }
            />
          );
        }
        if (activeTab === "enotes") {
          return (
            <MoradaTableToolbar
              {...bar}
              state={detailsState}
              columns={detailsColumns}
              groups={noGroups}
              sorts={setSorts}
              actions={
                <ToolbarPrimaryButton icon={Plus} onClick={newDetailsTemplate} data-testid="button-new-details-template">
                  New template
                </ToolbarPrimaryButton>
              }
            />
          );
        }
        return (
          <MoradaTableToolbar
            {...bar}
            state={itemsState}
            columns={itemsColumns}
            groups={itemsGroups}
            sorts={itemsSorts}
            search={searchTerm}
            onSearch={setSearchTerm}
            searchPlaceholder="Search templates"
            actions={
              <>
                <ToolbarButton icon={Upload} label="Import" onClick={() => setIsImportDialogOpen(true)} data-testid="button-import-templates" />
                <ToolbarPrimaryButton icon={Plus} onClick={handleOpenAdd} data-testid="button-add-template">
                  New template
                </ToolbarPrimaryButton>
              </>
            }
          />
        );
      })()}

      {/* Labour Hours Tab — the library. Open one to edit it. */}
      {activeTab === 'labour' && !openLabourSet && (
        <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24 flex flex-col" : "flex-1 min-h-0 flex flex-col"}>
          {labourTemplateRows.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6">
              <Clock className="h-8 w-8 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">No Labour templates yet</p>
                <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                  Make one with <span className="font-medium text-foreground">New template</span> and build up its
                  categories and tasks.
                </p>
              </div>
            </div>
          ) : (
            <MoradaDataTable
              rows={labourTemplateRows}
              rowKey={(t) => t.id ?? "__unsaved"}
              columns={labourColumns}
              state={labourState}
              groups={noGroups}
              sorts={setSorts}
              testId="labour-templates-table"
              rowMenu={(t) => t.id ? (
                <DropdownMenuItem
                  onClick={() => deleteLabourSetMutation.mutate(t.id!)}
                  className="text-destructive"
                  data-testid={`delete-labour-template-${t.id}`}
                >
                  <Trash2 className="h-4 w-4 mr-2" />Delete
                </DropdownMenuItem>
              ) : null}
              onRowClick={(t) => openTemplateSet("labour", { id: t.id, name: t.name })}
              onAdd={newLabourTemplate}
              addLabel="New template"
              mobileCard={{ title: (t) => t.name, meta: (t) => <span>{t.count} {t.count === 1 ? "task" : "tasks"}</span> }}
            />
          )}
        </div>
      )}
      {/* Labour Hours Tab — the template editor (r9: shared rail, header, add line) */}
      {activeTab === 'labour' && openLabourSet && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden" data-testid="labour-template-editor">
          {templateTitleBar(
            "labour-template",
            openLabourSet,
            labourTemplateSets.find((s: any) => s.id === openLabourSet.id)?.createdAt,
            labourGroups.length,
            labourRows.filter((t: any) => t.description).length,
            closeTemplateSet,
            labourRowsLoading,
          )}
          <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Drag to reorder — the order is shared by the whole company. */}
          <DndContext sensors={groupDragSensors} collisionDetection={closestCenter} onDragEnd={handleGroupDragEnd}>
            <CategoryRail
              requiredCount={labourGroups.length}
              emptyRequired={labourRowsLoading ? railLoading : railEmpty}
              notRequiredCount={0}
              notRequiredOpen={notRequiredOpen && !hideNotRequired}
              onToggleNotRequired={() => setNotRequiredOpen(o => !o)}
              notRequiredNote="A labour template has no Not required categories: each one is set up on the job."
              notRequiredChildren={null}
              footer={canEdit ? newCategoryFooter(addLabourCategory, "labour-template-new-category") : undefined}
              testIdPrefix="labour-template"
              loading={labourRowsLoading}
              className={hideNotRequired ? HIDE_NOT_REQUIRED : undefined}
            >
              <SortableContext items={labourGroups} strategy={verticalListSortingStrategy}>
                {labourGroups.map(labourRailRow)}
              </SortableContext>
            </CategoryRail>
          </DndContext>

          {/* RIGHT: the selected category's tasks (or the search results) */}
          <section ref={labourPasteRef} className="flex min-w-0 flex-1 flex-col overflow-hidden" data-testid="labour-template-sheet">
            {labourRowsLoading ? (
              <TableSkeleton rows={8} testId="labour-template-sheet-skeleton" />
            ) : !selectedGroup && !editorSearching ? (
              <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground flex-col gap-2">
                <Clock className="w-8 h-8 text-muted-foreground/40" />
                <p className="text-xs">Select a category to manage its labour hours</p>
              </div>
            ) : (
              <>
                <CategoryHeader
                  testIdPrefix="labour-template"
                  title={editorSearching ? `Search: ${editorSearch.trim()}` : selectedGroup}
                  chip={editorSearching
                    ? `${labourVisibleTasks.length} item${labourVisibleTasks.length === 1 ? "" : "s"}`
                    : `${formatHours(labourHours(labourGroupTasks))} hrs`}
                />
                {/* Column headers */}
                <div className="grid px-4 py-1.5 text-data font-medium text-muted-foreground uppercase tracking-wide bg-muted/30 border-b border-border/50 flex-shrink-0"
                  style={{ gridTemplateColumns: "38px 1fr 90px 70px 80px 32px" }}>
                  {tplSelectAllBox}
                  <span>Description</span>
                  <span>Sub-Heading</span>
                  <span className="text-center">No. Men</span>
                  <span className="text-center">Hrs / Man</span>
                  <span />
                </div>
                <div className="flex-1 overflow-y-auto">
                  {(() => {
                    const items = labourVisibleTasks;
                    if (items.length === 0) return (
                      <div className="flex items-center justify-center h-16 text-xs text-muted-foreground italic">
                        {editorSearching ? "No items match" : canEdit ? "No items yet — add one below" : "No items yet"}
                      </div>
                    );
                    // Group by subHeading to render separator rows
                    const rendered: ReactNode[] = [];
                    let lastSubHeading: string | null | undefined = undefined;
                    items.forEach((t: any, ti: number) => {
                      const sh = t.subHeading || "";
                      if (sh !== lastSubHeading) {
                        lastSubHeading = sh;
                        if (sh) {
                          rendered.push(
                            <div key={`sh-${t.categoryName}-${sh}-${ti}`} className="flex items-center gap-2 px-4 py-1 bg-muted/40 border-b border-border/30">
                              {editingLabourCell?.id === `sh-${sh}` ? (
                                <EditCell initial={sh}
                                  onCommit={v => renameSubHeadingMutation.mutate({ ids: items.filter((i: any) => i.subHeading === sh).map((i: any) => i.id), to: v })}
                                  onDone={() => setEditingLabourCell(null)}
                                  className="h-5 text-xs focus-visible:ring-0 border-primary flex-1" />
                              ) : (
                                <span className={`text-data font-semibold uppercase tracking-wider text-muted-foreground ${canEdit ? "cursor-pointer hover:text-foreground" : ""}`}
                                  onClick={() => { if (canEdit) setEditingLabourCell({ id: `sh-${sh}`, field: 'subHeading' }); }}>
                                  {sh}
                                </span>
                              )}
                            </div>
                          );
                        }
                      }
                      const editing = (field: string) => canEdit && editingLabourCell?.id === t.id && editingLabourCell?.field === field;
                      const startEdit = (field: string) => { if (canEdit) setEditingLabourCell({ id: t.id, field }); };
                      const save = (data: Partial<LabourTemplate>) => updateLabourTemplateMutation.mutate({ id: t.id, data });
                      const done = () => setEditingLabourCell(null);
                      rendered.push(
                        <SortableItemRow key={t.id} id={t.id} select={tplSelectProps(ti)} className="grid items-center border-b border-border/10 group/lrow min-h-[34px] pl-1 pr-4"
                          style={{ gridTemplateColumns: "38px 1fr 90px 70px 80px 32px" }}>
                          {handle => (<>
                          {handle}
                          {/* Description */}
                          <div className="pr-2 py-0.5">
                            {editing('description') ? (
                              <EditCell initial={t.description ?? ""} onCommit={v => save({ description: v })} onDone={done}
                                className="h-6 text-sm focus-visible:ring-0 border-primary" />
                            ) : (
                              <span className="text-sm cursor-pointer hover:text-foreground truncate block" onClick={() => startEdit('description')}>
                                {t.description || <span className="text-muted-foreground italic text-xs">Click to edit…</span>}
                              </span>
                            )}
                          </div>
                          {/* Sub-heading */}
                          <div className="pr-2 py-0.5">
                            {editing('subHeading') ? (
                              <EditCell initial={t.subHeading ?? ""} onCommit={v => save({ subHeading: (v || null) as any })} onDone={done}
                                className="h-6 text-xs focus-visible:ring-0 border-primary" />
                            ) : (
                              <span className="text-xs cursor-pointer text-muted-foreground hover:text-foreground truncate block" onClick={() => startEdit('subHeading')}>
                                {t.subHeading || <span className="italic text-data">—</span>}
                              </span>
                            )}
                          </div>
                          {/* No. Men */}
                          <div className="flex justify-center">
                            {editing('numMen') ? (
                              <EditCell initial={String(t.numMen)} onCommit={v => save({ numMen: parseFloat(v) || 1 })} onDone={done}
                                className="h-6 text-sm text-center focus-visible:ring-0 border-primary w-14" />
                            ) : (
                              <span className="text-sm cursor-pointer text-center w-full" onClick={() => startEdit('numMen')}>
                                {t.numMen}
                              </span>
                            )}
                          </div>
                          {/* Hrs/Man */}
                          <div className="flex justify-center">
                            {editing('hoursPerMan') ? (
                              <EditCell initial={String(t.hoursPerMan)} onCommit={v => save({ hoursPerMan: parseFloat(v) || 0 })} onDone={done}
                                className="h-6 text-sm text-center focus-visible:ring-0 border-primary w-20" />
                            ) : (
                              <span className="text-sm cursor-pointer text-center w-full" onClick={() => startEdit('hoursPerMan')}>
                                {t.hoursPerMan}
                              </span>
                            )}
                          </div>
                          {/* Delete */}
                          <div className="flex justify-center opacity-0 group-hover/lrow:opacity-100 transition-opacity">
                            {canEdit && (
                              <button onClick={() => deleteLabourTemplateMutation.mutate(t.id)}
                                aria-label="Delete row"
                                className="h-5 w-5 flex items-center justify-center text-muted-foreground hover:text-destructive rounded">
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          </>)}
                        </SortableItemRow>
                      );
                    });
                    return (
                      <DndContext sensors={groupDragSensors} collisionDetection={closestCenter} onDragEnd={handleLabourItemDragEnd}>
                        <SortableContext items={items.map((t: any) => t.id)} strategy={verticalListSortingStrategy}>
                          {rendered}
                        </SortableContext>
                      </DndContext>
                    );
                  })()}
                  {/* r9 §2: the shared "+ Add line" row, indented to the Description column. */}
                  {!editorSearching && selectedGroup && tplSelectedIds.length === 0 && (
                    <div className="flex items-center gap-3 py-1 pl-10 pr-2" data-testid="labour-template-ghost-row">
                      <AddLineGhost
                        resetKey={selectedGroup}
                        onAdd={description => addLabourTemplateMutation.mutate({ description, categoryName: selectedGroup })}
                        onPasteLines={lines => pasteLabourRowsMutation.mutate(lines.map(description => ({ description, numMen: 1, hoursPerMan: 0 })))}
                        readOnly={!canEdit}
                        className="max-w-[560px]"
                        testId="labour-template-add-line"
                      />
                      {canEdit && (
                        <span className="text-[11px] text-[#A39E98] whitespace-nowrap" data-testid="labour-paste-hint">
                          or paste from a spreadsheet
                        </span>
                      )}
                    </div>
                  )}
                </div>
                {/* Selection bar — while tasks are ticked */}
                {tplSelectedIds.length > 0 && canEdit && (
                  <BulkSelectionBar
                    count={tplSelectedIds.length}
                    noun="task"
                    onClear={clearTplSel}
                    busy={tplBulkMutation.isPending}
                    note={tplNote}
                    onDelete={() => tplBulkMutation.mutate({ kind: "labour", action: "delete", ids: tplSelectedIds })}
                  >
                    <TemplateBulkValue label="No. men" testId="tpl-bulk-num-men" numeric
                      onApply={v => tplBulkMutation.mutate({ kind: "labour", action: "update", ids: tplSelectedIds, changes: { numMen: Number(v) }, label: `No. men set to ${v}` })} />
                    <TemplateBulkValue label="Hrs / man" testId="tpl-bulk-hours" numeric
                      onApply={v => tplBulkMutation.mutate({ kind: "labour", action: "update", ids: tplSelectedIds, changes: { hoursPerMan: Number(v) }, label: `Hrs per man set to ${v}` })} />
                    <TemplateBulkValue label="Sub-heading" testId="tpl-bulk-subheading" allowEmpty
                      onApply={v => tplBulkMutation.mutate({ kind: "labour", action: "update", ids: tplSelectedIds, changes: { subHeading: v || null }, label: v ? `Sub-heading set to ${v}` : "Sub-heading cleared" })} />
                    <TemplateBulkMove groups={labourGroups.filter(g => g !== selectedGroup)}
                      onMove={g => tplBulkMutation.mutate({ kind: "labour", action: "move", ids: tplSelectedIds, target: g })} />
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={tplBulkMutation.isPending}
                      onClick={() => tplBulkMutation.mutate({ kind: "labour", action: "duplicate", ids: tplSelectedIds })}
                      data-testid="tpl-bulk-duplicate">
                      <CopyPlus className="w-3 h-3" /> Duplicate
                    </Button>
                  </BulkSelectionBar>
                )}
              </>
            )}
          </section>
        </div>
        </div>
      )}

      {/* Deleting a group takes its tasks with it, so it says how many. */}
      <AlertDialog open={!!labourGroupToDelete} onOpenChange={(open) => !open && setLabourGroupToDelete(null)}>
        <AlertDialogContent data-testid="dialog-delete-labour-group">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{labourGroupToDelete}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const n = labourRows.filter((t: any) => t.categoryName === labourGroupToDelete && t.description).length;
                return n === 0
                  ? "The group is empty, so nothing else goes with it."
                  : `Its ${n} task${n === 1 ? "" : "s"} will be deleted from this template too. This cannot be undone.`;
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete-labour-group">Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (labourGroupToDelete) {
                  deleteLabourGroupMutation.mutate(labourGroupToDelete);
                  if (selectedGroup === labourGroupToDelete) setSelectedGroup("");
                }
                setLabourGroupToDelete(null);
              }}
              data-testid="button-confirm-delete-labour-group"
            >
              Delete category
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Details Tab — the library. Open one to edit it. */}
      {activeTab === 'enotes' && !openDetailsSet && (
        <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24 flex flex-col" : "flex-1 min-h-0 flex flex-col"}>
          {detailsTemplateRows.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6">
              <StickyNote className="h-8 w-8 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">No Details templates yet</p>
                <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                  Make one with <span className="font-medium text-foreground">New template</span>, or save the
                  Details of a job you have already set up from that estimate.
                </p>
              </div>
            </div>
          ) : (
            <MoradaDataTable
              rows={detailsTemplateRows}
              rowKey={(t) => t.id ?? "__unsaved"}
              columns={detailsColumns}
              state={detailsState}
              groups={noGroups}
              sorts={setSorts}
              testId="details-templates-table"
              rowMenu={(t) => t.id ? (
                <>
                  <DropdownMenuItem onClick={() => duplicateSetMutation.mutate(t.id!)} data-testid={`duplicate-details-template-${t.id}`}>
                    <CopyPlus className="h-4 w-4 mr-2" />Duplicate
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setRenamingSet({ id: t.id!, name: t.name })} data-testid={`rename-details-template-${t.id}`}>
                    <PencilIcon className="h-4 w-4 mr-2" />Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={t.isDefault} onClick={() => setDefaultSetMutation.mutate(t.id!)} data-testid={`default-details-template-${t.id}`}>
                    <Star className="h-4 w-4 mr-2" />{t.isDefault ? "Is the default" : "Set as default"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={t.isDefault}
                    onClick={() => deleteSetMutation.mutate(t.id!)}
                    className="text-destructive"
                    title={t.isDefault ? "The default template can't be deleted" : undefined}
                    data-testid={`delete-details-template-${t.id}`}
                  >
                    <Trash2 className="h-4 w-4 mr-2" />Delete
                  </DropdownMenuItem>
                </>
              ) : null}
              onRowClick={(t) => openTemplateSet("enotes", { id: t.id, name: t.name })}
              onAdd={newDetailsTemplate}
              addLabel="New template"
              mobileCard={{ title: (t) => t.name, meta: (t) => <span>{t.count} {t.count === 1 ? "category" : "categories"}</span> }}
            />
          )}
        </div>
      )}
      {/* Details Tab — the template editor (r9: shared rail, header, add line) */}
      {activeTab === 'enotes' && openDetailsSet && (
        <div className="flex-1 flex min-h-0 overflow-hidden flex-col" data-testid="details-template-editor">
          {templateTitleBar(
            "details-template",
            openDetailsSet,
            enoteTemplateSets.find(s => s.id === openDetailsSet.id)?.createdAt,
            detailsGroups.length,
            detailsRows.filter((t: any) => t.categoryName).length,
            closeTemplateSet,
            detailsRowsLoading,
          )}
          <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Drag to reorder — the order is shared by the whole company. */}
          <DndContext sensors={groupDragSensors} collisionDetection={closestCenter} onDragEnd={handleGroupDragEnd}>
            <CategoryRail
              requiredCount={detailsRequiredGroups.length}
              emptyRequired={detailsRowsLoading ? railLoading : detailsGroups.length === 0
                ? railEmpty
                : <div className="px-2 py-1.5 text-xs text-[#898680]">No category has an item that Starts as Required yet</div>}
              notRequiredCount={hideNotRequired ? 0 : detailsNotRequiredGroups.length}
              notRequiredOpen={notRequiredOpen && !hideNotRequired}
              onToggleNotRequired={() => setNotRequiredOpen(o => !o)}
              notRequiredNote="Categories with no item that Starts as Required. They start Not required on a job."
              notRequiredChildren={hideNotRequired ? null : (
                <SortableContext items={detailsNotRequiredGroups} strategy={verticalListSortingStrategy}>
                  {detailsNotRequiredGroups.map(detailsRailRow)}
                </SortableContext>
              )}
              footer={canEdit ? newCategoryFooter(addDetailsCategory, "details-template-new-category") : undefined}
              testIdPrefix="details-template"
              loading={detailsRowsLoading}
              className={hideNotRequired ? HIDE_NOT_REQUIRED : undefined}
            >
              <SortableContext items={detailsRequiredGroups} strategy={verticalListSortingStrategy}>
                {detailsRequiredGroups.map(detailsRailRow)}
              </SortableContext>
            </CategoryRail>
          </DndContext>

          {/* RIGHT: the selected category's items (or the search results) */}
          <section ref={detailsPasteRef} className="flex min-w-0 flex-1 flex-col overflow-hidden" data-testid="details-template-sheet">
            {detailsRowsLoading ? (
              <TableSkeleton rows={8} testId="details-template-sheet-skeleton" />
            ) : (!selectedGroup || detailsGroupHidden(selectedGroup)) && !editorSearching ? (
              <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground flex-col gap-2">
                <StickyNote className="w-8 h-8 text-muted-foreground/40" />
                <p className="text-xs">Select a category to manage its items</p>
              </div>
            ) : (
              <>
                <CategoryHeader
                  testIdPrefix="details-template"
                  title={editorSearching ? `Search: ${editorSearch.trim()}` : selectedGroup}
                  muted={!editorSearching && detailsStatusOf.get(selectedGroup) === "not_required"}
                  chip={`${detailsVisibleItems.length} item${detailsVisibleItems.length === 1 ? "" : "s"}`}
                />
                {/* Column headers */}
                <div className="grid px-4 py-1.5 text-data font-medium text-muted-foreground uppercase tracking-wide bg-muted/30 border-b border-border/50 flex-shrink-0"
                  style={{ gridTemplateColumns: detailsGridTemplate }}>
                  {tplSelectAllBox}
                  <span>Item</span>
                  <span>Default Notes</span>
                  {/* r9: whether the item is Required on a job made from this template. */}
                  <span className="text-center" title="Ticked: the item is Required on a new estimate. Unticked: it starts Not required." data-testid="details-template-col-starts-required">Starts as Required</span>
                  {/* The company's own columns, the same set the estimate's
                      Details list shows — so a template can carry them too. */}
                  {templateFieldDefs.map((d: any) => <span key={d.id}>{d.label}</span>)}
                  <span />
                </div>
                <div className="flex-1 overflow-y-auto">
                  {detailsVisibleItems.length === 0 && (
                    <div className="flex items-center justify-center h-16 text-xs text-muted-foreground italic">
                      {editorSearching ? "No items match" : canEdit ? "No items yet — add one below" : "No items yet"}
                    </div>
                  )}
                  <DndContext sensors={groupDragSensors} collisionDetection={closestCenter} onDragEnd={handleDetailsItemDragEnd}>
                  <SortableContext items={detailsVisibleItems.map((t: any) => t.id)} strategy={verticalListSortingStrategy}>
                  {detailsVisibleItems.map((t: any, ti: number) => {
                    const editing = (field: string) => canEdit && editingEnoteCell?.id === t.id && editingEnoteCell?.field === field;
                    const startEdit = (field: string) => { if (canEdit) setEditingEnoteCell({ id: t.id, field }); };
                    const done = () => setEditingEnoteCell(null);
                    return (
                    <SortableItemRow key={t.id} id={t.id} select={tplSelectProps(ti)} className="grid items-center border-b border-border/10 group/erow min-h-[34px] pl-1 pr-4"
                      style={{ gridTemplateColumns: detailsGridTemplate }}>
                      {handle => (<>
                      {handle}
                      {/* Item */}
                      <div className="pr-2 py-0.5">
                        {editing('categoryName') ? (
                          <EditCell initial={t.categoryName ?? ""}
                            onCommit={v => { if (v.trim()) updateEnoteTemplateMutation.mutate({ id: t.id, data: { categoryName: v.trim() } }); }}
                            onDone={done}
                            className="h-6 text-xs focus-visible:ring-0 border-primary" />
                        ) : (
                          <span className="text-sm cursor-pointer hover:text-foreground truncate block" onClick={() => startEdit('categoryName')}>
                            {t.categoryName || <span className="italic text-muted-foreground text-xs">Click to edit…</span>}
                            {editorSearching && <span className="ml-1.5 text-[11px] text-[#898680]">· {t.groupName}</span>}
                          </span>
                        )}
                      </div>
                      {/* Notes */}
                      <div className="pr-2 py-0.5">
                        {editing('brainstormNotes') ? (
                          <EditCell initial={t.brainstormNotes ?? ""}
                            onCommit={v => updateEnoteTemplateMutation.mutate({ id: t.id, data: { brainstormNotes: v } })}
                            onDone={done}
                            className="h-6 text-xs focus-visible:ring-0 border-primary" />
                        ) : (
                          <span className="text-xs cursor-pointer hover:text-foreground truncate block text-muted-foreground" onClick={() => startEdit('brainstormNotes')}>
                            {t.brainstormNotes || <span className="italic">{canEdit ? "Click to add notes…" : "—"}</span>}
                          </span>
                        )}
                      </div>
                      {/* Starts as Required — PATCH /api/enote-templates/:id { isRequired } */}
                      <div className="pr-2 py-0.5 flex justify-center">
                        <Checkbox
                          checked={templateItemStartsRequired(t.isRequired)}
                          disabled={!canEdit}
                          onCheckedChange={x => updateEnoteTemplateMutation.mutate({ id: t.id, data: { isRequired: x === true } })}
                          aria-label={`${t.categoryName}: starts as Required`}
                          data-testid={`details-template-starts-required-${t.id}`}
                        />
                      </div>
                      {/* The company's own columns. A template row stores the
                          same customFields shape an estimate row does, so what
                          is set here is what the job starts with. One key per
                          save, merged into the latest row when it's sent. */}
                      {templateFieldDefs.map((d: any) => {
                        const v = ((t.customFields ?? {}) as Record<string, any>)[d.id];
                        const save = (next: any) =>
                          updateEnoteTemplateMutation.mutate({ id: t.id, data: {}, customField: { key: d.id, value: next } });
                        if (d.type === "checkbox") {
                          return (
                            <div key={d.id} className="pr-2 py-0.5 flex justify-center">
                              <Checkbox checked={v === true} disabled={!canEdit} onCheckedChange={x => save(!!x)} />
                            </div>
                          );
                        }
                        if (d.type === "date") {
                          return (
                            <div key={d.id} className="pr-2 py-0.5">
                              <input type="date" value={typeof v === "string" ? v : ""} disabled={!canEdit}
                                onChange={e => save(e.target.value || null)}
                                className="w-full bg-transparent text-xs outline-none" />
                            </div>
                          );
                        }
                        if (d.type === "select") {
                          const options: string[] = Array.isArray(d.options) ? d.options : [];
                          return (
                            <div key={d.id} className="pr-2 py-0.5">
                              <select value={typeof v === "string" ? v : ""} disabled={!canEdit}
                                onChange={e => save(e.target.value || null)}
                                className="w-full bg-transparent text-xs outline-none cursor-pointer">
                                <option value="">—</option>
                                {!options.includes(String(v ?? "")) && v ? <option value={String(v)}>{String(v)}</option> : null}
                                {options.map(o => <option key={o} value={o}>{o}</option>)}
                              </select>
                            </div>
                          );
                        }
                        return (
                          <div key={d.id} className="pr-2 py-0.5">
                            <BlurTextCell
                              value={typeof v === "string" ? v : ""}
                              disabled={!canEdit}
                              onCommit={next => save(next || null)}
                              className="h-6 text-xs focus-visible:ring-0 border-transparent hover:border-border"
                              placeholder="—"
                            />
                          </div>
                        );
                      })}
                      {/* Delete */}
                      <div className="flex justify-center opacity-0 group-hover/erow:opacity-100 transition-opacity">
                        {canEdit && (
                          <button onClick={() => deleteEnoteTemplateMutation.mutate(t.id)}
                            aria-label="Delete row"
                            className="h-5 w-5 flex items-center justify-center text-muted-foreground hover:text-destructive rounded">
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      </>)}
                    </SortableItemRow>
                    );
                  })}
                  </SortableContext>
                  </DndContext>
                  {/* r9 §2: the shared "+ Add line" row, indented to the Item column. */}
                  {!editorSearching && selectedGroup && tplSelectedIds.length === 0 && (
                    <div className="flex items-center gap-3 py-1 pl-10 pr-2" data-testid="details-template-ghost-row">
                      <AddLineGhost
                        resetKey={selectedGroup}
                        // New items start Not required (isRequired: false) — see the mutations.
                        onAdd={name => addEnoteTemplateMutation.mutate({ groupName: selectedGroup, categoryName: name })}
                        onPasteLines={lines => pasteDetailsRowsMutation.mutate(lines.map(categoryName => ({ categoryName, brainstormNotes: "", isRequired: false })))}
                        readOnly={!canEdit}
                        className="max-w-[560px]"
                        testId="details-template-add-line"
                      />
                    </div>
                  )}
                </div>
                {/* Selection bar — while rows are ticked */}
                {tplSelectedIds.length > 0 && canEdit && (
                  <BulkSelectionBar
                    count={tplSelectedIds.length}
                    noun="row"
                    onClear={clearTplSel}
                    busy={tplBulkMutation.isPending}
                    note={tplNote}
                    onDelete={() => tplBulkMutation.mutate({ kind: "details", action: "delete", ids: tplSelectedIds })}
                  >
                    <TemplateBulkMove groups={detailsGroups.filter(g => g !== selectedGroup)}
                      onMove={g => tplBulkMutation.mutate({ kind: "details", action: "move", ids: tplSelectedIds, target: g })} />
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={tplBulkMutation.isPending}
                      onClick={() => tplBulkMutation.mutate({ kind: "details", action: "duplicate", ids: tplSelectedIds })}
                      data-testid="tpl-bulk-duplicate">
                      <CopyPlus className="w-3 h-3" /> Duplicate
                    </Button>
                  </BulkSelectionBar>
                )}
              </>
            )}
          </section>
          </div>
        </div>
      )}

      {/* Deleting a Details category takes its items with it, so it says how many. */}
      <AlertDialog open={!!detailsGroupToDelete} onOpenChange={(open) => !open && setDetailsGroupToDelete(null)}>
        <AlertDialogContent data-testid="dialog-delete-details-group">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{detailsGroupToDelete}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const n = detailsRows.filter((t: any) => t.groupName === detailsGroupToDelete && t.categoryName).length;
                return n === 0
                  ? "The category is empty, so nothing else goes with it."
                  : `Its ${n} item${n === 1 ? "" : "s"} will be deleted from this template too. This cannot be undone.`;
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete-details-group">Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (detailsGroupToDelete) {
                  deleteDetailsGroupMutation.mutate(detailsGroupToDelete);
                  if (selectedGroup === detailsGroupToDelete) setSelectedGroup("");
                }
                setDetailsGroupToDelete(null);
              }}
              data-testid="button-confirm-delete-details-group"
            >
              Delete category
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Estimate Items Tab */}
      {activeTab === 'items' && (
        isLoading ? (
          <div className="flex-1 overflow-auto p-4">
            <div className="text-center py-8 text-muted-foreground text-sm">
              Loading templates...
            </div>
          </div>
        ) : filteredTemplates.length === 0 ? (
          <div className="flex-1 overflow-auto p-4">
            <div className="text-center py-8">
              <Calculator className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <h3 className="text-sm font-medium mb-2">
                {searchTerm ? "No templates found" : "No templates yet"}
              </h3>
              <p className="text-xs text-muted-foreground mb-4">
                {searchTerm
                  ? "Try adjusting your search terms"
                  : "Start by adding your first estimate template or import from Excel"}
              </p>
              {!searchTerm && (
                <div className="flex items-center gap-2 justify-center">
                  <button
                    onClick={() => setIsImportDialogOpen(true)}
                    className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-0.5"
                    data-testid="button-import-first-template"
                  >
                    <Upload className="h-3 w-3" />
                    Import from Excel
                  </button>
                  <button
                    onClick={handleOpenAdd}
                    className="h-6 px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5"
                    data-testid="button-create-first-template"
                  >
                    <Plus className="h-3 w-3" />
                    Create Manually
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
            <MoradaDataTable
              rows={filteredTemplates}
              rowKey={(t) => t.id}
              columns={itemsColumns}
              state={itemsState}
              groups={itemsGroups}
              sorts={itemsSorts}
              testId="templates-table"
              onRowClick={(t) => navigate(`/estimate-templates/${t.id}`)}
              hoverActions={(t) => (
                <button type="button" className={pill} onClick={() => navigate(`/estimate-templates/${t.id}`)} data-testid={`button-open-${t.id}`}>
                  <ExternalLink className="h-3 w-3" />Open
                </button>
              )}
              rowMenu={(t) => (
                <>
                  <DropdownMenuItem onClick={() => handleOpenEdit(t)} data-testid={`button-edit-${t.id}`}>
                    <Edit3 className="h-4 w-4 mr-2" /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => duplicateMutation.mutate(t)} data-testid={`button-duplicate-${t.id}`}>
                    <Copy className="h-4 w-4 mr-2" /> Duplicate
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setConfirmDelete({ id: t.id, name: t.name })}
                    className="text-destructive"
                    data-testid={`button-delete-${t.id}`}
                  >
                    <Trash2 className="h-4 w-4 mr-2" /> Delete
                  </DropdownMenuItem>
                </>
              )}
              onAdd={() => handleOpenAdd()}
              addLabel="New template"
              mobileCard={{
                title: (t) => t.name,
                meta: (t) => <span className="truncate">{[t.category, `${getItemCount(t)} items`].filter(Boolean).join(" · ")}</span>,
              }}
            />
          </div>
        )
      )}

      {/* r7 B5: rename a Details template set */}
      <Dialog open={!!renamingSet} onOpenChange={(open) => { if (!open) setRenamingSet(null); }}>
        <DialogContent className="max-w-sm" data-testid="dialog-rename-details-template">
          <DialogHeader>
            <DialogTitle>Rename template</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = renamingSet?.name.trim();
              if (renamingSet && name) renameSetMutation.mutate({ id: renamingSet.id, name }, { onSuccess: () => setRenamingSet(null) });
            }}
          >
            <Input autoFocus value={renamingSet?.name ?? ""} maxLength={80} onChange={(e) => setRenamingSet(s => s ? { ...s, name: e.target.value } : s)} data-testid="input-rename-details-template" />
            <DialogFooter className="mt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => setRenamingSet(null)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={!renamingSet?.name.trim() || renameSetMutation.isPending}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add/Edit Template Dialog */}
      <Dialog 
        open={isAddingTemplate || !!editingTemplate} 
        onOpenChange={(open) => {
          if (!open) {
            setIsAddingTemplate(false);
            setEditingTemplate(null);
            setFormData({ name: "", description: "", category: "" });
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingTemplate ? "Edit Estimate Template" : "New Estimate Template"}
            </DialogTitle>
            <DialogDescription>
              {editingTemplate 
                ? "Update the template details below."
                : "Create a new estimate template to reuse across projects."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="name">Template Name *</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g., Standard 4-Bed Build"
                data-testid="input-template-name"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Brief description of the template..."
                rows={3}
                data-testid="textarea-template-description"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setIsAddingTemplate(false);
                setEditingTemplate(null);
                setFormData({ name: "", description: "", category: "" });
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={createMutation.isPending || updateMutation.isPending}
              data-testid="button-save-template"
            >
              {(createMutation.isPending || updateMutation.isPending) ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : editingTemplate ? (
                "Update Template"
              ) : (
                "Create Template"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Import Dialog */}
      <Dialog 
        open={isImportDialogOpen} 
        onOpenChange={(open) => {
          setIsImportDialogOpen(open);
          if (!open) {
            setSelectedFile(null);
            setPreviewData([]);
            setHeaders([]);
            setImportError(null);
            setTemplateName("");
            setTemplateCategory("");
          }
        }}
      >
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle>Import Estimate Template</DialogTitle>
            <DialogDescription>
              Upload an Excel file containing your estimate line items with groups, cost codes, and pricing.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 py-4">
            <input
              type="file"
              ref={fileInputRef}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileSelect(file);
              }}
              accept=".xlsx,.xls,.csv"
              className="hidden"
              data-testid="input-file-upload"
            />

            {selectedFile && (
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="import-template-name">Template Name *</Label>
                  <Input
                    id="import-template-name"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="e.g., Standard Residential Build"
                    data-testid="input-import-template-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="import-template-category">Category</Label>
                  <Select value={templateCategory} onValueChange={setTemplateCategory}>
                    <SelectTrigger id="import-template-category" data-testid="select-import-template-category">
                      <SelectValue placeholder="Select category" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Residential">Residential</SelectItem>
                      <SelectItem value="Commercial">Commercial</SelectItem>
                      <SelectItem value="Renovation">Renovation</SelectItem>
                      <SelectItem value="Extension">Extension</SelectItem>
                      <SelectItem value="Custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${
                isDragging
                  ? "border-primary bg-primary/5"
                  : selectedFile
                  ? "border-sage bg-sage/10"
                  : "border-muted-foreground/25 hover:border-muted-foreground/50"
              }`}
              data-testid="dropzone-file-upload"
            >
              {selectedFile ? (
                <div className="flex flex-col items-center gap-2">
                  <FileSpreadsheet className="h-8 w-8 text-status-success" />
                  <p className="font-medium text-sm">{selectedFile.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {(selectedFile.size / 1024).toFixed(1)} KB
                  </p>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedFile(null);
                      setPreviewData([]);
                      setHeaders([]);
                    }}
                  >
                    Choose a different file
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <Upload className="h-8 w-8 text-muted-foreground" />
                  <p className="font-medium text-sm">Drop your Excel file here</p>
                  <p className="text-xs text-muted-foreground">
                    or click to browse
                  </p>
                </div>
              )}
            </div>

            {importError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{importError}</AlertDescription>
              </Alert>
            )}

            {headers.length > 0 && (
              <div className="space-y-3 p-4 border rounded-md bg-muted/50">
                <Label className="text-sm font-medium">Map Your Columns</Label>
                <p className="text-xs text-muted-foreground">
                  Select which column from your file matches each field.
                </p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Item Name *</Label>
                    <Select
                      value={columnMapping.name || "__none__"}
                      onValueChange={(value) => handleColumnMappingChange('name', value)}
                    >
                      <SelectTrigger data-testid="select-map-name">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">-- None --</SelectItem>
                        {headers.map((header) => (
                          <SelectItem key={header} value={header}>{header}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Group/Category</Label>
                    <Select
                      value={columnMapping.groupName || "__none__"}
                      onValueChange={(value) => handleColumnMappingChange('groupName', value)}
                    >
                      <SelectTrigger data-testid="select-map-group">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">-- None --</SelectItem>
                        {headers.map((header) => (
                          <SelectItem key={header} value={header}>{header}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Cost Code</Label>
                    <Select
                      value={columnMapping.costCode || "__none__"}
                      onValueChange={(value) => handleColumnMappingChange('costCode', value)}
                    >
                      <SelectTrigger data-testid="select-map-costcode">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">-- None --</SelectItem>
                        {headers.map((header) => (
                          <SelectItem key={header} value={header}>{header}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Unit</Label>
                    <Select
                      value={columnMapping.unit || "__none__"}
                      onValueChange={(value) => handleColumnMappingChange('unit', value)}
                    >
                      <SelectTrigger data-testid="select-map-unit">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">-- None --</SelectItem>
                        {headers.map((header) => (
                          <SelectItem key={header} value={header}>{header}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Quantity</Label>
                    <Select
                      value={columnMapping.quantity || "__none__"}
                      onValueChange={(value) => handleColumnMappingChange('quantity', value)}
                    >
                      <SelectTrigger data-testid="select-map-quantity">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">-- None --</SelectItem>
                        {headers.map((header) => (
                          <SelectItem key={header} value={header}>{header}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Unit Price</Label>
                    <Select
                      value={columnMapping.unitPrice || "__none__"}
                      onValueChange={(value) => handleColumnMappingChange('unitPrice', value)}
                    >
                      <SelectTrigger data-testid="select-map-unitprice">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">-- None --</SelectItem>
                        {headers.map((header) => (
                          <SelectItem key={header} value={header}>{header}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <RadioGroup
                      value={unitPriceIncludesGst ? "inc" : "ex"}
                      onValueChange={(value) => setUnitPriceIncludesGst(value === "inc")}
                      className="flex items-center gap-3 mt-1.5"
                    >
                      <div className="flex items-center space-x-1">
                        <RadioGroupItem value="ex" id="gst-ex" className="h-3 w-3" />
                        <Label htmlFor="gst-ex" className="text-data text-muted-foreground cursor-pointer">Ex GST</Label>
                      </div>
                      <div className="flex items-center space-x-1">
                        <RadioGroupItem value="inc" id="gst-inc" className="h-3 w-3" />
                        <Label htmlFor="gst-inc" className="text-data text-muted-foreground cursor-pointer">Inc GST</Label>
                      </div>
                    </RadioGroup>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Markup %</Label>
                    <Select
                      value={columnMapping.markup || "__none__"}
                      onValueChange={(value) => handleColumnMappingChange('markup', value)}
                    >
                      <SelectTrigger data-testid="select-map-markup">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">-- None --</SelectItem>
                        {headers.map((header) => (
                          <SelectItem key={header} value={header}>{header}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Description</Label>
                    <Select
                      value={columnMapping.description || "__none__"}
                      onValueChange={(value) => handleColumnMappingChange('description', value)}
                    >
                      <SelectTrigger data-testid="select-map-description">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">-- None --</SelectItem>
                        {headers.map((header) => (
                          <SelectItem key={header} value={header}>{header}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            )}

            {previewData.length > 0 && (
              <div className="space-y-2">
                <Label className="text-sm">Preview ({previewData.filter(r => r.name).length} items)</Label>
                <div className="border rounded-md overflow-hidden">
                  <LineItemTable
                    data={previewData.slice(0, 10)}
                    rowKey={(_row, idx) => idx}
                    columns={[
                      { key: "groupName", header: "Group", cell: (row) => row.groupName || "-" },
                      { key: "name", header: "Item Name", cell: (row) => row.name || "-", className: "font-medium" },
                      { key: "costCode", header: "Cost Code", cell: (row) => row.costCode || "-" },
                      { key: "qty", header: "Qty", cell: (row) => row.quantity || "-" },
                      { key: "unitPrice", header: "Unit Price", align: "right", cell: (row) => (row.unitPrice ? `$${row.unitPrice}` : "-") },
                    ]}
                  />
                  {previewData.length > 10 && (
                    <div className="p-2 text-center text-xs text-muted-foreground border-t bg-muted/50">
                      ... and {previewData.length - 10} more items
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="flex-shrink-0 border-t pt-4">
            <Button
              variant="outline"
              onClick={() => {
                setIsImportDialogOpen(false);
                setSelectedFile(null);
                setPreviewData([]);
                setHeaders([]);
                setImportError(null);
                setTemplateName("");
                setTemplateCategory("");
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={handleImport}
              disabled={previewData.length === 0 || !templateName.trim() || createMutation.isPending}
              data-testid="button-confirm-import"
            >
              {createMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Importing...
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4 mr-2" />
                  Import {previewData.filter(r => r.name).length} Items
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!confirmDelete}
        onOpenChange={(open) => { if (!open) setConfirmDelete(null); }}
        title={`Delete "${confirmDelete?.name ?? ""}"?`}
        description="This permanently deletes it and cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={() => { if (confirmDelete) deleteMutation.mutate(confirmDelete.id); setConfirmDelete(null); }}
      />
    </div>
  );
}
