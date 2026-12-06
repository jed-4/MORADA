export type KPIKey =
  | "in_construction"
  | "pre_construction"
  | "revenue_buildpro"
  | "revenue_xero"
  | "outstanding_buildpro"
  | "outstanding_xero"
  | "variations_pending"
  | "variations_approved"
  | "overdue_tasks"
  | "cash_xero"
  | "avg_margin"
  | "pipeline_value";

export type KPIPeriod = "month" | "quarter" | "year";

export type KPIFormat = "number" | "currency" | "percent";

export type KPIAccent = "teal" | "purple" | "green" | "amber" | "coral";

export interface KPIDefinition {
  key: KPIKey;
  label: string;
  labelDetail?: string;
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
  in_construction: {
    key: "in_construction",
    label: "In Construction",
    description: "Active projects currently in the construction phase",
    source:
      "Counts projects whose phase is Construction. Archived projects are left out.",
    format: "number",
    accent: "teal",
    financialGated: false,
    periodFilter: false,
    endpoint: "/api/kpis/in-construction",
  },
  pre_construction: {
    key: "pre_construction",
    label: "Pre-Construction",
    description: "Projects in the pre-construction phase",
    source:
      "Counts projects whose phase is Pre-Construction. Archived projects are left out.",
    format: "number",
    accent: "purple",
    financialGated: false,
    periodFilter: false,
    endpoint: "/api/kpis/pre-construction",
  },
  revenue_buildpro: {
    key: "revenue_buildpro",
    label: "Revenue",
    labelDetail: "Morada",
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
  variations_pending: {
    key: "variations_pending",
    label: "Variations Pending",
    description: "Variations sent but not yet approved",
    source:
      "Counts variations with status Pending or Action, across all projects.",
    format: "number",
    accent: "amber",
    financialGated: false,
    periodFilter: false,
    endpoint: "/api/kpis/variations-pending",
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
  overdue_tasks: {
    key: "overdue_tasks",
    label: "Overdue Tasks",
    // Open tasks past their due date right now. Was "became overdue within
    // the period", which on "This month" hid everything due before the 1st.
    description: "Open tasks past their due date, as of today",
    source:
      "Counts open tasks you can see that are past their due date right now. Done and archived tasks are left out. The change compares with how many were overdue at the end of the previous period.",
    format: "number",
    accent: "coral",
    financialGated: false,
    periodFilter: false,
    endpoint: "/api/kpis/overdue-tasks",
  },
  // "Budget Variance" was retired (12-04): it compared PAID bills, without
  // labour, to whole-job budgets spread over 365 days, so the figure meant
  // nothing and disagreed with the Budget page. Saved tiles drop out because
  // the widget keeps only keys defined here.
  cash_xero: {
    key: "cash_xero",
    label: "Cash Position",
    labelDetail: "Xero",
    description: "Combined balance of selected Xero bank accounts",
    source:
      "Bank account balances from Xero as at today. You choose which accounts count, and whether to show the bank statement balance or the Xero balance. Refreshed at most every 5 minutes.",
    format: "currency",
    accent: "teal",
    financialGated: true,
    periodFilter: false,
    endpoint: "/api/kpis/cash-xero",
    requiresXero: true,
    hasConfig: true,
  },
  avg_margin: {
    key: "avg_margin",
    label: "Avg Project Margin",
    description: "Gross margin across active projects in the period: invoiced vs bills + labour (as the Budget page counts them), ex GST",
    source:
      "(Revenue − cost) ÷ revenue, ex GST, across projects with status Active. Revenue is invoices issued in the period; cost is bills dated in the period plus approved labour, counted the same way as the Budget page's Spent. Swings month to month when bills and invoices land in different months.",
    format: "percent",
    accent: "green",
    financialGated: true,
    periodFilter: true,
    endpoint: "/api/kpis/avg-margin",
  },
  pipeline_value: {
    key: "pipeline_value",
    label: "Pipeline Value",
    description: "Combined estimated value of all projects in the lead phase",
    source:
      "Adds up projects in the Lead phase. For each, the first figure filled in: client budget, then contract cost, then contract price, then budget. Not split by GST.",
    format: "currency",
    accent: "purple",
    financialGated: true,
    periodFilter: false,
    endpoint: "/api/kpis/pipeline-value",
  },
};

export const KPI_KEY_ORDER: KPIKey[] = [
  "in_construction",
  "pre_construction",
  "pipeline_value",
  "revenue_buildpro",
  "revenue_xero",
  "outstanding_buildpro",
  "outstanding_xero",
  "variations_pending",
  "variations_approved",
  "overdue_tasks",
  "cash_xero",
  "avg_margin",
];

export const DEFAULT_SELECTED_KPIS: KPIKey[] = [
  "in_construction",
  "pre_construction",
  "revenue_buildpro",
  "outstanding_buildpro",
  "variations_pending",
  "overdue_tasks",
];

export function formatKPIValue(value: number | null | undefined, format: KPIFormat): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (format === "currency") {
    const v = value;
    const abs = Math.abs(v);
    if (abs >= 1_000_000) return `${v < 0 ? "-" : ""}$${(abs / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${v < 0 ? "-" : ""}$${(abs / 1_000).toFixed(0)}K`;
    return `${v < 0 ? "-" : ""}$${abs.toFixed(0)}`;
  }
  if (format === "percent") {
    const sign = value > 0 ? "+" : "";
    return `${sign}${value.toFixed(1)}%`;
  }
  return value.toLocaleString();
}
