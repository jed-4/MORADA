// Bank account settings (0165): the short name, purpose and hidden flag for
// each Xero bank account, set under Business → Accounting. Every screen that
// shows a bank account reads them (Financial Summary, KPI Operating Cash).
// Which accounts are operating cash stays in cashflow_settings.bank_account_ids.
// Morada-only: nothing is written to Xero.

import { db } from "../db";
import { bankAccountSettings } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import { isBankAccountPurpose, type BankAccountSetting } from "@shared/financialSummary";

/** Every setting for the company. A missing table (0165 not applied) reads as none. */
export async function getBankAccountSettings(companyId: string): Promise<BankAccountSetting[]> {
  try {
    const rows = await db.select().from(bankAccountSettings).where(eq(bankAccountSettings.companyId, companyId));
    return rows.map((r) => ({
      accountId: r.accountId,
      purpose: isBankAccountPurpose(r.purpose) ? r.purpose : "other",
      displayName: r.displayName ?? null,
      hidden: r.hidden,
    }));
  } catch (err: any) {
    console.warn("[bank-account-settings] unavailable:", err?.message || err);
    return [];
  }
}

/** Saves the given fields for one account (others keep their value). */
export async function saveBankAccountSetting(
  companyId: string,
  accountId: string,
  patch: Partial<Omit<BankAccountSetting, "accountId">>,
): Promise<BankAccountSetting> {
  const values: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.purpose !== undefined) values.purpose = patch.purpose;
  if (patch.displayName !== undefined) values.displayName = patch.displayName;
  if (patch.hidden !== undefined) values.hidden = patch.hidden;
  await db
    .insert(bankAccountSettings)
    .values({ companyId, accountId, ...values })
    .onConflictDoUpdate({ target: [bankAccountSettings.companyId, bankAccountSettings.accountId], set: values });
  const [row] = await db
    .select()
    .from(bankAccountSettings)
    .where(and(eq(bankAccountSettings.companyId, companyId), eq(bankAccountSettings.accountId, accountId)));
  return {
    accountId,
    purpose: isBankAccountPurpose(row?.purpose) ? row.purpose : "other",
    displayName: row?.displayName ?? null,
    hidden: !!row?.hidden,
  };
}
