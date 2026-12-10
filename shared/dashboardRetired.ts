// Business dashboard widgets retired in the Dec 2026 picker rebuild, and what
// replaces each. Saved layouts are fixed up when a view opens: the retired
// widget is swapped in place (same spot, same width) for its replacement, or
// dropped if the replacement is already on that view.

export const RETIRED_WIDGETS: Record<string, { to: string; note: string }> = {
  businessCashFlow: { to: "businessFinancials", note: "Cash Flow is now part of Financial Summary." },
  businessCashflowForecast: { to: "businessFinancials", note: "Cashflow Forecast is now part of Financial Summary." },
  businessPnL: { to: "businessFinancials", note: "Profit & Loss is now part of Financial Summary." },
  businessFleetDue: { to: "businessAlerts", note: "Vehicles & Assets Due is now part of Alerts & Reminders." },
};

const TITLES: Record<string, string> = {
  businessFinancials: "Financial Summary",
  businessAlerts: "Alerts & Reminders",
};

interface W {
  id: string;
  type: string;
  title?: string;
}

export function migrateRetiredWidgets<T extends W>(widgets: T[]): { widgets: T[]; notes: string[]; changed: boolean } {
  const present = new Set(widgets.map((w) => w.type));
  const notes: string[] = [];
  const out: T[] = [];
  for (const w of widgets) {
    const r = RETIRED_WIDGETS[w.type];
    if (!r) {
      out.push(w);
      continue;
    }
    if (!notes.includes(r.note)) notes.push(r.note);
    if (present.has(r.to)) continue; // already on the view: drop
    present.add(r.to);
    out.push({ ...w, type: r.to, title: TITLES[r.to] ?? w.title, config: {} } as T);
  }
  return { widgets: out, notes, changed: notes.length > 0 };
}
