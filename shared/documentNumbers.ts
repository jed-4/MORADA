/**
 * Document numbers: `{JOB}-{TYPE}-{SEQ}`, e.g. 6702-VO-001.
 *
 * The one place the format lives. Pure, so the server, the web app and the
 * tests all read the same rules. Handing a number out is the server's job
 * (server/services/documentNumbers.ts); what each type looks like comes from
 * Settings > System Configuration > Documents.
 */

export const DOCUMENT_TYPES = [
  "estimate", "proposal", "rfq", "selection",
  "purchase_order", "site_po", "sub_po",
  "variation", "client_invoice", "credit_note", "bill",
  "defect", "rfi", "minute",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export type NumberScope = "project" | "company";

export interface DocumentNumberRule {
  prefix: string;
  scope: NumberScope;
  padding: number;
}
export type DocumentNumberSettings = Record<DocumentType, DocumentNumberRule>;

export const DOCUMENT_TYPE_INFO: Record<DocumentType, {
  /** Plural, for the settings list. */
  label: string;
  /** Singular, for a sentence. */
  noun: string;
  defaultPrefix: string;
  /** Bills can have no job, so they can only be numbered across the company. */
  fixedScope?: NumberScope;
}> = {
  estimate: { label: "Estimates", noun: "estimate", defaultPrefix: "EST" },
  proposal: { label: "Proposals", noun: "proposal", defaultPrefix: "PROP" },
  rfq: { label: "RFQs", noun: "RFQ", defaultPrefix: "RFQ" },
  selection: { label: "Selections", noun: "selection", defaultPrefix: "SEL" },
  purchase_order: { label: "Purchase Orders", noun: "purchase order", defaultPrefix: "PO" },
  site_po: { label: "Site POs", noun: "site PO", defaultPrefix: "SPO" },
  sub_po: { label: "Sub POs", noun: "sub PO", defaultPrefix: "SUB" },
  variation: { label: "Variations", noun: "variation", defaultPrefix: "VO" },
  client_invoice: { label: "Client Invoices", noun: "client invoice", defaultPrefix: "CI" },
  credit_note: { label: "Credit Notes", noun: "credit note", defaultPrefix: "CN" },
  bill: { label: "Bills", noun: "bill", defaultPrefix: "BILL", fixedScope: "company" },
  defect: { label: "Defects", noun: "defect", defaultPrefix: "DEF" },
  rfi: { label: "RFIs", noun: "RFI", defaultPrefix: "RFI" },
  minute: { label: "Minutes", noun: "set of minutes", defaultPrefix: "MIN" },
};

export const DEFAULT_PADDING = 3;
export const MAX_PADDING = 6;
export const PREFIX_RE = /^[A-Z0-9]{1,8}$/;

export function isDocumentType(v: unknown): v is DocumentType {
  return typeof v === "string" && (DOCUMENT_TYPES as readonly string[]).includes(v);
}

export function defaultRule(type: DocumentType): DocumentNumberRule {
  const info = DOCUMENT_TYPE_INFO[type];
  return { prefix: info.defaultPrefix, scope: info.fixedScope ?? "project", padding: DEFAULT_PADDING };
}

/** Saved settings over the defaults. Anything unusable falls back, type by type. */
export function resolveNumberSettings(saved: unknown): DocumentNumberSettings {
  const from = (saved && typeof saved === "object" ? saved : {}) as Record<string, Partial<DocumentNumberRule>>;
  const out = {} as DocumentNumberSettings;
  for (const type of DOCUMENT_TYPES) {
    const base = defaultRule(type);
    const s = from[type] ?? {};
    const prefix = typeof s.prefix === "string" ? s.prefix.trim().toUpperCase() : "";
    const padding = Number(s.padding);
    out[type] = {
      prefix: PREFIX_RE.test(prefix) ? prefix : base.prefix,
      scope: DOCUMENT_TYPE_INFO[type].fixedScope ?? (s.scope === "company" || s.scope === "project" ? s.scope : base.scope),
      padding: Number.isInteger(padding) && padding >= 1 && padding <= MAX_PADDING ? padding : base.padding,
    };
  }
  return out;
}

/** What is wrong with a set of rules, in words for the settings screen. Null when it can be saved. */
export function numberSettingsProblem(settings: DocumentNumberSettings): string | null {
  const seen = new Map<string, DocumentType>();
  for (const type of DOCUMENT_TYPES) {
    const { label, fixedScope } = DOCUMENT_TYPE_INFO[type];
    const rule = settings[type];
    if (!rule || !PREFIX_RE.test(rule.prefix)) return `${label}: use 1 to 8 capital letters or numbers for the prefix.`;
    if (!Number.isInteger(rule.padding) || rule.padding < 1 || rule.padding > MAX_PADDING) {
      return `${label}: padding must be between 1 and ${MAX_PADDING}.`;
    }
    if (fixedScope && rule.scope !== fixedScope) return `${label} are always numbered company-wide, because some have no job.`;
    const other = seen.get(rule.prefix);
    if (other) return `${DOCUMENT_TYPE_INFO[other].label} and ${label} can't share the prefix ${rule.prefix}.`;
    seen.set(rule.prefix, type);
  }
  return null;
}

/** A job number as it goes into a document number: no spaces. Null when there isn't one. */
export function jobCode(jobNumber: string | null | undefined): string | null {
  const code = (jobNumber ?? "").replace(/\s+/g, "");
  return code || null;
}

/** Everything before the sequence: "6702-VO-", or "BILL-" when company-wide. */
export function numberStem(rule: DocumentNumberRule, job: string | null): string {
  return rule.scope === "project" && job ? `${job}-${rule.prefix}-` : `${rule.prefix}-`;
}

export function formatNumber(stem: string, sequence: number, padding: number): string {
  return `${stem}${String(sequence).padStart(padding, "0")}`;
}

/**
 * The sequence in an existing number that starts with this stem, or null.
 * Padding is ignored ("6702-CI-05" is 5) and so is a suffix
 * ("4504-VO-011-7c51" is 11). "PO-2026-162" is the old year format, not PO
 * number 2026, so it is not a sequence.
 */
export function sequenceIn(number: string | null | undefined, stem: string): number | null {
  const n = (number ?? "").replace(/\s+/g, "").toUpperCase();
  const s = stem.toUpperCase();
  if (!n.startsWith(s)) return null;
  const rest = n.slice(s.length);
  if (/^20\d\d-\d+$/.test(rest)) return null;
  const m = /^(\d{1,6})(?!\d)/.exec(rest);
  return m ? Number(m[1]) : null;
}

/** Suppliers on an RFQ in the order added: 1 → A, 26 → Z, 27 → AA. */
export function supplierLetter(position: number): string {
  let n = Math.max(1, Math.trunc(position));
  let out = "";
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** "6702-RFQ-001-A". Suppliers added before letters existed show the RFQ's own number. */
export function supplierRfqNumber(rfqNumber: string | null | undefined, letter: string | null | undefined): string {
  const base = displayNumber(rfqNumber);
  return base && letter ? `${base}-${letter}` : base;
}

/** One unbroken string. Older numbers can carry a stray space ("30 G-RFQ-007"). */
export function displayNumber(number: string | null | undefined): string {
  return (number ?? "").replace(/\s+/g, "");
}

/** "6702-EST-001 Rev B". The first version is Rev A and is shown without it. */
export function numberWithRevision(number: string | null | undefined, version: number | null | undefined): string {
  const base = displayNumber(number);
  const v = version ?? 1;
  return base && v > 1 ? `${base} Rev ${supplierLetter(v)}` : base;
}

/** What a typed-in number is stored as, or why it can't be. */
export function cleanOverride(value: unknown): { number: string } | { error: string } {
  const number = typeof value === "string" ? value.replace(/\s+/g, "") : "";
  if (!number) return { error: "Enter a number." };
  if (number.length > 40) return { error: "Keep the number to 40 characters." };
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(number)) {
    return { error: "Use letters, numbers, dashes, dots or slashes only." };
  }
  return { number };
}

/** Error body the server sends when a project has no job number. */
export const JOB_NUMBER_REQUIRED = "JOB_NUMBER_REQUIRED";
export const JOB_NUMBER_REQUIRED_MESSAGE = "Add a job number to this project to number documents";
/** Browser event: a save was refused for that reason (shared/api.ts raises it, JobNumberPrompt answers it). */
export const JOB_NUMBER_REQUIRED_EVENT = "morada:job-number-required";
export const NUMBER_TAKEN = "NUMBER_TAKEN";
