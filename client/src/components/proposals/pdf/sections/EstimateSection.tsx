import { Text, View, StyleSheet } from "@react-pdf/renderer";
import type { ProposalSection, Estimate, EstimateGroup, EstimateItem } from "@shared/schema";
import { buildEstimateDocument, docMoney, type DocGroup } from "@shared/proposalEstimateModel";
import { pricingValidUntilText } from "@shared/proposalExpiry";
import { RichTextBlocks, SectionIntro } from "./RichTextBlocks";
import { tintOnWhite } from "@/components/pdf/shared/pdfColor";
import { PdfLineTable, type PdfTableColumn, type PdfTableGroup } from "@/components/pdf/shared/PdfLineTable";
import { PdfTotalsCard } from "@/components/pdf/shared/PdfPrimitives";
import { PDF_ACCENTS, PDF_COLORS, PDF_TYPE, PDF_WEIGHT, PDF_SPACE, PDF_PAGE_MARGIN } from "@/components/pdf/shared/pdfTokens";
import { PDF_FONT_FAMILY } from "@/components/pdf/shared/registerPdfFonts";
import { pdfHasText, pdfPlainText } from "@/components/pdf/shared/pdfText";
import { plainName } from "@shared/notePreview";
import { resolveSectionTextStyle, type SectionTextStyle } from "../sectionTextStyle";

/**
 * Group descriptions print at the table's note size — the same 8.5pt the
 * header note always used — so rich text doesn't come out louder than the plain
 * note it replaces. RichTextBlocks scales every block from this.
 */
const GROUP_NOTE_TEXT_STYLE: SectionTextStyle = {
  align: "left",
  fontSize: PDF_TYPE.bodySmall,
  fontFamily: PDF_FONT_FAMILY,
};

interface EstimateSectionProps {
  section: ProposalSection;
  /** True when the figures are stand-ins for a template. Says so on the page. */
  sampleData?: boolean;
  estimateData?: {
    estimate: Estimate;
    groups: EstimateGroup[];
    items: EstimateItem[];
  };
  companyLogo?: string;
  companyName?: string;
  companyPhone?: string;
  primaryColor?: string;
  brandColor?: string;
  documentStyle?: "style1" | "style2";
  showFooter?: boolean;
  proposalName?: string;
  proposalNumber?: string;
  expiryDate?: string;
  pricingMode?: "lump_sum" | "itemised" | "section_totals";
  showGst?: boolean;
  /**
   * True when another section shares this sheet. A `fixed` header repeats on
   * every page of its <Page>, not just while the table runs — so on a shared
   * sheet it reprints above whatever follows the table. Repeating is right for
   * a long estimate on its own page and wrong here.
   */
  sharesPage?: boolean;
}

export function EstimateSection({
  section,
  sampleData,
  estimateData,
  companyLogo,
  companyName,
  companyPhone,
  primaryColor = PDF_COLORS.brandFallback,
  brandColor,
  documentStyle = "style1",
  showFooter,
  proposalName,
  proposalNumber,
  expiryDate,
  pricingMode = "itemised",
  showGst = true,
  sharesPage = false,
}: EstimateSectionProps) {
  if (!estimateData) {
    return null;
  }

  const resolvedColor = brandColor ?? primaryColor;
  const isS2 = documentStyle === "style2";

  const content = (section.content as Record<string, unknown>) || {};
  const textStyle = resolveSectionTextStyle(content);
  /* What prints, and every figure on it, is worked out in
     shared/proposalEstimateModel.ts — the estimate's Client tab reads the same
     function, so the two cannot disagree. This file only draws it. */
  const { estimate, groups, items } = estimateData;
  const doc = buildEstimateDocument({ content, pricingMode, showGst, estimate, groups, items });
  const { toggles } = doc;
  const columns: Array<PdfTableColumn<EstimateItem>> = doc.columns;
  const validUntil = pricingValidUntilText(expiryDate);

  const styles = StyleSheet.create({
    description: {
      marginBottom: 15,
      fontSize: 10,
      color: PDF_COLORS.ink,
    },
    groupHeader: {
      backgroundColor: resolvedColor,
      color: PDF_COLORS.surface,
      padding: 8,
      fontSize: 11,
      fontFamily: PDF_FONT_FAMILY, fontWeight: 700,
      marginTop: 15,
      marginBottom: 0,
    },
    groupDescription: {
      fontSize: 9,
      color: PDF_COLORS.inkMuted,
      lineHeight: 1.4,
      paddingTop: 6,
      paddingBottom: 2,
      paddingHorizontal: 2,
    },
    tableHeader: {
      flexDirection: "row",
      backgroundColor: isS2 ? resolvedColor + "14" : PDF_COLORS.surfaceMuted,
      padding: 6,
      fontFamily: PDF_FONT_FAMILY, fontWeight: 700,
      fontSize: 9,
      borderBottom: `1px solid ${isS2 ? tintOnWhite(resolvedColor, "40") : PDF_COLORS.borderStrong}`,
    },
    tableRow: {
      flexDirection: "row",
      padding: 6,
      borderBottom: "1px solid ${PDF_COLORS.border}",
      fontSize: 9,
    },
    subtotalRow: {
      flexDirection: "row",
      padding: 6,
      backgroundColor: isS2 ? resolvedColor + "0d" : PDF_COLORS.surfaceSubtle,
      fontFamily: PDF_FONT_FAMILY, fontWeight: 700,
      fontSize: 9,
      marginTop: 0,
    },
    totalRow: {
      flexDirection: "row",
      padding: 8,
      backgroundColor: resolvedColor,
      color: PDF_COLORS.surface,
      fontFamily: PDF_FONT_FAMILY, fontWeight: 700,
      fontSize: 11,
      marginTop: 15,
    },
    col: {
      paddingHorizontal: 4,
    },
    itemCell: {
      flexDirection: "row",
      alignItems: "flex-start",
    },
    // Takes the slack, so the chips after it sit at the cell's right edge and a
    // long name wraps beside them instead of pushing them off the page.
    itemName: {
      flex: 1,
    },
    allowancePricing: {
      marginTop: 2,
      fontSize: 8,
      color: PDF_COLORS.inkMuted,
      // Right, where money belongs. On its own line under the name rather than
      // in a column, so it lines up with the amounts when they are switched on
      // and with the page edge when they are not.
      textAlign: "right",
    },
    itemDescription: {
      marginTop: 2,
      fontSize: 8,
      color: PDF_COLORS.inkFaint,
      lineHeight: 1.35,
    },
    allowanceTag: {
      marginLeft: 5,
      paddingHorizontal: 3,
      paddingVertical: 1,
      fontSize: 7,
      color: resolvedColor,
      backgroundColor: tintOnWhite(resolvedColor, "1f"),
      borderRadius: 2,
    },
    statusTag: {
      marginLeft: 5,
      paddingHorizontal: 3,
      paddingVertical: 1,
      fontSize: 7,
      borderRadius: 2,
    },
    includedTag: {
      color: "#3F7D5C",
      backgroundColor: PDF_ACCENTS.positiveWash,
    },
    excludedTag: {
      color: "#8C4636",
      backgroundColor: PDF_ACCENTS.negativeWash,
    },
    textRight: {
      textAlign: "right",
    },
  });

  /* The rendering is PdfLineTable, the same component the variation, invoice,
     purchase order and RFQ documents use. */
  const toTableGroup = (g: DocGroup<EstimateItem, EstimateGroup>): PdfTableGroup<EstimateItem> => ({
    key: g.id,
    label: g.label,
    total: g.total,
    /* Written in a rich-text editor, so it prints through the renderer the
       proposal's own section text uses. Line descriptions go through
       pdfPlainText: a narrow table cell has no room for block formatting. */
    description:
      toggles.groupDescriptions !== false && pdfHasText(g.group?.description)
        ? <RichTextBlocks html={g.group!.description!} textStyle={GROUP_NOTE_TEXT_STYLE} />
        : undefined,
    rows: g.rows,
    children: g.children.map(toTableGroup),
  });
  const tableGroups = doc.groups.map(toTableGroup);

  const renderRowText = (item: EstimateItem) => {
    const pricing = doc.allowancePricing(item);
    const status = doc.status(item);
    const badge = doc.badge(item);
    return (
      <View>
        <View style={styles.itemCell}>
          <Text style={styles.itemName}>{plainName(item.name) || "Untitled"}</Text>
          {badge ? (
            <Text style={styles.allowanceTag}>{badge}</Text>
          ) : null}
          {status ? (
            <Text
              style={[styles.statusTag, status === "Included" ? styles.includedTag : styles.excludedTag]}
            >
              {status}
            </Text>
          ) : null}
        </View>
        {toggles.description && pdfHasText(item.description) ? (
          <Text style={styles.itemDescription}>{pdfPlainText(item.description)}</Text>
        ) : null}
        {pricing ? <Text style={styles.allowancePricing}>{pricing}</Text> : null}
      </View>
    );
  };

  // The grand total moves into the shared totals card: a bordered panel with
  // the figure in the brand colour, rather than a full-width brand bar. The
  // kit's note is that a fill behind the total fights the table above it.
  const totalRows = [] as Array<{ label: string; value: string }>;
  if (showGst) {
    totalRows.push({ label: "Subtotal (ex GST)", value: docMoney(doc.totals.exTax) });
    totalRows.push({ label: `GST (${doc.totals.taxRate}%)`, value: docMoney(doc.totals.gst) });
  }

  return (
      <View style={{ paddingHorizontal: PDF_PAGE_MARGIN, paddingTop: 16 }}>
        <Text
          minPresenceAhead={60}
          style={{
            fontSize: PDF_TYPE.docTitle,
            fontFamily: PDF_FONT_FAMILY,
            fontWeight: PDF_WEIGHT.bold,
            color: PDF_COLORS.ink,
            marginBottom: 12,
          }}
        >
          {section.name || "Estimate"}
        </Text>

        {/* Said on the page, not just in the editor's chrome: a template
            preview can be downloaded, and a page of plausible figures with
            nothing marking them as invented is the kind of thing that reaches
            a client by accident. */}
        {sampleData && (
          <Text
            style={{
              fontSize: 8,
              fontFamily: PDF_FONT_FAMILY,
              fontWeight: 700,
              color: PDF_COLORS.inkMuted,
              letterSpacing: 0.6,
              marginBottom: 8,
            }}
          >
            SAMPLE FIGURES — EACH PROPOSAL SHOWS ITS OWN ESTIMATE
          </Text>
        )}

        {/* The section's own Description, same as every other section type. */}
        <SectionIntro section={section} textStyle={textStyle} />

        {/* The estimate editor's separate description field. Kept rendering so
            proposals that already use it are unchanged; new text is better put
            in the Description above, which every section shares. */}
        {typeof content.estimateDescription === "string" && content.estimateDescription && (
          <Text style={styles.description}>{pdfPlainText(String(content.estimateDescription))}</Text>
        )}

        {/* One table per top-level group rather than a single continuous
            block. A 60-line estimate reads as one undifferentiated slab
            otherwise; a builder thinks in trades and areas, and so does the
            client reading it. Sub-groups still nest INSIDE their parent's
            table — splitting those out too would lose the containment that
            makes Joinery read as part of Kitchen. */}
        {tableGroups.map((group, i) => (
          <View key={group.key} style={i > 0 ? { marginTop: PDF_SPACE.lg } : undefined}>
            <PdfLineTable<EstimateItem>
              columns={columns}
              // The group's own band is suppressed: its name and total are the
              // header row now. "Item" above a block already headed KITCHEN
              // was labelling the obvious.
              groups={[{ ...group, label: undefined, total: undefined, description: undefined }]}
              textHeader={group.label}
              // The group's own words. It has no label row of its own here —
              // its name IS the table header — so the note hangs off that.
              headerNote={group.description}
              // Only where the right edge is free. With an amount column on,
              // the figures own that edge and the group total stays with the
              // trailing row instead.
              headerRight={columns.length === 0 ? group.total : undefined}
              /* With columns on, the header's right edge belongs to them, so the
                 total goes below the rows. It used to go nowhere: the comment
                 above promised a trailing row that was never passed, so any
                 layout with a Qty or Unit column printed no group totals. */
              trailingRows={
                columns.length > 0 && group.total
                  ? [{ label: `${group.label} total`, value: group.total, emphasis: true }]
                  : undefined
              }
              renderText={renderRowText}
              brandColor={resolvedColor}
              rowKey={(item) => item.id}
              repeatHeader={!sharesPage}
            />
          </View>
        ))}

        {/* The estimate's own total, not the Summary section — it belongs to
            the table above it, so it is named and ruled off rather than
            floating after the last group. */}
        <View style={{ marginTop: PDF_SPACE.xl }}>
          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: PDF_COLORS.border,
              paddingTop: PDF_SPACE.md,
              marginBottom: PDF_SPACE.sm,
            }}
          >
            <Text
              style={{
                fontFamily: PDF_FONT_FAMILY,
                fontWeight: PDF_WEIGHT.semibold,
                fontSize: PDF_TYPE.sectionLabel,
                letterSpacing: PDF_TYPE.sectionLabelTracking,
                textTransform: "uppercase",
                color: PDF_COLORS.inkMuted,
              }}
            >
              Estimate total
            </Text>
          </View>
          <PdfTotalsCard
            rows={totalRows}
            totalLabel={showGst ? "Total (inc GST)" : "Total"}
            totalValue={docMoney(showGst ? doc.totals.incTax : doc.totals.exTax)}
            brandColor={resolvedColor}
          />
          {/* Beneath the price it applies to, on every proposal that has a date.
              It used to print on the cover page alone, so a proposal sent
              without a cover never said when its pricing ran out. */}
          {validUntil && (
            <Text style={{ marginTop: PDF_SPACE.sm, fontSize: PDF_TYPE.bodySmall, color: PDF_COLORS.inkMuted, textAlign: "right" }}>
              {validUntil}
            </Text>
          )}
        </View>
      </View>
  );
}
