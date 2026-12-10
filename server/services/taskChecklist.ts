import { eq } from "drizzle-orm";
import { db } from "../db";
import * as schema from "@shared/schema";
import { mergeChecklist } from "@shared/taskChecklist";
import type { TaskChecklistItem } from "@shared/taskStatus";

/**
 * Applies one person's checklist change to what's stored, with the row locked,
 * so two changes landing together both count. Returns the list either side of
 * it, which is what decides whether the task is now finished.
 */
export async function saveChecklistChange(
  taskId: string,
  base: TaskChecklistItem[],
  next: TaskChecklistItem[],
): Promise<{ before: TaskChecklistItem[]; after: TaskChecklistItem[] }> {
  return db.transaction(async (tx: any) => {
    const [row] = await tx
      .select({ checklist: schema.notes.checklist })
      .from(schema.notes)
      .where(eq(schema.notes.id, taskId))
      .for("update");
    const before = Array.isArray(row?.checklist) ? (row.checklist as TaskChecklistItem[]) : [];
    const after = mergeChecklist(base, next, before);
    await tx.update(schema.notes).set({ checklist: after }).where(eq(schema.notes.id, taskId));
    return { before, after };
  });
}
