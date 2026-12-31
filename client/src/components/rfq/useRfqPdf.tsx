import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { supplierRfqNumber } from "@shared/documentNumbers";
import { documentFileName } from "@shared/documentFileName";
import { RFQDocument } from "@/components/rfq/pdf/RFQDocument";
import type { AssignablePerson } from "@shared/assignable";
import type { Project, Rfq, RfqItem, RfqRecipient } from "@shared/schema";

export interface TermsTemplate { id: string; name: string; content: string; defaultFor?: string[] }
export interface RfqCompanySettings {
  logoUrl?: string | null; companyName?: string | null; abn?: string | null; email?: string | null; phone?: string | null;
  brandColor?: string | null; documentStyle?: string | null; termsTemplates?: TermsTemplate[];
}

/** Terms are kept as text, but an older one can hold editor HTML. */
export const plainText = (s: string | null | undefined) =>
  (s ?? "").replace(/<(br|\/p|\/li|\/h\d)[^>]*>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

/** The terms this RFQ carries: its own, else the company's default for RFQs. */
export function rfqTerms(rfq: Pick<Rfq, "customTerms" | "termsTemplateId">, settings?: RfqCompanySettings) {
  const templates = settings?.termsTemplates ?? [];
  const own = plainText(rfq.customTerms);
  const named = templates.find((t) => t.id === rfq.termsTemplateId);
  if (own) return { name: named?.name ?? "Terms for this RFQ", text: own };
  const standard = named ?? templates.find((t) => t.defaultFor?.includes("rfqs"));
  return standard ? { name: standard.name, text: plainText(standard.content) } : null;
}

/** Builds the RFQ document for one supplier, from the same details everywhere it's used. */
export function useRfqDocument(projectId: string | null | undefined) {
  const { data: settings, isSuccess } = useQuery<RfqCompanySettings>({ queryKey: ["/api/company-settings"] });
  const { data: projects } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const { data: team } = useQuery<AssignablePerson[]>({ queryKey: ["/api/users/assignable"] });
  const project = useMemo(() => projects?.find((p) => p.id === projectId), [projects, projectId]);

  const render = useCallback((rfq: Rfq, items: RfqItem[], supplier?: Pick<RfqRecipient, "supplierName" | "supplierEmail"> | null, portalUrl?: string | null) => {
    const logo = settings?.logoUrl;
    const owner = team?.find((p) => p.id === rfq.ownerId) as { email?: string | null } | undefined;
    return (
      <RFQDocument
        rfq={rfq}
        items={items}
        company={{ name: settings?.companyName || "", abn: settings?.abn, email: settings?.email, phone: settings?.phone }}
        project={project ? { name: project.name, address: project.location } : null}
        supplier={supplier ? { name: supplier.supplierName, email: supplier.supplierEmail } : null}
        contact={{ name: rfq.ownerName, email: owner?.email }}
        portalUrl={portalUrl}
        terms={rfqTerms(rfq, settings)?.text}
        brandColor={settings?.brandColor || "#6d28d9"}
        documentStyle={settings?.documentStyle === "style2" ? "style2" : "style1"}
        logoUrl={logo ? (logo.startsWith("http") ? logo : `${window.location.origin}${logo}`) : undefined}
      />
    );
  }, [settings, project, team]);

  return { render, settings, project, ready: isSuccess && (!projectId || !!projects) };
}

type Render = ReturnType<typeof useRfqDocument>["render"];

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  // In chunks: a multi-page PDF is more arguments than fromCharCode takes.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(binary);
}

export const DEFAULT_SEND_SUBJECT = "Request for quote: {{rfq_number}} — {{rfq_title}}";
export const DEFAULT_SEND_MESSAGE =
  "Hi {{supplier_name}},\n\nWe'd like a price for {{rfq_title}}.\n\n" +
  "You can review the details and send your quote back here: {{portal_link}}\n\n" +
  "Thanks,\n{{sender_name}}\n{{company_name}}";

export interface SendResult { sent: string[]; skipped: { supplierName: string; reason: string }[]; failed: { supplierName: string; error?: string }[] }

/** Email the RFQ to these suppliers, each with their own link and their own PDF. */
export async function sendRfq({ rfq, items, recipients, render, projectName, subject = DEFAULT_SEND_SUBJECT, message = DEFAULT_SEND_MESSAGE, attachPdf = true }: {
  rfq: Rfq; items: RfqItem[]; recipients: RfqRecipient[]; render: Render; projectName?: string | null; subject?: string; message?: string; attachPdf?: boolean;
}): Promise<SendResult> {
  // Ticking a supplier who was only being tracked is choosing to send to them.
  await Promise.all(recipients.filter((r) => r.isExternal).map((r) => apiRequest(`/api/rfq-recipients/${r.id}`, "PATCH", { isExternal: false })));
  const pdfs: Record<string, string> = {};
  if (attachPdf) {
    const { pdf } = await import("@react-pdf/renderer");
    for (const r of recipients) {
      const { url } = await apiRequest(`/api/rfq-recipients/${r.id}/portal-link`, "POST", { prepare: true });
      pdfs[r.id] = await toBase64(await pdf(render({ ...rfq, rfqNumber: supplierRfqNumber(rfq.rfqNumber, r.letter) }, items, r, url)).toBlob());
    }
  }
  return apiRequest(`/api/rfqs/${rfq.id}/send`, "POST", {
    recipientIds: recipients.map((r) => r.id), subject, message, pdfs, pdfFilename: documentFileName({ project: projectName, number: rfq.rfqNumber, type: "RFQ" }),
  });
}

export function sendResultToast(result: SendResult) {
  const n = result.sent?.length ?? 0;
  const failed = result.failed ?? [];
  if (failed.length) return {
    title: n ? "Some weren't sent" : "Not sent",
    description: `Couldn't email ${failed.map((f) => f.supplierName).join(", ")}. Check the address and try again.`,
    variant: "destructive" as const,
  };
  return { title: n ? `Sent to ${n} supplier${n === 1 ? "" : "s"}` : "Nothing was sent" };
}
