import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { Plus, Settings2, Sparkles, Trash2 } from "lucide-react";
import { ToastAction } from "@/components/ui/toast";
import { PageCrumbActions, usePageCrumbs } from "@/components/layout/PageFrame";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { TRASH_DAYS } from "@shared/knowledgeBase";
import { AudienceDialog, RoleGroupsDialog } from "./KnowledgeAudience";
import { ConfirmDialog, MoveDialog, NameDialog, TrashDialog } from "./KnowledgeDialogs";
import { KnowledgeHome, SearchResults, ViewAsBanner, ViewAsMenu, useKnowledgeSearch } from "./KnowledgeHome";
import { KnowledgePageView } from "./KnowledgePageView";
import { KnowledgeTreeList, SearchBox, type OnRowAction, type RowAction } from "./KnowledgeSidebar";
import { TemplateGallery, type NewPage } from "./TemplateGallery";
import {
  KB_PATH, childrenOf, count, errorText, insideOf, pageHref, refreshKnowledge, refreshTree, trail, useClosedPages, useKnowledgeTree, useLiveTree, usePageActions,
  type FullPage,
} from "./knowledge";

/**
 * Business → Knowledge Base: the team's wiki. The list on the left, a page (or
 * the home screen, or search) on the right; on a phone one or the other.
 * The Operations Library stays the place for SOPs with sign-off.
 */
export default function KnowledgeBase() {
  const [location, navigate] = useLocation();
  const query = useSearch();
  const { user } = useAuth();
  const { toast } = useToast();
  const phone = useIsMobile();
  const selectedId = location.startsWith(`${KB_PATH}/`) ? decodeURIComponent(location.slice(KB_PATH.length + 1)) : null;
  const { tree, pages, can, isLoading, isError, refetch } = useKnowledgeTree();
  useLiveTree();
  const { move, rename, duplicate, restore, copyLink, fail } = usePageActions();
  const { closed, toggle, reveal } = useClosedPages();
  const open = (id: string | null) => { setSearch(""); navigate(id ? pageHref(id) : KB_PATH); };

  // Opening a page from anywhere opens the way to it in the list.
  const above = useMemo(() => trail(pages, selectedId).slice(0, -1).map((p) => p.id), [pages, selectedId]);
  useEffect(() => { if (above.length) reveal(above); }, [above.join(), reveal]);

  const [search, setSearch] = useState("");
  const q = useDebounce(search.trim(), 250);
  const found = useKnowledgeSearch(q);
  // A page opened from anywhere (⌘K, a link, Back) is what you want to see, not the old search.
  useEffect(() => setSearch(""), [selectedId]);

  const [gallery, setGallery] = useState<{ parentId: string | null } | null>(null);
  const [act, setAct] = useState<{ action: RowAction | "template"; id: string } | null>(null);
  const [panel, setPanel] = useState<"trash" | "groups" | null>(null);
  const target = act ? pages.find((p) => p.id === act.id) : undefined;
  const [templateFrom, setTemplateFrom] = useState<FullPage | null>(null);

  // "+ New → Knowledge Base page" in the header lands here.
  useEffect(() => {
    if (!new URLSearchParams(query).has("new") || !tree) return;
    if (can.add) setGallery({ parentId: null });
    navigate(location, { replace: true });
  }, [query, !!tree, can.add]);

  const [newId, setNewId] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: (p: NewPage) => apiRequest("/api/knowledge/pages", "POST", p) as Promise<{ id: string }>,
    onSuccess: async ({ id }, { parentId }) => {
      if (parentId) reveal([parentId]);
      await refreshTree();
      setGallery(null);
      setNewId(id);
      open(id);
    },
    onError: fail("Couldn't add the page"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/knowledge/pages/${id}`, "DELETE"),
    onSuccess: (_r, id) => {
      const page = pages.find((p) => p.id === id);
      if (selectedId && (selectedId === id || insideOf(pages, id).some((p) => p.id === selectedId))) open(page?.parentId ?? null);
      refreshKnowledge();
      toast({ title: `"${page?.title ?? "Page"}" moved to Trash`, action: <ToastAction altText="Undo" onClick={() => restore.mutate(id)}>Undo</ToastAction> });
    },
    onError: fail("Couldn't delete the page"),
  });
  const saveTemplate = useMutation({
    mutationFn: ({ page, name }: { page: FullPage; name: string }) => apiRequest("/api/knowledge/templates", "POST", { name, icon: page.icon, contentHtml: page.contentHtml }),
    onSuccess: () => { setTemplateFrom(null); refreshKnowledge(); toast({ title: "Template saved" }); },
    onError: fail("Couldn't save the template"),
  });

  const onAction: OnRowAction = (action, page) => {
    if (action === "copy") copyLink(page.id);
    else if (action === "duplicate") duplicate.mutate(page.id);
    else setAct({ action, id: page.id });
  };

  const company = (user as any)?.companyNickname || "Business";
  const crumbs = trail(pages, selectedId);
  usePageCrumbs(phone ? [{ label: "Knowledge Base" }] : [
    { label: company, href: "/business" },
    { label: "Business", href: "/business" },
    { label: "Knowledge Base", ...((selectedId || q) && { href: KB_PATH }) },
    ...(q ? [{ label: "Search" }] : crumbs.map((p, i) => ({ label: p.title, ...(i < crumbs.length - 1 && { href: pageHref(p.id) }) }))),
  ]);

  const loadError = (
    <p className="px-3 py-3 text-xs text-muted-foreground">The pages didn't load. <button type="button" className="underline" onClick={() => refetch()}>Try again</button></p>
  );
  const results = tree && q ? <SearchResults q={q} pages={pages} results={found.data} failed={found.isError} onOpen={open} onSearch={setSearch} /> : null;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="knowledge-base">
      {tree && <ViewAsBanner tree={tree} />}
      <div className="flex min-h-0 flex-1">
        <aside aria-label="Knowledge Base" className={cn("min-h-0 w-full flex-shrink-0 flex-col border-r border-[var(--kb-line)] md:flex md:w-[248px] md:bg-[var(--kb-tint)]", selectedId ? "hidden" : "flex")}>
          <div className="flex flex-shrink-0 flex-col gap-2 px-3.5 py-3 max-md:border-b max-md:border-[var(--kb-line)] max-md:bg-[var(--kb-tint)] max-md:shadow-[0_2px_4px_rgba(0,0,0,0.04)] md:px-2.5 md:pb-2">
            <div className="hidden items-center justify-between md:flex">
              <button type="button" onClick={() => open(null)} className="px-1.5 text-[13px] font-semibold" data-testid="knowledge-home">Knowledge Base</button>
              {can.add && <button type="button" onClick={() => setGallery({ parentId: null })} className="flex items-center gap-1 rounded-[5px] bg-[var(--kb-chip)] px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground" data-testid="button-new-page"><Plus className="h-3 w-3" />New</button>}
            </div>
            <div className="flex"><SearchBox big={phone} value={search} onChange={setSearch} placeholder={phone ? "Search pages & PDFs…" : "Search pages…"} testId="input-search-knowledge" /></div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3 md:px-2.5">
            {phone && q ? <div className="-mx-3">{results}</div>
              : isLoading ? <p className="px-2 py-3 text-xs text-muted-foreground">Loading…</p>
              : isError || !tree ? loadError
              : (
                <>
                  <KnowledgeTreeList
                    pages={pages} selectedId={selectedId} closed={closed} can={can} onToggle={toggle} onReveal={reveal} onOpen={open}
                    onAdd={(parentId) => setGallery({ parentId })} onAction={onAction} onMove={(to) => move.mutate(to)}
                  />
                  {!pages.length && <p className="px-2 py-3 text-xs text-muted-foreground">{can.add ? "Nothing here yet. Press + New to add the first page." : "Nothing here yet."}</p>}
                </>
              )}
          </div>
          {(can.edit || can.manage_visibility) && !(phone && q) && (
            <div className="flex flex-shrink-0 items-center border-t border-[var(--kb-line)] px-3 py-1.5 text-xs text-[var(--kb-faint)] md:px-2.5">
              {can.edit && <button type="button" onClick={() => setPanel("trash")} className="flex min-h-[44px] flex-1 items-center gap-2 px-2 hover:text-foreground md:min-h-[28px]" data-testid="button-knowledge-trash"><Trash2 className="h-3 w-3" />Trash ({TRASH_DAYS} days)</button>}
              {can.manage_visibility && <button type="button" aria-label="Office and site lead roles" title="Office and site lead roles" onClick={() => setPanel("groups")} className="ml-auto flex h-11 w-11 items-center justify-center hover:text-foreground md:h-7 md:w-7" data-testid="button-knowledge-settings"><Settings2 className="h-3.5 w-3.5" /></button>}
            </div>
          )}
        </aside>

        <section className={cn("min-h-0 min-w-0 flex-1 flex-col md:flex", selectedId ? "flex" : "hidden")}>
          {!tree ? <div className="px-6 py-6 text-sm text-muted-foreground">{isError ? loadError : "Loading…"}</div>
            : selectedId && !q ? (
              <KnowledgePageView
                key={`${selectedId}-${tree.asRole?.id ?? ""}`} id={selectedId} tree={tree} can={can} startEditing={newId === selectedId}
                onOpen={open} onAdd={(parentId) => setGallery({ parentId })} onAction={onAction} onSettings={() => setPanel("groups")} onSaveTemplate={setTemplateFrom}
              />
            ) : (
              <>
                <div className="flex min-h-12 flex-shrink-0 items-center gap-3 border-b border-[var(--kb-line)] bg-[var(--kb-tint)] px-6 py-2" data-testid="knowledge-toolbar">
                  <div className="flex w-[340px] max-w-full"><SearchBox big value={search} onChange={setSearch} placeholder="Search pages, body text and file names…" testId="input-search-knowledge-main" /></div>
                  {!q && <span className="hidden flex-shrink-0 rounded-full bg-[var(--kb-chip)] px-2.5 py-0.5 text-xs text-muted-foreground lg:block">{count(pages.length, "page")} · {count(childrenOf(pages, null).length, "section")}</span>}
                  <div className="ml-auto flex items-center gap-2">
                    <ViewAsMenu tree={tree} />
                    {can.add && <button type="button" onClick={() => setGallery({ parentId: null })} className="flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--kb-line)] bg-card px-2.5 text-xs font-medium" data-testid="button-templates"><Sparkles className="h-3.5 w-3.5" />Templates</button>}
                    {can.add && <button type="button" onClick={() => setGallery({ parentId: null })} className="flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90" data-testid="button-new-page-main"><Plus className="h-3.5 w-3.5" />New page</button>}
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {results ?? <KnowledgeHome tree={tree} can={can} onOpen={open} onNew={(parentId) => setGallery({ parentId })} onTemplates={() => setGallery({ parentId: null })} />}
                </div>
              </>
            )}
        </section>
      </div>

      {phone && !selectedId && can.add && (
        <PageCrumbActions><button type="button" onClick={() => setGallery({ parentId: null })} className="relative flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-[13px] after:absolute after:-inset-1.5 font-medium text-primary-foreground" data-testid="button-new-page-phone"><Plus className="h-3.5 w-3.5" />New</button></PageCrumbActions>
      )}
      {gallery && <TemplateGallery pages={pages} parentId={gallery.parentId} can={can} pending={create.isPending} onCreate={(p) => create.mutate(p)} onClose={() => setGallery(null)} />}
      {target && act?.action === "move" && <MoveDialog page={target} pages={pages} pending={move.isPending} onMove={(to) => { move.mutate({ id: target.id, ...to }); setAct(null); }} onClose={() => setAct(null)} />}
      {target && act?.action === "rename" && <NameDialog title="Rename page" value={target.title} label="Page name" action="Rename" pending={rename.isPending} onSave={(title) => rename.mutate({ id: target.id, title }, { onSuccess: () => setAct(null) })} onClose={() => setAct(null)} />}
      {target && tree && act?.action === "visibility" && <AudienceDialog page={target} tree={tree} onSettings={() => { setAct(null); setPanel("groups"); }} onClose={() => setAct(null)} />}
      {target && act?.action === "delete" && (
        <ConfirmDialog
          title={`Move "${target.title}" to Trash?`} action="Move to Trash"
          body={`${insideOf(pages, target.id).length ? `The ${count(insideOf(pages, target.id).length, "page")} inside it will go too. ` : ""}You can restore it for ${TRASH_DAYS} days.`}
          onConfirm={() => { remove.mutate(target.id); setAct(null); }} onClose={() => setAct(null)}
        />
      )}
      {templateFrom && <NameDialog title="Save as template" value={templateFrom.title} label="Template name" action="Save template" pending={saveTemplate.isPending} onSave={(name) => saveTemplate.mutate({ page: templateFrom, name })} onClose={() => setTemplateFrom(null)} />}
      {panel === "trash" && <TrashDialog can={can} onClose={() => setPanel(null)} />}
      {panel === "groups" && tree?.groups && <RoleGroupsDialog tree={tree} onClose={() => setPanel(null)} />}
    </div>
  );
}
