/**
 * How a schedule moves, in one place.
 *
 * The browser uses this to preview a drag and the server uses it to save one,
 * so the two can't disagree. Everything is a whole day (a number of days since
 * 1970, read off the stored UTC date), so zoom, time zone and daylight saving
 * can't change an answer.
 *
 * The rules:
 *  - Sliding a bar keeps its length in working days, and it starts and ends on
 *    working days.
 *  - A link's lag is only ever changed by someone changing it. A bar can't be
 *    dragged ahead of what its links allow; it stops there.
 *  - What follows a bar moves with it and keeps the gap it had, in working days.
 *  - Finished work stays where it is.
 *  - A group is drawn from the work inside it, so moving a group moves its work.
 */

export type LinkType = "FS" | "SS" | "FF" | "SF";
export interface ScheduleLink { id: string; type: LinkType; lag: number }

export interface EngineItem {
  id: string;
  name?: string | null;
  parentItemId?: string | null;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  dependencies?: unknown;
  type?: string | null;
  status?: string | null;
  progressPercent?: number | null;
  /** Works weekends, whatever the schedule does. */
  useWorkingDaysOverride?: boolean | null;
}

export interface ScheduleCalendar {
  includeSaturday?: boolean | null;
  includeSunday?: boolean | null;
  /** Public holidays and shutdown days. */
  holidays?: Iterable<Date | string>;
}

export interface Span { start: number; end: number }
export interface MovedItem { id: string; startDate: string; endDate: string }

// ── days ────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
/** Long enough for any shutdown; a calendar with no working days at all stops here too. */
const SEARCH_LIMIT = 400;

/** The stored day as a number, or null. */
export function dayNumber(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const iso = typeof value === "string" ? value : Number.isNaN(value.getTime()) ? "" : value.toISOString();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS) : null;
}
export const dayString = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
/** 0 is Sunday. 1 Jan 1970 was a Thursday. */
const weekday = (day: number) => (((day + 4) % 7) + 7) % 7;

export type IsOff = (day: number) => boolean;

/** Whether nobody works that day, for the schedule or for one item with its own weekends. */
export function makeCalendar(calendar: ScheduleCalendar): (item?: Pick<EngineItem, "useWorkingDaysOverride"> | null) => IsOff {
  const holidays = new Set<number>();
  for (const h of Array.from(calendar.holidays ?? [])) {
    const d = dayNumber(h);
    if (d !== null) holidays.add(d);
  }
  const off = (sat: boolean, sun: boolean): IsOff => (day) => {
    const w = weekday(day);
    return (w === 6 && !sat) || (w === 0 && !sun) || holidays.has(day);
  };
  const normal = off(!!calendar.includeSaturday, !!calendar.includeSunday);
  const weekends = off(true, true);
  return (item) => (item?.useWorkingDaysOverride === true ? weekends : normal);
}

/** The first working day from `day` on (or back), itself included. */
export function snapDay(day: number, direction: 1 | -1, isOff: IsOff): number {
  for (let i = 0; i <= SEARCH_LIMIT; i++) {
    const d = day + i * direction;
    if (!isOff(d)) return d;
  }
  return day;
}

/** The closest working day. Between two as close, the way it was being dragged. */
export function nearestWorkingDay(day: number, direction: 1 | -1, isOff: IsOff): number {
  if (!isOff(day)) return day;
  const on = snapDay(day, direction, isOff);
  const back = snapDay(day, direction === 1 ? -1 : 1, isOff);
  if (isOff(back)) return on;
  if (isOff(on)) return back;
  return Math.abs(on - day) <= Math.abs(back - day) ? on : back;
}

/** `count` working days after `day`, or before it. */
export function addWorkingDays(day: number, count: number, isOff: IsOff): number {
  let d = count === 0 ? snapDay(day, 1, isOff) : day;
  const step = count < 0 ? -1 : 1;
  let quiet = 0;
  for (let left = Math.abs(count); left > 0;) {
    d += step;
    if (!isOff(d)) { left--; quiet = 0; } else if (++quiet > SEARCH_LIMIT) return d;
  }
  return d;
}

/** Working days from a to b: 0 on the same day, negative when b is earlier. */
export function workingDaysBetween(a: number, b: number, isOff: IsOff): number {
  let n = 0;
  if (b >= a) { for (let d = a + 1; d <= b; d++) if (!isOff(d)) n++; return n; }
  for (let d = b; d < a; d++) if (!isOff(d)) n--;
  return n;
}

/** How many working days a bar covers, both ends counted. Never less than one. */
export function workingLength(span: Span, isOff: IsOff): number {
  let n = 0;
  for (let d = span.start; d <= span.end; d++) if (!isOff(d)) n++;
  return Math.max(1, n);
}

const spanFrom = (start: number, length: number, isOff: IsOff): Span => {
  const s = snapDay(start, 1, isOff);
  return { start: s, end: addWorkingDays(s, length - 1, isOff) };
};

// ── the schedule as a tree of linked bars ───────────────────────────────────

export function linksOf(item: Pick<EngineItem, "dependencies">): ScheduleLink[] {
  if (!Array.isArray(item.dependencies)) return [];
  return item.dependencies.flatMap((d: any) => {
    if (!d?.id) return [];
    const type = (["FS", "SS", "FF", "SF"] as const).find((t) => t === d.type) ?? "FS";
    return [{ id: String(d.id), type, lag: Number.isFinite(Number(d.lag)) ? Math.trunc(Number(d.lag)) : 0 }];
  });
}

interface Tree {
  byId: Map<string, EngineItem>;
  kids: Map<string, string[]>;
  /** Itself, then everything it sits inside. */
  chain: (id: string) => string[];
  leavesOf: (id: string) => string[];
  isLeaf: (id: string) => boolean;
  inside: (id: string, group: string) => boolean;
}

function buildTree(items: readonly EngineItem[]): Tree {
  const byId = new Map(items.map((i) => [String(i.id), i]));
  const kids = new Map<string, string[]>();
  for (const i of items) {
    const p = i.parentItemId ? String(i.parentItemId) : null;
    if (p && byId.has(p) && p !== String(i.id)) kids.set(p, [...(kids.get(p) ?? []), String(i.id)]);
  }
  const chain = (id: string) => {
    const out: string[] = [];
    for (let at: string | null | undefined = id; at && byId.has(at) && !out.includes(at);) {
      out.push(at);
      const parent: string | null | undefined = byId.get(at)!.parentItemId;
      at = parent ? String(parent) : null;
    }
    return out;
  };
  const isLeaf = (id: string) => !kids.get(id)?.length;
  const leafCache = new Map<string, string[]>();
  const leavesOf = (id: string): string[] => {
    const known = leafCache.get(id);
    if (known) return known;
    const out: string[] = [];
    const seen = new Set<string>([id]);
    const walk = (at: string) => {
      const under = kids.get(at);
      if (!under?.length) { out.push(at); return; }
      for (const k of under) if (!seen.has(k)) { seen.add(k); walk(k); }
    };
    walk(id);
    leafCache.set(id, out);
    return out;
  };
  return { byId, kids, chain, leavesOf, isLeaf, inside: (id, group) => id !== group && chain(id).includes(group) };
}

const spanOfItem = (item: EngineItem | undefined): Span | null => {
  const a = dayNumber(item?.startDate);
  const b = dayNumber(item?.endDate);
  if (a === null && b === null) return null;
  const start = a ?? b!;
  return { start, end: Math.max(start, b ?? start) };
};

/** Where an item is drawn: a group from the work inside it, anything else from its own dates. */
function spanIn(id: string, tree: Tree, placed: Map<string, Span>): Span | null {
  if (tree.isLeaf(id)) return placed.get(id) ?? null;
  let out: Span | null = null;
  for (const leaf of tree.leavesOf(id)) {
    const s = placed.get(leaf);
    if (s) out = out ? { start: Math.min(out.start, s.start), end: Math.max(out.end, s.end) } : s;
  }
  return out ?? spanOfItem(tree.byId.get(id));
}

/** The earliest a bar of this length may start, going by one link. */
function earliestStart(link: ScheduleLink, pred: Span, length: number, isOff: IsOff): number {
  if (link.type === "FS") return addWorkingDays(snapDay(pred.end + 1, 1, isOff), link.lag, isOff);
  if (link.type === "SS") return addWorkingDays(snapDay(pred.start, 1, isOff), link.lag, isOff);
  const end = addWorkingDays(snapDay(link.type === "FF" ? pred.end : pred.start, 1, isOff), link.lag, isOff);
  return addWorkingDays(end, -(length - 1), isOff);
}

interface Requirement { day: number; link: ScheduleLink }

/** The latest of what its links ask for. Links to something inside or around it mean nothing. */
function requirement(id: string, tree: Tree, placed: Map<string, Span>, own: Span, isOff: IsOff, keep: (link: ScheduleLink) => boolean = () => true): Requirement | null {
  let out: Requirement | null = null;
  const length = workingLength(own, isOff);
  for (const link of linksOf(tree.byId.get(id)!)) {
    if (!tree.byId.has(link.id) || link.id === id || tree.inside(link.id, id) || tree.inside(id, link.id) || !keep(link)) continue;
    const pred = spanIn(link.id, tree, placed);
    if (!pred) continue;
    const day = earliestStart(link, pred, length, isOff);
    if (!out || day > out.day) out = { day, link };
  }
  return out;
}

export interface MoveContext {
  items: readonly EngineItem[];
  calendar: ScheduleCalendar;
  isDone: (item: EngineItem) => boolean;
}

export interface MoveResult {
  /** Every item whose dates change, groups included. */
  moved: MovedItem[];
  /** Links that chase their own tail, so what they join was left alone. */
  loop: boolean;
}

/**
 * Puts some items somewhere and moves everything that follows from it.
 *
 * `at` is work put on exact days. `shift` is a group moved by a number of
 * working days: its unfinished work goes with it.
 */
function settle(ctx: MoveContext, tree: Tree, at: Map<string, Span>, shift: Map<string, number>): MoveResult {
  const calendarFor = makeCalendar(ctx.calendar);
  const before = new Map<string, Span>();
  for (const [id, item] of Array.from(tree.byId)) {
    const s = tree.isLeaf(id) ? spanOfItem(item) : null;
    if (s) before.set(id, s);
  }
  const after = new Map(before);
  for (const [id, s] of Array.from(at)) after.set(id, s);

  // Each item is two steps, "in" (where does it go?) and "out" (it's there).
  // A group is in before its work is, and out once all of its work is.
  const ids = Array.from(tree.byId.keys());
  const waits = new Map<string, number>();
  const next = new Map<string, string[]>();
  const edge = (from: string, to: string) => {
    next.set(from, [...(next.get(from) ?? []), to]);
    waits.set(to, (waits.get(to) ?? 0) + 1);
  };
  for (const id of ids) {
    edge(`in:${id}`, `out:${id}`);
    const fixed = at.has(id);
    const parent = tree.chain(id)[1];
    if (parent) {
      if (!fixed) edge(`in:${parent}`, `in:${id}`);
      edge(`out:${id}`, `out:${parent}`);
    }
    if (fixed || shift.has(id)) continue;
    for (const link of linksOf(tree.byId.get(id)!)) {
      if (!tree.byId.has(link.id) || link.id === id || tree.inside(link.id, id) || tree.inside(id, link.id)) continue;
      edge(`out:${link.id}`, `in:${id}`);
    }
  }

  const carried = new Map<string, number>();
  const place = (id: string) => {
    if (at.has(id)) return;
    const item = tree.byId.get(id)!;
    const own = spanIn(id, tree, before);
    if (!own) return;
    const isOff = calendarFor(item);
    const parent = tree.chain(id)[1];
    const withParent = parent ? carried.get(parent) ?? 0 : 0;
    const forced = shift.get(id);

    let target = own.start;
    let changed = false;
    const consider = (day: number) => { target = changed ? Math.max(target, day) : day; changed = true; };
    if (forced !== undefined) consider(addWorkingDays(own.start, forced, isOff));
    else {
      if (withParent) consider(addWorkingDays(own.start, withParent, isOff));
      const was = requirement(id, tree, before, own, isOff);
      const now = requirement(id, tree, after, own, isOff);
      if (was && now) {
        const gap = workingDaysBetween(was.day, own.start, isOff);
        if (was.day !== now.day) consider(addWorkingDays(now.day, gap, isOff));
        // Carried by its group, but never further ahead of its own links than it was.
        else if (changed) target = Math.max(target, addWorkingDays(now.day, Math.min(0, gap), isOff));
      }
    }
    if (!changed || target === own.start) return;
    if (tree.isLeaf(id)) {
      if (!ctx.isDone(item)) after.set(id, spanFrom(target, workingLength(own, isOff), isOff));
    } else carried.set(id, workingDaysBetween(own.start, target, isOff));
  };

  const queue = ids.flatMap((id) => [`in:${id}`]).filter((n) => !waits.get(n));
  let steps = 0;
  while (queue.length) {
    const node = queue.shift()!;
    steps++;
    if (node.startsWith("in:")) place(node.slice(3));
    for (const to of next.get(node) ?? []) {
      const left = waits.get(to)! - 1;
      waits.set(to, left);
      if (left === 0) queue.push(to);
    }
  }

  const moved: MovedItem[] = [];
  for (const id of ids) {
    const now = spanIn(id, tree, after);
    if (!now) continue;
    // Against what is stored, so a group whose row had drifted is put right as well.
    const stored = spanOfItem(tree.byId.get(id));
    if (stored && stored.start === now.start && stored.end === now.end) continue;
    if (!tree.isLeaf(id) || at.has(id) || after.get(id) !== before.get(id)) moved.push({ id, startDate: dayString(now.start), endDate: dayString(now.end) });
  }
  return { moved, loop: steps < ids.length * 2 };
}

// ── what the screens and the server ask for ─────────────────────────────────

export type DragKind = "move" | "resize-left" | "resize-right";

export interface DragPlan extends MoveResult {
  /** Where the dragged bar ends up. */
  span: Span;
  /** Its length in working days. */
  length: number;
  /** The link that stopped it going any earlier. */
  stoppedBy: { id: string; name: string; type: LinkType; lag: number } | null;
  /** A group whose work is all finished: there's nothing to move. */
  allDone: boolean;
}

const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
/** "Can't start before Roof frame finishes". */
export function stoppedText(by: NonNullable<DragPlan["stoppedBy"]>): string {
  const what = by.type === "FS" ? "Can't start until" : by.type === "SS" ? "Can't start before" : "Can't finish before";
  const when = by.type === "FS" || by.type === "FF" ? "finishes" : "starts";
  const lag = by.lag > 0 ? ` + ${plural(by.lag)}` : by.lag < 0 ? ` − ${plural(-by.lag)}` : "";
  return `${what} ${by.name || "the item before it"} ${when}${lag}`;
}

/**
 * Where a drag lands. `day` is the day its dragged edge was let go on: the
 * start for a slide or the left edge, the end for the right edge.
 */
export function planDrag(ctx: MoveContext, id: string, kind: DragKind, day: number): DragPlan | null {
  const tree = buildTree(ctx.items);
  const item = tree.byId.get(id);
  if (!item) return null;
  const isOff = makeCalendar(ctx.calendar)(item);
  const placed = new Map<string, Span>();
  for (const [k, v] of Array.from(tree.byId)) { const s = tree.isLeaf(k) ? spanOfItem(v) : null; if (s) placed.set(k, s); }
  const own = spanIn(id, tree, placed);
  if (!own) return null;
  const leaf = tree.isLeaf(id);
  const none = (extra: Partial<DragPlan> = {}): DragPlan =>
    ({ moved: [], loop: false, span: own, length: workingLength(own, isOff), stoppedBy: null, allDone: false, ...extra });

  const from = kind === "resize-right" ? own.end : own.start;
  if (day === from) return none();
  if (!leaf && kind !== "move") return none();
  const direction: 1 | -1 = day > from ? 1 : -1;
  let target = nearestWorkingDay(day, direction, isOff);
  // Dragged off a Friday onto the Saturday: the next working day, not nothing at all.
  if (target === from) target = snapDay(day, direction, isOff);

  const length = workingLength(own, isOff);
  let stoppedBy: DragPlan["stoppedBy"] = null;
  const floor = (min: number, link: ScheduleLink) => {
    if (target >= min) return;
    target = min;
    const pred = tree.byId.get(link.id);
    stoppedBy = { id: link.id, name: pred?.name ?? "", type: link.type, lag: link.lag };
  };

  if (kind === "resize-right") {
    target = Math.max(target, snapDay(own.start, 1, isOff));
    if (direction === -1) {
      for (const link of linksOf(item)) {
        if ((link.type !== "FF" && link.type !== "SF") || !tree.byId.has(link.id) || tree.inside(id, link.id)) continue;
        const pred = spanIn(link.id, tree, placed);
        if (!pred) continue;
        const end = addWorkingDays(snapDay(link.type === "FF" ? pred.end : pred.start, 1, isOff), link.lag, isOff);
        floor(Math.min(end, own.end), link);
      }
    }
    // Two links can pull it past where it began; it never grows from being shortened.
    const span = { start: own.start, end: target };
    if (span.end === own.end) return none({ stoppedBy });
    return { ...settle(ctx, tree, new Map([[id, span]]), new Map()), span, length: workingLength(span, isOff), stoppedBy, allDone: false };
  }

  if (direction === -1) {
    const startLinks = (link: ScheduleLink) => kind === "move" || link.type === "FS" || link.type === "SS";
    // Its own links, and those of the groups it sits in.
    for (const at of tree.chain(id)) {
      const need = requirement(at, tree, placed, at === id ? own : spanIn(at, tree, placed) ?? own, isOff,
        at === id ? startLinks : (l) => l.type === "FS" || l.type === "SS");
      if (need) floor(Math.min(need.day, own.start), need.link);
    }
    // A group stops where the first of its work would run into something outside it.
    if (!leaf) {
      const reach = reachableFrom(id, tree);
      for (const [k, v] of Array.from(tree.byId)) {
        if (!tree.inside(k, id) || (tree.isLeaf(k) && ctx.isDone(v))) continue;
        const theirs = spanIn(k, tree, placed);
        if (!theirs) continue;
        const off = makeCalendar(ctx.calendar)(v);
        const need = requirement(k, tree, placed, theirs, off, (l) => !tree.inside(l.id, id) && !reach.has(l.id));
        if (need) floor(addWorkingDays(own.start, Math.min(0, workingDaysBetween(theirs.start, need.day, off)), isOff), need.link);
      }
    }
  }

  if (kind === "resize-left") {
    target = Math.min(target, snapDay(own.end, -1, isOff));
    if (target === own.start) return none({ stoppedBy });
    const span = { start: target, end: own.end };
    return { ...settle(ctx, tree, new Map([[id, span]]), new Map()), span, length: workingLength(span, isOff), stoppedBy, allDone: false };
  }

  if (target === own.start) return none({ stoppedBy });
  if (leaf) {
    const span = spanFrom(target, length, isOff);
    return { ...settle(ctx, tree, new Map([[id, span]]), new Map()), span, length, stoppedBy, allDone: false };
  }
  if (tree.leavesOf(id).every((l) => ctx.isDone(tree.byId.get(l)!))) return none({ allDone: true });
  const result = settle(ctx, tree, new Map(), new Map([[id, workingDaysBetween(own.start, target, isOff)]]));
  const landed = result.moved.find((m) => m.id === id);
  const span = landed ? { start: dayNumber(landed.startDate)!, end: dayNumber(landed.endDate)! } : own;
  return { ...result, span, length: workingLength(span, isOff), stoppedBy, allDone: false };
}

/** Everything a move could reach by its links. */
function reachableFrom(id: string, tree: Tree): Set<string> {
  const followers = new Map<string, string[]>();
  for (const [k, v] of Array.from(tree.byId)) for (const l of linksOf(v)) followers.set(l.id, [...(followers.get(l.id) ?? []), k]);
  const out = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const at = queue.shift()!;
    if (out.has(at)) continue;
    out.add(at);
    queue.push(...(tree.kids.get(at) ?? []), ...tree.chain(at).slice(1).filter((g) => g !== id && !tree.inside(id, g)), ...(followers.get(at) ?? []));
  }
  return out;
}

/** Dates someone typed: kept as typed, and what follows moves with them. A group's work moves by as much. */
export function planDates(ctx: MoveContext, id: string, start: number, end: number): MoveResult {
  const tree = buildTree(ctx.items);
  const item = tree.byId.get(id);
  if (!item) return { moved: [], loop: false };
  if (tree.isLeaf(id)) return settle(ctx, tree, new Map([[id, { start, end: Math.max(start, end) }]]), new Map());
  const stored = spanOfItem(item);
  const isOff = makeCalendar(ctx.calendar)(item);
  const by = stored ? workingDaysBetween(stored.start, start, isOff) : 0;
  return settle(ctx, tree, new Map(), by ? new Map([[id, by]]) : new Map());
}

/**
 * After one of its links was added or changed: puts an item where its links
 * say. "atLeast" only pushes it later; "exactly" pulls it in as well.
 */
export function planLinks(ctx: MoveContext, id: string, how: "atLeast" | "exactly"): MoveResult {
  const tree = buildTree(ctx.items);
  const item = tree.byId.get(id);
  const nothing = { moved: [], loop: false };
  if (!item) return nothing;
  const isOff = makeCalendar(ctx.calendar)(item);
  const placed = new Map<string, Span>();
  for (const [k, v] of Array.from(tree.byId)) { const s = tree.isLeaf(k) ? spanOfItem(v) : null; if (s) placed.set(k, s); }
  const own = spanIn(id, tree, placed);
  const need = own && requirement(id, tree, placed, own, isOff);
  if (!own || !need || need.day === own.start || (how === "atLeast" && need.day < own.start)) return nothing;
  if (!tree.isLeaf(id)) return settle(ctx, tree, new Map(), new Map([[id, workingDaysBetween(own.start, need.day, isOff)]]));
  if (ctx.isDone(item)) return nothing;
  return settle(ctx, tree, new Map([[id, spanFrom(need.day, workingLength(own, isOff), isOff)]]), new Map());
}

// ── critical path ───────────────────────────────────────────────────────────

export interface CriticalPath {
  /** Unfinished items that can't slip a day without the job finishing later, and the groups they're in. */
  items: Set<string>;
  /** "from>to" for the links between them. */
  links: Set<string>;
}

export const linkKey = (from: string, to: string) => `${from}>${to}`;

/**
 * Works back from the last day of work: an item's float is how many working
 * days it can slip before it pushes that day out. None left is critical.
 * Progress claims are payments, not work, so they're left out.
 */
export function criticalPath(ctx: MoveContext): CriticalPath {
  const tree = buildTree(ctx.items.filter((i) => i.type !== "invoice"));
  const calendarFor = makeCalendar(ctx.calendar);
  const placed = new Map<string, Span>();
  for (const [k, v] of Array.from(tree.byId)) { const s = tree.isLeaf(k) ? spanOfItem(v) : null; if (s) placed.set(k, s); }
  const out: CriticalPath = { items: new Set(), links: new Set() };
  if (!placed.size) return out;
  const finish = Math.max(...Array.from(placed.values(), (s) => s.end));
  const done = (id: string) => ctx.isDone(tree.byId.get(id)!);

  const followers = new Map<string, { id: string; link: ScheduleLink }[]>();
  for (const [k, v] of Array.from(tree.byId)) for (const link of linksOf(v)) {
    if (tree.byId.has(link.id) && link.id !== k && !tree.inside(link.id, k) && !tree.inside(k, link.id)) followers.set(link.id, [...(followers.get(link.id) ?? []), { id: k, link }]);
  }

  /** How far `pred` can slip before it pushes the item after it. */
  const slack = (pred: string, id: string, link: ScheduleLink) => {
    const own = spanIn(id, tree, placed);
    const before = spanIn(pred, tree, placed);
    if (!own || !before) return Infinity;
    const isOff = calendarFor(tree.byId.get(id));
    return workingDaysBetween(earliestStart(link, before, workingLength(own, isOff), isOff), own.start, isOff);
  };

  const known = new Map<string, number>();
  const busy = new Set<string>();
  const floatOf = (id: string): number => {
    if (!tree.isLeaf(id)) return Math.min(Infinity, ...tree.leavesOf(id).filter((l) => !done(l)).map(floatOf));
    const had = known.get(id);
    if (had !== undefined) return had;
    const own = placed.get(id);
    if (!own || busy.has(id)) return Infinity;
    busy.add(id);
    const isOff = calendarFor(tree.byId.get(id));
    let float = workingDaysBetween(own.end, finish, isOff);
    for (const at of tree.chain(id)) {
      const span = spanIn(at, tree, placed)!;
      for (const f of followers.get(at) ?? []) {
        if (tree.isLeaf(f.id) && done(f.id)) continue;
        // The first of a group's work decides when the group starts, the last when it finishes.
        const fromStart = f.link.type === "SS" || f.link.type === "SF";
        if (fromStart && at !== id && span.start !== own.start) continue;
        const room = fromStart || at === id ? 0 : workingDaysBetween(own.end, span.end, isOff);
        float = Math.min(float, room + slack(at, f.id, f.link) + floatOf(f.id));
      }
    }
    busy.delete(id);
    known.set(id, float);
    return float;
  };

  for (const id of Array.from(placed.keys())) {
    if (!done(id) && floatOf(id) <= 0) for (const at of tree.chain(id)) out.items.add(at);
  }
  for (const [from, list] of Array.from(followers)) {
    if (!out.items.has(from)) continue;
    for (const f of list) if (out.items.has(f.id) && slack(from, f.id, f.link) + floatOf(f.id) <= 0) out.links.add(linkKey(from, f.id));
  }
  return out;
}

// ── against a baseline ──────────────────────────────────────────────────────

/** How many working days later (or, negative, earlier) an item now finishes than it was going to. */
export function baselineVariance(
  now: Pick<EngineItem, "endDate" | "useWorkingDaysOverride">,
  baseline: { endDate?: Date | string | null },
  calendar: ScheduleCalendar,
): number | null {
  const a = dayNumber(baseline.endDate);
  const b = dayNumber(now.endDate);
  return a === null || b === null ? null : workingDaysBetween(a, b, makeCalendar(calendar)(now));
}

export interface Variance {
  /** Working days later (or, negative, earlier) it now finishes. */
  days: number;
  /** Where it was going to be. */
  start: string;
  end: string;
}

/** Where everything is drawn: a group from the work inside it. */
export function drawnSpans(items: readonly EngineItem[]): Map<string, Span> {
  const tree = buildTree(items);
  const leaves = new Map<string, Span>();
  for (const [k, v] of Array.from(tree.byId)) { const s = tree.isLeaf(k) ? spanOfItem(v) : null; if (s) leaves.set(k, s); }
  const out = new Map<string, Span>();
  for (const id of Array.from(tree.byId.keys())) { const s = spanIn(id, tree, leaves); if (s) out.set(id, s); }
  return out;
}

/** Every item the baseline knows, against where it is now. Groups are compared by the work inside them. */
export function baselineVariances(
  items: readonly EngineItem[],
  baseline: readonly { scheduleItemId?: string | null; startDate?: Date | string | null; endDate?: Date | string | null }[],
  calendar: ScheduleCalendar,
): Map<string, Variance> {
  const was = new Map(baseline.flatMap((b) => (b.scheduleItemId ? [[b.scheduleItemId, b] as const] : [])));
  const calendarFor = makeCalendar(calendar);
  const now = drawnSpans(items);
  const then = drawnSpans(items.flatMap((i) => { const b = was.get(i.id); return b ? [{ ...i, startDate: b.startDate, endDate: b.endDate }] : []; }));
  const out = new Map<string, Variance>();
  for (const i of items) {
    const [a, b] = [then.get(i.id), now.get(i.id)];
    if (a && b) out.set(i.id, { days: workingDaysBetween(a.end, b.end, calendarFor(i)), start: dayString(a.start), end: dayString(a.end) });
  }
  return out;
}

/** "+3d", "-2d" or "On track". */
export const varianceLabel = (days: number) => (days === 0 ? "On track" : `${days > 0 ? "+" : "-"}${Math.abs(days)}d`);
