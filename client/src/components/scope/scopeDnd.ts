// Dragging on the Scope page and in the template editor: one drag area holds
// both the stages and their items.
import { closestCenter, pointerWithin, type CollisionDetection } from "@dnd-kit/core";
import type { SortingStrategy } from "@dnd-kit/sortable";

const DROP = "stage-drop:";

/** The stage behind a stage's drop area, or null for anything else. */
export const dropStageId = (id: string): string | null => (id.startsWith(DROP) ? id.slice(DROP.length) : null);

/** Rows stay where they are while dragging; a line shows where the drop lands. */
export const noShift: SortingStrategy = () => null;

/**
 * A stage only lands on stages. An item lands on the item under the pointer,
 * otherwise on the stage under it (its bar, or an empty stage).
 */
export function scopeCollision(isStage: (id: string) => boolean): CollisionDetection {
  return (args) => {
    const dragStage = isStage(String(args.active.id));
    const containers = args.droppableContainers.filter((c) => isStage(String(c.id)) === dragStage && (!dragStage || dropStageId(String(c.id)) === null));
    const scoped = { ...args, droppableContainers: containers };
    const under = pointerWithin(scoped);
    if (under.length === 0) return closestCenter(scoped);
    const rows = under.filter((c) => dropStageId(String(c.id)) === null);
    return rows.length > 0 ? rows : under;
  };
}
