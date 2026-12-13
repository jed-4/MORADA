/**
 * Toolbar pieces for MoradaDataTable: underlined view tabs, quiet text buttons,
 * inline search, and the anchored Properties / Group & sort panels (a popover
 * on desktop, a bottom sheet on phone; no dark backdrop on desktop).
 */
import { forwardRef, useEffect, useRef, useState } from "react";
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDownAZ, ArrowDownWideNarrow, ArrowUpNarrowWide, Check, Layers, SlidersHorizontal, EyeOff, GripVertical, Lock, Search, X, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { MoradaSwitch } from "./bits";
import type { MoradaColumn, MoradaGroupOption, MoradaSortOption, MoradaViewTab } from "./types";
import { parseColumnSort, type MoradaTableState } from "./useMoradaTableState";

// ── View tabs ────────────────────────────────────────────────────────────────
export function MoradaViewTabs({ tabs, active, onChange, className }: {
  tabs: MoradaViewTab[];
  active: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex items-end gap-5 overflow-x-auto", className)} role="tablist" data-testid="mdt-view-tabs">
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            title={t.hint}
            onClick={() => onChange(t.id)}
            className={cn(
              "relative flex items-center gap-1.5 pb-2.5 pt-1 text-[13px] whitespace-nowrap bg-transparent transition-colors",
              on ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
            )}
            data-testid={`tab-${t.id}`}
          >
            {t.label}
            {t.count != null && <span className="text-xs tabular-nums text-[hsl(var(--mdt-faint))]">{t.count}</span>}
            {on && <span className="absolute left-0 right-0 -bottom-px h-0.5 rounded-full bg-primary" />}
          </button>
        );
      })}
    </div>
  );
}

// ── Quiet toolbar button ─────────────────────────────────────────────────────
export const ToolbarButton = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon;
  label?: string;
  active?: boolean;
  badge?: number;
  bordered?: boolean;
}>(({ icon: Icon, label, active, badge, bordered, className, ...rest }, ref) => (
  <button
    ref={ref}
    type="button"
    className={cn(
      "inline-flex items-center gap-1.5 h-8 px-2 rounded-md text-[13px] whitespace-nowrap transition-colors",
      active ? "text-primary" : "text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]",
      bordered && "border border-border bg-card",
      className,
    )}
    {...rest}
  >
    {Icon && <Icon className="h-3.5 w-3.5 flex-shrink-0" />}
    {label && <span>{label}</span>}
    {!!badge && (
      <span className="min-w-[16px] h-4 px-1 rounded-full bg-primary text-white text-[10px] leading-4 font-semibold text-center">{badge}</span>
    )}
  </button>
));
ToolbarButton.displayName = "ToolbarButton";

/** A search icon that opens into an inline input; stays open while it has text. */
export function ToolbarSearch({ value, onChange, placeholder = "Search…", alwaysOpen = false, className }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  alwaysOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(alwaysOpen || !!value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open && !alwaysOpen) input.current?.focus(); }, [open, alwaysOpen]);
  if (!open) {
    return <ToolbarButton icon={Search} aria-label="Search" onClick={() => setOpen(true)} data-testid="mdt-search-open" />;
  }
  return (
    <div className={cn("relative flex items-center", className)}>
      <Search className="absolute left-2.5 h-3.5 w-3.5 text-[hsl(var(--mdt-faint))] pointer-events-none" />
      <input
        ref={input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => { if (!value && !alwaysOpen) setOpen(false); }}
        onKeyDown={(e) => { if (e.key === "Escape") { onChange(""); if (!alwaysOpen) setOpen(false); } }}
        placeholder={placeholder}
        className="h-8 w-full sm:w-52 rounded-md bg-muted/60 pl-8 pr-7 text-[13px] outline-none placeholder:text-[hsl(var(--mdt-faint))] focus:bg-card focus:ring-1 focus:ring-border"
        data-testid="mdt-search-input"
      />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="absolute right-2 text-[hsl(var(--mdt-faint))] hover:text-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

// ── Popover on desktop, bottom sheet on phone ────────────────────────────────
export function ResponsivePanel({ open, onOpenChange, trigger, title, children, align = "end", width = 288, testId }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: React.ReactElement;
  title: string;
  children: React.ReactNode;
  align?: "start" | "end";
  width?: number;
  testId?: string;
}) {
  const isMobile = useIsMobile();
  if (isMobile) {
    return (
      <>
        <span onClick={() => onOpenChange(true)}>{trigger}</span>
        <Drawer open={open} onOpenChange={onOpenChange} shouldScaleBackground={false}>
          <DrawerContent className="max-h-[85vh]" data-testid={testId}>
            <div className="flex items-center justify-between px-4 pt-2 pb-1">
              <DrawerTitle className="text-base font-semibold">{title}</DrawerTitle>
              <button type="button" className="text-sm font-medium text-primary" onClick={() => onOpenChange(false)}>Done</button>
            </div>
            <div className="overflow-y-auto px-2 pb-6">{children}</div>
          </DrawerContent>
        </Drawer>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align={align} sideOffset={6} className="p-0 overflow-hidden" style={{ width }} data-testid={testId}>
        <div className="flex items-baseline justify-between px-3 pt-3 pb-1">
          <span className="text-[13px] font-semibold">{title}</span>
          <span className="text-[11px] text-[hsl(var(--mdt-faint))]">Applies as you go</span>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-1 pb-1">{children}</div>
      </PopoverContent>
    </Popover>
  );
}

const sectionLabel = "px-2 pt-3 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[hsl(var(--mdt-faint))]";
const panelRow = "flex items-center gap-2.5 h-9 px-2 rounded-md text-[13px]";

// ── Properties ───────────────────────────────────────────────────────────────
function SortablePropertyRow({ id, children }: { id: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
      className={cn(panelRow, "hover:bg-[hsl(var(--mdt-hover))]")}
    >
      <span {...attributes} {...listeners} className="cursor-grab active:cursor-grabbing touch-none text-[hsl(var(--mdt-faint))]" aria-label="Drag to reorder">
        <GripVertical className="h-3.5 w-3.5" />
      </span>
      {children}
    </div>
  );
}

export function PropertiesPanel<T>({ columns, state }: { columns: MoradaColumn<T>[]; state: MoradaTableState }) {
  const [q, setQ] = useState("");
  const byId = new Map(columns.map((c) => [c.id, c]));
  const match = (c: MoradaColumn<T>) => !q || c.label.toLowerCase().includes(q.toLowerCase());
  const ordered = state.order.map((id) => byId.get(id)).filter(Boolean) as MoradaColumn<T>[];
  const primary = ordered.filter((c) => c.primary);
  // A column the table is grouped by lives in the group rows for now.
  const inGroups = ordered.filter((c) => !c.primary && c.groupedBy && c.groupedBy === state.groupBy);
  const free = ordered.filter((c) => !c.primary && !inGroups.includes(c));
  const shown = free.filter((c) => !state.hidden.has(c.id));
  const hidden = free.filter((c) => state.hidden.has(c.id));

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = state.order.indexOf(String(e.active.id));
    const to = state.order.indexOf(String(e.over.id));
    if (from >= 0 && to >= 0) state.setOrder(arrayMove(state.order, from, to));
  };

  const label = (c: MoradaColumn<T>) => {
    const Icon = c.icon;
    return (
      <>
        {Icon && <Icon className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />}
        <span className="flex-1 min-w-0">
          <span className="block truncate">{c.label}</span>
          {c.hint && <span className="block truncate text-[11px] text-[hsl(var(--mdt-faint))]">{c.hint}</span>}
        </span>
      </>
    );
  };

  return (
    <div data-testid="mdt-properties">
      <div className="px-2 pt-1">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[hsl(var(--mdt-faint))]" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search properties"
            className="h-8 w-full rounded-md border border-border bg-card pl-8 pr-2 text-[13px] outline-none focus:ring-1 focus:ring-primary/30"
            data-testid="mdt-properties-search"
          />
        </div>
      </div>
      <div className={sectionLabel}>Shown in table · drag to reorder</div>
      {primary.filter(match).map((c) => (
        <div key={c.id} className={panelRow}>
          <span className="w-3.5" />
          {label(c)}
          <span className="flex items-center gap-1 text-[11px] text-[hsl(var(--mdt-faint))]"><Lock className="h-3 w-3" />Always</span>
        </div>
      ))}
      {inGroups.filter(match).map((c) => (
        <div key={c.id} className={panelRow} data-testid={`mdt-prop-${c.id}-grouped`}>
          <span className="w-3.5" />
          {label(c)}
          <span className="text-[11px] text-[hsl(var(--mdt-faint))] whitespace-nowrap">In group rows</span>
        </div>
      ))}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={shown.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          {shown.filter(match).map((c) => (
            <SortablePropertyRow key={c.id} id={c.id}>
              {label(c)}
              <MoradaSwitch tone="primary" checked label={`Hide ${c.label}`} onChange={() => state.setHidden(c.id, true)} testId={`mdt-prop-${c.id}`} />
            </SortablePropertyRow>
          ))}
        </SortableContext>
      </DndContext>
      {hidden.length > 0 && (
        <>
          <div className={sectionLabel}>Hidden</div>
          {hidden.filter(match).map((c) => (
            <div key={c.id} className={cn(panelRow, "hover:bg-[hsl(var(--mdt-hover))]")}>
              <span className="w-3.5" />
              {label(c)}
              <MoradaSwitch tone="primary" checked={false} label={`Show ${c.label}`} onChange={() => state.setHidden(c.id, false)} testId={`mdt-prop-${c.id}`} />
            </div>
          ))}
        </>
      )}
      <div className="mt-1 border-t border-border px-2 py-2">
        <button type="button" onClick={state.resetColumns} className="text-xs text-muted-foreground hover:text-foreground" data-testid="mdt-properties-reset">
          Reset to default
        </button>
      </div>
    </div>
  );
}

// ── Group & sort ─────────────────────────────────────────────────────────────
export function GroupSortPanel<T>({ groups, sorts, state, columns, noneLabel = "None" }: {
  groups: MoradaGroupOption<T>[];
  sorts: MoradaSortOption<T>[];
  state: MoradaTableState;
  /** To name a sort picked by clicking a column header. */
  columns?: MoradaColumn<T>[];
  noneLabel?: string;
}) {
  const colSort = parseColumnSort(state.sortBy);
  const colSortLabel = colSort ? columns?.find((c) => c.id === colSort.columnId)?.label ?? colSort.columnId : null;
  const choice = (active: boolean, Icon: LucideIcon | undefined, text: string, onClick: () => void, testId: string) => (
    <button
      key={testId}
      type="button"
      onClick={onClick}
      className={cn(panelRow, "w-full text-left", active ? "bg-[hsl(var(--mdt-selected))] text-foreground font-medium" : "hover:bg-[hsl(var(--mdt-hover))]")}
      data-testid={testId}
    >
      {Icon ? <Icon className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" /> : <span className="w-3.5" />}
      <span className="flex-1">{text}</span>
      {active && <Check className="h-3.5 w-3.5 text-primary" />}
    </button>
  );
  return (
    <div data-testid="mdt-group-sort">
      <div className={sectionLabel}>Group by</div>
      {groups.map((g) => choice(state.groupBy === g.id, g.icon, g.label, () => state.setGroupBy(g.id), `mdt-group-${g.id}`))}
      {choice(state.groupBy === "none", X, noneLabel, () => state.setGroupBy("none"), "mdt-group-none")}
      {state.groupBy !== "none" && (
        <div className={cn(panelRow, "mt-1")}>
          <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="flex-1">Show empty groups</span>
          <MoradaSwitch tone="primary" checked={state.showEmptyGroups} label="Show empty groups" onChange={state.setShowEmptyGroups} testId="mdt-show-empty" />
        </div>
      )}
      <div className={cn(sectionLabel, "mt-1 border-t border-border")}>Sort</div>
      {colSort && choice(true, colSort.descending ? ArrowDownWideNarrow : ArrowUpNarrowWide, `${colSortLabel} ${colSort.descending ? "(high to low)" : "(low to high)"}`, () => {}, "mdt-sort-column")}
      {sorts.map((s) => choice(state.sortBy === s.id, s.icon, s.label, () => state.setSortBy(s.id), `mdt-sort-${s.id}`))}
      <div className="mt-1 border-t border-border px-2 py-2">
        <button type="button" onClick={state.resetGroupSort} className="text-xs text-muted-foreground hover:text-foreground" data-testid="mdt-group-sort-reset">
          Reset to default
        </button>
      </div>
    </div>
  );
}

/**
 * The standard toolbar for a MoradaDataTable page. Desktop: one line — the
 * page's own left content (view tabs, a note) then, on the right, its filters,
 * Group, Sort, Properties, Search and its actions (the filled New button last).
 * Phone: sticky search with Group (bottom sheet) and the filters, then the left
 * content underneath. Properties is desktop-only (phone shows cards).
 */
export function MoradaTableToolbar<T>({
  state, columns, groups, sorts, search, onSearch, searchPlaceholder = "Search", left, filters, actions, testIdPrefix = "table", className,
}: {
  state: MoradaTableState;
  columns: MoradaColumn<T>[];
  groups: MoradaGroupOption<T>[];
  sorts: MoradaSortOption<T>[];
  search?: string;
  onSearch?: (v: string) => void;
  searchPlaceholder?: string;
  left?: React.ReactNode;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  testIdPrefix?: string;
  className?: string;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState<"group" | "sort" | null>(null);
  const groupLabel = groups.find((g) => g.id === state.groupBy)?.label ?? "None";
  const panel = <GroupSortPanel groups={groups} sorts={sorts} state={state} columns={columns} />;
  // A page that orders its own rows (money tables with their category rows)
  // passes no groups or sorts: then there's nothing to offer here.
  const canGroup = groups.length > 0 || sorts.length > 0;

  if (isMobile) {
    return (
      <div className={cn("sticky top-0 z-10 bg-card px-4 pt-2 flex-shrink-0", className)}>
        <div className="flex items-center gap-2">
          {onSearch && <ToolbarSearch alwaysOpen value={search ?? ""} onChange={onSearch} placeholder={searchPlaceholder} className="flex-1 min-w-0" />}
          {filters}
          {canGroup && (
            <ResponsivePanel
              open={open === "group"}
              onOpenChange={(o) => setOpen(o ? "group" : null)}
              title="Group & sort"
              trigger={<ToolbarButton icon={Layers} label="Group" bordered data-testid={`button-group-${testIdPrefix}`} />}
            >
              {panel}
            </ResponsivePanel>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 mt-2">{actions}</div>}
        {left && <div className="mt-3 border-b border-border">{left}</div>}
      </div>
    );
  }

  return (
    <div className={cn("flex items-end gap-2 border-b border-border flex-shrink-0", className)}>
      {left}
      <div className="flex-1" />
      <div className="flex items-center gap-0.5 pb-1.5">
        {filters}
        {canGroup && <ResponsivePanel
          open={open === "group"}
          onOpenChange={(o) => setOpen(o ? "group" : null)}
          title="Group & sort"
          trigger={<ToolbarButton icon={Layers} label={`Group: ${groupLabel}`} data-testid={`button-group-${testIdPrefix}`} />}
          testId="panel-group-sort"
        >
          {panel}
        </ResponsivePanel>}
        {canGroup && <ResponsivePanel
          open={open === "sort"}
          onOpenChange={(o) => setOpen(o ? "sort" : null)}
          title="Group & sort"
          trigger={<ToolbarButton icon={ArrowDownAZ} label="Sort" data-testid={`button-sort-${testIdPrefix}`} />}
        >
          {panel}
        </ResponsivePanel>}
        <ResponsivePanel
          open={state.propertiesOpen}
          onOpenChange={state.setPropertiesOpen}
          title="Properties"
          trigger={<ToolbarButton icon={SlidersHorizontal} label="Properties" data-testid={`button-properties-${testIdPrefix}`} />}
          testId="panel-properties"
        >
          <PropertiesPanel columns={columns} state={state} />
        </ResponsivePanel>
        {onSearch && <ToolbarSearch value={search ?? ""} onChange={onSearch} placeholder={searchPlaceholder} />}
        {actions && <div className="ml-2 flex items-center gap-1.5">{actions}</div>}
      </div>
    </div>
  );
}

/** The filled primary button for a toolbar ("+ New template"). */
export function ToolbarPrimaryButton({ icon: Icon, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon }) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-primary text-primary-foreground text-[13px] font-medium hover:bg-primary/90 whitespace-nowrap",
        rest.className,
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5" />}{children}
    </button>
  );
}
