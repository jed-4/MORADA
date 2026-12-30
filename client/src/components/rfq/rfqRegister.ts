/** What the register's rows are made of, and the words they show. */
import { centsToDollars, type Cents } from "@shared/money";
import {
  formatRfqDate, formatRfqMoment, rfqEstimateCents, rfqFigures, rfqNumberText, supplierRfqs, SUPPLIER_STATUS_LABEL,
  type RfqFigures, type SupplierRfq,
} from "@shared/rfqSummary";
import { RFQ_STATUS_LABEL } from "@shared/rfqStatus";
import type { Project, Rfq, RfqQuote, RfqRecipient } from "@shared/schema";

export interface Register { rfqs: (Rfq & { itemsTotalCents: Cents })[]; recipients: RfqRecipient[]; quotes: RfqQuote[] }
export interface ParentRow { kind: "rfq"; key: string; rfq: Rfq; suppliers: SupplierRfq[]; figures: RfqFigures; project: string | null }
export interface ChildRow { kind: "supplier"; key: string; parent: ParentRow; row: SupplierRfq }
export type RegisterRow = ParentRow | ChildRow;

export const parentOf = (r: RegisterRow): ParentRow => (r.kind === "rfq" ? r : r.parent);
export const time = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : null);

export function registerRows(data: Register, projects: Project[]): ParentRow[] {
  const by = <T extends { rfqId: string }>(list: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of list) { const l = m.get(x.rfqId); l ? l.push(x) : m.set(x.rfqId, [x]); }
    return m;
  };
  const recipients = by(data.recipients), quotes = by(data.quotes);
  const names = new Map(projects.map((p) => [p.id, p.name]));
  return data.rfqs.map((raw) => {
    const rfq = { ...raw, rfqNumber: rfqNumberText(raw.rfqNumber) };
    const suppliers = supplierRfqs(recipients.get(rfq.id) ?? [], quotes.get(rfq.id) ?? []);
    return {
      kind: "rfq", key: rfq.id, rfq, suppliers,
      figures: rfqFigures(suppliers, rfqEstimateCents(rfq, rfq.itemsTotalCents)),
      project: rfq.projectId ? names.get(rfq.projectId) ?? null : null,
    };
  });
}

export const childRows = (p: ParentRow): ChildRow[] =>
  p.suppliers.map((row) => ({ kind: "supplier", key: `${p.key}:${row.key}`, parent: p, row }));

export function sentText(p: ParentRow): string {
  const first = p.rfq.sentAt ?? p.suppliers.map((s) => s.recipient?.sentAt).filter(Boolean).sort((a, b) => time(a)! - time(b)!)[0];
  if (first) return formatRfqMoment(first);
  return p.suppliers.some((s) => s.recipient?.isExternal) && !p.rfq.isDraft ? "Tracked only" : "Not sent";
}

/** What a supplier who hasn't priced it is up to. */
export function chasing(s: SupplierRfq): string {
  if (s.status === "declined") return "Declined to quote";
  if (s.status === "no_response") return "No response";
  if (s.recipient?.isExternal) return "Waiting on their quote";
  if (s.recipient?.viewedAt) return `Opened ${formatRfqMoment(s.recipient.viewedAt)}`;
  if (s.recipient?.sentAt) return `Sent ${formatRfqMoment(s.recipient.sentAt)}`;
  return "Not sent yet";
}

export const receivedOn = (q: RfqQuote) => (q.receivedAt ? formatRfqDate(q.receivedAt) : formatRfqMoment(q.submittedAt ?? q.createdAt));

function csvCell(v: string | number | null | undefined): string {
  let s = v === null || v === undefined ? "" : String(v);
  // A name starting with = or @ would run as a formula when opened in Excel.
  if (typeof v === "string" && /^[=+\-@\t]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function registerCsv(rows: RegisterRow[]): string {
  const header = [
    "RFQ #", "Package", "Project", "Trade", "Stage", "Supplier", "Delivery", "Due", "Sent", "Received",
    "Quote ex GST", "GST", "Quote inc GST", "Estimate ex GST", "RFQ status", "Supplier status",
  ];
  const lines = rows.flatMap((r) => {
    const p = parentOf(r);
    const list: (SupplierRfq | null)[] = r.kind === "supplier" ? [r.row] : p.suppliers.length ? p.suppliers : [null];
    return list.map((s) => [
      p.rfq.rfqNumber, p.rfq.title, p.project, p.rfq.trade, p.rfq.stage, s?.name,
      s ? (s.recipient?.isExternal ? "Track only" : "Send via Morada") : null,
      formatRfqDate(p.rfq.dueDate), formatRfqMoment(s?.recipient?.sentAt), s?.quote ? receivedOn(s.quote) : null,
      ...[s?.exGst, s?.gst, s?.incGst, p.figures.estimate].map((c) => (c === null || c === undefined ? null : centsToDollars(c))),
      RFQ_STATUS_LABEL[p.rfq.status as keyof typeof RFQ_STATUS_LABEL], s ? SUPPLIER_STATUS_LABEL[s.status] : null,
    ]);
  });
  return [header, ...lines].map((l) => l.map(csvCell).join(",")).join("\n");
}
