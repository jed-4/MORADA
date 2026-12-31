import { usePageCrumbs } from "@/components/layout/PageFrame";
import { useMemo, lazy, Suspense } from "react";
import { useLocation } from "wouter";
import { useToolbarVisible } from "@/hooks/useToolbarVisible";
import { useAuth } from "@/hooks/use-auth";
import { usePermission } from "@/hooks/use-permission";
import { BUSINESS_TABS } from "./businessTabs";
import { AlertCircle } from "lucide-react";

export { BUSINESS_TABS };

const BusinessOverview = lazy(() => import("@/components/BusinessOverview"));
const BusinessProjects = lazy(() => import("./BusinessProjects"));
const BusinessTasks = lazy(() => import("./BusinessTasks"));
const BusinessCalendar = lazy(() => import("./BusinessCalendar"));
const BusinessLeave = lazy(() => import("./BusinessLeave"));
const BusinessFiles = lazy(() => import("./BusinessFiles"));
const Timesheets = lazy(() => import("./Timesheets"));
const Minutes = lazy(() => import("./Minutes"));
const TeamManagement = lazy(() => import("./TeamManagement"));
const Messages = lazy(() => import("./Messages"));
const Notes = lazy(() => import("./Notes"));
const BusinessSchedule = lazy(() => import("./BusinessSchedule"));
const ComingSoonPage = lazy(() => import("./ComingSoonPage"));
const BusinessMetrics = lazy(() => import("./BusinessMetrics"));
const BusinessOverheads = lazy(() => import("./BusinessOverheads"));
const BusinessCashflow = lazy(() => import("./BusinessCashflow"));
const BusinessAccounting = lazy(() => import("./BusinessAccounting"));
const BusinessAssets = lazy(() => import("./BusinessAssets"));
const KnowledgeBase = lazy(() => import("@/components/knowledge/KnowledgeBase"));

export default function Business() {
  const [location, navigate] = useLocation();
  const { user } = useAuth();
  const businessLabel = (user as any)?.companyNickname || "Business";
  const canViewOverheads = usePermission("business.overheads", "view");
  const canViewCashflow = usePermission("business.cashflow", "view");
  const canViewAssets = usePermission("business.assets", "view");
  const canViewKnowledge = usePermission("business.knowledge", "view");

  const visibleTabs = useMemo(
    () =>
      BUSINESS_TABS.filter(
        (t) =>
          (t.id !== "overheads" || canViewOverheads) &&
          ((t.id !== "cashflow" && t.id !== "accounting") || canViewCashflow) &&
          (t.id !== "assets" || canViewAssets) &&
          (t.id !== "knowledge" || canViewKnowledge),
      ),
    [canViewOverheads, canViewCashflow, canViewAssets, canViewKnowledge],
  );

  const { toolbarVisible } = useToolbarVisible();

  const activeTab = useMemo(() => {
    // Sort tabs by path length (longest first) to match most specific path
    const sortedTabs = [...BUSINESS_TABS].sort((a, b) => b.path.length - a.path.length);
    
    const currentTab = sortedTabs.find(tab => {
      if (location === tab.path) return true;
      if (location.startsWith(tab.path + "/")) return true;
      return false;
    });
    return currentTab?.id || "overview";
  }, [location]);

  const renderContent = () => {
    switch (activeTab) {
      case "overview":
        return <BusinessOverview />;
      case "projects":
        return <BusinessProjects />;
      case "tasks":
        return <BusinessTasks />;
      case "calendar":
        return <BusinessCalendar />;
      case "schedule":
        return <BusinessSchedule />;
      case "files":
        return <BusinessFiles />;
      case "overheads":
        return canViewOverheads ? (
          <BusinessOverheads />
        ) : (
          <div
            className="flex flex-col h-full items-center justify-center gap-2 text-center p-8"
            data-testid="page-overheads-no-access"
          >
            <AlertCircle className="h-10 w-10 text-muted-foreground" />
            <h3 className="text-sm font-semibold">No overheads access</h3>
            <p className="text-xs text-muted-foreground max-w-xs">
              You don't have permission to view business overheads. Contact your administrator to request access.
            </p>
          </div>
        );
      case "cashflow":
        return canViewCashflow ? (
          <BusinessCashflow />
        ) : (
          <div
            className="flex flex-col h-full items-center justify-center gap-2 text-center p-8"
            data-testid="page-cashflow-no-access"
          >
            <AlertCircle className="h-10 w-10 text-muted-foreground" />
            <h3 className="text-sm font-semibold">No cashflow access</h3>
            <p className="text-xs text-muted-foreground max-w-xs">
              The cashflow forecast is for owners and admins. Contact your administrator to request access.
            </p>
          </div>
        );
      case "accounting":
        return canViewCashflow ? (
          <BusinessAccounting />
        ) : (
          <div
            className="flex flex-col h-full items-center justify-center gap-2 text-center p-8"
            data-testid="page-accounting-no-access"
          >
            <AlertCircle className="h-10 w-10 text-muted-foreground" />
            <h3 className="text-sm font-semibold">No accounting access</h3>
            <p className="text-xs text-muted-foreground max-w-xs">
              Accounting settings are for owners and admins. Contact your administrator to request access.
            </p>
          </div>
        );
      case "assets":
        return canViewAssets ? (
          <BusinessAssets />
        ) : (
          <div
            className="flex flex-col h-full items-center justify-center gap-2 text-center p-8"
            data-testid="page-assets-no-access"
          >
            <AlertCircle className="h-10 w-10 text-muted-foreground" />
            <h3 className="text-sm font-semibold">No asset register access</h3>
            <p className="text-xs text-muted-foreground max-w-xs">
              You don't have permission to view the asset register. Contact your administrator to request access.
            </p>
          </div>
        );
      case "knowledge":
        return canViewKnowledge ? (
          <KnowledgeBase />
        ) : (
          <div
            className="flex flex-col h-full items-center justify-center gap-2 text-center p-8"
            data-testid="page-knowledge-no-access"
          >
            <AlertCircle className="h-10 w-10 text-muted-foreground" />
            <h3 className="text-sm font-semibold">No Knowledge Base access</h3>
            <p className="text-xs text-muted-foreground max-w-xs">
              You don't have permission to view the Knowledge Base. Contact your administrator to request access.
            </p>
          </div>
        );
      case "timesheets":
        return <Timesheets />;
      case "messages":
        return <Messages channelTypeFilter="channel" />;
      case "minutes":
        return <Minutes />;
      case "notes":
        return <Notes projectId={null} />;
      case "leave":
        return <BusinessLeave />;
      case "team":
        return <TeamManagement />;
      case "metrics":
        return <BusinessMetrics />;
      default:
        return <BusinessOverview />;
    }
  };

  // The Knowledge Base has its own breadcrumb (down to the page) and toolbar,
  // so it takes the whole sheet, with no Business tabs above it.
  const ownFrame = activeTab === "knowledge" && canViewKnowledge;
  usePageCrumbs(ownFrame ? null : [
    { label: businessLabel, href: "/business" },
    { label: BUSINESS_TABS.find((t) => t.id === activeTab)?.label ?? "Overview" },
  ]);

  return (
    <div className="flex flex-col h-full" data-testid="business-page">
      {/* One 34px row: the Business tabs, then the dashboard toolbar
          (portaled in by BusinessOverview). The company name is in the
          breadcrumb above the sheet. */}
      {ownFrame ? null : toolbarVisible ? (
      <div className="h-[34px] flex-shrink-0 flex items-stretch gap-3 px-2 border-b border-[hsl(var(--sheet-border))]">
        <div className="flex-1 min-w-0 flex items-stretch gap-0.5 overflow-x-auto" role="tablist">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(tab.path);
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
        <div id="business-toolbar-slot" className="flex items-center gap-1 flex-shrink-0" />
      </div>
      ) : activeTab === "overview" && (
        // Only the overview puts anything in this slot; elsewhere the row is a gap.
        <div className="h-[34px] flex-shrink-0 px-2 flex items-center justify-end gap-2 border-b border-[hsl(var(--sheet-border))]">
          <div id="business-toolbar-slot" className="flex items-center gap-1" />
        </div>
      )}

      {/* Content Area */}
      <div className={`flex-1 min-h-0 ${activeTab === 'schedule' || activeTab === 'knowledge' ? 'overflow-hidden' : 'overflow-auto'}`}>
        <Suspense fallback={<div className="flex items-center justify-center h-full text-muted-foreground text-sm">Loading...</div>}>
          {renderContent()}
        </Suspense>
      </div>
    </div>
  );
}
