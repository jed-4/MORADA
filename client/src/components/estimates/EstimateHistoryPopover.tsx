/**
 * "Estimate history · last 50 changes" (Figma frame 1c). Opened from the
 * header's ⋮ menu; anchored to it. One row per change — a multi-line drag is
 * one row — newest first, grouped by day. Hovering a row offers "Undo to
 * here": everything after it is undone, newest first.
 */
import type { ReactNode } from "react";
import { History, X, Minus, Plus, ArrowUpDown, DollarSign, Percent, Pencil, Undo2, Check } from "lucide-react";
import { emptyHistoryText, undoShortcutLabel } from "./historyShortcut";
import { formatAuDate } from "@shared/estimateDates";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { ignoreMenuHandoff } from "./menuPanel";
import { cn } from "@/lib/utils";
import type { HistoryIcon, HistoryListEntry } from "@shared/estimateHistory";

const dayFmt = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-AU", { hour: "numeric", minute: "2-digit", hour12: true });

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function dayHeading(d: Date, now = new Date()): string {
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  const label = dayFmt.format(d).replace(",", "").toUpperCase();
  if (dayKey(d) === dayKey(now)) return `TODAY · ${label}`;
  if (dayKey(d) === dayKey(y)) return `YESTERDAY · ${label}`;
  return label;
}

/** "10:42 AM" today, "Fri 11 Dec 2026 · 3:12 PM" before. */
export function historyTime(d: Date, now = new Date()): string {
  const t = timeFmt.format(d).toUpperCase().replace(/\s/g, " ");
  return dayKey(d) === dayKey(now) ? t : `${dayFmt.format(d).replace(",", "")} · ${t}`;
}

function Glyph({ icon }: { icon: HistoryIcon }) {
  const cls = "h-3.5 w-3.5";
  const inner: Record<HistoryIcon, ReactNode> = {
    minus: <Minus className={cls} />,
    plus: <Plus className={cls} />,
    move: <ArrowUpDown className={cls} />,
    dollar: <DollarSign className={cls} />,
    percent: <Percent className={cls} />,
    allowance: <span className="text-[10px] font-semibold leading-none">PC</span>,
    edit: <Pencil className={cls} />,
  };
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F1EEE9] text-[#6B6561] dark:bg-white/10 dark:text-white/70">
      {inner[icon]}
    </span>
  );
}

export function EstimateHistoryPopover({
  open,
  onOpenChange,
  anchor,
  entries,
  loading,
  locked,
  onUndoTo,
  milestones = [],
  estimateCreatedAt,
  recordedFrom,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The ⋮ button the popover hangs from. */
  anchor: ReactNode;
  entries: HistoryListEntry[] | undefined;
  loading: boolean;
  locked?: boolean;
  onUndoTo: (batchId: string) => void;
  /**
   * Approvals and the contract (round 3 §3): who and when, pinned above the
   * edits. They aren't undo steps — undo never reverses an approval.
   */
  milestones?: { label: string; at: string | Date; by?: string | null; testId?: string }[];
  /** For the empty text: an estimate older than history recording says so. */
  estimateCreatedAt?: string | Date | null;
  recordedFrom?: string | null;
}) {
  const rows = entries ?? [];
  // Undo to here needs something after it that's still in effect.
  const newestActive = rows.findIndex((e) => !e.undone);
  let lastDay = "";

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>{anchor}</PopoverAnchor>
      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-[400px] p-0 overflow-hidden rounded-xl"
        data-testid="estimate-history-popover"
        onFocusOutside={ignoreMenuHandoff}
        onInteractOutside={ignoreMenuHandoff}
      >
        <div className="flex items-center gap-2 border-b border-[#EFECE7] px-4 py-3 dark:border-white/10">
          <History className="h-4 w-4 text-[#6B6561]" />
          <h3 className="flex-1 text-[14px] font-semibold text-foreground">Estimate history · last 50 changes</h3>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded p-0.5 text-[#898680] hover:bg-muted hover:text-foreground"
            aria-label="Close history"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto px-2 py-2">
          {loading && !rows.length && <p className="px-2 py-6 text-center text-[13px] text-muted-foreground">Loading…</p>}
          {milestones.map((m) => (
            <div key={`${m.label}-${String(m.at)}`} className="flex items-center gap-3 rounded-lg px-2 py-2" data-testid={m.testId ?? "history-milestone"}>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#E3EFE8] text-[#3B8160] dark:bg-[#3B8160]/20 dark:text-[#83C9A2]">
                <Check className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] text-foreground">{m.label}</p>
                <p className="truncate text-[12px] text-[#898680]">{[m.by, historyTime(new Date(m.at))].filter(Boolean).join(" · ")}</p>
              </div>
            </div>
          ))}
          {/* Round 5 §19: the milestones (approved, contracted) are events too —
              "No changes yet" only when there are none at all. */}
          {!loading && !rows.length && !milestones.length && (
            <p className="px-2 py-6 text-center text-[13px] text-muted-foreground" data-testid="history-empty">
              {emptyHistoryText(estimateCreatedAt, recordedFrom, formatAuDate)}
            </p>
          )}
          {rows.map((e, i) => {
            const at = new Date(e.createdAt);
            const day = dayKey(at);
            const heading = day !== lastDay ? dayHeading(at) : null;
            lastDay = day;
            const canUndoTo = !locked && !e.undone && newestActive !== -1 && i > newestActive;
            return (
              <div key={e.batchId}>
                {heading && (
                  <p className="px-2 pb-1 pt-2 text-[11px] font-medium tracking-wide text-[#898680]">{heading}</p>
                )}
                <div
                  className={cn(
                    "group flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-[#F9F6F1] dark:hover:bg-white/5",
                    e.undone && "opacity-45",
                  )}
                  data-testid="history-entry"
                >
                  <Glyph icon={e.icon} />
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-[13.5px] text-foreground", e.undone && "line-through")} title={e.label}>
                      {e.label}
                    </p>
                    <p className="truncate text-[12px] text-[#898680]">
                      {[e.actorName, historyTime(at)].filter(Boolean).join(" · ")}
                      {e.undone ? " · undone" : ""}
                    </p>
                  </div>
                  {canUndoTo && (
                    <button
                      type="button"
                      onClick={() => onUndoTo(e.batchId)}
                      className="hidden shrink-0 items-center gap-1 rounded-md border border-[#E5E2DC] bg-white px-2 py-1 text-[12px] font-medium text-foreground shadow-sm hover:bg-[#F9F6F1] group-hover:flex dark:border-white/15 dark:bg-transparent"
                      data-testid="history-undo-to"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      Undo to here
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="border-t border-[#EFECE7] bg-[#FCFBF9] px-4 py-2.5 text-[12px] text-[#898680] dark:border-white/10 dark:bg-white/5">
          {undoShortcutLabel()} undoes the last change · kept for 50 changes
        </div>
      </PopoverContent>
    </Popover>
  );
}
