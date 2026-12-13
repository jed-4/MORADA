/**
 * The frame every signed-in page sits in.
 *
 *   ┌ breadcrumb strip (26px, on the outer chrome) ─────────────────────────┐
 *   ╭ sheet: one 1px rounded border, 6px gutter left / right / bottom ──────╮
 *   │ <PageToolbar> (optional, 34px)                                        │
 *   │ page content, flush to the sheet's edges                              │
 *   ╰───────────────────────────────────────────────────────────────────────╯
 *
 * App.tsx renders <PageFrame> once around the router. A page says what its
 * breadcrumb is with usePageCrumbs(); a full-bleed viewer opts out with
 * usePageFrameBare(). Pages draw NO outer border, radius, padding or title of
 * their own: the sheet is the card.
 */
import { createContext, useContext, useLayoutEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PageCrumb {
  label: string;
  href?: string;
}

/** Quiet extras on the breadcrumb strip: pills after the crumbs, a note on the right. */
export interface PageCrumbMeta {
  pills?: { label: string; tone?: "positive" | "neutral"; testId?: string }[];
  right?: { label: string; value: string } | null;
}

interface FrameState {
  path: string;
  crumbs: PageCrumb[] | null;
  /** Replaces the last default crumb ("Details") with the record's name. */
  title?: string;
  bare: boolean;
}

const FrameContext = createContext<{
  set: (s: FrameState) => void;
} | null>(null);

/** Wraps the signed-in router. Draws the strip + sheet unless the page opted out. */
export function PageFrame({ children, useDefaultCrumbs, useCrumbMeta }: {
  children: React.ReactNode;
  /** Hook: the breadcrumb for a page that hasn't set its own (from the URL). */
  useDefaultCrumbs: (path: string) => PageCrumb[];
  /** Hook: pills + right-hand note for the strip (project status, client). */
  useCrumbMeta?: (path: string) => PageCrumbMeta | null;
}) {
  const [location] = useLocation();
  const [state, set] = useState<FrameState>({ path: "", crumbs: null, bare: false });
  const ctx = useMemo(() => ({ set }), []);
  // What a page set only counts on the page that set it.
  const own = state.path === location ? state : null;
  const fallback = useDefaultCrumbs(location);
  const crumbs = own?.crumbs
    ?? (own?.title && fallback.length ? [...fallback.slice(0, -1), { label: own.title }] : fallback);
  const bare = own?.bare ?? false;
  const meta = useCrumbMeta?.(location) ?? null;

  return (
    <FrameContext.Provider value={ctx}>
      {bare ? (
        children
      ) : (
        <div className="flex flex-col flex-1 min-h-0" data-testid="page-frame">
          <PageCrumbs crumbs={crumbs} meta={meta} />
          <div
            className="page-sheet flex-1 min-h-0 flex flex-col overflow-hidden rounded-[8px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))]"
            data-testid="page-sheet"
          >
            {children}
          </div>
        </div>
      )}
    </FrameContext.Provider>
  );
}

function PageCrumbs({ crumbs, meta }: { crumbs: PageCrumb[]; meta?: PageCrumbMeta | null }) {
  return (
    <nav
      className="h-[26px] flex-shrink-0 flex items-center gap-1.5 px-1.5 text-xs min-w-0"
      aria-label="Breadcrumb"
      data-testid="breadcrumbs"
    >
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1;
        const text = last ? (
          <span className="font-medium text-foreground truncate" data-testid="text-page-title">{c.label}</span>
        ) : c.href ? (
          <Link href={c.href} className="text-muted-foreground hover:text-foreground truncate">{c.label}</Link>
        ) : (
          <span className="text-muted-foreground truncate">{c.label}</span>
        );
        return (
          <span key={i} className={cn("flex items-center gap-1.5 min-w-0", !last && "flex-shrink-0 max-w-[40%]")}>
            {text}
            {!last && <ChevronRight className="h-3 w-3 text-muted-foreground/50 flex-shrink-0" aria-hidden />}
          </span>
        );
      })}
      {meta?.pills?.map((p) => (
        <span
          key={p.label}
          className={cn(
            "flex-shrink-0 inline-flex items-center gap-1 h-[18px] px-1.5 rounded text-[11px] leading-none",
            p.tone === "positive"
              ? "bg-[hsl(var(--sage-light))] text-[hsl(147_30%_32%)] dark:bg-[hsl(147_20%_18%)] dark:text-[hsl(147_39%_65%)]"
              : "bg-muted text-muted-foreground",
          )}
          data-testid={p.testId}
        >
          {p.tone === "positive" && <span className="h-[5px] w-[5px] rounded-full bg-[hsl(var(--sage))]" aria-hidden />}
          {p.label}
        </span>
      ))}
      {meta?.right && (
        <span className="ml-auto flex-shrink-0 flex items-center gap-1.5 truncate" data-testid="crumb-meta-right">
          <span className="text-muted-foreground">{meta.right.label}</span>
          <span className="text-foreground truncate">{meta.right.value}</span>
        </span>
      )}
    </nav>
  );
}

/**
 * The page's breadcrumb, last item = this page. Pass a stable value (or one
 * that changes only when its labels do), e.g. [{ label: "All projects",
 * href: "/projects" }, { label: "Proposals" }].
 */
export function usePageCrumbs(crumbs: PageCrumb[] | null | undefined) {
  const ctx = useContext(FrameContext);
  const [location] = useLocation();
  const key = crumbs ? JSON.stringify(crumbs) : "";
  useLayoutEffect(() => {
    if (!ctx || !crumbs) return;
    ctx.set({ path: location, crumbs, bare: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, key, location]);
}

/** Names the last crumb of the default breadcrumb (a bill number, a template name). */
export function usePageTitle(title: string | null | undefined) {
  const ctx = useContext(FrameContext);
  const [location] = useLocation();
  useLayoutEffect(() => {
    if (!ctx || !title) return;
    ctx.set({ path: location, crumbs: null, title, bare: false });
  }, [ctx, title, location]);
}

/** A full-bleed page (PDF / plan viewer): no strip, no sheet. */
export function usePageFrameBare(bare = true) {
  const ctx = useContext(FrameContext);
  const [location] = useLocation();
  useLayoutEffect(() => {
    if (!ctx || !bare) return;
    ctx.set({ path: location, crumbs: null, bare: true });
  }, [ctx, bare, location]);
}

/** True inside the frame's sheet — for components that are also used elsewhere. */
export function useInPageFrame() {
  return useContext(FrameContext) !== null;
}
