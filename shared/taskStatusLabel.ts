// A task's status as people read it. Never the stored key.
//
// Status keys come from the company's field options. A custom option's key is
// generated ("New_option_1759127717846"), so printing the key shows gibberish,
// and when an option is deleted its tasks keep the old key with nothing to look
// it up in. Look the key up first (by key, then by id); fall back to a built-in
// name; a generated or orphaned id reads "Unknown status"; anything else is the
// key tidied up ("in-progress" → "In progress").

export interface StatusOptionLike {
  key: string;
  id?: string | null;
  name?: string | null;
}

export const NO_STATUS_LABEL = "No status";
export const UNKNOWN_STATUS_LABEL = "Unknown status";

const BUILT_IN: Record<string, string> = {
  todo: "To Do",
  "to-do": "To Do",
  "in-progress": "In Progress",
  in_progress: "In Progress",
  review: "Review",
  blocked: "Blocked",
  done: "Done",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** A key nobody typed: a field-option's generated key, a uuid, a long number. */
export function isGeneratedStatusKey(key: string): boolean {
  return (
    /option_\d{6,}/i.test(key) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key) ||
    /\d{9,}/.test(key)
  );
}

export function taskStatusLabel(key: string | null | undefined, options: readonly StatusOptionLike[] = []): string {
  const k = (key ?? "").trim();
  if (!k) return NO_STATUS_LABEL;
  const hit = options.find((o) => o.key === k) ?? options.find((o) => o.id != null && o.id === k);
  if (hit?.name?.trim()) return hit.name.trim();
  const builtIn = BUILT_IN[k.toLowerCase()];
  if (builtIn) return builtIn;
  if (isGeneratedStatusKey(k)) return UNKNOWN_STATUS_LABEL;
  const words = k.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
