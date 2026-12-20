import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, X } from "lucide-react";
import { ScopeTick } from "./ScopeUI";
import type { ChecklistItem } from "./types";
import { reorderChecklistLines } from "./checklistCollapse";

/** "project" lines can be ticked; "template" lines have no done state. */
export type ChecklistScope = "project" | "template";

interface ChecklistLinesProps {
  scopeItemId: string;
  lines: ChecklistItem[];
  scope?: ChecklistScope;
  onToggle?: (lineId: string) => void;
  onDelete: (lineId: string) => void;
  /** Saves the whole list in its new order (one PATCH per drop). */
  onReorder: (lines: ChecklistItem[]) => void;
  /** Phone: tall rows, big tick boxes, and the text ticks too. */
  large?: boolean;
  /** Grips and delete buttons. A phone shows them only while editing the list. */
  editing?: boolean;
}

/**
 * A checklist's lines, drag to reorder by the grip. Its own DndContext, so a
 * line can only move within its checklist and never sets off the page's
 * item / group drag.
 */
export function ChecklistLines({ scopeItemId, lines, scope = "project", onToggle, onDelete, onReorder, large = false, editing = true }: ChecklistLinesProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    // Phone: press and hold the grip, so a swipe still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const next = reorderChecklistLines(lines, String(active.id), over ? String(over.id) : null);
    if (next !== lines) onReorder(next as ChecklistItem[]);
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={lines.map((l) => l.id)} strategy={verticalListSortingStrategy}>
        {lines.map((ci) => (
          <ChecklistLine
            key={ci.id}
            scopeItemId={scopeItemId}
            line={ci}
            scope={scope}
            onToggle={onToggle}
            onDelete={onDelete}
            large={large}
            editing={editing}
          />
        ))}
      </SortableContext>
    </DndContext>
  );
}

function ChecklistLine({
  line,
  scope,
  onToggle,
  onDelete,
  large,
  editing,
}: {
  scopeItemId: string;
  line: ChecklistItem;
  scope: ChecklistScope;
  onToggle?: (lineId: string) => void;
  onDelete: (lineId: string) => void;
  large: boolean;
  editing: boolean;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: line.id });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`flex items-start gap-2 group/ci rounded ${large ? "min-h-[40px] py-1.5" : "py-0.5"} ${isDragging ? "relative z-10 bg-background shadow-sm ring-1 ring-border" : ""}`}
      data-testid={`checklist-line-${line.id}`}
    >
      {editing && <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move "${line.text}"`}
        className="-ml-1 flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/60 opacity-100 transition-opacity hover:text-muted-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40 active:cursor-grabbing sm:opacity-0 sm:group-hover/ci:opacity-100"
        data-testid={`button-drag-checklist-item-${line.id}`}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>}
      {scope === "project" ? (
        <ScopeTick
          kind="done"
          checked={line.completed}
          onChange={() => onToggle?.(line.id)}
          label={line.text}
          phone={large}
          className={large ? "mt-0.5" : "mt-[3px]"}
          testId={`checkbox-checklist-item-${line.id}`}
        />
      ) : (
        <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden="true" />
      )}
      <span
        onClick={large && scope === "project" ? () => onToggle?.(line.id) : undefined}
        className={`min-w-0 flex-1 break-words ${large ? "text-[13px] leading-6" : "text-xs leading-[22px]"} ${scope === "project" && line.completed ? "line-through text-muted-foreground" : ""}`}
      >
        {line.text}
      </span>
      {editing && <button
        type="button"
        onClick={() => onDelete(line.id)}
        aria-label={`Delete "${line.text}"`}
        className="h-6 w-6 shrink-0 rounded opacity-100 sm:opacity-0 sm:group-hover/ci:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-destructive/10 flex items-center justify-center"
        data-testid={`button-delete-checklist-item-${line.id}`}
      >
        <X className="h-3 w-3 text-muted-foreground" />
      </button>}
    </div>
  );
}
