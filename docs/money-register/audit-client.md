# Money register audit — client-side money figures (client/src)

Worktree: morada-money-register @ 73b0bd06. Read-only audit, 2026-12-03.
Legend: REUSE = shared helper or server figure; HAND = hand-rolled on the client; SUM-OF-SERVER = client only adds up figures the server already computed (no rules applied).

## Table

| file:line | screen / widget | figure | definition | reuse? |
|---|---|---|---|---|
| hooks/useProjectMetrics.ts:400-428 | CASH dashboard (Metrics, Invoices/Variations Summary, Alerts widgets) | Contract / approved vars / revised contract | computeContractMetrics(selected-estimate items, variations, markup, taxRate, frozen); approved = approved\|released; ex + inc GST | REUSE |
| hooks/useProjectMetrics.ts:435-439 | Metrics widget "Total Project Costs", Alerts "over budget", Cost to Complete, Completion %, Gross Profit | contractCosts (estimate builder cost) | Σ unitCostExTax × (quantity \|\| 1), dollars ex GST; NO wastage; qty 0 counts as 1 | HAND — disagrees with computeProjectCost / estimateItemBuilderCostExTax (wastage in) = Budget "Original budget" |
| hooks/useProjectMetrics.ts:442-446 | Variations Summary (counts) | approved / pending / rejected buckets | approved\|released inline; pending via isPendingVariationStatus | approved = inline copy of helper (matches) |
| hooks/useProjectMetrics.ts:456-463 | Variations Summary "Pending" $ | pendingVariationValue | Σ totalAmount ?? totalIncTax (inc GST cents)/100, pending\|action | HAND (status via helper) |
| hooks/useProjectMetrics.ts:466-468 | Variations Summary "All" $ | totalVariationValue | Σ inc GST of every non-rejected variation INCLUDING draft | HAND |
| hooks/useProjectMetrics.ts:473-482 | Variations Summary "Invoiced" $ | invoicedVariationValue | Σ variation inc GST × claimPercent over every invoice_variations row (server returns all rows; draft/cancelled invoices not filtered) | HAND — counts claims on draft/cancelled invoices; not summariseInvoices' "issued" rule |
| hooks/useProjectMetrics.ts:490-496 | (feeds Total Project Costs) | changeOrderCosts | Σ variation_items unitCostExTax × (quantity \|\| 1) for approved\|released | HAND — qty 0 → 1 (shared variationLineCostCents: null→1, 0→0); server budget is computeProjectCost |
| hooks/useProjectMetrics.ts:499 | Metrics "Total Project Costs" | totalProjectCosts | contractCosts + changeOrderCosts, ex GST dollars | HAND — not Budget page revisedBudgetCents |
| hooks/useProjectMetrics.ts:503-519 | Bills Summary widget | paid / pending / approved / overdue bills $ | Σ bills.total (INC GST cents)/100 by status; credits NOT negated; "Paid" = total not paidAmount | HAND — Bills page negates credits (Bills.tsx:1001) |
| hooks/useProjectMetrics.ts:530-540 | Metrics "Actual Costs" (#1) | actualCosts | Server /actual-costs actualCostExGstCents (= computeProjectCost billsCents + labourCents). FALLBACK when no full budget access: Σ bills.subtotal header (ex GST, all statuses, credits −) + approved timesheets | REUSE server; fallback HAND (header subtotal, not bill lines) |
| hooks/useProjectMetrics.ts:543 | Metrics "Cost to Complete" | costToComplete | max(0, client totalProjectCosts − server actualCosts) | HAND — mixes client budget with server spend |
| hooks/useProjectMetrics.ts:548-549 | Metrics "Gross Profit / Margin" | grossProfit | revisedContractExGst − client totalProjectCosts | HAND — Budget page "Planned margin" = revised − revisedBudgetCents (Budget.tsx:1325) |
| hooks/useProjectMetrics.ts:568-579 | Invoices Summary widget | invoiced / paid / partial / draft / outstanding | summariseInvoices | REUSE |
| hooks/useProjectMetrics.ts:582-586,580 | Invoices Summary overdue | overdueAmount | Σ invoiceBalanceCents of non-draft, non-paid past due | REUSE helper |
| hooks/useProjectMetrics.ts:596-602 | Invoices Summary | invoiced %, paid %, remaining balance, remaining to invoice | ÷ revisedContractPrice INC GST; remainingToInvoice = revised − invoicedCents (includes cost-plus) | HAND — ClientInvoices "To Invoice" uses contractInvoicedCents (excl. cost-plus) + 5c tolerance |
| hooks/useProjectMetrics.ts:605-611 | Metrics Completion %, Earned Revenue, WIP | | actualCosts/totalProjectCosts; earned = % × revised INC GST; wip = earned − invoiced inc | HAND |
| hooks/useProjectMetrics.ts:616-624 | Metrics "Actual Gross Profit/Margin" | | issued invoices ex GST (total − gstAmount, else exGstFromInc) − actualCosts | HAND (uses isIssuedInvoice) |
| hooks/useProjectMetrics.ts:627 | Metrics WIP AA | wipAA | actualCosts − totalProjectCosts × invoiced% | HAND |
| hooks/useProjectMetrics.ts:633-634 | Metrics $/m² | price/cost per area | revised INC GST ÷ area; client totalProjectCosts ÷ area | HAND |
| widgets/AlertsWidget.tsx:158-167 | CASH Alerts | "Over budget by $X" | server actualCosts ÷ client totalProjectCosts | HAND — can fire while Budget page says under (wastage, qty-0) |
| widgets/AlertsWidget.tsx:174-181 | CASH Alerts | Under/overbilled | wip vs 10% of revised inc | HAND |
| widgets/ProjectBudgetVsActualWidget.tsx:297-308 | Budget vs Actual widget | budget / spent (#2) / remaining | /cost-summary totals: revisedBudgetCents, spentCents, labour, bills | REUSE (computeProjectCost) |
| widgets/ProjectCashFlowWidget.tsx:234-235 | Project Cash Flow widget | "Costs paid" / "Cumulative costs" (#3) | server period moneyOut + labourOut (bills.paidAmount INC GST, bucketed by billDate, + labour) | SUM-OF-SERVER — a third "costs" figure, inc GST and paid-only |
| widgets/ProjectCashFlowWidget.tsx:240-246 | Project Cash Flow | outstanding | Σ max(0, totalAmount − paidAmount) of server unpaidInvoices | HAND — not invoiceBalanceCents (ignores balanceAmount) |
| pages/Budget.tsx:591, 1320-1344 | Budget page header + table | original/variations/revised contract; planned & forecast margin; GP to date; spent % | contract-metrics (server) ex GST − computeProjectCost totals | REUSE |
| pages/Budget.tsx:538-543 | Budget Hours tab | hours | Σ parseFloat hours | n/a (hours) |
| pages/ClientInvoices.tsx:71-72 | /client-invoices "Due" column | local ISSUED set | approved\|sent\|partial\|overdue (no paid) | HAND copy of shared ISSUED_INVOICE_STATUSES |
| pages/ClientInvoices.tsx:253-258 | /client-invoices header | invoiced, draft, outstanding | summariseInvoices | REUSE |
| pages/ClientInvoices.tsx:256 | /client-invoices header "Paid" | paidTotal | Σ paidAmount of filtered rows incl. CANCELLED | HAND — summary.paidCents excludes cancelled & uses status |
| pages/ClientInvoices.tsx:263-266 | /client-invoices header | Contract | contract-metrics originalIncGstCents ?? project.contractPrice cache | REUSE (fallback = cache) |
| pages/ClientInvoices.tsx:268-270 | /client-invoices header | Approved variations | Σ totalAmount inc for approved\|released | HAND copy (contract-metrics has approvedVariationsIncGstCents) |
| pages/ClientInvoices.tsx:276-284 | /client-invoices header | Allowances total / finalised / pending / "variation" | Σ allowances endpoint item.priceIncTax (CENTS inc GST, pre-margin); "variation" = finalised − pending | HAND — variance definition differs from Allowances page (actual − settled estimate) and CLAUDE.md (actualCost − priceIncTax) |
| pages/ClientInvoices.tsx:286-300 | /client-invoices header | Project total / To Invoice / % | contract + approved vars − contractInvoicedCents, 5c tolerance | HAND (on helper inputs) |
| pages/ClientInvoiceDetail.tsx:880-886 | Invoice editor | contract base | lockedContractPrice once issued, else contract-metrics original inc | REUSE |
| pages/ClientInvoiceDetail.tsx:911-976 | Invoice editor | contract claim rows | % × base, closing-claim true-up | HAND (claim maths) |
| pages/ClientInvoiceDetail.tsx:984-999 | Invoice editor | variation claims | variation.totalAmount inc × % (true-up) | HAND |
| pages/ClientInvoiceDetail.tsx:1003-1021 | Invoice editor | allowance claims | Math.round(estimate_items.priceIncTax × 100) × % | HAND — trusts the priceIncTax CACHE (dollars, pre-margin, inc GST); allowance claimed WITHOUT builder margin though contract total includes margin on PC/PS |
| pages/ClientInvoiceDetail.tsx:1024, 1266-1280 | Invoice editor (cost-plus) | bills line | amountExCents = bill.total (INC GST) then GST added again | HAND — BUG: GST on GST, 10% over-bill |
| pages/ClientInvoiceDetail.tsx:1027 | Invoice editor (cost-plus) | labour | Σ round(Number(t.total) × 100) ex GST | HAND (should be timesheetTotalExGstCents) |
| pages/ClientInvoiceDetail.tsx:1036-1040 | Invoice editor (cost-plus) | markup | (bills INC GST + selections) × % | HAND — markup on an inc-GST base |
| pages/ClientInvoiceDetail.tsx:1043-1053 | Invoice editor | subtotal | progress: (contract+vars+allowances inc)/100/(1+GST_RATE) + custom; cost-plus: labour+bills(inc!)+selections | HAND — hand-rolled /1.1; cost-plus mixes inc bills into ex subtotal |
| pages/ClientInvoiceDetail.tsx:1338-1352 | Invoice editor footer | subtotal/GST/total | Σ breakdown lines | HAND (single breakdown; inherits the above) |
| pages/ClientInvoiceDetail.tsx:1721 | Record payment guard | outstanding | totalAmount − paidAmount | HAND (not invoiceBalanceCents) |
| pages/client/ClientInvoices.tsx:106 | Client portal invoices | Outstanding | Σ balanceAmount ?? 0 over non-forecast rows | HAND — no total−paid fallback |
| pages/client/ClientInvoices.tsx:110 | Client portal | Coming up | Σ forecast amountIncCents | SUM-OF-SERVER |
| pages/client/ClientVariations.tsx:66-68 | Client portal variations | Approved total | Σ totalAmount where status === "approved" | HAND — excludes "released" (helper includes it) |
| pages/Variations.tsx:363-369 | Variations list tabs/strip/Kanban | $ per status, "all" | Σ totalAmount inc; all = non-rejected incl. draft | HAND (no "released" tab; released only in "all") |
| pages/Variations.tsx:374-389 | Variations list | Paid / Balance due | paid = Σ paidAmount all; due = Σ balanceAmount where status === "approved" | HAND — "released" excluded from Balance due |
| pages/Variations.tsx:687 | Kanban column header | column total | Σ totalAmount | HAND (trivial) |
| pages/VariationDetail.tsx:475-498 | Variation doc header | contract as it stands / revised | contract-metrics original inc (fallback project.contractPrice) + Σ other approved\|released totalAmount + this | REUSE helper for status; sum HAND |
| pages/VariationDetail.tsx:1133-1188 | Variation editor totals | subtotal/markup/GST/total | computeVariationTotals | REUSE |
| pages/VariationDetail.tsx:902,907,1102,2552 | Variation editor cells/footer | inc-GST unit & amount | × 1.1 / ÷ 1.1 inline | HAND — bypasses shared/money incGstFromEx/exGstFromInc (display only) |
| components/variations/variationDocumentModel.ts:216-269 | Variation PDF | line groups, markup inc as remainder | variation.totalAmount minus itemised inc rows | REUSE stored total; rows HAND |
| pages/Allowances.tsx:500-520 | Allowances page header | total estimate / actual / settled estimate / over | Σ server-recomputed priceIncTax (cents inc) & actualCost | SUM-OF-SERVER |
| pages/Allowances.tsx:831-838 | Allowances group header | group est / actual / variance | actual − settled estimate | HAND variance (differs from ClientInvoices "finalised − pending") |
| pages/AllowanceDetail.tsx:1313-1322 | Allowance detail | estimate / actual / variance / % used | server item.priceIncTax (cents), actualCost, variance; ex via exGstFromInc | REUSE |
| pages/AllowanceDetail.tsx:1333-1347 | Allowance detail bar | pending (unsaved) additions | Σ bill lines + timesheets + custom lines, ex & inc via shared/money | HAND (inputs only) |
| pages/ProjectCostings.tsx:67-76 | /projects/:id/costings | cost-code totals ex/inc, grand total | Σ estimate_items.priceIncTax − taxAmount (CACHE, dollars) | HAND — trusts cache; pre-margin, includes line markup → neither builder cost (Budget) nor contract (computeEstimateSummary) |
| pages/Bills.tsx:113-117, 997-1025 | Bills list footer/tabs | status totals, displayed, selected, Due | Σ bills.total INC GST, credits negated; Due = total − paidAmount for awaiting_payment | HAND (consistent internally) — inc GST vs Budget ex GST |
| pages/BillDetail.tsx:1394-1411, 621 | Bill editor | subtotal/GST/total; paid | computeBillTotalsCents; Σ payments | REUSE |
| pages/PurchaseOrders.tsx:333-339, 1166 | PO list footer | total / sent / paid / selected | Σ po.total incl. draft & cancelled | HAND — not "committed" (poUnbilled / computeProjectCost committedCents) |
| pages/PurchaseOrderDetail.tsx:1596 | PO detail | totals | computePOTotalsCents | REUSE |
| pages/PurchaseOrderDetail.tsx:2355 | PO detail linked bills | paid of total | Σ bill paidAmount / total inc | HAND |
| pages/BusinessMetrics.tsx:274-276, 290 | Business Metrics → Overview | "Contract Value (Active)" | Σ p.lockedContractPrice of construction projects | HAND — `projects` has NO lockedContractPrice column (it is on client_invoices) → always "—"; if ever populated, cents fed to a dollar fmt (100×) |
| pages/BusinessMetrics.tsx:371-388 | Business Metrics → Compliance | HWI "committed" | same dead field vs hwiExposureLimit (dollars) | HAND — dead / unit mismatch |
| pages/BusinessMetrics.tsx:467-513, 531 | Business Metrics → Financial | locked value vs revenue target | same dead field | HAND — dead |
| pages/BusinessOverheads.tsx:2546-2557 | Overheads → OH predictor | remaining contracted, pipeline, recovery | Σ server remainingCents (frozen contract EX GST × (1 − percentComplete); no variations) + Σ estimatedValue × prob | SUM-OF-SERVER; server definition ≠ remaining-to-invoice |
| pages/BusinessOverheads.tsx:529-530, 1499, 2351-2359 | Overheads | overhead budget/actuals | Σ monthly/annual cents | HAND (own domain, not project money) |
| components/business-widgets/BusinessCashFlowWidget.tsx:166-198 | Business dashboard "Cash Flow" | money in / out / net (6 mo) | in = Σ invoice paidAmount by paidAt (fallback invoiceDate), cancelled not excluded; out = Σ bill paidAmount by billDate (not pay date), credits not negated; inc GST | HAND — not shared/cashflow, not server cash-flow |
| components/business-widgets/BusinessKPIsWidget.tsx:477 | KPIs cash tile | unreconciled | Σ |xero − statement| | HAND (bank, minor) |
| components/business-widgets/BusinessFinancials/PnL/Profitability/Revenue/VariationsPending | Business dashboard | margin, P&L, revenue, pending vars | server endpoints | REUSE server |
| components/ProjectBoard.tsx:643-668 | Business Projects board | revised contract per card | frozen inc ?? project.contractPrice CACHE + Σ approved\|released totalAmount | HAND (helper for status; cache not contract-metrics for uncontracted jobs) |
| components/ProjectBoard.tsx:410-421; ProjectCardCompact.tsx:125-130 | Board column total / card | value | revised ‖ frozen ‖ contractPrice ‖ clientBudget ‖ budget | HAND — mixes a client budget into a contract-value total |
| pages/HBCFTracker.tsx:396-399, 811 | HBCF tracker | contract value / weekly exposure | revised inc (contract-metrics) else frozen/contractCost/contractPrice | REUSE w/ fallbacks |
| pages/EstimateDetail.tsx:2156, 3678, 7149 | Estimate grid | summary / sheet totals / assembly rollup | computeEstimateSummary, sheetTotals, pricing | REUSE |
| pages/EstimateTemplateDetail.tsx:221-227 | Template editor | client total, builder total | calcLineAmount; unitPrice/100 × qty × wastage | HAND (templates CENTS) |
| components/proposals/pdf/sections/EstimateSection.tsx:368-377 | Proposal PDF | group & grand totals | clientLineAmounts + computeEstimateSummary | REUSE |
| components/proposals/pdf/sections/AllowancesSection.tsx:143-185 | Proposal PDF | allowances total | allowanceLineAmounts (shared/proposalTotals); typed rows Σ amountCents | REUSE / HAND for typed rows |
| components/proposals/pdf/sections/PaymentScheduleSection.tsx:109-138 | Proposal PDF | milestones | proposal totals × %, last absorbs rounding | REUSE totals |
| pages/ProposalPortal.tsx:119 | Proposal portal (legacy sections) | section subtotal | Σ proposal item totalPrice where showInProposal !== false | HAND — hidden rows drop out of the subtotal (violates "eye hides rows only") |
| components/proposals/ProposalBuilder.tsx:3021-3022 | Payment milestones editor | % and $ totals | Σ | HAND (trivial) |
| pages/Selections.tsx:574-583 | Selections list | Approved spend | Σ actual cents of derived-approved selections | HAND |
| pages/Timesheets.tsx:3054 | Allocate to allowance | $ | timesheetTotalExGstCents | REUSE |
| components/TimesheetDialog.tsx:651 | Timesheet splits | split $ | Σ parseFloat(split.total) | HAND (dollar strings) |
| components/cashflow/* (ForecastTab:537,671; ProjectsTab:171; ProjectDrawer:315-327; ExpensesTab:318,347; PnlImport:64) | Business → Cashflow | period/event totals, weighted remaining | Σ server forecast events (shared/cashflow engine server-side) | SUM-OF-SERVER |

## The "Actual Costs" figures on the project CASH / money dashboard

1. **Metrics widget "Actual Costs"** (useProjectMetrics.ts:530-540, shown via MetricsWidget default config line 36 "compare to Total Project Costs"):
   - Full budget access: GET /api/projects/:id/actual-costs → `loadProjectCost()` → computeProjectCost totals.billsCents + labourCents. Every bill status, bill LINE items GST-stripped (bills with no lines at ex-GST subtotal), credits negative, approved timesheets ex GST. Same number as Budget page "Spent".
   - Otherwise (403, Summary-only, or request failed): client fallback = Σ bills.subtotal header (ex GST, all statuses, credit negative) + Σ approved timesheet totals. Header subtotal, not lines — drifts from #1 whenever lines ≠ header.
   - Its comparison figure "Total Project Costs" is CLIENT-computed (no wastage, qty 0→1) — so "Actual vs budget" here ≠ Budget page "Spent vs Revised budget" even when Actual agrees.
2. **Budget vs Actual widget "Spent"** (ProjectBudgetVsActualWidget.tsx:297-308): /api/projects/:id/cost-summary totals.spentCents — the same computeProjectCost. Agrees with #1 for full-access users.
3. **Project Cash Flow widget "Costs paid / Cumulative costs"** (ProjectCashFlowWidget.tsx:234-235): server cash-flow moneyOut + labourOut = bills.paidAmount INC GST bucketed by billDate, plus labour. Paid-only and inc GST — will always read differently from #1/#2.

So: with full access, the two labelled cost figures (#1, #2) now share one server calculation; what differs is the BUDGET they are compared against (client totalProjectCosts vs revisedBudgetCents) and, for restricted users, the header-subtotal fallback. The visible "second costs number" is the Cash Flow widget's paid inc-GST cost line.

## Disagreements (ranked)

1. **Cost-plus invoice bills taxed twice** — ClientInvoiceDetail.tsx:1266-1280 (and 1024/1038/1053): `bill.total` (INC GST) used as amountExCents, then GST added; markup also on the inc base. Cost-plus invoices over-bill by ~10% of bills (+ markup on GST). Real money to clients/Xero.
2. **Allowance claims use the priceIncTax cache, pre-margin** — ClientInvoiceDetail.tsx:1007: claims allowances at the cached pre-margin line amount (dollars ×100), while the contract total (computeEstimateSummary) applies builder margin to PC/PS lines. Claimed allowances ≠ their share of contract; stale caches flow straight to the invoice.
3. **"Total Project Costs" ≠ Budget "Revised budget"** — useProjectMetrics.ts:435-499: no wastage, qty 0 → 1, own variation line maths. Feeds Gross Profit/Margin, Cost to Complete, Completion %, Earned Revenue, WIP, WIP AA, Cost/m², AlertsWidget "Over budget". Should come from /cost-summary (revisedBudgetCents).
4. **Business Metrics contract value is a dead field** — BusinessMetrics.tsx:274, 371, 467, 531 sum `project.lockedContractPrice`, which does not exist on projects (only client_invoices). Always "—"/$0; HWI exposure and revenue-target progress therefore always read 0. If wired naively, it would also be cents shown as dollars.
5. **ProjectCostings sums the priceIncTax cache** — ProjectCostings.tsx:67-76: neither builder cost nor client price; stale for legacy margin-baked rows.
6. **"released" variations dropped** — ClientVariations.tsx:67 (portal Approved total), Variations.tsx:374 (Balance due approved-only), Variations tabs have no released bucket. Helper says approved|released.
7. **Business Cash Flow widget** — BusinessCashFlowWidget.tsx:166-198: hand-rolled; bills by billDate not payment date, credit bills added as outflow, cancelled invoices not excluded; disagrees with server project cash-flow and Business → Cashflow forecast.
8. **Three allowance-variance definitions** — ClientInvoices.tsx:283 (finalised − pending), Allowances.tsx:838 (actual − settled estimate), AllowanceDetail (server variance = actual − estimate).
9. **Bills Summary widget ignores credit notes** — useProjectMetrics.ts:510-515 vs Bills page negation (Bills.tsx:1001). Also "Paid" = bill total not paidAmount.
10. **Invoiced variation value counts every claim row** — useProjectMetrics.ts:473-482 includes claims on draft/cancelled invoices (server by-project endpoint returns all rows).
11. **Remaining to Invoice differs** — widget (useProjectMetrics.ts:598) subtracts ALL issued invoices incl. cost-plus, no tolerance; /client-invoices (ClientInvoices.tsx:286-300) subtracts contractInvoicedCents with 5c tolerance.
12. **/client-invoices "Paid" includes cancelled invoices' paidAmount** — ClientInvoices.tsx:256 vs summary.paidCents.
13. **Outstanding fallbacks** — ProjectCashFlowWidget.tsx:243 and ClientInvoiceDetail.tsx:1721 use total − paid (ignore balanceAmount); portal ClientInvoices.tsx:106 uses balanceAmount ?? 0 (no fallback). Helper = invoiceBalanceCents.
14. **Restricted-user Actual Costs fallback** — useProjectMetrics.ts:533-540 uses bill header subtotal, not line items.
15. **Project value fallbacks** — ProjectBoard/ProjectCardCompact use project.contractPrice cache (not contract-metrics) for uncontracted jobs and fall through to clientBudget/budget, mixing budgets into a contract total; OH predictor "remaining contracted" (server) ignores variations and uses percentComplete.
16. **PO list totals include draft/cancelled** — PurchaseOrders.tsx:335; not "committed".
17. **Legacy proposal portal subtotal drops hidden rows** — ProposalPortal.tsx:119.
18. **Hand-rolled GST** — ClientInvoiceDetail.tsx:1047-1049, 3655, 3735 (/(1+GST_RATE)); VariationDetail.tsx:902, 907, 1102, 2552 (×1.1 / ÷1.1) — should use shared/money.
19. **Local ISSUED set copy** — ClientInvoices.tsx:71 duplicates shared ISSUED_INVOICE_STATUSES (minus paid).
