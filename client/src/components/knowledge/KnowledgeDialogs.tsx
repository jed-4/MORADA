import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { PAGES_KEY, audienceLabel, childrenOf, insideOf, type TreePage } from "./knowledge";

export interface Role { id: string; name: string; userCategory?: string; isActive?: boolean }

const choice = (on: boolean) =>
  cn("flex w-full cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-left text-sm", on ? "border-primary/40 bg-primary/5" : "border-border hover-elevate");

/** Who can see a page (admins only). Editing rights are per role, in Roles &
 *  Permissions. Everything inside the page follows. */
export function AccessDialog({ page, parent, roles, insideCount, onClose }: {
  page: TreePage;
  parent: TreePage | undefined;
  roles: Role[];
  insideCount: number;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const own = page.viewRoleIds ?? null;
  const [mode, setMode] = useState<"open" | "admins" | "roles">(own === null ? "open" : own.length === 0 ? "admins" : "roles");
  const [picked, setPicked] = useState<string[]>(own ?? []);
  const teamRoles = roles.filter((r) => (r.userCategory ?? "team") === "team" && r.isActive !== false);

  const save = useMutation({
    mutationFn: () => apiRequest(`/api/knowledge/pages/${page.id}/access`, "PUT", {
      viewRoleIds: mode === "open" ? null : mode === "admins" ? [] : picked,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PAGES_KEY });
      toast({ title: "Saved who can see this page" });
      onClose();
    },
    onError: (e: any) => toast({ title: "Couldn't save", description: e?.payload?.error ?? e?.message, variant: "destructive" }),
  });

  const option = (m: typeof mode, label: string, hint?: string) => (
    <label className={choice(mode === m)}>
      <input type="radio" name="knowledge-access" className="mt-0.5 accent-[hsl(var(--primary))]" checked={mode === m} onChange={() => setMode(m)} />
      <span className="font-normal">{label}{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
    </label>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg" data-testid="dialog-knowledge-access">
        <DialogHeader>
          <DialogTitle>Who can see "{page.title}"</DialogTitle>
          <DialogDescription>
            {insideCount > 0 ? `This also covers the ${insideCount === 1 ? "page" : `${insideCount} pages`} inside it. ` : ""}
            Admins always see every page. Clients never do.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          {option("open", parent ? `Same as "${parent.title}"` : "The whole team", parent ? audienceLabel(parent, roles) : undefined)}
          {option("admins", "Admins only", "Nobody else will see it in the list.")}
          {option("roles", "Only these roles", parent?.restricted ? `Only roles that can already see "${parent.title}" will get in.` : undefined)}
          {mode === "roles" && (
            <div className="ml-6 max-h-48 space-y-1.5 overflow-y-auto rounded-md border p-2">
              {teamRoles.length === 0 && <p className="text-xs text-muted-foreground">No roles found.</p>}
              {teamRoles.map((r) => (
                <label key={r.id} className="flex cursor-pointer items-center gap-2">
                  <Checkbox checked={picked.includes(r.id)} onCheckedChange={() => setPicked((p) => (p.includes(r.id) ? p.filter((x) => x !== r.id) : [...p, r.id]))} />
                  <span className="text-xs font-normal">{r.name}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || (mode === "roles" && picked.length === 0)} data-testid="button-save-knowledge-access">
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pick the page this one should sit inside. */
export function MoveDialog({ page, pages, roles, pending, onMove, onClose }: {
  page: TreePage;
  pages: TreePage[];
  roles: Role[];
  pending: boolean;
  onMove: (parentId: string | null) => void;
  onClose: () => void;
}) {
  const [to, setTo] = useState<string | null>(page.parentId);
  const off = new Set([page.id, ...insideOf(pages, page.id).map((p) => p.id)]);

  // Moving out of a private page can open this one up, so say who'll see it.
  const above = pages.find((p) => p.id === to)?.audience ?? null;
  const own = page.viewRoleIds ?? null;
  const after = above === null ? own : own === null ? above : own.filter((r) => above.includes(r));

  const rows = (parentId: string | null, depth: number): React.ReactNode[] =>
    childrenOf(pages, parentId).filter((p) => !off.has(p.id)).flatMap((p) => [
      <button key={p.id} type="button" aria-pressed={to === p.id} onClick={() => setTo(p.id)} className={cn("block w-full truncate rounded px-2 py-1.5 text-left text-sm", to === p.id ? "bg-primary/10 font-medium text-primary" : "hover-elevate")} style={{ paddingLeft: 8 + depth * 16 }}>
        {p.title}
      </button>,
      ...rows(p.id, depth + 1),
    ]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-testid="dialog-knowledge-move">
        <DialogHeader>
          <DialogTitle>Move "{page.title}"</DialogTitle>
          <DialogDescription>Choose the page it should sit inside. Any pages inside it move too.</DialogDescription>
        </DialogHeader>
        <div className="max-h-72 overflow-y-auto rounded-md border p-1">
          <button type="button" aria-pressed={to === null} onClick={() => setTo(null)} className={cn("block w-full rounded px-2 py-1.5 text-left text-sm", to === null ? "bg-primary/10 font-medium text-primary" : "hover-elevate")}>
            Top level
          </button>
          {rows(null, 1)}
        </div>
        {page.audience !== undefined && to !== page.parentId && (
          <p className="text-xs text-muted-foreground">After the move: {audienceLabel({ restricted: after !== null, audience: after }, roles)}.</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onMove(to)} disabled={pending || to === page.parentId} data-testid="button-confirm-move">{pending ? "Moving…" : "Move here"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
