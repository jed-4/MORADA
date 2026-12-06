import { useState } from "react";
import { useLocation } from "wouter";
import {
  FolderPlus,
  GitBranch,
  HelpCircle,
  BookOpen,
  UserPlus,
  FileText,
  type LucideIcon,
} from "lucide-react";
import type { WidgetProps } from "@/types/widgets";
import { usePermission, type PermissionAction } from "@/hooks/use-permission";
import CreateProjectDialog from "@/components/CreateProjectDialog";
import AddContactDialog from "@/components/AddContactDialog";
import { WidgetEmpty } from "@/components/ui/widget-states";

type QuickAction = {
  label: string;
  icon: LucideIcon;
  /** Role permission the button needs; none = every team member. */
  permission?: { key: string; action: PermissionAction };
} & ({ path: string } | { dialog: "project" | "contact" });

// Each "New …" opens the create form itself. They used to open the list page,
// leaving you to find the New button again.
const ACTIONS: QuickAction[] = [
  { label: "New Project", icon: FolderPlus, dialog: "project" },
  { label: "New Variation", icon: GitBranch, path: "/variations/new", permission: { key: "projects.variations", action: "add" } },
  { label: "New RFI", icon: HelpCircle, path: "/rfis/new", permission: { key: "projects.rfi", action: "add" } },
  { label: "Library", icon: BookOpen, path: "/systems?tab=library", permission: { key: "operations.library", action: "view" } },
  { label: "Add Contact", icon: UserPlus, dialog: "contact", permission: { key: "business.contacts", action: "add" } },
  { label: "New Quote", icon: FileText, path: "/proposals/new", permission: { key: "financial.proposal", action: "add" } },
];

export default function BusinessQuickActionsWidget({}: WidgetProps) {
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<null | "project" | "contact">(null);
  const can: Record<string, boolean> = {
    "projects.variations:add": usePermission("projects.variations", "add"),
    "projects.rfi:add": usePermission("projects.rfi", "add"),
    "operations.library:view": usePermission("operations.library", "view"),
    "business.contacts:add": usePermission("business.contacts", "add"),
    "financial.proposal:add": usePermission("financial.proposal", "add"),
  };
  const visible = ACTIONS.filter(
    (a) => !a.permission || can[`${a.permission.key}:${a.permission.action}`],
  );

  if (visible.length === 0) return <WidgetEmpty message="No shortcuts available for your role" />;

  return (
    <>
      <div className="grid grid-cols-3 gap-3 p-5" data-testid="business-quick-actions-widget">
        {visible.map((action) => {
          const Icon = action.icon;
          const testKey = action.label.toLowerCase().replace(/\s+/g, "-");
          return (
            <button
              key={action.label}
              type="button"
              onClick={() => ("dialog" in action ? setOpen(action.dialog) : navigate(action.path))}
              className="bg-bp-subtle hover:bg-bp-purple/10 border border-bp-border rounded-md p-4 flex flex-col items-center gap-2 text-center cursor-pointer transition-colors"
              data-testid={`button-quick-action-${testKey}`}
            >
              <Icon className="w-5 h-5 text-bp-purple" />
              <span className="text-[12px] font-medium text-bp-card-foreground leading-tight">{action.label}</span>
            </button>
          );
        })}
      </div>
      <CreateProjectDialog open={open === "project"} onOpenChange={(o) => setOpen(o ? "project" : null)} />
      <AddContactDialog open={open === "contact"} onOpenChange={(o) => setOpen(o ? "contact" : null)} />
    </>
  );
}
