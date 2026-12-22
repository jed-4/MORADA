/**
 * Dragging a schedule row to a new place: reorder it, put it in a phase or an
 * item, or pull it out to stand alone. The Gantt's rows and the List's share
 * this, so a drag means the same in both. What a drop does is decided by
 * resolveRowDrop (shared/scheduleNesting.ts); this only follows the mouse.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { resolveRowDrop, type NestItem, type RowDrop } from "@shared/scheduleNesting";

/** How far sideways counts as pulling a row out of, or into, a group. */
const PULL = 28;
const EDGE = 60;

interface Drawn { drop: RowDrop | null; overId: string; line: { top: number; left: number; width: number } }

export function useRowDrag<T extends NestItem & { name: string }>({ rows, items, onMove, scrollRef, indentOf }: {
  /** What's on screen, top to bottom. */
  rows: readonly { id: string; depth: number }[];
  items: readonly T[];
  onMove: (id: string, drop: RowDrop) => void;
  scrollRef: RefObject<HTMLElement>;
  /** Where a level's names start, in px from the row's left. */
  indentOf: (depth: number) => number;
}) {
  const now = useRef({ rows, items, onMove, indentOf });
  now.current = { rows, items, onMove, indentOf };
  const els = useRef(new Map<string, HTMLElement>());
  const stop = useRef<(() => void) | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [drawn, setDrawn] = useState<Drawn | null>(null);

  const registerRow = useCallback((id: string, el: HTMLElement | null) => {
    if (el) els.current.set(id, el);
    else els.current.delete(id);
  }, []);

  useEffect(() => () => stop.current?.(), []);

  const startDrag = useCallback((e: React.MouseEvent, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    stop.current?.();
    const from = { x: e.clientX, y: e.clientY };
    let mouse = from;
    let ghost: HTMLElement | null = null;
    let frame = 0;
    let latest: Drawn | null = null;

    const look = (): Drawn | null => {
      const { rows, items, indentOf } = now.current;
      let over: { id: string; rect: DOMRect } | null = null;
      let nearest = Infinity;
      for (const { id: rowId } of rows) {
        const rect = els.current.get(rowId)?.getBoundingClientRect();
        if (!rect) continue;
        const away = mouse.y < rect.top ? rect.top - mouse.y : mouse.y > rect.bottom ? mouse.y - rect.bottom : 0;
        if (away < nearest) { nearest = away; over = { id: rowId, rect }; }
      }
      if (!over || over.id === id) return null;
      const share = (mouse.y - over.rect.top) / over.rect.height;
      const drop = resolveRowDrop({
        rows, items, dragId: id,
        over: { id: over.id, half: share < 0.5 ? "above" : "below", middle: share > 0.28 && share < 0.72 },
        // Below the last row is outside everything.
        outdent: from.x - mouse.x > PULL || share > 1.2,
        indent: mouse.x - from.x > PULL,
      });
      const against = (drop && els.current.get(drop.lineId)?.getBoundingClientRect()) || over.rect;
      const inset = drop ? indentOf(drop.depth) : 0;
      return {
        drop, overId: over.id,
        line: { top: drop?.lineSide === "above" ? against.top : against.bottom, left: against.left + inset, width: against.width - inset },
      };
    };

    const tick = () => {
      const el = scrollRef.current;
      if (el) {
        const box = el.getBoundingClientRect();
        const up = box.top + EDGE - mouse.y;
        const down = mouse.y - (box.bottom - EDGE);
        if (up > 0) el.scrollTop -= Math.ceil(Math.min(1, up / EDGE) * 12);
        else if (down > 0) el.scrollTop += Math.ceil(Math.min(1, down / EDGE) * 12);
      }
      const next = look();
      if (JSON.stringify(next) !== JSON.stringify(latest)) { latest = next; setDrawn(next); }
      frame = requestAnimationFrame(tick);
    };

    const begin = () => {
      const el = els.current.get(id);
      const rect = el?.getBoundingClientRect();
      ghost = document.createElement("div");
      if (el && rect) {
        ghost.appendChild(el.cloneNode(true));
        Object.assign(ghost.style, {
          position: "fixed", zIndex: "99999", pointerEvents: "none", opacity: "0.85", overflow: "hidden", borderRadius: "6px",
          width: `${rect.width}px`, height: `${rect.height}px`, left: `${rect.left}px`, background: "hsl(var(--card))",
          border: "1px solid hsl(var(--primary) / 0.5)", boxShadow: "0 8px 20px -6px rgba(0,0,0,0.2)",
        });
        ghost.dataset.testid = "row-drag-ghost";
      }
      document.body.appendChild(ghost);
      document.body.style.cursor = "grabbing";
      setDraggingId(id);
      frame = requestAnimationFrame(tick);
    };

    const onMouseMove = (ev: MouseEvent) => {
      ev.preventDefault();
      mouse = { x: ev.clientX, y: ev.clientY };
      if (!ghost) {
        if (Math.hypot(mouse.x - from.x, mouse.y - from.y) < 4) return;
        begin();
      }
      // Off the pointer, so the line it's aiming at can be seen.
      if (ghost) ghost.style.top = `${mouse.y + 10}px`;
    };
    const finish = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("keydown", onKey, true);
      cancelAnimationFrame(frame);
      ghost?.remove();
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      stop.current = null;
      setDraggingId(null);
      setDrawn(null);
    };
    const onMouseUp = () => {
      const dragged = !!ghost;
      const drop = dragged ? look()?.drop : null;
      finish();
      if (!dragged) return;
      // The press that ends a drag isn't a click on whatever is under it.
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (drop) now.current.onMove(id, drop);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      finish();
    };

    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("keydown", onKey, true);
    stop.current = finish;
  }, [scrollRef]);

  const drop = drawn?.drop;
  const parentName = drop?.parentId ? items.find((i) => i.id === drop.parentId)?.name : null;
  const says = !drop ? "Can't go here: three levels is the limit" : parentName ? `Inside ${parentName}` : "On its own, outside any phase";
  const colour = drop ? "hsl(var(--primary))" : "hsl(var(--destructive))";
  /** The line between rows, and what letting go would do. */
  const overlay = draggingId && drawn && createPortal(
    <div
      className="pointer-events-none fixed z-[99998]"
      style={{ top: drawn.line.top - 1, left: drawn.line.left, width: drawn.line.width, height: 2, background: drop?.kind === "line" ? colour : undefined }}
      data-testid="row-drop-indicator"
      data-kind={drop?.kind ?? "blocked"}
    >
      {drop?.kind === "line" && <span className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full border-2 bg-card" style={{ borderColor: colour }} />}
      <span className="absolute -top-2 right-2 max-w-[70%] truncate rounded px-1.5 text-[10px] font-medium leading-4 text-white" style={{ background: colour }}>{says}</span>
    </div>,
    document.body,
  );

  return {
    draggingId,
    /** The row that would take it in. */
    insideId: drop?.kind === "inside" ? drop.parentId : null,
    /** The row being pointed at, when nothing can land there. */
    blockedId: drawn && !drop ? drawn.overId : null,
    registerRow,
    startDrag,
    overlay,
  };
}
