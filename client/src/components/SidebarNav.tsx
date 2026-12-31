import { OPEN_NAV_EVENT } from "@/components/layout/PageFrame";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { usePermission } from "@/hooks/use-permission";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useProject } from "@/contexts/ProjectContext";
import { useAuth } from "@/hooks/use-auth";
import { useClientPortal } from "@/hooks/use-client-portal";
import { Project, User } from "@shared/schema";
import { cn } from "@/lib/utils";
import { ClipboardCheck,
  LayoutDashboard,
  Inbox,
  CheckSquare,
  Home,
  MessageSquare,
  ClipboardList,
  FileText,
  Calculator,
  FileBarChart,
  File,
  ListTree,
  Clock,
  ListChecks,
  FileSearch,
  HelpCircle,
  CheckCircle,
  DollarSign,
  Receipt,
  AlertCircle,
  BookOpen,
  Timer,
  FolderOpen,
  Users,
  PiggyBank,
  LayoutTemplate,
  Truck,
  HardHat,
  Archive,
  Mail,
  UserPlus,
  Settings,
  Cog,
  Library,
  Sparkles,
  ChevronRight,
  ChevronsLeft,
  Clipboard,
  Search,
  Star,
  ChevronDown,
  GripVertical,
  Calendar,
  Bell,
  User as UserIcon,
  Tag,
  PanelLeft,
  PanelLeftClose,
  Building2,
  Briefcase,
  Package,
  QrCode,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { ProjectIcon } from "./ProjectIcon";
import { BUSINESS_TABS } from "@/pages/businessTabs";
type SectionId = "user" | "project" | "management" | "finance" | "allitems" | "system" | "projects" | "business" | "workspace";

interface NavItem {
  title: string;
  url: string;
  icon: React.ComponentType<{ className?: string }>;
}

const getBaseUserItems = (userId?: string): NavItem[] => [
  { title: "Workspace", url: userId ? `/users/${userId}` : "/users/me", icon: LayoutDashboard },
  { title: "Inbox", url: "/messages", icon: Inbox },
  { title: "My Tasks", url: userId ? `/users/${userId}/tasks` : "/users/me/tasks", icon: CheckSquare },
];

const getUserWorkspaceItems = (userId: string): NavItem[] => [
  { title: "My Calendar", url: `/users/${userId}/calendar`, icon: Calendar },
  { title: "My Schedule", url: `/users/${userId}/schedule`, icon: Clock },
  { title: "My Time", url: `/users/${userId}/time`, icon: Timer },
  { title: "My Reminders", url: `/users/${userId}/reminders`, icon: Bell },
  { title: "My Memos", url: `/users/${userId}/notes`, icon: FileText },
];

const sections: Record<Exclude<SectionId, "projects" | "business">, { label: string; icon: React.ComponentType<{ className?: string }>; items: NavItem[] }> = {
  user: {
    label: "User",
    icon: LayoutDashboard,
    items: getBaseUserItems(),
  },
  project: {
    label: "Project",
    icon: Home,
    items: [
      { title: "Overview", url: "", icon: Home },
      { title: "Messages", url: "/messages", icon: MessageSquare },
      { title: "Minutes", url: "/minutes", icon: ClipboardList },
      { title: "Notes", url: "/notes", icon: FileText },
      { title: "Estimates", url: "/estimates", icon: FileBarChart },
      { title: "Proposals", url: "/proposals", icon: File },
    ],
  },
  management: {
    label: "Management",
    icon: ListTree,
    items: [
      { title: "Scope", url: "/scope", icon: ListTree },
      { title: "Schedule", url: "/schedule", icon: Clock },
      { title: "Tasks", url: "/tasks", icon: CheckSquare },
      { title: "Checklists", url: "/checklists", icon: ListChecks },
      { title: "RFQs", url: "/rfqs", icon: FileSearch },
      { title: "RFIs", url: "/rfis", icon: HelpCircle },
      { title: "Selections", url: "/selections", icon: CheckCircle },
      { title: "Reviews", url: "/reviews", icon: ClipboardCheck },
      { title: "Allowances", url: "/allowances", icon: DollarSign },
      { title: "Purchase Orders", url: "/purchase-orders", icon: Receipt },
      { title: "Variations", url: "/variations", icon: FileText },
      { title: "Client Invoices", url: "/client-invoices", icon: Receipt },
      { title: "Defects", url: "/defects", icon: AlertCircle },
      { title: "Site Diary", url: "/site-diary", icon: BookOpen },
      { title: "Timesheets", url: "/timesheets", icon: Timer },
      { title: "Files", url: "/files", icon: FolderOpen },
      { title: "Site Board", url: "/site-board", icon: QrCode },
      { title: "Team", url: "/team", icon: Users },
    ],
  },
  finance: {
    label: "Finance",
    icon: PiggyBank,
    items: [
      { title: "Bills", url: "/bills", icon: Receipt },
      { title: "Budget", url: "/budget", icon: PiggyBank },
    ],
  },
  allitems: {
    label: "All Items",
    icon: Clipboard,
    items: [
      { title: "Notes", url: "/notes", icon: FileText },
      { title: "Minutes", url: "/minutes", icon: ClipboardList },
      { title: "Tasks", url: "/tasks", icon: CheckSquare },
      { title: "Timesheets", url: "/timesheets", icon: Timer },
      { title: "Estimates", url: "/estimates", icon: FileBarChart },
      { title: "RFQs", url: "/rfqs", icon: FileSearch },
      { title: "RFIs", url: "/rfis", icon: HelpCircle },
      { title: "Proposals", url: "/proposals", icon: File },
      { title: "Purchase Orders", url: "/purchase-orders", icon: Receipt },
      { title: "Variations", url: "/variations", icon: FileText },
      { title: "Client Invoices", url: "/client-invoices", icon: Receipt },
      { title: "Site Diary", url: "/site-diary", icon: BookOpen },
    ],
  },
  workspace: {
    label: "Workspace",
    icon: LayoutDashboard,
    items: [
      { title: "Dashboard", url: "/users/me", icon: LayoutDashboard },
      { title: "Projects", url: "/business/projects", icon: Building2 },
      { title: "Tasks", url: "/business/tasks", icon: CheckSquare },
      { title: "Scope templates", url: "/scope-templates", icon: ListTree },
      { title: "Assemblies", url: "/assemblies", icon: Package },
      { title: "Contacts", url: "/contacts", icon: Users },
      { title: "Settings", url: "/settings", icon: Settings },
    ],
  },
  system: {
    label: "Resources",
    icon: Library,
    items: [
      { title: "Templates", url: "/templates", icon: LayoutTemplate },
      { title: "Product Library", url: "/product-library", icon: Package },
      { title: "Cost Codes", url: "/cost-codes", icon: Tag },
      { title: "Price Lists", url: "/price-lists", icon: DollarSign },
      { title: "AI Price Review", url: "/ai-price-review", icon: Sparkles },
      { title: "Contacts", url: "/contacts", icon: Users },
      { title: "Suppliers", url: "/suppliers", icon: Truck },
      { title: "Trades", url: "/trades", icon: HardHat },
      { title: "Archived Projects", url: "/archived-projects", icon: Archive },
      { title: "Emails", url: "/emails", icon: Mail },
      { title: "CRM", url: "/crm", icon: UserPlus },
    ],
  },
};

/**
 * Company-wide pages that get the workspace list instead of the last
 * project's sidebar.
 */
const isWorkspacePage = (path: string) => /^\/scope-templates(\/|$)/.test(path);

const sectionOrder: SectionId[] = ["projects", "system"];
const favoriteSections: SectionId[] = ["user", "project", "management", "finance"];

// Flat, compact project navigation order. Each entry keeps its source section
// so the favorites system (keyed by section + url) keeps working after the
// "Project"/"Management"/"Finance" headings are merged into one list.
type ProjectFlatSection = "project" | "management" | "finance";
const projectFlatOrder: { section: ProjectFlatSection; title: string }[] = [
  { section: "project", title: "Overview" },
  { section: "project", title: "Messages" },
  { section: "project", title: "Minutes" },
  { section: "project", title: "Notes" },
  { section: "project", title: "Estimates" },
  { section: "project", title: "Proposals" },
  { section: "management", title: "Tasks" },
  { section: "management", title: "Scope" },
  { section: "management", title: "Schedule" },
  { section: "management", title: "Checklists" },
  { section: "management", title: "RFQs" },
  { section: "management", title: "Selections" },
  { section: "management", title: "Reviews" },
  { section: "management", title: "Allowances" },
  { section: "finance", title: "Bills" },
  { section: "management", title: "Purchase Orders" },
  { section: "management", title: "Variations" },
  { section: "management", title: "Client Invoices" },
  { section: "management", title: "Defects" },
  { section: "management", title: "Site Diary" },
  { section: "management", title: "Timesheets" },
  { section: "finance", title: "Budget" },
  { section: "management", title: "Files" },
  { section: "management", title: "Site Board" },
  { section: "management", title: "Team" },
  { section: "management", title: "RFIs" },
];


const HOVER_DELAY_MS = 300;
const LAST_SECTION_KEY = "sidebar_last_section";
const FAVORITES_KEY = "sidebar_favorites";
const FAVORITE_PROJECTS_KEY = "sidebar_favorite_projects";
const MOBILE_BREAKPOINT = 1024;

interface FavoriteItem {
  id: string;
  section: SectionId;
  title: string;
  url: string;
  fullUrl: string;
  iconName: string;
  channelId?: string;
  projectId?: string;
  order: number;
}

interface FavoriteProject {
  id: string;
  order: number;
}

function useFavorites() {
  const [favorites, setFavorites] = useState<FavoriteItem[]>(() => {
    try {
      const saved = localStorage.getItem(FAVORITES_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  
  const [favoriteProjects, setFavoriteProjects] = useState<FavoriteProject[]>(() => {
    try {
      const saved = localStorage.getItem(FAVORITE_PROJECTS_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  
  const [expandedGroups, setExpandedGroups] = useState<Record<Exclude<SectionId, "projects" | "business">, boolean>>({
    user: true,
    project: true,
    management: true,
    finance: true,
    allitems: false,
    system: false,
    workspace: false,
  });
  
  useEffect(() => {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
  }, [favorites]);
  
  // Track if we triggered the update to prevent feedback loop
  const isLocalFavProjUpdateRef = useRef(false);

  useEffect(() => {
    const newValue = JSON.stringify(favoriteProjects);
    const currentValue = localStorage.getItem(FAVORITE_PROJECTS_KEY);
    
    // Only update if value changed
    if (newValue !== currentValue) {
      isLocalFavProjUpdateRef.current = true;
      localStorage.setItem(FAVORITE_PROJECTS_KEY, newValue);
      // Dispatch storage event to notify ProjectSwitcher
      window.dispatchEvent(new StorageEvent('storage', {
        key: FAVORITE_PROJECTS_KEY,
        newValue
      }));
      // Reset flag after event loop
      setTimeout(() => { isLocalFavProjUpdateRef.current = false; }, 0);
    }
  }, [favoriteProjects]);

  // Listen for changes from other components (e.g., ProjectSwitcher)
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      // Skip if we triggered this update
      if (isLocalFavProjUpdateRef.current) return;
      
      if (e.key === FAVORITE_PROJECTS_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          // Only update if actually different
          if (JSON.stringify(parsed) !== JSON.stringify(favoriteProjects)) {
            setFavoriteProjects(parsed);
          }
        } catch {}
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [favoriteProjects]);
  
  const toggleFavorite = useCallback((
    section: SectionId, 
    item: NavItem, 
    iconName: string, 
    fullUrl: string,
    projectId?: string,
    channelId?: string
  ) => {
    setFavorites(prev => {
      const existingIndex = prev.findIndex(f => f.fullUrl === fullUrl && f.section === section);
      if (existingIndex >= 0) {
        return prev.filter((_, i) => i !== existingIndex);
      } else {
        const sectionFavorites = prev.filter(f => f.section === section);
        const newFavorite: FavoriteItem = {
          id: `${section}-${item.title}-${Date.now()}`,
          section,
          title: item.title,
          url: item.url,
          fullUrl,
          iconName,
          projectId,
          channelId,
          order: sectionFavorites.length,
        };
        return [...prev, newFavorite];
      }
    });
  }, []);
  
  const isFavorite = useCallback((section: SectionId, fullUrl: string) => {
    return favorites.some(f => f.fullUrl === fullUrl && f.section === section);
  }, [favorites]);
  
  const toggleFavoriteProject = useCallback((projectId: string) => {
    setFavoriteProjects(prev => {
      const existingIndex = prev.findIndex(p => p.id === projectId);
      if (existingIndex >= 0) {
        return prev.filter((_, i) => i !== existingIndex);
      } else {
        return [...prev, { id: projectId, order: prev.length }];
      }
    });
  }, []);
  
  const isProjectFavorite = useCallback((projectId: string) => {
    return favoriteProjects.some(p => p.id === projectId);
  }, [favoriteProjects]);
  
  const toggleGroup = useCallback((section: Exclude<SectionId, "projects" | "business">) => {
    setExpandedGroups(prev => ({ ...prev, [section]: !prev[section] }));
  }, []);
  
  const reorderFavorites = useCallback((section: SectionId, fromIndex: number, toIndex: number) => {
    setFavorites(prev => {
      const sectionItems = prev.filter(f => f.section === section);
      const otherItems = prev.filter(f => f.section !== section);
      const [moved] = sectionItems.splice(fromIndex, 1);
      sectionItems.splice(toIndex, 0, moved);
      return [...otherItems, ...sectionItems.map((item, i) => ({ ...item, order: i }))];
    });
  }, []);
  
  return {
    favorites,
    favoriteProjects,
    expandedGroups,
    toggleFavorite,
    isFavorite,
    toggleFavoriteProject,
    isProjectFavorite,
    toggleGroup,
    reorderFavorites,
  };
}

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  Inbox,
  CheckSquare,
  Home,
  MessageSquare,
  ClipboardList,
  FileText,
  Calculator,
  FileBarChart,
  File,
  ListTree,
  Clock,
  ListChecks,
  FileSearch,
  HelpCircle,
  CheckCircle,
  DollarSign,
  Receipt,
  AlertCircle,
  BookOpen,
  Timer,
  FolderOpen,
  Users,
  PiggyBank,
  LayoutTemplate,
  Truck,
  HardHat,
  Archive,
  Mail,
  UserPlus,
  Settings,
  Cog,
  Calendar,
  Bell,
  Library,
  Sparkles,
};

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);
  
  useEffect(() => {
    // Only treat as "mobile" (bottom-sheet drawer + larger touch targets) on an
    // actual touch/coarse-pointer device. A narrow desktop window (fine pointer)
    // should keep the normal side-panel drawer regardless of width.
    const coarsePointer = window.matchMedia("(pointer: coarse)");
    const checkMobile = () =>
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT && coarsePointer.matches);
    checkMobile();
    window.addEventListener("resize", checkMobile);
    coarsePointer.addEventListener("change", checkMobile);
    return () => {
      window.removeEventListener("resize", checkMobile);
      coarsePointer.removeEventListener("change", checkMobile);
    };
  }, []);
  
  return isMobile;
}

// Phone width, whatever the pointer. At this width the drawer never opens by
// itself and a desktop "pinned" setting doesn't apply: a drawer that opened on
// load (or stayed pinned) covered the page with no reliable way out.
const PHONE_WIDTH = 768;
const isNarrowNow = () => typeof window !== "undefined" && window.innerWidth < PHONE_WIDTH;
function useIsNarrow() {
  const [narrow, setNarrow] = useState(isNarrowNow);
  useEffect(() => {
    const onResize = () => setNarrow(isNarrowNow());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return narrow;
}

/** Radix's scroll lock can outlive a modal that unmounted mid-close, leaving
 *  `data-scroll-locked` on <body> and the page frozen. Clear it when nothing
 *  modal is actually open. */
export function releaseStuckScrollLock() {
  if (typeof document === "undefined") return;
  const body = document.body;
  if (!body.hasAttribute("data-scroll-locked") && body.style.pointerEvents !== "none") return;
  const modalOpen = document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]',
  );
  if (modalOpen) return;
  body.removeAttribute("data-scroll-locked");
  body.style.removeProperty("pointer-events");
  body.style.removeProperty("overflow");
  body.style.removeProperty("padding-right");
  body.style.removeProperty("margin-right");
}

export function SidebarNav() {
  const [location, navigate] = useLocation();
  const isMobile = useIsMobile();
  const narrow = useIsNarrow();
  const { isClient, canSeeSidebarItem } = useClientPortal();
  // Client invoices follow "Progress Claims" for the team too (admins pass).
  const canViewInvoices = usePermission("projects.invoices", "view");
  // Minutes are internal and often commercial. Until projects.minutes existed,
  // anyone with a login could read every one of them.
  const canViewMinutes = usePermission("projects.minutes", "view");
  const canViewKnowledge = usePermission("business.knowledge", "view") && !isClient;
  const teamCanSee = (title: string) => {
    if (isClient) return true;
    if (title === "Client Invoices") return canViewInvoices;
    if (title === "Minutes") return canViewMinutes;
    return true;
  };
  // Clients get no company-wide "Resources" library — only their project.
  const visibleSectionOrder = useMemo(
    () => (isClient ? sectionOrder.filter((s) => s === "projects") : sectionOrder),
    [isClient],
  );
  const [activeSection, setActiveSection] = useState<SectionId | null>(() => {
    // If loading on a business route, default to business mode regardless of pinned state.
    if (typeof window !== "undefined" && window.location.pathname.startsWith('/business')) {
      return "business";
    }
    if (!isClient && typeof window !== "undefined" && isWorkspacePage(window.location.pathname)) return "workspace";
    const pinned = (() => { try { return JSON.parse(localStorage.getItem("sidebar_pinned") ?? "false"); } catch { return false; } })();
    if (pinned) return "projects";
    const saved = sessionStorage.getItem(LAST_SECTION_KEY);
    return (saved && sectionOrder.includes(saved as SectionId)) ? saved as SectionId : null;
  });
  // The saved (desktop) setting. `isPinned` is what applies here: never on a phone.
  const [pinnedSetting, setIsPinned] = useState<boolean>(() => {
    try { return JSON.parse(localStorage.getItem("sidebar_pinned") ?? "false"); } catch { return false; }
  });
  const isPinned = pinnedSetting && !narrow;
  const [isDrawerOpen, setIsDrawerOpen] = useState(() => {
    // Phone: always start closed.
    if (isNarrowNow()) return false;
    // Auto-open the drawer on first load when landing on a /business/* URL
    // so the business section list is immediately visible without requiring
    // the user to click the rail Briefcase icon.
    if (typeof window !== "undefined" && window.location.pathname.startsWith('/business')) {
      return true;
    }
    try { return JSON.parse(localStorage.getItem("sidebar_pinned") ?? "false"); } catch { return false; }
  });
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const [focusedItemIndex, setFocusedItemIndex] = useState<number>(-1);
  const drawerRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const hoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const hoverOpenTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  
  const { currentProject, setCurrentProject } = useProject();
  const {
    favorites,
    favoriteProjects,
    expandedGroups,
    toggleFavorite,
    isFavorite,
    toggleFavoriteProject,
    isProjectFavorite,
    toggleGroup,
  } = useFavorites();
  
  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });
  
  // Use the cached auth user for reliable user ID availability
  const { user: currentUser } = useAuth();
  
  const { data: unreadCounts = {} } = useQuery<Record<string, number>>({
    queryKey: ["/api/channels/unread/counts"],
    refetchInterval: 30000,
  });
  
  const totalUnreadMessages = Object.values(unreadCounts).reduce((sum, count) => sum + count, 0);
  
  const activeProjects = projects.filter(p => !p.isArchived);
  
  const dynamicSections = useMemo(() => {
    const result = { ...sections };
    if (currentUser?.id) {
      result.user = {
        ...sections.user,
        items: [...getBaseUserItems(currentUser.id), ...getUserWorkspaceItems(currentUser.id)],
      };
      result.workspace = {
        ...sections.workspace,
        items: sections.workspace.items.map((i) => (i.title === "Dashboard" ? { ...i, url: `/users/${currentUser.id}` } : i)),
      };
    }
    return result;
  }, [currentUser?.id]);
  
  useEffect(() => {
    if (activeProjects.length === 0) return;
    
    const projectMatch = location.match(/^\/projects\/([^\/]+)/);
    if (projectMatch) {
      const urlProjectId = projectMatch[1];
      if (currentProject?.id !== urlProjectId) {
        const urlProject = activeProjects.find(p => p.id === urlProjectId);
        if (urlProject) {
          setCurrentProject(urlProject);
          return;
        }
      }
    }
    
    if (!currentProject) {
      const savedProjectId = localStorage.getItem("currentProjectId");
      if (savedProjectId) {
        const savedProject = activeProjects.find(p => p.id === savedProjectId);
        if (savedProject) {
          setCurrentProject(savedProject);
        } else {
          setCurrentProject(activeProjects[0]);
        }
      } else {
        setCurrentProject(activeProjects[0]);
      }
    }
  }, [activeProjects, currentProject, setCurrentProject, location]);

  useEffect(() => {
    if (activeSection) {
      sessionStorage.setItem(LAST_SECTION_KEY, activeSection);
    }
  }, [activeSection]);

  // URL → activeSection sync for business mode. Whenever the route enters
  // /business/*, the sidebar drawer should switch to the flat business
  // section list and become visible. Leaving /business returns to the
  // previous default and closes the drawer if it isn't pinned (so we
  // don't leave an empty panel hanging around).
  useEffect(() => {
    const onBusiness = location.startsWith('/business');
    const onWorkspacePage = !isClient && isWorkspacePage(location);
    if (onBusiness && activeSection !== "business") {
      setActiveSection("business");
      // Open it by itself only when pinned: pinned, the drawer is a column
      // of its own and pushes the page over. Unpinned it FLOATS over the
      // page — and opening it on every /business route laid it across
      // Business → Minutes' Meeting column. Unpinned, the rail opens it on
      // hover as usual. Phone: select the section, leave the sheet shut.
      if (!isNarrowNow() && isPinned) setIsDrawerOpen(true);
      setIsFavoritesOpen(false);
    } else if (onWorkspacePage && activeSection !== "workspace") {
      setActiveSection("workspace");
      if (!isNarrowNow() && isPinned) setIsDrawerOpen(true);
      setIsFavoritesOpen(false);
    } else if ((!onBusiness && activeSection === "business") || (!onWorkspacePage && activeSection === "workspace")) {
      setActiveSection(isPinned ? "projects" : null);
      if (!isPinned) setIsDrawerOpen(false);
    }
    // A floating drawer (phone sheet, or unpinned on desktop) closes on any
    // route change, so the page you just opened is never under it.
    if (isNarrowNow() || !isPinned) {
      setIsDrawerOpen(false);
      setIsFavoritesOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, isClient]);

  useEffect(() => {
    localStorage.setItem("sidebar_pinned", JSON.stringify(pinnedSetting));
  }, [pinnedSetting]);

  useEffect(() => {
    if (isPinned) {
      if (!activeSection) setActiveSection(!isClient && isWorkspacePage(location) ? "workspace" : "projects");
      setIsDrawerOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPinned]);

  // Phone: the rail is hidden and the ☰ in the page's top row opens this.
  useEffect(() => {
    const open = () => {
      const here = location.startsWith("/business") ? "business" : !isClient && isWorkspacePage(location) ? "workspace" : "projects";
      setActiveSection(here);
      setIsFavoritesOpen(false);
      setIsDrawerOpen(true);
    };
    window.addEventListener(OPEN_NAV_EVENT, open);
    return () => window.removeEventListener(OPEN_NAV_EVENT, open);
  }, [location, isClient]);

  // Going to phone width with the drawer open (rotate, resize): close it.
  useEffect(() => {
    if (narrow) {
      setIsDrawerOpen(false);
      setIsFavoritesOpen(false);
    }
  }, [narrow]);

  // Whenever the drawer closes, the route changes or this unmounts, make sure
  // no stale scroll lock is left on <body>.
  useEffect(() => {
    if (isDrawerOpen) return;
    const t = setTimeout(releaseStuckScrollLock, 350);
    return () => clearTimeout(t);
  }, [isDrawerOpen, location]);
  useEffect(() => () => releaseStuckScrollLock(), []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isDrawerOpen || !activeSection) return;

      // Esc closes an unpinned drawer (always on a phone), whatever the
      // section, unless a dialog is open: that Esc is the dialog's.
      if (e.key === "Escape" && !isPinned) {
        if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
        e.preventDefault();
        closeDrawer();
        return;
      }

      if (activeSection === "projects" || activeSection === "business") return;
      const items = dynamicSections[activeSection as Exclude<SectionId, "projects" | "business">].items;
      
      switch (e.key) {
        case "Escape":
          e.preventDefault();
          closeDrawer();
          break;
        case "ArrowDown":
          e.preventDefault();
          setFocusedItemIndex(prev => 
            prev < items.length - 1 ? prev + 1 : 0
          );
          break;
        case "ArrowUp":
          e.preventDefault();
          setFocusedItemIndex(prev => 
            prev > 0 ? prev - 1 : items.length - 1
          );
          break;
        case "Enter":
          e.preventDefault();
          if (focusedItemIndex >= 0 && focusedItemIndex < items.length) {
            const item = items[focusedItemIndex];
            const url = getItemUrl(activeSection, item);
            handleNavClick(url);
          }
          break;
      }
    };
    
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isDrawerOpen, activeSection, focusedItemIndex, isPinned]);

  useEffect(() => {
    if (isDrawerOpen) {
      setFocusedItemIndex(-1);
    }
  }, [isDrawerOpen, activeSection]);

  const getItemUrl = (sectionId: SectionId, item: NavItem): string => {
    if (sectionId === "user") {
      // For User Dashboard, always route to user workspace when user is available
      if (item.title === "Workspace" && currentUser?.id) {
        return `/users/${currentUser.id}`;
      }
      return item.url;
    }
    
    if (sectionId === "system" || sectionId === "allitems" || sectionId === "workspace") {
      return item.url;
    }
    
    if (!currentProject || currentProject.isBusiness) {
      return item.url || "/";
    }
    
    return item.url === "" 
      ? `/projects/${currentProject.id}` 
      : `/projects/${currentProject.id}${item.url}`;
  };

  const handleSectionClick = (sectionId: SectionId) => {
    if (activeSection === sectionId && isDrawerOpen && !isPinned) {
      setIsDrawerOpen(false);
      setActiveSection(null);
    } else {
      setActiveSection(sectionId);
      setIsDrawerOpen(true);
      setIsFavoritesOpen(false); // Close favorites when opening a section
    }
  };

  const handleMouseEnterRail = () => {
    // Phone: no hover. The sheet rises over the rail under the finger, which
    // the browser reports as the pointer leaving the rail — and this closed
    // the sheet 300ms after the tap that opened it.
    if (isMobile || narrow) return;
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
    }
    if (hoverOpenTimeoutRef.current) {
      clearTimeout(hoverOpenTimeoutRef.current);
    }
    if (!isDrawerOpen) {
      hoverOpenTimeoutRef.current = setTimeout(() => {
        if (!activeSection) setActiveSection(!isClient && isWorkspacePage(location) ? "workspace" : "projects");
        setIsDrawerOpen(true);
        setIsFavoritesOpen(false);
      }, 150);
    }
  };

  const handleMouseLeaveRail = () => {
    if (isMobile || narrow) return;
    if (hoverOpenTimeoutRef.current) {
      clearTimeout(hoverOpenTimeoutRef.current);
    }
    if (!isPinned) {
      hoverTimeoutRef.current = setTimeout(() => {
        setIsDrawerOpen(false);
      }, HOVER_DELAY_MS);
    }
  };

  const handleMouseLeaveDrawer = () => {
    if (!isPinned) {
      hoverTimeoutRef.current = setTimeout(() => {
        setIsDrawerOpen(false);
      }, HOVER_DELAY_MS);
    }
  };

  const handleMouseEnterDrawer = () => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
    }
  };

  const togglePin = useCallback(() => {
    setIsPinned((p: boolean) => !p);
  }, []);

  const handleNavClick = useCallback((url: string) => {
    navigate(url);
    if (!isPinned) setIsDrawerOpen(false);
  }, [navigate, isPinned]);

  const closeDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    setIsFavoritesOpen(false);
    setActiveSection(null);
  }, []);

  const handleFavoritesClick = useCallback(() => {
    if (isFavoritesOpen) {
      setIsFavoritesOpen(false);
      if (!isPinned) setIsDrawerOpen(false);
    } else {
      setActiveSection(null);
      setIsFavoritesOpen(true);
      setIsDrawerOpen(true);
    }
  }, [isFavoritesOpen, isPinned]);

  const handleFavoriteNavClick = useCallback((url: string) => {
    navigate(url);
    if (!isPinned) setIsDrawerOpen(false);
    setIsFavoritesOpen(false);
  }, [navigate, isPinned]);

  const getIconName = (item: NavItem): string => {
    const iconStr = item.icon.toString();
    for (const [name, component] of Object.entries(iconMap)) {
      if (component === item.icon) return name;
    }
    return "FileText";
  };

  return (
    <div className="relative flex h-full">
      {narrow && isDrawerOpen && (
        <div className="fixed inset-0 z-50 bg-black/40" onClick={closeDrawer} aria-hidden data-testid="nav-backdrop" />
      )}
      {/* Rail - thin sidebar (48px). On a phone it only shows beside the open menu. */}
      <div 
        ref={railRef}
        className={cn(
          "flex-col w-12 bg-background",
          !narrow ? "flex h-full rounded-lg z-40"
            : isDrawerOpen ? "flex fixed inset-y-0 left-0 z-50 border-r border-border overflow-y-auto"
            : "hidden",
        )}
        onMouseEnter={handleMouseEnterRail}
        onMouseLeave={handleMouseLeaveRail}
      >
        {/* 3-Way Mode Selector */}
        <div className="flex flex-col items-center py-2 gap-0.5 border-b border-border/50 mx-1">
          {/* Workspace */}
          {currentUser?.id && (
            <Tooltip delayDuration={0}>
              <TooltipTrigger asChild>
                <Link href={`/users/${currentUser.id}`}>
                  <button
                    className={cn(
                      "flex items-center justify-center h-7 w-7 rounded-md transition-colors",
                      "hover-elevate active-elevate-2",
                      location.startsWith(`/users/${currentUser.id}`) || location.startsWith('/users/me')
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    data-testid="rail-workspace"
                  >
                    <LayoutDashboard className="h-3.5 w-3.5" />
                  </button>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8}>
                Workspace
              </TooltipContent>
            </Tooltip>
          )}
          
          {/* Favorites */}
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <button
                onClick={handleFavoritesClick}
                className={cn(
                  "flex items-center justify-center h-7 w-7 rounded-md transition-colors",
                  "hover-elevate active-elevate-2",
                  isFavoritesOpen
                    ? "bg-primary text-primary-foreground"
                    : "text-amber hover:text-amber/80"
                )}
                data-testid="rail-favorites"
              >
                <Star className={cn("h-3.5 w-3.5", favorites.length > 0 && "fill-current")} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              Favourites
            </TooltipContent>
          </Tooltip>
          
          {/* User Sidebar */}
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <button
                onClick={() => handleSectionClick("user")}
                className={cn(
                  "flex items-center justify-center h-7 w-7 rounded-md transition-colors",
                  "hover-elevate active-elevate-2",
                  activeSection === "user" && isDrawerOpen
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
                data-testid="rail-user-sidebar"
              >
                <UserIcon className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              User Sidebar
            </TooltipContent>
          </Tooltip>
        </div>

        {/* Business Mode — sits between User Sidebar and the Project section
            icons, with dividers above (from the user-block's border-b) and
            below (this block's own border-b). Builder-only: clients have no
            business-level access. */}
        {!isClient && (
        <div className="flex flex-col items-center py-2 gap-0.5 border-b border-border/50 mx-1">
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <button
                onClick={() => {
                  setActiveSection("business");
                  setIsDrawerOpen(true);
                  setIsFavoritesOpen(false);
                  // On a phone, moving page closes the menu, so this only
                  // shows the Business list and the tap after it picks a page.
                  if (!narrow && !location.startsWith('/business')) {
                    navigate('/business');
                  }
                }}
                className={cn(
                  "flex items-center justify-center h-7 w-7 rounded-md transition-colors",
                  "hover-elevate active-elevate-2",
                  // Active styling is URL-driven so the icon stays highlighted
                  // even if the user temporarily opens another rail drawer
                  // (e.g. User Sidebar) while still on a /business/* route.
                  location.startsWith('/business')
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
                data-testid="rail-business"
              >
                <Briefcase className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              Business
            </TooltipContent>
          </Tooltip>
        </div>
        )}

        {/* Section Icons */}
        <div className="flex-1 flex flex-col py-1 gap-0.5">
          {visibleSectionOrder.map((sectionId) => {
            const isActive = activeSection === sectionId;
            const isProjects = sectionId === "projects";
            const section = isProjects ? null : dynamicSections[sectionId as Exclude<SectionId, "projects" | "business">];
            const Icon = isProjects ? Building2 : section!.icon;
            const label = isProjects ? "Projects" : section!.label;
            
            return (
              <Tooltip key={sectionId} delayDuration={0}>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => handleSectionClick(sectionId)}
                    className={cn(
                      "flex items-center justify-center h-8 w-8 mx-auto rounded-md transition-colors",
                      "hover-elevate active-elevate-2",
                      isActive && isDrawerOpen
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    data-testid={`rail-${sectionId}`}
                  >
                    <Icon className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {label}
                </TooltipContent>
              </Tooltip>
            );
          })}
          
          {/* Operations - right below Resources. Builder-only. */}
          {!isClient && (
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Link href="/systems">
                <button
                  className={cn(
                    "flex items-center justify-center h-8 w-8 mx-auto rounded-md transition-colors",
                    "hover-elevate active-elevate-2",
                    location.startsWith("/systems")
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  data-testid="rail-operations"
                >
                  <Cog className="h-4 w-4" />
                </button>
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              Operations
            </TooltipContent>
          </Tooltip>
          )}
        </div>

        {/* Contacts — builder-only (the company's whole contact book). */}
        {!isClient && (
        <div className="pb-0.5">
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Link href="/contacts">
                <button
                  className={cn(
                    "flex items-center justify-center h-8 w-8 mx-auto rounded-md transition-colors",
                    "hover-elevate active-elevate-2",
                    location.startsWith("/contacts")
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  data-testid="rail-contacts"
                >
                  <Users className="h-4 w-4" />
                </button>
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              Contacts
            </TooltipContent>
          </Tooltip>
        </div>
        )}
        {/* Settings at bottom — company settings, builder-only. */}
        {!isClient && (
        <div className="pb-1">
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Link href="/settings">
                <button
                  className={cn(
                    "flex items-center justify-center h-8 w-8 mx-auto rounded-md transition-colors",
                    "hover-elevate active-elevate-2",
                    location.startsWith("/settings")
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  data-testid="rail-settings"
                >
                  <Settings className="h-4 w-4" />
                </button>
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              Settings
            </TooltipContent>
          </Tooltip>
        </div>
        )}
      </div>

      {/* Drawer - Side panel on desktop, bottom sheet on mobile */}
      {isDrawerOpen && (
        <div
          ref={drawerRef}
          className={cn(
            // z-40 to match the rail this flies out of. It was z-30, the same
            // as the sticky column header on the estimate and template grids,
            // and equal z-index falls back to DOM order — the grid comes later,
            // so its white header band painted straight across the open drawer.
            // Above page content, below dialogs and popovers at z-50.
            "bg-background shadow-xl z-40 transition-all duration-200 ease-out",
            narrow
              ? "fixed inset-y-0 left-12 z-50 flex w-[min(300px,calc(100vw-96px))] flex-col [&>div]:min-h-0"
              : isPinned
                ? "relative h-full w-48 flex-shrink-0 rounded-lg border border-border"
                : "absolute left-14 top-0 h-full w-48 rounded-lg border border-border translate-x-0"
          )}
          onMouseLeave={isMobile ? undefined : handleMouseLeaveDrawer}
          onMouseEnter={isMobile ? undefined : handleMouseEnterDrawer}
        >
        {/* One tap from the phone menu, whichever list is open under it. */}
        {narrow && canViewKnowledge && (
          <button
            type="button"
            onClick={() => handleNavClick("/business/knowledge")}
            className="flex min-h-[48px] w-full flex-shrink-0 items-center gap-3 border-b border-border px-4 text-left text-sm font-medium"
            data-testid="nav-phone-knowledge"
          >
            <BookOpen className="h-5 w-5 flex-shrink-0 text-primary" />
            Knowledge Base
          </button>
        )}
        {activeSection === "business" && (() => {
          // Resolve which business tab is active by URL (longest path wins).
          const sorted = [...BUSINESS_TABS].sort((a, b) => b.path.length - a.path.length);
          const matched = sorted.find(t => location === t.path || location.startsWith(t.path + '/'));
          const activeBizId = matched?.id ?? 'overview';
          const businessLabel = (currentUser as any)?.companyNickname || "Business";
          return (
            <div className="flex flex-col h-full">
              <div className={cn(
                "flex items-center justify-between px-3 border-b border-border",
                isMobile ? "h-12" : "h-10"
              )}>
                <span className={cn("font-semibold flex items-center gap-1.5", isMobile ? "text-sm" : "text-xs")}>
                  <Briefcase className="h-3.5 w-3.5 text-primary" />
                  {businessLabel}
                </span>
                {(isMobile || narrow) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={closeDrawer}
                    aria-label="Close menu"
                    data-testid="button-close-drawer-business"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
                {!isMobile && !narrow && (
                  <Tooltip delayDuration={0}>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        onClick={togglePin}
                        data-testid="button-pin-sidebar-business"
                      >
                        {isPinned ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeft className="h-3.5 w-3.5" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={8}>
                      {isPinned ? "Unpin sidebar" : "Pin sidebar"}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
              <ScrollArea className="flex-1">
                <div className={isMobile ? "p-2" : "p-1.5"}>
                  {BUSINESS_TABS.filter((tab) => tab.id !== "knowledge" || canViewKnowledge).map((tab) => {
                    const Icon = tab.icon;
                    const isActive = activeBizId === tab.id;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => handleNavClick(tab.path)}
                        className={cn(
                          "flex items-center w-full rounded-md transition-colors",
                          "hover-elevate active-elevate-2",
                          isMobile ? "gap-3 px-3 py-3 text-sm" : "gap-2 px-2 py-1.5 text-xs",
                          isActive
                            ? "bg-primary/10 text-primary font-medium"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                        data-testid={`nav-business-${tab.id}`}
                      >
                        <Icon className={isMobile ? "h-5 w-5 flex-shrink-0" : "h-3.5 w-3.5 flex-shrink-0"} />
                        <span className="flex-1 text-left">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </ScrollArea>
            </div>
          );
        })()}

        {activeSection && activeSection !== "business" && (
          <div className="flex flex-col h-full">
            {/* Drawer Header */}
            <div className={cn(
              "flex items-center justify-between px-3 border-b border-border",
              isMobile ? "h-12" : "h-10"
            )}>
              <span className={cn("font-semibold", isMobile ? "text-sm" : "text-xs")}>
                {activeSection === "projects" ? "Projects" : dynamicSections[activeSection as Exclude<SectionId, "projects" | "business">]?.label ?? activeSection}
              </span>
              <div className="flex items-center gap-1">
                {!isMobile && (
                  <Tooltip delayDuration={0}>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        onClick={togglePin}
                        data-testid="button-pin-sidebar"
                      >
                        {isPinned ? <PanelLeftClose className="h-3 w-3" /> : <PanelLeft className="h-3 w-3" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{isPinned ? "Undock" : "Dock"}</TooltipContent>
                  </Tooltip>
                )}
                <Tooltip delayDuration={0}>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={isMobile ? "h-8 w-8" : "h-6 w-6"}
                      data-testid="drawer-search"
                    >
                      <Search className={isMobile ? "h-4 w-4" : "h-3 w-3"} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">Search</TooltipContent>
                </Tooltip>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => { setIsPinned(false); closeDrawer(); }}
                  className={isMobile ? "h-8 w-8" : "h-6 w-6"}
                >
                  <ChevronsLeft className={isMobile ? "h-4 w-4" : "h-3.5 w-3.5"} />
                </Button>
              </div>
            </div>
            
            {/* Projects section — ProjectSwitcher + grouped section nav */}
            {activeSection === "projects" && (
              <>
                <div className="px-2 py-1.5 border-b border-border flex-shrink-0">
                  <ProjectSwitcher compact />
                </div>
                <ScrollArea className="flex-1">
                  <div className={isMobile ? "p-2 space-y-0.5" : "p-1.5 space-y-px"}>
                    {projectFlatOrder.map(({ section: sectionId, title }) => {
                      const item = dynamicSections[sectionId].items.find(i => i.title === title);
                      if (!item) return null;
                      // Clients only see sections their role has view permission
                      // for — nothing renders for the rest, not even disabled.
                      if (!canSeeSidebarItem(title) || !teamCanSee(title)) return null;
                      const url = getItemUrl(sectionId, item);
                      // Overview (empty baseUrl) must match exactly so it doesn't
                      // light up on every project subpage. Other items match nested
                      // routes via the trailing "/" guard.
                      const isActive = item.url === ""
                        ? location === url
                        : location === url || (url !== "/" && location.startsWith(url + "/"));
                      const itemIsFavorite = isFavorite(sectionId, url);
                      const projectIdForFav = currentProject && !currentProject.isBusiness ? currentProject.id : undefined;
                      return (
                        <div key={`${sectionId}-${item.title}`} className="group flex items-center">
                          <button
                            onClick={() => handleNavClick(url)}
                            className={cn(
                              "flex items-center flex-1 rounded-md transition-colors",
                              "hover-elevate active-elevate-2",
                              isMobile ? "gap-3 px-3 py-2.5 text-sm" : "gap-2 px-2 py-1 text-xs",
                              isActive
                                ? "bg-primary/10 text-primary font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            <item.icon className={isMobile ? "h-5 w-5 flex-shrink-0" : "h-3.5 w-3.5 flex-shrink-0"} />
                            <span className="flex-1 text-left">{item.title}</span>
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleFavorite(sectionId, item, getIconName(item), url, projectIdForFav);
                            }}
                            className={cn(
                              "p-1 rounded transition-opacity",
                              itemIsFavorite
                                ? "text-amber opacity-100"
                                : "text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-amber"
                            )}
                          >
                            <Star className={cn("h-3 w-3", itemIsFavorite && "fill-current")} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </ScrollArea>
              </>
            )}

            {/* Project Switcher for standalone project-related sections */}
            {(activeSection === "project" || activeSection === "management" || activeSection === "finance") && (
              <div className="px-2 py-1.5 border-b border-border">
                <ProjectSwitcher compact />
              </div>
            )}
            
            {/* Nav Items — for all sections except "projects" */}
            {activeSection !== "projects" && (
              <ScrollArea className="flex-1">
                <div className={isMobile ? "p-2" : "p-1.5"}>
                  {dynamicSections[activeSection as Exclude<SectionId, "projects" | "business">].items.map((item, index) => {
                    if (!teamCanSee(item.title)) return null;
                    const url = getItemUrl(activeSection, item);
                    const isActive = item.url === ""
                      ? location === url
                      : location === url || (url !== "/" && location.startsWith(url + "/"));
                    const isFocused = focusedItemIndex === index;
                    const showBadge = (item.title === "Inbox" || item.title === "Messages") && totalUnreadMessages > 0;
                    const itemIsFavorite = favoriteSections.includes(activeSection) && isFavorite(activeSection, url);
                    const projectIdForFav = (activeSection !== "user" && currentProject && !currentProject.isBusiness) 
                      ? currentProject.id 
                      : undefined;
                    
                    return (
                      <div
                        key={item.title}
                        className="group flex items-center"
                      >
                        <button
                          onClick={() => handleNavClick(url)}
                          className={cn(
                            "flex items-center flex-1 rounded-md transition-colors",
                            "hover-elevate active-elevate-2",
                            isMobile ? "gap-3 px-3 py-3 text-sm" : "gap-2 px-2 py-1.5 text-xs",
                            isActive
                              ? "bg-primary/10 text-primary font-medium"
                              : "text-muted-foreground hover:text-foreground",
                            isFocused && "ring-2 ring-primary/50 bg-muted/50"
                          )}
                          data-testid={`nav-${item.title.toLowerCase().replace(/\s+/g, '-')}`}
                        >
                          <item.icon className={isMobile ? "h-5 w-5 flex-shrink-0" : "h-3.5 w-3.5 flex-shrink-0"} />
                          <span className="flex-1 text-left">{item.title}</span>
                          {showBadge && (
                            <Badge 
                              variant="destructive" 
                              className={isMobile ? "h-5 min-w-5 px-1.5 text-xs" : "h-4 min-w-4 px-1 text-data"}
                            >
                              {totalUnreadMessages > 99 ? "99+" : totalUnreadMessages}
                            </Badge>
                          )}
                        </button>
                        {favoriteSections.includes(activeSection) && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleFavorite(activeSection, item, getIconName(item), url, projectIdForFav);
                            }}
                            className={cn(
                              "p-1 rounded transition-opacity",
                              itemIsFavorite 
                                ? "text-amber opacity-100" 
                                : "text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-amber"
                            )}
                            data-testid={`favorite-${item.title.toLowerCase().replace(/\s+/g, '-')}`}
                          >
                            <Star className={cn("h-3 w-3", itemIsFavorite && "fill-current")} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </ScrollArea>
            )}
          </div>
        )}
        
        {/* Favorites Drawer Content */}
        {isFavoritesOpen && (
          <div className="flex flex-col h-full">
            {/* Favorites Header */}
            <div className={cn(
              "flex items-center justify-between px-3 border-b border-border",
              isMobile ? "h-12" : "h-10"
            )}>
              <span className={cn("font-semibold flex items-center gap-1.5", isMobile ? "text-sm" : "text-xs")}>
                <Star className="h-3.5 w-3.5 text-primary fill-current" />
                Favorites
              </span>
              <Button
                variant="ghost"
                size="icon"
                onClick={closeDrawer}
                className={isMobile ? "h-8 w-8" : "h-6 w-6"}
              >
                <ChevronsLeft className={isMobile ? "h-4 w-4" : "h-3.5 w-3.5"} />
              </Button>
            </div>
            
            <ScrollArea className="flex-1">
              <div className="p-1.5">
                {/* User Section First */}
                {(() => {
                  const userFavorites = favorites
                    .filter(f => f.section === "user")
                    .sort((a, b) => a.order - b.order);
                  
                  if (userFavorites.length === 0) return null;
                  
                  return (
                    <div className="mb-1.5">
                      <button
                        onClick={() => toggleGroup("user")}
                        className="flex items-center gap-1 w-full px-1 py-0.5 text-label font-medium text-muted-foreground uppercase tracking-wide hover:text-foreground"
                      >
                        <ChevronDown 
                          className={cn(
                            "h-3 w-3 transition-transform",
                            !expandedGroups["user"] && "-rotate-90"
                          )} 
                        />
                        {dynamicSections["user"].label}
                      </button>
                      
                      {expandedGroups["user"] && (
                        <div className="space-y-0.5">
                          {userFavorites.map((fav) => {
                            const IconComponent = iconMap[fav.iconName] || FileText;
                            let url = fav.fullUrl || fav.url;
                            if ((fav.title === "Dashboard" || fav.title === "Workspace") && currentUser?.id) {
                              url = `/users/${currentUser.id}`;
                            }
                            if ((fav.title === "My Tasks" || url === "/tasks") && currentUser?.id) {
                              url = `/users/${currentUser.id}/tasks`;
                            }
                            // Project-root favorites (Overview, Workspace) must match
                            // exactly so they don't light up on every nested subpage.
                            const isProjectRoot = /^\/projects\/[^/]+$/.test(url);
                            const isActive = isProjectRoot
                              ? location === url
                              : location === url || (url !== "/" && location.startsWith(url + "/"));
                            
                            return (
                              <div key={fav.id} className="group flex items-center">
                                <button
                                  onClick={() => handleFavoriteNavClick(url)}
                                  className={cn(
                                    "flex items-center gap-2 flex-1 px-2 py-1 rounded-md text-xs transition-colors",
                                    "hover-elevate active-elevate-2",
                                    isActive
                                      ? "bg-primary/10 text-primary font-medium"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  <IconComponent className="h-3.5 w-3.5 flex-shrink-0" />
                                  <span className="flex-1 text-left truncate">{fav.title}</span>
                                </button>
                                <button
                                  onClick={() => toggleFavorite("user", { title: fav.title, url: fav.url, icon: IconComponent }, fav.iconName, fav.fullUrl, fav.projectId)}
                                  className="p-1 rounded text-amber opacity-0 group-hover:opacity-100 hover:text-destructive transition-opacity"
                                >
                                  <Star className="h-3 w-3 fill-current" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
                
                {/* Favorite Projects */}
                {favoriteProjects.length > 0 && (
                  <div className="mb-1.5">
                    <button
                      onClick={() => toggleGroup("project")}
                      className="flex items-center gap-1 w-full px-1 py-0.5 text-label font-medium text-muted-foreground uppercase tracking-wide hover:text-foreground"
                    >
                      <ChevronDown 
                        className={cn(
                          "h-3 w-3 transition-transform",
                          !expandedGroups["project"] && "-rotate-90"
                        )} 
                      />
                      Projects
                    </button>
                    {expandedGroups["project"] && (
                      <div className="space-y-0.5">
                        {favoriteProjects.map((fp) => {
                          const project = activeProjects.find(p => p.id === fp.id);
                          if (!project) return null;
                          return (
                            <button
                              key={fp.id}
                              onClick={() => {
                                setCurrentProject(project);
                                handleFavoriteNavClick(`/projects/${project.id}`);
                              }}
                              className={cn(
                                "flex items-center gap-2 w-full px-2 py-1 rounded-md text-xs transition-colors",
                                "hover-elevate active-elevate-2",
                                currentProject?.id === project.id
                                  ? "bg-primary/10 text-primary font-medium"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              <Home className="h-3 w-3 flex-shrink-0" />
                              <span className="truncate">{project.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                
                {/* Management and Finance Sections */}
                {["management", "finance"].map((sectionId) => {
                  const sectionFavorites = favorites
                    .filter(f => f.section === sectionId)
                    .sort((a, b) => a.order - b.order);
                  
                  if (sectionFavorites.length === 0) return null;
                  
                  return (
                    <div key={sectionId} className="mb-2">
                      <button
                        onClick={() => toggleGroup(sectionId)}
                        className="flex items-center gap-1 w-full px-1 py-1 text-label font-medium text-muted-foreground uppercase tracking-wide hover:text-foreground"
                      >
                        <ChevronDown 
                          className={cn(
                            "h-3 w-3 transition-transform",
                            !expandedGroups[sectionId] && "-rotate-90"
                          )} 
                        />
                        {dynamicSections[sectionId].label}
                      </button>
                      
                      {expandedGroups[sectionId] && (
                        <div className="space-y-0.5">
                          {sectionFavorites.map((fav) => {
                            const IconComponent = iconMap[fav.iconName] || FileText;
                            // Fix User Dashboard and My Tasks favorite URLs to use current user ID
                            let url = fav.fullUrl || fav.url;
                            if (sectionId === "user" && (fav.title === "Dashboard" || fav.title === "Workspace") && currentUser?.id) {
                              url = `/users/${currentUser.id}`;
                            }
                            // Handle both title-based and legacy URL-based My Tasks favorites
                            if (sectionId === "user" && (fav.title === "My Tasks" || url === "/tasks") && currentUser?.id) {
                              url = `/users/${currentUser.id}/tasks`;
                            }
                            // Project-root favorites (Overview) must match exactly so
                            // they don't light up on every nested subpage.
                            const isProjectRoot = /^\/projects\/[^/]+$/.test(url);
                            const isActive = isProjectRoot
                              ? location === url
                              : location === url || (url !== "/" && location.startsWith(url + "/"));
                            
                            return (
                              <div key={fav.id} className="group flex items-center">
                                <button
                                  onClick={() => handleFavoriteNavClick(url)}
                                  className={cn(
                                    "flex items-center gap-2 flex-1 px-2 py-1.5 rounded-md text-xs transition-colors",
                                    "hover-elevate active-elevate-2",
                                    isActive
                                      ? "bg-primary/10 text-primary font-medium"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  <IconComponent className="h-3.5 w-3.5 flex-shrink-0" />
                                  <span className="flex-1 text-left truncate">{fav.title}</span>
                                </button>
                                <button
                                  onClick={() => toggleFavorite(sectionId, { title: fav.title, url: fav.url, icon: IconComponent }, fav.iconName, fav.fullUrl, fav.projectId)}
                                  className="p-1 rounded text-amber opacity-0 group-hover:opacity-100 hover:text-destructive transition-opacity"
                                >
                                  <Star className="h-3 w-3 fill-current" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                
                {favorites.length === 0 && (
                  <div className="text-center py-6 text-xs text-muted-foreground">
                    <Star className="h-6 w-6 mx-auto mb-2 opacity-30" />
                    <p>No favorites yet</p>
                    <p className="mt-1 text-data">Click the star icon on any menu item to add it here</p>
                  </div>
                )}
              </div>
            </ScrollArea>
          </div>
        )}
        </div>
      )}

      {/* Backdrop when drawer is open and not pinned */}
      {isDrawerOpen && !isPinned && !narrow && (
        <div
          className={cn(
            "fixed z-20",
            isMobile 
              ? "inset-0 bg-black/50" 
              : "inset-0"
          )}
          onClick={closeDrawer}
          style={isMobile ? undefined : { left: "calc(3rem + 12rem)" }}
        />
      )}
    </div>
  );
}
