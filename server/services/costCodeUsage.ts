/**
 * Where a cost code is used, and moving every use to another code.
 *
 * One list of references, read by both the usage check (which blocks DELETE)
 * and Replace (which moves them all). A reference is anything that stores the
 * code's id: FK columns, the text columns that hold an id (estimate_items,
 * variation_items, allowance_items), and JSON blobs (scope stage trackers,
 * estimate / PO templates). Older variation lines hold the code TEXT ("300")
 * rather than the id — those count too, matched within the company.
 *
 * Adding a table that stores a cost code id? Add it to REFS, or deleting a
 * code will leave it pointing at nothing.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import * as schema from "@shared/schema";

type Exec = typeof db | any;

/** Where a reference lives: on a job, on an estimate, or in company setup. */
export type UsageScope = "project" | "estimate" | "setup";

interface Ref {
  key: string;
  label: string;
  scope: UsageScope;
  /** Rows referencing the code: project_id, estimate_id, line_id, line_label. */
  rows: (id: string, code: string, companyId: string) => SQL;
  /** Point every reference at `to` instead (statements run in order). */
  move: (from: string, code: string, to: string, companyId: string) => SQL | SQL[];
}

// Text / json blobs: an exact-quoted UUID can't collide with anything else.
const jsonHas = (col: SQL, id: string) => sql`${col}::text LIKE ${'%"' + id + '"%'}`;
const jsonMove = (col: SQL, cast: SQL, from: string, to: string) =>
  sql`${col} = replace(${col}::text, ${'"' + from + '"'}, ${'"' + to + '"'})::${cast}`;

const REFS: Ref[] = [
  {
    key: "estimate_items", label: "estimate lines", scope: "estimate",
    rows: (id, _c, co) => sql`SELECT e.project_id, e.id AS estimate_id, ei.id AS line_id, ei.name AS line_label
      FROM estimate_items ei JOIN estimates e ON e.id = ei.estimate_id JOIN projects p ON p.id = e.project_id
      WHERE ei.cost_code = ${id} AND p.company_id = ${co}`,
    move: (from, _c, to) => sql`UPDATE estimate_items SET cost_code = ${to} WHERE cost_code = ${from}`,
  },
  {
    key: "estimate_groups", label: "estimate groups", scope: "estimate",
    rows: (id) => sql`SELECT e.project_id, e.id AS estimate_id, eg.id AS line_id, eg.name AS line_label
      FROM estimate_groups eg JOIN estimates e ON e.id = eg.estimate_id WHERE eg.default_cost_code = ${id}`,
    move: (from, _c, to) => sql`UPDATE estimate_groups SET default_cost_code = ${to} WHERE default_cost_code = ${from}`,
  },
  {
    key: "allowance_items", label: "allowance lines", scope: "project",
    rows: (id, _c, co) => sql`SELECT e.project_id, NULL AS estimate_id, ai.id AS line_id, ai.description AS line_label
      FROM allowance_items ai JOIN estimate_items ei ON ei.id = ai.estimate_item_id
      JOIN estimates e ON e.id = ei.estimate_id JOIN projects p ON p.id = e.project_id
      WHERE ai.cost_code = ${id} AND p.company_id = ${co}`,
    move: (from, _c, to) => sql`UPDATE allowance_items SET cost_code = ${to} WHERE cost_code = ${from}`,
  },
  {
    key: "variation_items", label: "variation lines", scope: "project",
    rows: (id, code, co) => sql`SELECT v.project_id, NULL AS estimate_id, vi.id AS line_id, vi.description AS line_label
      FROM variation_items vi JOIN variations v ON v.id = vi.variation_id JOIN projects p ON p.id = v.project_id
      WHERE (vi.cost_code = ${id} OR vi.cost_code = ${code}) AND p.company_id = ${co}`,
    move: (from, code, to, co) => sql`UPDATE variation_items vi SET cost_code = ${to}
      FROM variations v, projects p
      WHERE v.id = vi.variation_id AND p.id = v.project_id AND p.company_id = ${co}
        AND (vi.cost_code = ${from} OR vi.cost_code = ${code})`,
  },
  {
    key: "budget_line_items", label: "budget lines", scope: "project",
    rows: (id) => sql`SELECT b.project_id, NULL AS estimate_id, bli.id AS line_id, bli.cost_code_title AS line_label
      FROM budget_line_items bli JOIN budgets b ON b.id = bli.budget_id WHERE bli.cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE budget_line_items SET cost_code_id = ${to},
      cost_code_title = (SELECT title FROM cost_codes WHERE id = ${to}) WHERE cost_code_id = ${from}`,
  },
  {
    key: "labour_hours_budget", label: "labour hours rows", scope: "project",
    rows: (id) => sql`SELECT project_id, NULL AS estimate_id, id AS line_id, cost_code_title AS line_label
      FROM labour_hours_budget WHERE cost_code_id = ${id}`,
    // Worked out again from the estimate + timesheets; drop the stale rows.
    move: (from) => sql`DELETE FROM labour_hours_budget WHERE cost_code_id = ${from}`,
  },
  {
    key: "project_labour_forecasts", label: "labour forecast inputs", scope: "project",
    rows: (id) => sql`SELECT project_id, NULL AS estimate_id, id AS line_id, NULL AS line_label
      FROM project_labour_forecasts WHERE cost_code_id = ${id}`,
    // One row per (project, code): where the job already has one on the
    // target, that one wins and the source's is dropped. Two statements — a
    // CTE's DELETE isn't visible to the UPDATE beside it.
    move: (from, _c, to) => [
      sql`DELETE FROM project_labour_forecasts f WHERE f.cost_code_id = ${from}
        AND EXISTS (SELECT 1 FROM project_labour_forecasts t WHERE t.project_id = f.project_id AND t.cost_code_id = ${to})`,
      sql`UPDATE project_labour_forecasts SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
    ],
  },
  {
    key: "bill_line_items", label: "bill lines", scope: "project",
    rows: (id) => sql`SELECT b.project_id, NULL AS estimate_id, bli.id AS line_id, bli.description AS line_label
      FROM bill_line_items bli JOIN bills b ON b.id = bli.bill_id WHERE bli.cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE bill_line_items SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "purchase_orders", label: "purchase orders", scope: "project",
    rows: (id) => sql`SELECT project_id, NULL AS estimate_id, id AS line_id, po_number AS line_label
      FROM purchase_orders WHERE cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE purchase_orders SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "purchase_order_items", label: "PO lines", scope: "project",
    rows: (id) => sql`SELECT po.project_id, NULL AS estimate_id, poi.id AS line_id, poi.description AS line_label
      FROM purchase_order_items poi JOIN purchase_orders po ON po.id = poi.purchase_order_id WHERE poi.cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE purchase_order_items SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "timesheets", label: "timesheets", scope: "project",
    rows: (id) => sql`SELECT project_id, NULL AS estimate_id, id AS line_id, description AS line_label
      FROM timesheets WHERE cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE timesheets SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "timesheet_cost_codes", label: "timesheet splits", scope: "project",
    rows: (id) => sql`SELECT t.project_id, NULL AS estimate_id, tcc.id AS line_id, t.description AS line_label
      FROM timesheet_cost_codes tcc JOIN timesheets t ON t.id = tcc.timesheet_id WHERE tcc.cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE timesheet_cost_codes SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "client_invoice_items", label: "client invoice lines", scope: "project",
    rows: (id) => sql`SELECT ci.project_id, NULL AS estimate_id, cii.id AS line_id, cii.description AS line_label
      FROM client_invoice_items cii JOIN client_invoices ci ON ci.id = cii.invoice_id WHERE cii.cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE client_invoice_items SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "schedule_items", label: "schedule items", scope: "project",
    rows: (id) => sql`SELECT s.project_id, NULL AS estimate_id, si.id AS line_id, si.name AS line_label
      FROM schedule_items si JOIN schedules s ON s.id = si.schedule_id WHERE si.cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE schedule_items SET cost_code_id = ${to},
      cost_code_title = (SELECT title FROM cost_codes WHERE id = ${to}) WHERE cost_code_id = ${from}`,
  },
  {
    key: "scope_items", label: "scope items", scope: "project",
    rows: (id) => sql`SELECT project_id, NULL AS estimate_id, id AS line_id, title AS line_label
      FROM scope_items WHERE cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE scope_items SET cost_code_id = ${to},
      cost_code_title = (SELECT title FROM cost_codes WHERE id = ${to}) WHERE cost_code_id = ${from}`,
  },
  {
    key: "scope_stages", label: "scope stage labour trackers", scope: "project",
    rows: (id) => sql`SELECT project_id, NULL AS estimate_id, id AS line_id, name AS line_label
      FROM scope_stages WHERE ${jsonHas(sql`labour_trackers`, id)}`,
    move: (from, _c, to) => sql`UPDATE scope_stages SET ${jsonMove(sql`labour_trackers`, sql`jsonb`, from, to)}
      WHERE ${jsonHas(sql`labour_trackers`, from)}`,
  },
  {
    key: "defects", label: "defects", scope: "project",
    rows: (id) => sql`SELECT project_id, NULL AS estimate_id, id AS line_id, title AS line_label
      FROM defects WHERE cost_code_id = ${id} OR backcharge_cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE defects SET
      cost_code_id = CASE WHEN cost_code_id = ${from} THEN ${to} ELSE cost_code_id END,
      backcharge_cost_code_id = CASE WHEN backcharge_cost_code_id = ${from} THEN ${to} ELSE backcharge_cost_code_id END
      WHERE cost_code_id = ${from} OR backcharge_cost_code_id = ${from}`,
  },
  {
    key: "rfq_items", label: "RFQ lines", scope: "project",
    rows: (id) => sql`SELECT r.project_id, NULL AS estimate_id, ri.id AS line_id, ri.description AS line_label
      FROM rfq_items ri JOIN rfqs r ON r.id = ri.rfq_id WHERE ri.cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE rfq_items SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  // ── Company setup ───────────────────────────────────────────────────────
  {
    key: "price_list_items", label: "price list items", scope: "setup",
    rows: (id) => sql`SELECT NULL AS project_id, NULL AS estimate_id, id AS line_id, name AS line_label
      FROM price_list_items WHERE cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE price_list_items SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "assemblies", label: "assemblies", scope: "setup",
    rows: (id) => sql`SELECT NULL AS project_id, NULL AS estimate_id, id AS line_id, name AS line_label
      FROM assemblies WHERE cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE assemblies SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "assembly_components", label: "assembly components", scope: "setup",
    rows: (id) => sql`SELECT NULL AS project_id, NULL AS estimate_id, id AS line_id, name AS line_label
      FROM assembly_components WHERE cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE assembly_components SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  },
  {
    key: "contacts", label: "contacts' default code", scope: "setup",
    rows: (id) => sql`SELECT NULL AS project_id, NULL AS estimate_id, id AS line_id, name AS line_label
      FROM contacts WHERE default_cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE contacts SET default_cost_code_id = ${to} WHERE default_cost_code_id = ${from}`,
  },
  {
    key: "suppliers", label: "suppliers' default code", scope: "setup",
    rows: (id) => sql`SELECT NULL AS project_id, NULL AS estimate_id, id AS line_id, name AS line_label
      FROM suppliers WHERE default_cost_code_id = ${id}`,
    move: (from, _c, to) => sql`UPDATE suppliers SET default_cost_code_id = ${to} WHERE default_cost_code_id = ${from}`,
  },
  {
    key: "asset_register_settings", label: "vehicle charge code", scope: "setup",
    rows: (id, _c, co) => sql`SELECT NULL AS project_id, NULL AS estimate_id, company_id AS line_id, 'Vehicle charges' AS line_label
      FROM asset_register_settings WHERE recharge_cost_code_id = ${id} AND company_id = ${co}`,
    move: (from, _c, to) => sql`UPDATE asset_register_settings SET recharge_cost_code_id = ${to} WHERE recharge_cost_code_id = ${from}`,
  },
  {
    key: "estimate_templates", label: "estimate templates", scope: "setup",
    rows: (id, _c, co) => sql`SELECT NULL AS project_id, NULL AS estimate_id, id AS line_id, name AS line_label
      FROM estimate_templates WHERE company_id = ${co} AND ${jsonHas(sql`template_data`, id)}`,
    move: (from, _c, to, co) => sql`UPDATE estimate_templates SET ${jsonMove(sql`template_data`, sql`json`, from, to)}
      WHERE company_id = ${co} AND ${jsonHas(sql`template_data`, from)}`,
  },
  {
    key: "purchase_order_templates", label: "PO templates", scope: "setup",
    rows: (id, _c, co) => sql`SELECT NULL AS project_id, NULL AS estimate_id, id AS line_id, name AS line_label
      FROM purchase_order_templates WHERE company_id = ${co}
        AND (${jsonHas(sql`items`, id)} OR ${jsonHas(sql`favorite_cost_code_ids`, id)})`,
    move: (from, _c, to, co) => sql`UPDATE purchase_order_templates SET
        ${jsonMove(sql`items`, sql`json`, from, to)},
        ${jsonMove(sql`favorite_cost_code_ids`, sql`json`, from, to)}
      WHERE company_id = ${co} AND (${jsonHas(sql`items`, from)} OR ${jsonHas(sql`favorite_cost_code_ids`, from)})`,
  },
];

/** Who has it starred — not "use", just tidied up when the code goes. */
const FAVOURITES = {
  move: (from: string, to: string) => [
    sql`DELETE FROM favorite_cost_codes f WHERE f.cost_code_id = ${from}
      AND EXISTS (SELECT 1 FROM favorite_cost_codes t WHERE t.user_id = f.user_id AND t.cost_code_id = ${to})`,
    sql`UPDATE favorite_cost_codes SET cost_code_id = ${to} WHERE cost_code_id = ${from}`,
  ],
  remove: (id: string) => sql`DELETE FROM favorite_cost_codes WHERE cost_code_id = ${id}`,
};

export interface UsageLine {
  table: string;
  label: string;
  projectId: string | null;
  projectName: string | null;
  estimateId: string | null;
  estimateName: string | null;
  lineId: string;
  lineLabel: string | null;
}

export interface CostCodeUsage {
  costCodeId: string;
  code: string;
  title: string;
  total: number;
  projects: number;
  estimates: number;
  /** Count per reference table (only tables with uses). */
  byTable: { table: string; label: string; scope: UsageScope; count: number }[];
  /** The affected lines, for Replace's preview (capped at `lineLimit`). */
  lines: UsageLine[];
}

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);

/** Every use of one cost code. `null` when the code isn't this company's. */
export async function getCostCodeUsage(
  costCodeId: string,
  companyId: string,
  opts: { exec?: Exec; lineLimit?: number } = {},
): Promise<CostCodeUsage | null> {
  const exec = opts.exec ?? db;
  const [cc] = rowsOf(await exec.execute(sql`SELECT id, code, title FROM cost_codes
    WHERE id = ${costCodeId} AND company_id = ${companyId}`));
  if (!cc) return null;

  const union = sql.join(
    REFS.map((r) => sql`SELECT ${r.key}::text AS tbl, x.project_id::text, x.estimate_id::text, x.line_id::text, x.line_label::text
      FROM (${r.rows(cc.id, cc.code, companyId)}) x`),
    sql` UNION ALL `,
  );
  const all = rowsOf(await exec.execute(sql`SELECT u.*, p.name AS project_name, e.name AS estimate_name
    FROM (${union}) u
    LEFT JOIN projects p ON p.id = u.project_id
    LEFT JOIN estimates e ON e.id = u.estimate_id
    ORDER BY p.name NULLS LAST, u.tbl`));

  const byKey = new Map(REFS.map((r) => [r.key, r]));
  const counts = new Map<string, number>();
  for (const row of all) counts.set(row.tbl, (counts.get(row.tbl) ?? 0) + 1);
  const limit = opts.lineLimit ?? 200;
  return {
    costCodeId: cc.id,
    code: cc.code,
    title: cc.title,
    total: all.length,
    projects: new Set(all.map((r) => r.project_id).filter(Boolean)).size,
    estimates: new Set(all.map((r) => r.estimate_id).filter(Boolean)).size,
    byTable: REFS.filter((r) => counts.has(r.key)).map((r) => ({
      table: r.key, label: r.label, scope: r.scope, count: counts.get(r.key)!,
    })),
    lines: all.slice(0, limit).map((r) => ({
      table: r.tbl,
      label: byKey.get(r.tbl)?.label ?? r.tbl,
      projectId: r.project_id ?? null,
      projectName: r.project_name ?? null,
      estimateId: r.estimate_id ?? null,
      estimateName: r.estimate_name ?? null,
      lineId: r.line_id,
      lineLabel: r.line_label ?? null,
    })),
  };
}

/** "127 is used on 3 projects and 2 estimates" — plus setup when that's all. */
export function describeUsage(u: Pick<CostCodeUsage, "code" | "projects" | "estimates" | "byTable" | "total">): string {
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const parts: string[] = [];
  if (u.projects) parts.push(plural(u.projects, "project"));
  if (u.estimates) parts.push(plural(u.estimates, "estimate"));
  const setup = u.byTable.filter((t) => t.scope === "setup");
  if (setup.length) parts.push(setup.map((t) => t.label).join(", "));
  if (!parts.length) parts.push(plural(u.total, "line"));
  const last = parts.pop()!;
  return `${u.code} is used on ${parts.length ? `${parts.join(", ")} and ${last}` : last}`;
}

export class CostCodeInUseError extends Error {
  constructor(public usage: CostCodeUsage) {
    super(describeUsage(usage));
  }
}

/**
 * Delete a code that nothing uses. In use → CostCodeInUseError (the route
 * answers 409). Checked and deleted in one transaction, so a line saved in
 * between can't be orphaned.
 */
export async function deleteUnusedCostCode(costCodeId: string, companyId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Lock the code row: a concurrent Replace or delete waits.
    const locked = rowsOf(await tx.execute(sql`SELECT id FROM cost_codes
      WHERE id = ${costCodeId} AND company_id = ${companyId} FOR UPDATE`));
    if (!locked.length) return false;
    const usage = await getCostCodeUsage(costCodeId, companyId, { exec: tx, lineLimit: 0 });
    if (!usage) return false;
    if (usage.total > 0) throw new CostCodeInUseError(usage);
    await tx.execute(FAVOURITES.remove(costCodeId));
    await tx.execute(sql`DELETE FROM cost_codes WHERE id = ${costCodeId} AND company_id = ${companyId}`);
    return true;
  });
}

export interface ReplaceResult {
  from: { id: string; code: string; title: string };
  to: { id: string; code: string; title: string };
  moved: { table: string; count: number }[];
  total: number;
  /** What happened to the old code afterwards. */
  source: "deleted" | "archived";
}

/**
 * Move every reference from one code to another, in one transaction, and log
 * it. Then the old code is deleted (Replace from the delete flow) or archived
 * (Merge, which keeps it for history).
 */
export async function replaceCostCode(input: {
  fromId: string;
  toId: string;
  companyId: string;
  user: { id: string; name: string | null };
  then: "delete" | "archive";
}): Promise<ReplaceResult> {
  const { fromId, toId, companyId, user } = input;
  if (fromId === toId) throw new ReplaceError(400, "Pick a different cost code to replace it with");
  return db.transaction(async (tx) => {
    const codes = rowsOf(await tx.execute(sql`SELECT id, code, title, is_active FROM cost_codes
      WHERE company_id = ${companyId} AND id IN (${fromId}, ${toId}) FOR UPDATE`));
    const from = codes.find((c) => c.id === fromId);
    const to = codes.find((c) => c.id === toId);
    if (!from) throw new ReplaceError(404, "Cost code not found");
    if (!to) throw new ReplaceError(400, "The replacement cost code wasn't found");
    if (!to.is_active) throw new ReplaceError(400, "The replacement cost code is archived — pick an active one");

    const before = await getCostCodeUsage(fromId, companyId, { exec: tx, lineLimit: 0 });
    const run = async (q: SQL | SQL[]) => { for (const one of Array.isArray(q) ? q : [q]) await tx.execute(one); };
    for (const r of REFS) await run(r.move(fromId, from.code, toId, companyId));
    await run(FAVOURITES.move(fromId, toId));

    // Proof: nothing points at the old code any more.
    const after = await getCostCodeUsage(fromId, companyId, { exec: tx, lineLimit: 0 });
    if (after && after.total > 0) {
      throw new Error(`Replace left ${after.total} reference(s) on ${from.code}: ${after.byTable.map((t) => t.table).join(", ")}`);
    }

    if (input.then === "delete") {
      await tx.execute(sql`DELETE FROM cost_codes WHERE id = ${fromId} AND company_id = ${companyId}`);
    } else {
      await tx.execute(sql`UPDATE cost_codes SET is_archived = true, is_active = false, updated_at = now()
        WHERE id = ${fromId} AND company_id = ${companyId}`);
    }

    const moved = (before?.byTable ?? []).map((t) => ({ table: t.table, count: t.count }));
    const total = before?.total ?? 0;
    const source = input.then === "delete" ? "deleted" : "archived";
    await tx.insert(schema.activities).values({
      companyId,
      userId: user.id,
      userName: user.name,
      activityType: "other",
      action: "cost_code_replaced",
      entityId: toId,
      entityName: `${to.code} - ${to.title}`,
      description: `Replaced cost code ${from.code} - ${from.title} with ${to.code} - ${to.title} on ${total} line${total === 1 ? "" : "s"}; ${from.code} ${source}`,
      metadata: { fromId, fromCode: from.code, fromTitle: from.title, toId, toCode: to.code, toTitle: to.title, moved, total, source },
    });
    return {
      from: { id: from.id, code: from.code, title: from.title },
      to: { id: to.id, code: to.code, title: to.title },
      moved, total, source,
    };
  });
}

/** Who did it, for the activity log. */
export function costCodeActor(user: object) {
  // req.user's type is shadowed to an empty interface in routes.ts; read the
  // fields structurally.
  const u = user as { id: string; firstName?: string | null; lastName?: string | null };
  return { id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || null };
}

export class ReplaceError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Archived codes still used somewhere, with their use counts — Settings →
 * Budget lists the labour ones so they can still be given a role.
 */
export async function getArchivedCodesInUse(
  companyId: string,
  opts: { labourOnly?: boolean; exec?: Exec } = {},
): Promise<Map<string, CostCodeUsage>> {
  const exec = opts.exec ?? db;
  // One usage read per archived code — fine for the handful there are, and
  // labourOnly keeps Settings → Budget to the few that matter there.
  const archived = rowsOf(await exec.execute(sql`SELECT id FROM cost_codes
    WHERE company_id = ${companyId} AND is_active = false
      ${opts.labourOnly ? sql`AND is_labour = true` : sql``}`));
  const out = new Map<string, CostCodeUsage>();
  for (const a of archived) {
    const u = await getCostCodeUsage(a.id, companyId, { exec, lineLimit: 0 });
    if (u && u.total > 0) out.set(a.id, u);
  }
  return out;
}

export const COST_CODE_REFERENCE_TABLES = REFS.map((r) => r.key);
