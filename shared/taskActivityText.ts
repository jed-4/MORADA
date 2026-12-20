/**
 * An activity line as people read it today. Lines are stored as sentences, with
 * the wording of the day they were written: status names that have since been
 * renamed, raw option keys, dates without a leading zero, one person twice.
 */
import { padDatesIn } from "./auDate";
import { uniqueNames } from "./taskAssignees";
import { companyTaskStatus, matchTaskStatus, type TaskStatusOption } from "./taskStatus";
import { isGeneratedStatusKey, taskStatusLabel } from "./taskStatusLabel";

export interface TaskActivityLike {
  eventType: string;
  summary: string;
  previousValue?: string | null;
  newValue?: string | null;
}

/** The company's own name for a stored status. */
function statusName(stored: string, options: readonly TaskStatusOption[]): string {
  // A custom status that has since been deleted: it can't be named, and calling it another would be wrong.
  if (isGeneratedStatusKey(stored) && !matchTaskStatus(stored, options)) return "a removed status";
  return taskStatusLabel(companyTaskStatus(stored, options), options);
}

/** "Kye, Kye and Sam" → "Kye, Sam"; a line naming everyone once is left alone. */
function namesOnce(summary: string): string {
  return summary.split(/(\bfrom | to )/).map((part) => {
    const lead = /^(?:(?:un|re)?assigned |added |removed )/i.exec(part)?.[0] ?? "";
    const names = part.slice(lead.length).split(/, | and | & /);
    const once = uniqueNames(names);
    return once.length < names.length && once.length > 0 ? lead + once.join(", ") : part;
  }).join("");
}

export function taskActivityText(a: TaskActivityLike, options: readonly TaskStatusOption[] = []): string {
  if (a.eventType === "due_date") return padDatesIn(a.summary);
  if (/^assignee/.test(a.eventType)) return namesOnce(a.summary);
  if (a.eventType !== "status" || options.length === 0) return a.summary;
  // Lines from before the keys were stored only have the words.
  const words = /^changed status from (.+?) to (.+)$/i.exec(a.summary);
  const from = a.previousValue || words?.[1];
  const to = a.newValue || words?.[2];
  if (!to) return a.summary;
  const [was, is] = [from ? statusName(from, options) : null, statusName(to, options)];
  // Two old statuses can be one of today's.
  return was && was !== is ? `changed status from ${was} to ${is}` : `changed status to ${is}`;
}
