/**
 * The task template list, on MoradaDataTable.
 *
 * Every task template lives here. One switch on the template (Repeat) splits them:
 *  - "tasks": Repeat off. Added to a job by hand (Use template, or Add Task ▾
 *    on a task list) or by a workflow.
 *  - "operational": Repeat on. They make their own to-dos and show in the
 *    Default Diary.
 *
 * The Active switch works for both: Off hides a template from the Use template
 * pickers, and for a repeating one it also stops new to-dos.
 *
 * Two homes:
 *  - The Task templates page: All / Templates / Operational tabs and the full
 *    toolbar (Filter, Group, Sort, Properties, Search, New template).
 *  - Operations → Repeating tasks (`operationalOnly`): just the repeating
 *    ones. Operations' own header has the search and New buttons.
 */
import { useMemo, useState, useImperativeHandle, forwardRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  ArrowDownAZ, BookOpen, CalendarClock, Clock, Edit, ExternalLink, Filter, FolderOpen, Layers, ListChecks,
  ListOrdered, Play, PlayCircle, Plus, Power, PowerOff, RefreshCw, Repeat, SlidersHorizontal, Tag,
  ToggleRight, Trash2, Type, User, UserCircle, Users, X,
} from "lucide-react";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { usePermission } from "@/hooks/use-permission";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTaskTemplateCategoryOptions } from "@/hooks/useTaskTemplateCategoryOptions";
import {
  Dash, GroupSortPanel, InitialsAvatar, MoradaDataTable, MoradaSwitch, MoradaViewTabs, PropertiesPanel,
  ResponsivePanel, TonePill, ToolbarButton, ToolbarSearch, useMoradaTableState,
  type MoradaBulkAction, type MoradaColumn, type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import TaskTemplateModal, { draftFromTemplate, repeatSummary } from "@/components/TaskTemplateModal";
import type { TaskTemplate, UserRole, Doc } from "@shared/schema";

export interface TaskLibraryHandle {
  openNewTemplateDialog: () => void;
  generateRecurringTasks: () => void;
}

interface TaskLibraryProps {
  /** Search from a parent header (Operations). The page has its own search. */
  searchQuery?: string;
  /** Operations → Repeating tasks: only templates with Repeat on, no tabs. */
  operationalOnly?: boolean;
}

type Kind = "all" | "tasks" | "operational";
const TEMPLATES_KEY = ["/api/systems/task-templates"];
const NO_CATEGORY = "__none__";
const NOBODY = "__nobody__";

// ── compact schedule text ("Weekly · Tue", "Monthly · 1st 9am", "Weekdays · 8:30am") ──
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON_FIRST = [1, 2, 3, 4, 5, 6, 0];
function shortTime(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  if (isNaN(h)) return "";
  const hour = h % 12 || 12;
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""}${h >= 12 ? "pm" : "am"}`;
}
function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
export function compactRepeat(t: TaskTemplate): string {
  if (!t.isRecurringTemplate) return "";
  const d = draftFromTemplate(t);
  const at = d.dueTime ? shortTime(d.dueTime) : "";
  if (d.repeatMode === "after_done") {
    const n = Math.max(1, d.frequencyInterval || 1);
    const unit = d.frequency === "weekly" ? "wk" : d.frequency === "monthly" ? "mo" : "day";
    return `${n} ${unit}${n === 1 ? "" : "s"} after done`;
  }
  if (d.frequency === "daily") {
    const base = d.includeSaturday && d.includeSunday ? "Daily" : d.includeSaturday ? "Mon–Sat" : d.includeSunday ? "Weekdays + Sun" : "Weekdays";
    return at ? `${base} · ${at}` : base;
  }
  if (d.frequency === "monthly") return `Monthly · ${ordinal(d.dueDayOfMonth)}${at ? ` ${at}` : ""}`;
  const days = MON_FIRST.filter((x) => d.dueDayOfWeek.includes(x));
  if (!days.length) return "Weekly";
  const idx = days.map((x) => MON_FIRST.indexOf(x));
  const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  const label = days.length === 1
    ? DAY[days[0]]
    : days.length === 2
    ? `${DAY[days[0]]}, ${DAY[days[1]]}`
    : contiguous
    ? `${DAY[days[0]]}–${DAY[days[days.length - 1]]}`
    : `${days.length} days`;
  return `Weekly · ${label}`;
}
const repeatBucket = (t: TaskTemplate) => {
  if (!t.isRecurringTemplate) return "none";
  if ((t as any).repeatMode === "after_done") return "after_done";
  const f = t.frequency === "once" ? "weekly" : t.frequency;
  return f || "weekly";
};
const REPEAT_LABELS: Record<string, string> = {
  daily: "Daily", weekly: "Weekly", monthly: "Monthly", after_done: "After the last is done", none: "Doesn't repeat",
};

const fmtDate = (v: unknown) => {
  if (!v) return "";
  const d = new Date(v as string);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
};

/** Quiet pill-shaped button for the hover Open / Run actions. */
const pill = "inline-flex items-center gap-1 h-6 px-2 rounded-md border border-border bg-card text-xs text-muted-foreground hover:text-foreground hover:border-foreground/20";

export const TaskLibrary = forwardRef<TaskLibraryHandle, TaskLibraryProps>(({ searchQuery: outerSearch, operationalOnly = false }, ref) => {
  const { toast } = useToast();
  const { user } = useAuth();
  const isMobile = useIsMobile();
  const canAdd = usePermission("operations.tasks", "add");
  const canEdit = usePermission("operations.tasks", "edit");
  const canDelete = usePermission("operations.tasks", "delete");
  const canViewLibrary = usePermission("operations.library", "view");
  const { getCategoryInfo, categoryOptions } = useTaskTemplateCategoryOptions();

  const { data: templates = [], isLoading } = useQuery<TaskTemplate[]>({ queryKey: TEMPLATES_KEY });
  const { data: roles = [] } = useQuery<UserRole[]>({ queryKey: ["/api/roles/assignable"] });
  const { data: users = [] } = useQuery<any[]>({ queryKey: ["/api/users/assignable"] });
  const { data: projects = [] } = useQuery<any[]>({ queryKey: ["/api/projects"] });
  const { data: docs = [] } = useQuery<Doc[]>({ queryKey: ["/api/docs"], enabled: canViewLibrary });

  // ---- view state -----------------------------------------------------------
  const [kindChoice, setKind] = useState<Kind>(() =>
    new URLSearchParams(window.location.search).get("view") === "operational" ? "operational" : "all");
  const kind: Kind = operationalOnly ? "operational" : kindChoice;
  const [ownSearch, setOwnSearch] = useState("");
  const search = (operationalOnly ? outerSearch : ownSearch) ?? "";
  const [filterCategory, setFilterCategory] = useState("all");
  const [filterRole, setFilterRole] = useState("all");
  const [filterActive, setFilterActive] = useState("all");
  const activeFilterCount = [filterCategory, filterRole, filterActive].filter((f) => f !== "all").length;

  // ---- lookups ----------------------------------------------------------------
  const roleById = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const userById = useMemo(() => new Map(users.map((u: any) => [u.id, u])), [users]);
  const projectById = useMemo(() => new Map(projects.map((p: any) => [p.id, p])), [projects]);
  const docById = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const businessLabel = (user as any)?.companyNickname || "Business";
  const personName = (u: any) => [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || "Someone";

  const userIdsOf = (t: TaskTemplate): string[] =>
    t.assigneeType === "user"
      ? ((t as any).assigneeUserIds?.length ? (t as any).assigneeUserIds : t.assigneeUserId ? [t.assigneeUserId] : [])
      : [];
  const assignee = (t: TaskTemplate): { names: string[]; isRole: boolean } => {
    if (t.assigneeType === "user") {
      const names = userIdsOf(t).map((id) => { const u = userById.get(id); return u ? personName(u) : null; }).filter(Boolean) as string[];
      return { names: names.length ? names : t.assigneeUserName ? [t.assigneeUserName] : [], isRole: false };
    }
    const role = t.defaultRoleId ? roleById.get(t.defaultRoleId)?.name : undefined;
    return { names: role ? [role] : [], isRole: true };
  };
  const scopeLabel = (t: TaskTemplate): { text: string; exception: boolean } => {
    if (t.scope !== "project") return { text: businessLabel, exception: false };
    if (!t.projectId) return { text: "Any project", exception: true };
    return { text: projectById.get(t.projectId)?.name ?? "A project", exception: true };
  };
  const steps = (t: TaskTemplate) => (Array.isArray(t.checklist) ? (t.checklist as unknown[]).length : 0);
  const categoryKey = (t: TaskTemplate) => (t.category ? t.category : NO_CATEGORY);
  const isOff = (t: TaskTemplate) => t.isActive === false;

  // ---- rows -------------------------------------------------------------------
  const kindCounts = {
    all: templates.length,
    tasks: templates.filter((t) => !t.isRecurringTemplate).length,
    operational: templates.filter((t) => t.isRecurringTemplate).length,
  };
  const inKind = useMemo(() => templates.filter((t) =>
    kind === "operational" ? !!t.isRecurringTemplate : kind === "tasks" ? !t.isRecurringTemplate : true), [templates, kind]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inKind.filter((t) => {
      if (q && !t.title.toLowerCase().includes(q) && !(t.description || "").toLowerCase().includes(q)) return false;
      if (filterCategory !== "all" && categoryKey(t) !== filterCategory) return false;
      if (filterRole !== "all" && t.defaultRoleId !== filterRole) return false;
      if (filterActive === "on" && isOff(t)) return false;
      if (filterActive === "off" && !isOff(t)) return false;
      return true;
    });
  }, [inKind, search, filterCategory, filterRole, filterActive]);

  // ---- mutations ------------------------------------------------------------------
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTemplateId, setModalTemplateId] = useState<string | null>(null);
  const [modalCategory, setModalCategory] = useState<string | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState<TaskTemplate[] | null>(null);
  const openNewTemplateDialog = (category?: string) => { setModalTemplateId(null); setModalCategory(category); setModalOpen(true); };
  const openTemplate = (t: TaskTemplate) => { setModalTemplateId(t.id); setModalCategory(undefined); setModalOpen(true); };

  const refreshTasks = () => queryClient.invalidateQueries({
    predicate: (q) => ["/api/tasks", "/api/notes", "/api/tasks/user"].includes(q.queryKey[0] as string),
  });

  /**
   * Patch several templates at once, optimistically: the list changes now and
   * rolls back (with a toast) if any save fails.
   */
  const patchMany = useMutation({
    mutationFn: async ({ ids, body }: { ids: string[]; body: Record<string, unknown>; toastTitle?: string }) => {
      const results = await Promise.allSettled(ids.map((id) => apiRequest(`/api/systems/task-templates/${id}`, "PATCH", body)));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) throw new Error(failed === ids.length ? "Nothing was saved." : `${failed} of ${ids.length} weren't saved.`);
    },
    onMutate: async ({ ids, body }) => {
      await queryClient.cancelQueries({ queryKey: TEMPLATES_KEY });
      const before = queryClient.getQueryData<TaskTemplate[]>(TEMPLATES_KEY);
      queryClient.setQueryData<TaskTemplate[]>(TEMPLATES_KEY, (list) =>
        (list ?? []).map((t) => (ids.includes(t.id) ? ({ ...t, ...body } as TaskTemplate) : t)));
      return { before };
    },
    onError: (e: any, _v, ctx) => {
      if (ctx?.before) queryClient.setQueryData(TEMPLATES_KEY, ctx.before);
      toast({ title: "Couldn't save that change", description: e?.message, variant: "destructive" });
    },
    onSuccess: (_d, { toastTitle }) => { if (toastTitle) toast({ title: toastTitle }); },
    onSettled: () => { queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY }); refreshTasks(); },
  });
  const setActive = (list: TaskTemplate[], isActive: boolean, quiet = false) => {
    const ids = list.filter((t) => isOff(t) === isActive).map((t) => t.id);
    if (!ids.length) return;
    patchMany.mutate({
      ids,
      body: { isActive },
      toastTitle: quiet ? undefined : `${ids.length} template${ids.length === 1 ? "" : "s"} turned ${isActive ? "on" : "off"}`,
    });
  };

  const deleteMany = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map((id) => apiRequest(`/api/systems/task-templates/${id}`, "DELETE")));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) throw new Error(`${failed} of ${ids.length} weren't deleted.`);
      return ids.length;
    },
    onSuccess: (n) => toast({ title: n === 1 ? "Template deleted" : `${n} templates deleted` }),
    onError: (e: any) => toast({ title: "Couldn't delete", description: e?.message, variant: "destructive" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY }),
  });
  const updateTasksMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/systems/task-templates/${id}/regenerate`, "POST"),
    onSuccess: (data: { generated: number }) => {
      refreshTasks();
      toast({ title: "To-dos updated", description: `Synced ${data.generated} to-dos with the template` });
    },
    onError: () => toast({ title: "Couldn't update the to-dos", variant: "destructive" }),
  });
  const generateRecurringMutation = useMutation({
    mutationFn: () => apiRequest("/api/systems/task-templates/generate-recurring", "POST"),
    onSuccess: (data: any) => {
      refreshTasks();
      toast(data.generated === 0
        ? { title: "All to-dos up to date", description: "The next 2 weeks are already made" }
        : { title: "To-dos made", description: `Created ${data.generated} to-do${data.generated === 1 ? "" : "s"}` });
    },
    onError: () => toast({ title: "Couldn't make the to-dos", variant: "destructive" }),
  });
  const applyMutation = useMutation({
    mutationFn: ({ id, projectId }: { id: string; projectId: string | null }) =>
      apiRequest(`/api/systems/task-templates/${id}/apply`, "POST", { projectId }),
    onSuccess: (task: any, { projectId }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      const where = projectId ? projectById.get(projectId)?.name ?? "the project" : businessLabel;
      toast({ title: "Task added", description: `"${task.title}" is now a task in ${where}.` });
    },
    onError: (e: any) => toast({ title: "Couldn't add the task", description: e?.message, variant: "destructive" }),
  });

  useImperativeHandle(ref, () => ({
    openNewTemplateDialog: () => openNewTemplateDialog(),
    generateRecurringTasks: () => generateRecurringMutation.mutate(),
  }));

  // ---- columns --------------------------------------------------------------------
  const runTargets = (t: TaskTemplate) => (
    <>
      <DropdownMenuItem onClick={() => applyMutation.mutate({ id: t.id, projectId: null })}>{businessLabel}</DropdownMenuItem>
      <DropdownMenuSeparator />
      {projects.filter((p: any) => !p.isArchived).map((p: any) => (
        <DropdownMenuItem key={p.id} onClick={() => applyMutation.mutate({ id: t.id, projectId: p.id })}>
          <span className="w-2 h-2 rounded-full mr-2 flex-shrink-0" style={{ backgroundColor: p.color || "#6b7280" }} />
          <span className="truncate">{p.name}</span>
        </DropdownMenuItem>
      ))}
    </>
  );

  const columns = useMemo<MoradaColumn<TaskTemplate>[]>(() => {
    const allSopEmpty = templates.length > 0 && templates.every((t) => !t.sopDocId);
    return [
      {
        id: "title", label: "Name", icon: Type, width: "flex", minWidth: 280, primary: true,
        sortValue: (t) => t.title,
        cell: (t) => (
          <>
            {t.isRecurringTemplate
              ? <Repeat className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--mdt-faint))]" aria-label="Repeats" />
              : <ListChecks className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--mdt-faint))]" aria-label="Checklist" />}
            <span className="truncate" title={t.title} data-testid={`cell-title-${t.id}`}>{t.title}</span>
          </>
        ),
      },
      {
        id: "category", label: "Category", icon: Layers, width: 118, groupedBy: "category",
        sortValue: (t) => (t.category ? getCategoryInfo(t.category)?.name || t.category : null),
        cell: (t) => {
          const info = t.category ? getCategoryInfo(t.category) : null;
          return info ? <TonePill color={info.color || undefined} className="max-w-full"><span className="truncate">{info.name}</span></TonePill> : <Dash />;
        },
      },
      {
        id: "assignee", label: "Assignee", icon: User, width: 168,
        sortValue: (t) => assignee(t).names[0] ?? null,
        cell: (t) => {
          const a = assignee(t);
          if (!a.names.length) return <Dash />;
          const text = a.names.length > 1 ? `${a.names[0].split(" ")[0]} +${a.names.length - 1}` : a.names[0];
          return (
            <span className="flex items-center gap-2 min-w-0" title={a.isRole ? `${a.names[0]} (role)` : a.names.join(", ")}>
              {a.isRole
                ? <span className="h-5 w-5 rounded-full bg-muted flex items-center justify-center flex-shrink-0"><Users className="h-3 w-3 text-muted-foreground" /></span>
                : <InitialsAvatar name={a.names[0]} />}
              <span className="truncate">{text}</span>
            </span>
          );
        },
      },
      {
        id: "repeats", label: "Repeats", icon: Repeat, width: 156,
        sortValue: (t) => compactRepeat(t) || null,
        cell: (t) => {
          const s = compactRepeat(t);
          return s ? <span className="block truncate" title={repeatSummary(draftFromTemplate(t))}>{s}</span> : <Dash />;
        },
      },
      {
        id: "scope", label: operationalOnly ? "Runs in" : "Scope", icon: FolderOpen, width: 150,
        sortValue: (t) => scopeLabel(t).text,
        cell: (t) => {
          const s = scopeLabel(t);
          // The usual answer is muted so the exceptions stand out.
          return s.exception
            ? <TonePill color="hsl(var(--primary))" className="max-w-full"><span className="truncate">{s.text}</span></TonePill>
            : <span className="block truncate text-[hsl(var(--mdt-faint))]">{s.text}</span>;
        },
      },
      {
        id: "steps", label: "Steps", icon: ListChecks, width: 72, align: "right",
        sortValue: (t) => steps(t) || null,
        cell: (t) => {
          const n = steps(t);
          return n
            ? <span className="inline-flex items-center justify-end gap-1.5"><ListChecks className="h-3.5 w-3.5 text-[hsl(var(--mdt-faint))]" />{n}</span>
            : <Dash />;
        },
      },
      {
        id: "active", label: "Active", icon: ToggleRight, width: 64, align: "center",
        sortValue: (t) => !isOff(t),
        cell: (t) => (
          <span className="flex justify-center">
            <MoradaSwitch
              checked={!isOff(t)}
              disabled={!canEdit}
              label={isOff(t)
                ? (t.isRecurringTemplate ? "Off: no new to-dos. Turn on" : "Off: hidden from Use template. Turn on")
                : (t.isRecurringTemplate ? "On: making to-dos. Turn off" : "On: offered in Use template. Turn off")}
              onChange={(next) => setActive([t], next, true)}
              testId={`switch-active-${t.id}`}
            />
          </span>
        ),
      },
      {
        id: "sop", label: "SOP", icon: BookOpen, width: 170, hiddenByDefault: true,
        sortValue: (t) => (t.sopDocId ? docById.get(t.sopDocId)?.title || null : null),
        hint: allSopEmpty ? `Empty on all ${templates.length} templates` : undefined,
        cell: (t) => {
          const d = t.sopDocId ? docById.get(t.sopDocId) : undefined;
          return d ? <span className="block truncate">{d.title || "Untitled"}</span> : <Dash />;
        },
      },
      {
        id: "createdBy", label: "Created by", icon: UserCircle, width: 150, hiddenByDefault: true,
        cell: (t) => {
          const name = t.createdByName || (t.createdBy ? (userById.get(t.createdBy) ? personName(userById.get(t.createdBy)) : "") : "");
          return name ? <span className="flex items-center gap-2 min-w-0"><InitialsAvatar name={name} /><span className="truncate">{name}</span></span> : <Dash />;
        },
      },
      {
        id: "updated", label: "Last updated", icon: Clock, width: 120, hiddenByDefault: true,
        sortValue: (t) => (t.updatedAt ? new Date(t.updatedAt) : null),
        cell: (t) => <span className="text-muted-foreground">{fmtDate(t.updatedAt) || "—"}</span>,
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates, roleById, userById, projectById, docById, businessLabel, operationalOnly, canEdit, getCategoryInfo]);

  // ---- group + sort ------------------------------------------------------------------
  const groups = useMemo<MoradaGroupOption<TaskTemplate>[]>(() => [
    {
      id: "category", label: "Category", icon: Tag,
      key: categoryKey,
      groupLabel: (k) => (k === NO_CATEGORY ? "No category" : getCategoryInfo(k)?.name || k),
      tone: (k) => (k === NO_CATEGORY ? undefined : getCategoryInfo(k)?.color || undefined),
      allKeys: () => [...categoryOptions.map((c) => c.value), NO_CATEGORY],
    },
    {
      id: "assignee", label: "Assignee", icon: User,
      key: (t) => (t.assigneeType === "user" ? userIdsOf(t)[0] ?? NOBODY : t.defaultRoleId ?? NOBODY),
      groupLabel: (k) => (k === NOBODY ? "Unassigned" : userById.get(k) ? personName(userById.get(k)) : roleById.get(k)?.name ?? "Someone"),
    },
    {
      id: "repeats", label: "Repeats", icon: Repeat,
      key: repeatBucket,
      groupLabel: (k) => REPEAT_LABELS[k] ?? k,
      tone: (k) => (k === "none" ? undefined : "hsl(var(--primary))"),
      allKeys: () => ["daily", "weekly", "monthly", "after_done", "none"],
    },
    {
      id: "active", label: "Active", icon: ToggleRight,
      key: (t) => (isOff(t) ? "off" : "on"),
      groupLabel: (k) => (k === "on" ? "On" : "Off"),
      tone: (k) => (k === "on" ? "hsl(var(--mdt-on))" : undefined),
      allKeys: () => ["on", "off"],
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [categoryOptions, getCategoryInfo, userById, roleById]);

  const sorts = useMemo<MoradaSortOption<TaskTemplate>[]>(() => [
    { id: "name", label: "Name A–Z", icon: ArrowDownAZ, columnId: "title", compare: (a, b) => a.title.localeCompare(b.title) },
    { id: "steps", label: "Most steps", icon: ListOrdered, columnId: "steps", descending: true, compare: (a, b) => steps(b) - steps(a) || a.title.localeCompare(b.title) },
    {
      id: "updated", label: "Recently updated", icon: CalendarClock, columnId: "updated", descending: true,
      compare: (a, b) => new Date(b.updatedAt as any).getTime() - new Date(a.updatedAt as any).getTime(),
    },
  ], []);

  const storageKey = operationalOnly ? "operational-tasks" : "task-templates";
  const state = useMoradaTableState({
    storageKey, viewKey: kind, columns, defaultGroupBy: "category", defaultSortBy: "name",
  });
  const [groupSortOpen, setGroupSortOpen] = useState<"group" | "sort" | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);

  // ---- bulk actions ------------------------------------------------------------------
  const pickerItem = "flex w-full items-center gap-2 h-8 px-2 rounded text-[13px] hover:bg-muted text-left";
  const bulkActions: MoradaBulkAction<TaskTemplate>[] = [
    ...(canEdit ? [
      { id: "on", label: "Turn On", icon: Power, run: (rs: TaskTemplate[]) => setActive(rs, true) },
      { id: "off", label: "Turn Off", icon: PowerOff, run: (rs: TaskTemplate[]) => setActive(rs, false) },
      {
        id: "category", label: "Category", icon: Tag,
        renderPicker: (rs: TaskTemplate[], close: () => void) => (
          <div className="max-h-72 overflow-y-auto">
            {categoryOptions.map((c) => (
              <button key={c.value} type="button" className={pickerItem} onClick={() => {
                patchMany.mutate({ ids: rs.map((t) => t.id), body: { category: c.value }, toastTitle: `Moved to ${c.label}` }); close();
              }}>
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.color || "#6B7280" }} />{c.label}
              </button>
            ))}
            <button type="button" className={pickerItem} onClick={() => {
              patchMany.mutate({ ids: rs.map((t) => t.id), body: { category: "" }, toastTitle: "Category cleared" }); close();
            }}>
              <X className="h-3 w-3 text-muted-foreground" />No category
            </button>
          </div>
        ),
      },
      {
        id: "assignee", label: "Assignee", icon: User,
        renderPicker: (rs: TaskTemplate[], close: () => void) => (
          <div className="max-h-72 overflow-y-auto">
            {users.filter((u: any) => u.isActive !== false && (!u.userCategory || u.userCategory === "team")).map((u: any) => (
              <button key={u.id} type="button" className={pickerItem} onClick={() => {
                patchMany.mutate({
                  ids: rs.map((t) => t.id),
                  body: { assigneeType: "user", assigneeUserIds: [u.id], assigneeUserId: u.id },
                  toastTitle: `Assigned to ${personName(u)}`,
                });
                close();
              }}>
                <InitialsAvatar name={personName(u)} /><span className="truncate">{personName(u)}</span>
              </button>
            ))}
          </div>
        ),
      },
    ] : []),
    ...(canDelete ? [{ id: "delete", label: "Delete", icon: Trash2, destructive: true, run: (rs: TaskTemplate[]) => setConfirmDelete(rs) }] : []),
  ];

  // ---- render ---------------------------------------------------------------------
  const emptyText = kindCounts[kind] === 0
    ? kind === "operational"
      ? "No repeating tasks yet. Make a template and turn on Repeat to have it make to-dos by itself."
      : "No task templates yet. Make one for a job you do again and again, like preparing contract documents."
    : "Nothing matches your search or filters.";

  const tabs = [
    { id: "all", label: "All", count: kindCounts.all, hint: "Every task template" },
    { id: "tasks", label: "Templates", count: kindCounts.tasks, hint: "Tasks you add to a job: Use template, Add Task ▾ on a task list, or a workflow" },
    { id: "operational", label: "Operational", count: kindCounts.operational, hint: "Templates with Repeat on: they make their own to-dos and show in the Default Diary" },
  ];
  const groupLabel = state.groupBy === "none" ? "None" : groups.find((g) => g.id === state.groupBy)?.label ?? "";

  const filterPanel = (
    <div className="p-3 space-y-2.5">
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Category</Label>
        <Select value={filterCategory} onValueChange={(v) => v && setFilterCategory(v)}>
          <SelectTrigger className="h-8 text-[13px]" data-testid="filter-category"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            <SelectItem value={NO_CATEGORY}>No category</SelectItem>
            {categoryOptions.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Role</Label>
        <Select value={filterRole} onValueChange={(v) => v && setFilterRole(v)}>
          <SelectTrigger className="h-8 text-[13px]" data-testid="filter-role"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            {roles.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Active</Label>
        <Select value={filterActive} onValueChange={(v) => v && setFilterActive(v)}>
          <SelectTrigger className="h-8 text-[13px]" data-testid="filter-active"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">On and off</SelectItem>
            <SelectItem value="on">On</SelectItem>
            <SelectItem value="off">Off</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {activeFilterCount > 0 && (
        <button
          type="button"
          onClick={() => { setFilterCategory("all"); setFilterRole("all"); setFilterActive("all"); }}
          className="text-xs text-primary hover:underline flex items-center gap-1"
          data-testid="button-clear-filters"
        >
          <X className="h-3 w-3" />Clear filters
        </button>
      )}
    </div>
  );
  const filterButton = (
    <Popover open={filterOpen} onOpenChange={setFilterOpen}>
      <PopoverTrigger asChild>
        <ToolbarButton icon={Filter} label="Filter" active={activeFilterCount > 0} badge={activeFilterCount} bordered={isMobile} data-testid="button-filter-templates" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="end">{filterPanel}</PopoverContent>
    </Popover>
  );
  const groupSortPanel = <GroupSortPanel groups={groups} sorts={sorts} state={state} columns={columns} />;

  return (
    <div className="mdt-scope flex flex-col h-full min-h-0" data-testid="task-library">
      {/* Toolbar */}
      {isMobile ? (
        <div className="sticky top-0 z-10 bg-card px-4 pt-2 flex-shrink-0">
          <div className="flex items-center gap-2">
            {!operationalOnly && <ToolbarSearch alwaysOpen value={ownSearch} onChange={setOwnSearch} placeholder="Search" className="flex-1 min-w-0" />}
            {filterButton}
            <ResponsivePanel
              open={groupSortOpen === "group"}
              onOpenChange={(o) => setGroupSortOpen(o ? "group" : null)}
              title="Group & sort"
              trigger={<ToolbarButton icon={Layers} label="Group" bordered data-testid="button-group-templates" />}
            >
              {groupSortPanel}
            </ResponsivePanel>
          </div>
          {!operationalOnly && <MoradaViewTabs tabs={tabs} active={kind} onChange={(id) => setKind(id as Kind)} className="mt-3 border-b border-border" />}
        </div>
      ) : (
        <div className="flex items-end gap-2 border-b border-border flex-shrink-0 px-8">
          {!operationalOnly ? (
            <MoradaViewTabs tabs={tabs} active={kind} onChange={(id) => setKind(id as Kind)} />
          ) : (
            <span className="text-xs text-muted-foreground pb-2.5">
              {rows.length} of {kindCounts.operational} · each makes a fresh to-do on its days and shows in the Default Diary
            </span>
          )}
          <div className="flex-1" />
          <div className="flex items-center gap-0.5 pb-1.5">
            {filterButton}
            <ResponsivePanel
              open={groupSortOpen === "group"}
              onOpenChange={(o) => setGroupSortOpen(o ? "group" : null)}
              title="Group & sort"
              trigger={<ToolbarButton icon={Layers} label={`Group: ${groupLabel}`} data-testid="button-group-templates" />}
              testId="panel-group-sort"
            >
              {groupSortPanel}
            </ResponsivePanel>
            <ResponsivePanel
              open={groupSortOpen === "sort"}
              onOpenChange={(o) => setGroupSortOpen(o ? "sort" : null)}
              title="Group & sort"
              trigger={<ToolbarButton icon={ArrowDownAZ} label="Sort" data-testid="button-sort-templates" />}
            >
              {groupSortPanel}
            </ResponsivePanel>
            <ResponsivePanel
              open={state.propertiesOpen}
              onOpenChange={state.setPropertiesOpen}
              title="Properties"
              trigger={<ToolbarButton icon={SlidersHorizontal} label="Properties" data-testid="button-properties-templates" />}
              testId="panel-properties"
            >
              <PropertiesPanel columns={columns} state={state} />
            </ResponsivePanel>
            {!operationalOnly && <ToolbarSearch value={ownSearch} onChange={setOwnSearch} placeholder="Search templates" />}
            {!operationalOnly && canAdd && (
              <button
                type="button"
                className="ml-2 inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-primary text-primary-foreground text-[13px] font-medium hover:bg-primary/90 whitespace-nowrap"
                onClick={() => openNewTemplateDialog()}
                data-testid="button-new-template"
              >
                <Plus className="h-3.5 w-3.5" />New template
              </button>
            )}
          </div>
        </div>
      )}

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"}>
        {isLoading ? (
          <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div>
        ) : (
          <MoradaDataTable
            rows={rows}
            rowKey={(t) => t.id}
            columns={columns}
            state={state}
            groups={groups}
            sorts={sorts}
            onRowClick={openTemplate}
            rowMuted={isOff}
            testId="templates-table"
            addLabel={state.groupBy === "none" ? "New template" : "Add template"}
            onAdd={canAdd ? (k) => openNewTemplateDialog(state.groupBy === "category" && k && k !== NO_CATEGORY ? k : undefined) : undefined}
            hoverActions={(t) => (
              <>
                <button type="button" className={pill} onClick={() => openTemplate(t)} data-testid={`button-open-${t.id}`}>
                  <ExternalLink className="h-3 w-3" />Open
                </button>
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className={pill} data-testid={`button-run-${t.id}`} title={t.isRecurringTemplate ? "Make a to-do now" : "Use template"}>
                      <Play className="h-3 w-3" />Run
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-60 max-h-80 overflow-y-auto">{runTargets(t)}</DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
            rowMenu={(t) => (
              <>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger data-testid="menu-use-template">
                    <PlayCircle className="h-4 w-4 mr-2" />
                    {t.isRecurringTemplate ? "Make a to-do now" : "Use template"}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-60 max-h-80 overflow-y-auto">{runTargets(t)}</DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onClick={() => openTemplate(t)} data-testid="menu-edit-template">
                  <Edit className="h-4 w-4 mr-2" />Edit
                </DropdownMenuItem>
                {canEdit && (
                  <DropdownMenuItem onClick={() => setActive([t], isOff(t))}>
                    {isOff(t) ? <><Power className="h-4 w-4 mr-2" />Turn on</> : <><PowerOff className="h-4 w-4 mr-2" />Turn off</>}
                  </DropdownMenuItem>
                )}
                {canEdit && t.isRecurringTemplate && (
                  <DropdownMenuItem onClick={() => updateTasksMutation.mutate(t.id)} data-testid="menu-update-tasks">
                    <RefreshCw className="h-4 w-4 mr-2" />Update its to-dos
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setConfirmDelete([t])} className="text-destructive" data-testid="menu-delete-template">
                      <Trash2 className="h-4 w-4 mr-2" />Delete
                    </DropdownMenuItem>
                  </>
                )}
              </>
            )}
            bulkActions={bulkActions}
            mobileCard={{
              icon: (t) => t.isRecurringTemplate
                ? <Repeat className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--mdt-faint))]" />
                : <ListChecks className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--mdt-faint))]" />,
              title: (t) => t.title,
              trailing: (t) => (
                <MoradaSwitch checked={!isOff(t)} disabled={!canEdit} label={isOff(t) ? "Turn on" : "Turn off"} onChange={(next) => setActive([t], next, true)} size="md" testId={`switch-active-m-${t.id}`} />
              ),
              meta: (t) => {
                const a = assignee(t);
                const who = a.names.length ? a.names[0].split(" ")[0] : "Unassigned";
                const n = steps(t);
                const info = state.groupBy !== "category" && t.category ? getCategoryInfo(t.category) : null;
                return (
                  <>
                    {info && <TonePill color={info.color || undefined} className="flex-shrink-0">{info.name}</TonePill>}
                    {a.names.length > 0 && !a.isRole && <InitialsAvatar name={a.names[0]} size={16} />}
                    <span className="truncate">{[who, compactRepeat(t) || "No repeat", n ? `${n} step${n === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}</span>
                  </>
                );
              },
            }}
            emptyState={
              <div data-testid="text-no-templates">
                {emptyText}
                {kindCounts[kind] === 0 && canAdd && (
                  <div className="mt-3">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-primary text-primary-foreground text-[13px] font-medium"
                      onClick={() => openNewTemplateDialog()}
                    >
                      <Plus className="h-3.5 w-3.5" />New template
                    </button>
                  </div>
                )}
              </div>
            }
          />
        )}
      </div>

      <TaskTemplateModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        templateId={modalTemplateId}
        defaultRepeat={kind === "operational"}
        defaultCategory={modalCategory}
      />

      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmDelete?.length === 1 ? `Delete "${confirmDelete[0].title}"?` : `Delete ${confirmDelete?.length} templates?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete?.length === 1 ? "The template goes." : "The templates go."} Tasks already made from {confirmDelete?.length === 1 ? "it" : "them"} stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (confirmDelete) deleteMany.mutate(confirmDelete.map((t) => t.id)); setConfirmDelete(null); }}
              data-testid="button-confirm-delete"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
});

TaskLibrary.displayName = "TaskLibrary";
