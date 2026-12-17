import { useCallback, useLayoutEffect, useRef } from "react";
import { anchorAtTop, matchAnchor, planArrival, type ViewPlace } from "@shared/viewScroll";

/** Headings carry data-view-anchor={groupId} in every view. */
const ANCHOR_ATTR = "data-view-anchor";
/** Gap left above a heading scrolled to the top. */
const TOP_GAP = 8;

/** Per estimate, per view: where it was left. Lives for the browser session. */
const memory = new Map<string, Record<string, ViewPlace>>();
const storageKey = (estimateId: string) => `estimate-view-place:${estimateId}`;

function load(estimateId: string): Record<string, ViewPlace> {
  let m = memory.get(estimateId);
  if (!m) {
    try { m = JSON.parse(sessionStorage.getItem(storageKey(estimateId)) || "{}"); } catch { m = {}; }
    memory.set(estimateId, m!);
  }
  return m!;
}
function save(estimateId: string, m: Record<string, ViewPlace>) {
  memory.set(estimateId, m);
  try { sessionStorage.setItem(storageKey(estimateId), JSON.stringify(m)); } catch { /* private mode */ }
}

function headingsOf(el: HTMLElement) {
  const top = el.getBoundingClientRect().top;
  return Array.from(el.querySelectorAll<HTMLElement>(`[${ANCHOR_ATTR}]`)).map((h) => ({
    id: h.getAttribute(ANCHOR_ATTR)!,
    top: h.getBoundingClientRect().top - top + el.scrollTop,
    el: h,
  }));
}

function placeOf(el: HTMLElement): ViewPlace {
  const hs = headingsOf(el).map(({ id, top }) => ({ id, top: top - el.scrollTop }));
  return { scrollTop: el.scrollTop, anchor: anchorAtTop(hs, TOP_GAP) };
}

/**
 * Round 9b §3: Pricing ↔ Client keeps your place (shared/viewScroll.ts says how).
 * `getScroller(view)` returns that view's scroll box. Call `beforeSwitch()`
 * just before changing the view; the arrival runs after the new view paints.
 */
export function useViewScrollMemory<V extends string>(opts: {
  estimateId: string | null | undefined;
  view: V;
  getScroller: (view: V) => HTMLElement | null;
  /** Every group id in tree order (read when needed), and each group's parent. */
  order: () => readonly string[];
  parentOf: (id: string) => string | null | undefined;
}) {
  const { estimateId, view, getScroller, order, parentOf } = opts;
  const pending = useRef<{ from: V; place: ViewPlace } | null>(null);

  const beforeSwitch = useCallback(() => {
    if (!estimateId) return;
    const el = getScroller(view);
    if (!el) return;
    const place = placeOf(el);
    const m = load(estimateId);
    m[view] = place;
    save(estimateId, m);
    pending.current = { from: view, place };
  }, [estimateId, view, getScroller]);

  useLayoutEffect(() => {
    const p = pending.current;
    if (!p || p.from === view || !estimateId) return;
    // A view opened for the first time may not have its scroll box or its
    // headings yet: keep the move and try again each frame (about 2s at most).
    let frame = 0;
    let raf = 0;
    const arrive = () => {
      if (pending.current !== p) return; // another switch took over
      const el = getScroller(view);
      const hs = el ? headingsOf(el) : [];
      if (!el || hs.length === 0) {
        if (++frame < 120) raf = requestAnimationFrame(arrive);
        else pending.current = null;
        return;
      }
      pending.current = null;
      const matched = matchAnchor(p.place.anchor, new Set(hs.map((h) => h.id)), order(), parentOf);
      const plan = planArrival(p.place, load(estimateId)[view], matched);
      if (plan.kind === "restore") el.scrollTop = plan.scrollTop;
      else if (plan.kind === "anchor") {
        const h = hs.find((x) => x.id === plan.id);
        if (h) el.scrollTop = Math.max(0, h.top - TOP_GAP);
      }
    };
    arrive();
    return () => cancelAnimationFrame(raf);
  }, [view, estimateId, getScroller, order, parentOf]);

  return { beforeSwitch };
}
