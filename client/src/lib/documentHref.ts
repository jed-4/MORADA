import type { DocumentType } from "@shared/documentNumbers";

const SECTION: Record<DocumentType, string> = {
  estimate: "estimates", proposal: "proposals", rfq: "rfqs", selection: "selections",
  purchase_order: "purchase-orders", site_po: "purchase-orders", sub_po: "purchase-orders",
  variation: "variations", client_invoice: "client-invoices", credit_note: "bills", bill: "bills",
  defect: "defects", rfi: "rfis", minute: "minutes",
};

/** Where a document opens. Inside its project when it has one. */
export function documentHref(doc: { type: DocumentType; id: string; projectId: string | null }): string {
  const section = SECTION[doc.type];
  // Defects open in a drawer over the project's list.
  if (doc.type === "defect") return `/projects/${doc.projectId}/defects?defect=${doc.id}`;
  return doc.projectId ? `/projects/${doc.projectId}/${section}/${doc.id}` : `/${section}/${doc.id}`;
}
