/**
 * Estimate statuses — the one list (estimates revamp §1.2).
 *
 * Status and lock are separate things. Status says where the estimate is in its
 * life; `isLocked` says whether it can be edited. The pill shows the status, the
 * padlock next to it shows the lock.
 *
 * Draft → Pricing → Review → Sent are working stages the estimator moves
 * between freely. Approved and Contract are owned by the two-stage lifecycle
 * (POST /approve, then /contract) because they set the project's estimate and
 * contract price — they are never set by a plain status change. Archived is
 * the end of the road for an estimate that didn't go ahead.
 *
 * Kept free of imports so server routes, client and tests can all use it.
 */

export type EstimateStatusTone = "neutral" | "action" | "warning" | "info" | "success";

export interface EstimateStatusDef {
  key: EstimateStatusKey;
  /** Title Case, as the pill shows it. */
  label: string;
  tone: EstimateStatusTone;
}

export const ESTIMATE_STATUSES = [
  { key: "draft", label: "Draft", tone: "neutral" },
  { key: "pricing", label: "Pricing", tone: "action" },
  { key: "review", label: "Review", tone: "warning" },
  { key: "sent", label: "Sent", tone: "info" },
  { key: "approved", label: "Approved", tone: "success" },
  { key: "contract", label: "Contracted", tone: "success" },
  { key: "archived", label: "Archived", tone: "neutral" },
] as const satisfies readonly { key: string; label: string; tone: EstimateStatusTone }[];

export type EstimateStatusKey = (typeof ESTIMATE_STATUSES)[number]["key"];

/** Statuses a person can pick from the pill. The rest have their own actions. */
export const WORKING_ESTIMATE_STATUSES: readonly EstimateStatusKey[] = ["draft", "pricing", "review", "sent"];

/** Older keys still in the database, read as their current name. */
const LEGACY_STATUS: Record<string, EstimateStatusKey> = {
  working: "pricing",
  locked: "draft",
  // Round 3 §5: some companies had an "Archive" status beside "Archived".
  // One value now (scripts/normalise-archived-status.ts fixes the rows).
  archive: "archived",
  contracted: "contract",
};

/**
 * Case, spaces and invisible characters never make a different status
 * (round 6 §9: "REVIEW", " Review", "Review\u200b" are all "review").
 */
export function normaliseStatusText(status: string | null | undefined): string {
  return (status ?? "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Lowercase, trimmed; legacy keys mapped. Unknown keys come back unchanged. */
export function canonicalEstimateStatus(status: string | null | undefined): string {
  const s = normaliseStatusText(status);
  if (!s) return "draft";
  return LEGACY_STATUS[s] ?? s;
}

/**
 * The status as everyone sees it (round 5 §4, §15) — chip, board column,
 * filter and status group all use this one answer.
 *
 * A legacy key ("locked", "working") that the company renamed in Field
 * Settings to one of the working stages reads as that stage: a company that
 * called its old "Locked" stage "Sent" sees those estimates as Sent, in the
 * Sent column, under the Sent filter. Only working stages are taken from a
 * name; Approved, Contract and Archived stay owned by the lifecycle.
 */
export function resolveEstimateStatusKey(
  status: string | null | undefined,
  options?: readonly { key: string; name?: string | null }[] | null,
): string {
  const raw = normaliseStatusText(status);
  const canonical = canonicalEstimateStatus(status);
  // Round 6 §9: not only legacy keys — any key that isn't one of the statuses
  // but whose Field Settings option is NAMED like a working stage ("REVIEW")
  // is that stage, so it never gets its own filter option or board column.
  const unknown = !ESTIMATE_STATUSES.some((st) => st.key === canonical);
  if (options && (raw in LEGACY_STATUS || unknown) && estimateLifecycle(canonical) === "draft") {
    const opt = options.find((o) => normaliseStatusText(o.key) === raw);
    const name = normaliseStatusText(opt?.name);
    const stage = name
      ? WORKING_ESTIMATE_STATUSES.find((k) => k === name || getEstimateStatus(k)?.label.toLowerCase() === name)
      : undefined;
    if (stage) return stage;
  }
  return canonical;
}

export function getEstimateStatus(status: string | null | undefined): EstimateStatusDef | null {
  const key = canonicalEstimateStatus(status);
  return (ESTIMATE_STATUSES as readonly EstimateStatusDef[]).find((s) => s.key === key) ?? null;
}

/**
 * Where the estimate is in the approve/contract lifecycle. Every working stage
 * (and any status a company added in Field Settings) counts as "draft" here.
 */
export type EstimateLifecycle = "draft" | "approved" | "contract" | "archived";

export function estimateLifecycle(status: string | null | undefined): EstimateLifecycle {
  const s = canonicalEstimateStatus(status);
  return s === "approved" || s === "contract" || s === "archived" ? s : "draft";
}

/** "in progress" → "In Progress". For statuses outside the list. */
export function titleCaseStatus(raw: string | null | undefined): string {
  return (raw ?? "")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

// ---------------------------------------------------------------------------
// Policies — the server routes enforce these, the UI uses them to hide or
// disable. One answer for both.
// ---------------------------------------------------------------------------

export type PolicyResult = { ok: true } | { ok: false; status: number; code: string; error: string };

export const DELETE_BLOCKED_MESSAGE =
  "Approved and Contracted estimates can't be deleted — only archived.";

/** Delete: admins only, and never an approved or contract estimate. */
export function estimateDeletePolicy(
  estimate: { status?: string | null },
  caller: { isAdmin: boolean },
): PolicyResult {
  const life = estimateLifecycle(estimate.status);
  if (life === "approved" || life === "contract") {
    return { ok: false, status: 403, code: "DELETE_APPROVED", error: DELETE_BLOCKED_MESSAGE };
  }
  if (!caller.isAdmin) {
    return { ok: false, status: 403, code: "ADMIN_ONLY", error: "Only an admin can delete an estimate." };
  }
  return { ok: true };
}

export const UNLOCK_REASON_MIN = 3;

/**
 * Unlock: admins only, with a reason (it goes to the activity log). A contract
 * is never unlocked here — its lock belongs to the lifecycle and comes off
 * only through Revert to Approved.
 */
export function estimateUnlockPolicy(
  estimate: { status?: string | null },
  caller: { isAdmin: boolean },
  reason: unknown,
): PolicyResult {
  if (estimateLifecycle(estimate.status) === "contract") {
    return {
      ok: false,
      status: 409,
      code: "USE_LIFECYCLE_ENDPOINT",
      error: "This estimate is locked as the signed contract. Use “Revert to Approved” to unlock it.",
    };
  }
  if (!caller.isAdmin) {
    return { ok: false, status: 403, code: "ADMIN_ONLY", error: "Only an admin can unlock an estimate." };
  }
  if (typeof reason !== "string" || reason.trim().length < UNLOCK_REASON_MIN) {
    return { ok: false, status: 400, code: "REASON_REQUIRED", error: "Say why you're unlocking it." };
  }
  return { ok: true };
}

/**
 * A plain status change (PATCH). Approve and Mark as Contract have their own
 * actions; an approved or contract estimate steps back only through Revert,
 * which also clears the project's contract price.
 */
export function estimateStatusChangePolicy(
  current: string | null | undefined,
  target: string | null | undefined,
): PolicyResult {
  const from = estimateLifecycle(current);
  const to = estimateLifecycle(target);
  if (canonicalEstimateStatus(current) === canonicalEstimateStatus(target)) return { ok: true };
  // Archived is read-only: only Restore (POST /restore) brings it back.
  if (from === "archived") {
    return {
      ok: false,
      status: 409,
      code: "ESTIMATE_ARCHIVED",
      error: "This estimate is archived. Use Restore to bring it back.",
    };
  }
  if (to === "approved" || to === "contract") {
    if (from === to) return { ok: true };
    return {
      ok: false,
      status: 409,
      code: "USE_LIFECYCLE_ENDPOINT",
      error: "Use the Approve or Mark as Contract action to change this estimate's status.",
    };
  }
  // Archiving a signed contract stays allowed (it's board metadata; the lock
  // and the frozen price stay put). Stepping it back to a working stage isn't.
  if (from === "contract" && to !== "archived") {
    return {
      ok: false,
      status: 409,
      code: "USE_LIFECYCLE_ENDPOINT",
      error: "This estimate is the signed contract. Revert it to Approved first.",
    };
  }
  if (from === "approved" && to === "draft") {
    return {
      ok: false,
      status: 409,
      code: "USE_LIFECYCLE_ENDPOINT",
      error: "This estimate is approved. Use “Revert to Draft” to take it back.",
    };
  }
  return { ok: true };
}

// ── Archived = read-only (revamp round 2 §9) ──────────────────────────────
// An archived estimate takes no writes — lines, groups, moves, undo, pricing,
// status — until it is restored. Separate from the padlock: Restore puts the
// status back, it doesn't touch the lock.

export const ARCHIVED_READ_ONLY_CODE = "ESTIMATE_ARCHIVED";
export const ARCHIVED_READ_ONLY_MESSAGE =
  "This estimate is archived and read-only. Restore it to make changes.";

export function isArchivedEstimate(status: string | null | undefined): boolean {
  return estimateLifecycle(status) === "archived";
}

/**
 * Round 3 §1: a write to a read-only estimate — archived, or locked (which a
 * contract always is) — answers 423 Locked, with a clear message.
 */
export const ESTIMATE_READ_ONLY_STATUS = 423;
export const LOCKED_READ_ONLY_CODE = "ESTIMATE_LOCKED";

/** The code for a storage refusal message: archived or locked. */
export function estimateWriteRefusalCode(message: string | null | undefined): string {
  return message === ARCHIVED_READ_ONLY_MESSAGE ? ARCHIVED_READ_ONLY_CODE : LOCKED_READ_ONLY_CODE;
}

/** Thrown by storage for a write to an archived estimate; routes answer 423. */
export class EstimateArchivedError extends Error {
  readonly status = 423;
  readonly code = ARCHIVED_READ_ONLY_CODE;
  constructor() {
    super(ARCHIVED_READ_ONLY_MESSAGE);
    this.name = "EstimateArchivedError";
  }
}

export function assertEstimateNotArchived(estimate: { status?: string | null } | null | undefined): void {
  if (estimate && isArchivedEstimate(estimate.status)) throw new EstimateArchivedError();
}

/**
 * True for the errors storage throws when an estimate refuses a write —
 * locked or archived. Routes turn these into 423s instead of 500s.
 */
export function isEstimateWriteRefusal(message: string | null | undefined): boolean {
  return !!message && (message.includes("locked estimate") || message === ARCHIVED_READ_ONLY_MESSAGE);
}

/**
 * Where Restore takes an archived estimate: the status it had when it was
 * archived (recorded on the "archived" activity), else Draft. Approved and
 * Contract come back too — the lock and the contract price were never touched.
 */
export function restoreTargetStatus(previous: string | null | undefined): string {
  if (!previous || isArchivedEstimate(previous)) return "draft";
  return previous;
}

/** Restore is admin-only and only means something on an archived estimate. */
export function estimateRestorePolicy(
  estimate: { status?: string | null },
  caller: { isAdmin: boolean },
): PolicyResult {
  if (!isArchivedEstimate(estimate.status)) {
    return { ok: false, status: 409, code: "NOT_ARCHIVED", error: "This estimate isn't archived." };
  }
  if (!caller.isAdmin) {
    return { ok: false, status: 403, code: "ADMIN_ONLY", error: "Only an admin can restore an archived estimate." };
  }
  return { ok: true };
}

// ── Approve is deliberate (round 3 §3) ────────────────────────────────────
// Admins only, and only from Review: the estimate has been checked before it
// becomes the project's contract basis. The UI disables the button with the
// same words; the route refuses with them.

export const APPROVE_NEEDS_REVIEW_MESSAGE = "Move to Review to approve";

/**
 * Round 9b §4.4: Approve reads the NORMALISED status — the same answer the
 * chip, board and filters give (resolveEstimateStatusKey) — so an estimate
 * whose stored key reads as Review ("REVIEW", or a Field Settings option
 * named Review) can be approved, not only the literal "review".
 */
export function estimateApprovePolicy(
  estimate: { status?: string | null },
  caller: { isAdmin: boolean },
  statusOptions?: readonly { key: string; name?: string | null }[] | null,
): PolicyResult {
  const s = resolveEstimateStatusKey(estimate.status, statusOptions);
  if (s === "contract") {
    return { ok: false, status: 409, code: "ALREADY_CONTRACT", error: "This estimate is locked as the contract. Revert it to Approved first." };
  }
  if (s === "archived") {
    return { ok: false, status: 409, code: ARCHIVED_READ_ONLY_CODE, error: ARCHIVED_READ_ONLY_MESSAGE };
  }
  if (!caller.isAdmin) {
    return { ok: false, status: 403, code: "ADMIN_ONLY", error: "Only an admin can approve an estimate." };
  }
  if (s !== "review") {
    return { ok: false, status: 409, code: "NEEDS_REVIEW", error: `${APPROVE_NEEDS_REVIEW_MESSAGE}.` };
  }
  return { ok: true };
}

/**
 * Round 6 §8: the one answer for "is this estimate's lock shut" — the header's
 * lock chip and the list / board padlock both read it, so they can't disagree.
 * contract: the signed contract (Locked); archived: Read-only; locked: the
 * padlock is shut; unlocked: open.
 */
export type EstimateLockState = "contract" | "archived" | "locked" | "unlocked";
export function estimateLockState(e: { isLocked?: boolean | null; status?: string | null }): EstimateLockState {
  const life = estimateLifecycle(e.status);
  if (life === "contract") return "contract";
  if (life === "archived") return "archived";
  return e.isLocked === true ? "locked" : "unlocked";
}

/**
 * Round 9b §4.6: the estimate a project page shows when nobody has picked one
 * — the same order the client portal uses (server/clientProjections.ts):
 * the contract estimate, else an approved one, else the latest working
 * (non-archived) estimate, else the first. Statuses are read the normalised
 * way, so "Contracted" or a legacy "contracted" count as the contract.
 */
export function pickCurrentEstimate<T extends { id: string; status?: string | null; version?: number | null; updatedAt?: string | Date | null; createdAt?: string | Date | null }>(
  estimates: readonly T[],
): T | null {
  if (estimates.length === 0) return null;
  const byLife = (life: EstimateLifecycle) => estimates.filter((e) => estimateLifecycle(e.status) === life);
  const latest = (list: readonly T[]) =>
    list.slice().sort((a, b) => {
      const v = (b.version ?? 0) - (a.version ?? 0);
      if (v !== 0) return v;
      const t = (x: T) => new Date((x.updatedAt ?? x.createdAt ?? 0) as any).getTime() || 0;
      return t(b) - t(a);
    })[0] ?? null;
  return latest(byLife("contract")) ?? latest(byLife("approved")) ?? latest(byLife("draft")) ?? estimates[0];
}
