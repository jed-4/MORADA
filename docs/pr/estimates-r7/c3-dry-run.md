# C3: duplicate custom Details columns on PROD (dry run, read-only)

Run 2026-12-16 in the Replit SQL console on the Production Database (read-only mode;
23,263 activities, so it's the real one), using `scripts/merge-duplicate-detail-columns-dryrun.sql`.

| Company | Column id | Label | Type | Duplicates built-in | Rows with a value | Would copy |
|---|---|---|---|---|---|---|
| Lighthouse Projects & Construction | d0e5871b-225c-41a8-8563-af54213d6542 | ESTIMATE | select | Estimate (`estimated`) | 0 | 0 |
| Lighthouse Projects & Construction | 38993c0f-a337-4ad1-8491-dfc7159c39b1 | LABOUR | select | Labour (`labour_required`) | 0 | 0 |
| Lighthouse Projects & Construction | e9ac53c6-5aa6-4607-9e52-6df3efce21e4 | REQUIRED | select | Required (`required`) | 0 | 0 |
| Lighthouse Projects & Construction | 2a3eea53-e3e9-4118-8b52-8b32b5392ee1 | RFI | checkbox | RFI (`rfi_required`) | 0 | 0 |
| Lighthouse Projects & Construction | 02813da8-f55b-4ac9-9d70-9ae396c4f102 | RFQ | checkbox | RFQ (`rfq_required`) | 0 | 0 |
| Lighthouse Projects & Construction | 65bd5eda-4248-4130-abba-a3135a7d4075 | RFQ SENT | date | RFQ date (`rfq_date`) | 0 | 0 |

Cross-check: 4,546 Details rows on prod, 0 with any custom value, 0 holding a key of
these six columns. **Nothing to copy**: no built-in value changes.

After approval, the only write is retiring the six columns (not deleting them):

```sql
UPDATE detail_field_defs SET is_active = false, updated_at = now()
 WHERE id IN ('d0e5871b-225c-41a8-8563-af54213d6542','38993c0f-a337-4ad1-8491-dfc7159c39b1',
              'e9ac53c6-5aa6-4607-9e52-6df3efce21e4','2a3eea53-e3e9-4118-8b52-8b32b5392ee1',
              '02813da8-f55b-4ac9-9d70-9ae396c4f102','65bd5eda-4248-4130-abba-a3135a7d4075')
   AND builtin_key IS NULL;
```

(Run after 0179. `npx tsx scripts/merge-duplicate-detail-columns.ts --apply` does the same.)

## Applied 2026-12-16 (Jed approved)
Run in the Replit Production Database console. Editing was switched on only for this one statement, then back to read-only:
`UPDATE detail_field_defs d SET is_active = false, updated_at = now() WHERE d.id IN (<the six ids>) AND d.is_active = true AND (to_jsonb(d) ->> 'builtin_key') IS NULL` → **6 rows**.
Re-checked read-only: all six `is_active = FALSE`. Nothing deleted, no Details row touched. Nothing is left to do for C3.
