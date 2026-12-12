// Default payment terms for a new client invoice:
//   1. the project's client contact's terms (Contacts → Payment terms), else
//   2. the company's invoice default (Settings → Payment Terms, "Invoice default").
// Returns a terms string shared/paymentTerms reads, or null (no default).

import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { contacts, paymentTermsOptions, projects } from "@shared/schema";
import { parsePaymentTerms, termsFromOption } from "@shared/paymentTerms";

type Option = { name: string; dueValue: number; dueType: string; isInvoiceDefault: boolean };

/**
 * A contact's terms as stored (the option NAME the contact picker saves, e.g.
 * "Net 7" or a company's own "14 days"), resolved against the company's
 * options first, then the free-text parser.
 */
export function resolveContactTerms(stored: string | null | undefined, options: Option[]): string | null {
  const s = (stored ?? "").trim();
  if (!s || s === "__none__") return null;
  const opt = options.find((o) => o.name.trim().toLowerCase() === s.toLowerCase());
  if (opt) return termsFromOption(opt);
  return parsePaymentTerms(s).kind === "unknown" ? null : s;
}

export async function defaultInvoiceTerms(companyId: string | null | undefined, projectId: string | null | undefined): Promise<string | null> {
  if (!companyId) return null;
  const options = (await db
    .select({ name: paymentTermsOptions.name, dueValue: paymentTermsOptions.dueValue, dueType: paymentTermsOptions.dueType, isInvoiceDefault: paymentTermsOptions.isInvoiceDefault })
    .from(paymentTermsOptions)
    .where(and(eq(paymentTermsOptions.companyId, companyId), eq(paymentTermsOptions.isActive, true)))) as Option[];

  if (projectId) {
    const [row] = await db
      .select({ terms: contacts.paymentTerms })
      .from(projects)
      .innerJoin(contacts, eq(projects.clientId, contacts.id))
      .where(eq(projects.id, projectId))
      .limit(1);
    const fromContact = resolveContactTerms(row?.terms, options);
    if (fromContact) return fromContact;
  }

  const def = options.find((o) => o.isInvoiceDefault);
  return def ? termsFromOption(def) : null;
}
