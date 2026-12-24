/**
 * A checklist's items: tick, type, indent, drag. The project checklists and the
 * template editor both draw their items with this.
 *
 *   Enter   saves and opens a new row underneath
 *   Tab     makes the row a sub-item of the one above, Shift+Tab brings it out
 *   ⌫       on an empty row removes it
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronDown, ChevronRight, ExternalLink, GripVertical, MoreVertical, Plus } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { buildItemTree, isItemDone, itemNumber, type ItemNode } from "@shared/checklists";
import { cn } from "@/lib/utils";
import { DANGER, FAINT, InlineInput, INK, ItemTick, MENU_ITEM, ON_HOVER, PLUM, ROW_HOVER, ROW_ICON, ROW_LINE, ROW_PICKED, useAfterMenu } from "./checklistBits";
import type { Placed } from "./checklistData";
import { insertRow, type NewItem } from "./insertRow";

export interface ListItem {
  id: string;
  description: string;
  parentItemId: string | null;
  order: number;
  status?: string | null;
}

interface Draft { id: string; parentItemId: string | null; afterItemId: string | null }

export interface ChecklistItemListProps<T extends ListItem> {
  items: T[];
  /** The checklist's name, for "+ Add item to …". */
  name: string;
  phone: boolean;
  /** Absent in the template editor: its circles don't tick. */
  onToggle?: (item: T) => void;
  onRename: (item: T, text: string) => void;
  onAdd: (item: NewItem) => void;
  onDelete: (item: T) => void;
  onPlace: (placed: Placed[]) => void;
  /** Due date, notes, photos, result, person: whatever is filled in. */
  badges?: (item: T) => React.ReactNode;
  /** An answer box under the title, for items that ask for one. */
  below?: (item: T) => React.ReactNode;
  onOpen?: (item: T) => void;
  openLabel?: string;
  selectedId?: string | null;
  /** The drag handle: on hover, or always there. */
  grip?: "hover" | "always" | "none";
  /** False on a phone, which adds from its sticky bar instead. */
  addRow?: boolean;
  /** Changing it opens a new row at the end (a menu's "Add item"). */
  addSignal?: number;
  wide?: boolean;
}

/** Only rows of the same level take a drop. */
const sameLevel: CollisionDetection = (args) => closestCenter({
  ...args,
  droppableContainers: args.droppableContainers.filter((c) => c.data.current?.level === args.active.data.current?.level),
});

/** All rows here belong to one checklist, so which one doesn't matter. */
const withRow = <T extends ListItem>(rows: T[], n: NewItem): T[] =>
  insertRow(rows.map((i) => ({ ...i, groupId: "" as string | null })), "", n, {}) as unknown as T[];

const flatten = <T extends ListItem>(tree: ItemNode<T>[]): Placed[] =>
  tree.flatMap((n) => [{ id: n.id, parentItemId: null }, ...n.children.map((c) => ({ id: c.id, parentItemId: n.id }))]);

export function ChecklistItemList<T extends ListItem>(props: ChecklistItemListProps<T>) {
  const { items: saved, name, phone, onToggle, onRename, onAdd: sendAdd, onDelete, onPlace, badges, below, onOpen, openLabel = "Open", selectedId, grip = "hover", addRow = true, addSignal, wide } = props;
  // A row just typed reaches `items` a moment later. Draw it at once, with the
  // next empty row under it: moving that row afterwards would drop the cursor.
  const [fresh, setFresh] = useState<NewItem[]>([]);
  const items = useMemo(() => fresh.reduce<T[]>((rows, n) => (rows.some((i) => i.id === n.id) ? rows : withRow(rows, n)), saved), [saved, fresh]);
  useEffect(() => {
    if (fresh.some((n) => saved.some((i) => i.id === n.id))) setFresh((f) => f.filter((n) => !saved.some((i) => i.id === n.id)));
  }, [saved, fresh]);
  const onAdd = (n: NewItem) => { setFresh((f) => [...f, n]); sendAdd(n); };
  const tree = useMemo(() => buildItemTree(items), [items]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  // Ticked since this list opened: they strike through where they are, and
  // move to "completed items" the next time it opens.
  const [stay, setStay] = useState<Set<string>>(new Set());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const finished = (n: ItemNode<T>) => isItemDone(n) && n.children.every(isItemDone);
  const tucked = onToggle ? tree.filter((n) => finished(n) && !stay.has(n.id) && !n.children.some((c) => stay.has(c.id))) : [];
  const tuckedIds = new Set(tucked.map((n) => n.id));
  const open = tree.filter((n) => !tuckedIds.has(n.id));
  const numberOf = new Map(tree.map((n, i) => [n.id, itemNumber(n.description, i)]));

  const startDraft = (parentItemId: string | null, afterItemId: string | null) => {
    setEditing(null);
    setDraft({ id: crypto.randomUUID(), parentItemId, afterItemId });
    if (parentItemId) setFolded((f) => { const next = new Set(f); next.delete(parentItemId); return next; });
  };
  const firstSignal = useRef(addSignal);
  useEffect(() => {
    if (addSignal === undefined || addSignal === firstSignal.current) return;
    firstSignal.current = addSignal;
    startDraft(null, null);
  }, [addSignal]);

  const toggle = (item: T) => {
    if (!isItemDone(item)) setStay((s) => new Set(s).add(item.id));
    onToggle?.(item);
  };

  /** The row shown just above this one, to land on after ⌫. */
  const above = (id: string): string | null => {
    const flat = flatten(open).map((p) => p.id);
    const i = flat.indexOf(id);
    return i > 0 ? flat[i - 1] : null;
  };

  const indent = (item: T, by: 1 | -1): boolean => {
    const at = tree.findIndex((n) => n.id === item.id);
    if (by === 1) {
      // Under the row above. One level only, so not a row with its own sub-items.
      if (at < 1 || tree[at].children.length > 0) return false;
      const parent = [...tree.slice(0, at)].reverse().find((n) => !tuckedIds.has(n.id));
      if (!parent) return false;
      onPlace(flatten(tree.filter((n) => n.id !== item.id).map((n) => (n.id === parent.id ? { ...n, children: [...n.children, item] } : n))));
      setFolded((f) => { const next = new Set(f); next.delete(parent.id); return next; });
      return true;
    }
    const from = tree.findIndex((n) => n.children.some((c) => c.id === item.id));
    if (from === -1) return false;
    const next = tree.map((n) => (n.id === tree[from].id ? { ...n, children: n.children.filter((c) => c.id !== item.id) } : n));
    next.splice(from + 1, 0, { ...item, children: [] });
    onPlace(flatten(next));
    return true;
  };

  // By id, not by looking it up: a fast typist's last row may not be drawn yet.
  const rowAbove = (d: Draft): string | null => d.afterItemId ?? open[open.length - 1]?.id ?? null;

  const indentDraft = (d: Draft, by: 1 | -1): boolean => {
    if (by === 1) {
      if (d.parentItemId) return false;
      const parent = rowAbove(d);
      if (!parent) return false;
      startDraft(parent, null);
    } else {
      if (!d.parentItemId) return false;
      startDraft(null, d.parentItemId);
    }
    return true;
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const move = <R extends { id: string }>(rows: R[]) => {
      const from = rows.findIndex((r) => r.id === active.id);
      const to = rows.findIndex((r) => r.id === over.id);
      return from === -1 || to === -1 ? rows : arrayMove(rows, from, to);
    };
    const level = active.data.current?.level;
    onPlace(flatten(level === "top" ? move(tree) : tree.map((n) => (n.id === level ? { ...n, children: move(n.children) } : n))));
  };

  const draftRow = (d: Draft) => (
    <DraftRow
      key={d.id}
      sub={!!d.parentItemId}
      phone={phone}
      wide={wide}
      grip={grip}
      onSave={(text, why) => {
        onAdd({ id: d.id, description: text, parentItemId: d.parentItemId, afterItemId: d.afterItemId });
        if (why === "enter") startDraft(d.parentItemId, d.id); else setDraft((now) => (now?.id === d.id ? null : now));
      }}
      onCancel={() => setDraft((now) => (now?.id === d.id ? null : now))}
      onEmptyBackspace={() => {
        setDraft(null);
        setEditing(d.afterItemId ?? d.parentItemId ?? open[open.length - 1]?.id ?? null);
      }}
      onIndent={(by, text) => {
        if (!text) return indentDraft(d, by);
        // Already typed: save it at its new level and carry on underneath.
        const parent = by === 1 && !d.parentItemId ? rowAbove(d) : null;
        if (by === 1 && !parent) return false;
        if (by === -1 && !d.parentItemId) return false;
        onAdd({ id: d.id, description: text, parentItemId: parent, afterItemId: by === -1 ? d.parentItemId : null });
        startDraft(parent, d.id);
        return true;
      }}
    />
  );

  const row = (item: T, sub: boolean, handle: Handle, node?: ItemNode<T>) => (
    <ItemLine
      key={item.id}
      item={item}
      level={sub ? item.parentItemId! : "top"}
      sub={sub}
      phone={phone}
      wide={wide}
      grip={grip}
      number={sub ? null : numberOf.get(item.id) ?? null}
      subCount={node && node.children.length > 0 ? { done: node.children.filter(isItemDone).length, total: node.children.length, open: !folded.has(item.id) } : null}
      onFold={() => setFolded((f) => { const next = new Set(f); if (!next.delete(item.id)) next.add(item.id); return next; })}
      editing={editing === item.id}
      onEdit={() => { setDraft(null); setEditing(item.id); }}
      onSaveTitle={(text, why) => {
        if (text !== item.description) onRename(item, text);
        setEditing((now) => (now === item.id ? null : now));
        if (why === "enter") startDraft(sub ? item.parentItemId : null, item.id);
      }}
      onCancelEdit={() => setEditing((now) => (now === item.id ? null : now))}
      onEmptyBackspace={() => {
        // A row with sub-items is only removed from its menu.
        if (node && node.children.length > 0) return setEditing(null);
        setEditing(above(item.id));
        onDelete(item);
      }}
      onIndent={(by, text) => {
        if (!indent(item, by)) return false;
        if (text && text !== item.description) onRename(item, text);
        return true;
      }}
      onTick={onToggle ? () => toggle(item) : undefined}
      onOpen={onOpen ? () => onOpen(item) : undefined}
      openLabel={openLabel}
      onAddSub={sub ? undefined : () => startDraft(item.id, null)}
      onDelete={() => onDelete(item)}
      badges={badges?.(item)}
      below={below?.(item)}
      selected={selectedId === item.id}
      handle={handle}
    />
  );

  const block = (n: ItemNode<T>) => {
    const unfolded = !folded.has(n.id);
    const mine = draft?.parentItemId === n.id ? draft : null;
    return (
      <Block key={n.id} id={n.id}>
        {(handle) => (
          <>
            {row(n, false, handle, n)}
            {unfolded && (n.children.length > 0 || mine) && (
              <SortableContext items={n.children.map((c) => c.id)} strategy={verticalListSortingStrategy}>
                {n.children.map((c) => (
                  <Block key={c.id} id={c.id} level={n.id}>
                    {(subHandle) => (
                      <>
                        {row(c, true, subHandle)}
                        {mine?.afterItemId === c.id && draftRow(mine)}
                      </>
                    )}
                  </Block>
                ))}
                {mine && !n.children.some((c) => c.id === mine.afterItemId) && draftRow(mine)}
              </SortableContext>
            )}
            {draft && !draft.parentItemId && draft.afterItemId === n.id && draftRow(draft)}
          </>
        )}
      </Block>
    );
  };

  const shown = new Set([...open, ...(showDone ? tucked : [])].map((n) => n.id));
  const looseDraft = draft && !draft.parentItemId && !(draft.afterItemId && shown.has(draft.afterItemId));

  return (
    <DndContext sensors={sensors} collisionDetection={sameLevel} onDragEnd={onDragEnd}>
      <SortableContext items={Array.from(shown)} strategy={verticalListSortingStrategy}>
        {tucked.length > 0 && (
          <button
            type="button"
            className={cn("flex w-full items-center gap-2 border-b text-left text-[12px]", ROW_LINE, ROW_HOVER, FAINT, phone ? "h-10 px-4" : cn("h-8 pr-4", wide ? "pl-4" : "pl-[34px]"))}
            onClick={() => setShowDone((v) => !v)}
            aria-expanded={showDone}
            data-testid="toggle-completed-items"
          >
            <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", showDone && "rotate-90")} />
            <ItemTick status="completed" size="sm" label="" />
            <span>{tucked.length} completed item{tucked.length === 1 ? "" : "s"}</span>
            {!phone && <span className="ml-auto text-[11px]">Ticked items strike through in place</span>}
          </button>
        )}
        {showDone && tucked.map(block)}
        {open.map(block)}
      </SortableContext>
      {looseDraft && draftRow(draft)}
      {addRow && !draft && (
        <button
          type="button"
          className={cn("group/add flex w-full items-center gap-2 border-b text-left text-[12.5px]", ROW_LINE, ROW_HOVER, FAINT, phone ? "h-11 px-4" : cn("h-[37px] pr-4", wide ? "pl-4" : "pl-[54px]"))}
          onClick={() => startDraft(null, null)}
          data-testid="add-item-row"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Add item to {name}...</span>
          {!phone && <span className="ml-auto shrink-0 pl-3 text-[11px]">Click any title to edit · Enter for next · Tab to indent</span>}
        </button>
      )}
    </DndContext>
  );
}

// ── Rows ────────────────────────────────────────────────────────────────────
type Handle = Record<string, unknown>;

/** One draggable piece: an item with the sub-items under it, or one sub-item. */
function Block({ id, level = "top", children }: { id: string; level?: string; children: (handle: Handle) => React.ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, data: { level } });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && "relative z-10 bg-[hsl(var(--sheet))] shadow-md")}
    >
      {children({ ...attributes, ...listeners, ref: setActivatorNodeRef })}
    </div>
  );
}

const indentOf = (sub: boolean, phone: boolean, wide: boolean | undefined, grip: string) => (phone
  ? grip === "always" ? (sub ? "pl-9" : "pl-1.5") : sub ? "pl-[52px]" : "pl-4"
  : wide ? (sub ? "pl-[50px]" : "pl-2") : sub ? "pl-[82px]" : "pl-[34px]");

function DraftRow({ sub, phone, wide, grip, ...input }: {
  sub: boolean;
  phone: boolean;
  wide?: boolean;
  grip: string;
  onSave: (text: string, why: "enter" | "blur") => void;
  onCancel: () => void;
  onEmptyBackspace: () => void;
  onIndent: (by: 1 | -1, text: string) => boolean;
}) {
  return (
    <div className={cn("flex items-center gap-2.5 border-b pr-4", ROW_LINE, ROW_PICKED, indentOf(sub, phone, wide, grip), sub ? "min-h-8" : phone ? "min-h-11" : "min-h-[37px]")} data-testid="draft-item">
      {!(phone && grip === "none") && <span className="w-[18px] shrink-0" />}
      <ItemTick label="" size={sub ? "sm" : "md"} phone={phone} />
      <InlineInput initial="" placeholder={sub ? "Sub-item" : "New item"} className={cn(INK, phone ? "text-base leading-6" : "text-[12.5px] leading-[18px]")} testId="input-new-item" {...input} />
    </div>
  );
}

interface ItemLineProps {
  item: ListItem;
  level: string;
  sub: boolean;
  phone: boolean;
  wide?: boolean;
  grip: "hover" | "always" | "none";
  number: string | null;
  subCount: { done: number; total: number; open: boolean } | null;
  onFold: () => void;
  editing: boolean;
  onEdit: () => void;
  onSaveTitle: (text: string, why: "enter" | "blur") => void;
  onCancelEdit: () => void;
  onEmptyBackspace: () => void;
  onIndent: (by: 1 | -1, text: string) => boolean;
  onTick?: () => void;
  onOpen?: () => void;
  openLabel: string;
  onAddSub?: () => void;
  onDelete: () => void;
  badges?: React.ReactNode;
  below?: React.ReactNode;
  selected: boolean;
  handle: Handle;
}

function ItemLine(p: ItemLineProps) {
  const { item, sub, phone, number, subCount, selected } = p;
  const menu = useAfterMenu();
  const done = isItemDone(item);
  const text = phone ? "text-[14px] leading-5" : "text-[12.5px] leading-[18px]";
  const { ref: handleRef, ...handleProps } = p.handle as { ref?: React.Ref<HTMLButtonElement> };
  return (
    <div
      className={cn("group/row flex items-start gap-2.5 border-b pr-2", ROW_LINE, selected ? ROW_PICKED : ROW_HOVER, indentOf(sub, phone, p.wide, p.grip),
        phone ? (sub ? "min-h-10 py-2.5" : "min-h-12 py-3") : sub ? "min-h-8 py-[6px]" : "min-h-[37px] py-[8.5px]")}
      data-testid={`item-${item.id}`}
    >
      {p.grip !== "none" && (
        <button
          type="button"
          ref={handleRef}
          {...handleProps}
          aria-label={`Move ${item.description}`}
          className={cn("flex w-[18px] shrink-0 cursor-grab touch-none items-center justify-center rounded active:cursor-grabbing", FAINT, phone ? "h-6 w-7" : "h-[18px]", p.grip === "hover" && ON_HOVER)}
          data-testid={`drag-item-${item.id}`}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
      )}
      <ItemTick status={item.status} onToggle={p.onTick} label={`${done ? "Reopen" : "Complete"} ${item.description}`} size={sub ? "sm" : "md"} phone={phone} testId={`tick-${item.id}`} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          {number && <span className={cn("shrink-0 tabular-nums", text, FAINT)} data-testid={`number-${item.id}`}>{number}</span>}
          {p.editing ? (
            <InlineInput
              initial={item.description}
              className={cn(INK, phone ? "text-base leading-6" : text)}
              onSave={p.onSaveTitle}
              onCancel={p.onCancelEdit}
              onEmptyBackspace={p.onEmptyBackspace}
              onIndent={p.onIndent}
              testId={`input-item-${item.id}`}
            />
          ) : (
            <button
              type="button"
              className={cn("min-w-0 cursor-text break-words text-left", text, done ? cn("line-through decoration-[#A39E98]", FAINT) : INK)}
              onClick={p.onEdit}
              data-testid={`title-${item.id}`}
            >
              {item.description}
            </button>
          )}
          {subCount && (
            <button type="button" onClick={p.onFold} aria-expanded={subCount.open} aria-label="Sub-items" className={cn("mt-px inline-flex h-4 shrink-0 items-center gap-0.5 rounded px-1 text-[11px] tabular-nums hover:bg-black/5 dark:hover:bg-white/10", PLUM)} data-testid={`subs-${item.id}`}>
              <ChevronDown className={cn("h-3 w-3 transition-transform", !subCount.open && "-rotate-90")} />{subCount.done}/{subCount.total}
            </button>
          )}
        </div>
        {p.below}
        {phone && p.badges}
      </div>
      {!phone && p.badges}
      <div className={cn("flex shrink-0 items-center", phone ? "-my-1" : "-my-[3px]")}>
        {!phone && p.onOpen && (
          <button type="button" onClick={p.onOpen} className={cn("inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10", PLUM, ON_HOVER)} data-testid={`open-${item.id}`}>
            {p.openLabel}<ExternalLink className="h-3 w-3" />
          </button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`More for ${item.description}`} className={cn(ROW_ICON, ON_HOVER, phone && "h-8 w-8")} data-testid={`menu-${item.id}`}><MoreVertical className="h-3.5 w-3.5" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={menu.onCloseAutoFocus}>
            {p.onOpen && <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(p.onOpen)}>{p.openLabel === "Open" ? "Open details" : p.openLabel}</DropdownMenuItem>}
            <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(p.onEdit)}>Rename</DropdownMenuItem>
            {p.onAddSub && <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(p.onAddSub)}>Add sub-item</DropdownMenuItem>}
            {!subCount && <DropdownMenuItem className={MENU_ITEM} onSelect={() => { p.onIndent(sub ? -1 : 1, ""); }}>{sub ? "Move out a level" : "Make sub-item of the one above"}</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem className={cn(MENU_ITEM, DANGER)} onSelect={p.onDelete} data-testid={`delete-${item.id}`}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
