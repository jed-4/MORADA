/**
 * The client portal's view of a defect (DEFECTS-PLAN PR 3) — pure, so it can
 * be tested without a database. server/services/defectClient.ts serves it.
 */
import {
  CLIENT_DEFECT_STAGE_LABELS,
  clientCanMarkDone,
  clientDefectStage,
  effectiveResponsible,
  defectRef,
  isDefectOverdue,
  type ClientDefectStage,
} from "./defects";
import { splitHandoverPhotos } from "./defectTrades";

type Photo = { url: string; name?: string; type?: string; kind?: string };

/**
 * Per-project client access to Defects (projects.client_defect_access).
 * Steps up: none → view → report. The client role's portal.defects ticks are
 * the ceiling; this is the per-job switch, and it starts at none.
 */
export const CLIENT_DEFECT_ACCESS = ["none", "view", "report"] as const;
export type ClientDefectAccess = (typeof CLIENT_DEFECT_ACCESS)[number];

export const CLIENT_DEFECT_ACCESS_LABELS: Record<ClientDefectAccess, { label: string; short: string; hint: string }> = {
  none: { label: "No access", short: "Off", hint: "The client doesn't see Defects on this job." },
  view: { label: "See defects you show them", short: "Can view", hint: "Only defects set Visible to client. They can mark their own done." },
  report: { label: "See and report issues", short: "Can report", hint: "As above, and they can report new issues with photos." },
};

/** Anything unknown or missing reads as none. */
export function normaliseClientDefectAccess(v: unknown): ClientDefectAccess {
  return v === "view" || v === "report" ? v : "none";
}
export const clientDefectAccessAllowsView = (v: unknown) => normaliseClientDefectAccess(v) !== "none";
export const clientDefectAccessAllowsReport = (v: unknown) => normaliseClientDefectAccess(v) === "report";

/** "After" photos only once it's fixed — before that they're work in progress. */
export const clientShowsAfterPhotos = (stage: string) => stage === "fixed" || stage === "closed";

const isImage = (p: Photo) => (p.type ?? "").startsWith("image") || /\.(jpe?g|png|heic|webp|gif)$/i.test(p.name ?? p.url);

export interface ClientDefectView {
  id: string;
  ref: string;
  title: string;
  description: string | null;
  location: string | null;
  stage: ClientDefectStage;
  stageLabel: string;
  dueDate: string | null;
  overdue: boolean;
  closedAt: string | null;
  createdAt: string;
  /** They reported it. */
  raisedByClient: boolean;
  /** They're the one fixing it. */
  yours: boolean;
  canMarkDone: boolean;
  before: string[];
  after: string[];
}

export function clientPhotoUrl(projectId: string, defectId: string, index: number) {
  return `/api/projects/${projectId}/client-defects/${defectId}/photos/${index}`;
}

/** "After" photos only once it's fixed — before that they're work in progress. */
const showsAfter = (stage: string) => stage === "fixed" || stage === "closed";

/** The fields the projection reads — a defects row has all of them. */
export interface ClientProjectable {
  id: string;
  projectId: string;
  number: number | null;
  defectNumber?: string | null;
  title: string;
  description: string | null;
  location: string | null;
  stage: string;
  dueDate: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  raisedByClient: boolean;
  responsible: string | null;
  assignedContactId: string | null;
  attachments: unknown;
}

/**
 * What a client login receives for one defect. Built field by field from an
 * allow-list, so nothing internal (trade, checker, notes, backcharge) can ride
 * along when the defects table grows.
 */
export function toClientDefect(d: ClientProjectable, now: Date = new Date()): ClientDefectView {
  const photos = ((Array.isArray(d.attachments) ? d.attachments : []) as Photo[])
    .map((p, i) => ({ ...p, i }))
    .filter(isImage);
  const { before, after } = splitHandoverPhotos(photos);
  const stage = clientDefectStage(d.stage);
  return {
    id: d.id,
    ref: defectRef(d),
    title: d.title,
    description: d.description,
    location: d.location,
    stage,
    stageLabel: CLIENT_DEFECT_STAGE_LABELS[stage],
    dueDate: d.dueDate?.toISOString() ?? null,
    overdue: isDefectOverdue({ stage: d.stage, dueDate: d.dueDate }, now),
    closedAt: d.closedAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    raisedByClient: d.raisedByClient,
    yours: effectiveResponsible(d) === "client",
    canMarkDone: clientCanMarkDone(d),
    before: before.map((p) => clientPhotoUrl(d.projectId, d.id, p.i)),
    after: clientShowsAfterPhotos(d.stage) ? after.map((p) => clientPhotoUrl(d.projectId, d.id, p.i)) : [],
  };
}

