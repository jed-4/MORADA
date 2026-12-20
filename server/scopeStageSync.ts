/**
 * Keeps a scope stage's own tick in step with its items: ticking the last one
 * completes the stage, un-ticking or adding one reopens it. Only the stage row
 * changes. (Ticking the STAGE ticks its items; that's the stage route.)
 */
import { and, eq } from "drizzle-orm";
import { scopeItems, scopeStages } from "@shared/schema";
import { clearedChecklist, isScopeStageDone } from "@shared/scopeDone";
import { normName } from "@shared/scopeTemplateLoad";
import { db } from "./db";

export async function syncScopeStages(projectId: string, stageNames: (string | null | undefined)[]): Promise<void> {
  const names = new Set(stageNames.map(normName).filter(Boolean));
  if (names.size === 0) return;
  try {
    const [stages, items] = await Promise.all([
      db.select({ id: scopeStages.id, name: scopeStages.name, isCompleted: scopeStages.isCompleted })
        .from(scopeStages).where(eq(scopeStages.projectId, projectId)),
      db.select({ stage: scopeItems.stage, itemType: scopeItems.itemType, checklistItems: scopeItems.checklistItems, isCompleted: scopeItems.isCompleted })
        .from(scopeItems).where(eq(scopeItems.projectId, projectId)),
    ]);
    for (const stage of stages) {
      const name = normName(stage.name);
      if (!names.has(name)) continue;
      const done = isScopeStageDone(items.filter((i) => normName(i.stage) === name));
      if (done === null || done === stage.isCompleted) continue;
      await db.update(scopeStages)
        .set({ isCompleted: done, completedAt: done ? new Date() : null })
        .where(and(eq(scopeStages.id, stage.id), eq(scopeStages.projectId, projectId)));
    }
  } catch (error) {
    // The item itself is saved; the page works its ticks out from the items.
    console.error("Scope stage sync failed:", error);
  }
}

/** A stage un-ticked by hand: its fully ticked checklists have to open up with it. */
export async function reopenStageChecklists(projectId: string, stageName: string): Promise<void> {
  const items = await db.select().from(scopeItems).where(eq(scopeItems.projectId, projectId));
  await Promise.all(items.map(async (item) => {
    if (normName(item.stage) !== normName(stageName)) return;
    const lines = clearedChecklist(item);
    if (lines) await db.update(scopeItems).set({ checklistItems: lines as any }).where(eq(scopeItems.id, item.id));
  }));
}
