import { Text, View, StyleSheet } from '@react-pdf/renderer';
import { PDF_COLORS, brandRamp } from "@/components/pdf/shared/pdfTokens";
import { PDF_FONT_FAMILY } from "@/components/pdf/shared/registerPdfFonts";
import { pdfHasText, pdfPlainText } from "@/components/pdf/shared/pdfText";
import type {
  Proposal,
  ProposalSection,
  ProposalItem,
  Estimate,
  EstimateGroup,
  EstimateItem,
} from '@shared/schema';
import { RichTextBlocks, sharedSectionStyle, SectionIntro } from './RichTextBlocks';
import { tintOnWhite } from "@/components/pdf/shared/pdfColor";
import { buildAllowancesDocument } from '@shared/proposalEstimateModel';
import { resolveSectionTextStyle } from "../sectionTextStyle";

interface AllowancesSectionProps {
  proposal: Proposal;
  section: ProposalSection;
  proposalItems?: ProposalItem[];
  companyName?: string;
  companyPhone?: string;
  logoUrl?: string;
  primaryColor?: string;
  brandColor?: string;
  documentStyle?: 'style1' | 'style2';
  showFooter?: boolean;
  /** Stand-in figures are in play — say so on the page. */
  sampleData?: boolean;
  /** The linked estimate, so PC/PS lines can be listed without re-entry. */
  estimateData?: {
    estimate: Estimate;
    groups: EstimateGroup[];
    items: EstimateItem[];
  };
}

const formatCurrency = (cents: number) =>
  `$${(cents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function AllowancesSection({
  proposal,
  section,
  proposalItems = [],
  companyName,
  companyPhone,
  logoUrl,
  primaryColor = PDF_COLORS.brandFallback,
  brandColor,
  documentStyle = 'style1',
  showFooter,
  sampleData = false,
  estimateData,
}: AllowancesSectionProps) {
  const resolvedColor = brandColor ?? primaryColor;
  const isS2 = documentStyle === 'style2';
  const content = (section.content as Record<string, unknown>) || {};
  const textStyle = resolveSectionTextStyle(content);
  const html = (content.allowancesText as string) || '';

  /* Which rows print, their figures and the total: shared/proposalEstimateModel.ts,
     which the estimate's Client tab reads too. */
  const { rows, totalCents: total, columns: cols } = buildAllowancesDocument({
    content,
    sectionId: section.id,
    typed: proposalItems,
    estimateData,
  });

  const headerBorderColor = isS2 ? tintOnWhite(resolvedColor, '60') : resolvedColor;
  const ramp = brandRamp(resolvedColor);

  /* Jed's layout: the item and its type on the left, the numbers on the
     right, and the note on its own line underneath rather than fighting the
     amount for width. */
  const styles = StyleSheet.create({
    headerRow: {
      flexDirection: 'row',
      borderBottom: `1px solid ${headerBorderColor}`,
      paddingBottom: 4,
      marginBottom: 4,
      backgroundColor: isS2 ? resolvedColor + '0d' : 'transparent',
      paddingHorizontal: isS2 ? 6 : 0,
      paddingTop: isS2 ? 4 : 0,
    },
    row: { paddingVertical: 4, borderBottom: '1px solid #F3F4F6' },
    cells: { flexDirection: 'row', alignItems: 'flex-start' },
    th: { fontWeight: 'bold', fontSize: 9 },
    name: { flex: 1, paddingRight: 8 },
    num: { width: 46, textAlign: 'right', paddingLeft: 6 },
    // Wide enough for "allowance" at this size; narrower ran into the price.
    unit: { width: 58,textAlign: 'left', paddingLeft: 6 },
    money: { width: 62, textAlign: 'right', paddingLeft: 6 },
    totalRow: {
      flexDirection: 'row',
      paddingVertical: 6,
      marginTop: 4,
      borderTop: `1px solid ${resolvedColor}`,
      backgroundColor: isS2 ? resolvedColor + '14' : 'transparent',
      paddingHorizontal: isS2 ? 6 : 0,
    },
    /* On the name's line, at the right edge of its cell, so the chips line up
       down the page whatever the names' lengths — same as the estimate table. */
    chip: {
      fontSize: 7,
      fontFamily: PDF_FONT_FAMILY,
      fontWeight: 700,
      color: ramp.onWhite,
      backgroundColor: ramp.wash,
      paddingHorizontal: 4,
      paddingVertical: 1,
      borderRadius: 2,
      marginLeft: 6,
    },
    notes: { fontSize: 8, color: PDF_COLORS.inkMuted, marginTop: 2, paddingRight: 8 },
    note: { marginTop: 10, fontSize: 9, fontStyle: 'italic', color: PDF_COLORS.inkMuted },
  });

  return (
      <View style={{ paddingHorizontal: 40 }}>
        <View style={sharedSectionStyle.section}>
          <Text minPresenceAhead={60} style={[sharedSectionStyle.sectionTitle, { color: resolvedColor }]}>
            {section.name || 'Allowances'}
          </Text>
          {/* Same warning the estimate page carries: a template preview can be
              downloaded, and invented figures with nothing marking them as
              invented are the kind of thing that reaches a client by accident. */}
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
              SAMPLE FIGURES — EACH PROPOSAL SHOWS ITS OWN ALLOWANCES
            </Text>
          )}
          <SectionIntro section={section} textStyle={textStyle} />
          {html ? <RichTextBlocks html={html} textStyle={textStyle} /> : null}

          {rows.length > 0 ? (
            <View minPresenceAhead={90} style={{ marginTop: 8 }}>
              <View style={styles.headerRow}>
                <Text style={[styles.th, styles.name]}>Item</Text>
                {cols.quantity && <Text style={[styles.th, styles.num]}>Qty</Text>}
                {cols.unit && <Text style={[styles.th, styles.unit]}>Unit</Text>}
                {cols.unitCostExTax && <Text style={[styles.th, styles.money]}>Unit (ex)</Text>}
                {cols.unitCostIncTax && <Text style={[styles.th, styles.money]}>Unit (inc)</Text>}
                {cols.amountExTax && <Text style={[styles.th, styles.money]}>Amount (ex)</Text>}
                {cols.amountIncTax && <Text style={[styles.th, styles.money]}>Amount (inc)</Text>}
              </View>
              {rows.map((r, i) => (
                <View key={i} wrap={false} style={styles.row}>
                  <View style={styles.cells}>
                    <View style={[styles.name, { flexDirection: 'row', alignItems: 'center' }]}>
                      <Text style={[sharedSectionStyle.text, { flex: 1 }]}>{r.name}</Text>
                      {cols.allowanceType && r.kind ? <Text style={styles.chip}>{r.kind}</Text> : null}
                    </View>
                    {cols.quantity && (
                      <Text style={[sharedSectionStyle.text, styles.num]}>
                        {typeof r.quantity === 'number' ? r.quantity : ''}
                      </Text>
                    )}
                    {cols.unit && (
                      <Text style={[sharedSectionStyle.text, styles.unit]}>{r.unit || ''}</Text>
                    )}
                    {cols.unitCostExTax && (
                      <Text style={[sharedSectionStyle.text, styles.money]}>
                        {typeof r.unitExCents === 'number' ? formatCurrency(r.unitExCents) : ''}
                      </Text>
                    )}
                    {cols.unitCostIncTax && (
                      <Text style={[sharedSectionStyle.text, styles.money]}>
                        {typeof r.unitIncCents === 'number' ? formatCurrency(r.unitIncCents) : ''}
                      </Text>
                    )}
                    {cols.amountExTax && (
                      <Text style={[sharedSectionStyle.text, styles.money]}>
                        {typeof r.amountExCents === 'number'
                          ? formatCurrency(r.amountExCents)
                          : typeof r.unitExCents === 'number' && typeof r.quantity === 'number'
                          ? formatCurrency(r.unitExCents * r.quantity)
                          : ''}
                      </Text>
                    )}
                    {cols.amountIncTax && (
                      <Text style={[sharedSectionStyle.text, styles.money]}>
                        {typeof r.amountCents === 'number' ? formatCurrency(r.amountCents) : ''}
                      </Text>
                    )}
                  </View>
                  {/* The description on its own line, and ONLY when there is one.
                      An em dash in an empty cell reads as "nothing here on
                      purpose"; there is nothing to say, so nothing is said.
                      Stripped, because the field is written by a rich-text
                      editor and an emptied one leaves "<p></p>" behind. */}
                  {cols.notes && pdfHasText(r.notes) ? (
                    <Text style={styles.notes}>{pdfPlainText(r.notes)}</Text>
                  ) : null}
                </View>
              ))}
              {total > 0 && (
                <View wrap={false} style={styles.totalRow}>
                  <Text style={[styles.th, styles.name]}>Total allowances (inc GST)</Text>
                  <Text style={[styles.th, styles.money, { width: 'auto' }]}>{formatCurrency(total)}</Text>
                </View>
              )}
              <Text wrap={false} minPresenceAhead={20} style={styles.note}>
                Allowances are provisional. Final amounts are reconciled against actual costs and may vary.
              </Text>
            </View>
          ) : (
            !html && (
              <Text style={sharedSectionStyle.muted}>No allowances defined.</Text>
            )
          )}
        </View>
      </View>
  );
}
