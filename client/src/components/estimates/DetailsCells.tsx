/**
 * Cells for the Details sweep table (Details + Labour tune-up §4, §5, §7a).
 *
 *  - NoteCell: the full note, wrapped (no ellipsis, no max height). Click to
 *    edit in place with the shared rich-text editor; the row grows as you type.
 *  - DateCell: our own date picker, shown in the company's date format.
 *  - TickCell: a plain tick box. Done's shows "Done by JS · 12 Dec 2026".
 *  - NumberCell / PersonCell for the custom property types.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DescriptionEditor } from "@/components/estimates/DescriptionEditor";
import { cleanDescriptionHtml, toEditorHtml } from "@/lib/descriptionHtml";
import { formatAuDate } from "@shared/estimateDates";
import { initialsOf } from "@shared/enoteDone";
import { cn } from "@/lib/utils";
import { formatPropertyDate, fromIsoDate, toIsoDate } from "./detailsProperties";

/** The company's date format (System configuration), AU by default. */
export function useCompanyDateFormat(): string {
  const { data } = useQuery<{ dateFormat?: string } | null>({
    queryKey: ["/api/system-configuration"],
    staleTime: 5 * 60_000,
  });
  return data?.dateFormat ?? "DD/MM/YYYY";
}

export interface TeamMember { id: string; displayName: string }

export const TEAM_KEY = "/api/users/assignable";
export const TEAM_STALE_MS = 5 * 60_000;

/**
 * The people a Person cell can name. Never a loading gate: cells draw
 * without it and fill in names when it lands (r1b §4). prefetchDetails
 * warms it with the Details rows.
 */
export function useTeamMembers(): TeamMember[] {
  const { data = [] } = useQuery<TeamMember[]>({ queryKey: [TEAM_KEY], staleTime: TEAM_STALE_MS });
  return data;
}

/**
 * What a note cell saves. Notes with no formatting stay plain text (line
 * breaks kept), so templates, exports and the paste importer keep reading
 * them as before; bold / italic / bullets are kept as the small tag set.
 */
export function storedNote(html: string): string {
  const clean = cleanDescriptionHtml(html);
  if (!clean) return "";
  if (/<(strong|b|em|i|ul|li)\b/i.test(clean)) return clean;
  const text = clean
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p>/gi, "\n\n")
    .replace(/<\/?p>/gi, "");
  const el = document.createElement("textarea");
  el.innerHTML = text; // decode &amp; etc. (a textarea never runs markup)
  return el.value.trim();
}

/** A note, wrapped in full. Click (or Enter on the cell) to edit it in place. */
export function NoteCell({
  value,
  placeholder,
  onSave,
  testId,
  disabled,
  editing,
  onEditingChange,
  onEnter,
  onTab,
}: {
  value: string | null;
  placeholder: string;
  onSave: (v: string | null) => void;
  testId: string;
  disabled?: boolean;
  /** Controlled by the grid so keyboard Enter can open it. */
  editing: boolean;
  onEditingChange: (on: boolean) => void;
  /** Round 8: Enter saves and moves on (the sheet decides where). */
  onEnter?: () => void;
  onTab?: (back: boolean) => void;
}) {
  const html = useMemo(() => cleanDescriptionHtml(toEditorHtml(value ?? "")), [value]);
  if (editing && !disabled) {
    return (
      <div
        // Round 8: same padding as at rest, so the text doesn't move.
        className="w-full py-1.5"
        // The editor owns its keys and clicks; the grid mustn't steal focus.
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DescriptionEditor
          bare
          autoFocus
          value={value ?? ""}
          testId={testId}
          ariaLabel={placeholder}
          onCommit={(h) => {
            const next = storedNote(h);
            if (next !== (value ?? "")) onSave(next || null);
          }}
          onSubmit={() => (document.activeElement as HTMLElement | null)?.blur()}
          onCancel={() => onEditingChange(false)}
          onEnter={onEnter ? () => { (document.activeElement as HTMLElement | null)?.blur(); onEnter(); } : undefined}
          onTab={onTab ? (back) => { (document.activeElement as HTMLElement | null)?.blur(); onTab(back); } : undefined}
        />
        {/* Blur saves (onCommit) and closes. */}
        <BlurCloser onBlur={() => onEditingChange(false)} />
      </div>
    );
  }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onEditingChange(true)}
      className={cn(
        "w-full text-left py-1.5 text-[13px] leading-snug text-[#2C2825] dark:text-foreground",
        !disabled && "cursor-text",
      )}
      data-testid={`${testId}-view`}
    >
      {html ? (
        <span className="rich-text block break-words [&_p]:m-0 [&_p+p]:mt-1.5" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <span className="text-[#898680]/60">{disabled ? "" : placeholder}</span>
      )}
    </button>
  );
}

/** Calls onBlur when focus leaves the parent element altogether. */
function BlurCloser({ onBlur }: { onBlur: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const cb = useRef(onBlur);
  cb.current = onBlur;
  useEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const out = (e: FocusEvent) => {
      if (!host.contains(e.relatedTarget as Node | null)) cb.current();
    };
    host.addEventListener("focusout", out);
    return () => host.removeEventListener("focusout", out);
  }, []);
  return <span ref={ref} hidden />;
}

/** A date: our picker, shown in the company format. Stores "YYYY-MM-DD". */
export function DateCell({
  value,
  onSave,
  testId,
  disabled,
}: {
  value: string | null;
  onSave: (iso: string | null) => void;
  testId: string;
  disabled?: boolean;
}) {
  const fmt = useCompanyDateFormat();
  const [open, setOpen] = useState(false);
  const shown = formatPropertyDate(value, fmt);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          className="group/date flex w-full items-center gap-1 py-1.5 text-left text-[13px] tabular-nums text-[#2C2825] dark:text-foreground"
          data-testid={testId}
        >
          {shown || <CalendarDays className="h-3.5 w-3.5 text-[#898680]/50 opacity-0 group-hover/erow:opacity-100" />}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-auto p-0"
        align="start"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Calendar
          mode="single"
          weekStartsOn={1}
          selected={fromIsoDate(value)}
          defaultMonth={fromIsoDate(value)}
          onSelect={(d: Date | undefined) => {
            onSave(d ? toIsoDate(d) : null);
            setOpen(false);
          }}
          initialFocus
        />
        {value && (
          <div className="border-t border-[#EFECE7] p-1 dark:border-[#36332F]">
            <button
              type="button"
              className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-xs text-[#6B6561] hover:bg-muted"
              onClick={() => { onSave(null); setOpen(false); }}
              data-testid={`${testId}-clear`}
            >
              <X className="h-3 w-3" /> Clear date
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A tick box. `title` is the hover (Done uses it for who and when). */
export function TickCell({
  checked,
  onChange,
  label,
  title,
  testId,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  title?: string;
  testId: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex h-full items-start justify-center pt-[7px]" title={title}>
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
        aria-label={label}
        className="h-4 w-4 rounded-[4px] border-[#C9C4BD] data-[state=checked]:border-primary data-[state=checked]:bg-primary dark:border-[#5A5651]"
        data-testid={testId}
      />
    </div>
  );
}

/** "Done by JS · 12 Dec 2026" — or "Done" when we don't know who / when. */
export function doneTitle(completedBy: string | null | undefined, completedAt: string | null | undefined, team: TeamMember[]): string {
  if (!completedBy && !completedAt) return "Done";
  const who = team.find((m) => m.id === completedBy)?.displayName;
  const parts = ["Done"];
  if (who) parts.push(`by ${initialsOf(who)}`);
  const when = completedAt ? formatAuDate(completedAt) : "";
  return when ? `${parts.join(" ")} · ${when}` : parts.join(" ");
}

export function NumberCell({
  value,
  onSave,
  testId,
  disabled,
}: {
  value: unknown;
  onSave: (v: number | null) => void;
  testId: string;
  disabled?: boolean;
}) {
  const current = typeof value === "number" && Number.isFinite(value) ? String(value) : "";
  const [draft, setDraft] = useState(current);
  useEffect(() => setDraft(current), [current]);
  const commit = () => {
    const t = draft.trim();
    if (t === current) return;
    if (!t) return onSave(null);
    const n = Number(t.replace(/,/g, ""));
    if (Number.isFinite(n)) onSave(n);
    else setDraft(current);
  };
  return (
    <input
      inputMode="decimal"
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") { setDraft(current); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()); }
      }}
      className="w-full bg-transparent py-1.5 text-right text-[13px] tabular-nums outline-none"
      data-testid={testId}
    />
  );
}

export function PersonCell({
  value,
  onSave,
  team,
  testId,
  disabled,
}: {
  value: unknown;
  onSave: (v: string | null) => void;
  team: TeamMember[];
  testId: string;
  disabled?: boolean;
}) {
  const id = typeof value === "string" ? value : "";
  const who = team.find((m) => m.id === id);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button type="button" className="flex w-full items-center gap-1.5 py-1.5 text-left text-[13px]" data-testid={testId}>
          {who ? (
            <>
              <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-medium text-primary">
                {initialsOf(who.displayName)}
              </span>
              <span className="truncate">{who.displayName}</span>
            </>
          ) : id ? <span className="text-[#898680]">Former member</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-1" align="start" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <div className="max-h-64 overflow-y-auto">
          {team.map((m) => (
            <button
              key={m.id}
              type="button"
              className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted", m.id === id && "bg-muted")}
              onClick={() => { onSave(m.id); setOpen(false); }}
            >
              <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-medium text-primary">
                {initialsOf(m.displayName)}
              </span>
              <span className="truncate">{m.displayName}</span>
            </button>
          ))}
        </div>
        {id && (
          <button type="button" className="mt-1 w-full rounded border-t border-[#EFECE7] px-2 py-1.5 text-left text-xs text-[#6B6561] hover:bg-muted" onClick={() => { onSave(null); setOpen(false); }}>
            Clear
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A pick list (round 7 B3): coloured pills, like Labour's Done / Revise / N/A. */
export function SelectCell({
  value,
  options,
  onSave,
  testId,
  disabled,
}: {
  value: unknown;
  options: { label: string; color: string }[];
  onSave: (v: string | null) => void;
  testId: string;
  disabled?: boolean;
}) {
  const current = typeof value === "string" ? value : "";
  const opt = options.find((o) => o.label === current);
  const [open, setOpen] = useState(false);
  const pill = (label: string, color: string) => (
    <span
      className="inline-flex max-w-full items-center truncate rounded-full px-2 py-[1px] text-[11px] font-medium"
      style={{ backgroundColor: `${color}22`, color }}
    >
      {label}
    </span>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button type="button" className="flex w-full items-center py-1.5 text-left text-[13px]" data-testid={testId}>
          {/* A value saved before an option was renamed or removed stays visible. */}
          {current ? pill(current, opt?.color ?? "#898680") : <span className="text-[#898680]/50">{disabled ? "" : "–"}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-48 p-1" align="start" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {options.length === 0 && <div className="px-2 py-1.5 text-xs text-[#898680]">No options yet</div>}
        {options.map((o) => (
          <button
            key={o.label}
            type="button"
            className={cn("flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-muted", o.label === current && "bg-muted")}
            onClick={() => { onSave(o.label); setOpen(false); }}
          >
            {pill(o.label, o.color)}
          </button>
        ))}
        {current && (
          <button type="button" className="mt-1 w-full rounded border-t border-[#EFECE7] px-2 py-1.5 text-left text-xs text-[#6B6561] hover:bg-muted dark:border-[#36332F]" onClick={() => { onSave(null); setOpen(false); }}>
            Clear
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A link (round 7 B3). Shown as the host; click to open, edit in place. */
export function UrlCell({
  value,
  onSave,
  testId,
  disabled,
}: {
  value: unknown;
  onSave: (v: string | null) => void;
  testId: string;
  disabled?: boolean;
}) {
  const current = typeof value === "string" ? value : "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(current);
  useEffect(() => setDraft(current), [current]);
  const href = /^https?:\/\//i.test(current) ? current : current ? `https://${current}` : "";
  const host = (() => { try { return new URL(href).host.replace(/^www\./, ""); } catch { return current; } })();
  if (editing && !disabled) {
    return (
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { setEditing(false); const t = draft.trim(); if (t !== current) onSave(t || null); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") { setDraft(current); setEditing(false); }
        }}
        placeholder="https://"
        className="w-full bg-transparent py-1.5 text-[13px] outline-none"
        data-testid={testId}
      />
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1 py-1.5 text-[13px]">
      {current ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="truncate text-primary underline-offset-2 hover:underline" title={current}>
          {host}
        </a>
      ) : null}
      {!disabled && (
        <button type="button" onClick={() => setEditing(true)} className="min-w-[12px] flex-1 self-stretch text-left text-[#898680]/50" data-testid={`${testId}-edit`} aria-label="Edit link">
          {current ? "" : "–"}
        </button>
      )}
    </div>
  );
}
