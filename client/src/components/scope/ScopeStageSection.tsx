import { forwardRef, useEffect, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { Check, ChevronRight, GripVertical, MoreHorizontal, Plus } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { BAR_BG, FAINT_TEXT } from "./ScopeUI";
import { plural, type StageView } from "./scopeView";

/** Rows can be dropped on a stage anywhere, its bar included. */
export const stageDropId = (stageId: string) => `stage-drop:${stageId}`;

/** A quiet white button on a stage bar. */
export const StageBarButton = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(({ className, ...rest }, ref) => (
  <button
    ref={ref}
    type="button"
    {...rest}
    className={cn(
      "inline-flex h-6 shrink-0 items-center gap-1 rounded-[5px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-50",
      className,
    )}
  />
));
StageBarButton.displayName = "StageBarButton";

/**
 * One stage: a 36px bar the full width of the page with its rows directly
 * under it. Collapsed, or with nothing in it, it is exactly that bar.
 */
export function ScopeStageSection({
  view, mode, phone, collapsed, onToggle, onAddItem, addItemTestId, audience, actions, menu, stageDone, onToggleDone,
  onRename, editing, onEditing, dragging, hint, children,
}: {
  view: StageView<{ id: string; name: string }, unknown>;
  mode: "project" | "template";
  phone: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onAddItem: () => void;
  addItemTestId: string;
  /** The Our crew / Subcontractor / Both chip. */
  audience?: React.ReactNode;
  /** Quiet buttons before "+ Item" (Labour, files). */
  actions?: React.ReactNode;
  menu: React.ReactNode;
  stageDone?: boolean;
  onToggleDone?: () => void;
  onRename: (name: string) => void;
  editing: boolean;
  onEditing: (on: boolean) => void;
  /** What's being dragged: a stage shows where it will land, an item which stage takes it. */
  dragging: "stage" | "item" | null;
  hint?: string;
  /** Populated rows only. */
  children?: React.ReactNode;
}) {
  const { stage, items, checks, depth } = view;
  const [name, setName] = useState(stage.name);
  const sortable = useSortable({ id: stage.id, animateLayoutChanges: () => false });
  const drop = useDroppable({ id: stageDropId(stage.id) });
  const target = (dragging === "stage" && sortable.isOver && !sortable.isDragging) || (dragging === "item" && drop.isOver);

  useEffect(() => { if (editing) setName(stage.name); }, [editing, stage.name]);

  const save = () => {
    onEditing(false);
    const next = name.trim();
    if (next && next !== stage.name) onRename(next);
  };

  return (
    <section
      ref={(el) => { sortable.setNodeRef(el); drop.setNodeRef(el); }}
      className={cn(sortable.isDragging && "opacity-40")}
      data-stage-section={stage.id}
      data-testid={`stage-section-${stage.id}`}
      aria-label={stage.name}
    >
      <div
        className={cn(
          "group/bar relative flex items-center gap-2 border-b border-[hsl(var(--sheet-border))] pr-2 cursor-pointer",
          phone ? "min-h-[44px] py-1.5" : "h-9",
          BAR_BG,
          target && "bg-[#EDE6F3] dark:bg-[#3A3344]",
        )}
        style={{ paddingLeft: 14 + Math.min(depth, 4) * 20 }}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, input, a, [role="menuitem"]') || editing) return;
          onToggle();
        }}
        data-testid={`stage-header-${stage.id}`}
      >
        {!phone && (
          <button
            type="button"
            ref={sortable.setActivatorNodeRef}
            {...sortable.attributes}
            {...sortable.listeners}
            className="absolute left-0 flex h-6 w-3.5 cursor-grab touch-none items-center justify-center text-muted-foreground/60 opacity-0 group-hover/bar:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
            aria-label={`Move stage ${stage.name}`}
            data-testid={`drag-handle-stage-${stage.id}`}
          >
            <GripVertical className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggle}
          className={cn("flex shrink-0 items-center justify-center rounded text-muted-foreground", phone ? "-ml-2 h-9 w-9" : "h-5 w-5")}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${stage.name}` : `Collapse ${stage.name}`}
          data-testid={`button-toggle-stage-${stage.id}`}
        >
          <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", !collapsed && "rotate-90")} />
        </button>
        {onToggleDone && (
          <button
            type="button"
            onClick={onToggleDone}
            role="checkbox"
            aria-checked={!!stageDone}
            className={cn(
              "flex shrink-0 items-center justify-center rounded-[3px] border transition-colors",
              phone ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
              stageDone ? "border-[#3B8160] bg-[#3B8160] text-white" : "border-[#B9B4AC] bg-[hsl(var(--sheet))] hover:border-[#3B8160]",
            )}
            title={stageDone ? "Mark stage as not done" : "Mark stage as done"}
            aria-label={stageDone ? `Mark ${stage.name} as not done` : `Mark ${stage.name} as done`}
            data-testid={`button-toggle-stage-complete-${stage.id}`}
          >
            {stageDone && <Check className="h-3 w-3" />}
          </button>
        )}
        {editing ? (
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); save(); }
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onEditing(false); }
            }}
            onBlur={save}
            onFocus={(e) => e.currentTarget.select()}
            className="h-6 min-w-0 max-w-[360px] flex-1 rounded border border-border bg-[hsl(var(--sheet))] px-1.5 text-base md:text-[12.5px] font-semibold outline-none focus:ring-1 focus:ring-primary/40"
            data-testid={`input-edit-stage-${stage.id}`}
          />
        ) : (
          <span
            className={cn("min-w-0 text-[12.5px] font-semibold text-foreground", phone ? "flex-1 break-words text-[13px] leading-[17px]" : "truncate")}
            title={stage.name}
            data-testid={`text-stage-name-${stage.id}`}
          >
            {stage.name}
          </span>
        )}
        {audience}
        <span className={cn("shrink-0 text-[11px] tabular-nums whitespace-nowrap", FAINT_TEXT)} data-testid={`text-stage-count-${stage.id}`}>
          {phone ? items.length : plural(items.length, "item")}
          {!phone && mode === "project" && checks.total > 0 && <> · {checks.done}/{checks.total} checks</>}
        </span>
        {!phone && <span className="flex-1" />}
        {!phone && hint && <span className={cn("hidden shrink-0 text-[11px] xl:inline", FAINT_TEXT)}>{hint}</span>}
        {!phone && actions}
        {!phone && (
          <StageBarButton onClick={onAddItem} data-testid={addItemTestId}><Plus className="h-3 w-3" />Item</StageBarButton>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn("flex shrink-0 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10", phone ? "-mr-1 h-9 w-9" : "h-6 w-6")}
              aria-label={`More for ${stage.name}`}
              data-testid={`button-menu-stage-${stage.id}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={(e) => { if (editing) e.preventDefault(); }}>{menu}</DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!collapsed && children ? <div className={cn(phone && "bg-[#F9F6F1] pt-2 empty:hidden dark:bg-transparent")}>{children}</div> : null}
    </section>
  );
}
