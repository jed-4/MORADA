/**
 * The rules every checklist screen, the server and the PDF share.
 *
 * Naming: the screens say Group → Checklist → Item. In the database a Group is
 * a checklist_instance, a Checklist is a checklist_instance_group.
 */
import { compareNumberedNames } from "./utils";
import { auDate, dayKey, toDate } from "./auDate";

// ── Status ──────────────────────────────────────────────────────────────────

export type ChecklistStatus = "active" | "in_progress" | "completed";

export const CHECKLIST_STATUSES: { id: ChecklistStatus; label: string }[] = [
  { id: "active", label: "Upcoming" },
  { id: "in_progress", label: "In Progress" },
  { id: "completed", label: "Done" },
];

export const checklistStatusLabel = (status: string | null | undefined): string =>
  CHECKLIST_STATUSES.find((s) => s.id === status)?.label ?? "Upcoming";

/** N/A counts as done. */
export const isItemDone = (item: { status?: string | null }) => item.status === "completed" || item.status === "na";

/** 0/N Upcoming, some In Progress, N/N Done. With no items there's nothing to go by. */
export function statusFromProgress(done: number, total: number): ChecklistStatus | null {
  if (total <= 0) return null;
  if (done <= 0) return "active";
  return done >= total ? "completed" : "in_progress";
}

/** What a checklist shows: the status picked by hand, or else what its ticks say. */
export function effectiveStatus(
  group: { status?: string | null; statusManual?: boolean | null },
  done: number,
  total: number,
): ChecklistStatus {
  const stored = (CHECKLIST_STATUSES.some((s) => s.id === group.status) ? group.status : "active") as ChecklistStatus;
  if (group.statusManual) return stored;
  return statusFromProgress(done, total) ?? stored;
}

// ── Items ───────────────────────────────────────────────────────────────────

interface TreeItem { id: string; parentItemId?: string | null; order?: number | null; description: string }

export type ItemNode<T> = T & { children: T[] };

/** Top-level items with their sub-items under them, both in authored order. */
export function buildItemTree<T extends TreeItem>(items: T[]): ItemNode<T>[] {
  const sorted = [...items].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0) || compareNumberedNames(a.description, b.description),
  );
  const ids = new Set(items.map((i) => i.id));
  const isTop = (i: T) => !i.parentItemId || !ids.has(i.parentItemId);
  const children = new Map<string, T[]>();
  for (const i of sorted) {
    if (isTop(i)) continue;
    children.set(i.parentItemId!, [...(children.get(i.parentItemId!) ?? []), i]);
  }
  return sorted.filter(isTop).map((i) => ({ ...i, children: children.get(i.id) ?? [] }));
}

/** Sub-items don't add to a checklist's 27/32; they show as 1/2 on their item. */
export function itemProgress(items: { status?: string | null; parentItemId?: string | null }[]) {
  const top = items.filter((i) => !i.parentItemId);
  return { done: top.filter(isItemDone).length, total: top.length };
}

/**
 * "07. Send Deposit", "05 Confirm approval", "3) Frame", "1.2 Footings", "4.Slab":
 * the title brings its own number. "90mm studs" and "10-12mm gap" are sizes.
 */
export const hasOwnNumber = (title: string): boolean =>
  /^\s*\d+(\.\d+)*(\s|$|\s?[.):–-](\s|$)|[.):][A-Za-z])/.test(title);

/** The number to print before an item, or null when its title already has one. */
export const itemNumber = (title: string, index: number): string | null => (hasOwnNumber(title) ? null : `${index + 1}.`);

export type ItemResult = "pass" | "fail" | "na";

/** Pass and Fail are their own field; N/A is the item's status, as it always was. */
export function itemResult(item: { status?: string | null; qaResult?: string | null }): ItemResult | null {
  if (item.status === "na") return "na";
  return item.qaResult === "pass" || item.qaResult === "fail" ? item.qaResult : null;
}

export const RESULT_LABEL: Record<ItemResult, string> = { pass: "Pass", fail: "Fail", na: "N/A" };

/** Due before today, and not done. */
export function isPastDue(due: Date | string | null | undefined, done: boolean, now: Date = new Date()): boolean {
  if (done) return false;
  const d = toDate(due);
  return !!d && dayKey(d) < dayKey(now);
}

// ── Notes ───────────────────────────────────────────────────────────────────

export interface ChecklistNote { author: string; date: string | null; text: string; system?: boolean }

/** Notes are a JSON list in a text column; anything older is one plain note. */
export function parseNotes(notes: string | null | undefined): ChecklistNote[] {
  if (!notes) return [];
  try {
    const parsed = JSON.parse(notes);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((n) => n && typeof n.text === "string")
        .map((n) => ({
          author: typeof n.author === "string" ? n.author : "Unknown",
          date: typeof n.date === "string" ? n.date : null,
          text: n.text,
          ...(n.system ? { system: true } : {}),
        }));
    }
  } catch {
    // A plain note from before the feed.
  }
  return [{ author: "Earlier note", date: null, text: notes }];
}

/** Notes people wrote, not the "assigned to…" lines the app added. */
export const personNotes = (notes: string | null | undefined) => parseNotes(notes).filter((n) => !n.system);

// ── Attachments ─────────────────────────────────────────────────────────────

export interface AttachmentView { name: string; path: string | null; contentType: string; isImage: boolean }

export function attachmentsOf(value: unknown): AttachmentView[] {
  if (!Array.isArray(value)) return [];
  return value.map((a): AttachmentView => {
    if (!a || typeof a !== "object") {
      return { name: "File", path: typeof a === "string" && a.startsWith("/") ? a : null, contentType: "", isImage: false };
    }
    const contentType = typeof a.contentType === "string" ? a.contentType : "";
    return {
      name: typeof a.name === "string" ? a.name : "File",
      path: typeof a.path === "string" ? a.path : null,
      contentType,
      isImage: contentType.startsWith("image/"),
    };
  });
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

// ── Activity ────────────────────────────────────────────────────────────────

interface AuditEntry { action: string; details?: string | null; previousValue?: string | null; newValue?: string | null }

const activityStatus = (value: string | null | undefined): string => {
  switch (value) {
    case "completed": return "Done";
    case "pending": case "active": return "Upcoming";
    case "in_progress": return "In Progress";
    case "na": return "N/A";
    default: return value ?? "";
  }
};

/** The quoted name inside `Item "Pour slab" status changed`, or the whole text. */
const namedIn = (details: string | null | undefined): string => {
  const m = /"([\s\S]*)"/.exec(details ?? "");
  return m?.[1] ?? details ?? "";
};

/** One activity line, naming what changed: `changed "Pour slab"`, `Upcoming → Done`. */
export function describeActivity(e: AuditEntry): { text: string; change?: string } {
  const name = namedIn(e.details);
  const q = name ? ` "${name}"` : "";
  const change = `${activityStatus(e.previousValue)} → ${activityStatus(e.newValue)}`;
  switch (e.action) {
    case "item_status_changed": return { text: `changed${q}`, change };
    case "checklist_status_changed": return { text: `changed checklist${q}`, change };
    case "item_result_changed": {
      const label = (v: string | null | undefined) => (v && v in RESULT_LABEL ? RESULT_LABEL[v as ItemResult] : "No result");
      return { text: `inspected${q}`, change: `${label(e.previousValue)} → ${label(e.newValue)}` };
    }
    case "item_assigned": return { text: `assigned${q}` };
    case "item_created": return { text: `added item${q}` };
    case "item_deleted": return { text: `removed item${q}` };
    case "item_renamed": return { text: `renamed item to${q}` };
    case "checklist_created": return { text: `added checklist${q}` };
    case "checklist_deleted": return { text: `removed checklist${q}` };
    case "checklist_signed_off": return { text: `signed off${q}` };
    case "checklist_sign_off_removed": return { text: `removed the sign-off from${q}` };
    default: return { text: `${e.action.replace(/_/g, " ")}${q}` };
  }
}

/** "24 Dec 2026, 10:28 AM" */
export function auStamp(value: Date | string | null | undefined): string {
  const d = toDate(value);
  if (!d) return "";
  const h = d.getHours();
  return `${auDate(d)}, ${String(h % 12 || 12).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

// ── Template sync ───────────────────────────────────────────────────────────

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * The checklist's items its template doesn't have. An item copied from the
 * template is matched by id, so renaming it on the job doesn't make it "new";
 * one from before those ids existed is matched by its words.
 */
export function itemsNewToTemplate<
  I extends { id: string; description: string; sourceTemplateItemId?: string | null },
  T extends { id: string; description: string },
>(items: I[], templateItems: T[]): I[] {
  const ids = new Set(templateItems.map((t) => t.id));
  const words = new Set(templateItems.map((t) => norm(t.description)));
  return items.filter((i) => !(i.sourceTemplateItemId && ids.has(i.sourceTemplateItemId)) && !words.has(norm(i.description)));
}

// ── Toolbar views ───────────────────────────────────────────────────────────

export type ChecklistView = "all" | "open" | "mine" | "attention";

export interface ViewableChecklist {
  status: string;
  assigneeId?: string | null;
  dueDate?: Date | string | null;
  overdueCount?: number;
  failedCount?: number;
  /** People its items are assigned to. */
  itemAssigneeIds?: string[];
}

export function inChecklistView(c: ViewableChecklist, view: ChecklistView, userId: string | undefined, now: Date = new Date()): boolean {
  switch (view) {
    case "open": return c.status !== "completed";
    case "mine": return !!userId && (c.assigneeId === userId || (c.itemAssigneeIds ?? []).includes(userId));
    case "attention":
      return (c.overdueCount ?? 0) > 0 || (c.failedCount ?? 0) > 0 || isPastDue(c.dueDate, c.status === "completed", now);
    default: return true;
  }
}
