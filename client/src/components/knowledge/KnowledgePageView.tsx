import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronRight, Clock, FileText, ImagePlus, Lock, MoreHorizontal, Pencil, Plus, Smile, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { useSocket } from "@/lib/socket";
import { cn } from "@/lib/utils";
import { AudiencePill } from "./KnowledgeAudience";
import { KnowledgeEditor } from "./KnowledgeEditor";
import { KnowledgeHistory } from "./KnowledgeHistory";
import { ViewAsMenu } from "./KnowledgeHome";
import { RowMenuItems, RowSheet, afterMenu, type OnRowAction } from "./KnowledgeSidebar";
import {
  PAGES_URL, TREE_URL, asRole, childrenOf, errorText, refreshTree, trail, updatedLine, uploadKnowledgeFile, useViewAs, type Can, type FullPage, type Tree,
} from "./knowledge";

type Draft = { title?: string; contentHtml?: string; icon?: string | null; coverUrl?: string | null };
const ICONS = "📄 📘 📋 📌 ⭐ 🚚 🚗 🛻 🚙 🚜 🏗️ 🛠️ 🔧 🔨 🪚 🪜 🧰 ⚙️ 🔩 🔋 ⛽ 🔑 🔒 🦺 ⛑️ ⚠️ 🧯 🩹 🏠 🏢 🧱 🪵 🚿 💡 🔌 🎨 📐 📏 📦 🗓️ 💰 🧾 📞 👷 👋 🎓 🖥️ 🌧️".split(" ");

function IconPicker({ icon, onPick }: { icon: string | null; onPick: (icon: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState("");
  const pick = (v: string | null) => { onPick(v); setOwn(""); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={icon ? "Change icon" : "Add an icon"} className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-[var(--kb-soft)] text-xl max-md:h-11 max-md:w-11" data-testid="button-page-icon">{icon ?? <Smile className="h-4 w-4 text-[var(--kb-soft-text)]" />}</button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-2">
        <div className="grid grid-cols-8 gap-0.5">
          {ICONS.map((i) => <button key={i} type="button" aria-label={`Use ${i}`} onClick={() => pick(i)} className="flex h-8 items-center justify-center rounded text-lg hover:bg-[var(--kb-hover)]">{i}</button>)}
        </div>
        <form className="mt-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (own.trim()) pick(own.trim().slice(0, 16)); }}>
          <input value={own} onChange={(e) => setOwn(e.target.value)} maxLength={16} placeholder="Or type any emoji" aria-label="Any emoji" className="h-9 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 text-base outline-none md:h-8 md:text-xs" />
          {icon && <Button type="button" size="sm" variant="ghost" onClick={() => pick(null)}>Remove</Button>}
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** One page. It opens to read; Edit is the only way to change it. */
export function KnowledgePageView({ id, tree, can, startEditing, onOpen, onAdd, onAction, onSettings, onSaveTemplate }: {
  id: string; tree: Tree; can: Can; startEditing: boolean;
  onOpen: (id: string | null) => void; onAdd: (parentId: string) => void; onAction: OnRowAction; onSettings: () => void; onSaveTemplate: (page: FullPage) => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { socket } = useSocket();
  const phone = useIsMobile();
  const viewAs = useViewAs();
  const { pages } = tree;
  const node = pages.find((p) => p.id === id);
  const key = [asRole(`${PAGES_URL}/${id}`, viewAs)];
  const { data: page, isLoading, error, refetch } = useQuery<FullPage>({ queryKey: key, refetchOnMount: "always", retry: false });
  const missing = (error as any)?.status === 404;

  // ── Editing: the last save wins, every version is in History ──────────────
  const [editing, setEditing] = useState<FullPage | null>(null);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [cover, setCover] = useState<string | null>(null);
  const [state, setState] = useState<"saved" | "saving" | "failed">("saved");
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const draft = useRef<Draft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));

  /** Saves whatever is waiting, one save at a time. True when all of it is in. */
  const save = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    queue.current = queue.current.then(async () => {
      const sending = draft.current;
      if (!sending) return true;
      draft.current = null;
      try {
        const saved = await apiRequest(`${PAGES_URL}/${id}`, "PATCH", sending) as Pick<FullPage, "version" | "updatedAt" | "updatedByName">;
        queryClient.setQueryData<FullPage>([`${PAGES_URL}/${id}`], (p) => p && { ...p, ...sending, ...saved });
        queryClient.setQueryData<Tree>([TREE_URL], (t) => t && {
          ...t,
          pages: t.pages.map((p) => (p.id === id ? { ...p, ...saved, ...(sending.title !== undefined && { title: sending.title.trim() || "Untitled" }), ...(sending.icon !== undefined && { icon: sending.icon }) } : p)),
        });
        if (!draft.current) setState("saved");
        return !draft.current;
      } catch {
        draft.current = { ...sending, ...(draft.current ?? {}) };
        setState("failed");
        return false;
      }
    });
    return queue.current;
  }, [id]);
  const change = useCallback((next: Draft) => {
    draft.current = { ...(draft.current ?? {}), ...next };
    setState("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 800);
  }, [save]);

  const begin = (from: FullPage) => {
    setTitle(from.title); setIcon(from.icon); setCover(from.coverUrl);
    setState("saved");
    setEditing(from);
  };
  const edit = async () => {
    setOpening(true);
    const { data, isError } = await refetch(); // start from the latest words
    setOpening(false);
    if (data && !isError) begin(data);
    else toast({ title: "Couldn't open the page to edit", description: "Check your connection and try again.", variant: "destructive" });
  };
  const done = async () => { if (await save()) setEditing(null); };

  const started = useRef(false);
  useEffect(() => {
    if (startEditing && can.edit && page && !started.current) { started.current = true; begin(page); }
  }, [startEditing, can.edit, page]);

  // Leaving saves what's waiting; closing the tab warns first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (draft.current) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (draft.current) save().then((ok) => { if (!ok) toast({ title: "Your last changes to a page weren't saved", variant: "destructive" }); });
    };
  }, [save]);

  // ── Live: someone else's saves, who is editing, and losing access ─────────
  const [editors, setEditors] = useState<Array<{ userId: string; name: string }>>([]);
  const isEditing = !!editing;
  const editingRef = useRef(false);
  editingRef.current = isEditing;
  useEffect(() => {
    if (!socket || viewAs) return;
    const join = () => socket.emit("knowledge:open", { pageId: id, editing: editingRef.current });
    const mine = (m: { pageId: string }) => m.pageId === id;
    const onSaved = (m: { pageId: string; by: string }) => { if (mine(m) && !editingRef.current && m.by !== (user as any)?.id) refetch(); };
    const onEditors = (m: { pageId: string; editors: typeof editors }) => { if (mine(m)) setEditors(m.editors); };
    const onRecheck = (m: { pageId: string }) => { if (mine(m)) { refetch(); join(); } };
    join();
    socket.on("connect", join);
    socket.on("knowledge:saved", onSaved);
    socket.on("knowledge:editors", onEditors);
    socket.on("knowledge:recheck", onRecheck);
    return () => {
      socket.emit("knowledge:open", { pageId: null });
      socket.off("connect", join);
      socket.off("knowledge:saved", onSaved);
      socket.off("knowledge:editors", onEditors);
      socket.off("knowledge:recheck", onRecheck);
    };
  }, [socket, id, viewAs, (user as any)?.id]);
  useEffect(() => { if (socket && !viewAs) socket.emit("knowledge:open", { pageId: id, editing: isEditing }); }, [socket, id, viewAs, isEditing]);
  const others = editors.filter((e) => e.userId !== (user as any)?.id).map((e) => e.name);

  const [history, setHistory] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const coverInput = useRef<HTMLInputElement>(null);
  const pickCover = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try { const { url } = await uploadKnowledgeFile(file); setCover(url); change({ coverUrl: url }); }
    catch (e: any) { toast({ title: "Couldn't add the cover", description: errorText(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };

  const crumbs = trail(pages, id);
  const kids = childrenOf(pages, id);
  const shownCover = editing ? cover : page?.coverUrl;
  const shownIcon = editing ? icon : page?.icon;
  const tool = "flex h-7 flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--kb-line)] bg-card px-2.5 text-xs font-medium max-md:h-11";

  return (
    <>
      <div className={cn("z-20 flex min-h-10 flex-shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-[var(--kb-line)] bg-[var(--kb-tint)] px-3 py-1.5 transition-shadow md:px-5", scrolled && "shadow-[0_2px_6px_rgba(0,0,0,0.07)]")} data-testid="knowledge-toolbar">
        <button type="button" className="flex h-11 items-center gap-1.5 pr-2 text-[13px] font-medium md:hidden" onClick={() => onOpen(null)} data-testid="button-all-pages"><ArrowLeft className="h-4 w-4" />All pages</button>
        <nav aria-label="Where this page is" className="hidden min-w-0 items-center gap-1 overflow-hidden text-[13px] text-muted-foreground md:flex">
          {crumbs.map((c, i) => (
            <span key={c.id} className="flex min-w-0 items-center gap-1">
              {i > 0 && <span aria-hidden>/</span>}
              {i === crumbs.length - 1 ? <span className="truncate text-foreground">{editing ? title || "Untitled" : c.title}</span>
                : <button type="button" className="truncate hover:text-foreground" onClick={() => onOpen(c.id)}>{c.title}</button>}
            </span>
          ))}
        </nav>
        {page && !missing && (
          <>
            {!editing && node?.restricted && <span className="hidden flex-shrink-0 items-center gap-1 rounded-full bg-[var(--kb-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--kb-soft-text)] md:flex"><Lock className="h-3 w-3" />Restricted</span>}
            {editing && (
              <span role="status" className={cn("flex flex-shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium", state === "saved" && !busy ? "bg-[var(--kb-ok)] text-[var(--kb-ok-text)]" : state === "failed" ? "bg-destructive/10 text-destructive" : "bg-[var(--kb-chip)] text-muted-foreground")} data-testid="knowledge-save-state">
                {busy ? "Uploading…" : state === "saved" ? <><Check className="h-3 w-3" />Saved</> : state === "saving" ? "Saving…" : "Not saved"}
              </span>
            )}
            <span className="hidden truncate text-xs text-[var(--kb-faint)] lg:block" data-testid="knowledge-updated">{updatedLine(page)}</span>
            <div className="ml-auto flex items-center gap-2">
              {!phone && !editing && <ViewAsMenu tree={tree} />}
              {node && <AudiencePill page={node} tree={tree} canManage={can.manage_visibility} onSettings={onSettings} />}
              {can.edit && !phone && <button type="button" className={tool} onClick={async () => { if (!editing || (await save())) setHistory(true); }} data-testid="button-history"><Clock className="h-3.5 w-3.5" />History</button>}
              {can.edit && (editing
                ? <button type="button" onClick={done} disabled={busy} className={cn(tool, "border-primary bg-primary text-primary-foreground disabled:opacity-60")} data-testid="button-done-editing"><Check className="h-3.5 w-3.5" />Done</button>
                : <button type="button" onClick={edit} disabled={opening} className={cn(tool, phone && "border-primary bg-primary text-primary-foreground")} data-testid="button-edit-page"><Pencil className="h-3.5 w-3.5" />{opening ? "Opening…" : "Edit"}</button>)}
              {node && (phone ? (
                <button type="button" aria-label="More page options" className={cn(tool, "w-11 justify-center px-0")} onClick={() => setSheet(true)} data-testid="button-page-menu"><MoreHorizontal className="h-4 w-4" /></button>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><button type="button" aria-label="More page options" className={cn(tool, "px-2")} data-testid="button-page-menu"><MoreHorizontal className="h-3.5 w-3.5" /></button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    {can.manage_templates && <DropdownMenuItem className="gap-2.5 text-[13px]" onSelect={afterMenu(async () => { if (await save()) onSaveTemplate(queryClient.getQueryData<FullPage>(key) ?? page); })} data-testid="menu-save-template"><Sparkles className="h-3.5 w-3.5" />Save as template</DropdownMenuItem>}
                    <RowMenuItems page={node} can={can} onAction={onAction} />
                  </DropdownMenuContent>
                </DropdownMenu>
              ))}
            </div>
          </>
        )}
      </div>
      {others.length > 0 && page && !missing && (
        <p role="status" className="flex-shrink-0 border-b border-[var(--kb-warn-line)] bg-[var(--kb-warn)] px-5 py-1.5 text-xs" data-testid="knowledge-editing-now">
          <b>{others.join(" and ")}</b> {others.length === 1 ? "is" : "are"} editing this page.{editing ? " If you both change it, the last save wins. Earlier versions are in History." : ""}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 2)}>
        {!page || missing ? (
          <div className="px-6 py-8 text-sm">
            {isLoading ? <p className="text-muted-foreground">Loading…</p> : (
              <div className="flex flex-col items-start gap-3" data-testid={missing ? "knowledge-not-found" : "knowledge-load-error"}>
                <p className="font-semibold">{missing ? "Page not found" : "The page didn't load."}</p>
                {missing ? <Button size="sm" variant="outline" onClick={() => onOpen(null)}>Back to the Knowledge Base</Button> : <Button size="sm" variant="outline" onClick={() => refetch()}>Try again</Button>}
              </div>
            )}
          </div>
        ) : (
          <>
            {shownCover && (
              <div className="relative h-[104px] bg-[image:var(--kb-cover)]" data-testid="knowledge-cover">
                <img src={shownCover} alt="" className="h-full w-full object-cover" />
                {editing && (
                  <span className="absolute bottom-3 right-4 flex gap-1.5">
                    <button type="button" className={tool} onClick={() => coverInput.current?.click()}>Change cover</button>
                    <button type="button" className={tool} onClick={() => { setCover(null); change({ coverUrl: null }); }}>Remove</button>
                  </span>
                )}
              </div>
            )}
            <div className="mx-auto w-full max-w-[754px] px-4 py-5 md:px-8">
              {editing && !shownCover && <button type="button" className="mb-2 flex min-h-[28px] items-center gap-1.5 text-xs text-[var(--kb-faint)] hover:text-foreground max-md:min-h-[44px]" onClick={() => coverInput.current?.click()} data-testid="button-add-cover"><ImagePlus className="h-3.5 w-3.5" />Add a cover</button>}
              <div className="mb-4 flex items-start gap-3">
                {editing ? <IconPicker icon={icon} onPick={(v) => { setIcon(v); change({ icon: v }); }} />
                  : shownIcon && <span aria-hidden className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-[var(--kb-soft)] text-xl">{shownIcon}</span>}
                {editing ? (
                  <textarea
                    value={title} rows={1} autoFocus={startEditing} maxLength={300} placeholder="Page title" aria-label="Page title"
                    ref={(n) => { if (n) { n.style.height = "auto"; n.style.height = `${n.scrollHeight}px`; } }}
                    onFocus={(e) => { if (title === "Untitled") e.target.select(); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (document.querySelector('[data-testid="knowledge-editor"] .ProseMirror') as HTMLElement | null)?.focus(); } }}
                    onChange={(e) => { const v = e.target.value.replace(/\n/g, " "); setTitle(v); change({ title: v }); }}
                    className="min-w-0 flex-1 resize-none overflow-hidden bg-transparent py-0.5 text-2xl font-bold leading-9 outline-none placeholder:text-[var(--kb-faint)]" data-testid="input-page-title"
                  />
                ) : <h1 className="min-w-0 py-0.5 text-2xl font-bold leading-9 [overflow-wrap:anywhere]" data-testid="knowledge-page-title">{page.title}</h1>}
              </div>
              {!editing && <p className="-mt-2 mb-4 text-xs text-[var(--kb-faint)] lg:hidden">{updatedLine(page)}</p>}
              {state === "failed" && editing && (
                <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 px-3 py-2 text-sm">
                  Your latest changes aren't saved yet. Check your connection.
                  <Button size="sm" variant="outline" onClick={() => { setState("saving"); save(); }}>Try again</Button>
                </div>
              )}
              {editing || page.contentHtml ? (
                <KnowledgeEditor
                  content={editing ? editing.contentHtml : page.contentHtml} editable={isEditing} pages={pages} onBusy={setBusy}
                  onChange={(contentHtml) => change({ contentHtml })}
                  onTick={can.edit && !editing ? (contentHtml) => change({ contentHtml }) : undefined}
                />
              ) : kids.length === 0 && <p className="text-sm text-muted-foreground">{can.edit ? "This page is empty. Press Edit to write something." : "This page is empty."}</p>}

              {!editing && (kids.length > 0 || can.add) && (
                <div className="mt-8" data-testid="knowledge-inside">
                  {kids.length > 0 && <h2 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.6px] text-[var(--kb-faint)]">Pages inside</h2>}
                  {kids.map((k) => (
                    <button key={k.id} type="button" onClick={() => onOpen(k.id)} className="flex min-h-[44px] w-full items-center gap-2.5 border-b border-[var(--kb-line)] px-1 text-left text-[13px] hover:bg-[var(--kb-hover)] md:min-h-[34px]">
                      {k.icon ? <span>{k.icon}</span> : <FileText className="h-3.5 w-3.5 text-[var(--kb-faint)]" />}
                      <span className="min-w-0 flex-1 truncate font-medium">{k.title}</span>
                      {k.restricted && <Lock className="h-3 w-3 text-[var(--kb-soft-text)]" aria-label={k.audienceLabel} />}
                      <ChevronRight className="h-3.5 w-3.5 text-[var(--kb-faint)]" />
                    </button>
                  ))}
                  {can.add && <button type="button" onClick={() => onAdd(id)} className="mt-1.5 flex min-h-[44px] items-center gap-1.5 text-[13px] font-medium text-[var(--kb-soft-text)] md:min-h-[28px]" data-testid="button-add-inside"><Plus className="h-3.5 w-3.5" />Add a page inside</button>}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      <input ref={coverInput} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; pickCover(f); }} data-testid="input-cover" />
      {history && node && <KnowledgeHistory page={node} pages={pages} onClose={() => { setHistory(false); if (editing) refetch().then(({ data }) => data && begin(data)); refreshTree(); }} />}
      <RowSheet page={sheet ? node ?? null : null} section={crumbs.length > 1 ? crumbs[0].title : null} can={can} onAction={onAction} onClose={() => setSheet(false)} />
    </>
  );
}
