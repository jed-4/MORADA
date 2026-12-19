import { allowanceRows, type ProjectAllowancesResponse } from "@shared/contractedEstimate";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { format, isAfter, isBefore, startOfDay } from "date-fns";
import {
  AlertCircle,
  BookOpen,
  CheckCircle,
  ChevronRight,
  ClipboardCheck,
  Clock,
  DollarSign,
  FileText,
  MapPin,
  MessageSquare,
  Receipt,
  type LucideIcon,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { ClientScroll, ClientStatus } from "@/components/client/ClientPage";
import { useProject } from "@/contexts/ProjectContext";
import { useClientPortal } from "@/hooks/use-client-portal";
import { formatCents } from "@shared/money";
import { invoiceBalanceCents } from "@shared/invoiceMetrics";
import { selectionStatus, type ClientSelection } from "./ClientSelections";
import { variationStatus, type ClientVariation } from "./ClientVariations";
import {
  invoiceStatus,
  isForecastRow,
  type ClientClaimForecastRow,
  type ClientInvoiceRow,
} from "./ClientInvoices";

/**
 * The client's project overview.
 *
 * The builder's overview is a widget dashboard of cash flow, budget and
 * margin — none of which a client may see, and whose endpoints the server
 * refuses them. This is the client's own: one card per section their role
 * can see, each with the line a client cares about, and the things waiting
 * on them pulled to the top.
 *
 * Every query here is the same one the matching client section already
 * makes, and only fires when that section is visible, so nothing asks the
 * server for data the role doesn't allow.
 */

interface ScheduleItem {
  id: string;
  name: string;
  status?: string | null;
  startDate: string;
  endDate: string;
  progressPercent?: number | null;
}

interface AllowanceRow {
  item: { id: string };
  finalised: boolean;
}

interface ReviewRow {
  id: string;
  status: string;
}

interface DiaryEntry {
  id: string;
  entryDateTime: string;
}

const scheduleDone = (i: ScheduleItem) => i.status === "completed" || (i.progressPercent ?? 0) >= 100;

interface SectionCard {
  tab: string;
  title: string;
  icon: LucideIcon;
  /** The one line shown under the title. */
  summary: ReactNode;
  /** Set when this section is waiting on the client. */
  action?: string;
  loading?: boolean;
}

export default function ClientOverview() {
  const [, navigate] = useLocation();
  const { currentProject } = useProject();
  const { canSeeTab } = useClientPortal();
  const projectId = currentProject?.id;
  const on = (tab: string) => !!projectId && canSeeTab(tab);

  const reviews = useQuery<ReviewRow[]>({
    queryKey: ["/api/reviews", { projectId }],
    queryFn: async () => {
      const res = await fetch(`/api/reviews?projectId=${projectId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load reviews");
      return res.json();
    },
    enabled: on("reviews"),
  });
  const selections = useQuery<ClientSelection[]>({
    queryKey: [`/api/selections/with-options?projectId=${projectId}`],
    enabled: on("selections"),
  });
  const variations = useQuery<ClientVariation[]>({
    queryKey: [`/api/variations?projectId=${projectId}`],
    enabled: on("variations"),
  });
  const invoices = useQuery<Array<ClientInvoiceRow | ClientClaimForecastRow>>({
    queryKey: [`/api/client-invoices?projectId=${projectId}`],
    enabled: on("client-invoices"),
  });
  const allowances = useQuery<ProjectAllowancesResponse<AllowanceRow>, Error, AllowanceRow[]>({
    queryKey: [`/api/projects/${projectId}/allowances`],
    select: allowanceRows,
    enabled: on("allowances"),
  });
  const schedule = useQuery<ScheduleItem[]>({
    queryKey: [`/api/projects/${projectId}/schedule-items`],
    enabled: on("schedule"),
  });
  const diary = useQuery<DiaryEntry[]>({
    queryKey: [`/api/projects/${projectId}/site-diary-entries`],
    enabled: on("site-diary"),
  });

  if (!currentProject) return null;

  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const cards: SectionCard[] = [];

  if (on("reviews")) {
    const open = (reviews.data ?? []).filter((r) => r.status === "awaiting_review").length;
    cards.push({
      tab: "reviews", title: "Reviews", icon: ClipboardCheck, loading: reviews.isLoading,
      summary: open ? `${plural(open, "review")} waiting on you` : "Nothing to review",
      action: open ? `${plural(open, "review")} to look over` : undefined,
    });
  }
  if (on("selections")) {
    const rows = selections.data ?? [];
    const toChoose = rows.filter((s) => selectionStatus(s).label === "Choose an option").length;
    cards.push({
      tab: "selections", title: "Selections", icon: CheckCircle, loading: selections.isLoading,
      summary: rows.length === 0 ? "Nothing to choose yet" : toChoose ? `${toChoose} of ${rows.length} still to choose` : "All chosen",
      action: toChoose ? `${plural(toChoose, "selection")} to choose` : undefined,
    });
  }
  if (on("variations")) {
    const rows = variations.data ?? [];
    const awaiting = rows.filter((v) => variationStatus(v).label.startsWith("Awaiting")).length;
    const approved = rows.filter((v) => v.status === "approved").reduce((s, v) => s + (v.totalAmount ?? 0), 0);
    cards.push({
      tab: "variations", title: "Variations", icon: FileText, loading: variations.isLoading,
      summary: rows.length === 0 ? "No variations" : awaiting ? `${awaiting} awaiting your approval` : `${formatCents(approved)} approved`,
      action: awaiting ? `${plural(awaiting, "variation")} to approve` : undefined,
    });
  }
  if (on("client-invoices")) {
    const issued = (invoices.data ?? []).filter((r): r is ClientInvoiceRow => !isForecastRow(r));
    const outstanding = issued.reduce((s, i) => s + Math.max(0, invoiceBalanceCents(i)), 0);
    const overdue = issued.filter((i) => invoiceStatus(i).label.toLowerCase().includes("overdue")).length;
    cards.push({
      tab: "client-invoices", title: "Invoices", icon: Receipt, loading: invoices.isLoading,
      summary: issued.length === 0 ? "No invoices yet" : outstanding > 0 ? `${formatCents(outstanding)} outstanding` : "All paid",
      action: overdue ? `${plural(overdue, "invoice")} overdue` : outstanding > 0 ? `${formatCents(outstanding)} to pay` : undefined,
    });
  }
  if (on("allowances")) {
    const rows = allowances.data ?? [];
    const settled = rows.filter((r) => r.finalised).length;
    cards.push({
      tab: "allowances", title: "Allowances", icon: DollarSign, loading: allowances.isLoading,
      summary: rows.length === 0 ? "No allowances" : `${settled} of ${rows.length} settled`,
    });
  }
  if (on("schedule")) {
    const rows = schedule.data ?? [];
    const done = rows.filter(scheduleDone).length;
    const today = startOfDay(new Date());
    const now = rows.find((i) => !scheduleDone(i) && !isAfter(new Date(i.startDate), today) && !isBefore(new Date(i.endDate), today));
    cards.push({
      tab: "schedule", title: "Schedule", icon: Clock, loading: schedule.isLoading,
      summary: rows.length === 0
        ? "Schedule coming soon"
        : `${Math.round((done / rows.length) * 100)}% complete${now ? ` · now: ${now.name}` : ""}`,
    });
  }
  if (on("site-diary")) {
    const rows = diary.data ?? [];
    const latest = rows.reduce<Date | null>((max, e) => {
      const d = new Date(e.entryDateTime);
      return Number.isNaN(d.getTime()) || (max && max >= d) ? max : d;
    }, null);
    cards.push({
      tab: "site-diary", title: "Site diary", icon: BookOpen, loading: diary.isLoading,
      summary: latest ? `Latest update ${format(latest, "d MMM yyyy")}` : "No updates yet",
    });
  }
  if (on("messages")) {
    cards.push({ tab: "messages", title: "Messages", icon: MessageSquare, summary: "Talk to your builder" });
  }
  if (on("defects")) {
    cards.push({ tab: "defects", title: "Defects", icon: AlertCircle, summary: "Items being fixed" });
  }

  const waiting = cards.filter((c) => c.action);
  const go = (tab: string) => navigate(`/projects/${currentProject.id}/${tab}`);

  return (
    <ClientScroll>
      <div className="p-4 md:p-6 space-y-6 max-w-5xl" data-testid="client-overview">
        <div>
          <h1 className="text-xl font-semibold">{currentProject.name}</h1>
          {currentProject.location && (
            <p className="text-sm text-muted-foreground mt-0.5 flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" /> {currentProject.location}
            </p>
          )}
        </div>

        {waiting.length > 0 && (
          <div className="space-y-2" data-testid="client-overview-waiting">
            <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Waiting on you</h2>
            <Card>
              <CardContent className="p-0 divide-y divide-border">
                {waiting.map((c) => (
                  <button
                    key={c.tab}
                    onClick={() => go(c.tab)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover-elevate"
                    data-testid={`client-overview-waiting-${c.tab}`}
                  >
                    <c.icon className="h-4 w-4 text-primary shrink-0" />
                    <span className="flex-1 text-sm">{c.action}</span>
                    <ClientStatus label={c.title} tone="waiting" />
                    <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                  </button>
                ))}
              </CardContent>
            </Card>
          </div>
        )}

        {cards.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Your builder hasn't shared any sections of this project with you yet.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((c) => (
              <Card
                key={c.tab}
                className="cursor-pointer hover-elevate active-elevate-2"
                onClick={() => go(c.tab)}
                data-testid={`client-overview-card-${c.tab}`}
              >
                <CardContent className="p-4 flex items-start gap-3">
                  <div className="h-9 w-9 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                    <c.icon className="h-4 w-4 text-primary" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{c.title}</p>
                    <p className="text-sm text-muted-foreground truncate">{c.loading ? "Loading…" : c.summary}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 mt-1" />
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </ClientScroll>
  );
}
