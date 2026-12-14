/**
 * What the line side panel (revamp §4.3) needs beyond what the estimate page
 * already loads: the RFQs each line is on, and the supplier behind each
 * price-list item a line was priced from. (PO links come from the existing
 * /po-links read; the price-list item and its list name from /price-list/items/by-ids.)
 *
 * One call per estimate, two queries in parallel — never one per line
 * (~400ms a trip to Neon). Both are scoped to the caller's company.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import * as schema from "@shared/schema";
import { db } from "../db";

import type { EstimateLineLinks } from "@shared/estimateLineLinks";

export type { EstimateLineLinks };

export async function getEstimateLineLinks(estimateId: string, companyId: string): Promise<EstimateLineLinks> {
  const lineIds = db
    .select({ id: schema.estimateItems.id })
    .from(schema.estimateItems)
    .where(eq(schema.estimateItems.estimateId, estimateId));
  const priceListIds = db
    .select({ id: schema.estimateItems.priceListItemId })
    .from(schema.estimateItems)
    .where(eq(schema.estimateItems.estimateId, estimateId));

  const [rfqRows, supplierRows] = await Promise.all([
    db
      .selectDistinct({
        itemId: schema.rfqItems.estimateItemId,
        id: schema.rfqs.id,
        number: schema.rfqs.rfqNumber,
        title: schema.rfqs.title,
        status: schema.rfqs.status,
      })
      .from(schema.rfqItems)
      .innerJoin(schema.rfqs, eq(schema.rfqItems.rfqId, schema.rfqs.id))
      .where(and(
        inArray(schema.rfqItems.estimateItemId, lineIds),
        eq(schema.rfqs.companyId, companyId),
      )),
    db
      .select({ id: schema.priceListItems.id, supplierName: schema.contacts.name })
      .from(schema.priceListItems)
      .leftJoin(schema.priceLists, eq(schema.priceListItems.priceListId, schema.priceLists.id))
      .innerJoin(
        schema.contacts,
        and(
          eq(schema.contacts.id, sql`coalesce(${schema.priceListItems.supplierId}, ${schema.priceLists.supplierId})`),
          eq(schema.contacts.companyId, companyId),
        ),
      )
      .where(and(
        inArray(schema.priceListItems.id, priceListIds),
        eq(schema.priceListItems.companyId, companyId),
      )),
  ]);

  const out: EstimateLineLinks = { rfqs: {}, priceListSuppliers: {} };
  for (const r of rfqRows) {
    if (!r.itemId) continue;
    (out.rfqs[r.itemId] ??= []).push({ id: r.id, number: r.number, title: r.title, status: String(r.status) });
  }
  for (const list of Object.values(out.rfqs)) list.sort((a, b) => b.number.localeCompare(a.number));
  for (const r of supplierRows) if (r.supplierName) out.priceListSuppliers[r.id] = r.supplierName;
  return out;
}
