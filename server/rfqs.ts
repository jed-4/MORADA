/**
 * RFQ routes added by the RFQs revamp. The older ones are still in routes.ts.
 * Every route is team-only and scoped to the caller's company: by getOwnedRFQ,
 * or by reading through a company-filtered query.
 */
import type { Express, Request, Response } from "express";
import { randomUUID } from "crypto";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { requireAuth, requireTeamMember } from "./middleware/auth";
import { sendGenericEmail } from "./utils/email";
import { historyActor } from "./services/estimateHistory";
import { acceptRfqQuote, rfqAcceptPlan, RfqAcceptError } from "./services/rfqAccept";
import { remindableRecipients, sendRfqReminder } from "./services/rfqReminderScheduler";
import { insertRfqItemSchema, type Rfq } from "@shared/schema";
import { sumRfqItemsCents } from "@shared/rfqSummary";
import { renderReminderText } from "@shared/rfqReminders";

interface Deps {
  getOwnedRFQ: (req: any, res: any, rfqId: string) => Promise<Rfq | null>;
  enforceProjectCompany: (req: any, res: any, projectId: string, notFound?: string) => Promise<boolean>;
  onEstimateItemsChanged: (estimateId: string) => void;
}

/** The canonical domain, so an emailed link never carries a preview host. */
export function rfqBaseUrl(req: Request): string {
  return (process.env.APP_BASE_URL || process.env.APP_URL || "").replace(/\/$/, "") ||
    `${req.get("x-forwarded-proto") || (req.secure ? "https" : "http")}://${req.get("host")}`;
}

/** What someone typed, as email HTML: escaped, line breaks kept, links clickable. */
export function rfqEmailHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`)
    .replace(/\n/g, "<br>");
}

const me = (req: Request) => req.user as any as { id: string; companyId: string; email: string };
const nameOf = (user: any) => `${user?.firstName || ""} ${user?.lastName || ""}`.trim() || user?.email || "";

const fail = (res: Response, error: any, message: string) => {
  if (error instanceof RfqAcceptError) return res.status(error.status).json({ error: error.message });
  console.error(`${message}:`, error);
  return res.status(500).json({ error: message });
};

export function registerRfqRoutes(app: Express, { getOwnedRFQ, enforceProjectCompany, onEstimateItemsChanged }: Deps) {
  // The register: every RFQ, its suppliers and their quotes, in one call.
  app.get("/api/rfqs/register", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const projectId = (req.query.projectId as string) || undefined;
      if (projectId && !(await enforceProjectCompany(req, res, projectId, "Project not found"))) return;
      const { rfqs, items, recipients, quotes } = await storage.getRfqBundle({ companyId: me(req).companyId, projectId });
      const lines = new Map<string, typeof items>();
      for (const i of items) lines.set(i.rfqId, [...(lines.get(i.rfqId) ?? []), i]);
      res.json({
        rfqs: rfqs.map((r) => ({ ...r, itemsTotalCents: sumRfqItemsCents(lines.get(r.id) ?? []) })),
        recipients,
        quotes,
      });
    } catch (error) { fail(res, error, "Failed to load RFQs"); }
  });

  // The number the next RFQ will most likely get. Only a preview: the real one
  // is claimed when it's created.
  app.get("/api/rfqs/next-number", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const companyId = me(req).companyId;
      const [config, last] = await Promise.all([
        storage.getSystemConfiguration(companyId).catch(() => undefined),
        db.execute(sql`SELECT rfq_last_number FROM companies WHERE id = ${companyId}`),
      ]);
      const start = (config as any)?.rfqStartNumber ?? 1;
      const seq = Math.max(Number((last as any).rows?.[0]?.rfq_last_number ?? 0), start - 1) + 1;
      res.json({ number: `${(config as any)?.rfqPrefix || "RFQ-"}${String(seq).padStart(3, "0")}` });
    } catch (error) { fail(res, error, "Failed to work out the next RFQ number"); }
  });

  // Archive or restore several at once. Ids from another company match nothing.
  app.post("/api/rfqs/archive", requireAuth, requireTeamMember, async (req, res) => {
    const parsed = z.object({ ids: z.array(z.string()).min(1).max(500), archived: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Pick at least one RFQ" });
    try {
      res.json({ count: await storage.setRfqsArchived(parsed.data.ids, me(req).companyId, parsed.data.archived) });
    } catch (error) { fail(res, error, "Failed to archive"); }
  });

  // Chase now. Only suppliers sent through Morada who haven't answered get an
  // email; anyone else in the list comes back as skipped.
  app.post("/api/rfqs/chase", requireAuth, requireTeamMember, async (req, res) => {
    const parsed = z.object({ recipientIds: z.array(z.string()).min(1).max(200), templateId: z.string() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Pick who to chase" });
    try {
      const companyId = me(req).companyId;
      const template = await storage.getRFQReminderTemplate(parsed.data.templateId);
      if (!template || template.companyId !== companyId) return res.status(404).json({ error: "Reminder not found" });
      const { rfqs, recipients } = await storage.getRfqBundle({ companyId });
      const settings = await storage.getCompanySettings(companyId).catch(() => undefined);
      const byId = new Map(rfqs.map((r) => [r.id, r]));
      const picked = recipients.filter((r) => parsed.data.recipientIds.includes(r.id));
      const results = [];
      for (const recipient of remindableRecipients(picked)) {
        const rfq = byId.get(recipient.rfqId)!;
        if (rfq.status === "accepted" || rfq.archivedAt) continue;
        const project = rfq.projectId ? await storage.getProject(rfq.projectId).catch(() => undefined) : undefined;
        results.push(await sendRfqReminder({
          rfq, recipient, template, baseUrl: rfqBaseUrl(req), force: true,
          senderName: nameOf(req.user), companyName: settings?.companyName ?? null, projectName: project?.name ?? null,
        }));
      }
      res.json({ results, skipped: parsed.data.recipientIds.length - results.length });
    } catch (error) { fail(res, error, "Failed to send the chase"); }
  });

  // One RFQ with everything on it.
  app.get("/api/rfqs/:id/bundle", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const b = await storage.getRfqBundle({ companyId: me(req).companyId, rfqId: req.params.id });
      if (!b.rfqs[0]) return res.status(404).json({ error: "RFQ not found" });
      res.json({ rfq: b.rfqs[0], items: b.items, recipients: b.recipients, quotes: b.quotes });
    } catch (error) { fail(res, error, "Failed to load the RFQ"); }
  });

  // Save the whole scope table at once.
  app.put("/api/rfqs/:id/items", requireAuth, requireTeamMember, async (req, res) => {
    try {
      if (!(await getOwnedRFQ(req, res, req.params.id))) return;
      const parsed = z.object({
        items: z.array(insertRfqItemSchema.omit({ rfqId: true }).extend({ id: z.string().optional() })).max(1000),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Some lines couldn't be read. Check their quantities and prices." });
      const refused = await foreignLineReference(parsed.data.items, me(req).companyId);
      if (refused) return res.status(400).json({ error: refused });
      res.json(await storage.replaceRfqItems(req.params.id, parsed.data.items));
    } catch (error) { fail(res, error, "Failed to save the scope"); }
  });

  // What accepting this quote would do. Changes nothing.
  app.get("/api/rfqs/:id/accept-plan", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const rfq = await getOwnedRFQ(req, res, req.params.id);
      if (!rfq) return;
      res.json(await rfqAcceptPlan(rfq, String(req.query.quoteId ?? ""), req.user));
    } catch (error) { fail(res, error, "Failed to check the quote"); }
  });

  app.post("/api/rfqs/:id/accept", requireAuth, requireTeamMember, async (req, res) => {
    const parsed = z.object({
      quoteId: z.string(),
      expectedExGst: z.number().int(),
      createPurchaseOrder: z.boolean().optional(),
      updateEstimate: z.boolean().optional(),
      notify: z.object({ subject: z.string().trim().min(1), message: z.string().trim().min(1) }).nullable().optional(),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Couldn't read that request" });
    try {
      const rfq = await getOwnedRFQ(req, res, req.params.id);
      if (!rfq) return;
      const { plan, purchaseOrder, estimateId } = await acceptRfqQuote(rfq, parsed.data, req.user, historyActor(req));
      if (estimateId) onEstimateItemsChanged(estimateId);

      // Saved. A failed email from here is reported, never undone.
      const notified: string[] = [];
      const notifyFailed: string[] = [];
      if (parsed.data.notify && plan.notify.length) {
        const settings = await storage.getCompanySettings(me(req).companyId).catch(() => undefined);
        const companyName = settings?.companyName || "Morada";
        for (const to of plan.notify) {
          const ctx = {
            rfq, recipient: { supplierName: to.name, portalToken: null },
            senderName: nameOf(req.user), companyName, baseUrl: null,
          };
          try {
            await sendGenericEmail({
              to: to.email,
              subject: renderReminderText(parsed.data.notify.subject, ctx),
              html: rfqEmailHtml(renderReminderText(parsed.data.notify.message, ctx)),
              from: `${companyName} via Morada <noreply@moradaco.com.au>`,
              replyTo: me(req).email,
              userId: me(req).id,
              context: { type: "rfq", id: rfq.id, companyId: me(req).companyId ?? null },
            } as any);
            notified.push(to.name);
          } catch (e) {
            console.error(`Could not tell ${to.name} about RFQ ${rfq.rfqNumber}:`, e);
            notifyFailed.push(to.name);
          }
        }
      }
      res.json({ supplierName: plan.supplierName, purchaseOrder, estimateUpdated: !!estimateId, notified, notifyFailed });
    } catch (error) { fail(res, error, "Failed to accept the quote"); }
  });

  // The supplier's own link, for sending it yourself. Handing it over counts as
  // sending, so the supplier moves to Sent — unless it's only being prepared, to
  // print on the PDF that's about to be emailed.
  app.post("/api/rfq-recipients/:id/portal-link", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const recipient = await storage.getRFQRecipient(req.params.id);
      if (!recipient) return res.status(404).json({ error: "Supplier not found" });
      const rfq = await getOwnedRFQ(req, res, recipient.rfqId);
      if (!rfq) return;
      const portalToken = recipient.portalToken ?? randomUUID().replace(/-/g, "");
      await storage.updateRFQRecipient(recipient.id, {
        portalToken,
        portalTokenRevoked: false,
        ...(!req.body?.prepare && recipient.status === "not_sent" && !recipient.isExternal ? { status: "sent" as const, sentAt: new Date() } : {}),
      });
      res.json({ url: `${rfqBaseUrl(req)}/portal/rfq/${portalToken}` });
    } catch (error) { fail(res, error, "Failed to get the link"); }
  });
}

/** Lines may only point at this company's estimate lines and cost codes. Null = fine. */
export async function foreignLineReference(
  items: { estimateItemId?: string | null; costCodeId?: string | null }[],
  companyId: string,
): Promise<string | null> {
  const lineIds = Array.from(new Set(items.map((i) => i.estimateItemId).filter((id): id is string => !!id)));
  const codeIds = Array.from(new Set(items.map((i) => i.costCodeId).filter((id): id is string => !!id)));
  const [lines, codes] = await Promise.all([
    lineIds.length ? storage.verifyEstimateItemsOwnership(lineIds, companyId) : { authorized: true },
    codeIds.length
      ? db.execute(sql`SELECT count(*)::int AS n FROM cost_codes WHERE company_id = ${companyId}
          AND id IN (${sql.join(codeIds.map((id) => sql`${id}`), sql`, `)})`)
      : null,
  ]);
  if (!lines.authorized) return "A line points at an estimate line that no longer exists";
  if (codes && Number((codes as any).rows[0].n) !== codeIds.length) return "A line has a cost code that no longer exists";
  return null;
}
