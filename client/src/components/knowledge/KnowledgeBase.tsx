import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, Lock, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { usePermission } from "@/hooks/use-permission";
import { cn } from "@/lib/utils";
import { useDebounce } from "@/hooks/use-debounce";
import { KnowledgePageView } from "./KnowledgePageView";
import { PageList } from "./PageList";
import { KB_PATH, PAGES_KEY, childrenOf, trail, type TreePage } from "./knowledge";

/**
 * Company → Knowledge Base. No folders: every item is a page, and any page can
 * hold more pages. The list on the left, the page on the right; on a phone one
 * or the other. The Operations Library stays the place for SOPs with sign-off.
 */

const CLOSED_KEY = "knowledge_closed_pages";

function readClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLOSED_KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export default function KnowledgeBase() {
  const [location, navigate] = useLocation();
  const { toast } = useToast();
  const canAdd = usePermission("business.knowledge", "add");
  const selectedId = location.startsWith(`${KB_PATH}/`) ? decodeURIComponent(location.slice(KB_PATH.length + 1)) : null;

  // Queries never go stale by default here; a lock code or a rule must be the
  // current one, so this list and each page are re-read when opened.
  const { data: pages = [], isLoading, isError, refetch } = useQuery<TreePage[]>({ queryKey: PAGES_KEY, refetchOnMount: "always" });

  const [closed, setClosed] = useState<string[]>(readClosed);
  useEffect(() => {
    try { localStorage.setItem(CLOSED_KEY, JSON.stringify(closed)); } catch { /* a convenience only */ }
  }, [closed]);
  const toggle = (id: string) => setClosed((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  // Opening a page (from a link, a search or the page itself) opens the way to it.
  const above = useMemo(() => trail(pages, selectedId).slice(0, -1).map((p) => p.id), [pages, selectedId]);
  useEffect(() => {
    if (above.length) setClosed((c) => (c.some((x) => above.includes(x)) ? c.filter((x) => !above.includes(x)) : c));
  }, [above.join()]);

  const [search, setSearch] = useState("");
  const q = useDebounce(search.trim(), 250);
  const { data: hits, isFetching: searching, isError: searchFailed } = useQuery<string[]>({
    queryKey: [`/api/knowledge/search?q=${encodeURIComponent(q)}`],
    enabled: !!q,
    staleTime: 0,
  });

  // A page just added opens ready to write in.
  const [newId, setNewId] = useState<string | null>(null);
  const addPage = useMutation({
    mutationFn: (parentId: string | null) => apiRequest("/api/knowledge/pages", "POST", { parentId }) as Promise<{ id: string }>,
    onSuccess: async ({ id }, parentId) => {
      if (parentId) setClosed((c) => c.filter((x) => x !== parentId));
      setSearch("");
      setNewId(id);
      await queryClient.invalidateQueries({ queryKey: PAGES_KEY, exact: true });
      navigate(`${KB_PATH}/${id}`);
    },
    onError: (e: any) => toast({ title: "Couldn't add the page", description: e?.payload?.error ?? e?.message, variant: "destructive" }),
  });
  const add = (parentId: string | null) => { if (!addPage.isPending) addPage.mutate(parentId); };
  const open = (id: string | null) => navigate(id ? `${KB_PATH}/${id}` : KB_PATH);

  const row = (p: TreePage, depth: number, where?: string) => {
    const hasKids = !where && childrenOf(pages, p.id).length > 0;
    const isOpen = !closed.includes(p.id);
    const active = p.id === selectedId;
    return (
      <div
        key={p.id}
        className={cn("group flex items-center rounded-md", active ? "bg-primary/10" : "hover:bg-black/[0.03] dark:hover:bg-white/[0.04]")}
        style={{ paddingLeft: depth * 14 }}
        data-testid={`knowledge-row-${p.id}`}
      >
        <button
          type="button"
          onClick={() => toggle(p.id)}
          aria-label={`${isOpen ? "Close" : "Open"} ${p.title}`}
          aria-expanded={isOpen}
          className={cn("flex h-9 w-6 flex-shrink-0 items-center justify-center text-muted-foreground md:h-7", !hasKids && "invisible")}
        >
          <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", isOpen && "rotate-90")} />
        </button>
        <button
          type="button"
          onClick={() => open(p.id)}
          aria-current={active ? "page" : undefined}
          className={cn("min-w-0 flex-1 py-1.5 text-left text-sm md:py-1 md:text-[13px]", active && "font-medium text-primary")}
        >
          <span className="block truncate">{p.title}</span>
          {where && <span className="block truncate text-xs text-muted-foreground">{where}</span>}
        </button>
        {p.restricted && <Lock className="h-3 w-3 flex-shrink-0 text-muted-foreground" aria-label="Private page" />}
        {canAdd && (
          <button
            type="button"
            onClick={() => add(p.id)}
            aria-label={`Add a page inside ${p.title}`}
            title={`Add a page inside ${p.title}`}
            className="flex h-9 w-8 flex-shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground md:h-7 md:w-7"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  };
  const branch = (parentId: string | null, depth: number): React.ReactNode[] =>
    childrenOf(pages, parentId).flatMap((p) => [row(p, depth), ...(closed.includes(p.id) ? [] : branch(p.id, depth + 1))]);

  const found = q && hits ? pages.filter((p) => hits.includes(p.id)) : [];
  const selected = selectedId ? pages.find((p) => p.id === selectedId) : undefined;
  const top = childrenOf(pages, null);

  const list = isLoading ? (
    <p className="px-2 py-3 text-xs text-muted-foreground">Loading…</p>
  ) : isError ? (
    <div className="px-2 py-3 text-xs text-muted-foreground">
      The pages didn't load. <button type="button" className="text-primary underline" onClick={() => refetch()}>Try again</button>
    </div>
  ) : q ? (
    found.length ? found.map((p) => row(p, 0, trail(pages, p.id).slice(0, -1).map((x) => x.title).join(" / ") || "Top level")) : (
      <p className="px-2 py-3 text-xs text-muted-foreground">
        {searchFailed ? "Search didn't work. Try again." : searching || !hits ? "Searching…" : `Nothing found for "${q}".`}
      </p>
    )
  ) : (
    branch(null, 0)
  );

  return (
    <div className="flex h-full min-h-0" data-testid="knowledge-base">
      <aside
        aria-label="Knowledge Base pages"
        className={cn(
          "min-h-0 w-full flex-shrink-0 flex-col border-r border-[hsl(var(--sheet-border))] bg-sidebar md:flex md:w-64",
          selectedId ? "hidden" : "flex",
        )}
      >
        <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-3">
          <button type="button" onClick={() => open(null)} className="text-sm font-semibold" data-testid="knowledge-home">Knowledge Base</button>
          {canAdd && (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => add(null)} disabled={addPage.isPending} data-testid="button-new-page">
              New page
            </Button>
          )}
        </div>
        <div className="relative px-3 pb-2">
          <Search className="pointer-events-none absolute left-5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search pages"
            aria-label="Search pages"
            className="h-8 pl-7 text-base md:text-xs"
            data-testid="input-search-knowledge"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {list}
          {!isLoading && !isError && !q && top.length === 0 && (
            <div className="px-2 py-3 text-xs text-muted-foreground md:hidden"><Empty canAdd={canAdd} onAdd={() => add(null)} /></div>
          )}
        </div>
      </aside>

      <section className={cn("min-h-0 min-w-0 flex-1 flex-col md:flex", selectedId ? "flex" : "hidden")}>
        {selectedId ? (
          <KnowledgePageView
            key={selectedId}
            id={selectedId}
            node={selected}
            pages={pages}
            startEditing={newId === selectedId}
            onAdd={add}
            onOpen={open}
          />
        ) : (
          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl px-6 py-8">
              <h1 className="text-2xl font-bold tracking-tight">Knowledge Base</h1>
              <p className="mt-1 text-sm text-muted-foreground">Everything the team needs to know, in one place.</p>
              {!isLoading && !isError && top.length === 0 ? (
                <div className="mt-8 text-sm"><Empty canAdd={canAdd} onAdd={() => add(null)} /></div>
              ) : (
                <div className="mt-6"><PageList pages={pages} parentId={null} onOpen={open} /></div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function Empty({ canAdd, onAdd }: { canAdd: boolean; onAdd: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <BookOpen className="h-6 w-6 text-muted-foreground" />
      <p>
        {canAdd
          ? "Nothing here yet. Start with a page like Vehicles or Site standards, then add pages inside it."
          : "Nothing here yet. Pages will show up here once someone adds them."}
      </p>
      {canAdd && <Button size="sm" onClick={onAdd}>Add the first page</Button>}
    </div>
  );
}
