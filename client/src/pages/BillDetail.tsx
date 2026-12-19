import { allowanceItems, type ProjectAllowancesResponse } from "@shared/contractedEstimate";

import { useEffect, useState, useCallback, useRef, lazy, Suspense } from "react";
import { BillDeliveryWarning, usePODeliverySummary } from "@/components/purchase-orders/PODeliveriesSection";
import { XeroBillLinkDialog } from "@/components/bills/XeroBillLinkDialog";
import { useParams, useLocation } from "wouter";
import { XeroContactLinkModal } from "@/components/invoices/XeroContactLinkModal";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format, addDays, endOfMonth, addMonths } from "date-fns";
import { formatDate } from "@/lib/formatters";
import { 
  ArrowLeft, 
  Copy, 
  MoreHorizontal, 
  Undo2, 
  Plus, 
  Trash2, 
  Ban,
  Wallet,
  Tag,
  Landmark,
  Percent,
  Ruler,
  Paperclip,
  MessageSquare,
  Check,
  X,
  Upload,
  FileText,
  Loader2,
  ChevronDown,
  Settings2,
  Maximize2,
  RefreshCw,
  ChevronsUpDown,
  Send,
  Settings,
  Link2,
  Search,
  Pencil,
  Lock,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { rankedCommandFilter } from "@/components/ui/searchable-select";
import { EmptyState } from "@/components/EmptyState";
import { FilePreviewModal, type PreviewFile } from "@/components/FilePreviewModal";
import { LineItemTable, type LineItemColumn } from "@/components/LineItemTable";
import { Card } from "@/components/ui/card";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { DetailFrame } from "@/components/detail/DetailFrame";
import { DocumentHeader } from "@/components/detail/DocumentHeader";
import { ReimburseChip, useTeamMemberName } from "@/components/bills/ReimburseChip";
import { reimbursementOwed } from "@shared/reimbursement";
import { ToastAction } from "@/components/ui/toast";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { invalidateAfterPOClose } from "@/components/budget/ForecastPurchaseOrdersDialog";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { matchSupplier, type SupplierMatch } from "@shared/supplierMatcher";
import { clampRoundingCents, roundingForDocumentGap, MAX_ROUNDING_CENTS, detectBillTaxMode, computeBillTotalsCents, billLinesGapCents, billLinesDisagree } from "@shared/billTotals";
import { computeDueDate, describePaymentTerms, PAYMENT_TERMS_OPTIONS } from "@shared/paymentTerms";
import { formatCents } from "@shared/money";
import { DatePicker } from "@/components/DatePicker";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import { useUpload } from "@/hooks/use-upload";
import { Badge } from "@/components/ui/badge";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import { UnitSelect } from "@/components/UnitSelect";
import { BulkActionBar } from "@/components/BulkActionBar";
import { cn } from "@/lib/utils";
import { BillDocumentFields, BillDocumentLines, type BillDocumentField, type BillDocumentLine } from "@/components/bills/BillDocumentView";
import type { Bill, Supplier, Project, CostCode, BillLineItem, BillApproval, BillPayment, BillLineItemAllowance, EstimateItem, PurchaseOrder } from "@shared/schema";

const DocumentPreview = lazy(() => import("@/components/DocumentPreview"));

/**
 * One row per supplier NAME for the picker, without hiding the one this bill
 * actually points at.
 *
 * The same business routinely exists more than once — as a `supplier` and a
 * `trade` record, or twice as a supplier after a Xero import — and a dropdown
 * listing "Jones Concrete" three times is no use. But collapsing by name was
 * being done to the lookup list itself, so if a bill referenced one of the
 * copies that lost, nothing matched its supplierId and the field simply went
 * BLANK: no name, no Defaults button, and the picker looking unset on a bill
 * that is perfectly well set. The budget screen showed the supplier for the
 * same bill, because the server resolves that one by id against all contacts.
 *
 * So: collapse for display, then put the selected record back if it was one of
 * the losers. Prefer the `supplier` record when choosing which copy survives.
 */
function dedupeSupplierOptions(all: any[], selectedId: string | undefined): any[] {
  const byName = new Map<string, any>();
  for (const c of all) {
    const key = (c.name ?? "").trim().toLowerCase();
    const existing = byName.get(key);
    if (!existing || existing.contactType !== "supplier") byName.set(key, c);
  }
  // If the bill points at one of the copies that lost, SWAP it in rather than
  // appending — otherwise the same name appears twice, which is the mess the
  // collapse exists to avoid. One row per name, and it is the row this bill
  // actually uses.
  if (selectedId && !Array.from(byName.values()).some((c) => c.id === selectedId)) {
    const selected = all.find((c) => c.id === selectedId);
    if (selected) byName.set((selected.name ?? "").trim().toLowerCase(), selected);
  }
  return Array.from(byName.values()).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

const billFormSchema = z.object({
  billNumber: z.string().min(1, "Bill number is required"),
  projectId: z.string().min(1, "Project is required"),
  supplierId: z.string().min(1, "Supplier is required"),
  billType: z.enum(["bill", "credit", "receipt"]).default("bill"),
  status: z.enum(["draft", "needs_review", "awaiting_approval", "awaiting_payment", "paid"]).default("draft"),
  billDate: z.string().min(1, "Bill date is required"),
  // Required: a bill with no due date can't be approved, and Xero needs one.
  // Bills arriving by email or the AI reader can still be created without one
  // (server-side) — it is asked for the first time someone saves the bill here.
  dueDate: z.string().min(1, "Due date is required"),
  billReference: z.string().optional(),
  notes: z.string().optional(),
  paidAmount: z.number().default(0),
  sendToXero: z.boolean().default(false),
});

type BillFormData = z.infer<typeof billFormSchema>;

const addSupplierSchema = z.object({
  name: z.string().min(1, "Name is required"),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  supplierType: z.enum(["trade", "supplier", "subcontractor"]).default("supplier"),
});

type AddSupplierFormData = z.infer<typeof addSupplierSchema>;

type LineItem = {
  id?: string;
  lineType: "estimate" | "item" | "custom";
  description: string;
  costCodeId?: string;
  quantity: number;
  unitPrice: number;
  unit: string;
  tax: "GST on expenses" | "No GST";
  account: string;
  total: number;
  order: number;
  appliesToAllowances: boolean;
  allowanceItemId?: string;
  /** Vehicle/plant this line is a running cost of. Saved on its own (PATCH
   *  /api/bill-line-items/:id/asset), never by the bill save. */
  assetId?: string | null;
};

type XeroValidationIssue = {
  scope: "invoice" | "lineItem" | "contact" | "unknown";
  lineIndex?: number;
  message: string;
};

/** Error thrown by bill push handlers; may carry parsed Xero validation issues. */
type XeroPushError = Error & { validationErrors?: XeroValidationIssue[]; code?: string };

function isXeroPushError(e: unknown): e is XeroPushError {
  return e instanceof Error;
}

// Fallback copy for a CREDIT_NOT_SUPPORTED response. Credits push as
// ACCPAYCREDIT now, so this should no longer be reachable — it is kept so an
// older server build still produces a sentence rather than an empty toast.
const CREDIT_NOT_SUPPORTED_COPY =
  "This credit couldn't be sent to Xero — record the credit note in Xero directly.";

/**
 * Build a human-readable description for a failed Xero push. When the server
 * returned a structured `validationErrors` list (XeroValidationException, or
 * pre-flight rejection), we join the messages so the user can see all issues
 * at once instead of a generic "Xero sync failed" toast.
 */
/**
 * Match an invoice's site address to a project by its address (project.location):
 * same street number AND at least one street-name word. Returns the project id
 * only when exactly one project fits — a wrong guess is worse than none.
 */
const ADDRESS_NOISE = new Set(["st", "street", "rd", "road", "ave", "avenue", "dr", "drive", "pde", "parade",
  "cres", "crescent", "ct", "court", "pl", "place", "ln", "lane", "hwy", "highway", "way", "tce", "terrace",
  "nsw", "qld", "vic", "sa", "wa", "tas", "act", "nt", "australia", "unit", "lot", "the"]);
function addressTokens(a: string): { numbers: Set<string>; words: Set<string> } {
  const parts = a.toLowerCase().replace(/[^a-z0-9/ ]/g, " ").split(/\s+/).filter(Boolean);
  const numbers = new Set<string>();
  const words = new Set<string>();
  for (const p of parts) {
    if (/^\d+[a-z]?$/.test(p) || /^\d+\/\d+$/.test(p)) {
      if (!/^\d{4}$/.test(p)) numbers.add(p.split("/").pop()!); // skip postcodes
    } else if (p.length >= 3 && !ADDRESS_NOISE.has(p)) words.add(p);
  }
  return { numbers, words };
}
function matchProjectBySiteAddress(site: string | undefined | null, projects: { id: string; location?: string | null; name?: string | null; isActive?: boolean | null }[]): string | null {
  if (!site || !site.trim()) return null;
  const s = addressTokens(site);
  if (s.numbers.size === 0 || s.words.size === 0) return null;
  const hits = projects.filter((p) => {
    if (p.isActive === false) return false;
    const src = p.location || p.name || "";
    if (!src) return false;
    const t = addressTokens(src);
    const numberHit = Array.from(t.numbers).some((n) => s.numbers.has(n));
    const wordHit = Array.from(t.words).some((w) => s.words.has(w));
    return numberHit && wordHit;
  });
  return hits.length === 1 ? hits[0].id : null;
}

function formatXeroErrorDescription(e: unknown): string {
  const err = isXeroPushError(e) ? e : undefined;
  const issues = err?.validationErrors;
  if (Array.isArray(issues) && issues.length > 0) {
    return issues
      .slice(0, 3)
      .map((iss) => {
        // Prepend a "Line N:" prefix when the issue is scoped to a line item
        // and the message doesn't already begin with one. This guarantees
        // line-numbered guidance regardless of whether the message string
        // happens to include the index itself.
        const prefix =
          iss.scope === "lineItem" && typeof iss.lineIndex === "number" && !/^line\s*\d+/i.test(iss.message)
            ? `Line ${iss.lineIndex + 1}: `
            : "";
        return prefix + iss.message;
      })
      .join(" • ") + (issues.length > 3 ? ` • (+${issues.length - 3} more)` : "");
  }
  return e?.message || "Could not push to Xero. Check your Xero connection in Settings.";
}

/**
 * An AI-extracted value with a hover/focus copy button. The invoice preview
 * can't be selected on scans or photos, so these read-outs are the practical
 * way to get a reference number or ABN onto the clipboard without retyping it.
 */
function CopyableValue({
  value,
  emptyLabel = "Not detected",
  testId,
}: {
  value?: string | null;
  emptyLabel?: string;
  testId?: string;
}) {
  const [copied, setCopied] = useState(false);
  if (!value) {
    return <p className="font-medium" data-testid={testId}>{emptyLabel}</p>;
  }
  return (
    <p className="font-medium flex items-center gap-1 group/copy min-w-0" data-testid={testId}>
      <span className="truncate">{value}</span>
      <button
        type="button"
        onClick={() => {
          navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
        className="opacity-0 group-hover/copy:opacity-100 focus:opacity-100 text-muted-foreground hover:text-foreground shrink-0 transition-opacity"
        title={`Copy "${value}"`}
        aria-label={`Copy ${value}`}
        data-testid={testId ? `${testId}-copy` : undefined}
      >
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      </button>
    </p>
  );
}

// An extractor often reports a line's total but not its unit price — receipts
// that print only a line amount, or dockets where the price sits in a discount
// column. Storing 0 left the Qty x Unit Cost columns reading "5 @ $0.00" beside
// a bill whose header total was right, which looks like the amount was lost.
// The line total is the figure off the document, so treat it as the authority
// and back-solve the unit price from it.
function reconcileLineUnitPrice(unitPriceCents: number | null | undefined, totalCents: number, quantity: number) {
  const qty = quantity || 1;
  const reconciles =
    unitPriceCents != null &&
    unitPriceCents !== 0 &&
    Math.abs(Math.round(qty * unitPriceCents) - totalCents) <= 1;
  if (reconciles) return unitPriceCents as number;
  if (!totalCents) return unitPriceCents ?? 0;
  return qty !== 0 ? totalCents / qty : totalCents;
}

// Xero's own wording for an invoice state, so the toast reads the way the Xero
// screen the user is about to check does.
const XERO_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Awaiting Approval",
  AUTHORISED: "Awaiting Payment",
  PAID: "Paid",
  VOIDED: "Voided",
  DELETED: "Deleted",
};

// Status chip shown beside the totals in the bill header. Every bill status is
// covered so the chip is never blank — the header should always say what state
// the bill you're looking at is in.
// Sentence-case headers, 12px text, a hairline between columns and top-aligned
// cells, so a wrapped description never pushes its figures out of line. The
// rules sit on th/td because the table is border-separate, where a border on a
// row or row group is never painted. The
// minimum width is set where it is used (it depends on the folded layout).
const LINES_TABLE_CLASS = [
  "[&_th]:normal-case [&_th]:tracking-normal [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground [&_th]:h-9 [&_th]:px-2.5 [&_th]:bg-transparent [&_th]:border-b [&_th]:border-border",
  "[&_td]:align-top [&_td]:h-auto [&_td]:px-1 [&_td]:py-1.5 [&_td:first-child]:px-2 [&_td:first-child]:pt-3",
  "[&_td+td]:border-l [&_td+td]:border-border/50 [&_tr>td:nth-child(2)]:border-l-0 [&_tr>td:last-child]:border-l-0",
  "[&_input]:tabular-nums",
].join(" ");

const BILL_STATUS_CHIP: Record<string, { label: string; className: string }> = {
  draft: { label: "Draft", className: "bg-muted text-muted-foreground" },
  needs_review: { label: "Needs Review", className: "bg-status-warning-bg text-status-warning" },
  awaiting_approval: { label: "Awaiting Approval", className: "bg-status-warning-bg text-status-warning" },
  awaiting_payment: { label: "Awaiting Payment", className: "bg-status-info-bg text-status-info" },
  paid: { label: "Paid", className: "bg-status-success-bg text-status-success" },
};

/** The PC/PS lines a bill line can be charged to. Module-level so `select` stays stable. */
const billAllowanceOptions = (res: ProjectAllowancesResponse) =>
  allowanceItems(res)
    .filter((item: any) => item.allowance === "Prime Cost" || item.allowance === "Provisional Sum")
    .map((item: any) => ({ ...item, itemType: item.allowance }));

export default function BillDetail() {
  const { id, projectId } = useParams<{ id: string; projectId?: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const nameOfTeamMember = useTeamMemberName();
  const isEditMode = !!(id && id !== "new");

  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  // Australian supplier invoices quote inc-GST, so that is what a bill being
  // entered by hand should start as. Saved bills overwrite this on hydration
  // and both AI extraction paths detect it from the document, so this only
  // decides where a fresh, empty bill begins.
  const [taxMode, setTaxMode] = useState<"inclusive" | "exclusive">("inclusive");
  // Manual rounding adjustment in cents (±MAX_ROUNDING_CENTS), applied to the
  // total so it can be nudged to match the supplier invoice — like Xero.
  // True while a save's Xero push is still in flight. The save mutation has
  // already settled by then, so without this the Save button re-enables while
  // the bill is mid-push — and a second click starts a second push, which is
  // how one bill became two in Xero.
  const [isSyncingToXero, setIsSyncingToXero] = useState(false);
  const [roundingCents, setRoundingCents] = useState(0);
  // The total printed on the supplier's invoice (cents inc GST) — the ANCHOR.
  // While set, roundingCents is re-derived from it on every lines/taxMode
  // change so the bill total tracks the document instead of keeping a stale
  // one-shot delta. Null = no anchor (totals purely line-derived).
  const [documentTotalCents, setDocumentTotalCents] = useState<number | null>(null);
  // The PO / order reference the AI read off the invoice ("Your ref", "Order
  // No"). Saved with the bill as ocrData so the server's PO matcher can use it.
  const [readPoReference, setReadPoReference] = useState<string | null>(null);
  const [editingInvoiceTotal, setEditingInvoiceTotal] = useState(false);
  const [invoiceTotalInput, setInvoiceTotalInput] = useState("");
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectComments, setRejectComments] = useState("");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [ocrResults, setOcrResults] = useState<any>(null);
  const [ocrPreviewOpen, setOcrPreviewOpen] = useState(false);
  const [addSupplierDialogOpen, setAddSupplierDialogOpen] = useState(false);
  const [attachmentUrls, setAttachmentUrls] = useState<string[]>([]);
  const [attachmentMeta, setAttachmentMeta] = useState<Record<string, { filename: string; mimeType?: string; uploadGrant?: string }>>({});
  const [sheetPreviewUrl, setSheetPreviewUrl] = useState<string | null>(null);
  const [sheetPreviewFilename, setSheetPreviewFilename] = useState<string>("");
  const [modalPreviewFile, setModalPreviewFile] = useState<PreviewFile | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<{
    existingBillNumber: string;
    reference: string;
    supplierName?: string | null;
    status?: string | null;
    // "supplier+reference" is a near-certain duplicate; "reference" alone is
    // weaker, because two suppliers can use the same invoice number.
    matchedOn?: "supplier+reference" | "reference";
  } | null>(null);
  const pendingSubmitDataRef = useRef<BillFormData | null>(null);
  const [unmatchedSupplierDialogOpen, setUnmatchedSupplierDialogOpen] = useState(false);
  const [ocrSupplierData, setOcrSupplierData] = useState<{ name: string; email?: string; phone?: string } | null>(null);
  const [unmatchedSupplierSelection, setUnmatchedSupplierSelection] = useState<string>("");
  const [supplierPickerOpen, setSupplierPickerOpen] = useState(false);
  const [supplierSearchText, setSupplierSearchText] = useState("");
  const [unmatchedPickerOpen, setUnmatchedPickerOpen] = useState(false);
  const [unmatchedSearchText, setUnmatchedSearchText] = useState("");
  const [ocrSupplierSuggestion, setOcrSupplierSuggestion] = useState<
    | { id: string; name: string; confidence: number }
    | null
  >(null);
  const [accountPickerOpenIndex, setAccountPickerOpenIndex] = useState<number | null>(null);
  const [accountPickerSearch, setAccountPickerSearch] = useState("");
  const [ocrFilePreviewUrl, setOcrFilePreviewUrl] = useState<string | null>(null);
  const [ocrFileIsImage, setOcrFileIsImage] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<string | null>(null);
  const [fullscreenPreview, setFullscreenPreview] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [convertDialogOpen, setConvertDialogOpen] = useState(false);
  const [documentMismatch, setDocumentMismatch] = useState<
    { billTotalCents: number; documentTotalCents: number; pending: any } | null
  >(null);
  // Set as soon as a bill is created. Several branches of the create flow stay
  // on the page after the bill already exists — the Xero contact isn't mapped,
  // the push failed, the credit can't sync — and hitting Save again from there
  // used to POST a second time and create a DUPLICATE BILL. It used to fail
  // loudly instead, because the client resent the same bill number and the
  // unique index rejected it; now that the server allocates a fresh number per
  // create, the duplicate goes through cleanly. Once this is set, saving
  // updates the bill that was created rather than making another.
  const createdBillIdRef = useRef<string | null>(null);
  const billIdForWrite = () => id || createdBillIdRef.current;
  // Only one qty cell can be focused at a time, so a single draft beats a map
  // keyed by row index (which would go stale on reorder/delete).
  // Below ~1080px the nine line columns don't fit: account folds under cost
  // code and unit under qty, so the description keeps its width and nothing
  // scrolls sideways. Measured on the table's own box because the docked
  // invoice, not only the screen, decides how much room there is.
  const [compactLines, setCompactLines] = useState(false);
  const linesObserverRef = useRef<ResizeObserver | null>(null);
  const linesBoxRef = useCallback((el: HTMLDivElement | null) => {
    linesObserverRef.current?.disconnect();
    linesObserverRef.current = null;
    if (!el) return;
    const measure = () => setCompactLines(el.clientWidth < 1080);
    measure();
    linesObserverRef.current = new ResizeObserver(() => requestAnimationFrame(measure));
    linesObserverRef.current.observe(el);
  }, []);
  const [priceDraft, setPriceDraft] = useState<{ index: number; value: string } | null>(null);
  const [qtyDraft, setQtyDraft] = useState<{ index: number; value: string } | null>(null);
  const dueDateManuallySet = useRef(false);
  const [visibleAmountCols, setVisibleAmountCols] = useState<{ exTax: boolean; tax: boolean; incTax: boolean }>({ exTax: false, tax: false, incTax: false });
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [unmappedContactDialogOpen, setUnmappedContactDialogOpen] = useState(false);
  const [unmappedSupplierName, setUnmappedSupplierName] = useState("");
  const [unmappedSupplierId, setUnmappedSupplierId] = useState<string | null>(null);
  const [pendingXeroBillId, setPendingXeroBillId] = useState<string | null>(null);
  const [selectedLineIndices, setSelectedLineIndices] = useState<Set<number>>(new Set());
  // Bulk edit of the selected line items. One dialog drives every field —
  // `bulkField` picks which control it shows and which property it writes.
  type BulkField = "costCode" | "account" | "tax" | "unit";
  const [bulkField, setBulkField] = useState<BulkField | null>(null);
  const [bulkValue, setBulkValue] = useState<string>("");
  // Last active field/count, so the dialog keeps its labels through Radix's
  // close animation after Apply clears the state.
  const lastBulkRef = useRef<{ field: BulkField; count: number } | null>(null);
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  const [supplierDefaultsOpen, setSupplierDefaultsOpen] = useState(false);
  const [supplierDefaultsCostCode, setSupplierDefaultsCostCode] = useState<string>("");
  const [supplierDefaultsAccount, setSupplierDefaultsAccount] = useState<string>("");
  // Payment terms drive the auto-filled due date (computeDueDate), so they
  // belong in this dialog alongside the other per-supplier bill defaults.
  const [supplierDefaultsTerms, setSupplierDefaultsTerms] = useState<string>("");
  // Track which of the defaults the user actually edited this session, so
  // saving one (e.g. cost code) never overwrites/clears the others.
  const [supplierDefaultsCostCodeDirty, setSupplierDefaultsCostCodeDirty] = useState(false);
  const [supplierDefaultsAccountDirty, setSupplierDefaultsAccountDirty] = useState(false);
  const [supplierDefaultsTermsDirty, setSupplierDefaultsTermsDirty] = useState(false);
  const [defaultsAccountPickerOpen, setDefaultsAccountPickerOpen] = useState(false);
  const [defaultsAccountSearch, setDefaultsAccountSearch] = useState("");
  // Cost code and Xero account are offered as supplier defaults independently —
  // accepting one must not silently save the other, and declining one must not
  // hide the other.
  const [costCodeDefaultDismissed, setCostCodeDefaultDismissed] = useState(false);
  const [accountDefaultDismissed, setAccountDefaultDismissed] = useState(false);
  const [showUpdateDefaultsPrompt, setShowUpdateDefaultsPrompt] = useState(false);
  const [poSearchOpen, setPoSearchOpen] = useState(false);
  // "Final bill — close PO": link this bill and close the PO in one go, so
  // whatever the PO didn't bill stops counting as committed on the Forecast.
  const [finalBillClosePO, setFinalBillClosePO] = useState(false);
  const [poSearchText, setPoSearchText] = useState("");

  const { data: bill, isLoading: billLoading } = useQuery<Bill>({
    queryKey: ["/api/bills", id],
    enabled: isEditMode,
  });

  const { data: existingLineItemsData, isLoading: existingLineItemsLoading } = useQuery<BillLineItem[]>({
    queryKey: ["/api/bills", id, "line-items"],
    enabled: isEditMode,
  });
  const existingLineItems = existingLineItemsData ?? [];

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  const { data: businessProject } = useQuery<Project>({
    queryKey: ["/api/projects/business"],
  });

  const { data: suppliers = [] } = useQuery<any[]>({
    queryKey: ["/api/contacts", { contactTypes: "supplier,trade" }],
    queryFn: async () => {
      const [suppliersRes, tradesRes] = await Promise.all([
        fetch("/api/contacts?contactType=supplier", { credentials: "include" }),
        fetch("/api/contacts?contactType=trade", { credentials: "include" }),
      ]);
      if (!suppliersRes.ok || !tradesRes.ok) throw new Error("Failed to fetch contacts");
      const [supplierList, tradeList] = await Promise.all([suppliersRes.json(), tradesRes.json()]);
      const combined = [...supplierList, ...tradeList];
      // Deduplicate by ID only. This list is what every "who is this bill paid
      // to?" lookup resolves against, so it has to contain EVERY contact a bill
      // can point at. It used to be collapsed by name here — see
      // dedupeSupplierOptions for why that belongs to the dropdown instead.
      const byId = Array.from(new Map(combined.map((c: any) => [c.id, c])).values());
      return byId.sort((a: any, b: any) => (a.name ?? "").localeCompare(b.name ?? ""));
    },
  });

  const { data: costCodes = [] } = useQuery<CostCode[]>({
    queryKey: ["/api/cost-codes"],
  });

  const { data: xeroAccounts = [] } = useQuery<Array<{ code: string; name: string; type: string; accountId: string }>>({
    queryKey: ["/api/xero/accounts"],
  });

  const { data: xeroStatus } = useQuery<{ connected: boolean }>({
    queryKey: ["/api/xero/status"],
  });

  // New bills default to syncing when the company is connected to Xero —
  // Morada's approval workflow mirrors into Xero, so an unticked box on a
  // fresh bill almost always meant "saved but never reached Xero". Applied
  // once so the user can still untick it deliberately.
  const sendToXeroDefaultApplied = useRef(false);
  useEffect(() => {
    if (isEditMode || sendToXeroDefaultApplied.current) return;
    if (xeroStatus?.connected) {
      sendToXeroDefaultApplied.current = true;
      form.setValue("sendToXero", true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [xeroStatus?.connected, isEditMode]);

  const { data: approvals = [] } = useQuery<BillApproval[]>({
    queryKey: ["/api/bills", id, "approvals"],
    enabled: isEditMode,
  });

  // Payment history is the source of truth for how much of a bill is paid.
  // Xero-style view mode: an approved bill opens read-only and the Edit button
  // unlocks it. Screen-level only — the server still accepts edits (logged as
  // "Edited after approval"), exactly as Xero lets you edit an approved bill.
  const [editUnlocked, setEditUnlocked] = useState(false);
  useEffect(() => { setEditUnlocked(false); }, [id]);
  const isApprovedBill = bill?.status === "awaiting_payment" || bill?.status === "paid";
  const isViewOnly = isEditMode && isApprovedBill && !editUnlocked;
  // A locked bill can't have its lines changed, so no selection carries into it.
  useEffect(() => {
    if (isViewOnly) setSelectedLineIndices(new Set());
  }, [isViewOnly]);

  const { data: billPayments = [] } = useQuery<BillPayment[]>({
    queryKey: ["/api/bills", id, "payments"],
    enabled: isEditMode,
  });
  const activePayments = billPayments.filter((p) => !p.isVoided);
  const paidDollars = activePayments.reduce((s, p) => s + (p.amount || 0), 0) / 100;
  // A payment locks the bill's money, supplier, number and dates, as in Xero.
  // Cost code, allowance and project stay editable (Jed, 10 Nov) — that's job
  // costing, not what was paid. The allowance lives in the description column,
  // which disables its own text box. The server enforces the same rule (paidBillLock).
  const isPaidLocked = isEditMode && activePayments.length > 0;
  const PAID_EDITABLE_COLUMNS = new Set(["costCode", "description"]);

  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    paymentDate: format(new Date(), "yyyy-MM-dd"),
    paymentMethod: "",
    reference: "",
    notes: "",
  });

  const recordPaymentMutation = useMutation({
    mutationFn: async () => {
      const amountCents = Math.round((parseFloat(paymentForm.amount) || 0) * 100);
      return apiRequest(`/api/bills/${id}/payments`, "POST", {
        amount: amountCents,
        paymentDate: new Date(paymentForm.paymentDate).toISOString(),
        paymentMethod: paymentForm.paymentMethod.trim() || null,
        reference: paymentForm.reference.trim() || null,
        notes: paymentForm.notes.trim() || null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id, "payments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      toast({ title: "Payment recorded" });
      setPaymentDialogOpen(false);
      setPaymentForm({
        amount: "",
        paymentDate: format(new Date(), "yyyy-MM-dd"),
        paymentMethod: "",
        reference: "",
        notes: "",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Couldn't record payment",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const voidPaymentMutation = useMutation({
    mutationFn: async (paymentId: string) =>
      apiRequest(`/api/bill-payments/${paymentId}/void`, "PATCH"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id, "payments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      toast({ title: "Payment voided" });
    },
    onError: (err: any) => {
      toast({
        title: "Couldn't void payment",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const { data: canApprove = false } = useQuery<boolean>({
    queryKey: ["/api/user/can-approve-bills"],
    enabled: isEditMode,
  });

  // The global query client sets staleTime: Infinity, which meant the number
  // fetched for the first new-bill form was reused for every later one in the
  // session — by then already taken. The server assigns the real number on
  // create regardless; this just keeps the field from displaying a stale one.
  const { data: nextBillNumberData } = useQuery<{ billNumber: string }>({
    queryKey: ["/api/bills/next-number"],
    enabled: !isEditMode,
    staleTime: 0,
    refetchOnMount: "always",
  });

  const form = useForm<BillFormData>({
    resolver: zodResolver(billFormSchema),
    defaultValues: {
      billNumber: "",
      projectId: "",
      supplierId: "",
      billType: "bill",
      status: "draft",
      billDate: format(new Date(), "yyyy-MM-dd"),
      dueDate: "",
      billReference: "",
      notes: "",
      paidAmount: 0,
      sendToXero: false,
    },
  });

  const supplierForm = useForm<AddSupplierFormData>({
    resolver: zodResolver(addSupplierSchema),
    defaultValues: {
      name: "",
      email: "",
      phone: "",
      supplierType: "supplier",
    },
  });

  // Prefill the supplier dialog with OCR-extracted data when opened from
  // either the unmatched-supplier flow or the supplier-picker create button.
  useEffect(() => {
    if (addSupplierDialogOpen) {
      if (ocrSupplierData) {
        supplierForm.reset({
          name: ocrSupplierData.name || "",
          email: ocrSupplierData.email || "",
          phone: ocrSupplierData.phone || "",
          supplierType: "supplier",
        });
      }
    }
  }, [addSupplierDialogOpen, ocrSupplierData, supplierForm]);

  const currentProjectId = form.watch("projectId") || bill?.projectId;

  const { data: allowances = [], isLoading: allowancesLoading } = useQuery<ProjectAllowancesResponse, Error, any[]>({
    queryKey: ["/api/projects", currentProjectId, "allowances"],
    select: billAllowanceOptions,
    enabled: !!currentProjectId,
  });

  const { data: existingAllowancesData, isLoading: existingAllowancesLoading } = useQuery<any[]>({
    queryKey: ["/api/bills", id, "line-item-allowances"],
    enabled: isEditMode,
  });
  const existingAllowances = existingAllowancesData ?? [];

  // ── Guarded form hydration ─────────────────────────────────────────────────
  // The bill query refetches constantly (status PATCHes, payments, Xero sync
  // writes, list invalidations…). Rebuilding the form from the server copy on
  // every refetch used to wipe whatever the user (or the AI reader) had typed
  // but not yet saved — the "page reloads as if never edited" bug. Rule now:
  // always hydrate when a DIFFERENT bill loads; for the same bill, hydrate only
  // while the form has no unsaved changes.
  const lastHydratedBillIdRef = useRef<string | null>(null);
  const hasUnsavedChangesRef = useRef(false);
  useEffect(() => {
    if (bill && isEditMode) {
      const billChanged = lastHydratedBillIdRef.current !== bill.id;
      if (!billChanged && hasUnsavedChangesRef.current) return;
      lastHydratedBillIdRef.current = bill.id;
      form.reset({
        billNumber: bill.billNumber,
        projectId: bill.projectId,
        // Bills imported from Xero (or created before a supplier link) may
        // have a null supplierId. The form schema requires a non-empty
        // string; coerce to "" so the page still renders (unsaved bills
        // already use "" as their default).
        supplierId: bill.supplierId || "",
        billType: bill.billType as "bill" | "credit" | "receipt",
        status: bill.status as "draft" | "needs_review" | "awaiting_approval" | "awaiting_payment" | "paid",
        billDate: bill.billDate ? format(new Date(bill.billDate), "yyyy-MM-dd") : "",
        dueDate: bill.dueDate ? format(new Date(bill.dueDate), "yyyy-MM-dd") : "",
        billReference: bill.billReference || "",
        notes: bill.notes || "",
        paidAmount: (bill.paidAmount || 0) / 100,
        sendToXero: !!bill.sendToXero,
      });
      // Hydrate the persisted tax mode so reopening a bill calculates totals
      // the same way the user originally entered them.
      const persistedTaxMode = (bill as any).taxMode;
      if (persistedTaxMode === "inclusive" || persistedTaxMode === "exclusive") {
        setTaxMode(persistedTaxMode);
      }
      setRoundingCents((bill as any).roundingCents ?? 0);
      setDocumentTotalCents((bill as any).documentTotalCents ?? null);
      // attachmentUrls may now contain either legacy string entries or rich
      // attachment record objects ({objectPath, filename, mimeType, ...}).
      // Normalize down to a string[] of object paths for the existing UI;
      // richer metadata is rendered as a follow-up.
      type AttachmentEntry = string | { objectPath?: string; filename?: string; mimeType?: string };
      const raw: AttachmentEntry[] = Array.isArray(bill.attachmentUrls) ? (bill.attachmentUrls as AttachmentEntry[]) : [];
      const paths = raw
        .map((a) => (typeof a === "string" ? a : a?.objectPath))
        .filter((p): p is string => typeof p === "string" && p.length > 0);
      setAttachmentUrls(paths);
      const meta: Record<string, { filename: string; mimeType?: string }> = {};
      raw.forEach((a) => {
        if (typeof a === "object" && a?.objectPath) {
          meta[a.objectPath] = { filename: a.filename || "", mimeType: a.mimeType };
        }
      });
      setAttachmentMeta(meta);
    }
  }, [bill, isEditMode]);

  // Force-reapply projectId once the projects list loads — the Radix Select only picks up its
  // selected state at render time, so if options arrive after form.reset the select shows blank.
  useEffect(() => {
    if (bill && isEditMode && projects.length > 0 && bill.projectId) {
      form.setValue("projectId", bill.projectId, { shouldValidate: false });
    }
  }, [projects.length, bill?.id, isEditMode]);

  // Force-reapply supplierId once the suppliers list loads — same reason as above
  useEffect(() => {
    if (bill && isEditMode && suppliers.length > 0 && bill.supplierId) {
      form.setValue("supplierId", bill.supplierId, { shouldValidate: false });
    }
  }, [suppliers.length, bill?.id, isEditMode]);

  // Same guard as the form hydration above: never clobber in-progress line-item
  // edits with a refetch of the same bill.
  const lastHydratedLinesBillIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (existingLineItemsLoading || existingAllowancesLoading) return;
    if (existingLineItems.length > 0 && isEditMode) {
      const billChanged = lastHydratedLinesBillIdRef.current !== id;
      if (!billChanged && hasUnsavedChangesRef.current) return;
      lastHydratedLinesBillIdRef.current = id ?? null;
      setSelectedLineIndices(new Set());
      setLineItems(
        existingLineItems.map((item) => {
          const allowance = existingAllowances.find(a => a.billLineItemId === item.id);
          return {
            id: item.id,
            lineType: item.lineType as "estimate" | "item" | "custom",
            description: item.description,
            costCodeId: item.costCodeId || undefined,
            quantity: item.quantity,
            unitPrice: item.unitPrice / 100,
            unit: (item as any).unit || "",
            tax: item.tax as "GST on expenses" | "No GST",
            account: item.account || "",
            total: item.total / 100,
            order: item.order,
            appliesToAllowances: !!allowance,
            allowanceItemId: allowance?.estimateItemId,
            assetId: (item as any).assetId ?? null,
          };
        })
      );
    }
  }, [existingLineItemsLoading, existingAllowancesLoading, existingLineItems, existingAllowances, isEditMode]);

  // Only prefill the project when the route already says which one we're in
  // (i.e. /projects/:projectId/bills/new). Falling back to projects[0] meant
  // every business-level bill silently arrived tagged to whichever project
  // happened to sort first — a wrong project that reads exactly like a
  // deliberate one, so nobody corrects it.
  useEffect(() => {
    if (!isEditMode && projectId) {
      form.setValue("projectId", projectId);
    }
  }, [isEditMode, projectId]);

  useEffect(() => {
    if (!isEditMode && nextBillNumberData?.billNumber) {
      form.setValue("billNumber", nextBillNumberData.billNumber);
    }
  }, [nextBillNumberData, isEditMode]);

  useEffect(() => {
    if (!colMenuOpen) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-testid='button-column-visibility']") && !target.closest("[data-col-menu]")) {
        setColMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [colMenuOpen]);

  const watchedSupplierId = form.watch("supplierId");
  const watchedBillDate = form.watch("billDate");

  // Manage object URL for OCR file preview (image/PDF)
  useEffect(() => {
    if (!uploadedFile) {
      setOcrFilePreviewUrl(null);
      setOcrFileIsImage(false);
      return;
    }
    const url = URL.createObjectURL(uploadedFile);
    setOcrFilePreviewUrl(url);
    setOcrFileIsImage(uploadedFile.type.startsWith("image/"));
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [uploadedFile]);

  const { data: companySettings } = useQuery<any>({
    queryKey: ["/api/company-settings"],
  });

  // For new (unsaved) bills we collect rich attachment metadata locally so the
  // create payload can persist objects (objectPath/filename/mimeType/size/source)
  // instead of bare strings. Existing bills go through the dedicated endpoint.
  type LocalAttachment = { objectPath: string; filename?: string; mimeType?: string; size?: number; source?: "manual" | "ai_reader" };
  const [pendingAttachments, setPendingAttachments] = useState<LocalAttachment[]>([]);

  const { uploadFile, isUploading: isUploadingAttachment } = useUpload({
    onSuccess: (response) => {
      setAttachmentUrls(prev => [...prev, response.objectPath]);
    },
  });

  // Helper: record a rich attachment for unsaved bills so the create payload
  // can persist the new object shape (objectPath/filename/mimeType/size/source).
  const recordPendingAttachment = (objectPath: string, file: File, source: "manual" | "ai_reader") => {
    if (isEditMode) return;
    setPendingAttachments(prev => [...prev, {
      objectPath,
      filename: file.name,
      mimeType: file.type,
      size: file.size,
      source,
    }]);
  };

  useEffect(() => {
    if (!watchedSupplierId || !watchedBillDate) return;
    if (isEditMode || dueDateManuallySet.current) return;
    
    const supplier = suppliers.find(s => s.id === watchedSupplierId);
    const terms = supplier?.paymentTerms || companySettings?.defaultPaymentTerms || "net_30";
    const billDate = new Date(watchedBillDate);
    
    if (isNaN(billDate.getTime())) return;
    
    // Unknown/blank terms fall back to Net 30, matching the previous default.
    const dueDate = computeDueDate(billDate, terms) ?? addDays(billDate, 30);
    form.setValue("dueDate", format(dueDate, "yyyy-MM-dd"));
  }, [watchedSupplierId, watchedBillDate, suppliers, companySettings, isEditMode]);

  // ── Unsaved-changes guard (edit mode) ──────────────────────────────────────
  // Serialised snapshot of the editable content. Header fields come from RHF;
  // line items / rounding / tax mode are separate state. Attachments are
  // excluded — they persist immediately via their own endpoints.
  const baselineRef = useRef<string | null>(null);
  const watchedAll = form.watch();
  const currentSnapshot = JSON.stringify({ f: watchedAll, lineItems, roundingCents, documentTotalCents, taxMode });
  // Navigating to a different bill in the same mounted component (e.g.
  // "Approve & next") must drop the previous bill's baseline, or the new
  // bill's snapshot would compare against the old bill and read as "dirty".
  useEffect(() => {
    baselineRef.current = null;
  }, [id]);

  // "Approve & next" swaps the bill underneath a still-mounted component, and
  // the preview pane's state is not derived from the bill — so it kept showing
  // the document of the bill you just approved. Drop it on every id change,
  // then re-open on the new bill's first previewable attachment so a reviewer
  // working the queue keeps the pane without ever seeing the wrong invoice.
  //
  // The ref is assigned during render rather than in an effect: when the id
  // effect below runs, the preview state still holds the OUTGOING bill's
  // document, which is exactly what we need to read before clearing it.
  const sheetPreviewUrlRef = useRef<string | null>(null);
  sheetPreviewUrlRef.current = sheetPreviewUrl;
  const reopenPreviewRef = useRef(false);
  const previewBillIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const previousId = previewBillIdRef.current;
    previewBillIdRef.current = id;
    reopenPreviewRef.current = !!sheetPreviewUrlRef.current;
    setSheetPreviewUrl(null);
    setSheetPreviewFilename("");
    setModalPreviewFile(null);
    setFullscreenPreview(false);
    // Only on a genuine bill-to-bill swap, never on first mount.
    //
    // The attachment list is local state hydrated from the bill query, and that
    // query is keyed on the id — so the moment the id changes `bill` goes
    // undefined and the hydration effect stops running, leaving these holding
    // the OUTGOING bill's paths. Clearing the preview without clearing these
    // too let the re-open below fire against the previous bill's attachments
    // and put its document straight back in the pane, which is why "Approve &
    // next" still showed the invoice you had just approved.
    //
    // Guarded on a real id transition because the hydration effect is declared
    // above this one: on mount it populates the attachments first, so clearing
    // unconditionally would wipe them for a bill served from cache and nothing
    // would refill them.
    if (previousId !== undefined && previousId !== id) {
      setAttachmentUrls([]);
      setAttachmentMeta({});
    }
  }, [id]);
  const reopenPreview = () => {
    if (!reopenPreviewRef.current || sheetPreviewUrl || attachmentUrls.length === 0) return;
    const first = attachmentUrls.find((url) => {
      const path = url.split("?")[0].split("#")[0];
      const meta = attachmentMeta[url];
      const extFromMeta = meta?.filename?.split(".").pop()?.toLowerCase() || "";
      const mime = meta?.mimeType || "";
      return (
        /\.(pdf|jpe?g|png|gif|webp|bmp|tiff?)$/i.test(path) ||
        /^(pdf|jpe?g|png|gif|webp|bmp|tiff?)$/i.test(extFromMeta) ||
        mime === "application/pdf" ||
        mime.startsWith("image/")
      );
    });
    if (!first) return;
    reopenPreviewRef.current = false;
    setSheetPreviewUrl(first);
    setSheetPreviewFilename(
      attachmentMeta[first]?.filename || first.split("?")[0].split("/").pop() || "Attachment",
    );
  };
  useEffect(() => {
    reopenPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachmentUrls, attachmentMeta, sheetPreviewUrl]);
  const openPreview = (url: string) => {
    setSheetPreviewUrl(url);
    setSheetPreviewFilename(
      attachmentMeta[url]?.filename || url.split("?")[0].split("/").pop() || "Attachment",
    );
  };
  // Closing it is a choice for the rest of this visit, so the next bill in the
  // queue doesn't put it straight back.
  const previewDismissedRef = useRef(false);
  const closePreview = () => {
    previewDismissedRef.current = true;
    setSheetPreviewUrl(null);
  };
  // The invoice opens itself only while there is something to check it against,
  // and only where the bill keeps its full width beside it.
  const autoPreviewIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!id || bill?.id !== id || autoPreviewIdRef.current === id || attachmentUrls.length === 0) return;
    autoPreviewIdRef.current = id;
    const toCheck = bill.status === "draft" || bill.status === "needs_review" || bill.status === "awaiting_approval";
    if (!toCheck || previewDismissedRef.current || window.innerWidth < 1820) return;
    reopenPreviewRef.current = true;
    reopenPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, bill?.id, bill?.status, attachmentUrls]);
  const currentSnapshotRef = useRef(currentSnapshot);
  currentSnapshotRef.current = currentSnapshot;
  useEffect(() => {
    if (!isEditMode) { baselineRef.current = null; return; }
    if (!bill || existingLineItemsLoading || existingAllowancesLoading) return;
    if (baselineRef.current !== null) return; // capture once per load
    // Capture on a macrotask so the baseline reflects the SETTLED post-
    // hydration state: the form reset and line-item hydration land across
    // follow-up renders, and snapshotting synchronously here would freeze the
    // pre-hydration state as the baseline — every bill would then read as
    // "dirty" the moment it finished loading. Each snapshot change before
    // settling re-arms the timer, so the capture happens once rendering goes
    // quiet.
    const timer = setTimeout(() => {
      if (baselineRef.current === null) baselineRef.current = currentSnapshotRef.current;
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode, bill, existingLineItemsLoading, existingAllowancesLoading, currentSnapshot]);

  const hasUnsavedChanges =
    isEditMode && baselineRef.current !== null && currentSnapshot !== baselineRef.current;
  // Ref mirror so the hydration effects above (declared earlier in the file)
  // can consult dirtiness without re-running on every keystroke.
  hasUnsavedChangesRef.current = hasUnsavedChanges;

  // Warn on tab close / refresh when there are unsaved edits.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [hasUnsavedChanges]);

  // Gate explicit in-app navigation (back / cancel) behind a confirm when dirty.
  const confirmLeave = () =>
    !hasUnsavedChanges || window.confirm("You have unsaved changes on this bill. Leave without saving?");

  useEffect(() => {
    if (!watchedSupplierId || isEditMode) return;
    const supplier = suppliers.find(s => s.id === watchedSupplierId);
    const defaultAccount = supplier?.xeroDefaultAccountCode || supplier?.xeroDefaultAccount || "";
    const defaultCostCode = supplier?.defaultCostCodeId || "";
    if (defaultAccount || defaultCostCode) {
      setLineItems(prev => prev.map(item => ({
        ...item,
        account: !item.account && defaultAccount ? defaultAccount : item.account,
        costCodeId: !item.costCodeId && defaultCostCode ? defaultCostCode : item.costCodeId,
      })));
    }
  }, [watchedSupplierId, suppliers, isEditMode]);

  // Reset per-bill dismissals whenever the supplier changes.
  useEffect(() => {
    setCostCodeDefaultDismissed(false);
    setAccountDefaultDismissed(false);
    setShowUpdateDefaultsPrompt(false);
  }, [watchedSupplierId]);

  const currentSupplier = suppliers.find(s => s.id === watchedSupplierId);
  const supplierDefaultCostCode = currentSupplier?.defaultCostCodeId || "";
  const supplierDefaultAccountCode = currentSupplier?.xeroDefaultAccountCode || currentSupplier?.xeroDefaultAccount || "";

  // Auto-apply supplier defaults to empty line items when opening an existing bill (edit mode).
  // New bills are handled by the effect above (line ~576).
  useEffect(() => {
    if (!isEditMode) return;
    if (!currentSupplier) return;
    const defaultCostCode = currentSupplier.defaultCostCodeId || "";
    const defaultAccount = currentSupplier.xeroDefaultAccountCode || (currentSupplier as any).xeroDefaultAccount || "";
    if (!defaultCostCode && !defaultAccount) return;
    setLineItems(prev => {
      const updated = prev.map(item => ({
        ...item,
        costCodeId: item.costCodeId || defaultCostCode || item.costCodeId,
        account: item.account || defaultAccount || item.account,
      }));
      const changed = updated.some((item, i) =>
        item.costCodeId !== prev[i].costCodeId || item.account !== prev[i].account
      );
      return changed ? updated : prev;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSupplier?.id, isEditMode]);

  const getSupplierDefaultAccount = () => {
    const supplierId = form.getValues("supplierId");
    if (!supplierId) return "";
    const supplier = suppliers.find(s => s.id === supplierId);
    return supplier?.xeroDefaultAccountCode || supplier?.xeroDefaultAccount || "";
  };

  const getSupplierDefaultCostCode = () => {
    const supplierId = form.getValues("supplierId");
    if (!supplierId) return "";
    const supplier = suppliers.find(s => s.id === supplierId);
    return supplier?.defaultCostCodeId || "";
  };

  // Picking a supplier re-stamps every line with that supplier's defaults.
  //
  // The effects above only ever filled blanks, so switching supplier on a bill
  // that already had accounts left the previous supplier's codes in place. This
  // runs from the picker's onSelect rather than an effect watching supplierId,
  // because the form also assigns supplierId while hydrating an existing bill —
  // and treating that as a supplier change would wipe the bill's saved accounts.
  //
  // The Xero account is fully supplier-driven: no default means the column goes
  // back to none, so an inherited account can never be saved by accident. Cost
  // codes are only overwritten when the new supplier actually has one — blanking
  // per-line job costing is destructive in a way a blank account is not.
  const applySupplierDefaultsToAllLines = (supplier: any) => {
    const defaultAccount = supplier?.xeroDefaultAccountCode || supplier?.xeroDefaultAccount || "";
    const defaultCostCode = supplier?.defaultCostCodeId || "";
    setLineItems(prev => prev.map(item => ({
      ...item,
      account: defaultAccount,
      costCodeId: defaultCostCode || item.costCodeId,
    })));
  };

  const updateSupplierDefaultsMutation = useMutation({
    mutationFn: async (payload: {
      supplierId: string;
      defaultCostCodeId?: string | null;
      xeroDefaultAccountCode?: string | null;
      paymentTerms?: string | null;
      suppressDefaultsPrompt?: boolean;
    }) => {
      const { supplierId, ...patch } = payload;
      return await apiRequest(`/api/contacts/${supplierId}`, "PATCH", patch);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts", { contactTypes: "supplier,trade" }] });
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
    },
    onError: (err: Error) => {
      toast({ title: "Failed to save supplier defaults", description: err.message, variant: "destructive" });
    },
  });

  // Compute the "save as defaults" suggestion: most-used non-empty value
  // across the current line items, ignoring values that already match the
  // supplier's saved default.
  const mostUsed = (vals: string[]): string => {
    const counts: Record<string, number> = {};
    for (const v of vals) {
      if (!v) continue;
      counts[v] = (counts[v] || 0) + 1;
    }
    let best = ""; let bestN = 0;
    for (const [k, n] of Object.entries(counts)) {
      if (n > bestN) { best = k; bestN = n; }
    }
    return best;
  };
  const mostUsedCostCode = mostUsed(lineItems.map(li => li.costCodeId || ""));
  const mostUsedAccount = mostUsed(lineItems.map(li => li.account || ""));
  // Suggest whenever the bill has a value that differs from (or fills in) the stored default.
  const suggestedCostCode = (mostUsedCostCode && mostUsedCostCode !== supplierDefaultCostCode) ? mostUsedCostCode : "";
  const suggestedAccount = (mostUsedAccount && mostUsedAccount !== supplierDefaultAccountCode) ? mostUsedAccount : "";
  const defaultsPromptable = !!currentSupplier && !currentSupplier.suppressDefaultsPrompt;
  const showCostCodeDefaultPrompt = defaultsPromptable && !costCodeDefaultDismissed && !!suggestedCostCode;
  const showAccountDefaultPrompt =
    defaultsPromptable && !accountDefaultDismissed && !!suggestedAccount && xeroAccounts.length > 0;
  // The post-save "update the saved default?" prompt only makes sense once the
  // user has finished with the offers above.
  const defaultsPromptDismissed = costCodeDefaultDismissed && accountDefaultDismissed;

  // One "save this as a supplier default?" row. Rendered once per field so
  // cost code and Xero account can be accepted or declined independently.
  // A plain render function (not a component) so it can't remount mid-edit.
  const renderDefaultsPrompt = (opts: {
    testId: string;
    fieldLabel: string;
    valueLabel: string;
    payload: { defaultCostCodeId?: string; xeroDefaultAccountCode?: string };
    onDone: () => void;
    saveTestId: string;
    deferTestId: string;
  }) => (
    <div
      className="flex flex-wrap items-center gap-2 px-3 py-2 border-b bg-muted/20 text-table"
      data-testid={opts.testId}
    >
      <span className="text-muted-foreground">
        Save {opts.fieldLabel}{" "}
        <span className="font-medium text-foreground">{opts.valueLabel}</span>
        {" "}as the default for {currentSupplier?.name || "this supplier"}?
      </span>
      <div className="flex items-center gap-1 ml-auto">
        <Button
          type="button"
          size="sm"
          variant="default"
          className="h-6 text-table px-2"
          disabled={updateSupplierDefaultsMutation.isPending}
          onClick={() => {
            if (!currentSupplier) return;
            updateSupplierDefaultsMutation.mutate(
              { supplierId: currentSupplier.id, ...opts.payload },
              {
                onSuccess: () => {
                  opts.onDone();
                  toast({
                    title: "Default saved",
                    description: `Future bills for ${currentSupplier.name} will use this ${opts.fieldLabel}.`,
                  });
                },
              },
            );
          }}
          data-testid={opts.saveTestId}
        >
          Save
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 text-table px-2"
          onClick={opts.onDone}
          data-testid={opts.deferTestId}
        >
          Not now
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 text-table px-2 text-muted-foreground"
          disabled={updateSupplierDefaultsMutation.isPending}
          onClick={() => {
            if (!currentSupplier) return;
            // Suppression is per-supplier, so it silences both rows.
            updateSupplierDefaultsMutation.mutate(
              { supplierId: currentSupplier.id, suppressDefaultsPrompt: true },
              {
                onSuccess: () => {
                  setCostCodeDefaultDismissed(true);
                  setAccountDefaultDismissed(true);
                },
              },
            );
          }}
          data-testid="button-suppress-supplier-defaults"
        >
          Don't ask for this supplier
        </Button>
      </div>
    </div>
  );

  const addLineItem = () => {
    setLineItems([
      ...lineItems,
      {
        lineType: "custom",
        description: "",
        quantity: 1,
        unitPrice: 0,
        unit: "",
        tax: "GST on expenses",
        account: getSupplierDefaultAccount(),
        costCodeId: getSupplierDefaultCostCode() || undefined,
        total: 0,
        order: lineItems.length,
        appliesToAllowances: false,
        allowanceItemId: undefined,
      },
    ]);
  };

  const updateLineItem = (index: number, field: keyof LineItem, value: any) => {
    // Functional, because one pick can set two fields (an allowance sets both
    // appliesToAllowances and allowanceItemId). Reading `lineItems` from the
    // closure, the second call threw the first away and the allowance was
    // silently dropped on save.
    setLineItems((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      if (field === "quantity" || field === "unitPrice") {
        const qty = field === "quantity" ? value : updated[index].quantity;
        const price = field === "unitPrice" ? value : updated[index].unitPrice;
        updated[index].total = qty * price;
      }
      return updated;
    });
  };

  // Selection is kept by row position, so removing rows has to move the ticks
  // with them: drop the removed rows' ticks and shift the ones below up.
  // Without this, deleting a line left the ticks where they were and the next
  // lines slid up into them.
  const deleteLineItems = (indices: Iterable<number>) => {
    const removed = new Set(indices);
    if (removed.size === 0) return;
    setLineItems(lineItems.filter((_, i) => !removed.has(i)));
    setSelectedLineIndices((prev) => {
      const next = new Set<number>();
      prev.forEach((i) => {
        if (removed.has(i)) return;
        let shift = 0;
        removed.forEach((r) => { if (r < i) shift++; });
        next.add(i - shift);
      });
      return next;
    });
  };
  const deleteLineItem = (index: number) => deleteLineItems([index]);

  // Totals come from the shared helper, in cents, and are shown as dollars.
  //
  // This screen used to carry its own copy of the arithmetic — a third scheme
  // alongside the server's and Xero's, which never rounded and hardcoded 10%
  // (`item.total / 11`) in one branch while reading the company's rate in the
  // other. Anything that rounds GST differently from Xero shows the user a
  // total their accounting package disagrees with, so there is one
  // implementation now and this calls it.
  const headerTotalsCents = () =>
    computeBillTotalsCents(
      lineItems.map(item => ({ total: Math.round(item.total * 100), tax: item.tax })),
      taxMode === "inclusive" ? "inclusive" : "exclusive",
      Number(companySettings?.taxRate ?? 10),
      0,
    );

  // Stored header vs stored lines (not the form): non-zero when Xero
  // overwrote the header but the lines were kept. See billLinesGapCents.
  const storedLinesGapCents = bill && existingLineItemsData
    ? billLinesGapCents(
        { subtotal: (bill as any).subtotal, taxMode: (bill as any).taxMode },
        existingLineItemsData.map((li: any) => ({ total: li.total, tax: li.tax })),
        Number(companySettings?.taxRate ?? 10),
      )
    : 0;

  const calculateSubtotal = () => headerTotalsCents().subtotal / 100;

  const calculateTax = () => headerTotalsCents().tax / 100;

  // Total before the manual rounding adjustment (dollars).
  const calculateTotalBeforeRounding = () => {
    return calculateSubtotal() + calculateTax();
  };

  const calculateTotal = () => {
    return calculateTotalBeforeRounding() + roundingCents / 100;
  };

  // ── Document-total anchor ──────────────────────────────────────────────────
  // While an anchor is set, re-derive the rounding adjustment whenever the
  // computed base moves (line edits, tax mode) so the total tracks the invoice
  // document. Rounding is capped at ±MAX_ROUNDING_CENTS — a larger gap means
  // the lines genuinely disagree with the invoice, which renders as an amber
  // mismatch warning next to the totals instead of being silently absorbed.
  const documentMismatchCents =
    documentTotalCents != null
      ? documentTotalCents - Math.round(calculateTotalBeforeRounding() * 100)
      : 0;
  useEffect(() => {
    if (documentTotalCents == null) return;
    setRoundingCents(roundingForDocumentGap(documentTotalCents - Math.round(calculateTotalBeforeRounding() * 100)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentTotalCents, lineItems, taxMode]);

  const calculateDue = () => {
    const total = calculateTotal();
    return total - paidDollars;
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat("en-AU", {
      style: "currency",
      currency: "AUD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(amount);
  };

  const getLineExTax = (item: LineItem) => {
    const gstRate = Number(companySettings?.taxRate ?? 10) / 100;
    if (taxMode === "inclusive" && item.tax === "GST on expenses") {
      return item.total / (1 + gstRate);
    }
    return item.total;
  };

  const getLineTax = (item: LineItem) => {
    const gstRate = Number(companySettings?.taxRate ?? 10) / 100;
    if (item.tax !== "GST on expenses") return 0;
    if (taxMode === "inclusive") return item.total * gstRate / (1 + gstRate);
    return item.total * gstRate;
  };

  const getLineIncTax = (item: LineItem) => {
    return getLineExTax(item) + getLineTax(item);
  };

  // Starting widths for the line-item grid. Description has none: it takes
  // whatever is left, so the columns always fill the card exactly. The rest are
  // drag-resizable (see LineItemTable's `resizeNamespace`) and persist per user.
  const defaultColWidths: Record<string, number> = {
    costCode: 190,
    account: 180,
    qty: 64,
    unit: 72,
    unitCost: 104,
    tax: 84,
    amount: 112,
    exTax: 100,
    amtTax: 90,
    incTax: 100,
  };

  const getColWidth = (key: string) => defaultColWidths[key] || 100;

  const createMutation = useMutation({
    mutationFn: async (data: BillFormData) => {
      // Safety net: include any pending attachments (e.g. uploaded via OCR
      // during this session) that haven't yet propagated into attachmentUrls
      // state — guarantees the file persists with the new bill even if a
      // setState batch lagged behind the user clicking Save.
      const mergedPaths: string[] = [...attachmentUrls];
      for (const p of pendingAttachments) {
        if (p?.objectPath && !mergedPaths.includes(p.objectPath)) {
          mergedPaths.push(p.objectPath);
        }
      }
      const billData = {
        ...data,
        billDate: new Date(data.billDate),
        dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
        subtotal: Math.round(calculateSubtotal() * 100),
        tax: Math.round(calculateTax() * 100),
        total: Math.round(calculateTotal() * 100),
        roundingCents: clampRoundingCents(roundingCents),
        documentTotalCents,
        // Convert paidAmount (held in the form as dollars) back to integer cents.
        paidAmount: Math.round((data.paidAmount || 0) * 100),
        taxMode,
        ...(readPoReference ? { ocrData: { purchaseOrderNumber: readPoReference } } : {}),
        // Persist rich attachment objects when we have them (for files uploaded
        // in this session); fall back to bare object-path strings otherwise.
        // Server schema accepts a union of either shape.
        attachmentUrls: mergedPaths.map((url) => {
          const rich = pendingAttachments.find((p) => p.objectPath === url);
          return rich
            ? { ...rich, uploadedAt: new Date().toISOString() }
            : url;
        }),
      };

      const newBill = await apiRequest("/api/bills", "POST", billData) as Bill;

      for (let i = 0; i < lineItems.length; i++) {
        const item = lineItems[i];
        const createdLineItem = await apiRequest(`/api/bills/${newBill.id}/line-items`, "POST", {
          billId: newBill.id,
          lineType: item.lineType,
          description: item.description,
          costCodeId: item.costCodeId,
          quantity: item.quantity,
          unit: item.unit || null,
          unitPrice: Math.round(item.unitPrice * 100),
          tax: item.tax,
          account: item.account,
          total: Math.round(item.total * 100),
          order: i,
        });

        if (item.appliesToAllowances && item.allowanceItemId) {
          await apiRequest("/api/bill-line-item-allowances", "POST", {
            billLineItemId: createdLineItem.id,
            estimateItemId: item.allowanceItemId,
            amount: Math.round(item.total * 100),
          });
        }
      }

      return newBill;
    },
    onSuccess: async (newBill) => {
      // Before anything that can return early — every path below this point
      // leaves a real bill behind, so the next Save must update it.
      if (newBill?.id) createdBillIdRef.current = newBill.id;
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills/next-number"] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", form.getValues("projectId"), "allowances"] });

      // The server owns the bill number, so it can differ from the one the form
      // was showing. Say so rather than letting the bill quietly land under a
      // different reference than the one the user just looked at.
      const shown = form.getValues("billNumber");
      if (newBill?.billNumber && shown && newBill.billNumber !== shown) {
        toast({
          title: `Saved as ${newBill.billNumber}`,
          description: `${shown} was already taken, so this bill was given the next free number.`,
        });
      }

      if (form.getValues("sendToXero") && newBill?.id) {
        setIsSyncingToXero(true);
        try {
          const pushRes = await fetch("/api/xero/push-bill", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ billId: newBill.id }),
          });
          if (!pushRes.ok) {
            const errData = await pushRes.json().catch(() => ({}));
            if (errData.error === "UNMAPPED_CONTACT") {
              setUnmappedSupplierName(errData.supplierName || "Unknown Supplier");
              setUnmappedSupplierId(errData.supplierId || null);
              setPendingXeroBillId(newBill.id);
              setUnmappedContactDialogOpen(true);
              toast({ title: "Bill created", description: "Supplier not linked to Xero — select the matching contact below to complete the sync." });
              return; // stay on page for mapping
            }
            if (errData.error === "CREDIT_NOT_SUPPORTED") {
              // A vendor credit is saved and correct in Morada; it just can't
              // be mirrored to Xero yet (it would post as a positive bill).
              // A limitation, not a failure — no red toast.
              toast({ title: "Credit created", description: errData.message || CREDIT_NOT_SUPPORTED_COPY });
              return;
            }
            if (errData.error === "PUSH_IN_FLIGHT") {
              // Another push for this bill is mid-flight and a follow-up is
              // queued, so the save still reaches Xero. Calling that a failure
              // would invite the retry that caused the duplicate.
              toast({
                title: "Bill created",
                description: errData.message || "Already sending to Xero — your changes will follow automatically.",
              });
              return;
            }
            const err: XeroPushError = Object.assign(
              new Error(errData.message || errData.error || "Xero sync failed"),
              { validationErrors: errData.validationErrors as XeroValidationIssue[] | undefined, code: errData.error as string | undefined },
            );
            throw err;
          }
          const pushData = await pushRes.json().catch(() => ({} as any));
          if (pushData?.warning) {
            toast({ title: "Bill created & synced to Xero", description: pushData.warning });
          } else {
            toast({ title: "Bill created & synced to Xero", description: "New bill created in Xero." });
          }
        } catch (e) {
          // Xero refused the new bill: take it back out, so nothing is saved,
          // and keep the form filled in to fix and save again (Xero gate).
          if ((e as any)?.code === "NO_CONNECTION") {
            setXeroRefusal({
              title: "Saved here — but Xero isn't connected",
              description: "This bill wasn't sent to Xero because the Xero connection is missing or has expired. Reconnect Xero in Settings → Integrations, then open the bill and save it again to send it.",
            });
            return;
          }
          let removed = false;
          try {
            await apiRequest(`/api/bills/${newBill.id}`, "DELETE");
            removed = true;
            createdBillIdRef.current = null;
            queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
          } catch { /* left in place — said so below */ }
          setXeroRefusal({
            title: removed ? "Not saved — Xero didn't accept this bill" : "Created here, but Xero didn't accept it",
            description:
              formatXeroErrorDescription(e) +
              (removed
                ? "\n\nThe bill wasn't saved. Everything you entered is still on screen — fix the problem and save again."
                : "\n\nThe bill couldn't be removed again, so it exists in Morada but not in Xero. Fix the problem and save again."),
          });
          return; // stay on page with the form filled in
        } finally {
          setIsSyncingToXero(false);
        }
      } else {
        toast({ title: "Success", description: "Bill created successfully" });
      }
      setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to create bill",
        variant: "destructive",
      });
    },
  });

  const createSupplierMutation = useMutation({
    mutationFn: async (data: AddSupplierFormData) => {
      return await apiRequest("/api/contacts", "POST", { ...data, contactType: "supplier" });
    },
    onSuccess: (newSupplier: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      form.setValue("supplierId", newSupplier.id);
      setAddSupplierDialogOpen(false);
      supplierForm.reset();
      toast({
        title: "Success",
        description: "Supplier added successfully",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to create supplier",
        variant: "destructive",
      });
    },
  });

  // ── Xero gate (Jed, 11-18: "it saves, then later a toast says it didn't go
  // to Xero, so I don't pick up on it. It shouldn't save in that case.") ──
  // When the bill is set to go to Xero, the page pushes it straight after
  // saving. If Xero refuses, the save is UNDONE (the server copy is put back
  // from a snapshot taken just before saving), the edits stay on screen, and a
  // dialog — not a toast — says why.
  const xeroSnapshotRef = useRef<{ writeId: string; header: any; lines: any[]; links: any[]; keys: string[] } | null>(null);
  const xeroBlockedRef = useRef(false);
  const [xeroRefusal, setXeroRefusal] = useState<{ title: string; description: string } | null>(null);
  const [linkXeroOpen, setLinkXeroOpen] = useState(false);
  const restoreXeroSnapshot = async () => {
    const snap = xeroSnapshotRef.current;
    if (!snap) return false;
    const header: Record<string, unknown> = {};
    for (const k of snap.keys) if (k in snap.header) header[k] = snap.header[k];
    const linkByLine = new Map<string, string>();
    for (const l of snap.links) {
      const lineId = l.billLineItemId ?? l.lineItemId;
      const allowanceId = l.estimateItemId ?? l.allowanceItemId;
      if (lineId && allowanceId) linkByLine.set(lineId, allowanceId);
    }
    try {
      await apiRequest(`/api/bills/${snap.writeId}`, "PATCH", {
        ...header,
        acknowledgeDocumentMismatch: true,
        skipXeroAutoPush: true,
      });
      await apiRequest(`/api/bills/${snap.writeId}/line-items`, "PUT", {
        skipXeroAutoPush: true,
        lineItems: snap.lines.map((li: any, i: number) => ({
          id: li.id,
          billId: snap.writeId,
          lineType: li.lineType,
          description: li.description,
          costCodeId: li.costCodeId,
          quantity: li.quantity,
          unit: li.unit ?? null,
          unitPrice: li.unitPrice,
          tax: li.tax,
          account: li.account,
          total: li.total,
          order: li.order ?? i,
          allowanceItemId: linkByLine.get(li.id) ?? null,
        })),
      });
      return true;
    } catch (e) {
      console.error("[xero gate] could not restore the bill after Xero refused it", e);
      return false;
    } finally {
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id, "line-item-allowances"] });
    }
  };

  const updateMutation = useMutation({
    // __stayOnPage: save without navigating away afterwards — used by
    // save-then-approve so the approve call runs against the just-saved bill.
    mutationFn: async (data: BillFormData & { __stayOnPage?: boolean; __acknowledgeDocumentMismatch?: boolean }) => {
      // paidAmount is payment-managed (set only by recording payments + syncBillPaidStatus)
      // and has no input in this form — it is merely carried in defaultValues as DOLLARS.
      // Spreading it back unconverted sent e.g. $47.50 -> 47.5 into the integer "paid_amount"
      // column and 500'd the update. It is also a stale value (payments/Xero sync may have
      // changed it since load), so we omit it entirely from the update payload instead.
      const { paidAmount: _omitPaidAmount, __stayOnPage: _omitStayFlag, ...rest } = data;
      const billData = {
        ...rest,
        billDate: new Date(data.billDate),
        dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
        subtotal: Math.round(calculateSubtotal() * 100),
        tax: Math.round(calculateTax() * 100),
        total: Math.round(calculateTotal() * 100),
        roundingCents: clampRoundingCents(roundingCents),
        documentTotalCents,
        taxMode,
        // attachmentUrls is intentionally omitted — attachments are managed
        // through the dedicated POST /api/bills/:id/attachments endpoint to
        // preserve richer metadata and avoid overwriting concurrent uploads.
      };

      const writeId = billIdForWrite();
      // Going to Xero from this page: snapshot the server copy first so a
      // refusal can be undone, and tell the server not to start its own
      // background push (this page pushes, and waits for the answer).
      const willPushToXero = !!(data.sendToXero && id);
      xeroBlockedRef.current = false;
      xeroSnapshotRef.current = null;
      if (willPushToXero && writeId) {
        try {
          const [header, lines, links] = await Promise.all([
            apiRequest(`/api/bills/${writeId}`, "GET"),
            apiRequest(`/api/bills/${writeId}/line-items`, "GET"),
            apiRequest(`/api/bills/${writeId}/line-item-allowances`, "GET").catch(() => []),
          ]);
          xeroSnapshotRef.current = {
            writeId, header, lines: Array.isArray(lines) ? lines : [], links: Array.isArray(links) ? links : [],
            keys: Object.keys(billData),
          };
        } catch { /* no snapshot: a refusal is still reported, just not undone */ }
      }
      const updatedBill = await apiRequest(`/api/bills/${writeId}`, "PATCH", {
        ...billData,
        ...(willPushToXero ? { skipXeroAutoPush: true } : {}),
        // Set only after the user confirms the total really does differ from
        // the invoice; the server refuses the save otherwise.
        ...(data.__acknowledgeDocumentMismatch ? { acknowledgeDocumentMismatch: true } : {}),
      }) as Bill;

      // One request for the whole line-item set. This used to be a sequential
      // round-trip per line — a DELETE per removed line, a PATCH or POST per
      // remaining line, and up to one more per allowance link — with the
      // server running a budget recalc and a Xero auto-push on every one of
      // them. Round-trip latency to the database region made that the reason
      // saving a bill took seconds.
      await apiRequest(`/api/bills/${writeId}/line-items`, "PUT", {
        ...(willPushToXero ? { skipXeroAutoPush: true } : {}),
        lineItems: lineItems.map((item, i) => ({
          id: item.id || undefined,
          billId: id,
          lineType: item.lineType,
          description: item.description,
          costCodeId: item.costCodeId,
          quantity: item.quantity,
          unit: item.unit || null,
          unitPrice: Math.round(item.unitPrice * 100),
          tax: item.tax,
          account: item.account,
          total: Math.round(item.total * 100),
          order: i,
          allowanceItemId:
            item.appliesToAllowances && item.allowanceItemId ? item.allowanceItemId : null,
        })),
      });

      return updatedBill;
    },
    onSuccess: async (_updatedBill, variables) => {
      const stayOnPage = !!variables.__stayOnPage;
      setEditUnlocked(false);
      // Content is now persisted — drop the baseline so it re-captures the
      // saved state (prevents a false "unsaved changes" prompt when the flow
      // stays on the page, e.g. the Xero-unmapped or update-defaults prompts).
      baselineRef.current = null;
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id, "line-item-allowances"] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", form.getValues("projectId"), "allowances"] });

      if (form.getValues("sendToXero") && id) {
        setIsSyncingToXero(true);
        try {
          const pushRes = await fetch("/api/xero/push-bill", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ billId: id }),
          });
          if (!pushRes.ok) {
            const errData = await pushRes.json().catch(() => ({}));
            if (errData.error === "UNMAPPED_CONTACT") {
              setUnmappedSupplierName(errData.supplierName || "Unknown Supplier");
              setUnmappedSupplierId(errData.supplierId || null);
              setPendingXeroBillId(id || null);
              setUnmappedContactDialogOpen(true);
              toast({ title: "Bill saved", description: "Supplier not linked to Xero — select the matching contact below to complete the sync." });
              return; // stay on page so user can complete the mapping
            }
            if (errData.error === "PUSH_IN_FLIGHT") {
              // Not a failure: another push for this bill is mid-flight and a
              // follow-up is queued, so the save still reaches Xero. Saying
              // "sync failed" here would be untrue and would invite a retry
              // that is exactly what caused the duplicate in the first place.
              toast({
                title: "Bill saved",
                description: errData.message || "Already sending to Xero — your changes will follow automatically.",
              });
              if (!stayOnPage) setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
              return;
            }
            if (errData.error === "INVOICE_LOCKED") {
              // Paid invoices are locked in Xero — the local edit is saved, it
              // just can't be mirrored back. Inform without a red error.
              toast({
                title: "Bill saved",
                description: errData.message || "This bill is paid in Xero, so its line items can't be changed there.",
              });
              if (!stayOnPage) setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
              return;
            }
            if (errData.error === "CREDIT_NOT_SUPPORTED") {
              // As above: the credit saved fine, only the Xero mirror is
              // unavailable. Same calm treatment as INVOICE_LOCKED.
              toast({ title: "Credit saved", description: errData.message || CREDIT_NOT_SUPPORTED_COPY });
              if (!stayOnPage) setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
              return;
            }
            const err: XeroPushError = Object.assign(
              new Error(errData.message || errData.error || "Xero sync failed"),
              { validationErrors: errData.validationErrors as XeroValidationIssue[] | undefined, code: errData.error as string | undefined },
            );
            throw err;
          }
          const result = await pushRes.json();
          toast({
            title: "Bill saved & synced to Xero",
            description: result.warning
              ? result.warning
              : result.updated ? "Existing Xero bill updated." : "New bill created in Xero.",
          });
        } catch (e) {
          // Xero refused it: undo the save, keep the edits on screen, and say
          // so in a dialog that has to be dismissed. Xero not being connected
          // at all isn't a refusal of THIS bill — keep the save, but say so.
          if ((e as any)?.code === "NO_CONNECTION") {
            setXeroRefusal({
              title: "Saved here — but Xero isn't connected",
              description: "This bill wasn't sent to Xero because the Xero connection is missing or has expired. Reconnect Xero in Settings → Integrations, then save the bill again to send it.",
            });
            return;
          }
          xeroBlockedRef.current = true;
          const undone = await restoreXeroSnapshot();
          setXeroRefusal({
            title: undone ? "Not saved — Xero didn't accept this bill" : "Saved here, but Xero didn't accept it",
            description:
              formatXeroErrorDescription(e) +
              (undone
                ? "\n\nNothing was changed. Your edits are still on screen — fix the problem and save again."
                : "\n\nThe bill couldn't be put back, so Morada and Xero now differ. Fix the problem and save again."),
          });
          return; // stay on the page with the edits
        } finally {
          setIsSyncingToXero(false);
        }
      } else {
        toast({ title: "Success", description: "Bill updated successfully" });
      }
      if (stayOnPage) return; // save-then-approve keeps the user here
      // If supplier defaults are stored but the user coded this bill differently,
      // stay on the page so they can decide whether to update the defaults.
      if (currentSupplier && !currentSupplier.suppressDefaultsPrompt && !defaultsPromptDismissed) {
        const billCostCode = mostUsed(lineItems.map(li => li.costCodeId || ""));
        const billAccount = mostUsed(lineItems.map(li => li.account || ""));
        const hasSomeDefault = !!(supplierDefaultCostCode || supplierDefaultAccountCode);
        const costCodeDiffers = !!billCostCode && billCostCode !== supplierDefaultCostCode;
        const accountDiffers = !!billAccount && billAccount !== supplierDefaultAccountCode;
        if (hasSomeDefault && (costCodeDiffers || accountDiffers)) {
          setShowUpdateDefaultsPrompt(true);
          return; // stay on page — user must dismiss the update prompt before leaving
        }
      }
      setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
    },
    onError: (error: any, variables) => {
      // The server blocks a save that would walk the total away from the
      // invoice the bill came from. That is worth a question, not a refusal:
      // sometimes the invoice really is different and the user knows it.
      if (error?.payload?.error === "DOCUMENT_TOTAL_MISMATCH") {
        setDocumentMismatch({
          billTotalCents: error.payload.billTotalCents ?? 0,
          documentTotalCents: error.payload.documentTotalCents ?? 0,
          pending: variables,
        });
        return;
      }
      toast({
        title: "Error",
        description: error.message || "Failed to update bill",
        variant: "destructive",
      });
    },
  });

  const submitForApprovalMutation = useMutation({
    mutationFn: async () => {
      const currentSupplierId = form.getValues('supplierId');
      
      if (!currentSupplierId) {
        throw new Error("Please select a supplier");
      }
      
      if (lineItems.length === 0) {
        throw new Error("Please add line items");
      }
      
      const missingCostCodes = lineItems.some((item) => !item.costCodeId);
      if (missingCostCodes) {
        throw new Error("Please set cost codes for all line items");
      }
      
      // Send the due date with the status. The check above (and the button's)
      // reads the FORM, but the server checks the SAVED bill — an email or
      // AI-read draft arrives with none, so a date picked or auto-filled here
      // but not yet saved got "Set a due date" while one sat on screen.
      const dueDate = form.getValues("dueDate");
      if (!dueDate) {
        throw new Error("Please set a due date");
      }
      const response = await apiRequest(`/api/bills/${id}`, "PATCH", {
        status: "awaiting_approval",
        dueDate: new Date(dueDate),
      });
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      toast({
        title: "Success",
        description: "Bill submitted for approval",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to submit bill for approval",
        variant: "destructive",
      });
    },
  });

  const syncBillPaymentMutation = useMutation({
    mutationFn: async () => {
      // A person pressing this wants Xero's whole version — lines and GST
      // mode too, even on an approved/paid bill (cost codes are kept). That
      // is how a bill corrected in Xero after a payment gets fixed here.
      return await apiRequest(`/api/xero/sync-bill-payment/${id}`, "POST", { replaceLines: true }) as {
        synced: boolean;
        xeroStatus?: string;
        amountPaidCents?: number;
        lineItemsSynced?: number;
      };
    },
    onSuccess: (data: any) => {
      // Syncing overwrites the bill from Xero — totals, status, dates, line
      // items. The refetched record re-hydrates the form, but the dirty
      // baseline was captured before the sync, so the page then insisted there
      // were unsaved changes and the user had to press Save on data they had
      // just pulled from Xero. Worse, that save pushes the pre-sync form back
      // over the values Xero just gave us. Re-arm it, exactly as approving and
      // saving already do.
      baselineRef.current = null;
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id, "line-items"] });
      // Every field here is optional on the wire. Reading them unguarded is how
      // this toast came to say "Status: undefined."
      const lineCount = data?.lineItemsSynced ?? 0;
      const lineMsg = lineCount > 0 ? ` ${lineCount} line item${lineCount !== 1 ? "s" : ""} updated.` : "";
      const statusMsg = data?.xeroStatus
        ? `Xero says ${XERO_STATUS_LABEL[data.xeroStatus] ?? data.xeroStatus}.`
        : "This bill now matches Xero.";
      toast({ title: "Synced from Xero", description: `${statusMsg}${lineMsg}` });
    },
    onError: (error: Error) => {
      toast({ title: "Sync failed", description: error.message, variant: "destructive" });
    },
  });

  const approveMutation = useMutation({
    mutationFn: async (comments?: string) => {
      const response = await apiRequest(`/api/bills/${id}/approve`, "POST", {
        comments: comments || null,
      });
      return response;
    },
    onSuccess: () => {
      // Approving rewrites the bill server-side (status, approver, timestamps).
      // The refetched record re-hydrates the form, but baselineRef only reset
      // on an id change — so the post-approval snapshot was compared against a
      // pre-approval baseline and the page decided you had unsaved changes.
      // That is what lit up Save and put an "unsaved changes" warning between
      // the reviewer and the bills list on a bill they had just approved.
      baselineRef.current = null;
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id, "approvals"] });
      toast({
        title: "Bill approved",
        description: "Approved and saved.",
      });
    },
    onError: (error: any) => {
      // The server pushes an approved bill to Xero there and then, and undoes
      // the approval if Xero refuses it.
      if (error?.payload?.error === "XERO_PUSH_FAILED") {
        const p = error.payload;
        if (p.code === "UNMAPPED_CONTACT") {
          setUnmappedSupplierName(p.supplierName || "Unknown Supplier");
          setUnmappedSupplierId(p.supplierId || null);
          setPendingXeroBillId(id || null);
          setUnmappedContactDialogOpen(true);
        }
        setXeroRefusal({
          title: "Not approved — Xero didn't accept this bill",
          description:
            formatXeroErrorDescription(Object.assign(new Error(p.message || "Xero sync failed"), { validationErrors: p.validationErrors })) +
            "\n\nThe bill is still waiting for approval. Fix the problem and approve again.",
        });
        return;
      }
      toast({
        title: "Error",
        description: error.message || "Failed to approve bill",
        variant: "destructive",
      });
    },
  });

  // Approval queue for the "Approve & next" flow — the awaiting_approval bills
  // a PM works through in one sitting. Only fetched when it's relevant.
  const { data: approvalQueue = [] } = useQuery<Bill[]>({
    queryKey: ["/api/bills", "approval-queue"],
    queryFn: async () => {
      const res = await fetch("/api/bills?status=awaiting_approval", { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: isEditMode && bill?.status === "awaiting_approval" && canApprove,
  });
  // Walk the queue in order from where you are. Jumping to remainingInQueue[0]
  // always sent you back to the TOP of the awaiting-approval list, so any bill
  // you deliberately skipped was handed straight back to you on the next
  // "Approve & next" — every time. Once you reach the end of the queue there is
  // no next bill, so return to the list rather than wrapping around onto the
  // ones you passed over.
  const remainingInQueue = approvalQueue.filter((b) => b.id !== id);
  const nextInQueue = (() => {
    const idx = approvalQueue.findIndex((b) => b.id === id);
    if (idx === -1) return remainingInQueue[0];
    return approvalQueue.slice(idx + 1).find((b) => b.id !== id);
  })();
  const goToNextInQueue = () => {
    if (!nextInQueue) setLocation("/bills?status=awaiting_approval");
    else setLocation(`/bills/${nextInQueue.id}`);
  };

  // Approve commits whatever is on screen: unsaved edits are saved FIRST, then
  // the approval runs against the persisted bill. Previously Approve posted
  // straight to the server and silently approved the stale saved copy while
  // the reviewer was looking at their edited (unsaved) version.
  const approveWithSave = async (goNext: boolean) => {
    if (hasUnsavedChanges) {
      const valid = await form.trigger();
      if (!valid) {
        toast({
          title: "Can't approve yet",
          description: "Fix the highlighted form errors, then approve.",
          variant: "destructive",
        });
        return;
      }
      try {
        await updateMutation.mutateAsync({ ...form.getValues(), __stayOnPage: true });
      } catch {
        return; // save failed — updateMutation.onError already showed the toast
      }
      if (xeroBlockedRef.current) return; // Xero refused the save; it was undone
    }
    // Approving is the end of the job on this bill either way: "Approve"
    // returns to the awaiting-approval list, "Approve & next" opens the next
    // bill in it. Staying put left the reviewer on a bill they were finished
    // with, with a live Save button and nothing left to do.
    approveMutation.mutate(undefined, {
      onSuccess: () => (goNext ? goToNextInQueue() : setLocation("/bills?status=awaiting_approval")),
    });
  };
  const approveBusy = approveMutation.isPending || updateMutation.isPending;

  const rejectMutation = useMutation({
    mutationFn: async (comments: string) => {
      const response = await apiRequest(`/api/bills/${id}/reject`, "POST", {
        comments,
      });
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id, "approvals"] });
      baselineRef.current = null;
      setRejectDialogOpen(false);
      setRejectComments("");
      toast({
        title: "Success",
        description: "Bill rejected",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to reject bill",
        variant: "destructive",
      });
    },
  });

  const convertToCreditMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/bills/${id}/convert-to-credit`, "POST");
    },
    onSuccess: () => {
      setConvertDialogOpen(false);
      // The form still holds billType "bill". PATCH now refuses a type change,
      // so leaving it stale would make the next Save fail rather than quietly
      // reverting the conversion — either way the form has to follow the
      // server. Re-arm the baseline so this doesn't read as an unsaved edit.
      form.setValue("billType", "credit");
      baselineRef.current = null;
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id, "approvals"] });
      toast({
        title: "Converted to a credit note",
        description: "The amount now reduces what's owed. If it's set to go to Xero, Morada sends it as a credit note — don't also enter it in Xero by hand.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Couldn't convert this bill",
        // The server's refusals are the useful part — already paid, already in
        // Xero — so show them rather than a generic line.
        description: error?.message?.replace(/^\d+:\s*/, "") || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/bills/${id}`, "DELETE");
    },
    onSuccess: () => {
      // Drop the dirty baseline before navigating: the bill is gone, so the
      // unsaved-changes guard has nothing left to protect and would otherwise
      // be able to prompt on the way out.
      baselineRef.current = null;
      setDeleteDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      toast({
        title: "Bill deleted",
        description: `${bill?.billNumber || "The bill"} has been deleted.`,
      });
      setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
    },
    onError: (error: any) => {
      toast({
        title: "Couldn't delete this bill",
        description: error?.message?.replace(/^\d+:\s*/, "") || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/bills/${id}/duplicate`, "POST");
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      toast({
        title: "Success",
        description: "Bill duplicated successfully",
      });
      setLocation(`/bills/${data.id}`);
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to duplicate bill",
        variant: "destructive",
      });
    },
  });

  // Persist the attachment returned by the file-first OCR endpoint.
  // The server uploads the file BEFORE running AI, so we always have an
  // attachment record even if AI extraction fails. For unsaved bills we tuck
  // it into pendingAttachments + attachmentUrls (the create payload picks it
  // up); for existing bills we POST it through the dedicated endpoint.
  const persistOcrAttachment = async (
    attachment: { objectPath: string; filename?: string; mimeType?: string; size?: number; uploadGrant?: string },
    file: File | null,
  ): Promise<{ ok: boolean }> => {
    const filename = attachment.filename || file?.name || "invoice";
    const mimeType = attachment.mimeType || file?.type;
    const size = attachment.size ?? file?.size;
    if (isEditMode && id) {
      try {
        await apiRequest(`/api/bills/${id}/attachments`, "POST", {
          objectPath: attachment.objectPath,
          filename,
          mimeType,
          size,
          source: "ai_reader",
        });
        queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
        return { ok: true };
      } catch (patchErr) {
        console.error("Failed to persist attachment to bill:", patchErr);
        return { ok: false };
      }
    }
    setAttachmentUrls((prev) => (prev.includes(attachment.objectPath) ? prev : [...prev, attachment.objectPath]));
    if (filename) setAttachmentMeta(prev => ({ ...prev, [attachment.objectPath]: { filename, mimeType, uploadGrant: attachment.uploadGrant } }));
    setPendingAttachments((prev) =>
      prev.some((p) => p.objectPath === attachment.objectPath)
        ? prev
        : [...prev, { objectPath: attachment.objectPath, filename, mimeType, size, source: "ai_reader" }],
    );
    return { ok: true };
  };

  const ocrMutation = useMutation({
    mutationFn: async (file: File) => {
      const reader = new FileReader();
      const base64Data = await new Promise<string>((resolve, reject) => {
        reader.onloadend = () => {
          if (reader.result) {
            resolve(reader.result as string);
          } else {
            reject(new Error("Failed to read file"));
          }
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const response = await apiRequest("/api/ocr/process-invoice", "POST", {
        fileData: base64Data,
        fileName: file.name,
      });
      return response;
    },
    onSuccess: async (data: any) => {
      setOcrResults(data);
      setOcrPreviewOpen(true);
      let attachedOk = false;
      if (data?.attachment?.objectPath) {
        const result = await persistOcrAttachment(data.attachment, uploadedFile);
        attachedOk = result.ok;
      }
      toast({
        title: "Invoice processed",
        description: attachedOk
          ? "Extracted invoice data — review and confirm before approval."
          : "Extracted invoice data, but the file couldn't be attached. Try uploading manually from the Attachments tab.",
        variant: attachedOk ? undefined : "destructive",
      });
    },
    onError: async (error: any) => {
      // The file-first endpoint may still return the saved attachment even
      // when AI extraction fails (HTTP 502). Salvage it so the source isn't
      // lost.
      const attachment = error?.payload?.attachment || error?.attachment;
      if (attachment?.objectPath) {
        await persistOcrAttachment(attachment, uploadedFile);
        toast({
          title: "AI extraction failed",
          description:
            "We saved the file as an attachment, but couldn't extract the invoice details. Fill the bill in manually.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "Error",
        description: error?.message || "Failed to process invoice with OCR",
        variant: "destructive",
      });
    },
  });

  // OCR from an attachment already stored in object storage (e.g. email-imported draft)
  const ocrFromAttachmentMutation = useMutation({
    mutationFn: async (objectPath: string) => {
      if (id) {
        // Clicking the button is an explicit request to read the document, so
        // always force it. Without this the server short-circuits on
        // ocrProcessed and returns { skipped: true }, which looks to the user
        // like a read that did nothing.
        return await apiRequest(`/api/bills/${id}/ocr-from-attachment`, "POST", {
          objectPath,
          forceReprocess: true,
        });
      }
      const meta = attachmentMeta[objectPath];
      return await apiRequest(`/api/bills/ocr-from-path`, "POST", {
        objectPath,
        mimeType: meta?.mimeType,
        filename: meta?.filename,
        // Proves this company uploaded this path; the server no longer trusts
        // the company segment of objectPath, which any caller can forge.
        uploadGrant: meta?.uploadGrant,
      });
    },
    onSuccess: (data: any) => {
      if (data?.skipped) {
        toast({
          title: "Nothing to apply",
          description: "This bill has already been read and the server skipped the re-run.",
        });
        return;
      }
      setReadPoReference(typeof data.purchaseOrderNumber === "string" && data.purchaseOrderNumber ? data.purchaseOrderNumber : null);
      if (data.billReference || data.invoiceNumber) {
        form.setValue("billReference", data.billReference || data.invoiceNumber);
      }
      if (data.billDate || data.invoiceDate) {
        const dateStr = data.billDate || data.invoiceDate;
        form.setValue("billDate", format(new Date(dateStr), "yyyy-MM-dd"));
      }
      if (data.dueDate) {
        form.setValue("dueDate", format(new Date(data.dueDate), "yyyy-MM-dd"));
      }
      // Project: the invoice's site address against the projects' addresses,
      // only when the bill has none yet and exactly one project fits.
      let matchedProjectId: string | null = null;
      if (!form.getValues("projectId")) {
        matchedProjectId = matchProjectBySiteAddress(data.siteAddress, projects as any[]);
        if (matchedProjectId) form.setValue("projectId", matchedProjectId, { shouldDirty: true });
      }
      let matchedSupplierId: string | null = null;
      // ABN, then email, then name — the same order the bulk read uses. Name
      // alone missed every invoice printed under a trading name (Jed, 11-18:
      // "the AI read doesn't pick the supplier").
      const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
      const extractedAbn = digits(data.supplierAbn || data.abn);
      const extractedEmail = String(data.supplierEmail || "").trim().toLowerCase();
      const byAbn = extractedAbn.length === 11
        ? (suppliers as any[]).filter((s) => digits(s.abn) === extractedAbn) : [];
      const byEmail = !byAbn.length && extractedEmail
        ? (suppliers as any[]).filter((s) => String(s.email || "").trim().toLowerCase() === extractedEmail) : [];
      const exact = byAbn.length === 1 ? byAbn[0] : byEmail.length === 1 ? byEmail[0] : null;
      if (exact) {
        matchedSupplierId = exact.id;
        form.setValue("supplierId", exact.id, { shouldDirty: true });
      } else if (data.supplierName) {
        const candidates = (suppliers as any[]).map((s) => ({
          id: s.id,
          names: [s.company, s.name, `${s.firstName || ""} ${s.lastName || ""}`.trim()],
          raw: s,
        }));
        const result = matchSupplier(data.supplierName, candidates);
        if (result.match) {
          matchedSupplierId = result.match.candidate.id;
          form.setValue("supplierId", result.match.candidate.id);
        } else {
          const top: SupplierMatch<typeof candidates[number]> | undefined = result.nearMatches[0];
          setOcrSupplierData({
            name: data.supplierName,
            email: data.supplierEmail,
            phone: data.supplierPhone,
          });
          if (top) {
            setOcrSupplierSuggestion({
              id: top.candidate.id,
              name: (top.candidate as any).raw?.name || data.supplierName,
              confidence: top.confidence,
            });
            setUnmatchedSupplierSelection(top.candidate.id);
          } else {
            setOcrSupplierSuggestion(null);
            setUnmatchedSupplierSelection("");
          }
          setUnmatchedSupplierDialogOpen(true);
        }
      }
      // No due date on the invoice: use the supplier's payment terms (else the
      // company default), the same way a new bill does. Without one the save
      // that follows the read was refused (DUE_DATE_REQUIRED) — silently.
      let dueFromTerms: Date | null = null;
      if (!data.dueDate && !form.getValues("dueDate")) {
        const sid = matchedSupplierId || form.getValues("supplierId");
        const sup = (suppliers as any[]).find((s) => s.id === sid);
        const terms = sup?.paymentTerms || (companySettings as any)?.defaultPaymentTerms;
        const bd = new Date(form.getValues("billDate") || data.billDate || data.invoiceDate || Date.now());
        if (terms && !isNaN(bd.getTime())) {
          dueFromTerms = computeDueDate(bd, terms);
          if (dueFromTerms) form.setValue("dueDate", format(dueFromTerms, "yyyy-MM-dd"), { shouldDirty: true });
        }
      }
      // Detect the invoice's tax mode from the AI's own numbers instead of
      // forcing "inclusive": if the extracted line totals sum to the document's
      // ex-GST subtotal they are ex-GST lines (exclusive mode); if they sum to
      // the inc-GST total they are inc-GST (inclusive). Forcing inclusive on an
      // ex-GST invoice made every computed total ~10% off the document — the
      // main source of "the Total ends up being wrong".
      // Same detector the bulk read uses, so the two extraction paths can't
      // disagree about how to read the same document.
      let detectedTaxMode: "inclusive" | "exclusive" = "inclusive";
      if (data.lineItems && data.lineItems.length > 0) {
        detectedTaxMode = detectBillTaxMode({
          lineTotalsCents: data.lineItems.map((it: any) => it.totalAmount || 0),
          documentSubtotalCents: data.subtotalAmount ?? null,
          documentTotalCents: data.totalAmount ?? null,
        });
        // The supplier's default, not whichever cost code happens to sort first —
        // an arbitrary code silently mis-files every AI-read line in job costing.
        const firstCostCode = getSupplierDefaultCostCode() || undefined;
        const defaultAccount = getSupplierDefaultAccount();
        setTaxMode(detectedTaxMode);
        const newLineItems = data.lineItems.map((item: any, index: number) => ({
          lineType: "custom" as const,
          description: item.description || "",
          costCodeId: firstCostCode,
          quantity: item.quantity || 1,
          unitPrice: reconcileLineUnitPrice(item.unitPrice, item.totalAmount || 0, item.quantity || 1) / 100,
          unit: "",
          // GST-free only when the document's tax is genuinely zero — the bulk
          // read's rule. Every line used to be marked GST regardless.
          tax: (typeof data.totalTax === "number" && data.totalTax === 0 ? "No GST" : "GST on expenses") as "GST on expenses" | "No GST",
          account: defaultAccount,
          total: item.totalAmount ? item.totalAmount / 100 : 0,
          order: index,
          appliesToAllowances: false,
          allowanceItemId: undefined,
        }));
        setLineItems(newLineItems);
        setSelectedLineIndices(new Set());
      }
      // Anchor the document's printed total — rounding is derived from it and
      // keeps the bill total pinned to the invoice through later edits.
      if (typeof data.totalAmount === "number" && data.totalAmount > 0) {
        setDocumentTotalCents(data.totalAmount);
      }
      form.setValue("status", "awaiting_approval");
      if (isEditMode && id && bill?.status === "draft") {
        // Persist everything the AI extracted, not just the status. The status
        // PATCH triggers a refetch, and only server-persisted fields survive
        // one — the old {status}-only PATCH is why "AI fills in the bill info
        // at the top, then it disappears".
        const persist: Record<string, unknown> = {
          status: "awaiting_approval",
          taxMode: detectedTaxMode,
        };
        const extractedRef = data.billReference || data.invoiceNumber;
        if (extractedRef) persist.billReference = extractedRef;
        const extractedBillDate = data.billDate || data.invoiceDate;
        if (extractedBillDate) persist.billDate = new Date(extractedBillDate);
        if (data.dueDate) persist.dueDate = new Date(data.dueDate);
        else if (dueFromTerms) persist.dueDate = dueFromTerms;
        if (matchedSupplierId) persist.supplierId = matchedSupplierId;
        if (matchedProjectId) persist.projectId = matchedProjectId;
        // Not reviewed yet — don't let this save send it to Xero. Review and
        // Save (or Approve) sends it.
        persist.skipXeroAutoPush = true;
        if (typeof data.totalAmount === "number" && data.totalAmount > 0) {
          persist.documentTotalCents = data.totalAmount;
        }
        // (The read itself is kept on the bill by ocr-from-attachment, so the
        // PO matcher already has the invoice's PO reference.)
        apiRequest(`/api/bills/${id}`, "PATCH", persist)
          .then(() => {
            queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
            queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
          })
          .catch((err: any) => {
            console.error("Failed to persist AI-extracted bill fields:", err);
            toast({
              title: "Read, but not saved yet",
              description: (err?.payload?.error || err?.message || "The read couldn't be saved") + " — check the fields and press Save.",
              variant: "destructive",
            });
          });
      }
      // Same bar the bulk read uses: a total plus either an invoice number or
      // line items. Below that the AI has effectively read nothing, and
      // claiming the fields were populated sends the user hunting for changes
      // that were never applied.
      const usableRead =
        (data.totalAmount ?? 0) > 0 &&
        (!!(data.billReference || data.invoiceNumber) || (data.lineItems?.length ?? 0) > 0);
      if (!usableRead) {
        toast({
          title: "Couldn't read this document",
          description:
            "The AI couldn't pull enough off this file — check it's a clear invoice, or fill the bill in manually.",
        });
        return;
      }
      toast({
        title: "Bill updated",
        description: "AI has populated the bill fields. Review and save when ready.",
      });
    },
    onError: (error: any) => {
      // Server errors here are ours, not the user's — show them something
      // actionable and keep the detail in the console for debugging.
      console.error("[Read & Apply] failed:", error);
      toast({
        title: "Couldn't read this document",
        description: "The AI read didn't come back. Try again in a moment, or fill the bill in manually.",
        variant: "destructive",
      });
    },
  });

  // Auto-OCR on bill open has been intentionally removed.
  // AI extraction is now user-controlled: either via the "Read & Apply" button
  // on this page, or via the "Run AI Read" bulk action on the bills list.
  // This prevents unintended re-processing and gives the user full control.

  const performSubmit = (data: BillFormData) => {
    // createdBillIdRef covers the create flows that stay on the page after the
    // bill exists: saving again must update it, never create a second one.
    if (isEditMode || createdBillIdRef.current) {
      updateMutation.mutate(data);
    } else {
      createMutation.mutate(data);
    }
  };

  const onSubmit = async (data: BillFormData) => {
    if (data.billReference) {
      try {
        // Send the supplier too: same supplier AND same invoice number is a
        // near-certain duplicate, where the number alone is a weak signal.
        const params = new URLSearchParams({ reference: data.billReference });
        if (isEditMode && id) params.set("excludeBillId", id);
        if (data.supplierId) params.set("supplierId", String(data.supplierId));
        const checkRes = await fetch(`/api/bills/check-reference?${params}`, { credentials: "include" });
        const checkData = await checkRes.json();
        if (checkData.exists) {
          pendingSubmitDataRef.current = data;
          setDuplicateWarning({
            existingBillNumber: checkData.existingBillNumber || "",
            reference: data.billReference,
            supplierName: checkData.match?.supplierName ?? null,
            status: checkData.match?.status ?? null,
            matchedOn: checkData.match?.matchedOn,
          });
          return;
        }
      } catch (e) {
      }
    }
    performSubmit(data);
  };

  const handleAttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const uploadResult = await uploadFile(file);
        if (uploadResult?.objectPath) {
          recordPendingAttachment(uploadResult.objectPath, file, "manual");
          setAttachmentMeta(prev => ({ ...prev, [uploadResult.objectPath]: { filename: file.name, mimeType: file.type, uploadGrant: uploadResult.uploadGrant } }));
        }
        if (uploadResult?.objectPath && isEditMode && id) {
          // Persist immediately on existing bills via the dedicated endpoint
          // so the manual upload survives a page refresh and avoids racing
          // any concurrent bill edits.
          try {
            await apiRequest(`/api/bills/${id}/attachments`, "POST", {
              objectPath: uploadResult.objectPath,
              filename: file.name,
              mimeType: file.type,
              size: file.size,
              source: "manual",
            });
            queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
          } catch (postErr: unknown) {
            const msg = postErr instanceof Error ? postErr.message : "Please try again from the Attachments tab.";
            toast({ variant: "destructive", title: "Attachment not saved", description: msg });
          }
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Upload failed";
        toast({ variant: "destructive", title: "Upload failed", description: msg });
      }
    }
    e.target.value = '';
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const validTypes = [
        "application/pdf",
        "image/jpeg",
        "image/jpg",
        "image/png",
      ];
      if (!validTypes.includes(file.type)) {
        toast({
          title: "Invalid file type",
          description: "Please upload a PDF or image file (JPG, JPEG, PNG)",
          variant: "destructive",
        });
        return;
      }
      setUploadedFile(file);
      setOcrResults(null);
      setOcrPreviewOpen(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      const validTypes = [
        "application/pdf",
        "image/jpeg",
        "image/jpg",
        "image/png",
      ];
      if (!validTypes.includes(file.type)) {
        toast({
          title: "Invalid file type",
          description: "Please upload a PDF or image file (JPG, JPEG, PNG)",
          variant: "destructive",
        });
        return;
      }
      setUploadedFile(file);
      setOcrResults(null);
      setOcrPreviewOpen(false);
    }
  };

  const handleProcessOCR = () => {
    if (uploadedFile) {
      ocrMutation.mutate(uploadedFile);
    }
  };

  const handleApplyOCR = () => {
    if (!ocrResults) return;

    if (ocrResults.billReference || ocrResults.invoiceNumber) {
      form.setValue("billReference", ocrResults.billReference || ocrResults.invoiceNumber);
    }

    if (ocrResults.billDate || ocrResults.invoiceDate) {
      const dateStr = ocrResults.billDate || ocrResults.invoiceDate;
      form.setValue("billDate", format(new Date(dateStr), "yyyy-MM-dd"));
    }

    if (ocrResults.dueDate) {
      form.setValue("dueDate", format(new Date(ocrResults.dueDate), "yyyy-MM-dd"));
    }

    if (ocrResults.supplierName) {
      const candidates = (suppliers as any[]).map((s) => ({
        id: s.id,
        names: [s.company, s.name, `${s.firstName || ""} ${s.lastName || ""}`.trim()],
        raw: s,
      }));
      const result = matchSupplier(ocrResults.supplierName, candidates);
      if (result.match) {
        form.setValue("supplierId", result.match.candidate.id);
      } else {
        // No confident match — open the unmatched-supplier dialog so the user
        // can pick an existing one or create a new one seeded with OCR data.
        const top: SupplierMatch<typeof candidates[number]> | undefined = result.nearMatches[0];
        setOcrSupplierData({
          name: ocrResults.supplierName,
          email: ocrResults.supplierEmail,
          phone: ocrResults.supplierPhone,
        });
        if (top) {
          setOcrSupplierSuggestion({
            id: top.candidate.id,
            name: (top.candidate as any).raw?.name || ocrResults.supplierName,
            confidence: top.confidence,
          });
          setUnmatchedSupplierSelection(top.candidate.id);
        } else {
          setOcrSupplierSuggestion(null);
          setUnmatchedSupplierSelection("");
        }
        setUnmatchedSupplierDialogOpen(true);
      }
    }

    if (ocrResults.lineItems && ocrResults.lineItems.length > 0) {
      // See above: supplier default rather than an arbitrary first cost code.
      const firstCostCode = getSupplierDefaultCostCode() || undefined;
      const defaultAccount = getSupplierDefaultAccount();
      // Read the document rather than assuming. Inc-GST line totals are the
      // common case here, which is why this used to hardcode inclusive — but
      // an ex-GST invoice then had 10% added on top of already-ex figures.
      // detectBillTaxMode falls back to inclusive when the document gives it
      // nothing to compare, so the common case is unchanged.
      setTaxMode(
        detectBillTaxMode({
          lineTotalsCents: (ocrResults.lineItems ?? []).map((it: any) => it.totalAmount || 0),
          documentSubtotalCents: ocrResults.subtotalAmount ?? null,
          documentTotalCents: ocrResults.totalAmount ?? null,
        }),
      );
      const newLineItems = ocrResults.lineItems.map((item: any, index: number) => ({
        lineType: "custom" as const,
        description: item.description || "",
        costCodeId: firstCostCode,
        quantity: item.quantity || 1,
        unitPrice: reconcileLineUnitPrice(item.unitPrice, item.totalAmount || 0, item.quantity || 1) / 100,
        unit: "",
        tax: "GST on expenses" as const,
        account: defaultAccount,
        total: item.totalAmount ? item.totalAmount / 100 : 0,
        order: index,
        appliesToAllowances: false,
        allowanceItemId: undefined,
      }));
      setLineItems(newLineItems);
      setSelectedLineIndices(new Set());
    }

    // After AI extraction the bill goes straight to the approver's queue
    // (awaiting_approval) — for both unsaved bills (form value picked up by the
    // create payload) and existing bills (PATCH so a refresh keeps it).
    form.setValue("status", "needs_review");
    if (isEditMode && id && bill?.status === "draft") {
      apiRequest(`/api/bills/${id}`, "PATCH", { status: "needs_review" })
        .then(() => {
          queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
          queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
        })
        .catch((err) => console.error("Failed to set bill status to needs_review:", err));
    }

    toast({
      title: "Success",
      description: "OCR data applied — review and confirm before approval.",
    });
  };

  const confirmExtractionMutation = useMutation({
    mutationFn: async () => {
      const dueDate = form.getValues("dueDate");
      if (!dueDate) throw new Error("Please set a due date");
      return await apiRequest(`/api/bills/${id}/confirm-extraction`, "POST", { dueDate: new Date(dueDate) });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
      toast({
        title: "Sent for approval",
        description: "Bill has been confirmed and is now awaiting approval.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to confirm extraction",
        variant: "destructive",
      });
    },
  });

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  };

  const getCostCodeName = (costCodeId?: string) => {
    if (!costCodeId) return "";
    const code = costCodes.find((c) => c.id === costCodeId);
    return code ? `${code.code} - ${code.title}` : "";
  };

  const getSubmitForApprovalValidation = () => {
    const currentSupplierId = form.watch('supplierId');
    const errors: string[] = [];
    
    if (!currentSupplierId) {
      errors.push("Please select a supplier");
    }
    
    if (lineItems.length === 0) {
      errors.push("Please add line items");
    }

    if (!form.watch('dueDate')) {
      errors.push("Please set a due date");
    }
    
    const missingCostCodes = lineItems.some((item) => !item.costCodeId);
    if (missingCostCodes) {
      errors.push("Please set cost codes for all line items");
    }
    
    return {
      isValid: errors.length === 0,
      errors,
    };
  };

  // ── Site PO linking ────────────────────────────────────────────────────────
  const billAny = bill as any;
  const matchedSitePOId: string | null = billAny?.matchedSitePOId ?? null;

  const { data: matchedSitePO } = useQuery<PurchaseOrder | null>({
    queryKey: ["/api/purchase-orders", matchedSitePOId],
    queryFn: async () => {
      if (!matchedSitePOId) return null;
      const r = await fetch(`/api/purchase-orders/${matchedSitePOId}`, { credentials: "include" });
      return r.ok ? (r.json() as Promise<PurchaseOrder>) : null;
    },
    enabled: !!(matchedSitePOId && isEditMode),
  });
  const { data: matchedPODelivery } = usePODeliverySummary(matchedSitePOId);
  const deliveryNeedsWarning = matchedPODelivery?.deliveryStatus === "partial" || matchedPODelivery?.deliveryStatus === "issues";

  const linkSitePOMutation = useMutation({
    mutationFn: async ({ purchaseOrderId, close }: { purchaseOrderId: string; close?: boolean }) => {
      await apiRequest(`/api/bills/${id}/link-po`, "POST", { purchaseOrderId });
      if (close) await apiRequest(`/api/purchase-orders/${purchaseOrderId}/close`, "POST");
      return { purchaseOrderId, close };
    },
    onSuccess: async ({ purchaseOrderId, close }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/bills"] }),
        invalidateAfterPOClose(currentProjectId || undefined, purchaseOrderId),
      ]);
      if (close) toast({ title: "PO linked and closed", description: "It commits nothing more on the Forecast." });
    },
    onError: () => {
      toast({ title: "Failed to link PO", variant: "destructive" });
    },
  });

  // Close / reopen the already-linked PO from the bill.
  const closeMatchedPOMutation = useMutation({
    mutationFn: async ({ poId, close }: { poId: string; close: boolean }) =>
      apiRequest(`/api/purchase-orders/${poId}/${close ? "close" : "reopen"}`, "POST"),
    onSuccess: async (_r, { poId, close }) => {
      await invalidateAfterPOClose(currentProjectId || undefined, poId);
      toast({ title: close ? "PO closed" : "PO reopened" });
    },
    onError: (e: any) => toast({ title: "Couldn't update the PO", description: e?.message, variant: "destructive" }),
  });

  const unlinkSitePOMutation = useMutation({
    mutationFn: async () => {
      await apiRequest(`/api/bills/${id}/unlink-po`, "POST");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/purchase-orders"] });
    },
    onError: () => {
      toast({ title: "Failed to unlink PO", variant: "destructive" });
    },
  });

  // Pickable POs: all non-draft, non-cancelled POs for this company (not filtered by supplier).
  const billSupplierId = form.watch('supplierId') as string | undefined;
  const { data: pickablePOs = [] } = useQuery<PurchaseOrder[]>({
    queryKey: ["/api/purchase-orders", { all: true }],
    queryFn: async () => {
      const r = await fetch(`/api/purchase-orders`, { credentials: "include" });
      if (!r.ok) return [];
      const all = (await r.json()) as PurchaseOrder[];
      return all.filter((po: any) => {
        if (po.status === "draft" || po.status === "cancelled" || po.status === "paid") return false;
        return true;
      });
    },
    enabled: isEditMode,
  });

  if (billLoading) {
    return <div className="p-6">Loading...</div>;
  }

  const total = calculateTotal();
  const paid = paidDollars;
  const due = calculateDue();

  // The read-only document (view mode) — every id resolved to a label here so
  // the view stays pure presentation.
  const documentFields: BillDocumentField[] = (() => {
    if (!isViewOnly) return [];
    const v = form.getValues();
    const supplier = suppliers.find((c: any) => c.id === v.supplierId);
    const project = v.projectId && businessProject?.id === v.projectId
      ? { name: "Business (no project)" }
      : projects.find((p) => p.id === v.projectId);
    const fmt = (d?: string) => (d ? formatDate(d) : "");
    return [
      { label: v.billType === "credit" ? "Credit note no." : "Bill no.", value: v.billNumber, testId: "text-bill-number" },
      { label: "From", value: supplier?.name ?? "", testId: "text-bill-supplier" },
      { label: "Project", value: (project as any)?.name ?? "", testId: "text-bill-project" },
      { label: "Reference", value: v.billReference, testId: "text-bill-reference" },
      { label: "Date", value: fmt(v.billDate), testId: "text-bill-date" },
      { label: "Due date", value: fmt(v.dueDate), testId: "text-bill-due-date" },
      {
        label: "Purchase order",
        value: matchedSitePOId && matchedSitePO ? (
          <button
            type="button"
            onClick={() => setLocation(`/purchase-orders/${matchedSitePO.id}`)}
            className="font-mono font-medium hover:underline"
            data-testid="link-matched-po"
          >
            {matchedSitePO.poNumber}
          </button>
        ) : "",
      },
      ...(matchedSitePOId && deliveryNeedsWarning
        ? [{ label: "Delivery", value: <BillDeliveryWarning poId={matchedSitePOId} />, testId: "text-bill-delivery" }]
        : []),
      {
        label: "Xero",
        value: (bill as any)?.xeroInvoiceId ? "Sent to Xero" : v.sendToXero ? "Not sent yet" : "Not synced",
        testId: "text-bill-xero",
      },
    ];
  })();
  const documentLines: BillDocumentLine[] = !isViewOnly ? [] : lineItems.map((item, i) => {
    const acc = xeroAccounts.find((a) => a.code === item.account);
    const allowance = item.appliesToAllowances
      ? allowances.find((a: any) => a.id === item.allowanceItemId)
      : undefined;
    return {
      key: item.id ?? String(i),
      description: item.description,
      costCode: getCostCodeName(item.costCodeId),
      quantity: item.quantity,
      unit: item.unit,
      unitPriceCents: Math.round(item.unitPrice * 100),
      tax: item.tax,
      account: acc ? `${acc.code} - ${acc.name}` : item.account,
      allowance: allowance ? (allowance.name || allowance.description) : undefined,
      amountCents: Math.round(item.total * 100),
    };
  });

  const isReadable = (url: string, exts: string[]) => {
    const meta = attachmentMeta[url];
    const path = url.split("?")[0].split("#")[0];
    const ext = path.split(".").pop()?.toLowerCase() || "";
    const metaExt = meta?.filename?.split(".").pop()?.toLowerCase() || "";
    return exts.includes(ext) || exts.includes(metaExt) || /^(application\/pdf|image\/)/.test(meta?.mimeType || "");
  };
  const previewableUrl = attachmentUrls.find((u) =>
    isReadable(u, ["pdf", "jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff"]),
  );

  // One reader, drawn in exactly one place: above the invoice when it is open
  // beside the bill, otherwise with the attachments.
  const aiReader = (
    <div className="space-y-2">
                        {(() => {
                          const firstProcessable = attachmentUrls.find((u) => {
                            const path = u.split("?")[0].split("#")[0];
                            const extFromPath = path.split(".").pop()?.toLowerCase() || "";
                            const meta = attachmentMeta[u];
                            const extFromMeta = meta?.filename?.split(".").pop()?.toLowerCase() || "";
                            const mimeOk = /^(application\/pdf|image\/)/.test(meta?.mimeType || "");
                            return ["pdf","jpg","jpeg","png","webp"].includes(extFromPath)
                              || ["pdf","jpg","jpeg","png","webp"].includes(extFromMeta)
                              || mimeOk;
                          });
                          return (
                            <Button
                              type="button"
                              className="w-full"
                              size="sm"
                              // Deliberately NOT disabled on ocrProcessed: a read
                              // that came back empty still sets that flag, and
                              // greying the button out left those bills with no way
                              // to try again.
                              disabled={isViewOnly || !firstProcessable || ocrFromAttachmentMutation.isPending}
                              onClick={() => firstProcessable && ocrFromAttachmentMutation.mutate(firstProcessable)}
                              data-testid="button-read-attachment-ai"
                            >
                              {ocrFromAttachmentMutation.isPending ? (
                                <>
                                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                  Reading...
                                </>
                              ) : (
                                <>
                                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                                  {(bill as any)?.ocrProcessed ? "Read again" : "Read & Apply"}
                                </>
                              )}
                            </Button>
                          );
                        })()}
                        {ocrResults && (
                          <Collapsible open={ocrPreviewOpen} onOpenChange={setOcrPreviewOpen}>
                            <CollapsibleTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                className="w-full justify-between"
                                data-testid="button-toggle-ocr-preview"
                              >
                                <span className="text-xs">AI Extracted Data</span>
                                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${ocrPreviewOpen ? 'rotate-180' : ''}`} />
                              </Button>
                            </CollapsibleTrigger>
                            <CollapsibleContent className="mt-2 space-y-2" data-testid="card-ocr-results">
                              <div className="border rounded-md p-2 space-y-1.5 text-table">
                                <div className="grid grid-cols-2 gap-1.5">
                                  <div className="min-w-0">
                                    <p className="text-muted-foreground">Supplier</p>
                                    <CopyableValue value={ocrResults.supplierName} testId="text-ocr-supplier" />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-muted-foreground">Invoice #</p>
                                    <CopyableValue value={ocrResults.invoiceNumber} testId="text-ocr-invoice-number" />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-muted-foreground">Date</p>
                                    <CopyableValue
                                      value={ocrResults.invoiceDate ? format(new Date(ocrResults.invoiceDate), "dd/MM/yyyy") : null}
                                      testId="text-ocr-invoice-date"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-muted-foreground">Due</p>
                                    <CopyableValue
                                      value={ocrResults.dueDate ? format(new Date(ocrResults.dueDate), "dd/MM/yyyy") : null}
                                      testId="text-ocr-due-date"
                                    />
                                  </div>
                                </div>
                                <div className="border-t pt-1.5">
                                  <div className="grid grid-cols-3 gap-1.5">
                                    <div className="min-w-0">
                                      <p className="text-muted-foreground">Subtotal</p>
                                      <CopyableValue
                                        value={ocrResults.subtotalAmount ? formatCurrency(ocrResults.subtotalAmount / 100) : null}
                                        emptyLabel="—"
                                        testId="text-ocr-subtotal"
                                      />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-muted-foreground">Tax</p>
                                      <CopyableValue
                                        value={ocrResults.totalTax ? formatCurrency(ocrResults.totalTax / 100) : null}
                                        emptyLabel="—"
                                        testId="text-ocr-tax"
                                      />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-muted-foreground">Total</p>
                                      <CopyableValue
                                        value={ocrResults.totalAmount ? formatCurrency(ocrResults.totalAmount / 100) : null}
                                        emptyLabel="—"
                                        testId="text-ocr-total"
                                      />
                                    </div>
                                  </div>
                                </div>
                                {ocrResults.lineItems && ocrResults.lineItems.length > 0 && (
                                  <div className="border-t pt-1.5">
                                    <p className="font-medium mb-1">Line Items</p>
                                    <div className="space-y-0.5">
                                      {ocrResults.lineItems.map((item: any, idx: number) => (
                                        <div key={idx} className="flex justify-between p-1 bg-muted/50 rounded text-data" data-testid={`text-ocr-line-item-${idx}`}>
                                          <span className="truncate mr-2">{item.description || "Unknown"}</span>
                                          <span className="font-medium shrink-0">
                                            {item.totalAmount ? formatCurrency(item.totalAmount / 100) : "—"}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                              <Button
                                type="button"
                                onClick={handleApplyOCR}
                                className="w-full"
                                size="sm"
                                data-testid="button-apply-ocr"
                              >
                                Apply to Bill
                              </Button>
                            </CollapsibleContent>
                          </Collapsible>
                        )}
                      </div>
  );

  // Everything stopping a submit, as one line under the header — it was three
  // red lines in the footer plus another inside the details card.
  const isSubmittable = isEditMode && (bill?.status === "draft" || bill?.status === "needs_review");
  const todoItems: string[] = isViewOnly
    ? []
    : isSubmittable
      ? getSubmitForApprovalValidation().errors
      : form.watch("sendToXero")
        ? [
            ...(!form.watch("supplierId") ? ["Please select a supplier"] : []),
            ...(lineItems.some((item) => !item.costCodeId) ? ["Please set cost codes for all line items"] : []),
          ]
        : [];
  const billTodo = todoItems.length > 0 && (
    <div
      className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs"
      style={{ borderColor: "hsl(var(--amber) / 0.4)", background: "hsl(var(--amber-light))" }}
      data-testid="text-submit-validation-errors"
    >
      <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" style={{ color: "hsl(var(--amber))" }} />
      <span>
        <span className="font-medium">{isSubmittable ? "Before you submit: " : "For Xero: "}</span>
        {todoItems
          .map((t) => t.replace(/^Please (select|add|set) /, "").replace("line items", "cost lines").replace("cost codes for all cost lines", "a cost code on every line"))
          .join(" · ")}
      </span>
    </div>
  );

  const headerSupplierId = form.watch("supplierId");
  const headerProjectId = form.watch("projectId");
  const headerSupplier =
    suppliers.find((s: any) => s.id === headerSupplierId)?.name ?? (headerSupplierId ? (bill as any)?.supplierName : null);
  const headerProject =
    headerProjectId && businessProject?.id === headerProjectId
      ? "Business"
      : projects.find((p) => p.id === headerProjectId)?.name;
  const isCredit = form.watch("billType") === "credit";

  // "Paid by me" receipts: who paid, and whether they've been paid back.
  const reimbursePerson = nameOfTeamMember((bill as any)?.createdById) ?? "the person who paid";
  const reimbursementFlag = isEditMode && bill && (bill as any).paidByEmployee ? (
    reimbursementOwed(bill as any) ? (
      <span className="inline-flex items-center gap-1.5 flex-shrink-0" data-testid="text-reimbursement">
        <ReimburseChip bill={bill as any} />
        <span className="doc-body-muted whitespace-nowrap">Paid by {reimbursePerson}</span>
      </span>
    ) : (
      <span className="doc-body-muted whitespace-nowrap flex-shrink-0" data-testid="text-reimbursement">
        Reimbursed to {reimbursePerson}
        {(bill as any).reimbursedAt ? ` · ${formatDate((bill as any).reimbursedAt)}` : ""}
      </span>
    )
  ) : null;

  const billHeader = (
    <DocumentHeader
      onBack={() => { if (confirmLeave()) setLocation(projectId ? `/projects/${projectId}/bills` : "/bills"); }}
      title={isEditMode ? form.watch("billNumber") || (isCredit ? "Credit note" : "Bill") : isCredit ? "New credit note" : "New bill"}
      status={isEditMode && bill?.status ? (
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded-full text-data font-medium flex-shrink-0 ${BILL_STATUS_CHIP[bill.status]?.className ?? "bg-muted text-muted-foreground"}`}
          data-testid="chip-bill-status"
        >
          {BILL_STATUS_CHIP[bill.status]?.label ?? bill.status}
        </span>
      ) : undefined}
      context={[isEditMode && isCredit ? "Credit note" : null, headerSupplier, headerProject].filter(Boolean).join(" · ") || null}
      contextAfter={reimbursementFlag}
      strip={[
        { label: "Total", value: formatCurrency(total) },
        { label: "Paid", value: formatCurrency(paid), className: paid ? undefined : "text-muted-foreground/60" },
        ...(form.watch("dueDate") ? [{ label: "Due date", value: formatDate(form.watch("dueDate")) }] : []),
      ]}
      headline={{ label: "Amount due", value: formatCurrency(due) }}
      data-testid="header-bill"
      actions={
        <>
                    {isEditMode && (bill as any)?.xeroInvoiceId && (
                      <div className="text-table text-muted-foreground" data-testid="text-xero-sync-status">
                        {(bill as any)?.xeroLastSyncStatus === "success" && (bill as any)?.xeroLastSyncAt && (
                          (bill as any)?.xeroLastSyncError ? (
                            // Success with text in the error column = non-fatal
                            // warning (e.g. pushed without job tracking).
                            <span style={{ color: "hsl(var(--amber))" }} title={(bill as any).xeroLastSyncError}>
                              Synced with warning: {String((bill as any).xeroLastSyncError).slice(0, 60)}
                            </span>
                          ) : (
                            <span>Synced {format(new Date((bill as any).xeroLastSyncAt), "dd MMM HH:mm")}</span>
                          )
                        )}
                        {(bill as any)?.xeroLastSyncStatus === "failed" && (
                          <span className="text-destructive" title={(bill as any)?.xeroLastSyncError || ""}>
                            Sync error: {((bill as any)?.xeroLastSyncError || "unknown").slice(0, 60)}
                          </span>
                        )}
                      </div>
                    )}
          {previewableUrl && !sheetPreviewUrl && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1"
              onClick={() => openPreview(previewableUrl)}
              data-testid="button-open-invoice"
            >
              <FileText className="h-3.5 w-3.5" />
              Invoice
            </Button>
          )}
                    {isEditMode && bill?.status === "awaiting_approval" && canApprove && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setRejectDialogOpen(true)}
                          disabled={rejectMutation.isPending}
                          data-testid="button-reject"
                          className="gap-1"
                        >
                          <X className="h-3.5 w-3.5" />
                          Reject
                        </Button>
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          onClick={() => approveWithSave(false)}
                          disabled={approveBusy}
                          data-testid="button-approve"
                          className="gap-1"
                        >
                          {approveBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          {updateMutation.isPending ? "Saving..." : approveMutation.isPending ? "Approving..." : hasUnsavedChanges ? "Save & approve" : "Approve"}
                        </Button>
                        {remainingInQueue.length > 0 && (
                          <Button
                            type="button"
                            variant="default"
                            size="sm"
                            onClick={() => approveWithSave(true)}
                            disabled={approveBusy}
                            data-testid="button-approve-next"
                            className="gap-1"
                            title={`${remainingInQueue.length} more awaiting approval`}
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve &amp; next
                            <span className="opacity-70">({remainingInQueue.length})</span>
                          </Button>
                        )}
                      </>
                    )}
                    {isEditMode && (bill?.status === "draft" || bill?.status === "needs_review") && (() => {
                      const validation = getSubmitForApprovalValidation();
                      const isNeedsReview = bill?.status === "needs_review";
                      const handler = () =>
                        isNeedsReview
                          ? confirmExtractionMutation.mutate()
                          : submitForApprovalMutation.mutate();
                      const pending =
                        isNeedsReview
                          ? confirmExtractionMutation.isPending
                          : submitForApprovalMutation.isPending;
                      return (
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          onClick={handler}
                          disabled={!validation.isValid || pending}
                          data-testid={isNeedsReview ? "button-confirm-extraction" : "button-submit-for-approval"}
                          className="gap-1"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {pending
                            ? (isNeedsReview ? "Confirming..." : "Submitting...")
                            : (isNeedsReview ? "Confirm & Send for Approval" : "Submit for Approval")}
                        </Button>
                      );
                    })()}
        </>
      }
      primaryAction={
        <div className="flex items-center gap-1 flex-shrink-0">
                    {isViewOnly ? (
                      <Button
                        key="edit"
                        type="button"
                        size="sm"
                        onClick={(e) => {
                          // Edit and Save share this slot. React swaps the
                          // button to type="submit" inside this click, and the
                          // browser then completes the click as a submit — so
                          // Edit saved the bill instantly. Cancel the default
                          // and key the two buttons apart so neither can happen.
                          e.preventDefault();
                          setEditUnlocked(true);
                        }}
                        className="gap-1"
                        data-testid="button-edit-bill"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                    ) : (
                    <Button
                      key="save"
                      type="submit"
                      size="sm"
                      disabled={
                        createMutation.isPending ||
                        updateMutation.isPending ||
                        isSyncingToXero ||
                        ocrMutation.isPending ||
                        isUploadingAttachment
                      }
                      data-testid="button-save"
                    >
                      {isSyncingToXero
                        ? "Sending to Xero..."
                        : createMutation.isPending || updateMutation.isPending
                        ? "Saving..."
                        : ocrMutation.isPending
                        ? "Processing invoice..."
                        : isUploadingAttachment
                        ? "Uploading..."
                        : "Save"}
                    </Button>
                    )}
            {isEditMode && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" data-testid="button-bill-actions" aria-label="Bill actions">
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem
                    onSelect={() => duplicateMutation.mutate()}
                    disabled={duplicateMutation.isPending}
                    data-testid="menu-duplicate-bill"
                  >
                    <Copy className="h-3.5 w-3.5 mr-2" />
                    Duplicate
                  </DropdownMenuItem>
                  {xeroStatus?.connected && !(bill as any)?.xeroInvoiceId && (
                    <DropdownMenuItem
                      onSelect={() => setLinkXeroOpen(true)}
                      data-testid="menu-link-xero-bill"
                    >
                      <Link2 className="h-3.5 w-3.5 mr-2" />
                      Link to bill in Xero
                    </DropdownMenuItem>
                  )}
                  {bill?.billType === "bill" && (
                    <DropdownMenuItem
                      onSelect={() => setConvertDialogOpen(true)}
                      disabled={convertToCreditMutation.isPending}
                      data-testid="menu-convert-to-credit"
                    >
                      <Undo2 className="h-3.5 w-3.5 mr-2" />
                      Convert to credit note
                    </DropdownMenuItem>
                  )}
                  {(bill as any)?.xeroInvoiceId && xeroStatus?.connected && (
                    <DropdownMenuItem
                      onSelect={() => syncBillPaymentMutation.mutate()}
                      disabled={syncBillPaymentMutation.isPending}
                      data-testid="button-sync-bill-from-xero"
                    >
                      <RefreshCw className="h-3.5 w-3.5 mr-2" />
                      Sync from Xero
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onSelect={() => setDeleteDialogOpen(true)}
                    data-testid="menu-delete-bill"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-2" />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
        </div>
      }
    />
  );

  return (
    <div className="flex flex-col h-full overflow-hidden" data-testid="page-bill-detail">
      {/* ── PO search modal ──────────────────────────────────────────────── */}
      {isEditMode && (
        <Dialog open={poSearchOpen} onOpenChange={(open) => { setPoSearchOpen(open); if (!open) setPoSearchText(""); }}>
          <DialogContent className="max-w-2xl" data-testid="dialog-po-search">
            <DialogHeader>
              <DialogTitle>Link Purchase Order</DialogTitle>
              <DialogDescription>Search and select a purchase order to link to this bill.</DialogDescription>
            </DialogHeader>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                placeholder="Search by PO number, description, or supplier…"
                value={poSearchText}
                onChange={(e) => setPoSearchText(e.target.value)}
                className="pl-9"
                data-testid="input-po-search"
                autoFocus
              />
            </div>
            <label className="flex items-start gap-2 text-sm cursor-pointer" data-testid="label-final-bill-close-po">
              <Checkbox
                checked={finalBillClosePO}
                onCheckedChange={(v) => setFinalBillClosePO(v === true)}
                className="mt-0.5"
                data-testid="checkbox-final-bill-close-po"
              />
              <span>
                <span className="font-medium">Final bill — close PO</span>
                <span className="block text-xs text-muted-foreground">
                  Nothing more to come on this PO. Whatever it didn't bill stops counting as committed and shows as a saving on the Forecast.
                </span>
              </span>
            </label>
            <div className="border rounded-md overflow-hidden max-h-80 overflow-y-auto">
              {(() => {
                const q = poSearchText.toLowerCase();
                const billTotal = total;
                const isAmountMatch = (po: any) => Math.abs((po.total || 0) / 100 - billTotal) < 0.01 && billTotal > 0;
                // Only restrict by project when the bill has a specific (non-business) project selected.
                const isBusinessProjectSelected = !currentProjectId || currentProjectId === businessProject?.id;
                const filtered = pickablePOs
                  .filter((po: any) => {
                    if (!isBusinessProjectSelected && po.projectId !== currentProjectId) return false;
                    if (!q) return true;
                    const supplierName = (suppliers.find((s: any) => s.id === po.supplierId) as any)?.name ?? po.supplierName ?? "";
                    return (
                      (po.poNumber ?? "").toLowerCase().includes(q) ||
                      (po.description ?? "").toLowerCase().includes(q) ||
                      (po.title ?? "").toLowerCase().includes(q) ||
                      supplierName.toLowerCase().includes(q)
                    );
                  })
                  .sort((a: any, b: any) => {
                    const aMatch = isAmountMatch(a) ? 1 : 0;
                    const bMatch = isAmountMatch(b) ? 1 : 0;
                    return bMatch - aMatch;
                  });
                if (filtered.length === 0) {
                  return (
                    <EmptyState
                      variant="inline"
                      title={poSearchText ? "No purchase orders match your search." : "No open purchase orders found."}
                      className="py-8"
                    />
                  );
                }
                return (
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-10 bg-card border-b border-border">
                      <tr>
                        <th className="text-left px-3 py-2 text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">PO Number</th>
                        <th className="text-left px-3 py-2 text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Description</th>
                        <th className="text-left px-3 py-2 text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Supplier</th>
                        <th className="text-left px-3 py-2 text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Date</th>
                        <th className="text-right px-3 py-2 text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Total</th>
                        <th className="text-left px-3 py-2 text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((po: any, idx: number) => {
                        const supplierName = (suppliers.find((s: any) => s.id === po.supplierId) as any)?.name ?? po.supplierName ?? "—";
                        const description = po.description || po.title || "—";
                        const matched = isAmountMatch(po);
                        return (
                          <tr
                            key={po.id}
                            className={`cursor-pointer hover-elevate border-t border-border ${matched ? "bg-primary/10" : idx % 2 === 0 ? "" : "bg-muted/20"}`}
                            onClick={() => {
                              linkSitePOMutation.mutate({ purchaseOrderId: po.id, close: finalBillClosePO });
                              setPoSearchOpen(false);
                              setFinalBillClosePO(false);
                              setPoSearchText("");
                            }}
                            data-testid={`row-po-${po.id}`}
                          >
                            <td className="px-3 py-2 font-mono font-medium">{po.poNumber}</td>
                            <td className="px-3 py-2 text-muted-foreground max-w-[180px] truncate">{description}</td>
                            <td className="px-3 py-2 truncate max-w-[140px]">{supplierName}</td>
                            <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{formatDate(po.poDate)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatCurrency((po.total || 0) / 100)}
                              {matched && (
                                <Badge variant="secondary" className="ml-2 align-middle">Match</Badge>
                              )}
                            </td>
                            <td className="px-3 py-2 capitalize text-muted-foreground">{(po.status || "").replace(/_/g, " ")}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </DialogContent>
        </Dialog>
      )}

      <div className="flex-1 flex overflow-hidden relative">
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="flex-1 flex flex-col overflow-hidden">
            <DetailFrame
              data-testid="bill-frame"
              header={<>{billHeader}{billTodo}</>}
            >
            {/* A Xero void is consequential enough to state outright on the bill,
                and it outlives the review-queue entry that first surfaced it. */}
            {!!(bill as any)?.xeroVoidedAt && (
              <div
                className="flex items-start gap-2 rounded-md border p-3 text-sm"
                style={{
                  backgroundColor: "hsl(var(--coral-light))",
                  borderColor: "hsl(var(--coral))",
                }}
                data-testid="banner-xero-voided"
              >
                <Ban className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: "hsl(var(--coral))" }} />
                <div>
                  <p className="font-medium">Voided in Xero</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    This invoice was voided or deleted in Xero, but the bill still exists in Morada.
                    Unlink it to keep the record without syncing, or delete it if it shouldn't be here.
                  </p>
                </div>
              </div>
            )}
            {/* The header was overwritten (usually from Xero) but the lines were
                kept, so they no longer add up. The Budget is built from the
                lines, so it is wrong too until this is resolved. */}
            {billLinesDisagree(storedLinesGapCents) && (
              <div
                className="flex items-start gap-2 rounded-md border p-3 text-sm"
                style={{ backgroundColor: "hsl(var(--amber-light))", borderColor: "hsl(var(--amber))" }}
                data-testid="banner-bill-lines-mismatch"
              >
                <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: "hsl(var(--amber))" }} />
                <div className="flex-1">
                  <p className="font-medium">The line items don't add up to this bill's total</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Lines come to {formatCents((bill as any)?.subtotal - storedLinesGapCents)} ex GST, but the bill says{" "}
                    {formatCents((bill as any)?.subtotal ?? 0)}. The budget counts the lines, so it is out by{" "}
                    {formatCents(Math.abs(storedLinesGapCents))}.
                    {(bill as any)?.xeroInvoiceId
                      ? " Sync from Xero to replace the lines with Xero's (cost codes are kept)."
                      : " Check the GST setting (inclusive / exclusive) and the line amounts."}
                  </p>
                </div>
                {(bill as any)?.xeroInvoiceId && xeroStatus?.connected && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => syncBillPaymentMutation.mutate()}
                    disabled={syncBillPaymentMutation.isPending}
                    className="gap-1.5 shrink-0"
                    data-testid="button-mismatch-sync-from-xero"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync from Xero
                  </Button>
                )}
              </div>
            )}
            {isPaidLocked && !isViewOnly && (
              <div
                className="flex items-start gap-2 rounded-md border p-3 text-sm"
                style={{ backgroundColor: "hsl(var(--amber-light))", borderColor: "hsl(var(--amber))" }}
                data-testid="banner-paid-locked"
              >
                <Lock className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: "hsl(var(--amber))" }} />
                <div>
                  <p className="font-medium">A payment is recorded on this bill</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Amounts, lines, supplier, number and dates are locked, as in Xero. You can still change
                    cost codes, allowances and the project. Remove the payment to change anything else.
                  </p>
                </div>
              </div>
            )}
              {/* A disabled fieldset disables every native control and Radix
                  trigger inside it — that is the whole of view mode for the
                  bill's own fields. Attachments and payments stay live. */}
              {isViewOnly ? (
                <BillDocumentFields fields={documentFields} notes={form.getValues("notes")} />
              ) : (
              <fieldset className="contents" data-testid="fieldset-bill-header">
              <Card className="p-4">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <fieldset disabled={isPaidLocked} className="contents">
                  <FormField
                    control={form.control}
                    name="supplierId"
                    render={({ field }) => {
                      const selected = suppliers.find((s: any) => s.id === field.value);
                      // The server resolves the payee by id and sends the name
                      // with the bill, so the label survives even when the
                      // contacts list cannot answer — a contact of some other
                      // type, or simply a list that has not loaded yet. Same
                      // pattern as the PO rows below.
                      const selectedName =
                        selected?.name ?? (field.value ? (bill as any)?.supplierName ?? null : null);
                      return (
                      <FormItem className="space-y-1 relative">
                        <FormLabel className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Pay to *</FormLabel>
                        {selected && (
                          <button
                            type="button"
                            className="absolute top-0 right-0 text-data text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5"
                            onClick={() => {
                              setSupplierDefaultsCostCode(selected.defaultCostCodeId || "");
                              setSupplierDefaultsAccount(selected.xeroDefaultAccountCode || selected.xeroDefaultAccount || "");
                              setSupplierDefaultsTerms(selected.paymentTerms || "");
                              setSupplierDefaultsCostCodeDirty(false);
                              setSupplierDefaultsAccountDirty(false);
                              setSupplierDefaultsTermsDirty(false);
                              setSupplierDefaultsOpen(true);
                            }}
                            data-testid="button-open-supplier-defaults"
                          >
                            <Settings className="h-3 w-3" /> Defaults
                          </button>
                        )}
                        <Popover
                          open={supplierPickerOpen}
                          onOpenChange={(open) => {
                            setSupplierPickerOpen(open);
                            if (!open) setSupplierSearchText("");
                          }}
                        >
                          <PopoverTrigger asChild>
                            <FormControl>
                              <Button
                                type="button"
                                variant="outline"
                                role="combobox"
                                className="w-full h-9 justify-between border border-border bg-muted/30 text-sm font-normal overflow-hidden"
                                data-testid="select-supplier"
                              >
                                <span className={`truncate flex-1 min-w-0 text-left ${selectedName ? "" : "text-muted-foreground"}`}>
                                  {selectedName || "Select supplier..."}
                                </span>
                                <ChevronsUpDown className="h-3.5 w-3.5 opacity-50 shrink-0 ml-1" />
                              </Button>
                            </FormControl>
                          </PopoverTrigger>
                          <PopoverContent
                            className="p-0 w-[--radix-popover-trigger-width] min-w-[320px]"
                            align="start"
                            data-testid="select-supplier-content"
                          >
                            <Command shouldFilter={true} filter={rankedCommandFilter}>
                              <CommandInput
                                placeholder="Search suppliers..."
                                value={supplierSearchText}
                                onValueChange={setSupplierSearchText}
                                data-testid="input-supplier-search"
                              />
                              <CommandList className="max-h-[280px]">
                                <CommandEmpty>No suppliers found.</CommandEmpty>
                                <CommandGroup>
                                  {dedupeSupplierOptions(suppliers, field.value).map((supplier: any) => (
                                    <CommandItem
                                      key={supplier.id}
                                      value={supplier.name}
                                      onSelect={() => {
                                        field.onChange(supplier.id);
                                        applySupplierDefaultsToAllLines(supplier);
                                        setSupplierPickerOpen(false);
                                        setSupplierSearchText("");
                                      }}
                                      data-testid={`option-supplier-${supplier.id}`}
                                    >
                                      <span className="truncate">{supplier.name}</span>
                                    </CommandItem>
                                  ))}
                                </CommandGroup>
                              </CommandList>
                              <div className="border-t p-1 bg-popover sticky bottom-0">
                                <button
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    // Seed prefill from typed search text when no
                                    // OCR data is currently set.
                                    if (!ocrSupplierData && supplierSearchText.trim()) {
                                      setOcrSupplierData({ name: supplierSearchText.trim() });
                                    }
                                    setSupplierPickerOpen(false);
                                    setAddSupplierDialogOpen(true);
                                  }}
                                  className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-primary hover-elevate rounded-sm"
                                  data-testid="button-add-supplier"
                                >
                                  <Plus className="h-3 w-3" />
                                  {supplierSearchText.trim()
                                    ? `Create "${supplierSearchText.trim()}"`
                                    : "Create new contact"}
                                </button>
                              </div>
                            </Command>
                          </PopoverContent>
                        </Popover>
                        <FormMessage />
                      </FormItem>
                      );
                    }}
                  />
                  </fieldset>

                  <FormField
                    control={form.control}
                    name="projectId"
                    render={({ field }) => {
                      const allProjects = businessProject ? [businessProject, ...projects.filter(p => !(p as any).isBusiness)] : projects.filter(p => !(p as any).isBusiness);
                      const selectedProject = allProjects.find(p => p.id === field.value);
                      return (
                      <FormItem className="space-y-1">
                        <FormLabel className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Project *</FormLabel>
                        <Select
                          key={`project-${field.value}-${projects.length}-${businessProject?.id ?? ''}`}
                          onValueChange={field.onChange}
                          value={field.value}
                          disabled={!isEditMode && !!projectId}
                        >
                          <FormControl>
                            <SelectTrigger
                              className="border border-border bg-muted/30 text-sm font-normal text-left"
                              style={{ height: '36px', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}
                              data-testid="select-project"
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: '1 1 0%', minWidth: 0, overflow: 'hidden', textAlign: 'left' }}>
                                {selectedProject?.color && (
                                  <span
                                    className="rounded-full"
                                    style={{ width: '10px', height: '10px', flexShrink: 0, backgroundColor: selectedProject.color }}
                                  />
                                )}
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>
                                  {selectedProject
                                    ? selectedProject.name + ((selectedProject as any).isBusiness ? ' (Business)' : '')
                                    : <span className="text-muted-foreground">Select project...</span>}
                                </span>
                              </div>
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {businessProject && (
                              <>
                                <SelectItem key={businessProject.id} value={businessProject.id}>
                                  <span className="flex items-center gap-2">
                                    {(businessProject as any).color && (
                                      <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: (businessProject as any).color }} />
                                    )}
                                    {businessProject.name} (Business)
                                  </span>
                                </SelectItem>
                                <div className="border-b border-border my-1" />
                              </>
                            )}
                            {projects.filter(p => !(p as any).isBusiness).map((project) => (
                              <SelectItem key={project.id} value={project.id}>
                                <span className="flex items-center gap-2">
                                  {(project as any).color && (
                                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: (project as any).color }} />
                                  )}
                                  {project.name}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                      );
                    }}
                  />

                  <fieldset disabled={isPaidLocked} className="contents">
                  <FormField
                    control={form.control}
                    name="billReference"
                    render={({ field }) => (
                      <FormItem className="space-y-1">
                        <FormLabel className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Reference</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            placeholder="Enter reference..."
                            className="bg-muted/30 border border-border text-sm"
                            data-testid="input-bill-reference"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  </fieldset>

                  {/* ── Purchase Order field ──────────────────────────────── */}
                  {isEditMode && (() => {
                    const hasUnlinkedMatch = !matchedSitePOId && pickablePOs.some(
                      (po: any) => total > 0 && Math.abs((po.total || 0) / 100 - total) < 0.01
                    );
                    return (
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Purchase Order</label>
                        {matchedSitePOId && matchedSitePO ? (
                          <div className="flex items-center gap-1.5 h-9 px-3 rounded-md border border-border bg-muted/30 text-sm">
                            <Link2 className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                            <button
                              type="button"
                              onClick={() => setLocation(`/purchase-orders/${matchedSitePO.id}`)}
                              className="font-mono font-medium hover:underline truncate flex-1 text-left"
                              data-testid="link-matched-po"
                            >
                              {matchedSitePO.poNumber}
                            </button>
                            {matchedSitePO.description && (
                              <span className="text-muted-foreground truncate text-xs max-w-[100px]">{matchedSitePO.description}</span>
                            )}
                            <button
                              type="button"
                              onClick={() => unlinkSitePOMutation.mutate()}
                              disabled={unlinkSitePOMutation.isPending}
                              className="flex-shrink-0 text-muted-foreground hover:text-foreground ml-auto"
                              data-testid="button-unlink-po"
                              title="Unlink PO"
                            >
                              {unlinkSitePOMutation.isPending
                                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                : <X className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPoSearchOpen(true)}
                            className={
                              hasUnlinkedMatch
                                ? "flex items-center gap-2 w-full h-9 px-3 rounded-md border border-primary bg-primary/10 text-sm text-primary hover-elevate text-left"
                                : "flex items-center gap-2 w-full h-9 px-3 rounded-md border border-border bg-muted/30 text-sm text-muted-foreground hover-elevate text-left"
                            }
                            data-testid="button-link-po"
                          >
                            <Link2 className="h-3.5 w-3.5 flex-shrink-0" />
                            <span className="truncate">Link a PO…</span>
                            {hasUnlinkedMatch && (
                              <Badge variant="secondary" className="ml-auto flex-shrink-0">Match</Badge>
                            )}
                          </button>
                        )}
                        {matchedSitePOId && matchedSitePO && (
                          <label className="flex items-center gap-2 pt-0.5 text-xs text-muted-foreground cursor-pointer" data-testid="label-matched-po-closed">
                            <Checkbox
                              checked={!!(matchedSitePO as any).closedAt}
                              disabled={closeMatchedPOMutation.isPending}
                              onCheckedChange={(v) => closeMatchedPOMutation.mutate({ poId: matchedSitePO.id, close: v === true })}
                              className="h-3.5 w-3.5"
                              data-testid="checkbox-matched-po-closed"
                            />
                            <span title="Closed: nothing more to come on this PO, so its unbilled value stops counting as committed">
                              Final bill — close PO
                            </span>
                          </label>
                        )}
                        {/* Part delivered / delivery problem: warn, never block approval. */}
                        {matchedSitePOId && <BillDeliveryWarning poId={matchedSitePOId} />}
                      </div>
                    );
                  })()}

                  <fieldset disabled={isPaidLocked} className="contents">
                  <FormField
                    control={form.control}
                    name="billDate"
                    render={({ field }) => (
                      <FormItem className="space-y-1">
                        <FormLabel className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Date *</FormLabel>
                        <FormControl>
                          <DatePicker
                            value={field.value}
                            onChange={field.onChange}
                            placeholder="Select date"
                            triggerClassName="bg-muted/30 border border-border text-sm h-9"
                            data-testid="input-bill-date"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  </fieldset>

                  <fieldset disabled={isPaidLocked} className="contents">
                  <FormField
                    control={form.control}
                    name="dueDate"
                    render={({ field }) => (
                      <FormItem className="space-y-1 relative">
                        <FormLabel className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Due date *</FormLabel>
                        {/* Terms shortcuts, same vocabulary and computeDueDate as
                            the supplier-terms auto-fill so the two can't disagree.
                            A menu on the label: as six chips they took two rows. */}
                        {(() => {
                          const billDate = new Date(form.watch("billDate"));
                          if (isNaN(billDate.getTime())) return null;
                          return (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  className="absolute top-0 right-0 text-data text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 disabled:opacity-50"
                                  data-testid="button-due-terms"
                                >
                                  Terms <ChevronDown className="h-3 w-3" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {PAYMENT_TERMS_OPTIONS.map((option) => {
                                  const due = computeDueDate(billDate, option.value);
                                  if (!due) return null;
                                  return (
                                    <DropdownMenuItem
                                      key={option.value}
                                      onSelect={() => {
                                        dueDateManuallySet.current = true;
                                        field.onChange(format(due, "yyyy-MM-dd"));
                                      }}
                                      className="justify-between gap-6"
                                      data-testid={`button-due-terms-${option.value}`}
                                    >
                                      {option.label}
                                      <span className="text-xs text-muted-foreground">{format(due, "d MMM yyyy")}</span>
                                    </DropdownMenuItem>
                                  );
                                })}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          );
                        })()}
                        <FormControl>
                          <DatePicker
                            value={field.value}
                            onChange={(v) => {
                              dueDateManuallySet.current = true;
                              field.onChange(v);
                            }}
                            placeholder="Select date"
                            allowClear
                            triggerClassName="bg-muted/30 border border-border text-sm h-9"
                            data-testid="input-due-date"
                          />
                        </FormControl>
                        {field.value && (() => {
                          const supplier = suppliers.find((s: any) => s.id === form.watch("supplierId"));
                          const supplierTerms = supplier?.paymentTerms;
                          const label = describePaymentTerms(supplierTerms || companySettings?.defaultPaymentTerms);
                          if (!label) return null;
                          return (
                            <p className="text-[10px] text-muted-foreground" data-testid="text-due-terms">
                              {label} · {supplierTerms ? "from supplier" : "company default"}
                            </p>
                          );
                        })()}
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  </fieldset>

                  <fieldset disabled={isPaidLocked} className="contents">
                  <FormField
                    control={form.control}
                    name="billType"
                    render={({ field }) => (
                      <FormItem className="space-y-1">
                        <FormLabel className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Type</FormLabel>
                        {/* Locked once the bill exists: changing the type is a
                            conversion, and it has to go through the endpoint
                            that checks for recorded payments and Xero links.
                            On a bill being created there is nothing to check,
                            so the picker stays live there. */}
                        <Select
                          // Radix mirrors the value through a hidden native
                          // <select> for form autofill, and dispatches a change
                          // event whenever it moves. While the dropdown has
                          // never been opened that native select has no <option>
                          // registered for the incoming value, so the browser
                          // lands on "" and Radix reports "" straight back —
                          // wiping the field moments after hydration set it.
                          // It only bites when the stored type differs from the
                          // form default, which is why it went unnoticed until
                          // the first vendor credit: the value went blank, the
                          // header read "Edit Bill", and saving failed zod with
                          // "Expected 'bill' | 'credit', received ''". No item
                          // may have an empty value (Radix throws on one), so an
                          // empty emission is never a real choice — drop it.
                          onValueChange={(value) => {
                            if (value) field.onChange(value);
                          }}
                          value={field.value}
                          disabled={isEditMode}
                        >
                          <FormControl>
                            <SelectTrigger
                              className={cn(
                                "h-9 border border-border bg-muted/30 text-sm font-normal",
                                // disabled:opacity-100 because the picker is
                                // locked on an existing bill — the state where
                                // this most needs to be read, and where the
                                // base disabled:opacity-50 washed it out.
                                field.value === "credit" &&
                                  "border-status-danger/50 bg-status-danger-bg text-status-danger font-semibold disabled:opacity-100",
                              )}
                              data-testid="select-bill-type"
                            >
                              <SelectValue placeholder="Select type..." />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="bill">Bill</SelectItem>
                            <SelectItem value="credit">Credit Note</SelectItem>
                            {field.value === "receipt" && (
                              <SelectItem value="receipt">Receipt</SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  </fieldset>

                  <FormField
                    control={form.control}
                    name="sendToXero"
                    render={({ field }) => (
                      <FormItem className="space-y-1">
                        <FormLabel className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Xero</FormLabel>
                        <FormControl>
                          <div className="flex items-center gap-2 h-9 px-3 rounded-md border border-border bg-muted/30">
                            <Checkbox
                              checked={field.value}
                              onCheckedChange={field.onChange}
                              data-testid="checkbox-send-to-xero"
                            />
                            <span className="text-sm text-muted-foreground">Sync with Xero</span>
                          </div>
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </div>
              </Card>
              </fieldset>
              )}

            {isViewOnly ? (
              <BillDocumentLines
                lines={documentLines}
                taxMode={taxMode}
                totals={{
                  subtotalCents: Math.round(calculateSubtotal() * 100),
                  taxCents: Math.round(calculateTax() * 100),
                  roundingCents,
                  totalCents: Math.round(total * 100),
                  paidCents: Math.round(paid * 100),
                  dueCents: Math.round(due * 100),
                }}
              />
            ) : (
            <fieldset className="contents" data-testid="fieldset-bill-lines">
            <Card className="p-0 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/30">
                <h3 className="text-sm font-semibold">Cost lines</h3>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => setColMenuOpen(!colMenuOpen)}
                      data-testid="button-column-visibility"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                    </Button>
                    {colMenuOpen && (
                      <div data-col-menu className="absolute right-0 top-full mt-1 z-50 bg-popover border rounded-md shadow-md p-2 min-w-[160px]">
                        <div className="text-table font-medium text-muted-foreground mb-1.5 px-1">Show columns</div>
                        {[
                          { key: "exTax" as const, label: "Amount ex Tax" },
                          { key: "tax" as const, label: "Amount Tax" },
                          { key: "incTax" as const, label: "Amount inc Tax" },
                        ].map(({ key, label }) => (
                          <label key={key} className="flex items-center gap-2 px-1 py-1 text-table cursor-pointer rounded-sm hover-elevate">
                            <Checkbox
                              checked={visibleAmountCols[key]}
                              onCheckedChange={(checked) =>
                                setVisibleAmountCols((prev) => ({ ...prev, [key]: checked === true }))
                              }
                              className="h-3.5 w-3.5"
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-table text-muted-foreground">Amounts are</span>
                    {/* The selected side used to be bg-background on a bg-muted/30
                        track — a shade apart, on the control that decides whether
                        every figure on the bill includes GST. It reads as the
                        app's primary colour now, because getting this wrong is a
                        10% error on the whole bill. */}
                    <fieldset disabled={isPaidLocked} className="inline-flex rounded-md border bg-muted/30 p-0.5 disabled:opacity-60" data-testid="select-tax-mode">
                      {(["exclusive", "inclusive"] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setTaxMode(mode)}
                          aria-pressed={taxMode === mode}
                          data-testid={`button-tax-mode-${mode}`}
                          className={`px-2.5 py-0.5 text-table rounded-sm transition-colors ${
                            taxMode === mode
                              ? "bg-primary text-primary-foreground shadow-sm font-semibold"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {mode === "exclusive" ? "Exclusive" : "Inclusive"}
                        </button>
                      ))}
                    </fieldset>
                    <span className="text-table text-muted-foreground">of tax</span>
                  </div>
                </div>
              </div>

              {showCostCodeDefaultPrompt && renderDefaultsPrompt({
                testId: "prompt-save-supplier-default-cost-code",
                fieldLabel: "cost code",
                valueLabel: (() => {
                  const c = costCodes.find(c => c.id === suggestedCostCode);
                  // `title`, not `name` — the cost-code schema has code + title,
                  // so the old `.name` was always undefined and only the number
                  // showed.
                  return c ? [c.code, c.title].filter(Boolean).join(" – ") : suggestedCostCode;
                })(),
                payload: { defaultCostCodeId: suggestedCostCode },
                onDone: () => setCostCodeDefaultDismissed(true),
                saveTestId: "button-save-supplier-default-cost-code",
                deferTestId: "button-defer-supplier-default-cost-code",
              })}

              {showAccountDefaultPrompt && renderDefaultsPrompt({
                testId: "prompt-save-supplier-default-account",
                fieldLabel: "Xero account",
                valueLabel: (() => {
                  const a = xeroAccounts.find(x => x.code === suggestedAccount);
                  return a ? `${a.code} - ${a.name}` : suggestedAccount;
                })(),
                payload: { xeroDefaultAccountCode: suggestedAccount },
                onDone: () => setAccountDefaultDismissed(true),
                saveTestId: "button-save-supplier-default-account",
                deferTestId: "button-defer-supplier-default-account",
              })}

              {showUpdateDefaultsPrompt && currentSupplier && (
                <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b bg-muted/20 text-table" data-testid="prompt-update-supplier-defaults">
                  <span className="text-muted-foreground">
                    You changed the coding for{" "}
                    <span className="font-medium text-foreground">{currentSupplier.name}</span>.
                    Update the saved default?
                  </span>
                  <div className="flex items-center gap-1 ml-auto">
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      className="h-6 text-table px-2"
                      disabled={updateSupplierDefaultsMutation.isPending}
                      onClick={() => {
                        const billCostCode = mostUsed(lineItems.map(li => li.costCodeId || ""));
                        const billAccount = mostUsed(lineItems.map(li => li.account || ""));
                        const patch: { supplierId: string; defaultCostCodeId?: string; xeroDefaultAccountCode?: string } = {
                          supplierId: currentSupplier.id,
                        };
                        if (billCostCode && billCostCode !== supplierDefaultCostCode) patch.defaultCostCodeId = billCostCode;
                        if (billAccount && billAccount !== supplierDefaultAccountCode && xeroAccounts.length > 0) patch.xeroDefaultAccountCode = billAccount;
                        updateSupplierDefaultsMutation.mutate(patch, {
                          onSuccess: () => {
                            toast({ title: "Default updated", description: `${currentSupplier.name} will use the new coding next time.` });
                            setShowUpdateDefaultsPrompt(false);
                            setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
                          },
                        });
                      }}
                      data-testid="button-update-supplier-defaults"
                    >
                      Update default
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 text-table px-2"
                      onClick={() => {
                        setShowUpdateDefaultsPrompt(false);
                        setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
                      }}
                      data-testid="button-keep-supplier-defaults"
                    >
                      Keep existing
                    </Button>
                  </div>
                </div>
              )}

              <div className="overflow-x-auto" ref={linesBoxRef}>
                <LineItemTable
                  fixedLayout
                  // v2: widths saved against the old nine equal columns would squash this one.
                  resizeNamespace="bill-line-items-v2"
                  size="sm"
                  tableClassName={cn(LINES_TABLE_CLASS, compactLines ? "min-w-[780px]" : "min-w-[980px]")}
                  data={lineItems}
                  rowKey={(_item, index) => index}
                  rowTestId={(_item, index) => `row-line-item-${index}`}
                  rowCheckboxTestId={(_item, index) => `checkbox-line-${index}`}
                  selectAllTestId="checkbox-select-all-lines"
                  selection={{
                    selectedKeys: selectedLineIndices as Set<string | number>,
                    onChange: (next) => setSelectedLineIndices(new Set(Array.from(next).map((k) => Number(k)))),
                  }}
                  columns={(() => {
                    const cols: LineItemColumn<LineItem>[] = [
                      {
                        key: "description", header: "Description", truncate: false,
                        cell: (item, index) => {
                          const allowance = allowances.find((a) => a.id === item.allowanceItemId);
                          return (
                            <div className="min-w-0">
                              {/* Wraps instead of hiding the end of the text. Enter
                                  moves on rather than submitting the bill. */}
                              <AutoTextarea
                                minRows={1}
                                maxRows={6}
                                value={item.description}
                                disabled={isPaidLocked}
                                onChange={(e) => updateLineItem(index, "description", e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); } }}
                                placeholder="Description"
                                className="px-1.5 py-1 text-xs leading-5 bg-transparent border-0 focus-visible:ring-1 rounded-sm disabled:opacity-100"
                                data-testid={`input-description-${index}`}
                              />
                              {/* Most lines have no allowance, so it sits under the
                                  description instead of holding a column of "None". */}
                              {(allowances.length > 0 || item.allowanceItemId) && (
                                <Select
                                  value={item.allowanceItemId || "none"}
                                  onValueChange={(value) => {
                                    if (!value) return;
                                    updateLineItem(index, "appliesToAllowances", value !== "none");
                                    updateLineItem(index, "allowanceItemId", value === "none" ? undefined : value);
                                  }}
                                >
                                  <SelectTrigger
                                    className={cn(
                                      "h-5 w-auto max-w-full gap-1 px-1.5 text-table border-0 shadow-none rounded-sm [&>svg]:h-3 [&>svg]:w-3",
                                      item.allowanceItemId ? "bg-primary/10 text-primary" : "bg-transparent text-muted-foreground/60 hover:text-foreground",
                                    )}
                                    data-testid={`select-allowance-${index}`}
                                  >
                                    <span className="truncate">
                                      {item.allowanceItemId
                                        ? `Allowance: ${allowance?.name || allowance?.description || "selected"}`
                                        : "Add allowance"}
                                    </span>
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">None</SelectItem>
                                    {allowances.map((a) => (
                                      <SelectItem key={a.id} value={a.id}>
                                        {a.name || a.description} ({a.itemType})
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}
                            </div>
                          );
                        },
                      },
                      {
                        key: "costCode", header: "Cost code", width: getColWidth("costCode"), truncate: false,
                        cell: (item, index) => (
                          <div className="flex items-center gap-1">
                            <div className="flex-1 min-w-0">
                              <CostCodeSelect
                                value={item.costCodeId || ""}
                                onValueChange={(value) => updateLineItem(index, "costCodeId", value)}
                                placeholder="Cost code"
                                triggerClassName={cn("!h-auto min-h-7 py-1 px-1.5 items-start border-0 shadow-none bg-transparent text-xs leading-5 text-left [&>span]:block [&>span]:whitespace-normal [&_svg]:h-3 [&_svg]:w-3 [&>div]:mt-1", !item.costCodeId && "text-muted-foreground/60")}
                                data-testid={`select-cost-code-${index}`}
                              />
                            </div>
                            {supplierDefaultCostCode && item.costCodeId === supplierDefaultCostCode && (
                              <span className="text-label text-muted-foreground px-1 py-px rounded bg-muted/40 shrink-0" title="Supplier default" data-testid={`badge-cost-code-default-${index}`}>default</span>
                            )}
                          </div>
                        ),
                      },
                      {
                        key: "account", header: "Account", width: getColWidth("account"), truncate: false,
                        cell: (item, index) => (
                          <div className="flex items-center gap-1">
                            <div className="flex-1 min-w-0">
                              {xeroAccounts.length > 0 ? (
                                <Popover
                                  open={accountPickerOpenIndex === index}
                                  onOpenChange={(open) => {
                                    setAccountPickerOpenIndex(open ? index : null);
                                    if (!open) setAccountPickerSearch("");
                                  }}
                                >
                                  <PopoverTrigger asChild>
                                    <button
                                      type="button"
                                      className="w-full min-h-7 py-1 px-1.5 text-xs leading-5 bg-transparent border-0 outline-none focus:ring-1 focus:ring-ring rounded-sm text-left hover-elevate"
                                      data-testid={`select-account-${index}`}
                                    >
                                      {(() => {
                                        const acc = xeroAccounts.find((a) => a.code === item.account);
                                        if (acc) return `${acc.code} - ${acc.name}`;
                                        return item.account || (
                                          <span className="text-muted-foreground">Account</span>
                                        );
                                      })()}
                                    </button>
                                  </PopoverTrigger>
                                  <PopoverContent className="p-0 w-[--radix-popover-trigger-width] min-w-[280px]" align="start">
                                    <Command shouldFilter={true} filter={rankedCommandFilter}>
                                      <CommandInput
                                        placeholder="Search accounts..."
                                        value={accountPickerSearch}
                                        onValueChange={setAccountPickerSearch}
                                        data-testid={`input-account-search-${index}`}
                                      />
                                      <CommandList className="max-h-[260px]">
                                        <CommandEmpty>No accounts found.</CommandEmpty>
                                        <CommandGroup>
                                          <CommandItem
                                            value="__none__ none clear"
                                            onSelect={() => {
                                              updateLineItem(index, "account", "");
                                              setAccountPickerOpenIndex(null);
                                              setAccountPickerSearch("");
                                            }}
                                            data-testid={`option-account-${index}-none`}
                                          >
                                            <span className="text-muted-foreground">None</span>
                                          </CommandItem>
                                          {xeroAccounts.map((acc) => (
                                            <CommandItem
                                              key={acc.code}
                                              value={`${acc.code} ${acc.name} ${acc.type || ""}`}
                                              onSelect={() => {
                                                updateLineItem(index, "account", acc.code);
                                                setAccountPickerOpenIndex(null);
                                                setAccountPickerSearch("");
                                              }}
                                              data-testid={`option-account-${index}-${acc.code}`}
                                            >
                                              <span className="truncate">{acc.code} - {acc.name}</span>
                                            </CommandItem>
                                          ))}
                                        </CommandGroup>
                                      </CommandList>
                                    </Command>
                                  </PopoverContent>
                                </Popover>
                              ) : (
                                <input
                                  value={item.account}
                                  onChange={(e) => updateLineItem(index, "account", e.target.value)}
                                  placeholder="Account"
                                  className="w-full h-7 px-1.5 text-xs bg-transparent border-0 outline-none focus:ring-1 focus:ring-ring rounded-sm"
                                  data-testid={`input-account-${index}`}
                                />
                              )}
                            </div>
                            {supplierDefaultAccountCode && item.account === supplierDefaultAccountCode && (
                              <span className="text-label text-muted-foreground px-1 py-px rounded bg-muted/40 shrink-0" title="Supplier default" data-testid={`badge-account-default-${index}`}>default</span>
                            )}
                          </div>
                        ),
                      },
                      {
                        key: "qty", header: "Qty", align: "right", width: getColWidth("qty"), truncate: false,
                        cell: (item, index) => (
                          <input
                            type="number"
                            // Bound to a draft string while the cell is focused. Binding
                            // straight to the number meant clearing the field snapped it
                            // back to 0, so you could only ever type after that 0.
                            value={qtyDraft?.index === index ? qtyDraft.value : item.quantity}
                            onFocus={(e) => {
                              setQtyDraft({ index, value: String(item.quantity ?? "") });
                              e.currentTarget.select();
                            }}
                            onChange={(e) => {
                              setQtyDraft({ index, value: e.target.value });
                              updateLineItem(index, "quantity", parseFloat(e.target.value) || 0);
                            }}
                            onBlur={() => setQtyDraft(null)}
                            className="w-full h-7 px-1.5 text-xs text-right bg-transparent border-0 outline-none focus:ring-1 focus:ring-ring rounded-sm"
                            data-testid={`input-quantity-${index}`}
                          />
                        ),
                      },
                      {
                        key: "unit", header: "Unit", width: getColWidth("unit"), truncate: false,
                        cell: (item, index) => (
                          <UnitSelect
                            value={item.unit}
                            onValueChange={(value) => updateLineItem(index, "unit", value)}
                            triggerClassName="w-full h-7 px-1.5 text-xs bg-transparent border-0 [&>svg]:h-3 [&>svg]:w-3 focus:ring-1 focus:ring-ring rounded-sm"
                            data-testid={`select-unit-${index}`}
                          />
                        ),
                      },
                      {
                        // Sits directly after Unit — qty → unit → unit cost
                        // reads as one thought before the tax/account coding.
                        key: "unitCost",
                        // Ex or inc is said once, by the toggle above the table.
                        header: "Unit cost",
                        align: "right", width: getColWidth("unitCost"), truncate: false,
                        cell: (item, index) => (
                          <input
                            type="number"
                            // Cents always showing at rest ("312.50"); the raw draft
                            // while typing, as with quantity.
                            value={
                              priceDraft?.index === index
                                ? priceDraft.value
                                : Math.abs(item.unitPrice * 100 - Math.round(item.unitPrice * 100)) < 1e-6
                                  ? item.unitPrice.toFixed(2)
                                  : item.unitPrice
                            }
                            onFocus={(e) => {
                              setPriceDraft({ index, value: e.currentTarget.value });
                              e.currentTarget.select();
                            }}
                            onChange={(e) => {
                              setPriceDraft({ index, value: e.target.value });
                              updateLineItem(index, "unitPrice", parseFloat(e.target.value) || 0);
                            }}
                            onBlur={() => setPriceDraft(null)}
                            className="w-full h-7 px-1.5 text-xs text-right bg-transparent border-0 outline-none focus:ring-1 focus:ring-ring rounded-sm"
                            data-testid={`input-amount-${index}`}
                          />
                        ),
                      },
                      {
                        key: "tax", header: "GST", width: getColWidth("tax"), truncate: false,
                        cell: (item, index) => (
                          <Select value={item.tax} onValueChange={(value) => updateLineItem(index, "tax", value)}>
                            <SelectTrigger className="h-7 px-1.5 text-xs [&>svg]:h-3 [&>svg]:w-3 border-0 shadow-none bg-transparent" data-testid={`select-tax-${index}`}>
                              <span>{item.tax === "GST on expenses" ? "GST" : "No GST"}</span>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="GST on expenses">GST on Expenses</SelectItem>
                              <SelectItem value="No GST">GST Free Expenses</SelectItem>
                            </SelectContent>
                          </Select>
                        ),
                      },
                    ];
                    if (visibleAmountCols.exTax) {
                      cols.push({
                        key: "exTax", header: "Amt ex Tax", align: "right", width: getColWidth("exTax"),
                        className: "text-muted-foreground",
                        cell: (item) => formatCurrency(getLineExTax(item)),
                      });
                    }
                    if (visibleAmountCols.tax) {
                      cols.push({
                        key: "amtTax", header: "Amt Tax", align: "right", width: getColWidth("amtTax"),
                        className: "text-muted-foreground",
                        cell: (item) => formatCurrency(getLineTax(item)),
                      });
                    }
                    if (visibleAmountCols.incTax) {
                      cols.push({
                        key: "incTax", header: "Amt inc Tax", align: "right", width: getColWidth("incTax"),
                        className: "text-muted-foreground",
                        cell: (item) => formatCurrency(getLineIncTax(item)),
                      });
                    }
                    cols.push({
                        key: "amount", header: "Amount", align: "right", width: getColWidth("amount"), truncate: false,
                        className: "!px-3 py-2",
                        cell: (item) => <span className="money-figure leading-7 text-xs" data-testid="text-line-amount">{formatCurrency(item.total)}</span>,
                      });
                    if (compactLines) {
                      const fold = (into: string, from: string, header: string) => {
                        const target = cols.find((c) => c.key === into);
                        const at = cols.findIndex((c) => c.key === from);
                        if (!target || at < 0) return;
                        const [folded] = cols.splice(at, 1);
                        const top = target.cell;
                        target.header = header;
                        target.cell = (item, index) => (
                          <div className="space-y-0.5">{top(item, index)}{folded.cell(item, index)}</div>
                        );
                      };
                      fold("costCode", "account", "Cost code / account");
                      fold("qty", "unit", "Qty");
                    }
                    // Paid: every money column renders inside a disabled
                    // fieldset, so its controls are inert but still readable.
                    return isPaidLocked
                      ? cols.map((c) =>
                          PAID_EDITABLE_COLUMNS.has(c.key) || !c.cell
                            ? c
                            : {
                                ...c,
                                cell: (item: LineItem, index: number) => (
                                  <fieldset disabled className="contents">{c.cell!(item, index)}</fieldset>
                                ),
                              },
                        )
                      : cols;
                  })()}
                  actions={isPaidLocked ? undefined : (_item, index) => (
                    <button
                      type="button"
                      onClick={() => deleteLineItem(index)}
                      className="p-1 rounded-sm text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                      data-testid={`button-delete-line-${index}`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                />
              </div>

              {!isPaidLocked && (
              <div className="px-3 py-1.5 border-t">
                <button
                  type="button"
                  onClick={addLineItem}
                  className="flex items-center gap-1 text-table text-muted-foreground hover:text-foreground transition-colors py-1"
                  data-testid="button-add-line"
                >
                  <Plus className="h-3 w-3" />
                  Add line
                </button>
              </div>
              )}

              <div className="border-t px-3 py-2">
                <div className="flex justify-end">
                  <div className="w-60 space-y-1">
                    <div className="flex justify-between gap-4 text-xs">
                      <span className="text-muted-foreground">Subtotal</span>
                      <span className="font-medium" data-testid="text-subtotal">
                        {formatCurrency(calculateSubtotal())}
                      </span>
                    </div>
                    <div className="flex justify-between gap-4 text-xs">
                      <span className="text-muted-foreground">Tax (GST)</span>
                      <span className="font-medium" data-testid="text-tax">
                        {formatCurrency(calculateTax())}
                      </span>
                    </div>
                    {roundingCents !== 0 && (
                      <div className="flex justify-between gap-4 text-xs">
                        <span className="text-muted-foreground flex items-center gap-1">
                          Rounding
                          <button
                            type="button"
                            onClick={() => { setDocumentTotalCents(null); setRoundingCents(0); }}
                            className="text-muted-foreground/60 hover:text-foreground"
                            title="Clear rounding and unpin from the invoice total"
                            data-testid="button-clear-rounding"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                        <span className="font-medium" data-testid="text-rounding">
                          {roundingCents > 0 ? "+" : ""}{formatCurrency(roundingCents / 100)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between items-center gap-4 border-t pt-1">
                      <span className="text-sm font-bold">Total</span>
                      {editingInvoiceTotal ? (
                        <Input
                          type="number"
                          step="0.01"
                          autoFocus
                          value={invoiceTotalInput}
                          onChange={(e) => setInvoiceTotalInput(e.target.value)}
                          onFocus={(e) => { if (!invoiceTotalInput) setInvoiceTotalInput(total.toFixed(2)); e.currentTarget.select(); }}
                          onBlur={() => {
                            const typed = parseFloat(invoiceTotalInput);
                            if (!isNaN(typed)) {
                              // Anchor the document total — the rounding
                              // adjustment is derived from it (and re-derived
                              // on later line/tax-mode edits) by the anchor
                              // effect, so the total keeps tracking the invoice.
                              setDocumentTotalCents(Math.round(typed * 100));
                            }
                            setEditingInvoiceTotal(false);
                            setInvoiceTotalInput("");
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
                            if (e.key === "Escape") { setEditingInvoiceTotal(false); setInvoiceTotalInput(""); }
                          }}
                          className="h-6 w-24 text-right text-sm font-bold"
                          data-testid="input-invoice-total"
                        />
                      ) : (
                        // Visibly editable at rest, not only on hover: the
                        // dotted underline and pencil are the only cue that the
                        // total can be matched to the supplier invoice, and
                        // without them nobody found it.
                        <button
                          type="button"
                          onClick={() => { setInvoiceTotalInput(total.toFixed(2)); setEditingInvoiceTotal(true); }}
                          disabled={isPaidLocked}
                          className="group flex items-center gap-1.5 text-sm font-bold underline decoration-dotted decoration-muted-foreground/50 underline-offset-4 hover:decoration-foreground"
                          title="Adjust rounding — set the total printed on the supplier's invoice"
                          aria-label="Adjust rounding to match the supplier invoice total"
                          data-testid="text-total"
                        >
                          <Pencil className="h-3 w-3 text-muted-foreground/60 group-hover:text-foreground" aria-hidden="true" />
                          {formatCurrency(total)}
                        </button>
                      )}
                    </div>
                    {documentTotalCents != null && Math.abs(documentMismatchCents) > MAX_ROUNDING_CENTS && (
                      <div
                        className="text-xs leading-snug"
                        style={{ color: "hsl(var(--amber))" }}
                        data-testid="text-document-total-mismatch"
                      >
                        Invoice says {formatCurrency(documentTotalCents / 100)} but lines total{" "}
                        {formatCurrency(calculateTotalBeforeRounding())} — check the line amounts or tax mode.
                      </div>
                    )}
                    <div className="flex justify-between gap-4 text-xs">
                      <span className="text-muted-foreground">Paid</span>
                      <span className="font-medium" data-testid="text-paid">
                        {formatCurrency(paid)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-4 text-sm font-bold text-primary border-t pt-1">
                      <span>Due</span>
                      <span data-testid="text-due">{formatCurrency(due)}</span>
                    </div>
                  </div>
                </div>
              </div>
            </Card>
            </fieldset>
            )}

            <div className={cn("grid grid-cols-1 gap-3 items-start", isViewOnly ? "md:grid-cols-2" : "md:grid-cols-3")}>
                <Card className="p-3">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center gap-1.5">
                          <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
                          <span className="text-xs font-medium">Attachments</span>
                        </div>
                        <label className="cursor-pointer">
                          <input
                            type="file"
                            multiple
                            className="hidden"
                            onChange={handleAttachmentUpload}
                            accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx"
                            data-testid="input-attachments"
                          />
                          <Button variant="ghost" size="sm" asChild disabled={isUploadingAttachment}>
                            <span>
                              {isUploadingAttachment ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Plus className="h-3 w-3 mr-1" />}
                              Add
                            </span>
                          </Button>
                        </label>
                      </div>
                      {attachmentUrls.length > 0 ? (
                        <div className="space-y-1">
                          {attachmentUrls.map((url, idx) => {
                            const path = url.split('?')[0].split('#')[0];
                            const meta = attachmentMeta[url];
                            const fileName = meta?.filename || path.split('/').pop() || `Attachment ${idx + 1}`;
                            const extFromPath = path.split('.').pop()?.toLowerCase() || '';
                            const extFromMeta = meta?.filename?.split('.').pop()?.toLowerCase() || '';
                            const mimeFromMeta = meta?.mimeType || '';
                            const isImage = /\.(jpe?g|png|gif|webp|bmp|tiff?)$/i.test(path) || /^(jpe?g|png|gif|webp|bmp|tiff?)$/i.test(extFromMeta) || mimeFromMeta.startsWith('image/');
                            const isPdf = /\.(pdf)$/i.test(path) || extFromMeta === 'pdf' || mimeFromMeta === 'application/pdf';
                            const canPreview = isImage || isPdf;
                            return (
                              <div key={idx} className="flex items-center justify-between gap-1.5 p-1.5 rounded-md border text-table">
                                <button
                                  type="button"
                                  onClick={() => canPreview ? openPreview(url) : window.open(url, '_blank')}
                                  className="flex items-center gap-1.5 text-foreground hover:underline truncate text-left"
                                >
                                  {isImage ? (
                                    <img src={url} alt="" className="h-5 w-5 rounded-sm object-cover shrink-0" />
                                  ) : (
                                    <FileText className="h-3 w-3 text-muted-foreground shrink-0" />
                                  )}
                                  <span className="truncate">{decodeURIComponent(fileName)}</span>
                                </button>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    onClick={async () => {
                                      const prev = attachmentUrls;
                                      setAttachmentUrls(curr => curr.filter((_, i) => i !== idx));
                                      if (sheetPreviewUrl === url) setSheetPreviewUrl(null);
                                      if (isEditMode && id) {
                                        try {
                                          await apiRequest(
                                            `/api/bills/${id}/attachments?objectPath=${encodeURIComponent(url)}`,
                                            "DELETE",
                                          );
                                          queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
                                        } catch (err: unknown) {
                                          setAttachmentUrls(prev);
                                          const msg = err instanceof Error ? err.message : "Could not remove attachment";
                                          toast({ variant: "destructive", title: "Remove failed", description: msg });
                                        }
                                      }
                                    }}
                                    data-testid={`button-remove-attachment-${idx}`}
                                  >
                                    <X className="h-3 w-3" />
                                  </Button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <EmptyState variant="inline" title="No attachments" className="py-3" />
                      )}
                    </div>

                  {!sheetPreviewUrl && !isViewOnly && <div className="border-t pt-2 mt-2">{aiReader}</div>}
                </Card>

                {!isViewOnly && (
                  <Card className="p-3">
                  <FormField
                    control={form.control}
                    name="notes"
                    render={({ field }) => (
                      <FormItem className="space-y-1">
                        <FormLabel className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Notes</FormLabel>
                        <FormControl>
                          <Textarea
                            {...field}
                            placeholder="Add notes..."
                            rows={3}
                            className="bg-muted/30 border border-border text-sm resize-none"
                            data-testid="textarea-notes"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  </Card>
                )}

                <div className="space-y-3 min-w-0">
                {isEditMode && (
                  <Card className="p-3">
                    <Collapsible open={paymentsOpen} onOpenChange={setPaymentsOpen}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <CollapsibleTrigger asChild>
                          <button
                            type="button"
                            className="flex items-center gap-1.5 min-w-0 hover:text-foreground text-left"
                            data-testid="button-toggle-payments"
                          >
                            <ChevronDown
                              className={`h-3.5 w-3.5 text-muted-foreground transition-transform ${paymentsOpen ? "rotate-180" : ""}`}
                            />
                            <Wallet className="h-3.5 w-3.5 text-muted-foreground" />
                            <h3 className="text-xs font-semibold">Payments</h3>
                            {billPayments.length > 0 && (
                              <span className="text-data text-muted-foreground">
                                {billPayments.filter((p) => !p.isVoided).length} · {formatCurrency(paid)}
                              </span>
                            )}
                          </button>
                        </CollapsibleTrigger>
                        {(bill as any)?.xeroInvoiceId ? (
                          // In Xero: paid in Xero, comes back here by itself
                          // (webhook + nightly reconcile). Recording it here too
                          // would count it twice.
                          <span className="text-data text-muted-foreground" data-testid="text-payments-from-xero">
                            Paid in Xero — payments come through automatically
                          </span>
                        ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setPaymentForm((f) => ({
                              ...f,
                              amount: due > 0 ? due.toFixed(2) : "",
                              paymentDate: format(new Date(), "yyyy-MM-dd"),
                            }));
                            setPaymentDialogOpen(true);
                          }}
                          data-testid="button-record-payment"
                        >
                          <Plus className="h-3 w-3 mr-1" />
                          Record
                        </Button>
                        )}
                      </div>
                      <CollapsibleContent className="mt-2">
                    {billPayments.length === 0 ? (
                      <EmptyState
                        variant="inline"
                        title="No payments recorded yet."
                        className="py-3"
                      />
                    ) : (
                      <div className="space-y-1.5">
                        {billPayments.map((payment) => (
                          <div
                            key={payment.id}
                            className={`flex items-start justify-between gap-2 p-2 border rounded-md ${
                              payment.isVoided ? "opacity-60" : ""
                            }`}
                            data-testid={`payment-row-${payment.id}`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-medium">
                                  {formatCurrency((payment.amount || 0) / 100)}
                                </span>
                                {payment.paymentMethod && (
                                  <span className="text-data text-muted-foreground">
                                    · {payment.paymentMethod}
                                  </span>
                                )}
                                {payment.isVoided && (
                                  <Badge variant="secondary" className="text-data">
                                    Voided
                                  </Badge>
                                )}
                              </div>
                              <p className="text-data text-muted-foreground mt-0.5">
                                {format(new Date(payment.paymentDate), "dd MMM yyyy")}
                                {payment.reference ? ` · ${payment.reference}` : ""}
                              </p>
                              {payment.notes && (
                                <p className="text-data text-muted-foreground mt-0.5">
                                  {payment.notes}
                                </p>
                              )}
                            </div>
                            {!payment.isVoided && (
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                onClick={() => voidPaymentMutation.mutate(payment.id)}
                                disabled={voidPaymentMutation.isPending}
                                title="Void payment"
                                data-testid={`button-void-payment-${payment.id}`}
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                      </CollapsibleContent>
                    </Collapsible>
                  </Card>
                )}

                {isEditMode && approvals.length > 0 && (
                  <Card className="p-3">
                    <h3 className="text-xs font-semibold mb-2">Approval History</h3>
                    <div className="space-y-1.5">
                      {approvals.map((approval) => (
                        <div
                          key={approval.id}
                          className="flex items-start gap-2 p-2 border rounded-md"
                          data-testid={`approval-history-${approval.id}`}
                        >
                          <div className="flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium">
                                {(approval as any).approvedByName || "Unknown user"}
                              </span>
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-data font-medium ${
                                  approval.status === "approved"
                                    ? "bg-status-success-bg text-status-success"
                                    : approval.status === "edited"
                                    ? "bg-status-info-bg text-status-info"
                                    : "bg-status-danger-bg text-status-danger"
                                }`}
                              >
                                {approval.status === "approved"
                                  ? "Approved"
                                  : approval.status === "edited"
                                  ? "Edited after approval"
                                  : "Rejected"}
                              </span>
                            </div>
                            {approval.comments && (
                              <p className="text-table text-muted-foreground mt-0.5">
                                {approval.comments}
                              </p>
                            )}
                            <p className="text-data text-muted-foreground mt-0.5">
                              {format(new Date(approval.createdAt), "PPp")}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}

                </div>
            </div>
            </DetailFrame>
          </form>
        </Form>
        </div>
        {sheetPreviewUrl && (
          <div
            // Takes whatever the 1304px frame leaves free; on a narrower screen
            // it takes 420px from the bill instead. Below lg it would leave
            // neither usable, so it lies over the bill.
            className="shrink-0 flex flex-col border-l bg-background max-lg:absolute max-lg:inset-0 max-lg:z-30 lg:w-[clamp(420px,calc(100%_-_1304px),46%)]"
            data-testid="panel-invoice"
          >
            <div className="flex items-center justify-between px-3 py-2 border-b shrink-0 gap-2">
              <span className="text-sm font-medium truncate flex-1">{sheetPreviewFilename || "Attachment"}</span>
              <div className="flex items-center gap-1 shrink-0">
                <Button variant="ghost" size="icon" onClick={() => setModalPreviewFile({ url: sheetPreviewUrl, filename: sheetPreviewFilename, mimeType: attachmentMeta[sheetPreviewUrl]?.mimeType })}>
                  <Maximize2 className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" onClick={closePreview} aria-label="Close invoice" data-testid="button-close-invoice">
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {!isViewOnly && <div className="px-3 py-2 border-b shrink-0 max-h-[45%] overflow-auto">{aiReader}</div>}
            <div className="flex-1 overflow-hidden">
              <Suspense fallback={<div className="flex items-center justify-center h-full"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}>
                <DocumentPreview
                  src={sheetPreviewUrl}
                  mimeType={attachmentMeta[sheetPreviewUrl]?.mimeType}
                  filename={sheetPreviewFilename}
                  height="100%"
                  className="w-full h-full"
                />
              </Suspense>
            </div>
          </div>
        )}
      </div>

      <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
        <DialogContent data-testid="dialog-record-payment">
          <DialogHeader>
            <DialogTitle>Record Payment</DialogTitle>
            <DialogDescription>
              Add a payment against this bill. The bill is marked paid once
              payments cover the total.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="payment-amount" className="text-xs">
                  Amount
                </Label>
                <Input
                  id="payment-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  value={paymentForm.amount}
                  onChange={(e) =>
                    setPaymentForm((f) => ({ ...f, amount: e.target.value }))
                  }
                  placeholder="0.00"
                  data-testid="input-payment-amount"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="payment-date" className="text-xs">
                  Date
                </Label>
                <Input
                  id="payment-date"
                  type="date"
                  value={paymentForm.paymentDate}
                  onChange={(e) =>
                    setPaymentForm((f) => ({ ...f, paymentDate: e.target.value }))
                  }
                  data-testid="input-payment-date"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="payment-method" className="text-xs">
                  Method
                </Label>
                <Input
                  id="payment-method"
                  value={paymentForm.paymentMethod}
                  onChange={(e) =>
                    setPaymentForm((f) => ({ ...f, paymentMethod: e.target.value }))
                  }
                  placeholder="e.g. Bank transfer"
                  data-testid="input-payment-method"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="payment-reference" className="text-xs">
                  Reference
                </Label>
                <Input
                  id="payment-reference"
                  value={paymentForm.reference}
                  onChange={(e) =>
                    setPaymentForm((f) => ({ ...f, reference: e.target.value }))
                  }
                  placeholder="Optional"
                  data-testid="input-payment-reference"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="payment-notes" className="text-xs">
                Notes
              </Label>
              <Textarea
                id="payment-notes"
                value={paymentForm.notes}
                onChange={(e) =>
                  setPaymentForm((f) => ({ ...f, notes: e.target.value }))
                }
                placeholder="Optional"
                rows={2}
                className="resize-none"
                data-testid="textarea-payment-notes"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPaymentDialogOpen(false)}
              data-testid="button-cancel-payment"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => recordPaymentMutation.mutate()}
              disabled={
                recordPaymentMutation.isPending ||
                !(parseFloat(paymentForm.amount) > 0)
              }
              data-testid="button-save-payment"
            >
              {recordPaymentMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : "Record Payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <FilePreviewModal
        file={modalPreviewFile}
        open={!!modalPreviewFile}
        onOpenChange={(o) => { if (!o) setModalPreviewFile(null); }}
      />

      {id && (
        <XeroBillLinkDialog
          open={linkXeroOpen}
          onOpenChange={setLinkXeroOpen}
          invoiceId={id}
          invoiceNumber={bill?.billNumber}
        />
      )}

      {/* Xero refused a save or an approval — must be dismissed, unlike a toast. */}
      <AlertDialog open={!!xeroRefusal} onOpenChange={(o) => { if (!o) setXeroRefusal(null); }}>
        <AlertDialogContent data-testid="dialog-xero-refused">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive shrink-0" />
              {xeroRefusal?.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="whitespace-pre-line">
              {xeroRefusal?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setXeroRefusal(null)} data-testid="button-xero-refused-ok">
              OK, I'll fix it
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!documentMismatch} onOpenChange={(o) => { if (!o) setDocumentMismatch(null); }}>
        <AlertDialogContent data-testid="dialog-document-mismatch">
          <AlertDialogHeader>
            <AlertDialogTitle>This doesn't match the invoice</AlertDialogTitle>
            <AlertDialogDescription>
              Saving would make this bill{" "}
              <strong>{formatCurrency((documentMismatch?.billTotalCents ?? 0) / 100)}</strong>, but the
              invoice says{" "}
              <strong>{formatCurrency((documentMismatch?.documentTotalCents ?? 0) / 100)}</strong>.
              That gap is usually the tax mode being wrong — check whether the amounts are meant to
              be inclusive or exclusive of GST before saving.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={updateMutation.isPending}>Go back and check</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                const pending = documentMismatch?.pending;
                setDocumentMismatch(null);
                if (pending) updateMutation.mutate({ ...pending, __acknowledgeDocumentMismatch: true });
              }}
              disabled={updateMutation.isPending}
              data-testid="button-confirm-document-mismatch"
            >
              Save anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={convertDialogOpen} onOpenChange={setConvertDialogOpen}>
        <AlertDialogContent data-testid="dialog-convert-to-credit">
          <AlertDialogHeader>
            <AlertDialogTitle>Convert {bill?.billNumber || "this bill"} to a credit note?</AlertDialogTitle>
            <AlertDialogDescription>
              It becomes a credit note in place — same attachment, line items and history — and its
              amount starts reducing what you owe this supplier instead of adding to it. Vendor
              it syncs to Xero as a supplier credit note.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={convertToCreditMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); convertToCreditMutation.mutate(); }}
              disabled={convertToCreditMutation.isPending}
              data-testid="button-confirm-convert-credit"
            >
              {convertToCreditMutation.isPending ? "Converting..." : "Convert"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent data-testid="dialog-delete-bill">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {bill?.billNumber || "this bill"}?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the bill, its line items and its attachments. It can't be undone, and
              the project budget will be recalculated without it.
              {(bill?.paidAmount ?? 0) > 0 && (
                <> This bill has {formatCurrency(paid)} recorded against it as paid.</>
              )}
              {bill?.xeroInvoiceId && (
                <> It has already been pushed to Xero — deleting it here does not remove it from Xero.</>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => { e.preventDefault(); deleteMutation.mutate(); }}
              disabled={deleteMutation.isPending}
              data-testid="button-confirm-delete-bill"
            >
              {deleteMutation.isPending ? "Deleting..." : "Delete bill"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={rejectDialogOpen} onOpenChange={setRejectDialogOpen}>
        <DialogContent data-testid="dialog-reject-bill">
          <DialogHeader>
            <DialogTitle>Reject Bill</DialogTitle>
            <DialogDescription>
              Please provide a reason for rejecting this bill.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectComments}
            onChange={(e) => setRejectComments(e.target.value)}
            placeholder="Enter rejection comments..."
            rows={4}
            data-testid="textarea-reject-comments"
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setRejectDialogOpen(false);
                setRejectComments("");
              }}
              data-testid="button-cancel-reject"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => rejectMutation.mutate(rejectComments)}
              disabled={!rejectComments.trim() || rejectMutation.isPending}
              data-testid="button-confirm-reject"
            >
              {rejectMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Rejecting...</>) : "Reject Bill"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={addSupplierDialogOpen}
        onOpenChange={(open) => {
          setAddSupplierDialogOpen(open);
          if (!open) {
            setOcrSupplierData(null);
          }
        }}
      >
        <DialogContent data-testid="dialog-add-supplier">
          <DialogHeader>
            <DialogTitle>Add Supplier</DialogTitle>
            <DialogDescription>
              Create a new supplier to use in this bill.
            </DialogDescription>
          </DialogHeader>
          <Form {...supplierForm}>
            <form onSubmit={supplierForm.handleSubmit((data) => createSupplierMutation.mutate(data))} className="space-y-4">
              <FormField
                control={supplierForm.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name *</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder="Supplier name" data-testid="input-supplier-name" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={supplierForm.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Email</FormLabel>
                    <FormControl>
                      <Input {...field} type="email" placeholder="supplier@example.com" data-testid="input-supplier-email" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={supplierForm.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Phone</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder="Phone number" data-testid="input-supplier-phone" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={supplierForm.control}
                name="supplierType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Type</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger data-testid="select-supplier-type">
                          <SelectValue placeholder="Select type..." />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="supplier">Supplier</SelectItem>
                        <SelectItem value="trade">Trade</SelectItem>
                        <SelectItem value="subcontractor">Subcontractor</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setAddSupplierDialogOpen(false);
                    setOcrSupplierData(null);
                    supplierForm.reset();
                  }}
                  data-testid="button-cancel-add-supplier"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={createSupplierMutation.isPending}
                  data-testid="button-save-supplier"
                >
                  {createSupplierMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Adding...</>) : "Add Supplier"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <XeroContactLinkModal
        open={unmappedContactDialogOpen}
        onClose={() => {
          setUnmappedContactDialogOpen(false);
          setPendingXeroBillId(null);
          setUnmappedSupplierId(null);
        }}
        clientId={unmappedSupplierId}
        clientName={unmappedSupplierName}
        title="Link Supplier to Xero Contact"
        description={
          <>
            <span className="font-medium text-foreground">{unmappedSupplierName}</span> is not linked to a Xero contact. Pick the matching Xero contact (or create a new one) to continue sending this bill to Xero.
          </>
        }
        successMessage="Supplier linked. Sending bill to Xero…"
        onLinked={async (xeroContactId) => {
          const billIdToUse = pendingXeroBillId || id;
          if (!billIdToUse) {
            setUnmappedContactDialogOpen(false);
            setPendingXeroBillId(null);
            setUnmappedSupplierId(null);
            return;
          }
          try {
            const pushResult: any = await apiRequest("/api/xero/push-bill", "POST", {
              billId: billIdToUse,
              xeroContactId,
            });
            toast({ title: "Success", description: pushResult?.warning || "Bill sent to Xero" });
            setUnmappedContactDialogOpen(false);
            setPendingXeroBillId(null);
            setUnmappedSupplierId(null);
            queryClient.invalidateQueries({ queryKey: ["/api/bills"] });
            queryClient.invalidateQueries({ queryKey: ["/api/bills", id] });
            setLocation(projectId ? `/projects/${projectId}/bills` : "/bills");
          } catch (e) {
            toast({
              title: "Error",
              description: formatXeroErrorDescription(e),
              variant: "destructive",
            });
          }
        }}
      />

      {/* Shared floating-pill bulk bar, same as the list pages. Raised clear of
          this page's own bottom action bar. */}
      <BulkActionBar
        count={selectedLineIndices.size}
        summary={formatCurrency(
          lineItems
            .filter((_, i) => selectedLineIndices.has(i))
            .reduce((s, li) => s + getLineIncTax(li), 0),
        )}
        onClear={() => setSelectedLineIndices(new Set())}
        className="bottom-20"
        data-testid="bulk-action-bar-bill-lines"
      >
        {([
          { field: "costCode" as const, label: "Cost Code", Icon: Tag, testId: "button-bulk-change-cost-code" },
          { field: "account" as const, label: "Account", Icon: Landmark, testId: "button-bulk-change-account" },
          { field: "tax" as const, label: "Tax", Icon: Percent, testId: "button-bulk-change-tax" },
          { field: "unit" as const, label: "Unit", Icon: Ruler, testId: "button-bulk-change-unit" },
        ]).filter(({ field }) => !isPaidLocked || field === "costCode").map(({ field, label, Icon, testId }) => (
          <Button
            key={field}
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => { setBulkValue(""); setBulkField(field); }}
            data-testid={testId}
          >
            <Icon className="h-3.5 w-3.5 mr-1" />
            {label}
          </Button>
        ))}
        {!isPaidLocked && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs text-destructive hover:text-destructive"
          onClick={() => deleteLineItems(selectedLineIndices)}
          data-testid="button-bulk-delete-lines"
        >
          <Trash2 className="h-3.5 w-3.5 mr-1" />
          Delete
        </Button>
        )}
      </BulkActionBar>

      {/* One bulk-edit dialog for every field — the control and the property it
          writes are chosen by `bulkField`. */}
      <Dialog open={bulkField !== null} onOpenChange={(open) => { if (!open) { setBulkField(null); setBulkValue(""); } }}>
        <DialogContent className="max-w-sm" data-testid="dialog-bulk-edit">
          {(() => {
            const meta: Record<BulkField, { label: string; prop: keyof LineItem }> = {
              costCode: { label: "Cost Code", prop: "costCodeId" },
              account: { label: "Account", prop: "account" },
              tax: { label: "Tax", prop: "tax" },
              unit: { label: "Unit", prop: "unit" },
            };
            // Applying clears the field and the selection, but Radix keeps the
            // dialog mounted through its close animation — so render from the
            // last active values to avoid a "Set / 0 selected items" flash.
            if (bulkField) {
              lastBulkRef.current = { field: bulkField, count: selectedLineIndices.size };
            }
            const shownField = bulkField ?? lastBulkRef.current?.field ?? null;
            const active = shownField ? meta[shownField] : null;
            const count = bulkField ? selectedLineIndices.size : (lastBulkRef.current?.count ?? 0);
            return (
              <>
                <DialogHeader>
                  <DialogTitle>Set {active?.label}</DialogTitle>
                  <DialogDescription>
                    Apply to the {count} selected item{count !== 1 ? "s" : ""}.
                  </DialogDescription>
                </DialogHeader>
                <div className="py-2">
                  {shownField === "costCode" && (
                    <CostCodeSelect
                      value={bulkValue}
                      onValueChange={(v) => setBulkValue(v || "")}
                      placeholder="Select cost code..."
                      data-testid="select-bulk-cost-code"
                    />
                  )}
                  {shownField === "unit" && (
                    <UnitSelect
                      value={bulkValue}
                      onValueChange={(v) => setBulkValue(v || "")}
                      data-testid="select-bulk-unit"
                    />
                  )}
                  {shownField === "tax" && (
                    <Select value={bulkValue} onValueChange={setBulkValue}>
                      <SelectTrigger data-testid="select-bulk-tax">
                        <SelectValue placeholder="Select tax treatment..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="GST on expenses">GST on expenses</SelectItem>
                        <SelectItem value="No GST">No GST</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                  {shownField === "account" && (
                    xeroAccounts.length > 0 ? (
                      <Select value={bulkValue} onValueChange={setBulkValue}>
                        <SelectTrigger data-testid="select-bulk-account">
                          <SelectValue placeholder="Select account..." />
                        </SelectTrigger>
                        <SelectContent>
                          {xeroAccounts.map((acc) => (
                            <SelectItem key={acc.code} value={acc.code}>
                              {acc.code} - {acc.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={bulkValue}
                        onChange={(e) => setBulkValue(e.target.value)}
                        placeholder="Account code"
                        data-testid="input-bulk-account"
                      />
                    )
                  )}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => { setBulkField(null); setBulkValue(""); }}>Cancel</Button>
                  <Button
                    disabled={!bulkValue || !active}
                    onClick={() => {
                      if (!active) return;
                      const indices = Array.from(selectedLineIndices);
                      setLineItems(prev => prev.map((item, i) =>
                        indices.includes(i) ? { ...item, [active.prop]: bulkValue } : item
                      ));
                      toast({
                        title: `${active.label} updated`,
                        description: `${active.label} set on ${indices.length} item${indices.length !== 1 ? "s" : ""}. Save the bill to persist.`,
                      });
                      setBulkField(null);
                      setBulkValue("");
                      setSelectedLineIndices(new Set());
                    }}
                    data-testid="button-apply-bulk-edit"
                  >
                    Apply
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      <Dialog open={supplierDefaultsOpen} onOpenChange={setSupplierDefaultsOpen}>
        <DialogContent className="max-w-md" data-testid="dialog-supplier-defaults">
          <DialogHeader>
            <DialogTitle>Defaults for {currentSupplier?.name || "supplier"}</DialogTitle>
            <DialogDescription>
              These values will be auto-filled on new bill lines for this supplier. Existing values are never overwritten.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <label className="text-xs font-medium">Default Cost Code</label>
              <CostCodeSelect
                value={supplierDefaultsCostCode}
                onValueChange={(v) => { setSupplierDefaultsCostCode(v || ""); setSupplierDefaultsCostCodeDirty(true); }}
                placeholder="Select cost code..."
                allowNone={true}
                data-testid="select-supplier-defaults-cost-code"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Default Xero Account</label>
              {xeroAccounts.length > 0 ? (
                <Popover open={defaultsAccountPickerOpen} onOpenChange={(o) => { setDefaultsAccountPickerOpen(o); if (!o) setDefaultsAccountSearch(""); }}>
                  <PopoverTrigger asChild>
                    <Button type="button" variant="outline" size="sm" className="w-full justify-between text-xs font-normal" data-testid="select-supplier-defaults-account">
                      <span className={supplierDefaultsAccount ? "" : "text-muted-foreground"}>
                        {(() => {
                          const a = xeroAccounts.find(x => x.code === supplierDefaultsAccount);
                          return a ? `${a.code} - ${a.name}` : (supplierDefaultsAccount || "Select account...");
                        })()}
                      </span>
                      <ChevronsUpDown className="h-3.5 w-3.5 opacity-50 shrink-0" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="p-0 w-[--radix-popover-trigger-width] min-w-[280px]" align="start">
                    <Command shouldFilter={true} filter={rankedCommandFilter}>
                      <CommandInput placeholder="Search accounts..." value={defaultsAccountSearch} onValueChange={setDefaultsAccountSearch} />
                      <CommandList className="max-h-[260px]">
                        <CommandEmpty>No accounts found.</CommandEmpty>
                        <CommandGroup>
                          <CommandItem value="__none__ none clear" onSelect={() => { setSupplierDefaultsAccount(""); setSupplierDefaultsAccountDirty(true); setDefaultsAccountPickerOpen(false); setDefaultsAccountSearch(""); }}>
                            <span className="text-muted-foreground">None</span>
                          </CommandItem>
                          {xeroAccounts.map((acc) => (
                            <CommandItem key={acc.code} value={`${acc.code} ${acc.name} ${acc.type || ""}`} onSelect={() => { setSupplierDefaultsAccount(acc.code); setSupplierDefaultsAccountDirty(true); setDefaultsAccountPickerOpen(false); setDefaultsAccountSearch(""); }}>
                              <span className="truncate">{acc.code} - {acc.name}</span>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              ) : (
                <Input
                  value={supplierDefaultsAccount}
                  onChange={(e) => { setSupplierDefaultsAccount(e.target.value); setSupplierDefaultsAccountDirty(true); }}
                  placeholder="Account code"
                  className="text-xs"
                />
              )}
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Payment Terms</label>
              <Select
                value={supplierDefaultsTerms || "__none__"}
                onValueChange={(v) => {
                  setSupplierDefaultsTerms(v === "__none__" ? "" : v);
                  setSupplierDefaultsTermsDirty(true);
                }}
              >
                <SelectTrigger data-testid="select-supplier-defaults-terms">
                  <SelectValue placeholder="Select payment terms" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">None</SelectItem>
                  {PAYMENT_TERMS_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">
                Sets the due date automatically on new bills for this supplier.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSupplierDefaultsOpen(false)}>Cancel</Button>
            <Button
              disabled={!currentSupplier || updateSupplierDefaultsMutation.isPending || (!supplierDefaultsCostCodeDirty && !supplierDefaultsAccountDirty && !supplierDefaultsTermsDirty)}
              onClick={() => {
                if (!currentSupplier) return;
                // Only send the field(s) the user actually changed — sending all
                // would clear whichever ones they left untouched.
                const payload: {
                  supplierId: string;
                  defaultCostCodeId?: string | null;
                  xeroDefaultAccountCode?: string | null;
                  paymentTerms?: string | null;
                } = { supplierId: currentSupplier.id };
                if (supplierDefaultsCostCodeDirty) payload.defaultCostCodeId = supplierDefaultsCostCode || null;
                if (supplierDefaultsAccountDirty) payload.xeroDefaultAccountCode = supplierDefaultsAccount || null;
                if (supplierDefaultsTermsDirty) payload.paymentTerms = supplierDefaultsTerms || null;
                updateSupplierDefaultsMutation.mutate(payload, {
                  onSuccess: () => {
                    toast({ title: "Defaults saved" });
                    setSupplierDefaultsOpen(false);
                  },
                });
              }}
              data-testid="button-save-defaults"
            >
              Save defaults
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>


      <AlertDialog
        open={!!duplicateWarning}
        onOpenChange={(open) => {
          if (!open) {
            setDuplicateWarning(null);
            pendingSubmitDataRef.current = null;
          }
        }}
      >
        <AlertDialogContent data-testid="dialog-duplicate-bill-warning">
          <AlertDialogHeader>
            <AlertDialogTitle>Possible duplicate bill</AlertDialogTitle>
            <AlertDialogDescription>
              Invoice number{" "}
              <span className="font-medium">"{duplicateWarning?.reference}"</span>
              {" "}is already on{" "}
              <span className="font-medium">{duplicateWarning?.existingBillNumber || "another bill"}</span>
              {duplicateWarning?.supplierName ? <> ({duplicateWarning.supplierName}</> : null}
              {duplicateWarning?.supplierName && duplicateWarning?.status
                ? <>, {String(duplicateWarning.status).replace(/_/g, " ")}</>
                : null}
              {duplicateWarning?.supplierName ? <>)</> : null}.
              {duplicateWarning?.matchedOn === "reference"
                ? " That bill is for a different supplier, so this may be fine — two suppliers can use the same invoice number."
                : " Saving this will put the same supplier invoice in twice."}
              {" "}Save it anyway?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                pendingSubmitDataRef.current = null;
              }}
              data-testid="button-duplicate-cancel"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const data = pendingSubmitDataRef.current;
                pendingSubmitDataRef.current = null;
                setDuplicateWarning(null);
                if (data) performSubmit(data);
              }}
              data-testid="button-duplicate-confirm"
            >
              Save anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={unmatchedSupplierDialogOpen}
        onOpenChange={(open) => {
          setUnmatchedSupplierDialogOpen(open);
          if (!open) {
            setUnmatchedSupplierSelection("");
            setUnmatchedSearchText("");
            setUnmatchedPickerOpen(false);
            setOcrSupplierSuggestion(null);
          }
        }}
      >
        <DialogContent data-testid="dialog-unmatched-supplier">
          <DialogHeader>
            <DialogTitle>Supplier not found</DialogTitle>
            <DialogDescription>
              We couldn't confidently match the supplier on this invoice to one of your existing contacts. Pick an existing supplier or create a new one.
            </DialogDescription>
          </DialogHeader>
          {ocrSupplierData && (
            <div className="rounded-md border bg-muted/30 p-3 text-xs space-y-1" data-testid="card-ocr-supplier-details">
              <div className="text-muted-foreground uppercase tracking-wide text-data mb-1">From invoice</div>
              <div><span className="text-muted-foreground">Name:</span> <span className="font-medium">{ocrSupplierData.name}</span></div>
              {ocrSupplierData.email && (
                <div><span className="text-muted-foreground">Email:</span> <span>{ocrSupplierData.email}</span></div>
              )}
              {ocrSupplierData.phone && (
                <div><span className="text-muted-foreground">Phone:</span> <span>{ocrSupplierData.phone}</span></div>
              )}
            </div>
          )}
          <div className="space-y-3 py-2">
            <div>
              <label className="text-xs font-medium mb-1 block">Existing supplier</label>
              <Popover
                open={unmatchedPickerOpen}
                onOpenChange={(open) => {
                  setUnmatchedPickerOpen(open);
                  if (!open) setUnmatchedSearchText("");
                }}
              >
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    className="w-full justify-between font-normal"
                    data-testid="select-unmatched-supplier"
                  >
                    <span className={unmatchedSupplierSelection ? "" : "text-muted-foreground"}>
                      {suppliers.find((s: any) => s.id === unmatchedSupplierSelection)?.name || "Select supplier..."}
                    </span>
                    <ChevronsUpDown className="h-3.5 w-3.5 opacity-50 shrink-0" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-[--radix-popover-trigger-width] min-w-[320px]" align="start">
                  <Command shouldFilter={true} filter={rankedCommandFilter}>
                    <CommandInput
                      placeholder="Search suppliers..."
                      value={unmatchedSearchText}
                      onValueChange={setUnmatchedSearchText}
                      data-testid="input-unmatched-supplier-search"
                    />
                    <CommandList className="max-h-[260px]">
                      <CommandEmpty>No suppliers found.</CommandEmpty>
                      {ocrSupplierSuggestion && !unmatchedSearchText.trim() && (
                        <CommandGroup heading="Best guess">
                          <CommandItem
                            value={`__suggest__ ${ocrSupplierSuggestion.name}`}
                            onSelect={() => {
                              setUnmatchedSupplierSelection(ocrSupplierSuggestion.id);
                              setUnmatchedPickerOpen(false);
                              setUnmatchedSearchText("");
                            }}
                            data-testid="option-unmatched-supplier-suggestion"
                          >
                            <span className="truncate flex-1">{ocrSupplierSuggestion.name}</span>
                            <span className="ml-2 text-data text-muted-foreground shrink-0">
                              {Math.round(ocrSupplierSuggestion.confidence * 100)}%
                            </span>
                          </CommandItem>
                        </CommandGroup>
                      )}
                      <CommandGroup heading="All suppliers">
                        {suppliers.map((s: any) => (
                          <CommandItem
                            key={s.id}
                            value={s.name}
                            onSelect={() => {
                              setUnmatchedSupplierSelection(s.id);
                              setUnmatchedPickerOpen(false);
                              setUnmatchedSearchText("");
                            }}
                            data-testid={`option-unmatched-supplier-${s.id}`}
                          >
                            <span className="truncate">{s.name}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                    <div className="border-t p-1 bg-popover sticky bottom-0">
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          // Prefer typed search text over OCR seed if user has typed
                          if (unmatchedSearchText.trim()) {
                            setOcrSupplierData({
                              ...(ocrSupplierData || {}),
                              name: unmatchedSearchText.trim(),
                            });
                          }
                          setUnmatchedPickerOpen(false);
                          setUnmatchedSupplierDialogOpen(false);
                          setAddSupplierDialogOpen(true);
                        }}
                        className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-primary hover-elevate rounded-sm"
                        data-testid="button-unmatched-create-inline"
                      >
                        <Plus className="h-3 w-3" />
                        {unmatchedSearchText.trim()
                          ? `Create "${unmatchedSearchText.trim()}"`
                          : ocrSupplierData?.name
                          ? `Create "${ocrSupplierData.name}"`
                          : "Create new contact"}
                      </button>
                    </div>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-2 flex-wrap">
            <Button
              variant="outline"
              onClick={() => {
                setUnmatchedSupplierDialogOpen(false);
                setUnmatchedSupplierSelection("");
              }}
              data-testid="button-unmatched-skip"
            >
              Skip
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setUnmatchedSupplierDialogOpen(false);
                setAddSupplierDialogOpen(true);
              }}
              data-testid="button-unmatched-create"
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              Create new contact
            </Button>
            <Button
              onClick={async () => {
                if (unmatchedSupplierSelection) {
                  form.setValue("supplierId", unmatchedSupplierSelection);
                  // Save the name mapping so future invoices with the same name auto-match
                  if (ocrSupplierData?.name) {
                    try {
                      await fetch("/api/supplier-name-mappings", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          invoiceNameString: ocrSupplierData.name,
                          supplierId: unmatchedSupplierSelection,
                        }),
                      });
                    } catch {
                      // Non-fatal — mapping save failure shouldn't block the user
                    }
                  }
                }
                setUnmatchedSupplierDialogOpen(false);
                setUnmatchedSupplierSelection("");
              }}
              disabled={!unmatchedSupplierSelection}
              data-testid="button-unmatched-use-existing"
            >
              Use selected
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
