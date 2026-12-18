/** Moved to shared/ so the server sums hours by the same rule. */
export * from "@shared/labourRules";

/** r10 §3: the insert row's No. men / Hours: "2" → 2; "" or junk → the fallback; never negative. */
export function insertRowNumber(raw: string, fallback: number): number {
  const n = Number(String(raw).replace(/,/g, "").trim());
  return raw.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : fallback;
}
