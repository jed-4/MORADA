import { allowanceRows, type ProjectAllowancesResponse } from "@shared/contractedEstimate";
import { useEffect, useState, useRef, useMemo } from "react";
import { VariationRemindersSection } from "@/components/variations/VariationRemindersSection";
import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { SendVariationDialog } from "@/components/variations/SendVariationDialog";
import {
  ImportBillsDialog,
  ImportLabourDialog,
  ImportAllowancesDialog,
} from "@/components/variations/VariationImportDialogs";
import { DocumentPreviewModal } from "@/components/ui/DocumentPreviewModal";
import { useForm } from "react-hook-form";
import { isApprovedVariationStatus } from "@shared/projectMetrics";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format } from "date-fns";
import { pdf } from "@react-pdf/renderer";
import { computeVariationTotals } from "@shared/variationTotals";
import { formatCents, dollarsToCents, centsToDollars, exGstFromInc, toNumber } from "@shared/money";
import { DocumentSection, DocumentCard } from "@/components/detail/DocumentSection";
import { DetailFrame } from "@/components/detail/DetailFrame";
import { DocumentHeader } from "@/components/detail/DocumentHeader";
import { MoneySummary, type MoneyRow } from "@/components/detail/MoneySummary";
import { AddLineRow } from "@/components/detail/AddLineRow";
import { SigningStatusStrip } from "@/components/variations/SigningStatusStrip";
import { VariationActivityFeed } from "@/components/variations/VariationActivityFeed";
import { 
  MoreVertical,
  ArrowLeft, 
  Plus, 
  Trash2,
  FileText,
  Calendar as CalendarIcon,
  Loader2,
  Check,
  X,
  Send,
  Clock,
  ChevronDown,
  ChevronUp,
  Columns,
  Search,
  Paperclip,
  Eye,
  EyeOff,
  Download,
  Mail,
  Upload,
  ExternalLink,
  Copy,
  GitBranch,
  Lock,
  Pencil,
} from "lucide-react";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import { VariationDocument } from "@/components/variations/pdf/VariationDocument";
import { VariationColumnSidebar } from "@/components/variations/VariationColumnSidebar";
import {
  normaliseVariationColumnTemplates,
  resolveVariationDocumentColumns,
  type VariationColumnTemplate,
  type VariationDocumentColumns,
} from "@shared/variationDocumentColumns";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/StatusBadge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { NumericInput } from "@/components/ui/numeric-input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "@/components/ui/form";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useAuth } from "@/hooks/use-auth";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { logActivity } from "@/lib/activityLogger";
import type { Variation, VariationItem, Project } from "@shared/schema";

const variationFormSchema = z.object({
  variationNumber: z.string().min(1, "Variation number is required"),
  projectId: z.string().min(1, "Project is required"),
  name: z.string().min(1, "Name is required"),
  approvalDeadline: z.date().optional(),
  daysChanged: z.number().optional(),
  introductionText: z.string().optional(),
  closingText: z.string().optional(),
  termsAndConditions: z.string().optional(),
  status: z.enum(["draft", "action", "pending", "approved", "rejected"]).default("draft"),
});

type VariationFormData = z.infer<typeof variationFormSchema>;

type CostLine = {
  id?: string;
  name: string;
  description: string;
  type: string;
  unitType: string;
  costCode: string;
  quantity: number;
  unitCostExTax: number;
  markupPercent: number | null;
  taxable: boolean;
  sortOrder: number;
  showInPdf: boolean;
};

type AllowanceLine = {
  id?: string;
  description: string;
  amount: number; // ex-GST dollars (legacy rows loaded with taxable=false hold inc-GST amounts)
  taxable: boolean;
  sortOrder: number;
  /** The allowance this line was imported from (null = typed by hand / pre-0143). */
  sourceEstimateItemId?: string | null;
  /** Apply the variation's global markup to this adjustment. New lines: on. */
  applyGlobalMarkup: boolean;
};

type VariationColumnConfig = {
  id: string;
  label: string;
  visible: boolean;
  widthPx: number;
};

const DEFAULT_VARIATION_COLUMNS: VariationColumnConfig[] = [
  { id: "type", label: "Type", visible: true, widthPx: 80 },
  { id: "name", label: "Name", visible: true, widthPx: 120 },
  { id: "description", label: "Description", visible: true, widthPx: 200 },
  { id: "costCode", label: "Cost Code", visible: true, widthPx: 140 },
  { id: "qty", label: "Qty", visible: true, widthPx: 64 },
  { id: "unit", label: "Unit", visible: true, widthPx: 64 },
  { id: "unitCostExTax", label: "Unit Cost (ex)", visible: true, widthPx: 104 },
  { id: "unitCostIncTax", label: "Unit Cost (inc)", visible: true, widthPx: 104 },
  { id: "markup", label: "Mkup %", visible: true, widthPx: 72 },
  { id: "amtExTax", label: "Amt ex Tax", visible: true, widthPx: 100 },
  { id: "amtIncTax", label: "Amt inc Tax", visible: true, widthPx: 100 },
  { id: "visible", label: "PDF", visible: true, widthPx: 56 },
];

const VARIATION_COL_MIN = 48;
const VARIATION_COL_MAX = 600;

const VARIATION_COL_ALIGN: Record<string, "left" | "right" | "center"> = {
  qty: "right",
  unitCostExTax: "right",
  unitCostIncTax: "right",
  markup: "right",
  amtExTax: "right",
  amtIncTax: "right",
  visible: "center",
};

const VARIATION_TYPE_COLORS: Record<string, string> = {
  Material: "bg-status-info-bg text-status-info",
  Labour: "bg-status-success-bg text-status-success",
  Subcontractor: "bg-status-warning-bg text-status-warning",
  Fee: "bg-status-info-bg text-status-info",
};

/** Columns whose value is derived from the others — both amount columns.
 *  Nothing here is typed. The inc-GST unit cost used to be listed too, but it
 *  is an input: typing it back-calculates the ex-GST cost. Shaded, it read as
 *  read-only (#7), and it now matches the other editable cost cells. */
const VARIATION_DERIVED_COLUMNS = new Set(["amtExTax", "amtIncTax"]);

const labelCls = "h-4 leading-none flex items-center text-table text-muted-foreground/70 uppercase tracking-wide font-medium";

export default function VariationDetail() {
  const { id, variationId, projectId: projectIdFromParams } = useParams<{ 
    id?: string; 
    variationId?: string; 
    projectId?: string 
  }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { user } = useAuth();
  
  const effectiveVariationId = variationId || id;
  const isEditMode = !!(effectiveVariationId && effectiveVariationId !== "new");

  // Cost lines state
  const [costLines, setCostLines] = useState<CostLine[]>([]);
  const [allowanceLines, setAllowanceLines] = useState<AllowanceLine[]>([]);
  // Document-level markup, persisted on the variation. Held as a string so the
  // input can be empty (= none) rather than forced to 0 while being typed.
  const [globalMarkup, setGlobalMarkup] = useState<string>("");
  // Separate, transient value for the "set every line's markup" bulk action.
  // Deliberately NOT the same field: one is a stored margin on the document,
  // the other overwrites per-line data and cannot be undone.

  // Dialog state
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);

  // Bills state
  const [selectedBillIds, setSelectedBillIds] = useState<string[]>([]);
  const [billsModalOpen, setBillsModalOpen] = useState(false);

  // Labour state
  const [selectedTimesheetIds, setSelectedTimesheetIds] = useState<string[]>([]);
  const [labourModalOpen, setLabourModalOpen] = useState(false);

  // Allowances modal state
  const [allowancesModalOpen, setAllowancesModalOpen] = useState(false);

  // Section collapse state
  const [billsCollapsed, setBillsCollapsed] = useState(true);
  const [labourCollapsed, setLabourCollapsed] = useState(true);
  const [allowancesCollapsed, setAllowancesCollapsed] = useState(true);
  const [closingCollapsed, setClosingCollapsed] = useState(true);
  const [termsCollapsed, setTermsCollapsed] = useState(true);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");

  // T002: Attachments state
  const [attachments, setAttachments] = useState<Array<{ name: string; url: string; size?: number; type?: string }>>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const attachmentInputRef = useRef<HTMLInputElement>(null);

  // Cost-line table column configuration (resize / reorder / visibility),
  // mirroring EstimateDetail. Persisted per-user via user-view-preferences.
  const [columns, setColumns] = useState<VariationColumnConfig[]>(() =>
    DEFAULT_VARIATION_COLUMNS.map((c) => ({ ...c })),
  );
  const [columnsLoaded, setColumnsLoaded] = useState(false);
  const hasUserModifiedColumnsRef = useRef(false);
  const lastAppliedColumnsRef = useRef<string | null>(null);
  const [resizingColumn, setResizingColumn] = useState<string | null>(null);
  const [resizeStartX, setResizeStartX] = useState(0);
  const [resizeStartWidth, setResizeStartWidth] = useState(0);

  // T003: Preview / PDF / Send state
  const [previewOpen, setPreviewOpen] = useState(false);
  // Which columns the client document shows. null until the variation and the
  // company default have loaded, so the sidebar never flashes the wrong state.
  const [docColumns, setDocColumns] = useState<VariationDocumentColumns | null>(null);
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [sendSubject, setSendSubject] = useState("");
  const [sendBody, setSendBody] = useState("");
  const [pdfGenerating, setPdfGenerating] = useState(false);

  // ── Queries ──────────────────────────────────────────────────────────────

  const { data: variation, isLoading: variationLoading } = useQuery<Variation>({
    queryKey: [`/api/variations/${effectiveVariationId}`],
    enabled: isEditMode,
  });

  // Approved variations are immutable (server-enforced): the editor renders
  // read-only and the only available action is Reject.
  const isApproved = isEditMode && variation?.status === "approved";

  // A SENT variation (pending) opens read-only too, like a sent PO or an
  // issued invoice: the client is looking at the version they were sent, so a
  // change should be a deliberate step, not something that happens because
  // the page was open. Edit unlocks it; saving re-locks it and offers to send
  // the updated version. (Server side, a client can't approve it while its
  // total or days differ from what they were sent — variationSendDrift.)
  const [editUnlocked, setEditUnlocked] = useState(false);
  const [confirmEditOpen, setConfirmEditOpen] = useState(false);
  const [resendPromptOpen, setResendPromptOpen] = useState(false);
  const isPendingWithClient = isEditMode && variation?.status === "pending";
  const sentLock = isPendingWithClient && !editUnlocked;

  /** Read-only rendering: approved, or sent and not unlocked. */
  const isLocked = isApproved || sentLock;

  const { data: existingCostLines = [], isFetching: costLinesFetching } = useQuery<VariationItem[]>({
    queryKey: [`/api/variations/${effectiveVariationId}/items`],
    enabled: isEditMode,
  });

  const { data: existingVariationBills = [], isFetching: variationBillsFetching } = useQuery<any[]>({
    queryKey: [`/api/variations/${effectiveVariationId}/bills`],
    enabled: isEditMode,
  });

  const { data: existingVariationTimesheets = [], isFetching: variationTimesheetsFetching } = useQuery<any[]>({
    queryKey: [`/api/variations/${effectiveVariationId}/timesheets`],
    enabled: isEditMode,
  });

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  const { data: users = [] } = useQuery<any[]>({
    queryKey: ["/api/users"],
  });

  const { data: companySettings } = useQuery<{
    termsAndConditions?: string;
    termsTemplates?: Array<{ id: string; name: string; content: string }>;
    brandColor?: string;
    documentStyle?: string;
    variationColumnTemplates?: unknown;
    logoUrl?: string;
    defaultVariationMarkupPercent?: number | null;
  }>({
    queryKey: ["/api/company-settings"],
  });

  // Cost-line column view preferences (visibility + order + widths)
  const { data: columnPreferences, isError: columnPreferencesError } = useQuery({
    queryKey: ["/api/user-view-preferences", "variation_detail"],
    queryFn: async () => {
      const response = await fetch("/api/user-view-preferences/variation_detail", {
        credentials: "include",
      });
      if (!response.ok) {
        if (response.status === 404) return null;
        throw new Error("Failed to fetch view preferences");
      }
      return response.json();
    },
    staleTime: Infinity,
    gcTime: 1000 * 60 * 30,
  });

  // variation_items.cost_code stores the cost code's ID, not its label, so the
  // document has to resolve it or the client reads a UUID.
  const { data: allCostCodes = [] } = useQuery<Array<{ id: string; code: string; title: string }>>({
    queryKey: ["/api/cost-codes"],
  });
  const costCodeLabels = useMemo(
    () => Object.fromEntries(allCostCodes.map((c) => [c.id, `${c.code} - ${c.title}`])),
    [allCostCodes],
  );

  const docColumnTemplates: VariationColumnTemplate[] = normaliseVariationColumnTemplates(
    (companySettings as any)?.variationColumnTemplates,
  );

  /** Templates live on company settings, so every variation and every user in
   *  the company sees the same list. The whole array is written back each time
   *  — it is a handful of rows, and a read-modify-write keeps the server free
   *  of template-specific endpoints. */
  const saveTemplatesMutation = useMutation({
    mutationFn: async (next: VariationColumnTemplate[]) =>
      apiRequest("/api/company-settings", "PATCH", { variationColumnTemplates: next }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
    },
    onError: () => {
      toast({ title: "Couldn't save the column template", variant: "destructive" });
    },
  });

  const addDocColumnTemplate = (name: string) => {
    if (!docColumns) return;
    const id = `vct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    saveTemplatesMutation.mutate([...docColumnTemplates, { id, name, columns: docColumns }]);
  };

  /** The company's default layout. A variation whose own pdfColumns is unset
   *  resolves to this (resolveVariationDocumentColumns), in the editor, the
   *  PDF and the client portal alike. */
  const companyDefaultColumns = useMemo(
    () => resolveVariationDocumentColumns(null, (companySettings as any)?.variationPdfColumns),
    [companySettings],
  );
  const setDefaultColumnsMutation = useMutation({
    mutationFn: async (cols: VariationDocumentColumns) =>
      apiRequest("/api/company-settings", "PATCH", { variationPdfColumns: cols }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({
        title: "Default layout saved",
        description: "New variations, and any whose columns haven't been changed, now use this layout.",
      });
    },
    onError: () => {
      toast({ title: "Couldn't save the default layout", description: "Only admins can change it.", variant: "destructive" });
    },
  });

  const removeDocColumnTemplate = (id: string) => {
    saveTemplatesMutation.mutate(docColumnTemplates.filter((t) => t.id !== id));
  };

  const saveDocColumnsMutation = useMutation({
    mutationFn: async (cols: VariationDocumentColumns) =>
      apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", { pdfColumns: cols }),
    // Keep the cached variation in step, so coming back to it shows what was
    // saved. Written in place on purpose: setQueryData would hand the page a
    // new `variation`, and the effect that loads it calls form.reset — wiping
    // any unsaved edits every time a column is toggled.
    onSuccess: (_res, cols) => {
      const cached = queryClient.getQueryData<any>([`/api/variations/${effectiveVariationId}`]);
      if (cached) cached.pdfColumns = cols;
    },
    onError: () => {
      toast({
        title: "Couldn't save which columns the client sees",
        description: "The preview is up to date, but reopen it to confirm before sending.",
        variant: "destructive",
      });
    },
  });

  /** Applied to the preview straight away and written in the background — the
   *  preview doubles as the send surface, so the choice has to be banked before
   *  "Send to client" is pressed rather than on the next form save. */
  const updateDocColumns = (next: VariationDocumentColumns) => {
    setDocColumns(next);
    if (isEditMode && effectiveVariationId) saveDocColumnsMutation.mutate(next);
  };

  const saveColumnPreferencesMutation = useMutation({
    mutationFn: async (cols: VariationColumnConfig[]) => {
      return await apiRequest("/api/user-view-preferences", "POST", {
        viewKey: "variation_detail",
        preferences: { columns: cols },
      });
    },
  });

  const form = useForm<VariationFormData>({
    resolver: zodResolver(variationFormSchema),
    defaultValues: {
      variationNumber: "",
      projectId: "",
      name: "",
      approvalDeadline: undefined,
      daysChanged: undefined,
      introductionText: "",
      closingText: "",
      termsAndConditions: "",
      status: "draft",
    },
  });

  const currentProjectId = form.watch("projectId");
  const currentProject = projects.find((p) => p.id === currentProjectId);
  // Fetch every variation on the project and filter locally with
  // isApprovedVariationStatus — the one definition of "approved".
  const { data: projectVariationsForContract = [] } = useQuery<any[]>({
    queryKey: [`/api/variations?projectId=${currentProjectId}`],
    enabled: !!currentProjectId,
  });
  // Approved value on the project EXCLUDING this variation, so the document can
  // show "contract as it stands" -> "this variation" -> "revised total" as three
  // figures that add up, and so an already-approved variation is never counted
  // twice in the revised figure.
  const approvedVariationsTotal = (projectVariationsForContract as any[]).reduce(
    (sum: number, v: any) =>
      v.id !== effectiveVariationId && isApprovedVariationStatus(v.status)
        ? sum + (v.totalAmount ?? 0)
        : sum,
    0
  );
  // Original contract price (inc-GST cents) — the frozen contract sum once the
  // job is contracted, otherwise the live selected-estimate total.
  const { data: variationContractMetrics } = useQuery<{ originalContractPriceIncGstCents: number }>({
    queryKey: ["/api/projects", currentProjectId, "contract-metrics"],
    queryFn: () =>
      fetch(`/api/projects/${currentProjectId}/contract-metrics`, { credentials: "include" }).then((r) => r.json()),
    enabled: !!currentProjectId,
  });
  const originalContractCents =
    variationContractMetrics?.originalContractPriceIncGstCents
    ?? (currentProject as any)?.contractPrice
    ?? 0;
  // Contract sum as it stands today: original plus every OTHER approved variation.
  const currentContractCents = originalContractCents + approvedVariationsTotal;
  // This variation's own value is always part of the revised figure. It used to
  // be included only once the variation was approved, so every draft PDF showed
  // a "Revised Total" identical to the contract it was meant to revise.
  const thisVariationCents = (variation as any)?.totalAmount ?? 0;
  const revisedContractCents = currentContractCents + thisVariationCents;
  // Wording follows the document's standing: a proposal until the client agrees.
  const revisedIsAgreed = isApprovedVariationStatus((variation as any)?.status);
  const varLogoUrl = companySettings?.logoUrl
    ? (companySettings.logoUrl.startsWith("http") ? companySettings.logoUrl : `${window.location.origin}${companySettings.logoUrl}`)
    : undefined;
  const varDocStyle = (companySettings?.documentStyle as "style1" | "style2" | undefined) || "style1";

  const { data: companyInfo } = useQuery<{
    id: string; name: string; abn?: string; phone?: string; email?: string; logo?: string;
  }>({
    queryKey: ["/api/company"],
  });

  const watchedProjectId = form.watch("projectId");
  const selectedProject = projects.find((p) => p.id === watchedProjectId);
  const { data: clientContact } = useQuery<{ id: string; name?: string; email?: string }>({
    queryKey: [`/api/contacts/${(selectedProject as any)?.clientId}`],
    enabled: !!(selectedProject as any)?.clientId,
  });

  const { data: projectBills = [] } = useQuery<any[]>({
    queryKey: [`/api/bills?projectId=${watchedProjectId}`],
    enabled: !!watchedProjectId,
  });

  const { data: projectTimesheets = [] } = useQuery<any[]>({
    // context: labour is priced into this variation, so it needs the totals.
    queryKey: [`/api/projects/${watchedProjectId}/timesheets?context=variation`],
    enabled: !!watchedProjectId,
  });

  const { data: projectAllowances = [] } = useQuery<ProjectAllowancesResponse, Error, any[]>({
    queryKey: [`/api/projects/${watchedProjectId}/allowances`],
    select: allowanceRows,
    enabled: !!watchedProjectId,
  });

  // ── Effects ───────────────────────────────────────────────────────────────

  useEffect(() => {
    if (variation && isEditMode) {
      form.reset({
        variationNumber: variation.variationNumber,
        projectId: variation.projectId,
        name: variation.name,
        approvalDeadline: variation.approvalDeadline ? new Date(variation.approvalDeadline) : undefined,
        daysChanged: variation.daysChanged || undefined,
        introductionText: variation.introductionText || "",
        closingText: variation.closingText || "",
        termsAndConditions: (variation as any).termsAndConditions || "",
        status: variation.status as "draft" | "action" | "pending" | "approved" | "rejected",
      });
      const storedGlobalMarkup = (variation as any).globalMarkupPercent;
      setGlobalMarkup(
        storedGlobalMarkup === null || storedGlobalMarkup === undefined
          ? ""
          : String(storedGlobalMarkup),
      );
      // T002: Load attachments
      const storedAttachments = (variation as any).attachments;
      if (Array.isArray(storedAttachments) && storedAttachments.length > 0) {
        setAttachments(storedAttachments);
      }
    }
  }, [variation, isEditMode, form, companySettings]);

  // A NEW variation starts with the company's default Global Markup (Settings),
  // once, when settings arrive. The server seeds the same default if the field
  // is left blank, so a blank here still saves at the default.
  const seededMarkupRef = useRef(false);
  useEffect(() => {
    if (isEditMode || seededMarkupRef.current || !companySettings) return;
    const def = companySettings.defaultVariationMarkupPercent;
    // Settings can arrive first from a stale cache (no default yet) and again
    // fresh, so only count as seeded once a real default has been applied.
    if (typeof def !== "number" || !(def >= 0)) return;
    seededMarkupRef.current = true;
    setGlobalMarkup((cur) => (cur === "" ? String(def) : cur));
  }, [isEditMode, companySettings]);

  // Which columns the client sees: set once per variation, and once more when
  // company settings arrive (they hold the default). NOT on every settings
  // refetch — saving a column template or the default refetches settings, and
  // re-resolving then from the cached variation (whose pdfColumns the
  // background PATCH never wrote back) snapped the toggles back to stale ones.
  const docColumnsInitKey = useRef<string | null>(null);
  useEffect(() => {
    if (!variation || !isEditMode) return;
    const key = `${(variation as any).id}:${companySettings ? "settings" : "none"}`;
    if (docColumnsInitKey.current === key) return;
    docColumnsInitKey.current = key;
    setDocColumns(
      resolveVariationDocumentColumns(
        (variation as any).pdfColumns,
        (companySettings as any)?.variationPdfColumns,
      ),
    );
  }, [variation, isEditMode, companySettings]);

  // Initialise selectedTemplateId when editing a variation that already has T&C content
  useEffect(() => {
    if (!isEditMode || !companySettings) return;
    const existing = (variation as any)?.termsAndConditions;
    if (!existing || selectedTemplateId) return;
    const matched = companySettings.termsTemplates?.find(t => t.content === existing);
    if (matched) {
      setSelectedTemplateId(matched.id);
    } else if (companySettings.termsAndConditions === existing) {
      setSelectedTemplateId("company-default");
    }
  }, [variation, companySettings, isEditMode, selectedTemplateId]);

  useEffect(() => {
    if (existingCostLines.length > 0 && isEditMode) {
      const costItems = existingCostLines.filter((item) => (item as any).itemType !== "allowance");
      const allowanceItems = existingCostLines.filter((item) => (item as any).itemType === "allowance");

      setCostLines(
        costItems.map((item: any) => ({
          id: item.id,
          name: item.name ?? "",
          description: item.description,
          type: item.type || "Material",
          unitType: item.unitType || "each",
          costCode: item.costCode || "",
          quantity: item.quantity,
          // Legacy rows (pre cost-fields) have unitCostExTax 0/null with the
          // real client price only in unitPrice — adopt it as the cost basis
          // (price = cost, 0% markup) so their value isn't displayed, and on
          // save re-derived, as $0.
          unitCostExTax: item.unitCostExTax || centsToDollars(item.unitPrice ?? 0),
          markupPercent: item.markupPercent ?? null,
          taxable: item.taxable,
          sortOrder: item.sortOrder,
          showInPdf: item.showInPdf !== false,
        }))
      );

      setAllowanceLines(
        allowanceItems.map((item) => ({
          id: item.id,
          description: item.description,
          amount: centsToDollars(item.totalPrice),
          // Preserve the stored flag: new adjustment lines are ex-GST taxable;
          // legacy rows were saved taxable=false with inc-GST amounts, and
          // flipping them on load would change their client total.
          taxable: item.taxable !== false,
          sortOrder: item.sortOrder,
          sourceEstimateItemId: (item as any).sourceEstimateItemId ?? null,
          // Pre-0143 lines were saved false; a missing value (column not there
          // yet) also means "not marked up", matching how they were totalled.
          applyGlobalMarkup: (item as any).applyGlobalMarkup === true,
        }))
      );

      if (allowanceItems.length > 0) setAllowancesCollapsed(false);
    }
  }, [existingCostLines, isEditMode]);

  useEffect(() => {
    if (existingVariationBills.length > 0 && isEditMode) {
      setSelectedBillIds(existingVariationBills.map((vb: any) => vb.billId));
      setBillsCollapsed(false);
    }
  }, [existingVariationBills, isEditMode]);

  useEffect(() => {
    if (existingVariationTimesheets.length > 0 && isEditMode) {
      setSelectedTimesheetIds(existingVariationTimesheets.map((vt: any) => vt.timesheetId));
      setLabourCollapsed(false);
    }
  }, [existingVariationTimesheets, isEditMode]);

  // ── Unsaved-changes tracking ──────────────────────────────────────────────
  // Cost lines, allowance lines, the bill/labour selections and the global
  // markup all live in local state until Save, so react-hook-form's isDirty
  // only sees half the page. Snapshotting the local half and comparing is
  // cheaper than threading a setDirty() through every mutation, and it cannot
  // drift out of step with a handler someone adds later.
  const localSnapshot = JSON.stringify({
    costLines,
    allowanceLines,
    selectedBillIds: [...selectedBillIds].sort(),
    selectedTimesheetIds: [...selectedTimesheetIds].sort(),
    globalMarkup,
  });
  // The baseline is what the page looked like once loading settled. It used to
  // be taken in the same commit as the effects that copy the server data into
  // local state — before their setState calls had rendered — so it held the
  // EMPTY page, and every variation with a line, a bill or a markup read as
  // "dirty" the moment it opened ("Leave without saving?" on a plain Back).
  // Same fix as BillDetail: wait for the queries, then capture on a macrotask
  // so the hydration renders have landed. Each snapshot change before then
  // re-arms the timer. Saving leaves the page, so it is captured once.
  // State, not a ref, so capturing it re-renders isDirty.
  const [baseline, setBaseline] = useState<string | null>(null);
  const localSnapshotRef = useRef(localSnapshot);
  localSnapshotRef.current = localSnapshot;
  const hydrationSettled =
    isEditMode &&
    !!variation &&
    !variationLoading &&
    !costLinesFetching &&
    !variationBillsFetching &&
    !variationTimesheetsFetching;
  useEffect(() => {
    if (!hydrationSettled || baseline !== null) return;
    const timer = setTimeout(() => setBaseline(localSnapshotRef.current), 0);
    return () => clearTimeout(timer);
  }, [hydrationSettled, baseline, localSnapshot]);

  /** Open while asking whether to discard unsaved work on the way out. */
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  const isDirty =
    !isLocked &&
    (form.formState.isDirty || (isEditMode && baseline !== null && baseline !== localSnapshot));

  // Browser-level guard for a reload or a closed tab. The in-app guard lives
  // in handleCancel.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (!isEditMode && projects.length > 0) {
      const projectIdToUse = projectIdFromParams || projects[0]?.id;
      if (projectIdToUse) {
        form.setValue("projectId", projectIdToUse);
        form.setValue("variationNumber", "Auto-generated");
      }
    }
  }, [projects, isEditMode, form, projectIdFromParams]);

  // Apply saved cost-line column preferences once (merge with defaults so new
  // columns appear and removed columns drop out gracefully).
  useEffect(() => {
    if (lastAppliedColumnsRef.current !== null) return;
    if (columnPreferences === undefined && !columnPreferencesError) return;

    const prefs = columnPreferences?.preferences;
    if (prefs?.columns) {
      lastAppliedColumnsRef.current = JSON.stringify(prefs);
      const saved = prefs.columns as VariationColumnConfig[];
      const savedIds = new Set(saved.map((c) => c.id));
      const merged: VariationColumnConfig[] = [];
      saved.forEach((sc) => {
        const def = DEFAULT_VARIATION_COLUMNS.find((d) => d.id === sc.id);
        if (def) merged.push({ ...def, visible: sc.visible, widthPx: sc.widthPx });
      });
      DEFAULT_VARIATION_COLUMNS.forEach((def) => {
        if (!savedIds.has(def.id)) merged.push({ ...def });
      });
      if (merged.length > 0) setColumns(merged);
    } else {
      lastAppliedColumnsRef.current = "none";
    }
    setColumnsLoaded(true);
  }, [columnPreferences, columnPreferencesError]);

  // Debounced auto-save of column preferences after user changes (not while resizing).
  useEffect(() => {
    if (!hasUserModifiedColumnsRef.current) return;
    if (columnsLoaded && !resizingColumn) {
      const timer = setTimeout(() => {
        saveColumnPreferencesMutation.mutate(columns);
      }, 1000);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, columnsLoaded, resizingColumn]);

  // ── Helpers ───────────────────────────────────────────────────────────────

  const getUserName = (userId: string) => {
    const u = users.find((usr: any) => usr.id === userId);
    return u ? `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email || userId : userId;
  };

  const getSelectedBills = () => projectBills.filter((b: any) => selectedBillIds.includes(b.id));
  const getSelectedTimesheets = () => projectTimesheets.filter((t: any) => selectedTimesheetIds.includes(t.id));



  // ── Allowance line handlers ────────────────────────────────────────────────

  const addAllowanceLine = (prefill?: { description?: string; amount?: number }) => {
    setAllowanceLines([
      ...allowanceLines,
      { description: prefill?.description ?? "", amount: prefill?.amount ?? 0, taxable: true, sortOrder: allowanceLines.length, applyGlobalMarkup: true },
    ]);
  };

  // Lines from the Import Allowances picker: each remembers its allowance so
  // the same one can't be imported twice (here or onto another variation).
  const importAllowanceLines = (
    lines: Array<{ description: string; amount: number; sourceEstimateItemId: string }>,
  ) => {
    const have = new Set(allowanceLines.map((l) => l.sourceEstimateItemId).filter(Boolean));
    const fresh = lines.filter((l) => !have.has(l.sourceEstimateItemId));
    if (fresh.length === 0) return;
    setAllowanceLines([
      ...allowanceLines,
      ...fresh.map((l, i) => ({
        description: l.description,
        amount: l.amount,
        taxable: true,
        sortOrder: allowanceLines.length + i,
        sourceEstimateItemId: l.sourceEstimateItemId,
        applyGlobalMarkup: true,
      })),
    ]);
    setAllowancesCollapsed(false);
  };

  const updateAllowanceLine = (index: number, field: keyof AllowanceLine, value: any) => {
    const updated = [...allowanceLines];
    updated[index] = { ...updated[index], [field]: value };
    setAllowanceLines(updated);
  };

  const deleteAllowanceLine = (index: number) => {
    setAllowanceLines(allowanceLines.filter((_, i) => i !== index));
  };

  // ── Cost line mutations ───────────────────────────────────────────────────

  const getCostLineAmountExTax = (line: CostLine) => {
    const markup = (line.markupPercent ?? 0) / 100;
    return line.quantity * line.unitCostExTax * (1 + markup);
  };

  const addCostLine = () => {
    setCostLines([
      ...costLines,
      { name: "", description: "", type: "Material", unitType: "each", costCode: "", quantity: 1, unitCostExTax: 0, markupPercent: null, taxable: true, sortOrder: costLines.length, showInPdf: true },
    ]);
  };

  const updateCostLine = (index: number, field: keyof CostLine, value: any) => {
    const updated = [...costLines];
    updated[index] = { ...updated[index], [field]: value };
    setCostLines(updated);
  };

  const deleteCostLine = (index: number) => {
    setCostLines(costLines.filter((_, i) => i !== index));
  };

  // ── Cost-line column handlers (resize / reorder / visibility) ──────────────

  const toggleColumn = (columnId: string) => {
    hasUserModifiedColumnsRef.current = true;
    setColumns((prev) =>
      prev.map((c) => (c.id === columnId ? { ...c, visible: !c.visible } : c)),
    );
  };

  const moveColumnUp = (columnId: string) => {
    hasUserModifiedColumnsRef.current = true;
    setColumns((prev) => {
      const i = prev.findIndex((c) => c.id === columnId);
      if (i > 0) {
        const next = [...prev];
        [next[i - 1], next[i]] = [next[i], next[i - 1]];
        return next;
      }
      return prev;
    });
  };

  const moveColumnDown = (columnId: string) => {
    hasUserModifiedColumnsRef.current = true;
    setColumns((prev) => {
      const i = prev.findIndex((c) => c.id === columnId);
      if (i < prev.length - 1) {
        const next = [...prev];
        [next[i + 1], next[i]] = [next[i], next[i + 1]];
        return next;
      }
      return prev;
    });
  };

  const handleColumnResizeStart = (e: React.MouseEvent, columnId: string) => {
    e.preventDefault();
    const currentWidth = columns.find((c) => c.id === columnId)?.widthPx || 100;
    setResizingColumn(columnId);
    setResizeStartX(e.clientX);
    setResizeStartWidth(currentWidth);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  };

  useEffect(() => {
    if (!resizingColumn) return;
    const handleMouseMove = (e: MouseEvent) => {
      const diff = e.clientX - resizeStartX;
      const newWidth = Math.min(
        VARIATION_COL_MAX,
        Math.max(VARIATION_COL_MIN, resizeStartWidth + diff),
      );
      setColumns((prev) =>
        prev.map((c) => (c.id === resizingColumn ? { ...c, widthPx: newWidth } : c)),
      );
    };
    const handleMouseUp = () => {
      hasUserModifiedColumnsRef.current = true;
      setResizingColumn(null);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [resizingColumn, resizeStartX, resizeStartWidth]);

  // ── Inc/Ex unit cost helpers (GST 10%; only unitCostExTax is persisted) ────

  const getUnitCostIncTax = (line: CostLine) =>
    line.taxable
      ? Math.round(line.unitCostExTax * 1.1 * 100) / 100
      : line.unitCostExTax;

  const setUnitCostFromInc = (index: number, incVal: number) => {
    const line = costLines[index];
    const ex = line.taxable ? Math.round((incVal / 1.1) * 100) / 100 : incVal;
    updateCostLine(index, "unitCostExTax", ex);
  };

  // Fade at the clipped edge of the cost table, hidden once you reach the end.
  // Measured rather than assumed: the table is only wider than its container
  // when enough columns are visible.
  const costScrollRef = useRef<HTMLDivElement | null>(null);
  const [costScrollAtEnd, setCostScrollAtEnd] = useState(true);
  const updateCostScrollEnd = () => {
    const el = costScrollRef.current;
    if (!el) return;
    // 1px of slack: fractional widths mean scrollLeft rarely lands exactly.
    setCostScrollAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 1);
  };
  useEffect(() => {
    updateCostScrollEnd();
    const el = costScrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateCostScrollEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, [costLines.length, columns]);

  /** Every editable grid cell wears the same skin: no border at rest, a soft
   *  plum wash and ring on focus. A bordered box per cell turned the grid into
   *  a wall of outlines. */
  const CELL =
    "h-7 w-full px-1.5 rounded-sm border-0 bg-transparent shadow-none " +
    "focus-visible:ring-1 focus-visible:ring-primary/40 focus-visible:bg-primary/[0.04] transition-colors";

  const renderCostLineCell = (columnId: string, line: CostLine, index: number) => {
    // An approved variation reads as a document: the typed-in columns show
    // their value as text (no inputs, pickers or "Item name" placeholders).
    // The derived columns (amounts) fall through to the same code as the
    // editable grid, so every figure on screen is the one the page already
    // computes — nothing is recalculated for the read-only view.
    if (isLocked) {
      const text = (v: React.ReactNode, cls = "doc-cell") => (
        <span className={cn("px-1.5 w-full truncate", cls)} data-testid={`text-${columnId}-${index}`}>{v}</span>
      );
      const dash = <span className="text-muted-foreground/60">—</span>;
      switch (columnId) {
        case "type":
          return <span className={cn("inline-flex items-center rounded px-1.5 py-0.5 text-data font-medium mx-1", VARIATION_TYPE_COLORS[line.type] || VARIATION_TYPE_COLORS.Material)}>{line.type}</span>;
        case "name":
          return text(line.name || dash, cn("doc-cell-name", !line.showInPdf && "line-through"));
        case "description":
          return text(line.description || dash, "doc-cell-muted");
        case "costCode":
          return text(line.costCode ? (costCodeLabels[line.costCode] || line.costCode) : dash, "doc-cell-muted");
        case "qty":
          return text(line.quantity, "money");
        case "unit":
          return text(line.unitType || dash, "doc-cell-muted");
        case "unitCostExTax":
          return text(formatCurrency(line.unitCostExTax || 0), "money");
        case "unitCostIncTax":
          return text(formatCurrency(getUnitCostIncTax(line)), "money");
        case "markup":
          return text(line.markupPercent != null ? `${line.markupPercent}%` : dash, "money");
        case "visible":
          return line.showInPdf
            ? <Eye className="h-3.5 w-3.5 mx-auto text-muted-foreground" aria-label="Shown on the document" />
            : <EyeOff className="h-3.5 w-3.5 mx-auto text-muted-foreground/40" aria-label="Hidden from the document" />;
        // amtExTax / amtIncTax: identical in both modes — below.
      }
    }
    switch (columnId) {
      case "type":
        return (
          <Select value={line.type} onValueChange={(val) => updateCostLine(index, "type", val)}>
            <SelectTrigger className="h-6 text-xs border-0 bg-transparent shadow-none px-1 rounded-sm focus:ring-1 focus:ring-ring w-full">
              <span className={cn("inline-flex items-center rounded px-1.5 py-0.5 text-data font-medium", VARIATION_TYPE_COLORS[line.type] || VARIATION_TYPE_COLORS.Material)}>{line.type}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Material">Material</SelectItem>
              <SelectItem value="Labour">Labour</SelectItem>
              <SelectItem value="Subcontractor">Subcontractor</SelectItem>
              <SelectItem value="Fee">Fee</SelectItem>
            </SelectContent>
          </Select>
        );
      case "name":
        return (
          <Input
            value={line.name}
            onChange={(e) => updateCostLine(index, "name", e.target.value)}
            /* Muted to 40%: at full strength this hint read as a real row, so an
               empty grid looked like it was already full of items called
               "Item name". */
            placeholder="Item name"
            className={cn(CELL, "doc-cell-name placeholder:text-muted-foreground/40", !line.showInPdf && "line-through")}
            data-testid={`input-name-${index}`}
          />
        );
      case "description":
        return (
          <Input
            value={line.description}
            onChange={(e) => updateCostLine(index, "description", e.target.value)}
            className={cn(CELL, "doc-cell-muted")}
            data-testid={`input-description-${index}`}
          />
        );
      case "costCode":
        return (
          <CostCodeSelect
            value={line.costCode || ""}
            onValueChange={(val) => updateCostLine(index, "costCode", val)}
            allowNone
            triggerClassName={cn(CELL, "doc-cell-muted")}
            data-testid={`select-cost-code-${index}`}
          />
        );
      case "qty":
        return (
          <NumericInput
            value={line.quantity}
            onCommit={(v) => updateCostLine(index, "quantity", v ?? 0)}
            emptyValue={0}
            /* No min: a variation line may be a credit. A deduction is
               entered as a negative quantity or a negative rate, and the totals
               engine already expects it — shared/variationTotals.ts keeps
               negative lines out of the global-markup base so a credit is not
               marked up. The clamp was the only thing stopping it. */
            className={cn(CELL, "doc-cell text-right")}
            data-testid={`input-quantity-${index}`}
          />
        );
      case "unit":
        return (
          <Input
            value={line.unitType}
            onChange={(e) => updateCostLine(index, "unitType", e.target.value)}
            placeholder="each"
            className={cn(CELL, "doc-cell-muted placeholder:text-muted-foreground/40")}
            data-testid={`input-unit-type-${index}`}
          />
        );
      case "unitCostExTax":
        return (
          <NumericInput
            value={line.unitCostExTax}
            onCommit={(v) => updateCostLine(index, "unitCostExTax", v ?? 0)}
            emptyValue={0}
            /* No min: a variation line may be a credit. A deduction is
               entered as a negative quantity or a negative rate, and the totals
               engine already expects it — shared/variationTotals.ts keeps
               negative lines out of the global-markup base so a credit is not
               marked up. The clamp was the only thing stopping it. */
            className={cn(CELL, "doc-cell text-right")}
            data-testid={`input-unit-cost-${index}`}
          />
        );
      case "unitCostIncTax":
        return (
          <NumericInput
            value={getUnitCostIncTax(line)}
            onCommit={(v) => setUnitCostFromInc(index, v ?? 0)}
            emptyValue={0}
            /* No min: a variation line may be a credit. A deduction is
               entered as a negative quantity or a negative rate, and the totals
               engine already expects it — shared/variationTotals.ts keeps
               negative lines out of the global-markup base so a credit is not
               marked up. The clamp was the only thing stopping it. */
            className={cn(CELL, "doc-cell text-right")}
            data-testid={`input-unit-cost-inc-${index}`}
          />
        );
      case "markup":
        return (
          <NumericInput
            value={line.markupPercent ?? null}
            onCommit={(v) => updateCostLine(index, "markupPercent", v)}
            emptyValue={null}
            min={0}
            placeholder="0"
            className={cn(CELL, "doc-cell text-right placeholder:text-muted-foreground/40")}
            data-testid={`input-markup-${index}`}
          />
        );
      case "amtExTax": {
        const amtExTax = getCostLineAmountExTax(line);
        return (
          <span
            className={cn("money px-1.5 w-full", amtExTax === 0 ? "money-zero" : "money-figure")}
            data-testid={`text-amt-ex-tax-${index}`}
          >
            {formatCurrency(amtExTax)}
          </span>
        );
      }
      case "amtIncTax": {
        const amtExTax = getCostLineAmountExTax(line);
        const amtIncTax = line.taxable ? amtExTax * 1.1 : amtExTax;
        return (
          <span className="money doc-cell-muted px-1.5" data-testid={`text-amt-inc-tax-${index}`}>
            {formatCurrency(amtIncTax)}
          </span>
        );
      }
      case "visible":
        return (
          <button
            type="button"
            onClick={() => updateCostLine(index, "showInPdf", !line.showInPdf)}
            className={cn("h-6 w-6 flex items-center justify-center rounded-md hover-elevate active-elevate-2 mx-auto", line.showInPdf ? "text-muted-foreground" : "text-muted-foreground/40")}
            title={line.showInPdf ? "Visible in PDF — click to hide" : "Hidden from PDF — click to show"}
            data-testid={`button-toggle-visibility-${index}`}
          >
            {line.showInPdf ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
        );
      default:
        return null;
    }
  };

  // ── Financial calculations ─────────────────────────────────────────────────
  // Display totals go through shared/variationTotals — the same function the
  // server uses to persist subtotal/gstAmount/totalAmount — so the preview can
  // never drift from what gets saved. All amounts below are EX-GST dollars
  // unless noted; bills are stored inc-GST cents, timesheets ex-GST dollar
  // strings (see shared/money.ts).

  const calculateCostLinesSubtotal = () =>
    costLines.reduce((sum, item) => sum + getCostLineAmountExTax(item), 0);

  const calculateAllowancesTotal = () =>
    allowanceLines.reduce((sum, item) => sum + item.amount, 0);

  const calculateBillsTotal = () =>
    centsToDollars(
      getSelectedBills().reduce(
        (sum: number, b: any) =>
          sum +
          (typeof b.subtotal === "number" && typeof b.tax === "number" && b.subtotal + b.tax === b.total
            ? b.subtotal
            : exGstFromInc(b.total || 0)),
        0,
      ),
    );

  const calculateLabourTotal = () =>
    getSelectedTimesheets().reduce((sum: number, t: any) => sum + toNumber(t.total), 0);

  /** The document-level markup as a number. Empty or unparseable = none.
   *  parseFloat, not parseInt: a 12.5% margin must survive the round trip. */
  const globalMarkupValue = (): number => {
    const n = parseFloat(globalMarkup);
    return Number.isFinite(n) ? n : 0;
  };

  const calculateTotals = () =>
    computeVariationTotals({
      items: [
        ...costLines.map((line) => ({
          totalPrice: dollarsToCents(getCostLineAmountExTax(line)),
          taxable: line.taxable,
          itemType: "cost_line",
        })),
        // itemType matters here: allowances are excluded from the markup base
        // server-side, so omitting it would make this preview disagree with the
        // figure that actually gets saved.
        ...allowanceLines.map((line) => ({
          totalPrice: dollarsToCents(line.amount),
          taxable: line.taxable,
          itemType: "allowance",
          applyGlobalMarkup: line.applyGlobalMarkup,
        })),
      ],
      bills: getSelectedBills(),
      timesheets: getSelectedTimesheets(),
      // Without this the editor computed every figure as if the markup were
      // zero, while the server stored — and the PDF and client portal printed —
      // the marked-up total. The screen understated what the client received.
      globalMarkupPercent: globalMarkupValue(),
    });

  const calculateGlobalMarkupAmount = () => centsToDollars(calculateTotals().globalMarkupCents);
  const calculateSubtotal = () => centsToDollars(calculateTotals().subtotalCents);
  const calculateGST = () => centsToDollars(calculateTotals().gstCents);
  const calculateTotal = () => centsToDollars(calculateTotals().totalCents);

  // Canonical AUD formatter (shared/money.ts), fed dollars from the helpers above.
  const formatCurrency = (amount: number) => formatCents(dollarsToCents(amount));

  /** A signed variation is finished as a document: no preview, and the archive
   *  stands in for it. Keyed on the signature rather than the status, because a
   *  rejection is also signed. */
  const isSigned = !!(variation as any)?.clientSignedName;

  /** Send history — also what the activity feed reads. */
  const { data: variationSends = [] } = useQuery<any[]>({
    queryKey: ["/api/variations", effectiveVariationId, "sends"],
    enabled: !!effectiveVariationId && isEditMode,
  });
  /** The send the signature belongs to, falling back to the most recent for
   *  anything signed before signed_send_id existed. */
  const signedSend =
    variationSends.find((s: any) => s.id === (variation as any)?.signedSendId) ??
    variationSends[0];

  /** What became of the most recent email. The list is ordered newest first. */
  const latestDelivery = (variationSends[0] as any)?.delivery ?? null;

  /** The summary rows.
   *
   *  Component rows use `!== 0`, not `> 0`. A vendor credit makes the bills
   *  total negative; the old `> 0` test hid the row while the value still
   *  landed in Subtotal, so the summary genuinely did not add up. */
  const summaryRows: MoneyRow[] = (() => {
    const totals = calculateTotals();
    const bills = calculateBillsTotal();
    const labour = calculateLabourTotal();
    const allowances = calculateAllowancesTotal();
    return [
      { label: "Cost lines", cents: dollarsToCents(calculateCostLinesSubtotal()) },
      {
        label: `Bills (${selectedBillIds.length})`,
        cents: dollarsToCents(bills),
        tone: bills < 0 ? "negative" : "normal",
        hidden: bills === 0,
      },
      {
        label: `Labour (${selectedTimesheetIds.length})`,
        cents: dollarsToCents(labour),
        tone: labour < 0 ? "negative" : "normal",
        hidden: labour === 0,
      },
      {
        label: `Allowances (${allowanceLines.length})`,
        cents: dollarsToCents(allowances),
        tone: allowances < 0 ? "negative" : "normal",
        hidden: allowances === 0,
      },
      {
        label: "Global markup",
        cents: totals.globalMarkupCents,
        testId: "text-global-markup-amount",
        // The percentage input sits with the figure it drives.
        // A bordered box on a summary row read as a form field dropped into a
        // statement. Borderless until you touch it: it looks like the figure it
        // is, and still says "editable" on hover.
        adornment: (
          <span className="inline-flex items-baseline -ml-1">
            <Input
              type="number"
              min="0"
              step="0.5"
              placeholder="0"
              value={globalMarkup}
              onChange={(e) => setGlobalMarkup(e.target.value)}
              onFocus={(e) => e.target.select()}
              className="h-5 w-9 px-0 text-body-sm text-right tabular-nums bg-transparent border-0 border-b border-dashed border-border shadow-none rounded-none focus-visible:ring-0 focus-visible:border-primary hover:border-muted-foreground/50 transition-colors"
              data-testid="input-global-markup"
            />
            <span className="text-body-sm text-muted-foreground">%</span>
          </span>
        ),
      },
      { label: "Subtotal ex GST", cents: totals.subtotalCents, tone: "strong", rule: true, testId: "text-subtotal" },
      { label: "GST (10%)", cents: totals.gstCents, testId: "text-gst" },
    ];
  })();

  /** The figures in the header strip. Markup only appears when there is one —
   *  a "Global markup $0.00" column on every variation is noise. */
  const headerStrip = (() => {
    const totals = calculateTotals();
    const items = [
      { label: "Cost lines", value: formatCurrency(calculateCostLinesSubtotal()) },
    ];
    if (totals.globalMarkupCents !== 0) {
      items.push({
        label: `Global markup ${globalMarkupValue()}%`,
        value: formatCents(totals.globalMarkupCents),
      });
    }
    items.push(
      { label: "Subtotal ex GST", value: formatCents(totals.subtotalCents) },
      { label: "GST (10%)", value: formatCents(totals.gstCents) },
    );
    return items;
  })();

  // ── Save bills/timesheets helper ──────────────────────────────────────────

  const saveBillsAndTimesheets = async (varId: string) => {
    await apiRequest(`/api/variations/${varId}/bills`, "POST", { billIds: selectedBillIds });
    await apiRequest(`/api/variations/${varId}/timesheets`, "POST", { timesheetIds: selectedTimesheetIds });
  };

  // ── Mutations ─────────────────────────────────────────────────────────────

  const createMutation = useMutation({
    mutationFn: async (data: VariationFormData) => {
      const variationData = {
        ...data,
        approvalDeadline: data.approvalDeadline || undefined,
        daysChanged: data.daysChanged || undefined,
        globalMarkupPercent: globalMarkup === "" ? null : globalMarkupValue(),
        // subtotal/gstAmount/totalAmount/paidAmount/balanceAmount are
        // server-maintained — recomputed from items/bills/timesheets on every
        // write and from invoice payments; never sent from the client.
      };

      const newVariation = await apiRequest("/api/variations", "POST", variationData) as Variation;

      for (let i = 0; i < costLines.length; i++) {
        const item = costLines[i];
        // unitPrice/totalPrice are derived server-side from the cost inputs.
        await apiRequest(`/api/variations/${newVariation.id}/items`, "POST", {
          variationId: newVariation.id,
          name: item.name || null,
          description: item.description,
          type: item.type,
          unitType: item.unitType,
          costCode: item.costCode || null,
          quantity: item.quantity,
          unitCostExTax: item.unitCostExTax,
          markupPercent: item.markupPercent ?? null,
          taxable: item.taxable,
          sortOrder: i,
          itemType: "cost_line",
          showInPdf: item.showInPdf,
        });
      }

      for (let i = 0; i < allowanceLines.length; i++) {
        const item = allowanceLines[i];
        await apiRequest(`/api/variations/${newVariation.id}/items`, "POST", {
          variationId: newVariation.id,
          description: item.description,
          quantity: 1,
          unitPrice: dollarsToCents(item.amount),
          totalPrice: dollarsToCents(item.amount),
          taxable: item.taxable,
          sortOrder: i,
          itemType: "allowance",
          sourceEstimateItemId: item.sourceEstimateItemId ?? null,
          applyGlobalMarkup: item.applyGlobalMarkup,
        });
      }

      await saveBillsAndTimesheets(newVariation.id);
      return newVariation;
    },
    onSuccess: (newVariation) => {
      queryClient.invalidateQueries({ queryKey: ["/api/variations"] });
      // The allowances list carries where each allowance is used (and locks).
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${newVariation.projectId}/allowances`] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", newVariation.projectId, "allowances"] });
      toast({ title: "Success", description: "Variation created successfully" });
      if (user?.id) {
        logActivity({
          projectId: newVariation.projectId,
          userId: user.id,
          activityType: "variation",
          action: "created",
          description: `created variation '${newVariation.name}'`,
          entityId: newVariation.id,
          entityName: newVariation.name,
          metadata: {},
        });
      }
      goToVariationList();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to create variation", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (data: VariationFormData) => {
      const variationData = {
        ...data,
        approvalDeadline: data.approvalDeadline || undefined,
        daysChanged: data.daysChanged || undefined,
        globalMarkupPercent: globalMarkup === "" ? null : globalMarkupValue(),
        // Money totals + paid/balance are server-maintained; see createMutation.
      };

      const updatedVariation = await apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", variationData) as Variation;

      const existingCostLineItems = existingCostLines.filter((item) => (item as any).itemType !== "allowance");
      const existingAllowanceItems = existingCostLines.filter((item) => (item as any).itemType === "allowance");

      // Delete removed cost lines
      const existingCostIds = existingCostLineItems.map((item) => item.id);
      const currentCostIds = costLines.map((item) => item.id).filter(Boolean);
      for (const itemId of existingCostIds.filter((id) => !currentCostIds.includes(id))) {
        await apiRequest(`/api/variation-items/${itemId}`, "DELETE");
      }

      // Delete removed allowance lines
      const existingAllowanceIds = existingAllowanceItems.map((item) => item.id);
      const currentAllowanceIds = allowanceLines.map((item) => item.id).filter(Boolean);
      for (const itemId of existingAllowanceIds.filter((id) => !currentAllowanceIds.includes(id))) {
        await apiRequest(`/api/variation-items/${itemId}`, "DELETE");
      }

      // Save cost lines (unitPrice/totalPrice derived server-side)
      for (let i = 0; i < costLines.length; i++) {
        const item = costLines[i];
        const itemData = {
          variationId: effectiveVariationId,
          name: item.name || null,
          description: item.description,
          type: item.type,
          unitType: item.unitType,
          costCode: item.costCode || null,
          quantity: item.quantity,
          unitCostExTax: item.unitCostExTax,
          markupPercent: item.markupPercent ?? null,
          taxable: item.taxable,
          sortOrder: i,
          itemType: "cost_line",
          showInPdf: item.showInPdf,
        };
        if (item.id) {
          await apiRequest(`/api/variation-items/${item.id}`, "PATCH", itemData);
        } else {
          await apiRequest(`/api/variations/${effectiveVariationId}/items`, "POST", itemData);
        }
      }

      // Save allowance lines
      for (let i = 0; i < allowanceLines.length; i++) {
        const item = allowanceLines[i];
        const itemData = {
          variationId: effectiveVariationId,
          description: item.description,
          quantity: 1,
          unitPrice: dollarsToCents(item.amount),
          totalPrice: dollarsToCents(item.amount),
          taxable: item.taxable,
          sortOrder: i,
          itemType: "allowance",
          sourceEstimateItemId: item.sourceEstimateItemId ?? null,
          applyGlobalMarkup: item.applyGlobalMarkup,
        };
        if (item.id) {
          await apiRequest(`/api/variation-items/${item.id}`, "PATCH", itemData);
        } else {
          await apiRequest(`/api/variations/${effectiveVariationId}/items`, "POST", itemData);
        }
      }

      await saveBillsAndTimesheets(effectiveVariationId!);
      return updatedVariation;
    },
    onSuccess: (updatedVariation) => {
      queryClient.invalidateQueries({ queryKey: ["/api/variations"] });
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${updatedVariation.projectId ?? watchedProjectId}/allowances`] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", updatedVariation.projectId ?? watchedProjectId, "allowances"] });
      queryClient.invalidateQueries({ queryKey: [`/api/variations/${effectiveVariationId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/variations/${effectiveVariationId}/items`] });
      queryClient.invalidateQueries({ queryKey: [`/api/variations/${effectiveVariationId}/bills`] });
      queryClient.invalidateQueries({ queryKey: [`/api/variations/${effectiveVariationId}/timesheets`] });
      toast({ title: "Success", description: "Variation updated successfully" });
      if (user?.id) {
        logActivity({
          projectId: updatedVariation.projectId,
          userId: user.id,
          activityType: "variation",
          action: "updated",
          description: `updated variation '${updatedVariation.name}'`,
          entityId: updatedVariation.id,
          entityName: updatedVariation.name,
          metadata: {},
        });
      }
      if (editUnlocked && updatedVariation.status === "pending") {
        // Edited after sending: stay on it, lock it again, and ask about
        // sending the new version rather than dropping you on the list with
        // the client still holding the old one.
        setEditUnlocked(false);
        setBaseline(null);
        setResendPromptOpen(true);
        return;
      }
      goToVariationList();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to update variation", variant: "destructive" });
    },
  });

  const moveToActionMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", { status: "action" });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === "string" && (query.queryKey[0] as string).startsWith("/api/variations") });
      queryClient.invalidateQueries({ queryKey: ["/api/invoice-variations/by-project"] });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      queryClient.invalidateQueries({ predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "/api/projects" });
      toast({ title: "Success", description: "Variation moved to Action" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to move variation to Action", variant: "destructive" });
    },
  });

  const sendForApprovalMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", { status: "pending" });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === "string" && (query.queryKey[0] as string).startsWith("/api/variations") });
      queryClient.invalidateQueries({ queryKey: ["/api/invoice-variations/by-project"] });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      queryClient.invalidateQueries({ predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "/api/projects" });
      toast({ title: "Success", description: "Variation sent for approval" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to send variation for approval", variant: "destructive" });
    },
  });

  const approveMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", {
        status: "approved",
        approvedBy: user?.id || "unknown-user",
        approvedDate: new Date().toISOString(),
      });
    },
    onSuccess: (approvedVariation) => {
      queryClient.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === "string" && (query.queryKey[0] as string).startsWith("/api/variations") });
      queryClient.invalidateQueries({ queryKey: ["/api/invoice-variations/by-project"] });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      queryClient.invalidateQueries({ predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "/api/projects" });
      setApproveDialogOpen(false);
      toast({ title: "Variation approved", description: "Variation approved successfully" });
      // T005: Show EOT toast if project end date was extended
      if (approvedVariation.scheduleExtended) {
        const { days, newEndDate } = approvedVariation.scheduleExtended;
        const formatted = new Date(newEndDate).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
        toast({ title: "Project end date extended", description: `Extended by ${days} working day${days !== 1 ? "s" : ""} to ${formatted}` });
      }
      if (user?.id) {
        logActivity({
          projectId: approvedVariation.projectId,
          userId: user.id,
          activityType: "variation",
          action: "approved",
          description: `approved variation '${approvedVariation.name}'`,
          entityId: approvedVariation.id,
          entityName: approvedVariation.name,
          metadata: {},
        });
      }
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to approve variation", variant: "destructive" });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async (reason: string) => {
      return await apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", {
        status: "rejected",
        rejectionReason: reason,
      });
    },
    onSuccess: (rejectedVariation) => {
      queryClient.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === "string" && (query.queryKey[0] as string).startsWith("/api/variations") });
      queryClient.invalidateQueries({ queryKey: ["/api/invoice-variations/by-project"] });
      queryClient.invalidateQueries({ queryKey: ["/api/client-invoices"] });
      queryClient.invalidateQueries({ predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "/api/projects" });
      setRejectDialogOpen(false);
      setRejectReason("");
      toast({ title: "Success", description: "Variation rejected" });
      if (user?.id) {
        logActivity({
          projectId: rejectedVariation.projectId,
          userId: user.id,
          activityType: "variation",
          action: "rejected",
          description: `rejected variation '${rejectedVariation.name}'`,
          entityId: rejectedVariation.id,
          entityName: rejectedVariation.name,
          metadata: {},
        });
      }
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to reject variation", variant: "destructive" });
    },
  });

  /**
   * Duplicate for revision.
   *
   * Navigates to the copy rather than staying put: the whole point is to keep
   * working on the new one, and leaving you on the original is how you end up
   * editing the wrong document.
   */
  /** Shared by both doors into duplication — the kebab and the reject dialog. */
  const onDuplicated = (copy: any) => {
    queryClient.invalidateQueries({
      predicate: (query) =>
        typeof query.queryKey[0] === "string" && (query.queryKey[0] as string).startsWith("/api/variations"),
    });
    queryClient.invalidateQueries({
      predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "/api/projects",
    });
    setRejectDialogOpen(false);
    setRejectReason("");

    // Say what moved. A silent duplicate that quietly took the bills off the
    // original is the kind of thing you only discover at invoicing time.
    const moved = [
      copy?.movedBills ? `${copy.movedBills} bill${copy.movedBills === 1 ? "" : "s"}` : null,
      copy?.movedTimesheets ? `${copy.movedTimesheets} timesheet${copy.movedTimesheets === 1 ? "" : "s"}` : null,
    ].filter(Boolean);
    toast({
      title: `${copy?.variationNumber ?? "Variation"} created`,
      description: moved.length
        ? `${moved.join(" and ")} moved across from ${copy?.duplicatedFrom?.variationNumber ?? "the original"}.`
        : "A draft copy you can re-price and send again.",
    });

    // Go to the copy. The point is to keep working on it, and leaving you on
    // the original is how you end up editing the wrong document.
    setLocation(
      projectIdFromParams
        ? `/projects/${projectIdFromParams}/variations/${copy.id}`
        : `/variations/${copy.id}`,
    );
  };

  const duplicateMutation = useMutation({
    mutationFn: async () => apiRequest(`/api/variations/${effectiveVariationId}/duplicate`, "POST", {}),
    onSuccess: onDuplicated,
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to duplicate variation", variant: "destructive" });
    },
  });

  /**
   * Reject, then duplicate — in that order, and the order matters.
   *
   * The server only moves bills and timesheets out of a *rejected* variation.
   * Duplicating first would leave the costs on the original and hand back an
   * empty revision, which is the bug this button exists to avoid.
   */
  const rejectAndReviseMutation = useMutation({
    mutationFn: async (reason: string) => {
      await apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", {
        status: "rejected",
        rejectionReason: reason,
      });
      return apiRequest(`/api/variations/${effectiveVariationId}/duplicate`, "POST", {});
    },
    onSuccess: onDuplicated,
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to duplicate for revision",
        variant: "destructive",
      });
    },
  });

  /** The copy is made from the saved record, so unsaved edits would not reach
   *  it. Say so rather than quietly dropping them. */
  const handleDuplicate = () => {
    if (
      isDirty &&
      !window.confirm(
        "You have unsaved changes. The copy is made from the last saved version, so those changes won't be included. Duplicate anyway?",
      )
    ) {
      return;
    }
    duplicateMutation.mutate();
  };

  // T002: Attachment upload handler
  const handleUploadAttachment = async (file: File) => {
    if (!effectiveVariationId) return;
    setUploadingAttachment(true);
    try {
      // Request presigned URL
      const urlRes = await apiRequest("/api/uploads/request-url", "POST", {
        name: file.name,
        size: file.size,
        contentType: file.type,
      });
      const { uploadURL, objectPath } = urlRes;

      // Upload to object storage
      await fetch(uploadURL, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type },
      });

      const newAttachment = {
        name: file.name,
        url: objectPath,
        size: file.size,
        type: file.type,
      };

      const updated = [...attachments, newAttachment];
      setAttachments(updated);

      // Persist to variation
      await apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", {
        attachments: updated,
      });
      queryClient.invalidateQueries({ queryKey: [`/api/variations/${effectiveVariationId}`] });
      toast({ title: "File uploaded", description: file.name });
    } catch (err) {
      toast({ title: "Upload failed", description: "Failed to upload file", variant: "destructive" });
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleDeleteAttachment = async (index: number) => {
    if (!effectiveVariationId) return;
    const updated = attachments.filter((_, i) => i !== index);
    setAttachments(updated);
    await apiRequest(`/api/variations/${effectiveVariationId}`, "PATCH", { attachments: updated });
    queryClient.invalidateQueries({ queryKey: [`/api/variations/${effectiveVariationId}`] });
  };

  // T003: Download PDF
  const handleDownloadPdf = async () => {
    setPdfGenerating(true);
    try {
      const blob = await pdf(
        <VariationDocument
          variation={variation as any}
          items={existingCostLines}
          bills={existingVariationBills}
          labourTotalCents={dollarsToCents(calculateLabourTotal())}
          company={companyInfo}
          project={projects.find((p) => p.id === form.watch("projectId")) as any}
          /* Morada plum. The fallback used to differ per call site — violet
             here, Tailwind blue inside VariationDocument, Figma lavender in the
             portal — so an unbranded company got a different colour in each. */
          brandColor={companySettings?.brandColor || "#87749A"}
          documentStyle={varDocStyle}
          logoUrl={varLogoUrl}
          originalContractCents={originalContractCents}
          currentContractCents={currentContractCents}
          revisedContractCents={revisedContractCents}
          revisedIsAgreed={revisedIsAgreed}
          columns={docColumns ?? undefined}
          costCodeLabels={costCodeLabels}
        />
      ).toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `variation-${variation?.variationNumber || "export"}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast({ title: "PDF generation failed", variant: "destructive" });
    } finally {
      setPdfGenerating(false);
    }
  };

  // T003: Open send modal (pre-fill and get portal token)
  const handleOpenSendModal = async () => {
    if (!effectiveVariationId) return;
    try {
      const res = await apiRequest(`/api/variations/${effectiveVariationId}/portal-token`, "POST", {});
      const { portalUrl } = res;
      const fullUrl = `${window.location.origin}${portalUrl}`;
      setSendSubject(`Variation ${variation?.variationNumber || ""} — ${variation?.name || ""}`);
      setSendBody(`Hi,\n\nPlease review the variation below.\n\nYou can view and approve it online at:\n${fullUrl}\n\nKind regards,\n${user?.firstName || ""} ${user?.lastName || ""}`);
      setSendModalOpen(true);
    } catch {
      toast({ title: "Failed to prepare email", variant: "destructive" });
    }
  };

  // "Chase" from the dashboard's Variations Pending widget lands here with
  // ?chase=1: open the usual Send-to-client email once the variation has
  // loaded (nothing is sent until they press Send). Only for one already sent.
  const chaseOpened = useRef(false);
  useEffect(() => {
    if (chaseOpened.current || !variation || !effectiveVariationId) return;
    if (new URLSearchParams(window.location.search).get("chase") !== "1") return;
    chaseOpened.current = true;
    void handleOpenSendModal();
  }, [variation, effectiveVariationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const onSubmit = (data: VariationFormData) => {
    if (isEditMode) {
      updateMutation.mutate(data);
    } else {
      createMutation.mutate(data);
    }
  };

  /**
   * Back to the list, no questions asked.
   *
   * Kept separate from handleCancel because a SAVE ends here too, and running
   * the unsaved-changes guard after a successful save asked "leave without
   * saving?" about changes that had just been saved — and answering Cancel
   * stranded you on a page that looked dirty but was not.
   */
  const goToVariationList = () => {
    if (projectIdFromParams) {
      setLocation(`/projects/${projectIdFromParams}/variations`);
    } else {
      setLocation("/variations");
    }
  };

  const handleCancel = () => {
    // Leaving with work in progress is the one case that should still ask. In
    // the app's own dialog rather than the browser's — window.confirm renders
    // as "app.moradaco.com.au says", which reads like the site has gone wrong.
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    goToVariationList();
  };

  if (variationLoading) {
    // A skeleton of the real layout, not a centred spinner. Neon sits in
    // us-east-1 and the app is used from Australia, so this is on screen for a
    // noticeable beat — long enough that a blank page reads as a failure.
    return (
      <div className="flex h-full flex-col" data-testid="loading-skeleton">
        <div className="mx-3 mt-3 rounded-[10px] border border-border bg-card overflow-hidden">
          <div className="h-11 px-3.5 flex items-center gap-2.5 border-b border-border/60">
            <div className="h-4 w-28 rounded bg-muted animate-pulse" />
            <div className="h-4 w-14 rounded-full bg-muted animate-pulse" />
            <span className="flex-1" />
            <div className="h-7 w-24 rounded-md bg-muted animate-pulse" />
          </div>
          <div className="px-3.5 py-2.5 flex items-end gap-9">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <div className="h-2 w-16 rounded bg-muted animate-pulse" />
                <div className="h-4 w-20 rounded bg-muted animate-pulse" />
              </div>
            ))}
            <span className="flex-1" />
            <div className="h-7 w-28 rounded bg-muted animate-pulse" />
          </div>
        </div>
        <div className="mx-3 mt-3 space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-[10px] border border-border bg-card overflow-hidden">
              <div className="h-10 px-3.5 flex items-center gap-2.5 border-b border-border/60">
                <div className="h-4 w-1 rounded-sm bg-muted animate-pulse" />
                <div className="h-2.5 w-24 rounded bg-muted animate-pulse" />
              </div>
              <div className="p-4 space-y-2.5">
                <div className="h-3 w-full rounded bg-muted animate-pulse" />
                <div className="h-3 w-4/5 rounded bg-muted animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const projectName = projects.find((p) => p.id === form.watch("projectId"))?.name || "";

  // ── Compact label ─────────────────────────────────────────────────────────
  const FieldLabel = ({ children }: { children: React.ReactNode }) => (
    <div className={labelCls}>{children}</div>
  );

  return (
    <div className="flex h-full flex-col" data-testid="page-variation-detail">

      {/* ── Header ── */}
      {/* Shared detail frame: header and cards share one 1280px column. */}
      <DetailFrame
        data-testid="variation-frame"
        header={
          <>
        <DocumentHeader
          onBack={handleCancel}
          title={isEditMode ? form.watch("variationNumber") : "New Variation"}
          status={
            isEditMode && variation?.status ? (
              /* Bare "action" isn't a known StatusBadge status — force the action tone. */
              <StatusBadge
                status={variation.status}
                tone={variation.status === "action" ? "action" : undefined}
              />
            ) : undefined
          }
          strip={headerStrip}
          headline={{ label: "Total inc GST", value: formatCurrency(calculateTotal()) }}
          data-testid="header-variation"
          actions={
          <>
            {isEditMode && variationLoading && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
            {/* Preview sits beside Save rather than in the overflow menu: it is
                the thing you reach for repeatedly while drafting, not a
                once-per-document action.

                It disappears once the client has signed. A preview renders the
                variation AS IT IS NOW, which is not necessarily what was
                signed — so after a signature it is not merely redundant, it is
                misleading. The archived document takes its place below. */}
            {isEditMode && !isSigned && (
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className="h-7 px-2.5 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1 whitespace-nowrap"
                data-testid="button-preview-variation"
              >
                <Eye className="w-3 h-3" />
                <span>Preview</span>
              </button>
            )}
            {/* Only decisions stay as buttons — approving, rejecting, sending
                for approval. The document verbs (preview, PDF, send, move to
                action) live in the overflow menu beside Save. */}
            {isEditMode && variation?.status === "action" && (
              <button
                type="button"
                onClick={() => sendForApprovalMutation.mutate()}
                disabled={sendForApprovalMutation.isPending}
                className="h-7 px-2.5 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-1 whitespace-nowrap"
                data-testid="button-send-for-approval"
              >
                {sendForApprovalMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                <span>Send for Approval</span>
              </button>
            )}
            {isApproved && (
              <button
                type="button"
                onClick={() => setRejectDialogOpen(true)}
                disabled={rejectMutation.isPending}
                className="h-7 px-2.5 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1 whitespace-nowrap"
                data-testid="button-reject-approved"
              >
                <X className="w-3 h-3" />
                <span>Reject</span>
              </button>
            )}
            {isEditMode && variation?.status === "pending" && (
              <>
                <button
                  type="button"
                  onClick={() => setRejectDialogOpen(true)}
                  disabled={rejectMutation.isPending}
                  className="h-7 px-2.5 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1 whitespace-nowrap"
                  data-testid="button-reject"
                >
                  <X className="w-3 h-3" />
                  <span>Reject</span>
                </button>
                <button
                  type="button"
                  onClick={() => setApproveDialogOpen(true)}
                  disabled={approveMutation.isPending}
                  className="h-7 px-2.5 text-xs border rounded-md bg-sage text-white border-sage/20 hover:bg-sage/90 active-elevate-2 flex items-center gap-1 whitespace-nowrap"
                  data-testid="button-approve"
                >
                  <Check className="w-3 h-3" />
                  <span>Approve</span>
                </button>
              </>
            )}
          </>
          }
          primaryAction={
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {sentLock && (
                <button
                  type="button"
                  onClick={() => setConfirmEditOpen(true)}
                  className="h-7 w-auto px-2.5 text-xs border rounded-md flex items-center gap-1 whitespace-nowrap flex-shrink-0 bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2"
                  data-testid="button-edit-variation"
                >
                  <Pencil className="w-3 h-3" />
                  <span>Edit</span>
                </button>
              )}
              {/* Filled only when there is something to save. Previously it
                  looked identical either way, so there was no way to tell
                  whether you had unsaved work. */}
              {!isLocked && (
                <button
                  type="button"
                  onClick={form.handleSubmit(onSubmit)}
                  disabled={createMutation.isPending || updateMutation.isPending || (isEditMode && !isDirty)}
                  className={cn(
                    "h-7 w-auto px-2.5 text-xs border rounded-md flex items-center gap-1 whitespace-nowrap flex-shrink-0 transition-colors",
                    isEditMode && !isDirty
                      ? "border-border text-muted-foreground bg-card cursor-default"
                      : "bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2",
                  )}
                  data-testid="button-save"
                >
                  {(createMutation.isPending || updateMutation.isPending) ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <FileText className="w-3 h-3" />
                  )}
                  <span>
                    {!isEditMode
                      ? "Create Variation"
                      : isDirty
                        ? "Save Changes"
                        : "Saved"}
                  </span>
                </button>
              )}
              {isEditMode && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="h-7 w-7 border rounded-md hover-elevate active-elevate-2 flex items-center justify-center flex-shrink-0"
                      aria-label="More actions"
                      title="More actions"
                      data-testid="button-variation-menu"
                    >
                      <MoreVertical className="w-3.5 h-3.5 text-muted-foreground" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem onClick={handleDownloadPdf} disabled={pdfGenerating} data-testid="button-download-pdf">
                      {pdfGenerating ? <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" /> : <Download className="w-3.5 h-3.5 mr-2" />}
                      Download PDF
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleOpenSendModal} data-testid="button-send-to-client">
                      <Mail className="w-3.5 h-3.5 mr-2" />
                      Send to Client
                    </DropdownMenuItem>
                    {variation?.status === "draft" && (
                      <DropdownMenuItem
                        onClick={() => moveToActionMutation.mutate()}
                        disabled={moveToActionMutation.isPending}
                        data-testid="button-move-to-action"
                      >
                        {moveToActionMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" /> : <Send className="w-3.5 h-3.5 mr-2" />}
                        Move to Action
                      </DropdownMenuItem>
                    )}
                    {/* Always available. An approved variation is locked, which
                        makes duplicating it the only way to draft a change to
                        the same work without unpicking the approval. */}
                    <DropdownMenuItem
                      onClick={handleDuplicate}
                      disabled={duplicateMutation.isPending}
                      data-testid="button-duplicate-variation"
                    >
                      {duplicateMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" /> : <Copy className="w-3.5 h-3.5 mr-2" />}
                      Duplicate
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          }
        />

        {/* The revision chain. A rejected variation and the draft that replaced
            it are two documents describing one piece of work; without this the
            connection lives only in whoever pressed the button. Both ends are
            shown, so you can walk it from either. */}
        {isEditMode && ((variation as any)?.supersedes || (variation as any)?.supersededBy) && (
          <div
            className="rounded-[10px] bg-muted/60 border border-border px-4 py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
            data-testid="banner-revision-chain"
          >
            <GitBranch className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
            {(variation as any)?.supersedes && (
              <span className="text-muted-foreground">
                Revises{" "}
                <button
                  type="button"
                  onClick={() =>
                    setLocation(
                      projectIdFromParams
                        ? `/projects/${projectIdFromParams}/variations/${(variation as any).supersedes.id}`
                        : `/variations/${(variation as any).supersedes.id}`,
                    )
                  }
                  className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
                  data-testid="link-supersedes"
                >
                  {(variation as any).supersedes.variationNumber}
                </button>
                {(variation as any).supersedes.status === "rejected" ? ", which was rejected." : "."}
              </span>
            )}
            {(variation as any)?.supersededBy && (
              <span className="text-muted-foreground">
                Replaced by{" "}
                <button
                  type="button"
                  onClick={() =>
                    setLocation(
                      projectIdFromParams
                        ? `/projects/${projectIdFromParams}/variations/${(variation as any).supersededBy.id}`
                        : `/variations/${(variation as any).supersededBy.id}`,
                    )
                  }
                  className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
                  data-testid="link-superseded-by"
                >
                  {(variation as any).supersededBy.variationNumber}
                </button>
                {((variation as any).supersededByCount ?? 1) > 1
                  ? ` and ${(variation as any).supersededByCount - 1} earlier revision${(variation as any).supersededByCount - 1 === 1 ? "" : "s"}.`
                  : "."}
              </span>
            )}
          </div>
        )}

        {/* Approved-lock banner. Sits under the header card rather than inside
            it — the card is the document's identity and figures, and a banner
            wedged between them broke that read. */}
        {sentLock && (
          <div className="rounded-[10px] bg-muted/60 border border-border px-4 py-2 flex items-center gap-2 text-xs" data-testid="banner-sent-locked">
            <Lock className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
            <span className="text-muted-foreground">
              Sent to the client and waiting on their approval. Click Edit to change it.
            </span>
          </div>
        )}
        {isPendingWithClient && editUnlocked && (
          <div className="rounded-[10px] bg-amber-light border border-amber/40 px-4 py-2 flex items-center gap-2 text-xs" data-testid="banner-editing-sent">
            <Pencil className="w-3.5 h-3.5 text-amber flex-shrink-0" />
            <span className="text-muted-foreground">
              Editing a variation the client already has. They keep seeing the version you sent until you send it again, and they can't approve it if the total or days change.
            </span>
          </div>
        )}
        {isApproved && (
          <div className="rounded-[10px] bg-sage/15 border border-sage/30 px-4 py-2 flex items-center gap-2 text-xs" data-testid="banner-locked">
            <Check className="w-3.5 h-3.5 text-sage flex-shrink-0" />
            <span className="text-muted-foreground">
              This variation is approved and locked. To make changes, reject it first — the rejection reason is kept on record.
            </span>
          </div>
        )}
          </>
        }
      >
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)}>
            {/* fieldset[disabled] is what makes the approved lock airtight in
                the UI: every native input/select/button inside is disabled. */}
            <div className="space-y-3 min-w-0">

                {/* ── Client approval ── outside the locked fieldset: the
                    activity links and reminder switches are most useful
                    exactly while the variation is pending, which is when it is
                    read-only. */}
                {isEditMode && (variation as any)?.portalSentAt && (
                  <DocumentCard data-testid="section-signing-status">
                    <DocumentSection
                      title="Client Approval"
                      role={variation?.status === "rejected" ? "exception" : "client"}
                      collapsible={false}
                      divider={false}
                      tint
                      data-testid="signing-status"
                    >
                      <SigningStatusStrip
                        portalSentAt={(variation as any).portalSentAt}
                        portalViewedAt={(variation as any).portalViewedAt}
                        clientSignedName={(variation as any).clientSignedName}
                        clientSignedDate={(variation as any).clientSignedDate}
                        status={variation?.status}
                        rejectionReason={(variation as any).rejectionReason}
                        delivery={latestDelivery}
                      />
                    </DocumentSection>

                    {/* The signed document. Its own read-only slot rather than
                        the attachments list — that list is for files a person
                        chose to add and can delete, and the delete button is
                        right there. An agreement the client signed should not
                        sit one click from removal beside a site photo. */}
                    {isSigned && signedSend && (
                      <DocumentSection
                        title="Signed Document"
                        role="client"
                        collapsible={false}
                        data-testid="section-signed-document"
                      >
                        <div className="px-3.5 py-3 flex items-center gap-3">
                          <FileText className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                          <div className="min-w-0 flex-1">
                            <p className="text-body-sm font-medium text-foreground truncate">
                              {`Variation ${form.watch("variationNumber") || ""}`.trim()} — as signed
                            </p>
                            <p className="doc-caption">
                              Sent {format(new Date(signedSend.sentAt), "d MMM yyyy")}
                              {(variation as any).clientSignedName
                                ? ` · signed by ${(variation as any).clientSignedName}`
                                : ""}
                            </p>
                          </div>
                          {signedSend.hasPdf ? (
                            <a
                              href={`/api/variations/${effectiveVariationId}/sends/${signedSend.id}/pdf`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-7 px-2.5 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1 flex-shrink-0"
                              data-testid="link-signed-document"
                            >
                              <Download className="h-3 w-3" />
                              Download
                            </a>
                          ) : (
                            /* Signed before the archive shipped, so there is no
                               stored file. Say so rather than offer a download
                               that 404s. */
                            <span className="doc-caption flex-shrink-0" data-testid="text-no-archived-pdf">
                              No copy archived
                            </span>
                          )}
                        </div>
                      </DocumentSection>
                    )}

                    <DocumentSection
                      title="Activity"
                      role="meta"
                      divider={false}
                      defaultOpen={isSigned}
                      data-testid="section-activity"
                    >
                      <VariationActivityFeed
                        variation={variation}
                        variationId={effectiveVariationId!}
                      />
                    </DocumentSection>
                  </DocumentCard>
                )}

                {/* ── Chasing the client ── off by default; switched on here. */}
                {isEditMode && effectiveVariationId && (
                  <DocumentCard data-testid="card-variation-reminders">
                    <VariationRemindersSection
                      variationId={effectiveVariationId}
                      status={variation?.status}
                      portalSentAt={(variation as any)?.portalSentAt}
                      approvalDeadline={(variation as any)?.approvalDeadline}
                      signed={!!(variation as any)?.clientSignedDate}
                    />
                  </DocumentCard>
                )}

            <fieldset disabled={isLocked} className="space-y-3 min-w-0">
                {/* ── General Info ── */}
                <DocumentCard>
                  <DocumentSection
                    title="General Info"
                    role="client"
                    collapsible={false}
                    divider={false}
                    data-testid="section-general-info"
                  >
                  {isLocked ? (
                    <dl className="p-4 grid grid-cols-3 gap-x-4 gap-y-3" data-testid="variation-document-fields">
                      {[
                        { label: "Name", value: form.watch("name"), span: 2, testId: "text-name" },
                        { label: "Variation No.", value: form.watch("variationNumber"), testId: "text-variation-number" },
                        { label: "Approval deadline", value: form.watch("approvalDeadline") ? format(form.watch("approvalDeadline") as any, "d MMM yyyy") : null, testId: "text-approval-deadline" },
                        { label: "Days changed", value: form.watch("daysChanged") ? String(form.watch("daysChanged")) : null, span: 2, testId: "text-days-changed" },
                        { label: "Introduction", value: form.watch("introductionText"), span: 3, prose: true, testId: "text-introduction" },
                      ].map((f) => (
                        <div key={f.label} className={cn("min-w-0 space-y-0.5", f.span === 2 && "col-span-2", f.span === 3 && "col-span-3")}>
                          <dt className="doc-field-label">{f.label}</dt>
                          <dd className={cn(f.prose ? "doc-prose whitespace-pre-wrap" : "doc-body truncate")} data-testid={f.testId}>
                            {f.value ? f.value : <span className="text-muted-foreground/60">—</span>}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                  <div className="p-4 space-y-3">

                    {/* Row 1: Name (col-span-2) + Variation Number */}
                    <div className="grid grid-cols-3 gap-3">
                      <div className="col-span-2 space-y-1">
                        <FieldLabel>Name *</FieldLabel>
                        <FormField
                          control={form.control}
                          name="name"
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <Input className="doc-input" placeholder="Enter variation name" {...field} data-testid="input-name" />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                      <div className="space-y-1">
                        <FieldLabel>Variation No.</FieldLabel>
                        <FormField
                          control={form.control}
                          name="variationNumber"
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <Input className="doc-input" placeholder="Auto-generated" {...field} data-testid="input-variation-number" />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    </div>

                    {/* Row 2: Approval Deadline + Days Changed */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <FieldLabel>Approval Deadline</FieldLabel>
                        <FormField
                          control={form.control}
                          name="approvalDeadline"
                          render={({ field }) => (
                            <FormItem>
                              <Popover>
                                <PopoverTrigger asChild>
                                  <FormControl>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className={cn(
                                        "doc-input-button text-left justify-start",
                                        !field.value && "text-muted-foreground/55"
                                      )}
                                      data-testid="button-approval-deadline"
                                    >
                                      <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                                      {field.value ? format(field.value, "d MMM yyyy") : "Pick a date"}
                                    </Button>
                                  </FormControl>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0" align="start">
                                  <Calendar mode="single" selected={field.value} onSelect={field.onChange} initialFocus />
                                </PopoverContent>
                              </Popover>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                      <div className="space-y-1">
                        <FieldLabel>Days Changed</FieldLabel>
                        <FormField
                          control={form.control}
                          name="daysChanged"
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <Input
                                  type="number"
                                  className="doc-input"
                                  placeholder="0"
                                  {...field}
                                  onChange={(e) => field.onChange(e.target.value ? parseInt(e.target.value) : undefined)}
                                  value={field.value || ""}
                                  data-testid="input-days-changed"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    </div>

                    {/* Row 3: Introduction Text */}
                    <div className="space-y-1">
                      <FieldLabel>Introduction Text</FieldLabel>
                      <FormField
                        control={form.control}
                        name="introductionText"
                        render={({ field }) => (
                          <FormItem>
                            <FormControl>
                              <AutoTextarea
                                placeholder="Enter introduction text"
                                minRows={2}
                                className="doc-prose bg-card"
                                {...field}
                                data-testid="textarea-introduction"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                  </div>
                  )}
                  </DocumentSection>
                </DocumentCard>

                {/* ── Financials ── */}
                <DocumentCard data-testid="section-financials">

                  {/* Cost Lines sub-section */}
                  <DocumentSection
                    title="Cost Lines"
                    role="manual"
                    summary={costLines.length > 0 ? formatCurrency(calculateCostLinesSubtotal()) : undefined}
                    defaultOpen
                    data-testid="section-cost-lines"
                    actions={
                        <div className="flex items-center gap-1.5">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                title="Columns"
                                aria-label="Columns"
                                className="h-7 w-7 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-center"
                                data-testid="button-column-visibility"
                              >
                                <Columns className="h-3.5 w-3.5" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-64">
                              <div className="px-2 py-1.5 text-sm font-semibold">Columns</div>
                              {columns.map((column, ci) => (
                                <DropdownMenuItem
                                  key={column.id}
                                  onSelect={(e) => e.preventDefault()}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <div className="flex items-center flex-1 min-w-0">
                                    <Checkbox
                                      checked={column.visible}
                                      onCheckedChange={() => toggleColumn(column.id)}
                                      className="mr-2 flex-shrink-0"
                                      data-testid={`checkbox-column-${column.id}`}
                                    />
                                    <span className="truncate">{column.label}</span>
                                  </div>
                                  <div className="flex items-center gap-0.5 flex-shrink-0">
                                    <button
                                      type="button"
                                      onClick={(e) => { e.stopPropagation(); moveColumnUp(column.id); }}
                                      disabled={ci === 0}
                                      className={cn("p-0.5 rounded hover-elevate", ci === 0 && "opacity-30 cursor-not-allowed")}
                                      data-testid={`button-move-column-up-${column.id}`}
                                    >
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => { e.stopPropagation(); moveColumnDown(column.id); }}
                                      disabled={ci === columns.length - 1}
                                      className={cn("p-0.5 rounded hover-elevate", ci === columns.length - 1 && "opacity-30 cursor-not-allowed")}
                                      data-testid={`button-move-column-down-${column.id}`}
                                    >
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      }
                    >
                    {/* No "Add Item" button in the header: the Add Line row at
                        the foot of the table is permanent, so it doubles as the
                        empty state and one affordance covers both. */}
                    <div
                      className="doc-scroll-fade"
                      data-at-end={costScrollAtEnd}
                    >
                    <div
                      ref={costScrollRef}
                      onScroll={updateCostScrollEnd}
                      className="px-4 pt-3 doc-scroll-x"
                    >
                      {costLines.length === 0 ? null : (
                        <div className="min-w-fit">
                          {(() => {
                            const visibleCostCols = columns.filter((c) => c.visible);
                            const ACTIONS_COL_WIDTH = 48;
                            const costGridTemplate = `${visibleCostCols.map((c) => `${c.widthPx}px`).join(" ")} ${ACTIONS_COL_WIDTH}px`;
                            const costTableWidth = visibleCostCols.reduce((s, c) => s + c.widthPx, 0) + ACTIONS_COL_WIDTH;
                            return (
                              <div style={{ minWidth: `${costTableWidth}px` }}>
                                <div
                                  role="row"
                                  className="grid items-center border-b border-border bg-card sticky top-0 z-10"
                                  style={{ gridTemplateColumns: costGridTemplate, width: `${costTableWidth}px` }}
                                >
                                  {visibleCostCols.map((column, ci) => {
                                    const align = VARIATION_COL_ALIGN[column.id] || "left";
                                    return (
                                      <div
                                        key={column.id}
                                        role="columnheader"
                                        className={cn(
                                          "h-7 px-1.5 flex items-center relative group/header doc-col-label",
                                          align === "right" && "justify-end",
                                          align === "center" && "justify-center",
                                        )}
                                      >
                                        <span className="truncate">{column.label}</span>
                                        {ci < visibleCostCols.length - 1 && (
                                          <div
                                            className={cn(
                                              "hidden md:block absolute right-0 top-0 h-full w-1 cursor-col-resize z-10",
                                              resizingColumn === column.id
                                                ? "opacity-100 bg-primary w-[3px]"
                                                : "opacity-0 group-hover/header:opacity-100 hover:bg-primary bg-muted",
                                            )}
                                            style={{ touchAction: "none" }}
                                            onMouseDown={(e) => handleColumnResizeStart(e, column.id)}
                                            data-testid={`resize-handle-${column.id}`}
                                          />
                                        )}
                                      </div>
                                    );
                                  })}
                                  <div role="columnheader" className="h-7 px-1.5 flex items-center justify-center" />
                                </div>
                                {costLines.map((line, index) => (
                                  <div
                                    key={index}
                                    role="row"
                                    data-testid={`row-cost-line-${index}`}
                                    className={cn(
                                      "grid items-center border-b border-border/40 transition-colors",
                                      "hover:bg-muted/25",
                                      !line.showInPdf && "opacity-40",
                                    )}
                                    style={{ gridTemplateColumns: costGridTemplate, width: `${costTableWidth}px` }}
                                  >
                                    {visibleCostCols.map((column) => {
                                      const align = VARIATION_COL_ALIGN[column.id] || "left";
                                      return (
                                        <div
                                          key={column.id}
                                          className={cn(
                                            "px-0.5 py-1 min-w-0 flex items-center",
                                            align === "right" && "justify-end text-right",
                                            align === "center" && "justify-center text-center",
                                            // Computed, not typed. Same muted band the estimate
                                            // grid uses, so the figures you can actually change
                                            // come forward.
                                            VARIATION_DERIVED_COLUMNS.has(column.id) && "bg-muted/40",
                                          )}
                                        >
                                          {renderCostLineCell(column.id, line, index)}
                                        </div>
                                      );
                                    })}
                                    <div className="px-1 py-1 flex items-center justify-center">
                                      {!isLocked && (
                                      <button
                                        type="button"
                                        onClick={() => deleteCostLine(index)}
                                        className="h-6 w-6 flex items-center justify-center rounded-md hover-elevate active-elevate-2 text-muted-foreground"
                                        data-testid={`button-delete-${index}`}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                          <div className="flex items-center justify-end gap-6 pt-2 border-t border-border/30 text-sm">
                            <span className="text-muted-foreground">Ex Tax:</span>
                            <span className="font-semibold tabular-nums">{formatCurrency(calculateCostLinesSubtotal())}</span>
                            <span className="text-muted-foreground">Inc Tax:</span>
                            <span className="font-semibold tabular-nums">{formatCurrency(costLines.filter(l => l.taxable).reduce((s, l) => s + getCostLineAmountExTax(l) * 1.1, 0) + costLines.filter(l => !l.taxable).reduce((s, l) => s + getCostLineAmountExTax(l), 0))}</span>
                          </div>
                        </div>
                      )}
                    </div>
                    </div>
                    {!isLocked && (
                      <AddLineRow
                        onClick={addCostLine}
                        data-testid="button-add-cost-line"
                      />
                    )}
                  </DocumentSection>

                  {/* Bills sub-section */}
                  <DocumentSection
                    title="Bills"
                    role="supplier"
                    count={selectedBillIds.length}
                    summary={selectedBillIds.length > 0 ? formatCurrency(calculateBillsTotal()) : undefined}
                    open={!billsCollapsed}
                    onOpenChange={(o) => setBillsCollapsed(!o)}
                    data-testid="section-bills"
                    actions={
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setBillsModalOpen(true); }}
                          className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                          data-testid="button-import-bills"
                        >
                          <Plus className="w-3 h-3" />
                          Import Bills
                        </button>
                      }
                      emptyAction={
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setBillsModalOpen(true); }}
                          className="text-[11px] font-medium text-primary hover:underline"
                          data-testid="button-import-bills-empty"
                        >
                          + Import
                        </button>
                      }
                    >
                    <div className="px-4 py-3">
                      {selectedBillIds.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-2">No bills selected.</p>
                      ) : (
                        <Table>
                          <TableHeader>
                            <TableRow className="h-6 bg-muted/30">
                              <TableHead className="text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2">Bill No.</TableHead>
                              <TableHead className="text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2">Supplier</TableHead>
                              <TableHead className="text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2">Date</TableHead>
                              <TableHead className="text-right text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2 w-28">Total</TableHead>
                              <TableHead className="w-8 py-0" />
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {getSelectedBills().map((b: any) => (
                              <TableRow key={b.id} className="h-9">
                                <TableCell className="text-sm font-medium py-1 px-2">{b.billNumber}</TableCell>
                                <TableCell className="text-sm text-muted-foreground py-1 px-2">{b.supplierName || "—"}</TableCell>
                                <TableCell className="text-sm text-muted-foreground py-1 px-2">{b.billDate ? format(new Date(b.billDate), "d MMM yyyy") : "—"}</TableCell>
                                <TableCell className="text-right text-sm font-medium py-1 px-2">{formatCurrency(b.total / 100)}</TableCell>
                                <TableCell className="py-1 px-2 w-8">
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
                  </DocumentSection>

                  {/* Labour sub-section */}
                  <DocumentSection
                    title="Labour"
                    role="labour"
                    count={selectedTimesheetIds.length}
                    summary={selectedTimesheetIds.length > 0 ? formatCurrency(calculateLabourTotal()) : undefined}
                    open={!labourCollapsed}
                    onOpenChange={(o) => setLabourCollapsed(!o)}
                    data-testid="section-labour"
                    emptyAction={
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setLabourModalOpen(true); }}
                        className="text-[11px] font-medium text-primary hover:underline"
                        data-testid="button-import-labour-empty"
                      >
                        + Import
                      </button>
                    }
                    actions={
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setLabourModalOpen(true); }}
                          className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                          data-testid="button-import-labour"
                        >
                          <Plus className="w-3 h-3" />
                          Import Labour
                        </button>
                      }
                    >
                    <div className="px-4 py-3">
                      {selectedTimesheetIds.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-2">No labour selected.</p>
                      ) : (
                        <Table>
                          <TableHeader>
                            <TableRow className="h-6 bg-muted/30">
                              <TableHead className="text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2">Date</TableHead>
                              <TableHead className="text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2">Staff</TableHead>
                              <TableHead className="text-right text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2">Hours</TableHead>
                              <TableHead className="text-right text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2 w-28">Total</TableHead>
                              <TableHead className="w-8 py-0" />
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {getSelectedTimesheets().map((t: any) => (
                              <TableRow key={t.id} className="h-9">
                                <TableCell className="text-sm text-muted-foreground py-1 px-2">{t.date ? format(new Date(t.date), "d MMM yyyy") : "—"}</TableCell>
                                <TableCell className="text-sm font-medium py-1 px-2">{getUserName(t.userId)}</TableCell>
                                <TableCell className="text-right text-sm tabular-nums py-1 px-2">{Number(t.duration).toFixed(1)}</TableCell>
                                <TableCell className="text-right text-sm font-medium py-1 px-2">{formatCurrency(toNumber(t.total))}</TableCell>
                                <TableCell className="py-1 px-2 w-8">
                                  <button type="button" onClick={() => setSelectedTimesheetIds(prev => prev.filter(id => id !== t.id))} className="text-muted-foreground hover:text-destructive">
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </div>
                  </DocumentSection>

                  {/* Allowances sub-section */}
                  <DocumentSection
                    title="Allowances"
                    role="manual"
                    count={allowanceLines.length}
                    summary={allowanceLines.length > 0 ? formatCurrency(calculateAllowancesTotal()) : undefined}
                    open={!allowancesCollapsed}
                    onOpenChange={(o) => setAllowancesCollapsed(!o)}
                    data-testid="section-allowances"
                    emptyAction={
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setAllowancesModalOpen(true); }}
                        className="text-[11px] font-medium text-primary hover:underline"
                        data-testid="button-import-allowance-empty"
                      >
                        + Import
                      </button>
                    }
                    actions={
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setAllowancesModalOpen(true); }}
                            className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                            data-testid="button-import-allowance"
                          >
                            <Plus className="w-3 h-3" />
                            Import Allowance
                          </button>
                          <button
                            type="button"
                            onClick={addAllowanceLine}
                            className="h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                            data-testid="button-add-allowance"
                          >
                            <Plus className="w-3 h-3" />
                            Add Manual
                          </button>
                        </div>
                      }
                    >
                    <div className="px-4 py-3">
                      {allowanceLines.length === 0 ? (
                        <div className="py-1.5 flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setAllowancesModalOpen(true)}
                            className="h-7 px-3 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1.5"
                            data-testid="button-select-allowances-empty"
                          >
                            <Plus className="w-3 h-3" />
                            Import from Project Allowances
                          </button>
                          <span className="text-xs text-muted-foreground/50">or add a manual adjustment above</span>
                        </div>
                      ) : (
                        <>
                          <Table>
                            <TableHeader>
                              <TableRow className="h-6 bg-muted/30">
                                <TableHead className="text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2">Description</TableHead>
                                <TableHead className="w-36 text-right text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2">Adjustment ($ ex GST)</TableHead>
                                <TableHead
                                  className="w-20 text-center text-data uppercase tracking-wide text-muted-foreground/50 font-normal py-0 px-2"
                                  title="Apply this variation's global markup to the adjustment: an overrun is charged with margin, a deduction is credited with margin. Untick to charge or credit it at cost."
                                >
                                  Markup
                                </TableHead>
                                <TableHead className="w-8 py-0" />
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {allowanceLines.map((line, index) => (
                                <TableRow key={index} className="h-9" data-testid={`row-allowance-${index}`}>
                                  <TableCell className="px-2 py-1">
                                    <Input
                                      value={line.description}
                                      onChange={(e) => updateAllowanceLine(index, "description", e.target.value)}
                                      placeholder="e.g. Kitchen allowance adjustment"
                                      className="h-7 text-sm border-0 bg-transparent shadow-none focus-visible:ring-1 focus-visible:ring-ring px-1 rounded-sm"
                                      data-testid={`input-allowance-description-${index}`}
                                    />
                                  </TableCell>
                                  <TableCell className="px-2 py-1">
                                    {/* Allowance adjustments are often negative
                                        (a deduction), so no `min` here. */}
                                    <NumericInput
                                      value={line.amount}
                                      onCommit={(v) => updateAllowanceLine(index, "amount", v ?? 0)}
                                      emptyValue={0}
                                      className={cn(CELL, "doc-cell text-right")}
                                      data-testid={`input-allowance-amount-${index}`}
                                    />
                                  </TableCell>
                                  <TableCell className="px-2 py-1 text-center">
                                    <Checkbox
                                      checked={line.applyGlobalMarkup}
                                      onCheckedChange={(v) => updateAllowanceLine(index, "applyGlobalMarkup", v === true)}
                                      aria-label="Apply global markup to this adjustment"
                                      title={
                                        line.applyGlobalMarkup
                                          ? "Global markup applies to this adjustment"
                                          : "At cost: no global markup on this adjustment"
                                      }
                                      data-testid={`checkbox-allowance-markup-${index}`}
                                    />
                                  </TableCell>
                                  <TableCell className="px-2 py-1">
                                    <button
                                      type="button"
                                      onClick={() => deleteAllowanceLine(index)}
                                      className="h-6 w-6 flex items-center justify-center rounded-md hover-elevate active-elevate-2 text-muted-foreground"
                                      data-testid={`button-delete-allowance-${index}`}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                          <div className="flex items-center justify-end gap-2 pt-2 border-t text-sm">
                            <span className="text-muted-foreground">Total Adjustments:</span>
                            <span className={cn("font-semibold tabular-nums", calculateAllowancesTotal() < 0 ? "text-status-danger" : "")}>
                              {formatCurrency(calculateAllowancesTotal())}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </DocumentSection>

                  {/* ── Variation Summary ── */}
                  <DocumentSection
                    title="Variation Summary"
                    role="client"
                    collapsible={false}
                    divider={false}
                    tint
                    data-testid="summary-panel"
                  >
                    <MoneySummary
                      rows={summaryRows}
                      total={{ label: "Total inc GST", cents: calculateTotals().totalCents }}
                    />
                  </DocumentSection>

                </DocumentCard>

                {/* ── Documentation Card ── */}
                <DocumentCard data-testid="section-documentation">

                  {/* Closing Text sub-section */}
                  <DocumentSection
                    title="Closing Text"
                    role="client"
                    open={!closingCollapsed}
                    onOpenChange={(o) => setClosingCollapsed(!o)}
                    isEmpty={!form.watch("closingText")}
                    data-testid="section-closing-text"
                  >
                      <div className="px-4 py-3">
                        <FormField
                          control={form.control}
                          name="closingText"
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <AutoTextarea
                                  placeholder="Enter closing text"
                                  minRows={2}
                                  className="doc-prose bg-card"
                                  {...field}
                                  data-testid="textarea-closing"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                  </DocumentSection>

                  {/* Terms & Conditions sub-section */}
                  <DocumentSection
                    title="Terms & Conditions"
                    role="client"
                    open={!termsCollapsed}
                    onOpenChange={(o) => setTermsCollapsed(!o)}
                    isEmpty={!form.watch("termsAndConditions")}
                    data-testid="section-terms"
                  >
                      {/* A template is a starting point, not a lock: picking one
                          fills the box, and the box stays editable so a one-off
                          clause can be added without editing Company Settings.
                          It used to render as a read-only grey preview. */}
                      <div className="px-4 py-3 space-y-2">
                        {((companySettings?.termsTemplates?.length ?? 0) > 0 || companySettings?.termsAndConditions) && (
                          <div className="flex items-center gap-2">
                            <span className="doc-field-label">Template</span>
                            <Select
                              value={selectedTemplateId}
                              onValueChange={(id) => {
                                setSelectedTemplateId(id);
                                if (id === "company-default") {
                                  const defaultContent = companySettings?.termsAndConditions;
                                  if (defaultContent) form.setValue("termsAndConditions", defaultContent, { shouldDirty: true });
                                } else {
                                  const tpl = companySettings?.termsTemplates?.find(t => t.id === id);
                                  if (tpl) form.setValue("termsAndConditions", tpl.content, { shouldDirty: true });
                                }
                              }}
                            >
                              <SelectTrigger className="h-7 w-56 text-xs" data-testid="select-terms-template">
                                <SelectValue placeholder="Choose a template…" />
                              </SelectTrigger>
                              <SelectContent>
                                {companySettings?.termsAndConditions && (
                                  <SelectItem value="company-default">Company Default</SelectItem>
                                )}
                                {companySettings?.termsTemplates?.map(tpl => (
                                  <SelectItem key={tpl.id} value={tpl.id}>{tpl.name}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <span className="flex-1" />
                            {form.watch("termsAndConditions") && (
                              <button
                                type="button"
                                onClick={() => { form.setValue("termsAndConditions", "", { shouldDirty: true }); setSelectedTemplateId(""); }}
                                className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
                                data-testid="button-clear-terms"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        )}
                        <FormField
                          control={form.control}
                          name="termsAndConditions"
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <AutoTextarea
                                  placeholder="Enter terms & conditions, or choose a template above"
                                  minRows={3}
                                  maxRows={20}
                                  className="doc-prose bg-card"
                                  {...field}
                                  value={field.value ?? ""}
                                  data-testid="textarea-terms"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        {(companySettings?.termsTemplates?.length ?? 0) === 0 && !companySettings?.termsAndConditions && (
                          <p className="doc-caption">
                            No templates configured.{" "}
                            <a href="/settings" className="text-primary hover:underline">Add them in Company Settings</a>.
                          </p>
                        )}
                      </div>
                  </DocumentSection>

                  {/* Attachments sub-section */}
                  <DocumentSection
                    title="Attachments"
                    role="meta"
                    count={attachments.length}
                    divider={false}
                    data-testid="section-attachments"
                    actions={
                      isEditMode ? (
                        <button
                          type="button"
                          onClick={() => attachmentInputRef.current?.click()}
                          disabled={uploadingAttachment}
                          className="h-7 px-2 text-xs border rounded-md flex items-center gap-1 hover-elevate active-elevate-2 text-muted-foreground"
                          data-testid="button-upload-attachment"
                        >
                          {uploadingAttachment ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                          Upload
                        </button>
                      ) : undefined
                    }
                    emptyAction={
                      isEditMode ? (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); attachmentInputRef.current?.click(); }}
                          className="text-[11px] font-medium text-primary hover:underline"
                          data-testid="button-upload-attachment-empty"
                        >
                          + Upload
                        </button>
                      ) : undefined
                    }
                  >
                    <input
                      ref={attachmentInputRef}
                      type="file"
                      className="hidden"
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) { handleUploadAttachment(f); e.target.value = ""; } }}
                    />
                    <div className="px-4 py-3">
                      {attachments.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-1" data-testid="attachments-empty">No attachments added.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {attachments.map((att, idx) => (
                            <div key={idx} className="flex items-center gap-2 text-sm group">
                              <Paperclip className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                              <span className="flex-1 truncate text-foreground">{att.name}</span>
                              {att.size && (
                                <span className="text-xs text-muted-foreground flex-shrink-0">
                                  {(att.size / 1024).toFixed(0)}KB
                                </span>
                              )}
                              <a
                                href={att.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="opacity-0 group-hover:opacity-100 transition-opacity"
                              >
                                <ExternalLink className="w-3 h-3 text-muted-foreground hover:text-foreground" />
                              </a>
                              {isEditMode && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAttachment(idx)}
                                  className="opacity-0 group-hover:opacity-100 transition-opacity"
                                  data-testid={`button-delete-attachment-${idx}`}
                                >
                                  <Trash2 className="w-3 h-3 text-muted-foreground hover:text-destructive" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </DocumentSection>

                </DocumentCard>

                {/* Schedule Impact card */}
                {isEditMode && variation?.daysChanged && variation.daysChanged !== 0 && (
                  <div className="rounded-lg border border-border bg-card overflow-hidden">
                    <div className="h-8 flex items-center px-3 gap-2 border-b border-border/50 bg-muted/40">
                      <div className="w-1.5 h-1.5 rounded-full bg-amber/70 flex-shrink-0" />
                      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Schedule Impact</span>
                    </div>
                    <div className="p-4">
                      <div className="flex items-center gap-2">
                        <CalendarIcon className="w-3.5 h-3.5 text-muted-foreground" />
                        <span className="text-sm">
                          {variation.daysChanged > 0 ? "+" : ""}{variation.daysChanged} day{Math.abs(variation.daysChanged) !== 1 ? "s" : ""}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Deadline card */}
                {isEditMode && variation?.approvalDeadline && (
                  <div className="rounded-lg border border-border bg-card overflow-hidden">
                    <div className="h-8 flex items-center px-3 gap-2 border-b border-border/50 bg-muted/40">
                      <div className="w-1.5 h-1.5 rounded-full bg-rose-accent/70 flex-shrink-0" />
                      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Deadline</span>
                    </div>
                    <div className="p-4">
                      <div className="flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                        <span className="text-sm">{format(new Date(variation.approvalDeadline), "PPP")}</span>
                      </div>
                    </div>
                  </div>
                )}

            </fieldset>
            </div>
              </form>
            </Form>
      </DetailFrame>

      <ImportBillsDialog
        open={billsModalOpen}
        onOpenChange={setBillsModalOpen}
        bills={projectBills}
        selectedIds={selectedBillIds}
        onConfirm={setSelectedBillIds}
      />

      <ImportLabourDialog
        open={labourModalOpen}
        onOpenChange={setLabourModalOpen}
        timesheets={projectTimesheets}
        selectedIds={selectedTimesheetIds}
        getUserName={getUserName}
        onConfirm={setSelectedTimesheetIds}
      />

      <ImportAllowancesDialog
        open={allowancesModalOpen}
        onOpenChange={setAllowancesModalOpen}
        projectId={watchedProjectId}
        allowances={projectAllowances}
        variationId={effectiveVariationId ?? null}
        onThisVariation={allowanceLines.map((l) => l.sourceEstimateItemId).filter((x): x is string => !!x)}
        onThisVariationDescriptions={allowanceLines.map((l) => l.description)}
        onConfirm={importAllowanceLines}
      />

      {/* ── Approve Dialog ── */}
      <Dialog open={approveDialogOpen} onOpenChange={setApproveDialogOpen}>
        <DialogContent data-testid="dialog-approve-variation">
          <DialogHeader>
            <DialogTitle>Approve Variation</DialogTitle>
            <DialogDescription>Are you sure you want to approve this variation?</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setApproveDialogOpen(false)} data-testid="button-cancel-approve">Cancel</Button>
            <Button type="button" variant="default" onClick={() => approveMutation.mutate()} disabled={approveMutation.isPending} data-testid="button-confirm-approve">
              {approveMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Approving...</> : <><Check className="mr-2 h-4 w-4" />Approve Variation</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Reject Dialog ── */}
      <Dialog open={rejectDialogOpen} onOpenChange={setRejectDialogOpen}>
        <DialogContent data-testid="dialog-reject-variation">
          <DialogHeader>
            <DialogTitle>Reject Variation</DialogTitle>
            <DialogDescription>Please provide a reason for rejecting this variation.</DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Enter rejection reason..."
            rows={4}
            data-testid="textarea-reject-reason"
          />
          {/* Rejecting is rarely the end of it — usually the work still needs
              doing at a different price. Offering the revision here saves
              rebuilding the document by hand, and links the two on record. */}
          <p className="text-body-sm text-muted-foreground">
            <span className="font-medium text-foreground">Duplicate for revision</span> rejects this
            variation and opens a draft copy you can re-price
            {(existingVariationBills.length > 0 || existingVariationTimesheets.length > 0) && (
              <>
                {" "}— its {[
                  existingVariationBills.length > 0
                    ? `${existingVariationBills.length} bill${existingVariationBills.length === 1 ? "" : "s"}`
                    : null,
                  existingVariationTimesheets.length > 0
                    ? `${existingVariationTimesheets.length} timesheet${existingVariationTimesheets.length === 1 ? "" : "s"}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" and ")}{" "}
                move across, so the cost is counted once
              </>
            )}
            .
          </p>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={() => { setRejectDialogOpen(false); setRejectReason(""); }} data-testid="button-cancel-reject">Cancel</Button>
            <Button type="button" variant="destructive" onClick={() => rejectMutation.mutate(rejectReason)} disabled={!rejectReason.trim() || rejectMutation.isPending || rejectAndReviseMutation.isPending} data-testid="button-confirm-reject">
              {rejectMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Rejecting...</> : <><X className="mr-2 h-4 w-4" />Reject</>}
            </Button>
            <Button type="button" onClick={() => rejectAndReviseMutation.mutate(rejectReason)} disabled={!rejectReason.trim() || rejectMutation.isPending || rejectAndReviseMutation.isPending} data-testid="button-reject-and-revise">
              {rejectAndReviseMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Duplicating...</> : <><GitBranch className="mr-2 h-4 w-4" />Duplicate for revision</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Preview Modal ── */}
      {variation && (
        <DocumentPreviewModal
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          document={
            <VariationDocument
              variation={variation as any}
              items={existingCostLines}
              bills={existingVariationBills}
              labourTotalCents={dollarsToCents(calculateLabourTotal())}
              company={companyInfo}
              project={projects.find((p) => p.id === form.watch("projectId")) as any}
              brandColor={companySettings?.brandColor || "#87749A"}
              documentStyle={varDocStyle}
              logoUrl={varLogoUrl}
              originalContractCents={originalContractCents}
              currentContractCents={currentContractCents}
              revisedContractCents={revisedContractCents}
              revisedIsAgreed={revisedIsAgreed}
              columns={docColumns ?? undefined}
              costCodeLabels={costCodeLabels}
            />
          }
          filename={`VAR-${(variation as any).variationNumber || "export"}.pdf`}
          /* handleOpenSendModal, not setSendModalOpen — it is what mints the
             portal token and composes the subject and message. Opening the
             dialog directly gave the preview's Send button an empty form,
             while the same dialog from the overflow menu came prefilled. */
          onSend={() => { setPreviewOpen(false); void handleOpenSendModal(); }}
          sidebar={
            docColumns && (
              <VariationColumnSidebar
                columns={docColumns}
                onChange={updateDocColumns}
                templates={docColumnTemplates}
                onSaveTemplate={addDocColumnTemplate}
                onDeleteTemplate={removeDocColumnTemplate}
                savingTemplate={saveTemplatesMutation.isPending}
                companyDefault={companyDefaultColumns}
                onSetDefault={
                  (user as any)?.isAdminLike ? () => setDefaultColumnsMutation.mutate(docColumns) : undefined
                }
                settingDefault={setDefaultColumnsMutation.isPending}
                disabled={(variation as any).status === "approved"}
                disabledReason="This variation is approved, so what the client sees is locked."
                unavailable={
                  originalContractCents > 0
                    ? {}
                    : { contractSummary: "This project has no contract sum, so there's no contract summary to show. Set the contract value on the project to use it." }
                }
              />
            )
          }
          // Signals a genuine content change so the preview re-renders while
          // open. Without it the PDF is generated once and every toggle looks
          // like it did nothing until the modal is closed and reopened.
          documentKey={JSON.stringify(docColumns)}
        />
      )}

      {/* ── Send to Client Dialog ── */}
      {variation && (
        <SendVariationDialog
          open={sendModalOpen}
          onOpenChange={setSendModalOpen}
          variation={variation}
          variationId={effectiveVariationId!}
          items={existingCostLines}
          bills={existingVariationBills}
          labourTotalCents={dollarsToCents(calculateLabourTotal())}
          company={companyInfo}
          project={projects.find((p) => p.id === form.watch("projectId")) as any}
          brandColor={companySettings?.brandColor || "#87749A"}
          documentStyle={varDocStyle}
          logoUrl={varLogoUrl}
          originalContractCents={originalContractCents}
          currentContractCents={currentContractCents}
          revisedContractCents={revisedContractCents}
          revisedIsAgreed={revisedIsAgreed}
          columns={docColumns ?? undefined}
          costCodeLabels={costCodeLabels}
          clientEmail={clientContact?.email}
          initialSubject={sendSubject}
          initialBody={sendBody}
          currentUser={user as any}
        />
      )}


      <ConfirmDialog
        open={confirmEditOpen}
        onOpenChange={setConfirmEditOpen}
        title="Edit a sent variation?"
        description="The client has already been sent this variation. They keep seeing the version you sent until you send the updated one, and they can't approve it if you change the total or the days."
        confirmLabel="Edit"
        cancelLabel="Cancel"
        onConfirm={() => {
          setConfirmEditOpen(false);
          setEditUnlocked(true);
        }}
      />

      <ConfirmDialog
        open={resendPromptOpen}
        onOpenChange={setResendPromptOpen}
        title="Send the updated variation?"
        description="Your changes are saved. The client still has the version you sent before, and can't approve it if the total or days changed."
        confirmLabel="Send to client"
        cancelLabel="Later"
        onConfirm={() => {
          setResendPromptOpen(false);
          handleOpenSendModal();
        }}
      />

      <ConfirmDialog
        open={showDiscardConfirm}
        onOpenChange={setShowDiscardConfirm}
        title="Leave without saving?"
        description="This variation has changes that have not been saved. Leaving now discards them."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => {
          setShowDiscardConfirm(false);
          goToVariationList();
        }}
      />

    </div>
  );
}
