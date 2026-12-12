/**
 * The task template list, on the shared DataTable.
 *
 * Every task template lives here. One switch on the template (Repeat) splits them:
 *  - "tasks": Repeat off. Added to a job by hand (Use template, or Add Task ▾
 *    on a task list) or by a workflow.
 *  - "operational": Repeat on. They make their own to-dos and show in the
 *    Default Diary.
 *
 * Two homes:
 *  - The Task templates page: All / Templates / Operational tabs, search,
 *    filter, columns and New in one header row (the Purchase Orders look).
^ *  - Operations → Repeating tasks (`operationalOnly`): just the repeating
 *    ones. Operations' own header has the search and New buttons.
 */
import { useMemo, useState, useImperativeHandle, forwardRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { type ColumnDef } from "@tanstack/react-table";
import {
  BookOpen, CheckSquare, Columns3, Edit, Filter, MoreVertical, PlayCircle, Plus, Power, PowerOff,
  RefreshCw, Repeat, Search, Trash2, User, Users, X,
} from "lucide-react";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { usePermission } from "@/hooks/use-permission";
import { useTaskTemplateCategoryOptions } from "@/hooks/useTaskTemplateCategoryOptions";
import { DataTable, DataTableColumnPicker, type DataTableColumnMeta } from "@/components/data-table/DataTable";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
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
import type { TaskTemplate, TaskTemplateStatus, UserRole, Doc } from "@shared/schema";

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

const btn = "h-6 w-6 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-center relative flex-shrink-0";
const btnOn = "bg-primary/10 text-primary border-primary/30";

export const TaskLibrary = forwardRef<TaskLibraryHandle, TaskLibraryProps>(({ searchQuery: outerSearch, operationalOnly = false }, ref) => {
  const { toast } = useToast();
  const { user } = useAuth();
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
  const { data: templateStatuses = [] } = useQuery<TaskTemplateStatus[]>({ queryKey: ["/api/task-template-statuses"] });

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
  const statusById = useMemo(() => new Map(templateStatuses.map((s) => [s.id, s])), [templateStatuses]);
  const businessLabel = (user as any)?.companyNickname || "Business";

  const assigneeLabel = (t: TaskTemplate): { text: string; isRole: boolean } => {
    if (t.assigneeType === "user") {
      const ids: string[] = (t as any).assigneeUserIds?.length ? (t as any).assigneeUserIds : t.assigneeUserId ? [t.assigneeUserId] : [];
      const names = ids.map((id) => {
        const u = userById.get(id);
        return u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : null;
      }).filter(Boolean) as string[];
      return { text: names.join(", ") || t.assigneeUserName || "", isRole: false };
    }
    return { text: t.defaultRoleId ? roleById.get(t.defaultRoleId)?.name ?? "" : "", isRole: true };
  };
  const useInLabel = (t: TaskTemplate) => {
    if (t.scope !== "project") return businessLabel;
    if (!t.projectId) return "Any project";
    return projectById.get(t.projectId)?.name ?? "A project";
  };
  const repeatLabel = (t: TaskTemplate) => (t.isRecurringTemplate ? repeatSummary(draftFromTemplate(t)) : "");
  const checklistCount = (t: TaskTemplate) => (Array.isArray(t.checklist) ? (t.checklist as unknown[]).length : 0);
  const categoryKey = (t: TaskTemplate) => (t.category ? t.category : NO_CATEGORY);
  // On/off only means something for a repeating template: Off pauses its
  // to-dos. A template that doesn't repeat is always usable, whatever its
  // stored flag says (it may be left over from when it used to repeat).
  const isPaused = (t: TaskTemplate) => !!t.isRecurringTemplate && t.isActive === false;

  // ---- rows -------------------------------------------------------------------
  const kindCounts = {
    all: templates.length,
    tasks: templates.filter((t) => !t.isRecurringTemplate).length,
    operational: templates.filter((t) => t.isRecurringTemplate).length,
  };
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((t) => {
      if (kind === "operational" && !t.isRecurringTemplate) return false;
      if (kind === "tasks" && t.isRecurringTemplate) return false;
      if (q && !t.title.toLowerCase().includes(q) && !(t.description || "").toLowerCase().includes(q)) return false;
      if (filterCategory !== "all" && categoryKey(t) !== filterCategory) return false;
      if (filterRole !== "all" && t.defaultRoleId !== filterRole) return false;
      if (filterActive === "on" && (!t.isRecurringTemplate || isPaused(t))) return false;
      if (filterActive === "off" && !isPaused(t)) return false;
      return true;
    });
  }, [templates, kind, search, filterCategory, filterRole, filterActive]);

  // Group by category only when categories are in use; a lone "No category"
  // header over every row says nothing.
  const usesCategories = templates.some((t) => t.category);
  const groupBy = usesCategories
    ? {
        key: categoryKey,
        order: [...categoryOptions.map((c) => c.value), NO_CATEGORY],
        label: (k: string) => (k === NO_CATEGORY ? "No category" : getCategoryInfo(k)?.name || k),
      }
    : undefined;

  // ---- actions ------------------------------------------------------------------
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTemplateId, setModalTemplateId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TaskTemplate | null>(null);
  const openNewTemplateDialog = () => { setModalTemplateId(null); setModalOpen(true); };
  const openTemplate = (t: TaskTemplate) => { setModalTemplateId(t.id); setModalOpen(true); };

  const refreshTasks = () => queryClient.invalidateQueries({
    predicate: (q) => ["/api/tasks", "/api/notes", "/api/tasks/user"].includes(q.queryKey[0] as string),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/systems/task-templates/${id}`, "DELETE"),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY }); toast({ title: "Template deleted" }); },
    onError: () => toast({ title: "Couldn't delete the template", variant: "destructive" }),
  });
  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      apiRequest(`/api/systems/task-templates/${id}`, "PATCH", { isActive }),
    onSuccess: (_d, { isActive }) => {
      queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
      toast({ title: isActive ? "Repeating task switched on" : "Repeating task switched off" });
    },
    onError: () => toast({ title: "Couldn't change that", variant: "destructive" }),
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
    openNewTemplateDialog,
    generateRecurringTasks: () => generateRecurringMutation.mutate(),
  }));

  // ---- columns --------------------------------------------------------------------
  const storageKey = operationalOnly ? "operational-tasks" : "task-templates";
  // First visit: save the default-hidden columns, so the Columns picker
  // (which reads the saved list) agrees with what the table shows.
  useState(() => {
    const key = `buildpro_table_hidden_${storageKey}`;
    try {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ category: false, templateStatus: false }));
    } catch {}
    return null;
  });
  const columns = useMemo<ColumnDef<TaskTemplate, unknown>[]>(() => [
    {
      id: "title",
      header: "Name",
      accessorFn: (t) => t.title,
      cell: ({ row }) => {
        const t = row.original;
        return (
          <span className="flex items-center gap-2 min-w-0" data-testid={`cell-title-${t.id}`}>
            {t.isRecurringTemplate
              ? <Repeat className="h-3.5 w-3.5 text-primary flex-shrink-0" aria-label="Repeats" />
              : <CheckSquare className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />}
            <span className={`truncate text-sm ${isPaused(t) ? "text-muted-foreground" : "font-medium"}`}>{t.title}</span>
          </span>
        );
      },
      size: 320,
      meta: { defaultWidth: 320, flex: true, headerLabel: "Name", pinned: true } satisfies DataTableColumnMeta,
    },
    {
      id: "assignee",
      header: "Assignee",
      accessorFn: (t) => assigneeLabel(t).text,
      cell: ({ row }) => {
        const a = assigneeLabel(row.original);
        if (!a.text) return <span className="text-xs text-muted-foreground/60">Unassigned</span>;
        const Icon = a.isRole ? Users : User;
        return (
          <span className="flex items-center gap-1.5 text-xs min-w-0">
            <Icon className="h-3 w-3 text-muted-foreground flex-shrink-0" />
            <span className="truncate">{a.text}</span>
            {a.isRole && <span className="text-muted-foreground flex-shrink-0">· role</span>}
          </span>
        );
      },
      size: 180,
      meta: { defaultWidth: 180, headerLabel: "Assignee" } satisfies DataTableColumnMeta,
    },
    {
      id: "repeats",
      header: "Repeats",
      accessorFn: (t) => repeatLabel(t),
      cell: ({ row }) => {
        const label = repeatLabel(row.original);
        return label
          ? <span className="text-xs truncate">{label}</span>
          : <span className="text-xs text-muted-foreground/60">—</span>;
      },
      size: 190,
      meta: { defaultWidth: 190, headerLabel: "Repeats" } satisfies DataTableColumnMeta,
    },
    {
      id: "useIn",
      header: operationalOnly ? "Runs in" : "Use in",
      accessorFn: (t) => useInLabel(t),
      cell: ({ row }) => <span className="text-xs truncate text-muted-foreground">{useInLabel(row.original)}</span>,
      size: 160,
      meta: { defaultWidth: 160, headerLabel: operationalOnly ? "Runs in" : "Use in" } satisfies DataTableColumnMeta,
    },
    {
      id: "steps",
      header: "Steps",
      accessorFn: (t) => checklistCount(t),
      cell: ({ row }) => {
        const n = checklistCount(row.original);
        return n
          ? <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><CheckSquare className="h-3 w-3" />{n}</span>
          : <span className="text-xs text-muted-foreground/60">—</span>;
      },
      size: 80,
      meta: { defaultWidth: 80, headerLabel: "Steps" } satisfies DataTableColumnMeta,
    },
    {
      id: "sop",
      header: "SOP",
      accessorFn: (t) => (t.sopDocId ? docById.get(t.sopDocId)?.title ?? "" : ""),
      cell: ({ row }) => {
        const d = row.original.sopDocId ? docById.get(row.original.sopDocId) : undefined;
        return d
          ? <span className="flex items-center gap-1.5 text-xs min-w-0"><BookOpen className="h-3 w-3 text-muted-foreground flex-shrink-0" /><span className="truncate">{d.title || "Untitled"}</span></span>
          : <span className="text-xs text-muted-foreground/60">—</span>;
      },
      size: 170,
      meta: { defaultWidth: 170, headerLabel: "SOP" } satisfies DataTableColumnMeta,
    },
    {
      id: "category",
      header: "Category",
      accessorFn: (t) => getCategoryInfo(t.category)?.name || "",
      cell: ({ row }) => {
        const info = row.original.category ? getCategoryInfo(row.original.category) : undefined;
        if (!info) return <span className="text-xs text-muted-foreground/60">—</span>;
        return (
          <span className="inline-flex items-center gap-1.5 text-xs min-w-0">
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: info.color || "#6B7280" }} />
            <span className="truncate">{info.name}</span>
          </span>
        );
      },
      size: 140,
      // The rows are already grouped by category.
      meta: { defaultWidth: 140, headerLabel: "Category", defaultHidden: true } satisfies DataTableColumnMeta,
    },
    {
      id: "templateStatus",
      header: "Template status",
      accessorFn: (t) => statusById.get((t as any).statusId)?.name ?? "",
      cell: ({ row }) => {
        const st = statusById.get((row.original as any).statusId);
        if (!st) return <span className="text-xs text-muted-foreground/60">—</span>;
        return (
          <span className="inline-flex items-center h-5 px-2 rounded-full text-xs" style={{ backgroundColor: `${st.color}22`, color: st.color ?? undefined }}>
            {st.name}
          </span>
        );
      },
      size: 130,
      meta: { defaultWidth: 130, headerLabel: "Template status", defaultHidden: true } satisfies DataTableColumnMeta,
    },
    {
      id: "active",
      header: "On",
      accessorFn: (t) => (!t.isRecurringTemplate ? -1 : isPaused(t) ? 0 : 1),
      cell: ({ row }) => !row.original.isRecurringTemplate
        ? <span className="text-xs text-muted-foreground" title="Only repeating tasks switch on and off">—</span>
        : isPaused(row.original)
        ? <span className="inline-flex items-center h-5 px-2 rounded-full text-xs bg-muted text-muted-foreground">Off</span>
        : <span className="inline-flex items-center h-5 px-2 rounded-full text-xs bg-status-success-bg text-status-success">On</span>,
      size: 70,
      meta: { defaultWidth: 70, headerLabel: "On / off" } satisfies DataTableColumnMeta,
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      cell: ({ row }) => {
        const t = row.original;
        return (
          <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="h-6 w-6 rounded-md hover-elevate flex items-center justify-center" data-testid={`template-menu-${t.id}`} aria-label="Template actions">
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger data-testid="menu-use-template">
                    <PlayCircle className="h-4 w-4 mr-2" />
                    {t.isRecurringTemplate ? "Make a to-do now" : "Use template"}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-60 max-h-80 overflow-y-auto">
                    <DropdownMenuItem onClick={() => applyMutation.mutate({ id: t.id, projectId: null })}>{businessLabel}</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {projects.filter((p: any) => !p.isArchived).map((p: any) => (
                      <DropdownMenuItem key={p.id} onClick={() => applyMutation.mutate({ id: t.id, projectId: p.id })}>
                        <span className="w-2 h-2 rounded-full mr-2 flex-shrink-0" style={{ backgroundColor: p.color || "#6b7280" }} />
                        <span className="truncate">{p.name}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onClick={() => openTemplate(t)} data-testid="menu-edit-template">
                  <Edit className="h-4 w-4 mr-2" />Edit
                </DropdownMenuItem>
                {canEdit && t.isRecurringTemplate && (
                  <DropdownMenuItem onClick={() => toggleActiveMutation.mutate({ id: t.id, isActive: t.isActive === false })}>
                    {t.isActive === false ? <><Power className="h-4 w-4 mr-2" />Switch on</> : <><PowerOff className="h-4 w-4 mr-2" />Switch off</>}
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
                    <DropdownMenuItem onClick={() => setConfirmDelete(t)} className="text-destructive" data-testid="menu-delete-template">
                      <Trash2 className="h-4 w-4 mr-2" />Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
      size: 44,
      meta: { defaultWidth: 44 } satisfies DataTableColumnMeta,
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [roleById, userById, projectById, docById, statusById, projects, businessLabel, operationalOnly, canEdit, canDelete, getCategoryInfo]);

  const pickerColumns = columns
    .filter((c) => c.id !== "actions")
    .map((c) => {
      const meta = (c.meta as DataTableColumnMeta | undefined) ?? {};
      return { id: c.id as string, label: meta.headerLabel ?? (c.id as string), pinned: !!meta.pinned };
    });

  // ---- render ---------------------------------------------------------------------
  const emptyText = kindCounts[kind] === 0
    ? kind === "operational"
      ? "No repeating tasks yet. Make a template and turn on Repeat to have it make to-dos by itself."
      : "No task templates yet. Make one for a job you do again and again, like preparing contract documents."
    : "Nothing matches your search or filters.";

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* One header row: view tabs + tools (the Purchase Orders look) */}
      <div className="bg-background flex items-center px-3 gap-2 border-b border-border flex-shrink-0 min-h-9">
        {!operationalOnly ? (
          <div className="flex items-center gap-1 overflow-x-auto" role="tablist" data-testid="tabs-task-kind">
            {([
              { id: "all", label: "All", hint: "Every task template" },
              { id: "tasks", label: "Templates", hint: "Tasks you add to a job: Use template, Add Task ▾ on a task list, or a workflow" },
              { id: "operational", label: "Repeating", hint: "Templates with Repeat on: they make their own to-dos and show in the Default Diary" },
            ] as const).map((t) => {
              const on = kind === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  title={t.hint}
                  onClick={() => setKind(t.id)}
                  className={`relative flex items-center gap-1.5 px-3 py-2 text-xs transition-colors flex-shrink-0 bg-transparent border-0 ${on ? "text-primary font-semibold" : "text-muted-foreground hover:text-foreground font-medium"}`}
                  data-testid={`tab-task-kind-${t.id}`}
                >
                  <span>{t.label}</span>
                  <span className={`text-[11px] tabular-nums ${on ? "text-primary" : "text-muted-foreground"}`}>{kindCounts[t.id]}</span>
                  {on && <div className="absolute -bottom-px left-0 right-0 h-0.5 bg-primary" />}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground py-2">
            {rows.length} of {kindCounts.operational} · each makes a fresh to-do on its days and shows in the Default Diary
          </span>
        )}

        <div className="flex-1" />

        {!operationalOnly && (
          <Popover>
            <PopoverTrigger asChild>
              <button className={`${btn} ${ownSearch ? btnOn : ""}`} data-testid="button-search-templates" title="Search">
                <Search className="w-3 h-3" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-2" align="end">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
                <Input
                  autoFocus
                  placeholder="Search task templates..."
                  value={ownSearch}
                  onChange={(e) => setOwnSearch(e.target.value)}
                  className="pl-7 pr-2 h-7 text-xs"
                  data-testid="input-search-task-templates"
                />
              </div>
            </PopoverContent>
          </Popover>
        )}

        <Popover>
          <PopoverTrigger asChild>
            <button className={`${btn} ${activeFilterCount ? btnOn : ""}`} data-testid="button-filter-templates" title="Filter">
              <Filter className="w-3 h-3" />
              {activeFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-primary text-white text-[9px] leading-[14px] font-semibold">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-3 space-y-2.5" align="end">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Category</Label>
              <Select value={filterCategory} onValueChange={(v) => v && setFilterCategory(v)}>
                <SelectTrigger className="h-7 text-xs" data-testid="filter-category"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  <SelectItem value={NO_CATEGORY}>No category</SelectItem>
                  {categoryOptions.map((c) => (
                    <SelectItem key={c.value} value={c.value}>{"  ".repeat(c.depth || 0)}{c.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Role</Label>
              <Select value={filterRole} onValueChange={(v) => v && setFilterRole(v)}>
                <SelectTrigger className="h-7 text-xs" data-testid="filter-role"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All roles</SelectItem>
                  {roles.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Repeating: on / off</Label>
              <Select value={filterActive} onValueChange={(v) => v && setFilterActive(v)}>
                <SelectTrigger className="h-7 text-xs" data-testid="filter-active"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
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
          </PopoverContent>
        </Popover>

        <Popover>
          <PopoverTrigger asChild>
            <button className={btn} data-testid="button-columns-templates" title="Columns">
              <Columns3 className="w-3 h-3" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-56 p-3" align="end">
            <DataTableColumnPicker storageKey={storageKey} columns={pickerColumns} />
          </PopoverContent>
        </Popover>

        {!operationalOnly && canAdd && (
          <>
            <div className="w-px h-4 bg-border mx-1" />
            <button
              type="button"
              className="h-6 w-auto px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5 flex-shrink-0"
              onClick={openNewTemplateDialog}
              data-testid="button-new-template"
            >
              <Plus className="w-3 h-3" />
              <span>New template</span>
            </button>
          </>
        )}
      </div>

      <div className="flex-1 min-h-0">
        {isLoading ? (
          <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div>
        ) : (
          <DataTable
            data={rows}
            columns={columns}
            storageKey={storageKey}
            rowKey={(t) => t.id}
            onRowClick={openTemplate}
            groupBy={groupBy}
            rowClassName={(t) => (isPaused(t) ? "opacity-60" : "")}
            emptyState={
              <div className="py-12 text-center text-sm text-muted-foreground" data-testid="text-no-templates">
                {emptyText}
                {kindCounts[kind] === 0 && canAdd && (
                  <div className="mt-3">
                    <button
                      type="button"
                      className="h-6 px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 inline-flex items-center gap-0.5"
                      onClick={openNewTemplateDialog}
                    >
                      <Plus className="w-3 h-3" />New template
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
      />

      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{confirmDelete?.title}"?</AlertDialogTitle>
            <AlertDialogDescription>
              The template goes. Tasks already made from it stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (confirmDelete) deleteMutation.mutate(confirmDelete.id); setConfirmDelete(null); }}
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
