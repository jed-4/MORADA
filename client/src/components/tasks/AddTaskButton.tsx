/**
 * "Add Task" with a ▾ beside it listing the task templates that fit here, the
 * way Notion's New ▾ lists a database's templates. Picking one makes a real
 * task from it in this project (or the business) and opens it.
 *
 * Which templates show: Repeat off and switched on, and meant for here — in a
 * project, templates for "Any project" or pinned to this one; in the business,
 * business templates. Repeating ones make their own to-dos, so
 * they aren't offered.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, LayoutTemplate, Plus, Settings2 } from "lucide-react";
import { useLocation } from "wouter";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePermission } from "@/hooks/use-permission";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import TaskTemplateModal from "@/components/TaskTemplateModal";
import type { TaskTemplate } from "@shared/schema";

export function templatesFor(templates: TaskTemplate[], projectId: string | null | undefined): TaskTemplate[] {
  return templates
    // On/off only pauses repeats; a non-repeating template is always offered.
    .filter((t) => !t.isRecurringTemplate)
    .filter((t) => (projectId
      ? t.scope === "project" && (!t.projectId || t.projectId === projectId)
      : t.scope !== "project"))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
}

interface AddTaskButtonProps {
  /** The project the list is for; leave out on a business list. */
  projectId?: string | null;
  onAddTask: () => void;
  /** Called with the task a template made, to open it. */
  onTaskCreated?: (task: any) => void;
}

export function AddTaskButton({ projectId, onAddTask, onTaskCreated }: AddTaskButtonProps) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const canUse = usePermission("operations.tasks", "view");
  const canAdd = usePermission("operations.tasks", "add");
  const [newTemplateOpen, setNewTemplateOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Asked for when the ▾ opens, not on every visit to a task list.
  const { data: templates = [], isLoading: templatesLoading } = useQuery<TaskTemplate[]>({
    queryKey: ["/api/systems/task-templates"],
    enabled: canUse && menuOpen,
  });
  const fitting = templatesFor(templates, projectId);

  const apply = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/systems/task-templates/${id}/apply`, "POST", { projectId: projectId ?? null }),
    onSuccess: (task: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      if (onTaskCreated) onTaskCreated(task);
      else toast({ title: "Task added", description: task.title });
    },
    onError: (e: any) => toast({ title: "Couldn't add the task", description: e?.message, variant: "destructive" }),
  });

  const base = "h-6 text-xs font-medium border bg-primary text-primary-foreground border-primary/20 hover:bg-primary/90 flex items-center whitespace-nowrap";

  if (!canUse) {
    return (
      <button className={`${base} w-auto px-2 rounded-md gap-0.5`} onClick={onAddTask} data-testid="button-add-task">
        <Plus className="w-3 h-3" />
        <span>Add Task</span>
      </button>
    );
  }

  return (
    <div className="flex items-center">
      <button className={`${base} w-auto px-2 rounded-l-md gap-0.5`} onClick={onAddTask} data-testid="button-add-task">
        <Plus className="w-3 h-3" />
        <span>Add Task</span>
      </button>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            className={`${base} px-1 rounded-r-md border-l-white/30`}
            aria-label="Add a task from a template"
            disabled={apply.isPending}
            data-testid="button-add-task-templates"
          >
            <ChevronDown className="w-3 h-3" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 max-h-96 overflow-y-auto">
          <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Templates</DropdownMenuLabel>
          {fitting.length === 0 && (
            <div className="px-2 py-1.5 text-xs text-muted-foreground">
              {templatesLoading ? "Loading…" : <>No templates for {projectId ? "projects" : "the business"} yet.</>}
            </div>
          )}
          {fitting.map((t) => (
            <DropdownMenuItem key={t.id} onClick={() => apply.mutate(t.id)} data-testid={`add-from-template-${t.id}`}>
              <LayoutTemplate className="h-3.5 w-3.5 mr-2 text-muted-foreground flex-shrink-0" />
              <span className="truncate">{t.title}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {canAdd && (
            <DropdownMenuItem onClick={() => setNewTemplateOpen(true)} data-testid="menu-new-template">
              <Plus className="h-3.5 w-3.5 mr-2" />New template
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => navigate("/task-templates")}>
            <Settings2 className="h-3.5 w-3.5 mr-2" />Manage templates
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {newTemplateOpen && (
        <TaskTemplateModal
          open={newTemplateOpen}
          onOpenChange={setNewTemplateOpen}
          templateId={null}
          defaultUseIn={projectId ? "project" : "business"}
        />
      )}
    </div>
  );
}
