/**
 * Hands out every document number. The format is in shared/documentNumbers.ts;
 * the prefix, scope and padding are the company's own, from Settings > System
 * Configuration > Documents.
 *
 * A number is taken in the same transaction as the record it goes on, with the
 * run ("6702-VO-") locked until that commits. So two people saving at once
 * can't get the same one, and a save that fails gives its number back.
 */
import type { Response } from "express";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db";
import * as schema from "@shared/schema";
import {
  DOCUMENT_TYPES, DOCUMENT_TYPE_INFO, JOB_NUMBER_REQUIRED, JOB_NUMBER_REQUIRED_MESSAGE, NUMBER_TAKEN,
  cleanOverride, formatNumber, jobCode, numberSettingsProblem, numberStem, resolveNumberSettings,
  sequenceIn, supplierLetter,
  type DocumentNumberSettings, type DocumentType,
} from "@shared/documentNumbers";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Conn = Tx | typeof db;

export class JobNumberRequiredError extends Error {
  constructor(public projectId: string, public projectName: string | null) {
    super(JOB_NUMBER_REQUIRED_MESSAGE);
    this.name = "JobNumberRequiredError";
  }
}

/** A number that can't be used, or can't be changed. The message is for the user. */
export class DocumentNumberError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = "DocumentNumberError";
  }
}

/** Put first in a create route's catch: answers the numbering errors, false for anything else. */
export function sendNumberingError(res: Response, err: unknown): boolean {
  if (err instanceof JobNumberRequiredError) {
    res.status(422).json({
      error: err.message, code: JOB_NUMBER_REQUIRED, projectId: err.projectId, projectName: err.projectName,
    });
    return true;
  }
  if (err instanceof DocumentNumberError) {
    res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return true;
  }
  return false;
}

// ── where each type keeps its number ────────────────────────────────────────

interface Source {
  table: string;
  column: string;
  /** Has its own company_id. Otherwise the company comes from the project. */
  company: boolean;
  /** Only while this holds can the number be typed over. Null = never. */
  draft: string | null;
}

const PO: Source = { table: "purchase_orders", column: "po_number", company: true, draft: "t.status = 'draft'" };
const BILL: Source = { table: "bills", column: "bill_number", company: true, draft: "t.status = 'draft' AND t.xero_invoice_id IS NULL" };

const SOURCES: Record<DocumentType, Source> = {
  // Revisions share one number, so it can only be changed while there is one version.
  estimate: {
    table: "estimates", column: "estimate_number", company: false,
    draft: "t.status = 'draft' AND t.parent_estimate_id IS NULL AND NOT EXISTS (SELECT 1 FROM estimates r WHERE r.parent_estimate_id = t.id)",
  },
  proposal: {
    table: "proposals", column: "proposal_number", company: true,
    draft: "t.status = 'draft' AND t.parent_proposal_id IS NULL AND NOT EXISTS (SELECT 1 FROM proposals r WHERE r.parent_proposal_id = t.id)",
  },
  rfq: { table: "rfqs", column: "rfq_number", company: true, draft: "t.status = 'draft'" },
  selection: { table: "selections", column: "selection_number", company: false, draft: "t.status = 'draft'" },
  purchase_order: PO, site_po: PO, sub_po: PO,
  variation: { table: "variations", column: "variation_number", company: false, draft: "t.status = 'draft'" },
  client_invoice: { table: "client_invoices", column: "invoice_number", company: true, draft: "t.status = 'draft' AND t.xero_invoice_id IS NULL" },
  credit_note: BILL, bill: BILL,
  // Defects and minutes have no draft stage, so their numbers are never typed over.
  defect: { table: "defects", column: "defect_number", company: true, draft: null },
  rfi: { table: "rfis", column: "rfi_number", company: true, draft: "t.status = 'draft'" },
  minute: { table: "minutes", column: "minute_number", company: false, draft: null },
};

/** The company a row belongs to, whichever way its table records it. */
function ownerSql(type: DocumentType): string {
  const s = SOURCES[type];
  if (type === "minute") return "COALESCE(p.company_id, (SELECT u.company_id FROM users u WHERE u.id = t.owner_id))";
  return s.company ? "COALESCE(t.company_id, p.company_id)" : "p.company_id";
}
const fromSql = (type: DocumentType) => `FROM ${SOURCES[type].table} t LEFT JOIN projects p ON p.id = t.project_id`;

// ── settings ────────────────────────────────────────────────────────────────

export async function getNumberSettings(companyId: string, conn: Conn = db): Promise<DocumentNumberSettings> {
  const rows = await conn
    .select({ companyId: schema.systemConfiguration.companyId, saved: schema.systemConfiguration.documentNumbering })
    .from(schema.systemConfiguration)
    .where(eq(schema.systemConfiguration.companyId, companyId))
    .limit(1);
  return resolveNumberSettings(rows[0]?.saved);
}

async function highestUsed(conn: Conn, type: DocumentType, companyId: string, stem: string): Promise<number> {
  const { column } = SOURCES[type];
  const col = sql.raw(`upper(regexp_replace(t.${column}, '\\s', '', 'g'))`);
  const result: any = await conn.execute(sql`
    SELECT t.${sql.raw(column)} AS n ${sql.raw(fromSql(type))}
    WHERE ${sql.raw(ownerSql(type))} = ${companyId} AND starts_with(${col}, ${stem.toUpperCase()})
  `);
  let max = 0;
  for (const row of result.rows ?? []) max = Math.max(max, sequenceIn(row.n, stem) ?? 0);
  return max;
}

async function lastHandedOut(conn: Conn, companyId: string, stem: string): Promise<number> {
  const [row] = await conn.select({ n: schema.documentNumberCounters.lastNumber })
    .from(schema.documentNumberCounters)
    .where(and(eq(schema.documentNumberCounters.companyId, companyId), eq(schema.documentNumberCounters.stem, stem)))
    .limit(1);
  return row?.n ?? 0;
}

/** Lock a run until the transaction ends, and say how far it has got. */
async function lockRun(tx: Tx, companyId: string, stem: string): Promise<number> {
  const [row] = await tx.insert(schema.documentNumberCounters)
    .values({ companyId, stem, lastNumber: 0 })
    .onConflictDoUpdate({
      target: [schema.documentNumberCounters.companyId, schema.documentNumberCounters.stem],
      set: { updatedAt: new Date() },
    })
    .returning({ n: schema.documentNumberCounters.lastNumber });
  return row.n;
}

async function setRun(tx: Tx, companyId: string, stem: string, lastNumber: number): Promise<void> {
  await tx.update(schema.documentNumberCounters)
    .set({ lastNumber, updatedAt: new Date() })
    .where(and(eq(schema.documentNumberCounters.companyId, companyId), eq(schema.documentNumberCounters.stem, stem)));
}

/** The settings screen: the rules, the next company-wide numbers, and a real job to preview with. */
export async function getNumberSettingsView(companyId: string) {
  const settings = await getNumberSettings(companyId);
  const companyWide = DOCUMENT_TYPES.filter((t) => settings[t].scope === "company");
  const [next, sample] = await Promise.all([
    Promise.all(companyWide.map(async (type) => {
      const stem = numberStem(settings[type], null);
      const [counter, used] = await Promise.all([
        lastHandedOut(db, companyId, stem), highestUsed(db, type, companyId, stem),
      ]);
      return [type, Math.max(counter, used) + 1] as const;
    })),
    db.select({ name: schema.projects.name, jobNumber: schema.projects.jobNumber })
      .from(schema.projects)
      .where(and(
        eq(schema.projects.companyId, companyId),
        sql`NULLIF(trim(${schema.projects.jobNumber}), '') IS NOT NULL`,
      ))
      .orderBy(sql`${schema.projects.updatedAt} DESC NULLS LAST`)
      .limit(1),
  ]);
  return {
    settings,
    nextNumbers: Object.fromEntries(next) as Partial<Record<DocumentType, number>>,
    sampleJob: sample[0] ? { name: sample[0].name, jobNumber: jobCode(sample[0].jobNumber) } : null,
  };
}

export async function saveNumberSettings(
  companyId: string,
  input: { settings: unknown; nextNumbers?: Partial<Record<string, unknown>> },
  /** Makes sure the company has its own settings row to save on to. */
  ensureRow: () => Promise<unknown>,
) {
  const raw = (input.settings && typeof input.settings === "object" ? input.settings : {}) as Record<string, any>;
  // Checked as sent, not after falling back to defaults: a bad prefix has to be
  // refused, not quietly swapped.
  const current = await getNumberSettings(companyId);
  const wanted = {} as DocumentNumberSettings;
  for (const type of DOCUMENT_TYPES) {
    const r = raw[type] ?? current[type];
    wanted[type] = {
      prefix: String(r.prefix ?? "").trim().toUpperCase(),
      scope: r.scope === "company" ? "company" : "project",
      padding: Number(r.padding),
    };
  }
  const problem = numberSettingsProblem(wanted);
  if (problem) throw new DocumentNumberError(400, problem);

  const nexts: Array<[DocumentType, number]> = [];
  for (const type of DOCUMENT_TYPES) {
    const v = input.nextNumbers?.[type];
    if (v === undefined || v === null || v === "" || wanted[type].scope !== "company") continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 999_999) {
      throw new DocumentNumberError(400, `${DOCUMENT_TYPE_INFO[type].label}: the next number must be between 1 and 999999.`);
    }
    nexts.push([type, n]);
  }

  await ensureRow();
  await db.transaction(async (tx) => {
    await tx.update(schema.systemConfiguration)
      .set({ documentNumbering: wanted, updatedAt: new Date() })
      .where(eq(schema.systemConfiguration.companyId, companyId));
    for (const [type, next] of nexts) {
      const stem = numberStem(wanted[type], null);
      await lockRun(tx, companyId, stem);
      const used = await highestUsed(tx, type, companyId, stem);
      if (next <= used) {
        const taken = formatNumber(stem, used, wanted[type].padding);
        throw new DocumentNumberError(400, `${taken} is already used, so the next number must be ${used + 1} or higher.`, NUMBER_TAKEN);
      }
      await setRun(tx, companyId, stem, next - 1);
    }
  });
  return getNumberSettingsView(companyId);
}

// ── handing numbers out ─────────────────────────────────────────────────────

/** Which run a document belongs to. Throws when its project has no job number. */
async function runFor(conn: Conn, type: DocumentType, companyId: string, projectId: string | null | undefined) {
  const rule = (await getNumberSettings(companyId, conn))[type];
  let job: string | null = null;
  if (rule.scope === "project" && projectId) {
    const [project] = await conn.select({ jobNumber: schema.projects.jobNumber, name: schema.projects.name })
      .from(schema.projects)
      .where(and(eq(schema.projects.id, projectId), eq(schema.projects.companyId, companyId)))
      .limit(1);
    if (!project) throw new DocumentNumberError(404, "Project not found");
    job = jobCode(project.jobNumber);
    if (!job) throw new JobNumberRequiredError(projectId, project.name);
  }
  return { rule, stem: numberStem(rule, job) };
}

/** Take the next `count` numbers in one go, in order. Only inside the transaction that saves the records. */
export async function takeNumbers(
  tx: Tx, type: DocumentType, companyId: string, projectId: string | null | undefined, count: number,
): Promise<string[]> {
  if (count < 1) return [];
  const { rule, stem } = await runFor(tx, type, companyId, projectId);
  const last = await lockRun(tx, companyId, stem);
  const from = Math.max(last, await highestUsed(tx, type, companyId, stem)) + 1;
  await setRun(tx, companyId, stem, from + count - 1);
  return Array.from({ length: count }, (_, i) => formatNumber(stem, from + i, rule.padding));
}

/** Take the next number. Only inside the transaction that saves the record. */
export async function takeNumber(
  tx: Tx, type: DocumentType, companyId: string, projectId: string | null | undefined,
): Promise<string> {
  return (await takeNumbers(tx, type, companyId, projectId, 1))[0];
}

export interface NumberedFor {
  companyId: string;
  projectId?: string | null;
  /** Typed in by the user instead of the next one. Refused when it is taken. */
  override?: string | null;
}

/** Save a new record with its number, together or not at all. */
export async function createNumbered<T>(
  type: DocumentType,
  target: NumberedFor,
  insert: (tx: Tx, number: string) => Promise<T>,
  outer?: Tx,
): Promise<T> {
  const run = async (tx: Tx) => {
    let number: string;
    if (typeof target.override === "string" && target.override.trim()) {
      // Still needs a job number, and holds the run so nobody is handed the same one.
      const { stem } = await runFor(tx, type, target.companyId, target.projectId);
      await lockRun(tx, target.companyId, stem);
      number = await checkOverride(tx, type, target.companyId, target.override);
    } else {
      number = await takeNumber(tx, type, target.companyId, target.projectId);
    }
    return insert(tx, number);
  };
  return outer ? run(outer) : db.transaction(run);
}

/** What the next one will be, for showing before it is saved. Takes nothing. */
export async function peekNumber(type: DocumentType, companyId: string, projectId?: string | null): Promise<string> {
  const { rule, stem } = await runFor(db, type, companyId, projectId);
  const [last, used] = await Promise.all([
    lastHandedOut(db, companyId, stem), highestUsed(db, type, companyId, stem),
  ]);
  return formatNumber(stem, Math.max(last, used) + 1, rule.padding);
}

/** The next supplier letter on an RFQ. Null when its suppliers were added before letters existed. */
export async function takeSupplierLetters(tx: Tx, rfqId: string, count: number): Promise<Array<string | null>> {
  const [rfq] = await tx.select({ companyId: schema.rfqs.companyId }).from(schema.rfqs)
    .where(eq(schema.rfqs.id, rfqId)).limit(1);
  if (!rfq) return Array(count).fill(null);
  const stem = `rfq:${rfqId}`;
  const last = await lockRun(tx, rfq.companyId, stem);
  if (last === 0) {
    const [old] = await tx.select({ id: schema.rfqRecipients.id }).from(schema.rfqRecipients)
      .where(and(eq(schema.rfqRecipients.rfqId, rfqId), isNull(schema.rfqRecipients.letter))).limit(1);
    if (old) return Array(count).fill(null);
  }
  await setRun(tx, rfq.companyId, stem, last + count);
  return Array.from({ length: count }, (_, i) => supplierLetter(last + 1 + i));
}

// ── typing a number over ────────────────────────────────────────────────────

/** Is this number already on another document of this type in the company? */
export async function isNumberTaken(
  conn: Conn, type: DocumentType, companyId: string, number: string, exceptId?: string | null,
): Promise<boolean> {
  const { column } = SOURCES[type];
  const result: any = await conn.execute(sql`
    SELECT 1 ${sql.raw(fromSql(type))}
    WHERE ${sql.raw(ownerSql(type))} = ${companyId}
      AND upper(regexp_replace(t.${sql.raw(column)}, '\\s', '', 'g')) = ${number.toUpperCase()}
      ${exceptId ? sql`AND t.id <> ${exceptId}` : sql``}
    LIMIT 1
  `);
  return (result.rows ?? []).length > 0;
}

export const takenMessage = (number: string) => `${number} is already used`;

async function checkOverride(conn: Conn, type: DocumentType, companyId: string, value: unknown, exceptId?: string) {
  const cleaned = cleanOverride(value);
  if ("error" in cleaned) throw new DocumentNumberError(400, cleaned.error);
  if (await isNumberTaken(conn, type, companyId, cleaned.number, exceptId)) {
    throw new DocumentNumberError(409, takenMessage(cleaned.number), NUMBER_TAKEN);
  }
  return cleaned.number;
}

/** Change a draft's number. Refused once it is sent, approved or issued. */
export async function overrideNumber(type: DocumentType, id: string, companyId: string, value: unknown): Promise<string> {
  const { table, column, draft } = SOURCES[type];
  return db.transaction(async (tx) => {
    const found: any = await tx.execute(sql`
      SELECT t.id, t.${sql.raw(column)} AS number, ${draft ? sql.raw(`(${draft})`) : sql`false`} AS is_draft
      ${sql.raw(fromSql(type))}
      WHERE t.id = ${id} AND ${sql.raw(ownerSql(type))} = ${companyId}
      FOR UPDATE OF t
    `);
    const row = found.rows?.[0];
    if (!row) throw new DocumentNumberError(404, "Document not found");
    if (!row.is_draft) {
      throw new DocumentNumberError(409, draft
        ? "This number is locked. Only a draft's number can be changed."
        : `The number on a ${DOCUMENT_TYPE_INFO[type].noun} can't be changed.`);
    }
    // One change at a time per company and type, so two people can't both pick the same free number.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(188, hashtext(${`${companyId}:${table}`}))`);
    const number = await checkOverride(tx, type, companyId, value, id);
    await tx.execute(sql`UPDATE ${sql.raw(table)} SET ${sql.raw(column)} = ${number}, updated_at = now() WHERE id = ${id}`);
    return number;
  });
}

// ── finding documents by number (⌘K) ────────────────────────────────────────

export interface DocumentHit {
  type: DocumentType;
  id: string;
  number: string;
  title: string | null;
  projectId: string | null;
  projectName: string | null;
  poType?: string | null;
}

const TITLE: Record<string, string> = {
  estimates: "t.name", proposals: "t.name", rfqs: "t.title", selections: "t.name",
  purchase_orders: "t.title", variations: "t.name", client_invoices: "t.name", bills: "(SELECT c.name FROM contacts c WHERE c.id = t.supplier_id)",
  defects: "t.title", rfis: "t.subject", minutes: "t.title",
};
/** One search per table: purchase orders and bills each hold more than one type. */
const SEARCHED: DocumentType[] = [
  "client_invoice", "variation", "purchase_order", "bill", "rfq", "proposal", "estimate", "selection", "defect", "rfi", "minute",
];

export async function searchDocuments(
  companyId: string,
  query: string,
  allowed: ReadonlySet<DocumentType>,
  /** Without purchase order permission a user finds only their own. */
  ownPOsOf?: string | null,
  /** The projects they may open. Null = all of them. */
  projects: ReadonlySet<string> | null = null,
): Promise<DocumentHit[]> {
  const q = query.trim();
  const flat = q.replace(/\s+/g, "").toUpperCase();
  if (flat.length < 2) return [];
  const like = `%${flat.replace(/[\\%_]/g, "\\$&")}%`;
  const name = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const lists = await Promise.all(SEARCHED.map(async (type): Promise<Array<DocumentHit & { rank: number }>> => {
    const mineOnly = type === "purchase_order" && !allowed.has(type) && !!ownPOsOf;
    if (!allowed.has(type) && !mineOnly) return [];
    const { table, column } = SOURCES[type];
    const number = sql.raw(`upper(regexp_replace(COALESCE(t.${column}, ''), '\\s', '', 'g'))`);
    // A number that ends with what was typed ("CI-014") comes first, then any
    // match in the number, then documents on a project of that name.
    const extra = type === "purchase_order"
      ? sql`, CASE WHEN t.is_sub_po THEN 'sub' ELSE t.po_type::text END AS kind`
      : type === "bill" ? sql`, t.bill_type::text AS kind` : sql`, NULL AS kind`;
    const result: any = await db.execute(sql`
      SELECT t.id, t.${sql.raw(column)} AS number, ${sql.raw(TITLE[table])} AS title, t.project_id, p.name AS project_name,
        CASE WHEN ${number} = ${flat} OR ${number} LIKE ${`%-${like.slice(1, -1)}`} THEN 0
             WHEN ${number} LIKE ${like} THEN 1 ELSE 2 END AS rank ${extra}
      ${sql.raw(fromSql(type))}
      WHERE ${sql.raw(ownerSql(type))} = ${companyId}
        AND COALESCE(t.${sql.raw(column)}, '') <> ''
        AND (${number} LIKE ${like} OR p.name ILIKE ${name})
        ${projects ? sql`AND (t.project_id IS NULL OR p.owner_id = ${ownPOsOf ?? ""} OR t.project_id = ANY(string_to_array(${Array.from(projects).join(",")}, ',')))` : sql``}
        ${mineOnly ? sql`AND ((t.po_type = 'site' AND t.created_by_id = ${ownPOsOf}) OR t.supplier_user_id = ${ownPOsOf})` : sql``}
      ORDER BY rank, t.created_at DESC
      LIMIT 8
    `);
    return (result.rows ?? []).map((r: any) => ({
      type: type === "purchase_order" ? (r.kind === "site" ? "site_po" : r.kind === "sub" ? "sub_po" : type)
        : type === "bill" && r.kind === "credit" ? "credit_note" : type,
      id: r.id, number: r.number, title: r.title, projectId: r.project_id, projectName: r.project_name,
      poType: type === "purchase_order" ? r.kind : null, rank: Number(r.rank),
    }));
  }));
  const hits = lists.flat();
  // Project-name matches only fill in when few numbers matched.
  return hits.sort((a, b) => a.rank - b.rank).slice(0, 20).map(({ rank: _rank, ...hit }) => hit);
}
