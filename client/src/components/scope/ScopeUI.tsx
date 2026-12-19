/**
 * The pieces Project Scope and the Scope Template editor share: type pills,
 * save state, the toolbar's controls, the stage outline and the phone's stage
 * picker and type chips.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, Filter, Loader2,
  PanelLeftClose, PanelLeftOpen, Search, WrapText, X,
} from "lucide-react";
import { ResponsivePanel } from "@/components/morada-data-table";
import { ToolbarIconButton, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import { plural, type StageView, type TypeGroup } from "./scopeView";
import { normaliseType } from "./useScopeVisibility";

// ── Colours (Figma "Scope Overhaul r1") ─────────────────────────────────────
export const PLUM_TEXT = "text-[#68547D] dark:text-[#C9B8DC]";
export const GREEN_TEXT = "text-[#3B8160] dark:text-[#7CC9A0]";
export const FAINT_TEXT = "text-[#898680] dark:text-[#A39E98]";
export const HAIRLINE = "border-[#EFECE7] dark:border-border/60";
export const BAR_BG = "bg-[#F6F3EE] dark:bg-[hsl(var(--mdt-group))]";
export const CHROME_BG = "bg-[#F9F6F1] dark:bg-[#211F1D]";

const PILL: Record<string, string> = {
  scope: "bg-[#F3EFF7] text-[#68547D] dark:bg-[#3A3344] dark:text-[#CDBDE0]",
  proposal: "bg-[#F3EFF7] text-[#68547D] dark:bg-[#3A3344] dark:text-[#CDBDE0]",
  tool: "bg-[#EFF2F5] text-[#4D5562] dark:bg-[#31353A] dark:text-[#BAC3CE]",
  material: "bg-[#EDF4FB] text-[#2D5A88] dark:bg-[#27374A] dark:text-[#A9CBEE]",
  checklist: "bg-[#EAF3EE] text-[#3B8160] dark:bg-[#22382E] dark:text-[#7CC9A0]",
  note: "bg-[#FDF3E7] text-[#9A5508] dark:bg-[#43331F] dark:text-[#E9B877]",
  "e-note": "bg-[#FDF3E7] text-[#9A5508] dark:bg-[#43331F] dark:text-[#E9B877]",
};

export function TypePill({ type, label, className, testId }: { type: string | null | undefined; label: string; className?: string; testId?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[17px] shrink-0 items-center rounded px-1.5 text-[9.5px] font-semibold uppercase tracking-[0.03em] whitespace-nowrap",
        PILL[normaliseType(type)] ?? "bg-muted text-muted-foreground",
        className,
      )}
      data-testid={testId}
    >
      {label}
    </span>
  );
}

// ── Saved / Saving… / Not saved ─────────────────────────────────────────────
export type SaveState = "saved" | "saving" | "failed";

/** "Saved" means the server has it: never shown while anything is queued, in flight or failed. */
export function SaveStatePill({ state, onRetry, testId }: { state: SaveState; onRetry?: () => void; testId: string }) {
  if (state === "failed") {
    return (
      <button
        type="button"
        className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium text-[#AE3737] bg-[#F9EFEC] hover:bg-[#F3E2DD] dark:text-[#F0A09A] dark:bg-[#3A2A28]"
        onClick={onRetry}
        data-testid={`${testId}-retry`}
      >
        Not saved · Retry
      </button>
    );
  }
  if (state === "saving") {
    return (
      <span className={cn("inline-flex shrink-0 items-center gap-1 text-[10.5px]", FAINT_TEXT)} role="status" data-testid={`${testId}-saving`}>
        <Loader2 className="h-3 w-3 animate-spin" />Saving…
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#EAF3EE] px-2 py-0.5 text-[10.5px] font-medium text-[#3B8160] dark:bg-[#22382E] dark:text-[#7CC9A0]" role="status" data-testid={`${testId}-saved`}>
      <Check className="h-3 w-3" />Saved
    </span>
  );
}

// ── Toolbar ─────────────────────────────────────────────────────────────────
export function ScopeFilter({ groups, picked, onChange, hideEmpty, onHideEmpty, emptyCount, label = true }: {
  groups: TypeGroup[];
  picked: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  hideEmpty: boolean;
  onHideEmpty: (on: boolean) => void;
  emptyCount: number;
  label?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const row = "flex w-full items-center gap-2.5 rounded-md px-2 py-2 md:py-1.5 text-left text-sm md:text-xs hover:bg-[hsl(var(--mdt-hover))]";
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange(next);
  };
  return (
    <ResponsivePanel
      open={open}
      onOpenChange={setOpen}
      title="Filter"
      align="start"
      width={240}
      testId="scope-filter-panel"
      trigger={
        <button
          type="button"
          aria-label="Filter"
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11.5px] font-medium transition-colors hover:bg-[hsl(var(--mdt-hover))]",
            picked.size > 0 ? `border-[#87749A] bg-[#F3EFF7] dark:bg-[#3A3344] ${PLUM_TEXT}` : "border-[hsl(var(--sheet-border))] text-muted-foreground",
          )}
          data-testid="button-scope-filter"
        >
          <Filter className="h-3.5 w-3.5" />
          {label && "Filter"}
          {picked.size > 0 && (
            <span className="min-w-[15px] rounded-full bg-primary px-1 text-center text-[9.5px] font-semibold leading-[15px] text-white tabular-nums" data-testid="scope-filter-count">{picked.size}</span>
          )}
        </button>
      }
    >
      <button type="button" className={row} onClick={() => onChange(new Set())} aria-pressed={picked.size === 0} data-testid="scope-filter-all">
        <Checkbox checked={picked.size === 0} tabIndex={-1} className="pointer-events-none h-3.5 w-3.5" />All
      </button>
      {groups.map((g) => (
        <button key={g.id} type="button" className={row} onClick={() => toggle(g.id)} aria-pressed={picked.has(g.id)} data-testid={`scope-filter-${g.id}`}>
          <Checkbox checked={picked.has(g.id)} tabIndex={-1} className="pointer-events-none h-3.5 w-3.5" />{g.label}
        </button>
      ))}
      <div className={cn("mt-1 border-t pt-1", HAIRLINE)}>
        <button type="button" className={row} onClick={() => onHideEmpty(!hideEmpty)} aria-pressed={hideEmpty} data-testid="scope-filter-hide-empty">
          <Checkbox checked={hideEmpty} tabIndex={-1} className="pointer-events-none h-3.5 w-3.5" />
          <span className="flex-1">Hide empty stages</span>
          <span className={cn("tabular-nums", FAINT_TEXT)}>{emptyCount}</span>
        </button>
      </div>
    </ResponsivePanel>
  );
}

/** An icon that opens into a search box, and goes back to an icon when left empty. */
export function CollapsingSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const show = open || value !== "";
  useEffect(() => { if (open) box.current?.querySelector("input")?.focus(); }, [open]);
  if (!show) {
    return <ToolbarIconButton icon={Search} label="Search" className="h-7 w-7" onClick={() => setOpen(true)} data-testid="button-open-search" />;
  }
  return (
    <div
      ref={box}
      className="min-w-0 flex-1 md:flex-none"
      onBlur={(e) => { if (value === "" && !e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); }}
      onKeyDown={(e) => { if (e.key === "Escape" && value === "") setOpen(false); }}
    >
      <ToolbarSearchInput value={value} onChange={onChange} placeholder={placeholder} testId="input-scope-search" className="md:w-[200px]" />
    </div>
  );
}

export function CollapseStagesButton({ allOpen, onToggle }: { allOpen: boolean; onToggle: () => void }) {
  return (
    <ToolbarIconButton
      icon={allOpen ? ChevronsDownUp : ChevronsUpDown}
      label={allOpen ? "Collapse stages" : "Expand stages"}
      className="h-7 w-7"
      onClick={onToggle}
      data-testid="button-toggle-all-stages"
    />
  );
}

export function ExpandItemsToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      title={on ? "Show one line per item" : "Show every item's full text"}
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors",
        on
          ? `border-[#87749A] bg-[#F3EFF7] dark:bg-[#3A3344] ${PLUM_TEXT}`
          : "border-[hsl(var(--sheet-border))] text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]",
      )}
      data-testid="button-expand-items"
    >
      <WrapText className="h-3.5 w-3.5" />Expand items
    </button>
  );
}

// ── Stage outline (desktop) ─────────────────────────────────────────────────
type AnyView = StageView<{ id: string; name: string }, unknown>;

export function StageRail({ views, total, activeId, onJump, hideEmpty, onHideEmpty, mode, open, onOpenChange }: {
  views: AnyView[];
  total: number;
  activeId: string | null;
  onJump: (id: string) => void;
  hideEmpty: boolean;
  onHideEmpty: (on: boolean) => void;
  /** "progress": done / items. "count": items only (templates). */
  mode: "progress" | "count";
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Keep the highlighted stage in the rail's own view, without moving the page.
  useEffect(() => {
    const box = list.current;
    const el = activeId ? box?.querySelector<HTMLElement>(`[data-rail-stage="${CSS.escape(activeId)}"]`) : null;
    if (!box || !el) return;
    if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop - 8;
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight + 8;
  }, [activeId, open]);

  if (!open) {
    return (
      <div className={cn("flex w-9 shrink-0 flex-col items-center border-r border-[hsl(var(--sheet-border))] pt-2", CHROME_BG)} data-testid="stage-rail-collapsed">
        <ToolbarIconButton icon={PanelLeftOpen} label="Show stages" className="h-7 w-7" onClick={() => onOpenChange(true)} data-testid="button-open-rail" />
      </div>
    );
  }
  return (
    <nav className={cn("flex w-56 shrink-0 flex-col border-r border-[hsl(var(--sheet-border))]", CHROME_BG)} aria-label="Stages" data-testid="stage-rail">
      <div className="flex items-center justify-between pl-4 pr-2 pt-2 pb-1">
        <span className={cn("text-[10.5px] font-semibold uppercase tracking-[0.05em]", FAINT_TEXT)}>Stages ({total})</span>
        <ToolbarIconButton icon={PanelLeftClose} label="Hide stages" onClick={() => onOpenChange(false)} data-testid="button-close-rail" />
      </div>
      <div ref={list} className="relative flex-1 min-h-0 overflow-y-auto px-1.5 pb-2">
        {views.map((v) => {
          const on = v.stage.id === activeId;
          return (
            <button
              key={v.stage.id}
              type="button"
              onClick={() => onJump(v.stage.id)}
              aria-current={on ? "true" : undefined}
              title={v.stage.name}
              className={cn(
                "flex w-full items-start gap-2 rounded-[5px] border-l-2 py-1.5 pr-2 text-left text-[11.5px] leading-[15px] transition-colors",
                on ? "border-[#87749A] bg-[#EFECE7] font-semibold text-foreground dark:bg-[#35312D]" : "border-transparent font-medium text-muted-foreground hover:bg-[#F1EDE6] dark:hover:bg-white/5",
                v.empty && !on && "opacity-60",
              )}
              style={{ paddingLeft: 8 + Math.min(v.depth, 4) * 10 }}
              data-rail-stage={v.stage.id}
              data-testid={`rail-stage-${v.stage.id}`}
            >
              <span className="min-w-0 flex-1 break-words">{v.stage.name}</span>
              {mode === "progress" && v.complete ? (
                <span className={cn("flex shrink-0 items-center gap-0.5 text-[10.5px] font-semibold tabular-nums", GREEN_TEXT)}>
                  <Check className="h-3 w-3" aria-label="Complete" />{v.done}/{v.items.length}
                </span>
              ) : (
                <span className={cn("shrink-0 text-[10.5px] font-normal tabular-nums", FAINT_TEXT)}>
                  {mode === "progress" && v.items.length > 0 ? `${v.done}/${v.items.length}` : v.items.length}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <label className="flex h-9 shrink-0 cursor-pointer items-center justify-between gap-2 border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] px-3 text-[11.5px] font-normal text-muted-foreground">
        Hide empty stages
        <Switch checked={hideEmpty} onCheckedChange={onHideEmpty} className="scale-75 origin-right" data-testid="switch-hide-empty" />
      </label>
    </nav>
  );
}

// ── Phone: stage picker + type chips ────────────────────────────────────────
export function PhoneStagePicker({ views, activeId, onJump, mode }: {
  /** Every stage (empty ones too); `visible` ones are what ‹ › steps through. */
  views: AnyView[];
  activeId: string | null;
  onJump: (id: string) => void;
  mode: "progress" | "count";
}) {
  const [open, setOpen] = useState(false);
  const shown = views.filter((v) => v.visible);
  const i = shown.findIndex((v) => v.stage.id === activeId);
  const now = shown[i] ?? shown[0];
  const step = (to: StageView<{ id: string; name: string }, unknown> | undefined) => to && onJump(to.stage.id);
  const nav = "flex h-9 w-9 items-center justify-center rounded-md border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] text-foreground disabled:opacity-35";
  return (
    <div className={cn("flex h-11 items-center gap-1.5 border-b border-[hsl(var(--sheet-border))] pl-3 pr-2", BAR_BG)} data-testid="phone-stage-picker">
      <button type="button" className="flex h-11 min-w-0 flex-1 items-center gap-1.5 text-left" onClick={() => setOpen(true)} aria-haspopup="dialog" data-testid="button-phone-stage-picker">
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="line-clamp-2 text-[13px] font-semibold leading-[16px] text-foreground">
          {now ? <>{mode === "progress" && <>Stage {now.position} · </>}{now.stage.name} ({now.items.length})</> : "Stages"}
        </span>
      </button>
      <button type="button" className={nav} disabled={i <= 0} onClick={() => step(shown[i - 1])} aria-label="Previous stage" data-testid="button-prev-stage"><ChevronLeft className="h-4 w-4" /></button>
      <button type="button" className={nav} disabled={shown.length === 0 || i >= shown.length - 1} onClick={() => step(shown[Math.max(i, 0) + 1])} aria-label="Next stage" data-testid="button-next-stage"><ChevronRight className="h-4 w-4" /></button>
      <Drawer open={open} onOpenChange={setOpen} shouldScaleBackground={false}>
        <DrawerContent className="max-h-[85vh]" data-testid="phone-stage-list">
          <DrawerTitle className="px-4 pt-2 pb-1 text-base font-semibold">Stages ({views.length})</DrawerTitle>
          <div className="overflow-y-auto px-2 pb-6">
            {views.map((v) => (
              <button
                key={v.stage.id}
                type="button"
                onClick={() => { setOpen(false); onJump(v.stage.id); }}
                className={cn("flex min-h-[44px] w-full items-center gap-3 rounded-md px-2 py-2 text-left", v.stage.id === now?.stage.id && BAR_BG)}
                style={{ paddingLeft: 8 + Math.min(v.depth, 4) * 12 }}
                data-testid={`phone-stage-${v.stage.id}`}
              >
                <span className={cn("min-w-0 flex-1 break-words text-sm", v.empty ? FAINT_TEXT : "text-foreground", v.stage.id === now?.stage.id && "font-semibold")}>
                  {v.position}. {v.stage.name}
                </span>
                {v.items.length === 0 ? (
                  <span className={cn("shrink-0 text-xs", FAINT_TEXT)}>Empty</span>
                ) : mode === "count" ? (
                  <span className={cn("shrink-0 text-xs tabular-nums", FAINT_TEXT)}>{plural(v.items.length, "item")}</span>
                ) : (
                  <span className={cn("flex shrink-0 items-center gap-1 text-xs tabular-nums", v.complete ? `${GREEN_TEXT} font-semibold` : FAINT_TEXT)}>
                    {v.complete && <Check className="h-3.5 w-3.5" />}{v.done}/{v.items.length}
                  </span>
                )}
              </button>
            ))}
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

export function TypeChips({ groups, picked, onChange }: { groups: TypeGroup[]; picked: ReadonlySet<string>; onChange: (next: Set<string>) => void }) {
  const chip = (on: boolean) => cn(
    "h-8 shrink-0 rounded-full border px-3.5 text-xs font-medium whitespace-nowrap",
    on ? "border-foreground bg-foreground text-background" : "border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] text-muted-foreground",
  );
  return (
    <div className="relative flex gap-1.5 overflow-x-auto overscroll-x-contain px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Item type" data-testid="scope-type-chips">
      <button type="button" className={chip(picked.size === 0)} aria-pressed={picked.size === 0} onClick={() => onChange(new Set())} data-testid="chip-type-all">All</button>
      {groups.map((g) => {
        const on = picked.has(g.id);
        return (
          <button key={g.id} type="button" className={chip(on)} aria-pressed={on} onClick={() => onChange(on ? new Set() : new Set([g.id]))} data-testid={`chip-type-${g.id}`}>
            {g.chip ?? g.label}
          </button>
        );
      })}
    </div>
  );
}

/** The phone's search row: shown under the top bar while searching. */
export function PhoneSearchRow({ value, onChange, onClose, placeholder }: { value: string; onChange: (v: string) => void; onClose: () => void; placeholder: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-[hsl(var(--sheet-border))] px-3 py-2" data-testid="phone-search-row">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <input
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-9 w-full rounded-md bg-muted/60 pl-8 pr-2 text-base outline-none"
          data-testid="input-scope-search"
        />
      </div>
      <button type="button" className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground" aria-label="Close search" onClick={() => { onChange(""); onClose(); }} data-testid="button-close-search"><X className="h-4 w-4" /></button>
    </div>
  );
}

// ── Where you are on the page ───────────────────────────────────────────────
/**
 * The stage at the top of the list, and a smooth jump to one. Sections are the
 * elements with data-stage-section inside the scroller.
 */
export function useStageScroll() {
  const scroller = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  // A stage you jumped to stays the active one until you scroll yourself: the
  // last stages can't reach the top of the list.
  const held = useRef<string | null>(null);
  const frame = useRef(0);

  const sync = useCallback(() => {
    const box = scroller.current;
    if (!box || held.current) return;
    const top = box.getBoundingClientRect().top + 12;
    let id: string | null = null;
    for (const el of Array.from(box.querySelectorAll<HTMLElement>("[data-stage-section]"))) {
      if (id !== null && el.getBoundingClientRect().top > top) break;
      id = el.dataset.stageSection ?? null;
    }
    setActiveId(id);
  }, []);

  const onScroll = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(sync);
  }, [sync]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const release = useCallback(() => { held.current = null; }, []);

  const jump = useCallback((id: string) => {
    held.current = id;
    setActiveId(id);
    // Next frame: a hidden empty stage is only on the page once it's revealed.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const box = scroller.current;
      const el = box?.querySelector<HTMLElement>(`[data-stage-section="${CSS.escape(id)}"]`);
      if (!box || !el) return;
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      box.scrollTo({
        top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top,
        behavior: still ? "auto" : "smooth",
      });
    }));
  }, []);

  return {
    activeId,
    jump,
    sync,
    scrollerProps: { ref: scroller, onScroll, onWheel: release, onTouchStart: release, onPointerDown: release, onKeyDown: release },
  };
}
