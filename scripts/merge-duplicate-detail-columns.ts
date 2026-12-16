/**
 * Details columns that duplicate a built-in (Details + Labour tune-up §3).
 *
 *   npx tsx scripts/merge-duplicate-detail-columns.ts            # dry run: lists, writes nothing
 *   npx tsx scripts/merge-duplicate-detail-columns.ts --apply    # moves values, retires the columns
 *
 * Some companies added their own Details columns called RFI, RFQ, RFQ sent or
 * Labour before those were built in. The built-in field is the one the app
 * reads, so this:
 *
 *  1. finds every active detail_field_defs row whose label is RFI / RFQ /
 *     RFQ sent / RFQ date / Labour (any case, spaces, trailing "?" or ":"),
 *  2. for each Details row with a value in that column, copies it into the
 *     built-in field ONLY where the built-in is empty (false / null). A built-in
 *     that already has a value is never overwritten,
 *  3. a value that can't become the built-in (an RFQ-sent note that isn't a
 *     date, "maybe" in an RFI column) is added to the row's brainstorm notes
 *     as "RFQ sent: <text>", so nothing is lost,
 *  4. sets those columns active = false. They are NOT deleted: the values stay
 *     in each row's custom_fields, so turning the column back on brings them.
 *
 * Idempotent: once a column is retired it is no longer listed. Every change is
 * printed with its estimate, item and before → after.
 */
import "dotenv/config";
import pg from "pg";

const APPLY = process.argv.includes("--apply");

export type Target = "rfiRequired" | "rfqRequired" | "rfqDate" | "labourRequired" | "required" | "estimated";

/** Which built-in a custom column's label duplicates, if any. */
export function targetForLabel(label: string, type: string): Target | null {
  const k = String(label ?? "").toUpperCase().trim().replace(/[?:.]+$/g, "").replace(/\s+/g, " ").trim();
  if (k === "RFI" || k === "RFI REQUIRED") return "rfiRequired";
  if (k === "RFQ" || k === "RFQ REQUIRED") return type === "date" ? "rfqDate" : "rfqRequired";
  if (k === "RFQ SENT" || k === "RFQ DATE" || k === "RFQ SENT DATE") return type === "checkbox" ? "rfqRequired" : "rfqDate";
  if (k === "LABOUR" || k === "LABOR" || k === "LABOUR REQUIRED") return "labourRequired";
  // Round 7 C3: live also has custom REQUIRED and ESTIMATE columns.
  if (k === "REQUIRED" || k === "REQ") return "required";
  if (k === "ESTIMATE" || k === "ESTIMATED") return "estimated";
  return null;
}

/** A tick-ish value → true / false, or null when it can't be read as one. */
export function asTick(v: unknown): boolean | null {
  if (v === true || v === false) return v;
  if (typeof v === "number") return v !== 0;
  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return false;
  if (["y", "yes", "x", "✓", "✔", "true", "1", "required", "req", "tick", "done"].includes(s)) return true;
  if (["n", "no", "false", "0", "-", "—", "n/a", "na", "not required"].includes(s)) return false;
  return null;
}

/** dd/mm/yy, dd/mm/yyyy (/ - .), or ISO → "YYYY-MM-DD"; null if not a real date. */
export function asIsoDate(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  let y: number, m: number, d: number;
  let mt = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (mt) { y = +mt[1]; m = +mt[2]; d = +mt[3]; }
  else {
    mt = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/.exec(s);
    if (!mt) return null;
    d = +mt[1]; m = +mt[2]; y = mt[3].length === 2 ? 2000 + +mt[3] : +mt[3];
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export interface EnoteBuiltIns {
  rfiRequired: boolean;
  rfqRequired: boolean;
  rfqDate: string | null;
  labourRequired: boolean;
  /** null = not reviewed yet (the only "empty" for Required). */
  required?: boolean | null;
  estimated?: boolean;
}

export type Move =
  | { kind: "set"; field: Target; value: boolean | string }
  | { kind: "skip-has-value" }
  | { kind: "skip-empty" }
  | { kind: "note"; text: string };

/** What happens to one custom value on one row. */
export function planMove(target: Target, label: string, value: unknown, row: EnoteBuiltIns): Move {
  if (value == null || (typeof value === "string" && value.trim() === "") || value === false) return { kind: "skip-empty" };
  if (target === "rfqDate") {
    if (row.rfqDate) return { kind: "skip-has-value" };
    const iso = asIsoDate(value);
    if (iso) return { kind: "set", field: "rfqDate", value: iso };
    // A tick in an "RFQ sent" text column means it was sent; the date is unknown.
    if (asTick(value) === true) return row.rfqRequired ? { kind: "skip-has-value" } : { kind: "set", field: "rfqRequired", value: true };
    return { kind: "note", text: `${label.trim()}: ${String(value).trim()}` };
  }
  const tick = asTick(value);
  if (target === "required") {
    // Required is three-way: a "no" is a real answer, so it fills an unreviewed row too.
    if (row.required != null) return { kind: "skip-has-value" };
    if (tick === null) return { kind: "note", text: `${label.trim()}: ${String(value).trim()}` };
    return { kind: "set", field: "required", value: tick };
  }
  if (tick === false) return { kind: "skip-empty" };
  if (tick === null) return { kind: "note", text: `${label.trim()}: ${String(value).trim()}` };
  return (row as any)[target] ? { kind: "skip-has-value" } : { kind: "set", field: target, value: true };
}

const COLUMN: Record<Target, string> = {
  rfiRequired: "rfi_required",
  rfqRequired: "rfq_required",
  rfqDate: "rfq_date",
  labourRequired: "labour_required",
  required: "required",
  estimated: "estimated",
};

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows: defsAll } = await client.query(`
      SELECT d.id, d.company_id, d.label, d.type, c.name AS company
        FROM detail_field_defs d
        LEFT JOIN companies c ON c.id = d.company_id
       WHERE d.is_active = true
         -- Never the built-in rows themselves (0179). Written so it also runs before 0179.
         AND (to_jsonb(d) ->> 'builtin_key') IS NULL
       ORDER BY c.name, d.display_order`);
    const defs = defsAll
      .map((d) => ({ ...d, target: targetForLabel(d.label, d.type) }))
      .filter((d) => d.target !== null);

    console.log(`${APPLY ? "APPLY" : "DRY RUN"} — custom Details columns that duplicate a built-in: ${defs.length}\n`);
    if (!defs.length) {
      console.log("Nothing to change.");
      return;
    }
    for (const d of defs) {
      console.log(`  ${d.id}  ${d.company ?? d.company_id} · "${d.label}" (${d.type}) → built-in ${d.target}`);
    }

    type Change = { enoteId: string; where: string; field?: Target; value?: boolean | string; note?: string; from: unknown };
    const changes: Change[] = [];
    let skippedHasValue = 0;
    for (const d of defs) {
      const { rows } = await client.query(`
        SELECT n.id, n.category_name, n.group_name, n.rfi_required, n.rfq_required, n.rfq_date::text AS rfq_date,
               n.labour_required, n.required, n.estimated, n.custom_fields -> $2::text AS value, e.name AS estimate, e.version, p.name AS project
          FROM estimate_enotes n
          JOIN estimates e ON e.id = n.estimate_id
          JOIN projects p ON p.id = e.project_id
         WHERE p.company_id = $1 AND n.custom_fields ? $2::text
         ORDER BY p.name, e.name, e.version, n.sort_order`, [d.company_id, d.id]);
      for (const r of rows) {
        const move = planMove(d.target!, d.label, r.value, {
          rfiRequired: r.rfi_required, rfqRequired: r.rfq_required, rfqDate: r.rfq_date, labourRequired: r.labour_required,
          required: r.required, estimated: r.estimated,
        });
        const rev = `Rev ${String.fromCharCode(64 + (r.version ?? 1))}`;
        const where = `${r.project ?? "(no project)"} · ${r.estimate} ${rev} · ${r.group_name} / ${r.category_name || "(blank)"}`;
        if (move.kind === "set") changes.push({ enoteId: r.id, where, field: move.field, value: move.value, from: r.value });
        else if (move.kind === "note") changes.push({ enoteId: r.id, where, note: move.text, from: r.value });
        else if (move.kind === "skip-has-value") skippedHasValue++;
      }
    }

    console.log(`\nValues copied into a built-in field: ${changes.filter((c) => c.field).length}`);
    for (const c of changes.filter((c) => c.field)) {
      console.log(`  ${c.enoteId}  ${c.where} · ${JSON.stringify(c.from)} → ${c.field} = ${JSON.stringify(c.value)}`);
    }
    const notes = changes.filter((c) => c.note);
    console.log(`\nValues added to brainstorm notes (not a tick or a date): ${notes.length}`);
    for (const c of notes) console.log(`  ${c.enoteId}  ${c.where} · "${c.note}"`);
    console.log(`\nLeft alone because the built-in already has a value: ${skippedHasValue}`);

    if (!APPLY) {
      console.log("\nNothing written. Check the list, then run again with --apply.");
      return;
    }
    await client.query("BEGIN");
    for (const c of changes) {
      if (c.field) {
        // Only while the built-in is still empty — never overwrite a value set since.
        const col = COLUMN[c.field];
        const empty = c.field === "rfqDate" || c.field === "required" ? `${col} IS NULL` : `${col} = false`;
        await client.query(`UPDATE estimate_enotes SET ${col} = $2 WHERE id = $1 AND ${empty}`, [c.enoteId, c.value]);
      } else if (c.note) {
        await client.query(
          `UPDATE estimate_enotes
              SET brainstorm_notes = CASE WHEN coalesce(brainstorm_notes, '') = '' THEN $2
                                          ELSE brainstorm_notes || E'\\n' || $2 END
            WHERE id = $1 AND position($2 in coalesce(brainstorm_notes, '')) = 0`,
          [c.enoteId, c.note],
        );
      }
    }
    const ids = defs.map((d) => d.id);
    await client.query(`UPDATE detail_field_defs SET is_active = false, updated_at = now() WHERE id = ANY($1::varchar[])`, [ids]);
    await client.query("COMMIT");
    console.log(`\nDone. ${changes.length} row change(s); ${ids.length} column(s) retired (not deleted):`);
    console.log(ids.join("\n"));
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.includes("merge-duplicate-detail-columns")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
