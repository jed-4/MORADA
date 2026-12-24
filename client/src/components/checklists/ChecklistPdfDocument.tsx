import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ChecklistInstanceItem } from "@shared/schema";
import { registerPdfFonts, PDF_FONT_FAMILY } from "@/components/pdf/shared/registerPdfFonts";
import { PDF_COLORS } from "@/components/pdf/shared/pdfTokens";
import { auDate } from "@shared/auDate";
import { attachmentsOf, auStamp, buildItemTree, checklistStatusLabel, itemNumber, itemProgress, itemResult, personNotes, RESULT_LABEL } from "@shared/checklists";

registerPdfFonts();

const GREEN = "#3B8160";
const RED = "#AE3737";
const RESULT_COLOUR = { pass: GREEN, fail: RED, na: PDF_COLORS.inkMuted };

const s = StyleSheet.create({
  page: { padding: 40, paddingBottom: 52, fontSize: 9.5, fontFamily: PDF_FONT_FAMILY, color: PDF_COLORS.ink },
  kicker: { fontSize: 9, color: PDF_COLORS.inkMuted, marginBottom: 3 },
  title: { fontSize: 17, fontWeight: 600 },
  meta: { flexDirection: "row", flexWrap: "wrap", gap: 14, marginTop: 7, paddingBottom: 9, fontSize: 9, color: PDF_COLORS.inkMuted, borderBottom: `1 solid ${PDF_COLORS.border}` },
  row: { flexDirection: "row", alignItems: "flex-start", paddingVertical: 5.5, borderBottom: `0.5 solid ${PDF_COLORS.border}` },
  sub: { paddingLeft: 24, paddingVertical: 4 },
  circle: { width: 11, height: 11, borderRadius: 5.5, border: `1 solid ${PDF_COLORS.inkFaint}`, marginRight: 8, marginTop: 1 },
  ticked: { backgroundColor: GREEN, border: `1 solid ${GREEN}` },
  skipped: { backgroundColor: PDF_COLORS.inkFaint },
  number: { color: PDF_COLORS.inkFaint, marginRight: 4 },
  body: { flex: 1 },
  small: { fontSize: 8, color: PDF_COLORS.inkMuted, marginTop: 2 },
  note: { fontSize: 8.5, marginTop: 3, paddingLeft: 6, borderLeft: `1 solid ${PDF_COLORS.border}` },
  result: { fontSize: 8.5, fontWeight: 600, marginLeft: 8, width: 26, textAlign: "right" },
  signOff: { marginTop: 18, padding: 12, border: `1 solid ${PDF_COLORS.border}`, borderRadius: 4 },
  signature: { height: 60, width: 200, objectFit: "contain", objectPositionX: 0, marginTop: 6 },
  footer: { position: "absolute", bottom: 22, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: PDF_COLORS.inkFaint },
});

export interface ChecklistPdfProps {
  name: string;
  groupName: string;
  projectName: string;
  status: string;
  dueDate?: Date | string | null;
  assigneeName?: string | null;
  items: ChecklistInstanceItem[];
  signOff: { signedOffAt: Date | string | null; signedOffByName: string | null; signatureData: string | null };
}

export function ChecklistPdfDocument({ name, groupName, projectName, status, dueDate, assigneeName, items, signOff }: ChecklistPdfProps) {
  const { done, total } = itemProgress(items);

  const line = (item: ChecklistInstanceItem, number: string | null, sub: boolean) => {
    const result = itemResult(item);
    const photos = attachmentsOf(item.attachmentIds).length;
    const answer = item.textResponse || (Array.isArray(item.selectedResponses) ? item.selectedResponses.join(", ") : "");
    const facts = [
      item.status === "completed" && `Done${item.completedByName ? ` by ${item.completedByName}` : ""}${item.completedAt ? `, ${auStamp(item.completedAt)}` : ""}`,
      item.assigneeName && `Assigned to ${item.assigneeName}`,
      item.dueDate && `Due ${auDate(item.dueDate)}`,
      photos > 0 && `${photos} attachment${photos === 1 ? "" : "s"}`,
    ].filter(Boolean).join("  ·  ");
    return (
      <View key={item.id} style={sub ? [s.row, s.sub] : s.row} wrap={false}>
        <View style={item.status === "completed" ? [s.circle, s.ticked] : item.status === "na" ? [s.circle, s.skipped] : s.circle} />
        {number && <Text style={s.number}>{number}</Text>}
        <View style={s.body}>
          <Text>{item.description}</Text>
          {!!answer && <Text style={s.small}>Answer: {answer}</Text>}
          {!!facts && <Text style={s.small}>{facts}</Text>}
          {personNotes(item.notes).map((n, i) => (
            <Text key={i} style={s.note}>{n.text}  ({n.author}{n.date ? `, ${auStamp(n.date)}` : ""})</Text>
          ))}
        </View>
        {result && <Text style={[s.result, { color: RESULT_COLOUR[result] }]}>{RESULT_LABEL[result]}</Text>}
      </View>
    );
  };

  return (
    <Document title={name}>
      <Page size="A4" style={s.page}>
        <Text style={s.kicker}>{[projectName, groupName].filter(Boolean).join("  ›  ")}</Text>
        <Text style={s.title}>{name}</Text>
        <View style={s.meta}>
          <Text>{checklistStatusLabel(status)}</Text>
          <Text>{done}/{total} items complete</Text>
          {dueDate && <Text>Due {auDate(dueDate)}</Text>}
          {assigneeName && <Text>Assigned to {assigneeName}</Text>}
          <Text>Exported {auStamp(new Date())}</Text>
        </View>
        {buildItemTree(items).flatMap((n, i) => [line(n, itemNumber(n.description, i), false), ...n.children.map((c) => line(c, null, true))])}
        <View style={s.signOff} wrap={false}>
          {signOff.signedOffAt ? (
            <>
              <Text style={{ fontWeight: 600 }}>Signed off by {signOff.signedOffByName}</Text>
              <Text style={s.small}>{auStamp(signOff.signedOffAt)}</Text>
              {signOff.signatureData && <Image src={signOff.signatureData} style={s.signature} />}
            </>
          ) : <Text style={{ color: PDF_COLORS.inkMuted }}>Not signed off</Text>}
        </View>
        <View style={s.footer} fixed>
          <Text>{name}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
