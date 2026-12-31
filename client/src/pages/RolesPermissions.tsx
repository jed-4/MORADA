import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { usePageTitle } from "@/hooks/usePageTitle";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { usePermission } from "@/hooks/use-permission";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { insertUserRoleSchema, type UserRole, type Permission, type RolePermission } from "@shared/schema";
import { Search, Plus, Star, Loader2, Shield, GripVertical, Edit, Trash2, ArrowLeft } from "lucide-react";
import { z } from "zod";
import { useLocation } from "wouter";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { cn } from "@/lib/utils";
import { CSS } from "@dnd-kit/utilities";
import { ClientPortalPermissions } from "@/components/roles/ClientPortalPermissions";
import { COST_CATEGORY_SCOPE, LABOUR_HOURS_PERMISSION_KEY } from "@shared/labourHoursScope";
import { KNOWLEDGE_KEY } from "@shared/knowledgeBase";
import { isPortalPermissionKey } from "@shared/clientPortalPermissions";

type PermissionAction = "view" | "add" | "edit" | "delete" | "approve" | "send" | "convert" | "summary_only" | "close" | "manage_templates" | "manage_visibility";

interface PermissionMatrix {
  [roleId: string]: {
    [permissionId: string]: PermissionAction[];
  };
}

interface ViewScopeData {
  [permissionId: string]: {
    /** "cost_categories" only on financial.budget_labour — viewableRoleIds
     *  then holds cost CATEGORY ids (shared/labourHoursScope.ts). */
    viewScope: "own" | "selected_roles" | "all" | "cost_categories";
    viewableRoleIds: string[];
  };
}

// Sortable Role Item Component
function SortableRoleItem({
  role,
  isSelected,
  onSelect,
}: {
  role: UserRole;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: role.id, disabled: role.isBuiltIn });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <button
        onClick={onSelect}
        className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-left transition-colors ${
          isSelected
            ? "bg-primary text-primary-foreground"
            : "hover-elevate active-elevate-2"
        }`}
        data-testid={`role-item-${role.name.toLowerCase().replace(/\s+/g, '-')}`}
      >
        {!role.isBuiltIn && (
          <div
            {...attributes}
            {...listeners}
            className="cursor-grab active:cursor-grabbing"
            data-testid={`drag-handle-${role.name.toLowerCase().replace(/\s+/g, '-')}`}
          >
            <GripVertical className="h-4 w-4 flex-shrink-0 opacity-50" />
          </div>
        )}
        {role.isBuiltIn && (
          <Star className="h-4 w-4 flex-shrink-0 opacity-50" />
        )}
        <span className="flex-1 text-sm">{role.name}</span>
        {role.isBuiltIn && (
          <Badge variant="secondary" className="text-xs">Built-in</Badge>
        )}
      </button>
    </div>
  );
}

const EMPTY_ROLES: UserRole[] = [];
const EMPTY_PERMISSIONS: Permission[] = [];
const EMPTY_ROLE_PERMISSIONS: RolePermission[] = [];

export default function RolesPermissions() {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  usePageTitle({ pageName: "Roles & Permissions" });
  const canResetDefaults = usePermission("admin.roles", "edit");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [isAddRoleOpen, setIsAddRoleOpen] = useState(false);
  const [isEditRoleOpen, setIsEditRoleOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [permissionMatrix, setPermissionMatrix] = useState<PermissionMatrix>({});
  const [viewScopeData, setViewScopeData] = useState<ViewScopeData>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [localRoles, setLocalRoles] = useState<UserRole[]>([]);
  const [activeTab, setActiveTab] = useState("projects");

  // Fetch roles
  const { data: roles = EMPTY_ROLES, isLoading: rolesLoading } = useQuery<UserRole[]>({
    queryKey: ["/api/user-roles"],
  });

  // Update localRoles whenever roles data changes
  useEffect(() => {
    if (roles.length > 0) {
      setLocalRoles(roles);
    }
  }, [roles]);

  // Set up sensors for drag and drop
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor)
  );

  // Fetch permissions
  const { data: permissions = EMPTY_PERMISSIONS, isLoading: permissionsLoading } = useQuery<Permission[]>({
    queryKey: ["/api/permissions"],
  });

  // Cost categories, for limiting Labour Hours Budget to some of them.
  const { data: costCategories = [] } = useQuery<Array<{ id: string; code: string; title: string; isActive?: boolean }>>({
    queryKey: ["/api/cost-categories"],
  });

  // Fetch role permissions for selected role
  const { data: rolePermissions = EMPTY_ROLE_PERMISSIONS, isLoading: rolePermissionsLoading } = useQuery<RolePermission[]>({
    queryKey: ["/api/user-roles", selectedRoleId, "permissions"],
    enabled: !!selectedRoleId,
  });

  useEffect(() => {
    if (selectedRoleId) {
      const matrix: PermissionMatrix = {};
      matrix[selectedRoleId] = {};
      const scopeData: ViewScopeData = {};
      rolePermissions.forEach((rp) => {
        matrix[selectedRoleId][rp.permissionId] = rp.allowedActions as PermissionAction[];
        scopeData[rp.permissionId] = {
          viewScope: ((rp as any).viewScope as ViewScopeData[string]["viewScope"]) || "own",
          viewableRoleIds: ((rp as any).viewableRoleIds as string[]) || [],
        };
      });
      setPermissionMatrix(matrix);
      setViewScopeData(scopeData);
      setHasUnsavedChanges(false);
    }
  }, [selectedRoleId, rolePermissions]);

  // Reorder roles mutation
  const reorderMutation = useMutation({
    mutationFn: async (updates: { id: string; displayOrder: number }[]) => {
      return await apiRequest("/api/user-roles/reorder", "PATCH", { updates });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user-roles"] });
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({
        title: "Roles reordered",
        description: "Role order has been updated successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to reorder roles.",
        variant: "destructive",
      });
      // Revert to original order on error
      setLocalRoles(roles);
    },
  });

  // Save role permissions
  const savePermissionsMutation = useMutation({
    mutationFn: async () => {
      if (!selectedRoleId) return;
      
      // A client role holds only portal.* keys and every other role none of
      // them — the server enforces the same rule on save.
      const isClientRole = selectedRole?.userCategory === "client";
      const keyById = new Map(permissions.map((p) => [p.id, p.key]));
      const permissionsToSave = Object.entries(permissionMatrix[selectedRoleId] || {})
        .filter(([_, actions]) => actions.length > 0)
        .filter(([permissionId]) => isPortalPermissionKey(keyById.get(permissionId)) === isClientRole)
        .map(([permissionId, allowedActions]) => ({
          permissionId,
          allowedActions,
          viewScope: viewScopeData[permissionId]?.viewScope || "own",
          viewableRoleIds: viewScopeData[permissionId]?.viewableRoleIds || [],
        }));

      return await apiRequest(
        `/api/user-roles/${selectedRoleId}/permissions`,
        "POST",
        { permissions: permissionsToSave }
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user-roles", selectedRoleId, "permissions"] });
      setHasUnsavedChanges(false);
      toast({
        title: "Changes saved",
        description: "Role permissions have been updated successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to save role permissions.",
        variant: "destructive",
      });
    },
  });

  // Reset default permissions mutation
  const resetDefaultsMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest("/api/permissions/reset-defaults", "POST", {});
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user-roles"] });
      if (selectedRoleId) {
        queryClient.invalidateQueries({ queryKey: ["/api/user-roles", selectedRoleId, "permissions"] });
      }
      toast({
        title: "Permissions reset",
        description: "All built-in roles have been reset to their default permissions.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to reset default permissions.",
        variant: "destructive",
      });
    },
  });

  // Delete role mutation
  const deleteRoleMutation = useMutation({
    mutationFn: async () => {
      if (!selectedRoleId) return;
      return await apiRequest(`/api/user-roles/${selectedRoleId}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user-roles"] });
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setIsDeleteDialogOpen(false);
      
      // Select first remaining role
      const remainingRoles = localRoles.filter(r => r.id !== selectedRoleId);
      if (remainingRoles.length > 0) {
        setSelectedRoleId(remainingRoles[0].id);
      } else {
        setSelectedRoleId(null);
      }
      
      toast({
        title: "Role deleted",
        description: "Role has been deleted successfully.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to delete role.",
        variant: "destructive",
      });
    },
  });

  // Toggle permission action
  const togglePermission = (permissionId: string, action: PermissionAction) => {
    if (!selectedRoleId) return;

    setPermissionMatrix((prev) => {
      const newMatrix = { ...prev };
      if (!newMatrix[selectedRoleId]) {
        newMatrix[selectedRoleId] = {};
      }
      if (!newMatrix[selectedRoleId][permissionId]) {
        newMatrix[selectedRoleId][permissionId] = [];
      }

      const actions = newMatrix[selectedRoleId][permissionId];
      if (actions.includes(action)) {
        newMatrix[selectedRoleId][permissionId] = actions.filter((a) => a !== action);
      } else {
        newMatrix[selectedRoleId][permissionId] = [...actions, action];
      }

      return newMatrix;
    });
    setHasUnsavedChanges(true);
  };

  // Replace every action on one permission (client portal panel)
  const setPermissionActions = (permissionId: string, actions: string[]) => {
    if (!selectedRoleId) return;
    setPermissionMatrix((prev) => ({
      ...prev,
      [selectedRoleId]: {
        ...(prev[selectedRoleId] || {}),
        [permissionId]: actions as PermissionAction[],
      },
    }));
    setHasUnsavedChanges(true);
  };

  // Check if permission action is enabled
  const isPermissionEnabled = (permissionId: string, action: PermissionAction): boolean => {
    if (!selectedRoleId) return false;
    return permissionMatrix[selectedRoleId]?.[permissionId]?.includes(action) || false;
  };

  // Handle drag end
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (!over || active.id === over.id) {
      return;
    }

    const oldIndex = localRoles.findIndex((role) => role.id === active.id);
    const newIndex = localRoles.findIndex((role) => role.id === over.id);

    if (oldIndex === -1 || newIndex === -1) {
      return;
    }
    // Roles are listed by category; dropping a team role among client roles
    // would reorder without moving it, which reads as a bug.
    if (localRoles[oldIndex].userCategory !== localRoles[newIndex].userCategory) {
      return;
    }

    // Create new order
    const newRoles = [...localRoles];
    const [movedRole] = newRoles.splice(oldIndex, 1);
    newRoles.splice(newIndex, 0, movedRole);

    // Optimistically update localRoles
    setLocalRoles(newRoles);

    // Create updates array with new display orders
    const updates = newRoles.map((role, index) => ({
      id: role.id,
      displayOrder: index,
    }));

    // Call mutation
    reorderMutation.mutate(updates);
  };

  // Filter and select role - use localRoles instead of roles
  const filteredRoles = localRoles.filter((role) =>
    role.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const selectedRole = localRoles.find((r) => r.id === selectedRoleId);
  const isClientRoleSelected = selectedRole?.userCategory === "client";

  const ROLE_GROUPS = [
    { category: "team", label: "Team roles" },
    { category: "supplier", label: "Supplier roles" },
    { category: "client", label: "Client roles" },
  ] as const;
  const clientPortalPermissions = permissions.filter((p) => isPortalPermissionKey(p.key));

  // Group permissions by category
  const groupedPermissions = permissions.reduce((acc, permission) => {
    if (!acc[permission.category]) {
      acc[permission.category] = [];
    }
    acc[permission.category].push(permission);
    return acc;
  }, {} as Record<string, Permission[]>);

  // 8 tab definitions — each maps to exactly one permission category
  const TABS_CONFIG = [
    { id: "admin",      label: "Admin",              category: "admin" },
    { id: "projects",   label: "Projects",           category: "projects" },
    { id: "tasks",      label: "Tasks",              category: "tasks" },
    { id: "financial",  label: "Financial",          category: "financial" },
    { id: "sales",      label: "Sales & CRM",        category: "sales" },
    { id: "operations", label: "Team & Operations",  category: "operations" },
    { id: "dashboard",  label: "Dashboard & KPIs",   category: "dashboard" },
    { id: "business",   label: "Business",           category: "business" },
  ];

  // Keys that support viewScope (own / selected_roles / all) dropdown
  const VIEW_SCOPE_KEYS = new Set([
    "tasks.manage",
    "timesheets.manage",
    "business.timesheets",
    "calendar.manage",
    "business.calendar",
    "projects.site_diary",
  ]);

  // Auto-select first role if none selected
  useEffect(() => {
    if (!selectedRoleId && localRoles.length > 0) {
      setSelectedRoleId(localRoles[0].id);
    }
  }, [selectedRoleId, localRoles]);

  if (rolesLoading || permissionsLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex h-full bg-background" data-testid="roles-permissions-page">
      {/* Left Sidebar - Roles List */}
      <div className="w-64 border-r bg-card flex flex-col">
        <div className="p-4 border-b">
          <div className="mb-4">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate("/settings")}
              className="mb-2 w-full justify-start"
              data-testid="button-back-to-settings"
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Settings
            </Button>
          </div>
          <PageHeader title="Roles & Permissions" className="mb-4" />
          
          {/* Add new role button */}
          <Button
            onClick={() => setIsAddRoleOpen(true)}
            className="w-full mb-3"
            data-testid="button-add-role"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add new role
          </Button>

          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search for a role"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9"
              data-testid="input-search-role"
            />
          </div>
        </div>

        {/* Roles list */}
        <div className="flex-1 overflow-y-auto">
          <div className="p-2">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              {ROLE_GROUPS.map((group) => {
                const groupRoles = filteredRoles.filter(
                  (role) => (role.userCategory || "team") === group.category,
                );
                if (groupRoles.length === 0) return null;
                return (
                  <div key={group.category} className="mb-2" data-testid={`role-group-${group.category}`}>
                    <p className="text-xs text-muted-foreground px-3 py-2">{group.label}</p>
                    <SortableContext
                      items={groupRoles.map((role) => role.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      {groupRoles.map((role) => (
                        <SortableRoleItem
                          key={role.id}
                          role={role}
                          isSelected={selectedRoleId === role.id}
                          onSelect={() => setSelectedRoleId(role.id)}
                        />
                      ))}
                    </SortableContext>
                  </div>
                );
              })}
            </DndContext>
          </div>
        </div>
      </div>

      {/* Main Content - Permissions Matrix */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {selectedRole ? (
          <>
            {/* Header */}
            <div className="p-6 border-b">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Shield className="h-6 w-6" />
                  <div>
                    <h2 className="text-xl font-semibold">{selectedRole.name}</h2>
                    {selectedRole.description && (
                      <p className="text-sm text-muted-foreground">{selectedRole.description}</p>
                    )}
                  </div>
                </div>
                <div className="flex gap-2 flex-wrap">
                  {selectedRole.isBuiltIn && canResetDefaults && (
                    <Button
                      variant="outline"
                      onClick={() => setIsResetConfirmOpen(true)}
                      disabled={resetDefaultsMutation.isPending}
                      data-testid="button-reset-defaults"
                    >
                      {resetDefaultsMutation.isPending ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : null}
                      Reset to Defaults
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => setIsEditRoleOpen(true)}
                    data-testid="button-edit-role"
                  >
                    <Edit className="h-4 w-4 mr-2" />
                    Edit
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => setIsDeleteDialogOpen(true)}
                    disabled={selectedRole.isBuiltIn}
                    data-testid="button-delete-role"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Delete
                  </Button>
                  <Button
                    onClick={() => savePermissionsMutation.mutate()}
                    disabled={!hasUnsavedChanges || savePermissionsMutation.isPending}
                    data-testid="button-save-changes"
                  >
                    {savePermissionsMutation.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      "Save Changes"
                    )}
                  </Button>
                </div>
              </div>
            </div>

            {isClientRoleSelected && rolePermissionsLoading ? (
              // Switches rendered before the grants arrive all read "off", which
              // looks like the role has no access at all.
              <div className="flex-1 flex items-center justify-center" data-testid="role-permissions-loading">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : isClientRoleSelected ? (
              <div className="flex-1 overflow-y-auto p-6">
                <ClientPortalPermissions
                  permissions={clientPortalPermissions}
                  getActions={(permissionId) => permissionMatrix[selectedRoleId!]?.[permissionId] ?? []}
                  setActions={setPermissionActions}
                />
              </div>
            ) : (
            /* Permissions Matrix — tab per category */
            <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col overflow-hidden">
              <div className="px-6 pt-4 border-b">
                <TabsList className="h-auto flex-wrap gap-1 bg-transparent p-0 justify-start">
                  {TABS_CONFIG.map(tab => {
                    const hasPerms = (groupedPermissions[tab.category]?.length ?? 0) > 0;
                    if (!hasPerms) return null;
                    return (
                      <TabsTrigger
                        key={tab.id}
                        value={tab.id}
                        className="text-xs h-8"
                      >
                        {tab.label}
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
              </div>

              <div className="flex-1 overflow-y-auto">
                {TABS_CONFIG.map(tab => {
                  const categoryPermissions = groupedPermissions[tab.category];
                  if (!categoryPermissions) return null;
                  return (
                    <TabsContent key={tab.id} value={tab.id} className="m-0 p-6">
                      <Card>
                        <CardContent className="p-6">
                          {(() => {
                            const allActions = categoryPermissions.flatMap(p => p.actions as string[]);
                            const ALL_COLS: { key: PermissionAction; label: string }[] = [
                              { key: "view", label: "View" },
                              { key: "add", label: tab.id === "business" ? "Create" : "Add" },
                              { key: "edit", label: "Edit" },
                              { key: "close", label: "Close" },
                              { key: "delete", label: "Delete" },
                              { key: "approve", label: "Approve" },
                              { key: "send", label: "Send" },
                              { key: "convert", label: "Convert" },
                              { key: "summary_only", label: "Summary Only" },
                              { key: "manage_templates", label: "Manage templates" },
                              { key: "manage_visibility", label: "Manage visibility" },
                            ];
                            const actionColumns = ALL_COLS.filter(c => allActions.includes(c.key));
                            const gridStyle: React.CSSProperties = {
                              display: 'grid',
                              gridTemplateColumns: `1fr ${actionColumns.map((c) => (c.key.startsWith('manage_') ? '110px' : '72px')).join(' ')}`,
                              gap: '12px',
                            };
                            return (
                              <div className="space-y-3 overflow-x-auto px-3">
                                <div style={gridStyle} className="pb-2 border-b">
                                  <div></div>
                                  {actionColumns.map(col => (
                                    <div key={col.key} className="text-xs font-medium text-center">{col.label}</div>
                                  ))}
                                </div>
                                {categoryPermissions.map((permission, idx) => {
                                  const hasViewScope = VIEW_SCOPE_KEYS.has(permission.key);
                                  const viewEnabled = isPermissionEnabled(permission.id, "view");
                                  const currentScope = viewScopeData[permission.id]?.viewScope || "own";
                                  const currentViewableRoleIds = viewScopeData[permission.id]?.viewableRoleIds || [];
                                  const isLastRow = idx === categoryPermissions.length - 1;
                                  return (
                                    <div
                                      key={permission.id}
                                      className={cn(
                                        "py-2",
                                        !isLastRow && "border-b border-border/50",
                                        permission.key === KNOWLEDGE_KEY && "-mx-3 rounded-md bg-[var(--kb-soft)] px-3",
                                      )}
                                    >
                                      <div style={{ ...gridStyle, alignItems: 'center' }}>
                                        {permission.key === KNOWLEDGE_KEY ? (
                                          <div>
                                            <div className="text-sm font-semibold text-[var(--kb-soft-text)]">{permission.name}</div>
                                            <div className="text-xs text-muted-foreground">{permission.description}</div>
                                          </div>
                                        ) : <div className="text-sm">{permission.name}</div>}
                                        {actionColumns.map(({ key: action }) => {
                                          const isAvailable = (permission.actions as string[]).includes(action);
                                          return (
                                            <div key={action} className="flex justify-center">
                                              {isAvailable ? (
                                                <Checkbox
                                                  checked={isPermissionEnabled(permission.id, action)}
                                                  onCheckedChange={() => togglePermission(permission.id, action)}
                                                  data-testid={`checkbox-${permission.key}-${action}`}
                                                />
                                              ) : (
                                                <div className="h-4 w-4" />
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                      {permission.key === LABOUR_HOURS_PERMISSION_KEY && viewEnabled && (() => {
                                        const limited = currentScope === COST_CATEGORY_SCOPE;
                                        const setScope = (viewScope: ViewScopeData[string]["viewScope"], ids: string[]) => {
                                          setViewScopeData(prev => ({ ...prev, [permission.id]: { viewScope, viewableRoleIds: ids } }));
                                          setHasUnsavedChanges(true);
                                        };
                                        return (
                                          <div className="ml-4 mt-2 mb-1 flex items-center gap-3 flex-wrap" data-testid="labour-hours-category-scope">
                                            <span className="text-xs text-muted-foreground">Cost codes:</span>
                                            <Select
                                              value={limited ? COST_CATEGORY_SCOPE : "all"}
                                              onValueChange={(value) =>
                                                setScope(value === COST_CATEGORY_SCOPE ? COST_CATEGORY_SCOPE : "all", value === COST_CATEGORY_SCOPE ? currentViewableRoleIds : [])
                                              }
                                            >
                                              <SelectTrigger className="w-[190px] h-8 text-xs" data-testid="select-labour-hours-scope">
                                                <SelectValue />
                                              </SelectTrigger>
                                              <SelectContent>
                                                <SelectItem value="all">All cost codes</SelectItem>
                                                <SelectItem value={COST_CATEGORY_SCOPE}>Selected cost categories</SelectItem>
                                              </SelectContent>
                                            </Select>
                                            {limited && (
                                              <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap">
                                                {costCategories.length === 0 && (
                                                  <span className="text-xs text-muted-foreground">
                                                    No cost categories yet — set them up in Settings → Cost Codes.
                                                  </span>
                                                )}
                                                {costCategories.map(cat => (
                                                  <label key={cat.id} className="flex items-center gap-1.5 text-xs cursor-pointer">
                                                    <Checkbox
                                                      checked={currentViewableRoleIds.includes(cat.id)}
                                                      onCheckedChange={(checked) =>
                                                        setScope(
                                                          COST_CATEGORY_SCOPE,
                                                          checked
                                                            ? [...currentViewableRoleIds, cat.id]
                                                            : currentViewableRoleIds.filter(id => id !== cat.id),
                                                        )
                                                      }
                                                      data-testid={`checkbox-labour-category-${cat.id}`}
                                                    />
                                                    <span>{cat.title}</span>
                                                  </label>
                                                ))}
                                              </div>
                                            )}
                                            {limited && (
                                              <p className="basis-full text-xs text-muted-foreground">
                                                Hours only — this role sees no labour rates or costs, and can't manage allowances.
                                              </p>
                                            )}
                                          </div>
                                        );
                                      })()}
                                      {hasViewScope && viewEnabled && (
                                        <div className="ml-4 mt-2 mb-1 flex items-center gap-3 flex-wrap">
                                          <span className="text-xs text-muted-foreground">View scope:</span>
                                          <Select
                                            value={currentScope}
                                            onValueChange={(value: "own" | "selected_roles" | "all") => {
                                              setViewScopeData(prev => ({
                                                ...prev,
                                                [permission.id]: {
                                                  ...prev[permission.id],
                                                  viewScope: value,
                                                  viewableRoleIds: value === "selected_roles" ? (prev[permission.id]?.viewableRoleIds || []) : [],
                                                },
                                              }));
                                              setHasUnsavedChanges(true);
                                            }}
                                          >
                                            <SelectTrigger className="w-[160px] h-8 text-xs">
                                              <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectItem value="own">Own Only</SelectItem>
                                              <SelectItem value="selected_roles">Selected Roles</SelectItem>
                                              <SelectItem value="all">All</SelectItem>
                                            </SelectContent>
                                          </Select>
                                          {currentScope === "selected_roles" && (
                                            <div className="flex items-center gap-2 flex-wrap">
                                              {localRoles.map(role => {
                                                if (role.id === selectedRoleId) return null;
                                                const isChecked = currentViewableRoleIds.includes(role.id);
                                                return (
                                                  <label key={role.id} className="flex items-center gap-1.5 text-xs cursor-pointer">
                                                    <Checkbox
                                                      checked={isChecked}
                                                      onCheckedChange={(checked) => {
                                                        setViewScopeData(prev => {
                                                          const existing = prev[permission.id]?.viewableRoleIds || [];
                                                          const updated = checked
                                                            ? [...existing, role.id]
                                                            : existing.filter(id => id !== role.id);
                                                          return {
                                                            ...prev,
                                                            [permission.id]: {
                                                              ...prev[permission.id],
                                                              viewScope: "selected_roles",
                                                              viewableRoleIds: updated,
                                                            },
                                                          };
                                                        });
                                                        setHasUnsavedChanges(true);
                                                      }}
                                                    />
                                                    <span>{role.name}</span>
                                                  </label>
                                                );
                                              })}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                                {tab.id === "business" && (
                                  <p className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
                                    Knowledge Base: these ticks decide what a role can do. Who can see each section or page is set on the page itself. Both have to allow it.
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                        </CardContent>
                      </Card>
                    </TabsContent>
                  );
                })}
              </div>
            </Tabs>
            )}
          </>
        ) : (
          <div className="flex items-center justify-center h-full">
            <p className="text-muted-foreground">Select a role to manage permissions</p>
          </div>
        )}
      </div>

      {/* Add Role Dialog */}
      <AddRoleDialog open={isAddRoleOpen} onOpenChange={setIsAddRoleOpen} />

      {/* Edit Role Dialog */}
      {selectedRole && (
        <EditRoleDialog
          role={selectedRole}
          open={isEditRoleOpen}
          onOpenChange={setIsEditRoleOpen}
        />
      )}

      {/* Delete Role Confirmation Dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Role?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete the role '{selectedRole?.name}'? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => deleteRoleMutation.mutate()}
              disabled={deleteRoleMutation.isPending}
              data-testid="button-confirm-delete-role"
            >
              {deleteRoleMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Deleting...</>) : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reset to Defaults Confirmation Dialog */}
      <AlertDialog open={isResetConfirmOpen} onOpenChange={setIsResetConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset all built-in roles to defaults?</AlertDialogTitle>
            <AlertDialogDescription>
              This will reset the permissions for all built-in roles across your company to their factory defaults. Any custom permission changes you've made to built-in roles will be lost. Custom roles are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setIsResetConfirmOpen(false);
                resetDefaultsMutation.mutate();
              }}
              data-testid="button-confirm-reset-defaults"
            >
              Reset to Defaults
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// Add Role Dialog Component
function AddRoleDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { toast } = useToast();

  const form = useForm({
    resolver: zodResolver(insertUserRoleSchema.omit({ isBuiltIn: true, isActive: true, companyId: true, displayOrder: true })),
    defaultValues: {
      name: "",
      description: "",
      userCategory: "team" as const,
    },
  });

  useEffect(() => {
    if (open) {
      form.reset({
        name: "",
        description: "",
        userCategory: "team" as const,
      });
    }
  }, [open, form]);

  const createRoleMutation = useMutation({
    mutationFn: async (data: z.infer<typeof insertUserRoleSchema>) => {
      return await apiRequest("/api/user-roles", "POST", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user-roles"] });
      toast({
        title: "Role created",
        description: "New role has been created successfully.",
      });
      onOpenChange(false);
      form.reset();
    },
    onError: (error: any) => {
      const errorMessage = error?.message || "Failed to create role.";
      const isDuplicateName = errorMessage.includes("duplicate key") || errorMessage.includes("already exists");
      toast({
        title: "Error",
        description: isDuplicateName 
          ? "A role with this name already exists. Please choose a different name."
          : errorMessage,
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add New Role</DialogTitle>
          <DialogDescription>
            Create a new role with custom permissions.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit((data) => createRoleMutation.mutate(data))} className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Role Name</FormLabel>
                  <FormControl>
                    <Input placeholder="e.g., Project Manager" {...field} data-testid="input-role-name" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Description (Optional)</FormLabel>
                  <FormControl>
                    <Input placeholder="Brief description of this role" {...field} data-testid="input-role-description" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="userCategory"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>User Category</FormLabel>
                  <Select onValueChange={field.onChange} defaultValue={field.value}>
                    <FormControl>
                      <SelectTrigger data-testid="select-user-category">
                        <SelectValue placeholder="Select category" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="team">Team</SelectItem>
                      <SelectItem value="supplier">Supplier</SelectItem>
                      <SelectItem value="client">Client</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createRoleMutation.isPending} data-testid="button-create-role">
                {createRoleMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating...</>) : "Create Role"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// Edit Role Dialog Component
function EditRoleDialog({
  role,
  open,
  onOpenChange,
}: {
  role: UserRole;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();

  const form = useForm({
    resolver: zodResolver(insertUserRoleSchema.partial().omit({ isBuiltIn: true, isActive: true, companyId: true, displayOrder: true })),
    values: {
      name: role.name,
      description: role.description || "",
      userCategory: role.userCategory,
      isMobileOnly: (role as any).isMobileOnly ?? false,
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: async (data: Partial<z.infer<typeof insertUserRoleSchema>>) => {
      return await apiRequest(`/api/user-roles/${role.id}`, "PATCH", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user-roles"] });
      toast({
        title: "Role updated",
        description: "Role has been updated successfully.",
      });
      onOpenChange(false);
    },
    onError: (error: any) => {
      const errorMessage = error?.message || "Failed to update role.";
      const isDuplicateName = errorMessage.includes("duplicate key") || errorMessage.includes("already exists");
      toast({
        title: "Error",
        description: isDuplicateName 
          ? "A role with this name already exists. Please choose a different name."
          : errorMessage,
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Role</DialogTitle>
          <DialogDescription>
            Update role details. {role.isBuiltIn && "Built-in roles cannot be deleted."}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit((data) => updateRoleMutation.mutate(data))} className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Role Name</FormLabel>
                  <FormControl>
                    <Input {...field} disabled={role.isBuiltIn} data-testid="input-edit-role-name" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Description (Optional)</FormLabel>
                  <FormControl>
                    <Input {...field} data-testid="input-edit-role-description" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="isMobileOnly"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between gap-4 rounded-md border p-3">
                  <div className="space-y-0.5">
                    <FormLabel>Mobile-only role</FormLabel>
                    <p className="text-sm text-muted-foreground">
                      Users with this role only use the mobile app and don't count as a
                      full user seat on your plan.
                    </p>
                  </div>
                  <FormControl>
                    <Switch
                      checked={!!field.value}
                      onCheckedChange={field.onChange}
                      disabled={role.isBuiltIn}
                      data-testid="switch-role-mobile-only"
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateRoleMutation.isPending} data-testid="button-update-role">
                {updateRoleMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Updating...</>) : "Update Role"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
