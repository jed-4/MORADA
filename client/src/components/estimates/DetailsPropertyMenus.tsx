/**
 * The Details sheet's columns (estimates round 7, Figma 208-9914).
 *
 *  - ColumnHeader: icon + (short) label. Click → Rename · Type · Band · Hide ·
 *    Move left/right · Width reset · Delete. Company changes (rename, type,
 *    band, move, hide for everyone, delete) need estimates.templates.manage;
 *    "Hide for me" and my width are each person's own.
 *  - AddPropertyForm: name + type (+ coloured choices for a pick list) + band.
 *  - PropertiesPanel: popover under the Properties button — Pinned, each band,
 *    then Custom (ungrouped), each column with grip, icon, label, Built-in tag
 *    and an eye (my view). "+ Add property" / "+ Add band" for admins.
 */
import { useState, type ReactNode } from "react";
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlignLeft, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Calendar as CalendarIcon, Check, CheckSquare, ChevronRight,
  CircleDot, Eye, EyeOff, GripVertical, Hash, Link2, ListChecks, Lock, MoreHorizontal, MoveHorizontal, Pencil,
  Plus, RotateCcw, Text as TextIcon, Trash2, Type as TypeIcon, User, X,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import {
  CUSTOM_COLUMN_TYPES, OPTION_COLOURS, PINNED_LEFT, PINNED_RIGHT, headerLabel, isColumnVisible, isPinned,
  type DetailsBand, type DetailsColumn, type DetailsColumnType, type DetailsUserPref, type SelectOption,
} from "@shared/detailsLayout";

export function PropertyIcon({ type, className }: { type: DetailsColumnType; className?: string }) {
  const c = cn("h-3.5 w-3.5 flex-shrink-0", className);
  switch (type) {
    case "checkbox": return <CheckSquare className={c} />;
    case "date": return <CalendarIcon className={c} />;
    case "select": return <ListChecks className={c} />;
    case "number": return <Hash className={c} />;
    case "person": return <User className={c} />;
    case "status": return <CircleDot className={c} />;
    case "title": return <TypeIcon className={c} />;
    case "url": return <Link2 className={c} />;
    case "longtext": return <AlignLeft className={c} />;
    default: return <TextIcon className={c} />;
  }
}

export function typeName(t: DetailsColumnType): string {
  if (t === "title") return "Title";
  if (t === "status") return "Status";
  return CUSTOM_COLUMN_TYPES.find((x) => x.type === t)?.label ?? "Text";
}

const MENU_ITEM = "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#2C2825] hover:bg-muted disabled:pointer-events-none disabled:opacity-40 dark:text-foreground";
const RULE = "my-1 h-px bg-[#EFECE7] dark:bg-[#36332F]";

export function BuiltInTag() {
  return (
    <span className="flex-shrink-0 rounded bg-[#F2EFEA] px-1.5 py-0.5 text-[10px] font-medium text-[#6B6561] dark:bg-[#2E2B28] dark:text-[#A39E98]">
      Built-in
    </span>
  );
}

/** What the sheet can do to its columns. Company actions are no-ops without permission. */
export interface ColumnActions {
  canManage: boolean;
  readOnly: boolean;
  bands: DetailsBand[];
  pref: DetailsUserPref;
  onRename: (key: string, label: string) => void;
  onChangeType: (key: string, type: DetailsColumnType, options: SelectOption[]) => void;
  onSetBand: (key: string, groupId: string | null) => void;
  onHideForMe: (key: string, hide: boolean) => void;
  onHideForEveryone: (key: string, hidden: boolean) => void;
  onMove: (key: string, dir: -1 | 1) => void;
  onResetWidth: (key: string) => void;
  onSetDefaultWidth: (key: string) => void;
  onDelete: (key: string) => void;
}

/** A column header; click for the column menu. */
export function ColumnHeader({
  col,
  align,
  canMoveLeft,
  canMoveRight,
  actions,
}: {
  col: DetailsColumn;
  align?: "center" | "start" | "end";
  canMoveLeft: boolean;
  canMoveRight: boolean;
  actions: ColumnActions;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"menu" | "rename" | "type" | "band">("menu");
  const [name, setName] = useState(col.label);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const admin = actions.canManage && !actions.readOnly;
  const pinned = isPinned(col.key);
  const shown = headerLabel(col);
  const hasMyWidth = actions.pref.widths[col.key] != null;

  return (
    <>
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setMode("menu"); setName(col.label); } }}>
        <PopoverTrigger asChild>
          <button
            type="button"
            title={shown !== col.label ? col.label : undefined}
            className={cn(
              "flex h-full w-full min-w-0 items-center gap-1 rounded px-1 text-[12px] font-normal text-[#898680] hover:bg-muted/60 hover:text-[#6B6561] dark:text-[#A39E98]",
              align === "center" && "justify-center",
              align === "end" && "justify-end",
            )}
            data-testid={`details-header-${col.key}`}
          >
            {col.type !== "checkbox" && col.type !== "title" && <PropertyIcon type={col.type} className="text-[#A39E98]" />}
            <span className="truncate">{shown}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-60 p-1" onOpenAutoFocus={(e) => mode === "menu" && e.preventDefault()}>
          {mode === "rename" ? (
            <form
              className="p-1"
              onSubmit={(e) => {
                e.preventDefault();
                const t = name.trim();
                if (t && t !== col.label) actions.onRename(col.key, t);
                setOpen(false);
              }}
            >
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className="h-7 text-xs" data-testid="details-rename-input" />
              {col.builtIn && <p className="mt-1 text-[11px] text-[#898680]">Renames it for the whole company. Its data stays as it is.</p>}
              <div className="mt-1.5 flex justify-end gap-1">
                <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setMode("menu")}>Back</Button>
                <Button type="submit" size="sm" className="h-6 px-2 text-xs">Save</Button>
              </div>
            </form>
          ) : mode === "type" ? (
            <TypePicker
              current={col.type}
              options={col.options}
              onBack={() => setMode("menu")}
              onPick={(t, opts) => { actions.onChangeType(col.key, t, opts); setOpen(false); }}
            />
          ) : mode === "band" ? (
            <div>
              <button type="button" className={MENU_ITEM} onClick={() => setMode("menu")}><ArrowLeft className="h-3.5 w-3.5" /> Band</button>
              <div className={RULE} />
              {[...actions.bands, { id: "", name: "Ungrouped" }].map((b) => (
                <button
                  key={b.id || "none"}
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => { actions.onSetBand(col.key, b.id || null); setOpen(false); }}
                  data-testid={`details-prop-band-${b.id || "none"}`}
                >
                  <span className="flex h-3.5 w-3.5 items-center justify-center">{(col.groupId ?? "") === b.id && <Check className="h-3.5 w-3.5 text-primary" />}</span>
                  <span className={cn("truncate", !b.id && "text-[#898680]")}>{b.name}</span>
                </button>
              ))}
            </div>
          ) : (
            <div>
              <div className="flex items-center gap-2 px-2 pb-1.5 pt-1">
                <PropertyIcon type={col.type} className="text-[#898680]" />
                <span className="flex-1 truncate text-xs font-medium">{col.label}</span>
                {col.builtIn && <BuiltInTag />}
              </div>
              <div className="mb-1 h-px bg-[#EFECE7] dark:bg-[#36332F]" />
              {admin && (
                <button type="button" className={MENU_ITEM} onClick={() => setMode("rename")} data-testid="details-prop-rename">
                  <Pencil className="h-3.5 w-3.5" /> Rename
                </button>
              )}
              {admin && !col.builtIn && (
                <button type="button" className={MENU_ITEM} onClick={() => setMode("type")} data-testid="details-prop-type">
                  <PropertyIcon type={col.type} /> Type <span className="ml-auto text-[#898680]">{typeName(col.type)}</span>
                </button>
              )}
              {admin && !pinned && (
                <button type="button" className={MENU_ITEM} onClick={() => setMode("band")} data-testid="details-prop-band">
                  <ListChecks className="h-3.5 w-3.5" /> Band
                  <span className="ml-auto max-w-[96px] truncate text-[#898680]">{actions.bands.find((b) => b.id === col.groupId)?.name ?? "Ungrouped"}</span>
                  <ChevronRight className="h-3 w-3 text-[#898680]" />
                </button>
              )}
              {!pinned && (
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => { actions.onHideForMe(col.key, true); setOpen(false); }}
                  data-testid="details-prop-hide"
                >
                  <EyeOff className="h-3.5 w-3.5" /> Hide for me
                </button>
              )}
              {admin && !pinned && (
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => { actions.onHideForEveryone(col.key, true); setOpen(false); }}
                  data-testid="details-prop-hide-everyone"
                >
                  <EyeOff className="h-3.5 w-3.5" /> Hide for everyone
                </button>
              )}
              {admin && !pinned && (
                <>
                  <div className={RULE} />
                  <button type="button" className={MENU_ITEM} disabled={!canMoveLeft} onClick={() => actions.onMove(col.key, -1)} data-testid="details-prop-left">
                    <ArrowLeft className="h-3.5 w-3.5" /> Move left
                  </button>
                  <button type="button" className={MENU_ITEM} disabled={!canMoveRight} onClick={() => actions.onMove(col.key, 1)} data-testid="details-prop-right">
                    <ArrowRight className="h-3.5 w-3.5" /> Move right
                  </button>
                </>
              )}
              <div className={RULE} />
              <button
                type="button"
                className={MENU_ITEM}
                disabled={!hasMyWidth}
                onClick={() => { actions.onResetWidth(col.key); setOpen(false); }}
                data-testid="details-prop-width-reset"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Width reset
              </button>
              {admin && hasMyWidth && (
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => { actions.onSetDefaultWidth(col.key); setOpen(false); }}
                  data-testid="details-prop-width-default"
                >
                  <MoveHorizontal className="h-3.5 w-3.5" /> Use my width for everyone
                </button>
              )}
              {admin && !col.builtIn && (
                <>
                  <div className={RULE} />
                  <button
                    type="button"
                    className={cn(MENU_ITEM, "text-destructive")}
                    onClick={() => { setOpen(false); setConfirmDelete(true); }}
                    data-testid="details-prop-delete"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete property
                  </button>
                </>
              )}
            </div>
          )}
        </PopoverContent>
      </Popover>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{col.label}"?</AlertDialogTitle>
            <AlertDialogDescription>
              It goes from every estimate's Details for the whole company. What's been filled in is kept, so adding it back brings it with it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => actions.onDelete(col.key)}
              data-testid="details-prop-delete-confirm"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Pick-list choices with a colour each (the Labour Done / Revise / N/A pills). */
function ChoicesEditor({ value, onChange }: { value: SelectOption[]; onChange: (v: SelectOption[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const t = draft.trim();
    if (!t || value.some((o) => o.label === t)) return;
    onChange([...value, { label: t, color: OPTION_COLOURS[value.length % OPTION_COLOURS.length] }]);
    setDraft("");
  };
  return (
    <div className="space-y-1">
      {value.map((o, i) => (
        <div key={o.label} className="flex items-center gap-1.5">
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="h-4 w-4 flex-shrink-0 rounded-full border border-black/10" style={{ backgroundColor: o.color }} aria-label={`Colour for ${o.label}`} />
            </PopoverTrigger>
            <PopoverContent className="flex w-auto gap-1 p-1.5" align="start">
              {OPTION_COLOURS.map((c) => (
                <button key={c} type="button" className="h-5 w-5 rounded-full border border-black/10" style={{ backgroundColor: c }}
                  onClick={() => onChange(value.map((x, j) => (j === i ? { ...x, color: c } : x)))} aria-label="Pick colour" />
              ))}
            </PopoverContent>
          </Popover>
          <Input
            value={o.label}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, label: e.target.value.slice(0, 60) } : x)))}
            className="h-6 flex-1 text-xs"
          />
          <button type="button" className="text-[#898680] hover:text-destructive" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove ${o.label}`}>
            <X className="h-3 w-3" />
          </button>
        </div>
      ))}
      <div className="flex items-center gap-1.5">
        <Plus className="h-3 w-3 flex-shrink-0 text-[#A39E98]" />
        <Input
          value={draft}
          placeholder="Add a choice"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          onBlur={add}
          className="h-6 flex-1 text-xs"
          data-testid="details-type-choice-input"
        />
      </div>
    </div>
  );
}

function TypePicker({
  current,
  options,
  onPick,
  onBack,
}: {
  current?: DetailsColumnType;
  options: SelectOption[];
  onPick: (t: DetailsColumnType, options: SelectOption[]) => void;
  onBack?: () => void;
}) {
  const [picking, setPicking] = useState<DetailsColumnType | null>(current === "select" ? "select" : null);
  const [choices, setChoices] = useState<SelectOption[]>(options);
  if (picking === "select") {
    return (
      <div className="p-1">
        <div className="mb-1.5 text-[11px] text-[#6B6561]">Choices</div>
        <ChoicesEditor value={choices} onChange={setChoices} />
        <div className="mt-2 flex justify-end gap-1">
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setPicking(null)}>Back</Button>
          <Button
            type="button"
            size="sm"
            className="h-6 px-2 text-xs"
            disabled={choices.filter((c) => c.label.trim()).length === 0}
            onClick={() => onPick("select", choices.filter((c) => c.label.trim()))}
            data-testid="details-type-choices-done"
          >
            Done
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div>
      {onBack && (
        <>
          <button type="button" className={MENU_ITEM} onClick={onBack}><ArrowLeft className="h-3.5 w-3.5" /> Type</button>
          <div className={RULE} />
        </>
      )}
      {CUSTOM_COLUMN_TYPES.map((t) => (
        <button
          key={t.type}
          type="button"
          className={MENU_ITEM}
          onClick={() => (t.type === "select" ? setPicking("select") : onPick(t.type, []))}
          data-testid={`details-type-${t.type}`}
        >
          <PropertyIcon type={t.type} className="text-[#898680]" /> {t.label}
          {current === t.type && <Check className="ml-auto h-3.5 w-3.5 text-primary" />}
        </button>
      ))}
    </div>
  );
}

export interface NewProperty { label: string; type: DetailsColumnType; options: SelectOption[]; groupId: string | null }

/** "+ Add property": name, then type (and choices), then it lands in `groupId`. */
export function AddPropertyForm({
  bands,
  defaultGroupId,
  onAdd,
  trigger,
}: {
  bands: DetailsBand[];
  defaultGroupId: string | null;
  onAdd: (p: NewProperty) => void;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState<string | null>(defaultGroupId);
  const [step, setStep] = useState<"name" | "type">("name");
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setName(""); setStep("name"); setGroupId(defaultGroupId); } }}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-1">
        {step === "name" ? (
          <form className="space-y-1.5 p-1" onSubmit={(e) => { e.preventDefault(); if (name.trim()) setStep("type"); }}>
            <Input
              autoFocus
              placeholder="Property name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              className="h-7 text-xs"
              data-testid="details-add-property-name"
            />
            <label className="flex items-center gap-1.5 text-[11px] text-[#6B6561]">
              Band
              <select
                value={groupId ?? ""}
                onChange={(e) => setGroupId(e.target.value || null)}
                className="h-6 flex-1 rounded border border-[#E5E2DC] bg-transparent px-1 text-xs dark:border-[#36332F]"
                data-testid="details-add-property-band"
              >
                {bands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                <option value="">Ungrouped</option>
              </select>
            </label>
            <div className="flex justify-end">
              <Button type="submit" size="sm" className="h-6 px-2 text-xs" disabled={!name.trim()}>Next</Button>
            </div>
          </form>
        ) : (
          <TypePicker
            options={[]}
            onBack={() => setStep("name")}
            onPick={(t, opts) => { onAdd({ label: name.trim(), type: t, options: opts, groupId }); setOpen(false); }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function SortableRow({ id, disabled, children }: { id: string; disabled?: boolean; children: (grip: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 10 : undefined, position: "relative" }}
      className={cn("flex items-center gap-2 rounded px-1.5 py-1 hover:bg-muted/60", isDragging && "bg-card shadow-sm")}
    >
      {children(
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          disabled={disabled}
          className={cn("flex h-5 w-4 items-center justify-center text-[#A39E98] touch-none", disabled ? "cursor-default opacity-40" : "cursor-grab active:cursor-grabbing")}
          aria-label="Drag to reorder"
          data-testid={`details-props-drag-${id}`}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>,
      )}
    </div>
  );
}

/** A band's title in the panel; admins rename / move / delete it from its ⋯. */
function BandTitle({
  band, count, shownCount, admin, isFirst, isLast, onRename, onMove, onDelete,
}: {
  band: DetailsBand; count: number; shownCount: number; admin: boolean; isFirst: boolean; isLast: boolean;
  onRename: (name: string) => void; onMove: (dir: -1 | 1) => void; onDelete: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(band.name);
  if (renaming) {
    return (
      <form className="flex items-center gap-1 px-1.5 pb-1 pt-2" onSubmit={(e) => { e.preventDefault(); onRename(name); setRenaming(false); }}>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onBlur={() => { onRename(name); setRenaming(false); }} maxLength={60} className="h-6 text-xs" data-testid={`details-band-rename-${band.id}`} />
      </form>
    );
  }
  return (
    <div className="group/band flex items-center gap-1 px-1.5 pb-1 pt-2.5 text-[11px] font-medium text-[#6B6561] dark:text-[#A39E98]">
      <span className="truncate">{band.name}</span>
      <span className="font-normal text-[#898680]">{shownCount} of {count}</span>
      <span className="flex-1" />
      {admin && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="flex h-5 w-5 items-center justify-center rounded text-[#898680] opacity-0 hover:bg-muted group-hover/band:opacity-100 data-[state=open]:opacity-100" aria-label={`${band.name} options`} data-testid={`details-band-menu-${band.id}`}>
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-44 p-1">
            <button type="button" className={MENU_ITEM} onClick={() => { setName(band.name); setRenaming(true); }}><Pencil className="h-3.5 w-3.5" /> Rename band</button>
            <button type="button" className={MENU_ITEM} disabled={isFirst} onClick={() => onMove(-1)}><ArrowUp className="h-3.5 w-3.5" /> Move up</button>
            <button type="button" className={MENU_ITEM} disabled={isLast} onClick={() => onMove(1)}><ArrowDown className="h-3.5 w-3.5" /> Move down</button>
            <div className={RULE} />
            <button type="button" className={cn(MENU_ITEM, "text-destructive")} onClick={onDelete} data-testid={`details-band-delete-${band.id}`}>
              <Trash2 className="h-3.5 w-3.5" /> Delete band
            </button>
            <p className="px-2 pb-1 text-[10.5px] leading-snug text-[#898680]">Its columns move to Custom (ungrouped). Nothing is deleted.</p>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

/** Properties: under the Properties button (Figma 208-9914). */
export function PropertiesPanel({
  columns,
  bands,
  pref,
  canManage,
  readOnly,
  sourceNote,
  onToggle,
  onReorder,
  onRenameBand,
  onMoveBand,
  onDeleteBand,
  onAddBand,
  onAddProperty,
  onResetMine,
  onClose,
}: {
  columns: DetailsColumn[];
  bands: DetailsBand[];
  pref: DetailsUserPref;
  canManage: boolean;
  readOnly: boolean;
  /** "Layout from the Kitchen reno template", when it isn't the company's. */
  sourceNote?: string | null;
  onToggle: (col: DetailsColumn) => void;
  onReorder: (key: string, overKey: string) => void;
  onRenameBand: (id: string, name: string) => void;
  onMoveBand: (id: string, dir: -1 | 1) => void;
  onDeleteBand: (id: string) => void;
  onAddBand: (name: string) => void;
  onAddProperty: (p: NewProperty) => void;
  onResetMine: () => void;
  onClose: () => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const admin = canManage && !readOnly;
  const [addingBand, setAddingBand] = useState(false);
  const [bandName, setBandName] = useState("");
  const pinned = columns.filter((c) => isPinned(c.key));
  const sections: Array<{ band: DetailsBand | null; title: string; list: DetailsColumn[] }> = [
    ...bands.map((b) => ({ band: b, title: b.name, list: columns.filter((c) => !isPinned(c.key) && c.groupId === b.id) })),
    { band: null, title: "Custom", list: columns.filter((c) => !isPinned(c.key) && c.groupId === null) },
  ];
  const mineChanged = pref.hidden.length > 0 || pref.shown.length > 0 || Object.keys(pref.widths).length > 0;
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) onReorder(String(active.id), String(over.id));
  };
  const eye = (c: DetailsColumn) => {
    const on = isColumnVisible(c, pref);
    const fixed = isPinned(c.key);
    return (
      <button
        type="button"
        disabled={fixed}
        onClick={() => onToggle(c)}
        className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-[#6B6561] hover:bg-muted disabled:opacity-40 dark:text-[#A39E98]"
        title={fixed ? "Always shown" : on ? "Hide for me" : "Show for me"}
        aria-label={on ? `Hide ${c.label}` : `Show ${c.label}`}
        data-testid={`details-props-eye-${c.key}`}
      >
        {on ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      </button>
    );
  };
  const label = (c: DetailsColumn) => (
    <>
      <PropertyIcon type={c.type} className="text-[#898680]" />
      <span className={cn("min-w-0 truncate text-[13px]", !isColumnVisible(c, pref) && "text-[#898680]")}>
        {c.label}{c.key === PINNED_LEFT ? " (left)" : c.key === PINNED_RIGHT ? " (right)" : ""}
      </span>
      {isPinned(c.key) && <Lock className="h-3 w-3 flex-shrink-0 text-[#A39E98]" />}
      {c.builtIn && <BuiltInTag />}
      {c.hidden && <span className="flex-shrink-0 text-[10px] text-[#898680]" title="Hidden for everyone by default">Hidden</span>}
      <span className="flex-1" />
    </>
  );

  return (
    <div
      className="absolute right-3 top-1 z-40 flex max-h-[calc(100%-12px)] w-[300px] flex-col overflow-hidden rounded-lg border border-[#E5E2DC] bg-card shadow-[0_8px_28px_rgba(44,40,37,0.12)] dark:border-[#36332F]"
      data-testid="details-properties-panel"
      data-panel-keep-open
    >
      <div className="flex items-start gap-2 px-3 pb-2 pt-3">
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-[#2C2825] dark:text-foreground">Properties</div>
          <div className="text-[11.5px] text-[#898680]">
            Show or hide columns. Only changes your view.
            {admin && " Rename, move and band them from a column's header."}
          </div>
          {sourceNote && <div className="mt-1 text-[11px] text-primary">{sourceNote}</div>}
        </div>
        <button type="button" onClick={onClose} className="rounded p-0.5 text-[#898680] hover:bg-muted" aria-label="Close" data-testid="details-properties-close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <div className="px-1.5 pb-1 pt-1 text-[11px] font-medium text-[#6B6561] dark:text-[#A39E98]">
          Pinned <span className="font-normal text-[#898680]">{pinned.length} of {pinned.length}</span>
        </div>
        {pinned.map((c) => (
          <div key={c.key} className="flex items-center gap-2 rounded px-1.5 py-1">
            <span className="flex h-5 w-4 items-center justify-center text-[#A39E98] opacity-40"><GripVertical className="h-3.5 w-3.5" /></span>
            {label(c)}
            {eye(c)}
          </div>
        ))}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={columns.filter((c) => !isPinned(c.key)).map((c) => c.key)} strategy={verticalListSortingStrategy}>
            {sections.map(({ band, title, list }, si) => (
              <div key={band?.id ?? "custom"}>
                {band ? (
                  <BandTitle
                    band={band}
                    count={list.length}
                    shownCount={list.filter((c) => isColumnVisible(c, pref)).length}
                    admin={admin}
                    isFirst={si === 0}
                    isLast={si === bands.length - 1}
                    onRename={(n) => { if (n.trim() && n.trim() !== band.name) onRenameBand(band.id, n); }}
                    onMove={(d) => onMoveBand(band.id, d)}
                    onDelete={() => onDeleteBand(band.id)}
                  />
                ) : (
                  <div className="px-1.5 pb-1 pt-2.5 text-[11px] font-medium text-[#6B6561] dark:text-[#A39E98]">
                    {title} <span className="font-normal text-[#898680]">{list.length}</span>
                  </div>
                )}
                {list.length === 0 ? (
                  <div className="px-1.5 py-1 text-[11.5px] text-[#898680]">{band ? "No columns" : "None yet"}</div>
                ) : list.map((c) => (
                  <SortableRow key={c.key} id={c.key} disabled={!admin}>
                    {(grip) => (<>{grip}{label(c)}{eye(c)}</>)}
                  </SortableRow>
                ))}
              </div>
            ))}
          </SortableContext>
        </DndContext>
      </div>
      <div className="flex flex-col gap-0.5 border-t border-[#EFECE7] p-2 dark:border-[#36332F]">
        {admin && (
          <>
            <AddPropertyForm
              bands={bands}
              defaultGroupId={null}
              onAdd={onAddProperty}
              trigger={(
                <button type="button" className="flex items-center gap-2 rounded px-1.5 py-1 text-[13px] text-primary hover:bg-muted" data-testid="details-add-property">
                  <Plus className="h-3.5 w-3.5" /> Add property
                </button>
              )}
            />
            {addingBand ? (
              <form className="flex items-center gap-1 px-1.5" onSubmit={(e) => { e.preventDefault(); if (bandName.trim()) onAddBand(bandName); setAddingBand(false); setBandName(""); }}>
                <Input autoFocus value={bandName} onChange={(e) => setBandName(e.target.value)} placeholder="Band name" maxLength={60} className="h-6 text-xs" data-testid="details-add-band-name" />
                <Button type="submit" size="sm" className="h-6 px-2 text-xs" disabled={!bandName.trim()}>Add</Button>
              </form>
            ) : (
              <button type="button" onClick={() => setAddingBand(true)} className="flex items-center gap-2 rounded px-1.5 py-1 text-[13px] text-primary hover:bg-muted" data-testid="details-add-band">
                <Plus className="h-3.5 w-3.5" /> Add band
              </button>
            )}
          </>
        )}
        <button
          type="button"
          disabled={!mineChanged}
          onClick={onResetMine}
          className="flex items-center gap-2 rounded px-1.5 py-1 text-[12px] text-[#6B6561] hover:bg-muted disabled:opacity-40 dark:text-[#A39E98]"
          data-testid="details-reset-mine"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset to company layout
        </button>
      </div>
    </div>
  );
}
