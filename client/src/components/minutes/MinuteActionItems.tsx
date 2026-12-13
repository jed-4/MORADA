import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { enAU } from "date-fns/locale";
import { Plus, Check, MoreHorizontal, ExternalLink, ListPlus, CalendarDays, User, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { personName } from "@/lib/people";
import { cn } from "@/lib/utils";
import TaskEditModal from "@/components/TaskEditModal";
import { isDone, minuteActionCounts } from "@shared/minuteActionItems";
import { firstName, formatAuDayMonth } from "@shared/minuteDisplay";

/**
 * Action items, compact. Each one IS a task (see shared/minuteActionItems.ts),
 * so ticking it here ticks it in the assignee's To-Dos and the other way round.
 * Items recorded before that existed still sit on the minute (legacy jsonb) and
 * are shown with "Create task" on their menu.
 */
export function MinuteActionItems({ minuteId, projectId, legacy, canEdit }: {
  minuteId: string;
  projectId: string | null;
  legacy: any[];
  canEdit: boolean;
}) {
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [due, setDue] = useState<Date | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);

  const key = ["/api/minutes", minuteId, "action-items"];
  const { data = { items: [], carriedForward: [] }, isLoading, isError, refetch } = useQuery<{ items: any[]; carriedForward: any[] }>({
    queryKey: key,
    queryFn: async () => {
      const r = await fetch(`/api/minutes/${minuteId}/action-items`, { credentials: "include" });
      if (!r.ok) throw new Error("Failed to fetch action items");
      return r.json();
    },
  });

  const { data: users = [] } = useQuery<any[]>({
    queryKey: ["/api/users/assignable", projectId ?? "none"],
    queryFn: async () => {
      const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      const res = await fetch(`/api/users/assignable${qs}`, { credentials: "include" });
      return res.ok ? res.json() : [];
    },
  });
  const staff = useMemo(() => users.filter((u) => u?.userCategory !== "client" && u?.isActive !== false), [users]);

  const namesOf = (t: any): string => {
    const cached: string[] = Array.isArray(t.assigneeNames) ? t.assigneeNames.filter(Boolean) : [];
    const ids: string[] = Array.isArray(t.assigneeIds) ? t.assigneeIds : [];
    const names = cached.length ? cached : ids.map((id) => personName(users.find((u) => u.id === id))).filter(Boolean);
    return names.map(firstName).join(", ");
  };

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: key });
    queryClient.invalidateQueries({ queryKey: ["/api/minutes"] });
    queryClient.invalidateQueries({ queryKey: ["/api/notes"] });
    queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
  };

  const add = useMutation({
    mutationFn: async () => apiRequest(`/api/minutes/${minuteId}/action-items`, "POST", {
      title: title.trim(),
      assigneeIds: assigneeId ? [assigneeId] : [],
      dueDate: due ? due.toISOString() : null,
    }),
    onSuccess: () => { invalidate(); setTitle(""); setAssigneeId(null); setDue(null); },
    onError: (e: any) => toast({ title: "Could not add the action item", description: e?.message, variant: "destructive" }),
  });

  const toggle = useMutation({
    mutationFn: async (t: any) => apiRequest(`/api/notes/${t.id}`, "PATCH", { status: isDone(t) ? "todo" : "done" }),
    onMutate: async (t: any) => {
      // Tick instantly; the server confirms behind it.
      await queryClient.cancelQueries({ queryKey: key });
      const prev = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old: any) => old && ({
        ...old,
        items: old.items.map((i: any) => i.id === t.id ? { ...i, status: isDone(t) ? "todo" : "done", completedAt: isDone(t) ? null : new Date().toISOString() } : i),
        carriedForward: old.carriedForward.map((i: any) => i.id === t.id ? { ...i, status: isDone(t) ? "todo" : "done" } : i),
      }));
      return { prev };
    },
    onError: (e: any, _t, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(key, ctx.prev);
      toast({ title: "Could not update the action item", description: e?.message, variant: "destructive" });
    },
    onSettled: invalidate,
  });

  const promote = useMutation({
    mutationFn: async (args: { index: number; description: string }) => apiRequest(`/api/minutes/${minuteId}/action-items/promote`, "POST", args),
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/minutes", minuteId] });
      invalidate();
      toast({ title: "Task created", description: res?.unmatchedAssignee ? `No Morada user matches "${res.unmatchedAssignee}", so it is unassigned.` : undefined });
    },
    onError: (e: any) => toast({ title: "Could not create the task", description: e?.message, variant: "destructive" }),
  });

  const open = data.items.filter((t) => !isDone(t));
  const done = data.items.filter((t) => isDone(t));
  // Counted exactly as the minutes list counts them (minuteActionCounts).
  const counts = minuteActionCounts(data.items, legacy);
  const openCount = counts.open;
  const doneCount = counts.total - counts.open;

  const submit = () => { if (title.trim() && !add.isPending) add.mutate(); };

  return (
    <section data-testid="section-action-items">
      <div className="flex items-center gap-2 h-7">
        <h3 className="text-[13px] font-semibold">Action items</h3>
        {(openCount + doneCount) > 0 && (
          <span className="inline-flex items-center h-[18px] px-1.5 rounded text-[11px] font-medium bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))] dark:text-[hsl(270_30%_78%)]" data-testid="text-action-counts">
            {openCount} open · {doneCount} done
          </span>
        )}
        <div className="flex-1" />
        {canEdit && (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground" data-testid="button-add-action">
            <Plus className="h-3 w-3" />Add
          </button>
        )}
      </div>

      <div className="mt-1 space-y-0.5">
        {open.map((t) => <ActionRow key={t.id} task={t} who={namesOf(t)} onToggle={() => toggle.mutate(t)} onOpen={() => setOpenTaskId(t.id)} canEdit={canEdit} />)}

        {legacy.map((item, i) => (
          <div key={`legacy-${i}`} className="group flex items-start gap-2 py-1" data-testid={`legacy-action-item-${i}`}>
            <span className="mt-[3px] h-3.5 w-3.5 rounded-[4px] border border-dashed border-muted-foreground/50 flex-shrink-0 flex items-center justify-center" title="Not a task yet">
              {item?.completed && <Check className="h-2.5 w-2.5" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn("text-[13px] leading-[18px]", item?.completed && "line-through text-muted-foreground")}>{item?.description}</p>
              <p className="text-[11px] text-muted-foreground">
                {[item?.assignee ? firstName(item.assignee) : null, item?.dueDate ? `due ${formatAuDayMonth(item.dueDate)}` : null, "not a task yet"].filter(Boolean).join(" · ")}
              </p>
            </div>
            {canEdit && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="h-5 w-5 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 flex items-center justify-center hover:bg-[hsl(var(--mdt-hover))]" aria-label="Action item options" data-testid={`menu-legacy-action-${i}`}>
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem disabled={promote.isPending} onClick={() => promote.mutate({ index: i, description: String(item?.description ?? "") })}>
                    <ListPlus className="h-4 w-4 mr-2" />Create task
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        ))}

        {done.length > 0 && (
          showDone ? (
            <>
              {done.map((t) => <ActionRow key={t.id} task={t} who={namesOf(t)} onToggle={() => toggle.mutate(t)} onOpen={() => setOpenTaskId(t.id)} canEdit={canEdit} />)}
              <button type="button" onClick={() => setShowDone(false)} className="text-[11px] text-muted-foreground hover:text-foreground pt-1" data-testid="button-hide-done">Hide done</button>
            </>
          ) : (
            <button type="button" onClick={() => setShowDone(true)} className="text-[11px] text-muted-foreground hover:text-foreground pt-1" data-testid="button-show-done">
              Show {done.length} done
            </button>
          )
        )}

        {isLoading && (
          <div className="space-y-1.5 py-1" data-testid="action-items-loading">
            <div className="h-4 rounded bg-muted/60 animate-pulse" />
            <div className="h-4 w-2/3 rounded bg-muted/60 animate-pulse" />
          </div>
        )}

        {isError && (
          <p className="text-[12px] text-muted-foreground py-1" data-testid="action-items-error">
            Couldn't load the action items.{" "}
            <button type="button" className="underline hover:text-foreground" onClick={() => refetch()}>Try again</button>
          </p>
        )}

        {!isLoading && !isError && openCount + doneCount === 0 && !adding && (
          <p className="text-[12px] text-muted-foreground py-1">Nothing yet. Each item becomes a task in the assignee's To-Dos.</p>
        )}

        {adding && canEdit && (
          <div className="rounded-md border border-[hsl(var(--sheet-border))] bg-card p-1.5 space-y-1 mt-1" data-testid="action-add-row">
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); submit(); }
                if (e.key === "Escape") { setAdding(false); setTitle(""); }
              }}
              placeholder="Who is doing what…"
              className="w-full bg-transparent text-[13px] outline-none px-1"
              data-testid="input-new-action-item"
            />
            <div className="flex items-center gap-1">
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className="inline-flex items-center gap-1 h-6 px-1.5 rounded text-[11px] text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]" data-testid="button-action-assignee">
                    <User className="h-3 w-3" />{assigneeId ? firstName(personName(staff.find((u) => u.id === assigneeId))) : "Assignee"}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[220px] p-1 max-h-[260px] overflow-y-auto">
                  {staff.map((u) => (
                    <button key={u.id} type="button" onClick={() => setAssigneeId(u.id)} className="w-full flex items-center gap-2 rounded px-2 py-1 text-left text-[13px] hover:bg-[hsl(var(--mdt-hover))]">
                      <span className="flex-1 truncate">{personName(u)}</span>
                      {assigneeId === u.id && <Check className="h-3 w-3 text-primary" />}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className="inline-flex items-center gap-1 h-6 px-1.5 rounded text-[11px] text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]" data-testid="button-action-due">
                    <CalendarDays className="h-3 w-3" />{due ? `due ${formatAuDayMonth(due)}` : "Due date"}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-auto p-1">
                  <Calendar mode="single" locale={enAU} weekStartsOn={1} selected={due ?? undefined} onSelect={(d) => setDue(d ?? null)} initialFocus />
                </PopoverContent>
              </Popover>
              <div className="flex-1" />
              <button type="button" onClick={() => { setAdding(false); setTitle(""); }} className="h-6 w-6 flex items-center justify-center rounded text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]" aria-label="Cancel">
                <X className="h-3 w-3" />
              </button>
              <button type="button" disabled={!title.trim() || add.isPending} onClick={submit} className="h-6 px-2 rounded-md bg-primary text-primary-foreground text-[11px] font-medium disabled:opacity-50" data-testid="button-save-action-item">
                Add
              </button>
            </div>
          </div>
        )}

        {data.carriedForward.length > 0 && (
          <div className="pt-2 mt-1 border-t border-[hsl(var(--sheet-border))]">
            <p className="text-[11px] font-medium text-muted-foreground pb-0.5">Still open from earlier meetings</p>
            {data.carriedForward.map((t) => <ActionRow key={t.id} task={t} who={namesOf(t)} onToggle={() => toggle.mutate(t)} onOpen={() => setOpenTaskId(t.id)} canEdit={canEdit} carried />)}
          </div>
        )}
      </div>

      {openTaskId && <TaskEditModal taskId={openTaskId} open={!!openTaskId} onOpenChange={(o) => !o && setOpenTaskId(null)} />}
    </section>
  );
}

function ActionRow({ task, who, onToggle, onOpen, canEdit, carried }: {
  task: any; who: string; onToggle: () => void; onOpen: () => void; canEdit: boolean; carried?: boolean;
}) {
  const done = isDone(task);
  const meta = [
    who || null,
    done && task.completedAt ? `done ${formatAuDayMonth(task.completedAt)}` : task.dueDate ? `due ${formatAuDayMonth(task.dueDate)}` : null,
    carried ? "earlier meeting" : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className="group flex items-start gap-2 py-1" data-testid={`action-item-${task.id}`}>
      <button
        type="button"
        onClick={onToggle}
        disabled={!canEdit}
        className={cn(
          "mt-[3px] h-3.5 w-3.5 rounded-[4px] border flex-shrink-0 flex items-center justify-center transition-colors",
          done ? "bg-primary border-primary text-primary-foreground" : "border-muted-foreground/50 hover:border-foreground",
        )}
        aria-label={done ? "Mark as not done" : "Mark as done"}
        data-testid={`toggle-action-${task.id}`}
      >
        {done && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
      </button>
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <p className={cn("text-[13px] leading-[18px]", done && "line-through text-muted-foreground")}>{task.title}</p>
        {meta && <p className="text-[11px] text-muted-foreground">{meta}</p>}
      </button>
      <button
        type="button"
        onClick={onOpen}
        className="h-5 w-5 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 flex items-center justify-center hover:bg-[hsl(var(--mdt-hover))]"
        aria-label="Open task"
        data-testid={`menu-open-task-${task.id}`}
      >
        <ExternalLink className="h-3 w-3" />
      </button>
    </div>
  );
}
