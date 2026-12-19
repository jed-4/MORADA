import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { CHROME_BG, FAINT_TEXT, SLIM_SCROLL, SaveStatePill, TypePill, type SaveState } from "./ScopeUI";
import { ScopeDescriptionEditor } from "./ScopeDescriptionEditor";
import type { RowItem } from "./ScopeItemRow";

export interface DrawerPatch {
  title?: string;
  description?: string;
  itemType?: string;
}

/** "● Open" / "● Done": press it to change. */
export function DrawerStatus({ done, onToggle }: { done: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded px-1.5 text-[11.5px] text-muted-foreground hover:bg-[hsl(var(--mdt-hover))] hover:text-foreground"
      onClick={onToggle}
      aria-pressed={done}
      title={done ? "Mark as not done" : "Mark as done"}
      data-testid="detail-status"
    >
      <span className={cn("h-[7px] w-[7px] rounded-full", done ? "bg-[#3B8160] dark:bg-[#7CC9A0]" : "border-[1.5px] border-[#B9B4AC]")} aria-hidden />
      {done ? "Done" : "Open"}
    </button>
  );
}

/**
 * An item's details, floating over the right edge of the page: nothing under
 * it moves or resizes. On a phone it fills the screen. Opening, moving between
 * items and closing save nothing; edits save themselves.
 */
export function ScopeItemDrawer({
  item, meta, typeLabel, typeOptions, saveState, onRetry, onSave, onClose, onPrev, onNext, status, children, phone, testId = "scope-item-detail-panel",
}: {
  item: RowItem;
  /** "Stage 4 · Demolition · Updated 16 Dec 2026" */
  meta: string;
  typeLabel: string;
  typeOptions: { value: string; label: string }[];
  saveState: SaveState;
  onRetry: () => void;
  onSave: (patch: DrawerPatch) => void;
  onClose: () => void;
  /** The item above / below on the page. None at either end. */
  onPrev?: () => void;
  onNext?: () => void;
  /** Open / Done, after the type (projects only). */
  status?: React.ReactNode;
  children?: React.ReactNode;
  phone: boolean;
  testId?: string;
}) {
  const [entered, setEntered] = useState(false);
  const [dirty, setDirty] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // A menu or dialog over the drawer takes Esc first.
      if (document.querySelector('[role="menu"][data-state="open"], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="listbox"]')) return;
      (document.activeElement as HTMLElement | null)?.blur?.();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const type = (item.itemType || "scope").toLowerCase();
  const headerButton = cn("flex shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent", phone ? "h-11 w-10" : "h-7 w-7");

  return (
    <aside
      ref={panel}
      className={cn(
        "flex flex-col bg-[hsl(var(--sheet))] transition-transform duration-200 ease-out motion-reduce:transition-none",
        phone
          ? "fixed inset-0 z-50"
          : "absolute inset-y-0 right-0 z-30 w-[440px] max-w-full border-l border-[hsl(var(--sheet-border))] shadow-[-8px_0_28px_rgba(43,41,36,0.12)]",
        entered ? "translate-x-0" : "translate-x-full",
      )}
      aria-label={`${item.title} details`}
      data-testid={testId}
    >
      <header className={cn("flex shrink-0 items-center gap-2 border-b border-[hsl(var(--sheet-border))] pl-3 pr-2", CHROME_BG, phone ? "min-h-[52px]" : "h-10")}>
        <div className="flex items-center">
          <button type="button" className={headerButton} onClick={onPrev} disabled={!onPrev} aria-label="Previous item" title="Previous item" data-testid="button-detail-prev"><ArrowUp className="h-4 w-4" /></button>
          <button type="button" className={headerButton} onClick={onNext} disabled={!onNext} aria-label="Next item" title="Next item" data-testid="button-detail-next"><ArrowDown className="h-4 w-4" /></button>
        </div>
        <span className="flex-1" />
        <SaveStatePill key={item.id} state={dirty && saveState !== "failed" ? "saving" : saveState} onRetry={onRetry} testId="detail" />
        <button
          type="button"
          onClick={onClose}
          className={headerButton}
          aria-label="Close details"
          data-testid="button-close-detail-panel"
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      <DrawerBody
        key={item.id}
        item={item}
        type={type}
        typeLabel={typeLabel}
        typeOptions={typeOptions}
        meta={meta}
        status={status}
        onSave={onSave}
        onDirty={setDirty}
      >
        {children}
      </DrawerBody>
    </aside>
  );
}

/** Keyed by item, so each item gets its own editor and the last one's edits are sent as it goes. */
function DrawerBody({ item, type, typeLabel, typeOptions, meta, status, onSave, onDirty, children }: {
  item: RowItem;
  type: string;
  typeLabel: string;
  typeOptions: { value: string; label: string }[];
  meta: string;
  status?: React.ReactNode;
  onSave: (patch: DrawerPatch) => void;
  onDirty: (dirty: boolean) => void;
  children?: React.ReactNode;
}) {
  const [title, setTitle] = useState(item.title);
  // The item this body was opened for: its last edits must never land on the next one.
  const save = useRef(onSave).current;
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setTitle(item.title); }, [item.title]);
  const saveTitle = () => {
    editing.current = false;
    const next = title.trim();
    if (!next) setTitle(item.title);
    else if (next !== item.title) save({ title: next });
  };

  return (
    <div className={cn("min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-4", SLIM_SCROLL)}>
      <textarea
        value={title}
        rows={1}
        ref={(el) => { if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }}
        onChange={(e) => { editing.current = true; setTitle(e.target.value.replace(/\n/g, " ")); }}
        onBlur={saveTitle}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
        aria-label="Title"
        className="block w-full resize-none overflow-hidden rounded bg-transparent text-xl font-semibold leading-7 text-foreground outline-none focus:ring-1 focus:ring-[#87749A]/40"
        data-testid="input-detail-title"
      />
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="inline-flex h-6 items-center gap-1 rounded" aria-label={`Type: ${typeLabel}. Change`} data-testid="select-detail-type">
              <TypePill label={typeLabel} className="h-6 px-2 text-[11px]" />
              <ChevronDown className="h-3 w-3 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {typeOptions.map((t) => (
              <DropdownMenuItem key={t.value} onClick={() => { if (t.value !== type) onSave({ itemType: t.value }); }} data-testid={`detail-type-${t.value}`}>
                {t.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {status}
      </div>
      <p className={cn("mt-2 text-[11.5px]", FAINT_TEXT)} data-testid="text-detail-meta">{meta}</p>
      <div className="mt-4">
        <ScopeDescriptionEditor
          value={item.description}
          onSave={(description) => save({ description })}
          onDirty={onDirty}
          placeholder={type === "proposal" ? "Proposal text" : "Add a description"}
        />
      </div>
      {children}
    </div>
  );
}

export function DrawerHeading({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-1.5 mt-5 flex h-6 items-center justify-between">
      <span className={cn("text-[10.5px] font-semibold uppercase tracking-[0.05em]", FAINT_TEXT)}>{children}</span>
      {action}
    </div>
  );
}

/** A section that stays shut, and loads nothing, until it's opened. */
export function DrawerDisclosure({ label, count, open, onToggle, children, testId }: {
  label: string;
  /** Unknown until the section has loaded once. */
  count?: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <div className="mt-3 border-t border-[#EFECE7] pt-3 dark:border-border/60">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex h-8 w-full items-center gap-1.5 text-left text-[12.5px] font-medium text-foreground" data-testid={testId}>
        <ChevronRight className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
        {label}{count !== undefined && ` (${count})`}
      </button>
      {open && <div className="pb-1 pl-5">{children}</div>}
    </div>
  );
}
