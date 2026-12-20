/**
 * The breadcrumb a page gets when it hasn't set its own (usePageCrumbs).
 * Built from the URL, so every page has one; pages with a better name for the
 * last crumb (a bill number, a template name) set it themselves.
 */
import { useQuery } from "@tanstack/react-query";
import { usePageCrumbMeta, type PageCrumb, type PageCrumbMeta } from "@/components/layout/PageFrame";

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

/**
 * Detail pages that always name their record with usePageTitle. Until the
 * name arrives their last crumb is a skeleton bar, so "Details" never flashes
 * (r1b §3). Only add a route here if its page sets a title in every state.
 */
const NAMED_DETAIL = new Set(["assemblies", "scope-templates", "schedule-templates"]);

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
    // Starts at the project: you are already inside it, and the sidebar has the rest.
    const out: PageCrumb[] = [];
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
  if (second === "new") return [...parent, { label: label(first), href: `/${first}` }, { label: "New" }];
  return [
    ...parent,
    { label: label(first), href: `/${first}` },
    NAMED_DETAIL.has(first) ? { label: "", pending: true } : { label: DETAIL },
  ];
}

const PHASE_LABELS: Record<string, string> = {
  lead: "Lead",
  pre_construction: "Pre-construction",
  construction: "Construction",
  post_construction: "Post construction",
  archive: "Archive",
};

/**
 * A project page's strip facts, in the PageFrame meta shape the Minutes pages
 * use: `22 Boanyo › Notes  ●Active  Construction ……… Client Tim & Josh Lavery`.
 * Same cached /api/projects read as the crumbs. Call from the page.
 */
export function useProjectCrumbMeta(projectId: string | null | undefined) {
  const { data: projects } = useQuery<{
    id: string; isArchived?: boolean | null; currentSystemPhase?: string | null; clientName?: string | null;
  }[]>({
    queryKey: ["/api/projects"],
    enabled: !!projectId,
  });
  const p = projectId ? projects?.find((x) => x.id === projectId) : undefined;
  const phase = p?.currentSystemPhase ? PHASE_LABELS[p.currentSystemPhase] ?? null : null;
  const meta: PageCrumbMeta | null = p
    ? {
        pills: [
          p.isArchived
            ? { label: "Archived" }
            : { label: "Active", color: "hsl(151 48% 35%)", dot: true },
          ...(phase && !p.isArchived ? [{ label: phase }] : []),
        ],
        aside: p.clientName ? { label: "Client", value: p.clientName } : undefined,
      }
    : null;
  usePageCrumbMeta(meta);
}
