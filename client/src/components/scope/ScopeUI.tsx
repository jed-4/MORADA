/**
 * The pieces Project Scope and the Scope Template editor share: type pills,
 * tick boxes, save state, the toolbar's controls, the stage outline and the
 * phone's stage picker.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, Filter, Loader2,
  PanelLeftClose, PanelLeftOpen, Search, X,
} from "lucide-react";
import { ResponsivePanel } from "@/components/morada-data-table";
import { ToolbarIconButton, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import { type StageView, type TypeGroup } from "./scopeView";

// ── Colours (Figma "Scope Overhaul r1") ─────────────────────────────────────
export const PLUM_TEXT = "text-[#68547D] dark:text-[#C9B8DC]";
export const GREEN_TEXT = "text-[#3B8160] dark:text-[#7CC9A0]";
export const FAINT_TEXT = "text-[#898680] dark:text-[#A39E98]";
export const HAIRLINE = "border-[#EFECE7] dark:border-border/60";
export const BAR_BG = "bg-[#F6F3EE] dark:bg-[hsl(var(--mdt-group))]";
export const CHROME_BG = "bg-[#F9F6F1] dark:bg-[#211F1D]";
/** Slim scrollbars that follow the theme (index.css). */
export const SLIM_SCROLL = "scope-scroll";

// ── Tick boxes ──────────────────────────────────────────────────────────────
/** Square: picking things (template bulk select, the filter). Never "done". */
export const TICK = "shrink-0 rounded border-[1.5px] border-[#CFCAC2] dark:border-[#5A554F] data-[state=checked]:border-primary [&_svg]:h-3 [&_svg]:w-3";

const DONE_FILL = "border-[#3B8160] bg-[#3B8160] text-white dark:border-[#3B8160]";
/** Circle: marking something complete. Green with a white tick once done. */
export const DONE_TICK = "shrink-0 rounded-full border-[1.5px] border-[#D5D0C8] hover:border-[#87749A] dark:border-[#5A554F] dark:hover:border-[#87749A] transition-colors [&_svg]:h-3 [&_svg]:w-3 [&_svg]:stroke-[3]";

/** Fades a finished row but leaves its tick at full strength. */
export const DONE_ROW = "[&>*:not([data-tick]):not(.scope-reveal)]:opacity-60";

export function ScopeTick({ kind, checked, onChange, label, phone, className, testId }: {
  /** "done" is a circle (mark complete), "select" a square (bulk select). */
  kind: "done" | "select";
  checked: boolean;
  onChange: () => void;
  label: string;
  phone?: boolean;
  className?: string;
  testId?: string;
}) {
  return (
    <Checkbox
      checked={checked}
      onCheckedChange={() => onChange()}
      aria-label={label}
      // Phone: the touch area is 40px, bigger than the tick itself.
      className={cn(
        kind === "done" ? DONE_TICK : TICK,
        !phone ? "h-4 w-4"
          : kind === "done" ? "relative h-[18px] w-[18px] after:absolute after:-inset-[12.5px] after:content-['']"
          : "relative h-5 w-5 after:absolute after:-inset-2.5 after:content-['']",
        className,
        kind === "done" && checked && cn(DONE_FILL, "hover:border-[#3B8160] dark:hover:border-[#3B8160] data-[state=checked]:bg-[#3B8160] data-[state=checked]:text-white"),
      )}
      data-testid={testId}
    />
  );
}

export function TypePill({ label, className, testId }: { label: string; className?: string; testId?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[17px] shrink-0 items-center rounded px-1.5 text-[10px] font-medium whitespace-nowrap bg-[#F1EEE9] text-[#6B6561] dark:bg-white/10 dark:text-[#BDB7B0]",
        className,
      )}
      data-testid={testId}
    >
      {label}
    </span>
  );
}

/** Only the tick's look, for a line that is itself the checkbox. */
export function TickMark({ kind, on, className }: { kind: "done" | "select"; on: boolean; className?: string }) {
  return (
    <span
      className={cn(
        kind === "done" ? DONE_TICK : TICK,
        "flex items-center justify-center",
        on && (kind === "done" ? cn(DONE_FILL, "hover:border-[#3B8160] dark:hover:border-[#3B8160]") : "border-primary bg-primary text-primary-foreground dark:border-primary"),
        className,
      )}
      aria-hidden
    >
      {on && <Check />}
    </span>
  );
}

// ── Saved / Saving… / Not saved ─────────────────────────────────────────────
export type SaveState = "saved" | "saving" | "failed";

const SAVED_FOR_MS = 2000;

/**
 * Says something only while there's something to say: "Saving…", then "Saved"
 * for a couple of seconds, then nothing. A failed save stays until it's sent.
 * "Saved" means the server has it, and never shows for just opening a screen.
 */
export function SaveStatePill({ state, onRetry, testId }: { state: SaveState; onRetry?: () => void; testId: string }) {
  const last = useRef(state);
  const [saved, setSaved] = useState<"on" | "fading" | null>(null);
  useEffect(() => {
    const settled = last.current !== "saved" && state === "saved";
    last.current = state;
    if (!settled) { setSaved(null); return; }
    setSaved("on");
    const fade = setTimeout(() => setSaved("fading"), SAVED_FOR_MS);
    const gone = setTimeout(() => setSaved(null), SAVED_FOR_MS + 300);
    return () => { clearTimeout(fade); clearTimeout(gone); };
  }, [state]);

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
  if (!saved) return null;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium transition-opacity duration-300 animate-in fade-in", GREEN_TEXT, saved === "fading" && "opacity-0")} role="status" data-testid={`${testId}-saved`}>
      <Check className="h-3 w-3" />Saved
    </span>
  );
}

// ── Toolbar ─────────────────────────────────────────────────────────────────
export function ScopeFilter({ groups, picked, onChange, phone = false }: {
  groups: TypeGroup[];
  picked: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  phone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const row = "flex w-full items-center gap-2.5 rounded-md px-2 py-2 md:py-1.5 text-left text-sm md:text-xs hover:bg-[hsl(var(--mdt-hover))]";
  const box = cn(TICK, "pointer-events-none h-4 w-4");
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
      width={220}
      testId="scope-filter-panel"
      trigger={<ToolbarIconButton icon={Filter} label="Filter" count={picked.size} className={phone ? "h-10 w-10 [&>svg]:h-4 [&>svg]:w-4" : undefined} data-testid="button-scope-filter" />}
    >
      <button type="button" role="checkbox" className={row} onClick={() => onChange(new Set())} aria-checked={picked.size === 0} data-testid="scope-filter-all">
        <TickMark kind="select" on={picked.size === 0} className={box} />All
      </button>
      {groups.map((g) => (
        <button key={g.id} type="button" role="checkbox" className={row} onClick={() => toggle(g.id)} aria-checked={picked.has(g.id)} data-testid={`scope-filter-${g.id}`}>
          <TickMark kind="select" on={picked.has(g.id)} className={box} />{g.label}
        </button>
      ))}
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
    return <ToolbarIconButton icon={Search} label="Search" onClick={() => setOpen(true)} data-testid="button-open-search" />;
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
      label={allOpen ? "Collapse all stages" : "Expand all stages"}
      onClick={onToggle}
      data-testid="button-toggle-all-stages"
    />
  );
}

// ── Stage outline (desktop) ─────────────────────────────────────────────────
type AnyView = StageView<{ id: string; name: string }, unknown>;

/** The one place empty stages are hidden or shown, on each screen size. */
function HideEmptySwitch({ on, onChange, count, phone }: { on: boolean; onChange: (on: boolean) => void; count: number; phone?: boolean }) {
  return (
    <label className={cn("flex shrink-0 cursor-pointer items-center justify-between gap-2 font-normal text-muted-foreground", phone ? "min-h-[48px] px-4 text-sm" : "min-h-[40px] px-3 py-1 text-[11.5px]")}>
      <span>
        Hide empty stages
        {on && count > 0 && <span className={cn("block tabular-nums", phone ? "text-xs" : "text-[10.5px] leading-[13px]", FAINT_TEXT)} data-testid="text-empty-hidden">{count} empty hidden</span>}
      </span>
      <Switch checked={on} onCheckedChange={onChange} className={cn("dark:data-[state=unchecked]:bg-white/20", !phone && "scale-75 origin-right")} data-testid="switch-hide-empty" />
    </label>
  );
}


export function StageRail({ views, emptyHidden, activeId, onJump, hideEmpty, onHideEmpty, mode, open, onOpenChange }: {
  /** The stages on the page: the outline hides what the page hides. */
  views: AnyView[];
  /** Empty stages not on the page now. */
  emptyHidden: number;
  activeId: string | null;
  onJump: (id: string) => void;
  hideEmpty: boolean;
  onHideEmpty: (on: boolean) => void;
  /** "progress": a green tick on finished stages. "count": how many items (templates). */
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
        <span className={cn("text-[10.5px] font-semibold uppercase tracking-[0.05em]", FAINT_TEXT)}>Stages ({views.length})</span>
        <ToolbarIconButton icon={PanelLeftClose} label="Hide stages" onClick={() => onOpenChange(false)} data-testid="button-close-rail" />
      </div>
      <div ref={list} className={cn("relative flex-1 min-h-0 overflow-y-auto px-1.5 pb-2", SLIM_SCROLL)}>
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
                "flex w-full items-start gap-1.5 rounded-[5px] border-l-2 py-1.5 pr-2 text-left text-[11.5px] leading-[15px] transition-colors",
                on ? "border-[#87749A] bg-[#EFECE7] font-semibold text-foreground dark:bg-[#35312D]" : "border-transparent font-medium text-muted-foreground hover:bg-[#F1EDE6] dark:hover:bg-white/5",
                v.empty && !on && "opacity-60",
              )}
              style={{ paddingLeft: 8 + Math.min(v.depth, 4) * 10 }}
              data-rail-stage={v.stage.id}
              data-testid={`rail-stage-${v.stage.id}`}
            >
              <span className="min-w-0 flex-1 break-words">{v.stage.name}</span>
              {mode === "progress"
                ? v.complete && <Check className={cn("mt-[1.5px] h-3 w-3 shrink-0", GREEN_TEXT)} aria-label="Complete" data-testid={`rail-complete-${v.stage.id}`} />
                : <span className={cn("shrink-0 text-[10.5px] font-normal tabular-nums", FAINT_TEXT)}>{v.items.length}</span>}
            </button>
          );
        })}
      </div>
      <div className="border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))]">
        <HideEmptySwitch on={hideEmpty} onChange={onHideEmpty} count={emptyHidden} />
      </div>
    </nav>
  );
}

// ── Phone: stage picker ─────────────────────────────────────────────────────
export function PhoneStagePicker({ views: shown, emptyHidden, hideEmpty, onHideEmpty, activeId, onJump, mode }: {
  /** The stages on the page: the list and ‹ › cover the same ones. */
  views: AnyView[];
  emptyHidden: number;
  hideEmpty: boolean;
  onHideEmpty: (on: boolean) => void;
  activeId: string | null;
  onJump: (id: string) => void;
  mode: "progress" | "count";
}) {
  const [open, setOpen] = useState(false);
  const i = shown.findIndex((v) => v.stage.id === activeId);
  const now = shown[i] ?? shown[0];
  const step = (to: AnyView | undefined) => to && onJump(to.stage.id);
  const nav = "flex h-9 w-9 items-center justify-center rounded-md border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] text-foreground disabled:opacity-35";
  return (
    <div className={cn("flex h-11 items-center gap-1.5 border-b border-[hsl(var(--sheet-border))] pl-3 pr-2", BAR_BG)} data-testid="phone-stage-picker">
      <button type="button" className="flex h-11 min-w-0 flex-1 items-center gap-1.5 text-left" onClick={() => setOpen(true)} aria-haspopup="dialog" data-testid="button-phone-stage-picker">
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-[13px] font-semibold text-foreground">
          {now?.stage.name ?? "Stages"}
        </span>
        {now && <span className={cn("shrink-0 text-[13px] tabular-nums", FAINT_TEXT)} data-testid="text-phone-stage-count">({now.items.length})</span>}
      </button>
      <button type="button" className={nav} disabled={i <= 0} onClick={() => step(shown[i - 1])} aria-label="Previous stage" data-testid="button-prev-stage"><ChevronLeft className="h-4 w-4" /></button>
      <button type="button" className={nav} disabled={shown.length === 0 || i >= shown.length - 1} onClick={() => step(shown[Math.max(i, 0) + 1])} aria-label="Next stage" data-testid="button-next-stage"><ChevronRight className="h-4 w-4" /></button>
      <Drawer open={open} onOpenChange={setOpen} shouldScaleBackground={false}>
        <DrawerContent className="max-h-[85vh]" data-testid="phone-stage-list">
          <DrawerTitle className="px-4 pt-2 pb-1 text-base font-semibold">Stages ({shown.length})</DrawerTitle>
          <DrawerDescription className="sr-only">Pick a stage to go to it.</DrawerDescription>
          <div className={cn("min-h-0 flex-1 overflow-y-auto px-2 pb-2", SLIM_SCROLL)}>
            {shown.map((v) => (
              <button
                key={v.stage.id}
                type="button"
                onClick={() => { setOpen(false); onJump(v.stage.id); }}
                className={cn("flex min-h-[44px] w-full items-center gap-3 rounded-md px-2 py-2 text-left", v.stage.id === now?.stage.id && BAR_BG)}
                style={{ paddingLeft: 8 + Math.min(v.depth, 4) * 12 }}
                data-testid={`phone-stage-${v.stage.id}`}
              >
                <span className={cn("min-w-0 flex-1 break-words text-sm", v.empty ? FAINT_TEXT : "text-foreground", v.stage.id === now?.stage.id && "font-semibold")}>
                  {v.stage.name}
                </span>
                {mode === "progress"
                  ? v.complete && <Check className={cn("h-4 w-4 shrink-0", GREEN_TEXT)} aria-label="Complete" />
                  : <span className={cn("shrink-0 text-xs tabular-nums", FAINT_TEXT)}>{v.items.length}</span>}
              </button>
            ))}
          </div>
          <div className="shrink-0 border-t border-[hsl(var(--sheet-border))] pb-[env(safe-area-inset-bottom)]">
            <HideEmptySwitch on={hideEmpty} onChange={onHideEmpty} count={emptyHidden} phone />
          </div>
        </DrawerContent>
      </Drawer>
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
