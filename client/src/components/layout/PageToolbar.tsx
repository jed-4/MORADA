/**
 * The 34px bar at the top of a page's sheet (see PageFrame).
 *
 *   [Search… 168px] [⏷] Tab  Tab  Tab              [⧉•] [⇅] [☰] [+ New …]
 *
 * 5px top/bottom padding and a 1px hairline under it; every control is 24px.
 * View tabs' underline sits on that hairline. Right-hand controls are icons
 * only, with a tooltip and a 5px purple dot when they're doing something.
 *
 * Phone: the same pieces; the tabs drop to a second 34px row.
 */
import { forwardRef, useEffect, useRef, useState } from "react";
import { useScrollFade } from "@/hooks/use-scroll-fade";
import { Search, X, type LucideIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

export function PageToolbar({ search, filter, tabs, right, action, className, testId = "page-toolbar" }: {
  /** The compact search box (see ToolbarSearchInput). */
  search?: React.ReactNode;
  /** The filter button (DataTableFilterBar or ToolbarIconButton). */
  filter?: React.ReactNode;
  /** View tabs (MoradaViewTabs or PageTabs). */
  tabs?: React.ReactNode;
  /** Icon-only controls (Group, Sort, Properties…). */
  right?: React.ReactNode;
  /** The primary action(s), last on the right (ToolbarPrimaryButton). */
  action?: React.ReactNode;
  className?: string;
  testId?: string;
}) {
  const isMobile = useIsMobile();
  if (isMobile) {
    return (
      <div className={cn("flex-shrink-0 border-b border-[hsl(var(--sheet-border))]", className)} data-testid={testId}>
        <div className="h-[34px] flex items-center gap-1.5 px-2">
          <div className="flex-1 min-w-0 flex items-center gap-1.5">{search}{filter}</div>
          {right && <div className="flex items-center gap-0.5">{right}</div>}
          {action && <div className="flex items-center gap-1.5">{action}</div>}
        </div>
        {/* r8b: only the tab strip scrolls (never this row), so its edge fade
            tracks the real scroll and the last tab ("Archived 1") can always be
            scrolled fully into view. */}
        {tabs && <div className="h-[34px] flex items-stretch pl-2 overflow-hidden [&>[role=tablist]]:flex-1">{tabs}</div>}
      </div>
    );
  }
  return (
    <div
      className={cn("h-[34px] flex-shrink-0 flex items-stretch gap-2 px-2.5 border-b border-[hsl(var(--sheet-border))]", className)}
      data-testid={testId}
    >
      {(search || filter) && <div className="flex items-center gap-1.5 py-[5px]">{search}{filter}</div>}
      {tabs && <div className="flex items-stretch min-w-0 ml-2">{tabs}</div>}
      <div className="flex-1" />
      {right && <div className="flex items-center gap-1 py-[5px]">{right}</div>}
      {action && <div className="flex items-center gap-1.5 py-[5px] ml-1">{action}</div>}
    </div>
  );
}

/** 168px search box, 24px tall. Esc clears. */
export function ToolbarSearchInput({ value, onChange, placeholder = "Search...", className, testId = "page-search" }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  testId?: string;
}) {
  return (
    <div className={cn("relative flex items-center w-full md:w-[168px]", className)}>
      <Search className="absolute left-2 h-3 w-3 text-[hsl(var(--mdt-faint))] pointer-events-none" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") onChange(""); }}
        placeholder={placeholder}
        aria-label={placeholder.replace(/[.…]+$/, "")}
        className="h-6 w-full rounded-md bg-muted/60 pl-6 pr-6 text-xs outline-none placeholder:text-[hsl(var(--mdt-faint))] focus:bg-transparent focus:ring-1 focus:ring-border"
        data-testid={testId}
      />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="absolute right-1.5 text-[hsl(var(--mdt-faint))] hover:text-foreground">
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

/**
 * Search as a 24px icon that widens into the box when pressed. Esc, or leaving
 * it empty, folds it away again. Open is the page's to hold, so "/" can open it
 * and a phone can give it the whole row.
 */
export function ToolbarSearchToggle({ value, onChange, open, onOpenChange, placeholder = "Search...", className, testId = "page-search" }: {
  value: string;
  onChange: (v: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placeholder?: string;
  /** The open width. */
  className?: string;
  testId?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Starts at the icon's width, then widens, so opening is a movement and not a jump.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!open) { setWide(false); return; }
    const frame = requestAnimationFrame(() => setWide(true));
    box.current?.querySelector("input")?.focus();
    return () => cancelAnimationFrame(frame);
  }, [open]);
  if (!open) {
    return (
      <ToolbarIconButton
        icon={Search}
        label={placeholder.replace(/[.…]+$/, "")}
        active={!!value}
        aria-expanded={false}
        onClick={() => onOpenChange(true)}
        data-testid={`button-${testId}`}
      />
    );
  }
  return (
    <div
      ref={box}
      className={cn("overflow-hidden flex-shrink-0 transition-[width] duration-200 ease-out motion-reduce:transition-none", wide ? cn("w-[180px]", className) : "w-6")}
      onKeyDown={(e) => { if (e.key === "Escape") { onChange(""); onOpenChange(false); } }}
      onBlur={(e) => { if (!value.trim() && !e.currentTarget.contains(e.relatedTarget)) { onChange(""); onOpenChange(false); } }}
    >
      <ToolbarSearchInput value={value} onChange={onChange} placeholder={placeholder} className="md:w-full" testId={testId} />
    </div>
  );
}

/** A 24×24 icon button with a tooltip and an "on" dot. */
export const ToolbarIconButton = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  /** Shows the 5px purple dot. */
  active?: boolean;
  /** A count instead of the dot (filters). */
  count?: number;
}>(({ icon: Icon, label, active, count, className, ...rest }, ref) => {
  const button = (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      className={cn(
        "relative h-6 w-6 flex-shrink-0 inline-flex items-center justify-center rounded-md transition-colors",
        active || count ? "text-foreground" : "text-muted-foreground",
        "hover:text-foreground hover:bg-[hsl(var(--mdt-hover))] data-[state=open]:bg-[hsl(var(--mdt-hover))] data-[state=open]:text-foreground",
        className,
      )}
      {...rest}
    >
      <Icon className="h-3.5 w-3.5" />
      {count ? (
        <span className="absolute -top-0.5 -right-0.5 min-w-[13px] h-[13px] px-[3px] rounded-full bg-primary text-white text-[9px] leading-[13px] font-semibold text-center tabular-nums" data-testid="toolbar-count">
          {count}
        </span>
      ) : active ? (
        <span className="absolute top-0.5 right-0.5 h-[5px] w-[5px] rounded-full bg-primary" data-testid="toolbar-dot" />
      ) : null}
    </button>
  );
  return <TooltipIfDesktop label={label}>{button}</TooltipIfDesktop>;
});
ToolbarIconButton.displayName = "ToolbarIconButton";

function TooltipIfDesktop({ label, children }: { label: string; children: React.ReactElement }) {
  // Tooltips + Radix popover triggers: the trigger props must reach the button,
  // so the tooltip wraps whatever the popover gives it via asChild.
  return (
    <Tooltip delayDuration={400}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">{label}</TooltipContent>
    </Tooltip>
  );
}

/** Plain view tabs for pages without a table (same look as MoradaViewTabs). */
export function PageTabs<Id extends string>({ tabs, active, onChange, className }: {
  tabs: { id: Id; label: string; count?: number }[];
  active: Id;
  onChange: (id: Id) => void;
  className?: string;
}) {
  const fade = useScrollFade<HTMLDivElement>(20);
  return (
    // Scrolls sideways when it can't fit (a 390px phone), so no label is ever
    // clipped (estimates round 5 §21) — full labels, no scrollbar drawn. Round
    // 6 §14: the edge with more to scroll to fades, so "Archived" past the edge
    // reads as more, not cut off; the picked tab scrolls into view.
    <div ref={fade.ref} style={fade.style} className={cn("flex min-w-0 items-stretch gap-4 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)} role="tablist" data-testid="page-tabs">
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
              onChange(t.id);
            }}
            className={cn(
              "relative flex shrink-0 items-center gap-1 text-[13px] whitespace-nowrap bg-transparent transition-colors",
              on ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
            )}
            data-testid={`tab-${t.id}`}
          >
            {t.label}
            {t.count != null && <span className="text-xs tabular-nums text-[hsl(var(--mdt-faint))]">{t.count}</span>}
            {on && <span className="absolute left-0 right-0 bottom-0 h-0.5 rounded-full bg-primary" />}
          </button>
        );
      })}
      {/* r8b: room past the last tab, so scrolled to the end it sits clear of the fade. */}
      <span aria-hidden className="w-2 shrink-0" />
    </div>
  );
}

/** Purple 24px primary button ("+ New proposal"). */
export const ToolbarPrimaryButton = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon }>(
  ({ icon: Icon, children, className, ...rest }, ref) => {
    return (
      <button
        ref={ref}
        type="button"
        {...rest}
        className={cn(
          "inline-flex items-center gap-1 h-6 px-2 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 whitespace-nowrap flex-shrink-0",
          className,
        )}
      >
        {Icon && <Icon className="h-3.5 w-3.5" />}
        {children}
      </button>
    );
  },
);
ToolbarPrimaryButton.displayName = "ToolbarPrimaryButton";
