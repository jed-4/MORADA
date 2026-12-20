/**
 * Saved task views (a name for a set of filters and a grouping), for project
 * and workspace tasks alike: the toolbar's tabs, the menu behind them and its dialogs.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, GripVertical, MoreHorizontal, Pencil, Plus, Save, Trash2 } from "lucide-react";
import type { Project, TaskView } from "@shared/schema";
import { matchTaskStatus } from "@shared/taskStatus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PageTabs, ToolbarIconButton } from "@/components/layout/PageToolbar";
import { ResponsivePanel } from "@/components/morada-data-table";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { uniqueTaskViews, viewHints, viewNameTaken } from "@/utils/taskViews";
import { useTaskFieldOptions } from "@/hooks/useTaskFieldOptions";
import { cn } from "@/lib/utils";

/** What a view remembers. A typed search is never part of it. */
export interface TaskViewSnapshot { viewType: string; filters: object; groupBy: string; columnConfig: object }

function ViewRow({ view, hint, selected, onSelect, onEdit, onDelete }: {
  view: TaskView; hint?: string; selected: boolean; onSelect: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: view.id });
  const action = "h-7 w-7 flex items-center justify-center rounded text-muted-foreground md:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:text-foreground";
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
      className={cn("group flex items-center gap-1 min-h-9 px-2 rounded-md text-[13px]", selected ? "bg-[hsl(var(--mdt-selected))] font-medium" : "hover:bg-[hsl(var(--mdt-hover))]")}
      data-testid={`view-row-${view.id}`}
    >
      <span {...attributes} {...listeners} aria-label={`Reorder ${view.name}`} className="cursor-grab active:cursor-grabbing touch-none text-[hsl(var(--mdt-faint))]">
        <GripVertical className="h-3.5 w-3.5" />
      </span>
      <button type="button" onClick={onSelect} className="flex-1 min-w-0 min-h-9 py-1 text-left px-1" data-testid={`button-select-view-${view.id}`}>
        <span className="block truncate">{view.name}</span>
        {hint && <span className="block truncate text-[11px] font-normal text-muted-foreground" title={hint} data-testid={`text-view-hint-${view.id}`}>{hint}</span>}
      </button>
      {selected && <Check className="h-3.5 w-3.5 text-primary flex-shrink-0" />}
      <button type="button" className={action} onClick={onEdit} aria-label={`Rename ${view.name}`} data-testid={`button-edit-view-${view.id}`}><Pencil className="h-3 w-3" /></button>
      <button type="button" className={cn(action, "hover:text-destructive")} onClick={onDelete} aria-label={`Delete ${view.name}`} data-testid={`button-delete-view-${view.id}`}><Trash2 className="h-3 w-3" /></button>
    </div>
  );
}

export function useTaskViews({ selectedId, onSelect, snapshot }: {
  selectedId: string | null;
  /** null puts the list back to no view. */
  onSelect: (view: TaskView | null) => void;
  snapshot: () => TaskViewSnapshot;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const key = ["/api/task-views"];
  const { data } = useQuery<TaskView[]>({ queryKey: key });
  const views = useMemo(() => uniqueTaskViews(data ?? []), [data]);
  const selected = views.find((v) => v.view.id === selectedId || v.copies.includes(selectedId ?? ""))?.view ?? null;
  const { data: projects } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const { status: statusOptions, priority: priorityOptions } = useTaskFieldOptions();
  const hints = useMemo(() => viewHints(views.map((v) => v.view), (field, value) => (
    field === "status" ? statusOptions.find((o) => o.key === matchTaskStatus(value, statusOptions))?.name ?? "a deleted status"
    : field === "priority" ? priorityOptions.find((o) => o.key === value)?.name ?? value
    : field === "project" ? projects?.find((p) => p.id === value)?.name ?? "another project"
    : value
  )), [views, statusOptions, priorityOptions, projects]);
  const idsOf = (view: TaskView) => [view.id, ...(views.find((v) => v.view.id === view.id)?.copies ?? [])];

  const [menuOpen, setMenuOpen] = useState(false);
  /** The view being renamed, "new", or nothing. */
  const [naming, setNaming] = useState<TaskView | "new" | null>(null);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<TaskView | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const failed = (title: string) => (e: any) => toast({ title, description: e?.message, variant: "destructive" });

  const create = useMutation({
    mutationFn: (viewName: string): Promise<TaskView> => apiRequest("/api/task-views", "POST", { name: viewName, ...snapshot() }),
    onSuccess: (view) => {
      queryClient.setQueryData<TaskView[]>(key, (old) => [...(old ?? []), view]);
      void refresh();
      setNaming(null);
      onSelect(view);
      toast({ title: "View saved", description: `"${view.name}" is now a tab.` });
    },
    onError: failed("Couldn't save the view"),
  });
  const update = useMutation({
    mutationFn: ({ view, patch }: { view: TaskView; patch: object }) =>
      Promise.all(idsOf(view).map((id) => apiRequest(`/api/task-views/${id}`, "PATCH", patch))),
    onSuccess: () => { void refresh(); setNaming(null); toast({ title: "View updated" }); },
    onError: failed("Couldn't update the view"),
  });
  const remove = useMutation({
    mutationFn: (view: TaskView) => Promise.all(idsOf(view).map((id) => apiRequest(`/api/task-views/${id}`, "DELETE"))),
    onSuccess: (_done, view) => {
      if (selected?.id === view.id) onSelect(null);
      void refresh();
      setDeleting(null);
      toast({ title: "View deleted" });
    },
    onError: failed("Couldn't delete the view"),
  });
  const reorder = useMutation({
    mutationFn: (viewIds: string[]) => apiRequest("/api/task-views/reorder", "POST", { viewIds }),
    onSettled: refresh,
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = views.findIndex((v) => v.view.id === active.id);
    const to = views.findIndex((v) => v.view.id === over.id);
    if (from < 0 || to < 0) return;
    const ids = arrayMove(views, from, to).flatMap((v) => [v.view.id, ...v.copies]);
    const byId = new Map((data ?? []).map((v) => [v.id, v]));
    queryClient.setQueryData(key, ids.map((id) => byId.get(id)));
    reorder.mutate(ids);
  };

  const startNaming = (target: TaskView | "new") => {
    setMenuOpen(false);
    setName(target === "new" ? "" : target.name);
    setNaming(target);
  };
  // A saved view keeps its own name when it's only being looked at.
  const unchanged = naming !== null && naming !== "new" && naming.name.trim() === name.trim();
  const taken = !unchanged && !!name.trim() && viewNameTaken(name, views.map((v) => v.view), naming && naming !== "new" ? naming.id : undefined);
  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed || !naming || taken) return;
    if (naming === "new") create.mutate(trimmed);
    else update.mutate({ view: naming, patch: { name: trimmed } });
  };
  const footerButton = "flex items-center gap-2 h-8 px-2 w-full rounded-md text-[13px] text-left hover:bg-[hsl(var(--mdt-hover))]";

  const menu = (
    <ResponsivePanel
      open={menuOpen}
      onOpenChange={setMenuOpen}
      title="Views"
      align="start"
      width={272}
      testId="panel-task-views"
      trigger={
        <ToolbarIconButton icon={MoreHorizontal} label="Manage views" data-testid="button-views-menu" />
      }
    >
      <button
        type="button"
        onClick={() => { onSelect(null); setMenuOpen(false); }}
        className={cn("flex items-center h-9 px-3 w-full rounded-md text-[13px] text-left", !selected ? "bg-[hsl(var(--mdt-selected))] font-medium" : "hover:bg-[hsl(var(--mdt-hover))]")}
        data-testid="button-view-all"
      >
        <span className="flex-1">All tasks</span>
        {!selected && <Check className="h-3.5 w-3.5 text-primary" />}
      </button>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={views.map((v) => v.view.id)} strategy={verticalListSortingStrategy}>
          {views.map(({ view }) => (
            <ViewRow
              key={view.id}
              view={view}
              hint={hints.get(view.id)}
              selected={selected?.id === view.id}
              onSelect={() => { onSelect(view); setMenuOpen(false); }}
              onEdit={() => startNaming(view)}
              onDelete={() => { setMenuOpen(false); setDeleting(view); }}
            />
          ))}
        </SortableContext>
      </DndContext>
      <div className="mt-1 pt-1 border-t border-border">
        {selected && (
          <button
            type="button"
            className={footerButton}
            onClick={() => { setMenuOpen(false); update.mutate({ view: selected, patch: snapshot() }); }}
            data-testid="button-update-selected-view"
          >
            <Save className="h-3.5 w-3.5 text-muted-foreground" /><span className="truncate">Update "{selected.name}" to what's shown</span>
          </button>
        )}
        <button type="button" className={footerButton} onClick={() => startNaming("new")} data-testid="button-add-view">
          <Plus className="h-3.5 w-3.5 text-muted-foreground" />Save as a new view
        </button>
      </div>
    </ResponsivePanel>
  );

  // The picked tab stays in view, also when its filter chips take some of the row.
  const strip = useRef<HTMLDivElement>(null);
  const picked = selected?.id ?? "all";
  useEffect(() => {
    const list = strip.current?.querySelector<HTMLElement>('[role="tablist"]');
    if (!list) return;
    const show = () => {
      const tab = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!tab) return;
      const [box, at] = [list.getBoundingClientRect(), tab.getBoundingClientRect()];
      // 24px clear of the faded edge.
      if (at.right > box.right - 24) list.scrollLeft += at.right - box.right + 24;
      else if (at.left < box.left + 24) list.scrollLeft += at.left - box.left - 24;
    };
    show();
    const watch = new ResizeObserver(show);
    watch.observe(list);
    return () => watch.disconnect();
  }, [picked, views.length]);

  // Tabs scroll sideways when they don't fit; the menu keeps every one in reach.
  const tabs = (
    <div ref={strip} className="flex items-stretch min-w-0" data-testid="task-view-tabs">
      <PageTabs
        tabs={[{ id: "all", label: "All tasks" }, ...views.map(({ view }) => ({ id: view.id, label: view.name }))]}
        active={picked}
        onChange={(id) => onSelect(views.find((v) => v.view.id === id)?.view ?? null)}
      />
      <span className="flex items-center flex-shrink-0">
        {views.length > 0 ? menu : <ToolbarIconButton icon={Plus} label="Save as a view" onClick={() => startNaming("new")} data-testid="button-add-view" />}
      </span>
    </div>
  );

  const busy = create.isPending || update.isPending;
  const dialogs = (
    <>
      <Dialog open={!!naming} onOpenChange={(open) => !open && setNaming(null)}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>{naming === "new" ? "Save view" : "Rename view"}</DialogTitle>
            <DialogDescription>
              {naming === "new" ? "Keeps the current filters and grouping under a name." : "The view's filters stay as they are."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="task-view-name">View name</Label>
              <Input id="task-view-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Site this week" autoFocus aria-invalid={taken} data-testid="input-view-name" />
              {taken && <p className="text-xs text-destructive" data-testid="text-view-name-taken">You already have a view called "{name.trim()}". Pick another name.</p>}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNaming(null)} data-testid="button-cancel-view">Cancel</Button>
              <Button type="submit" disabled={!name.trim() || taken || busy} data-testid="button-save-view">{busy ? "Saving..." : "Save"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete view</AlertDialogTitle>
            <AlertDialogDescription>Delete "{deleting?.name}"? Your tasks aren't affected.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleting && remove.mutate(deleting)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-delete"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return { views: views.map((v) => v.view), selected, tabs, dialogs, loaded: data !== undefined };
}
