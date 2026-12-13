import { Document, Page, View, Text, Link } from "@react-pdf/renderer";
import { registerPdfFonts, PDF_FONT_FAMILY } from "../pdf/shared/registerPdfFonts";
import { PDF_COLORS, PDF_SPACE, PDF_TYPE, PDF_WEIGHT, PDF_LEADING } from "../pdf/shared/pdfTokens";
import { PdfHeroBand, PDF_BODY_STYLE } from "../pdf/shared/PdfHeroBand";
import { PdfSection, PdfFieldGrid, PdfPanel } from "../pdf/shared/PdfPrimitives";
import { PdfDocFooter } from "../pdf/shared/PdfLineTable";
import { PdfDocumentTitle } from "../pdf/shared/PdfPartiesPanel";

registerPdfFonts();

/**
 * Meeting minutes as a branded A4 — the same masthead, type and footer as the
 * company's POs, variations and site reports. Built from plain data (see
 * MinutePdfModel) so the detail page decides what goes in; nothing here reads
 * the app.
 */
export interface MinutePdfModel {
  company: {
    name: string;
    logoUrl?: string | null;
    brandColor?: string | null;
    variant: "brand" | "light";
    contactLines: string[];
  };
  title: string;
  projectName?: string | null;
  dateTime: string;
  location?: string | null;
  attendees: string[];
  takenBy?: string | null;
  source?: { label: string; url: string | null } | null;
  aiSummary?: string | null;
  /** The notes as blocks: headings, paragraphs and list items. */
  notes: NoteBlock[];
  actions: { title: string; who?: string | null; due?: string | null; done: boolean }[];
  attachments: { name: string; size?: string | null }[];
}

export type NoteBlock =
  | { kind: "heading"; text: string }
  | { kind: "para"; text: string }
  | { kind: "bullet"; text: string; ordered?: number; checked?: boolean | null };

/**
 * The editor's HTML as blocks @react-pdf can draw. Formatting inside a line
 * (bold, links) is flattened to text — the words, and their structure, are
 * what minutes are for.
 */
export function htmlToNoteBlocks(html: string): NoteBlock[] {
  if (!html || typeof window === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: NoteBlock[] = [];
  const text = (el: Element) => (el.textContent || "").replace(/\s+/g, " ").trim();
  const walk = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) { const t = text(el); if (t) out.push({ kind: "heading", text: t }); return; }
    if (tag === "p" || tag === "blockquote" || tag === "pre") { const t = text(el); if (t) out.push({ kind: "para", text: t }); return; }
    if (tag === "ul" || tag === "ol") {
      let n = 0;
      Array.from(el.children).forEach((li) => {
        if (li.tagName.toLowerCase() !== "li") return;
        n += 1;
        const checkedAttr = li.getAttribute("data-checked");
        // Nested lists are flattened into the same run, one level deep.
        const own = Array.from(li.childNodes)
          .filter((c) => !(c instanceof Element && /^(ul|ol)$/i.test(c.tagName)))
          .map((c) => (c.textContent || "")).join(" ").replace(/\s+/g, " ").trim();
        if (own) out.push({ kind: "bullet", text: own, ordered: tag === "ol" ? n : undefined, checked: checkedAttr == null ? null : checkedAttr === "true" });
        Array.from(li.children).forEach((c) => { if (/^(ul|ol)$/i.test(c.tagName)) walk(c); });
      });
      return;
    }
    if (tag === "hr") return;
    if (el.children.length) { Array.from(el.children).forEach(walk); return; }
    const t = text(el);
    if (t) out.push({ kind: "para", text: t });
  };
  Array.from(doc.body.children).forEach(walk);
  return out;
}

const small = { fontSize: PDF_TYPE.bodySmall, color: PDF_COLORS.ink, lineHeight: PDF_LEADING.body };

/** A tick box drawn as shapes — the bundled Inter has no ballot-box glyphs. */
function TickBox({ done }: { done: boolean }) {
  return (
    <View style={{ width: 14, paddingTop: 2 }}>
      <View style={{ width: 8, height: 8, borderWidth: 0.8, borderColor: PDF_COLORS.inkMuted, borderRadius: 1.5, backgroundColor: done ? PDF_COLORS.inkMuted : undefined }} />
    </View>
  );
}

export function MinutePdfDocument({ model }: { model: MinutePdfModel }) {
  const { company } = model;
  const fields = [
    { label: "Date & time", value: model.dateTime },
    { label: "Location", value: model.location || "Not recorded" },
    { label: "Taken by", value: model.takenBy || "—" },
  ];

  return (
    <Document title={`Minutes — ${model.title}`} author={company.name}>
      <Page size="A4" style={{ fontSize: PDF_TYPE.body, fontFamily: PDF_FONT_FAMILY, color: PDF_COLORS.ink, backgroundColor: PDF_COLORS.surface, paddingBottom: 56 }}>
        <PdfHeroBand
          variant={company.variant}
          companyName={company.name}
          logoUrl={company.logoUrl}
          contactLines={company.contactLines}
          brandColor={company.brandColor}
          figureLabel="Meeting minutes"
          figure={model.dateTime.split(" · ")[0]}
          figureCaption={model.projectName ?? undefined}
        />

        <View style={PDF_BODY_STYLE}>
          <PdfDocumentTitle>{model.title}</PdfDocumentTitle>
          <View style={{ marginTop: PDF_SPACE.lg }}>
            <PdfFieldGrid columns={3} fields={fields} />
          </View>

          {model.attendees.length > 0 && (
            <PdfSection label="Attendees">
              <Text style={small}>{model.attendees.join("  ·  ")}</Text>
            </PdfSection>
          )}

          {model.aiSummary && (
            <PdfSection label="Summary" wrap={false}>
              <PdfPanel style={{ padding: 10, backgroundColor: "#FAF8F5" }}>
                <Text style={small}>{model.aiSummary}</Text>
              </PdfPanel>
            </PdfSection>
          )}

          {model.notes.length > 0 && (
            <PdfSection label="Notes">
              {model.notes.map((b, i) => {
                if (b.kind === "heading") {
                  return (
                    <Text key={i} style={{ fontFamily: PDF_FONT_FAMILY, fontWeight: PDF_WEIGHT.semibold, fontSize: PDF_TYPE.body, marginTop: i === 0 ? 0 : 8, marginBottom: 3 }}>
                      {b.text}
                    </Text>
                  );
                }
                if (b.kind === "bullet") {
                  const marker = b.ordered ? `${b.ordered}.` : "•";
                  return (
                    <View key={i} style={{ flexDirection: "row", marginTop: 2, paddingLeft: 4 }} wrap={false}>
                      {b.checked != null ? <TickBox done={b.checked} /> : <Text style={{ ...small, width: 14, color: PDF_COLORS.inkMuted }}>{marker}</Text>}
                      <Text style={{ ...small, flex: 1 }}>{b.text}</Text>
                    </View>
                  );
                }
                return <Text key={i} style={{ ...small, marginTop: i === 0 ? 0 : 4 }}>{b.text}</Text>;
              })}
            </PdfSection>
          )}

          {model.actions.length > 0 && (
            <PdfSection label="Action items">
              <PdfPanel>
                {model.actions.map((a, i) => (
                  <View key={i} wrap={false} style={{ flexDirection: "row", paddingHorizontal: 10, paddingVertical: 6, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: PDF_COLORS.border }}>
                    <TickBox done={a.done} />
                    <Text style={{ ...small, flex: 1, color: a.done ? PDF_COLORS.inkMuted : PDF_COLORS.ink, textDecoration: a.done ? "line-through" : "none" }}>{a.title}</Text>
                    <Text style={{ fontSize: PDF_TYPE.caption + 0.5, color: PDF_COLORS.inkMuted, width: 140, textAlign: "right" }}>
                      {[a.who, a.due ? `due ${a.due}` : null].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                ))}
              </PdfPanel>
            </PdfSection>
          )}

          {model.attachments.length > 0 && (
            <PdfSection label="Attachments">
              {model.attachments.map((a, i) => (
                <Text key={i} style={{ ...small, marginTop: i === 0 ? 0 : 2 }}>
                  {a.name}{a.size ? `  (${a.size})` : ""}
                </Text>
              ))}
            </PdfSection>
          )}

          {model.source?.url && (
            <Text style={{ fontSize: PDF_TYPE.caption + 0.5, color: PDF_COLORS.inkFaint, marginTop: PDF_SPACE.lg }}>
              Source: <Link src={model.source.url} style={{ color: PDF_COLORS.inkMuted }}>{model.source.label}</Link>
            </Text>
          )}
        </View>

        <PdfDocFooter companyName={company.name} />
      </Page>
    </Document>
  );
}
