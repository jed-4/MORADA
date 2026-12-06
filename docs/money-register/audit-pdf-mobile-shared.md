# Money register audit: PDFs, phone app, shared helpers (read-only)

Repo: `/Users/jedsmith/Documents/MORADA CODE/morada-money-register`. Nothing was edited. Audit date: 2026-12-03.
Paths below are relative to the repo root. In the PDF and mobile tables, `client/src/...` and `expo-mobile/src/...` prefixes are sometimes dropped.

---

## Part C: shared money helpers

| file:line | figure | definition | reuses helper? / notes |
|---|---|---|---|
| `shared/money.ts:26` | `GST_RATE_PERCENT` | 10 | constant |
| `shared/money.ts:36` | `dollarsToCents` | `round(toNumber(d)*100)` | base |
| `shared/money.ts:45` | `exGstFromInc` | `round(inc/(1+r))`, cents | base |
| `shared/money.ts:50` | `incGstFromEx` | `round(ex*(1+r))` | base |
| `shared/money.ts:55` | `gstSplit` | ex = `exGstFromInc`; gst = inc − ex | base (the canonical /1.1 rule) |
| `shared/money.ts:64` | `formatCents` | AUD; whole dollars show no decimals | base. PDFs and the phone mostly use their own formatters |
| `shared/money.ts:80` | `timesheetTotalExGstCents` | `dollarsToCents(ts.total)` (ex GST) | base. **Not used** by `projectCost.allocateLabourCents` (`:292` hand-rolls `round(Number(total)*100)`) or by `cashflow/jobCosts` (uses `dollarsToCents` directly). Same result |
| `shared/pricing.ts:147` | `computeEstimateItemPrice` | Line builder cost = unit × qty × (1+wastage); line markup = **the line's own markup only**; GST = ×rate; a typed `unitCostIncTax` line is built inc-first then split. Dollars, 2dp | base for every estimate line |
| `shared/pricing.ts:289` | `resolveEstimateStoredPrice` | Writes the `priceIncTax`/`taxAmount` cache. Fixed-price lines (`unitCost=0`) keep the typed inc and re-split it with /(1+r) | writes the cache |
| `shared/pricing.ts:367` | `estimateItemBuilderCostExTax` | Priced line: unit × qty × (1+wastage). Fixed-price line: `priceIncTax − taxAmount` (the stored tax) | Budget "original budget" basis |
| `shared/pricing.ts:407` | **`computeEstimateSummary`** (THE money truth) | builder cost + line markup = subtotalEx; × project margin = `totalExTax`; GST = `totalEx × rate`. When any typed-inc line exists, total = exBasis×margin×1.1 + incBasis×margin. Fixed-price lines use `priceIncTax − taxAmount`. **Every line counts** (no visibility filter). Integrity reporter at `:513-531` | base |
| `shared/proposalTotals.ts:136` | `computeProposalTotals` | `computeEstimateSummary` over every line → cents (`dollarsToCents` of totalEx / tax / total). Hidden lines are counted only for the item count | reuses `computeEstimateSummary` ✔ |
| `shared/proposalTotals.ts:199` | `allowanceLineAmounts` | PC/PS display amount at **builder cost**: no markup, no margin. Fixed-price ex = inc/(1+r). Does **not** pass `unitCostIncTax` | reuses `computeEstimateItemPrice`. Not a total |
| `shared/proposalTotals.ts:228` | `clientLineAmounts` | Per-line client amount = line inc/ex × (1+margin). Fixed-price ex = **inc/(1+r)** × margin | reuses `computeEstimateItemPrice`. Fixed-price ex basis ≠ summary's `inc − taxAmount` (D6) |
| `shared/projectMetrics.ts:42-46` | `isApprovedVariationStatus` | `approved` ∪ `released` | the canonical approved set |
| `shared/projectMetrics.ts:54-59` | `isPendingVariationStatus` | `pending` ∪ `action` | canonical pending set |
| `shared/projectMetrics.ts:79` | `frozenContractTotalFrom` | `contractedAt` and both frozen columns present → {ex, inc} cents | base |
| `shared/projectMetrics.ts:91` | **`computeContractMetricsCents`** | original = frozen, else `computeEstimateSummary(items)` ×100. Approved variations = Σ `subtotal` (ex, SELL) / Σ `totalAmount` (inc). Revised = original + approved | reuses `computeEstimateSummary`. **But `EstimateItemForMetrics` (`:3-16`) has no `wastagePercent`/`unitCostIncTax`, and all 4 callers strip them (D1)** |
| `shared/projectMetrics.ts:143/155` | `toContractMetrics` / `computeContractMetrics` | dollars view of the above | wrapper |
| `shared/invoiceMetrics.ts:23` | `ISSUED_INVOICE_STATUSES` | approved, sent, partial, overdue, paid | canonical "invoiced" gate. Differs from `claimSchedule` (D9) |
| `shared/invoiceMetrics.ts:55` | `invoiceTotalCents` | `totalAmount` (inc GST cents) | base |
| `shared/invoiceMetrics.ts:67` | `invoiceBalanceCents` | `balanceAmount ?? total − paid` | base. Not used by the invoice PDF or by the phone's "to pay" (see the PDF and mobile tables) |
| `shared/invoiceMetrics.ts:98` | `summariseInvoices` | invoiced = issued Σ total; contractInvoiced = issued minus cost_plus; outstanding = Σ positive balances on issued; plus draft, paid and partial buckets | canonical revenue / collected-outstanding. Collected = `paidCents` counts **only `paid`-status totals**, not partial payments |
| `shared/billTotals.ts:24` | `splitLineGstCents` | GST rounded per line. Inclusive line: ex = round(t/1.1), gst = remainder. Exclusive line: gst = round(t×r) | base for bills and POs |
| `shared/billTotals.ts:42` | `computeBillTotalsCents` | Σ per-line split + rounding cents (rounding goes on the total only) | reuses `splitLineGstCents` |
| `shared/billTotals.ts:113` | `billLineExGstCents` | Line ex: inclusive+taxable → round(t/1.1), otherwise t | consistent with `splitLineGstCents` |
| `shared/billTotals.ts:161` | `billLinesGapCents` | stored subtotal − Σ line ex | reuses `computeBillTotalsCents` |
| `shared/poTotals.ts:16` | `poLineCents` | `total ‖ round(qty × unitPrice)` | base. Copied inline in the PO PDF |
| `shared/poTotals.ts:24` | `computePOTotalsCents` | per-line split by gstMode (inclusive/exclusive/gst_free + line isGstFree) | reuses `splitLineGstCents` |
| `shared/poTotals.ts:46` | `poLineExCents` | one line's ex | reuses `splitLineGstCents` |
| `shared/variationTotals.ts:68` | **`computeVariationTotals`** | items: Σ `totalPrice` (ex SELL cents); GST **×0.1 rounded per line** when taxable. Bills: stored subtotal/tax when they sum, else `gstSplit`. Timesheets: ex + ×0.1 per sheet. Global markup per tax slice | partly reuses `money.gstSplit`. Own `GST_MULTIPLIER=0.1` (`:66`) |
| `shared/variationTotals.ts:151` | `computeVariationLinePriceCents` | unit × (1+markup); **blank qty → 0** (`:156`) | Differs from `projectCost.variationLineCostCents` blank qty → 1 (D7) |
| `shared/projectCost.ts:118` | `variationLineCostCents` | builder cost `unitCostExTax × qty`; **blank qty → 1** | hand-rolled |
| `shared/projectCost.ts:145` | **`computeProjectCost`** | All figures are ex-GST cost cents. Original = contract-estimate builder cost (`estimateItemBuilderCostExTax`). Variations = builder cost of approved variation lines. Bills = line ex (credits negative); a bill with no lines counts at its header `subtotal`. Spent = bills + labour. Committed = input. Remaining = revised − spent − committed. Forecast final = max(revised, spent+committed), or spent+committed when Complete | reuses `pricing` + `billTotals`. Bills: **no status filter** (every bill status). Variation **status filter lives in the server**: `projectCostService.ts:86` uses `status = 'approved'` only (D3) |
| `shared/projectCost.ts:274` | `isPoCostedTimesheet` | `poStatus` not null and not '' | subbie test #1 (D4) |
| `shared/projectCost.ts:278` | `allocateLabourCents` | Header `ts.total` is the truth, split pro rata by split totals (then hours, then evenly). With no split: own code, then the work item's code | hand-rolled ×100 |
| `shared/projectCost.ts:365` | `summariseProjectCost` | used% = **spent** ÷ revised (`:374`) | The doc comment at `:347` says "(spent + committed)": stale comment |
| `shared/estimateSheetTotals.ts:16` | `sheetTotals` | XLSX "Total Ex GST": an assembly rolls up its components; components left blank | export only, uses the caller's `costOf` |
| `shared/xeroPnl.ts:19` | `parseXeroPnlMonthLabel` | header parser only; `SectionTotals` are ex-GST dollars | no money maths |
| `shared/invoiceClaims.ts:50/68/73/127` | `summariseClaimsElsewhere`, `remainingClaimPercent`, `isFullyClaimed*`, `findWorsenedOverClaims` | **percentages only**; monotonic over-claim guard | Invoice claim **cents** are hand-rolled in `ClientInvoiceDetail.tsx`, not here |
| `shared/claimSchedule.ts:30,87` | `clientFacingClaimCents` | issued (sent/partial/paid/overdue) → `totalAmount`; else frozen `clientSharedAmountCents` | own `ISSUED_STATUSES` without `approved` (D9, deliberate) |
| `shared/claimSchedule.ts:100` | `sharedAmountDrift` | live total − shared | base |
| `shared/selectionPricing.ts:63` | `costIncGstCents` | inc-GST unit, or ex → ×1.1 | reuses `money` |
| `shared/selectionPricing.ts:84` | `optionClientPriceCents` | `unitCharge×qty`, else round(unitEx×qty×(1+markup)) → ×1.1. **Blank qty → 1.** Never `totalCost` | reuses `money`. **Copied on the phone** (`expo-mobile/src/lib/selections.ts:215`) |
| `shared/selectionPricing.ts:97` | `optionUnitChargeCents` | per unit | wrapper |
| `shared/allowanceUsage.ts:49/53` | permanent-lock rules | `isApprovedVariationStatus`, `isIssuedInvoice` | reuses the canonical sets ✔ (no money) |
| `shared/reviewCostImpact.ts:150` | `variationSeedAmountCents` | amount, the low end of a range, or tbc → 0 | standalone (seed only) |
| `shared/assetRecharge.ts:89/104` | `splitCents`, `computeRecharges` | day rate (ex GST cents) split across booked jobs evenly, else by the driver's hours | standalone. Deliberately **excluded** from project cost and cashflow (`projectCost.ts:29`, `assetRecharge.ts:17`) |
| `shared/cashflow/jobValue.ts:9` | **`jobBaseValue`** | Frozen inc ?? **`projects.contractPrice` (stamped cache)** ?? forecast value ?? (lead: `clientBudget`) ?? `contractCost` ?? Σ countable invoices **(drafts included)** | Does **not** use `computeContractMetricsCents` (D2) |
| `shared/cashflow/jobCosts.ts:105` | `planJobCosts` | per code: remaining = max(0, budget − billed − labour − committed); inc = `incGstFromEx` | reuses `money`, `gstOfInc` |
| `shared/cashflow/jobCosts.ts:203` | `poUnbilled` | PO total − Σ non-credit linked bill totals (inc); ex = (total − gstAmount) − Σ(bill.total − bill.tax) | hand-rolled. Bill ex includes rounding cents |
| `shared/cashflow/jobCosts.ts:266` | `assembleJobCostInputs` | Budget/billed come from **`budget_line_items` snapshot** (written by `projectCostService.storedLineValues:216`: budgeted = revised, actual = **bills only**). Labour = Σ **split totals** (not apportioned), else header; key = own code only (no work-item fallback). Awaiting-PO = hours × profile rate | parallel copy of the Budget labour/committed logic (D4) |
| `shared/cashflow/claims.ts:38` | `claimedPercentOf` | Σ `claimPercent` on contract claim rows | hand-rolled |
| `shared/cashflow/claims.ts:50` | `resolveClaimStages` | stage value = amountCents ?? pct × **original** contract; consumed by claimed% × original, or `min(invoiced, original)`; $1 tolerance | hand-rolled |
| `shared/cashflow/gst.ts:74` | `gstOfInc` | `round(inc/11)` | Algebraically identical to `gstSplit().gst` for integer cents (round(x/1.1) + round(x/11) = x, and a .5 tie can't happen). Duplicate, but no disagreement |
| `shared/cashflow/engine.ts:223,242` | invoice/bill GST in the forecast | `balance × (gstAmount/totalAmount)`, `bill × tax/total` (real stored tax ratio) | Real tax, not /11. Fine |

### Server callers that feed the shared helpers (where the definitions actually diverge)
- `server/services/projectCostService.ts:47` approved timesheets; `:77` estimate = `estimates.status='contract'`; `:86` variations `status='approved'` (literal); `:150` `allocateLabourCents`.
- `server/services/cashflowService.ts:201` committed PO excludes draft, pending_approval, cancelled, paid; `:270-285` labour = approved AND poStatus null AND **`users.isSubcontractor=false`**; `:538-556` invoiced = issued Σ total (cost-plus **included**); approved variations via `isApprovedVariationStatus`; `:591-595` contract = `jobBaseValue` + approved variations; remaining-to-claim = contract − invoiced.
- `server/routes.ts:6558`, `:29825`, `server/services/projectCostService.ts:322`, `client/src/hooks/useProjectMetrics.ts:357`: the 4 `computeContractMetrics` callers. All map items to `{priceIncTax, taxAmount, unitCostExTax, quantity, markupPercent}` only, and use `project.selectedEstimateId`.

---

## Part A: PDFs and exports

Every money PDF renders in the browser (`@react-pdf` `pdf().toBlob()`). Puppeteer is gone; only comments remain. The server renders only the daily report, which has no money in it. The server writes the stored proposal totals via `storage.recomputeProposalTotals` (`server/storage.ts:21023`) → `computeProposalTotals`, using `proposal.estimateId`. The client instead uses the first estimate section's `content.estimateId` (`proposalContext.ts:27-29,46-62`).

| file:line | document | figure | definition | reuses helper? or HAND-ROLLED |
|---|---|---|---|---|
| `components/proposals/pdf/sections/EstimateSection.tsx:377-383` | Proposal: Estimate | Grand total | all lines, hidden ones included | `computeEstimateSummary` ✔ |
| `EstimateSection.tsx:703-706` | Proposal: Estimate | Subtotal ex / GST (`estimate.taxRate`%) | GST = total − totalEx | `computeEstimateSummary` |
| `EstimateSection.tsx:821` | Proposal: Estimate | "Total" when showGst is off | **totalExTax** | `computeEstimateSummary` |
| `EstimateSection.tsx:312-313,548-552` | Proposal: Estimate | Row amount ex/inc | line × margin; fixed-price ex = inc/(1+r) × margin | `clientLineAmounts` |
| `EstimateSection.tsx:318-327` | Proposal: Estimate | Assembly row | Σ components | `rollUpAssemblyLine` + `clientLineAmounts` |
| `EstimateSection.tsx:367-371,560-565` | Proposal: Estimate | Group subtotal | Σ rounded `clientLineAmounts` (hidden ones included) | HAND-ROLLED reduce; can be cents off the grand total |
| `EstimateSection.tsx:537-542` | Proposal: Estimate | Unit (inc) | `round(unitEx × (taxRate‖10))/100 + ex`; ignores typed inc; a 0% rate becomes 10 | HAND-ROLLED |
| `EstimateSection.tsx:638-662` | Proposal: Estimate | PC/PS "allowance pricing" sub-line | builder cost, no markup or margin | `allowanceLineAmounts` |
| `components/proposals/pdf/proposalContext.ts:41-75` | Proposal: all sections | `totals` cents | `computeProposalTotals`, else **falls back to stored `proposals.*`** | `computeProposalTotals` |
| `sections/SummarySection.tsx:83-85,139-154` | Proposal: Summary | Subtotal / "GST (10%)" / Total | showGst off → **totalCents (inc)** | `computeProposalTotals`; label hard-coded at 10% |
| `sections/PaymentScheduleSection.tsx:109-111,157-172` | Proposal: Payment schedule | Contract price | showGst off → **inc** | `computeProposalTotals` |
| `PaymentScheduleSection.tsx:114-133,195` | Proposal: Payment schedule | Milestone $ | stored `amountCents`, else round(total × pct); remainder to the last milestone | HAND-ROLLED |
| `PaymentScheduleSection.tsx:137-138,205-208` | Proposal: Payment schedule | Schedule total | Σ milestones (not the contract price) | HAND-ROLLED |
| `sections/ScopeSection.tsx:78-92,135-137` | Proposal: Scope/Cover letter | Total | showGst off → **subtotal ex** | `computeProposalTotals` |
| `sections/cover/coverData.ts:75-92` | Proposal: Cover | Headline | always **inc**, labelled "Total" | `computeProposalTotals` |
| `proposals/pdf/placeholders.ts:114-115` | Proposal: tokens | `{{proposal.total}}` | `estimateTotalIncGstCents ?? proposal.totalAmount` | `computeProposalTotals` |
| `sections/AllowancesSection.tsx:153-168` | Proposal: Allowances | Rows | builder cost, no markup or margin; ignores typed inc | `allowanceLineAmounts` |
| `AllowancesSection.tsx:143-146,182-185,330-331` | Proposal: Allowances | Total allowances | Σ every PC/PS line, **hidden included** (rows exclude them); reads `proposal.estimateId` | helper + HAND-ROLLED Σ |
| `components/variations/variationDocumentModel.ts:140-146` | Variation PDF and portal | Line inc | `totalPrice` ex + round(ex×0.1) | HAND-ROLLED (own `GST_MULTIPLIER`, `:53`) |
| `variationDocumentModel.ts:212,215-219` | Variation | Group total; "not itemised" | Σ visible / Σ hidden line inc | HAND-ROLLED |
| `variationDocumentModel.ts:234` | Variation | Site labour inc | aggregate ex + round(×0.1) **once** (helper rounds per sheet) | HAND-ROLLED |
| `variationDocumentModel.ts:248-257` | Variation | "Margin (x%)" | **plug** = totalAmount − Σ rows | HAND-ROLLED |
| `variationDocumentModel.ts:269-271`; `VariationDocument.tsx:525-529` | Variation | Subtotal / GST (10%) / Total | stored `variation.subtotal/gstAmount/totalAmount` | `computeVariationTotals` (server-written) ✔ |
| `pages/VariationDetail.tsx:474-500`; `VariationDocument.tsx:321-332` | Variation | Current / revised contract | contract-metrics original + Σ approved others | HAND-ROLLED re-sum (uses `isApprovedVariationStatus`) |
| `pages/ClientInvoiceDetail.tsx:953-972,1199-1214` | Invoice: progress | Contract claim | round(base × pct); close-out true-up; base = locked ?? metrics ?? `contractPrice` | HAND-ROLLED |
| `ClientInvoiceDetail.tsx:984-997` | Invoice | Variation claim | round(`totalAmount` × pct) | HAND-ROLLED |
| `ClientInvoiceDetail.tsx:1003-1017` | Invoice | Allowance claim | round(**`priceIncTax` cache** ×100 × pct) | HAND-ROLLED; breaks the "don't trust priceIncTax" rule |
| `ClientInvoiceDetail.tsx:1112-1119` | Invoice | Line ex/GST | ex = round(inc/1.1) (own `GST_RATE`, `:144`); `gstOnEx` ×0.1 | HAND-ROLLED (same as `gstSplit`) |
| `ClientInvoiceDetail.tsx:1247-1295` | Invoice: cost-plus | Labour/bill/selection lines | **`bill.total` (inc) treated as ex** + 10% (`:1267-1269`); selection `o.totalCost` | HAND-ROLLED, **double GST** |
| `ClientInvoiceDetail.tsx:1035-1040,1296-1308` | Invoice: cost-plus | Builder's margin | (bills.total + selections.totalCost) × pct | HAND-ROLLED |
| `ClientInvoiceDetail.tsx:1339-1352,2096-2107`; `InvoiceDocument.tsx:235-252` | Invoice | Subtotal / GST / Total | issued: stored snapshot; draft: Σ breakdown | HAND-ROLLED |
| `ClientInvoiceDetail.tsx:2044,2112-2113`; `InvoiceDocument.tsx:161,253-258` | Invoice | Paid / Balance due | total − paid | HAND-ROLLED (not `invoiceBalanceCents`) |
| — | Invoice PDF | Contract sum / claimed to date / previous claims | **not printed** | — |
| `purchase-orders/pdf/PurchaseOrderDocument.tsx:207-215` | PO | Line total | `i.total ‖ round(qty×unit)` | HAND-ROLLED copy of `poLineCents` |
| `PurchaseOrderDocument.tsx:139,227-231` | PO | Subtotal / GST (10%) / Total | stored header | `computePOTotalsCents` (server) ✔ |
| `shared/selectionsPdfModel.ts:85,95`; `SelectionsPdfDocument.tsx:75,193` | Selections | Option / selected price | | `optionClientPriceCents` ✔ |
| `selectionsPdfModel.ts:94-99`; `SelectionsPdfDocument.tsx:110-141,191` | Selections | Allowance totals / difference | Σ `selections.allowance` | HAND-ROLLED Σ |
| `pages/EstimateDetail.tsx:3589-3622,3911-3955` | Estimate CSV | per-line client price ex/tax/inc | **pre-project-margin**, no total row | `computeEstimateItemPrice` + hand-rolled fixed-price branch |
| `EstimateDetail.tsx:3678,3717` | Estimate XLSX | Total Ex GST | builder cost | `sheetTotals` |
| `pages/EstimateTemplateDetail.tsx:376-383,417` | Template XLSX | Total Ex GST | tax fixed at 10 | `sheetTotals` + `computeEstimateItemPrice` |
| `pages/Timesheets.tsx:923-926` | Timesheets XLSX | Rate, Total | "$" strings, ex GST, unlabelled | HAND-ROLLED |
| `components/systems/PriceList.tsx:635-636` | Price list XLSX | Cost / Sell ex | | `resolveSellCents` ✔ |

**Does the proposal follow the rule "the estimate is the money truth"?** Yes for every contract-price figure: they all go through `computeEstimateSummary` over all lines. The eye toggle and "Shown As" change only which rows print, never a total. What is still wrong: the showGst-off labels (D5), the fixed-price GST basis in rows (D6), and group subtotals re-summed from rounded lines.

---

## Part B: phone app (`expo-mobile/`)

**The phone imports nothing from `shared/`.** `src/lib/selections.ts:210-212` says so explicitly. It has no builder Budget, project money, bill, PO, builder-variation or subbie-invoice screens on this branch. The subbie mobile invoicing work is not on this branch.

| file:line | screen | figure | definition | reuses server/helper? or HAND-ROLLED |
|---|---|---|---|---|
| `src/screens/ProjectsScreen.tsx:208-215,245` | Projects list | value | `contractPrice ?? contractCost ?? clientBudget ?? budget`; ignores frozen sum and variations | HAND-ROLLED pick |
| `src/screens/ProjectDetailScreen.tsx:569-574` | Project detail | Contract Value | `contractCost` (legacy) only | wrong server field. Web uses `projectMetrics` |
| `src/screens/ReceiptCaptureScreen.tsx:191-207` | Receipt → bill | subtotal/tax/total | inc ×100; ex = round(t/1.1); always 10%. Sends `costCodeId`/`supplierName` on the header, but the `bills` table has neither column, so both are dropped | HAND-ROLLED (= `gstSplit`) |
| `src/screens/TimesheetsScreen.tsx:1057,1086-1087,1102-1103` | Log hours | hourlyRate, split total | **no rate input**; split total = duration × '' | HAND-ROLLED; server re-normalises the splits; header rate null |
| `src/services/offlineQueue.ts:383-392` | Offline log-hours | split rate | `hourlyRate ‖ '0'` | server normalises |
| `src/screens/LabourHoursScreen.tsx:141-184` | Labour hours | hours budget/used | hours only | hand-rolled hour sums |
| `src/lib/selections.ts:215-226`; `SelectionDetailScreen.tsx:210,604,630,660` | Builder selection | client price | copy of `optionClientPriceCents` | HAND-ROLLED copy |
| `SelectionDetailScreen.tsx:662-665` | Builder selection | Allowance | `selection.allowance` | server field |
| `client/ClientSelectionDetailScreen.tsx:119-120,219-220,339-340`; `ClientOptionSheet.tsx:121-122` | Client selection | price/allowance | `option.totalCost` set by server `clientOptionView` → `optionClientPriceCents` | server figure ✔ |
| `src/lib/clientPortal.ts:168-169` → `ClientVariationsList.tsx:60-62` | Client variations | "$X approved" | Σ `totalAmount` where `status==='approved'` | HAND-ROLLED (matches the web portal) |
| `ClientVariationsList.tsx:135` | Client variations | row amount | `totalAmount` | server field |
| `client/ClientVariationDetailScreen.tsx:168-288` | Client variation | all lines and totals | `/client-view` document (server `buildVariationDocumentModel`); stored totals | server figure ✔ |
| `client/ClientInvoiceDetailScreen.tsx:70-153` | Client claim | balance, lines, totals, payments | `projectClientInvoice` fields | server fields ✔ |
| `src/lib/clientPortal.ts:288-291` → `ClientInvoicesList.tsx:51,67` | Client claims | "$X to pay" | Σ `balanceAmount ?? totalAmount` where `status!=='paid'` | HAND-ROLLED. The web (`ClientInvoices.tsx:106`) uses issued rows and Σ `balanceAmount ?? 0` |
| `ClientInvoicesList.tsx:88,100-102` | Client claims | row amount | paid → total, else balance ?? total | server fields |
| `src/lib/format.ts:30`, `src/lib/selections.ts:228,233`, `ProjectsScreen.tsx:208-215` | — | formatters | 4 formatters, all in cents; null renders as $0.00 in one and "—" in another; one `formatCents` is unused | own copies |
| — | Client mode | payment schedule / contract value | **not shown** (the web has "Coming up") | gap |

---

## Ranked list: disagreements and duplicate definitions

1. **D1: Pre-contract "original contract" ≠ `computeEstimateSummary().total` whenever an estimate has wastage or typed inc-GST lines.**
   - `EstimateItemForMetrics` (`shared/projectMetrics.ts:3-16`) has no `wastagePercent` or `unitCostIncTax`.
   - All four callers map items to only `{priceIncTax, taxAmount, unitCostExTax, quantity, markupPercent}`: `server/routes.ts:6558-6565` (contract-metrics endpoint), `routes.ts:29825-29832` (the invoice `lockedContractPrice` stamp), `server/services/projectCostService.ts:322-326` (Budget GP / revised contract) and `client/src/hooks/useProjectMetrics.ts:357-363`.
   - So for any un-frozen job:
     - contract value, revised contract and the invoice claim base are computed without wastage, and with typed-inc lines grossed up from ex (the 60.01 problem);
     - the estimate page and proposal show the true total.
   - Contracted jobs are safe because the frozen sum short-circuits the calculation.
   - This directly breaks "proposal totals never differ from the estimate" on the downstream screens, and it locks the wrong number into invoices.

2. **D2: Cashflow job value is a second definition of contract value.**
   - `shared/cashflow/jobValue.ts:16` uses frozen ?? **`projects.contractPrice` (stamped cache)** ?? forecast ?? `clientBudget`/`contractCost` ?? Σ invoices *including drafts*.
   - `computeContractMetricsCents` instead uses frozen ?? live `computeEstimateSummary(selectedEstimate)`.
   - The cashflow then adds approved variations (`cashflowService.ts:593`). For an un-contracted job whose estimate changed after the stamp, the two disagree.
   - `cashflowService.ts:595` remaining-to-claim = contract − **all issued invoices, cost-plus included**. It should use `summariseInvoices().contractInvoicedCents`, which excludes cost-plus. Cost-plus invoices therefore under-forecast the remaining contract claims.
   - Claim stages (`cashflow/claims.ts:61`, `cashflowService.ts:900`) value percentages against the same `jobBaseValue`.

3. **D3: Approved-variation status set differs between the Budget and contract value.**
   - `projectMetrics.isApprovedVariationStatus` = approved ∪ released. The cashflow, `useProjectMetrics:400`, `VariationDetail`, `routes.ts:26187,26510` and `allowanceUsage` all use it.
   - `projectCostService.ts:86` and `:190` filter `variations.status = 'approved'` literally. So the Budget's variation budget (cost side) leaves out `released` variations that the revised contract (sell side) includes, and the GP on the Forecast tab mismatches.
   - Client mode (web and phone) uses `=== 'approved'` and the server never sends `released` to clients, so the client's "approved" total can be lower than the builder's.

4. **D4: Labour cost has two definitions: Budget vs cashflow.**
   - **Budget** (`projectCost.allocateLabourCents:278`): approved timesheets; subbie = `poStatus` set (`isPoCostedTimesheet`). The header total is shared out pro rata across splits; with no split it falls back to the work item's cost code.
   - **Cashflow** (`cashflowService.ts:270-285` + `jobCosts.ts:294-300`):
     - also excludes `users.isSubcontractor = true` even when poStatus is null;
     - sums **split totals as stored**, not the apportioned header;
     - has **no work-item fallback**, so those hours land in `other:Uncategorized`. The code's remaining budget isn't reduced, and the uncategorised line clamps at max(0) → over-forecast.
   - Separately, the cashflow budget/billed come from the `budget_line_items` **snapshot** (`storedLineValues`, `projectCostService.ts:216-217`, recalculated on bill changes). Its stored `forecastAmount` = max(revised, bills+labour), which **excludes committed and the Complete tick**. `computeProjectCost.forecastFinalCents` (`projectCost.ts:237-239`) includes both. These are two "forecast final" definitions.

5. **D5: The proposal prints two different "Total" figures when showGst is off.**
   - Ex GST: Estimate section (`EstimateSection.tsx:821`) and Scope (`ScopeSection.tsx:92`).
   - Inc GST: Summary (`SummarySection.tsx:153`), Payment schedule (`PaymentScheduleSection.tsx:171`, with milestones computed from inc) and Cover (`coverData.ts:86-92`).

6. **D6: Fixed-price (PC/PS lump) lines have two GST bases.**
   - `computeEstimateSummary` (`pricing.ts:487-493`) and `estimateItemBuilderCostExTax` (`:378`) use ex = `priceIncTax − taxAmount` (stored tax).
   - `clientLineAmounts` (`proposalTotals.ts:235-240`), `allowanceLineAmounts` (`:206-208`), `resolveEstimateStoredPrice` (`pricing.ts:328-330`) and the estimate CSV use ex = inc/(1+r).
   - A row with a stale or 0 `taxAmount` is counted at inc as ex in the total (+10%), but shown at inc/1.1 in the rows. The integrity reporter would fire.
   - Edge case: a typed-inc line with `unitCostExTax=0` is priced as typed by the summary but as fixed-price by `clientLineAmounts`.

7. **D7: Variation line quantity default.**
   - `projectCost.variationLineCostCents` (`projectCost.ts:120`): blank qty → **1**.
   - `variationTotals.computeVariationLinePriceCents` (`variationTotals.ts:156`): blank qty → **0**.
   - A blank-qty variation line gets budget cost but $0 sell.

8. **D8: Cost-plus client invoice adds GST twice on bills.**
   - `ClientInvoiceDetail.tsx:1267-1269` treats `bill.total` (inc) as ex and adds 10%. The margin is also taken on the inc figure (`:1038`).
   - Selection lines read `o.totalCost`, which `selectionPricing.ts:79-81` says never to read.
   - `computeVariationTotals` (`variationTotals.ts:90-106`) splits bills correctly.

9. **D9: "Issued invoice" has two status sets.**
   - `invoiceMetrics.ISSUED_INVOICE_STATUSES` includes `approved`. `claimSchedule.ISSUED_STATUSES` (`claimSchedule.ts:30`) excludes it. This is deliberate (documented "supersede at SENT").
   - Consequence: an approved-but-unsent claim counts as "invoiced" in revenue, the cashflow and allowance locks, while the client still sees the frozen shared amount.
   - The phone's "to pay" uses `status !== 'paid'` (a third rule) and treats upcoming forecast rows as real $0 "Due" claims.

10. **D10: PC/PS allowance has three different values.**
    - The proposal Estimate row (with markup and margin).
    - The Allowances page / sub-line (builder cost, `allowanceLineAmounts`).
    - The invoice allowance claim, which uses the **pre-margin `priceIncTax` cache** (`ClientInvoiceDetail.tsx:1007`).

11. **D11: Invoice claim maths is hand-rolled in the page, not shared.**
    - Contract/variation/allowance claim cents, close-out true-up and /1.1 split are all in `ClientInvoiceDetail.tsx:908-1119`. `invoiceClaims.ts` only handles percentages.
    - The invoice PDF prints no contract sum or claimed-to-date figure.
    - Balance = total − paid is hand-rolled rather than `invoiceBalanceCents`.

12. **D12: Collected / paid has no single definition.**
    - `summariseInvoices.paidCents` = Σ totals of `paid`-status invoices only, so partial payments are missing from "collected".
    - Outstanding uses balances. Collected is not derivable as invoiced − outstanding unless legacy balances are null-safe.

13. **D13: Phone contract value uses the wrong fields.**
    - The list uses a fallback chain (`ProjectsScreen.tsx:208`). Detail uses `contractCost` only (`ProjectDetailScreen.tsx:569`).
    - Neither uses the frozen sum or approved variations, and the two disagree with each other.

14. **D14: Phone timesheets carry no rate.**
    - `TimesheetsScreen.tsx:1057` sends `hourlyRate: null`. The server fills the profile rate only for non-admins, so admin/owner/GM phone hours cost $0 in the Budget labour column.

15. **D15: Receipt capture** (`ReceiptCaptureScreen.tsx:194-205`): cost code and supplier are silently dropped, so the bill lands in Budget "Uncategorized" at its header subtotal (`projectCost.ts:212-220`). GST is forced to 10%.

16. **D16: Variation PDF rows vs total.**
    - Labour GST is rounded once on the aggregate (`variationDocumentModel.ts:234`); the helper rounds per sheet (`variationTotals.ts:117-121`).
    - The cent gap is hidden only by the margin plug row.
    - "Current contract" re-sums approved variations instead of using `approvedVariationsIncGstCents`.

17. **D17: Duplicated, but agreeing today.**
    - `gstOfInc` = round(inc/11) and `gstSplit` give identical results for integer cents.
    - GST-rate constants are copied in `variationTotals.ts:66`, `variationDocumentModel.ts:53` and `ClientInvoiceDetail.tsx:144`.
    - `poLineCents` is copied in the PO PDF.
    - `optionClientPriceCents` is copied on the phone.
    - "GST (10%)" labels are hard-coded in 5 documents.
    - `allocateLabourCents` doesn't use `timesheetTotalExGstCents`.
    - Each PDF has its own formatter.
    - The stale doc comment at `projectCost.ts:347` says used% includes committed; the code (`:374`) uses spent only.

18. **D18: Which estimate is "the" estimate.**
    - The Budget original uses `estimates.status='contract'` (`projectCostService.ts:77`).
    - Contract metrics use `project.selectedEstimateId`.
    - Proposal totals use the section's `estimateId` on the client and `proposal.estimateId` on the server (`storage.ts:21029` vs `proposalContext.ts:27-29`).
    - The Allowances page uses `proposal.estimateId`.
    - Whenever these point at different estimates (revisions), every figure diverges.
