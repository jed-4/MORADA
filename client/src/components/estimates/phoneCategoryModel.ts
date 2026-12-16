/**
 * Round 9 (Figma 4b): the phone's Details and Labour tabs. Pure, so the tests
 * can run it. Every rule here is the desktop's (shared/detailCategory,
 * shared/detailTick, shared/labourRules) — this file only groups and labels.
 */
import { detailCategoryComplete, detailCategoryRequired, labourCategoryRequired, labourCategoryStatus } from "@shared/detailCategory";
import { detailProgress } from "@shared/detailTick";
import { formatHours, labourRowTotal, type LabourRowLike } from "@shared/labourRules";
import type { RailStatus } from "./CategoryRail";

// ── Details ─────────────────────────────────────────────────────────────────

export interface PhoneDetailRow {
  id: string;
  groupName: string;
  categoryName?: string | null;
  required?: boolean | null;
  completed?: boolean | null;
}

export interface PhoneCategoryState { groupName: string; isRequired: boolean }

export interface PhoneDetailGroup<R extends PhoneDetailRow = PhoneDetailRow> {
  key: string;
  name: string;
  required: boolean;
  status: RailStatus;
  done: number;
  total: number;
  /** Picker right text: "done/total". */
  right: string;
  rows: R[];
}

/**
 * Details groups in the desktop rail's order: groups as they first appear in
 * the rows, then stored categories with no rows yet. Split Required / Not required.
 */
export function phoneDetailGroups<R extends PhoneDetailRow>(rows: R[], catState: PhoneCategoryState[]): {
  required: PhoneDetailGroup<R>[];
  notRequired: PhoneDetailGroup<R>[];
} {
  const flags = new Map(catState.map((c) => [c.groupName, c.isRequired]));
  const byName = new Map<string, R[]>();
  for (const r of rows) byName.set(r.groupName, [...(byName.get(r.groupName) ?? []), r]);
  const names = Array.from(byName.keys());
  for (const c of catState) if (!byName.has(c.groupName) && !names.includes(c.groupName)) names.push(c.groupName);
  const groups = names.map((name): PhoneDetailGroup<R> => {
    const gRows = byName.get(name) ?? [];
    const required = detailCategoryRequired(gRows, flags.get(name));
    const { done, total } = detailProgress(gRows);
    return {
      key: name,
      name,
      required,
      status: detailStatus(required, gRows),
      done,
      total,
      right: `${done}/${total}`,
      rows: gRows,
    };
  });
  return { required: groups.filter((g) => g.required), notRequired: groups.filter((g) => !g.required) };
}

export function detailStatus(required: boolean, rows: PhoneDetailRow[]): RailStatus {
  if (!required) return "not_required";
  return detailCategoryComplete(rows) ? "complete" : "open";
}

export function detailChipText(done: number, total: number): string {
  return `${done} / ${total} done`;
}

/** A Details item reads muted when its group or the item itself is out of the job. */
export function detailItemMuted(groupRequired: boolean, row: PhoneDetailRow): boolean {
  return !groupRequired || row.required === false;
}

/** The Required tick: null (never touched) reads as required (r8 E2). */
export function detailItemTicked(row: PhoneDetailRow): boolean {
  return row.required !== false;
}

/** First required group, else the first group, else "". */
export function defaultGroupKey(required: { key: string }[], notRequired: { key: string }[]): string {
  return required[0]?.key ?? notRequired[0]?.key ?? "";
}

// ── Labour ──────────────────────────────────────────────────────────────────

export interface PhoneLabourCategory {
  id: string;
  name: string;
  status?: string | null;
  isRequired?: boolean | null;
  totalHours?: number | null;
}

export interface PhoneLabourItem {
  key: string;
  name: string;
  required: boolean;
  status: RailStatus;
  hours: number;
  /** Picker right text: "38 h". */
  right: string;
}

export function labourHoursText(h: number | null | undefined): string {
  return `${formatHours(Number(h) || 0)} h`;
}

export function labourChipText(h: number | null | undefined): string {
  return `${formatHours(Number(h) || 0)} hrs`;
}

export function labourRailStatus(c: PhoneLabourCategory): RailStatus {
  if (!labourCategoryRequired(c)) return "not_required";
  return labourCategoryStatus(c.status) === "complete" ? "complete" : "open";
}

export function phoneLabourItems(cats: PhoneLabourCategory[]): { required: PhoneLabourItem[]; notRequired: PhoneLabourItem[] } {
  const items = cats.map((c): PhoneLabourItem => ({
    key: c.id,
    name: c.name,
    required: labourCategoryRequired(c),
    status: labourRailStatus(c),
    hours: Number(c.totalHours) || 0,
    right: labourHoursText(c.totalHours),
  }));
  return { required: items.filter((i) => i.required), notRequired: items.filter((i) => !i.required) };
}

/** A task's Hours cell: the desktop Total (men × hours, rows that count), "–" for none. */
export function labourTaskHoursText(t: LabourRowLike): string {
  const h = labourRowTotal(t);
  return h > 0 ? formatHours(h) : "–";
}
