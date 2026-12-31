import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronDown, Eye, FileText, Folder, Lock, Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { KnowledgeResults, Snippet } from "@shared/knowledgeBase";
import { asRole, childrenOf, count, insideOf, setViewAs, trail, updatedLine, useViewAs, type Can, type Tree, type TreePage } from "./knowledge";

const HEAD = "text-[11px] font-semibold uppercase tracking-[0.6px] text-[var(--kb-faint)]";

export function AudienceTag({ page }: { page: TreePage }) {
  return (
    <span className={cn("flex flex-shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", page.restricted ? "bg-[var(--kb-soft)] text-[var(--kb-soft-text)]" : "bg-[var(--kb-chip)] text-muted-foreground")}>
      {page.restricted && <Lock className="h-2.5 w-2.5" />}{page.audienceLabel}
    </span>
  );
}

/** Admins: see the Knowledge Base exactly as one role does. */
export function ViewAsMenu({ tree }: { tree: Tree }) {
  if (!tree.isAdmin) return null;
  const now = tree.asRole;
  const item = (id: string | null, name: string, pages: number | undefined) => (
    <DropdownMenuItem key={id ?? "me"} onSelect={() => setViewAs(id)} className={cn("justify-between gap-6 text-[13px]", (now?.id ?? null) === id && "bg-[var(--kb-soft)] font-semibold text-[var(--kb-soft-text)]")} data-testid={`view-as-${id ?? "me"}`}>
      {name}<span className="text-xs font-normal text-[var(--kb-faint)]">{pages === undefined ? "" : count(pages, "page")}</span>
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="flex h-7 flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--kb-line)] bg-card px-2.5 text-xs font-medium max-md:h-11" data-testid="button-view-as">
          <Eye className="h-3.5 w-3.5" />View as{now ? `: ${now.name}` : ""}<ChevronDown className="h-3 w-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 min-w-[220px] overflow-y-auto">
        <DropdownMenuLabel className={HEAD}>View as role (admin)</DropdownMenuLabel>
        {item(null, "My view", now ? undefined : tree.pages.length)}
        {(tree.roles ?? []).map((r) => item(r.id, r.name, r.pages))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ViewAsBanner({ tree }: { tree: Tree }) {
  if (!tree.asRole) return null;
  const { name, hidden } = tree.asRole;
  const list = hidden.map((h) => `${h.title} (${count(h.count, "page")})`).join(", ");
  return (
    <div role="status" className="flex flex-shrink-0 items-center gap-2.5 border-b border-[var(--kb-warn-line)] bg-[var(--kb-warn)] px-4 py-2 text-xs" data-testid="view-as-banner">
      <Eye className="h-3.5 w-3.5 flex-shrink-0 text-[var(--kb-warn-text)]" />
      <span className="min-w-0 flex-1">
        Admin preview: viewing the Knowledge Base as <b>{name}</b>.{" "}
        {!tree.can.view ? "This role can't open the Knowledge Base."
          : hidden.length ? `${list} ${hidden.length === 1 ? "is" : "are"} hidden from the sidebar, search and ⌘K.` : "Every page is visible to them."}
        {tree.can.view && ` They can ${tree.can.edit ? "edit pages" : "read pages, not change them"}.`}
      </span>
      <button type="button" className="min-h-[28px] flex-shrink-0 font-semibold text-[var(--kb-warn-text)] max-md:min-h-[44px]" onClick={() => setViewAs(null)} data-testid="button-exit-preview">Exit preview</button>
    </div>
  );
}

export function KnowledgeHome({ tree, can, onOpen, onNew, onTemplates }: {
  tree: Tree; can: Can; onOpen: (id: string) => void; onNew: (parentId: string | null) => void; onTemplates: () => void;
}) {
  const { pages } = tree;
  const sections = childrenOf(pages, null);
  const recent = [...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);
  if (pages.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 px-8 py-10 text-sm">
        <BookOpen className="h-6 w-6 text-muted-foreground" />
        <p>{can.add ? "Nothing here yet. Start with a section like Vehicles or Site standards, then add pages inside it." : "Nothing here yet. Pages show up here once someone adds them."}</p>
        {can.add && <Button size="sm" onClick={() => onNew(null)}>Add the first page</Button>}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6 px-8 py-6">
      <section aria-label="Recently updated">
        <h2 className={HEAD}>Recently updated</h2>
        <div className="mt-2.5 grid grid-cols-2 gap-3 xl:grid-cols-4">
          {recent.map((p) => (
            <button key={p.id} type="button" onClick={() => onOpen(p.id)} className="min-w-0 rounded-lg border border-[var(--kb-line)] bg-card px-4 py-3 text-left hover:border-primary/50" data-testid={`recent-${p.id}`}>
              <span className="block truncate text-sm font-semibold">{p.icon ? `${p.icon} ` : ""}{p.title}</span>
              <span className="mt-1 block truncate text-xs text-[var(--kb-faint)]">{updatedLine(p, " · ")}</span>
            </button>
          ))}
        </div>
      </section>
      <section aria-label="Sections">
        <div className="flex items-center justify-between">
          <h2 className={HEAD}>Sections</h2>
          {can.add && <button type="button" onClick={onTemplates} className="flex items-center gap-1.5 text-xs font-medium text-[var(--kb-soft-text)]" data-testid="button-new-section"><Plus className="h-3 w-3" />New section</button>}
        </div>
        <div className="mt-2.5 grid gap-4 xl:grid-cols-2">
          {sections.map((s) => {
            const kids = childrenOf(pages, s.id);
            return (
              <div key={s.id} className="flex min-w-0 flex-col gap-2 rounded-[10px] border border-[var(--kb-line)] bg-card px-[18px] py-4" data-testid={`section-card-${s.id}`}>
                <div className="flex items-center gap-2">
                  {s.icon ? <span className="text-base leading-none">{s.icon}</span> : <Folder className="h-4 w-4 flex-shrink-0 text-[var(--kb-soft-text)]" />}
                  <button type="button" onClick={() => onOpen(s.id)} className="min-w-0 flex-1 truncate text-left text-[15px] font-semibold hover:underline">{s.title}</button>
                  <AudienceTag page={s} />
                </div>
                <div>
                  {kids.slice(0, 4).map((k) => (
                    <button key={k.id} type="button" onClick={() => onOpen(k.id)} className="flex min-h-[28px] w-full items-center gap-2 rounded px-1 text-left text-[12.5px] hover:bg-[var(--kb-hover)]">
                      <FileText className="h-3 w-3 flex-shrink-0 text-[var(--kb-faint)]" /><span className="truncate">{k.title}</span>
                      {k.restricted && <Lock className="h-[11px] w-[11px] flex-shrink-0 text-[var(--kb-soft-text)]" aria-label={k.audienceLabel} />}
                    </button>
                  ))}
                  {kids.length > 4 && <button type="button" onClick={() => onOpen(s.id)} className="min-h-[28px] px-1 text-xs text-muted-foreground hover:underline">{count(kids.length - 4, "more page")}</button>}
                </div>
                <div className="mt-auto flex items-center justify-between pt-1 text-xs text-[var(--kb-faint)]">
                  <span>{count(insideOf(pages, s.id).length, "page")}</span>
                  {can.add && <button type="button" onClick={() => onNew(s.id)} className="font-medium text-[var(--kb-soft-text)]" data-testid={`button-add-in-${s.id}`}>+ Add page</button>}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

// ── Search ──────────────────────────────────────────────────────────────────

export const Marked = ({ text }: { text: Snippet[] }) => (
  <>{text.map((s, i) => (s.hit ? <mark key={i} className="rounded-[3px] bg-[var(--kb-mark)] px-0.5 text-[var(--kb-mark-text)]">{s.text}</mark> : <span key={i}>{s.text}</span>))}</>
);

export function useKnowledgeSearch(q: string, enabled = true) {
  const viewAs = useViewAs();
  return useQuery<KnowledgeResults>({
    queryKey: [asRole(`/api/knowledge/search?q=${encodeURIComponent(q)}`, viewAs)],
    enabled: enabled && !!q, staleTime: 0, gcTime: 60_000,
  });
}

type Filter = "all" | "pages" | "files";

export function SearchResults({ q, pages, results, failed, onOpen, onSearch }: {
  q: string; pages: TreePage[]; results: KnowledgeResults | undefined; failed: boolean; onOpen: (id: string) => void; onSearch: (q: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  if (!results) return <p className="px-6 py-6 text-sm text-muted-foreground">{failed ? "Search didn't work. Try again." : "Searching…"}</p>;
  const isFile = (m: string) => m === "file";
  const files = results.hits.filter((h) => isFile(h.match)).length;
  const shown = results.hits.filter((h) => filter === "all" || (filter === "files") === isFile(h.match));
  const pill = (id: Filter, label: string, n: number) => (
    <button type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={cn("min-h-[24px] rounded-full px-2.5 text-xs font-medium max-md:min-h-[44px] max-md:px-4", filter === id ? "bg-[var(--kb-soft)] text-[var(--kb-soft-text)]" : "bg-[var(--kb-chip)] text-muted-foreground")}>{label} ({n})</button>
  );
  return (
    <div className="flex max-w-[700px] flex-col gap-3 px-4 py-4 md:px-6 md:py-5" data-testid="knowledge-results">
      <div className="flex flex-wrap gap-1.5">{pill("all", "All", results.hits.length)}{pill("pages", "Pages", results.hits.length - files)}{pill("files", "Attachments", files)}</div>
      {results.didYouMean && (
        <p className="rounded-md border border-[var(--kb-warn-line)] bg-[var(--kb-warn)] px-3 py-2 text-[13px]" data-testid="did-you-mean">
          No exact match for "{q}". Did you mean <button type="button" className="font-semibold text-[var(--kb-warn-text)] underline underline-offset-2" onClick={() => onSearch(results.didYouMean!)}>{results.didYouMean}</button>?
        </p>
      )}
      <h2 className={HEAD}>{count(shown.length, "result")} in Knowledge Base</h2>
      {shown.length === 0 && <p className="text-sm text-muted-foreground">Nothing found for "{q}".</p>}
      {shown.map((h) => {
        const page = pages.find((p) => p.id === h.id);
        if (!page) return null;
        const where = trail(pages, page.parentId).map((p) => p.title).join(" / ") || "Section";
        return (
          <button key={h.id} type="button" onClick={() => onOpen(h.id)} className="flex min-w-0 flex-col gap-1 rounded-lg border border-[var(--kb-line)] bg-card px-3.5 py-3 text-left hover:border-primary/50" data-testid={`result-${h.id}`}>
            <span className="flex w-full items-center gap-2">
              {isFile(h.match) ? <FileText className="h-3 w-3 flex-shrink-0 text-destructive" /> : <BookOpen className="h-3 w-3 flex-shrink-0 text-[var(--kb-soft-text)]" />}
              <span className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-[0.4px] text-[var(--kb-faint)]">{where}{isFile(h.match) && " · Attachment"}</span>
              <span className="flex-shrink-0 rounded-full bg-[var(--kb-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--kb-soft-text)]">{{ title: "Title match", body: "Body match", file: "File match" }[h.match]}</span>
            </span>
            <span className="text-[15px] font-semibold"><Marked text={h.title} /></span>
            {h.snippet.length > 0 && <span className="text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]"><Marked text={h.snippet} /></span>}
            <span className="text-xs text-[var(--kb-faint)]">{updatedLine(page)}</span>
          </button>
        );
      })}
    </div>
  );
}
