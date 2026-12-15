/**
 * Details (E-Notes): the estimate checklist sweep (Details + Labour tune-up).
 *
 * A category rail (Required / Not required, each x/y done) beside the open
 * category's table. Columns are PROPERTIES (built-in fields + the company's
 * own), shown per VIEW (Sweep · Estimating · Take-off, saved per user). Notes
 * wrap in full and are edited in place; dates use our picker in the company's
 * format. Nothing is created by opening it: an empty estimate offers the
 * company's Default template.
 */
import { useState, useCallback, useMemo, useRef, useEffect, type CSSProperties, type ReactNode } from "react";
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { BulkSelectionBar, selectAllState } from "@/components/estimates/BulkSelectionBar";
import { useGridNavigation, type GridCoord } from "@/components/spreadsheet/useGridNavigation";
import { useQuery, useMutation } from "@tanstack/react-query";
import type { DetailFieldDef } from "@shared/schema";
import { detailProgress, detailTickFields, detailTickOf } from "@shared/detailTick";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
  CheckCircle2,
  ChevronRight,
  GripVertical,
  ListChecks,
  MinusCircle,
  Plus,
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
  SlidersHorizontal,
} from "lucide-react";
import { FocalPointPicker, saveFocalPoint } from "@/components/FocalPointPicker";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  BUILT_IN_PROPERTIES, DETAILS_VIEWS_KEY, addView, defaultViewsPref, isShownIn, moveProperty, nextCategory,
  orderedProperties, parseViewsPref, reorderProperty, toggleInView, trackFor, visibleProperties,
  type DetailsViewsPref, type PropertyDef, type PropertyType,
} from "./detailsProperties";
import { DateCell, NoteCell, NumberCell, PersonCell, TickCell, doneTitle, useTeamMembers } from "./DetailsCells";
import { AddPropertyButton, PropertiesPanel, PropertyHeader, PropertyIcon, type PropertyActions } from "./DetailsPropertyMenus";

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
function ItemName({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const shown = focused ? draft : value;
  const commit = () => {
    const next = draft.trim();
    // Clearing a name puts the old one back; Delete row is how a row goes.
    if (next && next !== value) onSave(next);
  };
  return (
    <Input
      value={shown}
      onFocus={() => { setDraft(value); setFocused(true); }}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { setFocused(false); commit(); }}
      onKeyDown={e => {
        if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
        if (e.key === "Escape") { e.preventDefault(); setDraft(value); setFocused(false); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()); }
      }}
      placeholder="Item name…"
      title={value || undefined}
      className="h-6 text-sm border-0 focus-visible:ring-0 px-0 bg-transparent min-w-0 flex-1 text-ellipsis"
    />
  );
}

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
}: {
  row: EnoteRow;
  open: boolean;
  onClose: () => void;
  onCountChange: (rowId: string, count: number) => void;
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
          <div className="flex justify-end">
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => fileInputRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" />
              Upload File
            </Button>
            <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} />
          </div>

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
                    {isImage(att.mimeType) && (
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
                    <button
                      className="text-muted-foreground/50 hover:text-destructive transition-colors"
                      onClick={() => deleteMut.mutate(att.id)}
                      title="Delete"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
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
          className="-ml-3 -mr-1.5 flex h-5 w-3 flex-shrink-0 items-center justify-center text-muted-foreground/40 opacity-0 transition-opacity hover:text-muted-foreground focus-visible:opacity-100 group-hover/erow:opacity-100 cursor-grab active:cursor-grabbing touch-none"
          data-testid={`details-drag-${id}`}
        >
          <GripVertical className="h-3 w-3" />
        </button>,
      )}
    </div>
  );
}

// ─── Views (per user) ─────────────────────────────────────────────────────────

/** The user's Details views, saved to user_view_preferences. */
function useDetailsViews(): [DetailsViewsPref, (next: DetailsViewsPref) => void] {
  const { data, isFetched } = useQuery<{ preferences?: unknown } | null>({
    queryKey: ["/api/user-view-preferences", DETAILS_VIEWS_KEY],
    staleTime: Infinity,
  });
  const [pref, setPref] = useState<DetailsViewsPref>(() => defaultViewsPref());
  const touched = useRef(false);
  useEffect(() => {
    if (!isFetched || touched.current) return;
    setPref(parseViewsPref(data?.preferences));
  }, [isFetched, data]);
  const save = useMutation({
    mutationFn: (next: DetailsViewsPref) =>
      apiRequest("/api/user-view-preferences", "POST", { viewKey: DETAILS_VIEWS_KEY, preferences: next }),
    onSuccess: (_d, next) => queryClient.setQueryData(["/api/user-view-preferences", DETAILS_VIEWS_KEY], { preferences: next }),
  });
  const update = useCallback((next: DetailsViewsPref) => {
    touched.current = true;
    setPref(next);
    save.mutate(next);
  }, [save]);
  return [pref, update];
}

const KNOWN_TYPES: PropertyType[] = ["text", "checkbox", "date", "select", "number", "person"];

/** Built-in tick fields: property id → row field. */
const TICK_FIELD: Record<string, keyof EnoteRow> = {
  rfi: "rfiRequired",
  rfq: "rfqRequired",
  labour: "labourRequired",
  estimated: "estimated",
  takeOffReview: "takeOffReview",
  revisit: "revisit",
};

/** Built-in note fields: property id → row field. */
const NOTE_FIELD: Record<string, keyof EnoteRow> = {
  brainstorm: "brainstormNotes",
  estimatorNotes: "estimatorNotes",
  revisitReason: "revisitReason",
};

/** Every row of a category marked not required, on purpose. */
function categoryNotRequired(rows: EnoteRow[]): boolean {
  return rows.length > 0 && rows.every(r => r.required === false);
}

// ─── Main component ───────────────────────────────────────────────────────────

interface Props {
  estimateId: string;
}

export default function EstimateEnotes({ estimateId }: Props) {
  const { toast } = useToast();
  const canManage = usePermission("estimates.templates.manage", "edit");
  const team = useTeamMembers();
  const rootRef = useRef<HTMLDivElement>(null);

  // ── State ─────────────────────────────────────────────────────────────────
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [notRequiredOpen, setNotRequiredOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newItemName, setNewItemName] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const lastSelectedIdx = useRef<number | null>(null);
  const [deletingRow, setDeletingRow] = useState<EnoteRow | null>(null);
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  useEffect(() => { setBulkNote(null); }, [selected]);
  /** The note cell being typed in, if any. */
  const [editingNote, setEditingNote] = useState<{ rowId: string; propId: string } | null>(null);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [newViewOpen, setNewViewOpen] = useState(false);
  const [newViewName, setNewViewName] = useState("");

  const [attachmentPanelRow, setAttachmentPanelRow] = useState<EnoteRow | null>(null);
  const [attachmentCounts, setAttachmentCounts] = useState<Record<string, number>>({});

  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [saveTemplateName, setSaveTemplateName] = useState("");
  const [applyTemplateOpen, setApplyTemplateOpen] = useState(false);
  const [selectedTemplateSetId, setSelectedTemplateSetId] = useState<string>("");
  const [applyReplaceExisting, setApplyReplaceExisting] = useState<"replace" | "merge">("replace");

  // ── Data: every query starts at once (no waterfall) ─────────────────────────
  const enotesKey = ["/api/estimates", estimateId, "enotes"];
  const { data: enotes = [], isLoading, isError: enotesError, refetch: refetchEnotes } = useQuery<EnoteRow[]>({
    queryKey: enotesKey,
    queryFn: () => fetchJson<EnoteRow[]>(`/api/estimates/${estimateId}/enotes`),
  });
  const { data: serverCounts = {} } = useQuery<Record<string, number>>({
    queryKey: ["/api/estimates", estimateId, "enotes", "attachment-counts"],
    queryFn: () => fetchJson<Record<string, number>>(`/api/estimates/${estimateId}/enotes/attachment-counts`),
  });
  const { data: fieldDefs = [] } = useQuery<DetailFieldDef[]>({ queryKey: ["/api/detail-field-defs"] });
  // By key, so the options come in the same trip as the category (it was
  // categories first, then options: two round trips in a row).
  const { data: statusCategory } = useQuery<{ options?: FieldOption[] } | null>({
    queryKey: ["/api/field-categories/by-key/enote.status"],
    queryFn: async () => {
      const r = await fetch("/api/field-categories/by-key/enote.status", { credentials: "include" });
      return r.ok ? r.json() : null;
    },
  });
  const enoteStatusOptions = statusCategory?.options ?? [];
  const { data: templateSets = [] } = useQuery<Array<{ id: string; name: string; isDefault?: boolean }>>({
    queryKey: ["/api/enote-template-sets"],
  });
  const [viewsPref, setViewsPref] = useDetailsViews();

  const effectiveCounts = useMemo(() => ({ ...serverCounts, ...attachmentCounts }), [serverCounts, attachmentCounts]);

  // ── Properties ─────────────────────────────────────────────────────────────
  const allProps = useMemo<PropertyDef[]>(() => [
    ...BUILT_IN_PROPERTIES,
    ...fieldDefs.map(d => ({
      id: d.id,
      label: d.label,
      type: (KNOWN_TYPES.includes(d.type as PropertyType) ? d.type : "text") as PropertyType,
      builtIn: false,
      options: Array.isArray(d.options) ? (d.options as string[]) : [],
    })),
  ], [fieldDefs]);
  const defById = useMemo(() => Object.fromEntries(allProps.map(p => [p.id, p])), [allProps]);
  const activeView = viewsPref.views.find(v => v.id === viewsPref.active) ?? viewsPref.views[0];
  const shownProps = useMemo(() => visibleProperties(allProps, viewsPref), [allProps, viewsPref]);
  const columnProps = useMemo(() => shownProps.filter(p => p.id !== "item"), [shownProps]);
  const orderedNoItem = useMemo(
    () => orderedProperties(allProps, viewsPref.order).filter(p => p.id !== "item"),
    [allProps, viewsPref.order],
  );
  const gridTemplate = useMemo(
    () => [trackFor(BUILT_IN_PROPERTIES[0]), ...columnProps.map(trackFor), "32px"].join(" "),
    [columnProps],
  );

  const invalidateDefs = () => queryClient.invalidateQueries({ queryKey: ["/api/detail-field-defs"] });
  const defError = (e: unknown) => toast({
    title: "Couldn't change the property",
    description: String((e as Error)?.message ?? "").includes("403") ? "Only people who can manage templates can change properties." : undefined,
    variant: "destructive",
  });
  const addFieldDef = useMutation({
    mutationFn: (body: { label: string; type: string; options: string[] }) =>
      apiRequest("/api/detail-field-defs", "POST", body) as Promise<DetailFieldDef>,
    onSuccess: (created) => {
      invalidateDefs();
      // A new property shows in the view it was added from.
      if (created?.id) setViewsPref(toggleInView(viewsPref, viewsPref.active, created.id, true));
    },
    onError: defError,
  });
  const updateFieldDef = useMutation({
    mutationFn: ({ id, ...body }: { id: string; label?: string; type?: string; options?: string[] }) =>
      apiRequest(`/api/detail-field-defs/${id}`, "PATCH", body),
    onSuccess: invalidateDefs,
    onError: defError,
  });
  const removeFieldDef = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/detail-field-defs/${id}`, "DELETE"),
    onSuccess: invalidateDefs,
    onError: defError,
  });

  const propActions: PropertyActions = {
    canManage,
    views: viewsPref.views,
    activeViewId: viewsPref.active,
    onToggleInView: (viewId, propId, show) => setViewsPref(toggleInView(viewsPref, viewId, propId, show)),
    onMove: (propId, dir) => setViewsPref(moveProperty(allProps, viewsPref, propId, dir)),
    onRename: (id, label) => updateFieldDef.mutate({ id, label }),
    onChangeType: (id, type, options) => updateFieldDef.mutate({ id, type, options }),
    onDelete: (id) => removeFieldDef.mutate(id),
  };

  // ── Row mutations ──────────────────────────────────────────────────────────
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<EnoteRow> }) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/${id}`, "PATCH", data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: enotesKey });
      const prev = queryClient.getQueryData<EnoteRow[]>(enotesKey);
      queryClient.setQueryData<EnoteRow[]>(enotesKey, old => old?.map(r => r.id === id ? { ...r, ...data } : r) ?? []);
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      queryClient.setQueryData(enotesKey, ctx?.prev);
      toast({ title: "Save failed", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
  });
  const update = useCallback((id: string, data: Partial<EnoteRow>) => updateMutation.mutate({ id, data }), [updateMutation]);

  const createMutation = useMutation({
    mutationFn: (data: Partial<EnoteRow>) => apiRequest(`/api/estimates/${estimateId}/enotes`, "POST", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
    onError: () => toast({ title: "Failed to add", variant: "destructive" }),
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
      toast({ title: "Delete failed", description: isLastRowError(e) ? LAST_ROW_HELP : undefined, variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
  });

  // ── Templates ──────────────────────────────────────────────────────────────
  const saveAsTemplateMutation = useMutation({
    mutationFn: (name: string) => apiRequest(`/api/estimates/${estimateId}/save-as-enote-template`, "POST", { name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
      toast({ title: "Template saved", description: `"${saveTemplateName}" saved as a checklist template` });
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
      toast({ title: "Template applied" });
      setApplyTemplateOpen(false);
      setSelectedTemplateSetId("");
    },
    onError: () => toast({ title: "Apply failed", variant: "destructive" }),
  });
  /** The empty state's button: the company's Default checklist. */
  const applyDefaultMutation = useMutation({
    mutationFn: () => apiRequest(`/api/estimates/${estimateId}/enotes/apply-default`, "POST"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
    onError: () => toast({ title: "Couldn't apply the default checklist", variant: "destructive" }),
  });
  const openApply = () => {
    setSelectedTemplateSetId(templateSets.find(t => t.isDefault)?.id ?? templateSets[0]?.id ?? "");
    setApplyReplaceExisting(enotes.length ? "merge" : "replace");
    setApplyTemplateOpen(true);
  };

  // ── Categories ─────────────────────────────────────────────────────────────
  const categoryNames = useMemo(() => [...new Set(enotes.map(r => r.groupName))], [enotes]);
  const rowsByCat = useMemo(() => {
    const m = new Map<string, EnoteRow[]>();
    for (const r of enotes) m.set(r.groupName, [...(m.get(r.groupName) ?? []), r]);
    return m;
  }, [enotes]);
  const requiredCats = useMemo(() => categoryNames.filter(c => !categoryNotRequired(rowsByCat.get(c) ?? [])), [categoryNames, rowsByCat]);
  const notRequiredCats = useMemo(() => categoryNames.filter(c => categoryNotRequired(rowsByCat.get(c) ?? [])), [categoryNames, rowsByCat]);
  const effectiveCategory = selectedCategory && categoryNames.includes(selectedCategory)
    ? selectedCategory
    : requiredCats[0] ?? categoryNames[0] ?? "";
  const categoryItems = useMemo(() => rowsByCat.get(effectiveCategory) ?? [], [rowsByCat, effectiveCategory]);
  const overall = useMemo(() => detailProgress(enotes), [enotes]);
  const reqProgress = useMemo(() => detailProgress(requiredCats.flatMap(c => rowsByCat.get(c) ?? [])), [requiredCats, rowsByCat]);
  const catProgress = detailProgress(categoryItems);
  const nextCat = nextCategory(requiredCats, effectiveCategory);
  useEffect(() => { if (notRequiredCats.includes(effectiveCategory)) setNotRequiredOpen(true); }, [effectiveCategory, notRequiredCats]);

  const goNext = useCallback(() => {
    if (!nextCat) return;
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
      if ((e.target as HTMLElement | null)?.closest?.("[contenteditable=true],input,textarea,[role=dialog]")) return;
      e.preventDefault();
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
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(enotesKey, ctx.prev);
      toast({ title: "Couldn't save the new order", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
  });
  /** Rows shuffle among the slots their category already holds (see #533). */
  const handleRowDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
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
  useEffect(() => { setSelected(new Set()); lastSelectedIdx.current = null; }, [effectiveCategory]);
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
      toast({ title: "Couldn't update the selected rows", description: "Nothing was changed. Try again.", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: enotesKey }),
  });
  const bulkUpdate = (changes: Partial<EnoteRow>, label: string) =>
    bulkMutation.mutate({ action: "update", ids: selectedRows.map(r => r.id), changes, label });
  /** Rail ⋯ → a whole category in or out of the job. */
  const setCategoryRequired = (cat: string, required: boolean) => {
    const ids = (rowsByCat.get(cat) ?? []).map(r => r.id);
    if (!ids.length) return;
    bulkMutation.mutate({
      action: "update",
      ids,
      changes: required ? { required: null } : { required: false, completed: false },
      label: required ? `${cat} is back in the sweep` : `${cat} marked not required`,
      keepSelection: true,
    });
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
    getDimensions: () => ({ rows: categoryItems.length, cols: columnProps.length }),
    focusCell: focusGridCell,
    beginEdit: (coord) => {
      const row = categoryItems[coord.row];
      const prop = columnProps[coord.col];
      if (!row || !prop) return false;
      if (prop.type === "text") { setEditingNote({ rowId: row.id, propId: prop.id }); return true; }
      const cell = gridBodyRef.current?.querySelector<HTMLElement>(`[data-cell-row="${coord.row}"][data-cell-col="${coord.col}"] button, [data-cell-row="${coord.row}"][data-cell-col="${coord.col}"] input`);
      if (cell) { cell.focus(); cell.click(); return true; }
      return false;
    },
  });

  const addCategory = () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    if (categoryNames.includes(trimmed)) {
      setSelectedCategory(trimmed);
      setNewCategoryName("");
      return;
    }
    createMutation.mutate({ groupName: trimmed, categoryName: "", isCustom: true }, {
      onSuccess: () => { setSelectedCategory(trimmed); setNewCategoryName(""); },
    });
  };
  const addItem = () => {
    const trimmed = newItemName.trim();
    if (!trimmed || !effectiveCategory) return;
    createMutation.mutate({ groupName: effectiveCategory, categoryName: trimmed, isCustom: true }, {
      onSuccess: () => setNewItemName(""),
    });
  };

  // ── Cells ──────────────────────────────────────────────────────────────────
  const renderCell = (prop: PropertyDef, row: EnoteRow) => {
    const editing = editingNote?.rowId === row.id && editingNote.propId === prop.id;
    const noteEditing = (on: boolean) => setEditingNote(on ? { rowId: row.id, propId: prop.id } : null);
    const testId = `details-${prop.id}-${row.id}`;

    if (!prop.builtIn) {
      const value = ((row.customFields ?? {}) as Record<string, unknown>)[prop.id];
      switch (prop.type) {
        case "checkbox":
          return <TickCell checked={value === true} onChange={v => setCustom(row, prop.id, v)} label={prop.label} testId={testId} />;
        case "date":
          return <DateCell value={typeof value === "string" ? value : null} onSave={v => setCustom(row, prop.id, v)} testId={testId} />;
        case "number":
          return <NumberCell value={value} onSave={v => setCustom(row, prop.id, v)} testId={testId} />;
        case "person":
          return <PersonCell value={value} team={team} onSave={v => setCustom(row, prop.id, v)} testId={testId} />;
        case "select": {
          const options = prop.options ?? [];
          return (
            <select
              value={typeof value === "string" ? value : ""}
              onChange={e => setCustom(row, prop.id, e.target.value || null)}
              className="w-full cursor-pointer bg-transparent py-1.5 text-[13px] outline-none"
              data-testid={testId}
            >
              <option value="">—</option>
              {/* A value saved before an option was renamed stays visible. */}
              {!options.includes(String(value ?? "")) && value ? <option value={String(value)}>{String(value)}</option> : null}
              {options.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          );
        }
        default:
          return (
            <NoteCell
              value={typeof value === "string" ? value : null}
              placeholder="Add…"
              onSave={v => setCustom(row, prop.id, v)}
              testId={testId}
              editing={editing}
              onEditingChange={noteEditing}
            />
          );
      }
    }

    if (prop.id === "required") {
      const on = row.required === true || (row.required !== false && row.completed);
      return (
        <TickCell
          checked={on}
          onChange={v => update(row.id, v ? { required: true } : { required: false, completed: false })}
          label="Required"
          title={on ? "Required — untick if this isn't in the job" : row.required === false ? "Not required" : "Not reviewed yet"}
          testId={`button-required-${row.id}`}
        />
      );
    }
    if (prop.id === "done") {
      const on = detailTickOf(row) === "completed";
      return (
        <TickCell
          checked={on}
          onChange={v => update(row.id, v ? { required: true, completed: true } : { completed: false })}
          label="Done"
          title={on ? doneTitle(row.completedBy, row.completedAt, team) : "Tick when done"}
          testId={`button-done-${row.id}`}
        />
      );
    }
    if (TICK_FIELD[prop.id]) {
      const f = TICK_FIELD[prop.id];
      return <TickCell checked={row[f] === true} onChange={v => update(row.id, { [f]: v } as Partial<EnoteRow>)} label={prop.label} testId={testId} />;
    }
    if (NOTE_FIELD[prop.id]) {
      const f = NOTE_FIELD[prop.id];
      return (
        <NoteCell
          value={(row[f] as string | null) ?? null}
          placeholder={prop.id === "revisitReason" ? "Why…" : "Add notes…"}
          onSave={v => update(row.id, { [f]: v } as Partial<EnoteRow>)}
          testId={testId}
          editing={editing}
          onEditingChange={noteEditing}
        />
      );
    }
    if (prop.id === "rfqDate") {
      return <DateCell value={row.rfqDate} onSave={v => update(row.id, { rfqDate: v })} testId={testId} />;
    }
    if (prop.id === "status") {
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

  // Empty: nothing is created on view (§9) — the person chooses.
  if (enotes.length === 0) {
    return (
      <div ref={rootRef} className="flex h-full flex-1 flex-col items-center justify-center gap-3 p-10 text-center" data-testid="details-empty">
        <ListChecks className="h-8 w-8 text-[#A39E98]" />
        <div>
          <div className="text-[15px] font-semibold text-[#2C2825] dark:text-foreground">No checklist yet</div>
          <p className="mt-1 max-w-sm text-[13px] text-[#6B6561] dark:text-[#A39E98]">
            Start from your company's Default checklist, or pick another template.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" className="h-8 gap-1.5" onClick={() => applyDefaultMutation.mutate()} disabled={applyDefaultMutation.isPending} data-testid="details-apply-default">
            {applyDefaultMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListChecks className="h-3.5 w-3.5" />}
            Apply default template
          </Button>
          {templateSets.length > 1 && (
            <Button size="sm" variant="outline" className="h-8" onClick={openApply} data-testid="details-choose-template">
              Choose a template…
            </Button>
          )}
        </div>
        {templateDialogs}
      </div>
    );
  }

  const railItem = (cat: string, muted: boolean) => {
    const rows = rowsByCat.get(cat) ?? [];
    const { done, total } = detailProgress(rows);
    const isSelected = effectiveCategory === cat;
    const complete = total > 0 && done === total;
    return (
      <div key={cat} className="group/rail relative">
        <button
          type="button"
          onClick={() => { setSelectedCategory(cat); setEditingNote(null); }}
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-2.5 py-[7px] text-left text-[13px] transition-colors",
            isSelected ? "bg-[#EFEAF3] text-[#2C2825] dark:bg-[#2E2A33] dark:text-foreground" : muted ? "text-[#898680] hover:bg-[#F2EFEA] dark:hover:bg-[#2A2724]" : "text-[#2C2825] hover:bg-[#F2EFEA] dark:text-foreground dark:hover:bg-[#2A2724]",
          )}
          data-testid={`details-category-${cat}`}
        >
          <span className="flex-1 truncate">{cat}</span>
          <span className={cn("text-[11px] tabular-nums group-hover/rail:invisible", complete ? "text-[#3B8160]" : "text-[#898680]")}>
            {muted ? rows.length : `${done}/${total}`}
          </span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="absolute right-1.5 top-1/2 hidden h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-[#898680] hover:bg-[#E9E5DF] group-hover/rail:flex data-[state=open]:flex dark:hover:bg-[#36332F]"
              aria-label={`${cat} options`}
              data-testid={`details-category-menu-${cat}`}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {muted ? (
              <DropdownMenuItem className="text-xs gap-2" onSelect={() => setCategoryRequired(cat, true)}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Back in the sweep
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem className="text-xs gap-2" onSelect={() => setCategoryRequired(cat, false)} data-testid={`details-category-not-required-${cat}`}>
                <MinusCircle className="h-3.5 w-3.5" /> Mark not required
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  const pct = overall.total > 0 ? Math.round((overall.done / overall.total) * 100) : 0;

  return (
    <div ref={rootRef} className="relative flex h-full flex-col overflow-hidden bg-card" data-testid="estimate-details">
      {/* Toolbar: views · progress · properties · templates */}
      <div className="flex h-10 flex-shrink-0 items-center gap-1 border-b border-[#EFECE7] px-3 dark:border-[#36332F]">
        <div className="flex min-w-0 items-center gap-0.5" role="tablist" aria-label="Views">
          {viewsPref.views.map(v => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={v.id === viewsPref.active}
              onClick={() => setViewsPref({ ...viewsPref, active: v.id })}
              className={cn(
                "h-7 rounded-md px-2.5 text-[13px] transition-colors",
                v.id === viewsPref.active ? "bg-[#F2EFEA] font-medium text-[#2C2825] dark:bg-[#2E2B28] dark:text-foreground" : "text-[#6B6561] hover:text-[#2C2825] dark:text-[#A39E98]",
              )}
              data-testid={`details-view-${v.id}`}
            >
              {v.name}
            </button>
          ))}
          <Popover open={newViewOpen} onOpenChange={o => { setNewViewOpen(o); if (o) setNewViewName(""); }}>
            <PopoverTrigger asChild>
              <button type="button" className="flex h-7 items-center gap-1 rounded-md px-2 text-[13px] text-[#898680] hover:text-[#2C2825]" data-testid="details-add-view">
                <Plus className="h-3.5 w-3.5" /> View
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 p-2">
              <form onSubmit={e => {
                e.preventDefault();
                if (!newViewName.trim()) return;
                setViewsPref(addView(viewsPref, newViewName, `v${Date.now().toString(36)}`));
                setNewViewOpen(false);
              }}>
                <Input autoFocus placeholder="View name" value={newViewName} onChange={e => setNewViewName(e.target.value)} maxLength={40} className="h-7 text-xs" data-testid="details-add-view-name" />
                <p className="mt-1.5 text-[11px] text-[#898680]">Starts with what {activeView.name} shows. Only you see your views.</p>
                <div className="mt-1.5 flex justify-end">
                  <Button type="submit" size="sm" className="h-6 px-2 text-xs" disabled={!newViewName.trim()}>Add view</Button>
                </div>
              </form>
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex-1" />

        <div className="mr-2 flex items-center gap-2" data-testid="details-progress" title={`${overall.done} of ${overall.total} required items done`}>
          <span className="whitespace-nowrap text-[12px] text-[#6B6561] dark:text-[#A39E98]">
            Estimate checklist <span className="tabular-nums text-[#2C2825] dark:text-foreground">{overall.done}/{overall.total}</span> done
          </span>
          <span className="h-1 w-20 overflow-hidden rounded-full bg-[#EFECE7] dark:bg-[#36332F]">
            <span className="block h-full rounded-full bg-[#3B8160]" style={{ width: `${pct}%` }} />
          </span>
        </div>

        <Button
          size="sm"
          variant="ghost"
          className={cn("h-7 gap-1.5 px-2 text-[13px] font-normal text-[#6B6561] dark:text-[#A39E98]", propertiesOpen && "bg-[#F2EFEA] text-[#2C2825] dark:bg-[#2E2B28] dark:text-foreground")}
          onClick={() => setPropertiesOpen(o => !o)}
          data-panel-keep-open
          data-testid="details-properties-button"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" /> Properties
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-[#6B6561] dark:text-[#A39E98]" aria-label="Checklist templates" data-testid="details-templates-menu">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem className="text-xs gap-2" onSelect={openApply} disabled={templateSets.length === 0} data-testid="details-menu-apply-template">
              <BookTemplate className="h-3.5 w-3.5" /> Apply a template…
            </DropdownMenuItem>
            {canManage && (
              <DropdownMenuItem className="text-xs gap-2" onSelect={() => { setSaveTemplateName(""); setSaveTemplateOpen(true); }} data-testid="details-menu-save-template">
                <Save className="h-3.5 w-3.5" /> Save as template…
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Category rail */}
        <nav className="flex w-[232px] flex-shrink-0 flex-col border-r border-[#EFECE7] bg-[#FBF9F6] dark:border-[#36332F] dark:bg-[#1F1D1B]" aria-label="Categories">
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            <div className="flex items-center justify-between px-2.5 pb-1 pt-1 text-[11px] font-medium text-[#898680]">
              <span>Required</span>
              <span className="tabular-nums">{reqProgress.done}/{reqProgress.total} done</span>
            </div>
            {requiredCats.length === 0
              ? <div className="px-2.5 py-1.5 text-xs text-[#898680]">Every category is marked not required</div>
              : requiredCats.map(c => railItem(c, false))}
            {notRequiredCats.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setNotRequiredOpen(o => !o)}
                  className="mt-3 flex w-full items-center gap-1 px-2.5 pb-1 text-[11px] font-medium text-[#898680] hover:text-[#6B6561]"
                  aria-expanded={notRequiredOpen}
                  data-testid="details-not-required-toggle"
                >
                  <ChevronRight className={cn("h-3 w-3 transition-transform", notRequiredOpen && "rotate-90")} />
                  <span className="flex-1 text-left">Not required</span>
                  <span className="tabular-nums">{notRequiredCats.length}</span>
                </button>
                {notRequiredOpen && notRequiredCats.map(c => railItem(c, true))}
              </>
            )}
          </div>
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
        </nav>

        {/* The selected category */}
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex flex-shrink-0 items-center gap-3 px-5 pb-2 pt-4">
            <h2 className="truncate text-[17px] font-semibold text-[#2C2825] dark:text-foreground" data-testid="details-category-title">{effectiveCategory}</h2>
            <span className="whitespace-nowrap text-[12px] tabular-nums text-[#898680]">
              {catProgress.total > 0 ? `${catProgress.done}/${catProgress.total} done` : notRequiredCats.includes(effectiveCategory) ? "Not required" : "Nothing required yet"}
            </span>
            <div className="flex-1" />
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 border-[#E5E2DC] text-[13px] font-normal dark:border-[#36332F]"
              onClick={goNext}
              disabled={!nextCat}
              title="Next category (Ctrl/⌘ + Enter)"
              data-testid="details-next-category"
            >
              {nextCat ? <>Next: <span className="max-w-[160px] truncate">{nextCat}</span></> : "Last category"}
              <kbd className="ml-1 rounded border border-[#E5E2DC] px-1 text-[10px] text-[#898680] dark:border-[#36332F]">⌘↵</kbd>
            </Button>
          </div>

          {/* Header */}
          <div className="flex-shrink-0 border-b border-[#E5E2DC] px-5 dark:border-[#36332F]">
            <div className="grid h-8 items-center" style={{ gridTemplateColumns: gridTemplate }}>
              <div className="flex min-w-0 items-center gap-2 pr-2">
                <Checkbox
                  checked={selectAllState(selected, visibleIds)}
                  onClick={e => { e.preventDefault(); toggleSelectAll(); }}
                  className="h-3.5 w-3.5 flex-shrink-0 rounded-[3px] opacity-60"
                  aria-label="Select all rows in this category"
                  data-testid="details-select-all"
                />
                <span className="flex items-center gap-1.5 text-[12px] text-[#898680]"><PropertyIcon type="title" className="text-[#A39E98]" />Item</span>
              </div>
              {columnProps.map((p, i) => (
                <div key={p.id} className="min-w-0 px-1">
                  <PropertyHeader
                    prop={p}
                    align={p.type === "checkbox" ? "center" : p.type === "number" ? "end" : "start"}
                    canMoveLeft={i > 0}
                    canMoveRight={i < columnProps.length - 1}
                    actions={propActions}
                  />
                </div>
              ))}
              <div className="flex justify-end">
                {canManage && <AddPropertyButton onAdd={(label, type, options) => addFieldDef.mutate({ label, type, options })} />}
              </div>
            </div>
          </div>

          {/* Rows */}
          <div
            ref={gridBodyRef}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5"
            onKeyDown={e => { if ((e.target as HTMLElement).hasAttribute("data-cell-row")) nav.onKeyDown(e); }}
          >
            {categoryItems.length === 0 ? (
              <div className="flex h-24 items-center justify-center text-xs text-[#898680]">No items in this category yet</div>
            ) : (
              <DndContext sensors={rowDragSensors} collisionDetection={closestCenter} onDragEnd={handleRowDragEnd}>
                <SortableContext items={visibleIds} strategy={verticalListSortingStrategy}>
                  {categoryItems.map((row, rowIdx) => {
                    const attCount = effectiveCounts[row.id] ?? 0;
                    const out = row.required === false;
                    return (
                      <SortableDetailRow
                        key={row.id}
                        id={row.id}
                        className={cn(
                          "group/erow grid items-start border-b border-[#EFECE7] dark:border-[#2E2B28]",
                          out && "text-[#898680] [&_.rich-text]:text-[#898680]",
                          selected.has(row.id) && "bg-primary/[0.06]",
                        )}
                        style={{ gridTemplateColumns: gridTemplate, minHeight: 36 }}
                      >
                        {grip => (<>
                          <div className="flex min-w-0 items-start gap-1.5 py-[5px] pr-2">
                            {grip}
                            <Checkbox
                              checked={selected.has(row.id)}
                              onClick={e => onSelectClick(e, rowIdx)}
                              className={cn("mt-[5px] h-3.5 w-3.5 flex-shrink-0 rounded-[3px] transition-opacity", selected.size > 0 ? "" : "opacity-0 group-hover/erow:opacity-60 focus-visible:opacity-100")}
                              aria-label={`Select ${row.categoryName || "row"}`}
                              data-testid={`details-select-${row.id}`}
                            />
                            <ItemName value={row.categoryName} onSave={name => update(row.id, { categoryName: name })} />
                            {attCount > 0 && (
                              <button
                                className="mt-[5px] flex flex-shrink-0 items-center gap-0.5 text-data text-[#898680] hover:text-foreground"
                                onClick={() => setAttachmentPanelRow(row)}
                                title={`${attCount} attachment${attCount !== 1 ? "s" : ""}`}
                              >
                                <Paperclip className="h-3 w-3" /><span>{attCount}</span>
                              </button>
                            )}
                          </div>
                          {columnProps.map((p, colIdx) => {
                            const active = nav.isActive(rowIdx, colIdx);
                            return (
                              <div
                                key={p.id}
                                data-cell-row={rowIdx}
                                data-cell-col={colIdx}
                                tabIndex={active ? 0 : -1}
                                onMouseDown={e => {
                                  const t = e.target as HTMLElement;
                                  if (t.closest("input, textarea, select, button, [contenteditable='true']")) return;
                                  nav.setActive({ row: rowIdx, col: colIdx });
                                }}
                                className={cn("min-w-0 rounded-sm px-1 outline-none", active && p.type !== "checkbox" && "ring-1 ring-inset ring-primary/60")}
                              >
                                {renderCell(p, row)}
                              </div>
                            );
                          })}
                          <div className="flex items-start justify-end pt-[7px]">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button className="invisible rounded p-0.5 text-[#898680] hover:text-foreground group-hover/erow:visible data-[state=open]:visible" title="Row options" data-testid={`details-row-menu-${row.id}`}>
                                  <MoreHorizontal className="h-3.5 w-3.5" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-44">
                                <DropdownMenuItem className="flex items-center gap-2 text-xs" onSelect={() => setAttachmentPanelRow(row)}>
                                  <Paperclip className="h-3.5 w-3.5" /> Attachments
                                  {attCount > 0 && <span className="ml-auto text-data text-muted-foreground">{attCount}</span>}
                                </DropdownMenuItem>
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
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </>)}
                      </SortableDetailRow>
                    );
                  })}
                </SortableContext>
              </DndContext>
            )}
            <div className="flex items-center gap-2 py-2">
              <Plus className="h-3.5 w-3.5 flex-shrink-0 text-[#A39E98]" />
              <Input
                value={newItemName}
                onChange={e => setNewItemName(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") addItem(); }}
                placeholder="Add an item…"
                className="h-7 border-0 bg-transparent px-0 text-[13px] shadow-none focus-visible:ring-0"
                data-testid="details-add-item"
              />
            </div>
          </div>

          {selectedRows.length > 0 && (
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
                  {([["required", "Required"], ["completed", "Done"], ["not_required", "Not required"]] as const).map(([t, label]) => (
                    <DropdownMenuItem key={t} className="gap-2 text-xs" onSelect={() => bulkUpdate(detailTickFields(t), `Marked ${label.toLowerCase()}`)}>
                      {label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="h-7 text-xs" data-testid="bulk-tick">Tick / untick</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-48">
                  {([["rfiRequired", "RFI"], ["rfqRequired", "RFQ"], ["labourRequired", "Labour"], ["estimated", "Estimate"], ["takeOffReview", "Take-off review"], ["revisit", "Revisit"]] as const).map(([key, label]) => (
                    <DropdownMenuSub key={key}>
                      <DropdownMenuSubTrigger className="text-xs">{label}</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-32">
                        <DropdownMenuItem className="text-xs" onSelect={() => bulkUpdate({ [key]: true } as Partial<EnoteRow>, `${label} ticked`)}>Tick</DropdownMenuItem>
                        <DropdownMenuItem className="text-xs" onSelect={() => bulkUpdate({ [key]: false } as Partial<EnoteRow>, `${label} unticked`)}>Untick</DropdownMenuItem>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {enoteStatusOptions.length > 0 && isShownIn(activeView, "status") && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="h-7 text-xs" data-testid="bulk-status">Status</Button>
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

      {propertiesOpen && (
        <PropertiesPanel
          ordered={orderedNoItem}
          view={activeView}
          onToggle={id => setViewsPref(toggleInView(viewsPref, viewsPref.active, id))}
          onReorder={(id, over) => setViewsPref(reorderProperty(allProps, viewsPref, id, over))}
          onClose={() => setPropertiesOpen(false)}
          addButton={canManage ? <AddPropertyButton onAdd={(label, type, options) => addFieldDef.mutate({ label, type, options })} /> : undefined}
        />
      )}

      {attachmentPanelRow !== null && (
        <AttachmentPanel
          row={attachmentPanelRow}
          open={attachmentPanelRow !== null}
          onClose={() => setAttachmentPanelRow(null)}
          onCountChange={(rowId, count) => setAttachmentCounts(prev => ({ ...prev, [rowId]: count }))}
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
