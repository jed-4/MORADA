import { memo, useLayoutEffect, useRef } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { Check, CheckCircle2, CheckSquare, ChevronRight, Circle, Flag, GripVertical, MoreHorizontal } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { RichText } from "@/components/RichText";
import { cn } from "@/lib/utils";
import { ChecklistEditor } from "./ChecklistEditor";
import { ItemCrewTagBadge } from "./StageCrewTypeChip";
import type { ChecklistItem } from "./types";
import { checklistLines, checklistProgress, isChecklistItem } from "./checklistCollapse";
import { descriptionHtml, descriptionLines, isExpandable, itemLineCount } from "./scopeText";
import { FAINT_TEXT, GREEN_TEXT, HAIRLINE, PLUM_TEXT, TypePill } from "./ScopeUI";
import { plural } from "./scopeView";

/** A project scope item or a template item: what a row draws. */
export interface RowItem {
  id: string;
  title: string;
  description?: string | null;
  itemType?: string | null;
  checklistItems?: unknown;
  isCompleted?: boolean | null;
  isTodo?: boolean | null;
  gearList?: unknown;
  crewType?: unknown;
}

/** What a row can do. One object that never changes, so rows only redraw for their own data. */
export interface RowActions {
  /** Opens the drawer. */
  open: (id: string) => void;
  /** Shows or hides the full text. A view choice: never saves the item. */
  toggle: (id: string) => void;
  complete?: (id: string) => void;
  check?: (id: string) => void;
  changeLines: (id: string, lines: ChecklistItem[]) => void;
  gear?: (id: string) => void;
  menu: (id: string) => React.ReactNode;
}

export interface ScopeItemRowProps {
  item: RowItem;
  /** "project": tick things off. "template": pick items, no done state. */
  mode: "project" | "template";
  depth: number;
  open: boolean;
  typeLabel: string;
  /** Shown in the drawer now. */
  active: boolean;
  /** Template bulk select. */
  checked?: boolean;
  phone: boolean;
  drop: "above" | "below" | null;
  actions: RowActions;
}

/** How many checklist lines a phone card shows before "Show N more". */
const PHONE_LINES = 5;

function ScopeItemRowInner({ item, mode, depth, open, typeLabel, active, checked = false, phone, drop, actions }: ScopeItemRowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({
    id: item.id,
    animateLayoutChanges: () => false,
  });
  const node = useRef<HTMLDivElement | null>(null);
  const height = useRef(40);
  useLayoutEffect(() => {
    if (node.current && !isDragging) height.current = node.current.offsetHeight || height.current;
  });
  const ref = (el: HTMLDivElement | null) => { node.current = el; setNodeRef(el); };

  const isChecklist = isChecklistItem(item as any);
  const lines = checklistLines(item as any);
  const progress = checklistProgress(item as any);
  const text = descriptionLines(item.description);
  const canExpand = isExpandable(item);
  const showText = open && canExpand;
  const done = mode === "project" && !!item.isCompleted;
  const gear = Array.isArray(item.gearList) ? (item.gearList as { checked?: boolean }[]) : [];

  if (isDragging) {
    return (
      <div ref={ref} style={{ height: height.current }} className="border-b border-dashed border-primary/40 bg-primary/5" data-testid={`scope-item-placeholder-${item.id}`} />
    );
  }

  const openUnlessControl = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, a, input, textarea, [role="checkbox"], [role="menuitem"], [data-no-detail-open="true"]')) return;
    if (window.getSelection()?.toString()) return;
    actions.open(item.id);
  };

  const leading = mode === "template" ? (
    <Checkbox
      checked={checked}
      onCheckedChange={() => actions.check?.(item.id)}
      aria-label={`Select ${item.title}`}
      className={cn("shrink-0", phone ? "h-[18px] w-[18px]" : "h-3.5 w-3.5")}
      data-testid={`checkbox-item-${item.id}`}
    />
  ) : (
    <button
      type="button"
      onClick={() => actions.complete?.(item.id)}
      className={cn("flex shrink-0 items-center justify-center", phone ? "-m-2 h-9 w-9" : "h-5 w-5")}
      title={done ? "Mark as not done" : "Mark as done"}
      aria-label={done ? `Mark ${item.title} as not done` : `Mark ${item.title} as done`}
      aria-pressed={done}
      data-testid={`button-toggle-complete-${item.id}`}
    >
      {done
        ? <CheckCircle2 className={cn(GREEN_TEXT, phone ? "h-5 w-5" : "h-4 w-4")} />
        : <Circle className={cn("text-muted-foreground/50 hover:text-muted-foreground", phone ? "h-5 w-5" : "h-4 w-4")} />}
    </button>
  );

  const chevron = canExpand ? (
    <button
      type="button"
      onClick={() => actions.toggle(item.id)}
      className={cn(
        "flex shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40",
        phone ? "-my-1.5 h-9 w-9" : "h-5 w-5",
      )}
      aria-expanded={open}
      aria-controls={`scope-item-text-${item.id}`}
      aria-label={open ? `Hide the text of ${item.title}` : `Show all the text of ${item.title}`}
      data-testid={isChecklist ? `button-checklist-toggle-${item.id}` : `button-expand-item-${item.id}`}
    >
      <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90", phone && "h-4 w-4")} />
    </button>
  ) : <span className={phone ? "hidden" : "w-5 shrink-0"} aria-hidden />;

  const count = isChecklist && mode === "project" && (
    <button
      type="button"
      onClick={() => actions.toggle(item.id)}
      className={cn("flex shrink-0 items-center gap-2 rounded px-1 text-[11px] tabular-nums", progress.complete ? GREEN_TEXT : "text-muted-foreground")}
      title={`${progress.done} of ${progress.total} done`}
      data-testid={`checklist-count-${item.id}`}
    >
      <span className={cn("h-[5px] overflow-hidden rounded-full bg-[#EFECE7] dark:bg-white/15", phone ? "w-24" : "w-[84px]")} aria-hidden>
        <span className="block h-full rounded-full bg-[#3B8160] dark:bg-[#7CC9A0]" style={{ width: progress.total ? `${(progress.done / progress.total) * 100}%` : "0%" }} />
      </span>
      <span className="whitespace-nowrap">{progress.done} / {progress.total}</span>
    </button>
  );

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10",
            phone ? "-my-1.5 -mr-2 h-9 w-9" : "h-5 w-6 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100",
          )}
          aria-label={`More for ${item.title}`}
          data-testid={`button-menu-scope-${item.id}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{actions.menu(item.id)}</DropdownMenuContent>
    </DropdownMenu>
  );

  const extras = (
    <>
      <ItemCrewTagBadge tag={item.crewType} testId={`badge-item-crew-${item.id}`} />
      {item.isTodo && <Flag className="h-3 w-3 shrink-0 text-status-warning" aria-label="Action item" />}
      {gear.length > 0 && (
        <button
          type="button"
          onClick={() => actions.gear?.(item.id)}
          className={cn("flex h-[17px] shrink-0 items-center gap-0.5 rounded bg-status-success-bg px-1.5 text-[9.5px] font-semibold text-status-success")}
          title={`${gear.filter((g) => g.checked).length} of ${gear.length} gear items checked`}
          data-testid={`button-gear-${item.id}`}
        >
          <CheckSquare className="h-2.5 w-2.5" />{gear.filter((g) => g.checked).length}/{gear.length}
        </button>
      )}
    </>
  );

  const editor = (
    <ChecklistEditor
      itemId={item.id}
      lines={lines}
      scope={mode}
      large={phone}
      onChange={(next) => actions.changeLines(item.id, next)}
    />
  );

  const dropLine = drop && (
    <div className={cn("pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-primary", drop === "above" ? "-top-px" : "-bottom-px")} data-testid="drop-line" />
  );

  // ── Phone: a full-width card ─────────────────────────────────────────────
  if (phone) {
    const hiddenLines = lines.length - PHONE_LINES;
    return (
      <div ref={ref} className="px-3 pb-2" style={{ paddingLeft: 12 + Math.min(depth, 3) * 12 }} data-sortable-id={item.id}>
        <div
          className={cn(
            "rounded-[10px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] px-3.5 py-3",
            done && "opacity-60",
            item.isTodo && "border-l-2 border-l-amber",
            (active || checked) && "border-[#87749A]",
          )}
          onClick={openUnlessControl}
          data-testid={`scope-item-row-${item.id}`}
        >
          <div className="flex items-start gap-2.5">
            <span className="flex h-5 shrink-0 items-center">{leading}</span>
            <div className="min-w-0 flex-1">
              <button type="button" className={cn("block w-full break-words text-left text-sm font-semibold leading-5", done && "line-through")} onClick={() => actions.open(item.id)} data-testid={`text-scope-title-${item.id}`}>
                {item.title}
              </button>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <TypePill type={item.itemType} label={typeLabel} testId={`badge-type-${item.id}`} />
                {mode === "template" && itemLineCount(item) > 0 && (
                  <span className={cn("text-[11px] tabular-nums", FAINT_TEXT)} data-testid={`text-line-count-${item.id}`}>{plural(itemLineCount(item), "line")}</span>
                )}
                {count}
                {extras}
              </div>
            </div>
            {chevron}
            {menu}
          </div>
          <div id={`scope-item-text-${item.id}`}>
            {text.length > 0 && (
              showText
                ? <RichText html={descriptionHtml(item.description)} className="mt-2 break-words text-[12.5px] leading-[18px] text-muted-foreground" />
                : <p className="mt-2 line-clamp-3 whitespace-pre-line break-words text-[12.5px] leading-[18px] text-muted-foreground">{text.join("\n")}</p>
            )}
            {isChecklist && (showText ? (
              <div className="mt-2" data-no-detail-open="true" data-testid={`scope-checklist-lines-${item.id}`}>{editor}</div>
            ) : lines.length > 0 && (
              <div className="mt-2" data-testid={`scope-checklist-preview-${item.id}`}>
                {lines.slice(0, PHONE_LINES).map((l) => mode === "project" ? (
                  <button
                    key={l.id}
                    type="button"
                    role="checkbox"
                    aria-checked={l.completed}
                    onClick={() => actions.changeLines(item.id, lines.map((x) => (x.id === l.id ? { ...x, completed: !x.completed } : x)))}
                    className="flex min-h-[40px] w-full items-center gap-2.5 py-1 text-left"
                    data-testid={`checkbox-checklist-item-${l.id}`}
                  >
                    {/* Only the box's look: the whole line is the checkbox. */}
                    <span className={cn("flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-sm border border-primary", l.completed && "bg-primary text-primary-foreground")} aria-hidden>
                      {l.completed && <Check className="h-3.5 w-3.5" />}
                    </span>
                    <span className={cn("min-w-0 flex-1 break-words text-[13px] leading-[18px]", l.completed && "text-muted-foreground line-through")}>{l.text}</span>
                  </button>
                ) : (
                  <div key={l.id} className="flex items-start gap-2.5 py-1 text-[13px] leading-[18px] text-muted-foreground">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />
                    <span className="min-w-0 flex-1 break-words">{l.text}</span>
                  </div>
                ))}
                {hiddenLines > 0 && (
                  <button type="button" className={cn("min-h-[40px] text-[12.5px] font-medium", PLUM_TEXT)} onClick={() => actions.toggle(item.id)} data-testid={`button-show-more-lines-${item.id}`}>
                    Show {hiddenLines} more checklist {hiddenLines === 1 ? "item" : "items"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── Desktop: a flush row ─────────────────────────────────────────────────
  const preview = text.length > 0 ? text.join(" · ") : isChecklist ? lines.map((l) => l.text).join(" · ") : "";
  return (
    <div
      ref={ref}
      className={cn(
        "group relative border-b", HAIRLINE,
        active ? "bg-[#F3EFF7] dark:bg-[#332D3B]" : checked ? "bg-[#F8F5FA] dark:bg-[#2C2832]" : "hover:bg-[hsl(var(--mdt-hover))]",
        item.isTodo && "border-l-2 border-l-amber",
      )}
      data-sortable-id={item.id}
    >
      {dropLine}
      <div
        className={cn("flex min-h-[38px] cursor-pointer items-start gap-2 py-[9px] pr-3", done && "opacity-60")}
        style={{ paddingLeft: 14 + depth * 24 }}
        onClick={openUnlessControl}
        data-testid={`scope-item-row-${item.id}`}
      >
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Move ${item.title}`}
          className="absolute left-0 flex h-5 w-3.5 cursor-grab touch-none items-center justify-center text-muted-foreground/60 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
          data-testid={`drag-handle-item-${item.id}`}
        >
          <GripVertical className="h-3 w-3" />
        </button>
        {chevron}
        <span className="flex h-5 shrink-0 items-center">{leading}</span>
        <button
          type="button"
          onClick={() => actions.open(item.id)}
          className={cn(
            "w-[34%] min-w-[180px] max-w-[440px] shrink-0 break-words text-left text-[12.5px] font-medium leading-5 text-foreground hover:underline decoration-[#87749A]/50 underline-offset-2",
            done && "text-muted-foreground line-through",
          )}
          data-testid={`text-scope-title-${item.id}`}
        >
          {item.title}
        </button>
        <span className="flex h-5 w-[78px] shrink-0 items-center">
          <TypePill type={item.itemType} label={typeLabel} className="max-w-full overflow-hidden" testId={`badge-type-${item.id}`} />
        </span>
        <span className="flex min-h-5 min-w-0 flex-1 items-center gap-2">
          {count}
          {extras}
          {!showText && (
            <span className="min-w-0 truncate text-[11.5px] leading-5 text-muted-foreground" data-testid={`text-preview-${item.id}`}>{preview}</span>
          )}
        </span>
        {mode === "template" && (
          <button type="button" className={cn("flex h-5 shrink-0 items-center gap-1 text-[11px] tabular-nums", FAINT_TEXT)} onClick={() => actions.open(item.id)} aria-label={`Edit ${item.title}`} data-testid={`text-line-count-${item.id}`}>
            {itemLineCount(item) > 0 && plural(itemLineCount(item), "line")}
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}
        {menu}
      </div>
      {showText && (
        <div id={`scope-item-text-${item.id}`} className="pb-3 pr-10" style={{ paddingLeft: 66 + depth * 24 }} data-testid={`scope-item-text-${item.id}`}>
          {text.length > 0 && (
            <RichText html={descriptionHtml(item.description)} className="max-w-[860px] break-words text-xs leading-[18px] text-muted-foreground" />
          )}
          {isChecklist && (
            <div className={cn("max-w-[860px]", text.length > 0 && "mt-2")} data-testid={`scope-checklist-lines-${item.id}`}>{editor}</div>
          )}
        </div>
      )}
    </div>
  );
}

export const ScopeItemRow = memo(ScopeItemRowInner);
export default ScopeItemRow;
