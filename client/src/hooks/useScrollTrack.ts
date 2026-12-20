import { useCallback, useLayoutEffect, useRef, useState } from "react";

/**
 * A long row (or column) of equal steps that scrolls natively while only the
 * steps near the screen are drawn: the calendar's weeks, or its days sideways.
 * Positions are in steps, so a resize keeps the same place.
 */
export function useScrollTrack({ horizontal, count, perView, minStep, inset = 0, overscan, start, hold, onMove }: {
  horizontal?: boolean;
  count: number;
  /** How many steps fill the space. */
  perView: number;
  /** A step is never smaller than this many px. */
  minStep: number;
  /** Space a sticky gutter takes from the front. */
  inset?: number;
  overscan: number;
  /** Where it opens, in steps. */
  start: number;
  /** Keep what's drawn (something in it is being dragged). */
  hold?: boolean;
  /** The first step on screen, and how many fit. */
  onMove: (first: number, shown: number) => void;
}) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [space, setSpace] = useState(0);
  const step = space > 0 ? Math.max(minStep, horizontal ? space / perView : Math.floor(space / perView)) : 0;
  const at = useRef(start);
  const [first, setFirst] = useState(Math.floor(start));
  /** Where a smooth jump is heading; what it passes on the way isn't reported. */
  const heading = useRef<number | null>(null);
  const move = useRef(onMove);
  move.current = onMove;

  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setSpace((horizontal ? el.clientWidth : el.clientHeight) - inset);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el, horizontal, inset]);

  const place = useCallback((smooth: boolean) => {
    el?.scrollTo({ [horizontal ? "left" : "top"]: at.current * step, behavior: smooth ? "smooth" : "auto" });
  }, [el, horizontal, step]);
  useLayoutEffect(() => { if (step) { heading.current = null; place(false); } }, [step, place]);

  useLayoutEffect(() => {
    if (!el || !step) return;
    const onScroll = () => {
      const now = (horizontal ? el.scrollLeft : el.scrollTop) / step;
      setFirst(Math.floor(now + 0.001));
      if (heading.current !== null) {
        if (Math.abs(now - heading.current) * step > 2) return;
        heading.current = null;
        return;
      }
      at.current = now;
      move.current(now, space / step);
    };
    // Taking hold of it mid-jump hands it back.
    const release = () => { heading.current = null; };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", release, { passive: true });
    el.addEventListener("pointerdown", release, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", release);
      el.removeEventListener("pointerdown", release);
    };
  }, [el, horizontal, step, space]);

  /** Slides there when it's close by, jumps when it's far. */
  const scrollTo = useCallback((to: number) => {
    const from = el && step ? (horizontal ? el.scrollLeft : el.scrollTop) / step : to;
    at.current = Math.min(Math.max(to, 0), count - 1);
    const near = Math.abs(from - to) <= perView * 2 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    heading.current = near && Math.abs(from - to) * step > 2 ? at.current : null;
    if (step) place(near);
  }, [el, horizontal, step, count, perView, place]);

  const shown = step ? Math.ceil(space / step) : perView;
  const want = [Math.max(0, first - overscan), Math.min(count - 1, first + shown + overscan)] as const;
  const held = useRef<readonly [number, number]>(want);
  held.current = hold ? [Math.min(held.current[0], want[0]), Math.max(held.current[1], want[1])] : want;
  return { ref: setEl, step, from: held.current[0], to: held.current[1], scrollTo };
}
