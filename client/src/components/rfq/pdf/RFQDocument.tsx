import { Document, Link, Page, Text, View } from "@react-pdf/renderer";
import type { Rfq, RfqItem } from "@shared/schema";
import { formatRfqDate } from "@shared/rfqSummary";
import { registerPdfFonts, PDF_FONT_FAMILY } from "@/components/pdf/shared/registerPdfFonts";
import { PdfHeroBand } from "@/components/pdf/shared/PdfHeroBand";
import { PdfPartiesPanel, PdfDocumentTitle } from "@/components/pdf/shared/PdfPartiesPanel";
import { PdfFieldGrid, PdfPanel, PdfProse, PdfSection } from "@/components/pdf/shared/PdfPrimitives";
import { PdfLineTable, PdfDocFooter } from "@/components/pdf/shared/PdfLineTable";
import { PDF_COLORS, PDF_PAGE_MARGIN, PDF_SPACE, PDF_TYPE } from "@/components/pdf/shared/pdfTokens";
import { statusPaint } from "@/components/pdf/shared/pdfStatus";

/**
 * The request for quote, on the shared document kit.
 *
 * The RFQ used to render from its own StyleSheet with its own header, footer
 * and colour handling — the only client-facing document that did. That is why
 * it drifted: it took a hardcoded green while every other document took the
 * company's brand colour, and it read the logo from a field that does not
 * exist. It was moved onto the shared chrome once already; this moves it the
 * rest of the way, onto the same tokens, type and primitives as the others.
 *
 * Its own five-state status palette in Tailwind colours goes with it. The
 * labels it carried were better than the raw keys, though, so they are kept
 * and passed to the shared resolver rather than thrown away: a supplier
 * reading "Awaiting Quotes" learns more than one reading "Sent".
 *
 * The headline slot carries the RESPONSE DEADLINE rather than a figure. An RFQ
 * has no total — the whole point is that the supplier supplies one — and the
 * date is what the recipient needs to see first.
 *
 * Internal notes are not rendered here and never were. See the purchase order,
 * which did print them.
 */

registerPdfFonts();

interface Company {
  name: string;
  abn?: string | null;
  phone?: string | null;
  email?: string | null;
}

interface Project {
  name: string;
  address?: string | null;
}

interface RFQDocumentProps {
  rfq: Rfq;
  items: RfqItem[];
  company?: Company | null;
  project?: Project | null;
  /** Who this copy is addressed to, when it is being sent to one supplier. */
  supplier?: { name?: string | null; email?: string | null } | null;
  brandColor?: string;
  documentStyle?: "style1" | "style2";
  logoUrl?: string | null;
  /** Who to ring about it. Falls back to the company's own email and phone. */
  contact?: { name?: string | null; email?: string | null; phone?: string | null } | null;
  /** This supplier's own page for sending their price back. */
  portalUrl?: string | null;
  /** Plain text. */
  terms?: string | null;
}

function formatQuantity(qty: number | string | null | undefined): string {
  if (qty === null || qty === undefined || qty === "") return "—";
  const num = typeof qty === "string" ? parseFloat(qty) : qty;
  if (Number.isNaN(num)) return "—";
  // Trailing zeros on a whole number read as false precision on a quote request.
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}

/** Lines under their section headings, in order. Lines with none come first, unheaded. */
function sectionsOf(items: RfqItem[]) {
  const out = new Map<string, RfqItem[]>();
  for (const i of items) {
    const key = i.section?.trim() || "";
    out.set(key, [...(out.get(key) ?? []), i]);
  }
  return Array.from(out.entries())
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0))
    .map(([label, rows]) => ({ key: label || "none", label: label || undefined, rows }));
}

export function RFQDocument({
  rfq,
  items,
  company,
  project,
  supplier,
  brandColor = PDF_COLORS.brandFallback,
  documentStyle = "style1",
  logoUrl,
  contact,
  portalUrl,
  terms,
}: RFQDocumentProps) {
  // Always the same words: our own status ("Out for quote", "Quoted") says how
  // many others have priced it, which isn't the supplier's business.
  const chip = statusPaint("sent", "Request for quote");
  const due = formatRfqDate(rfq.dueDate);
  const workBy = formatRfqDate(rfq.deadline);
  const replyTo = contact?.email || company?.email;
  const phone = contact?.phone || company?.phone;
  const files = (rfq.attachmentFileNames ?? []).filter(Boolean);
  const scopeText = [rfq.description, rfq.scope].map((t) => t?.trim()).filter(Boolean).join("\n\n");
  const hasScope = items.length > 0 || !!scopeText;

  return (
    <Document title={`RFQ ${rfq.rfqNumber}`}>
      <Page
        size="A4"
        style={{
          fontSize: PDF_TYPE.body,
          fontFamily: PDF_FONT_FAMILY,
          color: PDF_COLORS.ink,
          backgroundColor: PDF_COLORS.surface,
          paddingBottom: 56,
        }}
      >
        <PdfHeroBand
          variant={documentStyle === "style2" ? "brand" : "light"}
          companyName={company?.name || "—"}
          logoUrl={logoUrl}
          brandColor={brandColor}
          contactLines={[company?.phone, company?.email, company?.abn ? `ABN ${company.abn}` : null]}
          status={chip}
          // No total: the supplier is the one who supplies that. The deadline
          // is what they need to see first, so it takes the headline slot.
          figure={due || rfq.rfqNumber}
          figureLabel={due ? "Quotes due by" : "Request number"}
          figureCaption={due ? rfq.rfqNumber : undefined}
        />

        <View style={{ paddingHorizontal: PDF_PAGE_MARGIN, paddingTop: PDF_SPACE.xl }}>
          <PdfDocumentTitle>
            {rfq.title || `Request for Quote ${rfq.rfqNumber}`}
          </PdfDocumentTitle>

          <PdfSection>
            <PdfPartiesPanel
              // A block with nothing to say is left out, never printed as "—".
              recipient={supplier?.name ? { label: "Supplier", title: supplier.name, lines: [supplier.email] } : null}
              project={project?.name ? { label: "Project", title: project.name, lines: [project.address] } : null}
              document={{
                label: "Builder contact",
                title: contact?.name || company?.name,
                lines: [replyTo, phone],
              }}
            />
          </PdfSection>

          <PdfSection>
            <PdfFieldGrid
              fields={[
                { label: "Request", value: rfq.rfqNumber },
                ...(due ? [{ label: "Quotes due by", value: due }] : []),
                ...(workBy ? [{ label: "Work needed by", value: workBy }] : []),
                ...(rfq.trade ? [{ label: "Trade", value: rfq.trade }] : []),
              ]}
            />
          </PdfSection>

          {hasScope && (
            <PdfSection label="Scope of work">
              {scopeText ? <PdfProse style={{ marginBottom: items.length ? PDF_SPACE.md : 0 }}>{scopeText}</PdfProse> : null}
              {items.length > 0 && (
                <PdfLineTable<RfqItem>
                  brandColor={brandColor}
                  grouped={items.some((i) => i.section?.trim())}
                  textHeader="Item / description"
                  renderText={(item) => (
                    <View>
                      <Text style={{ fontSize: PDF_TYPE.tableCell, color: PDF_COLORS.ink }}>
                        {item.description}
                      </Text>
                      {item.notes ? (
                        <Text style={{ fontSize: PDF_TYPE.caption + 0.5, color: PDF_COLORS.inkMuted }}>
                          {item.notes}
                        </Text>
                      ) : null}
                    </View>
                  )}
                  // No price column, ours or blank: a printed rate anchors the
                  // quote we're asking for, and the estimate is internal.
                  columns={[
                    { key: "qty", label: "Qty", width: 60, align: "right", value: (i) => formatQuantity(i.quantity) },
                    { key: "unit", label: "Unit", width: 60, align: "left", value: (i) => i.unit || "" },
                  ]}
                  groups={sectionsOf(items)}
                  rowKey={(item, i) => item.id || `rfq-item-${i}`}
                />
              )}
            </PdfSection>
          )}

          {files.length > 0 && (
            <PdfSection label="Drawings and documents">
              <PdfPanel style={{ padding: 12 }}>
                {files.map((name, i) => (
                  <Text key={i} style={{ fontSize: PDF_TYPE.body, color: PDF_COLORS.ink, marginTop: i ? 3 : 0 }}>{name}</Text>
                ))}
                {portalUrl ? (
                  <Text style={{ fontSize: PDF_TYPE.bodySmall, color: PDF_COLORS.inkMuted, marginTop: 5 }}>
                    Download them from your quote page, linked below.
                  </Text>
                ) : null}
              </PdfPanel>
            </PdfSection>
          )}

          <PdfSection label="How to send your quote" wrap={false}>
            <PdfPanel style={{ padding: 12 }}>
              <Text style={{ fontSize: PDF_TYPE.body, color: PDF_COLORS.ink, lineHeight: 1.5 }}>
                {`${hasScope ? "Please price the scope of work above" : "Please send us your price"}${due ? ` and reply by ${due}` : ""}. Say whether your price includes GST, and list anything you've left out.`}
              </Text>
              {portalUrl ? (
                <View style={{ marginTop: 6 }}>
                  <Text style={{ fontSize: PDF_TYPE.bodySmall, color: PDF_COLORS.inkMuted }}>Send it online:</Text>
                  <Link src={portalUrl} style={{ fontSize: PDF_TYPE.bodySmall, color: PDF_COLORS.ink }}>{portalUrl}</Link>
                </View>
              ) : null}
              {replyTo ? (
                <Text style={{ fontSize: PDF_TYPE.bodySmall, color: PDF_COLORS.inkMuted, marginTop: 6 }}>
                  {`${portalUrl ? "Or email" : "Email"} your quote to ${replyTo}${phone ? `, or call ${phone} with any questions` : ""}.`}
                </Text>
              ) : null}
            </PdfPanel>
          </PdfSection>

          {terms?.trim() ? (
            <PdfSection label="Terms and conditions">
              <PdfProse>{terms.trim()}</PdfProse>
            </PdfSection>
          ) : null}
        </View>

        <PdfDocFooter companyName={company?.name} />
      </Page>
    </Document>
  );
}
