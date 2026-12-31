/** The small pieces the project checklists, their drawer and the template editor share. */
import { forwardRef, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Minus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CHECKLIST_STATUSES, checklistStatusLabel, RESULT_LABEL, type ChecklistStatus, type ItemResult } from "@shared/checklists";
import { cn } from "@/lib/utils";

// ── Colours (Figma "Checklists Revamp"), light and dark ─────────────────────
export const INK = "text-[#2C2825] dark:text-foreground";
export const SOFT = "text-[#6B6561] dark:text-[#BDB7B0]";
export const FAINT = "text-[#8C8680] dark:text-[#A39E98]";
export const PLUM = "text-[#5E4479] dark:text-[#C9B8DC]";
export const DANGER = "text-[#AE3737] dark:text-[#F0A09A]";
export const ROW_LINE = "border-[#EFECE6] dark:border-[hsl(var(--sheet-border))]";
export const BAND = "bg-[#FAF8F5] dark:bg-[hsl(var(--mdt-group))]";
/** A group's own header: richer than BAND, so each group starts clearly. */
export const GROUP_BAND = "border-[#DFDBD2] bg-[#F3EFE8] dark:border-[#4A4640] dark:bg-[#38342F]";
export const ROW_HOVER = "hover:bg-[#FAF8F5] dark:hover:bg-[hsl(var(--mdt-hover))]";
export const ROW_PICKED = "bg-[#F7F4FA] dark:bg-[hsl(var(--mdt-selected))]";
const NEUTRAL = "bg-[#F2EFE9] text-[#6B6561] dark:bg-white/10 dark:text-[#CFC9C2]";
const RED = "bg-[#FDECEC] text-[#AE3737] dark:bg-[#40282A] dark:text-[#F0A09A]";
const GREEN = "bg-[#E8F4EE] text-[#3B8160] dark:bg-[#22372D] dark:text-[#7CC9A0]";
const AMBER = "bg-[#FDF3E7] text-[#B26A1F] dark:bg-[#3D2F1F] dark:text-[#E5B071]";
/** A quiet 24px icon button in a row. */
export const ROW_ICON = "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#8C8680] hover:bg-black/5 hover:text-foreground dark:text-[#A39E98] dark:hover:bg-white/10";
/** Hidden until the row is hovered, focused inside, or its menu is open. Always there on touch. */
export const ON_HOVER = "md:opacity-0 md:group-hover/row:opacity-100 md:group-focus-within/row:opacity-100 data-[state=open]:opacity-100 focus-visible:opacity-100 transition-opacity";
export const MENU_ITEM = "text-xs";

// ── The circle ──────────────────────────────────────────────────────────────
export function ItemTick({ status, onToggle, label, size = "md", phone, testId }: {
  status?: string | null;
  /** Absent in the template editor, where there's nothing to tick yet. */
  onToggle?: () => void;
  label: string;
  size?: "sm" | "md" | "lg";
  phone?: boolean;
  testId?: string;
}) {
  const done = status === "completed";
  const na = status === "na";
  const px = size === "lg" ? "h-[22px] w-[22px]" : size === "sm" ? (phone ? "h-[18px] w-[18px]" : "h-[15px] w-[15px]") : phone ? "h-[23px] w-[23px]" : "h-[18px] w-[18px]";
  const look = cn(
    "relative inline-flex shrink-0 items-center justify-center rounded-full transition-colors",
    px,
    phone ? "border-[1.75px]" : "border-[1.5px]",
    done ? "border-[#3B8160] bg-[#3B8160] text-white"
      : na ? "border-[#A39E98] bg-[#A39E98] text-white dark:border-[#6B6561] dark:bg-[#6B6561]"
      : phone ? "border-[#C0B9AE] dark:border-[#6B655E]" : "border-[#C8C2B8] dark:border-[#6B655E]",
  );
  const mark = done ? <Check className="h-[68%] w-[68%]" strokeWidth={3} /> : na ? <Minus className="h-[60%] w-[60%]" strokeWidth={3} /> : null;
  if (!onToggle) return <span className={look} aria-hidden data-testid={testId}>{mark}</span>;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={na ? "mixed" : done}
      aria-label={label}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      // The touch area is about 40px, bigger than the circle.
      className={cn(look, "after:absolute after:content-['']", phone ? "after:-inset-[9px]" : "after:-inset-1", !done && !na && "hover:border-[#76628A] dark:hover:border-[#76628A]")}
      data-testid={testId}
    >
      {mark}
    </button>
  );
}

export function SlimBar({ done, total, className }: { done: number; total: number; className?: string }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <span className={cn("block h-[5px] shrink-0 overflow-hidden rounded-full bg-[#EAE6DF] dark:bg-white/15", className)} aria-hidden>
      <span className={cn("block h-full rounded-full transition-[width] duration-300", total > 0 && done >= total ? "bg-[#3B8160]" : "bg-[#76628A]")} style={{ width: `${pct}%` }} />
    </span>
  );
}

/**
 * Bar and count at one fixed width, so they stack into a column down the page.
 * Group headers and checklist rows both use it.
 */
export function Progress({ done, total, phone, testId }: { done: number; total: number; phone?: boolean; testId?: string }) {
  return (
    <span className="flex shrink-0 items-center gap-2" data-testid="progress">
      <SlimBar done={done} total={total} className="w-16" />
      <span className={cn("text-right text-[11.5px] tabular-nums", phone ? "min-w-[36px]" : "min-w-[46px]", SOFT)} data-testid={testId}>{done}/{total}</span>
    </span>
  );
}

// ── Pills ───────────────────────────────────────────────────────────────────
const STATUS_LOOK: Record<ChecklistStatus, string> = { active: NEUTRAL, in_progress: AMBER, completed: GREEN };
const pillShape = "inline-flex h-5 items-center justify-center gap-0.5 whitespace-nowrap text-[11px] font-medium";

/** Opens a list; nothing changes until one is picked. */
function PickPill<V extends string>({ value, options, look, shape, onPick, label, testId, chevron }: {
  value: V;
  options: { id: V; label: string }[];
  look: string;
  shape: string;
  onPick: (v: V) => void;
  label: string;
  testId: string;
  chevron?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} onClick={(e) => e.stopPropagation()} className={cn(pillShape, shape, look, "relative hover:brightness-[0.97] dark:hover:brightness-110 max-md:after:absolute max-md:after:-inset-2 max-md:after:content-['']")} data-testid={testId}>
          {options.find((o) => o.id === value)?.label}
          {chevron && <ChevronDown className="hidden h-3 w-3 opacity-70 md:block" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" className="w-36 p-1" onClick={(e) => e.stopPropagation()}>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            className="flex h-8 w-full items-center justify-between rounded px-2 text-left text-xs hover:bg-[hsl(var(--mdt-hover))] md:h-7"
            onClick={() => { setOpen(false); if (o.id !== value) onPick(o.id); }}
            data-testid={`${testId}-${o.id}`}
          >
            {o.label}
            {o.id === value && <Check className="h-3.5 w-3.5 text-primary" />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function StatusPill({ status, onPick, testId }: { status: string; onPick: (s: ChecklistStatus) => void; testId: string }) {
  const value = (CHECKLIST_STATUSES.some((s) => s.id === status) ? status : "active") as ChecklistStatus;
  return (
    <PickPill value={value} options={CHECKLIST_STATUSES} look={STATUS_LOOK[value]} shape="rounded-full px-2" onPick={onPick}
      label={`Status: ${checklistStatusLabel(value)}`} testId={testId} chevron />
  );
}

export type Priority = "low" | "medium" | "high" | "urgent";
export const PRIORITIES: { id: Priority; label: string }[] = [
  { id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }, { id: "urgent", label: "Urgent" },
];

export function PriorityPill({ priority, onPick, testId }: { priority: string | null | undefined; onPick: (p: Priority) => void; testId: string }) {
  const value = (PRIORITIES.some((p) => p.id === priority) ? priority : "low") as Priority;
  return (
    <PickPill value={value} options={PRIORITIES} look={value === "high" || value === "urgent" ? RED : NEUTRAL} shape="rounded-[5px] px-1.5" onPick={onPick}
      label={`Priority: ${value}`} testId={testId} />
  );
}

export function ResultPill({ result, className }: { result: ItemResult; className?: string }) {
  return (
    <span className={cn(pillShape, "h-[18px] rounded-full px-1.5", result === "pass" ? GREEN : result === "fail" ? RED : NEUTRAL, className)} data-testid={`result-${result}`}>
      {RESULT_LABEL[result]}
    </span>
  );
}

export function SignedPill({ className }: { className?: string }) {
  return <span className={cn(pillShape, "h-[18px] rounded-full px-1.5", GREEN, className)} data-testid="pill-signed"><Check className="h-2.5 w-2.5" strokeWidth={3} />Signed</span>;
}

export const initialsOf = (name: string | null | undefined) =>
  (name ?? "").split(/\s+/).filter(Boolean).map((n) => n[0]).join("").slice(0, 2).toUpperCase();

export function Initials({ name, className }: { name: string; className?: string }) {
  return (
    <span title={name} className={cn("inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[9.5px] font-semibold", NEUTRAL, className)} data-testid="initials">
      {initialsOf(name)}
    </span>
  );
}

// ── People ──────────────────────────────────────────────────────────────────
export interface Person { id: string; displayName: string }

export function PersonList({ people, value, onPick }: { people: Person[]; value: string | null | undefined; onPick: (p: Person | null) => void }) {
  return (
    <div className="max-h-64 overflow-y-auto">
      {value && (
        <button type="button" className="flex h-8 w-full items-center rounded px-2 text-left text-xs text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]" onClick={() => onPick(null)} data-testid="assign-nobody">
          Unassign
        </button>
      )}
      {people.map((p) => (
        <button key={p.id} type="button" className="flex h-8 w-full items-center gap-2 rounded px-2 text-left text-xs hover:bg-[hsl(var(--mdt-hover))]" onClick={() => onPick(p)} data-testid={`assign-${p.id}`}>
          <Initials name={p.displayName} className="h-5 w-5 text-[9px]" />
          <span className="min-w-0 flex-1 truncate">{p.displayName}</span>
          {p.id === value && <Check className="h-3.5 w-3.5 text-primary" />}
        </button>
      ))}
    </div>
  );
}

// ── View pills ──────────────────────────────────────────────────────────────
export function ViewPills<Id extends string>({ views, active, onChange }: {
  views: { id: Id; label: string; count?: number }[];
  active: Id;
  onChange: (id: Id) => void;
}) {
  return (
    <div role="tablist" className="flex items-center gap-0.5 self-center overflow-x-auto rounded-lg bg-[#F2EFE9] p-0.5 [scrollbar-width:none] dark:bg-white/10 [&::-webkit-scrollbar]:hidden max-md:mr-2" data-testid="checklist-views">
      {views.map((v) => {
        const on = v.id === active;
        return (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(v.id)}
            className={cn("flex h-5 shrink-0 items-center whitespace-nowrap rounded-md px-2 text-[11.5px] max-md:h-6 max-md:flex-1 max-md:justify-center",
              on ? "bg-white font-medium text-foreground shadow-sm dark:bg-[#4A4540]" : cn(SOFT, "hover:text-foreground"))}
            data-testid={`view-${v.id}`}
          >
            {v.label}{v.count != null && <span className="tabular-nums">&nbsp;· {v.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ── Typing in place ─────────────────────────────────────────────────────────
interface InlineInputProps {
  initial: string;
  placeholder?: string;
  className?: string;
  /** Saves what was typed. `why` says what to do next. */
  onSave: (text: string, why: "enter" | "blur") => void;
  onCancel: () => void;
  /** Backspace with nothing left. */
  onEmptyBackspace?: () => void;
  /** Tab (1) or Shift+Tab (-1). False when it can't move, so Tab does its usual job. */
  onIndent?: (by: 1 | -1, text: string) => boolean;
  testId?: string;
}

/** A title being typed. Grows with its words, and finishes exactly once. */
export function InlineInput({ initial, placeholder, className, onSave, onCancel, onEmptyBackspace, onIndent, testId }: InlineInputProps) {
  const [text, setText] = useState(initial);
  const box = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const finish = (run: () => void) => { if (!finished.current) { finished.current = true; run(); } };
  // Before anything paints: the next keystroke may already be on its way.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.focus({ preventScroll: false });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  return (
    <textarea
      ref={box}
      rows={1}
      value={text}
      placeholder={placeholder}
      aria-label={placeholder ?? "Title"}
      enterKeyHint="next"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      // One line of words: a pasted line break becomes a space.
      onChange={(e) => setText(e.target.value.replace(/\s*\n\s*/g, " "))}
      onBlur={() => finish(() => (text.trim() ? onSave(text.trim(), "blur") : onCancel()))}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          finish(() => (text.trim() ? onSave(text.trim(), "enter") : onCancel()));
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(onCancel);
        } else if (e.key === "Backspace" && text === "" && onEmptyBackspace) {
          e.preventDefault();
          finish(onEmptyBackspace);
        } else if (e.key === "Tab" && onIndent) {
          if (onIndent(e.shiftKey ? -1 : 1, text.trim())) { finished.current = true; e.preventDefault(); }
        }
      }}
      className={cn("block w-full resize-none overflow-hidden bg-transparent p-0 outline-none placeholder:text-[#8C8680] dark:placeholder:text-[#A39E98]", className)}
      data-testid={testId}
    />
  );
}

/** A title you click to rename. */
export const EditableTitle = forwardRef<HTMLButtonElement, {
  value: string;
  onRename: (text: string) => void;
  className?: string;
  /** Lets a menu open it for editing. */
  editing?: boolean;
  onEditingChange?: (on: boolean) => void;
  testId?: string;
}>(({ value, onRename, className, editing, onEditingChange, testId }, ref) => {
  const [own, setOwn] = useState(false);
  const on = editing ?? own;
  const set = onEditingChange ?? setOwn;
  if (on) {
    return (
      <InlineInput
        initial={value}
        className={className}
        onSave={(t) => { set(false); if (t !== value) onRename(t); }}
        onCancel={() => set(false)}
        testId={testId && `${testId}-input`}
      />
    );
  }
  return (
    <button ref={ref} type="button" className={cn("min-w-0 cursor-text text-left", className)} onClick={(e) => { e.stopPropagation(); set(true); }} title={value} data-testid={testId}>
      {value}
    </button>
  );
});
EditableTitle.displayName = "EditableTitle";

/**
 * For menu choices that open something to type in or pick from. An open menu
 * holds the focus, so those would lose it and close; they run once it's gone.
 */
export function useAfterMenu() {
  const next = useRef<(() => void) | null>(null);
  return {
    after: (run: () => void) => () => { next.current = run; },
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault();
      const run = next.current;
      next.current = null;
      run?.();
    },
  };
}
