// Alerts & Reminders widget (Business → Overview). Pure, so it can be tested.
//
// The route gathers each source (assets, licences, insurances, invoices,
// claims, bills, variations, tasks, reminders) into AlertItems; this decides
// what shows, in which group, with what label, and hides what this person
// snoozed or dismissed.
//
// Urgent: overdue / expired, due today, or flagged urgent by its source
// (a variation unsigned 10+ days). Coming up: due within the lookahead the
// widget asks for. Server always sends the widest window (30 days); the
// widget filters to its own lookahead and categories.
//
// MONEY: amountCents is only kept for a user with the financial permission.

export type AlertCategory = "assets" | "money" | "variations" | "compliance" | "tasks";
export const ALERT_CATEGORIES: AlertCategory[] = ["assets", "money", "variations", "compliance", "tasks"];
export const ALERT_MAX_LOOKAHEAD = 30;

export interface AlertItem {
  /** Stable id: "<source>:<row id>". */
  key: string;
  category: AlertCategory;
  /** e.g. "asset_compliance", "client_invoice" — picks the icon. */
  source: string;
  title: string;
  context: string;
  /** YYYY-MM-DD; null = no date (always shown, e.g. bills to approve). */
  due: string | null;
  /** How the label reads: "due" (5d overdue / in 5d) or "expires" (Expired 5d ago / Expires in 5d) or "waiting" (Waiting 5d). */
  verb: "due" | "expires" | "waiting";
  /** For "waiting": days it has waited. */
  waitingDays?: number;
  urgent?: boolean;
  /** Overrides the worked-out label (e.g. "1,200 km over" for a meter service). */
  labelText?: string;
  /** Inc GST — what's owed / payable. */
  amountCents?: number | null;
  /** Ex GST, where the source has one (variations, bills). The widget shows
   *  this when the dashboard's GST switch is on ex; without it the inc figure
   *  shows, labelled inc GST. */
  amountExCents?: number | null;
  href: string;
}

export interface AlertRow extends Omit<AlertItem, "amountCents" | "amountExCents"> {
  urgent: boolean;
  /** Days from today to due (negative = overdue). Null with no date. */
  days: number | null;
  label: string;
  amountCents?: number;
  amountExCents?: number;
}

export interface AlertState {
  alertKey: string;
  fingerprint: string | null;
  snoozedUntil: Date | string | null;
  dismissedAt: Date | string | null;
}

export interface AlertsResponse {
  canMoney: boolean;
  today: string;
  rows: AlertRow[];
}

const DAY = 86_400_000;
export function daysBetweenKeys(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / DAY);
}

/** What the alert was about — a dismiss only holds while this stays the same. */
export const alertFingerprint = (i: Pick<AlertItem, "due">) => i.due ?? "";

export function labelFor(verb: AlertItem["verb"], days: number | null, waitingDays?: number): string {
  if (verb === "waiting") return `Waiting ${waitingDays ?? 0}d`;
  if (days == null) return "";
  if (verb === "expires") {
    if (days < 0) return `Expired ${-days}d ago`;
    if (days === 0) return "Expires today";
    return `Expires in ${days}d`;
  }
  if (days < 0) return `${-days}d overdue`;
  if (days === 0) return "Due today";
  return `In ${days}d`;
}

export function isHidden(item: Pick<AlertItem, "key" | "due">, state: AlertState | undefined, now: Date): boolean {
  if (!state) return false;
  if (state.snoozedUntil && new Date(state.snoozedUntil).getTime() > now.getTime()) return true;
  if (state.dismissedAt && (state.fingerprint ?? "") === alertFingerprint(item)) return true;
  return false;
}

export function buildAlerts(
  items: AlertItem[],
  opts: { today: string; now: Date; canMoney: boolean; states: AlertState[]; lookahead?: number },
): AlertsResponse {
  const lookahead = opts.lookahead ?? ALERT_MAX_LOOKAHEAD;
  const byKey = new Map(opts.states.map((s) => [s.alertKey, s]));
  const seen = new Set<string>();
  const rows: AlertRow[] = [];
  for (const it of items) {
    if (seen.has(it.key)) continue;
    seen.add(it.key);
    if (isHidden(it, byKey.get(it.key), opts.now)) continue;
    const days = it.due ? daysBetweenKeys(opts.today, it.due) : null;
    if (days != null && days > lookahead && !it.urgent) continue;
    const urgent = !!it.urgent || (days != null && days <= 0);
    const { amountCents, amountExCents, ...rest } = it;
    const row: AlertRow = { ...rest, urgent, days, label: it.labelText ?? labelFor(it.verb, days, it.waitingDays) };
    if (opts.canMoney && amountCents != null) row.amountCents = amountCents;
    if (opts.canMoney && amountExCents != null) row.amountExCents = amountExCents;
    rows.push(row);
  }
  // Urgent first (most overdue first), then soonest.
  rows.sort((a, b) => {
    if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
    const da = a.days ?? (a.verb === "waiting" ? -(a.waitingDays ?? 0) : 0);
    const db = b.days ?? (b.verb === "waiting" ? -(b.waitingDays ?? 0) : 0);
    return da - db || a.title.localeCompare(b.title);
  });
  return { canMoney: opts.canMoney, today: opts.today, rows };
}

/** The amount to show for a row on this GST basis. Ex falls back to inc
 *  (labelled so) when the source has no ex figure, e.g. an invoice balance. */
export function alertAmount(
  row: Pick<AlertRow, "amountCents" | "amountExCents">,
  basis: "ex" | "inc",
): { cents: number; basis: "ex" | "inc" } | null {
  if (basis === "ex" && row.amountExCents != null) return { cents: row.amountExCents, basis: "ex" };
  if (row.amountCents != null) return { cents: row.amountCents, basis: "inc" };
  if (row.amountExCents != null) return { cents: row.amountExCents, basis: "ex" };
  return null;
}

/** The widget's own filter: its categories and lookahead. */
export function filterAlerts(rows: AlertRow[], categories: Record<AlertCategory, boolean>, lookahead: number): AlertRow[] {
  return rows.filter((r) => categories[r.category] && (r.urgent || r.days == null || r.days <= lookahead));
}
