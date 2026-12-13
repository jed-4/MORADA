export type KPIKey =
  | "leads"
  | "in_construction"
  | "pre_construction"
  | "revenue_buildpro"
  | "revenue_xero"
  | "outstanding_buildpro"
  | "outstanding_xero"
  | "variations_approved"
  | "cash_xero"
  | "pipeline_value";

export type KPIPeriod = "month" | "quarter" | "year";

export type KPIFormat = "number" | "currency" | "percent";

export type KPIAccent = "teal" | "purple" | "green" | "amber" | "coral";

export interface KPIDefinition {
  key: KPIKey;
  label: string;
  labelDetail?: string;
  /**
   * A quiet tag beside the label in the KPI list, always shown, for figures
   * that another widget shows from a different source (Revenue here is
   * Morada's invoices; the Financial Summary's is Xero's P&L).
   */
  sourceTag?: string;
  description: string;
  /**
   * Where the figure comes from and how it's worked out, in plain words.
   * Shown in the (i) tooltip in Edit KPIs. Keep in step with the
   * /api/kpis/* endpoint in server/routes.ts.
   */
  source: string;
  format: KPIFormat;
  accent: KPIAccent;
  financialGated: boolean;
  periodFilter: boolean;
  endpoint: string;
  requiresXero?: boolean;
  hasConfig?: boolean;
  /**
   * A count of jobs at a stage. Can also show their total value on the same
   * row (Edit KPIs -> "Count + $"), worked out the same way as Pipeline Value.
   */
  jobStage?: boolean;
  showTrend?: boolean;
}

export const ACCENT_VAR: Record<KPIAccent, string> = {
  teal: "--bp-teal",
  purple: "--bp-purple",
  green: "--bp-green",
  amber: "--bp-amber",
  coral: "--bp-coral",
};

export const KPI_DEFINITIONS: Record<KPIKey, KPIDefinition> = {
  leads: {
    key: "leads",
    label: "Leads",
    description: "Jobs in the lead phase",
    source:
      "Counts projects whose phase is Lead. Archived projects are left out. With Count + $: A job's value: once Marked as Contract, the revised contract sum (contract plus approved variations); before that, its linked estimate total (the same as its proposal); with no estimate linked, its latest sent proposal; before any of those, the client's budget.",
    format: "number",
    accent: "amber",
    financialGated: false,
    periodFilter: false,
    endpoint: "/api/kpis/jobs/lead",
    jobStage: true,
  },
  in_construction: {
    key: "in_construction",
    label: "In Construction",
    description: "Active projects currently in the construction phase",
    source:
      "Counts projects whose phase is Construction. Archived projects are left out. With Count + $: A job's value: once Marked as Contract, the revised contract sum (contract plus approved variations); before that, its linked estimate total (the same as its proposal); with no estimate linked, its latest sent proposal; before any of those, the client's budget.",
    format: "number",
    accent: "teal",
    financialGated: false,
    periodFilter: false,
    endpoint: "/api/kpis/jobs/construction",
    jobStage: true,
  },
  pre_construction: {
    key: "pre_construction",
    label: "Pre-Construction",
    description: "Projects in the pre-construction phase",
    source:
      "Counts projects whose phase is Pre-Construction. Archived projects are left out. With Count + $: A job's value: once Marked as Contract, the revised contract sum (contract plus approved variations); before that, its linked estimate total (the same as its proposal); with no estimate linked, its latest sent proposal; before any of those, the client's budget.",
    format: "number",
    accent: "purple",
    financialGated: false,
    periodFilter: false,
    endpoint: "/api/kpis/jobs/pre_construction",
    jobStage: true,
  },
  revenue_buildpro: {
    key: "revenue_buildpro",
    label: "Revenue",
    labelDetail: "Morada",
    sourceTag: "Morada invoiced",
    description: "Invoices issued to clients in the period (by invoice date)",
    source:
      "Adds up client invoices issued in Morada (approved, sent, part-paid, overdue or paid), by invoice date. Drafts and cancelled invoices are left out. Ex GST is each invoice's total less its GST.",
    format: "currency",
    accent: "green",
    financialGated: true,
    periodFilter: true,
    endpoint: "/api/kpis/revenue-buildpro",
  },
  revenue_xero: {
    key: "revenue_xero",
    label: "Revenue",
    labelDetail: "Xero",
    sourceTag: "Xero P&L",
    description: "Total revenue from Xero P&L for the selected period",
    source:
      "Xero's Profit & Loss report for the period: the total of every line on a Revenue, Sales or Other Income account. Xero reports it ex GST; the inc GST figure is that × 1.1. Refreshed at most every 15 minutes.",
    format: "currency",
    accent: "green",
    financialGated: true,
    periodFilter: true,
    endpoint: "/api/kpis/revenue-xero",
    requiresXero: true,
  },
  outstanding_buildpro: {
    key: "outstanding_buildpro",
    label: "Outstanding",
    labelDetail: "Morada",
    description: "Unpaid balance on every issued invoice in Morada",
    source:
      "The unpaid balance on every issued invoice in Morada, part-paid invoices included. Drafts and cancelled invoices are left out.",
    format: "currency",
    accent: "amber",
    financialGated: true,
    periodFilter: false,
    endpoint: "/api/kpis/outstanding-buildpro",
  },
  outstanding_xero: {
    key: "outstanding_xero",
    label: "Outstanding",
    labelDetail: "Xero",
    description: "Accounts receivable balance from Xero",
    source:
      "The total Amount Due on all approved customer invoices in Xero. Xero gives it inc GST; ex GST is that ÷ 1.1. Refreshed at most every 15 minutes.",
    format: "currency",
    accent: "amber",
    financialGated: true,
    periodFilter: false,
    endpoint: "/api/kpis/outstanding-xero",
    requiresXero: true,
  },
  variations_approved: {
    key: "variations_approved",
    label: "Variations Approved",
    description: "Total value of variations approved in the selected period",
    source:
      "Adds up variations with status Approved, by the date they were approved. Ex GST is the variation's sell subtotal; inc GST is its total.",
    format: "currency",
    accent: "green",
    financialGated: true,
    periodFilter: true,
    endpoint: "/api/kpis/variations-approved",
  },
  // "Budget Variance" was retired (12-04): it compared PAID bills, without
  // labour, to whole-job budgets spread over 365 days, so the figure meant
  // nothing and disagreed with the Budget page. Saved tiles drop out because
  // the widget keeps only keys defined here.
  cash_xero: {
    key: "cash_xero",
    label: "Operating Cash",
    labelDetail: "Xero",
    description: "Combined Xero balance of your operating accounts (Cashflow settings)",
    source:
      "The Xero balance of the operating bank accounts chosen in Business → Cashflow settings (every account if none are chosen), after any cash adjustments — the same figure as the Financial Summary's Operating cash. Read from Xero at 4am and 12pm, and when Refresh is pressed on the Financial Summary.",
    format: "currency",
    accent: "teal",
    financialGated: true,
    periodFilter: false,
    endpoint: "/api/kpis/cash-xero",
    requiresXero: true,
    hasConfig: true,
  },
  pipeline_value: {
    key: "pipeline_value",
    label: "Pipeline Value",
    description: "Combined value of jobs not yet in construction: leads, pre-construction, or both",
    source:
      "Adds up the jobs in the stages you pick (Leads, Pre-con or both); archived jobs are left out. A job's value: once Marked as Contract, the revised contract sum (contract plus approved variations); before that, its linked estimate total (the same as its proposal); with no estimate linked, its latest sent proposal; before any of those, the client's budget.",
    format: "currency",
    accent: "purple",
    financialGated: true,
    periodFilter: false,
    endpoint: "/api/kpis/pipeline-value",
  },
};

export const KPI_KEY_ORDER: KPIKey[] = [
  "leads",
  "in_construction",
  "pre_construction",
  "pipeline_value",
  "revenue_buildpro",
  "revenue_xero",
  "outstanding_buildpro",
  "outstanding_xero",
  "variations_approved",
  "cash_xero",
];

// Overdue Tasks and Variations Pending were retired 12-07 (Jed: overdue
// tasks too broad; pending variations are a project matter, not a business
// KPI). Avg Project Margin retired the same day until forecast budgeting
// and a WIP view exist: invoices vs costs dated in a period swung wildly.
// Saved widgets drop them because only keys defined here are kept.
//
// Outstanding and Cash Position left the defaults 12-08: the Financial
// Summary widget owns cash and what's owed, so a new dashboard never shows
// two different cash numbers. Both stay selectable in Edit KPIs.
export const DEFAULT_SELECTED_KPIS: KPIKey[] = [
  "in_construction",
  "pre_construction",
  "pipeline_value",
  "revenue_buildpro",
  "variations_approved",
];

export function formatKPIValue(value: number | null | undefined, format: KPIFormat): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (format === "currency") {
    const v = value;
    const abs = Math.abs(v);
    // $1.34M under ten million; $12.5M above.
    if (abs >= 1_000_000) return `${v < 0 ? "-" : ""}$${(abs / 1_000_000).toFixed(abs < 10_000_000 ? 2 : 1)}M`;
    if (abs >= 1_000) return `${v < 0 ? "-" : ""}$${(abs / 1_000).toFixed(0)}K`;
    return `${v < 0 ? "-" : ""}$${abs.toFixed(0)}`;
  }
  if (format === "percent") {
    const sign = value > 0 ? "+" : "";
    return `${sign}${value.toFixed(1)}%`;
  }
  return value.toLocaleString();
}
