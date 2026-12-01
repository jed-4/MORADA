import { useState, useCallback, useMemo, useRef, useEffect, type CSSProperties, type ReactNode } from "react";
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { BulkSelectionBar, selectAllState } from "@/components/estimates/BulkSelectionBar";
import { useResizableColumns, fitWidthFromHandle } from "@/components/useResizableColumns";
import { DetailColumnsForm } from "@/components/estimates/DetailColumnsForm";
import { useGridNavigation, type GridCoord } from "@/components/spreadsheet/useGridNavigation";
import { useQuery, useMutation } from "@tanstack/react-query";
import type { DetailFieldDef } from "@shared/schema";
import { detailGroupRequired, detailProgress, detailTickFields, detailTickOf, nextDetailTick, type DetailTick } from "@shared/detailTick";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CheckCircle2,
  Circle,
  GripVertical,
  MinusCircle,
  Plus,
  Trash2,
  StickyNote,
  EyeOff,
  Columns3,
  Pencil,
  ChevronUp,
  ChevronDown,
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

interface EnoteRow {
  id: string;
  estimateId: string;
  groupName: string;
  categoryName: string;
  sortOrder: number;
  required: boolean | null;
  brainstormNotes: string | null;
  rfiRequired: boolean;
  rfqRequired: boolean;
  rfqDate: string | null;
  labourRequired: boolean;
  estimatorNotes: string | null;
  completed: boolean;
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

// ─── Column definitions ───────────────────────────────────────────────────────

interface ColDef {
  id: string;
  label: string;
  defaultWidth: number;
  minWidth: number;
  visible: boolean;
}

/** Used when a column has no usable width, so the grid cannot collapse. */
const FALLBACK_COL_WIDTH = 120;

const DEFAULT_COLUMNS: ColDef[] = [
  // One tick: empty = not required, soft = required, green = done (shared/detailTick).
  { id: "required",       label: "Done",            defaultWidth: 56,  minWidth: 48,  visible: true },
  { id: "brainstorm",     label: "Brainstorm Notes", defaultWidth: 180, minWidth: 80,  visible: true },
  { id: "rfi",            label: "RFI",              defaultWidth: 44,  minWidth: 40,  visible: true },
  { id: "rfq",            label: "RFQ",              defaultWidth: 44,  minWidth: 40,  visible: true },
  { id: "rfqDate",        label: "RFQ Date",         defaultWidth: 96,  minWidth: 70,  visible: true },
  { id: "labour",         label: "Labour",           defaultWidth: 52,  minWidth: 44,  visible: true },
  { id: "estimatorNotes", label: "Estimator Notes",  defaultWidth: 180, minWidth: 80,  visible: true },
  { id: "status",         label: "Status",           defaultWidth: 120, minWidth: 90,  visible: true },
];

/**
 * Which Details columns are hidden.
 *
 * Widths and order are no longer kept here — they come from
 * useResizableColumns, the same mechanism the template grid, the labour sheet,
 * the price list and the allowance tables already use. This screen had its own
 * private copy of all three, which is how it ended up the only grid that
 * reorders with buttons instead of by dragging a header, and how it got a
 * width map that did not include the company's own columns (#282).
 *
 * Kept global rather than per estimate, matching those other grids: a column
 * layout is something about the person reading it, not about the job.
 */
const HIDDEN_KEY = "enotes_hidden_columns";

function loadHidden(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    if (raw) return JSON.parse(raw) as string[];
  } catch (_) {}
  return [];
}

function saveHidden(hidden: string[]) {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
  } catch (_) {}
}

/** GET JSON, throwing on a non-2xx so the query shows an error instead of
 *  handing the grid an error object as if it were rows (which crashed it). */
async function fetchJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(`${r.status}: ${r.statusText}`);
  return r.json();
}

// ─── NotePopover ──────────────────────────────────────────────────────────────

function NotePopover({
  value,
  placeholder,
  onSave,
}: {
  value: string | null;
  placeholder: string;
  onSave: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value ?? "");

  /** Esc throws the edit away (as on the Labour sheet); anything else that
   *  closes the box — Enter, Save, clicking away — saves it. */
  const cancel = () => {
    setDraft(value ?? "");
    setOpen(false);
  };

  const handleOpenChange = (o: boolean) => {
    if (!o) {
      const trimmed = draft.trim();
      if (trimmed !== (value ?? "")) {
        onSave(trimmed);
      }
    } else {
      setDraft(value ?? "");
    }
    setOpen(o);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <span
          className="text-xs text-muted-foreground cursor-pointer hover:text-foreground line-clamp-1 min-h-[20px] flex items-center w-full"
          title={value || undefined}
        >
          {value ? (
            <span className="truncate">{value}</span>
          ) : (
            <span className="opacity-30 italic">{placeholder}</span>
          )}
        </span>
      </PopoverTrigger>
      {/* The popover renders in a portal, but React still bubbles its events
          up to the grid cell that owns it — whose mousedown makes the cell
          active and FOCUSES it, which pulled focus out of the textarea and
          closed the box the moment you clicked to place the cursor. Nothing
          inside the box is the grid's business, so it stops here. */}
      <PopoverContent
        className="w-72 p-2"
        align="start"
        side="bottom"
        onMouseDown={e => e.stopPropagation()}
        onPointerDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
        // Radix closes on Esc itself (a document listener) and reports it as
        // an ordinary close, which saved. Esc is a cancel.
        onEscapeKeyDown={e => { e.preventDefault(); cancel(); }}
      >
        <Textarea
          autoFocus
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            // Like a spreadsheet note: Enter saves, Shift+Enter is a new
            // line (Alt/Cmd+Enter too — Google Sheets' keys). Esc closes.
            if (e.key === "Enter" && (e.altKey || e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              const el = e.currentTarget;
              const at = el.selectionStart ?? draft.length;
              const end = el.selectionEnd ?? at;
              setDraft(draft.slice(0, at) + "\n" + draft.slice(end));
              requestAnimationFrame(() => el.setSelectionRange(at + 1, at + 1));
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              cancel();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleOpenChange(false);
            }
          }}
          placeholder={placeholder}
          className="min-h-[80px] text-xs resize-none"
          rows={4}
        />
        <div className="flex justify-between items-center mt-1.5">
          <span className="text-data text-muted-foreground">Enter saves · Shift+Enter new line · Esc cancels</span>
          <Button size="sm" className="h-6 text-xs px-2" onClick={() => handleOpenChange(false)}>
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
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

// ─── ColumnsDropdown ──────────────────────────────────────────────────────────

function ColumnsDropdown({
  columns,
  hidden,
  onToggle,
  onMoveUp,
  onMoveDown,
  customIds,
  customDefs,
  onAddColumn,
  onRemoveColumn,
  onEditColumn,
}: {
  columns: ColDef[];
  hidden: string[];
  onToggle: (id: string) => void;
  onMoveUp: (id: string) => void;
  onMoveDown: (id: string) => void;
  /** Ids of the company's own columns — the only ones that can be removed. */
  customIds: Set<string>;
  /** The company's own column definitions, so one can be opened for editing. */
  customDefs: { id: string; label: string; type: string; options?: unknown }[];
  onAddColumn: (label: string, type: string, options: string[]) => void;
  onRemoveColumn: (id: string) => void;
  onEditColumn: (id: string, label: string, type: string, options: string[]) => void;
}) {
  // Which of the company's own columns is open for editing, if any.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingDef = customDefs.find(d => d.id === editingId) ?? null;
  return (
    // A Popover rather than a DropdownMenu: this holds a form, and a menu's
    // keyboard handling (typeahead, arrow keys, Escape) is built for items.
    <Popover>
      <PopoverTrigger asChild>
        <button
          className="flex items-center gap-1.5 text-table px-2 py-1 rounded border border-border/50 text-muted-foreground hover:text-foreground transition-colors"
          title="Manage columns"
        >
          <Columns3 className="w-3 h-3" />
          Columns
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1" onOpenAutoFocus={e => e.preventDefault()}>
        {columns.map((col, idx) => {
          const isHidden = hidden.includes(col.id);
          const isFirst = idx === 0;
          const isLast = idx === columns.length - 1;
          return (
            <div
              key={col.id}
              className="flex items-center gap-2 px-2 py-1 rounded hover-elevate"
            >
              <Checkbox
                id={`col-toggle-${col.id}`}
                checked={!isHidden}
                onCheckedChange={() => onToggle(col.id)}
                className="flex-shrink-0"
              />
              <label
                htmlFor={`col-toggle-${col.id}`}
                className="flex-1 text-xs cursor-pointer select-none"
              >
                {col.label}
              </label>
              <div className="flex flex-col">
                <button
                  className="text-muted-foreground/50 hover:text-foreground disabled:opacity-20"
                  onClick={() => onMoveUp(col.id)}
                  disabled={isFirst}
                  title="Move up"
                >
                  <ChevronUp className="w-3 h-3" />
                </button>
                <button
                  className="text-muted-foreground/50 hover:text-foreground disabled:opacity-20"
                  onClick={() => onMoveDown(col.id)}
                  disabled={isLast}
                  title="Move down"
                >
                  <ChevronDown className="w-3 h-3" />
                </button>
              </div>
              {customIds.has(col.id) && (
                <>
                  {/* Renaming one of your own columns had no way in at all:
                      the server has accepted a change since the feature
                      shipped, and the only options on screen were add and
                      remove — so a typo in a column name meant deleting it
                      and losing every value recorded against it. */}
                  <button
                    className="text-muted-foreground/50 hover:text-foreground flex-shrink-0"
                    onClick={() => setEditingId(editingId === col.id ? null : col.id)}
                    title="Edit this column"
                    data-testid={`edit-detail-column-${col.id}`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    className="text-muted-foreground/50 hover:text-destructive flex-shrink-0"
                    onClick={() => onRemoveColumn(col.id)}
                    title="Remove this column"
                    data-testid={`remove-detail-column-${col.id}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          );
        })}

        {/* Your own columns. Managed here rather than in Settings because this
            is where you are when you notice one is wrong. */}
        <div className="mt-1 border-t border-border pt-2 px-2 pb-1">
          {editingDef ? (
            <DetailColumnsForm
              key={editingDef.id}
              initial={{
                label: editingDef.label,
                type: editingDef.type,
                options: Array.isArray(editingDef.options) ? (editingDef.options as string[]) : [],
              }}
              onSave={(label, type, options) => {
                onEditColumn(editingDef.id, label, type, options);
                setEditingId(null);
              }}
              onCancel={() => setEditingId(null)}
            />
          ) : (
            <DetailColumnsForm onAdd={onAddColumn} />
          )}
        </div>
      </PopoverContent>
    </Popover>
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
            <div className="py-8 text-center text-sm text-muted-foreground">Loading…</div>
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

// ─── Main component ───────────────────────────────────────────────────────────

interface Props {
  estimateId: string;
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

/**
 * The row's tick. A plain function, NOT a component declared inside
 * EstimateEnotes: a component defined in render is a new type every render, so
 * the mousedown that selects the cell remounted the icon, the press and the
 * release landed on different elements, and the browser never fired a click —
 * the tick could not be changed at all.
 */
function tickIcon(t: DetailTick) {
  if (t === "completed") return <CheckCircle2 className="w-4 h-4 fill-status-success text-white flex-shrink-0" />;
  if (t === "not_required") return <Circle className="w-4 h-4 text-muted-foreground/50 flex-shrink-0" />;
  return <CheckCircle2 className="w-4 h-4 text-status-success/60 flex-shrink-0" />;
}

/** What the tick is, and what clicking it does. */
const TICK_TITLE: Record<DetailTick, string> = {
  required: "Required — click when done",
  completed: "Done — click to reopen",
  not_required: "Not required — click to mark required",
};

export default function EstimateEnotes({ estimateId }: Props) {
  const { toast } = useToast();

  // ── Left-panel state ──────────────────────────────────────────────────────
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [editingCell, setEditingCell] = useState<{ id: string; field: string } | null>(null);
  const [editValue, setEditValue] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newItemName, setNewItemName] = useState("");
  const [hideNotRequired, setHideNotRequired] = useState(false);
  /** Rows ticked for the bulk bar. Only rows in the open category count. */
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const lastSelectedIdx = useRef<number | null>(null);
  /** Row waiting on the delete confirmation. */
  const [deletingRow, setDeletingRow] = useState<EnoteRow | null>(null);
  /** Result of the last bulk edit, shown in the bar until the selection changes. */
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  useEffect(() => { setBulkNote(null); }, [selected]);
  const newCatInputRef = useRef<HTMLInputElement>(null);
  const newItemInputRef = useRef<HTMLInputElement>(null);

  // ── Attachment panel state ────────────────────────────────────────────────
  const [attachmentPanelRow, setAttachmentPanelRow] = useState<EnoteRow | null>(null);
  const [attachmentCounts, setAttachmentCounts] = useState<Record<string, number>>({});

  // ── Template dialog state ─────────────────────────────────────────────────
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [saveTemplateName, setSaveTemplateName] = useState("");
  const [applyTemplateOpen, setApplyTemplateOpen] = useState(false);
  const [selectedTemplateSetId, setSelectedTemplateSetId] = useState<string>("");
  const [applyReplaceExisting, setApplyReplaceExisting] = useState<"replace" | "merge">("replace");

  // ── Which columns are hidden (widths and order live in the shared hook) ───
  const [hidden, setHidden] = useState<string[]>(() => loadHidden());

  /**
   * The company's own Details columns, which sit alongside the built-in ones.
   * A column is identified by its definition id, and its value lives in the
   * row's `customFields` under that id.
   */
  const { data: fieldDefs = [] } = useQuery<DetailFieldDef[]>({
    queryKey: ["/api/detail-field-defs"],
  });

  const customCols = useMemo<ColDef[]>(
    () => fieldDefs.map(d => ({
      id: d.id,
      label: d.label,
      defaultWidth: d.type === "checkbox" ? 64 : d.type === "date" ? 110 : 150,
      minWidth: 48,
      visible: true,
    })),
    [fieldDefs],
  );
  const addFieldDef = useMutation({
    mutationFn: (body: { label: string; type: string; options: string[] }) =>
      apiRequest("/api/detail-field-defs", "POST", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/detail-field-defs"] }),
  });

  /**
   * Retires the column rather than deleting it: the values already recorded
   * against it stay in each row, so adding it back brings them with it.
   */
  const updateFieldDef = useMutation({
    mutationFn: ({ id, ...body }: { id: string; label: string; type: string; options: string[] }) =>
      apiRequest(`/api/detail-field-defs/${id}`, "PATCH", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/detail-field-defs"] }),
  });

  const removeFieldDef = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/detail-field-defs/${id}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/detail-field-defs"] }),
  });

  const defById = useMemo(
    () => Object.fromEntries(fieldDefs.map(d => [d.id, d])) as Record<string, DetailFieldDef>,
    [fieldDefs],
  );

  /**
   * Every column this grid can draw — the built-ins plus the company's own.
   * Order and widths are decided by the shared hook below, not here.
   */
  const allCols = useMemo<ColDef[]>(() => [...DEFAULT_COLUMNS, ...customCols], [customCols]);

  /**
   * Widths and order, from the same mechanism every other bespoke grid uses.
   *
   * `item` is first, fixed and flexible: it never moves and soaks up the
   * leftover width, which is what the hard-coded `1fr` used to do. The 52px
   * actions column is the trailing track.
   *
   * Hidden columns are filtered out before the hook sees them, the way the
   * template grid does it, so a hidden column takes no track.
   */
  const shownCols = useMemo(
    () => allCols.filter(c => !hidden.includes(c.id)),
    [allCols, hidden],
  );

  const detailCols = useResizableColumns(
    "estimate-details",
    useMemo(
      () => [
        { key: "item", defaultWidth: 240, flex: true, fixed: true },
        ...shownCols.map(c => ({ key: c.id, defaultWidth: c.defaultWidth })),
      ],
      [shownCols],
    ),
    52,
    { reorderable: true },
  );

  /** The visible columns in the order the hook decided, `item` excluded. */
  const visibleCols = useMemo<ColDef[]>(() => {
    const byId = Object.fromEntries(allCols.map(c => [c.id, c]));
    return detailCols.cols
      .filter((c: { key: string }) => c.key !== "item")
      .map((c: { key: string }) => byId[c.key])
      .filter(Boolean) as ColDef[];
  }, [detailCols.cols, allCols]);

  /** For the Columns popover, which lists hidden ones too. */
  const orderedCols = useMemo<ColDef[]>(() => {
    const rest = allCols.filter(c => !visibleCols.find(v => v.id === c.id));
    return [...visibleCols, ...rest];
  }, [allCols, visibleCols]);

  const gridTemplate = detailCols.gridTemplate;

  /** Header scrolls sideways with the rows (it sits outside their scroller). */
  const headerScrollRef = useRef<HTMLDivElement>(null);
  /** Rows and header are at least as wide as the columns (+ px-3 padding), so
   *  a wide layout scrolls sideways instead of squeezing — Google Sheets. */
  const gridMinWidth = detailCols.minWidth + 24;

  /** Double-click a column edge: fit it to its contents. */
  const fitColumn = useCallback((colId: string, e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    const w = fitWidthFromHandle(e.currentTarget);
    if (w) detailCols.setWidth(colId, w);
  }, [detailCols]);

  /** Resize, through the shared hook. Its own minimum applies. */
  const startResize = useCallback((colId: string, e: React.MouseEvent) => {
    e.preventDefault();
    const current = detailCols.cols.find((c: { key: string }) => c.key === colId);
    detailCols.startResize(colId, e.clientX, current?.width ?? FALLBACK_COL_WIDTH);
  }, [detailCols]);

  // ── Toggle column visibility ──────────────────────────────────────────────
  const toggleCol = useCallback((id: string) => {
    setHidden(prev => {
      const next = prev.includes(id) ? prev.filter(h => h !== id) : [...prev, id];
      saveHidden(next);
      return next;
    });
  }, []);

  /**
   * Up and down still move a column, now through the hook's own order, so the
   * buttons and dragging a header agree. Kept alongside dragging rather than
   * replaced by it: the popover is where you go when you know which column you
   * want and it is off the side of the screen.
   */
  const moveColUp = useCallback((id: string) => {
    const idx = visibleCols.findIndex(c => c.id === id);
    if (idx <= 0) return;
    detailCols.moveColumn(id, visibleCols[idx - 1].id);
  }, [visibleCols, detailCols]);

  const moveColDown = useCallback((id: string) => {
    const idx = visibleCols.findIndex(c => c.id === id);
    if (idx < 0 || idx >= visibleCols.length - 1) return;
    detailCols.moveColumn(id, visibleCols[idx + 1].id);
  }, [visibleCols, detailCols]);

  // ── Data queries ──────────────────────────────────────────────────────────
  const { data: enotes = [], isLoading, isError: enotesError, refetch: refetchEnotes } = useQuery<EnoteRow[]>({
    queryKey: ["/api/estimates", estimateId, "enotes"],
    queryFn: () => fetchJson<EnoteRow[]>(`/api/estimates/${estimateId}/enotes`),
  });

  const { data: serverCounts = {} } = useQuery<Record<string, number>>({
    queryKey: ["/api/estimates", estimateId, "enotes", "attachment-counts"],
    queryFn: () => fetchJson<Record<string, number>>(`/api/estimates/${estimateId}/enotes/attachment-counts`),
  });

  // Merge server counts with local overrides
  const effectiveCounts = useMemo(
    () => ({ ...serverCounts, ...attachmentCounts }),
    [serverCounts, attachmentCounts]
  );

  const { data: fieldCategories = [] } = useQuery<FieldCategory[]>({
    queryKey: ["/api/field-categories"],
  });

  const enoteStatusCategory = useMemo(
    () => fieldCategories.find((c: FieldCategory) => c.key === "enote.status"),
    [fieldCategories]
  );

  const { data: enoteStatusOptions = [] } = useQuery<FieldOption[]>({
    queryKey: ["/api/field-options", enoteStatusCategory?.id],
    enabled: !!enoteStatusCategory?.id,
    queryFn: async () => {
      return apiRequest(`/api/field-categories/${enoteStatusCategory!.id}/options`, "GET") as Promise<FieldOption[]>;
    },
  });

  // ── Mutations ──────────────────────────────────────────────────────────────
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<EnoteRow> }) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/${id}`, "PATCH", data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", estimateId, "enotes"] });
      const prev = queryClient.getQueryData<EnoteRow[]>(["/api/estimates", estimateId, "enotes"]);
      queryClient.setQueryData<EnoteRow[]>(["/api/estimates", estimateId, "enotes"], old =>
        old?.map(r => r.id === id ? { ...r, ...data } : r) ?? []
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      queryClient.setQueryData(["/api/estimates", estimateId, "enotes"], ctx?.prev);
      toast({ title: "Save failed", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId, "enotes"] }),
  });

  const createMutation = useMutation({
    mutationFn: (data: Partial<EnoteRow>) =>
      apiRequest(`/api/estimates/${estimateId}/enotes`, "POST", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId, "enotes"] }),
    onError: () => toast({ title: "Failed to add", variant: "destructive" }),
  });

  const addCustomRowMutation = useMutation({
    mutationFn: (groupName: string) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/rows`, "POST", { groupName }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId, "enotes"] }),
    onError: () => toast({ title: "Failed to add row", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/${id}`, "DELETE"),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["/api/estimates", estimateId, "enotes"] });
      const prev = queryClient.getQueryData<EnoteRow[]>(["/api/estimates", estimateId, "enotes"]);
      queryClient.setQueryData<EnoteRow[]>(["/api/estimates", estimateId, "enotes"], old =>
        old?.filter(r => r.id !== id) ?? []
      );
      return { prev };
    },
    onError: (e, _v, ctx) => {
      queryClient.setQueryData(["/api/estimates", estimateId, "enotes"], ctx?.prev);
      toast({
        title: "Delete failed",
        description: isLastRowError(e) ? LAST_ROW_HELP : undefined,
        variant: "destructive",
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId, "enotes"] }),
  });

  const update = useCallback((id: string, data: Partial<EnoteRow>) => {
    updateMutation.mutate({ id, data });
  }, [updateMutation]);

  // ── Template queries & mutations ───────────────────────────────────────────
  const { data: templateSets = [] } = useQuery<Array<{ id: string; name: string; createdAt: string }>>({
    queryKey: ["/api/enote-template-sets"],
  });

  const saveAsTemplateMutation = useMutation({
    mutationFn: (name: string) =>
      apiRequest(`/api/estimates/${estimateId}/save-as-enote-template`, "POST", { name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/enote-template-sets"] });
      toast({ title: "Template saved", description: `"${saveTemplateName}" saved as Details template` });
      setSaveTemplateOpen(false);
      setSaveTemplateName("");
    },
    onError: () => toast({ title: "Save failed", variant: "destructive" }),
  });

  const applyTemplateMutation = useMutation({
    mutationFn: ({ templateSetId, replaceExisting }: { templateSetId: string; replaceExisting: boolean }) =>
      apiRequest(`/api/estimates/${estimateId}/apply-enote-template/${templateSetId}`, "POST", { replaceExisting }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId, "enotes"] });
      toast({ title: "Template applied" });
      setApplyTemplateOpen(false);
      setSelectedTemplateSetId("");
    },
    onError: () => toast({ title: "Apply failed", variant: "destructive" }),
  });

  const commitEdit = (row: EnoteRow, field: "rfqDate") => {
    if (editingCell?.id === row.id && editingCell?.field === field) {
      const current = row[field] ?? "";
      if (editValue !== current) update(row.id, { [field]: editValue || null });
      setEditingCell(null);
    }
  };

  const setTick = (row: EnoteRow, t: DetailTick) => update(row.id, detailTickFields(t));
  const onTickClick = (row: EnoteRow) =>
    setTick(row, nextDetailTick(detailTickOf(row)));

  // ── Derived data ───────────────────────────────────────────────────────────
  const categoryNames = useMemo(() => [...new Set(enotes.map(r => r.groupName))], [enotes]);

  /** Row menu → Duplicate: same answers, new custom row in the same category. */
  const duplicateRow = useCallback((row: EnoteRow) => {
    const { id: _id, estimateId: _e, sortOrder: _s, createdAt: _c, updatedAt: _u, ...fields } = row as any;
    createMutation.mutate({ ...fields, completed: false, isCustom: true });
  }, [createMutation]);

  /** Row menu → Move to category. */
  const moveRow = useCallback((row: EnoteRow, groupName: string) => {
    update(row.id, { groupName });
    toast({ title: `Moved to ${groupName}` });
  }, [update, toast]);
  /** Hide Not Required also drops categories with nothing left to show. */
  const shownCategories = useMemo(() => {
    if (!hideNotRequired) return categoryNames;
    const live = new Set(enotes.filter(r => detailTickOf(r) !== "not_required").map(r => r.groupName));
    return categoryNames.filter(c => live.has(c));
  }, [categoryNames, enotes, hideNotRequired]);
  // The choice itself is kept, so turning the filter off returns to it. While
  // it is hidden, show the next category down (or the last one). With every
  // category hidden, stay put: the filter button lives in that pane.
  const effectiveCategory = (() => {
    const wanted = selectedCategory || categoryNames[0] || "";
    if (shownCategories.length === 0 || shownCategories.includes(wanted)) return wanted;
    const at = categoryNames.indexOf(wanted);
    return shownCategories.find(c => categoryNames.indexOf(c) > at) ?? shownCategories[shownCategories.length - 1];
  })();

  const categoryItems = useMemo(() => {
    const all = enotes.filter(r => r.groupName === effectiveCategory);
    return hideNotRequired ? all.filter(r => detailTickOf(r) !== "not_required") : all;
  }, [enotes, effectiveCategory, hideNotRequired]);

  // ── Drag to reorder ───────────────────────────────────────────────────────
  // 6px before a drag starts, so a plain click on the grip does nothing.
  const rowDragSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const reorderMutation = useMutation({
    mutationFn: ({ updates }: { updates: { id: string; sortOrder: number }[]; next: EnoteRow[] }) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/reorder`, "PATCH", { updates }),
    onMutate: async ({ next }) => {
      const key = ["/api/estimates", estimateId, "enotes"];
      await queryClient.cancelQueries({ queryKey: key });
      const prev = queryClient.getQueryData<EnoteRow[]>(key);
      queryClient.setQueryData<EnoteRow[]>(key, next);
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(["/api/estimates", estimateId, "enotes"], ctx.prev);
      toast({ title: "Couldn't save the new order", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId, "enotes"] }),
  });
  /**
   * Categories have no order of their own — they show in the order their first
   * row comes in the whole list. So the category's rows are shuffled among the
   * SLOTS they already hold and the list renumbered from there: no category
   * moves, rows hidden by the filter keep their place relative to the rest, and
   * rows that shared a sortOrder stop doing so. Only changed rows are sent.
   */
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
    lastSelectedIdx.current = null; // a Shift+click range would span the old order
    if (updates.length > 0) reorderMutation.mutate({ updates, next });
  };

  // ── Bulk selection ─────────────────────────────────────────────────────────
  // A selection belongs to the category on screen: switching category (or the
  // filter hiding a row) drops what can no longer be seen, so the bar never
  // acts on rows you can't see.
  useEffect(() => { setSelected(new Set()); lastSelectedIdx.current = null; }, [effectiveCategory]);
  const visibleIds = useMemo(() => categoryItems.map(r => r.id), [categoryItems]);
  const selectedRows = useMemo(() => categoryItems.filter(r => selected.has(r.id)), [categoryItems, selected]);
  const clearSelection = useCallback(() => { setSelected(new Set()); lastSelectedIdx.current = null; }, []);

  /** Click toggles one row; Shift+click selects the range from the last click. */
  const onSelectClick = (e: React.MouseEvent, rowIdx: number) => {
    e.preventDefault(); // we own the checked state, not Radix
    e.stopPropagation();
    const id = visibleIds[rowIdx];
    setSelected(prev => {
      const next = new Set(prev);
      const from = lastSelectedIdx.current;
      if (e.shiftKey && from !== null && from !== rowIdx) {
        const [a, b] = from < rowIdx ? [from, rowIdx] : [rowIdx, from];
        for (let i = a; i <= b; i++) next.add(visibleIds[i]);
      } else if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    lastSelectedIdx.current = rowIdx;
  };

  const toggleSelectAll = () => {
    const state = selectAllState(selected, visibleIds);
    setSelected(state === true ? new Set() : new Set(visibleIds));
  };

  type BulkBody =
    | { action: "update"; ids: string[]; changes: Partial<EnoteRow>; label?: string }
    | { action: "delete" | "duplicate"; ids: string[]; label?: string };

  const enotesKey = ["/api/estimates", estimateId, "enotes"];
  const bulkMutation = useMutation({
    mutationFn: ({ label: _l, ...body }: BulkBody) =>
      apiRequest(`/api/estimates/${estimateId}/enotes/bulk-action`, "POST", body) as Promise<{ count: number }>,
    onMutate: async (body) => {
      if (body.action !== "update") return {};
      await queryClient.cancelQueries({ queryKey: enotesKey });
      const prev = queryClient.getQueryData<EnoteRow[]>(enotesKey);
      const ids = new Set(body.ids);
      queryClient.setQueryData<EnoteRow[]>(enotesKey, old =>
        old?.map(r => (ids.has(r.id) ? { ...r, ...body.changes } : r)) ?? []);
      return { prev };
    },
    onSuccess: (res, body) => {
      const n = res?.count ?? body.ids.length;
      const rows = (k: number) => `${k} row${k === 1 ? "" : "s"}`;
      if (body.action === "delete") {
        toast({ title: `Deleted ${rows(n)}` });
        clearSelection();
      } else if (body.action === "duplicate") {
        toast({ title: `Duplicated ${rows(n)}`, description: "The copies are at the bottom of this category." });
        clearSelection();
      } else if (body.action === "update" && body.changes.groupName) {
        toast({ title: `Moved ${rows(n)} to ${body.changes.groupName}` });
        clearSelection();
      } else {
        setBulkNote(body.label ?? `Updated ${rows(n)}`);
      }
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
  /** What else goes with these rows, for the delete confirmation. */
  const deleteNoteFor = (rows: EnoteRow[]): string | undefined => {
    if (rows.length === 0) return undefined;
    const files = rows.reduce((n, r) => n + (effectiveCounts[r.id] ?? 0), 0);
    const inCategory = enotes.filter(r => r.groupName === rows[0].groupName).length;
    return [
      files > 0 ? `${files} attachment${files === 1 ? "" : "s"} will go too.` : "",
      rows.length === inCategory ? `This also removes the category "${rows[0].groupName}".` : "",
    ].filter(Boolean).join(" ") || undefined;
  };
  // The one refusal a person can act on: an empty list refills itself.
  const isLastRowError = (e: unknown) => String((e as Error)?.message ?? "").includes("Keep at least one row");
  const LAST_ROW_HELP = "An empty Details page refills with the standard checklist, so keep at least one row.";

  // ── Spreadsheet keyboard navigation ─────────────────────────────────────────
  // Rows = visible category items, cols = visible data columns. Arrow/Tab/Enter
  // move a highlighted active cell; Enter/Space/typing activates the cell's own
  // widget (checkbox, note, status, date). Reusable across Details + Labour.
  const gridBodyRef = useRef<HTMLDivElement>(null);
  const focusGridCell = useCallback((coord: GridCoord) => {
    gridBodyRef.current
      ?.querySelector<HTMLElement>(`[data-cell-row="${coord.row}"][data-cell-col="${coord.col}"]`)
      ?.focus();
  }, []);
  // Slice 1: navigation + highlight only (no keyboard-driven editing yet), so
  // beginEdit is intentionally omitted — Enter moves down, click still edits.
  const nav = useGridNavigation({
    getDimensions: () => ({ rows: categoryItems.length, cols: visibleCols.length }),
    focusCell: focusGridCell,
  });

  const addCategory = () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    if (categoryNames.includes(trimmed)) {
      if (!shownCategories.includes(trimmed)) setHideNotRequired(false);
      setSelectedCategory(trimmed);
      setNewCategoryName("");
      return;
    }
    // Custom, like "Add blank row": rows you add yourself can be renamed and
    // deleted. (Without isCustom they were locked the moment they appeared.)
    createMutation.mutate({ groupName: trimmed, categoryName: "", isCustom: true }, {
      onSuccess: () => {
        setSelectedCategory(trimmed);
        setNewCategoryName("");
      },
    });
  };

  const addItem = () => {
    const trimmed = newItemName.trim();
    if (!trimmed || !effectiveCategory) return;
    createMutation.mutate({ groupName: effectiveCategory, categoryName: trimmed, isCustom: true }, {
      onSuccess: () => setNewItemName(""),
    });
  };


  // ── Cell renderer per column id ────────────────────────────────────────────
  /** Write one of the company's own columns without disturbing the others. */
  const setCustom = (row: EnoteRow, defId: string, value: unknown) => {
    const current = ((row as any).customFields ?? {}) as Record<string, unknown>;
    update(row.id, { customFields: { ...current, [defId]: value } } as any);
  };

  const renderCell = (colId: string, row: EnoteRow) => {
    // One of the company's own columns. Checked before the switch so a custom
    // column can never be shadowed by a built-in id.
    const def = defById[colId];
    if (def) {
      const current = ((row as any).customFields ?? {}) as Record<string, unknown>;
      const value = current[colId];
      if (def.type === "checkbox") {
        return (
          <div className="flex justify-center">
            <Checkbox checked={value === true} onCheckedChange={v => setCustom(row, colId, !!v)} />
          </div>
        );
      }
      if (def.type === "date") {
        return (
          <input
            type="date"
            value={typeof value === "string" ? value : ""}
            onChange={e => setCustom(row, colId, e.target.value || null)}
            className="w-full bg-transparent px-2 py-0.5 text-table outline-none"
          />
        );
      }
      if (def.type === "select") {
        const options = Array.isArray(def.options) ? (def.options as string[]) : [];
        return (
          <select
            value={typeof value === "string" ? value : ""}
            onChange={e => setCustom(row, colId, e.target.value || null)}
            className="w-full bg-transparent px-1.5 py-0.5 text-table outline-none cursor-pointer"
          >
            <option value="">—</option>
            {/* A value saved before an option was renamed or removed would
                otherwise vanish from the cell without being deleted. */}
            {!options.includes(String(value ?? "")) && value ? (
              <option value={String(value)}>{String(value)}</option>
            ) : null}
            {options.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        );
      }
      return (
        <div className="pl-2 py-0.5 overflow-hidden">
          <NotePopover
            value={typeof value === "string" ? value : ""}
            placeholder="—"
            onSave={v => setCustom(row, colId, v || null)}
          />
        </div>
      );
    }

    switch (colId) {
      case "required": {
        const tick = detailTickOf(row);
        return (
          <div className="flex items-center justify-center gap-0.5">
            {/* Balances the − so the tick sits in the middle of the cell. */}
            <span className="w-3.5 flex-shrink-0" />
            <button
              type="button"
              onClick={() => onTickClick(row)}
              className="flex items-center justify-center rounded-full"
              title={TICK_TITLE[tick]}
              aria-label={TICK_TITLE[tick]}
              data-tick={tick}
              data-testid={`button-required-${row.id}`}
            >
              {tickIcon(tick)}
            </button>
            {tick === "not_required" ? <span className="w-3.5 flex-shrink-0" /> : (
              <button
                type="button"
                onClick={() => setTick(row, "not_required")}
                className="flex w-3.5 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground/50 opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/erow:opacity-100"
                title="Mark not required"
                aria-label="Mark not required"
                data-testid={`button-not-required-${row.id}`}
              >
                <MinusCircle className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      }
      case "brainstorm":
        return (
          <div className="pl-2 py-0.5 overflow-hidden">
            <NotePopover
              value={row.brainstormNotes}
              placeholder="Add notes…"
              onSave={v => update(row.id, { brainstormNotes: v || null })}
            />
          </div>
        );
      case "rfi":
        return (
          <div className="flex justify-center">
            <Checkbox checked={row.rfiRequired} onCheckedChange={v => update(row.id, { rfiRequired: !!v })} />
          </div>
        );
      case "rfq":
        return (
          <div className="flex justify-center">
            <Checkbox checked={row.rfqRequired} onCheckedChange={v => update(row.id, { rfqRequired: !!v })} />
          </div>
        );
      case "rfqDate":
        return (
          <div className="pl-1">
            {editingCell?.id === row.id && editingCell.field === "rfqDate" ? (
              <Input
                autoFocus
                value={editValue}
                onChange={e => setEditValue(e.target.value)}
                onBlur={() => commitEdit(row, "rfqDate")}
                onKeyDown={e => {
                  if (e.key === "Enter") commitEdit(row, "rfqDate");
                  if (e.key === "Escape") setEditingCell(null); // cancel, like everywhere else
                }}
                className="h-6 text-xs focus-visible:ring-0 border-primary"
                placeholder="dd/mm/yy"
              />
            ) : (
              <span
                className="text-xs text-muted-foreground cursor-pointer hover:text-foreground"
                onClick={() => { setEditingCell({ id: row.id, field: "rfqDate" }); setEditValue(row.rfqDate ?? ""); }}
              >
                {row.rfqDate ? row.rfqDate : <span className="opacity-30">—</span>}
              </span>
            )}
          </div>
        );
      case "labour":
        return (
          <div className="flex justify-center">
            <Checkbox checked={row.labourRequired} onCheckedChange={v => update(row.id, { labourRequired: !!v })} />
          </div>
        );
      case "estimatorNotes":
        return (
          <div className="pl-2 py-0.5 overflow-hidden">
            <NotePopover
              value={row.estimatorNotes}
              placeholder="Add notes…"
              onSave={v => update(row.id, { estimatorNotes: v || null })}
            />
          </div>
        );
      case "status":
        return (
          <div className="px-1">
            <StatusPill
              value={row.status}
              options={enoteStatusOptions}
              onChange={key => update(row.id, { status: key })}
            />
          </div>
        );
      default:
        return null;
    }
  };

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 text-muted-foreground text-sm">
        Loading Details…
      </div>
    );
  }

  if (enotesError) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 p-8 text-sm" data-testid="details-load-error">
        <span className="text-muted-foreground">Couldn't load the Details.</span>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => refetchEnotes()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex flex-1 min-h-0 overflow-hidden">

        {/* LEFT: Categories panel */}
        <div className="w-52 flex-shrink-0 border-r border-border flex flex-col bg-muted/20">
          <div className="px-3 py-2 border-b border-border/50 flex-shrink-0">
            <span className="text-data font-semibold uppercase tracking-wider text-muted-foreground">Categories</span>
          </div>
          <div className="flex-1 overflow-y-auto">
            {categoryNames.length === 0 ? (
              <div className="px-3 py-4 text-xs text-muted-foreground italic">No categories yet</div>
            ) : shownCategories.map(cat => {
              const catAll = enotes.filter(r => r.groupName === cat);
              const { done, total } = detailProgress(catAll);
              const isSelected = effectiveCategory === cat;
              return (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`w-full text-left px-3 py-2 flex flex-col gap-0.5 border-b border-border/20 transition-colors hover-elevate ${
                    isSelected ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 w-full">
                    <span className="text-xs font-medium truncate">{cat}</span>
                    {detailGroupRequired(catAll) && (
                      <span
                        className="text-label px-1.5 py-0.5 rounded font-medium flex-shrink-0 border bg-status-success-bg text-status-success border-status-success/30"
                        data-testid={`details-category-required-${cat}`}
                      >
                        Required
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className={`text-data ${total > 0 && done === total ? "text-status-success" : "text-muted-foreground"}`}>
                      {total === 0 && catAll.length > 0 ? "Not required" : `${done}/${total} done`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {shownCategories.length < categoryNames.length && (
            <button
              type="button"
              onClick={() => setHideNotRequired(false)}
              className="px-3 py-1.5 text-left text-data text-muted-foreground hover:text-foreground border-t border-border/50 flex-shrink-0"
              title="Show not-required rows and categories"
              data-testid="details-hidden-categories"
            >
              {categoryNames.length - shownCategories.length} not required, hidden · Show
            </button>
          )}

          {/* Add category input */}
          <div className="p-2 border-t border-border/50 flex-shrink-0 flex gap-1">
            <Input
              ref={newCatInputRef}
              value={newCategoryName}
              onChange={e => setNewCategoryName(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") addCategory(); }}
              placeholder="New category…"
              className="h-7 text-xs"
            />
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 flex-shrink-0"
              onClick={addCategory}
              disabled={!newCategoryName.trim() || createMutation.isPending}
            >
              <Plus className="w-3 h-3" />
            </Button>
          </div>
        </div>

        {/* RIGHT: Items for selected category */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {!effectiveCategory ? (
            <div className="flex-1 flex items-center justify-center flex-col gap-2 text-muted-foreground">
              <StickyNote className="w-8 h-8 text-muted-foreground/40" />
              <p className="text-xs">Add a category on the left to get started</p>
            </div>
          ) : (
            <>
              {/* Filter + Column management bar */}
              <div className="flex-shrink-0 flex items-center gap-2 px-3 py-1.5 border-b border-border/30 bg-background flex-wrap">
                <button
                  onClick={() => setHideNotRequired(v => !v)}
                  className={`flex items-center gap-1.5 text-table px-2 py-1 rounded border transition-colors ${
                    hideNotRequired
                      ? "bg-primary/10 border-primary/30 text-primary"
                      : "border-border/50 text-muted-foreground hover:text-foreground"
                  }`}
                  title="Hide not-required rows, and categories with nothing else in them"
                >
                  <EyeOff className="w-3 h-3" />
                  Hide Not Required
                </button>

                <ColumnsDropdown
                  columns={orderedCols}
                  hidden={hidden}
                  onToggle={toggleCol}
                  onMoveUp={moveColUp}
                  onMoveDown={moveColDown}
                  customIds={new Set(fieldDefs.map(d => d.id))}
                  customDefs={fieldDefs}
                  onAddColumn={(label, type, options) => addFieldDef.mutate({ label, type, options })}
                  onRemoveColumn={id => removeFieldDef.mutate(id)}
                  onEditColumn={(id, label, type, options) => updateFieldDef.mutate({ id, label, type, options })}
                />

                <div className="flex-1" />

                <button
                  onClick={() => {
                    setSelectedTemplateSetId(templateSets[0]?.id ?? "");
                    setApplyTemplateOpen(true);
                  }}
                  className="flex items-center gap-1.5 text-table px-2 py-1 rounded border border-border/50 text-muted-foreground hover:text-foreground hover-elevate"
                  title="Apply a saved template to this estimate"
                  disabled={templateSets.length === 0}
                >
                  <BookTemplate className="w-3 h-3" />
                  Apply Template
                </button>

                <button
                  onClick={() => {
                    setSaveTemplateName("");
                    setSaveTemplateOpen(true);
                  }}
                  className="flex items-center gap-1.5 text-table px-2 py-1 rounded border border-border/50 text-muted-foreground hover:text-foreground hover-elevate"
                  title="Save this estimate's Details layout as a template"
                >
                  <Save className="w-3 h-3" />
                  Save as Template
                </button>
              </div>

              {/* Column header */}
              <div
                ref={headerScrollRef}
                className="flex-shrink-0 bg-muted/50 border-b border-border/50 text-data font-medium text-muted-foreground uppercase tracking-wide select-none overflow-hidden"
              >
                <div
                  className="grid items-center px-3 py-1.5"
                  style={{ gridTemplateColumns: gridTemplate, minWidth: gridMinWidth }}
                >
                  {/* Fixed: Item — stays first, but resizes like the rest */}
                  <div className="relative flex items-center">
                    <Checkbox
                      checked={selectAllState(selected, visibleIds)}
                      onClick={e => { e.preventDefault(); toggleSelectAll(); }}
                      className="mr-2 flex-shrink-0"
                      aria-label="Select all rows in this category"
                      title="Select all"
                      data-testid="details-select-all"
                    />
                    <span className="flex-1 truncate">Item</span>
                    <div
                      className="absolute right-0 top-0 bottom-0 w-3 flex items-center justify-center cursor-col-resize group/resize z-10"
                      onMouseDown={e => startResize("item", e)}
                      onDoubleClick={e => fitColumn("item", e)}
                      title="Drag to resize · double-click to fit"
                      data-testid="details-col-resize-item"
                    >
                      <div className="w-px h-full bg-border/0 group-hover/resize:bg-border/60 transition-colors" />
                    </div>
                  </div>

                  {/* Dynamic visible columns */}
                  {visibleCols.map((col, idx) => {
                    const isCenter = ["required", "rfi", "rfq", "labour"].includes(col.id);
                    return (
                      // Drag the header to move the column, the way the template
                      // grid and the labour sheet already work. The up/down
                      // buttons in the Columns popover move the same order.
                      <div
                        key={col.id}
                        className="relative flex items-center cursor-grab data-[dragging=true]:opacity-40"
                        {...detailCols.headerDragProps(col.id)}
                      >
                        <span className={`flex-1 truncate ${isCenter ? "text-center" : "pl-1"}`}>
                          {col.label}
                        </span>
                        {/* Resize handle — appears on hover between columns */}
                        <div
                          className="absolute right-0 top-0 bottom-0 w-3 flex items-center justify-center cursor-col-resize group/resize z-10"
                          onMouseDown={e => startResize(col.id, e)}
                          onDoubleClick={e => fitColumn(col.id, e)}
                          title="Drag to resize · double-click to fit"
                          data-testid={`details-col-resize-${col.id}`}
                        >
                          <div className="w-px h-full bg-border/0 group-hover/resize:bg-border/60 transition-colors" />
                        </div>
                      </div>
                    );
                  })}

                  {/* Fixed: delete placeholder */}
                  <span />
                </div>
              </div>

              {/* Scrollable rows */}
              <div
                className="flex-1 overflow-auto min-h-0"
                ref={gridBodyRef}
                onScroll={(e) => {
                  if (headerScrollRef.current) headerScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
                }}
                onKeyDown={(e) => {
                  // Only drive grid navigation when focus is on a cell wrapper.
                  // If an editor inside a cell (input / select / popover) is
                  // focused, let it own the keys.
                  if ((e.target as HTMLElement).hasAttribute("data-cell-row")) {
                    nav.onKeyDown(e);
                  }
                }}
              >
                {categoryItems.length === 0 ? (
                  <div className="flex items-center justify-center h-24 text-xs text-muted-foreground italic">
                    {hideNotRequired ? "All rows are hidden by the filter" : "No items in this category yet"}
                  </div>
                ) : (
                <DndContext sensors={rowDragSensors} collisionDetection={closestCenter} onDragEnd={handleRowDragEnd}>
                <SortableContext items={visibleIds} strategy={verticalListSortingStrategy}>
                {categoryItems.map((row, rowIdx) => {
                  const attCount = effectiveCounts[row.id] ?? 0;
                  return (
                    <SortableDetailRow
                      key={row.id}
                      id={row.id}
                      className={`grid items-center px-3 border-b border-border/10 transition-colors group/erow ${
                        detailTickOf(row) === "not_required" ? "text-muted-foreground" : ""
                      } ${selected.has(row.id) ? "bg-primary/[0.07]" : detailTickOf(row) === "completed" ? "bg-status-success-bg/50" : ""}`}
                      style={{ gridTemplateColumns: gridTemplate, minHeight: "34px", minWidth: gridMinWidth }}
                    >
                      {grip => (<>
                      {/* Fixed: Item name + attachment badge */}
                      <div className="flex items-center gap-1.5 min-w-0">
                        {grip}
                        <Checkbox
                          checked={selected.has(row.id)}
                          onClick={e => onSelectClick(e, rowIdx)}
                          className={`mr-0.5 flex-shrink-0 transition-opacity ${
                            selected.size > 0 ? "" : "opacity-0 group-hover/erow:opacity-100 focus-visible:opacity-100"
                          }`}
                          aria-label={`Select ${row.categoryName || "row"}`}
                          title="Select (Shift+click for a range)"
                          data-testid={`details-select-${row.id}`}
                        />
                        <ItemName
                          value={row.categoryName}
                          onSave={name => update(row.id, { categoryName: name })}
                        />
                        {attCount > 0 && (
                          <button
                            className="flex items-center gap-0.5 text-data text-muted-foreground hover:text-foreground flex-shrink-0"
                            onClick={() => setAttachmentPanelRow(row)}
                            title={`${attCount} attachment${attCount !== 1 ? "s" : ""}`}
                          >
                            <Paperclip className="w-3 h-3" />
                            <span>{attCount}</span>
                          </button>
                        )}
                      </div>

                      {/* Dynamic visible columns — each a keyboard-navigable cell.
                          Checkbox-type cells don't show the active-cell ring (it
                          looked odd around a checkbox); the focus outline on the
                          box itself is enough. */}
                      {visibleCols.map((col, colIdx) => {
                        const isCheckboxCol = col.id === "rfi" || col.id === "rfq" || col.id === "labour" || col.id === "required";
                        const active = nav.isActive(rowIdx, colIdx);
                        return (
                          <div
                            key={col.id}
                            data-cell-row={rowIdx}
                            data-cell-col={colIdx}
                            tabIndex={active ? 0 : -1}
                            onMouseDown={e => {
                              // Not when the click is INSIDE an editor in the
                              // cell (date, select, the RFQ-date box) or in a
                              // popover the cell owns: making the cell active
                              // focuses it, which stole focus from the editor
                              // and closed it before you could type.
                              const t = e.target as HTMLElement;
                              if (!e.currentTarget.contains(t)) return;
                              if (t.closest("input, textarea, select, [contenteditable='true']")) return;
                              nav.setActive({ row: rowIdx, col: colIdx });
                            }}
                            className={`overflow-hidden outline-none rounded-sm ${
                              active && !isCheckboxCol ? "ring-2 ring-primary ring-inset bg-primary/5" : ""
                            }`}
                          >
                            {renderCell(col.id, row)}
                          </div>
                        );
                      })}

                      {/* Fixed: Actions column — 3-dot menu (hover-only) */}
                      <div className="flex justify-center items-center">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              className="invisible group-hover/erow:visible text-muted-foreground/50 hover:text-foreground transition-colors p-0.5 rounded"
                              title="Row options"
                            >
                              <MoreHorizontal className="w-3.5 h-3.5" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-44">
                            <DropdownMenuItem
                              className="flex items-center gap-2 text-xs"
                              onSelect={() => setAttachmentPanelRow(row)}
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                              Attachments
                              {attCount > 0 && (
                                <span className="ml-auto text-data text-muted-foreground">{attCount}</span>
                              )}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {/* Copy lands at the bottom of this category, as a
                                custom row (so it can be deleted). Attachments
                                stay with the original. */}
                            <DropdownMenuItem
                              className="flex items-center gap-2 text-xs"
                              onSelect={() => duplicateRow(row)}
                              data-testid={`menu-duplicate-enote-${row.id}`}
                            >
                              <CopyPlus className="w-3.5 h-3.5" />
                              Duplicate
                            </DropdownMenuItem>
                            {categoryNames.length > 1 && (
                              <DropdownMenuSub>
                                <DropdownMenuSubTrigger
                                  className="flex items-center gap-2 text-xs"
                                  data-testid={`menu-move-enote-${row.id}`}
                                >
                                  <FolderInput className="w-3.5 h-3.5" />
                                  Move to category
                                </DropdownMenuSubTrigger>
                                <DropdownMenuSubContent className="max-h-72 overflow-y-auto w-52">
                                  {categoryNames.filter(c => c !== row.groupName).map(c => (
                                    <DropdownMenuItem
                                      key={c}
                                      className="text-xs truncate"
                                      onSelect={() => moveRow(row, c)}
                                    >
                                      {c}
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuSubContent>
                              </DropdownMenuSub>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="flex items-center gap-2 text-xs text-destructive focus:text-destructive"
                              onSelect={() => setDeletingRow(row)}
                              data-testid={`menu-delete-enote-${row.id}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete row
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

                {/* Per-group add blank row button */}
                {effectiveCategory && (
                  <div className="px-3 py-1.5 flex">
                    <button
                      className="flex items-center gap-1 text-table text-muted-foreground hover:text-foreground transition-colors"
                      onClick={() => addCustomRowMutation.mutate(effectiveCategory)}
                      disabled={addCustomRowMutation.isPending}
                      title="Add blank row to this group"
                    >
                      <Plus className="w-3 h-3" />
                      Add blank row
                    </button>
                  </div>
                )}
              </div>

              {/* Selection bar — stands in for the add row while rows are ticked */}
              {selectedRows.length > 0 ? (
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
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" data-testid="bulk-required">
                        <CheckCircle2 className="w-3 h-3" /> Mark as
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-44">
                      {([
                        ["required", "Required"],
                        ["completed", "Done"],
                        ["not_required", "Not required"],
                      ] as const).map(([t, label]) => (
                        <DropdownMenuItem key={t} className="text-xs gap-2" onSelect={() => bulkUpdate(detailTickFields(t), `Marked ${label.toLowerCase()}`)}>
                          {tickIcon(t)} {label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" variant="outline" className="h-7 text-xs" data-testid="bulk-tick">Tick / untick</Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-48">
                      {([
                        ["rfiRequired", "RFI"],
                        ["rfqRequired", "RFQ"],
                        ["labourRequired", "Labour"],
                      ] as const).map(([key, label]) => (
                        <DropdownMenuSub key={key}>
                          <DropdownMenuSubTrigger className="text-xs">{label}</DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="w-32">
                            <DropdownMenuItem className="text-xs" onSelect={() => bulkUpdate({ [key]: true } as Partial<EnoteRow>, `${label} ticked`)}>
                              Tick
                            </DropdownMenuItem>
                            <DropdownMenuItem className="text-xs" onSelect={() => bulkUpdate({ [key]: false } as Partial<EnoteRow>, `${label} unticked`)}>
                              Untick
                            </DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {enoteStatusOptions.length > 0 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="outline" className="h-7 text-xs" data-testid="bulk-status">Status</Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-48">
                        {enoteStatusOptions.map(o => (
                          <DropdownMenuItem key={o.id} className="text-xs gap-2" onSelect={() => bulkUpdate({ status: o.key }, `Status: ${o.name}`)}>
                            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: o.color }} />
                            {o.name}
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-xs text-muted-foreground" onSelect={() => bulkUpdate({ status: null }, "Status cleared")}>
                          Clear status
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}

                  {categoryNames.length > 1 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" data-testid="bulk-move">
                          <FolderInput className="w-3 h-3" /> Move to
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-52 max-h-72 overflow-y-auto">
                        {categoryNames.filter(c => c !== effectiveCategory).map(c => (
                          <DropdownMenuItem key={c} className="text-xs" onSelect={() => bulkUpdate({ groupName: c }, `Moved to ${c}`)}>
                            {c}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}

                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs gap-1"
                    onClick={() => bulkMutation.mutate({ action: "duplicate", ids: selectedRows.map(r => r.id) })}
                    disabled={bulkMutation.isPending}
                    data-testid="bulk-duplicate"
                  >
                    <CopyPlus className="w-3 h-3" /> Duplicate
                  </Button>
                </BulkSelectionBar>
              ) : (
              <div className="flex-shrink-0 border-t border-border/50 px-3 py-2 flex items-center gap-2">
                <Input
                  ref={newItemInputRef}
                  value={newItemName}
                  onChange={e => setNewItemName(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") addItem(); }}
                  placeholder="Add named item to this category…"
                  className="h-7 text-xs flex-1"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1"
                  onClick={addItem}
                  disabled={!newItemName.trim() || createMutation.isPending}
                >
                  <Plus className="w-3 h-3" />
                  Add Item
                </Button>
              </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Attachment panel */}
      {attachmentPanelRow !== null && (
        <AttachmentPanel
          row={attachmentPanelRow}
          open={attachmentPanelRow !== null}
          onClose={() => setAttachmentPanelRow(null)}
          onCountChange={(rowId, count) =>
            setAttachmentCounts(prev => ({ ...prev, [rowId]: count }))
          }
        />
      )}

      {/* Save as Template Dialog */}
      <Dialog open={saveTemplateOpen} onOpenChange={setSaveTemplateOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Save as Details Template</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Save this estimate's Details categories as a named template that can be reused across other estimates.
            </p>
            <div className="space-y-1.5">
              <Label className="text-xs">Template name</Label>
              <Input
                autoFocus
                placeholder="e.g. Standard Residential Build"
                value={saveTemplateName}
                onChange={e => setSaveTemplateName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && saveTemplateName.trim() && !saveAsTemplateMutation.isPending) {
                    saveAsTemplateMutation.mutate(saveTemplateName.trim());
                  }
                }}
                className="h-8 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setSaveTemplateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!saveTemplateName.trim() || saveAsTemplateMutation.isPending}
              onClick={() => saveAsTemplateMutation.mutate(saveTemplateName.trim())}
            >
              {saveAsTemplateMutation.isPending ? (
                <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />Saving…</>
              ) : (
                <><Save className="w-3 h-3 mr-1.5" />Save Template</>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Apply Template Dialog */}
      <Dialog open={applyTemplateOpen} onOpenChange={setApplyTemplateOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Apply Details Template</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Select template</Label>
              <Select value={selectedTemplateSetId} onValueChange={setSelectedTemplateSetId}>
                <SelectTrigger >
                  <SelectValue placeholder="Choose a template…" />
                </SelectTrigger>
                <SelectContent>
                  {templateSets.map(ts => (
                    <SelectItem key={ts.id} value={ts.id}>{ts.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label className="text-xs">Apply mode</Label>
              <RadioGroup
                value={applyReplaceExisting}
                onValueChange={v => setApplyReplaceExisting(v as "replace" | "merge")}
                className="space-y-1.5"
              >
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="replace" id="apply-replace" className="mt-0.5" />
                  <div>
                    <Label htmlFor="apply-replace" className="text-sm cursor-pointer font-medium">Replace existing</Label>
                    <p className="text-table text-muted-foreground">Remove all current Details rows first, then apply template</p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="merge" id="apply-merge" className="mt-0.5" />
                  <div>
                    <Label htmlFor="apply-merge" className="text-sm cursor-pointer font-medium">Merge (append)</Label>
                    <p className="text-table text-muted-foreground">Keep existing rows and add template rows below them</p>
                  </div>
                </div>
              </RadioGroup>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setApplyTemplateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!selectedTemplateSetId || applyTemplateMutation.isPending}
              onClick={() => applyTemplateMutation.mutate({
                templateSetId: selectedTemplateSetId,
                replaceExisting: applyReplaceExisting === "replace",
              })}
            >
              {applyTemplateMutation.isPending ? (
                <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />Applying…</>
              ) : (
                <><BookTemplate className="w-3 h-3 mr-1.5" />Apply Template</>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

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
