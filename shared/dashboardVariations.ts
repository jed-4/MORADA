// Variations Pending widget (Business → Overview). Pure, so it can be tested
// without a database. The route reads the rows; this shapes them.
//
// Status, in the widget's words:
//   Pricing — "action": being priced, not sent yet
//   Sent    — "pending" (sending a variation sets it), or anything with a
//             send on record: waiting on the client's signature
//   Draft   — not started; only shown when the widget asks for it
//
// MONEY: dollar fields are added only for a user with the financial
// permission. Without it the response has counts and statuses, and no $ key
// at all — not zeros, not nulls.

export type VariationWidgetStatus = "pricing" | "sent" | "draft";

export interface VariationRowInput {
  id: string;
  variationNumber: string;
  name: string;
  projectId: string;
  status: string;
  subtotal: number | null; // cents ex GST
  totalAmount: number | null; // cents inc GST
  portalSentAt: Date | string | null;
  createdAt: Date | string;
}

export interface PendingVariation {
  id: string;
  ref: string;
  title: string;
  projectId: string;
  projectName: string;
  status: VariationWidgetStatus;
  /** When it was raised (created). */
  raisedAt: string;
  /** Last sent to the client, if ever. */
  sentAt: string | null;
  /** Days since it was sent (Sent) or raised (Pricing, Draft). */
  days: number;
  /** Financial permission only. Dollars. */
  amountEx?: number;
  amountInc?: number;
}

export interface VariationsPendingResponse {
  canMoney: boolean;
  variations: PendingVariation[];
  counts: { all: number; pricing: number; sent: number; draft: number };
  /** Financial permission only. Dollars, over the rows returned. */
  totals?: { ex: number; inc: number; pricingEx: number; pricingInc: number; sentEx: number; sentInc: number };
}

/** A Sent chip turns amber after this many days. */
export const VARIATION_SENT_AMBER_DAYS = 10;

export function variationWidgetStatus(status: string, sentAt: string | null): VariationWidgetStatus | null {
  if (status === "draft") return "draft";
  if (status === "pending") return "sent";
  if (status === "action") return sentAt ? "sent" : "pricing";
  return null; // approved / rejected: decided
}

const iso = (d: Date | string | null | undefined): string | null => (d == null ? null : new Date(d).toISOString());

export function buildVariationsPending(
  rows: VariationRowInput[],
  opts: {
    projectNames: Map<string, string>;
    lastSentAt: Map<string, Date | string>;
    now: Date;
    canMoney: boolean;
    includeDraft: boolean;
  },
): VariationsPendingResponse {
  const DAY = 86_400_000;
  const out: PendingVariation[] = [];
  for (const v of rows) {
    const sentAt = iso(opts.lastSentAt.get(v.id) ?? v.portalSentAt);
    const status = variationWidgetStatus(v.status, sentAt);
    if (!status || (status === "draft" && !opts.includeDraft)) continue;
    const since = status === "sent" && sentAt ? sentAt : iso(v.createdAt)!;
    const row: PendingVariation = {
      id: v.id,
      ref: v.variationNumber,
      title: v.name,
      projectId: v.projectId,
      projectName: opts.projectNames.get(v.projectId) ?? "Unknown project",
      status,
      raisedAt: iso(v.createdAt)!,
      sentAt,
      days: Math.max(0, Math.floor((opts.now.getTime() - new Date(since).getTime()) / DAY)),
    };
    if (opts.canMoney) {
      row.amountEx = (Number(v.subtotal) || 0) / 100;
      row.amountInc = (Number(v.totalAmount) || 0) / 100;
    }
    out.push(row);
  }
  // Oldest waiting first.
  out.sort((a, b) => b.days - a.days || a.ref.localeCompare(b.ref));
  const counts = {
    all: out.length,
    pricing: out.filter((v) => v.status === "pricing").length,
    sent: out.filter((v) => v.status === "sent").length,
    draft: out.filter((v) => v.status === "draft").length,
  };
  const res: VariationsPendingResponse = { canMoney: opts.canMoney, variations: out, counts };
  if (opts.canMoney) {
    const sum = (k: "amountEx" | "amountInc", st?: VariationWidgetStatus) =>
      Math.round(out.filter((v) => !st || v.status === st).reduce((s, v) => s + (v[k] ?? 0), 0) * 100) / 100;
    res.totals = {
      ex: sum("amountEx"),
      inc: sum("amountInc"),
      pricingEx: sum("amountEx", "pricing"),
      pricingInc: sum("amountInc", "pricing"),
      sentEx: sum("amountEx", "sent"),
      sentInc: sum("amountInc", "sent"),
    };
  }
  return res;
}
