import { useCallback, useEffect, useState } from "react";

/**
 * Fade edges for a sideways-scrolling strip (estimates round 6 §12, §14): the
 * edge fades only on the side that has more to scroll to, so a clipped
 * "Archived" tab or a board column past the edge reads as "there's more",
 * not as cut off. Returns a ref for the scroller and a mask style.
 */
export function scrollFadeMask(left: boolean, right: boolean, size = 24): string | undefined {
  if (!left && !right) return undefined;
  const l = left ? `transparent 0, #000 ${size}px` : "#000 0";
  const r = right ? `#000 calc(100% - ${size}px), transparent 100%` : "#000 100%";
  return `linear-gradient(to right, ${l}, ${r})`;
}

export function useScrollFade<T extends HTMLElement>(size = 24) {
  // A callback ref, so a strip that mounts later (the board after the list)
  // still gets measured.
  const [el, setEl] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setEl(node), []);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    if (!el) return;
    const measure = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((p) => (p.left === left && p.right === right ? p : { left, right }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    for (const c of Array.from(el.children)) ro?.observe(c);
    const mo = typeof MutationObserver !== "undefined" ? new MutationObserver(measure) : null;
    mo?.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [el]);
  const mask = scrollFadeMask(edges.left, edges.right, size);
  const style = mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined;
  return { ref, style, edges };
}
