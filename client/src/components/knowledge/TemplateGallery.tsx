import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MoreHorizontal, Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { BUILT_IN_TEMPLATES } from "@shared/knowledgeTemplates";
import { KnowledgeEditor } from "./KnowledgeEditor";
import { ConfirmDialog, NameDialog } from "./KnowledgeDialogs";
import { afterMenu } from "./KnowledgeSidebar";
import { childrenOf, errorText, type Can, type TreePage } from "./knowledge";

const TEMPLATES_KEY = ["/api/knowledge/templates"];
const HEAD = "px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.4px] text-[var(--kb-faint)]";

interface SavedTemplate { id: string; name: string; description: string; icon: string | null; contentHtml: string; createdByName?: string | null }
export interface NewPage { title: string; icon: string | null; contentHtml: string; parentId: string | null }

/** Start a page from a template, or look after the company's own templates. */
export function TemplateGallery({ pages, parentId, can, pending, onCreate, onClose }: {
  pages: TreePage[]; parentId: string | null; can: Can; pending: boolean; onCreate: (p: NewPage) => void; onClose: () => void;
}) {
  const { toast } = useToast();
  const { data: saved = [], isFetching } = useQuery<SavedTemplate[]>({ queryKey: TEMPLATES_KEY, refetchOnMount: "always" });
  const [pickedId, setPickedId] = useState("blank");
  const [to, setTo] = useState<string | null>(parentId);
  const [renaming, setRenaming] = useState<SavedTemplate | null>(null);
  const [deleting, setDeleting] = useState<SavedTemplate | null>(null);
  const [editing, setEditing] = useState<{ id: string; html: string } | null>(null);
  const all = [...BUILT_IN_TEMPLATES, ...saved];
  const picked = all.find((t) => t.id === pickedId) ?? all[0];
  const mine = saved.some((t) => t.id === picked.id);

  const change = useMutation({
    mutationFn: ({ id, ...data }: { id: string; name?: string; contentHtml?: string }) => apiRequest(`/api/knowledge/templates/${id}`, "PATCH", data),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY }); setRenaming(null); setEditing(null); },
    onError: (e: any) => toast({ title: "Couldn't save the template", description: errorText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/knowledge/templates/${id}`, "DELETE"),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY }); setPickedId("blank"); },
    onError: (e: any) => toast({ title: "Couldn't delete the template", description: errorText(e), variant: "destructive" }),
  });

  const options: Array<{ id: string; label: string }> = [];
  const walk = (from: string | null, depth: number) => childrenOf(pages, from).forEach((p) => {
    options.push({ id: p.id, label: `${"\u2003".repeat(depth)}${depth ? p.title : p.title.toUpperCase()}` });
    walk(p.id, depth + 1);
  });
  walk(null, 0);

  const item = (t: { id: string; name: string; description: string; icon: string | null }, own?: SavedTemplate) => (
    <div key={t.id} className={cn("flex items-center rounded-lg border", picked.id === t.id ? "border-[var(--kb-soft-text)] bg-[var(--kb-soft)]" : "border-transparent hover:bg-[var(--kb-hover)]")}>
      <button type="button" aria-pressed={picked.id === t.id} onClick={() => { setPickedId(t.id); setEditing(null); }} className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left" data-testid={`template-${t.id}`}>
        <span className="w-5 flex-shrink-0 text-center text-base leading-none">{t.icon || "📄"}</span>
        <span className="min-w-0">
          <span className={cn("block truncate text-[13px] font-medium", picked.id === t.id && "text-[var(--kb-soft-text)]")}>{t.name}</span>
          <span className="block truncate text-[11.5px] text-[var(--kb-faint)]">{own ? t.description || `Saved by ${own.createdByName ?? "the team"}` : t.description}</span>
        </span>
      </button>
      {own && can.manage_templates && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`Options for ${t.name}`} className="flex h-8 w-8 flex-shrink-0 items-center justify-center text-[var(--kb-faint)] max-md:h-11 max-md:w-11" data-testid={`template-menu-${t.id}`}><MoreHorizontal className="h-3.5 w-3.5" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={afterMenu(() => setRenaming(own))}>Rename</DropdownMenuItem>
            <DropdownMenuItem onSelect={afterMenu(() => { setPickedId(own.id); setEditing({ id: own.id, html: own.contentHtml }); })}>Edit</DropdownMenuItem>
            <DropdownMenuItem className="text-destructive" onSelect={afterMenu(() => setDeleting(own))}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="flex h-[min(650px,calc(100dvh-2rem))] w-[calc(100vw-1.5rem)] max-w-[960px] flex-col gap-0 overflow-hidden p-0" data-testid="dialog-template-gallery">
          <div className="flex flex-shrink-0 flex-wrap items-center gap-3 border-b border-[var(--kb-line)] py-3.5 pl-5 pr-12">
            <DialogTitle className="flex items-center gap-2.5 text-base"><Sparkles className="h-4 w-4 text-[var(--kb-soft-text)]" />New page from template</DialogTitle>
            <DialogDescription className="rounded-full bg-[var(--kb-soft)] px-2.5 py-0.5 text-[11.5px] text-[var(--kb-soft-text)] max-md:hidden">Tip: save any existing page as a template with ⋯</DialogDescription>
          </div>
          <div className="flex min-h-0 flex-1 max-md:flex-col">
            <div className="flex-shrink-0 overflow-y-auto border-[var(--kb-line)] bg-[var(--kb-tint)] p-2 max-md:max-h-[42%] max-md:border-b md:w-[270px] md:border-r">
              <p className={HEAD}>Built-in templates</p>
              {BUILT_IN_TEMPLATES.map((t) => item(t))}
              <p className={HEAD}>Your templates</p>
              {saved.map((t) => item(t, t))}
              {!saved.length && <p className="px-3 py-1 text-xs text-muted-foreground">{isFetching ? "Loading…" : "None yet."}</p>}
            </div>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 py-4 md:px-6">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.4px] text-[var(--kb-faint)]">{editing ? "Editing template" : "Template preview"} · {picked.name}</p>
                {mine && !editing && <span className="rounded-full bg-[var(--kb-chip)] px-2.5 py-0.5 text-[11px] text-muted-foreground">Editable by roles with Manage templates</span>}
              </div>
              <div className={cn("rounded-[10px] border border-[var(--kb-line)] py-5", editing ? "bg-card pl-9 pr-5" : "flex-[1_0_auto] bg-[var(--kb-tint)] px-5")}>
                {!editing && <p className="mb-3 text-xl font-bold">{picked.icon} {picked.name}</p>}
                {picked.contentHtml || editing
                  ? <KnowledgeEditor key={`${picked.id}-${!!editing}`} compact content={editing ? editing.html : picked.contentHtml} editable={!!editing} onChange={(html) => setEditing((e) => e && { ...e, html })} pages={pages} />
                  : <p className="text-sm text-muted-foreground">An empty page.</p>}
              </div>
            </div>
          </div>
          <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-t border-[var(--kb-line)] px-5 py-3">
            {editing ? (
              <>
                <Button variant="outline" className="ml-auto" onClick={() => setEditing(null)}>Cancel</Button>
                <Button disabled={change.isPending} onClick={() => change.mutate({ id: editing.id, contentHtml: editing.html })} data-testid="button-save-template">Save template</Button>
              </>
            ) : (
              <>
                <label className="flex min-w-0 flex-[1_1_100%] items-center gap-2 md:flex-1 text-[13px] font-normal">
                  <span className="flex-shrink-0 text-muted-foreground">Destination section:</span>
                  <select value={to ?? ""} onChange={(e) => setTo(e.target.value || null)} className="h-11 min-w-0 flex-1 md:max-w-[260px] rounded-md border border-input bg-card px-2 text-base md:h-8 md:text-[13px]" data-testid="select-template-section">
                    <option value="">New section (top level)</option>
                    {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </label>
                <Button variant="outline" onClick={onClose}>Cancel</Button>
                <Button disabled={pending} onClick={() => onCreate({ title: "Untitled", icon: picked.id === "blank" ? null : picked.icon, contentHtml: picked.contentHtml, parentId: to })} data-testid="button-use-template">
                  <Plus className="mr-1.5 h-3.5 w-3.5" />{pending ? "Adding…" : mine || picked.id !== "blank" ? "Use template" : "Add page"}
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {renaming && <NameDialog title="Rename template" value={renaming.name} label="Template name" action="Rename" pending={change.isPending} onSave={(name) => change.mutate({ id: renaming.id, name })} onClose={() => setRenaming(null)} />}
      {deleting && <ConfirmDialog title={`Delete the "${deleting.name}" template?`} body="Pages already made from it stay as they are. This can't be undone." action="Delete template" onConfirm={() => { remove.mutate(deleting.id); setDeleting(null); }} onClose={() => setDeleting(null)} />}
    </>
  );
}
