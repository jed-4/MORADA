/**
 * Round 9b §4 — Field Settings → Estimate Statuses is the one list.
 *
 * The seven built-in statuses always exist (shared/estimateStatus.ts). A
 * company can give one a different display name and colour by keeping a Field
 * Settings option with the built-in's KEY — that row is the built-in's
 * settings, never a separate status. It can't be deleted or rekeyed.
 *
 * Every other active option is a custom status. It shows in the chip menu
 * under the four working statuses, unless its name is a built-in's (that's a
 * duplicate — "Pricing" twice — and the data-fix script maps it to the
 * built-in). New or renamed custom options can't take a built-in's name.
 *
 * Pure — the chip menu, Field Settings and the server all use it.
 */
import {
  ESTIMATE_STATUSES,
  WORKING_ESTIMATE_STATUSES,
  normaliseStatusText,
  type EstimateStatusKey,
  type EstimateStatusTone,
} from "./estimateStatus";

export interface StatusOptionLike {
  id?: string;
  key: string;
  name?: string | null;
  color?: string | null;
  isActive?: boolean | null;
  sortOrder?: number | null;
}

/** Old keys that are read as a built-in (estimateStatus.ts LEGACY_STATUS) — never custom. */
const LEGACY_KEYS = new Set(["working", "locked", "archive", "contracted"]);

const BUILTIN_KEYS = new Set<string>(ESTIMATE_STATUSES.map((s) => s.key));

/** Every name a built-in answers to: its key, its label, and the old spellings. */
const BUILTIN_NAMES = new Set<string>([
  ...ESTIMATE_STATUSES.flatMap((s) => [s.key, s.label.toLowerCase()]),
  "contract", "contracted", "archive",
]);

export interface BuiltinStatusRow {
  key: EstimateStatusKey;
  /** The company's display name, else the built-in's own. */
  label: string;
  defaultLabel: string;
  color: string | null;
  tone: EstimateStatusTone;
  /** The Field Settings row holding this built-in's name/colour, when there is one. */
  optionId: string | null;
  /** Draft, Pricing, Review, Sent — picked from the chip. The rest are set by their actions. */
  pickable: boolean;
  setBy: string | null;
}

const SET_BY: Partial<Record<EstimateStatusKey, string>> = {
  approved: "Set by Approve",
  contract: "Set by Mark as Contract",
  archived: "Set by Archive / Restore",
};

const isActive = (o: StatusOptionLike) => o.isActive !== false;

/** The seven built-ins, in order, with the company's display name and colour applied. */
export function builtinStatusRows(options: readonly StatusOptionLike[] | null | undefined): BuiltinStatusRow[] {
  return ESTIMATE_STATUSES.map((s) => {
    const opt = (options ?? []).find((o) => isActive(o) && normaliseStatusText(o.key) === s.key);
    const name = (opt?.name ?? "").trim();
    return {
      key: s.key,
      label: name || s.label,
      defaultLabel: s.label,
      color: opt?.color || null,
      tone: s.tone,
      optionId: opt?.id ?? null,
      pickable: (WORKING_ESTIMATE_STATUSES as readonly string[]).includes(s.key),
      setBy: SET_BY[s.key] ?? null,
    };
  });
}

/** Display name for a built-in key (the company's, else the built-in's). */
export function builtinStatusLabel(key: string, options: readonly StatusOptionLike[] | null | undefined): string | null {
  return builtinStatusRows(options).find((r) => r.key === key)?.label ?? null;
}

/** True for a name a custom option may not use (case, spaces and invisible characters ignored). */
export function isBuiltinStatusName(name: string | null | undefined): boolean {
  const n = normaliseStatusText(name);
  return !!n && BUILTIN_NAMES.has(n);
}

/** True for one of the seven built-in keys. */
export function isBuiltinStatusKey(key: string | null | undefined): boolean {
  return BUILTIN_KEYS.has(normaliseStatusText(key));
}

/** True for an option that is a built-in's settings row (or an old key read as one). */
export function isBuiltinStatusOption(o: StatusOptionLike): boolean {
  const k = normaliseStatusText(o.key);
  return BUILTIN_KEYS.has(k) || LEGACY_KEYS.has(k);
}

export type CustomStatusRow = StatusOptionLike & {
  /** Its name is a built-in's — a duplicate, left out of the chip menu. */
  duplicateOf: EstimateStatusKey | null;
};

/** The company's own statuses (active, not a built-in or legacy key), in Field Settings order. */
export function customStatusRows(options: readonly StatusOptionLike[] | null | undefined): CustomStatusRow[] {
  return (options ?? [])
    .filter((o) => isActive(o) && !isBuiltinStatusOption(o))
    .slice()
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((o) => {
      const n = normaliseStatusText(o.name);
      const dup = ESTIMATE_STATUSES.find((s) => s.key === n || s.label.toLowerCase() === n)
        ?? (n === "contracted" ? ESTIMATE_STATUSES.find((s) => s.key === "contract") : undefined)
        ?? (n === "archive" ? ESTIMATE_STATUSES.find((s) => s.key === "archived") : undefined);
      return { ...o, duplicateOf: dup?.key ?? null };
    });
}

/** What the chip menu lists under the four working statuses: real custom statuses only. */
export function chipMenuCustomStatuses(options: readonly StatusOptionLike[] | null | undefined): CustomStatusRow[] {
  return customStatusRows(options).filter((o) => !o.duplicateOf && (o.name ?? "").trim() !== "");
}

/**
 * Why a custom status name can't be saved, or null when it can.
 * `editingId` is the option being renamed (it may keep its own name).
 */
export function customStatusNameError(
  name: string | null | undefined,
  options: readonly StatusOptionLike[] | null | undefined,
  editingId?: string | null,
): string | null {
  const n = normaliseStatusText(name);
  if (!n) return "Give the status a name.";
  if (isBuiltinStatusName(n)) {
    return `"${(name ?? "").trim()}" is a built-in status. Rename the built-in instead, or pick another name.`;
  }
  const clash = (options ?? []).find((o) => isActive(o) && o.id !== editingId && normaliseStatusText(o.name) === n);
  if (clash) return `There's already a status called "${clash.name}".`;
  return null;
}

/**
 * The server's check on a write to an estimate.status option (create or
 * update). `existing` is the stored row for an update. Returns the refusal
 * message, or null when the write is fine.
 */
export function estimateStatusOptionWriteError(
  write: { key?: string | null; name?: string | null },
  existing: StatusOptionLike | null,
  siblings: readonly StatusOptionLike[],
): string | null {
  // A built-in's settings row: name and colour may change, the key may not.
  if (existing && isBuiltinStatusOption(existing)) {
    if (write.key != null && normaliseStatusText(write.key) !== normaliseStatusText(existing.key)) {
      return "Built-in statuses can't be rekeyed.";
    }
    return null;
  }
  const key = write.key ?? existing?.key ?? "";
  if (existing && write.key != null && isBuiltinStatusOption({ key: write.key })) {
    return "That key belongs to a built-in status.";
  }
  if (!existing && isBuiltinStatusOption({ key })) {
    // Creating a built-in's settings row: one per built-in.
    const k = normaliseStatusText(key);
    if (siblings.some((o) => normaliseStatusText(o.key) === k)) return "That built-in status already has its settings row.";
    return null;
  }
  if (write.name === undefined) return null; // not renaming
  return customStatusNameError(write.name, siblings, existing?.id ?? null);
}
