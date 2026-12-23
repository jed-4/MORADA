/**
 * One schedule item, in a 480px panel over the live schedule: viewing it,
 * editing it and adding a new one are the same panel.
 *
 * It isn't modal. The schedule stays visible and clickable at its left, and
 * clicking another row or bar swaps what's in it. While the schedule is locked
 * everything reads as text; Edit unlocks the schedule and the same fields
 * become inputs.
 *
 * The page (Schedule.tsx) holds the form and does the saving.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Copy, Minus, MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
import type { ScheduleItem } from "@shared/schema";
import { auDateTime } from "@shared/auDate";
import { SCHEDULE_INVOICES_KEY } from "@shared/scheduleVisibility";
import { templateDayNumber, type DayCalendar } from "@shared/scheduleTemplateDates";
import { DatePicker } from "@/components/DatePicker";
import { ContactSelect } from "@/components/ContactSelect";
import { buildChangeSummary, useAssigneeResolver, type ActivityFeedEntry } from "@/components/ScheduleActivityFeedPopover";
import { TemplateDayInput } from "@/components/schedule/TemplateDayInput";
import { ScheduleLinks, type PendingLink } from "@/components/schedule/ScheduleLinks";
import { TradeAvatar } from "@/components/schedule/scheduleBits";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { usePermission } from "@/hooks/use-permission";
import { clearedStatus, isBlankStatus, statusChange, scheduleDay, dayRange, scheduleStatusLook, type ScheduleStatusOption } from "@/lib/scheduleLook";
import { cn } from "@/lib/utils";

export interface ScheduleItemForm {
  name: string;
  description: string;
  notes: string;
  type: string;
  status: string;
  priority: string;
  startDate: string;
  endDate: string;
  assignedToId: string;
  parentItemId: string;
  progressPercent: number;
  useWorkingDaysOverride: boolean | null;
  color: string;
  clientVisible: boolean;
}

/** What's missing, said beside the field it's missing from. */
export type FormErrors = Partial<Record<"name" | "startDate" | "endDate" | "duration", string>>;

export interface ItemDependency { id: string; type?: string; lag?: number | ""; _name?: string }

const TYPES = [
  { id: "task", label: "Task" },
  { id: "milestone", label: "Milestone" },
  { id: "invoice", label: "Invoice" },
  { id: "inspection", label: "Inspection" },
  { id: "delivery", label: "Delivery" },
  { id: "meeting", label: "Meeting" },
];
/** A role without invoices isn't offered claims as a type. */
const useTypes = () => {
  const invoices = usePermission(SCHEDULE_INVOICES_KEY, "view");
  return invoices ? TYPES : TYPES.filter((t) => t.id !== "invoice");
};
const PRIORITIES = [
  { id: "low", label: "Low", dot: "#9B948C" },
  { id: "medium", label: "Medium", dot: "#D49A4A" },
  { id: "high", label: "High", dot: "#CC6B4E" },
  { id: "urgent", label: "Urgent", dot: "#AE3737" },
];
const labelOf = (list: { id: string; label: string }[], id: string) => list.find((x) => x.id === id)?.label ?? "Not set";

const line = "border-[#EFECE7] dark:border-border";
const control = "h-8 w-full text-[12.5px]";

export interface ScheduleItemDrawerProps {
  /** The saved item, or null while adding one. */
  item: ScheduleItem | null;
  projectId?: string;
  /** "30 Golfers", or the template's name. */
  projectName: string;
  /** "Construction", under the Add title. */
  scheduleName: string;
  scheduleId?: string;
  isTemplate: boolean;
  calendar: DayCalendar;
  items: ScheduleItem[];
  parentOptions: { id: string; name: string; depth: number }[];
  statusOptions: ScheduleStatusOption[];
  form: ScheduleItemForm;
  errors: FormErrors;
  onForm: (patch: Partial<ScheduleItemForm>) => void;
  duration: string;
  onDuration: (v: string) => void;
  /** Counts both ends. */
  countWorkingDays: (a: Date, b: Date) => number;
  addWorkingDays: (d: Date, days: number) => Date;
  dependencies: ItemDependency[];
  onAddDependency: (item: ScheduleItem) => void;
  onRemoveDependency: (id: string) => void;
  onLagChange: (id: string, lag: number | "") => void;
  onLagCommit: (id: string, lag: number) => void;
  pendingLinks: PendingLink[];
  onPendingLinks: (links: PendingLink[]) => void;
  locked: boolean;
  dirty: boolean;
  saving: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  onClose: () => void;
  onOpenItem: (item: ScheduleItem) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Sub-items, linked checklists and tasks, markers: shown on a saved item. */
  extras?: ReactNode;
}

export function ScheduleItemDrawer(p: ScheduleItemDrawerProps) {
  const isNew = !p.item;
  const readOnly = p.locked;
  const panel = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const key = p.item?.id ?? "new";

  // Open on the title when adding; keep the place when only viewing.
  useEffect(() => {
    if (!isNew) { panel.current?.focus({ preventScroll: true }); return; }
    const t = setTimeout(() => title.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [key, isNew]);

  // Esc closes the panel, unless something inside it (a menu, a date picker) took it.
  const close = useRef(p.onClose);
  close.current = p.onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"]')) return;
      close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const phase = p.items.find((i) => i.id === p.form.parentItemId);
  const isPhase = !!p.item && p.items.some((i) => i.parentItemId === p.item!.id);

  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="dialog"
      aria-label={isNew ? "Add schedule item" : p.item!.name}
      className="fixed inset-0 z-50 flex flex-col bg-card outline-none md:absolute md:left-auto md:right-0 md:z-40 md:w-[480px] md:max-w-full md:border-l md:border-[hsl(var(--sheet-border))] md:shadow-[-8px_0_28px_rgba(43,41,38,0.12)] animate-in slide-in-from-right-8 fade-in duration-200 motion-reduce:animate-none"
      data-testid="schedule-item-drawer"
    >
      {isNew ? (
        <div className={cn("flex items-start justify-between border-b px-[22px] pb-3.5 pt-4", line)}>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">Add Schedule Item</h2>
            <p className="truncate text-[11.5px] text-muted-foreground">{p.projectName} · {p.scheduleName}</p>
          </div>
          <IconButton label="Close" onClick={p.onClose} testId="button-close-item"><X className="h-4 w-4" /></IconButton>
        </div>
      ) : (
        <Header {...p} item={p.item!} phase={phase} isPhase={isPhase} readOnly={readOnly} />
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[22px] py-[18px] [scrollbar-width:thin]" data-testid="schedule-item-drawer-body">
        {isNew ? <AddBody {...p} titleRef={title} /> : <ViewBody {...p} item={p.item!} isPhase={isPhase} readOnly={readOnly} />}
      </div>

      {(isNew || (p.dirty && !readOnly)) && (
        <div className={cn("flex items-center justify-end gap-2 border-t bg-[#FAF8F5] px-[22px] py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:bg-muted/30", line)}>
          <button type="button" onClick={p.onCancel} className="h-8 rounded-md border border-[hsl(var(--sheet-border))] bg-card px-3.5 text-xs font-medium hover:bg-[hsl(var(--mdt-hover))]" data-testid="button-cancel-item">Cancel</button>
          <button type="button" onClick={p.onSave} disabled={p.saving} className="h-8 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60" data-testid="button-save-item">
            {p.saving ? "Saving..." : isNew ? "Add item" : "Save item"}
          </button>
        </div>
      )}
    </div>
  );
}

// ── header ──────────────────────────────────────────────────────────────────

function Header({ item, phase, isPhase, readOnly, ...p }: ScheduleItemDrawerProps & { item: ScheduleItem; phase?: ScheduleItem; isPhase: boolean; readOnly: boolean }) {
  const look = scheduleStatusLook(p.form.status, p.statusOptions);
  const setProgress = (n: number) => p.onForm({ progressPercent: Math.min(100, Math.max(0, n)) });
  return (
    <div className={cn("border-b pb-3.5 pl-[22px] pr-[18px] pt-4", line)}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">
          {p.projectName}
          {phase && <> · <button type="button" onClick={() => p.onOpenItem(phase)} className="text-[10.5px] font-semibold uppercase tracking-[0.5px] text-foreground/80 hover:underline" data-testid="button-open-phase">{phase.name}</button></>}
        </p>
        {readOnly && (
          <button type="button" onClick={p.onEdit} className="inline-flex h-6 items-center gap-1 rounded-md border border-[hsl(var(--sheet-border))] bg-[hsl(var(--mdt-group))] px-2 text-[11.5px] font-medium hover:bg-[hsl(var(--mdt-hover))]" data-testid="button-edit-item">
            <Pencil className="h-3 w-3" />Edit
          </button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="More" className={iconButton} data-testid="button-item-menu"><MoreHorizontal className="h-4 w-4" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={p.onDuplicate} disabled={readOnly} data-testid="menu-duplicate-item"><Copy className="mr-2 h-3.5 w-3.5" />Duplicate</DropdownMenuItem>
            <DropdownMenuItem onClick={p.onDelete} disabled={readOnly} className="text-destructive" data-testid="menu-delete-item"><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton label="Close" onClick={p.onClose} testId="button-close-item"><X className="h-4 w-4" /></IconButton>
      </div>
      {readOnly ? (
        <h2 className="mt-1 break-words text-lg font-semibold leading-snug" data-testid="text-item-title">{item.name}</h2>
      ) : (
        <input
          value={p.form.name}
          onChange={(e) => p.onForm({ name: e.target.value })}
          aria-label="Title"
          className="-mx-1.5 mt-1 w-[calc(100%+12px)] rounded-md border border-transparent bg-transparent px-1.5 text-lg font-semibold leading-snug outline-none hover:border-[hsl(var(--sheet-border))] focus:border-primary"
          data-testid="input-item-name"
        />
      )}
      {!readOnly && <Problem>{p.errors.name}</Problem>}
      {!isPhase && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild disabled={readOnly}>
              <button
                type="button"
                className="inline-flex h-[22px] items-center rounded-[5px] px-2 text-[10.5px] font-semibold uppercase tracking-[0.3px] disabled:cursor-default"
                style={look.label ? { backgroundColor: look.chipBg, color: look.chipInk } : undefined}
                data-testid="select-item-status"
              >
                {look.label ?? <span className="font-medium normal-case tracking-normal text-muted-foreground">No status</span>}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-[150px]">
              {choices(p.statusOptions).map((o) => (
                <DropdownMenuItem key={o.key} onClick={() => p.onForm(statusChange(p.form, o.key, p.statusOptions))} data-testid={`option-status-${o.key}`}>
                  <StatusChip status={o.key} options={p.statusOptions} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="inline-flex h-[22px] items-center gap-1.5 rounded-md border border-[hsl(var(--sheet-border))] bg-[#FAF8F5] px-2 text-[11px] text-muted-foreground dark:bg-muted/30" data-testid="item-done">
            Done
            {!readOnly && <button type="button" aria-label="Less done" onClick={() => setProgress(p.form.progressPercent - 10)} className="flex h-4 w-4 items-center justify-center text-foreground"><Minus className="h-3 w-3" /></button>}
            <span className="min-w-[30px] text-center font-semibold tabular-nums text-[#2F6F4E] dark:text-[#8FD0AE]">{p.form.progressPercent}%</span>
            {!readOnly && <button type="button" aria-label="More done" onClick={() => setProgress(p.form.progressPercent + 10)} className="flex h-4 w-4 items-center justify-center text-foreground"><Plus className="h-3 w-3" /></button>}
          </div>
        </div>
      )}
    </div>
  );
}

// ── dates ───────────────────────────────────────────────────────────────────

const iso = (d: Date) => d.toISOString().split("T")[0];

/** Start, end and working days, each keeping the other two honest. */
function useDates(p: ScheduleItemDrawerProps) {
  const { form, onForm, onDuration, duration, countWorkingDays: count, addWorkingDays: add } = p;
  const typed = parseInt(duration, 10);
  return {
    setStart: (start: string) => {
      if (!start) return;
      // Moving an item keeps how long it runs, so what follows it moves too.
      const length = form.startDate && form.endDate ? Math.max(1, count(new Date(form.startDate), new Date(form.endDate))) : typed > 0 ? typed : 1;
      onForm({ startDate: start, endDate: iso(add(new Date(start), length - 1)) });
      onDuration(String(length));
    },
    setEnd: (end: string) => {
      if (!end) return;
      if (!form.startDate) {
        const length = typed > 0 ? typed : 1;
        onForm({ endDate: end, startDate: iso(add(new Date(end), -(length - 1))) });
        onDuration(String(length));
        return;
      }
      const length = count(new Date(form.startDate), new Date(end));
      onForm({ endDate: length < 1 ? form.startDate : end });
      onDuration(String(Math.max(1, length)));
    },
    commitDuration: () => {
      const length = typed > 0 ? typed : 1;
      onDuration(String(length));
      if (form.startDate) onForm({ endDate: iso(add(new Date(form.startDate), length - 1)) });
    },
  };
}

const wrong = "border-destructive ring-1 ring-destructive/30";
const Problem = ({ children }: { children?: string }) => (children ? <p role="alert" className="mt-1 text-[11px] font-normal text-destructive" data-testid="field-error">{children}</p> : null);

function DateInput({ p, value, onChange, testId, min, error }: { p: ScheduleItemDrawerProps; value: string; onChange: (v: string) => void; testId: string; min?: string; error?: string }) {
  return <><DateBox {...{ p, value, onChange, testId, min, error }} /><Problem>{error}</Problem></>;
}
function DateBox({ p, value, onChange, testId, min, error }: Parameters<typeof DateInput>[0]) {
  return p.isTemplate
    ? <TemplateDayInput value={value} onChange={(e) => onChange(e.target.value)} calendar={p.calendar} data-testid={testId} />
    : <DatePicker value={value} onChange={onChange} min={min} triggerClassName={cn(control, error && wrong)} data-testid={testId} />;
}

const days = (n: string | number) => `${n || "–"} working day${String(n) === "1" ? "" : "s"}`;

// ── viewing and editing ─────────────────────────────────────────────────────

function ViewBody({ item, isPhase, readOnly, ...rest }: ScheduleItemDrawerProps & { item: ScheduleItem; isPhase: boolean; readOnly: boolean }) {
  const p = { ...rest, item } as ScheduleItemDrawerProps;
  const { form, onForm } = p;
  const dates = useDates(p);
  const types = useTypes();
  const priority = PRIORITIES.find((x) => x.id === form.priority);
  const dayLabel = (v: string) => {
    if (!v) return "Not set";
    return p.isTemplate ? `Day ${templateDayNumber(v, p.calendar)}` : dayRange(scheduleDay(v), scheduleDay(v));
  };
  return (
    <div className="space-y-[18px]">
      <Section title="Schedule properties">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Field label={p.isTemplate ? "Start Day" : "Start Date"}>
            {readOnly ? dayLabel(form.startDate) : <DateInput p={p} value={form.startDate} onChange={dates.setStart} testId="input-item-start-date" error={p.errors.startDate} />}
          </Field>
          <Field label={p.isTemplate ? "End Day" : "End Date"}>
            {readOnly ? dayLabel(form.endDate) : <DateInput p={p} value={form.endDate} onChange={dates.setEnd} min={form.startDate} testId="input-item-end-date" error={p.errors.endDate} />}
          </Field>
          <Field label="Duration">
            {readOnly ? days(p.duration) : (
              <div className="flex items-center gap-2">
                <input
                  type="number" min={1} value={p.duration} aria-label="Working days"
                  onChange={(e) => p.onDuration(e.target.value)} onBlur={dates.commitDuration}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  className="h-8 w-16 rounded-md border border-input bg-background px-2 text-[12.5px] outline-none focus:border-primary"
                  data-testid="input-item-duration"
                />
                <span className="text-xs text-muted-foreground">working day{p.duration === "1" ? "" : "s"}</span>
              </div>
            )}
          </Field>
          <Field label="Type">
            {readOnly ? labelOf(TYPES, form.type) : <Pick value={form.type} options={types} onChange={(type) => onForm({ type })} testId="select-item-type" />}
          </Field>
          {!isPhase && (
            <Field label="Assignee / Trade">
              {readOnly ? (
                item.assignedToName
                  ? <span className="flex min-w-0 items-center gap-1.5"><TradeAvatar name={item.assignedToName} /><span className="truncate">{item.assignedToName}</span></span>
                  : <Quiet>None</Quiet>
              ) : (
                <ContactSelect value={form.assignedToId} onValueChange={(v) => onForm({ assignedToId: v || "" })} placeholder={!item.assignedToId && item.assignedToName ? item.assignedToName : "None"} allowBusiness triggerClassName={control} data-testid="select-item-assignee" />
              )}
            </Field>
          )}
          <Field label="Priority">
            {readOnly
              ? priority ? <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: priority.dot }} />{priority.label}</span> : <Quiet>Not set</Quiet>
              : <Pick value={form.priority} options={PRIORITIES} onChange={(v) => onForm({ priority: v })} testId="select-item-priority" />}
          </Field>
          {!readOnly && <PhaseField p={p} />}
        </div>
        {!p.isTemplate && (
          <div className={cn("mt-3 flex items-center gap-2 rounded-[7px] border bg-[#FAF8F5] px-3 py-2 dark:bg-muted/30", line)}>
            <span className="text-xs font-medium">Client Portal</span>
            <span className="flex-1 text-[11.5px] text-muted-foreground">{form.clientVisible ? "Visible to client" : "Hidden from client"}</span>
            <Switch checked={form.clientVisible} onCheckedChange={(v) => onForm({ clientVisible: v })} disabled={readOnly} aria-label="Visible on Client Portal" className="disabled:opacity-100" data-testid="switch-client-visible" />
          </div>
        )}
      </Section>

      <Section title="Dependencies" action={!readOnly && <AddDependency p={p} label="Add dependency" />}>
        <Dependencies p={p} readOnly={readOnly} item={item} />
      </Section>

      {!p.isTemplate && p.projectId && (
        <Section title="Linked records">
          <ScheduleLinks projectId={p.projectId} itemId={item.id} canEdit={!readOnly} pending={[]} onPending={() => {}} />
        </Section>
      )}

      <Section title="Site notes">
        {readOnly ? (
          form.notes
            ? <p className={cn("whitespace-pre-wrap break-words rounded-[7px] border bg-[#FAF8F5] px-3 py-2.5 text-xs leading-[18px] dark:bg-muted/30", line)}>{form.notes}</p>
            : <Quiet>No notes yet</Quiet>
        ) : (
          <Notes value={form.notes} onChange={(notes) => onForm({ notes })} />
        )}
      </Section>

      {(form.description || !readOnly) && (
        <Section title="Description">
          {readOnly
            ? <p className="whitespace-pre-wrap break-words text-xs leading-[18px]">{form.description}</p>
            : <Notes value={form.description} onChange={(description) => onForm({ description })} placeholder="More about this item" testId="input-item-description" />}
        </Section>
      )}

      {p.extras}

      {p.scheduleId && <Activity scheduleId={p.scheduleId} itemId={item.id} />}
    </div>
  );
}

function PhaseField({ p }: { p: ScheduleItemDrawerProps }) {
  return (
    <Field label="Phase">
      <Select value={p.form.parentItemId || "none"} onValueChange={(v) => p.onForm({ parentItemId: v === "none" ? "" : v })}>
        <SelectTrigger className={control} data-testid="select-parent-item"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No phase</SelectItem>
          {p.parentOptions.map((o) => <SelectItem key={o.id} value={o.id}><span style={{ paddingLeft: o.depth * 12 }}>{o.name}</span></SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
  );
}

// ── adding ──────────────────────────────────────────────────────────────────

const addLabel = "mb-1.5 block text-[11.5px] font-medium text-muted-foreground";

function AddBody({ titleRef, ...p }: ScheduleItemDrawerProps & { titleRef: React.RefObject<HTMLInputElement> }) {
  const { form, onForm } = p;
  const dates = useDates(p);
  const types = useTypes();
  const more = types.slice(3);
  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="item-name" className={addLabel}>Item title</label>
        <input
          id="item-name" ref={titleRef} value={form.name} onChange={(e) => onForm({ name: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Enter" && form.name.trim()) p.onSave(); }}
          placeholder="e.g. Install kitchen joinery"
          aria-invalid={!!p.errors.name}
          className={cn("h-9 w-full rounded-md border border-input bg-background px-3 text-base outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 md:text-[13px]", p.errors.name && wrong)}
          data-testid="input-item-name"
        />
        <Problem>{p.errors.name}</Problem>
      </div>

      <div>
        <div className={addLabel}>Item type</div>
        <div className="flex gap-1.5">
          <div role="group" aria-label="Item type" className="grid h-8 flex-1 grid-cols-3 rounded-md bg-[hsl(var(--mdt-group))] p-0.5">
            {types.slice(0, 3).map((t) => (
              <button key={t.id} type="button" aria-pressed={form.type === t.id} onClick={() => onForm({ type: t.id })} className={cn("rounded text-xs", form.type === t.id ? "border border-[hsl(var(--sheet-border))] bg-card font-semibold" : "text-muted-foreground hover:text-foreground")} data-testid={`button-type-${t.id}`}>{t.label}</button>
            ))}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn("h-8 rounded-md border border-[hsl(var(--sheet-border))] px-2.5 text-xs", more.some((t) => t.id === form.type) ? "font-semibold" : "text-muted-foreground")} data-testid="button-type-more">
                {more.find((t) => t.id === form.type)?.label ?? "Other"}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{more.map((t) => <DropdownMenuItem key={t.id} onClick={() => onForm({ type: t.id })}>{t.label}</DropdownMenuItem>)}</DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <PhaseField p={p} />
        <Field label="Trade / Assignee">
          <ContactSelect value={form.assignedToId} onValueChange={(v) => onForm({ assignedToId: v || "" })} placeholder="None" allowBusiness triggerClassName={control} data-testid="select-item-assignee" />
        </Field>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11.5px] font-medium text-muted-foreground">{p.isTemplate ? "Schedule days" : "Schedule dates"}</span>
          {/* The pill is the duration, and typing in it sets the end date. */}
          <label className="inline-flex h-[18px] items-center gap-1 rounded bg-[#F5F2F8] px-1.5 text-[10.5px] font-medium text-[#5E4479] dark:bg-primary/25 dark:text-[#D5CAE0]">
            <input
              type="number" min={1} value={p.duration} aria-label="Working days" onChange={(e) => p.onDuration(e.target.value)} onBlur={dates.commitDuration}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
              className="w-7 bg-transparent text-right outline-none [appearance:textfield] focus:underline [&::-webkit-inner-spin-button]:appearance-none"
              data-testid="input-item-duration"
            />
            working day{p.duration === "1" ? "" : "s"}
          </label>
        </div>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1"><DateInput p={p} value={form.startDate} onChange={dates.setStart} testId="input-item-start-date" error={p.errors.startDate} /></div>
          <ArrowRight className="mt-[9px] h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1"><DateInput p={p} value={form.endDate} onChange={dates.setEnd} min={form.startDate} testId="input-item-end-date" error={p.errors.endDate} /></div>
        </div>
        <Problem>{p.errors.duration}</Problem>
      </div>

      <div>
        <div className={addLabel}>Trade status</div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Trade status">
          {choices(p.statusOptions).map((o) => {
            const look = scheduleStatusLook(o.key, p.statusOptions);
            const blank = isBlankStatus(o.key, p.statusOptions);
            const on = blank ? isBlankStatus(form.status, p.statusOptions) : form.status === o.key;
            return (
              <button
                key={o.key} type="button" aria-pressed={on}
                onClick={() => onForm(statusChange(form, o.key, p.statusOptions))}
                className={cn("h-[26px] rounded-[5px] border px-2.5 text-[11.5px]", on ? "font-semibold" : "border-[hsl(var(--sheet-border))] bg-[#FAF8F5] text-muted-foreground hover:text-foreground dark:bg-muted/30")}
                style={on ? { backgroundColor: look.chipBg, color: look.chipInk, borderColor: look.bar } : undefined}
                data-testid={`button-status-${o.key}`}
              >
                {blank ? "No status" : o.name ?? o.key}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className={addLabel}>Predecessors</div>
        <Dependencies p={p} readOnly={false} item={null} />
        <div className={p.dependencies.length ? "mt-2" : ""}><AddDependency p={p} label="Add predecessor" boxed /></div>
      </div>

      {!p.isTemplate && p.projectId && (
        <div>
          <div className={addLabel}>Link to project records</div>
          <ScheduleLinks projectId={p.projectId} itemId={null} canEdit pending={p.pendingLinks} onPending={p.onPendingLinks} />
        </div>
      )}

      <div>
        <div className={addLabel}>Site notes</div>
        <Notes value={form.notes} onChange={(notes) => onForm({ notes })} />
      </div>

      {!p.isTemplate && (
        <div className={cn("flex items-center gap-3 rounded-[7px] border bg-[#FAF8F5] px-3 py-2.5 dark:bg-muted/30", line)}>
          <div className="flex-1">
            <p className="text-xs font-medium">Visible on Client Portal</p>
            <p className="text-[11px] text-muted-foreground">Show dates and status on the homeowner timeline</p>
          </div>
          <Switch checked={form.clientVisible} onCheckedChange={(v) => onForm({ clientVisible: v })} aria-label="Visible on Client Portal" data-testid="switch-client-visible" />
        </div>
      )}
    </div>
  );
}

// ── dependencies ────────────────────────────────────────────────────────────

function AddDependency({ p, label, boxed }: { p: ScheduleItemDrawerProps; label: string; boxed?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const taken = new Set([p.item?.id, ...p.dependencies.map((d) => d.id)]);
  const found = p.items.filter((i) => !taken.has(i.id) && i.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); setQ(""); }}>
      <PopoverTrigger asChild>
        <button type="button" className={cn("inline-flex items-center gap-1 text-[11.5px] font-medium text-[#5E4479] dark:text-[#D5CAE0]", boxed ? "h-[26px] rounded-[5px] border border-[#E2D9EB] px-2.5 hover:bg-[#F5F2F8] dark:border-primary/40 dark:hover:bg-primary/20" : "hover:underline")} data-testid="button-add-dependency">
          <Plus className="h-3 w-3" />{label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] max-w-[calc(100vw-24px)] p-1">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="This item waits for..." aria-label="Search items" className="h-8 w-full border-b border-border bg-transparent px-2 text-base outline-none md:text-xs" data-testid="input-search-dependency" />
        <div className="max-h-60 overflow-y-auto pt-1">
          {found.map((i) => (
            <button key={i.id} type="button" onClick={() => { setOpen(false); p.onAddDependency(i); }} className="block min-h-[30px] w-full truncate rounded px-2 text-left text-xs hover:bg-[hsl(var(--mdt-hover))]" data-testid={`option-add-dependency-${i.id}`}>{i.name}</button>
          ))}
          {!found.length && <p className="px-2 py-2 text-xs text-muted-foreground">No items found</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const lagText = (d: { type?: string; lag?: number | "" } | undefined) => {
  const lag = Number(d?.lag) || 0;
  return `${d?.type || "FS"} ${lag < 0 ? "−" : "+"}${Math.abs(lag)}d`;
};

function Dependencies({ p, readOnly, item }: { p: ScheduleItemDrawerProps; readOnly: boolean; item: ScheduleItem | null }) {
  const after = item ? p.items.filter((i) => i.id !== item.id && ((i.dependencies as ItemDependency[]) ?? []).some((d) => d.id === item.id)) : [];
  if (!p.dependencies.length && !after.length) return item ? <Quiet>Doesn't wait for anything</Quiet> : null;
  const row = "flex min-h-[30px] items-center gap-2 rounded-md border border-[hsl(var(--sheet-border))] bg-[#FAF8F5] px-2.5 text-xs dark:bg-muted/30";
  const pill = "flex-shrink-0 rounded bg-[#EDE8DF] px-1.5 py-0.5 text-[10px] font-medium text-[#6B6561] dark:bg-muted dark:text-muted-foreground";
  return (
    <div className="space-y-1.5">
      {p.dependencies.map((d) => {
        const before = p.items.find((i) => i.id === d.id);
        const name = before?.name ?? d._name;
        if (!name) return null;
        return (
          <div key={d.id} className={row} data-testid={`dependency-${d.id}`}>
            <span className="text-[10.5px] text-muted-foreground">Predecessor</span>
            <button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:underline" disabled={!before || !item} onClick={() => before && p.onOpenItem(before)}>{name}</button>
            {readOnly ? <span className={pill}>{lagText(d)}</span> : (
              <>
                <label className={cn(pill, "inline-flex items-center gap-1")} title="Days to wait after it finishes">
                  {d.type || "FS"} +
                  <input
                    type="number" value={d.lag ?? 0} aria-label={`Days after ${name}`}
                    onChange={(e) => p.onLagChange(d.id, e.target.value === "" ? "" : parseInt(e.target.value, 10) || 0)}
                    onBlur={(e) => p.onLagCommit(d.id, parseInt(e.target.value, 10) || 0)}
                    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                    className="w-6 bg-transparent text-center outline-none [appearance:textfield] focus:underline [&::-webkit-inner-spin-button]:appearance-none"
                    data-testid={`input-lag-${d.id}`}
                  />d
                </label>
                <button type="button" aria-label={`Remove ${name}`} onClick={() => p.onRemoveDependency(d.id)} className="text-muted-foreground hover:text-destructive" data-testid={`button-remove-dependency-${d.id}`}><X className="h-3 w-3" /></button>
              </>
            )}
          </div>
        );
      })}
      {after.map((i) => (
        <div key={i.id} className={row} data-testid={`successor-${i.id}`}>
          <span className="text-[10.5px] text-muted-foreground">Successor</span>
          <button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => p.onOpenItem(i)}>{i.name}</button>
          <span className={pill}>{lagText(((i.dependencies as ItemDependency[]) ?? []).find((d) => d.id === item!.id))}</span>
        </div>
      ))}
    </div>
  );
}

// ── activity ────────────────────────────────────────────────────────────────

function Activity({ scheduleId, itemId }: { scheduleId: string; itemId: string }) {
  const [all, setAll] = useState(false);
  const limit = all ? 50 : 5;
  const { data, isLoading, isError } = useQuery<{ entries: ActivityFeedEntry[]; hasMore: boolean }>({
    queryKey: ["/api/schedules", scheduleId, "activity-feed", { itemId, limit }],
    queryFn: async () => {
      const r = await fetch(`/api/schedules/${scheduleId}/activity-feed?itemId=${itemId}&limit=${limit}&offset=0&filter=all`, { credentials: "include" });
      if (!r.ok) throw new Error("Couldn't load the activity");
      return r.json();
    },
  });
  const nameOf = useAssigneeResolver(true);
  return (
    <Section title="Activity">
      {isLoading ? <div className="h-8 animate-pulse rounded bg-[hsl(var(--mdt-group))] motion-reduce:animate-none" />
        : isError ? <Quiet>Activity didn't load</Quiet>
        : !data?.entries.length ? <Quiet>Nothing yet</Quiet>
        : (
          <ul className="space-y-2.5" data-testid="item-activity">
            {data.entries.map((e) => (
              <li key={e.id} className="flex gap-2">
                <TradeAvatar name={e.userName ?? "System"} size={20} />
                <div className="min-w-0">
                  <p className="break-words text-[11.5px] leading-4">{e.userName ? `${e.userName} · ` : ""}{e.source === "change" ? buildChangeSummary(e, nameOf).headline : e.content}</p>
                  <p className="text-[10.5px] text-muted-foreground">{auDateTime(e.createdAt)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      {data?.hasMore && !all && <button type="button" onClick={() => setAll(true)} className="mt-2 text-[11.5px] font-medium text-primary hover:underline">Show more</button>}
    </Section>
  );
}

// ── small pieces ────────────────────────────────────────────────────────────

const iconButton = "inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-[hsl(var(--mdt-hover))] hover:text-foreground";

function IconButton({ label, onClick, testId, children }: { label: string; onClick: () => void; testId: string; children: ReactNode }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className={iconButton} data-testid={testId}>{children}</button>;
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={cn("border-b pb-[18px] last:border-b-0 last:pb-0", line)}>
      <div className="mb-2.5 flex min-h-[16px] items-center justify-between">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.6px] text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[11px] text-muted-foreground">{label}</div>
      <div className="min-w-0 text-[12.5px] font-medium">{children}</div>
    </div>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="text-xs font-normal text-muted-foreground">{children}</p>;

function Pick({ value, options, onChange, testId }: { value: string; options: { id: string; label: string }[]; onChange: (v: string) => void; testId: string }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger className={control} data-testid={testId}><SelectValue placeholder="Not set" /></SelectTrigger>
      <SelectContent>{options.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function Notes({ value, onChange, placeholder = "Anything the crew needs to know on site", testId = "input-item-notes" }: { value: string; onChange: (v: string) => void; placeholder?: string; testId?: string }) {
  return (
    <textarea
      value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={3} aria-label={placeholder}
      className="w-full resize-y rounded-[7px] border border-input bg-background px-3 py-2.5 text-base leading-[18px] outline-none placeholder:text-muted-foreground/70 focus:border-primary md:text-xs"
      data-testid={testId}
    />
  );
}

/** The statuses that say something, then one way to say nothing. */
const choices = (options: ScheduleStatusOption[]): ScheduleStatusOption[] =>
  [...options.filter((o) => !isBlankStatus(o.key, options)), { key: clearedStatus(options), name: null }];

function StatusChip({ status, options }: { status: string; options: ScheduleStatusOption[] }) {
  const look = scheduleStatusLook(status, options);
  if (!look.label) return <span className="px-[7px] text-xs text-muted-foreground">— No status</span>;
  return <span className="rounded px-[7px] py-0.5 text-[10px] font-semibold uppercase tracking-[0.3px]" style={{ backgroundColor: look.chipBg, color: look.chipInk }}>{look.label}</span>;
}
