/**
 * Shared pieces for the Business dashboard widgets built to the "Morada UI
 * Review" Figma (Variations Pending, Timesheets Summary, Alerts & Reminders):
 *
 * - per-user, per-dashboard settings (user view preferences), saved live
 * - the anchored Edit popover (desktop) / bottom sheet (phone)
 * - Compact / Normal / Wide from the widget's own width
 * - filter pills, segmented controls, quiet rows, skeletons, empty state
 *
 * Folded state stays in the widget's config (BusinessOverview draws the
 * folded row), like every other Business widget.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, X } from "lucide-react";
import type { Widget } from "@/types/widgets";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

// ── Size ─────────────────────────────────────────────────────────────────────

export type SizeMode = "compact" | "normal" | "wide";
/** Under this the widget is Compact (about a third of the dashboard). */
export const COMPACT_BELOW = 520;
/** At or over this it's Wide (the full width). */
export const WIDE_FROM = 900;

export function useWidgetWidth(): [React.RefObject<HTMLDivElement>, number, SizeMode] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const mode: SizeMode = width === 0 ? "normal" : width < COMPACT_BELOW ? "compact" : width >= WIDE_FROM ? "wide" : "normal";
  return [ref, width, mode];
}

// ── Settings: per user, per dashboard ───────────────────────────────────────

const prefKey = (widget: Widget, viewId?: string) => `business_widget:${viewId || "default"}:${widget.id}`;

/**
 * This user's settings for this widget on this dashboard. `read` turns
 * whatever is saved (or nothing) into a full settings object.
 */
export function useWidgetPrefs<T>(widget: Widget, viewId: string | undefined, read: (raw: unknown) => T) {
  const qc = useQueryClient();
  const key = prefKey(widget, viewId);
  const queryKey = ["/api/user-view-preferences", key] as const;
  const q = useQuery<{ preferences?: unknown } | null>({ queryKey, staleTime: Infinity });
  const prefs = read(q.data?.preferences);
  const save = (next: T) => {
    // Show it straight away; the save follows.
    qc.setQueryData(queryKey, { ...(q.data || {}), preferences: next });
    void apiRequest("/api/user-view-preferences", "POST", { viewKey: key, preferences: next }).catch(() => {
      void qc.invalidateQueries({ queryKey });
    });
  };
  return { prefs, save, loaded: !q.isLoading };
}

const SAVE_AFTER_MS = 400;

/** Edit applies as you go: changes show at once and save after a short pause. */
export function useLiveDraft<T>(initial: T, persist: (next: T) => void) {
  const [draft, setDraft] = useState(initial);
  const timer = useRef<number | null>(null);
  const pending = useRef<T | null>(null);
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const flush = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    if (pending.current != null) persistRef.current(pending.current);
    pending.current = null;
  };
  const change = (next: T) => {
    setDraft(next);
    pending.current = next;
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_AFTER_MS);
  };
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return { draft, change, flush };
}

export function saveFolded(widget: Widget, onUpdate: (w: Widget) => void, folded: boolean) {
  onUpdate({ ...widget, config: { ...(widget.config || {}), folded } });
}

// ── Edit surface ────────────────────────────────────────────────────────────

/** Popover under the ⋮ menu on desktop (no backdrop), bottom sheet on phone. */
export function EditSurface({
  open,
  onClose,
  phone,
  title,
  children,
  testId,
}: {
  open: boolean;
  onClose: () => void;
  phone: boolean;
  title: string;
  children: ReactNode;
  testId: string;
}) {
  if (phone) {
    return (
      <Drawer open={open} onOpenChange={(o) => !o && onClose()}>
        <DrawerContent className="max-h-[88vh]" data-testid={`${testId}-sheet`}>
          <DrawerTitle className="sr-only">{title}</DrawerTitle>
          <DrawerDescription className="sr-only">Changes apply straight away</DrawerDescription>
          <div className="overflow-y-auto px-5 pb-5 pt-2">
            <div className="flex items-center justify-between pb-1">
              <div className="text-[15px] font-semibold text-bp-card-foreground">{title}</div>
              <button type="button" onClick={onClose} className="text-[14px] font-medium text-primary" data-testid={`${testId}-done`}>
                Done
              </button>
            </div>
            {open && children}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    <Popover open={open} onOpenChange={(o) => !o && onClose()}>
      <PopoverAnchor asChild>
        <span className="pointer-events-none absolute right-3 top-0 h-px w-px" aria-hidden />
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={4}
        collisionPadding={12}
        className="max-h-[min(600px,var(--radix-popover-content-available-height))] w-[340px] overflow-y-auto p-0"
        onFocusOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        data-testid={`${testId}-popover`}
      >
        <div className="px-4 pb-3 pt-3">
          <div className="flex items-center justify-between">
            <div className="text-[13px] font-semibold text-bp-card-foreground">{title}</div>
            <span className="flex items-center gap-2 text-[11px] text-bp-muted">
              Applies as you go
              <button
                type="button"
                onClick={onClose}
                className="rounded p-0.5 hover:bg-bp-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Close"
                data-testid={`${testId}-close`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          </div>
          {children}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function EditHeading({ children }: { children: ReactNode }) {
  return <div className="pb-0.5 pt-3 text-[10.5px] font-medium uppercase tracking-[0.06em] text-bp-muted">{children}</div>;
}

export function EditRow({ label, hint, children, testId }: { label: string; hint?: string; children: ReactNode; testId?: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5" data-testid={testId}>
      <div className="min-w-0">
        <div className="text-[13px] text-bp-card-foreground">{label}</div>
        {hint && <div className="text-[11px] text-bp-muted">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

export function EditSwitch({ checked, onChange, disabled, testId }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; testId?: string }) {
  return <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} data-testid={testId} />;
}

export function ResetLink({ onClick, testId }: { onClick: () => void; testId?: string }) {
  return (
    <div className="pt-3">
      <button
        type="button"
        onClick={onClick}
        className="text-[12px] text-bp-muted hover:text-bp-card-foreground hover:underline focus:outline-none focus-visible:underline"
        data-testid={testId}
      >
        Reset to default
      </button>
    </div>
  );
}

/** "Oldest | Highest value" */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  testId,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  testId: string;
}) {
  return (
    <div className="inline-flex shrink-0 rounded-md border border-bp-border p-0.5" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-6 min-w-7 rounded px-2 text-[12px] tabular-nums outline-none transition-colors",
              "focus-visible:ring-2 focus-visible:ring-ring",
              on ? "bg-bp-subtle font-medium text-bp-card-foreground" : "text-bp-muted hover:text-bp-card-foreground",
            )}
            data-testid={`${testId}-${o.value}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ── Header bits ─────────────────────────────────────────────────────────────

/** "All 5 · Pricing 2 · Sent 3" — rounded pills, the chosen one tinted. */
export function FilterPills<T extends string>({
  value,
  options,
  onChange,
  testId,
}: {
  value: T;
  options: { value: T; label: string; count?: number | null }[];
  onChange: (v: T) => void;
  testId: string;
}) {
  return (
    <div className="flex items-center gap-1" role="tablist">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-6 rounded-full px-2.5 text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              on ? "bg-primary/10 font-medium text-primary" : "text-bp-muted hover:bg-bp-subtle hover:text-bp-card-foreground",
            )}
            data-testid={`${testId}-${o.value}`}
          >
            {o.label}
            {o.count != null && <span className="ml-1 tabular-nums">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ── States ──────────────────────────────────────────────────────────────────

export function EmptyState({ title, body, testId }: { title: string; body: string; testId: string }) {
  return (
    <div className="flex flex-col items-center px-6 py-8 text-center" data-testid={testId}>
      <span className="mb-3 flex h-8 w-8 items-center justify-center rounded-full bg-sage-light">
        <CheckCircle2 className="h-4 w-4 text-status-success" />
      </span>
      <div className="text-[13px] font-medium text-bp-card-foreground">{title}</div>
      <div className="mt-1 max-w-[320px] text-[12px] text-bp-muted">{body}</div>
    </div>
  );
}

/** Grey rows while loading — never a 0 or an empty state first. */
export function RowSkeletons({ rows = 5, testId }: { rows?: number; testId: string }) {
  return (
    <div className="divide-y divide-bp-border" data-testid={testId}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex h-[34px] items-center gap-3">
          <Skeleton className="h-2.5 w-2.5 rounded-full" />
          <Skeleton className="h-2.5 flex-[3]" />
          <Skeleton className="h-2.5 flex-[2]" />
          <Skeleton className="ml-auto h-2.5 w-12" />
        </div>
      ))}
    </div>
  );
}

// ── Menu ────────────────────────────────────────────────────────────────────

/** The ⋮ items every one of these widgets has (Edit…, Fold). */
export function StandardMenuItems({ onOpenEdit, onFold, extra }: { onOpenEdit: () => void; onFold: () => void; extra?: ReactNode }) {
  return (
    <>
      <DropdownMenuItem onClick={onOpenEdit} data-testid="widget-menu-edit">
        Edit…
      </DropdownMenuItem>
      {extra}
      <DropdownMenuItem onClick={onFold} data-testid="widget-menu-fold">
        <ChevronDown className="mr-2 h-3.5 w-3.5" />
        Fold to one line
      </DropdownMenuItem>
    </>
  );
}

// ── Formatting ──────────────────────────────────────────────────────────────

/** "$950", "$34.2k", "$1.25M" from dollars. */
export function dollarsK(d: number): string {
  const sign = d < 0 ? "−" : "";
  const a = Math.abs(d);
  if (a < 1000) return `${sign}$${Math.round(a).toLocaleString("en-AU")}`;
  if (a < 1_000_000) return `${sign}$${(a / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${sign}$${(a / 1_000_000).toFixed(2).replace(/0$/, "")}M`;
}

/** "$12,600" from dollars. */
export function dollars(d: number): string {
  const sign = d < 0 ? "−" : "";
  return `${sign}$${Math.round(Math.abs(d)).toLocaleString("en-AU")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "8 Dec" from an ISO date or YYYY-MM-DD. */
export function dayMonth(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
