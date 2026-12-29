import type { Rfq } from "@shared/schema";
import { formatRfqMoment, type SupplierRfq } from "@shared/rfqSummary";

/**
 * What has happened to this RFQ, newest first. Worked out from the dates on the
 * RFQ, its suppliers and their quotes, so it can't drift from what they say.
 */
export function RfqActivityFeed({ rfq, rows }: { rfq: Rfq; rows: SupplierRfq[] }) {
  const entries: { at: number; text: string; date: string }[] = [];
  const add = (when: Date | string | null | undefined, text: string) => {
    if (when) entries.push({ at: new Date(when).getTime(), text, date: formatRfqMoment(when) });
  };

  add(rfq.createdAt, `RFQ created by ${rfq.createdByName}`);
  add(rfq.archivedAt, "RFQ archived");
  for (const { name, recipient, quote } of rows) {
    add(recipient?.sentAt, `RFQ sent to ${name}`);
    add(recipient?.viewedAt, `${name} opened the RFQ`);
    if (quote) {
      // When it was logged, not the day it was received: that shows on the quote.
      const portal = quote.submittedViaPortal;
      add(portal ? quote.submittedAt ?? quote.createdAt : quote.createdAt, portal ? `${name} sent their quote` : `${name} quote logged`);
      add(quote.acceptedAt, `${name} awarded`);
      add(quote.declinedAt, `${name} quote declined`);
    } else if (recipient?.status === "declined") add(recipient.respondedAt, `${name} declined to quote`);
  }
  entries.sort((a, b) => b.at - a.at);

  return (
    <ol className="space-y-2 text-xs" data-testid="rfq-activity">
      {entries.map((e, i) => (
        <li key={i} className="break-words">{e.text} <span className="whitespace-nowrap tabular-nums text-muted-foreground">· {e.date}</span></li>
      ))}
    </ol>
  );
}
