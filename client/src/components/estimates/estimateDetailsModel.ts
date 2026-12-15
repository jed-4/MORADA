/**
 * Round 5 §30–31: the Details tab's and lock chip's pure helpers (tested in
 * __tests__/estimate-details.test.ts).
 */
import { estimateLifecycle } from "@shared/estimateStatus";
import { formatAuDateTime } from "@shared/estimateDates";

/** The one-line note on a read-only estimate (or null when editable). */
export function readOnlyNote(estimate: { status?: string | null; isLocked?: boolean | null }): string | null {
  const life = estimateLifecycle(estimate.status);
  if (life === "archived") return "Archived — restore it to edit.";
  if (life === "contract") return "Locked — the signed contract. Revert to Approved is in the ⋮ menu.";
  if (estimate.isLocked || life === "approved") return "Locked — unlock to edit";
  return null;
}

/** Percent text → number, or null when it isn't one (blank = 0). */
export function parsePercent(text: string): number | null {
  const t = text.replace(/%/g, "").trim();
  if (t === "") return 0;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 1000 ? Math.round(n * 100) / 100 : null;
}

/** "Locked by Jed Smith · Tue 15 Dec 2026 · 2:04 PM" (or just "Locked"). */
export function lockedByLine(by?: string | null, at?: string | Date | null): string {
  const when = at ? formatAuDateTime(at) : "";
  if (by && when) return `Locked by ${by} · ${when}`;
  if (by) return `Locked by ${by}`;
  if (when) return `Locked ${when}`;
  return "Locked";
}

