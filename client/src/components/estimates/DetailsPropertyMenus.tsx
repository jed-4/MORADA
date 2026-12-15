/**
 * Notion-style properties for the Details sweep (Details + Labour tune-up §14,
 * Figma 203-9414).
 *
 *  - PropertyHeader: a quiet sentence-case header with its type icon. Click →
 *    Rename · Type · Hide in this view · Show in views · Move left/right ·
 *    Delete. Built-ins carry a "Built-in" tag and can only be hidden.
 *  - AddPropertyButton: the header "+": name + type (+ choices for a pick list).
 *  - PropertiesPanel: every property, Built-in and Custom, with a drag handle
 *    and an eye per view.
 *
 * Company-wide definitions (add / rename / type / delete) need
 * "estimates.templates.manage"; showing and hiding is per user.
 */
import { useState, type ReactNode } from "react";
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlignLeft, ArrowLeft, ArrowRight, Calendar as CalendarIcon, Check, CheckSquare, ChevronDown, CircleDot,
  Eye, EyeOff, GripVertical, Hash, ListChecks, Pencil, Plus, Trash2, Type as TypeIcon, User,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { PanelShell } from "./EstimateLinePanel";
import {
  ALWAYS_SHOWN, CUSTOM_TYPES, isShownIn, typeLabel,
  type DetailsView, type PropertyDef, type PropertyType,
} from "./detailsProperties";

export function PropertyIcon({ type, className }: { type: PropertyType; className?: string }) {
  const c = cn("h-3.5 w-3.5 flex-shrink-0", className);
  switch (type) {
    case "checkbox": return <CheckSquare className={c} />;
    case "date": return <CalendarIcon className={c} />;
    case "select": return <ListChecks className={c} />;
    case "number": return <Hash className={c} />;
    case "person": return <User className={c} />;
    case "status": return <CircleDot className={c} />;
    case "title": return <TypeIcon className={c} />;
    default: return <AlignLeft className={c} />;
  }
}

const MENU_ITEM = "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#2C2825] hover:bg-muted disabled:pointer-events-none disabled:opacity-40 dark:text-foreground";

function BuiltInTag() {
  return (
    <span className="rounded bg-[#F2EFEA] px-1.5 py-0.5 text-[10px] font-medium text-[#6B6561] dark:bg-[#2E2B28] dark:text-[#A39E98]">
      Built-in
    </span>
  );
}

export interface PropertyActions {
  canManage: boolean;
  views: DetailsView[];
  activeViewId: string;
  onToggleInView: (viewId: string, propId: string, show?: boolean) => void;
  onMove: (propId: string, dir: -1 | 1) => void;
  onRename: (propId: string, label: string) => void;
  onChangeType: (propId: string, type: PropertyType, options: string[]) => void;
  onDelete: (propId: string) => void;
}

/** A column header: icon + label; click for the property menu. */
export function PropertyHeader({
  prop,
  align,
  canMoveLeft,
  canMoveRight,
  actions,
}: {
  prop: PropertyDef;
  align?: "center" | "start" | "end";
  canMoveLeft: boolean;
  canMoveRight: boolean;
  actions: PropertyActions;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"menu" | "rename" | "type" | "views">("menu");
  const [name, setName] = useState(prop.label);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fixed = (ALWAYS_SHOWN as readonly string[]).includes(prop.id);
  const editable = !prop.builtIn && actions.canManage;

  return (
    <>
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setMode("menu"); setName(prop.label); } }}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "flex h-full w-full min-w-0 items-center gap-1.5 rounded px-1 text-[12px] font-normal text-[#898680] hover:bg-muted/60 hover:text-[#6B6561] dark:text-[#A39E98]",
              align === "center" && "justify-center",
              align === "end" && "justify-end",
            )}
            data-testid={`details-header-${prop.id}`}
          >
            <PropertyIcon type={prop.type} className="text-[#A39E98]" />
            <span className="truncate">{prop.label}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-56 p-1" onOpenAutoFocus={(e) => mode === "menu" && e.preventDefault()}>
          {mode === "rename" ? (
            <form
              className="p-1"
              onSubmit={(e) => {
                e.preventDefault();
                const t = name.trim();
                if (t && t !== prop.label) actions.onRename(prop.id, t);
                setOpen(false);
              }}
            >
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className="h-7 text-xs" data-testid="details-rename-input" />
              <div className="mt-1.5 flex justify-end gap-1">
                <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setMode("menu")}>Back</Button>
                <Button type="submit" size="sm" className="h-6 px-2 text-xs">Save</Button>
              </div>
            </form>
          ) : mode === "type" ? (
            <TypePicker
              current={prop.type}
              options={prop.options ?? []}
              onBack={() => setMode("menu")}
              onPick={(t, opts) => { actions.onChangeType(prop.id, t, opts); setOpen(false); }}
            />
          ) : mode === "views" ? (
            <div>
              <button type="button" className={MENU_ITEM} onClick={() => setMode("menu")}>
                <ArrowLeft className="h-3.5 w-3.5" /> Show in views
              </button>
              <div className="my-1 h-px bg-[#EFECE7] dark:bg-[#36332F]" />
              {actions.views.map((v) => {
                const on = isShownIn(v, prop.id);
                return (
                  <button
                    key={v.id}
                    type="button"
                    className={MENU_ITEM}
                    disabled={fixed}
                    onClick={() => actions.onToggleInView(v.id, prop.id, !on)}
                    data-testid={`details-show-in-${v.id}`}
                  >
                    <span className="flex h-3.5 w-3.5 items-center justify-center">{on && <Check className="h-3.5 w-3.5 text-primary" />}</span>
                    {v.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <div>
              <div className="flex items-center gap-2 px-2 pb-1.5 pt-1">
                <PropertyIcon type={prop.type} className="text-[#898680]" />
                <span className="flex-1 truncate text-xs font-medium">{prop.label}</span>
                {prop.builtIn && <BuiltInTag />}
              </div>
              <div className="mb-1 h-px bg-[#EFECE7] dark:bg-[#36332F]" />
              {editable && (
                <>
                  <button type="button" className={MENU_ITEM} onClick={() => setMode("rename")} data-testid="details-prop-rename">
                    <Pencil className="h-3.5 w-3.5" /> Rename
                  </button>
                  <button type="button" className={MENU_ITEM} onClick={() => setMode("type")} data-testid="details-prop-type">
                    <PropertyIcon type={prop.type} /> Type <span className="ml-auto text-[#898680]">{typeLabel(prop.type)}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                className={MENU_ITEM}
                disabled={fixed}
                onClick={() => { actions.onToggleInView(actions.activeViewId, prop.id, false); setOpen(false); }}
                data-testid="details-prop-hide"
              >
                <EyeOff className="h-3.5 w-3.5" /> Hide in this view
              </button>
              <button type="button" className={MENU_ITEM} onClick={() => setMode("views")} data-testid="details-prop-views">
                <Eye className="h-3.5 w-3.5" /> Show in views
                <ChevronDown className="ml-auto h-3 w-3 -rotate-90" />
              </button>
              <div className="my-1 h-px bg-[#EFECE7] dark:bg-[#36332F]" />
              <button type="button" className={MENU_ITEM} disabled={!canMoveLeft} onClick={() => actions.onMove(prop.id, -1)} data-testid="details-prop-left">
                <ArrowLeft className="h-3.5 w-3.5" /> Move left
              </button>
              <button type="button" className={MENU_ITEM} disabled={!canMoveRight} onClick={() => actions.onMove(prop.id, 1)} data-testid="details-prop-right">
                <ArrowRight className="h-3.5 w-3.5" /> Move right
              </button>
              {editable && (
                <>
                  <div className="my-1 h-px bg-[#EFECE7] dark:bg-[#36332F]" />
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
            <AlertDialogTitle>Delete "{prop.label}"?</AlertDialogTitle>
            <AlertDialogDescription>
              It goes from every estimate's Details for the whole company. What's been filled in is kept, so adding it back brings it with it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => actions.onDelete(prop.id)}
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

function TypePicker({
  current,
  options,
  onPick,
  onBack,
}: {
  current?: PropertyType;
  options: string[];
  onPick: (t: PropertyType, options: string[]) => void;
  onBack?: () => void;
}) {
  const [picking, setPicking] = useState<PropertyType | null>(current === "select" ? "select" : null);
  const [choices, setChoices] = useState(options.join("\n"));
  if (picking === "select") {
    return (
      <div className="p-1">
        <div className="mb-1 text-[11px] text-[#6B6561]">Choices, one per line</div>
        <Textarea
          autoFocus
          value={choices}
          onChange={(e) => setChoices(e.target.value)}
          rows={4}
          className="min-h-[72px] resize-none text-xs"
          data-testid="details-type-choices"
        />
        <div className="mt-1.5 flex justify-end gap-1">
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setPicking(null)}>Back</Button>
          <Button
            type="button"
            size="sm"
            className="h-6 px-2 text-xs"
            disabled={!choices.trim()}
            onClick={() => onPick("select", choices.split("\n").map((s) => s.trim()).filter(Boolean))}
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
          <div className="my-1 h-px bg-[#EFECE7] dark:bg-[#36332F]" />
        </>
      )}
      {CUSTOM_TYPES.map((t) => (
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

/** The header "+": add a company property. */
export function AddPropertyButton({ onAdd }: { onAdd: (label: string, type: PropertyType, options: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [step, setStep] = useState<"name" | "type">("name");
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setName(""); setStep("name"); } }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-6 w-6 items-center justify-center rounded text-[#898680] hover:bg-muted hover:text-[#2C2825]"
          title="Add a property"
          aria-label="Add a property"
          data-testid="details-add-property"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-1">
        {step === "name" ? (
          <form className="p-1" onSubmit={(e) => { e.preventDefault(); if (name.trim()) setStep("type"); }}>
            <Input
              autoFocus
              placeholder="Property name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              className="h-7 text-xs"
              data-testid="details-add-property-name"
            />
            <div className="mt-1.5 flex justify-end">
              <Button type="submit" size="sm" className="h-6 px-2 text-xs" disabled={!name.trim()}>Next</Button>
            </div>
          </form>
        ) : (
          <TypePicker
            options={[]}
            onBack={() => setStep("name")}
            onPick={(t, opts) => { onAdd(name.trim(), t, opts); setOpen(false); }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function SortableRow({ id, children }: { id: string; children: (grip: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 10 : undefined, position: "relative" }}
      className={cn("flex items-center gap-2 rounded px-1.5 py-1.5 hover:bg-muted/60", isDragging && "bg-card shadow-sm")}
    >
      {children(
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          className="flex h-5 w-4 cursor-grab items-center justify-center text-[#A39E98] touch-none active:cursor-grabbing"
          aria-label="Drag to reorder"
          data-testid={`details-props-drag-${id}`}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>,
      )}
    </div>
  );
}

/** Toolbar → Properties: every property, a drag handle and an eye for this view. */
export function PropertiesPanel({
  ordered,
  view,
  onToggle,
  onReorder,
  onClose,
  addButton,
}: {
  /** Every property in the user's order, Item excluded. */
  ordered: PropertyDef[];
  view: DetailsView;
  onToggle: (propId: string) => void;
  onReorder: (propId: string, overId: string) => void;
  onClose: () => void;
  addButton?: ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const groups: Array<[string, PropertyDef[]]> = [
    ["Built-in", ordered.filter((p) => p.builtIn)],
    ["Custom", ordered.filter((p) => !p.builtIn)],
  ];
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) onReorder(String(active.id), String(over.id));
  };
  return (
    <PanelShell
      label="Properties"
      testId="details-properties-panel"
      kicker={<>Properties · {view.name} view</>}
      onClose={onClose}
      saveState="idle"
      className="absolute right-0 top-0 bottom-0 z-30 flex w-[300px] flex-col overflow-y-auto border-l border-[#E5E2DC] bg-card shadow-[-8px_0_24px_rgba(44,40,37,0.06)] dark:border-[#36332F]"
      head={<div className="text-[15px] font-semibold">Properties</div>}
    >
      <div className="flex-1 px-3 py-2">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          {groups.map(([title, list]) => (
            <div key={title} className="mb-3">
              <div className="flex items-center justify-between px-1.5 pb-1 pt-2 text-[11px] font-medium text-[#898680]">
                <span>{title}</span>
                {title === "Custom" && addButton}
              </div>
              {list.length === 0 ? (
                <div className="px-1.5 py-1 text-xs text-[#898680]">None yet</div>
              ) : (
                <SortableContext items={list.map((p) => p.id)} strategy={verticalListSortingStrategy}>
                  {list.map((p) => {
                    const fixed = (ALWAYS_SHOWN as readonly string[]).includes(p.id);
                    const on = isShownIn(view, p.id);
                    return (
                      <SortableRow key={p.id} id={p.id}>
                        {(grip) => (
                          <>
                            {grip}
                            <PropertyIcon type={p.type} className="text-[#898680]" />
                            <span className={cn("flex-1 truncate text-[13px]", !on && "text-[#898680]")}>{p.label}</span>
                            <button
                              type="button"
                              disabled={fixed}
                              onClick={() => onToggle(p.id)}
                              className="flex h-6 w-6 items-center justify-center rounded text-[#6B6561] hover:bg-muted disabled:opacity-40"
                              title={fixed ? "Always shown" : on ? "Hide in this view" : "Show in this view"}
                              aria-label={on ? `Hide ${p.label}` : `Show ${p.label}`}
                              data-testid={`details-props-eye-${p.id}`}
                            >
                              {on ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                            </button>
                          </>
                        )}
                      </SortableRow>
                    );
                  })}
                </SortableContext>
              )}
            </div>
          ))}
        </DndContext>
      </div>
    </PanelShell>
  );
}
