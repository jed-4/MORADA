import { useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragMoveEvent,
} from "@dnd-kit/core";
import {
  ChevronDown, ChevronRight, Copy, FileText, Folder, GripVertical, Link2, Lock, MoreHorizontal, Pencil, Plus, Search, Trash2, X,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { TRASH_DAYS } from "@shared/knowledgeBase";
import { auDate, childrenOf, insideOf, type Can, type TreePage } from "./knowledge";

export type RowAction = "rename" | "duplicate" | "move" | "visibility" | "copy" | "delete";
export type OnRowAction = (action: RowAction, page: TreePage) => void;

interface ActionItem { action: RowAction; label: string; phoneLabel?: string; hint?: string; icon: typeof Pencil; danger?: boolean }

/** The same list for the row's menu, the page's menu and the phone's sheet. */
export function rowActions(page: TreePage, can: Can): ActionItem[] {
  return [
    ...(can.edit ? [{ action: "rename" as const, label: "Rename", phoneLabel: "Rename page", icon: Pencil }] : []),
    ...(can.add ? [{ action: "duplicate" as const, label: "Duplicate", phoneLabel: "Duplicate page", icon: Copy }] : []),
    ...(can.edit ? [{ action: "move" as const, label: "Move to…", hint: "Reorder or move to another section", icon: Folder }] : []),
    ...(can.manage_visibility ? [{ action: "visibility" as const, label: "Visibility…", hint: page.audienceLabel, icon: Lock }] : []),
    { action: "copy", label: "Copy link", phoneLabel: "Copy page link", icon: Link2 },
    ...(can.delete ? [{ action: "delete" as const, label: "Delete → Trash", phoneLabel: `Delete → Trash (${TRASH_DAYS} days)`, icon: Trash2, danger: true }] : []),
  ];
}

/** Opened once the menu has gone: a dialog opened in the same click is closed again by the menu. */
export const afterMenu = (run: () => void) => () => { setTimeout(run, 0); };

export function RowMenuItems({ page, can, onAction }: { page: TreePage; can: Can; onAction: OnRowAction }) {
  return (
    <>
      {rowActions(page, can).map((a) => (
        <div key={a.action}>
          {a.danger && <DropdownMenuSeparator />}
          <DropdownMenuItem
            onSelect={afterMenu(() => onAction(a.action, page))}
            className={cn("gap-2.5 text-[13px]", a.danger && "text-destructive focus:text-destructive")}
            data-testid={`knowledge-action-${a.action}`}
          >
            <a.icon className="h-3.5 w-3.5" />
            <span className="flex-1">{a.label}</span>
            {a.action === "visibility" && <span className="pl-4 text-xs text-[var(--kb-faint)]">{a.hint}</span>}
          </DropdownMenuItem>
        </div>
      ))}
    </>
  );
}

/** On a phone, Move to… comes first: it stands in for dragging. */
const rank = (a: RowAction) => (a === "move" ? 0 : a === "visibility" ? 1 : 2);

/** Phone: the row's actions, from the bottom, with room for a thumb. */
export function RowSheet({ page, section, can, onAction, onClose }: {
  page: TreePage | null; section: string | null; can: Can; onAction: OnRowAction; onClose: () => void;
}) {
  return (
    <Sheet open={!!page} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="rounded-t-2xl px-3 [&>button:last-child]:after:absolute [&>button:last-child]:after:-inset-3.5 [&>button:last-child]:after:content-[''] pb-[max(1rem,env(safe-area-inset-bottom))] pt-4" data-testid="knowledge-row-sheet">
        {page && (
          <>
            <SheetHeader className="px-2 pb-2 text-left">
              <SheetTitle className="text-base">{page.title}</SheetTitle>
              <SheetDescription className="text-xs">
                {section && <span className="uppercase">{section} · </span>}Updated {auDate(page.updatedAt)}
              </SheetDescription>
            </SheetHeader>
            {[...rowActions(page, can)].sort((a, b) => rank(a.action) - rank(b.action)).map((a) => (
              <button
                key={a.action}
                type="button"
                onClick={() => { onClose(); setTimeout(() => onAction(a.action, page), 0); }}
                className={cn(
                  "flex min-h-[48px] w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left text-[15px]",
                  a.danger && "mt-1 text-destructive",
                  a.action === "move" && "bg-[var(--kb-soft)] text-[var(--kb-soft-text)]",
                )}
                data-testid={`knowledge-sheet-${a.action}`}
              >
                <a.icon className="h-[18px] w-[18px] flex-shrink-0" />
                <span className="min-w-0">
                  <span className="block">{a.phoneLabel ?? a.label}</span>
                  {a.hint && <span className="block text-xs opacity-80">{a.hint}</span>}
                </span>
              </button>
            ))}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ── Dragging ────────────────────────────────────────────────────────────────

type Zone = "before" | "inside" | "after";
interface Drop { id: string; zone: Zone }

/** The row under the pointer; for the keyboard, the row most covered by the card. */
const overRow: CollisionDetection = (args) => (args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args));

/** Middle half = inside it; the rest = the gap above or below. */
function zoneOf(e: DragMoveEvent): Drop | null {
  if (!e.over) return null;
  const start = e.activatorEvent as PointerEvent;
  const card = e.active.rect.current.translated;
  const y = typeof start.clientY === "number" ? start.clientY + e.delta.y : (card?.top ?? 0) + (card?.height ?? 0) / 2;
  const at = (y - e.over.rect.top) / e.over.rect.height;
  return { id: String(e.over.id), zone: at < 0.25 ? "before" : at > 0.75 ? "after" : "inside" };
}

/** Where a drop lands: the new parent and the place among the pages there. */
export function landing(pages: TreePage[], dragged: string, drop: Drop, isOpen: (id: string) => boolean): { parentId: string | null; index?: number } | null {
  const over = pages.find((p) => p.id === drop.id);
  if (!over || over.id === dragged || insideOf(pages, dragged).some((p) => p.id === over.id)) return null;
  if (drop.zone === "inside") return { parentId: over.id };
  // Just below an open page is the top of what's inside it.
  if (drop.zone === "after" && isOpen(over.id) && childrenOf(pages, over.id).some((p) => p.id !== dragged)) return { parentId: over.id, index: 0 };
  const siblings = childrenOf(pages, over.parentId).filter((p) => p.id !== dragged);
  return { parentId: over.parentId, index: siblings.indexOf(over) + (drop.zone === "after" ? 1 : 0) };
}

function Row({ page, depth, isOpen, hasKids, active, drop, dragging, canDrag, can, onToggle, onOpen, onAdd, onAction, onSheet }: {
  page: TreePage; depth: number; isOpen: boolean; hasKids: boolean; active: boolean; drop: Zone | null; dragging: boolean; canDrag: boolean; can: Can;
  onToggle: () => void; onOpen: () => void; onAdd: () => void; onAction: OnRowAction; onSheet: () => void;
}) {
  const phone = useIsMobile();
  const drag = useDraggable({ id: page.id, disabled: !canDrag });
  const target = useDroppable({ id: page.id, disabled: !canDrag });
  const section = depth === 0;
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  const pad = section ? 8 : phone ? 12 + (depth - 1) * 14 : depth * 16;

  return (
    <li role="treeitem" aria-expanded={hasKids ? isOpen : undefined} aria-selected={active} aria-level={depth + 1} className="list-none">
      <div
        ref={target.setNodeRef}
        data-testid={`knowledge-row-${page.id}`}
        style={{ paddingLeft: pad }}
        className={cn(
          "group relative flex items-center gap-1 rounded-md pr-1.5",
          phone ? (section ? "min-h-[44px]" : "min-h-[44px] rounded-lg bg-[var(--kb-tint)]") : "min-h-[27px] bg-[var(--kb-row)] hover:bg-[var(--kb-hover)]",
          active && "!bg-[var(--kb-soft)]",
          dragging && "opacity-35",
          drop === "inside" && "!bg-[var(--kb-drop-bg)] outline outline-2 -outline-offset-1 outline-[var(--kb-drop)]",
        )}
      >
        {drop && drop !== "inside" && (
          <span aria-hidden className={cn("pointer-events-none absolute right-1 z-10 h-0.5 bg-[var(--kb-drop)]", drop === "before" ? "-top-[2px]" : "-bottom-[2px]")} style={{ left: pad + 4 }}>
            <span className="absolute -left-1 -top-[2px] h-1.5 w-1.5 rounded-full bg-[var(--kb-drop)]" />
          </span>
        )}
        {canDrag && (
          <button
            ref={drag.setNodeRef} type="button" {...drag.listeners} {...drag.attributes}
            aria-label={`Move ${page.title}. Press space, then the arrow keys`}
            style={{ left: Math.max(pad - 14, -3) }}
            className="absolute inset-y-0 flex w-3 cursor-grab touch-none items-center justify-center text-[var(--kb-faint)] opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
            data-testid={`knowledge-grip-${page.id}`}
          >
            <GripVertical className="h-3 w-3" />
          </button>
        )}
        {hasKids ? (
          <button
            type="button" onClick={onToggle} aria-label={`${isOpen ? "Close" : "Open"} ${page.title}`}
            className={cn("flex flex-shrink-0 items-center justify-center text-[var(--kb-faint)]", phone ? "-ml-2 h-11 w-8" : "h-6 w-3.5")}
          >
            <Chevron className={phone ? "h-4 w-4" : "h-3 w-3"} />
          </button>
        ) : section && <span className="w-3.5 flex-shrink-0" />}
        <button
          type="button" onClick={onOpen} aria-current={active ? "page" : undefined}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 text-left",
            phone ? "min-h-[44px]" : "py-1.5",
            section
              ? "text-[11px] font-semibold uppercase tracking-[0.4px] text-muted-foreground"
              : cn(phone ? "text-[14px]" : "text-[12.5px]", "text-foreground"),
            active && "font-semibold !text-[var(--kb-soft-text)]",
            drop === "inside" && "!text-[var(--kb-drop)]",
          )}
        >
          <span className="truncate">{page.title}</span>
          {page.restricted && <Lock className="h-[11px] w-[11px] flex-shrink-0 text-[var(--kb-soft-text)]" aria-label={page.audienceLabel} />}
        </button>
        {drop === "inside" && <span className="flex-shrink-0 rounded-full bg-[var(--kb-drop)] px-1.5 py-0.5 text-[10.5px] font-medium text-white dark:text-black">Drop inside</span>}
        {phone ? (
          <>
            <button type="button" onClick={onSheet} aria-label={`Options for ${page.title}`} className="flex h-11 w-11 flex-shrink-0 items-center justify-center text-[var(--kb-faint)]" data-testid={`knowledge-more-${page.id}`}>
              <MoreHorizontal className="h-[18px] w-[18px]" />
            </button>
            {!section && <ChevronRight className="h-4 w-4 flex-shrink-0 text-[var(--kb-faint)]" aria-hidden />}
          </>
        ) : drop !== "inside" && (
          <span className="flex flex-shrink-0 items-center opacity-0 focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100">
            {can.add && (
              <button type="button" onClick={onAdd} aria-label={`Add a page inside ${page.title}`} className="flex h-6 w-5 items-center justify-center text-[var(--kb-faint)] hover:text-foreground" data-testid={`knowledge-add-${page.id}`}>
                <Plus className="h-[13px] w-[13px]" />
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={`Options for ${page.title}`} className="flex h-6 w-5 items-center justify-center text-[var(--kb-faint)] hover:text-foreground" data-testid={`knowledge-more-${page.id}`}>
                  <MoreHorizontal className="h-[13px] w-[13px]" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56"><RowMenuItems page={page} can={can} onAction={onAction} /></DropdownMenuContent>
            </DropdownMenu>
          </span>
        )}
      </div>
    </li>
  );
}

export function KnowledgeTreeList({ pages, selectedId, closed, can, onToggle, onReveal, onOpen, onAdd, onAction, onMove }: {
  pages: TreePage[]; selectedId: string | null; closed: string[]; can: Can;
  onToggle: (id: string) => void; onReveal: (ids: string[]) => void; onOpen: (id: string) => void; onAdd: (parentId: string) => void;
  onAction: OnRowAction; onMove: (to: { id: string; parentId: string | null; index?: number }) => void;
}) {
  const phone = useIsMobile();
  const canDrag = can.edit && !phone;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor));
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [sheet, setSheet] = useState<TreePage | null>(null);
  const isOpen = (id: string) => !closed.includes(id);
  const dragged = dragId ? pages.find((p) => p.id === dragId) : undefined;
  const target = dragId && drop && landing(pages, dragId, drop, isOpen) ? drop : null;

  // Resting on a closed page opens it, so you can drop deeper.
  const resting = target?.zone === "inside" && closed.includes(target.id) ? target.id : null;
  useEffect(() => {
    if (!resting) return;
    const t = setTimeout(() => onReveal([resting]), 700);
    return () => clearTimeout(t);
  }, [resting, onReveal]);

  const rows = useMemo(() => {
    const out: Array<{ page: TreePage; depth: number }> = [];
    const walk = (parentId: string | null, depth: number) => childrenOf(pages, parentId).forEach((page) => {
      out.push({ page, depth });
      if (!closed.includes(page.id)) walk(page.id, depth + 1);
    });
    walk(null, 0);
    return out;
  }, [pages, closed]);
  const top = sheet ? pages.find((p) => p.id === sheet.parentId)?.title ?? null : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={overRow}
      onDragStart={(e) => setDragId(String(e.active.id))}
      onDragMove={(e) => { const next = zoneOf(e); setDrop((d) => (d?.id === next?.id && d?.zone === next?.zone ? d : next)); }}
      onDragCancel={() => { setDragId(null); setDrop(null); }}
      onDragEnd={(e) => {
        const at = zoneOf(e);
        const id = String(e.active.id);
        const to = at && landing(pages, id, at, isOpen);
        setDragId(null);
        setDrop(null);
        if (!to) return;
        const page = pages.find((p) => p.id === id)!;
        const now = childrenOf(pages, page.parentId).indexOf(page);
        if (to.parentId === page.parentId && (to.index === now || (to.index === undefined && now === childrenOf(pages, page.parentId).length - 1))) return;
        if (to.parentId) onReveal([to.parentId]);
        onMove({ id, ...to });
      }}
    >
      <ul role="tree" aria-label="Knowledge Base pages" className={cn("m-0 flex flex-col p-0", phone ? "gap-1" : "gap-0.5")}>
        {rows.map(({ page, depth }) => (
          <Row
            key={page.id} page={page} depth={depth} isOpen={isOpen(page.id)} hasKids={childrenOf(pages, page.id).length > 0}
            active={page.id === selectedId} drop={target?.id === page.id ? target.zone : null} dragging={page.id === dragId} canDrag={canDrag} can={can}
            onToggle={() => onToggle(page.id)}
            onOpen={() => onOpen(page.id)}
            onAdd={() => onAdd(page.id)} onAction={onAction} onSheet={() => setSheet(page)}
          />
        ))}
      </ul>
      <DragOverlay dropAnimation={null}>
        {dragged && (
          <div className="flex w-max max-w-[220px] items-center gap-2 rounded-md border-[1.5px] border-[var(--kb-drop)] bg-card px-3 py-1.5 text-[12.5px] font-semibold shadow-lg" data-testid="knowledge-drag-ghost">
            <GripVertical className="h-3 w-3 flex-shrink-0 text-[var(--kb-drop)]" />
            <FileText className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
            <span className="truncate">{dragged.title}</span>
          </div>
        )}
      </DragOverlay>
      <RowSheet page={sheet} section={top} can={can} onAction={onAction} onClose={() => setSheet(null)} />
    </DndContext>
  );
}

export function SearchBox({ value, onChange, placeholder, big, autoFocus, testId }: {
  value: string; onChange: (v: string) => void; placeholder: string; big?: boolean; autoFocus?: boolean; testId: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="relative min-w-0 flex-1">
      <Search className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-[var(--kb-faint)]", big ? "left-3 h-4 w-4" : "left-2.5 h-3 w-3")} />
      <input
        ref={ref} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        onKeyDown={(e) => { if (e.key === "Escape" && value) { e.stopPropagation(); onChange(""); } }}
        className={cn(
          "w-full rounded-md border bg-card text-foreground outline-none placeholder:text-[var(--kb-faint)] focus:border-primary",
          value ? "border-primary" : "border-[var(--kb-line)]",
          big ? "h-11 pl-9 pr-10 text-base md:h-8 md:text-[13px]" : "h-7 pl-7 pr-7 text-xs",
        )}
        data-testid={testId}
      />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => { onChange(""); ref.current?.focus(); }} className={cn("absolute right-0 top-0 flex h-full items-center justify-center text-[var(--kb-faint)] hover:text-foreground", big ? "w-10" : "w-7")}>
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
