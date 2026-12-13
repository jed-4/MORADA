import { useState, useMemo, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/EmptyState";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Plus,
  FileText,
  MoreHorizontal,
  MoreVertical,
  Search,
  Download,
  Send,
  ClipboardList,
  ArrowRight,
  Paperclip,
  Columns3,
  Loader2,
  ExternalLink,
  Eye,
  EyeOff,
  ImageIcon,
  FileIcon,
  ChevronRight,
} from "lucide-react";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable, MoradaPageHeader, MoradaTableToolbar, MoradaViewTabs, ToolbarButton, ToolbarPrimaryButton,
  fromColumnDefs, useMoradaTableState, type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { type Rfq, type Project, type RfqQuote, type RfqRecipient } from "@shared/schema";
import { RFQ_STATUS_LABEL, RECIPIENT_STATUS_LABEL, summariseRecipients } from "@shared/rfqStatus";
import { formatCents } from "@shared/money";
import { ProjectIcon } from "@/components/ProjectIcon";
import { StatusBadge } from "@/components/StatusBadge";
import { QuickCreateRfqDialog } from "@/components/rfq/QuickCreateRfqDialog";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

// ── Attachment types & helpers ────────────────────────────────────────────────

interface Attachment {
  name: string;
  url: string;
  size?: number;
}

function isImage(name: string) {
  return /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name);
}

function isPdf(name: string) {
  return /\.pdf$/i.test(name);
}

function formatBytes(bytes?: number) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ── Status chips ──────────────────────────────────────────────────────────────

// Drawn from the rfq_status enum via shared/rfqStatus, not invented here. The
// previous list filtered on "pending" — not a real status — and had no entry at
// all for "confirmed" or "expired", so those rendered a badge with an undefined
// label and could not be filtered for.
const STATUS_OPTIONS = [
  { key: "all", label: "All" },
  ...(["draft", "sent", "quoted", "accepted", "declined", "expired"] as const).map((key) => ({
    key,
    label: RFQ_STATUS_LABEL[key],
  })),
];

function StatusChip({ status }: { status: string }) {
  return <StatusBadge status={status} label={RFQ_STATUS_LABEL[status] ?? status} />;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(date: Date | string | null | undefined) {
  if (!date) return null;
  return format(new Date(date), "d MMM yyyy");
}

/** Statuses where the RFQ is still waiting on somebody. */
const LIVE_STATUSES = new Set(["sent", "quoted"]);

/**
 * Overdue treatment is visual rather than a filter the user has to remember —
 * the point of a registry is that a stalled RFQ surfaces without being looked
 * for. Only live RFQs can be late; an awarded one is finished.
 */
function dueUrgency(rfq: Rfq): "overdue" | "soon" | "none" {
  if (!rfq.dueDate || !LIVE_STATUSES.has(rfq.status)) return "none";
  const due = new Date(rfq.dueDate);
  if (Number.isNaN(due.getTime())) return "none";
  const days = Math.ceil((due.getTime() - Date.now()) / 86400000);
  if (days < 0) return "overdue";
  if (days <= 2) return "soon";
  return "none";
}

/** Days since it went out to suppliers, for live RFQs only. */
function daysOutstanding(rfq: Rfq): number | null {
  if (!rfq.sentAt || !LIVE_STATUSES.has(rfq.status)) return null;
  const sent = new Date(rfq.sentAt);
  if (Number.isNaN(sent.getTime())) return null;
  return Math.max(0, Math.floor((Date.now() - sent.getTime()) / 86400000));
}

// ── Row model ────────────────────────────────────────────────────────────────
// An RFQ is a group: the parent row is the enquiry, and each supplier it went
// to is a child row beneath it. Both kinds share one column grid so the child
// values line up under their parent's, which is why they live in a single
// union type rather than a separately-rendered panel.

type RfqParentRow = Rfq & { __kind: "rfq"; __children: RfqChildRow[] };

interface RfqChildRow {
  __kind: "supplier";
  /** Recipient id — unique against RFQ ids, so it works as the table row key. */
  id: string;
  rfqId: string;
  rfqNumber: string;
  recipient: RfqRecipient;
  quote: RfqQuote | null;
}

type RfqListRow = RfqParentRow | RfqChildRow;

const isParentRow = (r: RfqListRow): r is RfqParentRow => r.__kind === "rfq";

// ── Main component ────────────────────────────────────────────────────────────

export default function RFQs({ embedded }: { embedded?: boolean } = {}) {
  const [, setLocation] = useLocation();
  const params = useParams<{ projectId?: string }>();
  const projectIdFromUrl = params.projectId || "";

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const isMobile = useIsMobile();

  // Attachment preview modal
  const [attachmentModal, setAttachmentModal] = useState<{
    label: string;
    attachments: Attachment[];
  } | null>(null);
  const [activeAttachment, setActiveAttachment] = useState<Attachment | null>(null);
  const [previewError, setPreviewError] = useState(false);

  const queryParams: Record<string, string> = {};
  if (projectIdFromUrl) queryParams.projectId = projectIdFromUrl;

  const { data: rfqs = [], isLoading } = useQuery<Rfq[]>({
    queryKey: ["/api/rfqs", queryParams],
    queryFn: async () => {
      const p = new URLSearchParams(queryParams);
      const qs = p.toString();
      const url = qs ? `/api/rfqs?${qs}` : "/api/rfqs";
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) throw new Error(`${response.status}: ${response.statusText}`);
      return response.json();
    },
  });

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  // One batched request for every RFQ on screen rather than a query per row —
  // Neon is us-east-1 and the app is used from AU, so per-row round trips cost
  // ~400ms each.
  const { data: allRecipients = [] } = useQuery<RfqRecipient[]>({
    queryKey: projectIdFromUrl
      ? ["/api/rfq-recipients", { projectId: projectIdFromUrl }]
      : ["/api/rfq-recipients"],
    queryFn: async () => {
      const url = projectIdFromUrl
        ? `/api/rfq-recipients?projectId=${encodeURIComponent(projectIdFromUrl)}`
        : "/api/rfq-recipients";
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) return [];
      return response.json();
    },
  });

  const recipientsByRfq = useMemo(() => {
    const map = new Map<string, RfqRecipient[]>();
    for (const r of allRecipients) {
      const list = map.get(r.rfqId);
      if (list) list.push(r);
      else map.set(r.rfqId, [r]);
    }
    return map;
  }, [allRecipients]);

  // Quotes are batched for the same reason as recipients: every supplier row
  // shows its quote total, so a per-RFQ fetch would be one round trip per row.
  const { data: allQuotes = [] } = useQuery<RfqQuote[]>({
    queryKey: projectIdFromUrl
      ? ["/api/rfq-quotes", { projectId: projectIdFromUrl }]
      : ["/api/rfq-quotes"],
    queryFn: async () => {
      const url = projectIdFromUrl
        ? `/api/rfq-quotes?projectId=${encodeURIComponent(projectIdFromUrl)}`
        : "/api/rfq-quotes";
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) return [];
      return response.json();
    },
  });

  const quotesById = useMemo(() => {
    const map = new Map<string, RfqQuote>();
    for (const q of allQuotes) map.set(q.id, q);
    return map;
  }, [allQuotes]);

  const getProject = (projectId: string | null | undefined) =>
    projectId ? projects.find((p) => p.id === projectId) : undefined;
  const currentProject = projectIdFromUrl ? getProject(projectIdFromUrl) : null;

  const getNavigationPath = (path: string) =>
    projectIdFromUrl ? `/projects/${projectIdFromUrl}${path}` : path;

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: rfqs.length };
    for (const opt of STATUS_OPTIONS) {
      if (opt.key === "all") continue;
      counts[opt.key] = rfqs.filter((r) => r.status === opt.key).length;
    }
    return counts;
  }, [rfqs]);

  const filteredRFQs = useMemo(() => {
    return rfqs.filter((rfq) => {
      const matchesSearch =
        searchQuery === "" ||
        rfq.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        rfq.rfqNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (recipientsByRfq.get(rfq.id) ?? []).some((r) =>
          r.supplierName.toLowerCase().includes(searchQuery.toLowerCase())
        );
      const matchesStatus = selectedStatus === "all" || rfq.status === selectedStatus;
      return matchesSearch && matchesStatus;
    });
  }, [rfqs, searchQuery, selectedStatus, recipientsByRfq]);

  // Each RFQ becomes a group carrying its suppliers as child rows. Sub-rows are
  // real rows in the same grid, so they inherit the parent's column widths
  // instead of the hand-set pixel widths the old expanded panel needed.
  const tableRows = useMemo<RfqListRow[]>(() => {
    return filteredRFQs.map((rfq) => {
      const children: RfqChildRow[] = (recipientsByRfq.get(rfq.id) ?? []).map((recipient) => ({
        __kind: "supplier" as const,
        id: recipient.id,
        rfqId: rfq.id,
        rfqNumber: rfq.rfqNumber,
        recipient,
        // Each recipient carries its own quote link, so this no longer has to
        // guess by matching supplier names across two parallel arrays.
        quote: recipient.quoteId ? quotesById.get(recipient.quoteId) ?? null : null,
      }));
      return { ...rfq, __kind: "rfq" as const, __children: children };
    });
  }, [filteredRFQs, recipientsByRfq, quotesById]);

  const handleNavigate = (rfqId: string) => {
    setLocation(getNavigationPath(`/rfqs/${rfqId}`));
  };

  const showProject = !projectIdFromUrl;

  const openAttachments = (label: string, attachments: Attachment[]) => {
    setActiveAttachment(attachments[0] ?? null);
    setPreviewError(false);
    setAttachmentModal({ label, attachments });
  };

  // ── DataTable column defs ───────────────────────────────────────────────
  // Parent rows are the enquiry; child rows are one supplier each. Both share
  // this grid, so every cell has to say which kind it is rendering. Columns the
  // parent doesn't need are left blank on it rather than given filler text —
  // the group row is a summary, the detail belongs to the children.
  const rfqColumns = useMemo<ColumnDef<RfqListRow, unknown>[]>(() => {
    const cols: (ColumnDef<RfqListRow, unknown> & { meta?: DataTableColumnMeta })[] = [
      {
        id: "rfqNumber",
        header: "RFQ",
        accessorFn: (r) => (isParentRow(r) ? r.rfqNumber : ""),
        cell: ({ row }) => {
          const r = row.original;
          // Child rows leave this blank: the number belongs to the RFQ, and
          // repeating it down the group is noise.
          if (!isParentRow(r)) return null;
          return (
            <span className="text-data text-muted-foreground/80" data-testid={`cell-number-${r.id}`}>
              {r.rfqNumber}
            </span>
          );
        },
        size: 96,
        meta: { defaultWidth: 96, headerLabel: "RFQ" },
      },
      {
        id: "title",
        header: "Title",
        accessorFn: (r) => (isParentRow(r) ? r.title : r.recipient.supplierName),
        cell: ({ row }) => {
          const r = row.original;
          if (!isParentRow(r)) {
            const files = (r.quote?.attachments as Attachment[] | undefined) ?? [];
            return (
              <div className="flex items-center gap-2 min-w-0" data-testid={`cell-supplier-${r.id}`}>
                <span className="text-xs text-foreground truncate">{r.recipient.supplierName}</span>
                {r.recipient.isExternal && (
                  <span className="text-data text-muted-foreground/60 flex-shrink-0" title="Contacted outside Morada">
                    ext
                  </span>
                )}
                {r.recipient.viewedAt && (
                  <span title={`Opened ${formatDate(r.recipient.viewedAt)}`} className="flex-shrink-0">
                    <Eye className="w-3 h-3 text-status-info" />
                  </span>
                )}
                {files.length > 0 && (
                  <button
                    type="button"
                    className="flex items-center gap-0.5 px-1 rounded hover-elevate text-[#8b6bb1] flex-shrink-0"
                    title={`${files.length} file${files.length !== 1 ? "s" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openAttachments(`${r.rfqNumber} — ${r.recipient.supplierName}`, files);
                    }}
                    data-testid={`button-attachments-${r.rfqId}-${r.id}`}
                  >
                    <Paperclip className="w-3 h-3" />
                    <span className="text-data font-semibold">{files.length}</span>
                  </button>
                )}
              </div>
            );
          }
          return (
            <div className="flex items-center gap-2 min-w-0" data-testid={`cell-title-${r.id}`}>
              <span className="text-xs font-semibold text-foreground truncate">{r.title}</span>
            </div>
          );
        },
        size: 320,
        meta: { defaultWidth: 320, flex: true, headerLabel: "Title" },
      },
    ];

    if (showProject) {
      cols.push({
        id: "project",
        header: "Project",
        accessorFn: (r) => {
          if (!isParentRow(r)) return "";
          return r.projectId ? getProject(r.projectId)?.name ?? "" : "General";
        },
        cell: ({ row }) => {
          const r = row.original;
          if (!isParentRow(r)) return null;
          if (!r.projectId) {
            // A general enquiry logged against no job — the registry's whole
            // point. Labelled rather than blank so it doesn't read as an error.
            return <span className="text-xs text-muted-foreground/60 italic">General</span>;
          }
          const project = getProject(r.projectId);
          if (!project) return <span className="text-xs text-muted-foreground">—</span>;
          return (
            <div className="flex items-center gap-1.5" data-testid={`cell-project-${r.id}`}>
              <ProjectIcon
                icon={project.icon || "Briefcase"}
                color={project.color}
                className="w-3 h-3 flex-shrink-0"
              />
              <span className="text-xs text-muted-foreground truncate">{project.name}</span>
            </div>
          );
        },
        size: 160,
        meta: { defaultWidth: 160, headerLabel: "Project" },
      });
    }

    cols.push(
      {
        id: "suppliers",
        header: "Suppliers",
        accessorFn: (r) => (isParentRow(r) ? r.__children.length : 0),
        cell: ({ row }) => {
          const r = row.original;
          if (!isParentRow(r)) return null;
          const recipients = r.__children.map((c) => c.recipient);
          if (recipients.length === 0) {
            return <span className="text-xs text-muted-foreground/40">—</span>;
          }
          // "2/3 returned" — the one number you scan a procurement list for.
          // The old "1 quoted · 2 awaiting · 1 declined" string was longer than
          // the column and got truncated to "1 quoted · 2 await…".
          const c = summariseRecipients(recipients);
          const returned = c.quoted + c.declined;
          const complete = returned === c.total;
          return (
            <span
              className="flex items-baseline gap-1.5 text-xs"
              title={recipients
                .map((x) => `${x.supplierName} — ${RECIPIENT_STATUS_LABEL[x.status] ?? x.status}`)
                .join("\n")}
              data-testid={`cell-suppliers-${r.id}`}
            >
              <span
                className={cn(
                  "tabular-nums font-medium",
                  complete ? "text-sage" : "text-foreground",
                )}
              >
                {returned}/{c.total}
              </span>
              <span className="text-muted-foreground">returned</span>
            </span>
          );
        },
        size: 200,
        meta: { defaultWidth: 200, headerLabel: "Suppliers" },
      },
      {
        id: "dueDate",
        header: "Due Date",
        accessorFn: (r) => (isParentRow(r) && r.dueDate ? new Date(r.dueDate).getTime() : 0),
        cell: ({ row }) => {
          const r = row.original;
          if (!isParentRow(r)) return null;
          const urgency = dueUrgency(r);
          return (
            <span
              className={cn(
                "text-xs",
                urgency === "overdue" && "text-coral font-medium",
                urgency === "soon" && "text-amber font-medium",
                urgency === "none" && "text-muted-foreground",
              )}
              title={urgency === "overdue" ? "Past the response deadline" : undefined}
              data-testid={`cell-due-${r.id}`}
            >
              {formatDate(r.dueDate) ?? <span className="text-muted-foreground/40">—</span>}
            </span>
          );
        },
        size: 100,
        meta: { defaultWidth: 100, headerLabel: "Due Date" },
      },
      {
        id: "quote",
        header: "Quote",
        // Quotes are stored inc GST — see the RFQ audit. Shown as stored rather
        // than converted, so this matches the figure on the quote itself.
        accessorFn: (r) => {
          if (!isParentRow(r)) return r.quote?.totalAmount ?? 0;
          const accepted = r.__children.find((c) => c.quote?.status === "accepted");
          return accepted?.quote?.totalAmount ?? 0;
        },
        cell: ({ row }) => {
          const r = row.original;
          const quote = isParentRow(r)
            ? r.__children.find((c) => c.quote?.status === "accepted")?.quote ?? null
            : r.quote;
          if (!quote || quote.totalAmount <= 0) {
            return <span className="text-xs text-muted-foreground/30">—</span>;
          }
          const isAccepted = quote.status === "accepted";
          return (
            <span
              className={cn(
                "text-xs tabular-nums",
                isAccepted ? "text-sage font-semibold" : "text-foreground",
              )}
              title={isAccepted ? "Accepted quote (inc GST)" : "Quoted inc GST"}
              data-testid={`cell-quote-${r.id}`}
            >
              {formatCents(quote.totalAmount)}
            </span>
          );
        },
        size: 110,
        meta: { defaultWidth: 110, align: "right", headerLabel: "Quote" },
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (r) => (isParentRow(r) ? r.status : r.recipient.status),
        cell: ({ row }) => {
          const r = row.original;
          if (isParentRow(r)) return <StatusChip status={r.status} />;
          return (
            <StatusBadge
              status={r.recipient.status}
              label={RECIPIENT_STATUS_LABEL[r.recipient.status] ?? r.recipient.status}
            />
          );
        },
        size: 110,
        meta: { defaultWidth: 110, headerLabel: "Status" },
      },
      {
        id: "outstanding",
        header: "Open",
        accessorFn: (r) => (isParentRow(r) ? daysOutstanding(r) ?? -1 : -1),
        cell: ({ row }) => {
          const r = row.original;
          if (!isParentRow(r)) return null;
          const days = daysOutstanding(r);
          if (days === null) {
            return <span className="text-xs text-muted-foreground/40">—</span>;
          }
          // How long this has been sitting with suppliers. The single most
          // useful thing to scan a procurement pipeline by.
          return (
            <span
              className={cn("text-xs tabular-nums", days >= 14 ? "text-coral font-medium" : "text-muted-foreground")}
              title={`Sent ${days} day${days === 1 ? "" : "s"} ago, still awaiting a response`}
              data-testid={`cell-outstanding-${r.id}`}
            >
              {days}d
            </span>
          );
        },
        size: 64,
        meta: { defaultWidth: 64, align: "center", headerLabel: "Open", defaultHidden: true },
      },
      {
        id: "owner",
        header: "Owner",
        accessorFn: (r) => (isParentRow(r) ? r.ownerName ?? "" : ""),
        cell: ({ row }) => {
          const r = row.original;
          if (!isParentRow(r)) return null;
          return (
            <span className="text-xs text-muted-foreground truncate" data-testid={`cell-owner-${r.id}`}>
              {r.ownerName || <span className="text-muted-foreground/40">Unassigned</span>}
            </span>
          );
        },
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Owner", defaultHidden: true },
      },
      {
        id: "sentAt",
        header: "Sent",
        accessorFn: (r) => {
          const sent = isParentRow(r) ? r.sentAt : r.recipient.sentAt;
          return sent ? new Date(sent).getTime() : 0;
        },
        cell: ({ row }) => {
          const r = row.original;
          const sent = isParentRow(r) ? r.sentAt : r.recipient.sentAt;
          return (
            <span className="text-xs text-muted-foreground tabular-nums" data-testid={`cell-sent-${r.id}`}>
              {sent ? formatDate(sent) : <span className="text-muted-foreground/30">Not sent</span>}
            </span>
          );
        },
        size: 100,
        meta: { defaultWidth: 100, headerLabel: "Sent" },
      },
      {
        id: "attachments",
        header: "Files",
        enableSorting: false,
        accessorFn: (r) =>
          isParentRow(r)
            ? r.attachmentUrls.length
            : ((r.quote?.attachments as Attachment[] | undefined) ?? []).length,
        cell: ({ row }) => {
          const r = row.original;
          const count = isParentRow(r)
            ? r.attachmentUrls.length
            : ((r.quote?.attachments as Attachment[] | undefined) ?? []).length;
          if (count === 0) {
            return <span className="text-muted-foreground/25"><Paperclip className="w-3 h-3" /></span>;
          }
          return (
            <span className="inline-flex items-center gap-0.5 text-[#8b6bb1]" data-testid={`cell-files-${r.id}`}>
              <Paperclip className="w-3 h-3" />
              <span className="text-data font-semibold">{count}</span>
            </span>
          );
        },
        size: 70,
        meta: { defaultWidth: 70, align: "center", headerLabel: "Files", defaultHidden: true },
      },
      {
        id: "createdAt",
        header: "Created",
        accessorFn: (r) => (isParentRow(r) ? new Date(r.createdAt).getTime() : 0),
        cell: ({ row }) => {
          const r = row.original;
          if (!isParentRow(r)) return null;
          return (
            <span className="text-xs text-muted-foreground" data-testid={`cell-created-${r.id}`}>
              {formatDate(r.createdAt)}
            </span>
          );
        },
        size: 100,
        meta: { defaultWidth: 100, headerLabel: "Created", defaultHidden: true },
      }
    );

    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showProject, projects]);

  const tableColumns = useMemo(() => fromColumnDefs(rfqColumns, { primary: "title" }).map((c) =>
    c.id === "status" || c.id === "project" || c.id === "owner" ? { ...c, groupedBy: c.id } : c,
  ), [rfqColumns]);

  // Groups and sorts act on the enquiries; each one's suppliers travel with it.
  const parentOf = (r: RfqListRow) => r as RfqParentRow;
  const tableGroups = useMemo<MoradaGroupOption<RfqListRow>[]>(() => [
    {
      id: "status", label: "Status", key: (r) => parentOf(r).status || "",
      groupLabel: (k) => RFQ_STATUS_LABEL[k] ?? (k || "No status"),
      allKeys: () => STATUS_OPTIONS.filter((o) => o.key !== "all").map((o) => o.key),
    },
    ...(showProject ? [{
      id: "project", label: "Project", key: (r: RfqListRow) => parentOf(r).projectId || "",
      groupLabel: (k: string) => (k ? projects.find((p) => p.id === k)?.name || "Unknown project" : "General enquiry"),
      tone: (k: string) => projects.find((p) => p.id === k)?.color || undefined,
    }] : []),
    { id: "owner", label: "Owner", key: (r) => parentOf(r).ownerName || "", groupLabel: (k) => k || "No owner" },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [showProject, projects]);

  const tableSorts = useMemo<MoradaSortOption<RfqListRow>[]>(() => {
    const time = (d: unknown) => (d ? new Date(d as string).getTime() || 0 : 0);
    const P = (r: RfqListRow) => r as RfqParentRow;
    return [
      { id: "newest", label: "Newest first", columnId: "createdAt", descending: true, compare: (a, b) => time(P(b).createdAt) - time(P(a).createdAt) },
      {
        id: "due", label: "Due (soonest first)", columnId: "dueDate",
        compare: (a, b) => { const x = time(P(a).dueDate); const y = time(P(b).dueDate); return !x || !y ? (x ? -1 : y ? 1 : 0) : x - y; },
      },
      { id: "waiting", label: "Waiting longest", columnId: "outstanding", descending: true, compare: (a, b) => (daysOutstanding(P(b)) ?? -1) - (daysOutstanding(P(a)) ?? -1) },
      { id: "number", label: "RFQ number", columnId: "rfqNumber", compare: (a, b) => P(a).rfqNumber.localeCompare(P(b).rfqNumber, undefined, { numeric: true }) },
    ];
  }, []);

  const tableState = useMoradaTableState({
    storageKey: "rfqs",
    viewKey: selectedStatus,
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "newest",
    legacyScope: "rfqs-v3",
  });

  const handleSelectAttachment = (file: Attachment) => {
    setActiveAttachment(file);
    setPreviewError(false);
  };

  return (
    <div className="mdt-scope flex flex-col h-full min-h-0 bg-card" data-testid="page-rfqs">
      {!embedded && (
        <MoradaPageHeader
          crumbs={[projectIdFromUrl && currentProject ? { label: currentProject.name, href: `/projects/${projectIdFromUrl}` } : { label: "All projects" }]}
          title="RFQs"
          count={rfqs.length}
          subtitle="Quote requests and the suppliers each one went to."
        />
      )}

      <MoradaTableToolbar
        state={tableState}
        columns={tableColumns}
        groups={tableGroups}
        sorts={tableSorts}
        search={searchQuery}
        onSearch={setSearchQuery}
        searchPlaceholder="Search RFQs or suppliers"
        testIdPrefix="rfqs"
        className={isMobile ? (embedded ? "pt-3" : undefined) : embedded ? "px-8 pt-2" : "px-8"}
        left={
          <MoradaViewTabs
            tabs={STATUS_OPTIONS.map((st) => ({
              id: `status-${st.key}`,
              label: st.label,
              count: st.key !== "all" && (statusCounts[st.key] ?? 0) > 0 ? statusCounts[st.key] : undefined,
            }))}
            active={`status-${selectedStatus}`}
            onChange={(id) => setSelectedStatus(id.replace(/^status-/, ""))}
          />
        }
        actions={
          <>
            <ToolbarPrimaryButton icon={Plus} onClick={() => setQuickCreateOpen(true)} data-testid="button-create-rfq">Create RFQ</ToolbarPrimaryButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <ToolbarButton icon={MoreVertical} bordered aria-label="More options" data-testid="button-rfqs-options" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={() => setLocation(getNavigationPath("/rfqs/new"))}>
                  <FileText className="mr-2 h-4 w-4" />
                  New RFQ with full details
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setLocation("/rfq-templates")}>
                  <ClipboardList className="mr-2 h-4 w-4" />
                  Manage templates
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {/* Content */}
      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"}>
        {isLoading ? (
          <Card className="p-8 text-center text-muted-foreground text-xs">
            Loading RFQs...
          </Card>
        ) : filteredRFQs.length === 0 ? (
          searchQuery || selectedStatus !== "all" ? (
            <EmptyState variant="inline" className="py-8" title="No RFQs match your search" />
          ) : (
            <div className="flex flex-col items-center justify-center py-16 px-4">
              <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center mb-6">
                <ClipboardList className="w-10 h-10 text-primary" />
              </div>
              <h3 className="text-xl font-semibold mb-2">No Requests for Quote yet</h3>
              <p className="text-muted-foreground text-center max-w-md mb-8 text-sm">
                Track every quote request in one place — across projects, or as a general enquiry
                before a job exists. Log who you asked and when you need an answer, and chase what
                goes quiet.
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                <Button
                  onClick={() => setQuickCreateOpen(true)}
                  className="bg-primary hover:bg-primary/90 text-white gap-2"
                  data-testid="button-create-rfq-empty"
                >
                  <Plus className="w-4 h-4" />
                  Log an RFQ
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setLocation("/estimates")}
                  className="gap-2"
                  data-testid="button-rfq-from-estimate"
                >
                  <FileText className="w-4 h-4" />
                  Create from Estimate
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          )
        ) : (
          <MoradaDataTable
            rows={tableRows}
            rowKey={(r) => r.id}
            columns={tableColumns}
            state={tableState}
            groups={tableGroups}
            sorts={tableSorts}
            testId="rfqs-table"
            onRowClick={(r) => handleNavigate(isParentRow(r) ? r.id : r.rfqId)}
            // Each supplier it went to opens under the RFQ.
            subRows={(r) => (isParentRow(r) ? r.__children : undefined)}
            rowMenu={(r) => (
              <DropdownMenuItem onSelect={() => handleNavigate(isParentRow(r) ? r.id : r.rfqId)} data-testid={`menu-item-open-${r.id}`}>
                <FileText className="mr-2 h-4 w-4" />
                View Details
              </DropdownMenuItem>
            )}
            mobileCard={{
              icon: (r) => {
                const p = isParentRow(r) && r.projectId ? projects.find((x) => x.id === r.projectId) : undefined;
                return p ? <ProjectIcon icon={p.icon} color={p.color} className="w-4 h-4" /> : <ClipboardList className="w-4 h-4 text-muted-foreground" />;
              },
              title: (r) => <span className="truncate">{isParentRow(r) ? r.title : r.recipient.supplierName}</span>,
              meta: (r) => isParentRow(r) ? (
                <span className="truncate">
                  {[r.rfqNumber, RFQ_STATUS_LABEL[r.status] ?? r.status, `${r.__children.length} supplier${r.__children.length === 1 ? "" : "s"}`].join(" · ")}
                </span>
              ) : null,
            }}
          />
        )}
      </div>

      <QuickCreateRfqDialog
        open={quickCreateOpen}
        onOpenChange={setQuickCreateOpen}
        defaultProjectId={projectIdFromUrl || undefined}
      />

      {/* ── Attachment preview modal ── */}
      <Dialog
        open={!!attachmentModal}
        onOpenChange={(open) => {
          if (!open) {
            setAttachmentModal(null);
            setActiveAttachment(null);
          }
        }}
      >
        <DialogContent className="max-w-3xl w-full p-0 overflow-hidden flex flex-col gap-0" style={{ maxHeight: "80vh" }}>
          <DialogHeader className="px-4 py-3 border-b border-border/50 flex-shrink-0">
            <DialogTitle className="text-sm font-semibold flex items-center gap-2">
              <Paperclip className="w-3.5 h-3.5 text-[#8b6bb1]" />
              {attachmentModal?.label}
            </DialogTitle>
          </DialogHeader>

          <div className="flex flex-1 min-h-0">
            {/* Left — file list */}
            <div className="w-56 flex-shrink-0 border-r border-border/50 overflow-y-auto">
              {attachmentModal?.attachments.map((file, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={cn(
                    "w-full flex items-center gap-2 px-3 py-2.5 text-left border-b border-border/30 hover-elevate",
                    activeAttachment?.url === file.url && "bg-primary/10"
                  )}
                  onClick={() => handleSelectAttachment(file)}
                  data-testid={`button-attachment-file-${idx}`}
                >
                  {isImage(file.name)
                    ? <ImageIcon className="w-3.5 h-3.5 text-status-info flex-shrink-0" />
                    : isPdf(file.name)
                    ? <FileText className="w-3.5 h-3.5 text-coral flex-shrink-0" />
                    : <FileIcon className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />}
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-medium truncate">{file.name}</span>
                    {file.size && (
                      <span className="text-data text-muted-foreground">{formatBytes(file.size)}</span>
                    )}
                  </div>
                </button>
              ))}
            </div>

            {/* Right — preview pane */}
            <div className="flex-1 min-w-0 bg-muted/20 flex flex-col overflow-hidden">
              {activeAttachment ? (
                <>
                  {/* Header — file name + universal download */}
                  <div className="flex items-center justify-between px-3 py-2 border-b border-border/50 bg-background/40 flex-shrink-0">
                    <span className="text-xs text-muted-foreground truncate pr-2" data-testid="text-active-attachment">
                      {activeAttachment.name}
                    </span>
                    <a
                      href={activeAttachment.url}
                      download={activeAttachment.name}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 text-xs text-[#8b6bb1] hover:underline flex-shrink-0"
                      data-testid="link-download-active"
                    >
                      <Download className="w-3 h-3" />
                      Download
                    </a>
                  </div>

                  {/* Body — preview by file type, with fallback */}
                  <div className="flex-1 min-h-0 flex items-center justify-center overflow-auto">
                    {previewError ? (
                      <div className="flex flex-col items-center gap-3 text-muted-foreground p-8">
                        <FileIcon className="w-10 h-10 opacity-30" />
                        <p className="text-xs">Preview unavailable</p>
                      </div>
                    ) : isImage(activeAttachment.name) ? (
                      <img
                        src={activeAttachment.url}
                        alt={activeAttachment.name}
                        className="max-w-full max-h-full object-contain p-4"
                        onError={() => setPreviewError(true)}
                      />
                    ) : isPdf(activeAttachment.name) ? (
                      <iframe
                        src={activeAttachment.url}
                        className="w-full h-full border-0"
                        title={activeAttachment.name}
                        onError={() => setPreviewError(true)}
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-3 text-muted-foreground p-8">
                        <FileIcon className="w-10 h-10 opacity-30" />
                        <p className="text-sm text-center">No inline preview for this file type.</p>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
                  Select a file to preview
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
