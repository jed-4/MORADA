/**
 * A task template, edited in the same window as a task.
 *
 * It looks like TaskEditModal on purpose (same header, two columns, the same
 * properties sidebar) with a sage banner across the top saying it's a
 * template, the way Notion marks a template page. Templates live in their own
 * table (task_templates), not with tasks, so this is its own component with
 * its own save path rather than a mode of TaskEditModal: that one's autosave
 * is wired to /api/tasks and a stray branch there would write a template's
 * fields onto a real task.
 *
 * One switch decides what a template is. Repeat off: a task template, added to
 * a job by hand ("Use template", New task ▾) or by a workflow. Repeat on: an
 * operational task, which makes its own to-dos and shows in Operations and the
 * Default Diary.
 *
 * An existing template saves as you go, like a task: changes are batched for
 * a moment and sent as one PATCH (a repeating template re-syncs its to-dos on
 * every PATCH, so one per keystroke would be a lot of work for the server).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  BookOpen, Calendar, ChevronDown, ChevronRight, CircleDot, Clock, FolderOpen, GripVertical, LayoutTemplate,
  MoreHorizontal, Plus, Repeat, Settings2, Tag, Trash2, User, Users, X, Check, Briefcase,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { TimeSelect } from "@/components/ui/time-select";
import { RichTextEditor } from "@/components/RichTextEditor";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { usePermission } from "@/hooks/use-permission";
import { useTaskStatusOptions } from "@/hooks/useTaskStatusOptions";
import { companyTaskStatus } from "@shared/taskStatus";
import { useTaskTemplateCategoryOptions } from "@/hooks/useTaskTemplateCategoryOptions";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { Doc, Project, TaskTemplate, TaskTemplateStatus, UserRole } from "@shared/schema";

const TEMPLATES_KEY = ["/api/systems/task-templates"];

type ChecklistItem = { id: string; text: string; completed: boolean };
type ScheduleSlot = { dayOfWeek: number; startTime: string; duration: number };

/** The template fields this window edits. Names match the task_templates columns. */
export type TemplateDraft = {
  title: string;
  goal: string;
  description: string;
  scope: "business" | "project";
  projectId: string | null;
  assigneeType: "role" | "user";
  defaultRoleId: string | null;
  assigneeUserIds: string[];
  defaultTaskStatus: string;
  category: string;
  statusId: string | null;
  estimatedDuration: number | null;
  dueOffsetDays: number | null;
  sopDocId: string | null;
  checklist: Array<{ text: string; completed: boolean }>;
  externalLinks: string[];
  isRecurringTemplate: boolean;
  isActive: boolean;
  frequency: "once" | "daily" | "weekly" | "monthly";
  dueDayOfWeek: number[];
  dueDayOfMonth: number;
  dueTime: string;
  includeSaturday: boolean;
  includeSunday: boolean;
  recurringDays: number[];
  recurringSchedule: ScheduleSlot[];
  /** "schedule": on its days. "after_done": a set gap after the last one is finished. */
  repeatMode: "schedule" | "after_done";
  /** Gap count for after_done, in days/weeks/months by frequency. */
  frequencyInterval: number;
  /** A repeat nobody finished: move it to today, or drop it for a fresh one. */
  ifMissed: "carry" | "skip";
};

// Mon first, as people read a week.
const WEEK = [
  { value: 1, short: "M", label: "Mon" },
  { value: 2, short: "T", label: "Tue" },
  { value: 3, short: "W", label: "Wed" },
  { value: 4, short: "T", label: "Thu" },
  { value: 5, short: "F", label: "Fri" },
  { value: 6, short: "S", label: "Sat" },
  { value: 0, short: "S", label: "Sun" },
];

const asArray = <T,>(v: unknown): T[] => {
  if (Array.isArray(v)) return v as T[];
  if (typeof v === "string") {
    try { const parsed = JSON.parse(v); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  }
  return [];
};

export function draftFromTemplate(t: TaskTemplate): TemplateDraft {
  const named = (t as any).assigneeUserIds?.length ? (t as any).assigneeUserIds : (t.assigneeUserId ? [t.assigneeUserId] : []);
  const freq = (t.frequency as TemplateDraft["frequency"]) || "once";
  return {
    title: t.title || "",
    goal: t.goal || "",
    // Goal is gone from the window; an older template's goal shows as its
    // description when it has none (tasks made from it already fall back to it).
    description: t.description || t.goal || "",
    scope: (t.scope as "business" | "project") || "business",
    projectId: t.projectId || null,
    assigneeType: (t.assigneeType as "role" | "user") || "role",
    defaultRoleId: t.defaultRoleId || null,
    assigneeUserIds: named,
    defaultTaskStatus: t.defaultTaskStatus || "todo",
    category: t.category || "",
    statusId: (t as any).statusId || null,
    estimatedDuration: t.estimatedDuration ?? null,
    dueOffsetDays: t.dueOffsetDays && t.dueOffsetDays > 0 ? t.dueOffsetDays : null,
    sopDocId: t.sopDocId || null,
    checklist: asArray(t.checklist),
    externalLinks: asArray<string>(t.externalLinks),
    isRecurringTemplate: !!t.isRecurringTemplate,
    isActive: t.isActive !== false,
    // A repeating template saved with "once" never generated; show it as weekly
    // so what's on screen is what the generator would do once it's saved.
    frequency: t.isRecurringTemplate && freq === "once" ? "weekly" : freq,
    dueDayOfWeek: asArray<number>(t.dueDayOfWeek),
    dueDayOfMonth: t.dueDayOfMonth || 1,
    dueTime: t.dueTime || "",
    includeSaturday: !!t.includeSaturday,
    includeSunday: !!t.includeSunday,
    recurringDays: asArray<number>(t.recurringDays),
    recurringSchedule: asArray<ScheduleSlot>(t.recurringSchedule),
    repeatMode: (t as any).repeatMode === "after_done" ? "after_done" : "schedule",
    frequencyInterval: Math.max(1, Number(t.frequencyInterval) || 1),
    ifMissed: (t as any).ifMissed === "skip" ? "skip" : "carry",
  };
}

/**
 * The rich-text editor re-writes a description as it loads: plain text gets
 * wrapped in <p> (line breaks become spaces), list items get an inner <p>, an
 * empty paragraph is added at the end. None of that is an edit, so compare
 * descriptions in that tidied form.
 */
function tidyRichText(s: string | null | undefined): string {
  let h = (s ?? "").trim();
  if (h && !h.startsWith("<")) h = `<p>${h}</p>`;
  return h
    .replace(/\s+/g, " ")
    .replace(/>\s+</g, "><")
    .replace(/<li><p>(.*?)<\/p><\/li>/g, "<li>$1</li>")
    .replace(/(<p>(<br\s*\/?>)?<\/p>)+$/g, "")
    .trim();
}
export const sameRichText = (a: string | null | undefined, b: string | null | undefined) => tidyRichText(a) === tidyRichText(b);

function blankDraft(repeat: boolean, statusId: string | null, projectId: string | null, useIn?: "business" | "project"): TemplateDraft {
  return {
    title: "",
    goal: "",
    description: "",
    scope: projectId ? "project" : useIn ?? (repeat ? "business" : "project"),
    projectId,
    assigneeType: "role",
    defaultRoleId: null,
    assigneeUserIds: [],
    defaultTaskStatus: "todo",
    category: "",
    statusId,
    estimatedDuration: repeat ? 30 : null,
    dueOffsetDays: null,
    sopDocId: null,
    checklist: [],
    externalLinks: [],
    isRecurringTemplate: repeat,
    isActive: true,
    frequency: repeat ? "weekly" : "once",
    dueDayOfWeek: repeat ? [1] : [],
    dueDayOfMonth: 1,
    dueTime: repeat ? "07:00" : "",
    includeSaturday: false,
    includeSunday: false,
    recurringDays: repeat ? [1] : [],
    recurringSchedule: [],
    repeatMode: "schedule",
    frequencyInterval: 1,
    ifMissed: "carry",
  };
}

/**
 * The columns the generator actually reads, worked out from what the window
 * shows. recurringDays is what decides which days get a to-do; dueDayOfWeek is
 * only the editor's copy, so the two are always written together.
 */
function scheduleColumns(d: TemplateDraft, perDayTimes: Record<number, string> | null): Partial<TemplateDraft> {
  if (!d.isRecurringTemplate) return {};
  // Not tied to days of the week: the daily job decides from the last finish.
  if (d.repeatMode === "after_done") return { recurringDays: [], recurringSchedule: [] };
  if (d.frequency === "daily") {
    return {
      recurringDays: [1, 2, 3, 4, 5, ...(d.includeSaturday ? [6] : []), ...(d.includeSunday ? [0] : [])],
      recurringSchedule: [],
    };
  }
  if (d.frequency === "weekly") {
    return {
      recurringDays: d.dueDayOfWeek,
      // Only when the days run at different times; otherwise dueTime covers them all.
      recurringSchedule: perDayTimes
        ? d.dueDayOfWeek
            .map((day) => ({ dayOfWeek: day, startTime: perDayTimes[day] || d.dueTime, duration: d.estimatedDuration || 60 }))
            .filter((s) => /^\d{2}:\d{2}$/.test(s.startTime))
        : [],
    };
  }
  return { recurringDays: [], recurringSchedule: [] };
}

/** "Every week on Mon, Wed at 7:00am" — what the switch has set up, in words. */
export function repeatSummary(d: Pick<TemplateDraft, "isRecurringTemplate" | "frequency" | "dueDayOfWeek" | "dueDayOfMonth" | "dueTime" | "includeSaturday" | "includeSunday"> & Partial<Pick<TemplateDraft, "repeatMode" | "frequencyInterval">>): string {
  if (!d.isRecurringTemplate) return "Doesn't repeat";
  const at = d.dueTime ? ` at ${formatTime(d.dueTime)}` : "";
  if (d.repeatMode === "after_done") {
    const n = Math.max(1, d.frequencyInterval || 1);
    const unit = d.frequency === "weekly" ? "week" : d.frequency === "monthly" ? "month" : "day";
    return `${n} ${unit}${n === 1 ? "" : "s"} after the last is done`;
  }
  if (d.frequency === "daily") {
    const days = d.includeSaturday && d.includeSunday ? "Every day" : d.includeSaturday ? "Mon to Sat" : d.includeSunday ? "Weekdays and Sun" : "Every weekday";
    return `${days}${at}`;
  }
  if (d.frequency === "monthly") return `Monthly on the ${ordinal(d.dueDayOfMonth)}${at}`;
  const days = WEEK.filter((w) => d.dueDayOfWeek.includes(w.value)).map((w) => w.label);
  return days.length ? `Weekly on ${days.join(", ")}${at}` : "Weekly — pick a day";
}

function formatTime(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  if (isNaN(h)) return hhmm;
  const suffix = h >= 12 ? "pm" : "am";
  const hour = h % 12 || 12;
  return m ? `${hour}:${String(m).padStart(2, "0")}${suffix}` : `${hour}${suffix}`;
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

const personName = (u: { firstName?: string | null; lastName?: string | null; email?: string | null }) =>
  [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || "Unknown";
const initials = (name: string) => name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "?";

function SortableTemplateItem({ item, onEdit, onRemove }: {
  item: ChecklistItem;
  onEdit: (id: string, text: string) => void;
  onRemove: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(item.text);
  const commit = () => {
    const t = value.trim();
    if (t && t !== item.text) onEdit(item.id, t);
    setEditing(false);
  };
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      className="flex items-center gap-2 p-2 rounded-md hover:bg-muted/50 group"
      data-testid={`template-checklist-item-${item.id}`}
    >
      <div {...attributes} {...listeners} className="cursor-grab active:cursor-grabbing touch-none">
        <GripVertical className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
      </div>
      {/* A template's items are never ticked: each to-do starts them unticked. */}
      <div className="h-4 w-4 rounded-sm border border-muted-foreground/40 flex-shrink-0" aria-hidden />
      {editing ? (
        <Input
          autoFocus
          data-escape-cancels
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            if (e.key === "Escape") { e.preventDefault(); setValue(item.text); setEditing(false); }
          }}
          className="h-6 flex-1 text-sm border-0 shadow-none p-0 focus-visible:ring-0"
        />
      ) : (
        <span className="text-sm flex-1 cursor-text" onClick={() => { setValue(item.text); setEditing(true); }}>
          {item.text}
        </span>
      )}
      <button
        type="button"
        onClick={() => onRemove(item.id)}
        className="p-1 hover:bg-destructive/10 rounded opacity-0 group-hover:opacity-100"
        aria-label="Remove item"
      >
        <X className="h-3 w-3 text-destructive" />
      </button>
    </div>
  );
}

interface TaskTemplateModalProps {
  /** The template to edit. Leave out (or null) for a new one. */
  templateId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** For a new template: start with Repeat on (from the Repeating view). */
  defaultRepeat?: boolean;
  /** For a new template: where it's for. Defaults to any project (or the business when repeating). */
  defaultUseIn?: "business" | "project";
  /** For a new template: start in this category (the "+ Add template" row of a category group). */
  defaultCategory?: string;
  /** Opened from a task once it's been made, so the caller can show it. */
  onTaskCreated?: (task: any) => void;
}

export default function TaskTemplateModal({ templateId: initialId, open, onOpenChange, defaultRepeat = false, defaultUseIn, defaultCategory, onTaskCreated }: TaskTemplateModalProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const businessLabel = (user as any)?.companyNickname || "Business";

  // A new template becomes an existing one the moment it's created; the window
  // stays open and carries on saving as you go.
  const [templateId, setTemplateId] = useState<string | null>(initialId ?? null);
  const isNew = !templateId;

  const { data: templates = [] } = useQuery<TaskTemplate[]>({ queryKey: TEMPLATES_KEY, enabled: open });
  const saved = templates.find((t) => t.id === templateId);
  // The template the window was opened on (its own id is only set once loaded).
  const opened = initialId ? templates.find((t) => t.id === initialId) : undefined;

  const { data: roles = [] } = useQuery<UserRole[]>({ queryKey: ["/api/roles/assignable"], enabled: open });
  const { data: people = [] } = useQuery<any[]>({ queryKey: ["/api/users/assignable"], enabled: open });
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"], enabled: open });
  const { data: templateStatusesAll = [] } = useQuery<TaskTemplateStatus[]>({ queryKey: ["/api/task-template-statuses"], enabled: open });
  const templateStatuses = templateStatusesAll.filter((s) => s.isActive !== false);
  const defaultTemplateStatusId = templateStatuses.find((s) => s.isDefault)?.id ?? null;
  const canViewLibrary = usePermission("operations.library", "view");
  const canEdit = usePermission("operations.tasks", isNew ? "add" : "edit");
  const canDelete = usePermission("operations.tasks", "delete");
  const { data: docs = [] } = useQuery<Doc[]>({ queryKey: ["/api/docs"], enabled: open && canViewLibrary });
  const { statusOptions } = useTaskStatusOptions();
  const { categoryOptions } = useTaskTemplateCategoryOptions();

  const [draft, setDraft] = useState<TemplateDraft>(() => blankDraft(defaultRepeat, null, null));
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [perDayTimes, setPerDayTimes] = useState<Record<number, string> | null>(null);
  const [checklistInput, setChecklistInput] = useState("");
  const [showChecklistInput, setShowChecklistInput] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState("");
  const [descriptionVersion, setDescriptionVersion] = useState(0);
  const [showMore, setShowMore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const loadedFor = useRef<string | null>(null);
  const baseline = useRef<Partial<TemplateDraft>>({});

  // Load the template (or a blank one) each time the window opens.
  useEffect(() => {
    if (!open) {
      loadedFor.current = null;
      return;
    }
    const key = initialId ?? "new";
    if (loadedFor.current === key) return;
    if (initialId && !opened) return; // wait for the list
    loadedFor.current = key;
    setTemplateId(initialId ?? null);
    const d = initialId && opened
      ? draftFromTemplate(opened)
      : { ...blankDraft(defaultRepeat, defaultTemplateStatusId, null, defaultUseIn), ...(defaultCategory ? { category: defaultCategory } : {}) };
    // What's saved, as the window shows it: a change that ends up back here is no change.
    baseline.current = { ...d };
    setDraft(d);
    setChecklist(d.checklist.map((i) => ({ id: crypto.randomUUID(), text: i.text, completed: false })));
    // Days that run at different times keep their own times; otherwise one time covers them.
    const times = new Set(d.recurringSchedule.map((s) => s.startTime));
    setPerDayTimes(d.frequency === "weekly" && times.size > 1
      ? Object.fromEntries(d.recurringSchedule.map((s) => [s.dayOfWeek, s.startTime]))
      : null);
    setTitleValue(d.title);
    setEditingTitle(!initialId);
    setShowChecklistInput(false);
    setChecklistInput("");
    setShowMore(false);
    setDescriptionVersion((v) => v + 1);
  }, [open, initialId, opened, defaultRepeat, defaultUseIn, defaultCategory, defaultTemplateStatusId]);

  // ---- saving -------------------------------------------------------------
  const pending = useRef<Partial<TemplateDraft>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idRef = useRef<string | null>(null);
  idRef.current = templateId;

  const flush = () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const id = idRef.current;
    // Only what really changed. Opening and closing a template (or a field
    // that re-emits its own value on mount) used to PATCH it anyway, and a
    // repeating template re-syncs its to-dos on every PATCH.
    const body = Object.fromEntries(
      Object.entries(pending.current).filter(([k, v]) => k === "description"
        ? !sameRichText(v as string, baseline.current.description)
        : JSON.stringify(v) !== JSON.stringify((baseline.current as any)[k])),
    ) as Partial<TemplateDraft>;
    pending.current = {};
    if (!id || Object.keys(body).length === 0) return;
    apiRequest(`/api/systems/task-templates/${id}`, "PATCH", toApi(body))
      .then(() => {
        Object.assign(baseline.current, body);
        queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
        // A repeating template re-syncs its to-dos on save.
        if (draftRef.current.isRecurringTemplate) queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      })
      .catch((e: any) => toast({ title: "Couldn't save that change", description: e?.message, variant: "destructive" }));
  };
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** Change fields. An existing template saves shortly after; a new one waits for Create. */
  const change = (patch: Partial<TemplateDraft>, times: Record<number, string> | null = perDayTimes) => {
    const next = { ...draftRef.current, ...patch };
    const scheduleTouched = ["isRecurringTemplate", "repeatMode", "frequency", "dueDayOfWeek", "includeSaturday", "includeSunday", "dueTime", "estimatedDuration"]
      .some((k) => k in patch) || times !== perDayTimes;
    const full = scheduleTouched ? { ...patch, ...scheduleColumns(next, times) } : patch;
    const merged = { ...next, ...full };
    draftRef.current = merged;
    setDraft(merged);
    if (!idRef.current) return;
    Object.assign(pending.current, full);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 700);
  };

  // Read from a ref, not the render, so quick edits stack (and no save runs
  // inside a state updater, which React may call twice).
  const checklistRef = useRef<ChecklistItem[]>([]);
  checklistRef.current = checklist;
  const changeChecklist = (fn: (items: ChecklistItem[]) => ChecklistItem[]) => {
    const next = fn(checklistRef.current);
    checklistRef.current = next;
    setChecklist(next);
    change({ checklist: next.map((i) => ({ text: i.text, completed: false })) });
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const d = draftRef.current;
      const body = toApi({
        ...d,
        ...scheduleColumns(d, perDayTimes),
        title: d.title.trim() || "Untitled template",
        checklist: checklist.map((i) => ({ text: i.text, completed: false })),
      });
      return apiRequest("/api/systems/task-templates", "POST", body);
    },
    onSuccess: (created: TaskTemplate) => {
      queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
      if (created.isRecurringTemplate) queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      // Carry on in the same window, now saving as you go. (The window stays
      // "loaded" for this opening, so it isn't reset to a blank template.)
      baseline.current = draftFromTemplate(created);
      setTemplateId(created.id);
      toast({ title: created.isRecurringTemplate ? "Repeating task created" : "Task template created" });
    },
    onError: (e: any) => toast({ title: "Couldn't create the template", description: e?.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiRequest(`/api/systems/task-templates/${templateId}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
      pending.current = {};
      onOpenChange(false);
      toast({ title: "Template deleted" });
    },
    onError: (e: any) => toast({ title: "Couldn't delete the template", description: e?.message, variant: "destructive" }),
  });

  const applyMutation = useMutation({
    mutationFn: async (projectId: string | null) => {
      flush();
      return apiRequest(`/api/systems/task-templates/${templateId}/apply`, "POST", { projectId });
    },
    onSuccess: (task: any, projectId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      const where = projectId ? projects.find((p) => p.id === projectId)?.name ?? "the project" : businessLabel;
      toast({ title: "Task added", description: `"${task.title}" is now a task in ${where}.` });
      if (onTaskCreated) { onOpenChange(false); onTaskCreated(task); }
    },
    onError: (e: any) => toast({ title: "Couldn't add the task", description: e?.message, variant: "destructive" }),
  });

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      if (editingTitle) saveTitle();
      flush();
    }
    onOpenChange(next);
  };

  const saveTitle = () => {
    setEditingTitle(false);
    const t = titleValue.trim();
    if (t && t !== draftRef.current.title) change({ title: t });
  };

  const addChecklistItem = () => {
    const text = checklistInput.trim();
    if (!text) return;
    changeChecklist((items) => [...items, { id: crypto.randomUUID(), text, completed: false }]);
    setChecklistInput("");
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    changeChecklist((items) => {
      const from = items.findIndex((i) => i.id === active.id);
      const to = items.findIndex((i) => i.id === over.id);
      return from < 0 || to < 0 ? items : arrayMove(items, from, to);
    });
  };

  // ---- derived display ----------------------------------------------------
  const repeat = draft.isRecurringTemplate;
  const afterDone = repeat && draft.repeatMode === "after_done";
  const role = roles.find((r) => r.id === draft.defaultRoleId);
  const named = draft.assigneeUserIds.map((id) => people.find((p) => p.id === id)).filter(Boolean) as any[];
  const roleHolders = role ? people.filter((p) => p.roleId === role.id).length : 0;
  const sop = docs.find((d) => d.id === draft.sopDocId);
  const sopOptions = useMemo(
    () => docs
      .filter((d) => d.status !== "archived" || d.id === draft.sopDocId)
      .sort((a, b) => (a.docType === "sop" ? 0 : 1) - (b.docType === "sop" ? 0 : 1) || (a.title || "").localeCompare(b.title || "")),
    [docs, draft.sopDocId],
  );
  const useInValue = draft.scope === "business" ? "business" : draft.projectId || "any";

  const bannerText = repeat
    ? draft.isActive
      ? "Repeating task. It makes a fresh to-do on each repeat day, shows faded on the calendar ahead, and appears in Operations and the Default Diary."
      : "Repeating task, paused. Turn it back on to start making to-dos again."
    : "Task template. Use it to add this task to a job, or a workflow adds it for you. Changes here don't touch tasks already made from it.";

  const UseTemplateMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={isNew || applyMutation.isPending} data-testid="button-use-template">
          {repeat ? "Make a to-do now" : "Use template"}
          <ChevronDown className="h-3 w-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 max-h-80 overflow-y-auto">
        <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Add it as a task in</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => applyMutation.mutate(null)} data-testid="use-template-business">
          <Briefcase className="h-3.5 w-3.5 mr-2" />{businessLabel}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {projects.filter((p: any) => !p.isArchived).map((p) => (
          <DropdownMenuItem key={p.id} onClick={() => applyMutation.mutate(p.id)} data-testid={`use-template-project-${p.id}`}>
            <span className="w-2 h-2 rounded-full mr-2 flex-shrink-0" style={{ backgroundColor: p.color || "#6b7280" }} />
            <span className="truncate">{p.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          onEscapeKeyDown={(e) => {
            if (document.activeElement?.closest("[data-escape-cancels]")) e.preventDefault();
          }}
          className="max-w-4xl p-0 gap-0 rounded-lg overflow-hidden flex flex-col max-h-[85vh]"
          data-testid="task-template-modal"
        >
          <DialogTitle className="sr-only">{repeat ? "Repeating task" : "Task template"}</DialogTitle>
          <DialogDescription className="sr-only">Edit a task template: what every task made from it starts with.</DialogDescription>

          {/* Header — the task window's, with a template's actions. Right
              padding keeps them clear of the dialog's close button. */}
          <div className="flex items-center justify-between pl-6 pr-12 py-3 border-b bg-muted/30">
            <div className="flex items-center gap-2">
              {repeat ? <Repeat className="h-4 w-4 text-muted-foreground" /> : <LayoutTemplate className="h-4 w-4 text-muted-foreground" />}
              <span className="text-sm font-medium text-muted-foreground">
                {isNew ? (repeat ? "New repeating task" : "New task template") : repeat ? "Repeating task" : "Task template"}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {isNew ? (
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => { if (editingTitle) saveTitle(); createMutation.mutate(); }}
                  disabled={createMutation.isPending || !canEdit}
                  data-testid="button-create-template"
                >
                  {createMutation.isPending ? "Creating…" : "Create template"}
                </Button>
              ) : UseTemplateMenu}
              {!isNew && canDelete && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" data-testid="button-template-more">
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setConfirmDelete(true)} data-testid="menu-delete-template">
                      <Trash2 className="h-4 w-4 mr-2" />Delete template
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>

          {/* The template banner, as Notion marks a template page */}
          <div
            className="flex items-center gap-2 px-6 py-2.5 border-b border-[#C9E7D5] bg-[#EAF6EF] text-[#2F6B4A] dark:bg-[#1F3329] dark:border-[#2E4D3C] dark:text-[#A8DCBE] text-sm"
            data-testid="template-banner"
          >
            <LayoutTemplate className="h-4 w-4 flex-shrink-0" />
            <span className="flex-1">{bannerText}</span>
          </div>

          <div className="flex flex-1 overflow-hidden">
            {/* Left column */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="space-y-1">
                {editingTitle ? (
                  <Input
                    autoFocus
                    data-escape-cancels
                    value={titleValue}
                    placeholder="Template name"
                    onChange={(e) => setTitleValue(e.target.value)}
                    onBlur={saveTitle}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") saveTitle();
                      if (e.key === "Escape") { setTitleValue(draft.title); setEditingTitle(false); }
                    }}
                    className="text-xl md:text-xl font-semibold border-0 shadow-none p-0 h-auto leading-tight focus-visible:ring-0"
                    data-testid="input-template-title"
                  />
                ) : (
                  <h2
                    className="text-xl font-semibold leading-tight cursor-pointer hover:text-primary"
                    onClick={() => { setTitleValue(draft.title); setEditingTitle(true); }}
                    data-testid="text-template-title"
                  >
                    {draft.title || <span className="text-muted-foreground">Untitled template</span>}
                  </h2>
                )}
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Description</label>
                <RichTextEditor
                  key={descriptionVersion}
                  content={draft.description}
                  onChange={(html) => {
                    const before = draftRef.current.description;
                    // The editor announces its own tidied copy on load; that isn't an edit.
                    if (sameRichText(html, before)) return;
                    change({ description: html });
                  }}
                  placeholder="What every task made from this template says…"
                  className="min-h-[120px]"
                  verticalToolbar
                  toolbarSide="right"
                  data-testid="editor-template-description"
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-muted-foreground">Checklist</label>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setShowChecklistInput(true)} data-testid="button-add-template-checklist">
                    <Plus className="h-3 w-3 mr-1" />Add
                  </Button>
                </div>
                {(checklist.length > 0 || showChecklistInput) && (
                  <div className="space-y-1">
                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                      <SortableContext items={checklist.map((i) => i.id)} strategy={verticalListSortingStrategy}>
                        {checklist.map((item) => (
                          <SortableTemplateItem
                            key={item.id}
                            item={item}
                            onEdit={(id, text) => changeChecklist((items) => items.map((i) => (i.id === id ? { ...i, text } : i)))}
                            onRemove={(id) => changeChecklist((items) => items.filter((i) => i.id !== id))}
                          />
                        ))}
                      </SortableContext>
                    </DndContext>
                    {showChecklistInput && (
                      <div className="flex items-center gap-2 p-2">
                        <Input
                          autoFocus
                          data-escape-cancels
                          value={checklistInput}
                          onChange={(e) => setChecklistInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") addChecklistItem();
                            if (e.key === "Escape") { setShowChecklistInput(false); setChecklistInput(""); }
                          }}
                          onBlur={() => { if (checklistInput.trim()) addChecklistItem(); setShowChecklistInput(false); }}
                          placeholder="Checklist item..."
                          className="h-8 text-sm"
                          data-testid="input-add-template-checklist"
                        />
                      </div>
                    )}
                  </div>
                )}
                {checklist.length === 0 && !showChecklistInput && (
                  <p className="text-xs text-muted-foreground">Every task made from this template gets these steps, unticked.</p>
                )}
              </div>
            </div>

            {/* Right column — the task sidebar, holding what a new task starts with */}
            <div className="w-72 border-l bg-muted/20 overflow-y-auto">
              <div className="p-4 space-y-4">
                {/* Use in */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                    <FolderOpen className="h-3 w-3" />
                    {repeat ? "Runs in" : "Use in"}
                  </label>
                  <Select
                    value={useInValue}
                    onValueChange={(v) => {
                      if (!v) return;
                      if (v === "business") change({ scope: "business", projectId: null });
                      else if (v === "any") change({ scope: "project", projectId: null });
                      else change({ scope: "project", projectId: v });
                    }}
                  >
                    <SelectTrigger className="h-9" data-testid="select-template-use-in">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {!repeat && (
                        <SelectItem value="any">
                          <div className="flex items-center gap-2"><FolderOpen className="h-3 w-3" />Any project</div>
                        </SelectItem>
                      )}
                      <SelectItem value="business">
                        <div className="flex items-center gap-2"><div className="w-2 h-2 rounded-full bg-primary" /><span className="font-medium">{businessLabel}</span></div>
                      </SelectItem>
                      <div className="h-px bg-border my-1" />
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color || "#6b7280" }} />
                            {p.name}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!repeat && draft.scope === "project" && !draft.projectId && (
                    <p className="text-[11px] text-muted-foreground">You pick the project when you use it.</p>
                  )}
                </div>

                {/* Assignee: a role, or named people */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                    <User className="h-3 w-3" />
                    Assignee
                  </label>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" className="w-full justify-start h-9 font-normal" data-testid="button-template-assignee">
                        {draft.assigneeType === "role" && role ? (
                          <span className="flex items-center gap-2 truncate text-xs">
                            <Users className="h-3.5 w-3.5 text-muted-foreground" />
                            {role.name}
                            <span className="text-muted-foreground">· role</span>
                          </span>
                        ) : draft.assigneeType === "user" && named.length ? (
                          <span className="flex items-center gap-2 truncate">
                            <span className="flex -space-x-2">
                              {named.slice(0, 3).map((p) => (
                                <Avatar key={p.id} className="h-5 w-5 border-2 border-background">
                                  <AvatarFallback className="text-data">{initials(personName(p))}</AvatarFallback>
                                </Avatar>
                              ))}
                            </span>
                            <span className="truncate text-xs">{named.length === 1 ? personName(named[0]) : `${named.length} people`}</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Unassigned</span>
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-60 max-h-80 overflow-y-auto">
                      <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">A role</DropdownMenuLabel>
                      {roles.map((r) => (
                        <DropdownMenuItem
                          key={r.id}
                          onClick={() => change({ assigneeType: "role", defaultRoleId: r.id, assigneeUserIds: [] })}
                        >
                          <Users className="h-3.5 w-3.5 mr-2 text-muted-foreground" />
                          <span className="flex-1 truncate">{r.name}</span>
                          {draft.assigneeType === "role" && draft.defaultRoleId === r.id && <Check className="h-3 w-3" />}
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Or people</DropdownMenuLabel>
                      {people.filter((p) => !p.isClient).map((p) => {
                        const on = draft.assigneeType === "user" && draft.assigneeUserIds.includes(p.id);
                        return (
                          <DropdownMenuItem
                            key={p.id}
                            onClick={(e) => {
                              e.preventDefault();
                              const current = draft.assigneeType === "user" ? draft.assigneeUserIds : [];
                              const ids = on ? current.filter((id) => id !== p.id) : [...current, p.id];
                              change({ assigneeType: "user", assigneeUserIds: ids, defaultRoleId: null });
                            }}
                          >
                            <Checkbox checked={on} className="mr-2 pointer-events-none" />
                            <span className="flex-1 truncate">{personName(p)}</span>
                          </DropdownMenuItem>
                        );
                      })}
                      {(draft.defaultRoleId || draft.assigneeUserIds.length > 0) && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => change({ assigneeType: "role", defaultRoleId: null, assigneeUserIds: [] })}>
                            <span className="text-muted-foreground">Clear</span>
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  {draft.assigneeType === "role" && role && (
                    <p className="text-[11px] text-muted-foreground">
                      {repeat
                        ? `Everyone with this role gets their own to-do (${roleHolders} ${roleHolders === 1 ? "person" : "people"}).`
                        : roleHolders === 1
                          ? "Goes to the one person with this role."
                          : `${roleHolders} people have this role. You pick who when it's added.`}
                    </p>
                  )}
                </div>

                {/* How to do it: the SOP every task made from this links to */}
                {canViewLibrary && (
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                      <BookOpen className="h-3 w-3" />
                      How to do it
                    </label>
                    <Select
                      value={draft.sopDocId || "none"}
                      // Radix emits "" while hydrating to an unknown value; ignore it.
                      onValueChange={(v) => v && change({ sopDocId: v === "none" ? null : v })}
                    >
                      <SelectTrigger className="h-9" data-testid="select-template-sop">
                        <SelectValue placeholder="No SOP" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none"><span className="text-muted-foreground">No SOP</span></SelectItem>
                        {sopOptions.map((d) => (
                          <SelectItem key={d.id} value={d.id}>
                            {d.title || "Untitled"}{d.docType !== "sop" ? ` (${d.docType})` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {sop && (
                      <button
                        type="button"
                        className="text-[11px] text-muted-foreground hover:underline"
                        onClick={() => { handleOpenChange(false); setTimeout(() => navigate(`/systems?tab=library&doc=${sop.id}`), 0); }}
                        data-testid="button-open-template-sop"
                      >
                        Open SOP
                      </button>
                    )}
                  </div>
                )}

                {/* Status a new task starts in */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                    <CircleDot className="h-3 w-3" />
                    Status
                  </label>
                  <Select value={companyTaskStatus(draft.defaultTaskStatus, statusOptions)} onValueChange={(v) => v && change({ defaultTaskStatus: v })}>
                    <SelectTrigger className="h-9" data-testid="select-template-task-status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {statusOptions.map((o) => (
                        <SelectItem key={o.key} value={o.key}>
                          <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full" style={{ backgroundColor: o.color || "#6b7280" }} />
                            {o.name}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Category */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                    <Tag className="h-3 w-3" />
                    Category
                  </label>
                  <Select value={draft.category || "none"} onValueChange={(v) => v && change({ category: v === "none" ? "" : v })}>
                    <SelectTrigger className="h-9" data-testid="select-template-category"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none"><span className="text-muted-foreground">None</span></SelectItem>
                      {categoryOptions.map((o) => (
                        <SelectItem key={o.key} value={o.key}>{o.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Due — a one-off's due date is relative to when it's added */}
                {!repeat && (
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                      <Calendar className="h-3 w-3" />
                      Due
                    </label>
                    <div className="flex items-center gap-2 text-sm">
                      <Input
                        type="number"
                        min={1}
                        max={365}
                        value={draft.dueOffsetDays ?? ""}
                        placeholder="—"
                        onChange={(e) => {
                          const n = parseInt(e.target.value, 10);
                          change({ dueOffsetDays: Number.isFinite(n) && n > 0 ? Math.min(n, 365) : null });
                        }}
                        className="h-9 w-16"
                        data-testid="input-template-due-offset"
                      />
                      <span className="text-muted-foreground text-xs">days after it's added</span>
                    </div>
                    {!draft.dueOffsetDays && <p className="text-[11px] text-muted-foreground">Leave empty for no due date.</p>}
                  </div>
                )}

                {/* Time needed */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                    <Clock className="h-3 w-3" />
                    Time needed
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={0}
                      step={15}
                      value={draft.estimatedDuration ?? ""}
                      placeholder="—"
                      onChange={(e) => {
                        const n = parseInt(e.target.value, 10);
                        change({ estimatedDuration: Number.isFinite(n) && n > 0 ? n : null });
                      }}
                      className="h-9 w-20"
                      data-testid="input-template-duration"
                    />
                    <span className="text-muted-foreground text-xs">minutes</span>
                  </div>
                </div>

                {/* Repeat — the switch that makes it a repeating task */}
                <div className="space-y-3 pt-3 border-t">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium flex items-center gap-1.5">
                      <Repeat className="h-3 w-3" />
                      Repeat
                    </label>
                    <Switch
                      checked={repeat}
                      onCheckedChange={(on) => {
                        if (on) {
                          change({
                            isRecurringTemplate: true,
                            frequency: draft.frequency === "once" ? "weekly" : draft.frequency,
                            dueDayOfWeek: draft.dueDayOfWeek.length ? draft.dueDayOfWeek : [1],
                            dueTime: draft.dueTime || "07:00",
                            // A repeat needs somewhere to run; "any project" isn't one.
                            ...(draft.scope === "project" && !draft.projectId ? { scope: "business" as const } : {}),
                          });
                        } else {
                          // Off/paused only applies to repeats; don't leave a not-repeating template stuck off.
                          change({ isRecurringTemplate: false, isActive: true, frequency: "once", recurringDays: [], recurringSchedule: [] });
                        }
                      }}
                      data-testid="switch-template-repeat"
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground -mt-1">{repeatSummary(draft)}</p>

                  {repeat && (
                    <div className="space-y-3 rounded-md border bg-background p-3">
                      <div className="grid grid-cols-2 rounded-md border p-0.5 text-xs" data-testid="template-repeat-mode">
                        {([["schedule", "On a schedule"], ["after_done", "After it's done"]] as const).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => change({ repeatMode: mode })}
                            className={`h-7 rounded ${draft.repeatMode === mode ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                            data-testid={`template-repeat-mode-${mode}`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      {afterDone ? (
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-muted-foreground">Every</span>
                          <Input
                            type="number"
                            min={1}
                            max={365}
                            value={draft.frequencyInterval}
                            onChange={(e) => change({ frequencyInterval: Math.min(365, Math.max(1, parseInt(e.target.value, 10) || 1)) })}
                            className="h-8 w-14"
                            data-testid="input-template-interval"
                          />
                          <Select value={draft.frequency === "once" ? "daily" : draft.frequency} onValueChange={(v) => v && change({ frequency: v as TemplateDraft["frequency"] })}>
                            <SelectTrigger className="h-8 flex-1" data-testid="select-template-interval-unit"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="daily">{draft.frequencyInterval === 1 ? "day" : "days"}</SelectItem>
                              <SelectItem value="weekly">{draft.frequencyInterval === 1 ? "week" : "weeks"}</SelectItem>
                              <SelectItem value="monthly">{draft.frequencyInterval === 1 ? "month" : "months"}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      ) : (
                      <Select value={draft.frequency} onValueChange={(v) => v && change({ frequency: v as TemplateDraft["frequency"] })}>
                        <SelectTrigger className="h-8" data-testid="select-template-frequency"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="daily">Daily</SelectItem>
                          <SelectItem value="weekly">Weekly</SelectItem>
                          <SelectItem value="monthly">Monthly</SelectItem>
                        </SelectContent>
                      </Select>
                      )}

                      {!afterDone && draft.frequency === "weekly" && (
                        <div className="flex gap-1" data-testid="template-repeat-days">
                          {WEEK.map((d) => {
                            const on = draft.dueDayOfWeek.includes(d.value);
                            return (
                              <button
                                key={d.value}
                                type="button"
                                title={d.label}
                                onClick={() => change({ dueDayOfWeek: on ? draft.dueDayOfWeek.filter((x) => x !== d.value) : [...draft.dueDayOfWeek, d.value] })}
                                className={`h-7 w-7 rounded-full text-xs border ${on ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:bg-muted"}`}
                                data-testid={`template-day-${d.label.toLowerCase()}`}
                              >
                                {d.short}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {!afterDone && draft.frequency === "daily" && (
                        <div className="flex items-center gap-4 text-xs">
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <Checkbox checked={draft.includeSaturday} onCheckedChange={(c) => change({ includeSaturday: !!c })} />Sat
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <Checkbox checked={draft.includeSunday} onCheckedChange={(c) => change({ includeSunday: !!c })} />Sun
                          </label>
                        </div>
                      )}

                      {!afterDone && draft.frequency === "monthly" && (
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-muted-foreground">On day</span>
                          <Input
                            type="number"
                            min={1}
                            max={31}
                            value={draft.dueDayOfMonth}
                            onChange={(e) => change({ dueDayOfMonth: Math.min(31, Math.max(1, parseInt(e.target.value, 10) || 1)) })}
                            className="h-8 w-16"
                            data-testid="input-template-day-of-month"
                          />
                          <span className="text-muted-foreground">(31 = last day)</span>
                        </div>
                      )}

                      {!perDayTimes || afterDone ? (
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-muted-foreground w-6">At</span>
                          <TimeSelect value={draft.dueTime} onChange={(v) => change({ dueTime: v })} placeholder="Time" className="h-8 flex-1" showIcon={false} data-testid="input-template-time" />
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {WEEK.filter((d) => draft.dueDayOfWeek.includes(d.value)).map((d) => (
                            <div key={d.value} className="flex items-center gap-2 text-xs">
                              <span className="text-muted-foreground w-8">{d.label}</span>
                              <TimeSelect
                                value={perDayTimes[d.value] || draft.dueTime}
                                onChange={(v) => { const t = { ...perDayTimes, [d.value]: v }; setPerDayTimes(t); change({}, t); }}
                                placeholder="Time"
                                className="h-8 flex-1"
                                showIcon={false}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                      {!afterDone && draft.frequency === "weekly" && draft.dueDayOfWeek.length > 1 && (
                        <button
                          type="button"
                          className="text-[11px] text-muted-foreground hover:underline"
                          onClick={() => {
                            const t = perDayTimes ? null : Object.fromEntries(draft.dueDayOfWeek.map((d) => [d, draft.dueTime]));
                            setPerDayTimes(t);
                            change({}, t);
                          }}
                        >
                          {perDayTimes ? "Same time every day" : "Different time each day"}
                        </button>
                      )}

                      {!afterDone && (
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-muted-foreground shrink-0">If missed</span>
                          <Select value={draft.ifMissed} onValueChange={(v) => v && change({ ifMissed: v as TemplateDraft["ifMissed"] })}>
                            <SelectTrigger className="h-8 flex-1" data-testid="select-template-if-missed"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="carry">Carry over</SelectItem>
                              <SelectItem value="skip">Skip it</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        {afterDone
                          ? "The next to-do appears once this one's done and the gap has passed."
                          : draft.ifMissed === "skip" ? "Each to-do is made on its own day. One left undone is dropped next time." : "Each to-do is made on its own day. One left undone moves to the next repeat day, so there is only ever one."}
                      </p>

                      <div className="flex items-center justify-between pt-2 border-t text-xs">
                        <span className="text-muted-foreground">{draft.isActive ? "On — making to-dos" : "Paused"}</span>
                        <Switch checked={draft.isActive} onCheckedChange={(on) => change({ isActive: on })} data-testid="switch-template-active" />
                      </div>
                    </div>
                  )}
                </div>

                {/* Less-used template settings */}
                <Collapsible open={showMore} onOpenChange={setShowMore}>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" className="w-full justify-between h-8 px-2 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1.5"><Settings2 className="h-3 w-3" />More</span>
                      {showMore ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="space-y-4 pt-3">
                    <div className="space-y-2">
                      <label className="text-xs font-medium text-muted-foreground">Template status</label>
                      <Select value={draft.statusId || ""} onValueChange={(v) => v && change({ statusId: v })}>
                        <SelectTrigger className="h-9" data-testid="select-template-status">
                          <SelectValue placeholder={templateStatuses.length ? "Select" : "Set up in Field Settings"} />
                        </SelectTrigger>
                        <SelectContent>
                          {templateStatuses.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: s.color }} />
                              {s.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-medium text-muted-foreground">Links</label>
                        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" onClick={() => change({ externalLinks: [...draft.externalLinks, ""] })}>
                          <Plus className="h-3 w-3 mr-0.5" />Add
                        </Button>
                      </div>
                      {draft.externalLinks.map((link, i) => (
                        <div key={i} className="flex gap-1">
                          <Input
                            value={link}
                            type="url"
                            placeholder="https://"
                            // Only whole links are sent; the API rejects a half-typed one.
                            onChange={(e) => {
                              const next = draft.externalLinks.map((l, j) => (j === i ? e.target.value : l));
                              setDraft((d) => ({ ...d, externalLinks: next }));
                              draftRef.current = { ...draftRef.current, externalLinks: next };
                            }}
                            onBlur={() => change({ externalLinks: draftRef.current.externalLinks })}
                            className="h-8 text-xs"
                          />
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => change({ externalLinks: draft.externalLinks.filter((_, j) => j !== i) })}>
                            <X className="h-3 w-3" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this template?</AlertDialogTitle>
            <AlertDialogDescription>
              Tasks already made from it stay as they are.{repeat ? " It stops making new to-dos." : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleteMutation.mutate()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** What the API takes: empty strings and bad links out, nulls where a column clears. */
function toApi(d: Partial<TemplateDraft>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d };
  if ("externalLinks" in d) {
    out.externalLinks = (d.externalLinks || []).map((l) => l.trim()).filter((l) => /^https?:\/\/\S+/.test(l));
  }
  if ("assigneeUserIds" in d || "assigneeType" in d) {
    const ids = d.assigneeUserIds ?? [];
    // The legacy single-user column, kept in step for older readers.
    out.assigneeUserId = d.assigneeType === "user" && ids.length === 1 ? ids[0] : null;
  }
  if ("dueTime" in d && !d.dueTime) delete out.dueTime;
  if ("statusId" in d && !d.statusId) delete out.statusId;
  if ("estimatedDuration" in d && d.estimatedDuration == null) delete out.estimatedDuration;
  if ("dueOffsetDays" in d) out.dueOffsetDays = d.dueOffsetDays ?? 0;
  return out;
}
