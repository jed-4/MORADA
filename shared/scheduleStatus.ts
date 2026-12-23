/**
 * Which status means finished. The company's own statuses decide (Field
 * Settings → Schedule Item Statuses), and the browser and the server both ask
 * here, so ticking something off means the same thing in each.
 *
 * The name people read wins. The key is only what a status was first called: a
 * "Revise" that began life as "Completed" is not finished. When no status is
 * named for finished work, the one marked as completed in Field Settings is it.
 */
export interface StatusOption {
  key: string;
  name?: string | null;
  color?: string | null;
  isCompleted?: boolean | null;
}

const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const COMPLETE = new Set(["complete", "completed", "done", "finished"]);
const BLANK = new Set(["notstarted", "todo", "unscheduled", "nostatus", "unknown", "none", "na"]);

const readable = (o: StatusOption) => o.name?.trim() || o.key;

/** The statuses that mean finished. */
export function completeStatusKeys(options: readonly StatusOption[]): Set<string> {
  // Not loaded, or never set up: the key it is stored under is all there is.
  if (!options.length) return new Set(["completed", "complete"]);
  const named = options.filter((o) => COMPLETE.has(plain(readable(o))));
  return new Set((named.length ? named : options.filter((o) => o.isCompleted)).map((o) => o.key));
}

export const isCompleteStatus = (status: string | null | undefined, options: readonly StatusOption[]): boolean =>
  !!status && completeStatusKeys(options).has(status);

/** Says nothing about how the work is going: shown as a dash. A status the company no longer has is one of these. */
export function isBlankStatus(status: string | null | undefined, options: readonly StatusOption[]): boolean {
  if (!status) return true;
  const option = options.find((o) => o.key === status);
  return option ? BLANK.has(plain(readable(option))) : !isCompleteStatus(status, options);
}

/** The status an item goes back to when it has none. */
export const clearedStatus = (options: readonly StatusOption[]): string =>
  options.find((o) => isBlankStatus(o.key, options))?.key ?? "not_started";

/** Finished: ticked to 100%, or in a status that says so. */
export const isItemDone = (item: { status?: string | null; progressPercent?: number | null }, options: readonly StatusOption[]): boolean =>
  (item.progressPercent ?? 0) >= 100 || isCompleteStatus(item.status, options);
