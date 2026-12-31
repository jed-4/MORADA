import type { Express, NextFunction, Request, Response } from "express";
import multer from "multer";
import { z } from "zod";
import { fromZodError } from "zod-validation-error";
import { requireAuth, requirePermission, requireTeamMember } from "./middleware/auth";
import { ObjectNotFoundError, ObjectStorageService } from "./replit_integrations/object_storage/objectStorage";
import { emitKnowledgeSaved, emitKnowledgeTree, recheckKnowledgeRooms } from "./knowledgeLive";
import * as kbase from "./services/knowledgeBase";
import type { KnowledgeContext } from "./services/knowledgeBase";
import { KNOWLEDGE_KEY, rolesFor, searchPages, widens, type KnowledgeAction } from "@shared/knowledgeBase";

/**
 * The Knowledge Base API. Rules live in services/knowledgeBase.ts.
 *
 * Every route runs the same three gates: a signed-in team member, the role's
 * tick for the action, and — for one page — that they can see it. A page
 * someone can't see is always "Page not found", never "not allowed".
 */

const titleSchema = z.string().trim().max(300).transform((t) => t || "Untitled");
const htmlSchema = z.string().max(2_000_000);
const iconSchema = z.string().max(16).nullable();
/** Covers are our own uploads, never an outside address. */
const coverSchema = z.string().regex(/^\/api\/knowledge\/files\/[0-9a-f-]{36}$/i).nullable();

const NOT_FOUND = { error: "Page not found" };

type Call = { req: Request; res: Response; companyId: string; userId: string; by: { id: string; name: string }; kb: KnowledgeContext };

/** The gates, then the handler. `view as` only ever applies to reading. */
function guarded(action: KnowledgeAction, failure: string, handler: (call: Call) => Promise<unknown>) {
  return [
    requireAuth,
    requireTeamMember,
    requirePermission(KNOWLEDGE_KEY, action),
    async (req: Request, res: Response) => {
      try {
        const user = req.user as any;
        if (!user?.companyId) return res.status(401).json({ error: "Unauthorized" });
        const asRole = req.method === "GET" && typeof req.query.asRole === "string" ? req.query.asRole : null;
        const kb = await kbase.knowledgeContext(user, asRole);
        if (!kb) return res.status(403).json({ error: "Only an admin can view as another role" });
        const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || "Someone";
        await handler({ req, res, companyId: user.companyId, userId: user.id, by: { id: user.id, name }, kb });
      } catch (error) {
        if (error instanceof z.ZodError) return res.status(400).json({ error: fromZodError(error).toString() });
        console.error(`[Knowledge] ${req.method} ${req.route?.path}:`, error);
        if (!res.headersSent) res.status(500).json({ error: failure });
      }
    },
  ] as Array<(req: Request, res: Response, next: NextFunction) => any>;
}

export function registerKnowledgeRoutes(app: Express) {
  const objectStorage = new ObjectStorageService();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

  // ── Reading ───────────────────────────────────────────────────────────────

  app.get("/api/knowledge/tree", ...guarded("view", "Failed to load the Knowledge Base", async ({ res, companyId, kb }) => {
    const hidden = kb.asRole
      ? kb.pages.filter((p) => !kb.see(p.id) && (!p.parentId || kb.see(p.parentId)))
        .map((p) => ({ title: p.title, count: kbase.subtreeIds(kb.pages, p.id).length }))
      : [];
    res.json({
      companyId,
      pages: kb.pages.filter((p) => kb.see(p.id)).map(kb.present),
      can: kb.can,
      isAdmin: kb.isAdmin,
      asRole: kb.asRole ? { id: kb.asRole.id, name: kb.asRole.name, hidden } : null,
      ...(kb.managesVisibility || kb.isAdmin
        ? {
            roles: kb.roles.map((r) => ({ id: r.id, name: r.name, pages: kb.isAdmin ? kb.visibleTo(r).length : undefined })),
            groups: kb.groups,
          }
        : {}),
    });
  }));

  app.get("/api/knowledge/search", ...guarded("view", "Search failed", async ({ req, res, companyId, kb }) => {
    const q = String(req.query.q ?? "").trim().slice(0, 200);
    if (!q) return res.json({ hits: [], didYouMean: null });
    const rows = await kbase.searchablePages(companyId, kb.pages.filter((p) => kb.see(p.id)).map((p) => p.id));
    res.json(searchPages(rows, q));
  }));

  app.get("/api/knowledge/pages/:id", ...guarded("view", "Failed to load the page", async ({ req, res, companyId, kb }) => {
    const page = kb.see(req.params.id) ? await kbase.getPage(companyId, req.params.id) : undefined;
    if (!page) return res.status(404).json(NOT_FOUND);
    const { contentText: _t, fileNames: _f, ...rest } = page;
    res.json(kb.present(rest));
  }));

  // ── Writing ───────────────────────────────────────────────────────────────

  app.post("/api/knowledge/pages", ...guarded("add", "Failed to add the page", async ({ req, res, companyId, by, kb }) => {
    const data = z.object({
      title: titleSchema.optional(), parentId: z.string().nullable().optional(),
      icon: iconSchema.optional(), contentHtml: htmlSchema.optional(),
    }).parse(req.body ?? {});
    const parentId = data.parentId || null;
    if (parentId && !kb.see(parentId)) return res.status(404).json(NOT_FOUND);
    const last = kb.pages.filter((p) => p.parentId === parentId).at(-1);
    const page = await kbase.createPage(companyId, {
      title: data.title ?? "Untitled", icon: data.icon ?? null, contentHtml: data.contentHtml, parentId,
      sortOrder: kbase.orderBetween(last?.sortOrder, undefined)!, createdById: by.id, updatedByName: by.name,
    });
    emitKnowledgeTree(companyId);
    res.status(201).json({ id: page.id });
  }));

  app.patch("/api/knowledge/pages/:id", ...guarded("edit", "Failed to save the page", async ({ req, res, companyId, by, kb }) => {
    const changes = z.object({
      title: titleSchema.optional(), icon: iconSchema.optional(), coverUrl: coverSchema.optional(), contentHtml: htmlSchema.optional(),
    }).parse(req.body ?? {});
    const { id } = req.params;
    const page = kb.see(id) ? await kbase.savePage(companyId, id, changes, by) : null;
    if (!page) return res.status(404).json(NOT_FOUND);
    if (changes.title !== undefined || changes.icon !== undefined) emitKnowledgeTree(companyId);
    emitKnowledgeSaved(id, by.id);
    res.json({ version: page.version, updatedAt: page.updatedAt, updatedByName: page.updatedByName });
  }));

  app.post("/api/knowledge/pages/:id/move", ...guarded("edit", "Failed to move the page", async ({ req, res, companyId, kb }) => {
    // index = position among the new siblings the caller can see; none = last.
    const { parentId, index } = z.object({ parentId: z.string().nullable(), index: z.number().int().min(0).optional() }).parse(req.body ?? {});
    const { id } = req.params;
    if (!kb.see(id) || (parentId && !kb.see(parentId))) return res.status(404).json(NOT_FOUND);
    const inside = kbase.subtreeIds(kb.pages, id);
    if (parentId && inside.includes(parentId)) return res.status(400).json({ error: "A page can't go inside itself" });
    const after = kbase.audiences(kb.pages.map((p) => (p.id === id ? { ...p, parentId } : p)), kb.groups);
    if (!kb.managesVisibility && widens(kb.audience.get(id) ?? null, after.get(id) ?? null)) {
      return res.status(403).json({ error: "Moving it there would let more people see it. Ask an admin to move it" });
    }
    if (!kbase.canSee(after.get(id), kb.viewer)) return res.status(400).json({ error: "You wouldn't be able to see it there" });
    const siblings = kb.pages.filter((p) => p.parentId === parentId && p.id !== id);
    const before = index === undefined ? undefined : siblings.filter((p) => kb.see(p.id))[index];
    await kbase.placePage(companyId, id, parentId, siblings, before?.id);
    if (JSON.stringify(after.get(id)) !== JSON.stringify(kb.audience.get(id))) recheckKnowledgeRooms(inside);
    emitKnowledgeTree(companyId);
    res.status(204).end();
  }));

  app.post("/api/knowledge/pages/:id/duplicate", ...guarded("add", "Failed to copy the page", async ({ req, res, companyId, by, kb }) => {
    const page = kb.pages.find((p) => p.id === req.params.id);
    if (!page || !kb.see(page.id)) return res.status(404).json(NOT_FOUND);
    const siblings = kb.pages.filter((p) => p.parentId === page.parentId);
    const next = siblings[siblings.indexOf(page) + 1];
    const order = kbase.orderBetween(page.sortOrder, next?.sortOrder) ?? page.sortOrder;
    const id = await kbase.duplicatePages(companyId, kbase.subtreeIds(kb.pages, page.id).filter(kb.see), order, by);
    emitKnowledgeTree(companyId);
    res.status(201).json({ id });
  }));

  app.put("/api/knowledge/pages/:id/audience", ...guarded("manage_visibility", "Failed to save who can see the page", async ({ req, res, companyId, kb }) => {
    const data = z.object({
      audience: z.enum(["site_office", "office", "custom"]).nullable(),
      roleIds: z.array(z.string()).max(200).optional(),
    }).parse(req.body ?? {});
    const page = kb.pages.find((p) => p.id === req.params.id);
    if (!page || !kb.see(page.id)) return res.status(404).json(NOT_FOUND);
    const roleIds = (data.roleIds ?? []).filter((r) => kb.roles.some((role) => role.id === r));
    const above = page.parentId ? kb.audience.get(page.parentId) ?? null : null;
    if (data.audience && widens(above, rolesFor(data.audience, roleIds, kb.groups))) {
      return res.status(400).json({ error: "Pages can only narrow section visibility, never widen it" });
    }
    const next = { audience: data.audience, viewRoleIds: data.audience === "custom" ? roleIds : null };
    const after = kbase.audiences(kb.pages.map((p) => (p.id === page.id ? { ...p, ...next } : p)), kb.groups);
    if (!kbase.canSee(after.get(page.id), kb.viewer)) return res.status(400).json({ error: "Include your own role, or you'd lose the page yourself" });
    await kbase.setPageAudience(companyId, page.id, next.audience, next.viewRoleIds);
    recheckKnowledgeRooms(kbase.subtreeIds(kb.pages, page.id));
    emitKnowledgeTree(companyId);
    res.status(204).end();
  }));

  app.put("/api/knowledge/settings", ...guarded("manage_visibility", "Failed to save the role groups", async ({ req, res, companyId, kb }) => {
    const data = z.object({ office: z.array(z.string()).max(200), siteLeads: z.array(z.string()).max(200) }).parse(req.body ?? {});
    const known = (ids: string[]) => ids.filter((r) => kb.roles.some((role) => role.id === r));
    await kbase.saveRoleGroups(companyId, { office: known(data.office), siteLeads: known(data.siteLeads) });
    recheckKnowledgeRooms(kb.pages.map((p) => p.id));
    emitKnowledgeTree(companyId);
    res.status(204).end();
  }));

  // ── Trash ─────────────────────────────────────────────────────────────────

  app.delete("/api/knowledge/pages/:id", ...guarded("delete", "Failed to delete the page", async ({ req, res, companyId, kb }) => {
    if (!kb.see(req.params.id)) return res.status(404).json(NOT_FOUND);
    const ids = kbase.subtreeIds(kb.pages, req.params.id);
    // Says nothing about why: that would give away the hidden page.
    if (!ids.every(kb.see)) return res.status(403).json({ error: "You can't delete this one. Ask an admin to do it" });
    await kbase.deletePages(companyId, ids);
    recheckKnowledgeRooms(ids);
    emitKnowledgeTree(companyId);
    res.status(204).end();
  }));

  /** Trashed pages judged as if they were back, so a private one stays unknown. */
  const loadTrash = async (companyId: string, kb: KnowledgeContext) => {
    const gone = await kbase.trashedPages(companyId);
    const after = kbase.audiences([...kb.pages, ...gone], kb.groups);
    return { gone, see: (id: string) => after.has(id) && kbase.canSee(after.get(id), kb.viewer) };
  };

  app.get("/api/knowledge/trash", ...guarded("edit", "Failed to load the Trash", async ({ res, companyId, kb }) => {
    await kbase.purgeExpired(companyId);
    const { gone, see } = await loadTrash(companyId, kb);
    res.json(kbase.trashRoots(gone).filter((p) => see(p.id)).map((p) => ({
      id: p.id, title: p.title, icon: p.icon, deletedAt: p.deletedAt,
      inside: kbase.deletedWith(gone, p).filter((q) => see(q.id)).length - 1,
      from: p.parentId ? [...kb.pages, ...gone].find((q) => q.id === p.parentId)?.title ?? null : null,
    })));
  }));

  app.post("/api/knowledge/pages/:id/restore", ...guarded("edit", "Failed to restore the page", async ({ req, res, companyId, kb }) => {
    const { gone, see } = await loadTrash(companyId, kb);
    const root = gone.find((p) => p.id === req.params.id);
    const set = root ? kbase.deletedWith(gone, root) : [];
    if (!root || !set.every((p) => see(p.id))) return res.status(404).json(NOT_FOUND);
    if (root.parentId && !kb.audience.has(root.parentId)) {
      return res.status(409).json({ error: "The page it was in is in the Trash too. Restore that one first" });
    }
    await kbase.undeletePages(companyId, set.map((p) => p.id));
    emitKnowledgeTree(companyId);
    res.status(204).end();
  }));

  app.delete("/api/knowledge/trash/:id", ...guarded("delete", "Failed to delete the page", async ({ req, res, companyId, kb }) => {
    const { gone, see } = await loadTrash(companyId, kb);
    if (!gone.some((p) => p.id === req.params.id) || !see(req.params.id)) return res.status(404).json(NOT_FOUND);
    // Everything still inside goes too, including pages trashed before it.
    if (!kbase.subtreeIds(gone, req.params.id).every(see)) return res.status(403).json({ error: "You can't delete this one. Ask an admin to do it" });
    await kbase.destroyPage(companyId, req.params.id);
    res.status(204).end();
  }));

  // ── History ───────────────────────────────────────────────────────────────

  app.get("/api/knowledge/pages/:id/versions", ...guarded("edit", "Failed to load the history", async ({ req, res, companyId, kb }) => {
    if (!kb.see(req.params.id)) return res.status(404).json(NOT_FOUND);
    res.json(await kbase.listVersions(companyId, req.params.id));
  }));

  app.get("/api/knowledge/pages/:id/versions/:versionId", ...guarded("edit", "Failed to load that version", async ({ req, res, companyId, kb }) => {
    const row = kb.see(req.params.id) ? await kbase.getVersion(companyId, req.params.id, req.params.versionId) : undefined;
    if (!row) return res.status(404).json(NOT_FOUND);
    res.json(row);
  }));

  app.post("/api/knowledge/pages/:id/versions/:versionId/restore", ...guarded("edit", "Failed to restore that version", async ({ req, res, companyId, by, kb }) => {
    const { id, versionId } = req.params;
    const row = kb.see(id) ? await kbase.getVersion(companyId, id, versionId) : undefined;
    if (!row) return res.status(404).json(NOT_FOUND);
    await kbase.savePage(companyId, id, { title: row.title, icon: row.icon, coverUrl: row.coverUrl, contentHtml: row.contentHtml }, by, true);
    emitKnowledgeTree(companyId);
    emitKnowledgeSaved(id, by.id);
    res.status(204).end();
  }));

  // ── Templates ─────────────────────────────────────────────────────────────

  app.get("/api/knowledge/templates", ...guarded("view", "Failed to load the templates", async ({ res, companyId, kb }) => {
    // A template can be made from a limited page, so its words are for people
    // who make pages, not every reader.
    if (!kb.can.add && !kb.can.manage_templates) return res.json([]);
    res.json(await kbase.listTemplates(companyId));
  }));

  const templateFields = {
    name: z.string().trim().min(1).max(120), description: z.string().trim().max(200), icon: iconSchema, contentHtml: htmlSchema,
  };

  app.post("/api/knowledge/templates", ...guarded("manage_templates", "Failed to save the template", async ({ req, res, companyId, by }) => {
    const data = z.object({
      ...templateFields,
      description: templateFields.description.default(""), icon: templateFields.icon.default(null), contentHtml: templateFields.contentHtml.default(""),
    }).parse(req.body ?? {});
    res.status(201).json(await kbase.createTemplate(companyId, data, by));
  }));

  app.patch("/api/knowledge/templates/:id", ...guarded("manage_templates", "Failed to save the template", async ({ req, res, companyId }) => {
    const row = await kbase.updateTemplate(companyId, req.params.id, z.object(templateFields).partial().parse(req.body ?? {}));
    if (!row) return res.status(404).json({ error: "Template not found" });
    res.json(row);
  }));

  app.delete("/api/knowledge/templates/:id", ...guarded("manage_templates", "Failed to delete the template", async ({ req, res, companyId }) => {
    if (!(await kbase.deleteTemplate(companyId, req.params.id))) return res.status(404).json({ error: "Template not found" });
    res.status(204).end();
  }));

  // ── Files ─────────────────────────────────────────────────────────────────

  app.post("/api/knowledge/files", requireAuth, requireTeamMember, requirePermission(KNOWLEDGE_KEY, "edit"), upload.single("file"), ...guarded("edit", "Failed to upload the file", async ({ req, res, companyId, userId }) => {
    const file = (req as any).file as { originalname: string; buffer: Buffer; mimetype: string; size: number } | undefined;
    if (!file) return res.status(400).json({ error: "No file provided" });
    // Browsers send the name as UTF-8 bytes; multer reads them as latin1.
    const name = Buffer.from(file.originalname, "latin1").toString("utf8").slice(0, 300);
    const contentType = file.mimetype || "application/octet-stream";
    const objectPath = await objectStorage.uploadObjectEntity(file.buffer, contentType, companyId);
    const row = await kbase.addFile(companyId, { name, contentType, size: file.size, objectPath, uploadedById: userId });
    res.status(201).json({ url: `/api/knowledge/files/${row.id}`, name, contentType, size: file.size });
  }));

  app.get("/api/knowledge/files/:id", ...guarded("view", "Failed to open the file", async ({ req, res, companyId, userId, kb }) => {
    const file = await kbase.getFile(companyId, req.params.id);
    if (!file || !(await kbase.canOpenFile(kb, userId, file))) return res.status(404).json({ error: "File not found" });
    // Only pictures and PDFs open in the browser. Anything that could run as
    // a page of ours downloads instead.
    const inline = file.contentType === "application/pdf" || (/^image\//.test(file.contentType) && !/svg/i.test(file.contentType));
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const object = await objectStorage.getObjectEntityFile(file.objectPath.replace(/^\/objects\/company\/[^/]+\//, "/objects/"));
      await objectStorage.downloadObject(object, res, 300);
    } catch (error) {
      if (!(error instanceof ObjectNotFoundError)) throw error;
      res.removeHeader("Content-Disposition");
      res.status(404).json({ error: "File not found" });
    }
  }));
}
