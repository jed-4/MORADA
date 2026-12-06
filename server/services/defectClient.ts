/**
 * Defects in the client portal (DEFECTS-PLAN-2026-12-03, PR 3).
 *
 *  - A client sees only defects the builder made visible (clientVisible), plus
 *    any they reported or are fixing (those are forced visible).
 *  - What they get is a projection: ref, title, description, room, a plain
 *    stage (Logged → Being fixed → Fixed → Closed), due date, photos. Never a
 *    trade name, the checker, comments, events, backcharges or money.
 *  - "Report an issue" creates an Open defect with raisedByClient; the checker
 *    (or the project's owner) is told.
 *  - "Mark done" on the client's own defects moves it to Fixed – to check. The
 *    team still closes it.
 *  - Clients hear back only on Fixed / Closed, and only for defects they
 *    reported or are fixing.
 *
 * Every route is behind clientAccessGate (portal.defects + project granted),
 * then the job's own switch (projects.client_defect_access: none → view →
 * report, default none); this file still scopes every query by company +
 * project + visibility.
 */
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { defects, defectPhotoSchema, projects, userProjectAccess, users, type Defect } from "@shared/schema";
import {
  clientCanMarkDone,
  effectiveResponsible,
  formatDefectRef,
  transitionSideEffects,
} from "@shared/defects";
import {
  CLIENT_DEFECT_ACCESS,
  clientDefectAccessAllowsReport,
  clientDefectAccessAllowsView,
  clientShowsAfterPhotos,
  normaliseClientDefectAccess,
  toClientDefect,
  type ClientDefectAccess,
} from "@shared/defectClientView";
import { notifyDefectUsers } from "../utils/domainNotifications";
import { DefectError, createDefect, listLocations, logEvent, watcherIds } from "./defects";

type Actor = { id: string | null; name: string; companyId: string };
type Photo = { url: string; name?: string; type?: string; kind?: string };
export type { ClientDefectView } from "@shared/defectClientView";

/** Visible to the client: switched on, or forced (reported by / fixed by the client). */
const visibleToClient = () =>
  or(eq(defects.clientVisible, true), eq(defects.raisedByClient, true), eq(defects.responsible, "client"));

const isImage = (p: Photo) => (p.type ?? "").startsWith("image") || /\.(jpe?g|png|heic|webp|gif)$/i.test(p.name ?? p.url);

async function ownedProject(companyId: string, projectId: string) {
  const [p] = await db.select({ id: projects.id, ownerId: projects.ownerId, clientDefectAccess: projects.clientDefectAccess })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.companyId, companyId))).limit(1);
  if (!p) throw new DefectError(404, "Project not found");
  return p;
}

/**
 * The per-project gate (projects.client_defect_access). Starts at none: until
 * the builder steps it up, a client gets nothing — not the list, not a photo,
 * not Mark done, not Report an issue. 404 so a closed job looks like no job.
 */
async function projectForClient(companyId: string, projectId: string, need: "view" | "report") {
  const p = await ownedProject(companyId, projectId);
  const canView = clientDefectAccessAllowsView(p.clientDefectAccess);
  const ok = need === "report" ? clientDefectAccessAllowsReport(p.clientDefectAccess) : canView;
  if (!ok) {
    if (need === "report" && canView) throw new DefectError(403, "Your builder hasn't turned on reporting for this job");
    throw new DefectError(404, "Defects aren't shared on this job");
  }
  return p;
}

/** Team: read and set the per-project client access level. */
export const clientDefectAccessSchema = z.object({ access: z.enum(CLIENT_DEFECT_ACCESS) });

export async function getClientDefectAccess(companyId: string, projectId: string): Promise<{ access: ClientDefectAccess }> {
  const p = await ownedProject(companyId, projectId);
  return { access: normaliseClientDefectAccess(p.clientDefectAccess) };
}

export async function setClientDefectAccess(companyId: string, projectId: string, access: ClientDefectAccess) {
  const p = await ownedProject(companyId, projectId);
  await db.update(projects).set({ clientDefectAccess: access, updatedAt: new Date() })
    .where(and(eq(projects.id, p.id), eq(projects.companyId, companyId)));
  return { access };
}

async function visibleDefect(companyId: string, projectId: string, defectId: string): Promise<Defect> {
  const [d] = await db.select().from(defects)
    .where(and(
      eq(defects.id, defectId), eq(defects.projectId, projectId), eq(defects.companyId, companyId), visibleToClient(),
    )).limit(1);
  if (!d) throw new DefectError(404, "Defect not found");
  return d;
}

/**
 * Rooms / areas for "Report an issue": names and paths only ("Level 1 ›
 * Kitchen"), in the team's order. Read-only: clients can't add rooms.
 */
export async function listClientLocations(companyId: string, projectId: string) {
  await projectForClient(companyId, projectId, "report");
  const rows = await listLocations(companyId, projectId);
  return rows.map((l) => ({ id: l.id, path: l.path }));
}

export async function listClientDefects(companyId: string, projectId: string) {
  const project = await projectForClient(companyId, projectId, "view");
  const rows = await db.select().from(defects)
    .where(and(eq(defects.projectId, projectId), eq(defects.companyId, companyId), visibleToClient()))
    .orderBy(desc(defects.number));
  const now = new Date();
  const items = rows.map((d) => toClientDefect(d, now));
  return {
    items,
    /** What the job allows: "view" or "report" (never "none" — that's a 404). */
    access: normaliseClientDefectAccess(project.clientDefectAccess),
    counts: {
      total: items.length,
      open: items.filter((i) => i.stage !== "closed").length,
      yoursToDo: items.filter((i) => i.canMarkDone).length,
    },
  };
}

/** Object path of a visible defect's photo, or null. After photos only once fixed. */
export async function clientDefectPhotoPath(companyId: string, projectId: string, defectId: string, index: number) {
  if (!Number.isInteger(index) || index < 0) return null;
  const project = await projectForClient(companyId, projectId, "view").catch(() => null);
  if (!project) return null;
  const d = await visibleDefect(companyId, projectId, defectId).catch(() => null);
  if (!d) return null;
  const p = ((Array.isArray(d.attachments) ? d.attachments : []) as Photo[])[index];
  if (!p || !isImage(p) || !p.url.startsWith(`/objects/company/${companyId}/`)) return null;
  if ((p.kind === "after" || p.kind === "trade") && !clientShowsAfterPhotos(d.stage)) return null;
  return p.url;
}

export const clientReportSchema = z.object({
  title: z.string().trim().max(300).optional(),
  description: z.string().trim().min(1, "Say what's wrong").max(5000),
  location: z.string().trim().max(500).nullable().optional(),
  locationId: z.string().nullable().optional(),
  photos: z.array(defectPhotoSchema).max(10).optional(),
  clientRequestId: z.string().trim().min(1).max(120).optional(),
});

/** Client's "Report an issue": an Open defect, raised by the client, visible to them. */
export async function reportClientDefect(params: {
  companyId: string;
  projectId: string;
  actor: Actor;
  body: z.infer<typeof clientReportSchema>;
}) {
  const { companyId, projectId, actor, body } = params;
  await projectForClient(companyId, projectId, "report");
  const firstLine = body.description.split("\n")[0].trim();
  const { defect } = await createDefect({
    companyId,
    projectId,
    actor,
    fromClient: true,
    body: {
      title: body.title?.trim() || (firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine),
      description: body.description,
      location: body.location ?? null,
      locationId: body.locationId ?? null,
      type: "client",
      // Photos the client takes are "before" photos.
      photos: (body.photos ?? []).map((p) => ({ ...p, kind: "before" as const })),
      clientRequestId: body.clientRequestId,
    },
  });
  const [row] = await db.select().from(defects).where(eq(defects.id, defect.id)).limit(1);
  return toClientDefect(row);
}

/** Client's "Mark done" on a defect they're fixing → Fixed – to check. */
export async function clientMarkDone(params: { companyId: string; projectId: string; defectId: string; actor: Actor }) {
  const { companyId, projectId, defectId, actor } = params;
  await projectForClient(companyId, projectId, "view");
  const d = await visibleDefect(companyId, projectId, defectId);
  if (!clientCanMarkDone(d)) {
    throw new DefectError(409, effectiveResponsible(d) === "client" ? "This one's already marked done" : "Your builder is fixing this one");
  }
  const now = new Date();
  const updated = await db.update(defects)
    .set({ stage: "fixed", ...transitionSideEffects("fixed", actor, now), updatedAt: now })
    .where(and(eq(defects.id, d.id), eq(defects.stage, d.stage)))
    .returning();
  if (!updated.length) throw new DefectError(409, "This defect just changed — reload and try again");
  await logEvent(companyId, d.id, "client_marked_done", actor, { from: d.stage, to: "fixed" });
  // Team: the checker and watchers.
  const to = Array.from(new Set([d.ownerUserId, ...(await watcherIds(d.id))].filter((x): x is string => !!x)));
  if (to.length) {
    void notifyDefectUsers({
      userIds: to, companyId, projectId, defectId: d.id, actorUserId: actor.id,
      title: `${formatDefectRef(d.number)} marked done by the client`,
      message: `${actor.name} marked "${d.title}" done — check and close it`,
    });
  }
  return toClientDefect(updated[0]);
}

/**
 * After a team stage move: tell the client when one of THEIR defects (they
 * reported it, or they're fixing it) is Fixed or Closed. Clients are never
 * watchers, so this is the only defect notification they get.
 */
export async function notifyClientOfStage(params: {
  companyId: string;
  defect: Pick<Defect, "id" | "projectId" | "number" | "title" | "raisedByClient" | "createdBy" | "responsible" | "assignedContactId">;
  to: string;
  actorUserId: string | null;
}) {
  const { companyId, defect: d, to } = params;
  if (to !== "fixed" && to !== "closed") return;
  const isTheirs = d.raisedByClient || effectiveResponsible(d) === "client";
  if (!isTheirs) return;
  // Nothing to tell them about on a job where Defects are closed to the client.
  const [proj] = await db.select({ access: projects.clientDefectAccess }).from(projects)
    .where(and(eq(projects.id, d.projectId), eq(projects.companyId, companyId))).limit(1);
  if (!proj || !clientDefectAccessAllowsView(proj.access)) return;
  // A client fixing it marked it done themselves — no need to tell them it's fixed.
  if (to === "fixed" && effectiveResponsible(d) === "client") return;
  try {
    const recipients = new Set<string>();
    if (d.raisedByClient && d.createdBy) recipients.add(d.createdBy);
    if (effectiveResponsible(d) === "client") {
      const rows = await db.select({ id: users.id }).from(userProjectAccess)
        .innerJoin(users, eq(users.id, userProjectAccess.userId))
        .where(and(
          eq(userProjectAccess.projectId, d.projectId), eq(users.companyId, companyId), eq(users.userCategory, "client"),
        ));
      for (const r of rows) recipients.add(r.id);
    }
    // Only real client logins on this project (createdBy may have left).
    const ids = Array.from(recipients);
    if (!ids.length) return;
    const ok = await db.select({ id: users.id }).from(users)
      .where(and(inArray(users.id, ids), eq(users.companyId, companyId), eq(users.userCategory, "client")));
    if (!ok.length) return;
    const ref = formatDefectRef(d.number);
    await notifyDefectUsers({
      userIds: ok.map((r) => r.id), companyId, projectId: d.projectId, defectId: d.id, actorUserId: params.actorUserId,
      title: to === "closed" ? `${ref} closed` : `${ref} fixed`,
      message: to === "closed" ? `"${d.title}" is done and closed off` : `"${d.title}" has been fixed — your builder is checking it`,
    });
  } catch (err) {
    console.error("[defects] client stage notify failed:", err);
  }
}
