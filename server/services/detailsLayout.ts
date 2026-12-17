/**
 * Details sheet layouts (estimates round 7) and the read-only rules for
 * Details + Labour.
 *
 *  - The company layout lives in detail_field_groups + detail_field_defs.
 *    Reading never writes: a built-in with no row, or a company with no
 *    bands yet, is filled in from the defaults in memory.
 *  - A template set may carry its own layout (enote_template_sets.layout);
 *    an estimate made from it uses that layout.
 *  - Saving takes a whole layout (the shape the sheet draws) and writes the
 *    difference: bands made/renamed/reordered/retired, columns moved, renamed,
 *    hidden, resized. Built-ins are never deleted; nothing is deleted.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import * as schema from "@shared/schema";
import {
  DEFAULT_BANDS, layoutFromRows, mergeTemplateLayout, normaliseLayout, parseLayout,
  type DetailsLayout, type StoredDef, type StoredGroup,
} from "@shared/detailsLayout";
import { LABOUR_LAYOUT_KEY, parseLabourLayout, type LabourLayout } from "@shared/labourLayout";
import { isArchivedEstimate } from "@shared/estimateStatus";

/** A band id the client made up for a band it hasn't saved yet. */
const isNewBandId = (id: string) => id.startsWith("new:") || id.startsWith("default:");

async function companyRows(companyId: string): Promise<{ groups: StoredGroup[]; defs: StoredDef[]; everHadGroups: boolean }> {
  const [groups, defs] = await Promise.all([
    db.select().from(schema.detailFieldGroups).where(eq(schema.detailFieldGroups.companyId, companyId)),
    db.select().from(schema.detailFieldDefs).where(eq(schema.detailFieldDefs.companyId, companyId)),
  ]);
  return { groups: groups as StoredGroup[], defs: defs as unknown as StoredDef[], everHadGroups: groups.length > 0 };
}

/** The company layout. */
export async function loadCompanyLayout(companyId: string): Promise<DetailsLayout> {
  const { groups, defs, everHadGroups } = await companyRows(companyId);
  // A company made after 0179 has no bands yet: show the defaults (unsaved).
  const effectiveGroups: StoredGroup[] = everHadGroups
    ? groups
    : DEFAULT_BANDS.map((name, i) => ({ id: `default:${name}`, name, sortOrder: i, isActive: true }));
  return layoutFromRows(effectiveGroups, defs);
}

export type LayoutSource = { kind: "company" } | { kind: "template"; setId: string; name: string };

/** The layout an estimate's Details use: its template's, else the company's. */
export async function loadEstimateLayout(
  estimate: { detailsTemplateSetId?: string | null },
  companyId: string,
): Promise<{ layout: DetailsLayout; source: LayoutSource }> {
  const setId = estimate.detailsTemplateSetId;
  const [company, set] = await Promise.all([
    loadCompanyLayout(companyId),
    setId
      ? db.select().from(schema.enoteTemplateSets)
          .where(and(eq(schema.enoteTemplateSets.id, setId), eq(schema.enoteTemplateSets.companyId, companyId)))
          .limit(1).then((r) => r[0])
      : Promise.resolve(undefined),
  ]);
  if (set?.layout && parseLayout(set.layout)) {
    return { layout: mergeTemplateLayout(set.layout, company), source: { kind: "template", setId: set.id, name: set.name } };
  }
  return { layout: company, source: { kind: "company" } };
}

/**
 * Round 9b: loadEstimateLayout by estimate id — the template set is found
 * through the estimate in the same query, so it needn't wait for the estimate
 * row first. Same answer as loadEstimateLayout.
 */
export async function loadEstimateLayoutById(
  estimateId: string,
  companyId: string,
): Promise<{ layout: DetailsLayout; source: LayoutSource }> {
  const [company, set] = await Promise.all([
    loadCompanyLayout(companyId),
    db.select({ set: schema.enoteTemplateSets }).from(schema.estimates)
      .innerJoin(schema.enoteTemplateSets, and(
        eq(schema.enoteTemplateSets.id, schema.estimates.detailsTemplateSetId),
        eq(schema.enoteTemplateSets.companyId, companyId),
      ))
      .where(eq(schema.estimates.id, estimateId))
      .limit(1).then((r) => r[0]?.set),
  ]);
  if (set?.layout && parseLayout(set.layout)) {
    return { layout: mergeTemplateLayout(set.layout, company), source: { kind: "template", setId: set.id, name: set.name } };
  }
  return { layout: company, source: { kind: "company" } };
}

/**
 * Save the company layout. Bands with made-up ids are created; bands missing
 * from the list are retired (their columns become ungrouped — the FK is SET
 * NULL and we clear it explicitly too). Returns the saved layout.
 */
export async function saveCompanyLayout(companyId: string, raw: unknown): Promise<DetailsLayout> {
  const parsed = parseLayout(raw);
  if (!parsed) throw Object.assign(new Error("Not a layout"), { status: 400 });
  const { groups, defs } = await companyRows(companyId);
  const ownGroupIds = new Set(groups.map((g) => g.id));
  const customIds = new Set(defs.filter((d) => !d.builtinKey && d.isActive).map((d) => d.id));

  await db.transaction(async (tx) => {
    // Bands: create the new ones, update the kept ones, retire the rest.
    const idMap = new Map<string, string>();
    const keep = new Set<string>();
    for (let i = 0; i < parsed.bands.length; i++) {
      const b = parsed.bands[i];
      if (ownGroupIds.has(b.id)) {
        keep.add(b.id);
        idMap.set(b.id, b.id);
        await tx.update(schema.detailFieldGroups).set({ name: b.name, sortOrder: i, isActive: true })
          .where(eq(schema.detailFieldGroups.id, b.id));
      } else if (isNewBandId(b.id) || !ownGroupIds.has(b.id)) {
        const [made] = await tx.insert(schema.detailFieldGroups)
          .values({ companyId, name: b.name, sortOrder: i } as any).returning();
        idMap.set(b.id, made.id);
        keep.add(made.id);
      }
    }
    const retire = groups.filter((g) => g.isActive && !keep.has(g.id)).map((g) => g.id);
    if (retire.length) {
      await tx.update(schema.detailFieldGroups).set({ isActive: false }).where(inArray(schema.detailFieldGroups.id, retire));
      await tx.update(schema.detailFieldDefs).set({ groupId: null })
        .where(and(eq(schema.detailFieldDefs.companyId, companyId), inArray(schema.detailFieldDefs.groupId, retire)));
    }

    // Columns: one UPDATE (or INSERT, for a built-in with no row yet) each.
    const builtinRows = new Map(defs.filter((d) => d.builtinKey).map((d) => [d.builtinKey!, d]));
    for (let i = 0; i < parsed.columns.length; i++) {
      const c = parsed.columns[i];
      const values = {
        label: c.label || undefined,
        groupId: c.groupId ? idMap.get(c.groupId) ?? null : null,
        hidden: c.hidden,
        width: c.width,
        displayOrder: i,
        updatedAt: new Date(),
      };
      if (c.builtIn) {
        const row = builtinRows.get(c.key);
        if (row) {
          await tx.update(schema.detailFieldDefs).set(values as any).where(eq(schema.detailFieldDefs.id, row.id));
        } else {
          await tx.insert(schema.detailFieldDefs).values({
            companyId, builtinKey: c.key, type: c.type, options: [], ...values, label: c.label || c.key,
          } as any);
        }
      } else if (customIds.has(c.key)) {
        await tx.update(schema.detailFieldDefs).set(values as any)
          .where(and(eq(schema.detailFieldDefs.id, c.key), eq(schema.detailFieldDefs.companyId, companyId)));
      }
    }
  });
  return loadCompanyLayout(companyId);
}

/** Save a template set's own layout (as the sheet sends it). */
export async function saveTemplateLayout(setId: string, companyId: string, raw: unknown): Promise<DetailsLayout> {
  const parsed = parseLayout(raw);
  if (!parsed) throw Object.assign(new Error("Not a layout"), { status: 400 });
  // Made-up band ids are fine to keep inside a template: they're only labels there.
  await db.update(schema.enoteTemplateSets).set({ layout: parsed as any })
    .where(and(eq(schema.enoteTemplateSets.id, setId), eq(schema.enoteTemplateSets.companyId, companyId)));
  return mergeTemplateLayout(parsed, await loadCompanyLayout(companyId));
}

/** B5: what a new template made from an estimate carries — the layout it uses now. */
export async function snapshotLayoutForTemplate(estimateId: string, companyId: string): Promise<DetailsLayout> {
  const [est] = await db.select({ detailsTemplateSetId: schema.estimates.detailsTemplateSetId })
    .from(schema.estimates).where(eq(schema.estimates.id, estimateId)).limit(1);
  const { layout } = await loadEstimateLayout(est ?? {}, companyId);
  return normaliseLayout(layout);
}

// ── Labour layout ─────────────────────────────────────────────────────────────

export async function loadLabourLayout(companyId: string): Promise<LabourLayout> {
  const [row] = await db.select().from(schema.companyUiLayouts)
    .where(and(eq(schema.companyUiLayouts.companyId, companyId), eq(schema.companyUiLayouts.layoutKey, LABOUR_LAYOUT_KEY)))
    .limit(1);
  return parseLabourLayout(row?.layout);
}

export async function saveLabourLayout(companyId: string, raw: unknown): Promise<LabourLayout> {
  const layout = parseLabourLayout(raw);
  await db.insert(schema.companyUiLayouts)
    .values({ companyId, layoutKey: LABOUR_LAYOUT_KEY, layout: layout as any } as any)
    .onConflictDoUpdate({
      target: [schema.companyUiLayouts.companyId, schema.companyUiLayouts.layoutKey],
      set: { layout: layout as any, updatedAt: new Date() },
    });
  return layout;
}

// ── Read-only (C1) ──────────────────────────────────────────────────────────

/** The header's padlock rule: locked (approved/contract always are) or archived. */
export function estimateTakesNoWrites(e: { isLocked?: boolean | null; status?: string | null }): boolean {
  return !!e.isLocked || isArchivedEstimate(e.status);
}

/**
 * Labour is per project: it locks only when EVERY estimate on the project is
 * read-only. A project with no estimates keeps its labour editable.
 */
export async function projectLabourReadOnly(projectId: string): Promise<boolean> {
  return (await projectLabourLockState(projectId)).readOnly;
}

/**
 * Round 8 (E1/E3): the same rule, with the reason. "archived" only when every
 * estimate is archived; otherwise a read-only Labour is "locked".
 */
export async function projectLabourLockState(projectId: string): Promise<{ readOnly: boolean; reason: "locked" | "archived" | null }> {
  const rows = await db.select({ isLocked: schema.estimates.isLocked, status: schema.estimates.status })
    .from(schema.estimates).where(eq(schema.estimates.projectId, projectId));
  return labourLockStateOf(rows);
}

export function labourLockStateOf(rows: { isLocked?: boolean | null; status?: string | null }[]): { readOnly: boolean; reason: "locked" | "archived" | null } {
  const readOnly = rows.length > 0 && rows.every(estimateTakesNoWrites);
  if (!readOnly) return { readOnly, reason: null };
  return { readOnly, reason: rows.every(r => isArchivedEstimate(r.status)) ? "archived" : "locked" };
}

/**
 * Which estimate (or project) a Details/Labour write touches, from its URL,
 * limited to the caller's company. null = not ours / not found: the route's
 * own ownership check answers that.
 */
export async function readOnlyTargetFor(
  path: string,
  companyId: string,
): Promise<{ kind: "estimate"; readOnly: boolean } | { kind: "labour"; readOnly: boolean } | null> {
  let m: RegExpMatchArray | null;
  const estimateById = async (id: string) => {
    const [e] = await db.select({ isLocked: schema.estimates.isLocked, status: schema.estimates.status })
      .from(schema.estimates).innerJoin(schema.projects, eq(schema.projects.id, schema.estimates.projectId))
      .where(and(eq(schema.estimates.id, id), eq(schema.projects.companyId, companyId))).limit(1);
    return e ? { kind: "estimate" as const, readOnly: estimateTakesNoWrites(e) } : null;
  };
  const labourForProject = async (projectId: string | null | undefined) =>
    projectId ? { kind: "labour" as const, readOnly: await projectLabourReadOnly(projectId) } : null;

  if ((m = path.match(/^\/api\/estimates\/([^/]+)\/(enotes|apply-enote-template|save-as-enote-template)(\/|$)/))) {
    if (m[2] === "save-as-enote-template") return null; // reads the estimate, writes a template
    return estimateById(m[1]);
  }
  if ((m = path.match(/^\/api\/estimate-enotes\/([^/]+)/))) {
    const [r] = await db.select({ estimateId: schema.estimateEnotes.estimateId })
      .from(schema.estimateEnotes).where(eq(schema.estimateEnotes.id, m[1])).limit(1);
    return r ? estimateById(r.estimateId) : null;
  }
  if ((m = path.match(/^\/api\/enote-attachments\/([^/]+)/))) {
    const [r] = await db.select({ estimateId: schema.estimateEnotes.estimateId })
      .from(schema.enoteAttachments)
      .innerJoin(schema.estimateEnotes, eq(schema.estimateEnotes.id, schema.enoteAttachments.enoteId))
      .where(eq(schema.enoteAttachments.id, m[1])).limit(1);
    return r ? estimateById(r.estimateId) : null;
  }
  if ((m = path.match(/^\/api\/projects\/([^/]+)\/labour-estimate(\/|$)/))) {
    const [p] = await db.select({ id: schema.projects.id }).from(schema.projects)
      .where(and(eq(schema.projects.id, m[1]), eq(schema.projects.companyId, companyId))).limit(1);
    return labourForProject(p?.id);
  }
  if ((m = path.match(/^\/api\/labour-estimates\/([^/]+)/))) {
    const [r] = await db.select({ projectId: schema.labourEstimates.projectId }).from(schema.labourEstimates)
      .where(and(eq(schema.labourEstimates.id, m[1]), eq(schema.labourEstimates.companyId, companyId))).limit(1);
    return labourForProject(r?.projectId);
  }
  if ((m = path.match(/^\/api\/labour-estimate-categories\/([^/]+)/))) {
    const [r] = await db.select({ projectId: schema.labourEstimates.projectId })
      .from(schema.labourEstimateCategories)
      .innerJoin(schema.labourEstimates, eq(schema.labourEstimates.id, schema.labourEstimateCategories.labourEstimateId))
      .where(and(eq(schema.labourEstimateCategories.id, m[1]), eq(schema.labourEstimates.companyId, companyId))).limit(1);
    return labourForProject(r?.projectId);
  }
  if ((m = path.match(/^\/api\/labour-estimate-tasks\/([^/]+)/))) {
    const [r] = await db.select({ projectId: schema.labourEstimates.projectId })
      .from(schema.labourEstimateTasks)
      .innerJoin(schema.labourEstimateCategories, eq(schema.labourEstimateCategories.id, schema.labourEstimateTasks.categoryId))
      .innerJoin(schema.labourEstimates, eq(schema.labourEstimates.id, schema.labourEstimateCategories.labourEstimateId))
      .where(and(eq(schema.labourEstimateTasks.id, m[1]), eq(schema.labourEstimates.companyId, companyId))).limit(1);
    return labourForProject(r?.projectId);
  }
  return null;
}

export const DETAILS_LOCKED_MESSAGE = "This estimate is locked, so its Details can't be changed. Unlock it to edit.";
export const LABOUR_LOCKED_MESSAGE = "Every estimate on this project is locked, so its Labour can't be changed. Unlock an estimate to edit.";

// For tests: the bands/defs count, without importing schema there.
export async function countCompanyLayoutRows(companyId: string) {
  const [g] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.detailFieldGroups)
    .where(eq(schema.detailFieldGroups.companyId, companyId));
  const [d] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.detailFieldDefs)
    .where(eq(schema.detailFieldDefs.companyId, companyId));
  return { groups: Number(g.n), defs: Number(d.n) };
}
