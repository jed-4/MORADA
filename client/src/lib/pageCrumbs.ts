/**
 * The breadcrumb a page gets when it hasn't set its own (usePageCrumbs).
 * Built from the URL, so every page has one; pages with a better name for the
 * last crumb (a bill number, a template name) set it themselves.
 */
import { useQuery } from "@tanstack/react-query";
import type { PageCrumb, PageCrumbMeta } from "@/components/layout/PageFrame";

/** Section names by URL segment. */
const LABELS: Record<string, string> = {
  "": "Dashboard",
  dashboard: "Dashboard",
  activity: "Activity",
  "ai-price-review": "AI Price Review",
  allowances: "Allowances",
  "archived-projects": "Archived Projects",
  assemblies: "Assemblies",
  assets: "Assets",
  accounting: "Accounting",
  bills: "Bills",
  budget: "Budget",
  business: "Business",
  "business-team": "Team",
  calendar: "Calendar",
  cashflow: "Cash flow",
  "checklist-templates": "Checklist templates",
  checklists: "Checklists",
  "client-invoices": "Client Invoices",
  contacts: "Contacts",
  "cost-codes": "Cost Codes",
  costings: "Costings",
  crm: "CRM",
  defects: "Defects",
  docs: "Docs",
  emails: "Emails",
  "estimate-templates": "Estimate templates",
  estimates: "Estimates",
  "field-settings": "Field Settings",
  files: "Files",
  invoices: "Invoices",
  "labour-estimate": "Labour estimate",
  leave: "Leave",
  me: "Me",
  messages: "Messages",
  metrics: "Metrics",
  minutes: "Minutes",
  "my-calendar": "My Calendar",
  "note-templates": "Note templates",
  notes: "Notes",
  overheads: "Overheads",
  "po-templates": "PO templates",
  "price-list": "Price List",
  "price-lists": "Price Lists",
  "product-library": "Product Library",
  profile: "Profile",
  "project-settings": "Project Settings",
  projects: "Projects",
  "proposal-templates": "Proposal templates",
  proposals: "Proposals",
  "purchase-orders": "Purchase Orders",
  reviews: "Reviews",
  "rfi-templates": "RFI templates",
  rfis: "RFIs",
  "rfq-templates": "RFQ templates",
  rfqs: "RFQs",
  "roles-permissions": "Roles & Permissions",
  schedule: "Schedule",
  "schedule-templates": "Schedule templates",
  scope: "Scope",
  "scope-templates": "Scope templates",
  "selection-templates": "Selection templates",
  selections: "Selections",
  settings: "Settings",
  "site-board": "Site Board",
  "site-diary": "Site Diary",
  "site-diary-templates": "Site diary templates",
  "suggestions-review": "Suggestions",
  suppliers: "Suppliers",
  support: "Support",
  "system-configuration": "System Configuration",
  systems: "Systems",
  takeoff: "Take-off",
  "takeoff-templates": "Take-off templates",
  "task-settings": "Task Settings",
  "task-templates": "Task templates",
  tasks: "Tasks",
  team: "Team",
  templates: "Templates",
  timesheets: "Timesheets",
  trades: "Trades",
  "user-settings": "User Settings",
  users: "People",
  variations: "Variations",
};

/** Template list pages sit under Templates. */
const UNDER_TEMPLATES = new Set([
  "checklist-templates", "estimate-templates", "note-templates", "po-templates", "proposal-templates",
  "rfi-templates", "rfq-templates", "schedule-templates", "scope-templates", "selection-templates",
  "site-diary-templates", "takeoff-templates", "task-templates", "assemblies",
]);

/** Under Settings. */
const UNDER_SETTINGS = new Set([
  "field-settings", "roles-permissions", "task-settings", "project-settings", "system-configuration", "user-settings",
]);

const label = (seg: string) => LABELS[seg] ?? seg.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** What the last crumb says on a detail page (/bills/:id) until the page names it. */
const DETAIL = "Details";

export function useDefaultCrumbs(path: string): PageCrumb[] {
  const segs = path.split("?")[0].split("/").filter(Boolean);
  const projectId = segs[0] === "projects" ? segs[1] : undefined;
  // Already cached by the project switcher; no extra request in practice.
  const { data: projects } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["/api/projects"],
    enabled: !!projectId,
  });

  if (segs.length === 0) return [{ label: "Dashboard" }];

  // /projects/:id/<tab>/<detail>
  if (projectId) {
    const name = projects?.find((p) => p.id === projectId)?.name ?? "Project";
    const out: PageCrumb[] = [{ label: "All projects", href: "/" }];
    const tab = segs[2];
    if (!tab) return [...out, { label: name }];
    out.push({ label: name, href: `/projects/${projectId}` });
    if (segs.length === 3) return [...out, { label: label(tab) }];
    out.push({ label: label(tab), href: `/projects/${projectId}/${tab}` });
    return [...out, { label: segs[3] === "new" ? "New" : DETAIL }];
  }

  const [first, second] = segs;
  const parent: PageCrumb[] = UNDER_TEMPLATES.has(first)
    ? [{ label: "Templates", href: "/templates" }]
    : UNDER_SETTINGS.has(first)
      ? [{ label: "Settings", href: "/settings" }]
      : [];

  // /business/<section>/<detail>
  if (first === "business" && second) {
    const out: PageCrumb[] = [{ label: "Business", href: "/business" }];
    if (segs.length === 2) return [...out, { label: label(second) }];
    return [...out, { label: label(second), href: `/business/${second}` }, { label: DETAIL }];
  }

  // /users/:id/<tab>
  if (first === "users") {
    return [{ label: "Workspace", href: second ? `/users/${second}` : undefined }, ...(segs[2] ? [{ label: label(segs[2]) }] : [])];
  }

  if (segs.length === 1) return [...parent, { label: label(first) }];
  return [...parent, { label: label(first), href: `/${first}` }, { label: second === "new" ? "New" : DETAIL }];
}

const PHASE_LABELS: Record<string, string> = {
  lead: "Lead",
  pre_construction: "Pre-construction",
  construction: "Construction",
  post_construction: "Post construction",
  archive: "Archive",
};

/**
 * On every project page the strip also says whether the job is active, what
 * stage it's in, and whose job it is: `22 Boanyo › Notes  •Active  Construction
 * ……… Client Tim & Josh Lavery`. Same cached /api/projects read as the crumbs.
 */
export function useDefaultCrumbMeta(path: string): PageCrumbMeta | null {
  const segs = path.split("?")[0].split("/").filter(Boolean);
  const projectId = segs[0] === "projects" ? segs[1] : undefined;
  const { data: projects } = useQuery<{
    id: string; isArchived?: boolean | null; currentSystemPhase?: string | null; clientName?: string | null;
  }[]>({
    queryKey: ["/api/projects"],
    enabled: !!projectId,
  });
  if (!projectId) return null;
  const p = projects?.find((x) => x.id === projectId);
  if (!p) return null;
  const phase = p.currentSystemPhase ? PHASE_LABELS[p.currentSystemPhase] ?? null : null;
  return {
    pills: [
      p.isArchived
        ? { label: "Archived", tone: "neutral" as const, testId: "crumb-pill-status" }
        : { label: "Active", tone: "positive" as const, testId: "crumb-pill-status" },
      ...(phase && !p.isArchived ? [{ label: phase, tone: "neutral" as const, testId: "crumb-pill-stage" }] : []),
    ],
    right: p.clientName ? { label: "Client", value: p.clientName } : null,
  };
}
