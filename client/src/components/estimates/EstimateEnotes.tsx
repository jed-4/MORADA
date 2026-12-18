/**
 * Details (E-Notes): the estimate checklist, as ONE sheet (estimates round 7,
 * Figma 207-9413).
 *
 * A category rail (Required / Not required, each x/y done) beside the open
 * category's table. Every column is a property — built-ins included — grouped
 * under bands the company defines ("Sweeping review", "Estimating",
 * "Take-off review" by default); Item is pinned left and Done pinned right.
 * The company layout (bands, labels, order, default widths, hidden) is set by
 * people who can manage templates; each person hides/shows columns and picks
 * widths for themselves. A template can carry its own layout.
 *
 * On a locked or archived estimate nothing here is editable, and the server
 * refuses the writes anyway (423). Opening it never writes.
 */
import { useState, useCallback, useMemo, useRef, useEffect, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { BulkSelectionBar, selectAllState } from "@/components/estimates/BulkSelectionBar";
import { useGridNavigation, type GridCoord } from "@/components/spreadsheet/useGridNavigation";
import { useQuery, useMutation } from "@tanstack/react-query";
import { detailProgress, detailTickFields, detailTickOf } from "@shared/detailTick";
import {
  DETAILS_SHEET_PREF_KEY, OLD_DETAILS_VIEWS_KEY, PINNED_LEFT, PINNED_RIGHT, addBand, bandSpans, columnLabel,
  columnTrack, defaultLayout, defaultWidth, FLEX_MIN, deleteBand, emptyUserPref, isColumnVisible, isPinned, migrateViewsPref, moveBand,
  moveColumn, parseUserPref, renameBand, renameColumn, reorderColumn, setColumnBand, setColumnHidden,
  setColumnWidth, toggleUserColumn, visibleColumns,
  type DetailsColumn, type DetailsLayout, type DetailsUserPref,
} from "@shared/detailsLayout";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { usePermission } from "@/hooks/use-permission";
import { cn } from "@/lib/utils";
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
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "./TableSkeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  GripVertical,
  ListChecks,
  Lock,
  MinusCircle,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Paperclip,
  MoreHorizontal,
  X,
  Download,
  Upload,
  BookTemplate,
  Save,
  Loader2,
  Crosshair,
  CopyPlus,
  FolderInput,
} from "lucide-react";
import { FocalPointPicker, saveFocalPoint } from "@/components/FocalPointPicker";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { nextCategory } from "./detailsProperties";
import { DateCell, NoteCell, NumberCell, PersonCell, SelectCell, TickCell, UrlCell, doneTitle, useTeamMembers, TEAM_KEY, TEAM_STALE_MS } from "./DetailsCells";
import { AddLineGhost } from "./AddLineGhost";
import { CategoryHeader, CategoryRail, CategoryRailRow, RailBulkButtons, railBulkActions, useRailSelection } from "./CategoryRail";
import { ColumnHeader, PropertiesPanel, type ColumnActions, type NewProperty } from "./DetailsPropertyMenus";
import { CategoryRequiredChip, CategoryStatusChip, readOnlyLineText } from "./CategoryChips";
import { CELL_RING, InlineText, focusFastEntry, type FastNav } from "./InlineCells";
import { detailCategoryComplete, detailCategoryRequired, groupFlagAfterItemTick, markAllDonePlan, requiredProgress } from "@shared/detailCategory";
import { ToastAction } from "@/components/ui/toast";

/** r8: a category's Required flag, per estimate (estimate_detail_categories). */
interface CategoryState { groupName: string; isRequired: boolean }

interface EnoteRow {
  id: string;
  estimateId: string;
  groupName: string;
  categoryName: string;
  sortOrder: number;
  required: boolean | null;
  brainstormNotes: string | null;
  customFields?: Record<string, unknown>;
  rfiRequired: boolean;
  rfqRequired: boolean;
  /** "YYYY-MM-DD" (a real date since 0178). */
  rfqDate: string | null;
  labourRequired: boolean;
  estimatorNotes: string | null;
  completed: boolean;
  completedAt?: string | null;
  completedBy?: string | null;
  estimated: boolean;
  takeOffReview: boolean;
  revisit: boolean;
  revisitReason: string | null;
  isCustom: boolean;
  status: string | null;
}

interface FieldOption {
  id: string;
  key: string;
  name: string;
  color: string;
  isDefault?: boolean;
  isCompleted?: boolean;
}

interface FieldCategory {
  id: string;
  key: string;
  label: string;
}

/** GET JSON, throwing on a non-2xx so the query shows an error instead of
 *  handing the grid an error object as if it were rows (which crashed it). */
async function fetchJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(`${r.status}: ${r.statusText}`);
  return r.json();
}

// ─── ItemName ─────────────────────────────────────────────────────────────────

/**
 * A row's name. Held locally while you type and saved once — on blur
 * or Enter (Esc reverts). It used to PATCH on every keystroke, each save
 * refetched the list, and a refetch landing mid-word dropped letters or saved
 * a half-typed name.
 */
// r8: ItemName (a boxed Input) is replaced by InlineText (InlineCells.tsx).

// ─── StatusPill ───────────────────────────────────────────────────────────────

function StatusPill({
  value,
  options,
  onChange,
}: {
  value: string | null;
  options: FieldOption[];
  onChange: (key: string | null) => void;
}) {
  const selected = options.find(o => o.key === value);

  return (
    <Select
      // "" (not "__none__") when empty, so the trigger shows the "—"
      // placeholder; "__none__" selected the "Clear" item and showed its text.
      value={value ?? ""}
      onValueChange={v => {
        if (v === "") return; // Radix can emit "" for a value it doesn't know
        onChange(v === "__none__" ? null : v);
      }}
    >
      <SelectTrigger
        className="h-5 text-table border-0 focus:ring-0 focus:ring-offset-0 px-1.5 rounded gap-0.5"
        style={selected ? { backgroundColor: selected.color + "28", color: selected.color, borderColor: "transparent" } : { backgroundColor: "transparent" }}
      >
        <SelectValue placeholder={<span className="opacity-30 text-data">—</span>} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__none__">
          <span className="text-muted-foreground italic text-xs">Clear</span>
        </SelectItem>
        {options.map(opt => (
          <SelectItem key={opt.key} value={opt.key}>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: opt.color }} />
              <span className="text-xs">{opt.name}</span>
            </div>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ─── Attachment types ─────────────────────────────────────────────────────────

interface EnoteAttachment {
  id: string;
  enoteId: string;
  fileName: string;
  fileUrl: string;
  fileSize: number;
  mimeType: string;
  uploadedAt: string;
  thumbnailX?: number;
  thumbnailY?: number;
}

// ─── AttachmentPanel ──────────────────────────────────────────────────────────

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isImage(mimeType: string) {
  return mimeType.startsWith("image/");
}

function AttachmentPanel({
  row,
  open,
  onClose,
  onCountChange,
  readOnly = false,
}: {
  row: EnoteRow;
  open: boolean;
  onClose: () => void;
  onCountChange: (rowId: string, count: number) => void;
  readOnly?: boolean;
}) {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [focalPickerId, setFocalPickerId] = useState<string | null>(null);
  const [isSavingFocal, setIsSavingFocal] = useState(false);

  const { data: attachments = [], isLoading, refetch } = useQuery<EnoteAttachment[]>({
    queryKey: ["/api/estimate-enotes", row.id, "attachments"],
    queryFn: () => fetchJson<EnoteAttachment[]>(`/api/estimate-enotes/${row.id}/attachments`),
    enabled: open,
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/enote-attachments/${id}`, "DELETE"),
    onSuccess: () => {
      refetch().then(r => {
        onCountChange(row.id, (r.data as EnoteAttachment[] | undefined)?.length ?? 0);
      });
    },
    onError: () => toast({ title: "Delete failed", variant: "destructive" }),
  });

  const handleSaveFocal = async (x: number, y: number) => {
    if (!focalPickerId) return;
    setIsSavingFocal(true);
    try {
      await saveFocalPoint("enote_attachments", focalPickerId, x, y);
      await refetch();
      toast({ title: "Focal point saved" });
      setFocalPickerId(null);
    } catch {
      toast({ title: "Failed to save focal point", variant: "destructive" });
    } finally {
      setIsSavingFocal(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    try {
      const resp = await fetch(`/api/estimate-enotes/${row.id}/attachments`, {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      if (!resp.ok) throw new Error("Upload failed");
      const newAttachment = await resp.json();
      queryClient.setQueryData<EnoteAttachment[]>(
        ["/api/estimate-enotes", row.id, "attachments"],
        old => [...(old ?? []), newAttachment]
      );
      onCountChange(row.id, (attachments.length ?? 0) + 1);
    } catch {
      toast({ title: "Upload failed", variant: "destructive" });
    }
    e.target.value = "";
  };

  return (
    <>
      <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
        <DialogContent className="max-w-xl w-full">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold flex items-center gap-2">
              <Paperclip className="w-4 h-4 text-muted-foreground" />
              Attachments — <span className="font-normal text-muted-foreground truncate max-w-[260px]">{row.categoryName || "Unnamed"}</span>
            </DialogTitle>
          </DialogHeader>

          {/* Upload button */}
          {!readOnly && <div className="flex justify-end">
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => fileInputRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" />
              Upload File
            </Button>
            <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} />
          </div>}

          {/* File list */}
          {isLoading ? (
            <TableSkeleton rows={3} testId="attachments-skeleton" />
          ) : attachments.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground italic">No attachments yet</div>
          ) : (
            <div className="flex flex-col gap-1 max-h-[400px] overflow-y-auto pr-1">
              {attachments.map(att => (
                <div key={att.id} className="flex items-center gap-2 p-2 rounded-md border border-border/50 hover-elevate group">
                  {/* Thumbnail or icon */}
                  {isImage(att.mimeType) ? (
                    <button
                      className="w-10 h-10 flex-shrink-0 rounded overflow-hidden border border-border/30"
                      onClick={() => setLightboxUrl(att.fileUrl)}
                      title="Preview"
                    >
                      <img
                        src={att.fileUrl}
                        alt={att.fileName}
                        className="w-full h-full object-cover"
                        style={{ objectPosition: `${att.thumbnailX ?? 50}% ${att.thumbnailY ?? 50}%` }}
                      />
                    </button>
                  ) : (
                    <div className="w-10 h-10 flex-shrink-0 rounded border border-border/30 bg-muted/50 flex items-center justify-center">
                      <Paperclip className="w-4 h-4 text-muted-foreground" />
                    </div>
                  )}

                  {/* Name + size */}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium truncate">{att.fileName}</p>
                    <p className="text-data text-muted-foreground">{formatBytes(att.fileSize)}</p>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    {!readOnly && isImage(att.mimeType) && (
                      <button
                        className="text-muted-foreground hover:text-foreground transition-colors"
                        onClick={() => setFocalPickerId(att.id)}
                        title="Set thumbnail focal point"
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <a
                      href={att.fileUrl}
                      download={att.fileName}
                      className="text-muted-foreground hover:text-foreground"
                      title="Download"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
{!readOnly && (
                    <button
                      className="text-muted-foreground/50 hover:text-destructive transition-colors"
                      onClick={() => deleteMut.mutate(att.id)}
                      title="Delete"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Focal point picker */}
      {focalPickerId !== null && (() => {
        const att = attachments.find(a => a.id === focalPickerId);
        if (!att) return null;
        return (
          <FocalPointPicker
            open={true}
            onOpenChange={v => { if (!v) setFocalPickerId(null); }}
            imageUrl={att.fileUrl}
            initialX={att.thumbnailX ?? 50}
            initialY={att.thumbnailY ?? 50}
            onSave={handleSaveFocal}
            isSaving={isSavingFocal}
          />
        );
      })()}

      {/* Lightbox */}
      {lightboxUrl !== null && (
        <div
          className="fixed inset-0 z-[200] bg-black/80 flex items-center justify-center"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            className="absolute top-4 right-4 text-white/80 hover:text-white"
            onClick={() => setLightboxUrl(null)}
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={lightboxUrl}
            alt="Preview"
            className="max-w-[90vw] max-h-[90vh] object-contain rounded"
            onClick={e => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
}

/**
 * A Details row that can be dragged within its category. Only the grip starts
 * a drag: the rest of the row is cells you click to edit. Declared here, not
 * inside EstimateEnotes, for the reason given on tickIcon below.
 */
function SortableDetailRow({ id, className, style, children }: {
  id: string;
  className: string;
  style: CSSProperties;
  children: (grip: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      className={className}
      style={{
        ...style,
        transform: CSS.Translate.toString(transform),
        transition,
        position: "relative",
        zIndex: isDragging ? 10 : undefined,
        background: isDragging ? "hsl(var(--card))" : undefined,
        boxShadow: isDragging ? "0 2px 8px rgba(0,0,0,0.08)" : undefined,
      }}
    >
      {children(
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label="Drag to reorder"
          title="Drag to reorder"
          className="mt-[3px] flex h-5 w-2.5 flex-shrink-0 items-center justify-center text-[#898680] opacity-0 transition-opacity hover:text-[#6B6561] focus-visible:opacity-100 group-hover/erow:opacity-100 group-focus-within/erow:opacity-100 cursor-grab active:cursor-grabbing touch-none dark:text-[#A39E98] dark:hover:text-[#D9D4CE]"
          data-testid={`details-drag-${id}`}
        >
          <GripVertical className="h-3.5 w-3.5" strokeWidth={2.25} />
        </button>,
      )}
    </div>
  );
}

// ─── Layout + my columns ──────────────────────────────────────────────────────

type LayoutSource = { kind: "company" } | { kind: "template"; setId: string; name: string };
interface LayoutResponse { layout: DetailsLayout; source: LayoutSource }

/**
 * My hide/show and widths: one preference for every estimate. A person who
 * set up round-6 views gets those hidden columns carried over (A4) — worked
 * out in memory, saved only when they next change something.
 */
function useDetailsUserPref(allKeys: string[]): [DetailsUserPref, (next: DetailsUserPref) => void] {
  const { data, isFetched } = useQuery<{ preferences?: unknown } | null>({
    queryKey: ["/api/user-view-preferences", DETAILS_SHEET_PREF_KEY],
    staleTime: Infinity,
  });
  const hasOwn = data?.preferences != null;
  const { data: old } = useQuery<{ preferences?: unknown } | null>({
    queryKey: ["/api/user-view-preferences", OLD_DETAILS_VIEWS_KEY],
    staleTime: Infinity,
    enabled: isFetched && !hasOwn,
  });
  const fromServer = useMemo(
    () => (hasOwn ? parseUserPref(data!.preferences) : old?.preferences ? migrateViewsPref(old.preferences, allKeys) : emptyUserPref()),
    // allKeys only matters for the one-off migration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hasOwn, data, old],
  );
  const [local, setLocal] = useState<DetailsUserPref | null>(null);
  const save = useMutation({
    mutationFn: (next: DetailsUserPref) =>
      apiRequest("/api/user-view-preferences", "POST", { viewKey: DETAILS_SHEET_PREF_KEY, preferences: next }),
    onSuccess: (_d, next) => queryClient.setQueryData(["/api/user-view-preferences", DETAILS_SHEET_PREF_KEY], { preferences: next }),
  });
  const update = useCallback((next: DetailsUserPref) => {
    setLocal(next);
    save.mutate(next);
  }, [save]);
  return [local ?? fromServer, update];
}

/** Drag a header's right edge to set my width for that column. */
function ResizeHandle({ onResize, onDone }: { onResize: (width: number) => void; onDone: (width: number) => void }) {
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      className="absolute -right-1 top-1 bottom-1 z-[2] w-2 cursor-col-resize rounded hover:bg-primary/30"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const x0 = e.clientX;
        const w0 = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect().width;
        const at = (x: number) => Math.max(40, Math.min(640, Math.round(w0 + x - x0)));
        const move = (ev: PointerEvent) => onResize(at(ev.clientX));
        const up = (ev: PointerEvent) => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          onDone(at(ev.clientX));
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    />
  );
}

/** Built-in tick fields: column key → row field. */
const TICK_FIELD: Record<string, keyof EnoteRow> = {
  rfi: "rfiRequired",
  rfq: "rfqRequired",
  labour: "labourRequired",
  estimated: "estimated",
  takeOffReview: "takeOffReview",
  revisit: "revisit",
};

/** Built-in note fields: column key → row field. */
const NOTE_FIELD: Record<string, keyof EnoteRow> = {
  brainstorm: "brainstormNotes",
  estimatorNotes: "estimatorNotes",
  revisitReason: "revisitReason",
};

const isLockedError = (e: unknown) => String((e as Error)?.message ?? "").startsWith("423");

/**
 * Warm the Details tab (r7 C7): the same keys and fetchers the sheet uses, so
 * opening it after the Estimate tab is ready costs nothing. Reads only.
 */
/** r9 §5: Details belong to this revision (Labour is the one shared across revisions). */
const DETAILS_INFO = "This revision's Details. Each revision keeps its own copy.";

const detailsKeys = (estimateId: string) => ({
  rows: ["/api/estimates", estimateId, "enotes"],
  counts: ["/api/estimates", estimateId, "enotes", "attachment-counts"],
  layout: ["/api/estimates", estimateId, "details-layout"],
  categoryState: ["/api/estimates", estimateId, "enotes", "category-state"],
  status: ["/api/field-categories/by-key/enote.status"],
  templateSets: ["/api/enote-template-sets"],
});

/**
 * Round 9b §1.3: the Details tab in ONE request. The parts land in the same
 * cache entries their own queries (and every save's invalidation) use, so the
 * sheet works exactly as before; only the cold open changed. A later refetch
 * of the rows (after a save) asks for the rows alone.
 */
async function fetchDetailsRows(estimateId: string): Promise<EnoteRow[]> {
  const keys = detailsKeys(estimateId);
  const warm = queryClient.getQueryData(keys.layout) !== undefined;
  const include = warm ? "rows" : "";
  const b = await fetchJson<{
    rows: EnoteRow[] | null;
    attachmentCounts: Record<string, number> | null;
    layout: LayoutResponse | null;
    categoryState: CategoryState[] | null;
    enoteStatus: { options?: FieldOption[] } | null;
    templateSets: Array<{ id: string; name: string; isDefault?: boolean }> | null;
  }>(`/api/estimates/${estimateId}/details${include ? `?include=${include}` : ""}`);
  if (!warm) {
    if (b.attachmentCounts) queryClient.setQueryData(keys.counts, b.attachmentCounts);
    if (b.layout) queryClient.setQueryData(keys.layout, b.layout);
    if (b.categoryState) queryClient.setQueryData(keys.categoryState, b.categoryState);
    queryClient.setQueryData(keys.status, b.enoteStatus ?? null);
    if (b.templateSets && queryClient.getQueryData(keys.templateSets) === undefined) {
      queryClient.setQueryData(keys.templateSets, b.templateSets);
    }
  }
  return b.rows ?? [];
}

export function prefetchDetails(estimateId: string) {
  if (!estimateId) return;
  const keys = detailsKeys(estimateId);
  if (queryClient.getQueryData(keys.rows) === undefined) {
    void queryClient.prefetchQuery({ queryKey: keys.rows, queryFn: () => fetchDetailsRows(estimateId) });
  }
  if (queryClient.getQueryData(["/api/user-view-preferences", DETAILS_SHEET_PREF_KEY]) === undefined) {
    void queryClient.prefetchQuery({ queryKey: ["/api/user-view-preferences", DETAILS_SHEET_PREF_KEY] });
  }
  // r1b §4: the people list (Person columns, "Done by" names) used to start
  // only when the tab mounted, so the switch wasn't finished until it came
  // back. Warm it with the rows; the sheet never waits on it either way.
  if (queryClient.getQueryData([TEAM_KEY]) === undefined) {
    void queryClient.prefetchQuery({ queryKey: [TEAM_KEY], staleTime: TEAM_STALE_MS });
  }
}

// ─── Main component ───────────────────────────────────────────────────────────

interface Props {
  estimateId: string;
  /** Locked or archived (the header padlock's rule): nothing is editable. */
  readOnly?: boolean;
  /** r8 E3: why it's read-only — an archived estimate says so, with no unlock hint. */
  readOnlyReason?: "locked" | "archived" | null;
  /** The estimate tab row's right side: the toolbar goes there (A1). */
  toolbarSlot?: HTMLElement | null;
}

export default function EstimateEnotes({ estimateId, readOnly = false, readOnlyReason = null, toolbarSlot }: Props) {
  const { toast } = useToast();
  const canManage = usePermission("estimates.templates.manage", "edit");
  const admin = canManage && !readOnly;
  const team = useTeamMembers();
  const rootRef = useRef<HTMLDivElement>(null);

  // ── State ─────────────────────────────────────────────────────────────────
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [notRequiredOpen, setNotRequiredOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const lastSelectedIdx = useRef<number | null>(null);
  const [deletingRow, setDeletingRow] = useState<EnoteRow | null>(null);
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  useEffect(() => { setBulkNote(null); }, [selected]);
  /** The note cell being typed in, if any. */
  const [editingNote, setEditingNote] = useState<{ rowId: string; propId: string } | null>(null);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  /** A width being dragged (not saved until the drag ends). */
  const [dragWidth, setDragWidth] = useState<{ key: string; width: number } | null>(null);

  const [attachmentPanelRow, setAttachmentPanelRow] = useState<EnoteRow | null>(null);
  const [attachmentCounts, setAttachmentCounts] = useState<Record<string, number>>({});

  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [saveTemplateName, setSaveTemplateName] = useState("");
  const [applyTemplateOpen, setApplyTemplateOpen] = useState(false);
  const [selectedTemplateSetId, setSelectedTemplateSetId] = useState<string>("");
  const [applyReplaceExisting, setApplyReplaceExisting] = useState<"replace" | "merge">("replace");

  // ── Data: every query starts at once (no waterfall) ─────────────────────────
  const enotesKey = ["/api/estimates", estimateId, "enotes"];
  // Round 9b §1.3: the rows query brings everything below in the same trip;
  // the others only fetch on their own after a save invalidates them.
  const { data: enotes = [], isLoading, isFetched: detailsLoaded, isError: enotesError, refetch: refetchEnotes } = useQuery<EnoteRow[]>({
    queryKey: enotesKey,
    queryFn: () => fetchDetailsRows(estimateId),
  });
  const { data: serverCounts = {} } = useQuery<Record<string, number>>({
    queryKey: ["/api/estimates", estimateId, "enotes", "attachment-counts"],
    queryFn: () => fetchJson<Record<string, number>>(`/api/estimates/${estimateId}/enotes/attachment-counts`),
    enabled: detailsLoaded,
  });
  const layoutKey = ["/api/estimates", estimateId, "details-layout"];
  const { data: layoutData } = useQuery<LayoutResponse>({
    queryKey: layoutKey,
    queryFn: () => fetchJson<LayoutResponse>(`/api/estimates/${estimateId}/details-layout`),
    staleTime: 60_000,
    enabled: detailsLoaded,
  });
  const layout = useMemo(() => layoutData?.layout ?? defaultLayout(), [layoutData]);
  const catStateKey = ["/api/estimates", estimateId, "enotes", "category-state"];
  const { data: catState = [] } = useQuery<CategoryState[]>({
    queryKey: catStateKey,
    queryFn: () => fetchJson<CategoryState[]>(`/api/estimates/${estimateId}/enotes/category-state`),
    enabled: detailsLoaded,
  });
  const catFlags = useMemo(() => new Map(catState.map(c => [c.groupName, c.isRequired])), [catState]);
  const source = layoutData?.source ?? { kind: "company" as const };
  // By key, so the options come in the same trip as the category.
  const { data: statusCategory } = useQuery<{ options?: FieldOption[] } | null>({
    queryKey: ["/api/field-categories/by-key/enote.status"],
    queryFn: async () => {
      const r = await fetch("/api/field-categories/by-key/enote.status", { credentials: "include" });
      return r.ok ? r.json() : null;
    },
    enabled: detailsLoaded,
  });
  const enoteStatusOptions = statusCategory?.options ?? [];
  const { data: templateSets = [] } = useQuery<Array<{ id: string; name: string; isDefault?: boolean }>>({
    queryKey: ["/api/enote-template-sets"],
    enabled: detailsLoaded,
  });
  const allKeys = useMemo(() => layout.columns.map(c => c.key), [layout]);
  const [pref, setPref] = useDetailsUserPref(allKeys);

  const effectiveCounts = useMemo(() => ({ ...serverCounts, ...attachmentCounts }), [serverCounts, attachmentCounts]);

  // ── Columns on my sheet ──────────────────────────────────────────────────────
  const shown = useMemo(() => visibleColumns(layout, pref), [layout, pref]);
  const itemCol = shown.find(c => c.key === PINNED_LEFT) ?? layout.columns.find(c => c.key === PINNED_LEFT)!;
  const doneCol = shown.find(c => c.key === PINNED_RIGHT);
  const middle = useMemo(() => shown.filter(c => !isPinned(c.key)), [shown]);
  /** The cells after Item, in order: the middle, then Done. (Keyboard nav uses this.) */
  const cellCols = useMemo(() => (doneCol ? [...middle, doneCol] : middle), [middle, doneCol]);
  const spans = useMemo(() => bandSpans(middle, layout.bands), [middle, layout.bands]);
  /** First column of each band after the first: the 1px divider sits on its left. */
  const dividerKeys = useMemo(() => new Set(spans.slice(1).map(s => middle[s.start]?.key).filter(Boolean) as string[]), [spans, middle]);
  const prefWithDrag = useMemo(
    () => (dragWidth ? { ...pref, widths: { ...pref.widths, [dragWidth.key]: dragWidth.width } } : pref),
    [pref, dragWidth],
  );
  const gridTemplate = useMemo(
    () => [itemCol, ...cellCols].map(c => columnTrack(c, prefWithDrag)).join(" "),
    [itemCol, cellCols, prefWithDrag],
  );
  const hasBands = spans.some(s => s.id);
  const requiredLabel = columnLabel(layout, "required");
  const doneLabel = columnLabel(layout, "done");

  // ── Company layout (admins) ────────────────────────────────────────────────
  const layoutScope = source.kind === "template" ? source.setId : "company";
  const layoutError = (e: unknown) => toast({
    title: "Couldn't change the layout",
    description: String((e as Error)?.message ?? "").startsWith("403") ? "Only people who can manage templates can change the company layout." : undefined,
    variant: "destructive",
  });
  /**
   * One layout change at a time (scope): each works from the latest saved
   * layout, so a band made a moment ago has its real id by the next change.
   */
  const saveLayout = useMutation({
    scope: { id: "details-layout" },
    mutationFn: async (change: (l: DetailsLayout) => DetailsLayout) => {
      const base = queryClient.getQueryData<LayoutResponse>(layoutKey)?.layout ?? layout;
      return apiRequest("/api/details-layout", "PUT", { layout: change(base), scope: layoutScope }) as Promise<LayoutResponse>;
    },
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: layoutKey });
      const prev = queryClient.getQueryData<LayoutResponse>(layoutKey);
      if (prev) queryClient.setQueryData<LayoutResponse>(layoutKey, { ...prev, layout: change(prev.layout) });
      return { prev };
    },
    onSuccess: (res) => {
      if (res?.layout) queryClient.setQueryData<LayoutResponse>(layoutKey, { layout: res.layout, source });
      // Other open estimates read the same company layout.
      queryClient.invalidateQueries({
        predicate: q => q.queryKey[0] === "/api/estimates" && q.queryKey[2] === "details-layout" && q.queryKey[1] !== estimateId,
      });
    },
    onError: (e, _c, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(layoutKey, ctx.prev);
      layoutError(e);
    },
  });
  const changeLayout = (change: (l: DetailsLayout) => DetailsLayout) => { if (admin) saveLayout.mutate(change); };
  const invalidateLayouts = () => queryClient.invalidateQueries({
    predicate: q => (q.queryKey[0] === "/api/estimates" && q.queryKey[2] === "details-layout") || q.queryKey[0] === "/api/detail-field-defs",
  });
  const addColumn = useMutation({
    mutationFn: (p: NewProperty) =>
      apiRequest("/api/detail-field-defs", "POST", { label: p.label, type: p.type, options: p.options, groupId: p.groupId?.startsWith("new:") ? null : p.groupId }),
    onSuccess: () => invalidateLayouts(),
    onError: layoutError,
  });
  const updateColumnType = useMutation({
    mutationFn: ({ id, type, options }: { id: string; type: string; options: unknown[] }) =>
      apiRequest(`/api/detail-field-defs/${id}`, "PATCH", { type, options }),
    onSuccess: () => invalidateLayouts(),
    onError: layoutError,
  });
  const removeColumn = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/detail-field-defs/${id}`, "DELETE"),
    onSuccess: () => invalidateLayouts(),
    onError: layoutError,
  });

  const visibleKeySet = useMemo(() => new Set(middle.map(c => c.key)), [middle]);
  const colActions: ColumnActions = {
    canManage,
    readOnly,
    bands: layout.bands,
    pref,
    onRename: (key, label) => changeLayout(l => renameColumn(l, key, label)),
    onChangeType: (key, type, options) => updateColumnType.mutate({ id: key, type, options }),
    onSetBand: (key, groupId) => changeLayout(l => setColumnBand(l, key, groupId)),
    onHideForMe: (key, hide) => {
      const col = layout.columns.find(c => c.key === key);
      if (col) setPref(toggleUserColumn(col, pref, !hide));
    },
    onHideForEveryone: (key, hidden) => changeLayout(l => setColumnHidden(l, key, hidden)),
    onMove: (key, dir) => changeLayout(l => moveColumn(l, key, dir, visibleKeySet)),
    onResetWidth: (key) => {
      const widths = { ...pref.widths };
      delete widths[key];
      setPref({ ...pref, widths });
    },
    onSetDefaultWidth: (key) => {
      const w = pref.widths[key];
      if (w == null) return;
      changeLayout(l => setColumnWidth(l, key, w));
      const widths = { ...pref.widths };
      delete widths[key];
      setPref({ ...pref, widths });
    },
    onDelete: (key) => removeColumn.mutate(key),
  };

  // ── Row mutations ──────────────────────────────────────────────────────────
  const writeError = (e: unknown, fallback: string) => toast({
    title: isLockedError(e) ? "This estimate is locked" : fallback,
    description: isLockedError(e) ? "Unlock it to change its Details." : undefined,
    variant: "destructive",
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<EnoteRow> }) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/${id}`, "PATCH", data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: enotesKey });
      const prev = queryClient.getQueryData<EnoteRow[]>(enotesKey);
      queryClient.setQueryData<EnoteRow[]>(enotesKey, old => old?.map(r => r.id === id ? { ...r, ...data } : r) ?? []);
      return { prev };
    },
    onError: (e, _v, ctx) => {
      queryClient.setQueryData(enotesKey, ctx?.prev);
      writeError(e, "Save failed");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
  });
  const update = useCallback((id: string, data: Partial<EnoteRow>) => {
    if (readOnly) return;
    updateMutation.mutate({ id, data });
  }, [updateMutation, readOnly]);

  const createMutation = useMutation({
    scope: { id: `details-create-${estimateId}` },
    mutationFn: (data: Partial<EnoteRow>) => apiRequest(`/api/estimates/${estimateId}/enotes`, "POST", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
    onError: (e) => writeError(e, "Failed to add"),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/estimates/${estimateId}/enotes/${id}`, "DELETE"),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: enotesKey });
      const prev = queryClient.getQueryData<EnoteRow[]>(enotesKey);
      queryClient.setQueryData<EnoteRow[]>(enotesKey, old => old?.filter(r => r.id !== id) ?? []);
      return { prev };
    },
    onError: (e, _v, ctx) => {
      queryClient.setQueryData(enotesKey, ctx?.prev);
      if (isLastRowError(e)) toast({ title: "Delete failed", description: LAST_ROW_HELP, variant: "destructive" });
      else writeError(e, "Delete failed");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
  });

  // ── Templates ──────────────────────────────────────────────────────────────
  const saveAsTemplateMutation = useMutation({
    mutationFn: (name: string) => apiRequest(`/api/estimates/${estimateId}/save-as-enote-template`, "POST", { name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
      toast({ title: "Template saved", description: `"${saveTemplateName}" saved with this checklist and its columns` });
      setSaveTemplateOpen(false);
      setSaveTemplateName("");
    },
    onError: (e) => toast({
      title: "Save failed",
      description: String((e as Error)?.message ?? "").includes("403") ? "Only people who can manage templates can save one." : undefined,
      variant: "destructive",
    }),
  });
  const applyTemplateMutation = useMutation({
    mutationFn: ({ templateSetId, replaceExisting }: { templateSetId: string; replaceExisting: boolean }) =>
      apiRequest(`/api/estimates/${estimateId}/apply-enote-template/${templateSetId}`, "POST", { replaceExisting }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: enotesKey });
      queryClient.invalidateQueries({ queryKey: layoutKey });
      toast({ title: "Template applied" });
      setApplyTemplateOpen(false);
      setSelectedTemplateSetId("");
    },
    onError: (e) => writeError(e, "Apply failed"),
  });
  /** The empty state's button: the company's Default checklist. */
  const applyDefaultMutation = useMutation({
    mutationFn: () => apiRequest(`/api/estimates/${estimateId}/enotes/apply-default`, "POST"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: enotesKey });
      queryClient.invalidateQueries({ queryKey: layoutKey });
    },
    onError: (e) => writeError(e, "Couldn't apply the default checklist"),
  });
  const openApply = () => {
    setSelectedTemplateSetId(templateSets.find(t => t.isDefault)?.id ?? templateSets[0]?.id ?? "");
    setApplyReplaceExisting(enotes.length ? "merge" : "replace");
    setApplyTemplateOpen(true);
  };

  // ── Categories ─────────────────────────────────────────────────────────────
  // r8: a category can exist before it has an item (its Required flag is stored).
  const categoryNames = useMemo(() => {
    const names = Array.from(new Set(enotes.map(r => r.groupName)));
    for (const c of catState) if (!names.includes(c.groupName)) names.push(c.groupName);
    return names;
  }, [enotes, catState]);
  const rowsByCat = useMemo(() => {
    const m = new Map<string, EnoteRow[]>();
    for (const r of enotes) m.set(r.groupName, [...(m.get(r.groupName) ?? []), r]);
    return m;
  }, [enotes]);
  /** r8 B: the stored flag wins; with none, the r7 rule (see detailCategoryRequired). */
  const isCatRequired = useCallback((c: string) => detailCategoryRequired(rowsByCat.get(c) ?? [], catFlags.get(c)), [rowsByCat, catFlags]);
  const requiredCats = useMemo(() => categoryNames.filter(isCatRequired), [categoryNames, isCatRequired]);
  const notRequiredCats = useMemo(() => categoryNames.filter(c => !isCatRequired(c)), [categoryNames, isCatRequired]);
  const effectiveCategory = selectedCategory && categoryNames.includes(selectedCategory)
    ? selectedCategory
    : requiredCats[0] ?? categoryNames[0] ?? "";
  const searching = search.trim().length > 0;
  const categoryItems = useMemo(() => {
    if (!searching) return rowsByCat.get(effectiveCategory) ?? [];
    const q = search.trim().toLowerCase();
    return enotes.filter(r => [r.categoryName, r.groupName, r.brainstormNotes, r.estimatorNotes, r.revisitReason,
      ...Object.values(r.customFields ?? {}).filter(v => typeof v === "string")]
      .some(v => typeof v === "string" && v.toLowerCase().includes(q)));
  }, [rowsByCat, effectiveCategory, searching, search, enotes]);
  // r8 A3: the toolbar and rail counts are over required categories only.
  const reqProgress = useMemo(() => requiredProgress(rowsByCat, isCatRequired), [rowsByCat, isCatRequired]);
  const catProgress = detailProgress(rowsByCat.get(effectiveCategory) ?? []);
  /** r8 B3: a Not required category opens greyed and read-only until it's marked required. */
  const catOff = !searching && !!effectiveCategory && !isCatRequired(effectiveCategory);
  const sheetReadOnly = readOnly || catOff;
  const nextCat = nextCategory(requiredCats, effectiveCategory);
  useEffect(() => { if (notRequiredCats.includes(effectiveCategory)) setNotRequiredOpen(true); }, [effectiveCategory, notRequiredCats]);

  const goNext = useCallback(() => {
    if (!nextCat) return;
    setSearch("");
    setSelectedCategory(nextCat);
    setEditingNote(null);
    requestAnimationFrame(() => gridBodyRef.current?.scrollTo({ top: 0 }));
  }, [nextCat]);

  // Ctrl/⌘+Enter: next category — only while this tab is on screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.defaultPrevented) return;
      const root = rootRef.current;
      if (!root || root.offsetParent === null) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("[role=dialog]")) return;
      // r8 D7: works while typing in the sheet too (what you typed is saved first).
      if (t?.closest?.("[contenteditable=true],input,textarea") && !root.contains(t)) return;
      e.preventDefault();
      if (t && root.contains(t)) t.blur();
      goNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goNext]);

  // ── Row helpers ────────────────────────────────────────────────────────────
  const duplicateRow = useCallback((row: EnoteRow) => {
    const { id: _id, estimateId: _e, sortOrder: _s, completedAt: _ca, completedBy: _cb, ...fields } = row as any;
    createMutation.mutate({ ...fields, completed: false, isCustom: true });
  }, [createMutation]);
  const moveRow = useCallback((row: EnoteRow, groupName: string) => {
    update(row.id, { groupName });
    toast({ title: `Moved to ${groupName}` });
  }, [update, toast]);
  const setCustom = (row: EnoteRow, defId: string, value: unknown) => {
    const current = (row.customFields ?? {}) as Record<string, unknown>;
    update(row.id, { customFields: { ...current, [defId]: value } });
  };

  // ── Drag to reorder ────────────────────────────────────────────────────────
  const rowDragSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const reorderMutation = useMutation({
    mutationFn: ({ updates }: { updates: { id: string; sortOrder: number }[]; next: EnoteRow[] }) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/reorder`, "PATCH", { updates }),
    onMutate: async ({ next }) => {
      await queryClient.cancelQueries({ queryKey: enotesKey });
      const prev = queryClient.getQueryData<EnoteRow[]>(enotesKey);
      queryClient.setQueryData<EnoteRow[]>(enotesKey, next);
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(enotesKey, ctx.prev);
      writeError(e, "Couldn't save the new order");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
  });
  /** Rows shuffle among the slots their category already holds (see #533). */
  const handleRowDragEnd = ({ active, over }: DragEndEvent) => {
    if (readOnly || searching || !over || active.id === over.id) return;
    const slots = enotes.map((r, i) => (r.groupName === effectiveCategory ? i : -1)).filter(i => i >= 0);
    const group = slots.map(i => enotes[i]);
    const from = group.findIndex(r => r.id === active.id);
    const to = group.findIndex(r => r.id === over.id);
    if (from < 0 || to < 0) return;
    const moved = arrayMove(group, from, to);
    const list = enotes.slice();
    slots.forEach((slot, i) => { list[slot] = moved[i]; });
    const next = list.map((r, i) => (r.sortOrder === i ? r : { ...r, sortOrder: i }));
    const updates = next.filter((r, i) => r !== list[i]).map(r => ({ id: r.id, sortOrder: r.sortOrder }));
    lastSelectedIdx.current = null;
    if (updates.length > 0) reorderMutation.mutate({ updates, next });
  };

  // ── Bulk selection ─────────────────────────────────────────────────────────
  useEffect(() => { setSelected(new Set()); lastSelectedIdx.current = null; }, [effectiveCategory, searching]);
  const visibleIds = useMemo(() => categoryItems.map(r => r.id), [categoryItems]);
  const selectedRows = useMemo(() => categoryItems.filter(r => selected.has(r.id)), [categoryItems, selected]);
  const clearSelection = useCallback(() => { setSelected(new Set()); lastSelectedIdx.current = null; }, []);
  const onSelectClick = (e: React.MouseEvent, rowIdx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const id = visibleIds[rowIdx];
    setSelected(prev => {
      const next = new Set(prev);
      const from = lastSelectedIdx.current;
      if (e.shiftKey && from !== null && from !== rowIdx) {
        const [a, b] = from < rowIdx ? [from, rowIdx] : [rowIdx, from];
        for (let i = a; i <= b; i++) next.add(visibleIds[i]);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastSelectedIdx.current = rowIdx;
  };
  const toggleSelectAll = () => {
    const state = selectAllState(selected, visibleIds);
    setSelected(state === true ? new Set() : new Set(visibleIds));
  };

  type BulkBody =
    | { action: "update"; ids: string[]; changes: Partial<EnoteRow>; label?: string; keepSelection?: boolean }
    | { action: "delete" | "duplicate"; ids: string[]; label?: string; keepSelection?: boolean };
  const bulkMutation = useMutation({
    // r8: one at a time, so an Undo can never land before the change it undoes.
    scope: { id: `details-bulk-${estimateId}` },
    mutationFn: ({ label: _l, keepSelection: _k, ...body }: BulkBody) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/bulk-action`, "POST", body) as Promise<{ count: number }>,
    onMutate: async (body) => {
      if (body.action !== "update") return {};
      await queryClient.cancelQueries({ queryKey: enotesKey });
      const prev = queryClient.getQueryData<EnoteRow[]>(enotesKey);
      const ids = new Set(body.ids);
      queryClient.setQueryData<EnoteRow[]>(enotesKey, old => old?.map(r => (ids.has(r.id) ? { ...r, ...body.changes } : r)) ?? []);
      return { prev };
    },
    onSuccess: (res, body) => {
      const n = res?.count ?? body.ids.length;
      const rows = (k: number) => `${k} row${k === 1 ? "" : "s"}`;
      if (body.keepSelection) {
        if (body.label) toast({ title: body.label });
      } else if (body.action === "delete") {
        toast({ title: `Deleted ${rows(n)}` });
        clearSelection();
      } else if (body.action === "duplicate") {
        toast({ title: `Duplicated ${rows(n)}`, description: "The copies are at the bottom of this category." });
        clearSelection();
      } else if (body.action === "update" && body.changes.groupName) {
        toast({ title: `Moved ${rows(n)} to ${body.changes.groupName}` });
        clearSelection();
      } else setBulkNote(body.label ?? `Updated ${rows(n)}`);
    },
    onError: (e, _b, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(enotesKey, ctx.prev);
      if (isLastRowError(e)) {
        toast({ title: "Nothing deleted", description: LAST_ROW_HELP, variant: "destructive" });
        return;
      }
      if (isLockedError(e)) return writeError(e, "");
      toast({ title: "Couldn't update the selected rows", description: "Nothing was changed. Try again.", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
  });
  const bulkUpdate = (changes: Partial<EnoteRow>, label: string) =>
    bulkMutation.mutate({ action: "update", ids: selectedRows.map(r => r.id), changes, label });
  /** r8 B1: the category's Required chip, saved per estimate. Rows keep their own ticks. */
  const catStateMutation = useMutation({
    mutationFn: (b: CategoryState) => apiRequest(`/api/estimates/${estimateId}/enotes/category-state`, "PUT", b),
    onMutate: async (b) => {
      await queryClient.cancelQueries({ queryKey: catStateKey });
      const prev = queryClient.getQueryData<CategoryState[]>(catStateKey);
      queryClient.setQueryData<CategoryState[]>(catStateKey, old => [...(old ?? []).filter(c => c.groupName !== b.groupName), b]);
      return { prev };
    },
    onError: (e, _b, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(catStateKey, ctx.prev);
      writeError(e, "Couldn't change the category");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: catStateKey }),
  });
  /**
   * r10 §1: the rail's bulk Mark not required / Mark required — ONE request
   * (PUT …/category-state/bulk) for the whole selection, one toast.
   */
  const railSelection = useRailSelection();
  const catBulkMutation = useMutation({
    mutationFn: (b: { groupNames: string[]; isRequired: boolean }) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/category-state/bulk`, "PUT", b),
    onMutate: async ({ groupNames, isRequired }) => {
      await queryClient.cancelQueries({ queryKey: catStateKey });
      const prev = queryClient.getQueryData<CategoryState[]>(catStateKey);
      const names = new Set(groupNames);
      queryClient.setQueryData<CategoryState[]>(catStateKey, old => [
        ...(old ?? []).filter(c => !names.has(c.groupName)),
        ...groupNames.map(groupName => ({ groupName, isRequired })),
      ]);
      return { prev };
    },
    onSuccess: (_r, { groupNames, isRequired }) => {
      const n = groupNames.length;
      const what = `${n} categor${n === 1 ? "y" : "ies"}`;
      toast({ title: isRequired ? `${what} back in the sweep` : `${what} marked not ${requiredLabel.toLowerCase()}` });
    },
    onError: (e, _b, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(catStateKey, ctx.prev);
      writeError(e, "Couldn't change those categories");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: catStateKey }),
  });
  /**
   * r9 §1.3: tick an item Required / Not required. The group follows its
   * items, so a stored group flag that now disagrees is brought into line in
   * the same gesture (see groupFlagAfterItemTick). Only on a user's tick.
   */
  const tickRequired = (row: EnoteRow, on: boolean) => {
    if (readOnly) return;
    update(row.id, on ? { required: true } : { required: false, completed: false });
    const after = (rowsByCat.get(row.groupName) ?? []).map(r => r.id === row.id ? { ...r, required: on } : r);
    const next = groupFlagAfterItemTick(after, catFlags.get(row.groupName), on);
    if (next !== null) catStateMutation.mutate({ groupName: row.groupName, isRequired: next });
  };
  const setCategoryRequired = (cat: string, required: boolean) => {
    if (readOnly) return;
    catStateMutation.mutate({ groupName: cat, isRequired: required });
    toast({ title: required ? `${cat} is back in the sweep` : `${cat} marked not ${requiredLabel.toLowerCase()}` });
  };
  /** r8 A2: tick Done on every item in a category — one write, one Undo. */
  const markAllDone = (cat: string) => {
    if (readOnly) return;
    const plan = markAllDonePlan(rowsByCat.get(cat) ?? []);
    if (!plan.ids.length) { toast({ title: `Everything in ${cat} is already ${doneLabel.toLowerCase()}` }); return; }
    const n = plan.ids.length;
    // The rows change at once (optimistic), so the toast does too; a failure puts them back and says so.
    bulkMutation.mutate({ action: "update", ids: plan.ids, changes: { required: true, completed: true }, keepSelection: true });
    toast({
        title: `${n} item${n === 1 ? "" : "s"} marked ${doneLabel.toLowerCase()}`,
        action: (
          <ToastAction altText="Undo" onClick={() => plan.undo.forEach(u => bulkMutation.mutate({ action: "update", ids: u.ids, changes: u.changes, keepSelection: true }))} data-testid="details-mark-all-done-undo">
            Undo
          </ToastAction>
        ),
    });
  };
  const clearDone = (cat: string) => {
    if (readOnly) return;
    const ids = (rowsByCat.get(cat) ?? []).filter(r => r.completed).map(r => r.id);
    if (!ids.length) return;
    bulkMutation.mutate({ action: "update", ids, changes: { completed: false }, keepSelection: true });
    toast({
      title: `Cleared ${ids.length} ${doneLabel.toLowerCase()}`,
      action: <ToastAction altText="Undo" onClick={() => bulkMutation.mutate({ action: "update", ids, changes: { completed: true }, keepSelection: true })}>Undo</ToastAction>,
    });
  };
  /** The category ⋯ menu (rail and sheet header). */
  const categoryMenuItems = (cat: string) => {
    const req = isCatRequired(cat);
    const rows = rowsByCat.get(cat) ?? [];
    return (
      <>
        {req && (
          <>
            <DropdownMenuItem className="text-xs gap-2" onSelect={() => markAllDone(cat)} disabled={!rows.some(r => r.categoryName?.trim())} data-testid={`details-mark-all-done-${cat}`}>
              <Check className="h-3.5 w-3.5" /> Mark all {doneLabel.toLowerCase()}
            </DropdownMenuItem>
            <DropdownMenuItem className="text-xs gap-2" onSelect={() => clearDone(cat)} disabled={!rows.some(r => r.completed)} data-testid={`details-clear-done-${cat}`}>
              <RotateCcw className="h-3.5 w-3.5" /> Clear {doneLabel.toLowerCase()}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {req ? (
          <DropdownMenuItem className="text-xs gap-2" onSelect={() => setCategoryRequired(cat, false)} data-testid={`details-category-not-required-${cat}`}>
            <MinusCircle className="h-3.5 w-3.5" /> Mark not {requiredLabel.toLowerCase()}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem className="text-xs gap-2" onSelect={() => setCategoryRequired(cat, true)} data-testid={`details-category-required-${cat}`}>
            <CheckCircle2 className="h-3.5 w-3.5" /> Mark {requiredLabel.toLowerCase()}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="text-xs gap-2" onSelect={() => railSelection.start(cat)} data-testid={`details-category-select-multiple-${cat}`}>
          <ListChecks className="h-3.5 w-3.5" /> Select multiple
        </DropdownMenuItem>
      </>
    );
  };
  const deleteNoteFor = (rows: EnoteRow[]): string | undefined => {
    if (rows.length === 0) return undefined;
    const files = rows.reduce((n, r) => n + (effectiveCounts[r.id] ?? 0), 0);
    const inCategory = enotes.filter(r => r.groupName === rows[0].groupName).length;
    return [
      files > 0 ? `${files} attachment${files === 1 ? "" : "s"} will go too.` : "",
      rows.length === inCategory ? `This also removes the category "${rows[0].groupName}".` : "",
    ].filter(Boolean).join(" ") || undefined;
  };
  const isLastRowError = (e: unknown) => String((e as Error)?.message ?? "").includes("Keep at least one row");
  const LAST_ROW_HELP = "Keep at least one row. To start again, apply a template with Replace.";

  // ── Keyboard navigation (arrows / Tab between cells; Enter opens a note) ────
  const gridBodyRef = useRef<HTMLDivElement>(null);
  const focusGridCell = useCallback((coord: GridCoord) => {
    gridBodyRef.current?.querySelector<HTMLElement>(`[data-cell-row="${coord.row}"][data-cell-col="${coord.col}"]`)?.focus();
  }, []);
  const nav = useGridNavigation({
    getDimensions: () => ({ rows: categoryItems.length, cols: cellCols.length }),
    focusCell: focusGridCell,
    beginEdit: (coord) => {
      if (sheetReadOnly) return false;
      const row = categoryItems[coord.row];
      const col = cellCols[coord.col];
      if (!row || !col) return false;
      if (col.type === "text" || col.type === "longtext") { setEditingNote({ rowId: row.id, propId: col.key }); return true; }
      const cell = gridBodyRef.current?.querySelector<HTMLElement>(`[data-cell-row="${coord.row}"][data-cell-col="${coord.col}"] button, [data-cell-row="${coord.row}"][data-cell-col="${coord.col}"] input`);
      if (cell) { cell.focus(); cell.click(); return true; }
      return false;
    },
  });

  const addCategory = () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed || readOnly) return;
    if (categoryNames.includes(trimmed)) {
      setSelectedCategory(trimmed);
      setNewCategoryName("");
      return;
    }
    // r8 D6: a new category is a stored flag, never a blank row.
    catStateMutation.mutate({ groupName: trimmed, isRequired: true }, {
      onSuccess: () => { setSelectedCategory(trimmed); setNewCategoryName(""); requestAnimationFrame(() => focusFastEntry(gridBodyRef.current, 0, 0)); },
    });
  };
  /** r8 D3: the ghost row. Blank never saves (InlineText won't call this with ""). */
  const addItem = (name: string) => {
    if (!effectiveCategory || sheetReadOnly || !name.trim()) return;
    createMutation.mutate({ groupName: effectiveCategory, categoryName: name.trim(), isCustom: true, required: !catOff });
  };
  /** r8 D5: several pasted lines → one row each, in ONE request. */
  const batchMutation = useMutation({
    scope: { id: `details-create-${estimateId}` },
    mutationFn: (b: { groupName: string; names: string[] }) => apiRequest(`/api/estimates/${estimateId}/enotes/batch`, "POST", b),
    onSuccess: (_r, b) => {
      queryClient.invalidateQueries({ queryKey: enotesKey });
      toast({ title: `Added ${b.names.length} item${b.names.length === 1 ? "" : "s"}` });
    },
    onError: (e) => writeError(e, "Couldn't add the items"),
  });
  const pasteLines = (lines: string[]) => {
    if (!effectiveCategory || sheetReadOnly || lines.length === 0) return;
    batchMutation.mutate({ groupName: effectiveCategory, names: lines });
  };
  /** r8 D6: clearing a name never saves a blank — it asks, with Delete on the toast. */
  const askDeleteBlank = (row: EnoteRow) => toast({
    title: "Delete this item?",
    description: `"${row.categoryName}" was kept. Delete it if you meant to.`,
    action: <ToastAction altText="Delete item" onClick={() => deleteMutation.mutate(row.id)} data-testid="details-delete-blank">Delete</ToastAction>,
  });
  /** r8 D1/D2: Enter → down to the next row's Items cell; Tab / Shift+Tab across. col -1 = Items. */
  const goToCell = (rowIdx: number, colIdx: number) => {
    if (colIdx < 0) { focusFastEntry(gridBodyRef.current, rowIdx, 0); return; }
    const col = cellCols[colIdx];
    const row = categoryItems[rowIdx];
    if (!col || !row) return;
    nav.setActive({ row: rowIdx, col: colIdx });
    if (!sheetReadOnly && (col.type === "text" || col.type === "longtext")) setEditingNote({ rowId: row.id, propId: col.key });
  };
  const fastNav = (rowIdx: number, colIdx: number, dir: FastNav) => {
    if (dir === "down") requestAnimationFrame(() => focusFastEntry(gridBodyRef.current, rowIdx + 1, 0));
    else requestAnimationFrame(() => goToCell(rowIdx, dir === "right" ? colIdx + 1 : colIdx - 1));
  };

  // ── Cells ──────────────────────────────────────────────────────────────────
  const renderCell = (col: DetailsColumn, row: EnoteRow, rowIdx: number, colIdx: number) => {
    const editing = editingNote?.rowId === row.id && editingNote.propId === col.key;
    const noteEditing = (on: boolean) => setEditingNote(on && !sheetReadOnly ? { rowId: row.id, propId: col.key } : null);
    const testId = `details-${col.key}-${row.id}`;
    const off = sheetReadOnly;
    const noteKeys = {
      onEnter: () => fastNav(rowIdx, colIdx, "down"),
      onTab: (back: boolean) => fastNav(rowIdx, colIdx, back ? "left" : "right"),
    };

    if (!col.builtIn) {
      const value = ((row.customFields ?? {}) as Record<string, unknown>)[col.key];
      switch (col.type) {
        case "checkbox":
          return <TickCell checked={value === true} onChange={v => setCustom(row, col.key, v)} label={col.label} testId={testId} disabled={off} />;
        case "date":
          return <DateCell value={typeof value === "string" ? value : null} onSave={v => setCustom(row, col.key, v)} testId={testId} disabled={off} />;
        case "number":
          return <NumberCell value={value} onSave={v => setCustom(row, col.key, v)} testId={testId} disabled={off} />;
        case "person":
          return <PersonCell value={value} team={team} onSave={v => setCustom(row, col.key, v)} testId={testId} disabled={off} />;
        case "select":
          return <SelectCell value={value} options={col.options} onSave={v => setCustom(row, col.key, v)} testId={testId} disabled={off} />;
        case "url":
          return <UrlCell value={value} onSave={v => setCustom(row, col.key, v)} testId={testId} disabled={off} />;
        default:
          return (
            <NoteCell
              value={typeof value === "string" ? value : null}
              placeholder="Add…"
              onSave={v => setCustom(row, col.key, v)}
              testId={testId}
              disabled={off}
              editing={editing}
              onEditingChange={noteEditing}
              {...noteKeys}
            />
          );
      }
    }

    if (col.key === "required") {
      const on = row.required !== false; // r8 E2: null counts as required
      return (
        <TickCell
          checked={on}
          onChange={v => tickRequired(row, v)}
          label={col.label}
          title={on ? `${col.label} — untick if this isn't in the job` : `Not ${col.label.toLowerCase()}`}
          testId={`button-required-${row.id}`}
          disabled={readOnly}
        />
      );
    }
    if (col.key === "done") {
      const on = detailTickOf(row) === "completed";
      return (
        <TickCell
          checked={on}
          onChange={v => update(row.id, v ? { required: true, completed: true } : { completed: false })}
          label={col.label}
          title={on ? doneTitle(row.completedBy, row.completedAt, team) : `Tick when ${col.label.toLowerCase()}`}
          testId={`button-done-${row.id}`}
          disabled={off}
        />
      );
    }
    if (TICK_FIELD[col.key]) {
      const f = TICK_FIELD[col.key];
      return <TickCell checked={row[f] === true} onChange={v => update(row.id, { [f]: v } as Partial<EnoteRow>)} label={col.label} testId={testId} disabled={off} />;
    }
    if (NOTE_FIELD[col.key]) {
      const f = NOTE_FIELD[col.key];
      return (
        <NoteCell
          value={(row[f] as string | null) ?? null}
          placeholder={col.key === "revisitReason" ? "Why…" : "Add notes…"}
          onSave={v => update(row.id, { [f]: v } as Partial<EnoteRow>)}
          testId={testId}
          disabled={off}
          editing={editing}
          onEditingChange={noteEditing}
          {...noteKeys}
        />
      );
    }
    if (col.key === "rfqDate") {
      return <DateCell value={row.rfqDate} onSave={v => update(row.id, { rfqDate: v })} testId={testId} disabled={off} />;
    }
    if (col.key === "status") {
      if (off) {
        const o = enoteStatusOptions.find(x => x.key === row.status);
        return <div className="py-1.5 text-[12px]" style={o ? { color: o.color } : undefined}>{o?.name ?? ""}</div>;
      }
      return (
        <div className="pt-1">
          <StatusPill value={row.status} options={enoteStatusOptions} onChange={key => update(row.id, { status: key })} />
        </div>
      );
    }
    return null;
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  if (isLoading) return <TableSkeleton rows={6} testId="details-skeleton" />;

  if (enotesError) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 p-8 text-sm" data-testid="details-load-error">
        <span className="text-muted-foreground">Couldn't load the Details.</span>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => refetchEnotes()}>Try again</Button>
      </div>
    );
  }

  const templateDialogs = (
    <>
      <Dialog open={saveTemplateOpen} onOpenChange={setSaveTemplateOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Save as checklist template</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Saves these categories and items, with their Required, RFI, RFQ and Labour ticks and estimator notes, as a template for other estimates.
            </p>
            <div className="space-y-1.5">
              <Label className="text-xs">Template name</Label>
              <Input
                autoFocus
                placeholder="e.g. Standard residential build"
                value={saveTemplateName}
                onChange={e => setSaveTemplateName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && saveTemplateName.trim() && !saveAsTemplateMutation.isPending) saveAsTemplateMutation.mutate(saveTemplateName.trim());
                }}
                className="h-8 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setSaveTemplateOpen(false)}>Cancel</Button>
            <Button size="sm" disabled={!saveTemplateName.trim() || saveAsTemplateMutation.isPending} onClick={() => saveAsTemplateMutation.mutate(saveTemplateName.trim())}>
              {saveAsTemplateMutation.isPending ? <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />Saving…</> : <><Save className="w-3 h-3 mr-1.5" />Save template</>}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={applyTemplateOpen} onOpenChange={setApplyTemplateOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Apply a checklist template</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Template</Label>
              <Select value={selectedTemplateSetId} onValueChange={v => { if (v) setSelectedTemplateSetId(v); }}>
                <SelectTrigger data-testid="details-apply-template-select"><SelectValue placeholder="Choose a template…" /></SelectTrigger>
                <SelectContent>
                  {templateSets.map(ts => (
                    <SelectItem key={ts.id} value={ts.id}>{ts.name}{ts.isDefault ? " · Default" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {enotes.length > 0 && (
              <div className="space-y-2">
                <Label className="text-xs">Apply mode</Label>
                <RadioGroup value={applyReplaceExisting} onValueChange={v => setApplyReplaceExisting(v as "replace" | "merge")} className="space-y-1.5">
                  <div className="flex items-start gap-2">
                    <RadioGroupItem value="merge" id="apply-merge" className="mt-0.5" />
                    <div>
                      <Label htmlFor="apply-merge" className="text-sm cursor-pointer font-medium">Add to this checklist</Label>
                      <p className="text-table text-muted-foreground">Keep the current rows and add the template's below them</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <RadioGroupItem value="replace" id="apply-replace" className="mt-0.5" />
                    <div>
                      <Label htmlFor="apply-replace" className="text-sm cursor-pointer font-medium">Replace this checklist</Label>
                      <p className="text-table text-muted-foreground">Remove every current row first, notes and ticks included</p>
                    </div>
                  </div>
                </RadioGroup>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setApplyTemplateOpen(false)}>Cancel</Button>
            <Button
              size="sm"
              disabled={!selectedTemplateSetId || applyTemplateMutation.isPending}
              onClick={() => applyTemplateMutation.mutate({ templateSetId: selectedTemplateSetId, replaceExisting: applyReplaceExisting === "replace" })}
              data-testid="details-apply-template-confirm"
            >
              {applyTemplateMutation.isPending ? <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />Applying…</> : <><BookTemplate className="w-3 h-3 mr-1.5" />Apply</>}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );

  // ── Toolbar (in the estimate's tab row, A1) ─────────────────────────────────
  const pct = reqProgress.total > 0 ? Math.round((reqProgress.done / reqProgress.total) * 100) : 0;
  const toolbar = (
    <div className="flex min-w-0 items-center gap-1.5" data-testid="details-toolbar">
      {enotes.length > 0 && (
        <div className="mr-1 flex items-center gap-2" data-testid="details-progress" title={`${reqProgress.done} of ${reqProgress.total} items in ${requiredLabel.toLowerCase()} categories ${doneLabel.toLowerCase()}`}>
          <span className="whitespace-nowrap text-[12px] text-[#6B6561] dark:text-[#A39E98]">
            Details <span className="tabular-nums text-[#2C2825] dark:text-foreground">{reqProgress.done}/{reqProgress.total}</span> {doneLabel.toLowerCase()}
          </span>
          <span className="h-1 w-16 overflow-hidden rounded-full bg-[#EFECE7] dark:bg-[#36332F]">
            <span className="block h-full rounded-full bg-[#3B8160]" style={{ width: `${pct}%` }} />
          </span>
        </div>
      )}
      {enotes.length > 0 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A39E98]" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => { if (e.key === "Escape") setSearch(""); }}
            placeholder="Search"
            className="h-7 w-36 border-[#E5E2DC] bg-transparent pl-7 text-[12.5px] shadow-none dark:border-[#36332F]"
            data-testid="details-search"
          />
        </div>
      )}
      <Button
        size="sm"
        variant="ghost"
        className={cn("h-7 gap-1.5 px-2 text-[13px] font-normal text-[#6B6561] dark:text-[#A39E98]", propertiesOpen && "bg-[#F2EFEA] text-[#2C2825] dark:bg-[#2E2B28] dark:text-foreground")}
        onClick={() => setPropertiesOpen(o => !o)}
        data-panel-keep-open
        data-testid="details-properties-button"
      >
        <Eye className="h-3.5 w-3.5" /> Properties
      </Button>
      {enotes.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1.5 border-[#E5E2DC] px-2 text-[13px] font-normal dark:border-[#36332F]"
          onClick={goNext}
          disabled={!nextCat}
          title={nextCat ? `Next: ${nextCat} (Ctrl/⌘ + Enter)` : "This is the last category"}
          data-testid="details-next-category"
        >
          Next category
          <kbd className="rounded border border-[#E5E2DC] px-1 text-[10px] text-[#898680] dark:border-[#36332F]">⌘↵</kbd>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-[#6B6561] dark:text-[#A39E98]" aria-label="More" data-testid="details-templates-menu">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem className="text-xs gap-2" onSelect={openApply} disabled={readOnly || templateSets.length === 0} data-testid="details-menu-apply-template">
            <BookTemplate className="h-3.5 w-3.5" /> Apply template…
          </DropdownMenuItem>
          {canManage && (
            <DropdownMenuItem className="text-xs gap-2" onSelect={() => { setSaveTemplateName(""); setSaveTemplateOpen(true); }} disabled={enotes.length === 0} data-testid="details-menu-save-template">
              <Save className="h-3.5 w-3.5" /> Save as template…
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-xs gap-2"
            onSelect={() => setPref(emptyUserPref())}
            disabled={pref.hidden.length + pref.shown.length + Object.keys(pref.widths).length === 0}
            data-testid="details-menu-reset-mine"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset to company layout
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
  const placedToolbar = toolbarSlot
    ? createPortal(toolbar, toolbarSlot)
    : <div className="flex h-10 flex-shrink-0 items-center justify-end border-b border-[#EFECE7] px-3 dark:border-[#36332F]">{toolbar}</div>;

  const lockedLine = readOnly ? (
    <div className="flex flex-shrink-0 items-center gap-1.5 border-b border-[#EFECE7] px-5 py-1.5 text-[12px] text-[#898680] dark:border-[#36332F]" data-testid="details-locked-line">
      <Lock className="h-3 w-3" /> {readOnlyLineText(readOnlyReason)}
    </div>
  ) : null;

  const propertiesPanel = propertiesOpen ? (
    <PropertiesPanel
      columns={layout.columns}
      bands={layout.bands}
      pref={pref}
      canManage={canManage}
      readOnly={readOnly}
      sourceNote={source.kind === "template" ? `Columns from the "${source.name}" template` : null}
      onToggle={col => setPref(toggleUserColumn(col, pref))}
      onReorder={(key, over) => changeLayout(l => reorderColumn(l, key, over))}
      onRenameBand={(id, name) => changeLayout(l => renameBand(l, id, name))}
      onMoveBand={(id, dir) => changeLayout(l => moveBand(l, id, dir))}
      onDeleteBand={id => changeLayout(l => deleteBand(l, id))}
      onAddBand={name => changeLayout(l => addBand(l, name, `new:${Date.now().toString(36)}`))}
      onAddProperty={p => addColumn.mutate(p)}
      onResetMine={() => setPref(emptyUserPref())}
      onClose={() => setPropertiesOpen(false)}
    />
  ) : null;

  // Empty: nothing is created on view — the person chooses (C2: not on a locked/archived one).
  if (categoryNames.length === 0) {
    return (
      <div ref={rootRef} className="relative flex h-full flex-1 flex-col" data-testid="details-empty">
        {placedToolbar}
        {lockedLine}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
          <ListChecks className="h-8 w-8 text-[#A39E98]" />
          {/* r8 E2: a real empty state instead of 0/0. */}
          <div>
            <div className="text-[15px] font-semibold text-[#2C2825] dark:text-foreground" data-testid="details-empty-title">No Details yet</div>
            <p className="mt-1 max-w-sm text-[13px] text-[#6B6561] dark:text-[#A39E98]">
              {readOnly
                ? readOnlyReason === "archived" ? "This estimate is archived, so a template can't be applied." : "This estimate is locked, so a template can't be applied."
                : "Start from your company's Default checklist, or pick another template."}
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" className="h-8 gap-1.5" onClick={() => applyDefaultMutation.mutate()} disabled={readOnly || applyDefaultMutation.isPending} title={readOnly ? (readOnlyReason === "archived" ? "Estimate is archived" : "Estimate is locked") : undefined} data-testid="details-apply-default">
              {applyDefaultMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListChecks className="h-3.5 w-3.5" />}
              Apply template
            </Button>
            {!readOnly && templateSets.length > 1 && (
              <Button size="sm" variant="outline" className="h-8" onClick={openApply} data-testid="details-choose-template">
                Choose a template…
              </Button>
            )}
          </div>
        </div>
        {propertiesPanel}
        {templateDialogs}
      </div>
    );
  }

  // r10 §1: rail select mode (never on a read-only estimate).
  const railSelecting = !readOnly && railSelection.active;
  const railBulk = railBulkActions(railSelection.selected, isCatRequired);
  const applyBulkRequired = (isRequired: boolean) => {
    const groupNames = isRequired ? railBulk.toShow : railBulk.toHide;
    if (!railSelecting || groupNames.length === 0) return;
    catBulkMutation.mutate({ groupNames, isRequired });
    railSelection.cancel();
    // Hidden ones go into the collapsed "Not required" group at the bottom.
    if (!isRequired) setNotRequiredOpen(false);
  };
  const railItem = (cat: string, muted: boolean) => {
    const rows = rowsByCat.get(cat) ?? [];
    const { done, total } = detailProgress(rows);
    const complete = !muted && detailCategoryComplete(rows);
    return (
      <CategoryRailRow
        key={cat}
        name={cat}
        status={muted ? "not_required" : complete ? "complete" : "open"}
        right={`${done}/${total}`}
        selected={!searching && effectiveCategory === cat}
        onSelect={() => { setSearch(""); setSelectedCategory(cat); setEditingNote(null); }}
        testId={`details-category-${cat}`}
        statusTestId={complete ? `details-category-complete-${cat}` : undefined}
        checkbox={railSelecting ? { checked: railSelection.selected.has(cat), onToggle: () => railSelection.toggle(cat) } : undefined}
        menu={!readOnly ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-6 w-6 items-center justify-center rounded text-[#898680] hover:bg-[#E9E5DF] dark:hover:bg-[#36332F]"
                aria-label={`${cat} options`}
                data-testid={`details-category-menu-${cat}`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {categoryMenuItems(cat)}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : undefined}
      />
    );
  };

  // ── Sheet geometry ─────────────────────────────────────────────────────────
  const allCols = [itemCol, ...cellCols];
  const widthOf = (c: DetailsColumn) => prefWithDrag.widths[c.key] ?? c.width ?? defaultWidth(c) ?? FLEX_MIN;
  /** Past this the sheet scrolls sideways, Item and Done staying put (A3). */
  const minSheetWidth = allCols.reduce((n, c) => n + widthOf(c), 0);
  const rowStyle: CSSProperties = { gridTemplateColumns: gridTemplate, minWidth: minSheetWidth };
  const divider = (key: string) => dividerKeys.has(key) && "border-l border-[#EFECE7] dark:border-[#36332F]";
  const alignOf = (c: DetailsColumn) => (c.type === "checkbox" ? "center" : c.type === "number" ? "end" : "start");
  const bulkTicks = (Object.entries(TICK_FIELD) as [string, keyof EnoteRow][]).filter(([k]) => middle.some(c => c.key === k));
  const showStatus = shown.some(c => c.key === "status");
  const headerCell = (c: DetailsColumn, i: number) => (
    <div
      key={c.key}
      className={cn(
        "relative flex h-full min-w-0 items-center px-1",
        divider(c.key),
        c.key === PINNED_RIGHT && "sticky right-0 z-[2] bg-card pr-4",
      )}
    >
      <ColumnHeader
        col={c}
        align={alignOf(c)}
        canMoveLeft={i > 0}
        canMoveRight={i < middle.length - 1}
        actions={colActions}
      />
      {c.key !== PINNED_RIGHT && (
        <ResizeHandle
          onResize={w => setDragWidth({ key: c.key, width: w })}
          onDone={w => { setDragWidth(null); setPref({ ...pref, widths: { ...pref.widths, [c.key]: w } }); }}
        />
      )}
    </div>
  );

  return (
    <div ref={rootRef} className="relative flex h-full flex-col overflow-hidden bg-card" data-testid="estimate-details">
      {placedToolbar}
      {lockedLine}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* r9 §5: the shared rail (CategoryRail), same as Labour's. */}
        <CategoryRail
          requiredLabel={requiredLabel}
          requiredCount={requiredCats.length}
          requiredRight={<span title={`${reqProgress.done} of ${reqProgress.total} ${doneLabel.toLowerCase()}`}>{reqProgress.done}/{reqProgress.total}</span>}
          emptyRequired={<div className="px-2 py-1.5 text-xs text-[#898680]">No group has a {requiredLabel.toLowerCase()} item yet</div>}
          notRequiredCount={notRequiredCats.length}
          notRequiredOpen={notRequiredOpen}
          onToggleNotRequired={() => setNotRequiredOpen(o => !o)}
          notRequiredNote={`Groups with no ${requiredLabel} items. Open one to review or tick items.`}
          notRequiredChildren={notRequiredCats.map(c => railItem(c, true))}
          selection={railSelecting ? {
            count: railSelection.selected.size,
            onSelectAll: () => railSelection.setAll(categoryNames),
            onClear: () => railSelection.setAll([]),
            onCancel: railSelection.cancel,
            actions: (
              <RailBulkButtons
                hideCount={railBulk.toHide.length}
                showCount={railBulk.toShow.length}
                requiredLabel={requiredLabel}
                busy={catBulkMutation.isPending}
                onHide={() => applyBulkRequired(false)}
                onShow={() => applyBulkRequired(true)}
                testIdPrefix="details"
              />
            ),
          } : null}
          testIdPrefix="details"
          footer={!readOnly ? (
            <div className="flex flex-shrink-0 gap-1 border-t border-[#EFECE7] p-2 dark:border-[#36332F]">
              <Input
                value={newCategoryName}
                onChange={e => setNewCategoryName(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") addCategory(); }}
                placeholder="New category…"
                className="h-7 border-0 bg-transparent text-xs shadow-none focus-visible:ring-0"
                data-testid="details-new-category"
              />
              <Button size="icon" variant="ghost" className="h-7 w-7 flex-shrink-0" onClick={addCategory} disabled={!newCategoryName.trim() || createMutation.isPending} aria-label="Add category">
                <Plus className="h-3 w-3" />
              </Button>
            </div>
          ) : undefined}
        >
          {requiredCats.map(c => railItem(c, false))}
        </CategoryRail>

        {/* The sheet */}
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <CategoryHeader
            testIdPrefix="details"
            title={searching ? `Search: ${search.trim()}` : effectiveCategory}
            muted={catOff}
            chip={searching
              ? `${categoryItems.length} item${categoryItems.length === 1 ? "" : "s"}`
              : catOff ? undefined : `${catProgress.done} / ${catProgress.total} ${doneLabel.toLowerCase()}`}
            info={searching ? undefined : DETAILS_INFO}
            extras={!searching && catOff && !readOnly ? (
              <button type="button" className="text-[12px] text-primary underline-offset-2 hover:underline" onClick={() => setCategoryRequired(effectiveCategory, true)} data-testid="details-mark-required-link">
                Mark {requiredLabel.toLowerCase()}
              </button>
            ) : undefined}
            right={!searching && effectiveCategory ? (
              <>
                {!catOff && (
                  <CategoryStatusChip
                    complete={detailCategoryComplete(rowsByCat.get(effectiveCategory) ?? [])}
                    label={detailCategoryComplete(rowsByCat.get(effectiveCategory) ?? []) ? "Complete" : "Not complete"}
                    title={`Complete when every ${requiredLabel.toLowerCase()} item is ticked ${doneLabel}`}
                    testId="details-category-status"
                  />
                )}
                <CategoryRequiredChip
                  required={!catOff}
                  onChange={r => setCategoryRequired(effectiveCategory, r)}
                  readOnly={readOnly}
                  readOnlyReason={readOnly ? (readOnlyReason === "archived" ? "Estimate is archived" : "Estimate is locked") : undefined}
                  requiredLabel={requiredLabel}
                  testId="details-category-required"
                />
                {!readOnly && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-[#6B6561] dark:text-[#A39E98]" aria-label={`${effectiveCategory} options`} data-testid="details-category-header-menu">
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48">{categoryMenuItems(effectiveCategory)}</DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            ) : undefined}
          />

          <div
            ref={gridBodyRef}
            className="min-h-0 flex-1 overflow-auto"
            onKeyDown={e => { if ((e.target as HTMLElement).hasAttribute("data-cell-row")) nav.onKeyDown(e); }}
            data-testid="details-sheet"
          >
            {/* Header: band row + column row */}
            <div className="sticky top-0 z-[3] bg-card">
              {hasBands && (
                <div className="grid h-6 items-end" style={rowStyle} data-testid="details-band-row">
                  <div className="sticky left-0 z-[2] h-full bg-card" style={{ gridColumn: 1 }} />
                  {spans.map((s, i) => (
                    <div
                      key={`${s.id ?? "none"}-${s.start}`}
                      className={cn("min-w-0 px-1", i > 0 && "h-full border-l border-[#EFECE7] dark:border-[#36332F]", i > 0 && "flex items-end")}
                      style={{ gridColumn: `${s.start + 2} / span ${s.span}` }}
                    >
                      {s.id && (
                        <div className="w-full truncate border-b border-[#E5E2DC] pb-0.5 text-[11px] text-[#6B6561] dark:border-[#36332F] dark:text-[#A39E98]" data-testid={`details-band-${s.id}`}>
                          {s.name}
                        </div>
                      )}
                    </div>
                  ))}
                  {doneCol && <div className="sticky right-0 z-[2] h-full bg-card" style={{ gridColumn: allCols.length }} />}
                </div>
              )}
              <div className="grid h-8 items-center border-b border-[#E5E2DC] dark:border-[#36332F]" style={rowStyle}>
                <div className="sticky left-0 z-[2] flex h-full min-w-0 items-center bg-card pl-1 pr-1">
                  <div className="group/selall flex w-6 flex-shrink-0 items-center justify-end pr-1">
                    {!sheetReadOnly && categoryItems.length > 0 && (
                      <Checkbox
                        checked={selectAllState(selected, visibleIds)}
                        onClick={e => { e.preventDefault(); toggleSelectAll(); }}
                        className={cn("h-3.5 w-3.5 flex-shrink-0 rounded-[3px] transition-opacity", selected.size > 0 ? "" : "opacity-0 hover:opacity-60 focus-visible:opacity-100")}
                        aria-label="Select all rows here"
                        data-testid="details-select-all"
                      />
                    )}
                  </div>
                  <div className="relative h-full min-w-0 flex-1 pl-1">
                    <ColumnHeader col={itemCol} canMoveLeft={false} canMoveRight={false} actions={colActions} />
                    <ResizeHandle
                      onResize={w => setDragWidth({ key: itemCol.key, width: w })}
                      onDone={w => { setDragWidth(null); setPref({ ...pref, widths: { ...pref.widths, [itemCol.key]: w } }); }}
                    />
                  </div>
                </div>
                {middle.map((c, i) => headerCell(c, i))}
                {doneCol && headerCell(doneCol, -1)}
              </div>
            </div>

            {categoryItems.length === 0 && (searching || sheetReadOnly) ? (
              <div className="flex h-24 items-center justify-center text-xs text-[#898680]">
                {searching ? "Nothing matches" : "No items in this category"}
              </div>
            ) : (
              <DndContext sensors={rowDragSensors} collisionDetection={closestCenter} onDragEnd={handleRowDragEnd}>
                <SortableContext items={visibleIds} strategy={verticalListSortingStrategy} disabled={sheetReadOnly || searching}>
                  {categoryItems.map((row, rowIdx) => {
                    const attCount = effectiveCounts[row.id] ?? 0;
                    const out = row.required === false;
                    const isSel = selected.has(row.id);
                    // r8 C2: the row being edited gets a faint tint (sticky cells too).
                    const stickyBg = isSel ? "bg-[#F6F3F9] dark:bg-[#2B2830]" : "bg-card group-focus-within/erow:bg-[#F6F3EE] dark:group-focus-within/erow:bg-[#24221F]";
                    return (
                      <SortableDetailRow
                        key={row.id}
                        id={row.id}
                        className={cn(
                          "group/erow grid items-stretch border-b border-[#EFECE7] dark:border-[#2E2B28]",
                          (out || catOff) && "text-[#898680] [&_.rich-text]:text-[#898680]",
                          isSel ? "bg-[#F6F3F9] dark:bg-[#2B2830]" : "focus-within:bg-[#F6F3EE] dark:focus-within:bg-[#24221F]",
                        )}
                        style={{ ...rowStyle, minHeight: 36 }}
                      >
                        {grip => (<>
                          <div className={cn("sticky left-0 z-[1] flex min-w-0 items-start gap-1 pl-1 pr-1", stickyBg)}>
                            {/* r8 C3: a 24px gutter for the grip and the select box, shown on hover / focus / selection. */}
                            <div className="flex w-6 flex-shrink-0 items-start justify-end gap-0 pt-[7px] pr-1" data-testid={`details-gutter-${row.id}`}>
                              {!sheetReadOnly && !searching && grip}
                              {!sheetReadOnly && (
                                <Checkbox
                                  checked={isSel}
                                  onClick={e => onSelectClick(e, rowIdx)}
                                  className={cn("mt-[3px] h-3.5 w-3.5 flex-shrink-0 rounded-[3px] transition-opacity", selected.size > 0 ? "" : "opacity-0 group-hover/erow:opacity-70 group-focus-within/erow:opacity-70 focus-visible:opacity-100")}
                                  aria-label={`Select ${row.categoryName || "row"}`}
                                  data-testid={`details-select-${row.id}`}
                                />
                              )}
                            </div>
                            {/* r8 C1: edit in place — the cell gets the ring, the text doesn't move. */}
                            <div className={cn("min-w-0 flex-1 self-stretch px-1.5 py-[7px]", CELL_RING)}>
                              <InlineText
                                value={row.categoryName}
                                placeholder="Item name"
                                disabled={sheetReadOnly}
                                onCommit={name => update(row.id, { categoryName: name })}
                                onEmpty={() => askDeleteBlank(row)}
                                onNav={dir => fastNav(rowIdx, -1, dir)}
                                onPasteLines={searching ? undefined : pasteLines}
                                row={rowIdx}
                                col={0}
                                ariaLabel="Item"
                                className="text-sm leading-5"
                                testId={`details-item-${row.id}`}
                              />
                              {searching && <div className="truncate text-[11px] text-[#898680]">{row.groupName}</div>}
                            </div>
                            {attCount > 0 && (
                              <button
                                className="mt-[9px] flex flex-shrink-0 items-center gap-0.5 text-data text-[#898680] hover:text-foreground"
                                onClick={() => setAttachmentPanelRow(row)}
                                title={`${attCount} attachment${attCount !== 1 ? "s" : ""}`}
                              >
                                <Paperclip className="h-3 w-3" /><span>{attCount}</span>
                              </button>
                            )}
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button className="invisible mt-[7px] flex-shrink-0 rounded p-0.5 text-[#898680] hover:text-foreground group-hover/erow:visible data-[state=open]:visible" title="Row options" data-testid={`details-row-menu-${row.id}`}>
                                  <MoreHorizontal className="h-3.5 w-3.5" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="start" className="w-44">
                                <DropdownMenuItem className="flex items-center gap-2 text-xs" onSelect={() => setAttachmentPanelRow(row)}>
                                  <Paperclip className="h-3.5 w-3.5" /> Attachments
                                  {attCount > 0 && <span className="ml-auto text-data text-muted-foreground">{attCount}</span>}
                                </DropdownMenuItem>
                                {!sheetReadOnly && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem className="flex items-center gap-2 text-xs" onSelect={() => duplicateRow(row)} data-testid={`menu-duplicate-enote-${row.id}`}>
                                      <CopyPlus className="h-3.5 w-3.5" /> Duplicate
                                    </DropdownMenuItem>
                                    {categoryNames.length > 1 && (
                                      <DropdownMenuSub>
                                        <DropdownMenuSubTrigger className="flex items-center gap-2 text-xs" data-testid={`menu-move-enote-${row.id}`}>
                                          <FolderInput className="h-3.5 w-3.5" /> Move to category
                                        </DropdownMenuSubTrigger>
                                        <DropdownMenuSubContent className="max-h-72 w-52 overflow-y-auto">
                                          {categoryNames.filter(c => c !== row.groupName).map(c => (
                                            <DropdownMenuItem key={c} className="truncate text-xs" onSelect={() => moveRow(row, c)}>{c}</DropdownMenuItem>
                                          ))}
                                        </DropdownMenuSubContent>
                                      </DropdownMenuSub>
                                    )}
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem className="flex items-center gap-2 text-xs text-destructive focus:text-destructive" onSelect={() => setDeletingRow(row)} data-testid={`menu-delete-enote-${row.id}`}>
                                      <Trash2 className="h-3.5 w-3.5" /> Delete row
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                          {cellCols.map((c, colIdx) => {
                            const active = nav.isActive(rowIdx, colIdx);
                            const isDone = c.key === PINNED_RIGHT;
                            return (
                              <div
                                key={c.key}
                                data-cell-row={rowIdx}
                                data-cell-col={colIdx}
                                tabIndex={active ? 0 : -1}
                                onMouseDown={e => {
                                  const t = e.target as HTMLElement;
                                  if (t.closest("input, textarea, select, button, a, [contenteditable='true']")) return;
                                  nav.setActive({ row: rowIdx, col: colIdx });
                                }}
                                className={cn(
                                  "min-w-0 px-1.5 outline-none",
                                  c.type === "checkbox" && "flex justify-center",
                                  divider(c.key),
                                  isDone && cn("sticky right-0 z-[1] pr-4", stickyBg),
                                  // r8 C1/C6: the same 1.5px ring on the cell, whether it's the cursor or being typed in.
                                  c.type !== "checkbox" && !isDone && !sheetReadOnly && CELL_RING,
                                  active && c.type !== "checkbox" && !isDone && "shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]",
                                )}
                              >
                                {renderCell(c, row, rowIdx, colIdx)}
                              </div>
                            );
                          })}
                        </>)}
                      </SortableDetailRow>
                    );
                  })}
                </SortableContext>
              </DndContext>
            )}
            {!sheetReadOnly && !searching && effectiveCategory && (
              // r9 §2: the shared "+ Add line" row, indented to the Items column; no cell borders.
              <div className="flex items-center py-1 pl-8 pr-2" style={{ minWidth: minSheetWidth }} data-testid="details-ghost-row">
                <AddLineGhost
                  resetKey={effectiveCategory}
                  onAdd={addItem}
                  onPasteLines={pasteLines}
                  readOnly={sheetReadOnly}
                  row={categoryItems.length}
                  col={0}
                  onNav={dir => { if (dir === "right") fastNav(categoryItems.length, -1, "right"); }}
                  className="max-w-[560px]"
                  testId="details-add-line"
                />
              </div>
            )}
          </div>

          {!sheetReadOnly && selectedRows.length > 0 && (
            <BulkSelectionBar
              count={selectedRows.length}
              noun="row"
              onClear={clearSelection}
              busy={bulkMutation.isPending}
              note={bulkNote}
              onDelete={() => bulkMutation.mutate({ action: "delete", ids: selectedRows.map(r => r.id) })}
              deleteNote={deleteNoteFor(selectedRows)}
            >
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" data-testid="bulk-required">
                    <CheckCircle2 className="h-3 w-3" /> Mark as
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-44">
                  {([["required", requiredLabel], ["completed", doneLabel], ["not_required", `Not ${requiredLabel.toLowerCase()}`]] as const).map(([t, label]) => (
                    <DropdownMenuItem key={t} className="gap-2 text-xs" onSelect={() => bulkUpdate(detailTickFields(t), `Marked ${label.toLowerCase()}`)}>
                      {label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {bulkTicks.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="h-7 text-xs" data-testid="bulk-tick">Tick / untick</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-48">
                    {bulkTicks.map(([colKey, field]) => {
                      const label = columnLabel(layout, colKey);
                      return (
                        <DropdownMenuSub key={colKey}>
                          <DropdownMenuSubTrigger className="text-xs">{label}</DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="w-32">
                            <DropdownMenuItem className="text-xs" onSelect={() => bulkUpdate({ [field]: true } as Partial<EnoteRow>, `${label} ticked`)}>Tick</DropdownMenuItem>
                            <DropdownMenuItem className="text-xs" onSelect={() => bulkUpdate({ [field]: false } as Partial<EnoteRow>, `${label} unticked`)}>Untick</DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {enoteStatusOptions.length > 0 && showStatus && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="h-7 text-xs" data-testid="bulk-status">{columnLabel(layout, "status")}</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-48">
                    {enoteStatusOptions.map(o => (
                      <DropdownMenuItem key={o.id} className="gap-2 text-xs" onSelect={() => bulkUpdate({ status: o.key }, `Status: ${o.name}`)}>
                        <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: o.color }} />
                        {o.name}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-xs text-muted-foreground" onSelect={() => bulkUpdate({ status: null }, "Status cleared")}>Clear status</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {categoryNames.length > 1 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" data-testid="bulk-move">
                      <FolderInput className="h-3 w-3" /> Move to
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="max-h-72 w-52 overflow-y-auto">
                    {categoryNames.filter(c => c !== effectiveCategory).map(c => (
                      <DropdownMenuItem key={c} className="text-xs" onSelect={() => bulkUpdate({ groupName: c }, `Moved to ${c}`)}>{c}</DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                onClick={() => bulkMutation.mutate({ action: "duplicate", ids: selectedRows.map(r => r.id) })}
                disabled={bulkMutation.isPending}
                data-testid="bulk-duplicate"
              >
                <CopyPlus className="h-3 w-3" /> Duplicate
              </Button>
            </BulkSelectionBar>
          )}
        </section>
      </div>

      {propertiesPanel}

      {attachmentPanelRow !== null && (
        <AttachmentPanel
          row={attachmentPanelRow}
          open={attachmentPanelRow !== null}
          onClose={() => setAttachmentPanelRow(null)}
          onCountChange={(rowId, count) => setAttachmentCounts(prev => ({ ...prev, [rowId]: count }))}
          readOnly={readOnly}
        />
      )}

      {templateDialogs}

      <AlertDialog open={!!deletingRow} onOpenChange={open => { if (!open) setDeletingRow(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deletingRow?.categoryName ? `"${deletingRow.categoryName}"` : "this row"}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its notes and ticks go with it. This can't be undone. {deletingRow ? deleteNoteFor([deletingRow]) : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (deletingRow) deleteMutation.mutate(deletingRow.id); setDeletingRow(null); }}
              data-testid="details-delete-confirm"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
