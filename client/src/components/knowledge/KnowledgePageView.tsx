import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, FolderInput, Lock, MoreHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ToastAction } from "@/components/ui/toast";
import NotionEditor from "@/components/NotionEditor";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { usePermission } from "@/hooks/use-permission";
import { cn } from "@/lib/utils";
import { PageList } from "./PageList";
import { AccessDialog, MoveDialog, type Role } from "./KnowledgeDialogs";
import { PAGES_KEY, audienceLabel, childrenOf, insideOf, trail, type FullPage, type TreePage } from "./knowledge";

type Draft = { title?: string; contentHtml?: string; contentText?: string };
type SaveState = "saved" | "saving" | "failed" | "clash";

/** One page. It opens to read; Edit is the only way into the editor. */
export function KnowledgePageView({
  id, node, pages, startEditing, onAdd, onOpen,
}: {
  id: string;
  node: TreePage | undefined;
  pages: TreePage[];
  startEditing: boolean;
  onAdd: (parentId: string) => void;
  onOpen: (id: string | null) => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = !!(user as any)?.isAdminLike;
  const canAdd = usePermission("business.knowledge", "add");
  const canEdit = usePermission("business.knowledge", "edit");
  const canDelete = usePermission("business.knowledge", "delete");

  const pageKey = [...PAGES_KEY, id];
  const { data: page, isLoading, error, refetch } = useQuery<FullPage>({ queryKey: pageKey, refetchOnMount: "always", retry: false });
  const { data: roles = [] } = useQuery<Role[]>({ queryKey: ["/api/user-roles"], enabled: isAdmin });

  // ── Editing ───────────────────────────────────────────────────────────────
  // `editing` holds the page as it was when Edit was pressed. The editor is fed
  // that, never the live copy, so a save coming back can't move the cursor.
  const [editing, setEditing] = useState<FullPage | null>(null);
  const [title, setTitle] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [uploading, setUploading] = useState(false);
  const [opening, setOpening] = useState(false);
  const draft = useRef<Draft | null>(null);
  const version = useRef(0);
  const clashed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));

  /** Saves whatever is waiting. One save at a time; true when all is saved. */
  const save = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    queue.current = queue.current.then(async () => {
      const sending = draft.current;
      if (!sending) return true;
      if (clashed.current) return false;
      draft.current = null;
      try {
        const saved = (await apiRequest(`/api/knowledge/pages/${id}`, "PATCH", { ...sending, version: version.current })) as FullPage;
        version.current = saved.version;
        queryClient.setQueryData(pageKey, saved);
        queryClient.setQueryData<TreePage[]>(PAGES_KEY, (list) => list?.map((p) => (p.id === id ? { ...p, title: saved.title } : p)));
        if (!draft.current) setSaveState("saved");
        return !draft.current;
      } catch (e: any) {
        draft.current = { ...sending, ...(draft.current ?? {}) };
        clashed.current = e?.status === 409;
        setSaveState(clashed.current ? "clash" : "failed");
        return false;
      }
    });
    return queue.current;
  }, [id]);

  const change = (next: Draft) => {
    draft.current = { ...(draft.current ?? {}), ...next };
    if (clashed.current) return;
    setSaveState("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 800);
  };

  const beginEditing = (from: FullPage) => {
    draft.current = null;
    clashed.current = false;
    version.current = from.version;
    setTitle(from.title);
    setSaveState("saved");
    setEditing(from);
  };
  const edit = async () => {
    setOpening(true);
    const { data, isError } = await refetch(); // start from the latest copy
    setOpening(false);
    if (data && !isError) beginEditing(data);
    else toast({ title: "Couldn't open the page to edit", description: "Check your connection and try again.", variant: "destructive" });
  };
  const done = async () => { if (await save()) setEditing(null); };

  const started = useRef(false);
  useEffect(() => {
    if (startEditing && canEdit && page && !started.current) { started.current = true; beginEditing(page); }
  }, [startEditing, canEdit, page]);

  // Leaving the page saves what's waiting; closing the tab warns first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (draft.current) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (draft.current) save().then((ok) => { if (!ok) toast({ title: "Your last changes to a page weren't saved", variant: "destructive" }); });
    };
  }, [save]);

  // ── Moving, access, deleting ──────────────────────────────────────────────
  const [dialog, setDialog] = useState<"move" | "access" | "delete" | null>(null);
  // Opened after the menu has closed: a dialog opened in the same click is
  // closed again by the menu.
  const openDialog = (d: "move" | "access" | "delete") => setTimeout(() => setDialog(d), 0);
  const refreshAll = () => queryClient.invalidateQueries({ queryKey: PAGES_KEY });
  const fail = (what: string) => (e: any) => toast({ title: what, description: e?.payload?.error ?? e?.message, variant: "destructive" });

  const move = useMutation({
    mutationFn: (to: { parentId: string | null; index?: number }) => apiRequest(`/api/knowledge/pages/${id}/move`, "POST", to),
    onSuccess: () => { setDialog(null); refreshAll(); },
    onError: fail("Couldn't move the page"),
  });
  const restore = useMutation({
    mutationFn: () => apiRequest(`/api/knowledge/pages/${id}/restore`, "POST"),
    onSuccess: async () => { await refreshAll(); onOpen(id); },
    onError: fail("Couldn't bring the page back"),
  });
  const remove = useMutation({
    mutationFn: () => apiRequest(`/api/knowledge/pages/${id}`, "DELETE"),
    onSuccess: () => {
      draft.current = null;
      setDialog(null);
      toast({
        title: `"${node?.title ?? "Page"}" deleted`,
        action: <ToastAction altText="Undo delete" onClick={() => restore.mutate()}>Undo</ToastAction>,
      });
      onOpen(node?.parentId ?? null);
      queryClient.removeQueries({ queryKey: pageKey });
      queryClient.invalidateQueries({ queryKey: PAGES_KEY, exact: true });
    },
    onError: fail("Couldn't delete the page"),
  });

  const crumbs = trail(pages, id);
  const siblings = node ? childrenOf(pages, node.parentId) : [];
  const at = siblings.findIndex((p) => p.id === id);
  const inside = insideOf(pages, id);
  const kids = childrenOf(pages, id);
  const missing = (error as any)?.status === 404;

  const status = { saved: "Saved", saving: "Saving…", failed: "Not saved", clash: "Not saved" }[saveState];

  return (
    <>
      <div className="flex min-h-10 flex-shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[hsl(var(--sheet-border))] px-3 py-1.5 md:px-4">
        <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs md:hidden" onClick={() => onOpen(null)} data-testid="button-all-pages">
          <ArrowLeft className="h-3.5 w-3.5" />All pages
        </Button>
        <nav aria-label="Where this page is" className="hidden min-w-0 flex-1 items-center gap-1 overflow-hidden text-xs text-muted-foreground md:flex">
          <button type="button" className="flex-shrink-0 hover:text-foreground" onClick={() => onOpen(null)}>Knowledge Base</button>
          {crumbs.map((c, i) => (
            <span key={c.id} className="flex min-w-0 items-center gap-1">
              <span aria-hidden>/</span>
              {i === crumbs.length - 1
                ? <span className="truncate text-foreground">{editing ? title || "Untitled" : c.title}</span>
                : <button type="button" className="truncate hover:text-foreground" onClick={() => onOpen(c.id)}>{c.title}</button>}
            </span>
          ))}
        </nav>
        {page && !missing && (
          <div className="ml-auto flex items-center gap-2">
            {editing ? (
              <span className={cn("text-xs", saveState === "failed" || saveState === "clash" ? "font-medium text-destructive" : "text-muted-foreground")} role="status" data-testid="knowledge-save-state">{uploading ? "Adding photo…" : status}</span>
            ) : (
              <span className="flex items-center gap-1 rounded-full bg-[hsl(var(--primary-light))] px-2.5 py-0.5 text-xs text-primary" data-testid="knowledge-audience">
                {page.restricted && <Lock className="h-3 w-3" />}
                {audienceLabel(page, roles)}
              </span>
            )}
            {canEdit && (editing ? (
              <Button size="sm" className="h-7 text-xs" onClick={done} disabled={uploading || saveState === "clash"} data-testid="button-done-editing">Done</Button>
            ) : (
              <Button size="sm" className="h-7 text-xs" onClick={edit} disabled={opening} data-testid="button-edit-page">{opening ? "Opening…" : "Edit"}</Button>
            ))}
            {!editing && (canEdit || canDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="More page options" data-testid="button-page-menu"><MoreHorizontal className="h-4 w-4" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canEdit && (
                    <>
                      <DropdownMenuItem disabled={at <= 0 || move.isPending} onSelect={() => move.mutate({ parentId: node!.parentId, index: at - 1 })}><ArrowUp className="mr-2 h-3.5 w-3.5" />Move up</DropdownMenuItem>
                      <DropdownMenuItem disabled={at < 0 || at >= siblings.length - 1 || move.isPending} onSelect={() => move.mutate({ parentId: node!.parentId, index: at + 1 })}><ArrowDown className="mr-2 h-3.5 w-3.5" />Move down</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => openDialog("move")}><FolderInput className="mr-2 h-3.5 w-3.5" />Move inside another page</DropdownMenuItem>
                    </>
                  )}
                  {canEdit && isAdmin && <DropdownMenuItem onSelect={() => openDialog("access")}><Lock className="mr-2 h-3.5 w-3.5" />Who can see this page</DropdownMenuItem>}
                  {canDelete && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive" onSelect={() => openDialog("delete")}><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-6 md:py-8">
          {!page || missing ? (
            isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : (
              <div className="flex flex-col items-start gap-3 text-sm">
                <p>{missing ? "This page isn't here. It may have been deleted, or you may not have access to it." : "The page didn't load."}</p>
                {missing
                  ? <Button size="sm" variant="outline" onClick={() => onOpen(null)}>Back to the Knowledge Base</Button>
                  : <Button size="sm" variant="outline" onClick={() => refetch()}>Try again</Button>}
              </div>
            )
          ) : editing ? (
            <>
              {(saveState === "clash" || saveState === "failed") && (
                <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-[hsl(var(--coral-light))] px-3 py-2 text-sm dark:text-black">
                  <span>
                    {saveState === "clash"
                      ? "Someone else changed this page while you were editing, so your latest changes aren't saved. Copy anything you need, then load their version."
                      : "Your latest changes aren't saved yet. Check your connection."}
                  </span>
                  {saveState === "clash"
                    ? <Button size="sm" variant="outline" onClick={() => { draft.current = null; clashed.current = false; setEditing(null); refetch(); }}>Load their version</Button>
                    : <Button size="sm" variant="outline" onClick={() => { setSaveState("saving"); save(); }}>Try again</Button>}
                </div>
              )}
              <input
                value={title}
                autoFocus={startEditing}
                onFocus={(e) => { if (title === "Untitled") e.target.select(); }}
                onChange={(e) => { setTitle(e.target.value); change({ title: e.target.value }); }}
                maxLength={300}
                placeholder="Page title"
                aria-label="Page title"
                className="mb-4 w-full rounded-md border border-input bg-transparent px-2 py-1 text-2xl font-bold tracking-tight outline-none focus:border-primary"
                data-testid="input-page-title"
              />
              <NotionEditor
                key={`edit-${editing.version}`}
                content={editing.contentHtml}
                onChange={(contentHtml, contentText) => change({ contentHtml, contentText })}
                onUploadingChange={setUploading}
                showToolbar
                showBlockMenu={false}
                placeholder="Start writing, or add a photo…"
              />
            </>
          ) : (
            <>
              <h1 className="mb-4 break-words text-2xl font-bold tracking-tight md:text-3xl" data-testid="knowledge-page-title">{page.title}</h1>
              {page.contentHtml
                ? <NotionEditor key={`read-${page.version}`} content={page.contentHtml} editable={false} className="[&_.ProseMirror]:min-h-0" />
                : kids.length === 0 && <p className="text-sm text-muted-foreground">{canEdit ? "This page is empty. Press Edit to write something." : "This page is empty."}</p>}
              {kids.length > 0 && (
                <div className="mt-8">
                  <h2 className="mb-2 text-sm font-semibold">Pages inside {page.title}</h2>
                  <PageList pages={pages} parentId={id} onOpen={onOpen} />
                </div>
              )}
              <div className="mt-8 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
                {canAdd && <Button size="sm" variant="outline" className="text-xs" onClick={() => onAdd(id)} data-testid="button-add-inside">Add a page inside {page.title}</Button>}
                <span className="ml-auto">
                  Updated {new Date(page.updatedAt).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}
                  {page.updatedByName ? ` by ${page.updatedByName}` : ""}
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      {dialog === "move" && node && <MoveDialog page={node} pages={pages} roles={roles} pending={move.isPending} onMove={(parentId) => move.mutate({ parentId })} onClose={() => setDialog(null)} />}
      {dialog === "access" && node && <AccessDialog page={node} parent={pages.find((p) => p.id === node.parentId)} roles={roles} insideCount={inside.length} onClose={() => setDialog(null)} />}
      <AlertDialog open={dialog === "delete"} onOpenChange={(o) => !o && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{node?.title}"?</AlertDialogTitle>
            <AlertDialogDescription>
              {inside.length > 0
                ? `The ${inside.length === 1 ? "page" : `${inside.length} pages`} inside it will go too: ${inside.slice(0, 5).map((p) => p.title).join(", ")}${inside.length > 5 ? "…" : ""}. `
                : ""}
              You can undo this straight after.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()} data-testid="button-confirm-delete-page">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
