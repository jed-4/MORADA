/**
 * Document numbering: the settings behind it, previews, typing a draft's
 * number over, and finding a document by its number (⌘K). Every route is
 * team-only and scoped to the caller's company by the service.
 */
import type { Express, Request } from "express";
import { DOCUMENT_TYPES, cleanOverride, isDocumentType, type DocumentType } from "@shared/documentNumbers";
import { db } from "./db";
import { storage } from "./storage";
import { grantedProjectIds } from "./projectGrants";
import { requireAdmin, requireAuth, requireTeamMember, userHasPermission } from "./middleware/auth";
import {
  getNumberSettingsView, isNumberTaken, overrideNumber, peekNumber, saveNumberSettings, searchDocuments,
  sendNumberingError, takenMessage,
} from "./services/documentNumbers";

const PERMISSION: Record<DocumentType, string> = {
  estimate: "financial.estimate",
  proposal: "financial.proposal",
  rfq: "financial.quotes",
  selection: "projects.selections",
  purchase_order: "financial.purchase_orders",
  site_po: "financial.purchase_orders",
  sub_po: "financial.purchase_orders",
  variation: "projects.variations",
  client_invoice: "projects.invoices",
  credit_note: "financial.bills",
  bill: "financial.bills",
  defect: "projects.defects",
  rfi: "projects.rfi",
  minute: "projects.minutes",
};

const me = (req: Request) => req.user as any as { id: string; companyId: string };
const allows = (req: Request, type: DocumentType, action: "view" | "add" | "edit") =>
  userHasPermission(req.user as any, PERMISSION[type], action);

export function registerDocumentNumberRoutes(app: Express) {
  app.get("/api/document-numbering", requireAuth, requireTeamMember, async (req, res) => {
    try {
      res.json(await getNumberSettingsView(me(req).companyId));
    } catch (error) {
      console.error("Failed to load document numbering:", error);
      res.status(500).json({ error: "Failed to load document numbering" });
    }
  });

  app.put("/api/document-numbering", requireAuth, requireAdmin, async (req, res) => {
    try {
      const { companyId } = me(req);
      if (!companyId) return res.status(401).json({ error: "Company not found" });
      res.json(await saveNumberSettings(
        companyId,
        { settings: req.body?.settings, nextNumbers: req.body?.nextNumbers },
        async () => {
          const row = await storage.getSystemConfiguration(companyId);
          if ((row as any)?.companyId !== companyId) await storage.updateSystemConfiguration(companyId, {} as any);
        },
      ));
    } catch (error) {
      if (sendNumberingError(res, error)) return;
      console.error("Failed to save document numbering:", error);
      res.status(500).json({ error: "Failed to save document numbering" });
    }
  });

  // What the next document will be called. Only a preview: nothing is taken
  // until it is saved. Also how a form learns the project has no job number.
  app.get("/api/document-numbers/next", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const { type } = req.query;
      if (!isDocumentType(type)) return res.status(400).json({ error: "Unknown document type" });
      if (!(await allows(req, type, "add"))) return res.status(403).json({ error: "Insufficient permissions" });
      const projectId = typeof req.query.projectId === "string" && req.query.projectId ? req.query.projectId : null;
      res.json({ number: await peekNumber(type, me(req).companyId, projectId) });
    } catch (error) {
      if (sendNumberingError(res, error)) return;
      console.error("Failed to preview a document number:", error);
      res.status(500).json({ error: "Failed to work out the next number" });
    }
  });

  // Asked as someone types a number over. `problem` is the sentence to show.
  app.get("/api/document-numbers/check", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const { type, number, id } = req.query;
      if (!isDocumentType(type)) return res.status(400).json({ error: "Unknown document type" });
      if (!(await allows(req, type, "view"))) return res.status(403).json({ error: "Insufficient permissions" });
      const cleaned = cleanOverride(number);
      if ("error" in cleaned) return res.json({ ok: false, problem: cleaned.error });
      const taken = await isNumberTaken(db, type, me(req).companyId, cleaned.number, typeof id === "string" ? id : null);
      res.json(taken
        ? { ok: false, problem: takenMessage(cleaned.number) }
        : { ok: true, problem: null, number: cleaned.number });
    } catch (error) {
      console.error("Failed to check a document number:", error);
      res.status(500).json({ error: "Failed to check the number" });
    }
  });

  app.patch("/api/document-numbers/:type/:id", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const { type, id } = req.params;
      if (!isDocumentType(type)) return res.status(400).json({ error: "Unknown document type" });
      if (!(await allows(req, type, "edit"))) return res.status(403).json({ error: "Insufficient permissions" });
      res.json({ number: await overrideNumber(type, id, me(req).companyId, req.body?.number) });
    } catch (error) {
      if (sendNumberingError(res, error)) return;
      console.error("Failed to change a document number:", error);
      res.status(500).json({ error: "Failed to change the number" });
    }
  });

  // ⌘K. Only the types the caller may open; without purchase order permission,
  // only their own POs, as on the list.
  app.get("/api/document-search", requireAuth, requireTeamMember, async (req, res) => {
    try {
      const user = me(req);
      if (!user.companyId) return res.status(401).json({ error: "Company not found" });
      const q = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : "";
      const keys = Array.from(new Set(DOCUMENT_TYPES.map((t) => PERMISSION[t])));
      const can = new Map(await Promise.all(keys.map(async (key) =>
        [key, await userHasPermission(req.user as any, key, "view")] as const)));
      const allowed = new Set(DOCUMENT_TYPES.filter((t) => can.get(PERMISSION[t])));
      res.json(await searchDocuments(user.companyId, q, allowed, user.id, await grantedProjectIds(storage, req.user as any)));
    } catch (error) {
      console.error("Document search failed:", error);
      res.status(500).json({ error: "Search failed" });
    }
  });
}
