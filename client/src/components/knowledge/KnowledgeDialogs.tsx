import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Lock, RotateCcw, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { TRASH_DAYS } from "@shared/knowledgeBase";
import { SearchBox } from "./KnowledgeSidebar";
import { auDate, childrenOf, count, errorText, insideOf, refreshKnowledge, trail, type Can, type TreePage } from "./knowledge";

const row = (on: boolean) => cn(
  "flex min-h-[44px] w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] md:min-h-[32px]",
  on ? "bg-[var(--kb-soft)] font-medium text-[var(--kb-soft-text)]" : "hover:bg-[var(--kb-hover)]",
);

/** Pick where a page goes, then where among the pages there. Works without dragging. */
export function MoveDialog({ page, pages, pending, onMove, onClose }: {
  page: TreePage; pages: TreePage[]; pending: boolean;
  onMove: (to: { parentId: string | null; index?: number }) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [to, setTo] = useState<string | null>(page.parentId);
  const siblings = childrenOf(pages, to).filter((p) => p.id !== page.id);
  const here = childrenOf(pages, page.parentId).indexOf(page);
  const [at, setAt] = useState<number>(here);
  const pick = (id: string | null) => {
    setTo(id);
    setAt(id === page.parentId ? here : childrenOf(pages, id).filter((p) => p.id !== page.id).length);
  };
  const off = useMemo(() => new Set([page.id, ...insideOf(pages, page.id).map((p) => p.id)]), [pages, page.id]);
  const term = q.trim().toLowerCase();

  const rows: Array<{ p: TreePage; depth: number }> = [];
  const walk = (parentId: string | null, depth: number) => childrenOf(pages, parentId).forEach((p) => {
    if (off.has(p.id)) return;
    if (!term || p.title.toLowerCase().includes(term)) rows.push({ p, depth: term ? 0 : depth });
    walk(p.id, depth + 1);
  });
  walk(null, 0);
  const same = to === page.parentId && at === here;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-testid="dialog-knowledge-move">
        <DialogHeader>
          <DialogTitle>Move "{page.title}"</DialogTitle>
          <DialogDescription>Any pages inside it move too.</DialogDescription>
        </DialogHeader>
        <SearchBox big value={q} onChange={setQ} placeholder="Search sections and pages…" testId="input-move-search" />
        <div className="max-h-[40vh] overflow-y-auto rounded-md border border-[var(--kb-line)] p-1">
          {!term && <button type="button" aria-pressed={to === null} onClick={() => pick(null)} className={row(to === null)}>Top level (its own section)</button>}
          {rows.map(({ p, depth }) => (
            <button key={p.id} type="button" aria-pressed={to === p.id} onClick={() => pick(p.id)} className={row(to === p.id)} style={{ paddingLeft: 10 + depth * 16 }} data-testid={`move-to-${p.id}`}>
              <span className="min-w-0 flex-1 truncate">
                {p.title}
                {term && p.parentId && <span className="ml-2 text-xs font-normal text-[var(--kb-faint)]">{trail(pages, p.parentId).map((x) => x.title).join(" / ")}</span>}
              </span>
              {p.restricted && <Lock className="h-3 w-3 flex-shrink-0" aria-label={p.audienceLabel} />}
            </button>
          ))}
          {term && rows.length === 0 && <p className="px-2.5 py-3 text-xs text-muted-foreground">No page called "{q.trim()}".</p>}
        </div>
        {siblings.length > 0 && (
          <label className="flex items-center gap-2 text-[13px] font-normal">
            <span className="flex-shrink-0">Place it</span>
            <select value={at} onChange={(e) => setAt(Number(e.target.value))} className="h-11 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-base md:h-8 md:text-[13px]" data-testid="select-move-place">
              <option value={0}>First</option>
              {siblings.map((s, i) => <option key={s.id} value={i + 1}>{`After ${s.title}`}</option>)}
            </select>
          </label>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={pending || same} onClick={() => onMove({ parentId: to, index: at })} data-testid="button-confirm-move">Move here</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One short line of text: a page's new name, or a template's. */
export function NameDialog({ title, value, label, action, pending, onSave, onClose }: {
  title: string; value: string; label: string; action: string; pending: boolean; onSave: (v: string) => void; onClose: () => void;
}) {
  const [v, setV] = useState(value);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm" data-testid="dialog-knowledge-name">
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSave(v.trim()); }}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="sr-only">{label}</DialogDescription>
          </DialogHeader>
          <Input value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} autoFocus maxLength={120} aria-label={label} className="h-11 text-base md:h-9 md:text-sm" data-testid="input-knowledge-name" />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || !v.trim()} data-testid="button-save-knowledge-name">{action}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog({ title, body, action, onConfirm, onClose }: { title: string; body: string; action: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{title}</AlertDialogTitle><AlertDialogDescription>{body}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={onConfirm} data-testid="button-knowledge-confirm">{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface TrashItem { id: string; title: string; icon: string | null; deletedAt: string; inside: number; from: string | null }

export function TrashDialog({ can, onClose }: { can: Can; onClose: () => void }) {
  const { toast } = useToast();
  const { data = [], isLoading, isError, refetch } = useQuery<TrashItem[]>({ queryKey: ["/api/knowledge/trash"], refetchOnMount: "always" });
  const [gone, setGone] = useState<TrashItem | null>(null);
  const fail = (title: string) => (e: any) => toast({ title, description: errorText(e), variant: "destructive" });
  const restore = useMutation({
    mutationFn: (t: TrashItem) => apiRequest(`/api/knowledge/pages/${t.id}/restore`, "POST"),
    onSuccess: (_r, t) => { refreshKnowledge(); toast({ title: `"${t.title}" is back` }); },
    onError: fail("Couldn't restore the page"),
  });
  const destroy = useMutation({
    mutationFn: (t: TrashItem) => apiRequest(`/api/knowledge/trash/${t.id}`, "DELETE"),
    onSuccess: refreshKnowledge,
    onError: fail("Couldn't delete the page"),
  });
  const leaves = (d: string) => auDate(new Date(new Date(d).getTime() + TRASH_DAYS * 86_400_000));

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-lg" data-testid="dialog-knowledge-trash">
          <DialogHeader>
            <DialogTitle>Trash</DialogTitle>
            <DialogDescription>Pages stay here for {TRASH_DAYS} days, then they're gone for good.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto">
            {isLoading ? <p className="py-4 text-sm text-muted-foreground">Loading…</p>
              : isError ? <p className="py-4 text-sm text-muted-foreground">The Trash didn't load. <button type="button" className="underline" onClick={() => refetch()}>Try again</button></p>
              : data.length === 0 ? <p className="py-4 text-sm text-muted-foreground">The Trash is empty.</p>
              : data.map((t) => (
                <div key={t.id} className="flex items-center gap-2 border-b border-[var(--kb-line)] py-2 last:border-0" data-testid={`trash-${t.id}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{t.icon ? `${t.icon} ` : ""}{t.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {[t.from && `Was in ${t.from}`, t.inside > 0 && `${count(t.inside, "page")} inside`, `Gone for good ${leaves(t.deletedAt)}`].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" className="h-11 text-xs md:h-7" disabled={restore.isPending} onClick={() => restore.mutate(t)} data-testid={`restore-${t.id}`}><RotateCcw className="mr-1.5 h-3 w-3" />Restore</Button>
                  {can.delete && (
                    <Button size="icon" variant="ghost" className="h-11 w-11 text-destructive md:h-7 md:w-7" aria-label={`Delete ${t.title} for good`} onClick={() => setGone(t)} data-testid={`destroy-${t.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>
                  )}
                </div>
              ))}
          </div>
        </DialogContent>
      </Dialog>
      {gone && (
        <ConfirmDialog
          title={`Delete "${gone.title}" for good?`}
          body={`${gone.inside > 0 ? `The ${count(gone.inside, "page")} inside it will go too. ` : ""}This can't be undone.`}
          action="Delete for good" onConfirm={() => { destroy.mutate(gone); setGone(null); }} onClose={() => setGone(null)}
        />
      )}
    </>
  );
}
