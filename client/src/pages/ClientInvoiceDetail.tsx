import { allowanceRows, type ProjectAllowancesResponse } from "@shared/contractedEstimate";
import { DocumentHeader } from "@/components/detail/DocumentHeader";
import { ROLE_ACCENT, type SectionRole } from "@/components/detail/DocumentSection";
import { StatusBadge } from "@/components/StatusBadge";
import { effectiveInvoiceStatus } from "@/lib/invoiceStatus";
import { DetailFrame } from "@/components/detail/DetailFrame";
import { useEffect, useState, useRef, useMemo, type ReactNode } from "react";
import { InvoiceDocumentView, type InvoiceDocumentLine } from "@/components/invoices/InvoiceDocumentView";
import { XeroInvoiceLinkDialog } from "@/components/invoices/XeroInvoiceLinkDialog";
import { invoiceBalanceCents } from "@shared/invoiceMetrics";
import { findContractEstimate } from "@shared/projectMetrics";
import { invoiceDateMode, itemClaimDate, scheduleMovedSinceLock } from "@shared/invoiceScheduleDates";
import { savedContractRowCents } from "@shared/invoiceSavedContract";
import { allowanceAdjustmentCents } from "@shared/invoiceAllowance";
import { describePaymentTerms, dueKeyFromTerms, parsePaymentTerms, PAYMENT_TERMS_OPTIONS, termsFromOption } from "@shared/paymentTerms";
import { parseKey, toDateKey } from "@shared/cashflow/dates";
import { hasSharedAmountDrift, isClaimIssued, isClaimShared, sharedAmountDrift } from "@shared/claimSchedule";
import { billSubtotalCostExGstCents } from "@shared/billTotals";
import { EmptyState } from "@/components/EmptyState";
import { usePermission } from "@/hooks/use-permission";
import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format, addDays } from "date-fns";
import { pdf } from "@react-pdf/renderer";
import { InvoiceDocument } from "@/components/invoices/pdf/InvoiceDocument";
import { SendInvoiceDialog } from "@/components/invoices/SendInvoiceDialog";
import { DocumentPreviewModal } from "@/components/ui/DocumentPreviewModal";
import { XeroContactLinkModal } from "@/components/invoices/XeroContactLinkModal";
import { InvoiceAttachments } from "@/components/invoices/InvoiceAttachments";
import {
  ArrowLeft,
  Link2,
  Plus,
  FileText,
  Calendar as CalendarIcon,
  Loader2,
  Eye,
  EyeOff,
  Send,
  Download,
  Mail,
  DollarSign,
  Paperclip,
  ChevronDown,
  ChevronUp,
  Lock,
  Settings2,
  Pencil,
  RefreshCw,
  GripVertical,
  Check,
  X,
  Search,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  LayoutGrid,
  AlertCircle,
  MoreVertical,
  Trash2,
  Copy,
} from "lucide-react";
import { SiXero } from "react-icons/si";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { LineItemTable, type LineItemColumn } from "@/components/LineItemTable";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/ui/numeric-input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { RichTextEditor } from "@/components/RichTextEditor";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Calendar } from "@/components/ui/calendar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { documentFileName } from "@shared/documentFileName";
import { cn } from "@/lib/utils";
import { logActivity } from "@/lib/activityLogger";
import {
  FALLBACK_SALES_TAX_RATES,
  GST_BEARING_SALES_TAX_TYPES,
  isBlankZeroLine,
  pickGstFreeSalesTaxType,
  resolveSalesLineTaxType,
} from "@shared/xeroSalesTax";
import type {
  ClientInvoice,
  ClientInvoiceItem,
  ClientInvoicePayment,
  Project,
  Estimate,
  EstimateItem,
  Variation,
  Bill,
  Contact,
  ClientInvoiceAttachment,
} from "@shared/schema";
import {
  summariseClaimsElsewhere,
  // Aliased: this file already has a local `remainingClaimPercent` for the
  // contract claim (a single number), distinct from these per-line helpers.
  remainingClaimPercent as remainingLineClaimPercent,
  isFullyClaimedElsewhere,
} from "@shared/invoiceClaims";

const INVOICE_STATUS_LABEL: Record<string, string> = {
  draft: "Draft", approved: "Approved", sent: "Sent", partial: "Partial", paid: "Paid", overdue: "Overdue",
};

const GST_RATE = 0.1;

// ─── Column config ──────────────────────────────────────────────────────────

type ColumnId =
  | "name"
  | "description"
  | "tax"
  | "account"
  | "tracking"
  | "contractTotal"
  | "remaining"
  | "claimPercent"
  | "claimAmount"
  | "amountExTax"
  | "amountTax"
  | "amountIncTax";

interface ColumnDef {
  id: ColumnId;
  label: string;
  required: boolean;
  defaultVisible: boolean;
}

const INVOICE_BILL_COLUMNS = [
  { id: "billNumber", label: "Bill No.", required: true },
  { id: "status", label: "Status", required: false },
  { id: "supplier", label: "Supplier", required: false },
  { id: "reference", label: "Reference", required: false },
  { id: "date", label: "Date", required: false },
  { id: "total", label: "Total", required: true },
  { id: "due", label: "Due", required: false },
  { id: "xero", label: "Xero", required: false },
];

const ALL_COLUMNS: ColumnDef[] = [
  { id: "name", label: "Name", required: true, defaultVisible: true },
  { id: "description", label: "Description", required: false, defaultVisible: true },
  { id: "tax", label: "Tax", required: false, defaultVisible: true },
  { id: "account", label: "Xero Account", required: false, defaultVisible: true },
  { id: "tracking", label: "Xero Tracking", required: false, defaultVisible: true },
  { id: "contractTotal", label: "Contract Total", required: false, defaultVisible: true },
  { id: "remaining", label: "Remaining", required: false, defaultVisible: true },
  { id: "claimPercent", label: "Claim %", required: true, defaultVisible: true },
  { id: "claimAmount", label: "Claim $", required: true, defaultVisible: true },
  { id: "amountExTax", label: "Ex Tax", required: false, defaultVisible: false },
  { id: "amountTax", label: "Tax", required: false, defaultVisible: false },
  { id: "amountIncTax", label: "Inc Tax", required: false, defaultVisible: true },
];

interface ColumnConfig {
  id: ColumnId;
  visible: boolean;
  order: number;
}

function defaultColumnConfig(): ColumnConfig[] {
  return ALL_COLUMNS.map((col, i) => ({
    id: col.id,
    visible: col.defaultVisible,
    order: i,
  }));
}

// A saved config is a snapshot of the columns that existed the day the invoice
// was last saved. Returning it verbatim meant any column added to ALL_COLUMNS
// afterwards was simply absent, `isColVisible` read the absence as "hidden", and
// the picker couldn't rescue it either (toggleColumn only maps over entries that
// are already there) — which is how invoices predating the Xero Account/Tax/
// Tracking columns ended up unable to ever show them, and so unable to push.
// Reconcile instead: keep the visibility and order the user chose for columns
// they have seen, splice unseen ones in at their canonical neighbour, and drop
// ids that no longer exist.
function mergeColumnConfig(saved: any[]): ColumnConfig[] {
  if (!saved || !Array.isArray(saved) || saved.length === 0) return defaultColumnConfig();

  const canonicalIndex = new Map(ALL_COLUMNS.map((c, i) => [c.id, i] as const));
  const byId = new Map<ColumnId, ColumnConfig>();
  for (const entry of saved) {
    const id = entry?.id as ColumnId;
    if (!canonicalIndex.has(id) || byId.has(id)) continue;
    byId.set(id, { id, visible: !!entry.visible, order: Number(entry.order) || 0 });
  }
  if (byId.size === 0) return defaultColumnConfig();

  const ordered = Array.from(byId.values())
    .sort((a, b) => a.order - b.order)
    .map((c) => c.id);

  for (const col of ALL_COLUMNS) {
    if (byId.has(col.id)) continue;
    // Anchor on the nearest preceding canonical column that survived, so a new
    // column lands where it was designed to sit rather than tacked on the end.
    let insertAt = 0;
    for (let i = canonicalIndex.get(col.id)! - 1; i >= 0; i--) {
      const at = ordered.indexOf(ALL_COLUMNS[i].id);
      if (at >= 0) { insertAt = at + 1; break; }
    }
    ordered.splice(insertAt, 0, col.id);
    byId.set(col.id, { id: col.id, visible: col.defaultVisible, order: 0 });
  }

  return ordered.map((id, i) => ({ ...byId.get(id)!, order: i }));
}

// ─── Form schema ─────────────────────────────────────────────────────────────

const invoiceFormSchema = z.object({
  invoiceNumber: z.string().optional(),
  projectId: z.string().min(1, "Project is required"),
  name: z.string().min(1, "Name is required"),
  invoiceDate: z.date(),
  dueDate: z.date().optional(),
  introductionText: z.string().optional(),
  closingText: z.string().optional(),
  markupPercent: z.number().optional(),
  // The schedule item whose finish triggers this claim (see schema).
  scheduleItemId: z.string().nullable().optional(),
});

const paymentFormSchema = z.object({
  amount: z.number().min(0.01, "Amount is required"),
  paymentDate: z.date(),
  paymentMethod: z
    .enum(["Bank Transfer", "Credit Card", "Cash", "Cheque", "Other"])
    .optional(),
  reference: z.string().optional(),
  notes: z.string().optional(),
});

type InvoiceFormData = z.infer<typeof invoiceFormSchema>;
type PaymentFormData = z.infer<typeof paymentFormSchema>;

// ─── Custom line type ─────────────────────────────────────────────────────────

type CustomLine = {
  id?: string;
  name: string;
  description: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  taxable: boolean;
  sortOrder: number;
  unit?: string;
  costCodeId?: string | null;
  xeroAccountCode?: string | null;
  /** Xero sales TaxType. Null on lines saved before 0151 — `taxable` decides. */
  xeroTaxType?: string | null;
};

// ─── Contract claim row ───────────────────────────────────────────────────────

type ContractClaimRow = {
  id: string;
  name: string;
  description: string;
  claimPercent: number;
};

// ─── Variation claim state ─────────────────────────────────────────────────────

type ClaimState = Record<string, number>; // variationId/allowanceId -> claimPercent (0-100)

// ─── Component ────────────────────────────────────────────────────────────────

function ClientInvoiceDetailInner() {
  const { id, invoiceId, projectId: projectIdFromParams } = useParams<{
    id?: string;
    invoiceId?: string;
    projectId?: string;
  }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { user } = useAuth();

  const effectiveInvoiceId = invoiceId || id;
  const isEditMode = !!(effectiveInvoiceId && effectiveInvoiceId !== "new");

  // ── core state ──────────────────────────────────────────────────────────────
  const [customLines, setCustomLines] = useState<CustomLine[]>([]);
  const [invoiceAttachments, setInvoiceAttachments] = useState<ClientInvoiceAttachment[]>([]);
  const [selectedEstimateId, setSelectedEstimateId] = useState<string>("");
  const [selectedVariationIds, setSelectedVariationIds] = useState<string[]>([]);
  const [selectedBillIds, setSelectedBillIds] = useState<string[]>([]);
  const [selectedTimesheetIds, setSelectedTimesheetIds] = useState<string[]>([]);
  const [selectedSelectionOptionIds, setSelectedSelectionOptionIds] = useState<string[]>([]);
  const [invoiceType, setInvoiceType] = useState<"progress_payments" | "cost_plus">("progress_payments");
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [xeroPushing, setXeroPushing] = useState(false);
  const [sendToXero, setSendToXero] = useState(false);
  const [xeroLinkModalOpen, setXeroLinkModalOpen] = useState(false);
  const [xeroUnmappedClientName, setXeroUnmappedClientName] = useState("");
  const xeroRetryRef = useRef<(() => Promise<void>) | null>(null);

  // ── new UI state ─────────────────────────────────────────────────────────────
  const [introCollapsed, setIntroCollapsed] = useState(true);
  const [closingCollapsed, setClosingCollapsed] = useState(true);
  const [termsCollapsed, setTermsCollapsed] = useState(true);
  const [attachmentsCollapsed, setAttachmentsCollapsed] = useState(true);
  const [termsAndConditions, setTermsAndConditions] = useState<string>("");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const [invoiceNumberOverride, setInvoiceNumberOverride] = useState(false);
  const [variationsModalOpen, setVariationsModalOpen] = useState(false);
  const [allowancesModalOpen, setAllowancesModalOpen] = useState(false);
  const [selectedAllowanceIds, setSelectedAllowanceIds] = useState<string[]>([]);
  const [variationClaims, setVariationClaims] = useState<ClaimState>({});
  const [allowanceClaims, setAllowanceClaims] = useState<ClaimState>({});
  // Margin % on allowance lines. Null = the contract estimate's builder's margin.
  const [allowanceMarginPercent, setAllowanceMarginPercent] = useState<number | null>(null);
  // Per allowance line: whether the margin applies (default true).
  const [allowanceApplyMargin, setAllowanceApplyMargin] = useState<Record<string, boolean>>({});
  const [columnConfig, setColumnConfig] = useState<ColumnConfig[]>(defaultColumnConfig());
  const [showAmountsIncTax, setShowAmountsIncTax] = useState(true);
  const [contractClaimRows, setContractClaimRows] = useState<ContractClaimRow[]>([
    { id: crypto.randomUUID(), name: "", description: "", claimPercent: 0 },
  ]);
  const [columnPickerOpen, setColumnPickerOpen] = useState(false);
  const [dragOverId, setDragOverId] = useState<ColumnId | null>(null);
  const dragItem = useRef<ColumnId | null>(null);
  const [invoiceDateOpen, setInvoiceDateOpen] = useState(false);
  const [dueDateOpen, setDueDateOpen] = useState(false);
  const [dueDateCustom, setDueDateCustom] = useState(false);
  // Stored payment terms (shared/paymentTerms). Set = due date is always
  // invoice date + terms; null = custom due date as typed.
  const [paymentTerms, setPaymentTerms] = useState<string | null>(null);
  const termsTouched = useRef(false);
  const [billsModalOpen, setBillsModalOpen] = useState(false);
  const [labourModalOpen, setLabourModalOpen] = useState(false);
  const [selectionsModalOpen, setSelectionsModalOpen] = useState(false);
  const [billsSearch, setBillsSearch] = useState("");
  const [labourSearch, setLabourSearch] = useState("");
  const [selectionsSearch, setSelectionsSearch] = useState("");
  const [labourDisplayMode, setLabourDisplayMode] = useState<"individual" | "by_user" | "by_date" | "single">("individual");
  const [labourBreakByCostCode, setLabourBreakByCostCode] = useState(false);
  const [labourFilterUser, setLabourFilterUser] = useState("all");
  const [labourFilterStatus, setLabourFilterStatus] = useState("all");
  const [labourFilterCostCode, setLabourFilterCostCode] = useState("all");
  const [labourFilterLabel, setLabourFilterLabel] = useState("all");
  const [labourSortCol, setLabourSortCol] = useState<string>("date");
  const [labourSortDir, setLabourSortDir] = useState<"asc" | "desc">("asc");
  // Bills modal state
  const [billsSortCol, setBillsSortCol] = useState<string>("date");
  const [billsSortDir, setBillsSortDir] = useState<"asc" | "desc">("desc");
  const [billsColPickerOpen, setBillsColPickerOpen] = useState(false);
  const [billsColConfig, setBillsColConfig] = useState<{ id: string; visible: boolean }[]>(() => {
    try {
      const saved = localStorage.getItem("invoice-bills-col-v1");
      if (saved) return JSON.parse(saved);
    } catch {}
    return [
      { id: "billNumber", visible: true },
      { id: "status", visible: true },
      { id: "supplier", visible: true },
      { id: "reference", visible: false },
      { id: "date", visible: true },
      { id: "total", visible: true },
      { id: "due", visible: false },
      { id: "xero", visible: false },
    ];
  });
  const [customLineColPickerOpen, setCustomLineColPickerOpen] = useState(false);
  // Per-line Xero overrides for the non-custom sources, keyed by
  // lineAccountKey(). The breakdown is rebuilt from source data on every
  // render, so an override cannot live on the derived line — it is keyed by the
  // line's stable identity and persisted on the invoice. An absent field means
  // "company default account, GST charged, project's own tracking option".
  type LineXeroOverride = {
    account?: string | null;
    /** Xero TaxType, e.g. OUTPUT ("GST on Income") or EXEMPTOUTPUT. */
    taxType?: string;
    taxable?: boolean;
    tracking?: Record<string, string>;
  };
  // Only a GST-bearing sales rate adds 10%; every other rate is 0%.
  const GST_BEARING_TAX_TYPES = GST_BEARING_SALES_TAX_TYPES;
  const [lineXeroOverrides, setLineXeroOverrides] = useState<Record<string, LineXeroOverride>>({});
  const [modalBillIds, setModalBillIds] = useState<string[]>([]);
  const [modalTimesheetIds, setModalTimesheetIds] = useState<string[]>([]);
  const [modalSelectionOptionIds, setModalSelectionOptionIds] = useState<string[]>([]);

  // ── queries ──────────────────────────────────────────────────────────────────
  const { data: xeroStatus } = useQuery<{
    connected: boolean;
    trackingCategory1Id?: string;
    trackingCategory2Id?: string;
  }>({
    queryKey: ["/api/xero/status"],
  });

  // T004: PDF + email state
  const [invoicePdfGenerating, setInvoicePdfGenerating] = useState(false);
  const [invoicePreviewOpen, setInvoicePreviewOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [invoiceSendModalOpen, setInvoiceSendModalOpen] = useState(false);
  const [invoiceSendData, setInvoiceSendData] = useState<{
    lineItems: Array<{ label: string; description?: string | null; claimPct?: number | null; amountExTax: number; gst: number; amountIncTax: number }>;
    subtotalCents: number;
    gstCents: number;
    totalCents: number;
    paidCents: number;
    balanceDueCents: number;
    initialSubject: string;
    initialBody: string;
  } | null>(null);

  const { data: companyInfo } = useQuery<{ id: string; name: string; abn?: string; phone?: string; email?: string; logo?: string }>({
    queryKey: ["/api/company"],
  });

  const { data: companySettings } = useQuery<{ termsAndConditions?: string; termsTemplates?: Array<{ id: string; name: string; content: string }>; companyName?: string; address?: string; clientInvoiceDefaultXeroAccount?: string | null; clientInvoiceDefaultXeroTaxType?: string | null; brandColor?: string; documentStyle?: string; logoUrl?: string; paymentDetails?: string | null }>({
    queryKey: ["/api/company-settings"],
  });
  const logoUrl = companySettings?.logoUrl
    ? (companySettings.logoUrl.startsWith("http") ? companySettings.logoUrl : `${window.location.origin}${companySettings.logoUrl}`)
    : undefined;
  const docStyle = (companySettings?.documentStyle as "style1" | "style2" | undefined) || "style1";

  const { data: xeroAccounts = [] } = useQuery<Array<{ code: string; name: string; type: string; accountId: string }>>({
    queryKey: ["/api/xero/accounts?kind=revenue"],
  });

  const { data: xeroTaxRates = [] } = useQuery<Array<{ taxType: string; name: string }>>({
    queryKey: ["/api/xero/tax-rates"],
    enabled: !!xeroStatus?.connected,
  });
  // The rates the Tax dropdowns offer: the org's own, else the two every AU org has.
  const taxRateOptions = xeroTaxRates.length > 0 ? xeroTaxRates : FALLBACK_SALES_TAX_RATES;
  const orgTaxTypes = xeroTaxRates.length > 0 ? xeroTaxRates.map((r) => r.taxType) : null;
  // Any rate (saved, legacy "NONE", company default) mapped onto one this org
  // actually has, keeping its GST / no-GST meaning — so a dropdown never shows
  // blank and the snapshot never carries a rate Xero will reject.
  const validTaxType = (t: string) =>
    resolveSalesLineTaxType({ taxType: t, taxable: GST_BEARING_TAX_TYPES.has(t) }, orgTaxTypes);
  // What a line starts on: the company default (Settings → Xero), else GST on Income.
  const defaultLineTaxType = validTaxType(companySettings?.clientInvoiceDefaultXeroTaxType || "OUTPUT");
  const gstFreeTaxType = pickGstFreeSalesTaxType(orgTaxTypes);

  const { data: xeroTrackingCategories = [] } = useQuery<Array<{
    trackingCategoryId: string;
    name: string;
    options: Array<{ trackingOptionId: string; name: string }>;
  }>>({
    queryKey: ["/api/xero/tracking-categories"],
    enabled: !!xeroStatus?.connected,
  });

  const { data: invoice, isLoading: invoiceLoading } = useQuery<ClientInvoice>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}`],
    enabled: isEditMode,
  });

  // Xero-style view mode: once approved (and through sent / part-paid / paid /
  // cancelled) the invoice opens read-only and the Edit button unlocks it.
  // Screen-level only — the server still accepts edits, as Xero allows.
  const [editUnlocked, setEditUnlocked] = useState(false);
  const [xeroLinkOpen, setXeroLinkOpen] = useState(false);
  useEffect(() => { setEditUnlocked(false); }, [effectiveInvoiceId]);
  const isIssuedInvoice = !!invoice?.status && invoice.status !== "draft";
  const isViewOnly = isEditMode && isIssuedInvoice && !editUnlocked;

  const { data: existingCustomLines = [] } = useQuery<ClientInvoiceItem[]>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}/items`],
    enabled: isEditMode,
  });

  const { data: payments = [] } = useQuery<ClientInvoicePayment[]>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}/payments`],
    enabled: isEditMode,
  });

  const { data: linkedEstimates = [] } = useQuery<any[]>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}/estimates`],
    enabled: isEditMode,
  });

  const { data: linkedVariations = [] } = useQuery<any[]>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}/variations`],
    enabled: isEditMode,
  });

  const { data: linkedAllowances = [] } = useQuery<any[]>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}/allowances`],
    enabled: isEditMode,
  });

  const { data: linkedBills = [] } = useQuery<any[]>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}/bills`],
    enabled: isEditMode,
  });

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  const selectedProjectId = invoice?.projectId || projectIdFromParams || "";
  // The job's schedule items, for "Claim when".
  const { data: claimWhenItems = [], isLoading: claimWhenLoading } = useQuery<Array<{ id: string; name: string; type: string; endDate: string | null; actualEndDate: string | null }>>({
    queryKey: [`/api/projects/${selectedProjectId}/schedule-items`],
    enabled: !!selectedProjectId,
  });
  const claimWhenOptions = useMemo(
    () =>
      [...claimWhenItems]
        .sort((a, b) => String(a.endDate ?? "").localeCompare(String(b.endDate ?? "")))
        .map((i) => {
          const end = i.actualEndDate ?? i.endDate;
          return {
            value: i.id,
            label: i.name,
            description: end ? `Finishes ${format(new Date(end), "d MMM yyyy")}${i.type === "milestone" ? " · milestone" : ""}` : undefined,
          };
        }),
    [claimWhenItems],
  );

  const { data: currentProject } = useQuery<Project>({
    queryKey: [`/api/projects/${selectedProjectId}`],
    enabled: !!selectedProjectId,
  });

  // Live original contract price (inc-GST cents) computed from the selected
  // estimate. While the estimate is "approved" this tracks edits; once it is
  // marked as Contract the estimate is locked so the value is effectively
  // frozen. Prefer this over the stamped project.contractPrice snapshot.
  const { data: contractMetrics } = useQuery<{ originalContractPriceIncGstCents: number }>({
    queryKey: ["/api/projects", selectedProjectId, "contract-metrics"],
    queryFn: () =>
      fetch(`/api/projects/${selectedProjectId}/contract-metrics`, { credentials: "include" }).then((r) => r.json()),
    enabled: !!selectedProjectId,
  });

  const { data: clientContact } = useQuery<Contact>({
    queryKey: [`/api/contacts/${(currentProject as any)?.clientId}`],
    enabled: !!(currentProject as any)?.clientId,
  });

  // ── payment terms ──────────────────────────────────────────────────────────
  // The picker lists the company's terms (Settings → Payment Terms), else the
  // standard set. A new invoice — or a draft with no terms and no due date —
  // starts on the client's terms, else the company's invoice default (the
  // server applies the same default when an invoice is created elsewhere).
  const { data: termsOptions = [] } = useQuery<Array<{ id: string; name: string; dueValue: number; dueType: string; isInvoiceDefault: boolean; isActive: boolean }>>({
    queryKey: ["/api/payment-terms-options"],
  });
  const termsChoices: Array<{ label: string; terms: string }> = useMemo(() => {
    const active = termsOptions.filter((o) => o.isActive !== false);
    return active.length
      ? active.map((o) => ({ label: o.name, terms: termsFromOption(o) }))
      : PAYMENT_TERMS_OPTIONS.map((o) => ({ label: o.label, terms: o.value }));
  }, [termsOptions]);
  const defaultTerms = useMemo((): string | null => {
    const stored = ((clientContact as any)?.paymentTerms ?? "").trim();
    if (stored && stored !== "__none__") {
      const opt = termsOptions.find((o) => o.name.trim().toLowerCase() === stored.toLowerCase());
      if (opt) return termsFromOption(opt);
      if (parsePaymentTerms(stored).kind !== "unknown") return stored;
    }
    const def = termsOptions.find((o) => o.isInvoiceDefault && o.isActive !== false);
    return def ? termsFromOption(def) : null;
  }, [clientContact, termsOptions]);
  const termsLabel = (t: string | null) =>
    !t ? null : termsChoices.find((c) => c.terms === t)?.label ?? describePaymentTerms(t) ?? t;
  /** The due date these terms give for this invoice date (a local Date for the form). */
  const dueFor = (invoiceDate: Date | undefined, t: string | null): Date | null => {
    const key = toDateKey(invoiceDate ?? null);
    const due = key ? dueKeyFromTerms(key, t) : null;
    if (!due) return null;
    const { year, month, day } = parseKey(due);
    return new Date(year, month - 1, day);
  };

  const { data: estimates = [] } = useQuery<Estimate[]>({
    queryKey: [`/api/estimates?projectId=${selectedProjectId}`],
    enabled: !!selectedProjectId,
  });

  // Allowance actuals. The contract price already includes each allowance, so
  // an allowance line on an invoice charges the DIFFERENCE (actual − allowance,
  // cents inc GST) — the same `variance` the variation import uses — never the
  // allowance amount itself.
  const { data: projectAllowances = [], isSuccess: projectAllowancesReady } = useQuery<ProjectAllowancesResponse, Error, any[]>({
    queryKey: [`/api/projects/${selectedProjectId}/allowances`],
    select: allowanceRows,
    enabled: !!selectedProjectId,
  });
  const allowanceVarianceCents = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of Array.isArray(projectAllowances) ? projectAllowances : []) {
      const id = a?.item?.id;
      if (!id) continue;
      m.set(id, a.variance ?? (a.actualCost || 0) - (a.item?.priceIncTax || 0));
    }
    return m;
  }, [projectAllowances]);

  const { data: variations = [], isLoading: variationsLoading } = useQuery<Variation[]>({
    queryKey: [`/api/variations?projectId=${selectedProjectId}`],
    enabled: !!selectedProjectId,
  });

  const { data: projectInvoices = [] } = useQuery<ClientInvoice[]>({
    queryKey: ["/api/client-invoices", selectedProjectId],
    queryFn: () =>
      fetch(`/api/client-invoices?projectId=${selectedProjectId}`, { credentials: "include" })
        .then((r) => r.json())
        // A failed request answers with an error object, not a list. Without this
        // the page white-screens on `.filter` and blames the client.
        .then((d) => (Array.isArray(d) ? d : [])),
    enabled: !!selectedProjectId,
  });

  // Cross-invoice claim links for this project. Used to true up the CLOSING
  // claim (the one whose cumulative claim across all invoices reaches 100%) so
  // percentage-based progress claims reconcile to the contract to the penny
  // instead of leaving a phantom rounding cent. claimPercent here is what each
  // OTHER invoice has billed for the same variation/allowance line.
  const { data: projectInvoiceVariations = [], isSuccess: invoiceVariationsLoaded } = useQuery<Array<{ variationId: string; invoiceId: string; invoiceNumber: string | null; claimPercent: number }>>({
    queryKey: ["/api/invoice-variations/by-project", selectedProjectId],
    queryFn: () => fetch(`/api/invoice-variations/by-project?projectId=${selectedProjectId}`, { credentials: "include" }).then(r => r.json()),
    enabled: !!selectedProjectId,
  });

  const { data: projectInvoiceAllowances = [] } = useQuery<Array<{ estimateItemId: string; invoiceId: string; claimPercent: number }>>({
    queryKey: ["/api/invoice-allowances/by-project", selectedProjectId],
    queryFn: () => fetch(`/api/invoice-allowances/by-project?projectId=${selectedProjectId}`, { credentials: "include" }).then(r => r.json()),
    enabled: !!selectedProjectId,
  });

  const { data: bills = [], isLoading: billsLoading } = useQuery<Bill[]>({
    queryKey: [`/api/bills?projectId=${selectedProjectId}`],
    enabled: !!selectedProjectId,
  });

  const { data: projectTimesheets = [], isLoading: timesheetsLoading } = useQuery<any[]>({
    // context: labour is priced into this claim, so it needs the totals.
    queryKey: [`/api/projects/${selectedProjectId}/timesheets?context=invoice`],
    enabled: !!selectedProjectId && invoiceType === "cost_plus",
  });

  const { data: invoiceableSelections = [], isLoading: selectionsLoading } = useQuery<any[]>({
    queryKey: [`/api/projects/${selectedProjectId}/selection-options/invoiceable`],
    enabled: !!selectedProjectId && invoiceType === "cost_plus",
  });

  const { data: linkedTimesheets = [] } = useQuery<any[]>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}/timesheets`],
    enabled: isEditMode,
  });

  const { data: linkedSelections = [] } = useQuery<any[]>({
    queryKey: [`/api/client-invoices/${effectiveInvoiceId}/selections`],
    enabled: isEditMode,
  });

  const { data: users = [] } = useQuery<any[]>({
    queryKey: ["/api/users"],
  });

  const { data: costCodes = [] } = useQuery<any[]>({
    queryKey: ["/api/cost-codes"],
  });

  const { data: estimateItems = [], isLoading: estimateItemsLoading } = useQuery<EstimateItem[]>({
    queryKey: [`/api/estimates/${selectedEstimateId}/items`],
    enabled: !!selectedEstimateId,
  });

  // Fetch auto-generated invoice number
  const { data: nextNumberData } = useQuery<{ invoiceNumber: string }>({
    queryKey: [`/api/client-invoices/next-number`, selectedProjectId],
    queryFn: async () => {
      if (!selectedProjectId) return { invoiceNumber: "" };
      const res = await fetch(
        `/api/client-invoices/next-number?projectId=${selectedProjectId}`,
        { credentials: "include" }
      );
      if (!res.ok) return { invoiceNumber: "" };
      return res.json();
    },
    enabled: !!selectedProjectId && !isEditMode,
  });

  // ── form ──────────────────────────────────────────────────────────────────────
  const form = useForm<InvoiceFormData>({
    resolver: zodResolver(invoiceFormSchema),
    defaultValues: {
      invoiceNumber: "",
      projectId: "",
      name: "",
      invoiceDate: new Date(),
      dueDate: undefined,
      introductionText: "",
      closingText: "",
      markupPercent: undefined,
      scheduleItemId: null,
    },
  });

  const paymentForm = useForm<PaymentFormData>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: {
      amount: 0,
      paymentDate: new Date(),
      paymentMethod: "Bank Transfer",
      reference: "",
      notes: "",
    },
  });

  // ── effects ───────────────────────────────────────────────────────────────────

  // Start a blank invoice on the default terms (see defaultTerms).
  useEffect(() => {
    if (termsTouched.current || paymentTerms || !defaultTerms) return;
    const blank = !isEditMode || (!!invoice && invoice.status === "draft" && !(invoice as any).paymentTerms && !invoice.dueDate);
    if (blank) setPaymentTerms(defaultTerms);
  }, [defaultTerms, isEditMode, invoice, paymentTerms]);

  // Terms set = due date follows the invoice date (and the server re-derives
  // it on save, including when the schedule moves the invoice date).
  const watchedInvoiceDate = form.watch("invoiceDate");
  useEffect(() => {
    if (isViewOnly) return;
    const due = dueFor(watchedInvoiceDate, paymentTerms);
    if (!due) return;
    const cur = form.getValues("dueDate");
    if (!cur || toDateKey(cur) !== toDateKey(due)) form.setValue("dueDate", due, { shouldDirty: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedInvoiceDate?.getTime?.(), paymentTerms, isViewOnly]);

  useEffect(() => {
    if (invoice && isEditMode) {
      form.reset({
        invoiceNumber: invoice.invoiceNumber || "",
        projectId: invoice.projectId,
        name: invoice.name,
        invoiceDate: invoice.invoiceDate ? new Date(invoice.invoiceDate) : new Date(),
        dueDate: invoice.dueDate ? new Date(invoice.dueDate) : undefined,
        introductionText: invoice.introductionText || "",
        closingText: invoice.closingText || "",
        markupPercent: invoice.markupPercent || undefined,
        scheduleItemId: (invoice as any).scheduleItemId ?? null,
      });
      setAllowanceMarginPercent((invoice as any).allowanceMarginPercent ?? null);
      if (!termsTouched.current) setPaymentTerms((invoice as any).paymentTerms ?? null);
      // Restore column config
      if ((invoice as any).columnConfig) {
        setColumnConfig(mergeColumnConfig((invoice as any).columnConfig));
      }
      if ((invoice as any).showAmountsIncTax !== undefined) {
        setShowAmountsIncTax((invoice as any).showAmountsIncTax);
      }
      setTermsAndConditions((invoice as any).termsAndConditions || "");
      const files = (invoice as any).attachments;
      if (Array.isArray(files)) setInvoiceAttachments(files as ClientInvoiceAttachment[]);
      if ((invoice as any).contractClaimRows && Array.isArray((invoice as any).contractClaimRows)) {
        setContractClaimRows((invoice as any).contractClaimRows as ContractClaimRow[]);
      }
      const overrides = (invoice as any).lineXeroOverrides;
      if (overrides && typeof overrides === "object" && !Array.isArray(overrides)) {
        setLineXeroOverrides(overrides as Record<string, LineXeroOverride>);
      }
      // Open intro/closing if they have content
      if (invoice.introductionText) setIntroCollapsed(false);
      if (invoice.closingText) setClosingCollapsed(false);
      // Restore sendToXero toggle from persisted value
      setSendToXero(!!invoice.sendToXero);
    }
  }, [invoice, isEditMode, form]);

  useEffect(() => {
    if (existingCustomLines.length > 0 && isEditMode) {
      setCustomLines(
        existingCustomLines.map((item) => ({
          id: item.id,
          name: (item as any).name || "",
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice / 100,
          totalPrice: item.totalPrice / 100,
          taxable: item.taxable,
          sortOrder: item.sortOrder,
          unit: (item as any).unit || "unit",
          costCodeId: (item as any).costCodeId || null,
          xeroAccountCode: (item as any).xeroAccountCode || null,
          xeroTaxType: (item as any).xeroTaxType || null,
        }))
      );
    }
  }, [existingCustomLines, isEditMode]);

  useEffect(() => {
    if (!isEditMode && projects.length > 0) {
      const projectIdToUse = projectIdFromParams || projects[0]?.id;
      if (projectIdToUse) {
        form.setValue("projectId", projectIdToUse);
        form.setValue("name", `Invoice ${format(new Date(), "MMM yyyy")}`);
      }
    }
  }, [projects, isEditMode, form, projectIdFromParams]);

  // Auto-fill invoice number on new invoice
  useEffect(() => {
    if (!isEditMode && nextNumberData?.invoiceNumber && !invoiceNumberOverride) {
      form.setValue("invoiceNumber", nextNumberData.invoiceNumber);
    }
  }, [nextNumberData, isEditMode, invoiceNumberOverride, form]);

  useEffect(() => {
    if (linkedEstimates.length > 0) {
      setSelectedEstimateId(linkedEstimates[0].estimateId);
    } else if (estimates.length > 0) {
      setSelectedEstimateId(estimates[0].id);
    }
  }, [linkedEstimates, estimates]);

  useEffect(() => {
    if (linkedVariations.length > 0 && isEditMode) {
      setSelectedVariationIds(linkedVariations.map((v: any) => v.variationId));
      const claims: ClaimState = {};
      linkedVariations.forEach((v: any) => {
        claims[v.variationId] = v.claimPercent ?? 100;
      });
      setVariationClaims(claims);
    }
  }, [linkedVariations, isEditMode]);

  useEffect(() => {
    if (linkedAllowances.length > 0 && isEditMode) {
      setSelectedAllowanceIds(linkedAllowances.map((a: any) => a.estimateItemId));
      const claims: ClaimState = {};
      const applies: Record<string, boolean> = {};
      linkedAllowances.forEach((a: any) => {
        claims[a.estimateItemId] = a.claimPercent ?? 100;
        applies[a.estimateItemId] = a.applyMargin ?? true;
      });
      setAllowanceClaims(claims);
      setAllowanceApplyMargin(applies);
    }
  }, [linkedAllowances, isEditMode]);

  useEffect(() => {
    if (linkedBills.length > 0 && isEditMode) {
      setSelectedBillIds(linkedBills.map((b: any) => b.billId));
    }
  }, [linkedBills, isEditMode]);

  useEffect(() => {
    if (linkedTimesheets.length > 0 && isEditMode) {
      setSelectedTimesheetIds(linkedTimesheets.map((t: any) => t.timesheetId));
    }
  }, [linkedTimesheets, isEditMode]);

  useEffect(() => {
    if (linkedSelections.length > 0 && isEditMode) {
      setSelectedSelectionOptionIds(linkedSelections.map((s: any) => s.selectionOptionId));
    }
  }, [linkedSelections, isEditMode]);

  // initialise invoiceType from project or from existing invoice
  useEffect(() => {
    if (isEditMode && invoice) {
      setInvoiceType((invoice.invoicingMethod as any) || "progress_payments");
    } else if (!isEditMode && currentProject) {
      setInvoiceType((currentProject.invoicingMethod as any) || "progress_payments");
    }
  }, [invoice, currentProject, isEditMode]);


  // ── helpers ───────────────────────────────────────────────────────────────────

  const getAllowanceItems = () =>
    estimateItems.filter((item) => item.allowance && item.allowance !== "None");

  const getSelectedVariations = () =>
    variations.filter((v) => selectedVariationIds.includes(v.id));

  const getSelectedAllowanceItems = () =>
    getAllowanceItems().filter((item) => selectedAllowanceIds.includes(item.id));

  const getSelectedBills = () => bills.filter((b) => selectedBillIds.includes(b.id));

  const getSelectedTimesheets = () =>
    projectTimesheets.filter((t: any) => selectedTimesheetIds.includes(t.id));

  const expandByCostCode = (timesheets: any[]): any[] => {
    if (!labourBreakByCostCode) return timesheets;
    return timesheets.flatMap((t: any) => {
      const splits: any[] = t.costCodeSplits || [];
      if (splits.length === 0) return [t];
      return splits.map((s: any) => ({
        ...t,
        _splitId: s.id,
        costCodeId: s.costCodeId,
        duration: s.duration,
        hourlyRate: s.hourlyRate,
        total: s.total,
        _isSplit: true,
      }));
    });
  };

  const getSelectedSelectionOptions = () =>
    invoiceableSelections.filter((o: any) => selectedSelectionOptionIds.includes(o.id));

  const getUserName = (userId: string) => {
    const u = users.find((u: any) => u.id === userId);
    if (!u) return "Unknown";
    return u.name || u.firstName ? `${u.firstName || ""} ${u.lastName || ""}`.trim() : u.email || "Unknown";
  };

  // ── calculations ───────────────────────────────────────────────────────────────

  // Always the original-contract snapshot from the approved estimate. This is
  // the "Contract" base used to compute the contract-claim rows in this
  // invoice (e.g. progress payments). Variations are claimed in their own
  // section below, so this MUST NOT be the revised contract price — using
  // revised here would double-count approved variations on the invoice.
  // Surfaces that need the revised total (Project Total panel, project header)
  // call /api/projects/:id/contract-metrics or use useProjectMetrics.
  // Progress claims are only available once the project HAS a contract
  // estimate (status "contract") — there is nothing to claim against before
  // that. Was: only when the SELECTED estimate happened to be the contract.
  const hasContractEstimate = !!findContractEstimate(estimates as any[]);

  // Contract price for claims:
  // - DRAFT invoices read the LIVE original contract price (computed from the
  //   contract estimate) so claims track estimate edits until the invoice is sent.
  // - SENT/PAID invoices read the price stamped into lockedContractPrice at
  //   send time (server-side), so a later estimate edit can never silently
  //   change an invoice the client has already received.
  const getEffectiveContractPrice = () => {
    if (invoice && invoice.status !== "draft" && invoice.lockedContractPrice != null) {
      return invoice.lockedContractPrice;
    }
    // No contract estimate = no contract price (Jed, 2026-12-07). Was: fell
    // back to projects.contractPrice, the working estimate's cached total.
    return contractMetrics?.originalContractPriceIncGstCents ?? null;
  };

  // True when the live contract price has drifted from what this (sent)
  // invoice was locked at — surfaced as a warning banner in the claims section.
  const contractPriceDrifted =
    !!invoice &&
    invoice.status !== "draft" &&
    invoice.lockedContractPrice != null &&
    contractMetrics?.originalContractPriceIncGstCents != null &&
    contractMetrics.originalContractPriceIncGstCents !== invoice.lockedContractPrice;

  // ── Closing-claim true-up ─────────────────────────────────────────────────
  // Progress claims are percentage-based and each row is rounded to the nearest
  // cent independently, so several claims that together cover 100% of a line can
  // fail to add back up to the line total (a phantom rounding cent). The claim
  // that CLOSES OUT a line — i.e. the cumulative claim across all of the
  // project's invoices reaches 100% — trues up to the exact remaining balance
  // instead of its own independently-rounded percentage, so the invoices always
  // reconcile to the contract (and to each variation/allowance) to the penny.
  const CLAIM_CLOSE_TOL = 0.005; // percentage-point tolerance for "reaches 100%"

  const baseContractCents = getEffectiveContractPrice() ?? 0;

  // A saved draft with no live contract price (no estimate marked Contract —
  // e.g. a revision is only "approved") keeps the contract amounts it was
  // SAVED with instead of re-pricing every claim to $0 — shared/invoiceSavedContract.
  // Claim rows are read-only meanwhile: there's no price to re-price them against.
  const savedContractRowCentsMap =
    !!invoice && invoice.status === "draft" && !baseContractCents
      ? savedContractRowCents(contractClaimRows, (invoice as any).lineBreakdown)
      : null;
  const showingSavedContract = !!savedContractRowCentsMap;

  // Percent + cents already billed for the contract on the OTHER invoices.
  const otherInvoicesUsedPercent = projectInvoices
    .filter(inv => inv.id !== effectiveInvoiceId)
    .reduce((sum, inv) => {
      const rows = (inv as any).contractClaimRows as Array<{ claimPercent: number }> | null;
      if (!rows || !Array.isArray(rows)) return sum;
      return sum + rows.reduce((s, r) => s + (r.claimPercent || 0), 0);
    }, 0);
  const otherInvoicesContractCents = projectInvoices
    .filter(inv => inv.id !== effectiveInvoiceId)
    .reduce((sum, inv) => {
      const rows = (inv as any).contractClaimRows as Array<{ claimPercent: number }> | null;
      if (!rows || !Array.isArray(rows)) return sum;
      return sum + rows.reduce((s, r) => s + Math.round((baseContractCents * (r.claimPercent || 0)) / 100), 0);
    }, 0);
  const remainingClaimPercent = Math.max(0, 100 - otherInvoicesUsedPercent);

  // Returns true when adding `thisPct` to `otherPct` first brings the cumulative
  // claim to 100% on THIS invoice (and the others have not already closed it).
  const isClosingClaim = (otherPct: number, thisPct: number) =>
    thisPct > 0 &&
    otherPct + thisPct >= 100 - CLAIM_CLOSE_TOL &&
    otherPct < 100 - CLAIM_CLOSE_TOL;

  // How much of each variation is ALREADY claimed on the project's OTHER
  // invoices — see shared/invoiceClaims.ts for why the guard is cumulative
  // percent rather than "is it linked anywhere".
  const otherInvoiceVariationClaims = useMemo(
    () => summariseClaimsElsewhere(projectInvoiceVariations, (r) => r.variationId, effectiveInvoiceId),
    [projectInvoiceVariations, effectiveInvoiceId],
  );

  // Claim percent still available for a variation on THIS invoice (0–100).
  const getVariationRemainingPercent = (variationId: string) =>
    remainingLineClaimPercent(otherInvoiceVariationClaims[variationId]);

  // Fully claimed elsewhere — nothing left to bill, so the picker locks it.
  const isVariationFullyClaimedElsewhere = (variationId: string) =>
    isFullyClaimedElsewhere(otherInvoiceVariationClaims[variationId]);

  // Per-row contract claim cents for THIS invoice. When this invoice closes the
  // contract, the rounding residual is absorbed into the last claimed row so the
  // rows and the total reconcile exactly to the remaining contract balance.
  const getContractClaimRowCents = (): Record<string, number> => {
    if (savedContractRowCentsMap) return { ...savedContractRowCentsMap };
    const result: Record<string, number> = {};
    contractClaimRows.forEach(r => {
      result[r.id] = baseContractCents
        ? Math.round((baseContractCents * (r.claimPercent || 0)) / 100)
        : 0;
    });
    if (!baseContractCents) return result;
    const thisPercent = contractClaimRows.reduce((s, r) => s + (r.claimPercent || 0), 0);
    if (isClosingClaim(otherInvoicesUsedPercent, thisPercent)) {
      const target = baseContractCents - otherInvoicesContractCents;
      const summed = contractClaimRows.reduce((s, r) => s + result[r.id], 0);
      const delta = target - summed;
      if (delta !== 0) {
        const lastClaimed = [...contractClaimRows].reverse().find(r => (r.claimPercent || 0) > 0);
        if (lastClaimed) result[lastClaimed.id] += delta;
      }
    }
    return result;
  };

  const calculateContractPrice = () => {
    const cents = getContractClaimRowCents();
    return contractClaimRows.reduce((sum, r) => sum + (cents[r.id] || 0), 0);
  };

  // Contract-claim cents for a single row (used by row display + PDF).
  const getContractRowCents = (rowId: string) => getContractClaimRowCents()[rowId] ?? 0;

  // "Create invoice" on an approved variation lands here with ?variationId=.
  // Added once, at whatever is left to claim.
  const seededVariation = useRef(false);
  useEffect(() => {
    if (isEditMode || seededVariation.current || !invoiceVariationsLoaded) return;
    const id = new URLSearchParams(window.location.search).get("variationId");
    const v = id ? variations.find((x) => x.id === id) : undefined;
    if (!v || v.status !== "approved") return;
    seededVariation.current = true;
    const left = getVariationRemainingPercent(v.id);
    if (left <= 0) return;
    setSelectedVariationIds((ids) => (ids.includes(v.id) ? ids : [...ids, v.id]));
    setVariationClaims((c) => ({ ...c, [v.id]: left }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode, variations, invoiceVariationsLoaded]);

  // Variation claim cents for THIS invoice, trued up when this invoice closes
  // out the variation (cumulative claim across invoices reaches 100%).
  const getVariationClaimCents = (variation: any): number => {
    const target = variation.totalAmount || 0;
    const thisPct = variationClaims[variation.id] ?? 100;
    const others = projectInvoiceVariations.filter(
      r => r.variationId === variation.id && r.invoiceId !== effectiveInvoiceId
    );
    const otherPct = others.reduce((s, r) => s + (r.claimPercent || 0), 0);
    if (isClosingClaim(otherPct, thisPct)) {
      const otherCents = others.reduce((s, r) => s + Math.round((target * (r.claimPercent || 0)) / 100), 0);
      return target - otherCents;
    }
    return Math.round((target * thisPct) / 100);
  };

  const calculateVariationsTotal = () =>
    getSelectedVariations().reduce((sum, v) => sum + getVariationClaimCents(v), 0);

  // Allowance claim cents for THIS invoice, trued up when this invoice closes
  // out the allowance (cumulative claim across invoices reaches 100%).
  // The contract estimate's builder's margin — what the contract price already
  // charged on top of each allowance.
  const contractAllowanceMargin = Number(
    (estimates.find((e) => e.id === selectedEstimateId) as any)?.projectMarkupPercent ?? 0,
  );
  const effectiveAllowanceMargin = allowanceMarginPercent ?? contractAllowanceMargin;
  const allowanceMarginApplies = (itemId: string) => allowanceApplyMargin[itemId] ?? true;

  // Full adjustment for an allowance (cents inc GST): the difference from the
  // allowance, plus margin when ticked. Positive = overrun charged, negative =
  // underspend credited. Margin applies both ways: the contract charged margin
  // on the whole allowance, so an underspend gives it back.
  const getAllowanceTargetCents = (item: any): number =>
    allowanceAdjustmentCents(
      allowanceVarianceCents.get(item.id) ?? 0,
      effectiveAllowanceMargin,
      allowanceMarginApplies(item.id),
    );

  const getAllowanceClaimCents = (item: any): number => {
    const target = getAllowanceTargetCents(item);
    const thisPct = allowanceClaims[item.id] ?? 100;
    const others = projectInvoiceAllowances.filter(
      r => r.estimateItemId === item.id && r.invoiceId !== effectiveInvoiceId
    );
    const otherPct = others.reduce((s, r) => s + (r.claimPercent || 0), 0);
    if (isClosingClaim(otherPct, thisPct)) {
      const otherCents = others.reduce((s, r) => s + Math.round((target * (r.claimPercent || 0)) / 100), 0);
      return target - otherCents;
    }
    return Math.round((target * thisPct) / 100);
  };

  const calculateAllowancesTotal = () =>
    getSelectedAllowanceItems().reduce((sum, item) => sum + getAllowanceClaimCents(item), 0);

  const calculateBillsTotal = () =>
    getSelectedBills().reduce((sum, b) => sum + billSubtotalCostExGstCents(b), 0);

  const calculateLabourTotal = () =>
    getSelectedTimesheets().reduce((sum, t: any) => sum + Math.round(Number(t.total) * 100), 0);

  const calculateSelectionsTotal = () =>
    getSelectedSelectionOptions().reduce((sum, o: any) => sum + (o.totalCost || 0), 0);

  const calculateCustomLinesSubtotal = () =>
    customLines.reduce((sum, item) => sum + item.totalPrice, 0);

  const calculateMarkup = () => {
    if (invoiceType === "cost_plus") {
      const markupPercent = form.watch("markupPercent") || 0;
      return (calculateBillsTotal() + calculateSelectionsTotal()) / 100 * (markupPercent / 100);
    }
    return 0;
  };

  const calculateSubtotal = () => {
    if (invoiceType === "progress_payments") {
      // contractPrice, variation totalAmount, and allowance priceIncTax are all stored inc-GST.
      // Divide by (1 + GST_RATE) to get the ex-GST base so calculateGST() doesn't double-count.
      const contract = calculateContractPrice() / 100 / (1 + GST_RATE);
      const vars = calculateVariationsTotal() / 100 / (1 + GST_RATE);
      const allowances = calculateAllowancesTotal() / 100 / (1 + GST_RATE);
      const custom = calculateCustomLinesSubtotal(); // user-entered dollar amounts are already ex-GST
      return contract + vars + allowances + custom;
    } else {
      return calculateLabourTotal() / 100 + calculateBillsTotal() / 100 + calculateSelectionsTotal() / 100 + calculateCustomLinesSubtotal();
    }
  };

  const addContractClaimRow = () => {
    if (contractClaimRows.length >= 5) return;
    setContractClaimRows((prev) => [
      ...prev,
      { id: crypto.randomUUID(), name: "", description: "", claimPercent: 0 },
    ]);
  };

  const updateContractClaimRow = (id: string, field: keyof ContractClaimRow, value: any) => {
    setContractClaimRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
  };

  const removeContractClaimRow = (id: string) => {
    setContractClaimRows((prev) => prev.filter((row) => row.id !== id));
  };

  // GST and grand total are derived from the per-line breakdown (defined just
  // below) so non-taxable custom lines carry no GST anywhere — footer, stored
  // totals, PDF, and Xero all agree by construction.
  const calculateGST = () => breakdownTotals(buildInvoiceLineBreakdown()).gstAmount / 100;

  const calculateTotal = () => breakdownTotals(buildInvoiceLineBreakdown()).totalAmount / 100;

  // ── Line breakdown snapshot ────────────────────────────────────────────────
  // The single per-line money source for the saved snapshot (`lineBreakdown`),
  // the stored header totals, the summary panel, and the PDF. Everything is
  // integer cents; ex + gst always equals inc on every line, so the header
  // totals derived from this can never drift from the lines — and the Xero
  // push (which materialises its line items from the saved snapshot) always
  // reconciles to the invoice total to the cent.
  type BreakdownLine = {
    source: "contract" | "variation" | "allowance" | "labour" | "bill" | "selection" | "markup" | "custom";
    description: string;
    amountExCents: number;
    gstCents: number;
    amountIncCents: number;
    taxable: boolean;
    accountCode?: string | null;
    taxType?: string;
    tracking?: Array<{ categoryId: string; optionId: string }>;
    // Editor-only extras — the save payload picks fields explicitly, so these
    // never reach the server. `accountKey` is the line's override identity;
    // custom lines use `custom#<index>` and write through to their own column.
    accountKey?: string;
    // PDF-only extras (stripped by the server's Zod schema on save)
    label?: string;
    pdfDescription?: string;
    claimPct?: number;
  };

  // Split an inc-GST cents amount into ex + gst (claims are stored inc GST).
  // A GST-free line is billed at its own amount with no GST inside it, so the
  // ex-GST figure is the amount itself and the invoice total drops by the GST.
  const splitInc = (incCents: number, taxable = true) => {
    if (!taxable) return { ex: incCents, gst: 0 };
    const ex = Math.round(incCents / (1 + GST_RATE));
    return { ex, gst: incCents - ex };
  };
  // GST on top of an ex-GST cents amount (cost-plus sources + custom lines).
  const gstOnEx = (exCents: number, taxable: boolean) =>
    taxable ? Math.round(exCents * GST_RATE) : 0;

  // Stable identity for a non-custom line, used to key its Xero account
  // override. `labour` and `markup` are single lines per invoice and so need
  // no id. Custom lines are excluded — they carry their own account column.
  // The project already answers the Jobs category — the push falls back to it,
  // so the cell should say so instead of reading as unset.
  const projectTrackingOptionName =
    ((currentProject as any)?.xeroTrackingOptionName as string | undefined) || undefined;

  const lineAccountKey = (source: BreakdownLine["source"], id?: string) =>
    id ? `${source}:${id}` : source;
  const overrideFor = (source: BreakdownLine["source"], id?: string): LineXeroOverride =>
    lineXeroOverrides[lineAccountKey(source, id)] ?? {};
  const accountFor = (source: BreakdownLine["source"], id?: string) =>
    overrideFor(source, id).account || null;
  // Lines charge GST unless explicitly marked otherwise. Marking a line GST-free
  // does not gross it up: the line's own amount is what the client pays, and the
  // GST inside it comes off the invoice total (same as custom lines already do).
  // A line with no rate of its own starts on the company default.
  const taxTypeForKey = (key: string) => {
    const o = lineXeroOverrides[key] ?? {};
    if (o.taxType) return validTaxType(o.taxType);
    return o.taxable === false ? gstFreeTaxType : defaultLineTaxType;
  };
  const taxTypeFor = (source: BreakdownLine["source"], id?: string) =>
    taxTypeForKey(lineAccountKey(source, id));
  // Custom lines keep their rate on their own row. Rows saved before 0151 have
  // only the GST flag, which decides between GST on Income and GST-free.
  const customTaxType = (line: CustomLine) =>
    line.xeroTaxType ? validTaxType(line.xeroTaxType) : line.taxable ? "OUTPUT" : gstFreeTaxType;
  const taxableFor = (source: BreakdownLine["source"], id?: string) =>
    GST_BEARING_TAX_TYPES.has(taxTypeFor(source, id));
  // Resolved tracking for a line: its own overrides, else the project's option
  // on the Jobs category, which is what every line used to get unconditionally.
  const trackingForKey = (key: string) => {
    const own = (lineXeroOverrides[key] ?? {}).tracking ?? {};
    const pairs = Object.entries(own).filter(([, optionId]) => !!optionId);
    if (pairs.length > 0) return pairs.map(([categoryId, optionId]) => ({ categoryId, optionId }));
    return undefined;
  };
  const trackingFor = (source: BreakdownLine["source"], id?: string) =>
    trackingForKey(lineAccountKey(source, id));

  // Write an override by the line's accountKey. Custom lines keep their account
  // and taxable flag on their own row; everything else goes into the map.
  const setXeroByKey = (key: string, patch: LineXeroOverride) => {
    if (key.startsWith("custom#")) {
      const index = Number(key.slice("custom#".length));
      setCustomLines((prev) =>
        prev.map((l, i) =>
          i === index
            ? {
                ...l,
                ...(patch.account !== undefined ? { xeroAccountCode: patch.account } : {}),
                ...(patch.taxable !== undefined ? { taxable: patch.taxable } : {}),
                // The rate decides the GST, so the flag follows it.
                ...(patch.taxType !== undefined
                  ? { xeroTaxType: patch.taxType, taxable: GST_BEARING_TAX_TYPES.has(patch.taxType) }
                  : {}),
              }
            : l,
        ),
      );
      // A custom line still needs somewhere to keep its tracking — only that.
      if (patch.tracking === undefined) return;
      patch = { tracking: patch.tracking };
    }
    setLineXeroOverrides((prev) => {
      const next: LineXeroOverride = { ...(prev[key] ?? {}), ...patch };
      if (patch.tracking !== undefined) {
        next.tracking = Object.fromEntries(
          Object.entries(patch.tracking).filter(([, v]) => !!v),
        );
        if (Object.keys(next.tracking).length === 0) delete next.tracking;
      }
      if (next.account === null || next.account === "") delete next.account;
      if (next.taxable === true) delete next.taxable;
      if (Object.keys(next).length === 0) {
        const { [key]: _dropped, ...rest } = prev;
        return rest;
      }
      return { ...prev, [key]: next };
    });
  };

  // Apply one field down every line in the breakdown.
  const setXeroForAll = (patch: LineXeroOverride) => {
    buildInvoiceLineBreakdown().forEach((l) => l.accountKey && setXeroByKey(l.accountKey, patch));
  };

  const buildInvoiceLineBreakdown = (): BreakdownLine[] => {
    const lines: BreakdownLine[] = [];

    if (invoiceType === "progress_payments") {
      const contractRowCents = getContractClaimRowCents();
      for (const row of contractClaimRows) {
        if ((!baseContractCents && !showingSavedContract) || !row.claimPercent) continue;
        const inc = contractRowCents[row.id] ?? 0;
        const taxable = taxableFor("contract", row.id);
        const { ex, gst } = splitInc(inc, taxable);
        lines.push({
          source: "contract",
          description: `${row.name || "Contract Claim"}${row.description ? ` — ${row.description}` : ""} (${row.claimPercent}%)`,
          amountExCents: ex, gstCents: gst, amountIncCents: ex + gst, taxable,
          accountCode: accountFor("contract", row.id),
          taxType: taxTypeFor("contract", row.id),
          tracking: trackingFor("contract", row.id),
          accountKey: lineAccountKey("contract", row.id),
          label: row.name || "Contract Claim", pdfDescription: row.description, claimPct: row.claimPercent,
        });
      }
      for (const v of getSelectedVariations()) {
        const pct = variationClaims[v.id] ?? 100;
        const inc = getVariationClaimCents(v);
        const taxable = taxableFor("variation", v.id);
        const { ex, gst } = splitInc(inc, taxable);
        lines.push({
          source: "variation",
          description: `Variation ${v.variationNumber || ""}${v.name ? `: ${v.name}` : ""} (${pct}%)`,
          amountExCents: ex, gstCents: gst, amountIncCents: ex + gst, taxable,
          accountCode: accountFor("variation", v.id),
          taxType: taxTypeFor("variation", v.id),
          tracking: trackingFor("variation", v.id),
          accountKey: lineAccountKey("variation", v.id),
          label: `Variation ${v.variationNumber || ""}`, pdfDescription: v.name || undefined, claimPct: pct,
        });
      }
      for (const item of getSelectedAllowanceItems()) {
        const pct = allowanceClaims[item.id] ?? 100;
        const inc = getAllowanceClaimCents(item);
        const taxable = taxableFor("allowance", item.id);
        const { ex, gst } = splitInc(inc, taxable);
        const marginNote = allowanceMarginApplies(item.id) && effectiveAllowanceMargin
          ? ` incl. ${effectiveAllowanceMargin}% margin`
          : "";
        lines.push({
          source: "allowance",
          description: `Allowance adjustment — ${item.name || ""}${marginNote} (${pct}%)`,
          amountExCents: ex, gstCents: gst, amountIncCents: ex + gst, taxable,
          accountCode: accountFor("allowance", item.id),
          taxType: taxTypeFor("allowance", item.id),
          tracking: trackingFor("allowance", item.id),
          accountKey: lineAccountKey("allowance", item.id),
          label: `Allowance adjustment - ${item.name || ""}`,
          pdfDescription: `Actual cost vs allowance${marginNote}`,
          claimPct: pct,
        });
      }
    } else {
      // Cost plus. Labour/bills/selections feed the ex-GST base (mirrors
      // calculateSubtotal) with GST added on the client invoice.
      const selectedTimesheets = getSelectedTimesheets();
      if (selectedTimesheets.length > 0) {
        const ex = calculateLabourTotal();
        const labourTaxable = taxableFor("labour");
        const gst = gstOnEx(ex, labourTaxable);
        lines.push({
          source: "labour",
          description: `Labour — ${selectedTimesheets.length} timesheet${selectedTimesheets.length === 1 ? "" : "s"}`,
          amountExCents: ex, gstCents: gst, amountIncCents: ex + gst, taxable: labourTaxable,
          accountCode: accountFor("labour"),
          taxType: taxTypeFor("labour"),
          tracking: trackingFor("labour"),
          accountKey: lineAccountKey("labour"),
          label: "Labour",
        });
      }
      for (const bill of getSelectedBills()) {
        // At cost, EX GST: bill.total already includes the supplier's GST, and
        // the client's GST is added below — using it here charged GST twice.
        const ex = billSubtotalCostExGstCents(bill);
        const billTaxable = taxableFor("bill", bill.id);
        const gst = gstOnEx(ex, billTaxable);
        const supplierName = (bill as any).supplierName as string | undefined;
        lines.push({
          source: "bill",
          description: `${supplierName || "Bill"}${bill.billNumber ? ` — ${bill.billNumber}` : ""}`,
          amountExCents: ex, gstCents: gst, amountIncCents: ex + gst, taxable: billTaxable,
          accountCode: accountFor("bill", bill.id),
          taxType: taxTypeFor("bill", bill.id),
          tracking: trackingFor("bill", bill.id),
          accountKey: lineAccountKey("bill", bill.id),
          label: supplierName || "Bill", pdfDescription: bill.billNumber || undefined,
        });
      }
      for (const o of getSelectedSelectionOptions()) {
        const ex = o.totalCost || 0;
        const selTaxable = taxableFor("selection", o.id);
        const gst = gstOnEx(ex, selTaxable);
        lines.push({
          source: "selection",
          description: `Selection — ${o.name || ""}`,
          amountExCents: ex, gstCents: gst, amountIncCents: ex + gst, taxable: selTaxable,
          accountCode: accountFor("selection", o.id),
          taxType: taxTypeFor("selection", o.id),
          tracking: trackingFor("selection", o.id),
          accountKey: lineAccountKey("selection", o.id),
          label: `Selection - ${o.name || ""}`,
        });
      }
      const markupEx = Math.round(calculateMarkup() * 100);
      if (markupEx !== 0) {
        const markupTaxable = taxableFor("markup");
        const gst = gstOnEx(markupEx, markupTaxable);
        lines.push({
          source: "markup",
          description: `Builder's margin (${form.watch("markupPercent") || 0}%)`,
          amountExCents: markupEx, gstCents: gst, amountIncCents: markupEx + gst, taxable: markupTaxable,
          accountCode: accountFor("markup"),
          taxType: taxTypeFor("markup"),
          tracking: trackingFor("markup"),
          accountKey: lineAccountKey("markup"),
          label: "Builder's margin",
        });
      }
    }

    // Custom lines (both methods). Prices are entered EX GST; GST applies only
    // when the line is taxable — this is the single GST convention (the row
    // display, footer, PDF, and Xero all derive from these same cents).
    customLines.forEach((line, customIndex) => {
      const ex = Math.round(line.totalPrice * 100);
      // A blank $0 row (nothing typed yet) adds nothing — it never reaches the
      // invoice snapshot, the PDF or Xero.
      if (isBlankZeroLine({ source: "custom", description: line.description, label: line.name, amountExCents: ex, amountIncCents: ex })) return;
      const taxType = customTaxType(line);
      const taxable = GST_BEARING_TAX_TYPES.has(taxType);
      const gst = gstOnEx(ex, taxable);
      lines.push({
        source: "custom",
        description: line.name || line.description || "Custom Item",
        amountExCents: ex, gstCents: gst, amountIncCents: ex + gst, taxable,
        accountCode: line.xeroAccountCode || null,
        taxType,
        tracking: trackingForKey(`custom#${customIndex}`),
        accountKey: `custom#${customIndex}`,
        label: line.name || line.description || "Custom Item",
        pdfDescription: line.name ? line.description || undefined : undefined,
      });
    });

    return lines;
  };

  // Header totals derived from the breakdown so lines and totals can never
  // disagree. `subtotal` excludes the markup line (stored separately in
  // `markupAmount`), matching the existing schema semantics.
  const breakdownTotals = (lines: BreakdownLine[]) => {
    const subtotal = lines.filter((l) => l.source !== "markup").reduce((s, l) => s + l.amountExCents, 0);
    const markupAmount = lines.filter((l) => l.source === "markup").reduce((s, l) => s + l.amountExCents, 0);
    const gstAmount = lines.reduce((s, l) => s + l.gstCents, 0);
    const totalAmount = lines.reduce((s, l) => s + l.amountIncCents, 0);
    return { subtotal, markupAmount, gstAmount, totalAmount };
  };

  const amountExTax = () => {
    const t = breakdownTotals(buildInvoiceLineBreakdown());
    return (t.subtotal + t.markupAmount) / 100;
  };
  const amountTax = () => breakdownTotals(buildInvoiceLineBreakdown()).gstAmount / 100;
  const amountIncTax = () => breakdownTotals(buildInvoiceLineBreakdown()).totalAmount / 100;

  const formatCurrency = (amount: number) => {
    const isWholeNumber = amount % 1 === 0;
    return new Intl.NumberFormat("en-AU", {
      style: "currency",
      currency: "AUD",
      minimumFractionDigits: isWholeNumber ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  };

  // ── column visibility ──────────────────────────────────────────────────────────

  const visibleColumns = columnConfig
    .slice()
    .sort((a, b) => a.order - b.order)
    .filter((c) => {
      const def = ALL_COLUMNS.find((d) => d.id === c.id);
      return def?.required || c.visible;
    });

  const isColVisible = (id: ColumnId) => visibleColumns.some((c) => c.id === id);

  const isBillColVisible = (id: string) => {
    const col = billsColConfig.find((c) => c.id === id);
    return col ? col.visible : true;
  };

  const toggleBillCol = (id: string) => {
    const updated = billsColConfig.map((c) => c.id === id ? { ...c, visible: !c.visible } : c);
    setBillsColConfig(updated);
    try { localStorage.setItem("invoice-bills-col-v1", JSON.stringify(updated)); } catch {}
  };

  const labourSortToggle = (col: string) => {
    if (labourSortCol === col) setLabourSortDir(d => d === "asc" ? "desc" : "asc");
    else { setLabourSortCol(col); setLabourSortDir("asc"); }
  };

  const billsSortToggle = (col: string) => {
    if (billsSortCol === col) setBillsSortDir(d => d === "asc" ? "desc" : "asc");
    else { setBillsSortCol(col); setBillsSortDir("asc"); }
  };

  const SortIcon = ({ col, current, dir }: { col: string; current: string; dir: "asc" | "desc" }) => {
    if (col !== current) return <ArrowUpDown className="w-3 h-3 opacity-30 ml-0.5 inline" />;
    return dir === "asc" ? <ArrowUp className="w-3 h-3 ml-0.5 inline" /> : <ArrowDown className="w-3 h-3 ml-0.5 inline" />;
  };

  const toggleColumn = (id: ColumnId) => {
    const def = ALL_COLUMNS.find((d) => d.id === id);
    if (def?.required) return;
    setColumnConfig((prev) =>
      // Append rather than no-op if the id somehow isn't in the config yet —
      // a silently dead checkbox is the failure mode mergeColumnConfig exists
      // to prevent, and this is the second line of defence.
      prev.some((c) => c.id === id)
        ? prev.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c))
        : [...prev, { id, visible: true, order: prev.length }]
    );
  };

  // Drag-to-reorder columns
  const onDragStart = (id: ColumnId) => {
    dragItem.current = id;
  };
  const onDragOver = (id: ColumnId, e: React.DragEvent) => {
    e.preventDefault();
    setDragOverId(id);
  };
  const onDrop = (targetId: ColumnId) => {
    if (!dragItem.current || dragItem.current === targetId) {
      setDragOverId(null);
      return;
    }
    setColumnConfig((prev) => {
      const updated = [...prev];
      const fromIdx = updated.findIndex((c) => c.id === dragItem.current);
      const toIdx = updated.findIndex((c) => c.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const [moved] = updated.splice(fromIdx, 1);
      updated.splice(toIdx, 0, moved);
      return updated.map((c, i) => ({ ...c, order: i }));
    });
    setDragOverId(null);
    dragItem.current = null;
  };

  // ── mutations ─────────────────────────────────────────────────────────────────

  const buildInvoicePayload = (data: InvoiceFormData) => {
    // Header totals and the persisted snapshot come from the SAME per-line
    // cents, so stored totals always equal the sum of the stored lines.
    // Allowance lines are priced from the project's allowance actuals; saving
    // before they load would store $0 adjustments.
    if (invoiceType === "progress_payments" && selectedAllowanceIds.length > 0 && !projectAllowancesReady) {
      throw new Error("Allowance costs are still loading. Try again in a moment.");
    }
    const lineBreakdown = buildInvoiceLineBreakdown();
    const totals = breakdownTotals(lineBreakdown);
    return {
      allowanceMarginPercent: selectedAllowanceIds.length > 0 ? effectiveAllowanceMargin : allowanceMarginPercent,
      projectId: data.projectId,
      invoiceNumber: data.invoiceNumber || undefined,
      name: data.name,
      invoiceDate: data.invoiceDate,
      dueDate: data.dueDate,
      paymentTerms,
      invoicingMethod: invoiceType,
      markupPercent: data.markupPercent,
      introductionText: data.introductionText,
      closingText: data.closingText,
      scheduleItemId: data.scheduleItemId ?? null,
      termsAndConditions: termsAndConditions || null,
      attachments: invoiceAttachments,
      subtotal: totals.subtotal,
      markupAmount: totals.markupAmount,
      gstAmount: totals.gstAmount,
      totalAmount: totals.totalAmount,
      lineBreakdown: lineBreakdown.map((l) => ({
        source: l.source,
        description: l.description,
        amountExCents: l.amountExCents,
        gstCents: l.gstCents,
        amountIncCents: l.amountIncCents,
        taxable: l.taxable,
        accountCode: l.accountCode ?? null,
        taxType: l.taxType ?? null,
        tracking: l.tracking ?? null,
        label: l.label ?? null,
        pdfDescription: l.pdfDescription ?? null,
        claimPct: l.claimPct ?? null,
      })),
      columnConfig: columnConfig,
      showAmountsIncTax: showAmountsIncTax,
      contractClaimRows: contractClaimRows,
      lineXeroOverrides: withSavedTaxTypes(lineBreakdown),
      sendToXero: sendToXero,
    };
  };

  // Each saved line keeps the rate it was saved with. Without this, changing
  // the company default later would quietly re-rate (and re-split the GST of)
  // every invoice still open for editing.
  const withSavedTaxTypes = (lineBreakdown: BreakdownLine[]) => {
    const out: Record<string, LineXeroOverride> = { ...lineXeroOverrides };
    for (const l of lineBreakdown) {
      if (!l.accountKey || l.accountKey.startsWith("custom#") || !l.taxType) continue;
      if (!out[l.accountKey]?.taxType) out[l.accountKey] = { ...(out[l.accountKey] ?? {}), taxType: l.taxType };
    }
    return out;
  };

  const openXeroLinkModal = (error: any, retryFn: () => Promise<void>) => {
    const payload = error?.payload;
    if (payload?.error === "UNMAPPED_CONTACT") {
      setXeroUnmappedClientName(payload.clientName || "Unknown Client");
      xeroRetryRef.current = retryFn;
      setXeroLinkModalOpen(true);
      return true;
    }
    return false;
  };

  // Child rows for the transactional save — the FULL current selection (the
  // server replaces children wholesale inside one DB transaction, so a
  // mid-save failure can never leave a half-saved invoice).
  const buildInvoiceChildren = () => ({
    items: customLines.map((item, i) => ({
      name: item.name,
      description: item.description,
      quantity: item.quantity,
      unitPrice: Math.round(item.unitPrice * 100),
      // The rate and the GST flag are saved together so they can't disagree.
      taxable: GST_BEARING_TAX_TYPES.has(customTaxType(item)),
      xeroTaxType: customTaxType(item),
      sortOrder: i,
      unit: item.unit || null,
      costCodeId: item.costCodeId || null,
      xeroAccountCode: item.xeroAccountCode || null,
    })),
    variations: selectedVariationIds.map((variationId) => ({
      variationId,
      claimPercent: variationClaims[variationId] ?? 100,
    })),
    allowances: selectedAllowanceIds.map((estimateItemId) => ({
      estimateItemId,
      claimPercent: allowanceClaims[estimateItemId] ?? 100,
      applyMargin: allowanceMarginApplies(estimateItemId),
    })),
    bills: invoiceType === "cost_plus" ? selectedBillIds : [],
    timesheets: invoiceType === "cost_plus" ? selectedTimesheetIds : [],
    selections: invoiceType === "cost_plus" ? selectedSelectionOptionIds : [],
  });

  // Refetch the invoice's children after a wholesale save (row ids change).
  const invalidateInvoiceChildQueries = (invoiceId: string) => {
    for (const child of ["items", "variations", "allowances", "bills", "timesheets", "selections", "payments"]) {
      queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${invoiceId}/${child}`] });
    }
  };

  // The cross-invoice claim lists drive the "already claimed elsewhere" guard
  // in the variation/allowance pickers. queryClient runs staleTime: Infinity,
  // so without an explicit invalidation a save here leaves every other invoice
  // in the session reading a stale list — the guard would miss a variation
  // that was just claimed, and un-linking one would not free it again.
  const invalidateProjectClaimQueries = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/invoice-variations/by-project"] });
    queryClient.invalidateQueries({ queryKey: ["/api/invoice-allowances/by-project"] });
    // Allowance pages read where each allowance is used (it locks them).
    queryClient.invalidateQueries({ queryKey: ["/api/projects", selectedProjectId, "allowances"] });
    queryClient.invalidateQueries({ queryKey: [`/api/projects/${selectedProjectId}/allowances`] });
  };

  const createMutation = useMutation({
    mutationFn: async (data: InvoiceFormData) => {
      const payload = buildInvoicePayload(data);
      const invoiceData = {
        ...payload,
        paidAmount: 0,
        balanceAmount: payload.totalAmount,
        status: "draft",
      };

      // One request, one DB transaction — invoice + all child rows.
      const newInvoice = (await apiRequest("/api/client-invoices/full", "POST", {
        invoice: invoiceData,
        ...buildInvoiceChildren(),
      })) as ClientInvoice;

      return newInvoice;
    },
    onSuccess: async (inv) => {
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      invalidateProjectClaimQueries();
      // Refresh the auto-generated number so the next new invoice advances
      // instead of reusing (and colliding with) the number we just consumed.
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices/next-number"] });
      if (user?.id) {
        logActivity({
          projectId: inv.projectId,
          userId: user.id,
          activityType: "invoice",
          action: "created",
          description: `created invoice '${inv.invoiceNumber}'`,
          entityId: inv.id,
          entityName: inv.invoiceNumber || `INV-${inv.id.slice(0, 8)}`,
          metadata: {},
        });
      }

      // Auto-push to Xero if sendToXero is enabled on create
      if (sendToXero && xeroStatus?.connected && inv.id) {
        const doPush = async () => {
          const data = await apiRequest("/api/xero/push-client-invoice", "POST", { invoiceId: inv.id });
          toast({ title: "Created & pushed to Xero", description: `Xero invoice ${data.xeroInvoiceNumber || data.xeroInvoiceId} created` });
        };
        try {
          await doPush();
          handleCancel();
        } catch (xeroErr: any) {
          if (!openXeroLinkModal(xeroErr, doPush)) {
            toast({ title: "Created, but Xero push failed", description: xeroErr?.payload?.message || xeroErr.message || "Invoice saved — you can push to Xero manually", variant: "destructive" });
            handleCancel();
          }
          // if modal opened, stay on page so user can link and retry
        }
      } else {
        toast({ title: "Success", description: "Invoice created successfully" });
        handleCancel();
      }
    },
    onError: (error: Error) => {
      // A duplicate-number collision means our cached auto-number is stale —
      // refresh it so the form picks up a fresh number before the user retries.
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices/next-number"] });
      toast({ title: "Error", description: error.message || "Failed to create invoice", variant: "destructive" });
    },
  });

  // Approve saves first so it never stops on "click Update, then push again"
  // (the line snapshot Xero is built from is written by the save). That save
  // must not auto-push or leave the page — Approve does the push itself.
  const saveBeforeApproveRef = useRef(false);

  const updateMutation = useMutation({
    mutationFn: async (data: InvoiceFormData) => {
      const payload = buildInvoicePayload(data);
      const invoiceData = {
        ...payload,
        paidAmount: invoice?.paidAmount || 0,
        balanceAmount: payload.totalAmount - (invoice?.paidAmount || 0),
      };

      // One request, one DB transaction — invoice + all child rows replaced
      // wholesale. (The old diff-per-row flow also never synced variation or
      // allowance links on update at all.)
      const updatedInvoice = (await apiRequest(
        `/api/client-invoices/${effectiveInvoiceId}/full`,
        "PUT",
        { invoice: invoiceData, ...buildInvoiceChildren() }
      )) as ClientInvoice;

      return updatedInvoice;
    },
    onSuccess: async (inv) => {
      setEditUnlocked(false);
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      queryClient.invalidateQueries({
        queryKey: [`/api/client-invoices/${effectiveInvoiceId}`],
      });
      invalidateProjectClaimQueries();
      if (effectiveInvoiceId) invalidateInvoiceChildQueries(effectiveInvoiceId);
      if (user?.id) {
        logActivity({
          projectId: inv.projectId,
          userId: user.id,
          activityType: "invoice",
          action: "updated",
          description: `updated invoice '${inv.invoiceNumber}'`,
          entityId: inv.id,
          entityName: inv.invoiceNumber || `INV-${inv.id.slice(0, 8)}`,
          metadata: {},
        });
      }

      if (saveBeforeApproveRef.current) return;

      // Auto-sync to Xero if sendToXero is enabled
      if (sendToXero && xeroStatus?.connected && effectiveInvoiceId) {
        const xeroInvoiceId = (inv as ClientInvoice).xeroInvoiceId;
        const doPush = async () => {
          if (xeroInvoiceId) {
            const data = await apiRequest(`/api/xero/update-client-invoice/${effectiveInvoiceId}`, "PATCH");
            toast({ title: "Saved & synced to Xero", description: `Xero invoice ${data.xeroInvoiceNumber || xeroInvoiceId} updated` });
          } else {
            const data = await apiRequest("/api/xero/push-client-invoice", "POST", { invoiceId: effectiveInvoiceId });
            queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${effectiveInvoiceId}`] });
            toast({ title: "Saved & pushed to Xero", description: `Xero invoice ${data.xeroInvoiceNumber || data.xeroInvoiceId} created` });
          }
        };
        try {
          await doPush();
          handleCancel();
        } catch (xeroErr: any) {
          if (!openXeroLinkModal(xeroErr, doPush)) {
            toast({ title: "Saved, but Xero sync failed", description: xeroErr?.payload?.message || xeroErr.message || "Unknown Xero error", variant: "destructive" });
            handleCancel();
          }
          // if modal opened, stay on page so user can link and retry
        }
      } else {
        toast({ title: "Success", description: "Invoice updated successfully" });
        handleCancel();
      }
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to update invoice", variant: "destructive" });
    },
  });

  const voidPaymentMutation = useMutation({
    mutationFn: async (paymentId: string) => {
      return await apiRequest(`/api/client-invoice-payments/${paymentId}/void`, "PATCH");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${effectiveInvoiceId}/payments`] });
      queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${effectiveInvoiceId}`] });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      toast({ title: "Payment voided" });
    },
    onError: () => {
      toast({ title: "Failed to void payment", variant: "destructive" });
    },
  });

  const recordPaymentMutation = useMutation({
    mutationFn: async (data: PaymentFormData) => {
      const paymentData = {
        invoiceId: effectiveInvoiceId,
        amount: Math.round(data.amount * 100),
        paymentDate: data.paymentDate,
        paymentMethod: data.paymentMethod,
        reference: data.reference,
        notes: data.notes,
      };

      // Clamp to the outstanding balance — an overpayment is almost always a
      // typo, and it would flip the invoice to "paid" with a negative residual.
      const outstandingCents = Math.max(0, invoice ? invoiceBalanceCents(invoice) : 0);
      if (paymentData.amount > outstandingCents) {
        throw new Error(`Payment is more than the outstanding balance (${formatCurrency(outstandingCents / 100)})`);
      }

      // The server recomputes paidAmount/balanceAmount/status from the payment
      // rows when the payment is created (single writer) — no client-side
      // PATCH of paid state.
      const newPayment = (await apiRequest(
        `/api/client-invoices/${effectiveInvoiceId}/payments`,
        "POST",
        paymentData
      )) as ClientInvoicePayment;

      return newPayment;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [`/api/client-invoices/${effectiveInvoiceId}`],
      });
      queryClient.invalidateQueries({
        queryKey: [`/api/client-invoices/${effectiveInvoiceId}/payments`],
      });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      toast({ title: "Success", description: "Payment recorded successfully" });
      setPaymentDialogOpen(false);
      paymentForm.reset();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to record payment", variant: "destructive" });
    },
  });

  /* Sharing the payment schedule.
     Freezes what the client is told to expect. Editing the draft afterwards
     never moves that figure — the point is that the builder can keep working
     without the client watching the number change. See shared/claimSchedule.ts. */
  const canSendInvoices = usePermission("projects.invoices", "send");
  // With Xero connected an invoice is approved before it goes to the client:
  // Email and Send wait until then, so a draft can't reach the client first.
  // Drafts only: an invoice already sent outside Xero (before it was
  // connected) can still be emailed again.
  const awaitingApproval = !!xeroStatus?.connected && !invoice?.xeroInvoiceId && invoice?.status === "draft";
  const shareWithClientMutation = useMutation({
    mutationFn: async (share: boolean) =>
      apiRequest(
        `/api/client-invoices/${effectiveInvoiceId}/share-with-client`,
        share ? "POST" : "DELETE",
      ),
    onSuccess: (_d, share) => {
      queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${effectiveInvoiceId}`] });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      toast({
        title: share ? "Shared with the client" : "No longer shared",
        description: share
          ? "They'll see this amount in their payment schedule until you share again."
          : "It's been taken out of their payment schedule.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Couldn't update sharing",
        description: error?.message || undefined,
        variant: "destructive",
      });
    },
  });

  const sendInvoiceMutation = useMutation({
    mutationFn: async () => {
      await apiRequest(`/api/client-invoices/${effectiveInvoiceId}`, "PATCH", {
        status: "sent",
      });
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({
        queryKey: [`/api/client-invoices/${effectiveInvoiceId}`],
      });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      if (invoice && user?.id) {
        logActivity({
          projectId: invoice.projectId,
          userId: user.id,
          activityType: "invoice",
          action: "submitted",
          description: `sent invoice '${invoice.invoiceNumber}'`,
          entityId: invoice.id,
          entityName: invoice.invoiceNumber || `INV-${invoice.id.slice(0, 8)}`,
          metadata: {},
        });
      }

      // Auto-sync to Xero on send if sendToXero is enabled
      if (sendToXero && xeroStatus?.connected && effectiveInvoiceId) {
        const doPush = async () => {
          if (invoice?.xeroInvoiceId) {
            await apiRequest(`/api/xero/update-client-invoice/${effectiveInvoiceId}`, "PATCH");
            toast({ title: "Sent & synced to Xero", description: "Invoice marked as sent and synced to Xero" });
          } else {
            const data = await apiRequest("/api/xero/push-client-invoice", "POST", { invoiceId: effectiveInvoiceId });
            toast({ title: "Sent & pushed to Xero", description: `Xero invoice ${data.xeroInvoiceNumber || data.xeroInvoiceId} created` });
          }
        };
        try {
          await doPush();
          handleCancel();
        } catch (xeroErr: any) {
          if (!openXeroLinkModal(xeroErr, doPush)) {
            toast({ title: "Sent, but Xero sync failed", description: xeroErr?.payload?.message || xeroErr.message || "Invoice sent — you can sync to Xero manually", variant: "destructive" });
            handleCancel();
          }
          // if modal opened, stay on page so user can link and retry
        }
      } else {
        toast({ title: "Success", description: "Invoice sent successfully" });
        handleCancel();
      }
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to send invoice", variant: "destructive" });
    },
  });

  // ── handlers ──────────────────────────────────────────────────────────────────

  const addCustomLine = () => {
    setCustomLines([
      ...customLines,
      {
        name: "",
        description: "",
        quantity: 1,
        unitPrice: 0,
        totalPrice: 0,
        taxable: GST_BEARING_TAX_TYPES.has(defaultLineTaxType),
        xeroTaxType: defaultLineTaxType,
        sortOrder: customLines.length,
        unit: "unit",
        costCodeId: null,
        xeroAccountCode: companySettings?.clientInvoiceDefaultXeroAccount || null,
      },
    ]);
  };

  const updateCustomLine = (index: number, field: keyof CustomLine, value: any) => {
    const updated = [...customLines];
    updated[index] = { ...updated[index], [field]: value };
    if (field === "quantity" || field === "unitPrice") {
      const qty = field === "quantity" ? value : updated[index].quantity;
      const price = field === "unitPrice" ? value : updated[index].unitPrice;
      updated[index].totalPrice = qty * price;
    }
    setCustomLines(updated);
  };

  const deleteCustomLine = (index: number) => {
    setCustomLines(customLines.filter((_, i) => i !== index));
  };

  const handleCancel = () => {
    if (projectIdFromParams) {
      setLocation(`/projects/${projectIdFromParams}/client-invoices`);
    } else {
      setLocation("/client-invoices");
    }
  };

  const duplicateInvoiceMutation = useMutation({
    mutationFn: async () => {
      const payload = buildInvoicePayload(form.getValues());
      const copy = await apiRequest("/api/client-invoices/full", "POST", {
        invoice: {
          ...payload,
          // A duplicate is a fresh draft: it must not inherit the original's
          // number, Xero link, payments or approved state.
          invoiceNumber: undefined,
          name: `${payload.name} (copy)`,
          status: "draft",
          paidAmount: 0,
          balanceAmount: payload.totalAmount,
          sendToXero: false,
        },
        ...buildInvoiceChildren(),
      });
      return copy as ClientInvoice;
    },
    onSuccess: (copy) => {
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      toast({ title: "Invoice duplicated" });
      setLocation(
        projectIdFromParams
          ? `/projects/${projectIdFromParams}/client-invoices/${copy.id}`
          : `/client-invoices/${copy.id}`,
      );
    },
    onError: (e: any) =>
      toast({ title: "Could not duplicate", description: e?.message, variant: "destructive" }),
  });

  const deleteInvoiceMutation = useMutation({
    mutationFn: async () => apiRequest(`/api/client-invoices/${effectiveInvoiceId}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      toast({ title: "Invoice deleted" });
      handleCancel();
    },
    onError: (e: any) =>
      toast({ title: "Could not delete", description: e?.message, variant: "destructive" }),
  });

  const handlePushToXero = async () => {
    if (!effectiveInvoiceId || xeroPushing) return;
    setXeroPushing(true);
    if (!isViewOnly) {
      const valid = await form.trigger();
      if (!valid) {
        setXeroPushing(false);
        toast({ title: "Check the invoice", description: "Fix the highlighted fields, then approve.", variant: "destructive" });
        return;
      }
      saveBeforeApproveRef.current = true;
      try {
        await updateMutation.mutateAsync(form.getValues());
      } catch {
        // updateMutation's onError has already said why.
        setXeroPushing(false);
        return;
      } finally {
        saveBeforeApproveRef.current = false;
      }
    }
    const doPush = async () => {
      const data = await apiRequest("/api/xero/push-client-invoice", "POST", {
        invoiceId: effectiveInvoiceId,
      });
      toast({
        title: "Sent to Xero",
        description: `Invoice pushed to Xero successfully (${data.xeroInvoiceNumber || data.xeroInvoiceId})`,
      });
      queryClient.invalidateQueries({
        queryKey: [`/api/client-invoices/${effectiveInvoiceId}`],
      });
    };
    try {
      await doPush();
    } catch (error: any) {
      if (!openXeroLinkModal(error, doPush)) {
        toast({
          title: "Failed to send to Xero",
          description: error?.payload?.message || error.message || "Could not push invoice to Xero",
          variant: "destructive",
        });
      }
    } finally {
      setXeroPushing(false);
    }
  };

  const syncPaymentMutation = useMutation({
    mutationFn: async (): Promise<{ synced: boolean; diff: number; xeroStatus: string }> => {
      // apiRequest throws on non-2xx and returns parsed JSON on success
      return await apiRequest(`/api/xero/sync-client-invoice-payment/${effectiveInvoiceId}`, "POST");
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${effectiveInvoiceId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${effectiveInvoiceId}/payments`] });
      if (data.synced && data.diff > 0) {
        toast({ title: "Payment synced from Xero", description: `$${(data.diff / 100).toFixed(2)} recorded — status: ${data.xeroStatus}` });
      } else {
        toast({ title: "Already up to date", description: `Xero status: ${data.xeroStatus}` });
      }
    },
    onError: (error: Error) => {
      toast({ title: "Sync failed", description: error.message, variant: "destructive" });
    },
  });

  const pullFromXeroMutation = useMutation({
    mutationFn: async (): Promise<{ success: boolean; xeroStatus: string; amountPaidCents: number; newLocalStatus: string }> => {
      // apiRequest throws on non-2xx and returns parsed JSON on success
      return await apiRequest(`/api/xero/pull-client-invoice/${effectiveInvoiceId}`, "POST");
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${effectiveInvoiceId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/client-invoices/${effectiveInvoiceId}/payments`] });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      toast({
        title: "Synced from Xero",
        description: `Status: ${data.xeroStatus} — Paid: $${(data.amountPaidCents / 100).toFixed(2)}`,
      });
    },
    onError: (error: Error) => {
      toast({ title: "Sync from Xero failed", description: error.message, variant: "destructive" });
    },
  });


  const onSubmit = (data: InvoiceFormData) => {
    if (isEditMode) updateMutation.mutate(data);
    else createMutation.mutate(data);
  };

  // ── loading ───────────────────────────────────────────────────────────────────

  if (invoiceLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2
          className="w-8 h-8 animate-spin text-muted-foreground"
          data-testid="loader-invoice"
        />
      </div>
    );
  }

  // View mode shows what was ISSUED: the saved line snapshot and the stored
  // totals. The live breakdown re-reads the project's current contract,
  // variations and bills, so an issued invoice could otherwise show a total
  // the client never received (INV-1003 on dev read $0 against $174,084.66).
  const savedSnapshot = Array.isArray((invoice as any)?.lineBreakdown) && (invoice as any).lineBreakdown.length > 0
    ? ((invoice as any).lineBreakdown as Array<{ description?: string; label?: string | null; pdfDescription?: string | null; claimPct?: number | null; amountExCents?: number; gstCents?: number; amountIncCents?: number }>)
    : null;
  const showIssued = isViewOnly && !!savedSnapshot;
  const total = showIssued ? (invoice?.totalAmount ?? 0) / 100 : calculateTotal();
  const paid = invoice?.paidAmount ? invoice.paidAmount / 100 : 0;
  const due = total - paid;

  const documentLines: InvoiceDocumentLine[] = !isViewOnly
    ? []
    : savedSnapshot
    ? savedSnapshot.map((l, i) => ({
        key: String(i),
        description: l.label || l.description || "",
        detail: l.pdfDescription ?? null,
        amountExCents: l.amountExCents ?? 0,
        gstCents: l.gstCents ?? 0,
        amountIncCents: l.amountIncCents ?? 0,
      }))
    : buildInvoiceLineBreakdown().map((l, i) => ({
        key: String(i),
        description: l.label || l.description,
        detail: l.pdfDescription ?? null,
        amountExCents: l.amountExCents,
        gstCents: l.gstCents,
        amountIncCents: l.amountIncCents,
      }));
  const contractTotal = calculateContractPrice() / 100;

  // T004: Build PDF line items from current invoice state
  // PDF rows come from the same breakdown as the saved snapshot/totals/Xero,
  // so every line whose money is in the total appears on the PDF (previously
  // cost-plus labour, selections, and markup were omitted while their amounts
  // stayed in the totals) and per-line `taxable` is honoured.
  //
  // An issued invoice in view mode prints what was ISSUED — the saved snapshot
  // and stored totals — not the project's live figures, or the PDF the client
  // gets could disagree with the invoice and with Xero. Once unlocked for
  // editing it prints what's on screen, which Save then snapshots.
  const buildInvoicePdfLineItems = () =>
    showIssued
      ? savedSnapshot!.map((l) => ({
          label: l.label || l.description || "",
          description: l.pdfDescription ?? undefined,
          claimPct: l.claimPct ?? undefined,
          amountExTax: l.amountExCents ?? 0,
          gst: l.gstCents ?? 0,
          amountIncTax: l.amountIncCents ?? 0,
        }))
      : buildInvoiceLineBreakdown().map((l) => ({
          label: l.label || l.description,
          description: l.pdfDescription,
          claimPct: l.claimPct,
          amountExTax: l.amountExCents,
          gst: l.gstCents,
          amountIncTax: l.amountIncCents,
        }));
  const pdfTotalsCents = () =>
    showIssued
      ? {
          subtotalCents: (invoice?.subtotal ?? 0) + ((invoice as any)?.markupAmount ?? 0),
          gstCents: invoice?.gstAmount ?? 0,
          totalCents: invoice?.totalAmount ?? 0,
        }
      : {
          subtotalCents: Math.round(amountExTax() * 100),
          gstCents: Math.round(amountTax() * 100),
          totalCents: Math.round(amountIncTax() * 100),
        };

  const handleDownloadInvoicePdf = async () => {
    setInvoicePdfGenerating(true);
    try {
      const { subtotalCents, gstCents, totalCents } = pdfTotalsCents();
      const paidCents = Math.round(paid * 100);
      const balanceDueCents = totalCents - paidCents;
      const blob = await pdf(
        <InvoiceDocument
          attachments={invoiceAttachments}
          invoiceNumber={form.watch("invoiceNumber") || invoice?.invoiceNumber || "Invoice"}
          issueDate={form.watch("invoiceDate") || invoice?.invoiceDate}
          dueDate={form.watch("dueDate") || invoice?.dueDate}
          company={companyInfo}
          clientName={clientContact?.name}
          clientEmail={(clientContact as any)?.email}
          clientPhone={(clientContact as any)?.phone}
          projectName={currentProject?.name}
          projectAddress={(currentProject as any)?.address || (clientContact as any)?.addressFormatted}
          lineItems={buildInvoicePdfLineItems()}
          subtotalCents={subtotalCents}
          gstCents={gstCents}
          totalCents={totalCents}
          paidCents={paidCents}
          balanceDueCents={balanceDueCents}
          brandColor={companySettings?.brandColor || "#6d28d9"}
          documentStyle={docStyle}
          logoUrl={logoUrl}
          paymentDetails={companySettings?.paymentDetails}
          termsAndConditions={termsAndConditions}
          status={invoice?.status}
        />
      ).toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = documentFileName({ project: currentProject?.name, number: form.watch("invoiceNumber"), type: "INV" });
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("PDF generation error:", err);
      toast({ title: "PDF generation failed", variant: "destructive" });
    } finally {
      setInvoicePdfGenerating(false);
    }
  };

  const handleOpenInvoiceSendModal = () => {
    const { subtotalCents, gstCents, totalCents } = pdfTotalsCents();
    const paidCents = Math.round(paid * 100);
    const balanceDueCents = totalCents - paidCents;
    setInvoiceSendData({
      lineItems: buildInvoicePdfLineItems(),
      subtotalCents,
      gstCents,
      totalCents,
      paidCents,
      balanceDueCents,
      initialSubject: `Invoice ${form.watch("invoiceNumber") || invoice?.invoiceNumber || ""} — ${currentProject?.name || ""}`,
      initialBody: `Hi ${clientContact?.name || ""},\n\nPlease find your invoice attached.\n\nKind regards,\n${user?.firstName || ""} ${user?.lastName || ""}`,
    });
    setInvoiceSendModalOpen(true);
  };

  // ── render helpers ────────────────────────────────────────────────────────────

  // ── Progress-claim line grid ──────────────────────────────────────────────
  // Contract claims, variations and allowances are the same seven columns with
  // the same money maths — only the name, description and claim-% cells differ
  // per source. One column set and one grid renderer, so the three can't drift
  // apart the way three copies of the markup did.
  type ClaimLine = {
    key: string;
    /** Override identity — `contract:<id>` etc, not the bare row id. */
    xeroKey: string;
    name: ReactNode;
    description: ReactNode;
    claimPercentCell: ReactNode;
    /** Dollars, inc GST — the ex/tax columns derive from this. */
    claimAmt: number;
    onRemove?: () => void;
  };

  // ── Shared Xero posting controls ────────────────────────────────────────────
  // Every Xero line on this invoice — contract claim, variation, allowance,
  // custom line, bill, selection, labour, markup — posts an account, a tax rate
  // and up to two tracking options. These three renderers are the single source
  // for those controls so the sections can't drift apart the way the grids had;
  // a section that owns a real 1:1 grid renders them as columns, and one whose
  // Xero line has no single row of its own (labour, markup) renders the same
  // controls inline via `xeroInlineControls`.
  const XERO_CELL_CLS =
    "h-7 text-table border-0 bg-transparent shadow-none focus:ring-1 focus:ring-ring px-1.5 rounded-sm w-full";

  // What the push will actually use when a line carries no override, mirroring
  // resolveClientInvoiceFallbackAccount on the server: company default, else the
  // Xero revenue account literally named "Sales". Shown as the placeholder so an
  // unset line reads as its real posting account rather than as blank.
  const defaultAccountCode =
    companySettings?.clientInvoiceDefaultXeroAccount ||
    xeroAccounts.find((a) => (a.name || "").trim().toLowerCase() === "sales")?.code ||
    "";
  const defaultAccountLabel = (() => {
    if (!defaultAccountCode) return "— Account —";
    const acc = xeroAccounts.find((a) => a.code === defaultAccountCode);
    return acc ? `${acc.code} — ${acc.name}` : defaultAccountCode;
  })();

  const xeroTaxControl = (key: string) => {
    // Custom lines keep their rate on their own row; the rest in the overrides map.
    const custom = key.startsWith("custom#") ? customLines[Number(key.slice("custom#".length))] : undefined;
    const current = custom ? customTaxType(custom) : taxTypeForKey(key);
    // Fall back to the two rates every AU org has when Xero isn't reachable,
    // so the column is still usable rather than a free-text guess.
    const rates = taxRateOptions;
    return (
      // Radix emits "" for a value it can't match — never save that as a rate.
      <Select value={current} onValueChange={(v) => v && setXeroByKey(key, { taxType: v })}>
        <SelectTrigger className={XERO_CELL_CLS} data-testid={`select-tax-${key}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {rates.map((r) => (
            <SelectItem key={r.taxType} value={r.taxType}>{r.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  };

  const xeroTrackingControl = (
    key: string,
    cat: { trackingCategoryId: string; name: string; options?: Array<{ trackingOptionId: string; name: string }> },
  ) => (
    <Select
      value={lineXeroOverrides[key]?.tracking?.[cat.trackingCategoryId] || "__none__"}
      onValueChange={(v) =>
        setXeroByKey(key, {
          tracking: {
            ...(lineXeroOverrides[key]?.tracking ?? {}),
            [cat.trackingCategoryId]: v === "__none__" ? "" : v,
          },
        })
      }
    >
      <SelectTrigger className={XERO_CELL_CLS} data-testid={`select-tracking-${cat.trackingCategoryId}-${key}`}>
        <SelectValue
          placeholder={
            cat.trackingCategoryId === xeroStatus?.trackingCategory2Id && projectTrackingOptionName
              ? projectTrackingOptionName
              : `— ${cat.name} —`
          }
        />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__none__">
          <span className="text-muted-foreground">
            {cat.trackingCategoryId === xeroStatus?.trackingCategory2Id && projectTrackingOptionName
              ? `${projectTrackingOptionName} (from project)`
              : "— Project default —"}
          </span>
        </SelectItem>
        {(cat.options ?? []).map((o) => (
          <SelectItem key={o.trackingOptionId} value={o.trackingOptionId}>{o.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  // Mirror of setXeroByKey's routing on the read side: a custom line keeps its
  // account on its own row, everything else in the overrides map.
  const xeroAccountValue = (key: string) => {
    if (key.startsWith("custom#")) {
      return customLines[Number(key.slice("custom#".length))]?.xeroAccountCode || "";
    }
    return lineXeroOverrides[key]?.account || "";
  };

  const xeroAccountControl = (key: string) => {
    const value = xeroAccountValue(key);
    return xeroAccounts.length > 0 ? (
      <Select
        value={value || "__none__"}
        onValueChange={(v) => setXeroByKey(key, { account: v === "__none__" ? null : v })}
      >
        <SelectTrigger className={XERO_CELL_CLS} data-testid={`select-account-${key}`}>
          <SelectValue placeholder={defaultAccountLabel} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__none__">
            <span className="text-muted-foreground">{defaultAccountLabel} (default)</span>
          </SelectItem>
          {xeroAccounts.map((acc) => (
            <SelectItem key={acc.code} value={acc.code}>{acc.code} — {acc.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : (
      <input
        value={value}
        onChange={(e) => setXeroByKey(key, { account: e.target.value || null })}
        placeholder={defaultAccountLabel}
        className="w-full h-7 px-1.5 text-table bg-transparent border-0 outline-none focus:ring-1 focus:ring-ring rounded-sm placeholder:text-muted-foreground/30"
        data-testid={`input-account-${key}`}
      />
    );
  };

  // Xero allows two tracking categories per line, so only the first two are
  // offered. Empty when the org doesn't use tracking, keeping the grid narrower.
  const xeroTrackingCats = () => (xeroTrackingCategories ?? []).slice(0, 2);

  // The Tax / tracking / Account columns, in that order, for any grid whose rows
  // map 1:1 onto Xero lines. `keyOf` returns the row's override identity.
  const xeroLineColumns = <T,>(keyOf: (row: T) => string): LineItemColumn<T>[] => {
    const cols: LineItemColumn<T>[] = [];
    if (isColVisible("tax"))
      cols.push({ key: "taxType", header: "Tax", width: 128, truncate: false, cell: (r) => xeroTaxControl(keyOf(r)) });
    for (const cat of (isColVisible("tracking") ? xeroTrackingCats() : [])) {
      cols.push({
        key: `tracking-${cat.trackingCategoryId}`, header: cat.name, width: 128, truncate: false,
        cell: (r) => xeroTrackingControl(keyOf(r), cat),
      });
    }
    if (isColVisible("account"))
      cols.push({ key: "account", header: "Account", width: 128, truncate: false, cell: (r) => xeroAccountControl(keyOf(r)) });
    return cols;
  };

  const claimLineColumns = (): LineItemColumn<ClaimLine>[] => {
    const exOf = (incAmt: number) => incAmt / (1 + GST_RATE);
    const cols: LineItemColumn<ClaimLine>[] = [];
    // Name/description/claim% hold inline editors on the contract grid, so they
    // opt out of LineItemTable's truncating wrapper.
    if (isColVisible("name"))
      cols.push({ key: "name", header: "Name", width: 160, truncate: false, className: "font-medium", cell: (l) => l.name });
    if (isColVisible("description"))
      cols.push({ key: "description", header: "Description", width: 260, truncate: false, className: "text-muted-foreground", cell: (l) => l.description });
    if (isColVisible("claimPercent"))
      cols.push({ key: "claimPercent", header: "Claim %", align: "right", width: 80, truncate: false, cell: (l) => l.claimPercentCell });
    if (isColVisible("claimAmount"))
      cols.push({ key: "claimAmount", header: "Claim $", align: "right", width: 112, className: "font-medium", cell: (l) => formatCurrency(l.claimAmt) });
    // Tax, tracking and Account sit inline, exactly as they do on Custom Lines —
    // the "Set all" popover is for setting them in bulk, not the only way there.
    cols.push(...xeroLineColumns<ClaimLine>((l) => l.xeroKey));
    if (isColVisible("amountExTax"))
      cols.push({ key: "amountExTax", header: "Ex Tax", align: "right", width: 112, cell: (l) => formatCurrency(exOf(l.claimAmt)) });
    if (isColVisible("amountTax"))
      cols.push({ key: "amountTax", header: "Tax", align: "right", width: 96, cell: (l) => formatCurrency(l.claimAmt - exOf(l.claimAmt)) });
    if (isColVisible("amountIncTax"))
      cols.push({ key: "amountIncTax", header: "Inc Tax", align: "right", width: 112, className: "font-medium", cell: (l) => formatCurrency(l.claimAmt) });
    return cols;
  };

  // The same three columns for the Bills/Selections grids, which are plain
  // <Table>s rather than LineItemTables. Heads and cells are emitted as
  // fragments so both stay in step — add a column in one, add it in the other.
  const xeroPostingHeads = () => {
    return (
      <>
        {isColVisible("tax") && <TableHead className="w-32">Tax</TableHead>}
        {(isColVisible("tracking") ? xeroTrackingCats() : []).map((cat) => (
          <TableHead className="w-32" key={cat.trackingCategoryId}>{cat.name}</TableHead>
        ))}
        {isColVisible("account") && <TableHead className="w-40">Account</TableHead>}
      </>
    );
  };

  const xeroPostingCells = (key: string) => {
    return (
      <>
        {isColVisible("tax") && <TableCell className="py-1 w-32">{xeroTaxControl(key)}</TableCell>}
        {(isColVisible("tracking") ? xeroTrackingCats() : []).map((cat) => (
          <TableCell className="py-1 w-32" key={cat.trackingCategoryId}>{xeroTrackingControl(key, cat)}</TableCell>
        ))}
        {isColVisible("account") && <TableCell className="py-1 w-40">{xeroAccountControl(key)}</TableCell>}
      </>
    );
  };

  // Labour and the markup line each post a single Xero line with no row of their
  // own to hang a column on, so they get the same three controls in a strip.
  // Hidden with the columns, so the picker still governs the whole invoice.
  const xeroInlineControls = (key: string, testId: string) => {
    const cats = isColVisible("tracking") ? xeroTrackingCats() : [];
    if (!isColVisible("tax") && !isColVisible("account") && cats.length === 0) return null;
    return (
      <div className="flex items-center gap-1.5 flex-wrap justify-end" data-testid={`xero-inline-${testId}`}>
        <SiXero className="w-3 h-3 text-muted-foreground shrink-0" />
        {isColVisible("tax") && <div className="w-32">{xeroTaxControl(key)}</div>}
        {cats.map((cat) => (
          <div className="w-32" key={cat.trackingCategoryId}>{xeroTrackingControl(key, cat)}</div>
        ))}
        {isColVisible("account") && <div className="w-40">{xeroAccountControl(key)}</div>}
      </div>
    );
  };

  // Section header bar shared by every sub-section: accent dot, label, and a
  // right-hand slot for the section total, its action, or a collapse chevron.
  // One bar so the sections can't drift apart the way the grids had.
  // Same vocabulary as DocumentSection on the other detail pages: a role
  // tick, a 16px heading for a card's title, and the 11px label for a
  // sub-section inside it. This page keeps two levels (card → sub-sections)
  // because the invoice really is grouped that way.
  const sectionTick = (role: SectionRole, big = false) => (
    <span
      className={cn("w-1 rounded-sm flex-shrink-0", big ? "h-5" : "h-4")}
      style={{ background: ROLE_ACCENT[role] }}
      aria-hidden
    />
  );
  const subLabel = (label: string, role: SectionRole) => (
    <span className="flex items-center gap-2.5 min-w-0">
      {sectionTick(role)}
      <span className="doc-section-label truncate">{label}</span>
    </span>
  );
  const sectionHeader = (opts: {
    label: string;
    /** "card" titles a whole card; "section" titles a band inside one. */
    variant?: "card" | "section";
    role?: SectionRole;
    right?: ReactNode;
    icon?: ReactNode;
    onToggle?: () => void;
    collapsed?: boolean;
    testId?: string;
  }) => (
    <div
      className={cn(
        "flex items-center justify-between px-3.5 gap-2 bg-card",
        opts.variant === "card" ? "h-[50px]" : "h-10 border-b border-border/60",
        opts.onToggle && "cursor-pointer hover-elevate",
      )}
      onClick={opts.onToggle}
      data-testid={opts.testId}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {sectionTick(opts.role ?? "meta", opts.variant === "card")}
        <span className={cn("truncate", opts.variant === "card" ? "doc-section-heading" : "doc-section-label")}>
          {opts.label}
        </span>
        {opts.icon}
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        {opts.right}
        {opts.collapsed !== undefined &&
          (opts.collapsed ? (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
          ))}
      </div>
    </div>
  );

  // The action that opens a picker, sized to sit in a section header.
  const sectionAction = (label: string, onClick: () => void, testId: string) => (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
      data-testid={testId}
    >
      <Plus className="w-3 h-3" />
      {label}
    </button>
  );

  // Header treatment shared by every line grid on this page, matched to the
  // allowance grid (LineItemsTable): 9px uppercase semibold in muted-foreground
  // — literal 9px, not the `text-label` token, because tailwind-merge reads
  // `text-label` as a text-COLOUR utility and drops it in favour of the colour
  // class beside it (the same reason <TableHead>'s own text-label never lands)
  // under a hairline rule. No fill — --table-header-bg is 2% off white and
  // vanishes on a card. The rule must sit on the th, not the thead: the table
  // is border-separate, and that border model never paints row-group borders.
  const GRID_HEADER =
    "bg-transparent [&_th]:border-b [&_th]:border-border [&_th]:text-[9px] [&_th]:text-muted-foreground [&_th]:font-semibold";

  // All three grids stack in one document, so they share a resize namespace —
  // dragging a column on any of them keeps the whole invoice aligned.
  const renderClaimGrid = (lines: ClaimLine[], testId: string) => (
    <LineItemTable
      fixedLayout
      filler
      resizeNamespace="client-invoice-claim-lines"
      headerClassName={GRID_HEADER}
      data={lines}
      columns={claimLineColumns()}
      rowKey={(l) => l.key}
      testId={testId}
      rowTestId={(l) => `row-${testId}-${l.key}`}
      actions={(l) => !l.onRemove ? null : (
        <button
          type="button"
          onClick={l.onRemove}
          className="text-muted-foreground hover:text-destructive"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    />
  );



  // ── render ────────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full" data-testid="page-client-invoice-detail">
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col h-full">
          {/* Shared detail frame: header and cards share one 1280px column. */}
          <DetailFrame
            data-testid="client-invoice-frame"
            header={
              <DocumentHeader
                onBack={handleCancel}
                title={isEditMode ? form.watch("invoiceNumber") || "Invoice" : "New invoice"}
                status={isEditMode && invoice?.status ? (
                  <StatusBadge
                    status={effectiveInvoiceStatus(invoice as any)}
                    label={INVOICE_STATUS_LABEL[effectiveInvoiceStatus(invoice as any)]}
                  />
                ) : undefined}
                context={[form.watch("name"), currentProject?.name].filter(Boolean).join(" · ") || null}
                strip={[
                  { label: "Total", value: formatCurrency(total) },
                  // A draft re-reads the live contract, variations and bills, so
                  // its total can differ from the saved one the invoices list
                  // shows. Say so, instead of two screens silently disagreeing.
                  ...(!isViewOnly && invoice && Math.round(total * 100) !== (invoice.totalAmount ?? 0)
                    ? [{ label: "Last saved", value: formatCurrency((invoice.totalAmount ?? 0) / 100), className: "text-muted-foreground" }]
                    : []),
                  { label: "Paid", value: formatCurrency(paid), className: paid ? "text-sage" : "text-muted-foreground/60" },
                  ...(form.watch("dueDate") ? [{ label: "Due date", value: format(form.watch("dueDate") as Date, "d MMM yyyy") }] : []),
                ]}
                headline={{
                  label: "Amount due",
                  value: formatCurrency(due),
                  className: due <= 0 ? "text-sage" : undefined,
                }}
                data-testid="header-client-invoice"
                actions={
                  <>
                {/* Share with the client — what puts this claim into their
                    payment schedule before it is sent. The figure freezes on
                    the press; editing afterwards never moves it, which is the
                    whole point. Gated on Send, like issuing: telling a client a
                    number is the same kind of commitment. */}
                {isEditMode && invoice && !isClaimIssued(invoice as any) && canSendInvoices && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() => shareWithClientMutation.mutate(!isClaimShared(invoice as any))}
                        disabled={shareWithClientMutation.isPending}
                        className={cn(
                          "h-7 px-2.5 text-xs border rounded-md whitespace-nowrap hover-elevate active-elevate-2 flex items-center gap-1",
                          isClaimShared(invoice as any)
                            ? "text-status-info border-status-info/30"
                            : "text-muted-foreground",
                        )}
                        data-testid="button-share-with-client"
                      >
                        {shareWithClientMutation.isPending ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : isClaimShared(invoice as any) ? (
                          <Eye className="w-3 h-3" />
                        ) : (
                          <EyeOff className="w-3 h-3" />
                        )}
                        <span>{isClaimShared(invoice as any) ? "Shared" : "Share with client"}</span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {isClaimShared(invoice as any)
                        ? `The client sees ${formatCurrency(((invoice as any).clientSharedAmountCents ?? 0) / 100)} in their payment schedule. Editing this claim won't change what they see.`
                        : "Put this claim in the client's payment schedule, at today's amount."}
                    </TooltipContent>
                  </Tooltip>
                )}

                {isEditMode && invoice?.status === "draft" && canSendInvoices && !awaitingApproval && (
                  <button
                    type="button"
                    onClick={() => sendInvoiceMutation.mutate()}
                    disabled={sendInvoiceMutation.isPending}
                    className="h-7 px-2.5 text-xs border rounded-md whitespace-nowrap hover-elevate active-elevate-2 flex items-center gap-1"
                    data-testid="button-send-invoice"
                  >
                    <Send className="w-3 h-3" />
                    <span>Send Invoice</span>
                  </button>
                )}

                {isEditMode && !awaitingApproval && (
                  <button
                    type="button"
                    onClick={handleOpenInvoiceSendModal}
                    className="h-7 px-2.5 text-xs border rounded-md whitespace-nowrap hover-elevate active-elevate-2 flex items-center gap-1"
                    data-testid="button-email-invoice"
                  >
                    <Mail className="w-3 h-3" />
                    <span>Email</span>
                  </button>
                )}
                {/* Xero Sync toggle — shown in both create and edit mode; disabled when Xero not connected */}
                <Tooltip>
                    <TooltipTrigger asChild>
                      <div className={cn(
                        "relative flex items-center gap-1.5 px-2 h-7 border rounded-md text-xs",
                        xeroStatus?.connected
                          ? "text-status-info border-status-info/30"
                          : "text-muted-foreground border-border opacity-60 cursor-not-allowed"
                      )}>
                        <Switch
                          id="sendToXero"
                          checked={sendToXero}
                          onCheckedChange={xeroStatus?.connected ? setSendToXero : undefined}
                          disabled={!xeroStatus?.connected}
                          className="scale-75 data-[state=checked]:bg-status-info"
                          data-testid="toggle-send-to-xero"
                        />
                        <label htmlFor="sendToXero" className={cn("select-none whitespace-nowrap flex items-center gap-1", xeroStatus?.connected ? "cursor-pointer" : "cursor-not-allowed")}>
                          <SiXero className="w-3 h-3" />
                          Sync to Xero
                        </label>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent>
                      {!xeroStatus?.connected
                        ? "Connect Xero in Settings to enable automatic sync"
                        : sendToXero
                        ? "Invoice will auto-sync to Xero on save"
                        : "Enable to auto-push this invoice to Xero on save"}
                    </TooltipContent>
                  </Tooltip>

                {/* Synced badge with Xero invoice number */}
                {isEditMode && invoice?.xeroInvoiceId && (
                  <span className="text-data text-status-success flex items-center gap-1 px-2 h-7 border border-sage/40 rounded-md bg-sage-light" data-testid="badge-synced-to-xero">
                    <SiXero className="w-3 h-3" />
                    {invoice.xeroInvoiceNumber ? `#${invoice.xeroInvoiceNumber}` : "Synced"}
                  </span>
                )}

                {/* Approve — distinct from saving. Saving records what the
                    invoice says; approving authorises it in Xero, which makes it
                    a live receivable and locks the contract price it claims
                    against. Shown until the invoice has been approved. */}
                {isEditMode && xeroStatus?.connected && !invoice?.xeroInvoiceId && (
                  <button
                    type="button"
                    onClick={handlePushToXero}
                    disabled={xeroPushing}
                    className="h-7 px-2.5 text-xs border rounded-md whitespace-nowrap bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-1"
                    data-testid="button-approve-invoice"
                  >
                    {xeroPushing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Check className="w-3 h-3" />
                    )}
                    <span>Approve</span>
                  </button>
                )}

                {/* Approved but not yet sent — the two are separate in Xero
                    (AUTHORISED vs SentToContact) and now separate here too. */}
                {isEditMode && invoice?.status === "approved" && (
                  <span
                    className="text-data text-status-info flex items-center gap-1 px-2 h-7 border border-status-info/30 rounded-md"
                    data-testid="badge-approved"
                  >
                    <Check className="w-3 h-3" />
                    Approved
                  </span>
                )}
                  </>
                }
                primaryAction={
                  <>
                {isViewOnly && (invoice?.paidAmount ?? 0) > 0 ? (
                  // Paid or part-paid: locked, as in Xero. The server refuses a
                  // save that moves the total, number or date (INVOICE_HAS_PAYMENTS).
                  <span
                    className="h-7 px-2.5 text-xs border rounded-md text-muted-foreground flex items-center gap-1"
                    title="A payment is recorded on this invoice. Remove the payment to edit it."
                    data-testid="text-invoice-paid-locked"
                  >
                    <Lock className="w-3 h-3" />
                    <span>Paid — locked</span>
                  </span>
                ) : isViewOnly ? (
                  <button
                    key="edit"
                    type="button"
                    onClick={(e) => {
                      // Edit and Save share this slot: without this, the click
                      // that unlocks the invoice also submitted it (see BillDetail).
                      e.preventDefault();
                      setEditUnlocked(true);
                    }}
                    className="h-7 px-2.5 text-xs border rounded-md whitespace-nowrap bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5"
                    data-testid="button-edit-invoice"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                ) : (
                <button
                  key="save"
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  className="h-7 px-2.5 text-xs border rounded-md whitespace-nowrap bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5"
                  data-testid="button-save-invoice"
                >
                  {(createMutation.isPending || updateMutation.isPending) ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <FileText className="w-3 h-3" />
                  )}
                  <span>{isEditMode ? "Update" : "Create"} Invoice</span>
                </button>
                )}

                {isEditMode && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="h-7 w-7 flex items-center justify-center rounded-md hover-elevate active-elevate-2 text-muted-foreground"
                        data-testid="button-invoice-actions"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuItem onClick={() => setInvoicePreviewOpen(true)} data-testid="menu-preview-invoice">
                        <Eye className="w-3.5 h-3.5 mr-2" />
                        Preview
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={handleDownloadInvoicePdf} disabled={invoicePdfGenerating} data-testid="menu-download-invoice-pdf">
                        <Download className="w-3.5 h-3.5 mr-2" />
                        Download PDF
                      </DropdownMenuItem>
                      {xeroStatus?.connected && invoice?.xeroInvoiceId && (
                        <DropdownMenuItem
                          onClick={() => pullFromXeroMutation.mutate()}
                          disabled={pullFromXeroMutation.isPending}
                          data-testid="menu-sync-from-xero"
                        >
                          <RefreshCw className="w-3.5 h-3.5 mr-2" />
                          Refresh status from Xero
                        </DropdownMenuItem>
                      )}
                      {/* Already in Xero (pushed twice and the linked copy
                          deleted, or raised there directly): point this
                          invoice at it instead of creating another. */}
                      {xeroStatus?.connected && !invoice?.xeroInvoiceId && (
                        <DropdownMenuItem onClick={() => setXeroLinkOpen(true)} data-testid="menu-link-xero-invoice">
                          <Link2 className="w-3.5 h-3.5 mr-2" />
                          Link to Xero invoice…
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => duplicateInvoiceMutation.mutate()} disabled={duplicateInvoiceMutation.isPending} data-testid="menu-duplicate-invoice">
                        <Copy className="w-3.5 h-3.5 mr-2" />
                        Duplicate
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      {/* Deleting an invoice that exists in Xero would strand an
                          AUTHORISED receivable there with nothing pointing at it,
                          so the option is only offered before it is approved. */}
                      <DropdownMenuItem
                        onClick={() => setDeleteConfirmOpen(true)}
                        className="text-destructive focus:text-destructive"
                        data-testid="menu-delete-invoice"
                      >
                        <Trash2 className="w-3.5 h-3.5 mr-2" />
                        {invoice?.xeroInvoiceId ? "Void & delete" : "Delete"}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                  </>
                }
              />
            }
          >

                {/* The claim has moved away from what the client was told.
                    Deliberately a builder-only banner: the client is NOT shown
                    the drift, because a figure that does not move is the entire
                    reason the frozen one exists. This is the prompt to decide
                    whether they should be told the new number. */}
                {isEditMode && invoice && hasSharedAmountDrift(invoice as any) && (
                  <div
                    className="rounded-lg border border-amber/40 bg-amber-light px-3 py-2 flex items-center justify-between gap-3"
                    data-testid="banner-shared-amount-drift"
                  >
                    <div className="text-xs">
                      <span className="font-medium">The client is still seeing{" "}
                        {formatCurrency(((invoice as any).clientSharedAmountCents ?? 0) / 100)}.
                      </span>{" "}
                      <span className="text-muted-foreground">
                        This claim is now{" "}
                        {formatCurrency(((invoice as any).totalAmount ?? 0) / 100)}
                        {" — "}
                        {sharedAmountDrift(invoice as any) > 0 ? "up" : "down"}{" "}
                        {formatCurrency(Math.abs(sharedAmountDrift(invoice as any)) / 100)}.
                      </span>
                    </div>
                    {canSendInvoices && (
                      <button
                        type="button"
                        onClick={() => shareWithClientMutation.mutate(true)}
                        disabled={shareWithClientMutation.isPending}
                        className="h-6 shrink-0 px-2 text-xs border rounded-md bg-card hover-elevate active-elevate-2"
                        data-testid="button-reshare-with-client"
                      >
                        Share the new amount
                      </button>
                    )}
                  </div>
                )}

                {/* A disabled fieldset disables every native control and Radix
                    trigger in the invoice's own content — that is view mode.
                    Payments and attachments sit outside it and stay live. */}
                {isViewOnly ? (
                  <InvoiceDocumentView
                    fields={[
                      { label: "Invoice", value: form.getValues("name"), testId: "text-invoice-name" },
                      { label: "Invoice no.", value: invoice?.invoiceNumber, testId: "text-invoice-number" },
                      { label: "To", value: clientContact?.name, testId: "text-invoice-client" },
                      { label: "Project", value: (currentProject as any)?.name, testId: "text-invoice-project" },
                      { label: "Date", value: invoice?.invoiceDate ? format(new Date(invoice.invoiceDate), "d MMM yyyy") : "", testId: "text-invoice-date" },
                      { label: "Due date", value: invoice?.dueDate ? format(new Date(invoice.dueDate), "d MMM yyyy") : "", testId: "text-invoice-due-date" },
                      { label: "Type", value: invoiceType === "cost_plus" ? "Cost plus" : "Progress claim" },
                      {
                        label: "Xero",
                        value: invoice?.xeroInvoiceId
                          ? `Sent${(invoice as any).xeroInvoiceNumber ? ` (${(invoice as any).xeroInvoiceNumber})` : ""}`
                          : "Not sent",
                        testId: "text-invoice-xero",
                      },
                    ]}
                    introductionHtml={invoice?.introductionText}
                    lines={documentLines}
                    totals={
                      savedSnapshot
                        ? {
                            subtotalCents: (invoice?.subtotal ?? 0) + ((invoice as any)?.markupAmount ?? 0),
                            gstCents: invoice?.gstAmount ?? 0,
                            totalCents: invoice?.totalAmount ?? 0,
                            paidCents: invoice?.paidAmount ?? 0,
                          }
                        : {
                            subtotalCents: Math.round(amountExTax() * 100),
                            gstCents: Math.round(amountTax() * 100),
                            totalCents: Math.round(amountIncTax() * 100),
                            paidCents: invoice?.paidAmount ?? 0,
                          }
                    }
                    rebuiltLive={!savedSnapshot}
                  />
                ) : (
                <fieldset className="contents" data-testid="fieldset-invoice-content">
                {/* Card 1 — Invoice Info */}
                <div className="rounded-[10px] border border-border bg-card overflow-hidden">

                  {/* Section header */}
                  {sectionHeader({ label: "Invoice info", variant: "card", role: "manual" })}

                  {/* Invoice Name + Number + Dates, with the recipient alongside —
                      an invoice header is "who" and "which invoice" read together,
                      not two stacked cards. */}
                  <div className="px-4 py-3 grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2 space-y-3">
                      <div className="grid grid-cols-3 gap-3">
                        <FormField
                          control={form.control}
                          name="name"
                          render={({ field }) => (
                            <FormItem className="col-span-2">
                              <FormLabel className="h-4 leading-none flex items-center text-[9px] text-muted-foreground uppercase tracking-wide font-semibold">Invoice Name*</FormLabel>
                              <FormControl>
                                <Input {...field} className="h-7 text-[11px]" data-testid="input-name" />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        {/* Invoice Number (auto-generated, override optional) */}
                        <FormField
                          control={form.control}
                          name="invoiceNumber"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="h-4 leading-none flex items-center gap-1.5 text-[9px] text-muted-foreground uppercase tracking-wide font-semibold">
                                Invoice Number
                                {!isEditMode && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <button
                                        type="button"
                                        onClick={() => setInvoiceNumberOverride((v) => !v)}
                                        className="text-muted-foreground hover:text-foreground"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      {invoiceNumberOverride ? "Use auto-generated" : "Override number"}
                                    </TooltipContent>
                                  </Tooltip>
                                )}
                                {!isEditMode && !invoiceNumberOverride && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          queryClient.invalidateQueries({
                                            queryKey: ["/api/client-invoices/next-number", selectedProjectId],
                                          });
                                        }}
                                        className="text-muted-foreground hover:text-foreground"
                                      >
                                        <RefreshCw className="w-3 h-3" />
                                      </button>
                                    </TooltipTrigger>
                                    <TooltipContent>Re-generate number</TooltipContent>
                                  </Tooltip>
                                )}
                              </FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  readOnly={isEditMode || !invoiceNumberOverride}
                                  className={cn(
                                    "h-7 text-[11px]",
                                    !invoiceNumberOverride && !isEditMode
                                      ? "text-muted-foreground cursor-default"
                                      : ""
                                  )}
                                  data-testid="input-invoice-number"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>

                      {/* Invoice Date + Due Date + Type */}
                      <div className="grid grid-cols-3 gap-3">
                        <FormField
                          control={form.control}
                          name="invoiceDate"
                          render={({ field }) => (
                            <FormItem className="flex flex-col">
                              <FormLabel className="h-4 leading-none flex items-center text-[9px] text-muted-foreground uppercase tracking-wide font-semibold">Invoice Date</FormLabel>
                              <Popover open={invoiceDateOpen} onOpenChange={setInvoiceDateOpen}>
                                <PopoverTrigger asChild>
                                  <FormControl>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className={cn(
                                        "h-7 min-h-7 w-full justify-start text-left font-normal text-[11px] px-2",
                                        "border-input bg-background hover:bg-background",
                                        !field.value && "text-muted-foreground"
                                      )}
                                      data-testid="button-invoice-date"
                                    >
                                      <CalendarIcon className="mr-1.5 h-3 w-3" />
                                      {field.value ? format(field.value, "d MMM yyyy") : "Pick a date"}
                                    </Button>
                                  </FormControl>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0">
                                  <div className="p-2 border-b">
                                    <button
                                      type="button"
                                      className="w-full h-7 px-2 text-xs rounded-md border border-border/60 bg-muted/40 hover-elevate text-left"
                                      onClick={() => { field.onChange(new Date()); setInvoiceDateOpen(false); }}
                                    >
                                      Today — {format(new Date(), "d MMM yyyy")}
                                    </button>
                                  </div>
                                  <Calendar
                                    mode="single"
                                    selected={field.value}
                                    onSelect={(d) => { field.onChange(d); setInvoiceDateOpen(false); }}
                                    initialFocus
                                  />
                                </PopoverContent>
                              </Popover>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="dueDate"
                          render={({ field }) => (
                            <FormItem className="flex flex-col">
                              <FormLabel className="h-4 leading-none flex items-center text-[9px] text-muted-foreground uppercase tracking-wide font-semibold">Due Date</FormLabel>
                              <Popover open={dueDateOpen} onOpenChange={(open) => { setDueDateOpen(open); if (!open) setDueDateCustom(false); }}>
                                <PopoverTrigger asChild>
                                  <FormControl>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className={cn(
                                        "h-7 min-h-7 w-full justify-start text-left font-normal text-[11px] px-2",
                                        "border-input bg-background hover:bg-background",
                                        !field.value && "text-muted-foreground"
                                      )}
                                      data-testid="button-due-date"
                                    >
                                      <CalendarIcon className="mr-1.5 h-3 w-3" />
                                      {field.value ? format(field.value, "d MMM yyyy") : "Pick a date"}
                                      {field.value && (
                                        <span className="ml-1.5 text-muted-foreground truncate" data-testid="text-due-terms">
                                          · {termsLabel(paymentTerms) ?? "Custom"}
                                        </span>
                                      )}
                                    </Button>
                                  </FormControl>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0" align="start">
                                  {!dueDateCustom ? (
                                    <div className="p-1 w-52">
                                      <div className="px-2 pt-1 pb-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">Payment terms</div>
                                      {termsChoices.map((opt) => {
                                        const target = dueFor(form.getValues("invoiceDate") || new Date(), opt.terms);
                                        const selected = paymentTerms === opt.terms;
                                        return (
                                          <button
                                            key={`${opt.label}-${opt.terms}`}
                                            type="button"
                                            className={cn(
                                              "w-full h-8 px-2 text-sm rounded-md hover-elevate flex items-center justify-between gap-3",
                                              selected && "bg-primary-light",
                                            )}
                                            onClick={() => {
                                              termsTouched.current = true;
                                              setPaymentTerms(opt.terms);
                                              if (target) field.onChange(target);
                                              setDueDateOpen(false);
                                            }}
                                            data-testid={`button-due-terms-${opt.terms}`}
                                          >
                                            <span>{opt.label}</span>
                                            <span className="text-xs text-muted-foreground">{target ? format(target, "d MMM") : ""}</span>
                                          </button>
                                        );
                                      })}
                                      <div className="h-px bg-border my-1" />
                                      <button
                                        type="button"
                                        className="w-full h-8 px-2 text-sm rounded-md hover-elevate flex items-center justify-between gap-3"
                                        onClick={() => setDueDateCustom(true)}
                                        data-testid="button-due-custom"
                                      >
                                        <span>Custom…</span>
                                        <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground" />
                                      </button>
                                      {field.value && (
                                        <button
                                          type="button"
                                          className="w-full h-8 px-2 text-sm rounded-md text-muted-foreground hover-elevate text-left"
                                          onClick={() => { termsTouched.current = true; setPaymentTerms(null); field.onChange(undefined); setDueDateOpen(false); }}
                                        >
                                          Clear
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <div>
                                      <div className="p-1 border-b">
                                        <button
                                          type="button"
                                          className="h-8 px-2 text-sm rounded-md hover-elevate flex items-center gap-1.5 text-muted-foreground"
                                          onClick={() => setDueDateCustom(false)}
                                          data-testid="button-due-back"
                                        >
                                          <ArrowLeft className="h-3.5 w-3.5" /> Back
                                        </button>
                                      </div>
                                      <Calendar
                                        mode="single"
                                        selected={field.value}
                                        onSelect={(d) => { termsTouched.current = true; setPaymentTerms(null); field.onChange(d); setDueDateOpen(false); setDueDateCustom(false); }}
                                        initialFocus
                                      />
                                    </div>
                                  )}
                                </PopoverContent>
                              </Popover>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <div className="flex flex-col space-y-2">
                          <span className="h-4 leading-none flex items-center text-[9px] text-muted-foreground uppercase tracking-wide font-semibold">Type</span>
                          <div className="flex items-center h-7 rounded-md border border-input overflow-hidden w-full bg-background">
                          <button
                            type="button"
                            onClick={() => setInvoiceType("progress_payments")}
                            className={cn(
                              "flex-1 h-full text-[11px] leading-none whitespace-nowrap transition-colors",
                              invoiceType === "progress_payments"
                                ? "bg-primary text-primary-foreground font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            Progress
                          </button>
                          <div className="w-px h-full bg-border" />
                          <button
                            type="button"
                            onClick={() => setInvoiceType("cost_plus")}
                            className={cn(
                              "flex-1 h-full text-[11px] leading-none whitespace-nowrap transition-colors",
                              invoiceType === "cost_plus"
                                ? "bg-primary text-primary-foreground font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            Cost Plus
                          </button>
                          </div>
                        </div>
                      </div>
                      {/* Claim when — the schedule item whose finish triggers this
                          claim. The cashflow forecasts a linked draft then, and
                          the schedule shows the claim on that item. */}
                      <FormField
                        control={form.control}
                        name="scheduleItemId"
                        render={({ field }) => (
                          <FormItem className="mt-3">
                            <FormLabel className="h-4 leading-none flex items-center text-[9px] text-muted-foreground uppercase tracking-wide font-semibold">Claim when</FormLabel>
                            <FormControl>
                              <SearchableSelect
                                options={claimWhenOptions}
                                value={field.value ?? ""}
                                onValueChange={(v) => field.onChange(v || null)}
                                allowClear
                                placeholder={claimWhenLoading ? "Loading schedule…" : claimWhenOptions.length ? "Link to a schedule item…" : "No schedule items on this job"}
                                searchPlaceholder="Search the schedule…"
                                disabled={!claimWhenLoading && claimWhenOptions.length === 0}
                                triggerClassName="h-7 text-xs"
                                data-testid="select-invoice-claim-when"
                              />
                            </FormControl>
                            <ClaimWhenStatus invoice={invoice} selectedItemId={field.value} items={claimWhenItems} />
                          </FormItem>
                        )}
                      />
                    </div>

                    {/* Bill To — static context, so it reads as a panel rather than
                        another card with its own header bar. */}
                    {(currentProject || clientContact) && (
                      <div className="rounded-md border border-border/60 bg-muted/30 px-3 py-2.5 space-y-2">
                        <div className="text-[9px] text-muted-foreground uppercase tracking-wide font-semibold">Bill To</div>
                        {clientContact && (
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold truncate">{clientContact.name}</div>
                            {clientContact.company && (
                              <div className="text-[11px] text-muted-foreground truncate">{clientContact.company}</div>
                            )}
                            {(clientContact.addressFormatted || clientContact.address) && (
                              <div className="text-[11px] text-muted-foreground truncate">{clientContact.addressFormatted || clientContact.address}</div>
                            )}
                          </div>
                        )}
                        {currentProject && (
                          <div className="min-w-0 pt-1.5 border-t border-border/50">
                            <div className="text-[9px] text-muted-foreground uppercase tracking-wide font-semibold">Project</div>
                            <div className="text-[11px] font-medium truncate">{(currentProject as any).name}</div>
                            {(currentProject as any).location && (
                              <div className="text-[11px] text-muted-foreground truncate">{(currentProject as any).location}</div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>


                  {/* Introduction — closes out the invoice header, collapsed by default */}
                  <div className="border-t border-border/50">
                    <div
                      className="h-10 flex items-center justify-between px-3.5 gap-2 border-b border-border/60 cursor-pointer hover-elevate bg-card"
                      onClick={() => setIntroCollapsed((v) => !v)}
                    >
                      <div className="flex items-center gap-2">
                        {subLabel("Introduction", "client")}
                      </div>
                      {introCollapsed ? (
                        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                      )}
                    </div>
                    {!introCollapsed && (
                      <div className="px-4 py-3">
                        <FormField
                          control={form.control}
                          name="introductionText"
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <RichTextEditor
                                  content={field.value || ""}
                                  onChange={(html) => field.onChange(html)}
                                  placeholder="Enter introduction text..."
                                  disabled={isViewOnly}
                                  data-testid="editor-introduction"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    )}
                  </div>

                </div>{/* end Card 1 — Invoice Info */}


                {/* Card 2 — Financials */}
                <div className="rounded-[10px] border border-border bg-card overflow-hidden">
                  {sectionHeader({
                    label: "Financials",
                    variant: "card",
                    role: "client",
                    // The one thing the removed Xero panel did that a row can't:
                    // set a field down every line at once. Tucked behind a
                    // popover so it costs a single icon when unused.
                    right: xeroStatus?.connected ? (
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1 text-muted-foreground"
                            data-testid="button-xero-set-all"
                          >
                            <SiXero className="w-3 h-3" />
                            Set all
                          </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-64 p-3 space-y-3" align="end">
                          <p className="text-[9px] uppercase tracking-wide font-semibold text-muted-foreground">
                            Apply to every line
                          </p>
                          <div className="space-y-1.5">
                            <label className="text-[9px] uppercase tracking-wide font-semibold text-muted-foreground">Account</label>
                            <SearchableSelect
                              value=""
                              onValueChange={(v) => v && setXeroForAll({ account: v })}
                              placeholder="Select account…"
                              searchPlaceholder="Search accounts..."
                              emptyMessage="No accounts found."
                              triggerClassName="w-full h-7 text-[11px]"
                              data-testid="select-all-lines-account"
                              options={[...xeroAccounts]
                                .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
                                .map((acc) => ({ value: acc.code, label: `${acc.code} — ${acc.name}` }))}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-[9px] uppercase tracking-wide font-semibold text-muted-foreground">Tax</label>
                            <Select onValueChange={(v) => v && setXeroForAll({ taxType: v })}>
                              <SelectTrigger className="w-full h-7 text-[11px]" data-testid="select-all-lines-tax">
                                <SelectValue placeholder="Select rate…" />
                              </SelectTrigger>
                              <SelectContent>
                                {taxRateOptions.map((r) => (
                                  <SelectItem key={r.taxType} value={r.taxType}>{r.name}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          {(xeroTrackingCategories ?? []).slice(0, 2).map((cat) => (
                            <div key={cat.trackingCategoryId} className="space-y-1.5">
                              <label className="text-[9px] uppercase tracking-wide font-semibold text-muted-foreground">{cat.name}</label>
                              <Select
                                onValueChange={(v) => setXeroForAll({ tracking: { [cat.trackingCategoryId]: v } })}
                              >
                                <SelectTrigger className="w-full h-7 text-[11px]" data-testid={`select-all-tracking-${cat.trackingCategoryId}`}>
                                  <SelectValue placeholder={`Select ${cat.name.toLowerCase()}…`} />
                                </SelectTrigger>
                                <SelectContent>
                                  {(cat.options ?? []).map((o) => (
                                    <SelectItem key={o.trackingOptionId} value={o.trackingOptionId}>{o.name}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          ))}
                        </PopoverContent>
                      </Popover>
                    ) : undefined,
                  })}

                {invoiceType === "progress_payments" && (
                  <>
                    {/* Contract Price sub-section */}
                    <div data-testid="section-contract-price">
                      <div className="h-10 flex items-center justify-between px-3.5 gap-2 border-b border-border/60 bg-card">
                        <div className="flex items-center gap-2">
                          {subLabel("Contract price", "client")}
                          {!!getEffectiveContractPrice() && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge variant="secondary" className="flex items-center gap-1 text-xs">
                                  <Lock className="w-2.5 h-2.5" />
                                  Locked
                                </Badge>
                              </TooltipTrigger>
                              <TooltipContent>
                                Contract price is locked from the project's approved estimate
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {calculateContractPrice() > 0 && (
                            <span className="text-xs font-medium tabular-nums text-muted-foreground mr-1">
                              {formatCurrency(calculateContractPrice() / 100)}
                            </span>
                          )}
                          {/* Column picker */}
                          <Popover open={columnPickerOpen} onOpenChange={setColumnPickerOpen}>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="h-7 w-7 flex items-center justify-center rounded-md hover-elevate active-elevate-2"
                                data-testid="button-column-picker"
                              >
                                <Settings2 className="h-3.5 w-3.5 text-muted-foreground" />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent className="w-56 p-3" align="end">
                              <p className="text-xs font-medium mb-2 text-muted-foreground">
                                Columns — drag to reorder
                              </p>
                              <div className="space-y-1">
                                {columnConfig
                                  .slice()
                                  .sort((a, b) => a.order - b.order)
                                  .map((col) => {
                                    const def = ALL_COLUMNS.find((d) => d.id === col.id)!;
                                    return (
                                      <div
                                        key={col.id}
                                        draggable
                                        onDragStart={() => onDragStart(col.id)}
                                        onDragOver={(e) => onDragOver(col.id, e)}
                                        onDrop={() => onDrop(col.id)}
                                        className={cn(
                                          "flex items-center gap-2 p-1.5 rounded-md text-sm select-none",
                                          dragOverId === col.id
                                            ? "bg-accent"
                                            : "hover-elevate"
                                        )}
                                      >
                                        <GripVertical className="h-3 w-3 text-muted-foreground cursor-grab" />
                                        <Checkbox
                                          checked={def.required ? true : col.visible}
                                          disabled={def.required}
                                          onCheckedChange={() => toggleColumn(col.id)}
                                        />
                                        <span
                                          className={cn(
                                            "flex-1",
                                            def.required && "text-muted-foreground"
                                          )}
                                        >
                                          {def.label}
                                        </span>
                                        {def.required && (
                                          <Lock className="h-3 w-3 text-muted-foreground" />
                                        )}
                                      </div>
                                    );
                                  })}
                              </div>
                            </PopoverContent>
                          </Popover>
                        </div>
                      </div>{/* end contract price header */}

                      <div className="px-4 py-3 space-y-3">
                        {/* Progress claims need a contract: gate on the project's
                            selected estimate being marked as Contract. */}
                        {showingSavedContract && (
                          <div
                            className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
                            style={{ borderColor: "hsl(var(--amber))", backgroundColor: "hsl(var(--amber-light))" }}
                            data-testid="banner-saved-contract-claim"
                          >
                            <Lock className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "hsl(var(--amber))" }} />
                            <span>
                              No estimate is marked <strong>Contract</strong>, so this draft is showing the
                              contract claim it was saved with ({formatCurrency(calculateContractPrice() / 100)}).
                              Claim % is locked until an estimate is marked as Contract in the Estimates tab.
                            </span>
                          </div>
                        )}
                        {!hasContractEstimate && !showingSavedContract && (
                          <div
                            className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
                            style={{ borderColor: "hsl(var(--amber))", backgroundColor: "hsl(var(--amber-light))" }}
                            data-testid="banner-no-contract-estimate"
                          >
                            <Lock className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "hsl(var(--amber))" }} />
                            <span>
                              Progress claims need a contract. Mark this project's estimate as{" "}
                              <strong>Contract</strong> in the Estimates tab to enable claiming.
                            </span>
                          </div>
                        )}

                        {/* Sent invoices are locked to the contract price at send time —
                            warn when the live estimate has since drifted. */}
                        {contractPriceDrifted && (
                          <div
                            className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
                            style={{ borderColor: "hsl(var(--coral))", backgroundColor: "hsl(var(--coral-light))" }}
                            data-testid="banner-contract-price-drift"
                          >
                            <Lock className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "hsl(var(--coral))" }} />
                            <span>
                              The contract price has changed since this invoice was sent
                              (now {formatCurrency((contractMetrics?.originalContractPriceIncGstCents ?? 0) / 100)},
                              invoiced at {formatCurrency((invoice?.lockedContractPrice ?? 0) / 100)}).
                              This invoice keeps the amount it was sent with.
                            </span>
                          </div>
                        )}

                        {/* Committed, but claiming against a price that can still
                            move. True for the invoices backfilled by 0050: they
                            were approved in Xero before Morada stamped a price,
                            and that moment cannot be reconstructed. */}
                        {!!invoice && invoice.status !== "draft" && invoice.lockedContractPrice == null && (
                          <div
                            className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
                            style={{ borderColor: "hsl(var(--amber))", backgroundColor: "hsl(var(--amber-light))" }}
                            data-testid="banner-contract-price-unconfirmed"
                          >
                            <Lock className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "hsl(var(--amber))" }} />
                            <span>
                              Contract price not confirmed on this invoice — it reads the project's
                              live contract price, so editing the contract estimate will change what
                              this invoice claims against. Re-approving stamps the current price.
                            </span>
                          </div>
                        )}

                        {/* Locked contract price display (read-only — sourced from contract estimate) */}
                        {(() => {
                          const baseCents = getEffectiveContractPrice();
                          const isLocked = !!invoice && invoice.status !== "draft" && invoice.lockedContractPrice != null;
                          return (
                            <div className="flex items-center gap-3 py-2 border-b">
                              <span className="text-xs text-muted-foreground uppercase tracking-wide">
                                {isLocked ? "Contract Price (locked at send)" : "Contract Price"}
                              </span>
                              <span className="font-semibold text-sm" data-testid="text-locked-contract-price">
                                {baseCents ? formatCurrency(baseCents / 100) : (
                                  <span className="text-muted-foreground italic">Not set</span>
                                )}
                              </span>
                              <span className="text-xs text-muted-foreground italic">
                                {isLocked ? "frozen when the invoice was sent (inc GST)" : "from contract estimate (inc GST)"}
                              </span>
                            </div>
                          );
                        })()}

                        {/* Claim rows table */}
                        {contractClaimRows.length > 0 ? (
                          <>
                            {(() => {
                              const contractRowCents = getContractClaimRowCents();
                              return renderClaimGrid(
                                contractClaimRows.map((row) => ({
                                  key: row.id,
                                  xeroKey: lineAccountKey("contract", row.id),
                                  name: (
                                    <Input
                                      value={row.name}
                                      onChange={(e) => updateContractClaimRow(row.id, "name", e.target.value)}
                                      className="h-7 text-table border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring px-1.5 rounded-sm placeholder:text-muted-foreground/30"
                                      placeholder="Claim name"
                                    />
                                  ),
                                  description: (
                                    <Input
                                      value={row.description}
                                      onChange={(e) => updateContractClaimRow(row.id, "description", e.target.value)}
                                      className="h-7 text-table border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring px-1.5 rounded-sm placeholder:text-muted-foreground/30"
                                      placeholder="Description"
                                    />
                                  ),
                                  // Contract claim rows live in the contract_claim_rows jsonb
                                  // column and are validated by a bare z.number(), so fractional
                                  // claims (7.5% progress payments) are storable — and this is the
                                  // field where a lost decimal is money. The old `type="number"` +
                                  // `parseFloat(...) || 0` pair could not express one: `.value`
                                  // reads "" at "7.", so the field collapsed to 0 mid-keystroke.
                                  // (The `step="0.01"` it used to carry patched the adjacent
                                  // stepMismatch symptom of the same root cause.)
                                  claimPercentCell: (
                                    <NumericInput
                                      min={0}
                                      disabled={showingSavedContract}
                                      value={row.claimPercent}
                                      onCommit={(v) => updateContractClaimRow(row.id, "claimPercent", v ?? 0)}
                                      emptyValue={0}
                                      className="h-7 w-16 text-right text-table ml-auto border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring px-1.5 rounded-sm"
                                    />
                                  ),
                                  claimAmt: (contractRowCents[row.id] ?? 0) / 100,
                                  onRemove: showingSavedContract ? undefined : () => removeContractClaimRow(row.id),
                                })),
                                "contract-claim-lines",
                              );
                            })()}
                          </>
                        ) : (
                          <p className="text-table text-muted-foreground text-center py-2">
                            {hasContractEstimate
                              ? 'No claim rows yet. Click "Add Claim Row" to begin.'
                              : "Claiming is disabled until an estimate is marked as Contract."}
                          </p>
                        )}

                        <div className="mt-1 flex items-center gap-3">
                          {contractClaimRows.length < 5 && !showingSavedContract && (
                            <button
                              type="button"
                              onClick={addContractClaimRow}
                              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
                              data-testid="button-add-claim-row"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Claim Row
                            </button>
                          )}
                          {otherInvoicesUsedPercent > 0 && (
                            <span className="text-xs text-muted-foreground/60">
                              {remainingClaimPercent}% remaining across invoices
                            </span>
                          )}
                        </div>

                        {contractClaimRows.length > 0 && (() => {
                          const claimAmt = calculateContractPrice() / 100;
                          const exTax = claimAmt / (1 + GST_RATE);
                          const tax = claimAmt - exTax;
                          return (
                            <div className="flex justify-end pt-2 mt-1 border-t border-border/50">
                              <div className="space-y-0.5 min-w-[210px]">
                                <div className="flex justify-between gap-8 text-xs text-muted-foreground">
                                  <span>Amount ex GST</span>
                                  <span className="tabular-nums">{formatCurrency(exTax)}</span>
                                </div>
                                <div className="flex justify-between gap-8 text-xs text-muted-foreground">
                                  <span>GST (10%)</span>
                                  <span className="tabular-nums">{formatCurrency(tax)}</span>
                                </div>
                                <div className="flex justify-between gap-8 text-sm font-semibold border-t border-border/50 pt-1">
                                  <span>Total inc GST</span>
                                  <span className="tabular-nums">{formatCurrency(claimAmt)}</span>
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </div>{/* end contract price content */}
                    </div>{/* end contract price sub-section */}

                    {/* Variations sub-section */}
                    <div className="border-t border-border/50" data-testid="section-variations">
                      {sectionHeader({
                        label: "Variations",
                        role: "client",
                        right: (
                          <>
                            {selectedVariationIds.length > 0 && (
                              <span className="text-xs font-medium tabular-nums text-muted-foreground">
                                {formatCurrency(calculateVariationsTotal() / 100)}
                              </span>
                            )}
                            {sectionAction(
                              selectedVariationIds.length === 0 ? "Select Variations" : "Add",
                              () => setVariationsModalOpen(true),
                              "button-select-variations",
                            )}
                          </>
                        ),
                      })}

                      {/* Nothing selected renders no body — the header carries the
                          action, so an unused section costs one row, not a panel. */}
                      {selectedVariationIds.length > 0 && (
                        <div className="px-4 py-3">
                          <>
                            {renderClaimGrid(
                              getSelectedVariations().map((variation) => {
                                // Can't claim more than the other invoices left behind.
                                const maxClaimPct = getVariationRemainingPercent(variation.id);
                                return {
                                  key: variation.id,
                                  xeroKey: lineAccountKey("variation", variation.id),
                                  name: variation.variationNumber,
                                  description: variation.name,
                                  claimPercentCell: (
                                    <Input
                                      type="number"
                                      min="0"
                                      // invoice_variations.claim_percent is an integer column and
                                      // the Zod schema is .int(), so this field is whole-number
                                      // only — step="1" makes the browser agree. Round rather
                                      // than truncate: parseInt("7.5") silently billed 7, and
                                      // because the rounded value never changed, React left the
                                      // field reading "7.5" while state held 7. Rounding makes the
                                      // field snap to 8, so the stored number is the visible one.
                                      step="1"
                                      max={maxClaimPct}
                                      value={variationClaims[variation.id] ?? 100}
                                      onChange={(e) =>
                                        setVariationClaims((prev) => ({
                                          ...prev,
                                          [variation.id]: Math.min(
                                            maxClaimPct,
                                            Math.round(parseFloat(e.target.value)) || 0,
                                          ),
                                        }))
                                      }
                                      className="h-7 w-16 text-right text-table border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring ml-auto"
                                    />
                                  ),
                                  claimAmt: getVariationClaimCents(variation) / 100,
                                  onRemove: () =>
                                    setSelectedVariationIds((prev) => prev.filter((id) => id !== variation.id)),
                                };
                              }),
                              "variation-claim-lines",
                            )}
                            <div className="flex items-center justify-end gap-6 pt-2 border-t text-sm">
                              <span className="text-muted-foreground">
                                {showAmountsIncTax ? "Amount inc Tax:" : "Amount ex Tax:"}
                              </span>
                              <span className="font-semibold">
                                {showAmountsIncTax
                                  ? formatCurrency(calculateVariationsTotal() / 100)
                                  : formatCurrency(
                                      calculateVariationsTotal() / 100 / (1 + GST_RATE)
                                    )}
                              </span>
                            </div>
                          </>
                        </div>
                      )}{/* end variations content */}
                    </div>{/* end variations sub-section */}

                    {/* Allowances sub-section */}
                    <div className="border-t border-border/50" data-testid="section-allowances">
                      {sectionHeader({
                        label: "Allowances",
                        role: "manual",
                        right: (
                          <>
                            {selectedAllowanceIds.length > 0 && (
                              <label
                                className="flex items-center gap-1 text-xs text-muted-foreground"
                                title={`Margin added to each allowance's difference. Contract estimate's margin: ${contractAllowanceMargin}%.`}
                              >
                                Margin
                                <Input
                                  type="number"
                                  min="0"
                                  step="0.5"
                                  value={effectiveAllowanceMargin}
                                  disabled={isViewOnly}
                                  onChange={(e) => {
                                    const v = parseFloat(e.target.value);
                                    setAllowanceMarginPercent(Number.isFinite(v) && v >= 0 ? v : 0);
                                  }}
                                  className="h-6 w-14 text-right text-xs"
                                  data-testid="input-allowance-margin"
                                />
                                %
                              </label>
                            )}
                            {selectedAllowanceIds.length > 0 && (
                              <span className="text-xs font-medium tabular-nums text-muted-foreground">
                                {formatCurrency(calculateAllowancesTotal() / 100)}
                              </span>
                            )}
                            {sectionAction(
                              selectedAllowanceIds.length === 0 ? "Select Allowances" : "Add",
                              () => setAllowancesModalOpen(true),
                              "button-select-allowances",
                            )}
                          </>
                        ),
                      })}

                      {selectedAllowanceIds.length > 0 && (
                        <div className="px-4 py-3">
                          <>
                            {renderClaimGrid(
                              getSelectedAllowanceItems().map((item) => ({
                                key: item.id,
                                xeroKey: lineAccountKey("allowance", item.id),
                                name: (
                                  <div className="flex items-center gap-1.5">
                                    {item.name}
                                    <Badge variant="outline" className="text-data">
                                      {item.allowance}
                                    </Badge>
                                    <label
                                      className="flex items-center gap-1 text-xs text-muted-foreground cursor-pointer ml-1"
                                      title="Add the margin to this allowance's difference. Untick to charge or credit it at cost."
                                    >
                                      <Checkbox
                                        checked={allowanceMarginApplies(item.id)}
                                        disabled={isViewOnly}
                                        onCheckedChange={(v) =>
                                          setAllowanceApplyMargin((prev) => ({ ...prev, [item.id]: v === true }))
                                        }
                                        data-testid={`checkbox-allowance-margin-${item.id}`}
                                      />
                                      margin
                                    </label>
                                  </div>
                                ),
                                description: item.description,
                                claimPercentCell: (
                                  <Input
                                    type="number"
                                    min="0"
                                    // invoice_allowances.claim_percent is an integer column and
                                    // the Zod schema is .int() — same whole-number constraint,
                                    // and the same round-don't-truncate reasoning, as the
                                    // variation claim input above.
                                    step="1"
                                    max="100"
                                    value={allowanceClaims[item.id] ?? 100}
                                    onChange={(e) =>
                                      setAllowanceClaims((prev) => ({
                                        ...prev,
                                        [item.id]: Math.round(parseFloat(e.target.value)) || 0,
                                      }))
                                    }
                                    className="h-7 w-16 text-right text-table border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring ml-auto"
                                  />
                                ),
                                claimAmt: getAllowanceClaimCents(item) / 100,
                                onRemove: () =>
                                  setSelectedAllowanceIds((prev) => prev.filter((id) => id !== item.id)),
                              })),
                              "allowance-claim-lines",
                            )}
                            <div className="flex items-center justify-end gap-6 pt-2 border-t text-sm">
                              <span className="text-muted-foreground">
                                {showAmountsIncTax ? "Amount inc Tax:" : "Amount ex Tax:"}
                              </span>
                              <span className="font-semibold">
                                {showAmountsIncTax
                                  ? formatCurrency(calculateAllowancesTotal() / 100)
                                  : formatCurrency(
                                      calculateAllowancesTotal() / 100 / (1 + GST_RATE)
                                    )}
                              </span>
                            </div>
                          </>
                        </div>
                      )}{/* end allowances content */}
                    </div>{/* end allowances sub-section */}
                  </>
                )}

                {/* ── Cost Plus sections ── */}
                {invoiceType === "cost_plus" && (
                  <>
                    {/* Labour sub-section */}
                    <div className="border-t border-border/50" data-testid="section-labour">
                      <div className="h-10 flex items-center justify-between px-3.5 gap-2 border-b border-border/60 bg-card">
                        <div className="flex items-center gap-2">
                          {subLabel("Labour", "labour")}
                          {selectedTimesheetIds.length > 0 && (
                            <span className="text-xs tabular-nums text-muted-foreground">
                              {formatCurrency(calculateLabourTotal() / 100)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => { setModalTimesheetIds([...selectedTimesheetIds]); setLabourModalOpen(true); }}
                          className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                        >
                          <Plus className="w-3 h-3" />
                          Import Labour
                        </button>
                      </div>
                      <div className="px-4 py-3">
                        {selectedTimesheetIds.length === 0 ? (
                          <p className="text-table text-muted-foreground text-center py-2">No labour entries selected.</p>
                        ) : (<>
                        {/* Labour posts as one Xero line no matter which display
                            mode is showing, so its posting controls sit above the
                            grid instead of repeating down a column that would
                            imply per-timesheet accounts. */}
                        <div className="pb-2">{xeroInlineControls(lineAccountKey("labour"), "labour")}</div>
                        {(() => {
                          const rows = expandByCostCode(getSelectedTimesheets());
                                                    const showCostCode = labourBreakByCostCode;

                          if (labourDisplayMode === "individual") {
                            return (
                              <Table>
                                <TableHeader>
                                  <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                                    <TableHead>Date</TableHead>
                                    <TableHead>Staff</TableHead>
                                    {showCostCode && <TableHead>Cost Code</TableHead>}
                                    <TableHead className="text-right w-16">Hours</TableHead>
                                    <TableHead className="text-right w-20">Rate</TableHead>
                                    <TableHead className="text-right w-24">Total</TableHead>
                                    <TableHead className="w-8 py-0" />
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {rows.map((t: any) => {
                                    const cc = showCostCode ? costCodes.find((c: any) => c.id === t.costCodeId) : null;
                                    const rowKey = t._splitId ? `${t.id}-${t._splitId}` : t.id;
                                    return (
                                      <TableRow key={rowKey} className="h-9">
                                        <TableCell className="text-table py-1">{t.date ? format(new Date(t.date), "d MMM yyyy") : "—"}</TableCell>
                                        <TableCell className="text-table py-1">{getUserName(t.userId)}</TableCell>
                                        {showCostCode && <TableCell className="text-table py-1 text-muted-foreground">{cc?.code || cc?.name || "—"}</TableCell>}
                                        <TableCell className="text-right text-table py-1">{Number(t.duration).toFixed(1)}</TableCell>
                                        <TableCell className="text-right text-table py-1">{formatCurrency(Number(t.hourlyRate))}</TableCell>
                                        <TableCell className="text-right text-table font-medium py-1">{formatCurrency(Number(t.total))}</TableCell>
                                        <TableCell className="py-1 w-8">
                                          {!t._isSplit && (
                                            <button type="button" onClick={() => setSelectedTimesheetIds(prev => prev.filter(id => id !== t.id))} className="text-muted-foreground hover:text-destructive">
                                              <X className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </TableCell>
                                      </TableRow>
                                    );
                                  })}
                                </TableBody>
                              </Table>
                            );
                          }

                          if (labourDisplayMode === "by_user") {
                            const grouped = rows.reduce((acc: Record<string, any[]>, t: any) => {
                              const key = `${t.userId}${showCostCode ? `|${t.costCodeId || "none"}` : ""}`;
                              if (!acc[key]) acc[key] = [];
                              acc[key].push(t);
                              return acc;
                            }, {});
                            return (
                              <Table>
                                <TableHeader>
                                  <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                                    <TableHead>Staff</TableHead>
                                    {showCostCode && <TableHead>Cost Code</TableHead>}
                                    <TableHead className="text-right w-20">Hours</TableHead>
                                    <TableHead className="text-right w-20">Avg Rate</TableHead>
                                    <TableHead className="text-right w-24">Total</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {Object.entries(grouped).map(([key, group]) => {
                                    const g = group as any[];
                                    const userId = g[0].userId;
                                    const ccId = showCostCode ? g[0].costCodeId : null;
                                    const cc = showCostCode ? costCodes.find((c: any) => c.id === ccId) : null;
                                    const totalHours = g.reduce((s, t) => s + Number(t.duration), 0);
                                    const totalCost = g.reduce((s, t) => s + Number(t.total), 0);
                                    const avgRate = totalHours > 0 ? totalCost / totalHours : 0;
                                    return (
                                      <TableRow key={key} className="h-9">
                                        <TableCell className="text-table py-1 font-medium">{getUserName(userId)}</TableCell>
                                        {showCostCode && <TableCell className="text-table py-1 text-muted-foreground">{cc?.code || cc?.name || "—"}</TableCell>}
                                        <TableCell className="text-right text-table py-1">{totalHours.toFixed(1)}</TableCell>
                                        <TableCell className="text-right text-table py-1">{formatCurrency(avgRate)}</TableCell>
                                        <TableCell className="text-right text-table font-medium py-1">{formatCurrency(totalCost)}</TableCell>
                                      </TableRow>
                                    );
                                  })}
                                </TableBody>
                              </Table>
                            );
                          }

                          if (labourDisplayMode === "by_date") {
                            const grouped = rows.reduce((acc: Record<string, any[]>, t: any) => {
                              const dk = t.date ? format(new Date(t.date), "yyyy-MM-dd") : "no-date";
                              const key = showCostCode ? `${dk}|${t.costCodeId || "none"}` : dk;
                              if (!acc[key]) acc[key] = [];
                              acc[key].push(t);
                              return acc;
                            }, {});
                            const sorted = Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b));
                            return (
                              <Table>
                                <TableHeader>
                                  <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                                    <TableHead>Date</TableHead>
                                    <TableHead>Staff</TableHead>
                                    {showCostCode && <TableHead>Cost Code</TableHead>}
                                    <TableHead className="text-right w-20">Hours</TableHead>
                                    <TableHead className="text-right w-20">Avg Rate</TableHead>
                                    <TableHead className="text-right w-24">Total</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {sorted.map(([key, group]) => {
                                    const g = group as any[];
                                    const dk = key.split("|")[0];
                                    const ccId = showCostCode ? g[0].costCodeId : null;
                                    const cc = showCostCode ? costCodes.find((c: any) => c.id === ccId) : null;
                                    const staffNames = Array.from(new Set(g.map((t: any) => getUserName(t.userId)))).join(", ");
                                    const totalHours = g.reduce((s, t) => s + Number(t.duration), 0);
                                    const totalCost = g.reduce((s, t) => s + Number(t.total), 0);
                                    const avgRate = totalHours > 0 ? totalCost / totalHours : 0;
                                    return (
                                      <TableRow key={key} className="h-9">
                                        <TableCell className="text-table py-1 tabular-nums">{dk !== "no-date" ? format(new Date(dk), "d MMM yyyy") : "—"}</TableCell>
                                        <TableCell className="text-xs py-1 text-muted-foreground max-w-[140px] truncate">{staffNames}</TableCell>
                                        {showCostCode && <TableCell className="text-table py-1 text-muted-foreground">{cc?.code || cc?.name || "—"}</TableCell>}
                                        <TableCell className="text-right text-table py-1">{totalHours.toFixed(1)}</TableCell>
                                        <TableCell className="text-right text-table py-1">{formatCurrency(avgRate)}</TableCell>
                                        <TableCell className="text-right text-table font-medium py-1">{formatCurrency(totalCost)}</TableCell>
                                      </TableRow>
                                    );
                                  })}
                                </TableBody>
                              </Table>
                            );
                          }

                          // Single total
                          const grouped = showCostCode ? rows.reduce((acc: Record<string, any[]>, t: any) => {
                            const key = t.costCodeId || "none";
                            if (!acc[key]) acc[key] = [];
                            acc[key].push(t);
                            return acc;
                          }, {}) : { all: rows };
                          return (
                            <Table>
                              <TableHeader>
                                <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                                  <TableHead>Description</TableHead>
                                  {showCostCode && <TableHead>Cost Code</TableHead>}
                                  <TableHead className="text-right w-20">Hours</TableHead>
                                  <TableHead className="text-right w-20">Avg Rate</TableHead>
                                  <TableHead className="text-right w-24">Total</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {Object.entries(grouped).map(([key, group]) => {
                                  const g = group as any[];
                                  const ccId = key !== "all" ? key : null;
                                  const cc = ccId ? costCodes.find((c: any) => c.id === ccId) : null;
                                  const totalHours = g.reduce((s, t) => s + Number(t.duration), 0);
                                  const totalCost = g.reduce((s, t) => s + Number(t.total), 0);
                                  const avgRate = totalHours > 0 ? totalCost / totalHours : 0;
                                  return (
                                    <TableRow key={key} className="h-9">
                                      <TableCell className="text-table py-1 font-medium">Labour</TableCell>
                                      {showCostCode && <TableCell className="text-table py-1 text-muted-foreground">{cc?.code || cc?.name || "—"}</TableCell>}
                                      <TableCell className="text-right text-table py-1">{totalHours.toFixed(1)}</TableCell>
                                      <TableCell className="text-right text-table py-1">{formatCurrency(avgRate)}</TableCell>
                                      <TableCell className="text-right text-table font-medium py-1">{formatCurrency(totalCost)}</TableCell>
                                    </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          );
                        })()}
                        </>)}
                      </div>
                    </div>

                    {/* Bills sub-section */}
                    <div className="border-t border-border/50" data-testid="section-bills">
                      <div className="h-10 flex items-center justify-between px-3.5 gap-2 border-b border-border/60 bg-card">
                        <div className="flex items-center gap-2">
                          {subLabel("Bills", "supplier")}
                          {selectedBillIds.length > 0 && (
                            <span className="text-xs tabular-nums text-muted-foreground">
                              {formatCurrency(calculateBillsTotal() / 100)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => { setModalBillIds([...selectedBillIds]); setBillsModalOpen(true); }}
                          className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                        >
                          <Plus className="w-3 h-3" />
                          Import Bills
                        </button>
                      </div>
                      <div className="px-4 py-3">
                        {selectedBillIds.length === 0 ? (
                          <p className="text-table text-muted-foreground text-center py-2">No bills selected.</p>
                        ) : (
                          <Table>
                            <TableHeader>
                              <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                                <TableHead>Bill No.</TableHead>
                                <TableHead>Supplier</TableHead>
                                <TableHead>Date</TableHead>
                                {xeroPostingHeads()}
                                <TableHead className="text-right w-28">Cost ex GST</TableHead>
                                <TableHead className="w-8 py-0" />
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {getSelectedBills().map((b) => (
                                <TableRow key={b.id} className="h-9">
                                  <TableCell className="text-table font-medium py-1">{b.billNumber}</TableCell>
                                  <TableCell className="text-table text-muted-foreground py-1">{(b as any).supplierName || "—"}</TableCell>
                                  <TableCell className="text-table text-muted-foreground py-1">{(b as any).billDate ? format(new Date((b as any).billDate), "d MMM yyyy") : "—"}</TableCell>
                                  {xeroPostingCells(lineAccountKey("bill", b.id))}
                                  <TableCell className="text-right text-table font-medium py-1">{formatCurrency(billSubtotalCostExGstCents(b) / 100)}</TableCell>
                                  <TableCell className="py-1 w-8">
                                    <button type="button" onClick={() => setSelectedBillIds(prev => prev.filter(id => id !== b.id))} className="text-muted-foreground hover:text-destructive">
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        )}
                      </div>
                    </div>

                    {/* Selections sub-section */}
                    <div className="border-t border-border/50" data-testid="section-selections">
                      <div className="h-10 flex items-center justify-between px-3.5 gap-2 border-b border-border/60 bg-card">
                        <div className="flex items-center gap-2">
                          {subLabel("Selections", "client")}
                          {selectedSelectionOptionIds.length > 0 && (
                            <span className="text-xs tabular-nums text-muted-foreground">
                              {formatCurrency(calculateSelectionsTotal() / 100)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => { setModalSelectionOptionIds([...selectedSelectionOptionIds]); setSelectionsModalOpen(true); }}
                          className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                        >
                          <Plus className="w-3 h-3" />
                          Import Selections
                        </button>
                      </div>
                      <div className="px-4 py-3">
                        {selectedSelectionOptionIds.length === 0 ? (
                          <p className="text-table text-muted-foreground text-center py-2">No selections added.</p>
                        ) : (
                          <Table>
                            <TableHeader>
                              <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                                <TableHead>Selection</TableHead>
                                <TableHead>Option</TableHead>
                                <TableHead className="text-right w-16">Qty</TableHead>
                                <TableHead className="w-16">Unit</TableHead>
                                {xeroPostingHeads()}
                                <TableHead className="text-right w-28">Total</TableHead>
                                <TableHead className="w-8 py-0" />
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {getSelectedSelectionOptions().map((o: any) => (
                                <TableRow key={o.id} className="h-9">
                                  <TableCell className="text-table py-1">{o.selectionName || "—"}</TableCell>
                                  <TableCell className="text-table font-medium py-1">{o.name}</TableCell>
                                  <TableCell className="text-right text-table py-1">{o.quantity}</TableCell>
                                  <TableCell className="text-table text-muted-foreground py-1">{o.unitType}</TableCell>
                                  {xeroPostingCells(lineAccountKey("selection", o.id))}
                                  <TableCell className="text-right text-table font-medium py-1">{formatCurrency((o.totalCost || 0) / 100)}</TableCell>
                                  <TableCell className="py-1 w-8">
                                    <button type="button" onClick={() => setSelectedSelectionOptionIds(prev => prev.filter(id => id !== o.id))} className="text-muted-foreground hover:text-destructive">
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        )}
                      </div>
                    </div>
                  </>
                )}

                {/* Custom Lines sub-section */}
                <div className="border-t border-border/50" data-testid="section-custom-lines">
                  <div className="h-10 flex items-center justify-between px-3.5 gap-2 border-b border-border/60 bg-card">
                    <div className="flex items-center gap-2">
                      {subLabel("Custom lines", "manual")}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Popover open={customLineColPickerOpen} onOpenChange={setCustomLineColPickerOpen}>
                        <PopoverTrigger asChild>
                          <button type="button" className="h-6 w-6 flex items-center justify-center rounded hover-elevate text-muted-foreground">
                            <LayoutGrid className="w-3.5 h-3.5" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-44 p-2" align="end">
                          <p className="text-xs font-medium text-muted-foreground mb-2 px-1">Columns</p>
                          {ALL_COLUMNS.filter((c) => !c.required).map((col) => (
                            <button
                              key={col.id}
                              type="button"
                              className="flex items-center gap-2 w-full px-1 py-1 text-sm rounded hover-elevate"
                              onClick={() => toggleColumn(col.id as any)}
                            >
                              <div className={cn("w-4 h-4 rounded border flex items-center justify-center flex-shrink-0", isColVisible(col.id as any) ? "bg-primary border-primary" : "border-input")}>
                                {isColVisible(col.id as any) && <Check className="h-3 w-3 text-primary-foreground" />}
                              </div>
                              <span>{col.label}</span>
                            </button>
                          ))}
                        </PopoverContent>
                      </Popover>
                      <button
                        type="button"
                        onClick={addCustomLine}
                        className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                        data-testid="button-add-custom-line"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Line</span>
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    {/* Header carries "+ Add Line", so an empty section shows nothing —
                        same as Variations and Allowances. */}
                    {customLines.length === 0 ? null : (
                      <LineItemTable
                        fixedLayout
                        filler
                        resizeNamespace="client-invoice-custom-lines"
                        headerClassName={GRID_HEADER}
                        data={customLines}
                        rowKey={(_line, index) => index}
                        rowTestId={(_line, index) => `custom-line-${index}`}
                        testId="custom-lines"
                        columns={(() => {
                          const inputCls =
                            "h-7 text-table border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring px-1.5 rounded-sm placeholder:text-muted-foreground/30";
                          const cols: LineItemColumn<CustomLine>[] = [];
                          if (isColVisible("name"))
                            cols.push({
                              key: "name", header: "Name", width: 128, truncate: false,
                              cell: (line, index) => (
                                <Input
                                  value={line.name}
                                  onChange={(e) => updateCustomLine(index, "name", e.target.value)}
                                  placeholder="Name"
                                  className={inputCls}
                                />
                              ),
                            });
                          if (isColVisible("description"))
                            cols.push({
                              key: "description", header: "Description", width: 220, truncate: false,
                              cell: (line, index) => (
                                <Input
                                  value={line.description}
                                  onChange={(e) => updateCustomLine(index, "description", e.target.value)}
                                  placeholder="Description"
                                  className={inputCls}
                                />
                              ),
                            });
                          cols.push({
                            key: "costCode", header: "Cost Code", width: 144, truncate: false,
                            cell: (line, index) => (
                              <CostCodeSelect
                                value={line.costCodeId || ""}
                                onValueChange={(v) => updateCustomLine(index, "costCodeId", v || null)}
                                placeholder="— Cost code —"
                                allowNone
                                triggerClassName="h-7 text-table border-0 bg-transparent shadow-none focus:ring-1 focus:ring-ring px-1.5 rounded-sm w-full"
                              />
                            ),
                          });
                          cols.push({
                            key: "unit", header: "Unit", width: 80, truncate: false,
                            cell: (line, index) => (
                              <Input
                                value={line.unit || ""}
                                onChange={(e) => updateCustomLine(index, "unit", e.target.value)}
                                placeholder="unit"
                                className={inputCls}
                              />
                            ),
                          });
                          cols.push({
                            key: "quantity", header: "Qty", align: "right", width: 56, truncate: false,
                            cell: (line, index) => (
                              <NumericInput
                                value={line.quantity}
                                onCommit={(v) => updateCustomLine(index, "quantity", v ?? 0)}
                                emptyValue={0}
                                className="h-7 w-14 text-right text-table border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring px-1.5 rounded-sm ml-auto"
                              />
                            ),
                          });
                          cols.push({
                            key: "unitPrice", header: "Unit Cost (ex GST)", align: "right", width: 96, truncate: false,
                            cell: (line, index) => (
                              <NumericInput
                                value={line.unitPrice}
                                onCommit={(v) => updateCustomLine(index, "unitPrice", v ?? 0)}
                                emptyValue={0}
                                className="h-7 w-20 text-right text-table border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring px-1.5 rounded-sm ml-auto"
                              />
                            ),
                          });
                          if (isColVisible("tax")) cols.push({
                            // Same Tax dropdown as every other line. This used to be a
                            // bare text toggle that one stray click turned to "No Tax".
                            key: "taxable", header: "Tax", width: 128, truncate: false,
                            cell: (_line, index) => xeroTaxControl(`custom#${index}`),
                          });
                          if (isColVisible("account")) cols.push({
                            key: "account", header: "Account", width: 128, truncate: false,
                            cell: (_line, index) => xeroAccountControl(`custom#${index}`),
                          });
                          // Prices are entered EX GST; GST is added on top for
                          // taxable lines (same convention as the totals/PDF/Xero).
                          if (isColVisible("amountExTax"))
                            cols.push({ key: "amountExTax", header: "Ex Tax", align: "right", width: 96, cell: (line) => formatCurrency(line.totalPrice) });
                          if (isColVisible("amountTax"))
                            cols.push({ key: "amountTax", header: "Tax $", align: "right", width: 80, cell: (line) => formatCurrency(GST_BEARING_TAX_TYPES.has(customTaxType(line)) ? line.totalPrice * GST_RATE : 0) });
                          if (isColVisible("amountIncTax"))
                            cols.push({
                              key: "amountIncTax", header: "Inc Tax", align: "right", width: 96, className: "font-medium",
                              cell: (line) => formatCurrency(line.totalPrice + (GST_BEARING_TAX_TYPES.has(customTaxType(line)) ? line.totalPrice * GST_RATE : 0)),
                            });
                          return cols;
                        })()}
                        actions={(_line, index) => (
                          <button
                            type="button"
                            onClick={() => deleteCustomLine(index)}
                            className="text-muted-foreground hover:text-destructive"
                            data-testid={`button-delete-custom-line-${index}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      />
                    )}
                  </div>{/* end custom lines content */}
                </div>{/* end custom lines sub-section */}


              {/* ── Invoice Summary ── */}
              <div data-testid="summary-panel">
                <div className="bg-primary/10 px-4 py-3 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium">Invoice Summary</span>
                  </div>
                  <div className="relative flex items-center gap-1.5 text-xs">
                      <span
                        className={cn(
                          "text-xs",
                          !showAmountsIncTax
                            ? "text-foreground font-medium"
                            : "text-muted-foreground"
                        )}
                      >
                        Ex GST
                      </span>
                      <Switch
                        checked={showAmountsIncTax}
                        onCheckedChange={setShowAmountsIncTax}
                        className="scale-75"
                      />
                      <span
                        className={cn(
                          "text-xs",
                          showAmountsIncTax
                            ? "text-foreground font-medium"
                            : "text-muted-foreground"
                        )}
                      >
                        Inc GST
                      </span>
                    </div>
                  </div>{/* end summary header strip */}
                  <div className="px-4 py-3">
                    <div className="grid grid-cols-5 gap-6">
                      {/* Left: Breakdown */}
                      <div className="col-span-3 space-y-1.5">
                        {invoiceType === "progress_payments" && contractClaimRows.length > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Contract Price</span>
                            <span className="font-medium tabular-nums">
                              {formatCurrency(calculateContractPrice() / 100)}
                            </span>
                          </div>
                        )}
                        {selectedVariationIds.length > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Variations</span>
                            <span className="font-medium tabular-nums">
                              {formatCurrency(calculateVariationsTotal() / 100)}
                            </span>
                          </div>
                        )}
                        {selectedAllowanceIds.length > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Allowances</span>
                            <span className="font-medium tabular-nums">
                              {formatCurrency(calculateAllowancesTotal() / 100)}
                            </span>
                          </div>
                        )}
                        {invoiceType === "cost_plus" && (
                          <>
                            {selectedTimesheetIds.length > 0 && (
                              <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Labour</span>
                                <span className="font-medium tabular-nums">{formatCurrency(calculateLabourTotal() / 100)}</span>
                              </div>
                            )}
                            {selectedBillIds.length > 0 && (
                              <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Bills</span>
                                <span className="font-medium tabular-nums">{formatCurrency(calculateBillsTotal() / 100)}</span>
                              </div>
                            )}
                            {selectedSelectionOptionIds.length > 0 && (
                              <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Selections</span>
                                <span className="font-medium tabular-nums">{formatCurrency(calculateSelectionsTotal() / 100)}</span>
                              </div>
                            )}
                          </>
                        )}
                        {customLines.length > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Custom Lines</span>
                            <span className="font-medium tabular-nums">
                              {formatCurrency(calculateCustomLinesSubtotal())}
                            </span>
                          </div>
                        )}
                        {invoiceType === "cost_plus" && (
                          <>
                          <div className="flex justify-between text-sm items-center pt-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="text-muted-foreground">Markup</span>
                              <FormField
                                control={form.control}
                                name="markupPercent"
                                render={({ field }) => (
                                  <FormItem className="m-0 p-0">
                                    <FormControl>
                                      <div className="flex items-center gap-0.5">
                                        <Input
                                          type="number"
                                          min="0"
                                          max="100"
                                          {...field}
                                          value={field.value ?? ""}
                                          onChange={(e) => field.onChange(e.target.value ? parseFloat(e.target.value) : undefined)}
                                          className="h-6 w-14 text-right text-xs border-0 bg-muted/50 shadow-none focus-visible:ring-1 focus-visible:ring-ring px-1 rounded-sm"
                                          data-testid="input-markup-percent"
                                        />
                                        <span className="text-xs text-muted-foreground">%</span>
                                      </div>
                                    </FormControl>
                                  </FormItem>
                                )}
                              />
                            </div>
                            <span className="font-medium tabular-nums">{formatCurrency(calculateMarkup())}</span>
                          </div>
                          {/* Markup is its own Xero line but has no grid row, so
                              it gets the same controls the sections use. */}
                          {calculateMarkup() !== 0 && (
                            <div className="pb-1">{xeroInlineControls(lineAccountKey("markup"), "markup")}</div>
                          )}
                          </>
                        )}
                        <div className="border-t border-border/30 pt-2 mt-2 space-y-1.5">
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Amount ex GST</span>
                            <span className="font-medium tabular-nums">{formatCurrency(amountExTax())}</span>
                          </div>
                          <div className="border-t border-border/30 pt-1.5 flex justify-between text-sm">
                            <span className="text-muted-foreground">GST (10%)</span>
                            <span className="font-medium tabular-nums">{formatCurrency(amountTax())}</span>
                          </div>
                        </div>
                      </div>

                      {/* Divider */}
                      <div className="col-span-2 border-l pl-6 flex flex-col justify-center">
                        <p className="text-xs text-muted-foreground mb-1">Total inc GST</p>
                        <p
                          className="text-3xl font-bold tracking-tight"
                          data-testid="text-summary-total"
                        >
                          {formatCurrency(total)}
                        </p>
                        {isEditMode && (
                          <div className="mt-3 pt-3 border-t space-y-1.5">
                            {paid > 0 && (
                              <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Paid</span>
                                <span className="font-medium text-sage tabular-nums">
                                  {formatCurrency(paid)}
                                </span>
                              </div>
                            )}
                            <div className={cn(
                              "flex justify-between text-sm font-semibold",
                              paid > 0 && "border-t pt-1.5"
                            )}>
                              <span className={cn(
                                due <= 0
                                  ? "text-sage"
                                  : paid > 0
                                  ? "text-amber"
                                  : "text-coral"
                              )}>
                                {due <= 0 ? "Paid in Full" : "Balance Due"}
                              </span>
                              <span
                                className={cn(
                                  "tabular-nums",
                                  due <= 0
                                    ? "text-sage"
                                    : paid > 0
                                    ? "text-amber"
                                    : "text-coral"
                                )}
                                data-testid="text-summary-due"
                              >
                                {due <= 0 ? formatCurrency(total) : formatCurrency(due)}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>{/* end summary content */}
              </div>{/* end summary-panel */}
              </div>{/* end Act 2: Money */}
                </fieldset>
                )}

                {/* Payments — money, so it sits with the financials, not adrift
                   at the bottom of the page. */}
                {isEditMode && (
                  <div className="rounded-[10px] border border-border bg-card overflow-hidden" data-testid="section-payments-history">
                    {sectionHeader({
                      label: `Payments (${payments.length})`,
                      variant: "card",
                      role: "meta",
                      right: (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setPaymentDialogOpen(true); }}
                          className="h-6 px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5"
                          data-testid="button-record-payment"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Record Payment</span>
                        </button>
                      ),
                    })}
                    {payments.length > 0 && (
                      <div className="px-3 py-2">
                        <LineItemTable
                          fixedLayout
                          filler
                          resizeNamespace="client-invoice-payments"
                          headerClassName={GRID_HEADER}
                          data={payments}
                          rowKey={(p) => p.id}
                          rowTestId={(p) => `row-payment-${p.id}`}
                          testId="payments-lines"
                          rowClassName={(p) => ((p as any).isVoided ? "opacity-50" : "")}
                          columns={[
                            {
                              key: "date", header: "Date", width: 120,
                              cell: (p) => (p.paymentDate ? format(new Date(p.paymentDate), "d MMM yyyy") : "—"),
                            },
                            {
                              key: "amount", header: "Amount", align: "right", width: 120, className: "font-medium",
                              cell: (p) => (
                                <span className={cn((p as any).isVoided && "line-through")}>
                                  {formatCurrency(p.amount / 100)}
                                </span>
                              ),
                            },
                            {
                              key: "method", header: "Method", width: 140, className: "text-muted-foreground",
                              cell: (p) => p.paymentMethod || "—",
                            },
                            {
                              key: "reference", header: "Reference", width: 160, className: "text-muted-foreground",
                              cell: (p) => p.reference || "—",
                            },
                          ]}
                          actions={(p) =>
                            (p as any).isVoided ? (
                              <Badge variant="secondary" className="text-data h-4 px-1.5">Voided</Badge>
                            ) : (
                              <button
                                type="button"
                                onClick={() => voidPaymentMutation.mutate(p.id)}
                                disabled={voidPaymentMutation.isPending}
                                className="h-5 px-1.5 text-data border rounded text-muted-foreground hover-elevate flex items-center gap-0.5"
                                data-testid={`button-void-payment-${p.id}`}
                              >
                                Void
                              </button>
                            )
                          }
                        />
                      </div>
                    )}
                  </div>
                )}

              {/* ── Act 3: Presentation — everything that shapes how the invoice
                   reads to the client. All collapsible, all closed by default. ── */}
              <div className="rounded-[10px] border border-border bg-card overflow-hidden">
                <fieldset disabled={isViewOnly} className="contents" data-testid="fieldset-invoice-presentation">
                {/* Closing Text sub-section */}
                <div>
                  <div
                    className="h-10 flex items-center justify-between px-3.5 gap-2 border-b border-border/60 cursor-pointer hover-elevate bg-card"
                    onClick={() => setClosingCollapsed((v) => !v)}
                  >
                    <div className="flex items-center gap-2">
                      {subLabel("Closing text", "client")}
                    </div>
                    {closingCollapsed ? (
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                    ) : (
                      <ChevronUp className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                    )}
                  </div>
                  {!closingCollapsed && (
                    <div className="px-4 py-3">
                      <FormField
                        control={form.control}
                        name="closingText"
                        render={({ field }) => (
                          <FormItem>
                            <FormControl>
                              <RichTextEditor
                                content={field.value || ""}
                                onChange={(html) => field.onChange(html)}
                                placeholder="Enter closing text..."
                                  disabled={isViewOnly}
                                data-testid="editor-closing"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                  )}
                </div>

                {/* Terms & Conditions sub-section */}
                <div className="border-t border-border/50">
                  <div
                    className="h-10 flex items-center justify-between px-3.5 gap-2 border-b border-border/60 cursor-pointer hover-elevate bg-card"
                    onClick={() => setTermsCollapsed((v) => !v)}
                  >
                    <div className="flex items-center gap-2">
                      {subLabel("Terms & conditions", "client")}
                    </div>
                    {termsCollapsed ? (
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                    ) : (
                      <ChevronUp className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                    )}
                  </div>
                  {!termsCollapsed && (
                    <div className="px-4 py-3 space-y-2">
                      {/* Template selector */}
                      {companySettings?.termsTemplates && companySettings.termsTemplates.length > 0 && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground flex-shrink-0">Load template:</span>
                          <Select
                            value={selectedTemplateId}
                            onValueChange={(id) => {
                              setSelectedTemplateId(id);
                              const tpl = companySettings.termsTemplates!.find(t => t.id === id);
                              if (tpl) setTermsAndConditions(tpl.content);
                            }}
                          >
                            <SelectTrigger className="h-7 text-xs flex-1">
                              <SelectValue placeholder="Choose a template..." />
                            </SelectTrigger>
                            <SelectContent>
                              {companySettings.termsTemplates.map(tpl => (
                                <SelectItem key={tpl.id} value={tpl.id}>{tpl.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                      {/* Editable T&C textarea */}
                      <Textarea
                        value={termsAndConditions}
                        onChange={(e) => setTermsAndConditions(e.target.value)}
                        rows={8}
                        placeholder={
                          companySettings?.termsTemplates && companySettings.termsTemplates.length > 0
                            ? "Select a template above, or type your terms and conditions..."
                            : companySettings?.termsAndConditions
                            ? "Load from company defaults or type custom terms..."
                            : "Type the terms and conditions for this invoice..."
                        }
                        className="text-sm resize-y"
                        data-testid="textarea-terms-and-conditions"
                      />
                      {/* Load from company defaults */}
                      {companySettings?.termsAndConditions && !termsAndConditions && (
                        <button
                          type="button"
                          onClick={() => setTermsAndConditions(companySettings.termsAndConditions!)}
                          className="text-xs text-primary hover:underline"
                          data-testid="button-load-company-terms"
                        >
                          Load company default terms
                        </button>
                      )}
                    </div>
                  )}
                </div>

                </fieldset>

                {/* Attachments sub-section */}
                <div className="border-t border-border/50" data-testid="section-attachments">
                  {sectionHeader({
                    label: "Attachments",
                    icon: <Paperclip className="h-3 w-3 text-muted-foreground flex-shrink-0" />,
                    right:
                      invoiceAttachments.length > 0 ? (
                        <span className="text-xs text-muted-foreground">{invoiceAttachments.length}</span>
                      ) : undefined,
                    onToggle: () => setAttachmentsCollapsed((v) => !v),
                    collapsed: attachmentsCollapsed,
                  })}
                  {!attachmentsCollapsed && (
                    <InvoiceAttachments
                      invoiceId={effectiveInvoiceId || null}
                      attachments={invoiceAttachments}
                      onChange={setInvoiceAttachments}
                    />
                  )}
                </div>
              </div>{/* end Act 3: Presentation */}
          </DetailFrame>

          {/* Footer for sent/partial */}
          {isEditMode && (invoice?.status === "sent" || invoice?.status === "partial") && (
            <div className="h-9 bg-background flex items-center justify-end px-2 border-t border-border flex-shrink-0">
              <button
                type="button"
                onClick={() => setPaymentDialogOpen(true)}
                className="h-6 w-auto px-2 text-xs border rounded-md bg-primary text-white border-primary/20 flex items-center gap-1"
                data-testid="button-record-payment-footer"
              >
                <DollarSign className="w-3 h-3" />
                <span>Record Payment</span>
              </button>
            </div>
          )}
        </form>
      </Form>

      {/* ── Variations Modal ── */}
      <Dialog open={variationsModalOpen} onOpenChange={setVariationsModalOpen}>
        <DialogContent className="max-w-2xl" data-testid="dialog-variations">
          <DialogHeader>
            <DialogTitle>Select Variations</DialogTitle>
            <DialogDescription>
              Only approved variations can be added to an invoice.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 max-h-96 overflow-y-auto">
            {variationsLoading ? (
              <div className="text-center py-8"><Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></div>
            ) : variations.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                No variations found for this project.
              </p>
            ) : (
              variations.map((v) => {
                const isApproved = v.status === "approved";
                const isSelected = selectedVariationIds.includes(v.id);
                const claimedElsewhere = otherInvoiceVariationClaims[v.id];
                const fullyClaimed = isVariationFullyClaimedElsewhere(v.id);
                const remaining = getVariationRemainingPercent(v.id);
                // A variation billed in full on another invoice can't be added
                // again. It stays visible (with the invoice that holds it) so
                // "where did VO-017 go?" answers itself. Already-selected rows
                // stay togglable so a bad link can always be removed.
                const isLocked = fullyClaimed && !isSelected;
                const canToggle = isApproved && !isLocked;
                return (
                  <div
                    key={v.id}
                    className={cn(
                      "flex items-center gap-3 p-3 rounded-md border",
                      canToggle
                        ? "hover-elevate cursor-pointer"
                        : "opacity-40 cursor-not-allowed"
                    )}
                    onClick={() => {
                      if (!canToggle) return;
                      if (isSelected) {
                        setSelectedVariationIds((prev) => prev.filter((id) => id !== v.id));
                        return;
                      }
                      setSelectedVariationIds((prev) => [...prev, v.id]);
                      // Default this invoice's claim to what's actually left,
                      // not a blind 100% on top of an existing partial claim.
                      setVariationClaims((prev) => ({
                        ...prev,
                        [v.id]: prev[v.id] ?? remaining,
                      }));
                    }}
                    data-testid={`variation-option-${v.id}`}
                  >
                    <div
                      className={cn(
                        "w-4 h-4 rounded border flex items-center justify-center flex-shrink-0",
                        isSelected && isApproved
                          ? "bg-primary border-primary"
                          : "border-input"
                      )}
                    >
                      {isSelected && isApproved && (
                        <Check className="h-3 w-3 text-primary-foreground" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium font-mono">
                          {v.variationNumber}
                        </span>
                        <span className="text-sm truncate">{v.name}</span>
                      </div>
                      {claimedElsewhere && (
                        <div
                          className="text-xs text-muted-foreground mt-0.5"
                          data-testid={`variation-claimed-note-${v.id}`}
                        >
                          {fullyClaimed
                            ? `Already claimed in full on ${claimedElsewhere.invoiceNumbers.join(", ")}`
                            : `${claimedElsewhere.percent}% claimed on ${claimedElsewhere.invoiceNumbers.join(", ")} — ${remaining}% remaining`}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <Badge
                        variant={
                          v.status === "approved"
                            ? "default"
                            : v.status === "rejected"
                            ? "destructive"
                            : "secondary"
                        }
                        className="text-xs"
                      >
                        {v.status}
                      </Badge>
                      <span className="text-sm font-medium w-24 text-right">
                        {formatCurrency(v.totalAmount / 100)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setVariationsModalOpen(false)}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Allowances Modal ── */}
      <Dialog open={allowancesModalOpen} onOpenChange={setAllowancesModalOpen}>
        <DialogContent className="max-w-2xl" data-testid="dialog-allowances">
          <DialogHeader>
            <DialogTitle>Select Allowances</DialogTitle>
            <DialogDescription>
              Only finalized allowances (PC/PS items) can be added to an invoice. Each one charges the
              difference between its actual cost and the allowance, plus margin (a negative amount is a credit).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 max-h-96 overflow-y-auto">
            {estimateItemsLoading ? (
              <div className="text-center py-8"><Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></div>
            ) : getAllowanceItems().length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                No allowance items (PC/PS) found in the selected estimate.
              </p>
            ) : (
              getAllowanceItems().map((item) => {
                const isFinalized = item.allowanceStatus === "finalized";
                const isSelected = selectedAllowanceIds.includes(item.id);
                // What this allowance would add to the invoice: the difference
                // from the allowance, plus margin (inc GST).
                const totalAmt = getAllowanceTargetCents(item) / 100;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex items-center gap-3 p-3 rounded-md border",
                      isFinalized
                        ? "hover-elevate cursor-pointer"
                        : "opacity-40 cursor-not-allowed"
                    )}
                    onClick={() => {
                      if (!isFinalized) return;
                      setSelectedAllowanceIds((prev) =>
                        isSelected
                          ? prev.filter((id) => id !== item.id)
                          : [...prev, item.id]
                      );
                    }}
                    data-testid={`allowance-option-${item.id}`}
                  >
                    <div
                      className={cn(
                        "w-4 h-4 rounded border flex items-center justify-center flex-shrink-0",
                        isSelected && isFinalized
                          ? "bg-primary border-primary"
                          : "border-input"
                      )}
                    >
                      {isSelected && isFinalized && (
                        <Check className="h-3 w-3 text-primary-foreground" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium truncate">{item.name}</span>
                        <Badge variant="outline" className="text-xs flex-shrink-0">
                          {item.allowance}
                        </Badge>
                      </div>
                      {item.description && (
                        <p className="text-xs text-muted-foreground truncate mt-0.5">
                          {item.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <Badge
                        variant={isFinalized ? "default" : "secondary"}
                        className="text-xs"
                      >
                        {item.allowanceStatus}
                      </Badge>
                      <span className="text-sm font-medium w-24 text-right">
                        {formatCurrency(totalAmt)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAllowancesModalOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Import Labour Modal ── */}
      <Dialog open={labourModalOpen} onOpenChange={setLabourModalOpen}>
        <DialogContent className="max-w-3xl" data-testid="dialog-labour">
          <DialogHeader>
            <DialogTitle>Import Labour</DialogTitle>
            <DialogDescription>
              Approved timesheets can be selected. Submitted timesheets are pending approval.
            </DialogDescription>
          </DialogHeader>

          {/* Invoice display mode + break by cost code */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-data uppercase tracking-wide text-muted-foreground/50 flex-shrink-0">Invoice will show labour as</span>
              <div className="flex items-center rounded-full border border-border/50 overflow-hidden">
                {(["individual", "by_user", "by_date", "single"] as const).map((mode, i, arr) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setLabourDisplayMode(mode)}
                    className={cn(
                      "px-2.5 py-1 text-table leading-none transition-colors",
                      i < arr.length - 1 && "border-r border-border/50",
                      labourDisplayMode === mode
                        ? "bg-muted text-foreground font-medium"
                        : "text-muted-foreground/60 hover:text-muted-foreground"
                    )}
                  >
                    {mode === "individual" ? "Individual lines" : mode === "by_user" ? "Group by staff" : mode === "by_date" ? "Group by date" : "Single total"}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Switch
                id="break-by-cost-code"
                checked={labourBreakByCostCode}
                onCheckedChange={setLabourBreakByCostCode}
                className="scale-75 origin-left"
              />
              <label htmlFor="break-by-cost-code" className="text-table text-muted-foreground cursor-pointer select-none">
                Break down by cost code
              </label>
            </div>
          </div>

          {/* Filters row */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-32">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search..."
                value={labourSearch}
                onChange={(e) => setLabourSearch(e.target.value)}
                className="pl-8 h-7 text-xs"
              />
            </div>
            <Select value={labourFilterUser} onValueChange={setLabourFilterUser}>
              <SelectTrigger className="w-36">
                <SelectValue placeholder="All staff" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All staff</SelectItem>
                {Array.from(new Set(projectTimesheets.map((t: any) => t.userId))).map((uid: any) => (
                  <SelectItem key={uid} value={uid}>{getUserName(uid)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={labourFilterStatus} onValueChange={setLabourFilterStatus}>
              <SelectTrigger className="w-32">
                <SelectValue placeholder="All status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All status</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="submitted">Pending</SelectItem>
              </SelectContent>
            </Select>
            <Select value={labourFilterCostCode} onValueChange={setLabourFilterCostCode}>
              <SelectTrigger className="w-36">
                <SelectValue placeholder="All cost codes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All cost codes</SelectItem>
                {costCodes.map((cc: any) => (
                  <SelectItem key={cc.id} value={cc.id}>{cc.code || cc.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={labourFilterLabel} onValueChange={setLabourFilterLabel}>
              <SelectTrigger className="w-32">
                <SelectValue placeholder="All labels" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All labels</SelectItem>
                {Array.from(new Set(projectTimesheets.flatMap((t: any) => t.labels || []))).map((lbl: any) => (
                  <SelectItem key={lbl} value={lbl}>{lbl}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Table — always shows individual rows; "Invoice will show labour as" controls invoice rendering */}
          <div className="rounded-md border overflow-hidden">
            <div className="max-h-[340px] overflow-y-auto overflow-x-auto">
              <Table className="min-w-[640px]">
                {(() => {
                  const filtered = projectTimesheets
                    .filter((t: any) => t.status === "approved" || t.status === "submitted")
                    .filter((t: any) => labourFilterStatus === "all" || t.status === labourFilterStatus)
                    .filter((t: any) => labourFilterUser === "all" || t.userId === labourFilterUser)
                    .filter((t: any) => labourFilterCostCode === "all" || t.costCodeId === labourFilterCostCode)
                    .filter((t: any) => labourFilterLabel === "all" || (t.labels || []).includes(labourFilterLabel))
                    .filter((t: any) => {
                      if (!labourSearch) return true;
                      const q = labourSearch.toLowerCase();
                      const name = getUserName(t.userId).toLowerCase();
                      const dateStr = t.date ? format(new Date(t.date), "d MMM yy").toLowerCase() : "";
                      const cc = costCodes.find((c: any) => c.id === t.costCodeId);
                      const ccName = ((cc?.title || cc?.code) || "").toLowerCase();
                      return name.includes(q) || dateStr.includes(q) || ccName.includes(q);
                    });
                  const base = [...filtered].sort((a: any, b: any) => {
                    let av: any, bv: any;
                    if (labourSortCol === "date") { av = a.date || ""; bv = b.date || ""; }
                    else if (labourSortCol === "staff") { av = getUserName(a.userId); bv = getUserName(b.userId); }
                    else if (labourSortCol === "status") { av = a.status; bv = b.status; }
                    else if (labourSortCol === "hours") { av = Number(a.duration); bv = Number(b.duration); }
                    else if (labourSortCol === "costCode") {
                      const ca = costCodes.find((c: any) => c.id === a.costCodeId);
                      const cb = costCodes.find((c: any) => c.id === b.costCodeId);
                      av = ca?.title || ca?.code || ""; bv = cb?.title || cb?.code || "";
                    } else { av = ""; bv = ""; }
                    if (av < bv) return labourSortDir === "asc" ? -1 : 1;
                    if (av > bv) return labourSortDir === "asc" ? 1 : -1;
                    return 0;
                  });
                  const thCls = "cursor-pointer select-none hover:text-muted-foreground whitespace-nowrap";
                  return (
                    <>
                      <TableHeader>
                        <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                          <TableHead className="w-8 py-0 px-2" />
                          <TableHead onClick={() => labourSortToggle("date")}>Date <SortIcon col="date" current={labourSortCol} dir={labourSortDir} /></TableHead>
                          <TableHead onClick={() => labourSortToggle("staff")}>Staff <SortIcon col="staff" current={labourSortCol} dir={labourSortDir} /></TableHead>
                          <TableHead onClick={() => labourSortToggle("status")}>Status <SortIcon col="status" current={labourSortCol} dir={labourSortDir} /></TableHead>
                          <TableHead className="text-right" onClick={() => labourSortToggle("hours")}>Hours <SortIcon col="hours" current={labourSortCol} dir={labourSortDir} /></TableHead>
                          <TableHead onClick={() => labourSortToggle("costCode")}>Cost Code <SortIcon col="costCode" current={labourSortCol} dir={labourSortDir} /></TableHead>
                          <TableHead className={`${thCls} cursor-default`}>Labels</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {timesheetsLoading ? (
                          <TableRow><TableCell colSpan={7} className="text-center py-8"><Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></TableCell></TableRow>
                        ) : base.length === 0 ? (
                          <TableRow><TableCell colSpan={7} className="text-center text-table text-muted-foreground py-8">No timesheets found.</TableCell></TableRow>
                        ) : base.map((t: any) => {
                          const isApproved = t.status === "approved";
                          const isChecked = modalTimesheetIds.includes(t.id);
                          const cc = costCodes.find((c: any) => c.id === t.costCodeId);
                          const labels = (t.labels as string[] || []);
                          return (
                            <TableRow key={t.id} className={cn("h-9", isApproved ? "hover-elevate cursor-pointer" : "opacity-40 cursor-not-allowed")}
                              onClick={() => { if (!isApproved) return; setModalTimesheetIds(prev => isChecked ? prev.filter(id => id !== t.id) : [...prev, t.id]); }}>
                              <TableCell className="w-8 py-1 px-2">
                                <div className={cn("w-4 h-4 rounded border flex items-center justify-center", isChecked && isApproved ? "bg-primary border-primary" : "border-input")}>
                                  {isChecked && isApproved && <Check className="h-3 w-3 text-primary-foreground" />}
                                </div>
                              </TableCell>
                              <TableCell className="py-1 text-table tabular-nums whitespace-nowrap">{t.date ? format(new Date(t.date), "d MMM yy") : "—"}</TableCell>
                              <TableCell className="py-1 text-table font-medium whitespace-nowrap">{getUserName(t.userId)}</TableCell>
                              <TableCell className="py-1 whitespace-nowrap">
                                {isApproved
                                  ? <span className="flex items-center gap-1 text-xs"><div className="w-1.5 h-1.5 rounded-full bg-sage flex-shrink-0" />Approved</span>
                                  : <span className="flex items-center gap-1 text-xs"><div className="w-1.5 h-1.5 rounded-full bg-amber flex-shrink-0" />Pending</span>}
                              </TableCell>
                              <TableCell className="py-1 text-right text-table tabular-nums">{Number(t.duration).toFixed(1)}</TableCell>
                              <TableCell className="py-1 text-table text-muted-foreground whitespace-nowrap">{cc?.title || cc?.code || "—"}</TableCell>
                              <TableCell className="py-1 text-xs text-muted-foreground truncate max-w-[120px]">{labels.length > 0 ? labels.slice(0, 3).join(", ") : "—"}</TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </>
                  );
                })()}
              </Table>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setLabourModalOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                setSelectedTimesheetIds([...modalTimesheetIds]);
                setLabourModalOpen(false);
              }}
              disabled={modalTimesheetIds.length === 0}
            >
              Add {modalTimesheetIds.length > 0 ? `${modalTimesheetIds.length} ` : ""}to Invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Import Bills Modal ── */}
      <Dialog open={billsModalOpen} onOpenChange={setBillsModalOpen}>
        <DialogContent className="max-w-4xl" data-testid="dialog-bills">
          <DialogHeader>
            <DialogTitle>Import Bills</DialogTitle>
            <DialogDescription>
              Select bills to include in this invoice.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search by bill number or supplier..."
                value={billsSearch}
                onChange={(e) => setBillsSearch(e.target.value)}
                className="pl-8 h-8 text-sm"
              />
            </div>
            <Popover open={billsColPickerOpen} onOpenChange={setBillsColPickerOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="icon" className="flex-shrink-0">
                  <LayoutGrid className="w-4 h-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-44 p-2" align="end">
                <p className="text-xs font-medium text-muted-foreground mb-2 px-1">Columns</p>
                {INVOICE_BILL_COLUMNS.filter((c) => !c.required).map((col) => (
                  <button
                    key={col.id}
                    type="button"
                    className="flex items-center gap-2 w-full px-1 py-1 text-sm rounded hover-elevate"
                    onClick={() => toggleBillCol(col.id)}
                  >
                    <div className={cn("w-4 h-4 rounded border flex items-center justify-center flex-shrink-0", isBillColVisible(col.id) ? "bg-primary border-primary" : "border-input")}>
                      {isBillColVisible(col.id) && <Check className="h-3 w-3 text-primary-foreground" />}
                    </div>
                    <span>{col.label}</span>
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>
          <div className="rounded-md border overflow-hidden">
            <div className="max-h-[380px] overflow-y-auto overflow-x-auto">
              <Table className="min-w-[560px]">
                {(() => {
                  const filtered = bills.filter((b) => {
                    if (!billsSearch) return true;
                    const q = billsSearch.toLowerCase();
                    return (
                      b.billNumber?.toLowerCase().includes(q) ||
                      (b as any).supplierName?.toLowerCase().includes(q)
                    );
                  });
                  const sorted = [...filtered].sort((a: any, b_: any) => {
                    let av: any, bv: any;
                    if (billsSortCol === "billNumber") { av = a.billNumber || ""; bv = b_.billNumber || ""; }
                    else if (billsSortCol === "status") { av = a.status || ""; bv = b_.status || ""; }
                    else if (billsSortCol === "supplier") { av = a.supplierName || ""; bv = b_.supplierName || ""; }
                    else if (billsSortCol === "reference") { av = a.reference || ""; bv = b_.reference || ""; }
                    else if (billsSortCol === "date") { av = a.billDate || ""; bv = b_.billDate || ""; }
                    else if (billsSortCol === "total") { av = a.total || 0; bv = b_.total || 0; }
                    else if (billsSortCol === "due") { av = a.dueDate || ""; bv = b_.dueDate || ""; }
                    else { av = ""; bv = ""; }
                    if (av < bv) return billsSortDir === "asc" ? -1 : 1;
                    if (av > bv) return billsSortDir === "asc" ? 1 : -1;
                    return 0;
                  });
                  const colCount = 1 + INVOICE_BILL_COLUMNS.filter((c) => isBillColVisible(c.id)).length;
                  const thCls = "cursor-pointer select-none hover:text-muted-foreground whitespace-nowrap";
                  const billStatusBadge = (status: string) => {
                    const map: Record<string, { label: string; cls: string }> = {
                      draft: { label: "Draft", cls: "text-muted-foreground" },
                      awaiting_approval: { label: "Pending Approval", cls: "text-amber" },
                      awaiting_payment: { label: "Awaiting Payment", cls: "text-status-info" },
                      paid: { label: "Paid", cls: "text-sage" },
                    };
                    const s = map[status] || { label: status || "—", cls: "text-muted-foreground" };
                    return (
                      <span className={cn("flex items-center gap-1 text-xs whitespace-nowrap", s.cls)}>
                        <div className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", {
                          "bg-muted-foreground/60": status === "draft",
                          "bg-amber": status === "awaiting_approval",
                          "bg-status-info": status === "awaiting_payment",
                          "bg-sage": status === "paid",
                        })} />
                        {s.label}
                      </span>
                    );
                  };
                  return (
                    <>
                      <TableHeader>
                        <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                          <TableHead className="w-8 py-0 px-2" />
                          {isBillColVisible("billNumber") && <TableHead onClick={() => billsSortToggle("billNumber")}>Bill No. <SortIcon col="billNumber" current={billsSortCol} dir={billsSortDir} /></TableHead>}
                          {isBillColVisible("status") && <TableHead onClick={() => billsSortToggle("status")}>Status <SortIcon col="status" current={billsSortCol} dir={billsSortDir} /></TableHead>}
                          {isBillColVisible("supplier") && <TableHead onClick={() => billsSortToggle("supplier")}>Supplier <SortIcon col="supplier" current={billsSortCol} dir={billsSortDir} /></TableHead>}
                          {isBillColVisible("reference") && <TableHead onClick={() => billsSortToggle("reference")}>Reference <SortIcon col="reference" current={billsSortCol} dir={billsSortDir} /></TableHead>}
                          {isBillColVisible("date") && <TableHead onClick={() => billsSortToggle("date")}>Date <SortIcon col="date" current={billsSortCol} dir={billsSortDir} /></TableHead>}
                          {isBillColVisible("total") && <TableHead className="text-right" onClick={() => billsSortToggle("total")}>Total <SortIcon col="total" current={billsSortCol} dir={billsSortDir} /></TableHead>}
                          {isBillColVisible("due") && <TableHead onClick={() => billsSortToggle("due")}>Due <SortIcon col="due" current={billsSortCol} dir={billsSortDir} /></TableHead>}
                          {isBillColVisible("xero") && <TableHead className={`${thCls} cursor-default`}>Xero</TableHead>}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {billsLoading ? (
                          <TableRow><TableCell colSpan={colCount} className="text-center py-8"><Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></TableCell></TableRow>
                        ) : sorted.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={colCount} className="text-center text-table text-muted-foreground py-8">
                              No bills found for this project.
                            </TableCell>
                          </TableRow>
                        ) : sorted.map((b) => {
                          const isChecked = modalBillIds.includes(b.id);
                          return (
                            <TableRow
                              key={b.id}
                              className="h-9 hover-elevate cursor-pointer"
                              onClick={() => setModalBillIds(prev => isChecked ? prev.filter(id => id !== b.id) : [...prev, b.id])}
                            >
                              <TableCell className="w-8 py-1 px-2">
                                <div className={cn("w-4 h-4 rounded border flex items-center justify-center", isChecked ? "bg-primary border-primary" : "border-input")}>
                                  {isChecked && <Check className="h-3 w-3 text-primary-foreground" />}
                                </div>
                              </TableCell>
                              {isBillColVisible("billNumber") && <TableCell className="py-1 text-table font-medium font-mono whitespace-nowrap">{b.billNumber}</TableCell>}
                              {isBillColVisible("status") && <TableCell className="py-1">{billStatusBadge((b as any).status)}</TableCell>}
                              {isBillColVisible("supplier") && <TableCell className="py-1 text-table text-muted-foreground whitespace-nowrap">{(b as any).supplierName || "—"}</TableCell>}
                              {isBillColVisible("reference") && <TableCell className="py-1 text-table text-muted-foreground whitespace-nowrap">{(b as any).reference || "—"}</TableCell>}
                              {isBillColVisible("date") && <TableCell className="py-1 text-table text-muted-foreground whitespace-nowrap">{(b as any).billDate ? format(new Date((b as any).billDate), "d MMM yy") : "—"}</TableCell>}
                              {isBillColVisible("total") && <TableCell className="py-1 text-right text-table font-medium tabular-nums whitespace-nowrap">{formatCurrency(b.total / 100)}</TableCell>}
                              {isBillColVisible("due") && <TableCell className="py-1 text-table text-muted-foreground whitespace-nowrap">{(b as any).dueDate ? format(new Date((b as any).dueDate), "d MMM yy") : "—"}</TableCell>}
                              {isBillColVisible("xero") && (
                                <TableCell className="py-1 text-table">
                                  {(b as any).xeroInvoiceId
                                    ? <span className="flex items-center gap-1 text-xs text-sage"><div className="w-1.5 h-1.5 rounded-full bg-sage" />Synced</span>
                                    : <span className="text-muted-foreground/40">—</span>}
                                </TableCell>
                              )}
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </>
                  );
                })()}
              </Table>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setBillsModalOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                setSelectedBillIds([...modalBillIds]);
                setBillsModalOpen(false);
              }}
              disabled={modalBillIds.length === 0}
            >
              Add {modalBillIds.length > 0 ? `${modalBillIds.length} ` : ""}to Invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Import Selections Modal ── */}
      <Dialog open={selectionsModalOpen} onOpenChange={setSelectionsModalOpen}>
        <DialogContent className="max-w-2xl" data-testid="dialog-selections">
          <DialogHeader>
            <DialogTitle>Import Selections</DialogTitle>
            <DialogDescription>
              Client-confirmed selections with a cost can be added to the invoice.
            </DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder="Search by selection or option name..."
              value={selectionsSearch}
              onChange={(e) => setSelectionsSearch(e.target.value)}
              className="pl-8 h-8 text-sm"
            />
          </div>
          <div className="rounded-md border overflow-hidden">
            <div className="max-h-[380px] overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow className="[&>th]:border-b-2 [&>th]:border-border [&>th]:text-foreground/75 [&>th]:font-semibold">
                    <TableHead className="w-8 py-0 px-2" />
                    <TableHead>Selection</TableHead>
                    <TableHead>Room</TableHead>
                    <TableHead>Option</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(() => {
                    const filtered = invoiceableSelections.filter((o: any) => {
                      if (!selectionsSearch) return true;
                      const q = selectionsSearch.toLowerCase();
                      return (
                        o.name?.toLowerCase().includes(q) ||
                        o.selectionName?.toLowerCase().includes(q) ||
                        o.room?.toLowerCase().includes(q)
                      );
                    });
                    if (selectionsLoading) {
                      return (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center py-8">
                            <Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" />
                          </TableCell>
                        </TableRow>
                      );
                    }
                    if (filtered.length === 0) {
                      return (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center text-table text-muted-foreground py-8">
                            No invoiceable selections found for this project.
                          </TableCell>
                        </TableRow>
                      );
                    }
                    return filtered.map((o: any) => {
                      const isChecked = modalSelectionOptionIds.includes(o.id);
                      return (
                        <TableRow
                          key={o.id}
                          className="h-9 hover-elevate cursor-pointer"
                          onClick={() =>
                            setModalSelectionOptionIds(prev =>
                              isChecked ? prev.filter(id => id !== o.id) : [...prev, o.id]
                            )
                          }
                        >
                          <TableCell className="w-8 py-1 px-2">
                            <div className={cn(
                              "w-4 h-4 rounded border flex items-center justify-center",
                              isChecked ? "bg-primary border-primary" : "border-input"
                            )}>
                              {isChecked && <Check className="h-3 w-3 text-primary-foreground" />}
                            </div>
                          </TableCell>
                          <TableCell className="py-1 text-table font-medium truncate max-w-[140px]">{o.selectionName || "—"}</TableCell>
                          <TableCell className="py-1 text-table text-muted-foreground">{o.room || "—"}</TableCell>
                          <TableCell className="py-1 text-table">{o.name}</TableCell>
                          <TableCell className="py-1 text-right text-table tabular-nums">{o.quantity || "—"}</TableCell>
                          <TableCell className="py-1 text-right text-table font-medium tabular-nums">{formatCurrency((o.totalCost || 0) / 100)}</TableCell>
                        </TableRow>
                      );
                    });
                  })()}
                </TableBody>
              </Table>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setSelectionsModalOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                setSelectedSelectionOptionIds([...modalSelectionOptionIds]);
                setSelectionsModalOpen(false);
              }}
              disabled={modalSelectionOptionIds.length === 0}
            >
              Add {modalSelectionOptionIds.length > 0 ? `${modalSelectionOptionIds.length} ` : ""}to Invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation — only reachable before the invoice exists in Xero. */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent data-testid="dialog-delete-invoice">
          {(() => {
            const inXero = !!invoice?.xeroInvoiceId;
            const hasPayments = (invoice?.paidAmount ?? 0) > 0;
            const label = invoice?.invoiceNumber || invoice?.name || "This invoice";
            return (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {hasPayments
                      ? "This invoice can't be deleted"
                      : inXero
                      ? "Void in Xero and delete?"
                      : "Delete this invoice?"}
                  </DialogTitle>
                </DialogHeader>

                {hasPayments ? (
                  <p className="text-sm text-muted-foreground">
                    {label} has {formatCurrency((invoice?.paidAmount ?? 0) / 100)} in payments
                    recorded against it. Xero won't void an invoice that has been paid, and
                    withdrawing money already received is a credit note, not a deletion.
                    Raise a credit note in Xero instead.
                  </p>
                ) : inXero ? (
                  <div className="space-y-2 text-sm text-muted-foreground">
                    <p>{label} exists in Xero, so two things will happen:</p>
                    <ul className="list-disc pl-5 space-y-1">
                      <li>
                        It will be <strong>voided in Xero</strong>. Xero keeps the voided invoice
                        as a record, but <strong>voiding cannot be undone</strong> — the number
                        can't be reused and the invoice can't be reinstated.
                      </li>
                      <li>
                        It will then be <strong>deleted from Morada</strong>, along with its line
                        items and claim links.
                      </li>
                    </ul>
                    <p>
                      If Xero refuses the void, nothing is deleted here either — you'll get the
                      reason and the invoice stays as it is.
                    </p>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {label} has never been sent to Xero. It will be permanently removed from
                    Morada, along with its line items and claim links. This can't be undone.
                  </p>
                )}

                <DialogFooter>
                  <Button variant="outline" onClick={() => setDeleteConfirmOpen(false)}>
                    {hasPayments ? "Close" : "Cancel"}
                  </Button>
                  {!hasPayments && (
                    <Button
                      variant="destructive"
                      onClick={() => { setDeleteConfirmOpen(false); deleteInvoiceMutation.mutate(); }}
                      disabled={deleteInvoiceMutation.isPending}
                      data-testid="button-confirm-delete-invoice"
                    >
                      {inXero ? "Void in Xero and delete" : "Delete invoice"}
                    </Button>
                  )}
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* ── Record Payment Dialog ── */}
      <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
        <DialogContent data-testid="dialog-record-payment">
          <DialogHeader>
            <DialogTitle>Record Payment</DialogTitle>
            <DialogDescription>
              Record a payment for this invoice. The invoice status will be automatically updated.
            </DialogDescription>
          </DialogHeader>

          <Form {...paymentForm}>
            <form
              onSubmit={paymentForm.handleSubmit((data) =>
                recordPaymentMutation.mutate(data)
              )}
              className="space-y-4"
            >
              <FormField
                control={paymentForm.control}
                name="amount"
                render={({ field }) => {
                  const outstandingCents = Math.max(0, invoice ? invoiceBalanceCents(invoice) : 0);
                  return (
                    <FormItem>
                      <FormLabel>Amount (AUD)*</FormLabel>
                      <FormControl>
                        {/* Deliberately NOT `{...field}` — that spread carries
                            react-hook-form's own `value`/`onChange`, which is
                            the pair this component replaces. */}
                        <NumericInput
                          name={field.name}
                          onBlur={field.onBlur}
                          ref={field.ref}
                          min={0}
                          max={outstandingCents / 100}
                          value={field.value}
                          onCommit={(v) => field.onChange(v ?? 0)}
                          emptyValue={0}
                          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/35"
                          data-testid="input-payment-amount"
                        />
                      </FormControl>
                      <p className="text-xs text-muted-foreground">
                        Outstanding balance: {formatCurrency(outstandingCents / 100)}
                      </p>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />

              <FormField
                control={paymentForm.control}
                name="paymentDate"
                render={({ field }) => (
                  <FormItem className="flex flex-col">
                    <FormLabel>Payment Date*</FormLabel>
                    <Popover>
                      <PopoverTrigger asChild>
                        <FormControl>
                          <Button
                            variant="outline"
                            className={cn(
                              "justify-start text-left font-normal",
                              !field.value && "text-muted-foreground"
                            )}
                            data-testid="button-payment-date"
                          >
                            <CalendarIcon className="mr-1.5 h-3 w-3" />
                            {field.value ? format(field.value, "d MMM yyyy") : "Pick a date"}
                          </Button>
                        </FormControl>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={field.value}
                          onSelect={field.onChange}
                          initialFocus
                        />
                      </PopoverContent>
                    </Popover>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={paymentForm.control}
                name="paymentMethod"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Payment Method</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger data-testid="select-payment-method">
                          <SelectValue placeholder="Select method" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                        <SelectItem value="Credit Card">Credit Card</SelectItem>
                        <SelectItem value="Cash">Cash</SelectItem>
                        <SelectItem value="Cheque">Cheque</SelectItem>
                        <SelectItem value="Other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={paymentForm.control}
                name="reference"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Reference</FormLabel>
                    <FormControl>
                      <Input {...field} data-testid="input-payment-reference" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={paymentForm.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notes</FormLabel>
                    <FormControl>
                      <Textarea {...field} rows={3} data-testid="textarea-payment-notes" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPaymentDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={recordPaymentMutation.isPending}>
                  {recordPaymentMutation.isPending && (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  )}
                  Record Payment
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Preview Invoice PDF */}
      {invoice && (
        <DocumentPreviewModal
          open={invoicePreviewOpen}
          onOpenChange={setInvoicePreviewOpen}
          document={
            <InvoiceDocument
              attachments={invoiceAttachments}
              invoiceNumber={form.watch("invoiceNumber") || invoice.invoiceNumber || "Invoice"}
              issueDate={form.watch("invoiceDate") || invoice.invoiceDate}
              dueDate={form.watch("dueDate") || invoice.dueDate}
              company={companyInfo}
              clientName={clientContact?.name}
              clientEmail={(clientContact as any)?.email}
              clientPhone={(clientContact as any)?.phone}
              projectName={currentProject?.name}
              projectAddress={(currentProject as any)?.address || (clientContact as any)?.addressFormatted}
              lineItems={buildInvoicePdfLineItems()}
              {...pdfTotalsCents()}
              paidCents={Math.round(paid * 100)}
              balanceDueCents={pdfTotalsCents().totalCents - Math.round(paid * 100)}
              brandColor={companySettings?.brandColor || "#6d28d9"}
              documentStyle={docStyle}
              logoUrl={logoUrl}
              paymentDetails={companySettings?.paymentDetails}
              termsAndConditions={termsAndConditions}
              status={invoice?.status}
            />
          }
          filename={documentFileName({ project: currentProject?.name, number: form.watch("invoiceNumber") || invoice.invoiceNumber, type: "INV" })}
          onSend={() => { setInvoicePreviewOpen(false); handleOpenInvoiceSendModal(); }}
        />
      )}

      {effectiveInvoiceId && (
        <XeroInvoiceLinkDialog
          open={xeroLinkOpen}
          onOpenChange={setXeroLinkOpen}
          invoiceId={effectiveInvoiceId}
          invoiceNumber={invoice?.invoiceNumber}
        />
      )}

      {/* Send Invoice Dialog */}
      {invoice && invoiceSendData && (
        <SendInvoiceDialog
          open={invoiceSendModalOpen}
          onOpenChange={setInvoiceSendModalOpen}
          invoice={invoice}
          lineItems={invoiceSendData.lineItems}
          subtotalCents={invoiceSendData.subtotalCents}
          gstCents={invoiceSendData.gstCents}
          totalCents={invoiceSendData.totalCents}
          paidCents={invoiceSendData.paidCents}
          balanceDueCents={invoiceSendData.balanceDueCents}
          company={companyInfo}
          clientName={clientContact?.name}
          projectName={currentProject?.name}
          projectAddress={(currentProject as any)?.address || (clientContact as any)?.addressFormatted}
          brandColor={companySettings?.brandColor || "#6d28d9"}
          documentStyle={docStyle}
          logoUrl={logoUrl}
          paymentDetails={companySettings?.paymentDetails}
          termsAndConditions={(invoice as any).termsAndConditions}
          status={invoice?.status}
          clientEmail={clientContact?.email ?? undefined}
          initialSubject={invoiceSendData.initialSubject}
          initialBody={invoiceSendData.initialBody}
        />
      )}

      <XeroContactLinkModal
        open={xeroLinkModalOpen}
        onClose={() => {
          xeroRetryRef.current = null;
          setXeroLinkModalOpen(false);
        }}
        clientId={(currentProject as any)?.clientId || null}
        clientName={xeroUnmappedClientName}
        onLinked={async () => {
          setXeroLinkModalOpen(false);
          const retry = xeroRetryRef.current;
          xeroRetryRef.current = null;
          if (retry) {
            try {
              await retry();
            } catch (err: any) {
              toast({ title: "Xero push failed", description: err?.payload?.message || err.message || "Could not push invoice to Xero", variant: "destructive" });
            }
          }
        }}
      />
    </div>
  );
}

/**
 * Client invoices follow "Progress Claims" (projects.invoices) for the team —
 * the server refuses the data without it, so say so rather than show an error.
 * Clients reach their own invoices through the portal pages, not this one.
 */
export default function ClientInvoiceDetail() {
  const canView = usePermission("projects.invoices", "view");
  if (!canView) {
    return (
      <EmptyState
        icon={Lock}
        title="No access to client invoices"
        description="Your role doesn't include Progress Claims. Ask an admin if you need it."
        variant="inline"
        className="h-full"
        data-testid="invoices-page-denied"
      />
    );
  }
  return <ClientInvoiceDetailInner  />;
}

/**
 * Under "Claim when": whether the invoice's dates follow its schedule item
 * (draft), were set by hand, or are locked (approved and on — it's in Xero).
 * See shared/invoiceScheduleDates.
 */
function ClaimWhenStatus({
  invoice,
  selectedItemId,
  items,
}: {
  invoice: ClientInvoice | undefined;
  selectedItemId: string | null | undefined;
  items: Array<{ id: string; name: string; endDate: string | null; actualEndDate: string | null }>;
}) {
  const { toast } = useToast();
  const follow = useMutation({
    mutationFn: () => apiRequest(`/api/client-invoices/${invoice!.id}`, "PATCH", { datePinned: false }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0].startsWith("/api/client-invoices") || q.queryKey[0].startsWith("/api/cashflow")),
      }),
    onError: () => toast({ title: "Couldn't switch back to the schedule", variant: "destructive" }),
  });
  if (!selectedItemId) {
    return <p className="text-[10px] text-muted-foreground">Optional — link it to the schedule item it claims for, and its dates follow that item.</p>;
  }
  const item = items.find((i) => i.id === selectedItemId);
  const claim = item ? itemClaimDate(item) : null;
  const claimLabel = claim ? format(new Date(`${claim}T00:00:00`), "d MMM yyyy") : null;
  const saved = invoice as any;
  const linkedNow = saved?.scheduleItemId === selectedItemId;
  const mode = saved ? invoiceDateMode(saved) : "follows";

  if (!saved || !linkedNow) {
    return (
      <p className="text-[10px] text-muted-foreground" data-testid="text-claim-when-status">
        {mode === "locked"
          ? "Linked for the record — this invoice is approved, so its dates won't change."
          : `Dates move to ${item?.name ?? "this item"}${claimLabel ? ` (${claimLabel})` : ""} when you save, and follow it from then on.`}
      </p>
    );
  }
  if (mode === "locked") {
    const moved = scheduleMovedSinceLock(saved, claim);
    return (
      <p className="text-[10px] text-muted-foreground" data-testid="text-claim-when-status">
        Dates locked when it was approved.
        {moved && <span className="text-status-warning"> The schedule has since moved to {format(new Date(`${moved}T00:00:00`), "d MMM yyyy")}.</span>}
      </p>
    );
  }
  if (mode === "pinned") {
    return (
      <p className="text-[10px] text-muted-foreground" data-testid="text-claim-when-status">
        Date set by hand — not following the schedule.{" "}
        <button type="button" className="text-primary hover:underline" disabled={follow.isPending} onClick={() => follow.mutate()} data-testid="button-follow-schedule">
          Follow the schedule again
        </button>
      </p>
    );
  }
  return (
    <p className="text-[10px] text-muted-foreground" data-testid="text-claim-when-status">
      Dates follow {item?.name ?? "the schedule item"}
      {claimLabel ? ` (finishes ${claimLabel})` : ""} until it's approved. Changing the invoice date here stops that.
    </p>
  );
}
