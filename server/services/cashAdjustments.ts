// Cash adjustments (0161): money spoken for on a Xero bank account that
// hasn't moved yet — "−$100,000 from Profit, to the home loan offset".
// While open, the cash position, forecast and KPI Cash Position count the
// account at its adjusted balance. "Transferred" closes it (doneAt), so once
// Xero's balance drops the money isn't taken off twice. Nothing touches Xero.

import { db } from "../db";
import { bankBalanceAdjustments } from "@shared/schema";
import { and, desc, eq, isNull, isNotNull } from "drizzle-orm";
import type { CashAdjustment } from "@shared/financialSummary";

const toDto = (r: typeof bankBalanceAdjustments.$inferSelect): CashAdjustment => ({
  id: r.id,
  accountId: r.accountId,
  amountCents: r.amountCents,
  note: r.note ?? null,
  createdAt: r.createdAt.toISOString(),
  doneAt: r.doneAt ? r.doneAt.toISOString() : null,
});

/** Open adjustments. A missing table (0161 not applied) reads as none. */
export async function openAdjustments(companyId: string): Promise<CashAdjustment[]> {
  try {
    const rows = await db
      .select()
      .from(bankBalanceAdjustments)
      .where(and(eq(bankBalanceAdjustments.companyId, companyId), isNull(bankBalanceAdjustments.doneAt)))
      .orderBy(bankBalanceAdjustments.createdAt);
    return rows.map(toDto);
  } catch (err: any) {
    console.warn("[cash-adjustments] unavailable:", err?.message || err);
    return [];
  }
}

/** Open ones, then the 10 most recently transferred (the record). */
export async function listAdjustments(companyId: string): Promise<{ open: CashAdjustment[]; done: CashAdjustment[] }> {
  const open = await openAdjustments(companyId);
  let done: CashAdjustment[] = [];
  try {
    const rows = await db
      .select()
      .from(bankBalanceAdjustments)
      .where(and(eq(bankBalanceAdjustments.companyId, companyId), isNotNull(bankBalanceAdjustments.doneAt)))
      .orderBy(desc(bankBalanceAdjustments.doneAt))
      .limit(10);
    done = rows.map(toDto);
  } catch {
    // table missing: nothing done yet either
  }
  return { open, done };
}

export async function addAdjustment(
  companyId: string,
  userId: string | null,
  input: { accountId: string; amountCents: number; note: string | null },
): Promise<CashAdjustment> {
  const [row] = await db
    .insert(bankBalanceAdjustments)
    .values({ companyId, createdById: userId, ...input })
    .returning();
  return toDto(row);
}

/** "Transferred" (done = true) or undo it (done = false). */
export async function setAdjustmentDone(companyId: string, id: string, done: boolean): Promise<boolean> {
  const rows = await db
    .update(bankBalanceAdjustments)
    .set({ doneAt: done ? new Date() : null })
    .where(and(eq(bankBalanceAdjustments.id, id), eq(bankBalanceAdjustments.companyId, companyId)))
    .returning({ id: bankBalanceAdjustments.id });
  return rows.length > 0;
}

/** For a mistake: removes it entirely. */
export async function deleteAdjustment(companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(bankBalanceAdjustments)
    .where(and(eq(bankBalanceAdjustments.id, id), eq(bankBalanceAdjustments.companyId, companyId)))
    .returning({ id: bankBalanceAdjustments.id });
  return rows.length > 0;
}
