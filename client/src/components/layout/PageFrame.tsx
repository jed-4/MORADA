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
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "wouter";
import { ChevronRight, Menu } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

export interface PageCrumb {
  label: string;
  href?: string;
  /** The record's name is still loading: draw a skeleton bar, not a label. */
  pending?: boolean;
}

/** Asks the sidebar to open as a phone menu (SidebarNav listens). */
export const OPEN_NAV_EVENT = "morada:open-nav";

function PhoneMenuButton() {
  return (
    <button
      type="button"
      aria-label="Open menu"
      onClick={() => window.dispatchEvent(new Event(OPEN_NAV_EVENT))}
      className="-ml-1 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md text-foreground active:bg-black/5"
      data-testid="button-open-nav"
    >
      <Menu className="h-[18px] w-[18px]" />
    </button>
  );
}

interface FrameState {
  path: string;
  crumbs: PageCrumb[] | null;
  /** Replaces the last default crumb ("Details") with the record's name. */
  title?: string;
  /** The document's project, for the browser tab when the URL doesn't name one. */
  project?: string | null;
  bare: boolean;
}

/**
 * Small, page-supplied facts shown in the breadcrumb strip: pills after the
 * last crumb (a project's "Active" / "Construction") and one label/value on
 * the right ("Client  Tim & Josh Lavery"). Plain data, not nodes, so a page
 * can set it from a hook without re-rendering the frame on every render.
 */
export interface PageCrumbMeta {
  pills?: { label: string; color?: string; dot?: boolean }[];
  aside?: { label: string; value: string };
}

const FrameContext = createContext<{
  set: (s: FrameState) => void;
  setMeta: (m: { path: string; meta: PageCrumbMeta | null }) => void;
  /** Where a page's phone actions are drawn: the right of the breadcrumb row. */
  actionSlot: HTMLElement | null;
} | null>(null);

/** Wraps the signed-in router. Draws the strip + sheet unless the page opted out. */
export function PageFrame({ children, useDefaultCrumbs }: {
  children: React.ReactNode;
  /** Hook: the breadcrumb for a page that hasn't set its own (from the URL). */
  useDefaultCrumbs: (path: string) => PageCrumb[];
}) {
  const [location] = useLocation();
  const [state, set] = useState<FrameState>({ path: "", crumbs: null, bare: false });
  const [metaState, setMeta] = useState<{ path: string; meta: PageCrumbMeta | null }>({ path: "", meta: null });
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const isMobile = useIsMobile();
  const ctx = useMemo(() => ({ set, setMeta, actionSlot }), [actionSlot]);
  const meta = metaState.path === location ? metaState.meta : null;
  // What a page set only counts on the page that set it.
  const own = state.path === location ? state : null;
  const fallback = useDefaultCrumbs(location);
  const crumbs = own?.crumbs
    ?? (own?.title && fallback.length ? [...fallback.slice(0, -1), { label: own.title }] : fallback);
  const bare = own?.bare ?? false;

  // Browser tab: "6702-VO-001 · 30 Golfers".
  const page = crumbs[crumbs.length - 1];
  const project = location.startsWith("/projects/") ? crumbs[0]?.label : own?.project;
  const tab = !page || page.pending || !page.label
    ? "Morada"
    : [page.label, project && project !== page.label ? project : null].filter(Boolean).join(" · ");
  useEffect(() => { document.title = tab; }, [tab]);
  useEffect(() => () => { document.title = "Morada"; }, []);

  return (
    <FrameContext.Provider value={ctx}>
      {bare ? (
        <>
          {/* A full-bleed viewer has no breadcrumb row to hold the phone menu. */}
          {isMobile && <div className="flex h-9 flex-shrink-0 items-center px-1.5"><PhoneMenuButton /></div>}
          {children}
        </>
      ) : (
        <div className="flex flex-col flex-1 min-h-0" data-testid="page-frame">
          <PageCrumbs crumbs={crumbs} meta={meta} isMobile={isMobile} slotRef={setActionSlot} />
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

function PageCrumbs({ crumbs, meta, isMobile, slotRef }: {
  crumbs: PageCrumb[];
  meta?: PageCrumbMeta | null;
  isMobile: boolean;
  slotRef: (el: HTMLElement | null) => void;
}) {
  return (
    <nav
      className={cn(
        "flex-shrink-0 flex items-center gap-1.5 px-1.5 min-w-0 overflow-hidden",
        isMobile ? "h-10 text-[13px]" : "h-[26px] text-xs",
      )}
      aria-label="Breadcrumb"
      data-testid="breadcrumbs"
    >
      {isMobile && <PhoneMenuButton />}
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1;
        const text = last && c.pending ? (
          <span className="inline-block h-3 w-28 max-w-full animate-pulse rounded bg-muted" aria-label="Loading" data-testid="crumb-skeleton" />
        ) : last ? (
          <span className="font-medium text-foreground truncate" data-testid="text-page-title">{c.label}</span>
        ) : c.href ? (
          <Link href={c.href} className="text-muted-foreground hover:text-foreground truncate">{c.label}</Link>
        ) : (
          <span className="text-muted-foreground truncate">{c.label}</span>
        );
        return (
          <span
            key={i}
            className={cn(
              "flex items-center gap-1.5 min-w-0",
              !last && "flex-shrink max-w-[40%]",
              // A short page name ("Minutes") stays whole on a phone; the
              // project name before it gives way instead.
              last && c.label.length <= 14 && "flex-shrink-0",
              // Phone: first and last only — the middle ones squeezed to "›".
              !last && i > 0 && crumbs.length > 2 && "hidden sm:flex",
            )}
          >
            {text}
            {!last && <ChevronRight className="h-3 w-3 text-muted-foreground/50 flex-shrink-0" aria-hidden />}
          </span>
        );
      })}
      {meta?.pills?.map((p, i) => (
        <span
          key={`pill-${i}`}
          className={cn(
            "inline-flex items-center gap-1 h-[18px] px-1.5 rounded text-[11px] font-medium whitespace-nowrap flex-shrink-0",
            i === 0 && "ml-1.5",
            !p.color && "bg-muted text-muted-foreground",
          )}
          style={p.color ? {
            backgroundColor: `color-mix(in srgb, ${p.color} 14%, transparent)`,
            color: `color-mix(in srgb, ${p.color} 75%, hsl(var(--foreground)))`,
          } : undefined}
          data-testid={`crumb-pill-${i}`}
        >
          {p.dot && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.color || "currentColor" }} />}
          {p.label}
        </span>
      ))}
      {meta?.aside && (
        <span className="ml-auto hidden sm:flex items-center gap-1.5 min-w-0 pl-3 flex-shrink" data-testid="crumb-aside">
          <span className="text-[hsl(var(--mdt-faint,var(--muted-foreground)))] text-muted-foreground/70 flex-shrink-0">{meta.aside.label}</span>
          <span className="text-foreground/80 truncate">{meta.aside.value}</span>
        </span>
      )}
      {isMobile && <span ref={slotRef} className="ml-auto flex flex-shrink-0 items-center gap-1.5 pl-2" />}
    </nav>
  );
}

/**
 * The page's breadcrumb, last item = this page. Pass a stable value (or one
 * that changes only when its labels do), e.g. [{ label: "All projects",
 * href: "/projects" }, { label: "Proposals" }].
 */
export function usePageCrumbs(crumbs: PageCrumb[] | null | undefined, project?: string | null) {
  const ctx = useContext(FrameContext);
  const [location] = useLocation();
  const key = crumbs ? JSON.stringify(crumbs) : "";
  useLayoutEffect(() => {
    if (!ctx || !crumbs) return;
    ctx.set({ path: location, crumbs, project, bare: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, key, location, project]);
}

/** Phone only: this page's main action, at the right of the breadcrumb row. */
export function PageCrumbActions({ children }: { children: React.ReactNode }) {
  const slot = useContext(FrameContext)?.actionSlot;
  return slot ? createPortal(children, slot) : null;
}

/** Pills and a right-hand fact for this page's breadcrumb strip. */
export function usePageCrumbMeta(meta: PageCrumbMeta | null | undefined) {
  const ctx = useContext(FrameContext);
  const [location] = useLocation();
  const key = meta ? JSON.stringify(meta) : "";
  useLayoutEffect(() => {
    if (!ctx) return;
    ctx.setMeta({ path: location, meta: meta ?? null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, key, location]);
}

/**
 * Names the last crumb of the default breadcrumb (a bill number, a template
 * name) and the browser tab. `project` adds the job to the tab on pages whose
 * URL has no project in it.
 */
export function usePageTitle(title: string | null | undefined, project?: string | null) {
  const ctx = useContext(FrameContext);
  const [location] = useLocation();
  useLayoutEffect(() => {
    if (!ctx || !title) return;
    ctx.set({ path: location, crumbs: null, title, project, bare: false });
  }, [ctx, title, project, location]);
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
