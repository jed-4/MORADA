import { useState, useImperativeHandle, forwardRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { 
  Plus, 
  MoreVertical, 
  Trash2, 
  Edit, 
  Power,
  PowerOff,
  X,
  Link,
  CheckSquare,
  Target,
  Calendar as CalendarIcon,
  RefreshCw,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  PlayCircle,
  GripVertical,
  BookOpen,
  SlidersHorizontal,
} from "lucide-react";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { format } from "date-fns";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useTaskTemplateCategoryOptions } from "@/hooks/useTaskTemplateCategoryOptions";
import { useTaskStatusOptions } from "@/hooks/useTaskStatusOptions";
import { UserSelect } from "@/components/UserSelect";
import type { TaskTemplate, TaskTemplateStatus, UserRole, Doc } from "@shared/schema";
import { usePermission } from "@/hooks/use-permission";
import { useLocation } from "wouter";
import TaskTemplateModal from "@/components/TaskTemplateModal";

const DAYS_OF_WEEK = [
  { value: 0, label: "Sun", fullLabel: "Sunday" },
  { value: 1, label: "Mon", fullLabel: "Monday" },
  { value: 2, label: "Tue", fullLabel: "Tuesday" },
  { value: 3, label: "Wed", fullLabel: "Wednesday" },
  { value: 4, label: "Thu", fullLabel: "Thursday" },
  { value: 5, label: "Fri", fullLabel: "Friday" },
  { value: 6, label: "Sat", fullLabel: "Saturday" },
];

export interface TaskLibraryHandle {
  openNewTemplateDialog: () => void;
  generateRecurringTasks: () => void;
}

interface TaskLibraryProps {
  searchQuery?: string;
  /** Operations → Operational tasks: only templates with Repeat on, no view tabs. */
  operationalOnly?: boolean;
}

export const TaskLibrary = forwardRef<TaskLibraryHandle, TaskLibraryProps>(({ searchQuery, operationalOnly = false }, ref) => {
  const [showDialog, setShowDialog] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<TaskTemplate | null>(null);
  const { toast } = useToast();
  const { user } = useAuth();
  const { categoryOptions, getCategoryInfo } = useTaskTemplateCategoryOptions();
  const { statusOptions: taskStatusOptions } = useTaskStatusOptions();
  const { data: templateStatusesAll = [] } = useQuery<TaskTemplateStatus[]>({ queryKey: ["/api/task-template-statuses"] });
  const templateStatuses = templateStatusesAll
    .filter((st) => st.isActive !== false)
    .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  const templateStatusById = new Map(templateStatusesAll.map((st) => [st.id, st]));
  const defaultTemplateStatusId = templateStatuses.find((st) => st.isDefault)?.id || "";
  

  /**
   * Every task template lives here. One switch on the template (Repeat)
   * splits them:
   *  - "tasks": Repeat off. Added to a job by hand (Use template, or New task
   *    on a task list) or by a workflow, e.g. when a project reaches a stage.
   *  - "operational": Repeat on. They make their own to-dos and show in the
   *    Default Diary. This view is just the templates with Repeat on.
   * The Task templates page opens on All (or Operational with
   * ?view=operational); Operations → Operational tasks shows only those.
   */
  const [kindChoice, setKind] = useState<"all" | "tasks" | "operational">(() =>
    new URLSearchParams(window.location.search).get("view") === "operational" ? "operational" : "all");
  const kind = operationalOnly ? "operational" : kindChoice;

  // Filter state
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [filterRole, setFilterRole] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterActive, setFilterActive] = useState<string>("all");

  // Sorting state
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  // Fetch task templates
  const { data: templates = [], isLoading: templatesLoading } = useQuery<TaskTemplate[]>({
    queryKey: ["/api/systems/task-templates"],
  });

  // Fetch user roles (lightweight endpoint for assignment dropdowns)
  const { data: roles = [] } = useQuery<UserRole[]>({
    queryKey: ["/api/roles/assignable"],
  });

  // Fetch users for assignee selection (lightweight endpoint)
  const { data: users = [] } = useQuery<any[]>({
    queryKey: ["/api/users/assignable"],
  });

  // Fetch projects for scope selection
  const { data: projects = [] } = useQuery<any[]>({
    queryKey: ["/api/projects"],
  });

  // Delete template mutation
  const deleteTemplateMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/systems/task-templates/${id}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/systems/task-templates"] });
      toast({ title: "Operational task deleted successfully" });
    },
    onError: () => {
      toast({ title: "Failed to delete operational task", variant: "destructive" });
    },
  });

  // Toggle active status mutation
  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => 
      apiRequest(`/api/systems/task-templates/${id}`, "PATCH", { isActive }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/systems/task-templates"] });
      toast({ title: "Status updated successfully" });
    },
    onError: () => {
      toast({ title: "Failed to update status", variant: "destructive" });
    },
  });

  // Update tasks mutation (syncs template changes to existing tasks)
  const updateTasksMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/systems/task-templates/${id}/regenerate`, "POST"),
    onSuccess: (data: { deleted: number; generated: number }) => {
      // Invalidate all task and note queries to refresh all views
      queryClient.invalidateQueries({ 
        predicate: (query) => {
          const key = query.queryKey[0];
          return key === "/api/tasks" || key === "/api/notes" || key === "/api/tasks/user";
        }
      });
      toast({ 
        title: "Tasks updated successfully",
        description: `Synced ${data.generated} tasks with template changes`
      });
    },
    onError: () => {
      toast({ title: "Failed to update tasks", variant: "destructive" });
    },
  });

  // Generate recurring tasks mutation
  const generateRecurringMutation = useMutation({
    mutationFn: () => apiRequest("/api/systems/task-templates/generate-recurring", "POST"),
    onSuccess: (data: any) => {
      // Invalidate all task and note queries to refresh all views
      queryClient.invalidateQueries({ 
        predicate: (query) => {
          const key = query.queryKey[0];
          return key === "/api/tasks" || key === "/api/notes" || key === "/api/tasks/user";
        }
      });
      if (data.generated === 0) {
        toast({ 
          title: "All tasks up to date", 
          description: "Tasks for the next 2 weeks have already been generated"
        });
      } else {
        toast({ 
          title: "Tasks generated successfully", 
          description: `Created ${data.generated} recurring task${data.generated === 1 ? '' : 's'}`
        });
      }
    },
    onError: () => {
      toast({ title: "Failed to generate recurring tasks", variant: "destructive" });
    },
  });

  // The template window — the task window with a template banner.
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTemplateId, setModalTemplateId] = useState<string | null>(null);
  const openNewTemplateDialog = () => {
    setModalTemplateId(null);
    setModalOpen(true);
  };
  const openEditTemplateDialog = (template: TaskTemplate) => {
    setModalTemplateId(template.id);
    setModalOpen(true);
  };
  const businessLabel = (user as any)?.companyNickname || "Business";
  const applyMutation = useMutation({
    mutationFn: ({ id, projectId }: { id: string; projectId: string | null }) =>
      apiRequest(`/api/systems/task-templates/${id}/apply`, "POST", { projectId }),
    onSuccess: (task: any, { projectId }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      const where = projectId ? projects.find((p: any) => p.id === projectId)?.name ?? "the project" : businessLabel;
      toast({ title: "Task added", description: `"${task.title}" is now a task in ${where}.` });
    },
    onError: (e: any) => toast({ title: "Couldn't add the task", description: e?.message, variant: "destructive" }),
  });

  // Expose dialog opening functions to parent via ref
  useImperativeHandle(ref, () => ({
    openNewTemplateDialog,
    generateRecurringTasks: () => generateRecurringMutation.mutate(),
  }));

  const getRoleName = (roleId: string | null) => {
    if (!roleId) return "-";
    const role = roles.find((r) => r.id === roleId);
    return role?.name || "Unknown";
  };

  const getFrequencyLabel = (template: TaskTemplate) => {
    const freq = template.frequency || "once";
    let label = freq.charAt(0).toUpperCase() + freq.slice(1);
    
    if (freq === "daily" && template.dueTime) {
      label += ` at ${template.dueTime}`;
    } else if (freq === "weekly" && template.dueDayOfWeek) {
      const days = typeof template.dueDayOfWeek === 'string' ? JSON.parse(template.dueDayOfWeek) : template.dueDayOfWeek;
      if (Array.isArray(days) && days.length > 0) {
        const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        label += ` (${days.map((d: number) => dayNames[d]).join(", ")})`;
      }
    } else if (freq === "monthly" && template.dueDayOfMonth) {
      label += ` on day ${template.dueDayOfMonth}`;
    }
    
    return label;
  };

  // Sorting logic
  const handleSort = (column: string) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('asc');
    }
  };

  const getSortIcon = (column: string) => {
    if (sortColumn !== column) {
      return <ArrowUpDown className="h-3.5 w-3.5 text-muted" />;
    }
    return sortDirection === 'asc' 
      ? <ArrowUp className="h-3.5 w-3.5 text-secondary" />
      : <ArrowDown className="h-3.5 w-3.5 text-secondary" />;
  };

  // Filter templates
  const filteredTemplates = templates.filter(template => {
    const matchesSearch = !searchQuery || 
      template.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      template.description?.toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesCategory = filterCategory === "all" || template.category === filterCategory;
    const matchesRole = filterRole === "all" || template.defaultRoleId === filterRole;
    // The tab decides recurring vs one-off.
    const matchesFrequency = kind === "all" || (kind === "operational" ? !!template.isRecurringTemplate : !template.isRecurringTemplate);
    const matchesStatus = filterStatus === "all" || ((template as any).statusId || "") === filterStatus;
    const matchesActive = filterActive === "all" || 
      (filterActive === "active" && template.isActive) ||
      (filterActive === "inactive" && !template.isActive);
    
    return matchesSearch && matchesCategory && matchesRole && matchesFrequency && matchesStatus && matchesActive;
  });

  const activeFilterCount = [filterCategory, filterRole, filterStatus, filterActive].filter((f) => f !== "all").length;
  const hasActiveFilters = activeFilterCount > 0;
  const kindCounts = {
    all: templates.length,
    tasks: templates.filter((t) => !t.isRecurringTemplate).length,
    operational: templates.filter((t) => t.isRecurringTemplate).length,
  };

  const clearAllFilters = () => {
    setFilterCategory("all");
    setFilterRole("all");
    setFilterStatus("all");
    setFilterActive("all");
  };

  const sortedTemplates = [...filteredTemplates].sort((a, b) => {
    if (!sortColumn) return 0;
    
    const direction = sortDirection === 'asc' ? 1 : -1;
    
    switch (sortColumn) {
      case 'title':
        return direction * a.title.localeCompare(b.title);
      case 'category':
        const catA = getCategoryInfo(a.category)?.name || a.category || '';
        const catB = getCategoryInfo(b.category)?.name || b.category || '';
        return direction * catA.localeCompare(catB);
      case 'role':
        const roleA = getRoleName(a.defaultRoleId);
        const roleB = getRoleName(b.defaultRoleId);
        return direction * roleA.localeCompare(roleB);
      case 'frequency':
        const freqA = getFrequencyLabel(a);
        const freqB = getFrequencyLabel(b);
        return direction * freqA.localeCompare(freqB);
      case 'assignee':
        const assigneeA = a.assigneeType === 'user' 
          ? (a.assigneeUserName || '-')
          : (a.defaultRoleId ? getRoleName(a.defaultRoleId) : '-');
        const assigneeB = b.assigneeType === 'user' 
          ? (b.assigneeUserName || '-')
          : (b.defaultRoleId ? getRoleName(b.defaultRoleId) : '-');
        return direction * assigneeA.localeCompare(assigneeB);
      case 'status':
        const statusA = templateStatusById.get((a as any).statusId)?.displayOrder ?? 999;
        const statusB = templateStatusById.get((b as any).statusId)?.displayOrder ?? 999;
        return direction * (statusA - statusB);
      case 'active':
        return direction * ((a.isActive ? 1 : 0) - (b.isActive ? 1 : 0));
      default:
        return 0;
    }
  });

  if (templatesLoading) {
    return (
      <Card className="p-6">
        <div className="text-center text-muted-foreground">Loading...</div>
      </Card>
    );
  }

  const activeTemplates = templates.filter((t) => t.isActive);
  const inactiveTemplates = templates.filter((t) => !t.isActive);

  // Grid template with minimum widths to prevent column squashing - tighter layout
  const gridTemplate = "24px minmax(200px, 1.4fr) minmax(120px, 0.7fr) minmax(100px, 0.6fr) minmax(140px, 0.8fr) minmax(140px, 0.8fr) minmax(70px, 0.4fr) minmax(50px, 0.3fr) 28px";

  return (
    <div className="flex flex-col h-full">
      {/* Tabs + one filter button (it replaced a row of five dropdowns). */}
      <div className="flex items-center gap-2 px-3 h-10 border-b border-border bg-background flex-shrink-0">
        {!operationalOnly && (
        <div className="flex items-center gap-1" role="tablist" data-testid="tabs-task-kind">
          {([
            { id: "all", label: "All", hint: "Every task template" },
            { id: "tasks", label: "Templates", hint: "Tasks you add to a job: Use template, New task on a task list, or a workflow" },
            { id: "operational", label: "Operational", hint: "Templates with Repeat on: they make their own to-dos and show in the Default Diary" },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={kind === t.id}
              onClick={() => setKind(t.id)}
              title={t.hint}
              className={`px-3 h-7 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 ${
                kind === t.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover-elevate"
              }`}
              data-testid={`tab-task-kind-${t.id}`}
            >
              <span>{t.label}</span>
              <span className="tabular-nums text-[10px] opacity-70">{kindCounts[t.id]}</span>
            </button>
          ))}
        </div>
        )}

        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="h-7 w-7 border rounded-md hover-elevate active-elevate-2 flex items-center justify-center relative flex-shrink-0"
              data-testid="button-filter-templates"
              aria-label="Filter templates"
              title="Filter"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-muted-foreground" />
              {activeFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground text-[9px] h-3.5 min-w-[14px] px-1">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-3 space-y-2.5" align="start">
            <div className="space-y-1">
              <Label className="text-data text-muted-foreground">Category</Label>
              <Select value={filterCategory} onValueChange={setFilterCategory}>
                <SelectTrigger className="h-7 text-xs" data-testid="filter-category"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {categoryOptions.map((cat) => (
                    <SelectItem key={cat.value} value={cat.value}>
                      {"  ".repeat(cat.depth || 0)}{cat.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-data text-muted-foreground">Role</Label>
              <Select value={filterRole} onValueChange={setFilterRole}>
                <SelectTrigger className="h-7 text-xs" data-testid="filter-role"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All roles</SelectItem>
                  {roles.map((role) => (
                    <SelectItem key={role.id} value={role.id}>{role.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-data text-muted-foreground">Status</Label>
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="h-7 text-xs" data-testid="filter-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {templateStatuses.map((st) => (
                    <SelectItem key={st.id} value={st.id}>{st.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-data text-muted-foreground">On / off</Label>
              <Select value={filterActive} onValueChange={setFilterActive}>
                <SelectTrigger className="h-7 text-xs" data-testid="filter-active"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-xs text-primary hover:underline flex items-center gap-1"
                data-testid="button-clear-filters"
              >
                <X className="h-3 w-3" />
                Clear filters
              </button>
            )}
          </PopoverContent>
        </Popover>

        <span className="ml-auto text-xs text-muted-foreground tabular-nums flex-shrink-0" data-testid="text-template-count">
          {filteredTemplates.length} of {kindCounts[kind]}
        </span>
      </div>

      <div className="flex-1 overflow-auto p-3">
        {kindCounts[kind] === 0 ? (
          <Card className="p-8">
            <div className="text-center text-muted-foreground" data-testid="text-no-templates">
              {kind === "operational"
                ? "No operational tasks yet. Make a template and turn on Repeat to have it make to-dos by itself."
                : "No task templates yet. Make one for a job you do again and again, like preparing contract documents."}
            </div>
          </Card>
        ) : filteredTemplates.length === 0 ? (
          <Card className="p-8">
            <div className="text-center text-muted-foreground">
              No templates match your filters. Try adjusting your filters.
            </div>
          </Card>
        ) : (
          <div className="border border-border rounded-md bg-background overflow-hidden">
            <div className="overflow-x-auto">
              {/* Header Row - compact like TaskListCompact */}
              <div 
                className="grid items-center gap-2 px-2 h-8 bg-muted/30 border-b border-border/50"
                style={{ gridTemplateColumns: gridTemplate }}
              >
              <div></div>
              <button 
                className="text-xs font-medium text-muted-foreground flex items-center gap-1 hover:text-foreground rounded px-1 py-0.5 text-left"
                onClick={() => handleSort('title')}
                data-testid="sort-title"
              >
                <span>Title</span>
                {getSortIcon('title')}
              </button>
              <button 
                className="text-xs font-medium text-muted-foreground flex items-center gap-1 hover:text-foreground rounded px-1 py-0.5 text-left"
                onClick={() => handleSort('category')}
                data-testid="sort-category"
              >
                <span>Category</span>
                {getSortIcon('category')}
              </button>
              <button 
                className="text-xs font-medium text-muted-foreground flex items-center gap-1 hover:text-foreground rounded px-1 py-0.5 text-left"
                onClick={() => handleSort('role')}
                data-testid="sort-role"
              >
                <span>Role</span>
                {getSortIcon('role')}
              </button>
              <button 
                className="text-xs font-medium text-muted-foreground flex items-center gap-1 hover:text-foreground rounded px-1 py-0.5 text-left"
                onClick={() => handleSort('frequency')}
                data-testid="sort-frequency"
              >
                <span>Frequency</span>
                {getSortIcon('frequency')}
              </button>
              <button 
                className="text-xs font-medium text-muted-foreground flex items-center gap-1 hover:text-foreground rounded px-1 py-0.5 text-left"
                onClick={() => handleSort('assignee')}
                data-testid="sort-assignee"
              >
                <span>Assignee</span>
                {getSortIcon('assignee')}
              </button>
              <button 
                className="text-xs font-medium text-muted-foreground flex items-center gap-1 hover:text-foreground rounded px-1 py-0.5 text-left"
                onClick={() => handleSort('status')}
                data-testid="sort-status"
              >
                <span>Status</span>
                {getSortIcon('status')}
              </button>
              <button 
                className="text-xs font-medium text-muted-foreground flex items-center gap-1 hover:text-foreground rounded px-1 py-0.5 text-left"
                onClick={() => handleSort('active')}
                data-testid="sort-active"
              >
                <span>Active</span>
                {getSortIcon('active')}
              </button>
              <div></div>
            </div>

              {/* Template Rows */}
              {sortedTemplates.map((template) => {
                const checklistCount = Array.isArray(template.checklist) ? template.checklist.length : 0;
                const linksCount = Array.isArray(template.externalLinks) ? template.externalLinks.length : 0;
                
                return (
                  <div 
                    key={template.id}
                    className="grid items-center gap-2 px-2 h-10 border-b border-border/50 hover:bg-muted/50 transition-colors cursor-pointer"
                    style={{ gridTemplateColumns: gridTemplate }}
                    onClick={() => openEditTemplateDialog(template)}
                    data-testid={`template-row-${template.id}`}
                  >
                  {/* Leading space for consistency */}
                  <div></div>

                  {/* Title */}
                  <div className="min-w-0 flex items-center gap-1.5">
                    <div className="text-sm text-foreground truncate leading-5">{template.title}</div>
                    {template.sopDocId && (
                      <BookOpen className="h-3 w-3 text-muted-foreground flex-shrink-0" aria-label="Has an SOP" data-testid={`template-sop-${template.id}`} />
                    )}
                  </div>

                  {/* Category & Info Badges */}
                  <div className="flex items-center gap-1 min-w-0">
                    {template.category && (() => {
                      const categoryInfo = getCategoryInfo(template.category);
                      return (
                        <Badge 
                          variant="outline" 
                          className="text-xs px-1.5 py-0 h-5 rounded-full flex-shrink-0 border-0 no-default-hover-elevate no-default-active-elevate"
                          style={{ 
                            backgroundColor: `${categoryInfo?.color || '#6B7280'}15`,
                            color: categoryInfo?.color || '#6B7280'
                          }}
                        >
                          {categoryInfo?.name || template.category}
                        </Badge>
                      );
                    })()}
                    {checklistCount > 0 && (
                      <Badge variant="outline" className="gap-0.5 text-xs px-1.5 py-0 h-5 rounded-full flex-shrink-0 no-default-hover-elevate no-default-active-elevate">
                        <CheckSquare className="h-2.5 w-2.5" />
                        {checklistCount}
                      </Badge>
                    )}
                    {linksCount > 0 && (
                      <Badge variant="outline" className="gap-0.5 text-xs px-1.5 py-0 h-5 rounded-full flex-shrink-0 no-default-hover-elevate no-default-active-elevate">
                        <Link className="h-2.5 w-2.5" />
                        {linksCount}
                      </Badge>
                    )}
                  </div>

                  {/* Role */}
                  <div className="text-xs text-muted-foreground truncate">
                    {getRoleName(template.defaultRoleId)}
                  </div>

                  {/* Frequency */}
                  <div className="text-xs text-muted-foreground truncate">
                    {getFrequencyLabel(template)}
                  </div>

                  {/* Assignee */}
                  <div className="text-xs text-muted-foreground truncate">
                    {template.assigneeType === 'user' ? (() => {
                      // Names are resolved from the users already loaded for the
                      // picker rather than cached on the row — one cache to go
                      // stale is enough, and assigneeUserName only ever held one.
                      const ids: string[] = (template as any).assigneeUserIds?.length
                        ? (template as any).assigneeUserIds
                        : (template.assigneeUserId ? [template.assigneeUserId] : []);
                      const names = ids
                        .map((id) => {
                          const u = users.find((x: any) => x.id === id);
                          return u ? ([u.firstName, u.lastName].filter(Boolean).join(" ") || u.email) : null;
                        })
                        .filter(Boolean);
                      if (!names.length) return <span>{template.assigneeUserName || '-'}</span>;
                      return <span className="text-foreground">{names.join(", ")}</span>;
                    })() : (
                      <span>
                        {template.defaultRoleId ? getRoleName(template.defaultRoleId) : '-'}
                      </span>
                    )}
                  </div>

                  {/* Status — the company's own task-template statuses */}
                  <div>
                    {(() => {
                      const st = templateStatusById.get((template as any).statusId);
                      if (!st) return <span className="text-muted-foreground/60 text-xs">—</span>;
                      return (
                        <Badge
                          className="h-5 px-2 py-0.5 rounded-full text-xs border-0 no-default-hover-elevate no-default-active-elevate"
                          style={{ backgroundColor: `${st.color}22`, color: st.color }}
                        >
                          {st.name}
                        </Badge>
                      );
                    })()}
                  </div>

                  {/* Active/Inactive */}
                  <div>
                    {template.isActive ? (
                      <Badge className="bg-status-success-bg text-status-success h-5 px-2 py-0.5 rounded-full text-xs border-0 no-default-hover-elevate no-default-active-elevate">
                        On
                      </Badge>
                    ) : (
                      <Badge className="bg-muted text-secondary dark:text-muted h-5 px-2 py-0.5 rounded-full text-xs border-0 no-default-hover-elevate no-default-active-elevate">
                        Off
                      </Badge>
                    )}
                  </div>

                  {/* Actions */}
                  <div onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-6 w-6" data-testid={`template-menu-${template.id}`}>
                          <MoreVertical className="h-3.5 w-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger data-testid="menu-use-template">
                            <PlayCircle className="h-4 w-4 mr-2" />
                            {template.isRecurringTemplate ? "Make a to-do now" : "Use template"}
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="w-60 max-h-80 overflow-y-auto">
                            <DropdownMenuItem onClick={() => applyMutation.mutate({ id: template.id, projectId: null })}>
                              {businessLabel}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {projects.filter((p: any) => !p.isArchived).map((p: any) => (
                              <DropdownMenuItem key={p.id} onClick={() => applyMutation.mutate({ id: template.id, projectId: p.id })}>
                                <span className="w-2 h-2 rounded-full mr-2 flex-shrink-0" style={{ backgroundColor: p.color || "#6b7280" }} />
                                <span className="truncate">{p.name}</span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuItem onClick={() => openEditTemplateDialog(template)} data-testid="menu-edit-template">
                          <Edit className="h-4 w-4 mr-2" />
                          Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem 
                          onClick={() => toggleActiveMutation.mutate({ 
                            id: template.id, 
                            isActive: !template.isActive 
                          })}
                          data-testid={template.isActive ? "menu-deactivate-template" : "menu-activate-template"}
                        >
                          {template.isActive ? (
                            <>
                              <PowerOff className="h-4 w-4 mr-2" />
                              Deactivate
                            </>
                          ) : (
                            <>
                              <Power className="h-4 w-4 mr-2" />
                              Activate
                            </>
                          )}
                        </DropdownMenuItem>
                        {template.isRecurringTemplate && (
                          <DropdownMenuItem
                            onClick={() => updateTasksMutation.mutate(template.id)}
                            data-testid="menu-update-tasks"
                          >
                            <RefreshCw className="h-4 w-4 mr-2" />
                            Update Tasks
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onClick={() => deleteTemplateMutation.mutate(template.id)}
                          className="text-destructive"
                          data-testid="menu-delete-template"
                        >
                          <Trash2 className="h-4 w-4 mr-2" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        )}
      </div>

      <TaskTemplateModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        templateId={modalTemplateId}
        defaultRepeat={kind === "operational"}
      />
    </div>
  );
});

TaskLibrary.displayName = "TaskLibrary";
