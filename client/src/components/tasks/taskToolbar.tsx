/**
 * The pieces of the Tasks toolbar, shared by project and workspace tasks: the
 * List / Board / Calendar switch, the chips, the Filter popover and the
 * board's Display popover. They sit in the standard 34px PageToolbar.
 */
import { forwardRef, useState } from "react";
import { Calendar, Filter, LayoutGrid, List, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { ResponsivePanel } from "@/components/morada-data-table";
import { ToolbarIconButton } from "@/components/layout/PageToolbar";
import type { DueDatePreset, FilterState } from "@/components/FilterPanel";
import { cn } from "@/lib/utils";
import { OVERDUE_TEXT } from "./taskBits";
import type { TaskOption } from "./taskTableParts";

export type TaskViewMode = "list" | "board" | "calendar";

export function TasksHeader({ subtitle }: { subtitle: React.ReactNode }) {
  return (
    <header className="flex-shrink-0 px-4 md:px-6 pt-3 pb-2.5">
      <h1 className="text-xl font-semibold leading-7" data-testid="text-tasks-title">Tasks</h1>
      <p className="text-[13px] text-muted-foreground truncate" data-testid="text-tasks-subtitle">{subtitle}</p>
    </header>
  );
}

/** A tinted strip of choices with the picked one raised. */
export function Segmented<Id extends string>({ options, value, onChange, label, iconsOnly, testIdPrefix }: {
  options: { id: Id; label: string; icon?: LucideIcon }[];
  value: Id;
  onChange: (id: Id) => void;
  label: string;
  iconsOnly?: boolean;
  testIdPrefix: string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex h-6 p-0.5 gap-0.5 rounded-md bg-[hsl(var(--mdt-group))] flex-shrink-0">
      {options.map(({ id, label: text, icon: Icon }) => {
        const on = id === value;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            aria-label={iconsOnly ? text : undefined}
            title={iconsOnly ? text : undefined}
            onClick={() => onChange(id)}
            className={cn(
              "inline-flex items-center justify-center rounded text-xs transition-colors",
              iconsOnly ? "w-7" : "px-2.5",
              on ? "bg-card shadow-sm text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
            )}
            data-testid={`${testIdPrefix}-${id}`}
          >
            {iconsOnly && Icon ? <Icon className="h-3.5 w-3.5" /> : text}
          </button>
        );
      })}
    </div>
  );
}

const MODES: { id: TaskViewMode; label: string; icon: LucideIcon }[] = [
  { id: "list", label: "List", icon: List },
  { id: "board", label: "Board", icon: LayoutGrid },
  { id: "calendar", label: "Calendar", icon: Calendar },
];
export function TaskViewSwitch({ value, onChange }: { value: TaskViewMode; onChange: (mode: TaskViewMode) => void }) {
  return <Segmented options={MODES} value={value} onChange={onChange} label="View" iconsOnly testIdPrefix="tab-view" />;
}

/** A row of chips that scrolls sideways inside itself when it can't fit. */
export function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto overscroll-x-contain py-[5px] pr-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="task-chips">
      {children}
    </div>
  );
}

export const ToolbarDivider = () => <span className="w-px h-4 bg-border flex-shrink-0" aria-hidden />;

/** A white bordered 24px chip. `on` fills it: plum by default, ink for `dark`. */
export const ToolbarChip = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & {
  on?: boolean;
  tone?: "default" | "overdue" | "dark";
  count?: number;
  icon?: LucideIcon;
}>(({ on, tone = "default", count, icon: Icon, className, children, ...rest }, ref) => (
  <button
    ref={ref}
    type="button"
    {...rest}
    className={cn(
      "inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full md:rounded-md border text-xs font-medium whitespace-nowrap flex-shrink-0 transition-colors",
      on
        ? tone === "dark" ? "bg-foreground border-foreground text-background" : "bg-primary/10 border-primary/30 text-primary"
        : "bg-card border-border text-foreground hover:bg-[hsl(var(--mdt-hover))]",
      tone === "overdue" && OVERDUE_TEXT,
      tone === "overdue" && on && "bg-[#FBEDED] border-[#AE3737]/30 dark:bg-[#4A2A2A]",
      className,
    )}
  >
    {Icon && <Icon className="h-3 w-3 flex-shrink-0" />}
    {children}
    {count !== undefined && <span className="tabular-nums font-normal opacity-75">{count}</span>}
  </button>
));
ToolbarChip.displayName = "ToolbarChip";

/** A chip that filters. Pressing it again undoes it. */
export function ToggleChip({ on, onToggle, testId, ...rest }: Omit<React.ComponentProps<typeof ToolbarChip>, "onToggle"> & { on: boolean; onToggle: (on: boolean) => void; testId?: string }) {
  return <ToolbarChip {...rest} on={on} aria-pressed={on} onClick={() => onToggle(!on)} data-testid={testId} />;
}

// ── Filter ──────────────────────────────────────────────────────────────────
const DUE_PRESETS: { id: DueDatePreset; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "this-week", label: "This week" },
  { id: "next-week", label: "Next week" },
  { id: "this-month", label: "This month" },
  { id: "no-date", label: "No due date" },
];

type ListField = "status" | "priority" | "assignee" | "labels" | "tags" | "project";
const sectionLabel = "px-2 pt-3 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[hsl(var(--mdt-faint))]";

export interface TaskFilterChoices {
  statusOptions: TaskOption[];
  priorityOptions: TaskOption[];
  labels: string[];
  tags?: string[];
  assignees: string[];
  projects?: { id: string; name: string }[];
}

/** How many of the popover's own filters are on (chips show themselves). */
export const taskFilterCount = (f: FilterState) =>
  [f.status, f.priority, f.assignee, f.labels, f.tags, f.project].reduce((n, list) => n + (list?.length ? 1 : 0), 0)
  + (f.dueDatePreset && f.dueDatePreset !== "all" && f.dueDatePreset !== "overdue" && f.dueDatePreset !== "today" ? 1 : 0)
  + (f.dueDateFrom || f.dueDateTo || f.dueDateToRelative ? 1 : 0);

/** Everything the popover sets, off. What the chips and search set stays. */
export const withoutTaskFilters = (f: FilterState): FilterState => ({
  ...(f.search ? { search: f.search } : {}),
  ...(f.mine ? { mine: true } : {}),
  ...(f.includeDone ? { includeDone: true } : {}),
  ...(f.includeRecurring ? { includeRecurring: true } : {}),
});

export function TaskFilterButton({ filters, onChange, choices }: {
  filters: FilterState;
  onChange: (next: FilterState) => void;
  choices: TaskFilterChoices;
}) {
  const [open, setOpen] = useState(false);
  const count = taskFilterCount(filters);
  const toggle = (field: ListField, value: string) => {
    const now = filters[field] ?? [];
    const next = now.includes(value) ? now.filter((v) => v !== value) : [...now, value];
    onChange({ ...filters, [field]: next.length ? next : undefined });
  };
  const section = (title: string, field: ListField, options: { value: string; label: string; color?: string | null }[]) => {
    // A saved view can hold a value that's no longer on offer: still show it, so it can be unticked.
    const gone = (filters[field] ?? []).filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: v, color: null }));
    const all = [...options, ...gone];
    if (all.length === 0) return null;
    return (
      <div key={field}>
        <div className={sectionLabel}>{title}</div>
        {all.map((o) => (
          <label key={o.value} className="flex items-center gap-2.5 min-h-8 px-2 rounded-md text-[13px] font-normal cursor-pointer hover:bg-[hsl(var(--mdt-hover))]">
            <Checkbox checked={filters[field]?.includes(o.value) ?? false} onCheckedChange={() => toggle(field, o.value)} data-testid={`filter-${field}-${o.value}`} />
            {o.color && <span className="h-2 w-2 rounded-full flex-shrink-0" style={{ backgroundColor: o.color }} aria-hidden />}
            <span className="truncate">{o.label}</span>
          </label>
        ))}
      </div>
    );
  };
  const options = (list: TaskOption[]) => list.map((o) => ({ value: o.key, label: o.name || o.key, color: o.color }));
  const plain = (list: string[]) => list.map((v) => ({ value: v, label: v }));
  return (
    <ResponsivePanel
      open={open}
      onOpenChange={setOpen}
      title="Filter"
      align="start"
      width={264}
      testId="panel-task-filters"
      trigger={<ToolbarChip icon={Filter} on={count > 0} count={count || undefined} data-testid="button-filter-popover">Filter</ToolbarChip>}
    >
      {section("Status", "status", options(choices.statusOptions))}
      {section("Priority", "priority", options(choices.priorityOptions))}
      <div className={sectionLabel}>Due</div>
      <div className="flex flex-wrap gap-1.5 px-2 py-1">
        {DUE_PRESETS.map((p) => {
          const on = filters.dueDatePreset === p.id;
          return (
            <ToggleChip
              key={p.id}
              on={on}
              onToggle={(next) => onChange({ ...filters, dueDatePreset: next ? p.id : undefined, dueDateFrom: undefined, dueDateTo: undefined, dueDateToRelative: undefined })}
              testId={`filter-due-${p.id}`}
            >
              {p.label}
            </ToggleChip>
          );
        })}
      </div>
      {section("Assignee", "assignee", plain(choices.assignees))}
      {choices.projects && section("Project", "project", choices.projects.map((p) => ({ value: p.id, label: p.name })))}
      {section("Labels", "labels", plain(choices.labels))}
      {section("Tags", "tags", plain(choices.tags ?? []))}
      <div className="mt-1 border-t border-border px-2 py-2">
        <button
          type="button"
          disabled={count === 0 && !filters.dueDatePreset}
          onClick={() => onChange(withoutTaskFilters(filters))}
          className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
          data-testid="button-clear-filters"
        >
          Clear filters
        </button>
      </div>
    </ResponsivePanel>
  );
}

// ── Board display ───────────────────────────────────────────────────────────
export type CardWidth = "compact" | "comfortable" | "spacious";
export interface CardDisplaySettings {
  showPriority?: boolean;
  showStatus?: boolean;
  showAssignee?: boolean;
  showDueDate?: boolean;
  showLabels?: boolean;
  showProject?: boolean;
  [other: string]: boolean | undefined;
}

export function BoardDisplayButton<G extends string>({ groupBy, groupOptions, onGroupBy, settings, onSettings, width, onWidth, showProject }: {
  groupBy: G;
  groupOptions: { id: G; label: string }[];
  onGroupBy: (id: G) => void;
  settings: CardDisplaySettings;
  onSettings: (next: CardDisplaySettings) => void;
  width?: CardWidth;
  onWidth?: (w: CardWidth) => void;
  showProject?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const fields = [
    { key: "showAssignee", label: "Assignee" },
    { key: "showDueDate", label: "Due date" },
    { key: "showPriority", label: "Priority" },
    { key: "showStatus", label: "Status" },
    { key: "showLabels", label: "Labels" },
    ...(showProject ? [{ key: "showProject", label: "Project" }] : []),
  ];
  return (
    <ResponsivePanel
      open={open}
      onOpenChange={setOpen}
      title="Display"
      testId="panel-board-display"
      trigger={<ToolbarIconButton icon={SlidersHorizontal} label="Display" data-testid="button-display-popover" />}
    >
      <div className={sectionLabel}>Group by</div>
      <div className="px-2 py-1 flex flex-wrap gap-1.5">
        {groupOptions.map((o) => (
          <ToolbarChip key={o.id} on={o.id === groupBy} aria-pressed={o.id === groupBy} onClick={() => onGroupBy(o.id)} data-testid={`board-group-${o.id}`}>{o.label}</ToolbarChip>
        ))}
      </div>
      {width && onWidth && (
        <>
          <div className={sectionLabel}>Column width</div>
          <div className="px-2 py-1">
            <Segmented<CardWidth>
              label="Column width"
              value={width}
              onChange={onWidth}
              options={[{ id: "compact", label: "Narrow" }, { id: "comfortable", label: "Normal" }, { id: "spacious", label: "Wide" }]}
              testIdPrefix="card-width"
            />
          </div>
        </>
      )}
      <div className={sectionLabel}>On each card</div>
      {fields.map((f) => (
        <label key={f.key} className="flex items-center gap-2.5 h-8 px-2 rounded-md text-[13px] font-normal cursor-pointer hover:bg-[hsl(var(--mdt-hover))]">
          <Checkbox checked={settings[f.key] !== false} onCheckedChange={(c) => onSettings({ ...settings, [f.key]: !!c })} data-testid={`card-field-${f.key}`} />
          {f.label}
        </label>
      ))}
    </ResponsivePanel>
  );
}
