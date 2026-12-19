/**
 * The estimate's view tabs, and how a quantity reads.
 *
 * The Client tab's document is shared/proposalEstimateModel.ts — the same one
 * the proposal PDF is drawn from.
 */

// Round 9b: the Scope view is gone (estimates aren't shared with trades).
// The project's own Scope page is a different thing and is unchanged.
export type EstimateViewMode = "pricing" | "client";

export const ESTIMATE_VIEW_TABS: { id: EstimateViewMode; label: string; hint: string }[] = [
  { id: "pricing", label: "Pricing", hint: "" },
  { id: "client", label: "Client", hint: "" },
];

const UNIT_LABELS: Record<string, [string, string]> = {
  each: ["item", "items"],
  ea: ["item", "items"],
  item: ["item", "items"],
  m2: ["m²", "m²"],
  "m²": ["m²", "m²"],
  m3: ["m³", "m³"],
  "m³": ["m³", "m³"],
  lm: ["lm", "lm"],
  m: ["m", "m"],
  hr: ["hr", "hrs"],
  hrs: ["hr", "hrs"],
  hour: ["hr", "hrs"],
  day: ["day", "days"],
  set: ["set", "sets"],
  lot: ["lot", "lots"],
  week: ["week", "weeks"],
  weeks: ["week", "weeks"],
  month: ["month", "months"],
  months: ["month", "months"],
};

/**
 * "3 each", "19 m²", "2.5 hrs". Round 3 §19: no quantity reads "—".
 * Round 5 §23: the line's OWN unit, everywhere — "each" / "ea" stay what
 * was typed, never rewritten to "items" (that made one labour line read
 * "24 items" beside others reading "each"). Measurement and time units are
 * tidied (m2 → m², 1 hr / 2 hrs). No unit → the number alone.
 * `lineType` is kept for callers; it no longer changes the answer.
 */
export function formatQty(quantity: number | null | undefined, unitType: string | null | undefined, _lineType?: string | null): string {
  const q = Number(quantity ?? 0);
  if (!Number.isFinite(q) || q === 0) return "—";
  const n = Number.isInteger(q) ? String(q) : String(Math.round(q * 100) / 100);
  const key = String(unitType ?? "").trim();
  if (!key) return n;
  const labels = UNIT_LABELS[key.toLowerCase()];
  if (!labels || labels[1] === "items") return `${n} ${key}`;
  return `${n} ${q === 1 ? labels[0] : labels[1]}`;
}
