# One table: moving every list onto MoradaDataTable

_Plan written 13 Dec 2026. Starting point: `feat/morada-data-table` (cdc78006),
where Task Templates already runs on `MoradaDataTable`._

## Goal

Every list page in Morada uses one table component, `MoradaDataTable`, with the
Notion/ClickUp look from the Task Templates redesign. The old shared `DataTable`
(`client/src/components/data-table/`) is deleted at the end.

## Where we start

- **The old table is used by 37 files.** Most are simple lists. A handful use
  features the new table does not have yet (listed below).
- **People have saved layouts.** The old table keeps each person's column
  widths, order, hidden columns and sort in the browser
  (`buildpro_table_<page>_*`). Those carry over, so nobody's columns reset.
- **Jed's table rules stay** (agreed July 2026):
  - columns keep their exact saved width;
  - the table always reaches the right edge;
  - the ⋮ column sits flush right;
  - when a table is wider than the screen, the first column and the ⋮ column
    stay pinned while the rest scrolls;
  - scrollbars only show while scrolling.

  The new table has to keep these rules, not replace them.

## What the new table still needs

These get built **before** any page moves, in this order.

| # | Feature | Pages that need it | Size |
|---|---|---|---|
| A | **Drag to resize columns, saved per person.** Reads the old saved widths so they carry over. | All of them | M |
| B | **Read the old column setup.** Accept the column definitions pages already have (`defaultWidth`, `headerLabel`, `align`, `pinned`, `defaultHidden`, `flex`), so moving a page is mostly a one-line swap, not a rewrite. Also import the old saved order, hidden columns and sort, merged against the current column list so new columns never vanish. | All of them | M |
| C | **Pinned first and ⋮ columns when scrolling sideways,** plus scrollbars that hide when idle. | Wide tables: Bills, POs, Budget, Timesheets, Estimates, Contacts, Suppliers | M |
| D | **Click a header to sort.** Today the new table only sorts from the Sort menu. | 25 pages | S |
| E | **Expandable rows** (a row opens to show child rows or a panel). | Proposals, RFQs | M |
| F | **Totals row / money styling** (the "financial" look with a pinned total bar). | Budget, Business Overheads | M |
| G | **Typing straight into cells.** | Cash-flow Projects and Expenses tabs, RFQs, Tasks, Business Overheads, Estimate Templates | L |
| H | **Filter bar slot,** so pages with their own filter chips keep them. | Bills, Allowances | S |
| I | **Page-provided row colour** (striping, highlight). | Budget, RFQs | S |
| J | **Only draw the rows on screen (virtualisation).** Business Tasks has ~8,000 rows and freezes without it. | Business Tasks, Tasks, Timesheets, Bills | M |
| K | **Row height option:** 36px by default; an "auto" height for tables with thumbnails or wrapped notes. | Assets, Defects, anything with notes | S |
| L | **Touch screens:** the ⋮ menu stays visible on touch devices (no hover there). | All of them | S |

A–D, H and J–L come first (PR 0). E–I are only built when the batch that needs
them comes up. Feature G must keep keyboard use: Tab / Shift+Tab move between
cells, Enter saves and moves down, Esc cancels the edit.

**Hidden columns are set per page.** A page says which of its columns start
hidden. The table never hides a column on its own just because it's empty
today: on a brand-new project every column is empty, and hiding them would
take them away for good.

## Batches

Each batch is its own PR, checked in the browser at desktop and phone width
before it merges. Easiest and lowest-risk pages first, money pages last.

**PR 0: the features above (A–D, H, J–L).** Task Templates is the test page.
No other page moves yet.

**PR 1: Templates (9 pages, all simple).**
Template list page shell (covers PO, Proposal, RFI, RFQ, Schedule, Scope,
Take-off templates), Checklist Templates, Estimate Templates (list only).
*Done (13 Dec, feat/mdt-pr1-templates).* Also built for it: a shared
`MoradaTableToolbar` (Group, Sort, Properties, Search, actions; phone layout)
and `ToolbarPrimaryButton`; layout import now also reads the even older
`*-column-config-v1` keys; a row whose `rowMenu` returns null gets no ⋮.
Group by Category offered on RFI, RFQ and Estimate templates, by Type on
Checklists; all default to Group: None. Estimate Templates moved all three
lists (Estimate items, Labour hours, Details), so the page doesn't mix tables;
Labour/Details delete moved from a one-click trash icon into the ⋮ menu.

**PR 2: Settings and reference lists (6).**
Cost Codes, Trades, Suppliers, Contacts, Project Team, Email Log.

Done (13 Dec, feat/mdt-pr2-settings). Cost Codes and Project Team open grouped
(Category; Team / Suppliers), because each page was already split that way;
the other four open on Group: None. New in the table: a group's own ⋮ menu
(`MoradaGroupOption.menu`, used for a cost category's Edit / Merge / Archive)
and `keepEmpty` (a category with no codes still shows). New shared pieces:
`MoradaPageHeader`, `HOVER_PILL`. The phone toolbar's buttons now wrap.

**PR 3: Projects (4).**
Business Projects, Archived Projects, Project Info tab, Business Assets.

Done (13 Dec, feat/mdt-pr3-projects). Projects, Assets and Project Info sit
inside the Business / Metrics tab bars, so they get a toolbar only, no big
page header (it would repeat the tab name). Archived Projects is its own page
and gets the header, with a breadcrumb back to /business/projects. Projects
keeps the Board view; its controls moved onto a toolbar row. Assets opens
grouped by Vehicles / Plant / Equipment and sorted overdue-first, the same as
before. The description moved out of the Project cell into its own column,
hidden by default. Project Info's name is plain text now that the whole row
opens the project (it was a link inside a link).

**PR 4: Project records (5).**
RFIs, Variations, Purchase Orders, Client Invoices, HBCF Certificates.

Done (13 Dec, feat/mdt-pr4-records). Variations opens grouped by Status (as
decided); the rest open flat. Every money figure and summary panel is
unchanged, only moved: the Variations totals sit above and below the table,
the Client Invoices finance panel sits under the toolbar. Purchase Orders
used to show site POs as cards above the table; they are now rows in the one
table (Type column says "Site", Group: Type splits them). Bulk status still
skips site POs. Variations keeps its Board view behind a toolbar toggle.
RFIs' ⋮ had a "Send RFI" item that did nothing; it's gone (the RFI page sends).
HBCF Tracker moved to PR 8: it's a week-by-week timeline with a coloured
totals row, so it needs feature F.

**PR 5: Work (3).** Builds feature G (typing into cells).
Tasks, Business Tasks, Timesheets.

Done (13 Dec, feat/mdt-pr5-work). Feature G: a column with `edit` turns its
cells into inputs on click (the title column through a hover pencil, since a
click on the row opens the record). Enter saves and moves down, Tab /
Shift+Tab move across editable cells (wrapping rows), Esc cancels, clicking
away saves, and nothing is sent when the value didn't change. Text, number
and date inputs; `canEdit` locks rows, `validate` refuses a value. Desktop
only. Editable: task title + due date (Tasks, Business Tasks, through
saveTask), timesheet description (not on approved entries: the dialog
re-submits those). The table can also take its selection from the page
(`selected` + `onSelectedChange`), which Timesheets uses to keep its own bulk
bar (hours summary, bulk edit, allowance, delete confirm).
Only the List views moved; Board and Calendar are unchanged. Tasks opens
grouped by Status; Business Tasks keeps its saved grouping (preferences and
saved views now set the table's group). Shared task groups, sorts and phone
card live in components/tasks/taskTableParts.tsx. Timesheets sorts by the
named sorts only (date / user, ending on the timesheet id) so a split
timesheet's rows stay together; column-header sorting is off there. The old
"selected row stays highlighted while its dialog is open" and the split-row
left border are gone.

**PR 6: Bills and allowances (2).** Bills, Allowances.

Done (13 Dec, feat/mdt-pr6-bills). Bills opens grouped by Status (as decided);
the status tabs, filter chips (Supplier / Project / Due / Bill date), Xero
review badge, New bill and ⋮ menu now sit in the one toolbar, and the page
keeps its own bulk bar (Change project / supplier, AI read, Approve, Delete)
through the table's `selected` prop. Totals line under the table unchanged.
Reimbursements still opens as its own view. Allowances was a hand-built grid:
now the table, grouped by Estimate group in estimate order (anyone who had
switched "Group items" off gets a flat list), with each group row showing
EST / ACT / variance through a new `MoradaGroupOption.summary`. Summary cards
and the grand-total footer unchanged; the PC / PS toggle became view tabs;
the summary cards go two-across on a phone. Status stays changeable in the
row (its picker doesn't open the allowance).

**PR 7: Proposals and quotes (3).** Builds feature E (expandable rows).
Proposals, RFQs, Estimates list.

Done (13 Dec, feat/mdt-pr7-proposals). Feature E is child rows, not a panel:
`subRows(row)` on the table gives a row a chevron in its title cell, and its
children open under it, indented and shaded, following the parent through
grouping and sorting. Children can't be selected; what's open is remembered
per page. Proposals: earlier revisions under the current one; Archive and
Delete only on the current revision (they act on the whole family). RFQs:
each supplier under its RFQ; clicking one opens the RFQ, as before. Both get
the page header, view tabs, Group & sort (default None) and the filter
button. Estimates list: the board/list toggle keeps the page's own toolbar
(same as Tasks); the list view gets the table with its own Group & sort row,
sorted contract-first by default as before. Estimate revisions are NOT shown
as child rows — the old list didn't either; switching revision stays inside
the estimate. Dev has no revised proposals, so revisions-as-children was only
checked through RFQs (same code path).

**PR 8: Money tables (4).** Builds features F and I.
Budget (6 tables), Business Overheads, cash-flow Projects tab and Expenses tab,
HBCF Tracker (moved from PR 4: timeline columns + totals row).
Every total on these pages has to match the figure before the move, to the
cent.

Done (13 Dec, feat/mdt-pr8-money). No figure moved into the table: every
page still works out its own category subtotals and totals, and the totals
bars (`FinancialTotalsBar`, the Overheads total line, the cash-flow footers)
are untouched, so the numbers can't drift. What the table gained:
- **I, row colour:** `rowStyle(row)` (zebra, tinted category rows) and a
  `--mdt-row-edge` box-shadow for Budget's amber "changed after complete" edge.
- **F, totals row:** `totalRow` — drawn after every row in the same columns,
  pinned to the bottom while scrolling, never sorted/clicked/selected. Used by
  HBCF's "Open job exposure" (was a fake last data row a header sort could move).
- `ownProperties` — the "+" at the end of the header opens Properties when
  there's no toolbar (tables inside cards). Group & sort buttons hide when a
  page passes no groups or sorts.
- The row tick-box only shows when the page has something to do with a
  selection (bulk actions or its own bar) — it did nothing on other pages.
Pages: Budget (Costs, Forecast, Labour Hours — no header sorting, since the
page's category rows would scatter; its Columns button now opens Properties),
Business Overheads (one shared layout across category cards; actions → row ⋮),
cash-flow Projects and Expenses tabs, HBCF Tracker. Checked against the page
figures: Irwin budget (bills $61,909.09 + labour $11,875 = spent $73,784.09,
remaining $416,815.91), overheads and expenses with [TEST] rows (made and
deleted on dev), cash-flow jobs $205,336, HBCF weekly exposure per job.
Budget, Overheads and HBCF have no phone cards (they scroll sideways in their
box, as before).

**PR 9: Delete the old table.** Remove `components/data-table/` once nothing
imports it, and remove the old saved-layout keys after a grace period.

Done (13 Dec, feat/mdt-pr9-delete-old). `components/data-table/` is gone
(the 1,000-line DataTable + DataTableColumnPicker). What pages still used
moved into `components/morada-data-table/`:
- `DataTableColumnMeta` (the column `meta` type) now lives in fromColumnDefs
  and is exported from the index; 34 pages' imports repointed.
- `DataTableFilterBar` (Bills, Allowances, Proposals) moved as-is.
- `financialTableChrome` (Budget / Overheads tints, totals bar, legends)
  moved; its row helper now sets `--mdt-row-bg`, which the table paints on
  pinned cells so a see-through row tint doesn't let figures show through on
  sideways scroll (a small PR 8 gap — Budget category rows, Expenses groups).
- `ListPageToolbar.tsx` deleted: nothing imported it.
- Comments that pointed at the old table updated (Schedule's list view note
  rewritten: it stays bespoke because of its drag/nest editing).
**Not done yet:** the old saved-layout keys (`buildpro_table_*`) stay in
people's browsers. The new table still copies them across on first load, so
they must not be cleared until everyone has opened every table once. Clear
them in a later release (a one-off `localStorage` sweep) — not urgent, they're
a few KB.

## How each page gets checked

1. Same rows, same numbers as before (money pages: compare every total).
2. A person's saved widths, order and hidden columns are still there.
3. Clicking a row, the ⋮ menu, selecting and bulk actions all still work.
4. Desktop 1440px: no clipped text. Wide tables scroll sideways with the
   first and ⋮ columns pinned.
5. Phone 390px: cards, not a squashed table.

## Decisions (Jed, 13 Dec 2026)

1. **Grouping:** Group & sort is offered on every page. The default is
   **Group: None**: one flat table, with the group's column shown (e.g. a
   Status column). Pages group by default only where it clearly helps: Task
   Templates by Category, Tasks by Status, Bills and Variations by Status.
   Whenever a table is grouped, the column it's grouped by hides itself (the
   group rows already say it).
2. **Row height:** 36px everywhere, with an optional auto height for tables
   with thumbnails or wrapped notes.
3. **`feat/table-restyle`:** dropped. No stop-gap on the old table; straight
   into PR 0.

## Size

About 10 PRs. PR 0 and the money batch are the big ones; the rest are mostly
swapping the component and checking.
