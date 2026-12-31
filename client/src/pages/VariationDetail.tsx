import { NewDocumentNumber, NumberOverrideButton, NumberText } from "@/components/documents/DocumentNumber";
import { displayNumber } from "@shared/documentNumbers";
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
import { type MoneyRow } from "@/components/detail/MoneySummary";
import { SigningStatusStrip } from "@/components/variations/SigningStatusStrip";
import { VariationActivityFeed } from "@/components/variations/VariationActivityFeed";
import {
  barButton, FoldRow, LinkedRecords, RailFact, RailSection, SectionTitle, SignedDocument, smallButton, VariationBar, VariationNotes, VariationStats, type VariationStat,
} from "@/components/variations/VariationPageParts";
import { signedVariationMoney, useVariationCrumbs, variationDate, variationListPath, variationMoney, VariationStatusDot } from "@/components/variations/variationUi";
import { Switch } from "@/components/ui/switch";
import { useIsMobile } from "@/hooks/use-mobile";
import { Calendar as CalendarIcon, Check, ChevronDown, ChevronUp, Columns, Copy, Download, Eye, EyeOff, GitBranch, Loader2, Mail, MoreHorizontal, Paperclip, Send, Trash2, Upload, X } from "lucide-react";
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
import { documentFileName } from "@shared/documentFileName";
import { cn } from "@/lib/utils";
import { logActivity } from "@/lib/activityLogger";
import type { Variation, VariationItem, Project } from "@shared/schema";

const variationFormSchema = z.object({
  variationNumber: z.string().optional(), // shown only; the server gives it on save
  projectId: z.string().min(1, "Project is required"),
  name: z.string().min(1, "Name is required"),
  approvalDeadline: z.date().optional(),
  daysChanged: z.number().optional(),
  /** Approving moves the project schedule by the days changed. */
  updatesSchedule: z.boolean().default(true),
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
  { id: "type", label: "Type", visible: true, widthPx: 92 },
  { id: "name", label: "Item / Description", visible: true, widthPx: 190 },
  { id: "costCode", label: "Cost Code", visible: true, widthPx: 130 },
  { id: "qty", label: "Qty", visible: true, widthPx: 52 },
  { id: "unit", label: "Unit", visible: true, widthPx: 50 },
  { id: "unitCostExTax", label: "Unit Cost ex", visible: true, widthPx: 88 },
  { id: "unitCostIncTax", label: "Unit Cost inc", visible: false, widthPx: 88 },
  { id: "markup", label: "Markup", visible: true, widthPx: 58 },
  { id: "amtExTax", label: "Total ex GST", visible: true, widthPx: 98 },
  { id: "amtIncTax", label: "Total inc GST", visible: true, widthPx: 98 },
  { id: "visible", label: "PDF", visible: true, widthPx: 40 },
];

/** v2: name and description became one column, so older saved layouts no longer fit. */
const VARIATION_COLUMNS_KEY = "variation_detail_v2";
const VARIATION_COL_MIN = 40;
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
  Material: "bg-[#f4f0f7] text-[#6f5d81] dark:bg-[#3a3342] dark:text-[#cbbcd9]",
  Labour: "bg-[#eef4fa] text-[#375e88] dark:bg-[#263442] dark:text-[#a9c8e6]",
  Subcontractor: "bg-status-warning-bg text-status-warning",
  Fee: "bg-[hsl(var(--sheet-band))] text-muted-foreground",
  Bill: "bg-amber-light text-[#80642f] dark:bg-[#3a3120] dark:text-[#dcc28a]",
  Allowance: "bg-[hsl(var(--sheet-band))] text-muted-foreground",
};

/** A bill's own split when it adds up, otherwise a tenth of the total backed out. */
const billExGstCents = (b: any): number =>
  typeof b.subtotal === "number" && typeof b.tax === "number" && b.subtotal + b.tax === b.total ? b.subtotal : exGstFromInc(b.total || 0);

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
  const isMobile = useIsMobile();

  // Null = the next number, given when the variation is saved.
  const [numberOverride, setNumberOverride] = useState<string | null>(null);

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

  const [introOpen, setIntroOpen] = useState(false);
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

  useVariationCrumbs(projectIdFromParams, isEditMode ? variation?.variationNumber ?? "Variation" : "New variation", variation?.projectId);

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
    queryKey: ["/api/user-view-preferences", VARIATION_COLUMNS_KEY],
    queryFn: async () => {
      const response = await fetch(`/api/user-view-preferences/${VARIATION_COLUMNS_KEY}`, {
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
        viewKey: VARIATION_COLUMNS_KEY,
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
      updatesSchedule: true,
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

  const { data: projectBills = [], isLoading: projectBillsLoading } = useQuery<any[]>({
    queryKey: [`/api/bills?projectId=${watchedProjectId}`],
    enabled: !!watchedProjectId,
  });

  const { data: projectTimesheets = [], isLoading: projectTimesheetsLoading } = useQuery<any[]>({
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
        updatesSchedule: variation.updatesSchedule !== false,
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

    }
  }, [existingCostLines, isEditMode]);

  useEffect(() => {
    if (existingVariationBills.length > 0 && isEditMode) {
      setSelectedBillIds(existingVariationBills.map((vb: any) => vb.billId));
    }
  }, [existingVariationBills, isEditMode]);

  useEffect(() => {
    if (existingVariationTimesheets.length > 0 && isEditMode) {
      setSelectedTimesheetIds(existingVariationTimesheets.map((vt: any) => vt.timesheetId));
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
      const text = (v: React.ReactNode, cls = "text-xs") => (
        <span className={cn("w-full break-words px-1.5 py-1 leading-4", cls)} data-testid={`text-${columnId}-${index}`}>{v}</span>
      );
      const dash = <span className="text-muted-foreground/60">—</span>;
      switch (columnId) {
        case "type":
          return <span className={cn("inline-flex items-center rounded px-1.5 py-0.5 text-data font-medium mx-1", VARIATION_TYPE_COLORS[line.type] || VARIATION_TYPE_COLORS.Material)}>{line.type}</span>;
        case "name":
          return (
            <div className="min-w-0 px-1.5 py-1 leading-4" data-testid={`text-name-${index}`}>
              <p className={cn("break-words text-xs font-medium", !line.showInPdf && "line-through")}>{line.name || line.description || "—"}</p>
              {line.name && line.description && <p className="whitespace-pre-wrap break-words text-[11px] text-muted-foreground">{line.description}</p>}
            </div>
          );
        case "costCode":
          return text(line.costCode ? (costCodeLabels[line.costCode]?.replace(" - ", " · ") || line.costCode) : dash, "text-xs text-muted-foreground");
        case "qty":
          return text(line.quantity, "text-xs text-right tabular-nums");
        case "unit":
          return text(line.unitType || dash, "text-xs text-muted-foreground");
        case "unitCostExTax":
          return text(formatCurrency(line.unitCostExTax || 0), "text-xs text-right tabular-nums");
        case "unitCostIncTax":
          return text(formatCurrency(getUnitCostIncTax(line)), "text-xs text-right tabular-nums");
        case "markup":
          return text(line.markupPercent != null ? `${line.markupPercent}%` : dash, "text-xs text-right tabular-nums");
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
        // Text areas, so a long name or description wraps instead of being cut off.
        return (
          <div className="w-full min-w-0">
            <AutoTextarea
              value={line.name}
              minRows={1}
              onChange={(e) => updateCostLine(index, "name", e.target.value.replace(/\n/g, " "))}
              placeholder="Item name"
              className={cn(CELL, "h-auto min-h-0 py-1 text-xs font-medium leading-4 placeholder:text-muted-foreground/50", !line.showInPdf && "line-through")}
              data-testid={`input-name-${index}`}
            />
            <AutoTextarea
              value={line.description}
              minRows={1}
              onChange={(e) => updateCostLine(index, "description", e.target.value)}
              placeholder="Description"
              className={cn(CELL, "h-auto min-h-0 py-0.5 text-[11px] leading-4 text-muted-foreground placeholder:text-muted-foreground/50")}
              data-testid={`input-description-${index}`}
            />
          </div>
        );
      case "costCode":
        return (
          <CostCodeSelect
            value={line.costCode || ""}
            onValueChange={(val) => updateCostLine(index, "costCode", val)}
            allowNone
            triggerClassName={cn(CELL, "text-xs md:text-xs text-muted-foreground h-auto min-h-7 whitespace-normal text-left leading-4 [&_span]:whitespace-normal [&_span]:break-words")}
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
            className={cn(CELL, "text-right text-xs md:text-xs tabular-nums")}
            data-testid={`input-quantity-${index}`}
          />
        );
      case "unit":
        return (
          <Input
            value={line.unitType}
            onChange={(e) => updateCostLine(index, "unitType", e.target.value)}
            placeholder="each"
            className={cn(CELL, "text-xs md:text-xs text-muted-foreground placeholder:text-muted-foreground/40")}
            data-testid={`input-unit-type-${index}`}
          />
        );
      case "unitCostExTax":
        return (
          <NumericInput
            value={line.unitCostExTax}
            decimals={2}
            onCommit={(v) => updateCostLine(index, "unitCostExTax", v ?? 0)}
            emptyValue={0}
            /* No min: a variation line may be a credit. A deduction is
               entered as a negative quantity or a negative rate, and the totals
               engine already expects it — shared/variationTotals.ts keeps
               negative lines out of the global-markup base so a credit is not
               marked up. The clamp was the only thing stopping it. */
            className={cn(CELL, "text-right text-xs md:text-xs tabular-nums")}
            data-testid={`input-unit-cost-${index}`}
          />
        );
      case "unitCostIncTax":
        return (
          <NumericInput
            value={getUnitCostIncTax(line)}
            decimals={2}
            onCommit={(v) => setUnitCostFromInc(index, v ?? 0)}
            emptyValue={0}
            /* No min: a variation line may be a credit. A deduction is
               entered as a negative quantity or a negative rate, and the totals
               engine already expects it — shared/variationTotals.ts keeps
               negative lines out of the global-markup base so a credit is not
               marked up. The clamp was the only thing stopping it. */
            className={cn(CELL, "text-right text-xs md:text-xs tabular-nums")}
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
            className={cn(CELL, "text-right text-xs md:text-xs tabular-nums placeholder:text-muted-foreground/40")}
            data-testid={`input-markup-${index}`}
          />
        );
      case "amtExTax": {
        const amtExTax = getCostLineAmountExTax(line);
        return (
          <span
            className={cn("w-full px-1.5 text-right text-xs font-medium tabular-nums", amtExTax === 0 && "font-normal text-muted-foreground")}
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
          <span className="px-1.5 text-xs tabular-nums text-muted-foreground" data-testid={`text-amt-inc-tax-${index}`}>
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
    centsToDollars(getSelectedBills().reduce((sum: number, b: any) => sum + billExGstCents(b), 0));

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
  const formatCurrency = (amount: number) => variationMoney(dollarsToCents(amount));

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
      { label: bills || labour || allowances ? "Typed lines (ex GST)" : "Cost lines (ex GST)", cents: dollarsToCents(calculateCostLinesSubtotal()) },
      {
        label: `Bills (${selectedBillIds.length}) ex GST`,
        cents: dollarsToCents(bills),
        tone: bills < 0 ? "negative" : "normal",
        hidden: bills === 0,
      },
      {
        label: `Labour (${selectedTimesheetIds.length}) ex GST`,
        cents: dollarsToCents(labour),
        tone: labour < 0 ? "negative" : "normal",
        hidden: labour === 0,
      },
      {
        label: `Allowances (${allowanceLines.length}) ex GST`,
        cents: dollarsToCents(allowances),
        tone: allowances < 0 ? "negative" : "normal",
        hidden: allowances === 0,
      },
      {
        label: isLocked ? `Global markup (${globalMarkupValue()}%)` : "Global markup",
        cents: totals.globalMarkupCents,
        testId: "text-global-markup-amount",
        // The percentage input sits with the figure it drives.
        // A bordered box on a summary row read as a form field dropped into a
        // statement. Borderless until you touch it: it looks like the figure it
        // is, and still says "editable" on hover.
        adornment: isLocked ? undefined : (
          <span className="inline-flex items-baseline -ml-1">
            <Input
              type="number"
              min="0"
              step="0.5"
              placeholder="0"
              value={globalMarkup}
              onChange={(e) => setGlobalMarkup(e.target.value)}
              onFocus={(e) => e.target.select()}
              className="h-5 w-9 px-0 text-xs md:text-xs text-right tabular-nums bg-transparent border-0 border-b border-dashed border-border shadow-none rounded-none focus-visible:ring-0 focus-visible:border-primary hover:border-muted-foreground/50 transition-colors"
              data-testid="input-global-markup"
            />
            <span className="text-xs text-muted-foreground">%</span>
          </span>
        ),
      },
      { label: "Subtotal (ex GST)", cents: totals.subtotalCents, tone: "strong", rule: true, testId: "text-subtotal" },
      { label: "GST (10%)", cents: totals.gstCents, testId: "text-gst" },
    ];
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
        numberOverride: numberOverride?.trim() || undefined,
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

  // Called from handlers and the preview below, once the projects have loaded.
  function pdfFileName() {
    return documentFileName({ project: projects.find((p) => p.id === (projectIdFromParams || variation?.projectId))?.name, number: variation?.variationNumber, type: "VAR" });
  }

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
      a.download = pdfFileName();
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

  // Wait for the lines too: a page that opens on "Total $0.00" beside a live
  // Approve button is showing a wrong price, however briefly.
  const linesLoading =
    isEditMode && !!variation &&
    (baseline === null ||
      (existingVariationBills.length > 0 && projectBillsLoading) ||
      (existingVariationTimesheets.length > 0 && projectTimesheetsLoading));

  if (variationLoading || linesLoading) {
    return (
      <div className="flex h-full flex-col" data-testid="loading-skeleton">
        <div className="flex h-11 items-center gap-2.5 border-b border-[hsl(var(--sheet-border))] px-5">
          <div className="h-4 w-24 animate-pulse rounded bg-muted" /><span className="flex-1" /><div className="h-7 w-28 animate-pulse rounded bg-muted" />
        </div>
        <div className="space-y-4 px-4 py-4 md:px-6">
          <div className="h-6 w-64 animate-pulse rounded bg-muted" />
          <div className="h-[76px] animate-pulse rounded-lg bg-[hsl(var(--sheet-tint))]" />
          {[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-muted/60" />)}
        </div>
      </div>
    );
  }

  const status = variation?.status ?? "draft";
  const v = variation as any;
  const projectId = form.watch("projectId");
  const projectName = projects.find((p) => p.id === projectId)?.name || "";
  const totals = calculateTotals();
  const selectedBills = getSelectedBills();
  const selectedTimesheets = getSelectedTimesheets();
  const lineCount = costLines.length + selectedBills.length + selectedTimesheets.length + allowanceLines.length;
  const hasImports = lineCount > costLines.length;
  // Everything in the table before the global markup, so the first two figures add to the third.
  const costsCents = totals.subtotalCents - totals.globalMarkupCents;
  const kinds = [
    ...["Material", "Labour", "Subcontractor", "Fee"].filter((t) => costLines.some((l) => l.type === t) || (t === "Labour" && selectedTimesheets.length > 0))
      .map((t) => ({ Material: "Materials", Subcontractor: "Subcontractors", Fee: "Fees" } as Record<string, string>)[t] ?? t),
    ...(selectedBills.length ? ["Bills"] : []),
    ...(allowanceLines.length ? ["Allowances"] : []),
  ];
  const kindsText = kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} & ${kinds[kinds.length - 1]}` : kinds[0];
  const lineMarkup = costLines.some((l) => (l.markupPercent ?? 0) !== 0);
  const stats: VariationStat[] = [
    {
      label: hasImports ? "Costs ex GST" : "Cost lines ex GST", value: variationMoney(costsCents), testId: "stat-cost-lines",
      sub: lineCount ? `${lineCount} line${lineCount === 1 ? "" : "s"} · ${kindsText}` : "No lines yet",
    },
    {
      label: `Markup (${globalMarkupValue()}%)`, value: variationMoney(totals.globalMarkupCents), testId: "stat-markup",
      sub: totals.globalMarkupCents !== 0 && totals.subtotalCents > 0
        ? `Global markup · ${((totals.globalMarkupCents / totals.subtotalCents) * 100).toFixed(1)}% margin`
        : lineMarkup ? "Marked up line by line" : "No global markup",
    },
    { label: "Subtotal ex GST", value: variationMoney(totals.subtotalCents), sub: `${signedVariationMoney(totals.gstCents)} GST (10%)`, testId: "stat-subtotal" },
    { label: "Total inc GST", value: variationMoney(totals.totalCents), sub: `Contract ${signedVariationMoney(totals.totalCents)}`, accent: true, testId: "stat-total" },
  ];

  const daysChanged = form.watch("daysChanged") ?? 0;
  const updatesSchedule = form.watch("updatesSchedule");
  const deadline = form.watch("approvalDeadline");
  const daysText = `${daysChanged > 0 ? "+" : ""}${daysChanged} day${Math.abs(daysChanged) === 1 ? "" : "s"}`;
  const sentDate = variationDate(v?.portalSentAt);
  const subtitle = !isEditMode ? (
    projectName ? `For ${projectName}` : "Pick the work, price it, then create it"
  ) : isApproved ? (
    <span data-testid="banner-locked">{`Approved ${variationDate(v.approvedDate ?? v.clientSignedDate) ?? ""}`.trim()} · Locked. To change it, reject it first; the reason is kept on record</span>
  ) : sentLock ? (
    <span data-testid="banner-sent-locked">{sentDate ? `Sent ${sentDate} · ` : ""}{isSigned ? `Signed by ${v.clientSignedName}, waiting on you` : "Waiting on client approval"} · Click Edit to modify</span>
  ) : status === "rejected" ? (
    `Rejected${v.rejectionReason ? ` · ${v.rejectionReason}` : ""}`
  ) : (
    sentDate ? `Sent ${sentDate}` : `Created ${variationDate(v?.createdAt)} · Not sent yet`
  );

  const saving = createMutation.isPending || updateMutation.isPending;
  const revisionLink = (row: any, testId: string) => (
    <button type="button" onClick={() => setLocation(`${variationListPath(projectIdFromParams)}/${row.id}`)} className="font-medium text-foreground underline underline-offset-2 hover:text-primary" data-testid={testId}>
      {row.variationNumber}
    </button>
  );

  // ── cost table ────────────────────────────────────────────────────────────
  const visibleCols = columns.filter((c) => c.visible);
  const gridTemplate = `${visibleCols.map((c) => (c.id === "name" ? `minmax(${c.widthPx}px, 1fr)` : `${c.widthPx}px`)).join(" ")} 32px`;
  const tableWidth = visibleCols.reduce((s, c) => s + c.widthPx, 0) + 32;
  const pill = (type: string) => (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-medium", VARIATION_TYPE_COLORS[type] || VARIATION_TYPE_COLORS.Material)}>{type}</span>
  );
  const removeButton = (onClick: () => void, testId: string) => !isLocked && (
    <button type="button" onClick={onClick} aria-label="Remove line" className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-[hsl(var(--mdt-group))] hover:text-destructive" data-testid={testId}>
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  );
  const nameBlock = (name: React.ReactNode, sub?: React.ReactNode) => (
    <div className="min-w-0 px-1.5 py-1 leading-4">
      <p className="break-words text-xs font-medium">{name}</p>
      {sub && <p className="break-words text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  );
  const plain = (value: React.ReactNode, cls?: string) => <span className={cn("px-1.5 py-1 text-xs tabular-nums", cls)}>{value}</span>;

  /** Bills, hours and allowances sit in the same table as the typed lines. */
  type ImportedLine = {
    key: string; group: string; testId: string; type: string; name: string; sub?: string | null;
    qty?: string; unit?: string; rate?: number; ex: number; inc: number; remove: () => void; removeTestId: string; allowance?: number;
  };
  const imported: ImportedLine[] = [
    ...selectedBills.map((b: any) => ({
      key: `bill-${b.id}`, group: "Bills", testId: `row-bill-${b.id}`, type: "Bill", name: b.supplierName || "Supplier",
      sub: [b.billNumber, variationDate(b.billDate)].filter(Boolean).join(" · "),
      ex: centsToDollars(billExGstCents(b)), inc: centsToDollars(b.total || 0),
      remove: () => setSelectedBillIds((prev) => prev.filter((x) => x !== b.id)), removeTestId: `button-remove-bill-${b.id}`,
    })),
    ...selectedTimesheets.map((t: any) => {
      const hours = Number(t.duration) || 0;
      const ex = toNumber(t.total);
      return {
        key: `time-${t.id}`, group: "Labour from timesheets", testId: `row-timesheet-${t.id}`, type: "Labour", name: getUserName(t.userId), sub: variationDate(t.date),
        qty: String(Math.round(hours * 100) / 100), unit: "hr", rate: hours ? ex / hours : undefined, ex, inc: ex * 1.1,
        remove: () => setSelectedTimesheetIds((prev) => prev.filter((x) => x !== t.id)), removeTestId: `button-remove-timesheet-${t.id}`,
      };
    }),
    ...allowanceLines.map((l, i) => ({
      key: `allowance-${i}`, group: "Allowances", testId: `row-allowance-${i}`, type: "Allowance", name: l.description,
      ex: l.amount, inc: l.taxable ? l.amount * 1.1 : l.amount, remove: () => deleteAllowanceLine(i), removeTestId: `button-delete-allowance-${i}`, allowance: i,
    })),
  ];
  const allowanceName = (i: number) => (
    <AutoTextarea
      value={allowanceLines[i].description} minRows={1}
      onChange={(e) => updateAllowanceLine(i, "description", e.target.value.replace(/\n/g, " "))}
      placeholder="e.g. Kitchen allowance adjustment" className={cn(CELL, "h-auto min-h-7 py-1.5 text-xs font-medium leading-4")} data-testid={`input-allowance-description-${i}`}
    />
  );
  // Often negative (a deduction), so no `min`.
  const allowanceAmount = (i: number) => (
    <NumericInput value={allowanceLines[i].amount} decimals={2} onCommit={(n) => updateAllowanceLine(i, "amount", n ?? 0)} emptyValue={0} className={cn(CELL, "text-right text-xs md:text-xs tabular-nums")} data-testid={`input-allowance-amount-${i}`} />
  );
  const allowanceMarkup = (i: number) => (
    <Checkbox
      checked={allowanceLines[i].applyGlobalMarkup} onCheckedChange={(on) => updateAllowanceLine(i, "applyGlobalMarkup", on === true)}
      aria-label="Apply global markup to this adjustment"
      title={allowanceLines[i].applyGlobalMarkup ? "Global markup applies to this adjustment" : "At cost: no global markup on this adjustment"}
      data-testid={`checkbox-allowance-markup-${i}`}
    />
  );
  const importedCell = (l: ImportedLine, columnId: string) => {
    const i = l.allowance;
    switch (columnId) {
      case "type": return <span className="px-1.5 py-1">{pill(l.type)}</span>;
      case "name": return i !== undefined && !isLocked ? allowanceName(i) : nameBlock(l.name || "—", l.sub);
      case "qty": return plain(l.qty ?? "");
      case "unit": return plain(l.unit ?? "", "text-muted-foreground");
      case "unitCostExTax": return plain(l.rate !== undefined ? formatCurrency(l.rate) : "");
      case "unitCostIncTax": return plain(l.rate !== undefined ? formatCurrency(l.rate * 1.1) : "");
      case "markup": return i === undefined ? null : <span className="px-1.5 py-1">{allowanceMarkup(i)}</span>;
      case "amtExTax": return i !== undefined && !isLocked ? allowanceAmount(i) : plain(formatCurrency(l.ex), cn("font-medium", l.ex < 0 && "text-[hsl(var(--mdt-danger))]"));
      case "amtIncTax": return plain(formatCurrency(l.inc), "text-muted-foreground");
      default: return null;
    }
  };
  const tableRow = (key: React.Key, testId: string, cell: (id: string) => React.ReactNode, remove: React.ReactNode, faded = false) => (
    <div key={key} role="row" data-testid={testId} className={cn("grid items-start border-t border-[hsl(var(--sheet-border))] py-1 hover:bg-[hsl(var(--mdt-hover))]", faded && "opacity-50")} style={{ gridTemplateColumns: gridTemplate }}>
      {visibleCols.map((c) => (
        <div key={c.id} className={cn("flex min-h-7 min-w-0 items-center px-0.5", VARIATION_COL_ALIGN[c.id] === "right" && "justify-end text-right", VARIATION_COL_ALIGN[c.id] === "center" && "justify-center")}>
          {cell(c.id)}
        </div>
      ))}
      <div className="flex min-h-7 items-center justify-center">{remove}</div>
    </div>
  );
  const phoneCard = (key: React.Key, testId: string, body: React.ReactNode, faded = false) => (
    <div key={key} className={cn("rounded-[7px] border border-[hsl(var(--sheet-border))] px-2.5 py-2", faded && "opacity-50")} data-testid={testId}>{body}</div>
  );
  const phoneRead = (o: { type: string; code?: string; name: string; sub?: string | null; rate?: string; ex: number; inc: number }) => (
    <>
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">{pill(o.type)}<span className="min-w-0 break-words">{o.code}</span></div>
      <div className="mt-1.5 flex items-start justify-between gap-3 text-xs font-semibold"><span className="min-w-0 break-words">{o.name || "—"}</span><span className="flex-shrink-0 tabular-nums">{formatCurrency(o.ex)} ex</span></div>
      {o.sub && <p className="mt-0.5 break-words text-[11px] text-muted-foreground">{o.sub}</p>}
      <div className="mt-0.5 flex items-start justify-between gap-3 text-[11px] tabular-nums text-muted-foreground"><span>{o.rate}</span><span className="flex-shrink-0">{formatCurrency(o.inc)} inc</span></div>
    </>
  );
  const phoneField = (label: string, field: React.ReactNode) => (
    <div className="min-w-0"><p className="text-[10px] text-muted-foreground">{label}</p><div className="flex min-h-8 items-center rounded-md border border-[hsl(var(--sheet-border))]">{field}</div></div>
  );
  const codeText = (codeId: string) => { const c = allCostCodes.find((x) => x.id === codeId); return c ? `${c.code} · ${c.title}` : codeId; };
  const lineIncTax = (l: CostLine) => getCostLineAmountExTax(l) * (l.taxable ? 1.1 : 1);

  const phoneLines = (
    <div className="space-y-1.5">
      {costLines.map((line, i) => phoneCard(i, `row-cost-line-${i}`, isLocked ? phoneRead({
        type: line.type, code: line.costCode && codeText(line.costCode), name: line.name || line.description, sub: line.name ? line.description : null,
        rate: `${line.quantity} ${line.unitType || "each"} × ${formatCurrency(line.unitCostExTax || 0)} ex GST${line.markupPercent ? ` + ${line.markupPercent}%` : ""}`,
        ex: getCostLineAmountExTax(line), inc: lineIncTax(line),
      }) : (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <div className="w-28">{renderCostLineCell("type", line, i)}</div><span className="flex-1" />
            {renderCostLineCell("visible", line, i)}{removeButton(() => deleteCostLine(i), `button-delete-${i}`)}
          </div>
          {phoneField("Item / Description", renderCostLineCell("name", line, i))}
          {phoneField("Cost code", renderCostLineCell("costCode", line, i))}
          <div className="grid grid-cols-2 gap-2">
            {phoneField("Qty", renderCostLineCell("qty", line, i))}{phoneField("Unit", renderCostLineCell("unit", line, i))}
            {phoneField("Unit cost ex GST", renderCostLineCell("unitCostExTax", line, i))}{phoneField("Markup %", renderCostLineCell("markup", line, i))}
          </div>
          <p className="flex justify-between text-xs tabular-nums"><span className="font-semibold">{formatCurrency(getCostLineAmountExTax(line))} ex</span><span className="text-muted-foreground">{formatCurrency(lineIncTax(line))} inc</span></p>
        </div>
      ), !line.showInPdf))}
      {imported.map((l) => phoneCard(l.key, l.testId, (
        l.allowance !== undefined && !isLocked ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">{pill(l.type)}{removeButton(l.remove, l.removeTestId)}</div>
            {phoneField("Description", allowanceName(l.allowance))}
            {phoneField("Adjustment ex GST", allowanceAmount(l.allowance))}
            <label className="flex items-center gap-2 text-xs">{allowanceMarkup(l.allowance)}Apply the global markup</label>
          </div>
        ) : (
          <>
            {phoneRead({ type: l.type, name: l.name, sub: l.sub, rate: l.rate !== undefined ? `${l.qty} ${l.unit} × ${formatCurrency(l.rate)} ex GST` : undefined, ex: l.ex, inc: l.inc })}
            {!isLocked && <div className="mt-1 flex justify-end">{removeButton(l.remove, l.removeTestId)}</div>}
          </>
        )
      )))}
    </div>
  );

  const desktopLines = (
    <div className="overflow-x-auto rounded-[7px] border border-[hsl(var(--sheet-border))]">
      <div style={{ minWidth: tableWidth }}>
        <div role="row" className="grid bg-[hsl(var(--sheet-tint))]" style={{ gridTemplateColumns: gridTemplate }}>
          {visibleCols.map((c, ci) => (
            <div key={c.id} role="columnheader" className={cn("group/header relative flex h-7 items-center whitespace-nowrap px-2 text-[10.5px] font-semibold text-muted-foreground", VARIATION_COL_ALIGN[c.id] === "right" && "justify-end", VARIATION_COL_ALIGN[c.id] === "center" && "justify-center")}>
              {c.label}
              {ci < visibleCols.length - 1 && (
                <div
                  className={cn("absolute right-0 top-0 z-10 h-full w-1 cursor-col-resize", resizingColumn === c.id ? "bg-primary" : "opacity-0 hover:bg-primary group-hover/header:opacity-100")}
                  style={{ touchAction: "none" }} onMouseDown={(e) => handleColumnResizeStart(e, c.id)} data-testid={`resize-handle-${c.id}`}
                />
              )}
            </div>
          ))}
          <div role="columnheader" />
        </div>
        {costLines.map((line, i) => tableRow(i, `row-cost-line-${i}`, (cid) => renderCostLineCell(cid, line, i), removeButton(() => deleteCostLine(i), `button-delete-${i}`), !line.showInPdf))}
        {imported.map((l, i) => (
          <div key={l.key}>
            {imported[i - 1]?.group !== l.group && (
              <div className="border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-band))] px-2 py-1 text-[11px] font-semibold" data-testid={`group-${l.type.toLowerCase()}`}>
                {l.group}<span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{formatCurrency(imported.filter((x) => x.group === l.group).reduce((s, x) => s + x.ex, 0))} ex GST</span>
              </div>
            )}
            {tableRow(l.key, l.testId, (cid) => importedCell(l, cid), removeButton(l.remove, l.removeTestId))}
          </div>
        ))}
        {lineCount === 0 && <p className="border-t border-[hsl(var(--sheet-border))] px-3 py-5 text-center text-xs text-muted-foreground">No cost lines yet. Add a line, or import bills, labour or allowances.</p>}
      </div>
    </div>
  );

  const importButtons = !isLocked && (
    <>
      <span className="text-[11px] text-muted-foreground">Import:</span>
      <button type="button" className={smallButton} onClick={() => setBillsModalOpen(true)} data-testid="button-import-bills">Bills</button>
      <button type="button" className={smallButton} onClick={() => setLabourModalOpen(true)} data-testid="button-import-labour">Labour</button>
      <button type="button" className={smallButton} onClick={() => setAllowancesModalOpen(true)} data-testid="button-import-allowance">Allowances</button>
      <button type="button" className={cn(smallButton, "bg-card font-semibold")} onClick={addCostLine} data-testid="button-add-cost-line">+ Add line</button>
    </>
  );
  const columnsMenu = !isMobile && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" title="Columns" aria-label="Columns" className={cn(smallButton, "w-6 justify-center px-0")} data-testid="button-column-visibility"><Columns className="h-3 w-3" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <div className="px-2 py-1.5 text-sm font-semibold">Columns</div>
        {columns.map((column, ci) => (
          <DropdownMenuItem key={column.id} onSelect={(e) => e.preventDefault()} className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center">
              <Checkbox checked={column.visible} onCheckedChange={() => toggleColumn(column.id)} className="mr-2 flex-shrink-0" data-testid={`checkbox-column-${column.id}`} />
              <span className="truncate">{column.label}</span>
            </div>
            <div className="flex flex-shrink-0 items-center gap-0.5">
              <button type="button" onClick={(e) => { e.stopPropagation(); moveColumnUp(column.id); }} disabled={ci === 0} className={cn("rounded p-0.5 hover-elevate", ci === 0 && "cursor-not-allowed opacity-30")} data-testid={`button-move-column-up-${column.id}`}><ChevronUp className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={(e) => { e.stopPropagation(); moveColumnDown(column.id); }} disabled={ci === columns.length - 1} className={cn("rounded p-0.5 hover-elevate", ci === columns.length - 1 && "cursor-not-allowed opacity-30")} data-testid={`button-move-column-down-${column.id}`}><ChevronDown className="h-3.5 w-3.5" /></button>
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // ── right rail ────────────────────────────────────────────────────────────
  const scheduleNote = daysChanged === 0
    ? "No days added, so the schedule stays as it is."
    : updatesSchedule ? daysChanged > 0 ? `Approving pushes the project schedule out by ${daysText.slice(1)}.` : `Approving pulls the project schedule in by ${daysText.replace("-", "")}.` : "Approving leaves the project schedule alone.";
  const detailsBody = (
    <div>
      <RailFact label="Variation no." testId="text-variation-number">
        {!isEditMode ? (
          <NewDocumentNumber type="variation" projectId={form.watch("projectId")} override={numberOverride} onOverride={setNumberOverride} className="text-xs" />
        ) : (
          <span className="inline-flex items-center gap-1">
            <NumberText>{form.watch("variationNumber")}</NumberText>
            {variation?.status === "draft" && (
              <NumberOverrideButton
                type="variation" id={variation.id} number={variation.variationNumber}
                invalidate={[["/api/variations"], [`/api/variations/${variation.id}`]]}
                onChanged={(n) => form.setValue("variationNumber", n)}
              />
            )}
          </span>
        )}
      </RailFact>
      <RailFact label="Approval deadline" testId="text-approval-deadline">
        {isLocked ? (variationDate(deadline) ?? "—") : (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className={smallButton} data-testid="button-approval-deadline"><CalendarIcon className="h-3 w-3" />{variationDate(deadline) ?? "Pick a date"}</button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="end">
              <Calendar mode="single" selected={deadline} onSelect={(d) => form.setValue("approvalDeadline", d, { shouldDirty: true })} initialFocus />
            </PopoverContent>
          </Popover>
        )}
      </RailFact>
      <RailFact label="EOT / Days changed" testId="text-days-changed">
        {isLocked ? daysText : (
          <span className="flex items-center gap-1.5">
            <Input
              type="number" placeholder="0" className="h-7 w-14 text-right text-xs md:text-xs" value={form.watch("daysChanged") ?? ""}
              onChange={(e) => { const n = parseInt(e.target.value, 10); form.setValue("daysChanged", Number.isNaN(n) ? undefined : n, { shouldDirty: true }); }}
              data-testid="input-days-changed"
            />
            days
          </span>
        )}
      </RailFact>
      <RailFact label={isLocked ? "On approval" : isEditMode ? "Updates schedule" : "Updates project schedule on approval"} testId="row-updates-schedule">
        {isLocked ? (
          <span className={cn("rounded px-1.5 py-0.5 text-[10.5px] font-medium", updatesSchedule ? "bg-[#edf6f1] text-[#3b8160] dark:bg-[#24382e] dark:text-[#8fcfae]" : "bg-[hsl(var(--sheet-band))] text-muted-foreground")} data-testid="badge-updates-schedule">
            {updatesSchedule ? "Updates schedule" : "Schedule unchanged"}
          </span>
        ) : (
          <Switch checked={updatesSchedule} onCheckedChange={(on) => form.setValue("updatesSchedule", on, { shouldDirty: true })} className="origin-right scale-75" aria-label="Updates project schedule on approval" data-testid="switch-updates-schedule" />
        )}
      </RailFact>
      {!isApproved && <p className="mt-1 text-[11px] leading-4 text-muted-foreground" data-testid="text-schedule-hint">{scheduleNote}</p>}
    </div>
  );
  const approvalHint = v?.clientSignedDate ? `${status === "rejected" ? "Rejected" : "Signed"} ${variationDate(v.clientSignedDate)}` : v?.portalViewedAt ? `Opened ${variationDate(v.portalViewedAt)}` : sentDate ? `Sent ${sentDate}` : "Not sent yet";
  const rail = (
    <>
      {isEditMode && (
        <RailSection phone={isMobile} title="Client Approval" hint={approvalHint} testId="section-signing-status">
          <SigningStatusStrip
            portalSentAt={v?.portalSentAt} portalViewedAt={v?.portalViewedAt} clientSignedName={v?.clientSignedName} clientSignedDate={v?.clientSignedDate}
            status={status} rejectionReason={v?.rejectionReason} delivery={latestDelivery}
          />
          {isSigned && signedSend && <SignedDocument variationId={effectiveVariationId!} send={signedSend} />}
          <VariationRemindersSection
            variationId={effectiveVariationId!} status={status} portalSentAt={v?.portalSentAt} approvalDeadline={v?.approvalDeadline} signed={!!v?.clientSignedDate}
          />
        </RailSection>
      )}
      {isMobile && !isEditMode ? (
        <FoldRow title="Details & Schedule" open testId="section-details">{detailsBody}</FoldRow>
      ) : (
        <RailSection phone={isMobile} title="Details & Schedule" hint={`${daysText} · ${updatesSchedule ? "Updates schedule" : "Schedule unchanged"}`} testId="section-details">{detailsBody}</RailSection>
      )}
      {isEditMode && projectId && (
        <LinkedRecords
          phone={isMobile} projectId={projectId} variationId={effectiveVariationId!} status={status} onApprove={() => setApproveDialogOpen(true)}
          costCodes={Array.from(new Set(costLines.map((l) => l.costCode).filter(Boolean))).map((c) => ({ id: c, label: codeText(c) }))}
          allowances={allowanceLines.map((l) => ({ id: l.sourceEstimateItemId ?? null, label: l.description || "Allowance" }))}
        />
      )}
      {isEditMode && <VariationNotes variationId={effectiveVariationId!} phone={isMobile} />}
      {isEditMode && (
        <RailSection phone={isMobile} title="Activity" testId="section-activity">
          <VariationActivityFeed variation={variation} variationId={effectiveVariationId!} userName={getUserName} />
        </RailSection>
      )}
    </>
  );

  // ── the foot of the document ──────────────────────────────────────────────
  const intro = form.watch("introductionText");
  const closing = form.watch("closingText");
  const terms = form.watch("termsAndConditions");
  const hasTemplates = (companySettings?.termsTemplates?.length ?? 0) > 0 || !!companySettings?.termsAndConditions;
  const templateName = selectedTemplateId === "company-default" ? "Company Default" : companySettings?.termsTemplates?.find((t) => t.id === selectedTemplateId)?.name;
  const docRows = (
    <div className="space-y-1.5" data-testid="section-documentation">
      <FoldRow title="Closing text" hint={closing ? closing.split("\n")[0].slice(0, 70) : "None"} testId="section-closing-text">
        {isLocked ? <p className="whitespace-pre-wrap text-xs">{closing || "No closing text."}</p> : (
          <AutoTextarea placeholder="Enter closing text" minRows={2} className="bg-card text-xs" {...form.register("closingText")} value={closing ?? ""} data-testid="textarea-closing" />
        )}
      </FoldRow>
      <FoldRow title="Terms & Conditions" hint={terms ? templateName ?? "Added" : "None"} testId="section-terms">
        {isLocked ? <p className="whitespace-pre-wrap text-xs">{terms || "No terms on this variation."}</p> : (
          <div className="space-y-2">
            {hasTemplates && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">Template</span>
                <Select
                  value={selectedTemplateId}
                  onValueChange={(tid) => {
                    if (!tid) return;
                    setSelectedTemplateId(tid);
                    const content = tid === "company-default" ? companySettings?.termsAndConditions : companySettings?.termsTemplates?.find((t) => t.id === tid)?.content;
                    if (content) form.setValue("termsAndConditions", content, { shouldDirty: true });
                  }}
                >
                  <SelectTrigger className="h-7 w-56 text-xs" data-testid="select-terms-template"><SelectValue placeholder="Choose a template…" /></SelectTrigger>
                  <SelectContent>
                    {companySettings?.termsAndConditions && <SelectItem value="company-default">Company Default</SelectItem>}
                    {companySettings?.termsTemplates?.map((tpl) => <SelectItem key={tpl.id} value={tpl.id}>{tpl.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <span className="flex-1" />
                {terms && (
                  <button type="button" onClick={() => { form.setValue("termsAndConditions", "", { shouldDirty: true }); setSelectedTemplateId(""); }} className="text-[11px] font-medium text-muted-foreground hover:text-foreground" data-testid="button-clear-terms">Clear</button>
                )}
              </div>
            )}
            <AutoTextarea placeholder={hasTemplates ? "Enter terms & conditions, or choose a template above" : "Enter terms & conditions"} minRows={3} maxRows={20} className="bg-card text-xs" {...form.register("termsAndConditions")} value={terms ?? ""} data-testid="textarea-terms" />
            {!hasTemplates && <p className="text-[11px] text-muted-foreground">No templates yet. <a href="/settings" className="text-primary hover:underline">Add them in Company Settings</a>.</p>}
          </div>
        )}
      </FoldRow>
      <FoldRow title="Attachments" hint={attachments.length ? `${attachments.length} file${attachments.length === 1 ? "" : "s"}` : "None"} testId="section-attachments">
        <input ref={attachmentInputRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) { handleUploadAttachment(f); e.target.value = ""; } }} />
        <div className="space-y-1.5 text-xs">
          {attachments.length === 0 && <p className="text-muted-foreground" data-testid="attachments-empty">{isEditMode ? "No attachments added." : "Create the variation first, then add files."}</p>}
          {attachments.map((att, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <Paperclip className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
              <a href={att.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 break-words hover:underline">{att.name}</a>
              {att.size && <span className="flex-shrink-0 text-[11px] text-muted-foreground">{(att.size / 1024).toFixed(0)}KB</span>}
              {isEditMode && removeButton(() => handleDeleteAttachment(idx), `button-delete-attachment-${idx}`)}
            </div>
          ))}
          {isEditMode && !isLocked && (
            <button type="button" onClick={() => attachmentInputRef.current?.click()} disabled={uploadingAttachment} className={smallButton} data-testid="button-upload-attachment">
              {uploadingAttachment ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}Upload
            </button>
          )}
        </div>
      </FoldRow>
    </div>
  );

  const green = "border-[#3b8160] bg-[#3b8160] text-white hover:bg-[#33704f]";
  const plum = "border-primary bg-primary text-primary-foreground hover:bg-primary/90";
  const canReject = isEditMode && (status === "pending" || isApproved);
  const rejectButtonId = isApproved ? "button-reject-approved" : "button-reject";
  const spin = <Loader2 className="h-3 w-3 animate-spin" />;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="page-variation-detail">
      <VariationBar
        label={isEditMode ? displayNumber(form.watch("variationNumber")) || "Variation" : "New variation"}
        status={isEditMode ? <VariationStatusDot status={status} testId="status-variation" /> : undefined}
        onBack={handleCancel}
      >
        {/* No preview once signed: it draws the variation as it is NOW, which
            may not be what was signed. The archived PDF stands in for it. */}
        {!isMobile && isEditMode && !isSigned && <button type="button" onClick={() => setPreviewOpen(true)} className={barButton} data-testid="button-preview-variation">Preview</button>}
        {!isMobile && canReject && (
          <button type="button" onClick={() => setRejectDialogOpen(true)} disabled={rejectMutation.isPending} className={cn(barButton, "text-[hsl(var(--mdt-danger))]")} data-testid={rejectButtonId}>Reject</button>
        )}
        {!isMobile && status === "action" && (
          <button type="button" onClick={() => sendForApprovalMutation.mutate()} disabled={sendForApprovalMutation.isPending} className={barButton} data-testid="button-send-for-approval">
            {sendForApprovalMutation.isPending ? spin : <Send className="h-3 w-3" />}Send for Approval
          </button>
        )}
        {!isMobile && status === "pending" && (
          <button type="button" onClick={() => setApproveDialogOpen(true)} disabled={approveMutation.isPending} className={cn(barButton, green)} data-testid="button-approve"><Check className="h-3 w-3" />Approve</button>
        )}
        {sentLock && <button type="button" onClick={() => setConfirmEditOpen(true)} className={cn(barButton, plum)} data-testid="button-edit-variation">Edit</button>}
        {!isEditMode && <button type="button" onClick={handleCancel} className={barButton} data-testid="button-cancel">Cancel</button>}
        {/* Filled only when there is something to save. */}
        {!isLocked && (
          <button type="button" onClick={form.handleSubmit(onSubmit)} disabled={saving || (isEditMode && !isDirty)} className={cn(barButton, (!isEditMode || isDirty) && plum)} data-testid="button-save">
            {saving && spin}{!isEditMode ? (isMobile ? "Create" : "Create Variation") : isDirty ? (isMobile ? "Save" : "Save Changes") : "Saved"}
          </button>
        )}
        {isEditMode && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn(barButton, "w-7 justify-center px-0")} aria-label="More actions" title="More actions" data-testid="button-variation-menu"><MoreHorizontal className="h-3.5 w-3.5" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={handleDownloadPdf} disabled={pdfGenerating} data-testid="button-download-pdf"><Download className="mr-2 h-3.5 w-3.5" />Download PDF</DropdownMenuItem>
              <DropdownMenuItem onClick={handleOpenSendModal} data-testid="button-send-to-client"><Mail className="mr-2 h-3.5 w-3.5" />Send to Client</DropdownMenuItem>
              {status === "draft" && (
                <DropdownMenuItem onClick={() => moveToActionMutation.mutate()} disabled={moveToActionMutation.isPending} data-testid="button-move-to-action"><Send className="mr-2 h-3.5 w-3.5" />Move to Action</DropdownMenuItem>
              )}
              {/* Always there: an approved variation is locked, so this is the only way to draft a change to it. */}
              <DropdownMenuItem onClick={handleDuplicate} disabled={duplicateMutation.isPending} data-testid="button-duplicate-variation"><Copy className="mr-2 h-3.5 w-3.5" />Duplicate</DropdownMenuItem>
              {isMobile && canReject && <DropdownMenuItem onClick={() => setRejectDialogOpen(true)} className="text-destructive" data-testid={rejectButtonId}><X className="mr-2 h-3.5 w-3.5" />Reject</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </VariationBar>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden" data-testid="variation-frame">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)}>
            <div className="space-y-3 px-4 pb-1 pt-3.5 md:px-6">
              <div>
                {isLocked ? (
                  <h1 className="break-words text-lg font-bold leading-6 md:text-xl" data-testid="text-name">{form.watch("name")}</h1>
                ) : (
                  <FormField control={form.control} name="name" render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <Input placeholder="Variation name *" className="-ml-2 h-9 border-transparent bg-transparent px-2 text-lg font-bold shadow-none hover:border-[hsl(var(--sheet-border))] focus-visible:ring-1 md:text-xl" {...field} data-testid="input-name" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                )}
                <p className="mt-0.5 text-xs text-muted-foreground" data-testid="text-variation-subtitle">{isMobile && isEditMode && projectName ? `${projectName} · ` : ""}{subtitle}</p>
              </div>
              {(v?.supersedes || v?.supersededBy) && (
                <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground" data-testid="banner-revision-chain">
                  <GitBranch className="h-3.5 w-3.5 flex-shrink-0" />
                  {v.supersedes && <span>Revises {revisionLink(v.supersedes, "link-supersedes")}{v.supersedes.status === "rejected" ? ", which was rejected." : "."}</span>}
                  {v.supersededBy && (
                    <span>Replaced by {revisionLink(v.supersededBy, "link-superseded-by")}{(v.supersededByCount ?? 1) > 1 ? ` and ${v.supersededByCount - 1} earlier revision${v.supersededByCount === 2 ? "" : "s"}.` : "."}</span>
                  )}
                </p>
              )}
              {isPendingWithClient && editUnlocked && (
                <p className="rounded-[7px] border border-amber/40 bg-amber-light px-3 py-2 text-xs text-muted-foreground" data-testid="banner-editing-sent">
                  Editing a variation the client already has. They keep seeing the version you sent until you send it again, and they can't approve it if the total or days change.
                </p>
              )}
              <VariationStats stats={stats} />
            </div>

            <div className="lg:flex lg:items-stretch">
              <main className="min-w-0 flex-1 space-y-5 px-4 py-4 md:px-6">
                {isLocked && intro && (
                  <section data-testid="section-general-info">
                    <SectionTitle>Introduction</SectionTitle>
                    <p className={cn("whitespace-pre-wrap text-xs leading-5", !introOpen && "line-clamp-2")} data-testid="text-introduction">{intro}</p>
                    {(intro.length > 180 || intro.split("\n").length > 2) && (
                      <button type="button" className="text-[11px] font-medium text-muted-foreground hover:text-foreground" onClick={() => setIntroOpen((o) => !o)} data-testid="button-toggle-introduction">{introOpen ? "Show less" : "Show more"}</button>
                    )}
                  </section>
                )}
                {/* Disables every native control in the document while it is locked. */}
                <fieldset disabled={isLocked} className="min-w-0 space-y-5">
                  {!isLocked && (
                    <section data-testid="section-general-info">
                      <SectionTitle>Introduction</SectionTitle>
                      <AutoTextarea placeholder="A line or two for the client" minRows={1} className="bg-transparent text-xs" {...form.register("introductionText")} value={intro ?? ""} data-testid="textarea-introduction" />
                    </section>
                  )}
                  <section data-testid="section-cost-lines">
                    <SectionTitle
                      hint={isMobile ? `(${lineCount})` : `${variationMoney(costsCents)} ex GST`}
                      actions={<div className="flex flex-wrap items-center gap-1.5">{importButtons}{columnsMenu}</div>}
                    >
                      Cost lines
                    </SectionTitle>
                    {isMobile ? phoneLines : desktopLines}
                    {!isLocked && (
                      <button type="button" onClick={() => addAllowanceLine()} className="mt-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground" data-testid="button-add-allowance">+ Manual allowance adjustment</button>
                    )}
                  </section>
                  <section className="ml-auto w-full rounded-lg bg-[hsl(var(--sheet-tint))] px-3.5 py-3 md:w-[340px]" data-testid="summary-panel">
                    <h2 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.03em] text-muted-foreground">Variation Summary</h2>
                    {summaryRows.filter((r) => !r.hidden).map((r) => (
                      <div key={r.label} className="flex items-center justify-between gap-4 py-[3px] text-xs">
                        <span className="flex min-w-0 items-center gap-1 text-muted-foreground">{r.label}{r.adornment}</span>
                        <span className={cn("flex-shrink-0 font-medium tabular-nums", r.cents < 0 && "text-[hsl(var(--mdt-danger))]")} data-testid={r.testId}>{variationMoney(r.cents)}</span>
                      </div>
                    ))}
                    <div className="mt-1.5 flex items-center justify-between gap-4 rounded-md bg-[hsl(var(--primary-light))] px-2 py-1.5 text-sm md:rounded-none md:border-t md:border-[hsl(var(--sheet-border))] md:bg-transparent md:px-0 md:pb-0 md:pt-2 dark:bg-white/5 dark:md:bg-transparent">
                      <span className="font-semibold">Total (inc GST)</span>
                      <span className="flex-shrink-0 font-bold tabular-nums text-primary dark:text-[hsl(270_30%_78%)]" data-testid="text-total">{variationMoney(totals.totalCents)}</span>
                    </div>
                  </section>
                  {!isMobile && docRows}
                </fieldset>
              </main>
              <aside className="space-y-1.5 border-[hsl(var(--sheet-border))] px-4 pb-6 md:space-y-4 md:px-6 md:py-4 lg:w-[340px] lg:flex-shrink-0 lg:border-l" data-testid="variation-rail">
                {rail}
                {isMobile && <fieldset disabled={isLocked} className="min-w-0">{docRows}</fieldset>}
              </aside>
            </div>
          </form>
        </Form>
      </div>

      {isMobile && isEditMode && (!isSigned || status === "pending" || status === "action") && (
        <div className="flex flex-shrink-0 gap-2 border-t border-[hsl(var(--sheet-border))] bg-card px-4 py-2.5" data-testid="variation-phone-bar">
          {!isSigned && <button type="button" onClick={() => setPreviewOpen(true)} className={cn(barButton, "h-10 flex-1 justify-center text-[13px]")} data-testid="button-preview-variation">Preview PDF</button>}
          {status === "pending" && <button type="button" onClick={() => setApproveDialogOpen(true)} disabled={approveMutation.isPending} className={cn(barButton, green, "h-10 flex-1 justify-center text-[13px]")} data-testid="button-approve"><Check className="h-3.5 w-3.5" />Approve</button>}
          {status === "action" && <button type="button" onClick={() => sendForApprovalMutation.mutate()} disabled={sendForApprovalMutation.isPending} className={cn(barButton, plum, "h-10 flex-1 justify-center text-[13px]")} data-testid="button-send-for-approval">Send for Approval</button>}
        </div>
      )}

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
            <DialogDescription>
              This adds {variationMoney(totals.totalCents)} inc GST to the contract and locks the variation. {scheduleNote}
            </DialogDescription>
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
          filename={pdfFileName()}
          chip={[variation.variationNumber, variation.name].filter(Boolean).join(" · ")}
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
