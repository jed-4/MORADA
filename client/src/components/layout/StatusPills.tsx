import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { scrollFadeMask } from "@/hooks/use-scroll-fade";
import { cn } from "@/lib/utils";

/** The strip's faded end, which also holds the arrow. */
const EDGE = 26;

/**
 * Status filter on a phone: pills that scroll sideways.
 *
 * Only whole pills show their words. One that runs past the edge is drawn as an
 * empty outline fading out, with an arrow, so it reads as "more this way" and
 * never as a word cut in half. The picked pill is always brought into view.
 */
export function StatusPills<Id extends string>({ tabs, active, onChange, testId = "status-pills" }: {
  tabs: { id: Id; label: string; count?: number }[];
  active: Id;
  onChange: (id: Id) => void;
  testId?: string;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ left: false, right: false, cut: "" });

  const measure = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    const from = el.scrollLeft + (left ? EDGE : 0);
    const to = el.scrollLeft + el.clientWidth - (right ? EDGE : 0);
    const cut = Array.from(el.querySelectorAll<HTMLElement>("[role=tab]"))
      .filter((p) => p.offsetLeft < from - 1 || p.offsetLeft + p.offsetWidth > to + 1)
      .map((p) => p.dataset.pill).join(" ");
    setView((v) => (v.left === left && v.right === right && v.cut === cut ? v : { left, right, cut }));
  }, []);

  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro.disconnect(); };
  }, [measure]);

  // Counts arriving make the pills wider, so this follows them too.
  const widths = tabs.map((t) => `${t.id}${t.count ?? ""}`).join(" ");
  useLayoutEffect(() => {
    const el = strip.current;
    const pill = el?.querySelector<HTMLElement>("[aria-selected=true]");
    if (el && pill) el.scrollLeft = pill.offsetLeft - (el.clientWidth - pill.offsetWidth) / 2;
    measure();
  }, [active, widths, measure]);

  const mask = scrollFadeMask(view.left, view.right, EDGE * 2);
  const cut = view.cut.split(" ");
  const arrow = "pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground";
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <div
        ref={strip} role="tablist" data-testid={testId}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        className="relative flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-x-contain px-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((t) => (
          <button
            key={t.id} type="button" role="tab" aria-selected={t.id === active} data-pill={t.id}
            onClick={() => onChange(t.id)}
            className={cn(
              "flex-shrink-0 whitespace-nowrap rounded-[5px] border px-2.5 py-[3px] text-xs",
              t.id === active
                ? "border-primary bg-primary/10 font-semibold text-primary dark:text-foreground"
                : "border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-tint))] text-muted-foreground",
            )}
            data-testid={`tab-${t.id}`}
          >
            <span className={cut.includes(t.id) ? "opacity-0" : undefined}>
              {t.label}{t.count != null && <> <span className="tabular-nums">{t.count}</span></>}
            </span>
          </button>
        ))}
      </div>
      {view.left && <ChevronLeft aria-hidden className={cn(arrow, "left-0")} />}
      {view.right && <ChevronRight aria-hidden className={cn(arrow, "right-1")} data-testid={`${testId}-more`} />}
    </div>
  );
}
