/**
 * A schedule's baselines: snapshots of the dates as they were, to see how far
 * things have moved since. Save one, compare with one, rename or delete it.
 */
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bookmark, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import type { ScheduleBaseline } from "@shared/schema";
import { auDateTime } from "@shared/auDate";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

export const baselinesKey = (scheduleId: string | undefined) => [`/api/schedules/${scheduleId}/baselines`];

export function BaselineManager({ open, onOpenChange, scheduleId, baselines, activeId, onActivate }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scheduleId: string;
  baselines: ScheduleBaseline[];
  activeId: string | null;
  onActivate: (id: string | null) => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  /** Picked from the menu, and waiting for it to close. */
  const toRename = useRef<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<ScheduleBaseline | null>(null);
  const today = `Baseline ${new Date().toLocaleDateString("en-AU")}`;

  const refresh = () => queryClient.invalidateQueries({ queryKey: baselinesKey(scheduleId) });
  const failed = (title: string) => (e: Error) => { toast({ title, description: e.message, variant: "destructive" }); };
  const create = useMutation({
    mutationFn: () => apiRequest(`/api/schedules/${scheduleId}/baselines`, "POST", { name: name.trim() || today }),
    // Still "Saving..." until the list has it.
    onSuccess: async () => { await refresh(); setName(""); toast({ title: "Baseline saved" }); },
    onError: failed("The baseline wasn't saved"),
  });
  const rename = useMutation({
    mutationFn: (to: { id: string; name: string }) => apiRequest(`/api/baselines/${to.id}`, "PATCH", { name: to.name }),
    onSuccess: refresh,
    onError: failed("The name wasn't changed"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/baselines/${id}`, "DELETE"),
    onSuccess: (_, id) => { if (id === activeId) onActivate(null); refresh(); toast({ title: "Baseline deleted" }); },
    onError: failed("The baseline wasn't deleted"),
  });
  // Gone from the list as soon as it's gone, not when the list next loads.
  const shown = baselines.filter((b) => !(remove.isSuccess && remove.variables === b.id));
  const commitRename = () => {
    if (!renaming) return;
    const to = renaming.name.trim();
    if (to && to !== baselines.find((b) => b.id === renaming.id)?.name) rename.mutate({ id: renaming.id, name: to });
    setRenaming(null);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="max-w-md"
          // Escape gives up on a new name first, and closes the window after that.
          onEscapeKeyDown={(e) => { if (renaming) { e.preventDefault(); setRenaming(null); } }}
          data-testid="baseline-manager"
        >
          <DialogHeader>
            <DialogTitle>Baselines</DialogTitle>
            <DialogDescription>Save the dates as they are now, then compare to see what has moved.</DialogDescription>
          </DialogHeader>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!create.isPending) create.mutate(); }}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={today} aria-label="Name for the new baseline" data-testid="input-baseline-name" />
            <Button type="submit" disabled={create.isPending} data-testid="button-create-baseline">{create.isPending ? "Saving..." : "Save baseline"}</Button>
          </form>
          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 py-6 text-center text-sm text-muted-foreground"><Bookmark className="h-5 w-5" />No baselines yet</div>
          ) : (
            <ul className="-mx-2 max-h-[45vh] space-y-0.5 overflow-y-auto" data-testid="baseline-list">
              {shown.map((b) => {
                const active = b.id === activeId;
                const shownName = rename.isPending && rename.variables.id === b.id ? rename.variables.name : b.name;
                return (
                  <li key={b.id} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5", active ? "bg-primary/10" : "hover:bg-[hsl(var(--mdt-hover))]")} data-testid={`baseline-row-${b.id}`}>
                    <div className="min-w-0 flex-1">
                      {renaming?.id === b.id ? (
                        <Input
                          autoFocus value={renaming.name} aria-label="Baseline name" className="h-7"
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setRenaming({ id: b.id, name: e.target.value })}
                          onBlur={commitRename}
                          onKeyDown={(e) => { if (e.key === "Enter") commitRename(); }}
                          data-testid="input-rename-baseline"
                        />
                      ) : (
                        <>
                          <p className="truncate text-[13px] font-medium" title={shownName}>{shownName}</p>
                          <p className="truncate text-[11px] text-muted-foreground">{auDateTime(b.createdAt)}{b.createdByName ? ` · ${b.createdByName}` : ""}</p>
                        </>
                      )}
                    </div>
                    <Button size="sm" variant={active ? "default" : "outline"} className="h-7 px-2.5 text-xs" aria-pressed={active} onClick={() => onActivate(active ? null : b.id)} data-testid={`button-compare-${b.id}`}>
                      {active ? "Stop comparing" : "Compare"}
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" aria-label={`More for ${b.name}`} className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground" data-testid={`button-baseline-menu-${b.id}`}><MoreHorizontal className="h-4 w-4" /></button>
                      </DropdownMenuTrigger>
                      {/* The name box opens once the menu has gone. Any sooner and the menu keeps the
                          focus, and the new name is typed into the box for a new baseline. */}
                      <DropdownMenuContent
                        align="end"
                        onCloseAutoFocus={(e) => {
                          if (!toRename.current) return;
                          e.preventDefault();
                          setRenaming(toRename.current);
                          toRename.current = null;
                        }}
                      >
                        <DropdownMenuItem onClick={() => { toRename.current = { id: b.id, name: b.name }; }} data-testid="menu-rename-baseline"><Pencil className="mr-2 h-3.5 w-3.5" />Rename</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setDeleting(b)} className="text-destructive" data-testid="menu-delete-baseline"><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => { if (!o) setDeleting(null); }}
        title={`Delete "${deleting?.name}"?`}
        description="The saved dates go for good. The schedule itself doesn't change."
        confirmLabel="Delete"
        destructive
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}
