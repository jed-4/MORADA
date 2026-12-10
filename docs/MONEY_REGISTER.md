# Morada money register

**Rule (Jed, 3 Dec 2026):** every financial and budget screen shows the same amount for the same figure, at all times.

**How we keep that rule:**

1. **One calculation per figure**, in `shared/`. Every screen, endpoint, PDF and phone view calls that one function. Nobody writes a second sum.
2. **This register.** For each figure it records the definition, the code that computes it, and every screen that shows it.
3. **Agreement tests.** For each figure, a test computes the amount for one project through every endpoint that shows it, and fails if any two differ.

We deliberately do **not** keep a stored table of copied totals. Copies drift: `estimate_items.priceIncTax` and the `budgets` snapshot both show it.

> **Status (Phase 1, 3 Dec 2026):** this document plus the audit tables in [`docs/money-register/`](money-register/). No code changes. The audit was taken at `origin/main` 73b0bd06. PR #539 (company dashboard) was still open, so its helpers are marked *(lands with #539)*.

---

## Rulings this register applies

| Ruling | Date | Source |
|---|---|---|
| The estimate is the money truth. Proposal totals never differ from the estimate total, and the eye only hides rows. | 2026-09 | `feedback-estimate-is-money-truth` |
| Every bill status counts as cost: draft, in review, awaiting approval, awaiting payment and paid. | 2026-11-21, reaffirmed 2026-12-03 | Budget overhaul; #539 |
| Margin is always ex GST. | 2026-10-23 | Company dashboard |
| YTD means the Australian financial year from 1 July, everywhere. | 2026-12-03 | Company dashboard |
| Labour is ex GST. `timesheets.total` = hours × rate, in dollars. | 2026-07-15 | `morada-money-rules` |
| Revenue = invoices **issued**, dated by invoice date. Drafts and cancelled invoices never count. | 2026-10-23 | Company dashboard |
| Collected = client payments received, dated by payment date. | 2026-10-23 | Company dashboard |
| Builder margin (`projectMarkupPercent`) is applied once, at the subtotal. PC/PS lines do receive it. | 2026-07-16 | `shared/pricing.ts` |

## Storage traps to know before reading any figure

- **Three units.** Most money is integer **cents**. `estimate_items` and `variation_items` prices are float **dollars**. `timesheets.total` and hourly rates are **numeric strings in dollars**. Convert with `shared/money.ts`.
- **`estimate_items.priceIncTax` is a cache.** It holds the line amount *before* the builder margin, and older rows may have the margin baked in. Never sum it; recompute with `computeEstimateSummary`.
- **`getProjectAllowances` returns `priceIncTax` in CENTS**, even though the column is in dollars. Check the endpoint, not the schema.
- **`variations.subtotal` is the SELL price ex GST** (cents, markup included), not builder cost. Builder cost is Σ `variation_items.quantity × unitCostExTax`.
- **Cancelled invoices are stored as `cancelled`, never `void`.** Code that filters `'void'` lets cancelled invoices through.
- **`projects.contractPrice` is a snapshot** written when an estimate is approved or contracted. It is not live.

## Dev-database examples

The examples below come from the dev database (ep-jolly-tooth) on 3 Dec 2026. Two projects there have real money on them:

| | Irwin Wildlife Compound Reno | Dame Edna's Penthouse Makeover |
|---|---|---|
| Estimate | one, status **approved** (not `contract`), 0% margin, Σ builder cost $490,600.00 | one, status **draft**, 25% margin, Σ builder cost $216,000.00 |
| `projects.selected_estimate_id` | **null** | null |
| `projects.contract_price` (snapshot) | $497,384.73 | null |
| Bills | 7, all awaiting payment: $61,909.09 ex / $68,100.01 inc. One has no line items. | draft $7,225.50; a **credit note** awaiting approval −$4,400.00; awaiting payment $12,500.00 (ex). Net $15,325.50 |
| Approved timesheet labour (not on a PO) | $11,875.00 | $4,865.00 |
| Variations | approved 3 = $15,132.00 ex; pending 2 = $13,210.04 ex; no `released` | none |
| Client invoices | paid 2, partial 1, sent 1: issued $350,969.31; balances $89,842.33 | one draft at $0 |
| POs | none | none |

---

# The register

Each entry covers:

- **Definition:** what the figure means, in plain English.
- **GST:** whether it is inc or ex GST.
- **Counts:** which records and statuses are included.
- **Canonical:** the one function every screen should call.
- **Shown on:** every screen, endpoint and PDF that shows it.
- **Disagreements:** places that compute it differently today. `file:line` references are at 73b0bd06. Full tables are in `docs/money-register/audit-*.md`.

---

## 1. Original contract value

- **Definition:** what the client agreed to pay before any variations. While a job is unsigned it is the live estimate total. Once it is contracted it is the **frozen** sum taken at contract time, and only an approved variation can change what the client owes.
- **GST:** both. Ex is `computeEstimateSummary().totalExTax`; inc is `.total`.
- **Counts:** all lines of the project's contract estimate, priced by `shared/pricing.ts` (wastage in, line markup, builder margin once at the subtotal, PC/PS lines included). If contracted, `projects.contracted_total_{ex,inc}_gst_cents`.
- **Canonical:** `computeContractMetricsCents()` + `frozenContractTotalFrom()` in `shared/projectMetrics.ts`. Server: `GET /api/projects/:id/contract-metrics`.
- **Shown on:** CASH dashboard Metrics widget, the `/client-invoices` header, invoice editor (contract claim base), Budget Forecast tab, variation document header ("contract as it stands"), proposal PDF (Estimate, Summary, Payment schedule, Cover), HBCF tracker, project board cards, the business cash flow forecast, Business Metrics "Contract Value (Active)" and the phone app's client mode.
- **Disagreements:**
  1. **Which estimate counts as "the contract".** Contract metrics, the invoice lock and the forecast read `projects.selectedEstimateId`. The Budget page cost reads the estimate with `status='contract'` (`projectCostService.ts:77`). Cash flow and the project board read the `projects.contractPrice` snapshot, falling back to legacy `contractCost` (`shared/cashflow/jobValue.ts:16`, `routes.ts:53268`). Pipeline value mixes four fields (`routes.ts:16497`).
     - *Dev:* on Irwin `selectedEstimateId` is null and no estimate has `status='contract'`. So contract metrics report an original contract of **$0** (revised = $15,132.00 of variations), and the Budget page shows an original budget of **$0**. Cash flow and the board show **$497,384.73** from the snapshot. The live estimate is $490,600.00 ex / $539,660.00 inc. Yet $350,969.31 has been invoiced.
  2. **The pre-contract recompute drops inputs.** `EstimateItemForMetrics` (`shared/projectMetrics.ts:3-16`) has no wastage field and no typed inc-GST unit price. All four callers pass only five fields: `routes.ts:6558`, `routes.ts:29825` (stamped onto an invoice as `lockedContractPrice`), `projectCostService.ts:322` and `useProjectMetrics.ts:357`. On any line with wastage or a typed inc price, the contract figure differs from the estimate grid. This breaks "the estimate is the money truth". Contracted jobs are unaffected (frozen).
  3. **Business Metrics reads a column that doesn't exist.** `BusinessMetrics.tsx:274,371,467,531` sums `project.lockedContractPrice`, but that column lives on `client_invoices`, not `projects`. "Contract Value (Active)", HWI exposure and revenue-target progress therefore always read "—" or $0.
  4. **Proposal "Total" changes basis when GST display is off.** The Estimate section and Scope print ex GST (`EstimateSection.tsx:821`, `ScopeSection.tsx:92`), while Summary, Payment schedule and Cover print inc GST.
  5. **Lump-sum PC/PS lines.** The estimate total takes GST as price − stored tax. The proposal rows and the CSV export divide by 1.1.
  6. **Phone client mode** reads contract value from the wrong field (`audit-pdf-mobile-shared.md`, D13).

## 2. Approved variations and revised contract

- **Definition:** approved variations are the sell value of every variation the client has approved. Revised contract = original contract + approved variations.
- **GST:** both. Ex is `variations.subtotal`; inc is `variations.totalAmount`. Both are cents and are the SELL price.
- **Counts:** status **`approved` or `released`** (`isApprovedVariationStatus`).
- **Canonical:** `computeContractMetricsCents()` (`approvedVariations*`, `revisedContractPrice*`).
- **Shown on:** CASH Metrics and Variations Summary, the `/client-invoices` header, Budget page header (revised contract), the variation document's "revised contract", the project board, the client portal variations page, the Variations list (tabs, strip, Kanban, Balance due), Business KPI "Variations approved" and the Business Pending/Approved widgets.
- **Disagreements:**
  1. **`released` is missing** from:
     - `/api/kpis/variations-approved` (`routes.ts:16600`, which also sums inc GST)
     - the client portal approved total (`ClientVariations.tsx:67`)
     - Variations "Balance due" (`Variations.tsx:374`)
     - the Variations status tabs (there is no released tab)

     *Dev:* no released variations exist, so no dollar gap yet. Any released variation would show the gap.
  2. **The over-allowance variation** writes its header totals directly, with no line items (`routes.ts:22573-22590`). Contract metrics count its sell value, but project cost counts $0 for it, and any recompute would zero it.
  3. **Client portal variation:** the "not itemised" figure leaves out global markup (`routes.ts:26963`), so visible lines plus not-itemised ≠ the total the client approves.

## 3. Pending variations

- **Definition:** variations sent to the client and awaiting a decision.
- **GST:** ex (`subtotal`). Some widgets show inc.
- **Counts:** status **`pending` or `action`**. Draft is excluded (not issued); approved and rejected are excluded (decided).
- **Canonical:** `isPendingVariationStatus()` / `PENDING_VARIATION_STATUSES` in `shared/projectMetrics.ts`.
- **Shown on:** CASH Variations Summary, Business Variations Pending widget, the Variations list tab and the open-items widget.
- **Disagreements:** none found in the sum itself. The client already uses the helper (`useProjectMetrics.ts:456`). *Dev:* Irwin pending = $13,210.04 ex / $14,531.04 inc.

## 4. Invoiced (revenue)

- **Definition:** the total of client invoices **issued**. Project screens count all of them; company screens date them by **invoice date** and use the FY from 1 July for YTD.
- **GST:** stored inc GST (`client_invoices.totalAmount`, cents). Ex = `totalAmount − gstAmount`. Company margin uses ex.
- **Counts:** status `approved`, `sent`, `partial` or `paid` (and the derived `overdue`). **Never** draft or cancelled.
- **Canonical:** `summariseInvoices().invoicedCents` / `isIssuedInvoice()` in `shared/invoiceMetrics.ts`. Company: `shared/businessMoney.ts` + `server/services/businessMoneyLoader.ts` *(lands with #539)*.
- **Shown on:** CASH Invoices Summary, the `/client-invoices` header, Budget page (GP to date), the project Cash Flow chart, Business Revenue / P&L / Profitability / Financials widgets, legacy `/api/business/kpis`, `/api/kpis/revenue-buildpro` and the phone app.
- **Disagreements:**
  1. **`summariseInvoices` is never called on the server.** Every server revenue figure is hand-rolled, except in `cashflowService`.
  2. **"Revenue" that is really cash collected:** `/api/kpis/revenue-buildpro` (`routes.ts:16556`) and legacy `total_revenue` (`routes.ts:16314`) sum `paidAmount`, but date it by invoice date.
  3. **Issued invoices missing:** `/api/business/financial-summary` (`routes.ts:17094`) and `/api/business/project-profitability` (`routes.ts:17250`) leave out `approved` invoices.
  4. **Cancelled invoices counted** because code filters `'void'` instead of `'cancelled'`: `/api/business/revenue-trends` (`routes.ts:17012`), financial-summary outstanding and overdue (`routes.ts:17117-17127`), and the AI context overdue list (`storage.ts:~30039`).
  5. **Drafts and cancelled counted:** the project Cash Flow chart's `totalInvoiced` (`routes.ts:53387`).
  6. **Copied status lists:** `ClientInvoices.tsx:71` (no `paid`), `shared/claimSchedule.ts` and the phone each keep their own issued-status set (D9).
  7. **Variation claims:** "Invoiced" variation value counts claim rows on draft and cancelled invoices (`useProjectMetrics.ts:473-482`, unconfirmed).

  *Dev:* Irwin invoiced = $350,969.31. No drafts or cancelled invoices on dev, so these bugs show no gap there.

## 5. Collected (cash received)

- **Definition:** client money actually received, dated by **payment date**.
- **GST:** inc (cents). Ex = the payment × that invoice's own ex/inc ratio (`exGstShareCents`; never assume /1.1).
- **Counts:** `client_invoice_payments` rows that are not voided, on invoices that are not cancelled.
- **Canonical:** `businessMoneyLoader` collected rows *(lands with #539)*. Per project: `summariseInvoices().paidCents` is "fully paid invoices", **not** collected (see below).
- **Shown on:** Business Cash Flow and Financials widgets, the `/client-invoices` header "Paid", the CASH Invoices Summary, the project Cash Flow chart and the cash flow forecast.
- **Disagreements:**
  1. `/client-invoices` "Paid" (`ClientInvoices.tsx:256`) sums `paidAmount` including cancelled invoices.
  2. `summariseInvoices().paidCents` counts only fully paid invoices, so part payments are missing (D12).
  3. The Business Cash Flow widget is hand-rolled (`BusinessCashFlowWidget.tsx:166-198`): it doesn't exclude cancelled invoices.
  4. Legacy KPIs date collections by invoice date (see 4.2).

  *Dev:* Irwin payments = $261,126.98 (Σ `paidAmount` agrees).

## 6. Outstanding (owed by the client)

- **Definition:** the unpaid balance on issued invoices, part-paid ones included.
- **GST:** inc (cents).
- **Counts:** issued invoices (as in 4). Per invoice: `balanceAmount`, falling back to total − paid.
- **Canonical:** `summariseInvoices().outstandingCents` / `invoiceBalanceCents()`.
- **Shown on:** `/client-invoices`, CASH Invoices Summary, project Cash Flow widget, client portal invoices, the invoice editor's record-payment guard, `/api/kpis/outstanding-buildpro`, legacy KPIs, Business Financials and Xero A/R.
- **Disagreements:**
  1. **`approved` invoices left out:** `/api/kpis/outstanding-buildpro` (`routes.ts:16529`), legacy `outstanding_invoices` (`routes.ts:16319`) and the Cash Flow chart's unpaid invoices (`routes.ts:53255,53367`).
  2. **Cancelled counted** through the `'void'` filter (4.4).
  3. **Different fallbacks:** `ProjectCashFlowWidget.tsx:243` and `ClientInvoiceDetail.tsx:1721` ignore `balanceAmount`; the client portal (`client/ClientInvoices.tsx:106`) has no fallback.

  *Dev:* Irwin outstanding = $89,842.33 ($87,042.33 partial + $2,800.00 sent).

## 7. Remaining to invoice

- **Definition:** revised contract (inc) − contract invoices issued (inc). Cost-plus invoices bill actual costs, not contract scope, so they don't reduce it.
- **Canonical:** revised contract inc (2) − `summariseInvoices().contractInvoicedCents`. There is no single helper yet.
- **Shown on:** the `/client-invoices` "To Invoice" figure and %, the CASH Invoices Summary, the cash flow forecast ("remaining to claim") and the Overheads predictor ("remaining contracted").
- **Disagreements:**
  1. The CASH widget subtracts all issued invoices and has no rounding tolerance (`useProjectMetrics.ts:596-602`). `/client-invoices` subtracts contract invoices only, with a 5c tolerance.
  2. The cash flow forecast counts cost-plus invoices against the contract (`cashflowService.ts:595`).
  3. The Overheads predictor ignores variations and uses % complete.

## 8. Cost to date (spent = bills + labour)

- **Definition:** what the job has cost so far: every supplier bill plus our own staff labour.
- **GST:** **ex**. Cost only: no markup, no margin.
- **Counts:**
  - **Bills:** every status (draft, in review, awaiting approval, awaiting payment, paid). Bill lines are taken ex GST using each line's tax code (`billLineExGstCents`). A bill with no lines counts at its ex-GST subtotal. Credit notes count negative.
  - **Labour:** approved timesheets, using `timesheets.total` (dollars, ex GST). Timesheets on a PO (`poStatus` set) are excluded, because their cost arrives as a bill.
  - **Not counted:** vehicle and plant recharges.
- **Canonical:** `computeProjectCost()` / `allocateLabourCents()` in `shared/projectCost.ts`, plus `billCostExGstCents()` and `timesheetLabourCents()` *(land with #539)*. Server: `loadProjectCost()` → `GET /api/projects/:id/actual-costs` and `/cost-summary`.
- **Shown on:** Budget page (header, table, drill-downs), CASH Metrics "Actual Costs", Budget vs Actual widget, project Cash Flow widget, Business Profitability / P&L / Financials, `/api/kpis/avg-margin`, `/api/kpis/budget-variance`, legacy KPIs, the cash flow forecast, Allowances "actual", the AI assistant and the phone app.
- **Disagreements:**
  1. **The project dashboard shows three "Actual Costs":**
     - (a) the CASH Metrics widget uses the server figure, but restricted roles fall back to a header-subtotal sum (`useProjectMetrics.ts:530-540`);
     - (b) the Budget vs Actual widget's "Spent" uses the canonical figure;
     - (c) the project Cash Flow widget's "Costs paid" uses `bills.paidAmount` inc GST, paid bills only, plus all labour.
  2. **Paid bills only, inc GST, no labour:**
     - `/api/business/project-profitability` (`routes.ts:17250`, which also adds credit notes as cost)
     - financial-summary (`routes.ts:17129`)
     - `/api/kpis/avg-margin` (`routes.ts:16735-16805`)
     - legacy `cash_position` (`routes.ts:16348`)
     - `/api/kpis/budget-variance` (`routes.ts:16641`)
     - *#539 fixes the Business Overview widgets. The KPI endpoints stay.*
  3. **The project Cash Flow chart** (`routes.ts:53107+`):
     - `totalBilled` adds credit notes as positive amounts and is inc GST;
     - labour includes subcontractor timesheets already costed through their bills, which double-counts;
     - `moneyOut` counts status `paid` only.
  4. **Cash flow labour has a different rule** (`cashflowService.ts:278,285`):
     - it excludes anyone whose **current** `users.isSubcontractor` flag is set;
     - it sums the split totals as stored instead of sharing out the timesheet total;
     - it has no fallback to the estimate line's cost code.
  5. **Copied logic** that agrees today but will drift: `storage.getProjectLabourCostBreakdown` (`storage.ts:22985`) re-implements `allocateLabourCents`, and `routes.ts:37863-37883` re-implements the bill-line GST split with a hard-coded /1.1.
  6. **Xero-voided bills** are excluded from asset costs (`routes.ts:54791`) but still count in project cost.
  7. **The Bills Summary widget** doesn't subtract credit notes (`useProjectMetrics.ts:510-515`).
  8. **The phone** submits timesheets with no rate, so admin, owner and GM hours cost $0 (D14).

  *Dev:*
  - **Irwin:** Budget "Spent" = **$73,784.09** ($61,909.09 bills + $11,875.00 labour; `budgets.actual_amount` agrees). Paid-only cost (legacy KPIs, project profitability on main) = **$0.00**, because no bill is marked paid. The Cash Flow chart's `totalBilled` = **$68,100.01** inc GST.
  - **Dame Edna:** Budget "Spent" = **$20,190.50** ($15,325.50 bills + $4,865.00 labour). Under the old approved-only rule (awaiting payment and paid) it would be **$17,365.00**, a gap of **$2,825.50**: the $7,225.50 draft bill less the −$4,400.00 credit note awaiting approval. Paid-only cost = **$0.00** for bills: $4,865.00 where a widget adds labour, $0.00 where it doesn't.

## 9. Committed (open purchase orders)

- **Definition:** money promised to suppliers and subcontractors that hasn't been billed yet.
- **GST:** ex.
- **Counts:**
  - each open PO's value not yet billed, floored at 0 per PO;
  - plus approved subcontractor hours awaiting a PO, at the person's rate.
- **Canonical:** `shared/cashflow/jobCosts.ts` via `loadJobCostInputs` → `committedCents` in `computeProjectCost`. Server: `GET /api/projects/:id/committed-costs`.
- **Shown on:** Budget page Committed column and Forecast tab, the PO list footer, and the cash flow forecast.
- **Disagreements:**
  1. The **PO list footer** (`PurchaseOrders.tsx:335`) totals every PO, drafts and cancelled included. Its label doesn't say "committed", but readers will treat it that way.
  2. The **budget snapshot's forecast** leaves out committed (see 11).
  3. Awaiting-PO labour is priced at the person's *current* rate.
  4. The selections-order PO header is summed by hand, not with `computePOTotalsCents` (`routes.ts:18755`).

  *Dev:* no POs, so no example.

## 10. Budget (original and revised cost budget)

- **Definition:** what the job is expected to cost. The original budget is the contract estimate's builder cost (qty × unit cost, wastage in, **no** markup or margin). The revised budget adds the builder cost of approved variations.
- **GST:** ex.
- **Counts:** contract estimate lines plus the lines of approved variations (qty × `unitCostExTax`; a blank quantity counts as 1).
- **Canonical:** `computeProjectCost()` `originalBudgetCents` / `revisedBudgetCents`.
- **Shown on:** Budget page, Budget vs Actual widget, CASH Metrics "Total Project Costs", Alerts "Over budget", the cash flow forecast (via the `budgets` snapshot), legacy KPIs and the AI summary.
- **Disagreements:**
  1. **Variations counted:** the Budget's own queries use `status='approved'` only (`projectCostService.ts:86,190`), but contract metrics count approved **and released**. A released variation adds its sell price to the contract but $0 to the budget, so the Forecast margin is overstated by its cost.
  2. **CASH "Total Project Costs"** (`useProjectMetrics.ts:435-499`) is its own sum: no wastage, a quantity of 0 counts as 1, and its own variation maths. It feeds Gross Profit and Margin, Cost to Complete, Completion %, Earned Revenue, WIP, $/m² and the Alerts "Over budget" warning, which can fire while the Budget page says the job is under budget.
  3. **A blank variation quantity** counts as 1 on the cost side (`projectCost.ts:120`) but 0 on the sell side (`variationTotals.ts:156`).
  4. **The Costings page** (`ProjectCostings.tsx:67-76`) sums the `priceIncTax − taxAmount` cache. That is neither builder cost nor contract value.
  5. **The AI summary's "totalBudget"** is the original contract with no variations (`routes.ts:47974`).

  *Dev:* Irwin original budget on the Budget page = **$0.00**, because no estimate has `status='contract'`, though its approved estimate costs $490,600.00. See 1.1.

## 11. Remaining budget and forecast final cost

- **Definition:**
  - **Remaining** = revised budget − spent − committed.
  - **Forecast final** per cost code = the larger of the revised budget and spent + committed. Once a code is ticked Complete, it is spent + committed.
- **GST:** ex.
- **Canonical:** `computeProjectCost()` `remainingCents` / `forecastFinalCents`.
- **Shown on:** Budget page and Forecast tab, Budget vs Actual widget, CASH "Cost to Complete", and (through the snapshot) the cash flow forecast and legacy KPIs.
- **Disagreements:**
  1. **The stored `budgets` / `budget_line_items` snapshot** (`projectCostService.ts:217-257`):
     - its forecast = max(revised, spent), with no committed cost and no Complete ticks;
     - line `actualAmount` is bills only;
     - `profitAmount` is never written to the header.

     Everything that reads that table disagrees with the Budget page: the cash flow forecast, legacy `avg_project_margin` and `budget_variance`.
  2. **CASH "Cost to Complete"** (`useProjectMetrics.ts:543`) mixes the client-side budget (10.2) with the server's spent figure.
  3. **`/api/kpis/budget-variance`** pro-rates a job's ex-GST budget by calendar days and compares it with inc-GST, paid-only bills.

## 12. Margin / gross profit

- **Definition:** sell − cost, **always ex GST**. There are three flavours, and each screen must say which it shows:
  - **Planned:** revised contract ex − revised budget.
  - **Forecast:** revised contract ex − forecast final cost.
  - **Actual to date:** invoiced ex − spent (company dashboard: per period, by date).
- **Canonical:**
  - Budget page: computed from `computeContractMetricsCents` and `computeProjectCost` (`Budget.tsx:1320-1344`).
  - Company: `marginPercent()` in `shared/businessMoney.ts` *(lands with #539)*.
  - There is no single per-project margin helper yet.
- **Shown on:** Budget page (planned, forecast, GP to date), CASH Metrics "Gross Profit / Margin" and "Actual Gross Profit", Business Profitability / P&L / Financials, `/api/kpis/avg-margin`, legacy `avg_project_margin`, and the Overheads recovery.
- **Disagreements:**
  1. **CASH Gross Profit** (`useProjectMetrics.ts:548`) uses its own "Total Project Costs" (10.2), not the Budget page figure.
  2. **Business and KPI margins** use paid bills inc GST and no labour (8.2), so the same job shows a different margin on every widget.
  3. **Legacy `avg_project_margin`** reads `budgets.profitAmount`, which is never written (11.1).
  4. **The Forecast margin** misses the cost of released variations (10.1).

  *Dev:* Irwin GP to date = issued invoices ex GST (from $350,969.31 inc) − $73,784.09. A paid-only widget instead sees cost $0.00, so it reports a 100% margin.

## 13. Allowances (PC / PS)

- **Definition:**
  - **Allowance value:** the contract amount set aside for a PC item or provisional sum. It is part of the estimate, so it *receives the builder margin* (ruling 2026-07-16).
  - **Actual:** the cost allocated against it (bills, labour, selections).
  - **Variance:** actual − allowance.
- **GST:** value inc/ex follows the estimate. Actual is ex.
- **Counts:** allowance lines on the **contract** estimate only.
- **Canonical:** `shared/allowanceUsage.ts` plus the allowance detail route. There is no single list-and-detail helper.
- **Shown on:** Allowances page (header and group rows), Allowance detail, the `/client-invoices` header (allowances total, finalised, pending, "variation"), invoice editor allowance claims, proposal PDF Allowances section and Selections detail.
- **Disagreements:**
  1. **Three variance definitions:** `/client-invoices` = finalised − pending (`ClientInvoices.tsx:283`); Allowances page = actual − *settled* estimate (`Allowances.tsx:831`); server and CLAUDE.md = actual − estimate.
  2. **List vs detail:** the list (`storage.getProjectAllowances`, `storage.ts:11840`) strips GST from every bill allocation, including No-GST lines; the detail route (`routes.ts:37968`) strips it only from taxable lines. The list also reads allowance lines from *all* project estimates, not just the contract, and compares cost with the *sell* price.
  3. **Invoice claims use the stale cache:** `ClientInvoiceDetail.tsx:1007` claims each allowance at `priceIncTax × 100`, which is pre-margin, so it is claimed *without* the builder margin the contract includes.
  4. **Three values for one allowance** (D10): the proposal row, the Allowances page and the invoice claim.

## 14. Cash (bank and cash flow)

- **Definition:**
  - **Cash on hand:** the reconciled Xero bank balance.
  - **Cash flow:** money in (payments received, by payment date) − money out (supplier payments, by payment date).
- **GST:** inc. Cash is real money.
- **Canonical:**
  - On hand: the Xero balance (`/api/business/cash-flow`, *lands with #539*).
  - Forecast: the `shared/cashflow/*` engine.
  - There is no single actual-cash-flow helper.
- **Shown on:** Business KPIs cash tile, Business Cash Flow widget, Business → Cashflow (forecast), project Cash Flow chart/widget, and legacy `cash_position`.
- **Disagreements:**
  1. Supplier payments **do** have dates (`bill_payments.paymentDate`, with Xero payments mirrored in), but most money-out figures ignored them and dated by `billDate`. The company dashboard (#539) and the project Cash Flow chart (#544) now use payment dates.
  2. **Project Cash Flow chart:** `moneyOut` counts status `paid` only, so part-paid bills never show; `plannedIn` counts claim % on cancelled invoices (`routes.ts:53314-53333`).
  3. **Business Cash Flow widget** (`BusinessCashFlowWidget.tsx:166-198`) is hand-rolled: it buckets by bill date and counts credit notes as money out.
  4. **Legacy `cash_position`** mixes a period's collections with all-time paid bills.

## 15. Cost-plus invoice amount

- **Definition:** for cost-plus jobs, the client is billed cost × (1 + markup). Cost here means bills ex GST + labour + selections. GST is then added once.
- **Canonical:** none yet. It is hand-rolled in `ClientInvoiceDetail.tsx`.
- **Disagreement, and a live billing bug:** `ClientInvoiceDetail.tsx:1024,1266-1280` uses `bill.total` (**inc** GST, from the raw `/api/bills` rows) as the ex-GST amount, puts markup on that inc base, then adds GST again. On a cost-plus invoice every taxable bill is over-billed by about 10% of its ex-GST value, plus markup on that GST. *Dev:* there are no cost-plus invoices on dev. Billing Irwin's bills at cost would charge $68,100.01 ex instead of $61,909.09: **$6,190.92 too much** before markup, and $6,810.01 after GST.

## 16. Proposal total

- **Definition:** the total on the client's proposal. It always equals the estimate total: hiding a row with the eye never changes it.
- **Canonical:** `computeProposalTotals()` → `computeEstimateSummary().total`.
- **Disagreements:**
  1. The old proposal portal's section subtotal drops hidden rows (`ProposalPortal.tsx:119`).
  2. The "Total" basis changes when GST display is off (1.4).
  3. Different screens read different estimates: the contract-status estimate, the project's selected estimate, the proposal section's estimate, or the proposal's own estimate (D18).

---

# For Jed to decide

These definitions aren't ruled yet. This register does not choose; each one needs your call before Phase 2 touches it.

1. **Which estimate is "the contract"** before a job is formally contracted: the project's selected estimate, the estimate marked `contract`, or the `contractPrice` snapshot? (Today it depends on the screen: Irwin shows $0, $490,600 or $497,384.73.)
2. **Do `released` variations count as approved?** The contract side says yes; the budget side, the KPI, the client portal and Balance due say no.
3. **Allowance variance:** actual − allowance, actual − settled allowance, or finalised − pending? And is an allowance's value with or without builder margin when it is *claimed* on an invoice?
4. **"Paid" on `/client-invoices` and the CASH widget:** the value of fully paid invoices, or all money collected, part payments included?
5. **Committed:** should the PO list footer exclude draft and cancelled POs, or be relabelled "All POs"?
6. **Cash flow labour:** should the forecast use the Budget's labour rule (exclude by `poStatus`, share out splits, fall back to the estimate line's cost code)?
7. **Xero-voided bills:** do they stop counting as project cost (as they already do for asset cost)?
8. **The `budgets` snapshot table:** keep it as a cache that agreement tests check, or delete it and compute live everywhere?
9. **Budget Variance KPI:** what should it mean for a company? It currently pro-rates job budgets by calendar days.
10. **A blank quantity on a variation line:** 1 or 0? (Cost says 1, sell says 0.)
11. **Phone timesheets with no rate** (admin, owner, GM): cost $0, or use a default rate?
12. **Proposal "Total" with GST display off:** ex everywhere, or inc everywhere?

---

# Phase 2 plan (proposed; not started)

Small PRs, each with no change in any figure that is *already* canonical. Each PR (1) moves one figure's hand-rolled sums onto the shared helper and (2) adds that figure's **agreement test**.

**How the agreement tests work.** A server test fixture builds one project with every awkward case:

- bills in every status, a credit note, a bill with no lines, and a No-GST line;
- a subbie timesheet on a PO, and a split staff timesheet;
- approved, released, pending and draft variations, including a blank quantity;
- invoices that are draft, approved, sent, partial, paid and cancelled, with part payments;
- an open PO and a lump-sum PC allowance;
- wastage, and a typed inc-GST line.

For each figure, the test calls **every endpoint listed in that register entry** for the project and asserts they return the same cents. A new screen that shows the figure must add its endpoint to the list, so code review catches a second sum. A small `shared/moneyRegister.ts` names each figure and its endpoints, so the test and this doc share one list.

| # | PR | Moves onto the helper | Needs a ruling first? |
|---|---|---|---|
| 0 | **Test harness**: fixture project + `moneyRegister.ts` + a test that records today's disagreements as expected failures (`it.fails`) | — | no |
| 1 | **Live bugs:** cost-plus double GST (15); `'void'` → `'cancelled'` (4.4); Business Metrics `lockedContractPrice` (1.3) | invoice editor, KPI endpoints | no (all are bugs under existing rulings) |
| 2 | **Cost to date:** project-profitability, financial-summary, avg-margin, budget-variance cost side, legacy KPIs, Cash Flow chart labour/credits, restricted-role fallback | `loadProjectCost` / `billCostExGstCents` | no (every status ruled); merge after #539 |
| 3 | **Invoiced / outstanding / collected:** server KPIs onto `summariseInvoices`; one issued-status list (client, `claimSchedule`, phone) | `invoiceMetrics` | Q4 for "Paid" |
| 4 | **Contract value:** one resolver for "which estimate"; pass wastage and inc price into `EstimateItemForMetrics`; cash flow `jobValue` and the board onto contract metrics | `projectMetrics` | **Q1** |
| 5 | **Variations status set:** one `isApprovedVariationStatus` everywhere (budget queries, KPI, portal, list) | `projectMetrics` | **Q2**; also Q10 |
| 6 | **Budget / CASH metrics:** delete the `useProjectMetrics` "Total Project Costs" and read `/cost-summary`; Costings page onto `computeProjectCost` | `projectCost` | no |
| 7 | **Snapshot:** write the `budgets` snapshot from `computeProjectCost` totals (forecast, committed, Complete), or remove it | `projectCost` | Q8 |
| 8 | **Allowances:** one helper for value / actual / variance, used by list, detail, `/client-invoices` and invoice claims | new `shared/allowanceMoney.ts` | **Q3** |
| 9 | **Cash flow:** labour rule onto `allocateLabourCents`; remaining-to-claim onto `contractInvoicedCents`; Business Cash Flow widget onto the server | `projectCost`, `invoiceMetrics` | Q6 |
| 10 | **Clean-ups:** hard-coded ×1.1 / ÷1.1 onto `shared/money`; `getProjectLabourCostBreakdown` onto `allocateLabourCents`; selections PO onto `computePOTotalsCents`; proposal portal hidden rows | various | Q12 for proposal "Total" |

PRs 1, 2 and 6 can start straight away. PR 0 should land first so every later PR turns one expected failure into a pass.

---

## Appendices

- [`money-register/audit-server.md`](money-register/audit-server.md): every server calculation (about 115 rows)
- [`money-register/audit-client.md`](money-register/audit-client.md): every client calculation (about 85 rows), plus the "Actual Costs" breakdown
- [`money-register/audit-pdf-mobile-shared.md`](money-register/audit-pdf-mobile-shared.md): PDFs and exports, the phone app, and every shared helper

The audit tables were produced by reading the code at 73b0bd06. Spot-checked by hand: cost-plus double GST, the `lockedContractPrice` column, the `status='approved'` budget filter and the `'void'` filters. The other line numbers are as reported by the audit pass, so expect ±a few lines.
