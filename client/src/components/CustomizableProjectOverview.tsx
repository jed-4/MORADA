import { useState, useEffect, useMemo, useRef, useCallback, lazy, Suspense, type ReactNode } from "react";
import { ProjectJobStageControls } from "@/components/ProjectJobStageControls";
import { usePermission } from "@/hooks/use-permission";
import { useToolbarVisible } from "@/hooks/useToolbarVisible";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ClipboardCheck, Plus, Settings, SlidersHorizontal, ChevronDown, Search, PlusCircle, Check, LayoutGrid, Trash2, Lock, Users, Globe, Eye, Pencil, Star, Palette, Home, MessageSquare, ClipboardList, FileText, Calculator, FileBarChart, File, ListTree, Clock, CheckSquare, ListChecks, FileSearch, HelpCircle, CheckCircle, DollarSign, Receipt, AlertCircle, BookOpen, Timer, FolderOpen, Activity, MoreHorizontal, X, User, UserPlus, QrCode } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { EmptyState } from "@/components/EmptyState";
import { useClientPortal } from "@/hooks/use-client-portal";

// Tab content components — lazy-loaded to avoid circular module initialisation
// (CustomizableProjectOverview is itself used inside the project page that App.tsx
// routes to, so statically importing full page components creates TDZ cycles in
// the production bundle and triggers "Cannot access '…' before initialization".)
const ProjectActivity = lazy(() => import("@/pages/ProjectActivity"));
const Notes = lazy(() => import("@/pages/Notes"));
const Messages = lazy(() => import("@/pages/Messages"));
const ProjectScope = lazy(() => import("@/pages/ProjectScope"));
const Schedule = lazy(() => import("@/pages/Schedule"));
const Tasks = lazy(() => import("@/pages/Tasks"));
const Timesheets = lazy(() => import("@/pages/Timesheets"));
const ProjectFiles = lazy(() => import("@/pages/ProjectFiles"));
const Takeoff = lazy(() => import("@/pages/Takeoff"));
const SiteBoard = lazy(() => import("@/pages/SiteBoard"));
const ProjectEstimates = lazy(() => import("@/pages/ProjectEstimates"));
const Proposals = lazy(() => import("@/pages/Proposals"));
const Bills = lazy(() => import("@/pages/Bills"));
const Budget = lazy(() => import("@/pages/Budget"));
const Selections = lazy(() => import("@/pages/Selections"));
const SelectionDetail = lazy(() => import("@/pages/SelectionDetail"));
const RFQs = lazy(() => import("@/pages/RFQs"));
const RFIs = lazy(() => import("@/pages/RFIs"));
const Allowances = lazy(() => import("@/pages/Allowances"));
const ProjectReviews = lazy(() => import("@/pages/ProjectReviews"));
const Defects = lazy(() => import("@/pages/Defects"));
const PurchaseOrders = lazy(() => import("@/pages/PurchaseOrders"));
const Variations = lazy(() => import("@/pages/Variations"));
const ClientInvoices = lazy(() => import("@/pages/ClientInvoices"));
const SiteDiaryEntries = lazy(() => import("@/pages/SiteDiaryEntries"));
const ProjectTeam = lazy(() => import("@/pages/ProjectTeam"));
const ProjectChecklists = lazy(() => import("@/pages/ProjectChecklists"));
const Minutes = lazy(() => import("@/pages/Minutes"));

// Client portal sections. A client gets purpose-built read-only pages, not the
// builder's working screens with the buttons hidden — see client/src/pages/client.
const ClientSchedule = lazy(() => import("@/pages/client/ClientSchedule"));
const ClientAllowances = lazy(() => import("@/pages/client/ClientAllowances"));
const ClientOverview = lazy(() => import("@/pages/client/ClientOverview"));
const ClientSiteDiary = lazy(() => import("@/pages/client/ClientSiteDiary"));
const ClientDefectsTab = lazy(() => import("@/pages/client/ClientDefectsTab"));
const ClientSelections = lazy(() => import("@/pages/client/ClientSelections"));
const ClientSelectionDetail = lazy(() => import("@/pages/client/ClientSelectionDetail"));
const ClientVariations = lazy(() => import("@/pages/client/ClientVariations"));
const ClientInvoicesPage = lazy(() => import("@/pages/client/ClientInvoices"));
const ClientVariationDetail = lazy(() => import("@/pages/client/ClientVariationDetail"));
const ClientInvoiceDetailPage = lazy(() => import("@/pages/client/ClientInvoiceDetail"));
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Widget, type WidgetTitleAction } from "@/types/widgets";
import { dashboardConfigs, dashboardPersistence } from "./dashboard/DashboardWidgetRegistry";
import DashboardWidgetContainer from "./dashboard/DashboardWidgetContainer";

// Per-dashboard config: widget registry + persisted-layout keys (unchanged)
const projectDashboard = dashboardConfigs.project;
const projectPersistence = dashboardPersistence.project;
import { useProject } from "@/contexts/ProjectContext";
import { useAuth } from "@/hooks/use-auth";
import type { FieldCategoryWithOptions, DashboardView, UserRole, DashboardTheme, Contact } from "@shared/schema";
import DashboardThemeSettings from "./DashboardThemeSettings";
import EditContactDialog from "./EditContactDialog";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { useToast } from "@/hooks/use-toast";

// High-level tab groups for Project Overview matching sidebar sections
const PROJECT_TAB_GROUPS = [
  { 
    id: "project", 
    label: "Project", 
    icon: Home,
    items: [
      { id: "overview", label: "Overview", icon: Home, path: "" },
      { id: "activity", label: "Activity", icon: Activity, path: "/activity" },
      { id: "tasks", label: "Tasks", icon: CheckSquare, path: "/tasks" },
      { id: "messages", label: "Messages", icon: MessageSquare, path: "/messages" },
      { id: "minutes", label: "Minutes", icon: ClipboardList, path: "/minutes" },
      { id: "notes", label: "Notes", icon: FileText, path: "/notes" },
      { id: "scope", label: "Scope", icon: ListTree, path: "/scope" },
    ]
  },
  { 
    id: "management", 
    label: "Management", 
    icon: ClipboardList,
    items: [
      { id: "schedule", label: "Schedule", icon: Clock, path: "/schedule" },
      { id: "checklists", label: "Checklists", icon: ListChecks, path: "/checklists" },
      { id: "rfqs", label: "RFQs", icon: FileSearch, path: "/rfqs" },
      { id: "rfis", label: "RFIs", icon: HelpCircle, path: "/rfis" },
      { id: "selections", label: "Selections", icon: CheckCircle, path: "/selections" },
      { id: "reviews", label: "Reviews", icon: ClipboardCheck, path: "/reviews" },
      { id: "allowances", label: "Allowances", icon: DollarSign, path: "/allowances" },
      { id: "purchase-orders", label: "Purchase Orders", icon: Receipt, path: "/purchase-orders" },
      { id: "variations", label: "Variations", icon: FileText, path: "/variations" },
      { id: "client-invoices", label: "Client Invoices", icon: Receipt, path: "/client-invoices" },
      { id: "defects", label: "Defects", icon: AlertCircle, path: "/defects" },
      { id: "site-diary", label: "Site Diary", icon: BookOpen, path: "/site-diary" },
      { id: "timesheets", label: "Timesheets", icon: Timer, path: "/timesheets" },
      { id: "files", label: "Files", icon: FolderOpen, path: "/files" },
      { id: "site-board", label: "Site board", icon: QrCode, path: "/site-board" },
      { id: "team", label: "Team", icon: Users, path: "/team" },
    ]
  },
  { 
    id: "finance", 
    label: "Finance", 
    icon: DollarSign,
    items: [
      { id: "takeoff", label: "Take off", icon: Calculator, path: "/takeoff" },
      { id: "estimates", label: "Estimates", icon: FileBarChart, path: "/estimates" },
      { id: "proposals", label: "Proposals", icon: File, path: "/proposals" },
      { id: "bills", label: "Bills", icon: Receipt, path: "/bills" },
      { id: "budget", label: "Budget", icon: DollarSign, path: "/budget" },
    ]
  },
] as const;

// Flat list of all tabs for backward compatibility
const PROJECT_TABS = PROJECT_TAB_GROUPS.flatMap(group => group.items);

// Background options
const backgroundOptions = [
  { id: "default", name: "Default", value: "bg-background", preview: "bg-slate-100 dark:bg-slate-900" },
  { id: "white", name: "White", value: "bg-white dark:bg-slate-950", preview: "bg-white" },
  { id: "slate", name: "Slate", value: "bg-muted dark:bg-slate-900", preview: "bg-slate-100" },
  { id: "zinc", name: "Zinc", value: "bg-zinc-50 dark:bg-zinc-900", preview: "bg-zinc-100" },
  { id: "stone", name: "Stone", value: "bg-stone-50 dark:bg-stone-900", preview: "bg-stone-100" },
  { id: "gradient-blue", name: "Blue Gradient", value: "bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-blue-950 dark:to-indigo-950", preview: "bg-gradient-to-br from-blue-100 to-indigo-200" },
  { id: "gradient-purple", name: "Purple Gradient", value: "bg-gradient-to-br from-purple-50 to-pink-100 dark:from-purple-950 dark:to-pink-950", preview: "bg-gradient-to-br from-purple-100 to-pink-200" },
  { id: "gradient-green", name: "Green Gradient", value: "bg-gradient-to-br from-green-50 to-emerald-100 dark:from-green-950 dark:to-emerald-950", preview: "bg-gradient-to-br from-green-100 to-emerald-200" },
  { id: "gradient-warm", name: "Warm Gradient", value: "bg-gradient-to-br from-orange-50 to-amber-100 dark:from-orange-950 dark:to-amber-950", preview: "bg-gradient-to-br from-orange-100 to-amber-200" },
  { id: "dots", name: "Subtle Dots", value: "bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] dark:bg-[radial-gradient(#374151_1px,transparent_1px)] [background-size:16px_16px] bg-muted dark:bg-slate-900", preview: "bg-border" },
  { id: "grid", name: "Grid", value: "bg-[linear-gradient(to_right,#f0f0f0_1px,transparent_1px),linear-gradient(to_bottom,#f0f0f0_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,#333_1px,transparent_1px),linear-gradient(to_bottom,#333_1px,transparent_1px)] [background-size:24px_24px] bg-white dark:bg-slate-950", preview: "bg-border" },
];

// Preset widget configurations
const presetWidgets: Record<string, Widget[]> = {
  overview: [
    { id: "preset-1", type: "metrics", title: "Project Metrics", size: "lg", config: {} },
    { id: "preset-2", type: "tasks", title: "Upcoming Tasks", size: "md", config: { maxTasks: 4 } },
    { id: "preset-3", type: "schedule", title: "Schedule", size: "md", config: { maxItems: 4 } },
    { id: "preset-4", type: "alerts", title: "Alerts", size: "md", config: {} },
  ],
};

// Default widgets for new views
const defaultWidgets: Widget[] = presetWidgets.overview;

type VisibilityOption = "private" | "by_role" | "by_user" | "everyone";

const visibilityOptions: { value: VisibilityOption; label: string; description: string; icon: typeof Lock }[] = [
  { value: "private", label: "Private", description: "Only you can see this view", icon: Lock },
  { value: "everyone", label: "Everyone", description: "All team members can see this view", icon: Globe },
  { value: "by_role", label: "By Role", description: "Specific roles can see this view", icon: Users },
  { value: "by_user", label: "By User", description: "Specific users can see this view", icon: Eye },
];

export default function CustomizableProjectOverview() {
  const { currentProject } = useProject();
  const { isClient, canSeeTab } = useClientPortal();
  // Client invoices follow "Progress Claims" for the team too; admins always pass.
  const canViewInvoices = usePermission("projects.invoices", "view");
  // Team members see every tab they're permitted; clients see only what their
  // role permits. Must sit above this component's early returns to keep hook
  // order stable.
  const visibleProjectTabs = useMemo(
    () =>
      isClient
        ? PROJECT_TABS.filter((tab) => canSeeTab(tab.id))
        : PROJECT_TABS.filter((tab) => (tab as { id: string }).id !== "client-invoices" || canViewInvoices),
    [isClient, canSeeTab, canViewInvoices],
  );
  const { data: contractMetrics } = useQuery<import("@shared/projectMetrics").ContractMetrics>({
    queryKey: ["/api/projects", currentProject?.id, "contract-metrics"],
    queryFn: () => fetch(`/api/projects/${currentProject!.id}/contract-metrics`, { credentials: "include" }).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch contract metrics (${r.status})`);
      return r.json();
    }),
    // Contract money is the builder's; refused for a client session. Each
    // `!isClient` below is the same: a request clientAccessGate refuses, fired
    // on every project page a client opened.
    enabled: !!currentProject?.id && !isClient,
  });

  // Resolve the project's client contact so the header chip can open the
  // existing contact details dialog. Only fetch when a client is assigned.
  // Fetch just that ONE contact. This wrapper renders on every project tab
  // (Site Diary, Schedule, …) and used to download the whole contacts list
  // each time — Sentry's top "Large HTTP payload" (GET /api/contacts).
  // The key sits under ["/api/contacts"], so contact edits still refresh it.
  const { data: clientContactData } = useQuery<Contact>({
    queryKey: ["/api/contacts", currentProject?.clientId],
    enabled: !!currentProject?.clientId && !isClient,
  });
  const clientContact =
    currentProject?.clientId && clientContactData?.id === currentProject.clientId
      ? clientContactData
      : null;
  // clientName is only on the projects LIST payload, not the single-project
  // one — fall back to the client contact so the badge shows either way.
  const projectClientName: string | undefined =
    (currentProject as { clientName?: string } | null | undefined)?.clientName || clientContact?.name || undefined;
  const [clientDialogOpen, setClientDialogOpen] = useState(false);

  const fmtAud = (cents: number) =>
    new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(cents / 100);
  const { user } = useAuth();
  const { toolbarVisible } = useToolbarVisible();
  const { toast } = useToast();
  const [widgets, setWidgets] = useState<Widget[]>([]);
  const [isAddingWidget, setIsAddingWidget] = useState(false);
  const [configuringWidget, setConfiguringWidget] = useState<string | null>(null);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [backgroundId, setBackgroundId] = useState("default");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentLocation, navigate] = useLocation();

  // The project named in the URL, if any, and whether it is known to be out
  // of reach (not in the list this user can see) — then stop waiting for it.
  const urlProjectId = useMemo(() => {
    const m = currentLocation.match(/^\/projects\/([^/?#]+)/);
    return m && m[1] !== "new" ? m[1] : null;
  }, [currentLocation]);
  const { data: visibleProjects, isFetched: projectsFetched } = useQuery<Array<{ id: string }>>({
    queryKey: ["/api/projects"],
    enabled: !!urlProjectId,
  });
  const urlProjectMissing = !!urlProjectId && projectsFetched && !(visibleProjects ?? []).some((p) => p.id === urlProjectId);

  // Determine active tab from URL path
  const activeTab = useMemo(() => {
    if (!currentProject) return "overview";
    const basePath = `/projects/${currentProject.id}`;
    const currentPath = currentLocation.split(basePath)[1] || "";
    
    // Sort tabs by path length (longest first) to match most specific path
    const sortedTabs = [...PROJECT_TABS].sort((a, b) => b.path.length - a.path.length);
    const currentTab = sortedTabs.find(tab => {
      if (tab.path === "") return currentPath === "" || currentPath === "/";
      return currentPath.startsWith(tab.path);
    });
    return currentTab?.id || "overview";
  }, [currentLocation, currentProject]);

  // New View Modal state
  const [isNewViewModalOpen, setIsNewViewModalOpen] = useState(false);
  const [newViewName, setNewViewName] = useState("");
  const [newViewVisibility, setNewViewVisibility] = useState<VisibilityOption>("private");
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);

  // Edit View Modal state
  const [isEditViewModalOpen, setIsEditViewModalOpen] = useState(false);
  const [viewToEdit, setViewToEdit] = useState<DashboardView | null>(null);
  const [editViewName, setEditViewName] = useState("");
  const [editViewVisibility, setEditViewVisibility] = useState<VisibilityOption>("private");
  const [editSelectedRoleIds, setEditSelectedRoleIds] = useState<string[]>([]);
  const [editSelectedUserIds, setEditSelectedUserIds] = useState<string[]>([]);

  // Delete confirmation state
  const [viewToDelete, setViewToDelete] = useState<DashboardView | null>(null);
  
  // Theme settings modal state
  const [isThemeSettingsOpen, setIsThemeSettingsOpen] = useState(false);
  
  // Track if default view creation was attempted
  const defaultViewCreatedRef = useRef(false);

  // Fetch dashboard views from database
  // Dashboard views drive the builder's customisable widget overview. Clients
  // never see that overview, and the routes behind these are team-only, so
  // fetching them as a client just 403s and blocks the page below.
  const { data: dashboardViews = [], isLoading: isLoadingViews, isError: isViewsError } = useQuery<DashboardView[]>({
    queryKey: projectPersistence.viewsQueryKey,
    enabled: !!user?.companyId && !isClient,
    retry: 2,
  });

  // Fetch user's active view preference
  const { data: dashboardPreference } = useQuery<{ activeViewId: string | null } | null>({
    queryKey: projectPersistence.preferenceQueryKey,
    enabled: !!user?.companyId && !isClient,
    retry: 1,
  });

  // Fetch roles for visibility selection
  const { data: roles = [], isLoading: isLoadingRoles } = useQuery<UserRole[]>({
    queryKey: ["/api/user-roles"],
    enabled: !!user?.companyId && !isClient,
    retry: 1,
  });

  // Fetch users for visibility selection
  const { data: companyUsers = [], isLoading: isLoadingUsers } = useQuery<any[]>({
    queryKey: ["/api/users"],
    enabled: !!user?.companyId && !isClient,
    retry: 1,
  });

  // Fetch field categories for phase colors
  const { data: fieldCategories = [] } = useQuery<FieldCategoryWithOptions[]>({
    queryKey: ["/api/field-categories"],
    // Colours the status on the overview; the tabs fetch their own.
    enabled: !isClient && activeTab === "overview",
  });

  // Fetch project dashboard theme
  const { data: theme } = useQuery<DashboardTheme | null>({
    // The route is /api/dashboard-themes/:type?projectId= — joining the key
    // into a path asked for /project/<id>, which 404'd on every project load.
    // Same key as DashboardThemeSettings so saving a theme refreshes this.
    queryKey: ["/api/dashboard-themes/project", { projectId: currentProject?.id }],
    queryFn: () => apiRequest(`/api/dashboard-themes/project?projectId=${encodeURIComponent(currentProject!.id)}`, "GET"),
    enabled: !!currentProject?.id && !isClient,
  });

  // Create view mutation
  const createViewMutation = useMutation({
    mutationFn: async (data: { name: string; visibility: VisibilityOption; widgets: Widget[]; viewType?: "personal" | "business"; roleIds?: string[]; userIds?: string[] }) => {
      return apiRequest("/api/dashboard-views", "POST", { ...data, viewType: data.viewType || "business" });
    },
    onSuccess: (newView: DashboardView) => {
      queryClient.invalidateQueries({ queryKey: projectPersistence.viewsQueryKey });
      setActiveViewId(newView.id);
      setWidgets((newView.widgets as Widget[]) || defaultWidgets);
      setIsNewViewModalOpen(false);
      setNewViewName("");
      setNewViewVisibility("private");
      setSelectedRoleIds([]);
      setSelectedUserIds([]);
      toast({ title: "View created", description: `"${newView.name}" has been created successfully.` });
      // Save preference
      savePreferenceMutation.mutate({ activeViewId: newView.id });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to create view", variant: "destructive" });
    },
  });

  // Set as company default mutation
  const setCompanyDefaultMutation = useMutation({
    mutationFn: async (viewId: string) => {
      return apiRequest(`/api/dashboard-views/${viewId}/set-company-default`, "POST");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectPersistence.viewsQueryKey });
      toast({ title: "Company default set", description: "This view is now the default for everyone." });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to set company default", variant: "destructive" });
    },
  });

  // Update view mutation - includes optional roleIds/userIds for permission updates
  const updateViewMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<DashboardView> & { roleIds?: string[]; userIds?: string[] } }) => {
      return apiRequest(`/api/dashboard-views/${id}`, "PATCH", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectPersistence.viewsQueryKey });
    },
  });

  // Delete view mutation
  const deleteViewMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest(`/api/dashboard-views/${id}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectPersistence.viewsQueryKey });
      setViewToDelete(null);
      // Switch to first available view
      const remainingViews = dashboardViews.filter(v => v.id !== viewToDelete?.id);
      if (remainingViews.length > 0) {
        switchToView(remainingViews[0]);
      }
      toast({ title: "View deleted", description: "The view has been removed." });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to delete view", variant: "destructive" });
    },
  });

  // Save preference mutation
  const savePreferenceMutation = useMutation({
    mutationFn: async (data: { activeViewId: string | null }) => {
      return apiRequest("/api/dashboard-preference", "POST", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectPersistence.preferenceQueryKey });
    },
  });

  // Track active view ID with ref for debounced callbacks
  const activeViewIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeViewIdRef.current = activeViewId;
  }, [activeViewId]);

  // Debounced widget save to prevent rapid-fire mutations
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pendingWidgetsRef = useRef<Widget[] | null>(null);

  const debouncedSaveWidgets = useCallback((widgetsToSave: Widget[]) => {
    const currentViewId = activeViewIdRef.current;
    if (!currentViewId) return;
    
    // Store the latest widgets to save
    pendingWidgetsRef.current = widgetsToSave;
    
    // Clear any pending save
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
    
    // Schedule the save after a short delay
    saveTimeoutRef.current = setTimeout(() => {
      const viewIdToSave = activeViewIdRef.current;
      if (pendingWidgetsRef.current && viewIdToSave) {
        updateViewMutation.mutate({
          id: viewIdToSave,
          data: { widgets: pendingWidgetsRef.current as any },
        });
        pendingWidgetsRef.current = null;
      }
    }, 300);
  }, [updateViewMutation]);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, []);

  // Get project status category and find the current phase color
  const projectStatusCategory = fieldCategories.find(cat => cat.key === "project.status");
  const allPhaseOptions = projectStatusCategory?.options || [];

  // Get current phase option with color
  const currentPhaseOption = useMemo(() => {
    if (!currentProject?.currentSystemPhase) return null;
    return allPhaseOptions.find(opt =>
      opt.systemPhase === currentProject.currentSystemPhase ||
      opt.key === currentProject.currentSystemPhase
    );
  }, [currentProject?.currentSystemPhase, allPhaseOptions]);

  // Get the active view
  const activeView = dashboardViews.find(v => v.id === activeViewId) || dashboardViews[0];

  // Setup drag and drop sensors
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Get current background class
  const currentBackground = backgroundOptions.find(b => b.id === backgroundId)?.value || backgroundOptions[0].value;

  // Initialize active view from preference or first view
  useEffect(() => {
    if (dashboardViews.length > 0 && !activeViewId) {
      const preferredViewId = dashboardPreference?.activeViewId;
      const targetView = preferredViewId
        ? dashboardViews.find(v => v.id === preferredViewId)
        : dashboardViews[0];

      if (targetView) {
        setActiveViewId(targetView.id);
        setWidgets((targetView.widgets as Widget[]) || defaultWidgets);
        setBackgroundId(targetView.backgroundId || "default");
      }
    }
  }, [dashboardViews, dashboardPreference, activeViewId]);

  // One-time creation of default view when none exist
  useEffect(() => {
    if (!user?.id || isClient || isLoadingViews || defaultViewCreatedRef.current) return;
    if (dashboardViews.length > 0) return;

    // Prevent multiple creation attempts
    defaultViewCreatedRef.current = true;

    // Check if there are any localStorage layouts to migrate
    const projectKeys = Object.keys(localStorage).filter(k => k.startsWith(projectPersistence.legacyLocalStoragePrefix));
    if (projectKeys.length > 0) {
      const firstKey = projectKeys[0];
      const savedWidgetsStr = localStorage.getItem(firstKey);
      if (savedWidgetsStr) {
        try {
          const savedWidgets = JSON.parse(savedWidgetsStr) as Widget[];
          createViewMutation.mutate({
            name: "Imported Layout",
            visibility: "private",
            widgets: savedWidgets,
          });
          return;
        } catch (e) {
          console.error("Failed to migrate localStorage widgets:", e);
        }
      }
    }

    // Create default view
    createViewMutation.mutate({
      name: "Overview",
      visibility: "private",
      widgets: defaultWidgets,
    });
  }, [user?.id, dashboardViews.length, isLoadingViews]);

  // Save widgets to the active view (uses debounced save)
  const saveWidgets = useCallback((widgetsToSave: Widget[]) => {
    debouncedSaveWidgets(widgetsToSave);
  }, [debouncedSaveWidgets]);

  // Save background preference
  const saveBackground = (bgId: string) => {
    setBackgroundId(bgId);
    if (activeViewId) {
      updateViewMutation.mutate({
        id: activeViewId,
        data: { backgroundId: bgId },
      });
    }
  };

  // Switch to a different view
  const switchToView = (view: DashboardView) => {
    setActiveViewId(view.id);
    setWidgets((view.widgets as Widget[]) || defaultWidgets);
    setBackgroundId(view.backgroundId || "default");
    savePreferenceMutation.mutate({ activeViewId: view.id });
  };

  // Open new view modal
  const openNewViewModal = () => {
    setNewViewName("");
    setNewViewVisibility("private");
    setSelectedRoleIds([]);
    setSelectedUserIds([]);
    setIsNewViewModalOpen(true);
  };

  // Create an empty view immediately with auto-generated name
  const createEmptyView = () => {
    const existingNames = new Set(dashboardViews.map(v => v.name));
    let n = dashboardViews.length + 1;
    let candidate = `New View ${n}`;
    while (existingNames.has(candidate)) {
      n += 1;
      candidate = `New View ${n}`;
    }
    createViewMutation.mutate({
      name: candidate,
      visibility: "private",
      widgets: [],
    });
  };

  // Create new view
  const handleCreateView = () => {
    if (!newViewName.trim()) {
      toast({ title: "Name required", description: "Please enter a name for the view", variant: "destructive" });
      return;
    }

    // Build clean payload - only include roleIds/userIds when visibility matches
    const payload: {
      name: string;
      visibility: VisibilityOption;
      widgets: Widget[];
      roleIds?: string[];
      userIds?: string[];
    } = {
      name: newViewName.trim(),
      visibility: newViewVisibility,
      widgets: [...widgets],
    };

    // Only include roleIds for by_role visibility with actual selections
    if (newViewVisibility === "by_role" && selectedRoleIds.length > 0) {
      payload.roleIds = selectedRoleIds;
    }
    
    // Only include userIds for by_user visibility with actual selections
    if (newViewVisibility === "by_user" && selectedUserIds.length > 0) {
      payload.userIds = selectedUserIds;
    }

    createViewMutation.mutate(payload);
  };

  // Confirm delete view
  const confirmDeleteView = (view: DashboardView) => {
    setViewToDelete(view);
  };

  // Open edit view modal - fetches permissions first
  const openEditViewModal = async (view: DashboardView) => {
    setViewToEdit(view);
    setEditViewName(view.name);
    setEditViewVisibility((view.visibility as VisibilityOption) || "private");
    
    // Fetch current permissions if this is a by_role or by_user view
    if (view.visibility === "by_role" || view.visibility === "by_user") {
      try {
        const response = await fetch(`/api/dashboard-views/${view.id}/permissions`, {
          credentials: "include",
        });
        if (response.ok) {
          const { roleIds, userIds } = await response.json();
          setEditSelectedRoleIds(roleIds || []);
          setEditSelectedUserIds(userIds || []);
        } else {
          setEditSelectedRoleIds([]);
          setEditSelectedUserIds([]);
        }
      } catch (error) {
        console.error("Failed to fetch view permissions:", error);
        setEditSelectedRoleIds([]);
        setEditSelectedUserIds([]);
      }
    } else {
      setEditSelectedRoleIds([]);
      setEditSelectedUserIds([]);
    }
    
    setIsEditViewModalOpen(true);
  };

  // Handle edit view
  const handleEditView = () => {
    if (!viewToEdit || !editViewName.trim()) {
      toast({ title: "Name required", description: "Please enter a name for the view", variant: "destructive" });
      return;
    }

    // Build update payload - includes roleIds/userIds for permissions
    const updateData: Partial<DashboardView> & { roleIds?: string[]; userIds?: string[] } = {
      name: editViewName.trim(),
      visibility: editViewVisibility,
    };

    // Only include roleIds/userIds when visibility requires them
    // When switching away from by_role/by_user, we need to clear the permissions
    if (editViewVisibility === "by_role") {
      updateData.roleIds = editSelectedRoleIds;
      updateData.userIds = []; // Clear user permissions when switching to role-based
    } else if (editViewVisibility === "by_user") {
      updateData.userIds = editSelectedUserIds;
      updateData.roleIds = []; // Clear role permissions when switching to user-based
    } else {
      // For private/everyone visibility, clear both permission types
      updateData.roleIds = [];
      updateData.userIds = [];
    }

    updateViewMutation.mutate({
      id: viewToEdit.id,
      data: updateData,
    }, {
      onSuccess: () => {
        toast({ title: "View updated", description: `"${editViewName.trim()}" has been updated.` });
        setIsEditViewModalOpen(false);
        setViewToEdit(null);
        setEditViewName("");
        setEditViewVisibility("private");
        setEditSelectedRoleIds([]);
        setEditSelectedUserIds([]);
      },
      onError: () => {
        toast({ title: "Error", description: "Failed to update view", variant: "destructive" });
      },
    });
  };

  const addWidget = (type: string) => {
    const definition = projectDashboard.getDefinition(type);
    if (!definition) return;

    const newWidget: Widget = {
      id: Date.now().toString(),
      type,
      title: definition.name,
      size: definition.defaultSize,
      config: {},
    };

    const updatedWidgets = [...widgets, newWidget];
    setWidgets(updatedWidgets);
    saveWidgets(updatedWidgets);
    setIsAddingWidget(false);
  };

  const removeWidget = (widgetId: string) => {
    const updatedWidgets = widgets.filter(w => w.id !== widgetId);
    setWidgets(updatedWidgets);
    saveWidgets(updatedWidgets);
  };

  const updateWidget = (updatedWidget: Widget) => {
    const updatedWidgets = widgets.map(w => w.id === updatedWidget.id ? updatedWidget : w);
    setWidgets(updatedWidgets);
    saveWidgets(updatedWidgets);
    if (configuringWidget === updatedWidget.id) {
      setConfiguringWidget(null);
    }
  };

  // Handle drag end event for reordering widgets
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (!over || active.id === over.id) {
      return;
    }

    const oldIndex = widgets.findIndex((widget) => widget.id === active.id);
    const newIndex = widgets.findIndex((widget) => widget.id === over.id);

    if (oldIndex === -1 || newIndex === -1) {
      return;
    }

    const reorderedWidgets = arrayMove(widgets, oldIndex, newIndex);
    setWidgets(reorderedWidgets);
    saveWidgets(reorderedWidgets);
  };

  // Filter widgets for search
  const filteredWidgetTypes = Object.values(projectDashboard.registry).filter(def =>
    def.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    def.description.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const [widgetHeaderActions, setWidgetHeaderActions] = useState<Record<string, ReactNode>>({});
  const [widgetTitleActions, setWidgetTitleActions] = useState<Record<string, WidgetTitleAction | null>>({});

  const renderWidget = (widget: Widget) => {
    const definition = projectDashboard.getDefinition(widget.type);
    // An unresolvable type used to return null. When a whole view's worth of
    // widgets failed to resolve — which is what happened when the personal
    // workspace's layout was served to this page — every one of them vanished
    // and the grid rendered empty, with no error, no console warning and no
    // empty state (that is gated on widgets.length, which was not zero). Show
    // the gap instead, so a bad saved layout is visible and removable rather
    // than a blank page.
    if (!definition) {
      return (
        <DashboardWidgetContainer
          variant="project"
          key={widget.id}
          widget={widget}
          onUpdate={updateWidget}
          onRemove={removeWidget}
        >
          <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
            <AlertCircle className="w-5 h-5 text-muted-foreground" />
            <p className="text-sm font-medium">This widget isn't available here</p>
            <p className="text-xs">
              "{widget.type}" isn't a project widget. Remove it from this view.
            </p>
          </div>
        </DashboardWidgetContainer>
      );
    }

    const WidgetComponent = definition.component;

    return (
      <DashboardWidgetContainer
        variant="project"
        key={widget.id}
        widget={widget}
        onUpdate={updateWidget}
        onRemove={removeWidget}
        onConfigure={definition.configurable ? setConfiguringWidget : undefined}
        isConfiguring={configuringWidget === widget.id}
        headerActions={widgetHeaderActions[widget.id]}
        titleAction={widgetTitleActions[widget.id]}
      >
        <ErrorBoundary
          context={`widget:${widget.type}`}
          resetKeys={[widget.id]}
          fallback={
            <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
              <AlertCircle className="w-5 h-5 text-destructive" />
              <p className="text-sm font-medium">This widget couldn't load</p>
              <p className="text-xs">Try refreshing the page to retry.</p>
            </div>
          }
        >
          <WidgetComponent
            widget={widget}
            onUpdate={updateWidget}
            onRemove={removeWidget}
            isConfiguring={configuringWidget === widget.id}
            onCloseConfig={() => setConfiguringWidget(null)}
            onSetHeaderActions={(actions) =>
              setWidgetHeaderActions(prev => ({ ...prev, [widget.id]: actions }))
            }
            onSetTitleAction={(action) =>
              setWidgetTitleActions(prev => ({ ...prev, [widget.id]: action }))
            }
          />
        </ErrorBoundary>
      </DashboardWidgetContainer>
    );
  };

  // Opened straight on /projects/:id/... — the sidebar picks the project up
  // from the URL a moment later. Until it does, show the page's outline
  // rather than flashing "No project selected".
  if (urlProjectId && currentProject?.id !== urlProjectId && !urlProjectMissing) {
    return (
      <div className="flex flex-col flex-1 min-h-0" data-testid="customizable-project-overview">
        <div className="h-[34px] flex-shrink-0 border-b border-[hsl(var(--sheet-border))]" />
        <div className="p-4 space-y-3" data-testid="project-skeleton">
          <div className="h-8 w-64 rounded bg-muted/60 animate-pulse" />
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-7 rounded bg-muted/40 animate-pulse" style={{ width: `${96 - i * 6}%` }} />
          ))}
        </div>
      </div>
    );
  }

  // Show loading state while fetching views — only the Overview tab uses them.
  if (isLoadingViews && !isClient && activeTab === "overview") {
    return (
      <div className="flex flex-col flex-1 min-h-0" data-testid="customizable-project-overview">
        <div className="flex-1 flex items-center justify-center text-muted-foreground">
          <div className="text-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-4"></div>
            <p>Loading dashboard...</p>
          </div>
        </div>
      </div>
    );
  }

  // Show error state if views failed to load (builder overview only — clients
  // don't load views at all, so this must never gate their project page)
  if (isViewsError && !isClient && activeTab === "overview") {
    return (
      <div className="flex flex-col flex-1 min-h-0" data-testid="customizable-project-overview">
        <div className="flex-1 flex items-center justify-center text-muted-foreground">
          <div className="text-center">
            <h2 className="text-xl font-medium mb-2">Unable to Load Dashboard</h2>
            <p className="mb-4">There was a problem loading your dashboard views.</p>
            <Button 
              onClick={() => queryClient.invalidateQueries({ queryKey: projectPersistence.viewsQueryKey })}
              className="bg-primary hover:bg-primary/90 text-white"
            >
              Try Again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // No project selected yet — guide the user instead of dead-ending.
  if (!currentProject) {
    return (
      <div className="flex flex-col flex-1 min-h-0" data-testid="customizable-project-overview">
        <div className="flex-1 flex items-center justify-center">
          <EmptyState
            icon={FolderOpen}
            title="No project selected"
            description="Pick a project from the dropdown above to see its dashboard, or head to Projects to create one."
            action={{
              label: "Go to Projects",
              onClick: () => navigate("/business/projects"),
              "data-testid": "button-go-to-projects",
            }}
            variant="inline"
            data-testid="empty-state-no-project"
          />
        </div>
      </div>
    );
  }

  // Get phase display name and color
  const phaseDisplayName = currentPhaseOption?.name ||
    currentProject.currentSystemPhase?.replace(/_/g, ' ') ||
    'Lead';
  const phaseColor = currentPhaseOption?.color || '#6b7280';

  // Theme helper functions
  const hexToRgba = (hex: string, opacity: number) => {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${opacity / 100})`;
  };

  const getThemeBackground = (): React.CSSProperties => {
    if (!theme) return {};
    
    if (theme.backgroundType === "color" && theme.backgroundColor && theme.backgroundColor !== "#f8fafc") {
      return { backgroundColor: theme.backgroundColor };
    } else if (theme.backgroundType === "gradient" && theme.backgroundGradient) {
      return { background: theme.backgroundGradient };
    } else if (theme.backgroundType === "image" && theme.backgroundImage) {
      return { 
        backgroundImage: `url(${theme.backgroundImage})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
      };
    }
    return {};
  };

  const getWidgetStyle = (): { className: string; style?: React.CSSProperties } => {
    if (!theme) return { className: "" };
    const opacity = (theme.widgetOpacity ?? 100) / 100;
    if (theme.widgetBackgroundType === "frosted") {
      return { 
        className: "backdrop-blur-sm", 
        style: { backgroundColor: `hsl(var(--card) / ${opacity * 0.8})` }
      };
    }
    if (theme.widgetBackgroundType === "transparent") {
      return { 
        className: "border-white/20", 
        style: { backgroundColor: 'transparent' }
      };
    }
    if (opacity < 1) {
      return { 
        className: "", 
        style: { backgroundColor: `hsl(var(--card) / ${opacity})` }
      };
    }
    return { className: "" };
  };

  // Get visibility icon for a view
  const getVisibilityIcon = (visibility: string) => {
    switch (visibility) {
      case "private": return Lock;
      case "everyone": return Globe;
      case "by_role": return Users;
      case "by_user": return Eye;
      default: return Lock;
    }
  };

  /** The id in /projects/<id>/<section>/<detailId>, if there is one. */
  const detailIdFor = (section: string) => {
    const tail = currentLocation.split(`/projects/${currentProject?.id}/${section}`)[1] || "";
    return tail.split("/").filter(Boolean)[0];
  };

  // Render content for non-overview tabs
  const renderTabContent = () => {
    // Clients only get the sections their role has view permission for. Gating
    // the tab strip alone isn't enough — activeTab is derived from the URL, so
    // a hidden tab's address would otherwise still render its content here.
    if (isClient && !canSeeTab(activeTab)) {
      return (
        <EmptyState
          icon={AlertCircle}
          title="No access to this section"
          description="You don't have permission to view this section of the project. Contact your builder if you think you should."
          variant="inline"
          className="h-full"
          data-testid="client-section-denied"
        />
      );
    }
    switch (activeTab) {
      case "activity":
        return <ProjectActivity />;
      case "messages":
        return <Messages projectId={currentProject.id} />;
      case "notes":
        return <Notes projectId={currentProject.id} embedded />;
      case "scope":
        return <ProjectScope />;
      case "schedule":
        return isClient ? <ClientSchedule /> : <Schedule />;
      case "tasks":
        return <Tasks />;
      case "timesheets":
        return <Timesheets embedded />;
      case "files":
        return <ProjectFiles />;
      case "takeoff":
        return <Takeoff />;
      case "site-board":
        return <SiteBoard />;
      case "estimates":
        return <ProjectEstimates embedded />;
      case "proposals":
        return <Proposals embedded />;
      case "bills":
        return <Bills embedded />;
      case "budget":
        return <Budget />;
      case "calendar":
        // The old project-calendar stub was non-functional and has been
        // removed; a real project calendar arrives with the calendar
        // consolidation (see UI_UX_AUDIT.md §5.6).
        return (
          <EmptyState
            title="Project calendar coming soon"
            description="Use My Calendar or the Business calendar in the meantime."
            variant="inline"
            className="h-full"
          />
        );
      case "reviews":
        return <ProjectReviews />;
      case "selections": {
        // /selections/<id> renders the detail INSIDE the project shell so it
        // keeps the project header + section tabs like every other section
        const selectionsPath = currentLocation.split(`/projects/${currentProject.id}/selections`)[1] || "";
        const detailId = selectionsPath.split("/").filter(Boolean)[0];
        if (isClient) return detailId ? <ClientSelectionDetail /> : <ClientSelections />;
        return detailId ? <SelectionDetail /> : <Selections />;
      }
      case "rfqs":
        return <RFQs embedded />;
      case "rfis":
        return <RFIs embedded />;
      case "allowances":
        return isClient ? <ClientAllowances /> : <Allowances />;
      case "defects":
        // Clients: defects shown to them + the handover list (when shared).
        return isClient ? <ClientDefectsTab /> : <Defects embedded />;
      case "purchase-orders":
        return <PurchaseOrders embedded />;
      case "variations": {
        if (!isClient) return <Variations embedded />;
        // /variations/<id> renders the client's read-only document inside the
        // shell, so they keep the project header and section tabs.
        return detailIdFor("variations") ? <ClientVariationDetail /> : <ClientVariations />;
      }
      case "client-invoices":
      case "invoices": {
        if (!isClient && !canViewInvoices) {
          return (
            <EmptyState
              icon={AlertCircle}
              title="No access to client invoices"
              description="Your role doesn't include Progress Claims. Ask an admin if you need it."
              variant="inline"
              className="h-full"
              data-testid="invoices-section-denied"
            />
          );
        }
        if (!isClient) return <ClientInvoices embedded />;
        const invoicesTab = activeTab === "invoices" ? "invoices" : "client-invoices";
        return detailIdFor(invoicesTab) ? <ClientInvoiceDetailPage /> : <ClientInvoicesPage />;
      }
      case "site-diary":
        return isClient ? <ClientSiteDiary /> : <SiteDiaryEntries embedded />;
      case "team":
        return <ProjectTeam />;
      case "checklists":
        return <ProjectChecklists />;
      case "minutes":
        return <Minutes embedded />;
      case "overview":
        // The client's own overview; the team's widget dashboard renders below.
        return isClient ? <ClientOverview /> : null;
      default:
        return null; // overview renders inline below
    }
  };

  // Check if we're on the overview tab (renders the widget dashboard)
  // Never for clients: the overview is the builder's widget dashboard (cash
  // flow, budget vs actual, margins). Clients get ClientOverview instead,
  // through renderTabContent.
  const isOverviewTab = activeTab === "overview" && !isClient;

  const isAdminOrOwner = user?.role === "owner" || user?.role === "admin";

  // Dashboard controls — view tabs + customize + project settings (far right)
  const dashboardControls = (
    <div className="flex items-stretch gap-1 self-stretch border-b border-border">
      {isOverviewTab && (
        <div className="flex items-stretch gap-0">
          {dashboardViews.map((view) => {
            const VisIcon = getVisibilityIcon(view.visibility);
            const isActive = view.id === activeViewId;
            const isViewCreator = view.creatorId === user?.id;
            const canEditViewItem = isViewCreator || isAdminOrOwner;
            const canDelete = canEditViewItem && dashboardViews.length > 1 && !view.isCompanyDefault;
            const showMenu = isActive && (canEditViewItem || canDelete);
            return (
              <div key={view.id} className="relative group flex items-center flex-shrink-0 self-stretch">
                <button
                  type="button"
                  onClick={() => switchToView(view)}
                  className={`relative h-full pl-2 pr-1 text-xs flex items-center gap-1.5 transition-colors bg-transparent border-0 ${
                    isActive
                      ? 'text-primary font-semibold'
                      : 'text-muted-foreground hover:text-foreground font-medium'
                  }`}
                  data-testid={`tab-view-${view.id}`}
                >
                  <VisIcon className="w-3 h-3 text-muted-foreground" />
                  <span className="truncate max-w-[140px]">{view.name}</span>
                  {view.isCompanyDefault && (
                    <Star className="w-3 h-3 text-primary fill-primary" />
                  )}
                  {isActive && (
                    <div className="absolute -bottom-px left-0 right-0 h-0.5 bg-primary" />
                  )}
                </button>
                {showMenu ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="h-5 w-4 flex items-center justify-center rounded hover-elevate active-elevate-2 mr-1 opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 transition-opacity"
                        data-testid={`view-menu-${view.id}`}
                        aria-label="View options"
                      >
                        <MoreHorizontal className="w-3 h-3 text-muted-foreground" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-40">
                      {canEditViewItem && (
                        <DropdownMenuItem
                          className="text-xs flex items-center gap-2"
                          onClick={() => openEditViewModal(view)}
                          data-testid={`button-edit-view-${view.id}`}
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Edit</span>
                        </DropdownMenuItem>
                      )}
                      {canEditViewItem && !view.isCompanyDefault && (
                        <DropdownMenuItem
                          className="text-xs flex items-center gap-2"
                          onClick={() => setCompanyDefaultMutation.mutate(view.id)}
                          data-testid={`button-set-default-${view.id}`}
                        >
                          <Star className="w-3 h-3" />
                          <span>Set as default</span>
                        </DropdownMenuItem>
                      )}
                      {canDelete && (
                        <DropdownMenuItem
                          className="text-xs flex items-center gap-2 text-destructive focus:text-destructive"
                          onClick={() => confirmDeleteView(view)}
                          data-testid={`button-delete-view-${view.id}`}
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <div className="w-4 mr-1" aria-hidden />
                )}
              </div>
            );
          })}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={createEmptyView}
                disabled={createViewMutation.isPending}
                className="h-full px-2 flex items-center justify-center text-muted-foreground hover:text-foreground bg-transparent border-0 self-stretch"
                data-testid="button-new-view"
                aria-label="New view"
              >
                <Plus className="h-3 w-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">New view</TooltipContent>
          </Tooltip>
        </div>
      )}
      {isOverviewTab && (
        <div className="flex items-center px-1 self-stretch">
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    data-testid="button-dashboard-settings"
                    aria-label="Customize dashboard"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">Customize dashboard</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                className="text-xs flex items-center gap-2"
                onClick={() => setIsAddingWidget(true)}
                data-testid="menu-add-widget"
              >
                <Plus className="w-3 h-3" />
                <span>Add Widget</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-xs flex items-center gap-2"
                onClick={() => setIsThemeSettingsOpen(true)}
                data-testid="menu-theme-settings"
              >
                <Palette className="w-3 h-3" />
                <span>Theme Settings</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      <div className="flex items-center pl-1 self-stretch">
        {currentProject.clientId && projectClientName ? (
          <Badge
            variant="outline"
            className="text-xs gap-1 max-w-[180px] cursor-pointer"
            onClick={() => clientContact && setClientDialogOpen(true)}
            title={projectClientName}
            data-testid="badge-project-client"
          >
            <User className="h-3 w-3 shrink-0" />
            <span className="truncate">{projectClientName}</span>
          </Badge>
        ) : isClient ? null : (
          <Badge
            variant="outline"
            className="text-xs gap-1 cursor-pointer text-muted-foreground"
            onClick={() => navigate('/project-settings')}
            data-testid="badge-add-client"
          >
            <UserPlus className="h-3 w-3 shrink-0" />
            <span>Add client</span>
          </Badge>
        )}
      </div>
      {/* Project settings is not a client page (ClientRouteGuard denies it). */}
      {!isClient && (
      <div className="flex items-center pl-1 pr-1 self-stretch">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              onClick={() => navigate('/project-settings')}
              data-testid="button-project-settings"
              aria-label="Project settings"
            >
              <Settings className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Project settings</TooltipContent>
        </Tooltip>
      </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col h-full" data-testid="customizable-project-overview">
      {/* One 34px row: the project's tabs, then its status, stage and view
          controls. The project name is in the breadcrumb above the sheet. */}
      {toolbarVisible ? (
      <div className="h-[34px] flex-shrink-0 flex items-stretch gap-3 px-2 border-b border-[hsl(var(--sheet-border))]">
        <div className="flex-1 min-w-0 flex items-stretch gap-0.5 overflow-x-auto hide-scrollbar" role="tablist">
        {visibleProjectTabs.map((tab) => {
          const Icon = tab.icon;
          const tabPath = tab.path ? `/projects/${currentProject.id}${tab.path}` : `/projects/${currentProject.id}`;
          const currentPath = currentLocation.split(`/projects/${currentProject.id}`)[1] || "";
          const isActive = tab.path === "" 
            ? currentPath === "" || currentPath === "/" 
            : currentPath.startsWith(tab.path);
          
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={(e) => {
                e.preventDefault();
                navigate(tabPath);
              }}
              className={`relative flex items-center gap-1.5 px-2 text-xs transition-colors flex-shrink-0 cursor-pointer bg-transparent border-0 ${
                isActive
                  ? 'text-foreground font-medium'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              data-testid={`tab-${tab.id}`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {isActive && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-primary" />
              )}
            </button>
          );
        })}
        </div>
        <div className="hidden md:flex items-center gap-1.5 flex-shrink-0">
          <Badge
            variant="secondary"
            className={`h-5 text-xs ${
              currentProject.status === 'active'
                ? 'bg-status-success-bg text-status-success'
                : 'bg-muted text-secondary '
            }`}
            data-testid="badge-project-status"
          >
            {currentProject.status === 'active' ? 'Active' : 'Inactive'}
          </Badge>
          <Badge
            className="h-5 text-xs capitalize"
            style={{
              backgroundColor: `${phaseColor}20`,
              color: phaseColor,
              borderColor: `${phaseColor}40`
            }}
            data-testid="badge-project-phase"
          >
            {phaseDisplayName}
          </Badge>
          {!isClient && <ProjectJobStageControls project={currentProject} />}
        </div>
        {dashboardControls}
      </div>
      ) : isOverviewTab ? (
        // Tabs hidden: only the Overview has controls to keep. Other tabs
        // bring their own 34px toolbar, so an empty row here just doubled it.
        <div className="h-[34px] flex-shrink-0 px-2 flex items-center justify-end gap-2 border-b border-[hsl(var(--sheet-border))]">
          {dashboardControls}
        </div>
      ) : null}

      {/* Contract pricing strip is rendered by the Budget page itself
          (client/src/pages/Budget.tsx) — not by the project shell. */}

      {/* Empty-state banner removed: contract chips on the Budget sub-header
          already convey when no estimate has been approved (all values $0). */}

      {/* Content Area - either tab content or widget dashboard */}
      {!isOverviewTab ? (
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          <Suspense fallback={<div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">Loading...</div>}>
            {renderTabContent()}
          </Suspense>
        </div>
      ) : (
        <>
          {/* Widgets Area with Background */}
      <div 
        className="flex-1 overflow-auto relative"
        style={getThemeBackground()}
      >
        {/* Overlay for image backgrounds */}
        {theme?.backgroundType === "image" && theme.overlayEnabled && (
          <div 
            className="absolute inset-0 pointer-events-none"
            style={{ 
              backgroundColor: hexToRgba(theme.overlayColor || '#000000', theme.overlayOpacity || 40),
              backdropFilter: theme.blurStrength ? `blur(${theme.blurStrength}px)` : undefined,
            }}
          />
        )}
        
        <div className="relative px-4 pt-1 pb-4">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={widgets.map(w => w.id)}
            strategy={rectSortingStrategy}
          >
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-4">
              {widgets.map((widget) => renderWidget(widget))}

              {widgets.length === 0 && (
                <div className="col-span-full flex items-center justify-center py-16">
                  <div className="flex flex-col items-center text-center gap-3 max-w-sm">
                    <div className="h-10 w-10 rounded-md bg-muted flex items-center justify-center">
                      <LayoutGrid className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold">Customize this view</h3>
                      <p className="text-xs text-muted-foreground">Add widgets to build your project overview.</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setIsAddingWidget(true)}
                      data-testid="button-add-first-widget"
                    >
                      <Plus className="h-3.5 w-3.5 mr-1.5" />
                      Add widget
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </SortableContext>
        </DndContext>
        </div>
      </div>
        </>
      )}

      {/* Add Widget Dialog */}
      <Dialog open={isAddingWidget} onOpenChange={setIsAddingWidget}>
        <DialogContent className="max-w-4xl max-h-[80vh] overflow-hidden">
          <DialogHeader>
            <DialogTitle className="text-xl">Widgets Center</DialogTitle>
            <DialogDescription>
              Choose widgets to add to your project dashboard
            </DialogDescription>
          </DialogHeader>

          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Search widgets..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
              data-testid="input-search-widgets"
            />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mt-4 overflow-y-auto pr-2 max-h-[50vh]">
            {filteredWidgetTypes.map((definition) => (
              <Card
                key={definition.type}
                className="cursor-pointer hover-elevate group"
                onClick={() => addWidget(definition.type)}
                data-testid={`add-widget-${definition.type}`}
              >
                <CardContent className="p-4">
                  <div className="space-y-3">
                    {/* Widget Preview Header */}
                    <div className="flex items-center justify-between">
                      <definition.icon className="h-5 w-5 text-primary" />
                      <div className="h-2 w-16 bg-muted rounded-full">
                        <div className="h-full w-3/4 bg-primary rounded-full"></div>
                      </div>
                    </div>

                    {/* Widget Preview Content */}
                    <div className="space-y-2">
                      <div className="h-3 bg-muted rounded w-full"></div>
                      <div className="h-3 bg-muted rounded w-3/4"></div>
                      <div className="h-3 bg-muted rounded w-1/2"></div>
                    </div>

                    {/* Widget Info */}
                    <div className="pt-2 border-t">
                      <h3 className="font-medium text-sm">{definition.name}</h3>
                      <p className="text-xs text-muted-foreground line-clamp-2">
                        {definition.description}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* New View Modal */}
      <Dialog open={isNewViewModalOpen} onOpenChange={setIsNewViewModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create New View</DialogTitle>
            <DialogDescription>
              Name your view and choose who can see it
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="view-name">View Name</Label>
              <Input
                id="view-name"
                placeholder="e.g., Financial Overview"
                value={newViewName}
                onChange={(e) => setNewViewName(e.target.value)}
                data-testid="input-view-name"
              />
            </div>

            <div className="space-y-2">
              <Label>Visibility</Label>
              <Select 
                value={newViewVisibility} 
                onValueChange={(v) => {
                  const visibility = v as VisibilityOption;
                  setNewViewVisibility(visibility);
                  // Clear role/user selections when switching visibility type
                  if (visibility !== "by_role") setSelectedRoleIds([]);
                  if (visibility !== "by_user") setSelectedUserIds([]);
                }}
              >
                <SelectTrigger data-testid="select-visibility">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {visibilityOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      <div className="flex items-center gap-2">
                        <opt.icon className="w-4 h-4" />
                        <div>
                          <div className="font-medium">{opt.label}</div>
                          <div className="text-xs text-muted-foreground">{opt.description}</div>
                        </div>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {newViewVisibility === "by_role" && (
              <div className="space-y-2">
                <Label>Select Roles</Label>
                <div className="border rounded-md p-2 max-h-32 overflow-y-auto space-y-1">
                  {isLoadingRoles ? (
                    <p className="text-xs text-muted-foreground py-2 text-center">Loading roles...</p>
                  ) : roles.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2 text-center">No roles available</p>
                  ) : (
                    roles.map((role) => (
                      <label key={role.id} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-muted/50 p-1 rounded">
                        <input
                          type="checkbox"
                          checked={selectedRoleIds.includes(role.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedRoleIds([...selectedRoleIds, role.id]);
                            } else {
                              setSelectedRoleIds(selectedRoleIds.filter(id => id !== role.id));
                            }
                          }}
                          className="rounded"
                        />
                        {role.name}
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            {newViewVisibility === "by_user" && (
              <div className="space-y-2">
                <Label>Select Users</Label>
                <div className="border rounded-md p-2 max-h-32 overflow-y-auto space-y-1">
                  {isLoadingUsers ? (
                    <p className="text-xs text-muted-foreground py-2 text-center">Loading users...</p>
                  ) : companyUsers.filter(u => u.id !== user?.id).length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2 text-center">No other users available</p>
                  ) : (
                    companyUsers.filter(u => u.id !== user?.id).map((u) => (
                      <label key={u.id} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-muted/50 p-1 rounded">
                        <input
                          type="checkbox"
                          checked={selectedUserIds.includes(u.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedUserIds([...selectedUserIds, u.id]);
                            } else {
                              setSelectedUserIds(selectedUserIds.filter(id => id !== u.id));
                            }
                          }}
                          className="rounded"
                        />
                        {u.firstName} {u.lastName} {u.email && `(${u.email})`}
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsNewViewModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleCreateView}
              disabled={createViewMutation.isPending}
              className="bg-primary hover:bg-primary/90 text-white"
            >
              {createViewMutation.isPending ? "Creating..." : "Create View"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!viewToDelete} onOpenChange={() => setViewToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete View</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{viewToDelete?.name}"? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => viewToDelete && deleteViewMutation.mutate(viewToDelete.id)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteViewMutation.isPending ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit View Dialog */}
      <Dialog open={isEditViewModalOpen} onOpenChange={setIsEditViewModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit View</DialogTitle>
            <DialogDescription>
              Update the name and visibility settings for this view.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="edit-view-name">View Name</Label>
              <Input
                id="edit-view-name"
                placeholder="e.g., My Dashboard"
                value={editViewName}
                onChange={(e) => setEditViewName(e.target.value)}
                data-testid="input-edit-view-name"
              />
            </div>

            <div className="space-y-2">
              <Label>Visibility</Label>
              <Select 
                value={editViewVisibility} 
                onValueChange={(v) => {
                  const visibility = v as VisibilityOption;
                  setEditViewVisibility(visibility);
                  if (visibility !== "by_role") setEditSelectedRoleIds([]);
                  if (visibility !== "by_user") setEditSelectedUserIds([]);
                }}
              >
                <SelectTrigger data-testid="select-edit-visibility">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {visibilityOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      <div className="flex items-center gap-2">
                        <opt.icon className="w-4 h-4" />
                        <div>
                          <div className="font-medium">{opt.label}</div>
                          <div className="text-xs text-muted-foreground">{opt.description}</div>
                        </div>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {editViewVisibility === "by_role" && (
              <div className="space-y-2">
                <Label>Select Roles</Label>
                <div className="border rounded-md p-2 max-h-32 overflow-y-auto space-y-1">
                  {isLoadingRoles ? (
                    <p className="text-xs text-muted-foreground py-2 text-center">Loading roles...</p>
                  ) : roles.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2 text-center">No roles available</p>
                  ) : (
                    roles.map((role) => (
                      <label key={role.id} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-muted/50 p-1 rounded">
                        <input
                          type="checkbox"
                          checked={editSelectedRoleIds.includes(role.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setEditSelectedRoleIds([...editSelectedRoleIds, role.id]);
                            } else {
                              setEditSelectedRoleIds(editSelectedRoleIds.filter(id => id !== role.id));
                            }
                          }}
                          className="rounded"
                        />
                        {role.name}
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            {editViewVisibility === "by_user" && (
              <div className="space-y-2">
                <Label>Select Users</Label>
                <div className="border rounded-md p-2 max-h-32 overflow-y-auto space-y-1">
                  {isLoadingUsers ? (
                    <p className="text-xs text-muted-foreground py-2 text-center">Loading users...</p>
                  ) : companyUsers.filter(u => u.id !== user?.id).length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2 text-center">No other users available</p>
                  ) : (
                    companyUsers.filter(u => u.id !== user?.id).map((u) => (
                      <label key={u.id} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-muted/50 p-1 rounded">
                        <input
                          type="checkbox"
                          checked={editSelectedUserIds.includes(u.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setEditSelectedUserIds([...editSelectedUserIds, u.id]);
                            } else {
                              setEditSelectedUserIds(editSelectedUserIds.filter(id => id !== u.id));
                            }
                          }}
                          className="rounded"
                        />
                        {u.firstName} {u.lastName} {u.email && `(${u.email})`}
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsEditViewModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleEditView}
              disabled={updateViewMutation.isPending || !editViewName.trim()}
              className="bg-primary hover:bg-primary/90 text-white"
            >
              {updateViewMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DashboardThemeSettings
        open={isThemeSettingsOpen}
        onOpenChange={setIsThemeSettingsOpen}
        dashboardType="project"
        projectId={currentProject?.id}
        projectColor={phaseColor}
      />

      {clientContact && (
        <EditContactDialog
          open={clientDialogOpen}
          onOpenChange={setClientDialogOpen}
          contact={clientContact}
        />
      )}
    </div>
  );
}
