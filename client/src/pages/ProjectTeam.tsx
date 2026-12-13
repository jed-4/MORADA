import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useRoute } from "wouter";
import { type ColumnDef } from "@tanstack/react-table";
import type { DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable,
  MoradaPageHeader,
  MoradaTableToolbar,
  ToolbarPrimaryButton,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { EmptyState } from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { UserPlus, Trash2, Users, Shield, ArrowDownAZ } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { getUserDisplayName, getUserInitials } from "@/lib/utils";
import AssignUserDialog from "@/components/AssignUserDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";

interface TeamUser {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  userCategory?: string | null;
  role?: { name?: string | null } | null;
}

export default function ProjectTeam() {
  const [, params] = useRoute("/projects/:projectId/team");
  const projectId = params?.projectId || "";
  const [isAssignDialogOpen, setIsAssignDialogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmAction, setConfirmAction] = useState<{ title: string; description?: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);
  const { toast } = useToast();
  const isMobile = useIsMobile();

  const { data: project } = useQuery<{ name?: string }>({
    queryKey: [`/api/projects/${projectId}`],
    queryFn: async () => {
      const response = await fetch(`/api/projects/${projectId}`, { credentials: "include" });
      if (!response.ok) throw new Error("Failed to fetch project");
      return response.json();
    },
    enabled: !!projectId,
  });

  const { data: teamMembers = [], isLoading } = useQuery<TeamUser[]>({
    queryKey: [`/api/projects/${projectId}/team`],
    queryFn: async () => {
      const response = await fetch(`/api/projects/${projectId}/team`, { credentials: "include" });
      if (!response.ok) throw new Error("Failed to fetch team members");
      return response.json();
    },
    enabled: !!projectId,
  });

  const teamUsers = teamMembers.filter((user) => user.userCategory === "team");
  const supplierUsers = teamMembers.filter((user) => user.userCategory === "supplier");

  const filterUsers = (users: TeamUser[]) => {
    if (!searchQuery) return users;
    return users.filter((user) => {
      const fullName = `${user.firstName ?? ""} ${user.lastName ?? ""}`.toLowerCase();
      return (
        fullName.includes(searchQuery.toLowerCase()) ||
        user.email?.toLowerCase().includes(searchQuery.toLowerCase())
      );
    });
  };

  const filteredTeamUsers = filterUsers(teamUsers);
  const filteredSupplierUsers = filterUsers(supplierUsers);

  const removeUserMutation = useMutation({
    mutationFn: async (userId: string) => {
      return apiRequest(`/api/projects/${projectId}/team/${userId}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/team`] });
      toast({
        title: "User removed",
        description: "User has been removed from the project.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to remove user from project.",
        variant: "destructive",
      });
    },
  });

  const handleRemoveUser = (userId: string) => {
    setConfirmAction({
      title: "Remove user from project?",
      description: "This user will no longer have access to this project.",
      confirmLabel: "Remove",
      destructive: true,
      run: () => removeUserMutation.mutate(userId),
    });
  };

  const columns = useMemo<ColumnDef<TeamUser, unknown>[]>(() => {
    const cols: (ColumnDef<TeamUser, unknown> & { meta?: DataTableColumnMeta })[] = [
      {
        id: "user",
        header: "User",
        accessorFn: (u) => `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim(),
        cell: ({ row }) => (
          <div className="flex items-center gap-2 min-w-0" data-testid={`cell-user-${row.original.id}`}>
            <Avatar className="h-6 w-6">
              <AvatarFallback className="text-[10px] bg-primary/10 text-primary">
                {getUserInitials(row.original)}
              </AvatarFallback>
            </Avatar>
            <span className="font-medium truncate">{getUserDisplayName(row.original)}</span>
          </div>
        ),
        size: 240,
        meta: { defaultWidth: 240, flex: true, headerLabel: "User" },
      },
      {
        id: "email",
        header: "Email",
        accessorFn: (u) => u.email ?? "",
        cell: ({ row }) => (
          <span className="truncate text-muted-foreground" data-testid={`cell-email-${row.original.id}`}>
            {row.original.email}
          </span>
        ),
        size: 260,
        meta: { defaultWidth: 260, headerLabel: "Email" },
      },
      {
        id: "role",
        header: "Role",
        accessorFn: (u) => u.role?.name ?? "",
        cell: ({ row }) => (
          <Badge
            className="text-data px-1.5 py-0 h-5 rounded-full border no-default-hover-elevate no-default-active-elevate"
            style={{
              backgroundColor: "hsl(var(--primary) / 0.08)",
              color: "hsl(var(--primary))",
              borderColor: "hsl(var(--primary) / 0.19)",
            }}
            data-testid={`cell-role-${row.original.id}`}
          >
            {row.original.role?.name || "No Role"}
          </Badge>
        ),
        size: 160,
        meta: { defaultWidth: 160, headerLabel: "Role" },
      },
      {
        id: "kind",
        header: "Kind",
        accessorFn: (u) => (u.userCategory === "supplier" ? "Supplier" : "Team"),
        cell: ({ row }) => <span>{row.original.userCategory === "supplier" ? "Supplier" : "Team"}</span>,
        meta: { defaultWidth: 110, headerLabel: "Kind", defaultHidden: true },
      },
    ];
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tableColumns = useMemo(
    () => fromColumnDefs(columns).map((c) => (c.id === "kind" ? { ...c, groupedBy: "kind" } : c)),
    [columns],
  );
  const groups = useMemo<MoradaGroupOption<TeamUser>[]>(() => [
    {
      id: "kind",
      label: "Team / Supplier",
      icon: Users,
      key: (u) => (u.userCategory === "supplier" ? "supplier" : "team"),
      groupLabel: (k) => (k === "supplier" ? "Suppliers" : "Team members"),
      allKeys: () => ["team", "supplier"],
      keepEmpty: true,
    },
    {
      id: "role",
      label: "Role",
      icon: Shield,
      key: (u) => u.role?.name || "__none__",
      groupLabel: (k) => (k === "__none__" ? "No role" : k),
    },
  ], []);
  const sorts = useMemo<MoradaSortOption<TeamUser>[]>(() => [
    { id: "name", label: "Name A–Z", icon: ArrowDownAZ, compare: (a, b) => getUserDisplayName(a).localeCompare(getUserDisplayName(b)), columnId: "user" },
  ], []);
  const state = useMoradaTableState({
    storageKey: "project-team",
    viewKey: "all",
    columns: tableColumns,
    // The page has always shown the team and the suppliers apart.
    defaultGroupBy: "kind",
    defaultSortBy: "name",
    legacyScope: "project-team-members",
    legacyConfigKey: "project-team-column-config-v1",
  });

  // Only people this page knows the kind of; anyone else was never shown.
  const rows = useMemo(
    () => [...filteredTeamUsers, ...filteredSupplierUsers],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [teamMembers, searchQuery],
  );

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="project-team-page">
      <MoradaPageHeader
        crumbs={project?.name ? [{ label: project.name, href: `/projects/${projectId}` }] : []}
        title="Team"
        count={teamUsers.length + supplierUsers.length}
        countTitle={`${teamUsers.length} team, ${supplierUsers.length} suppliers`}
        subtitle="Who can see and work on this project."
      />

      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={searchQuery}
        onSearch={setSearchQuery}
        searchPlaceholder="Search people"
        testIdPrefix="team"
        className={isMobile ? undefined : "px-8"}
        actions={
          <ToolbarPrimaryButton icon={UserPlus} onClick={() => setIsAssignDialogOpen(true)} data-testid="button-assign-user">
            Assign user
          </ToolbarPrimaryButton>
        }
      />

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"}>
        {isLoading ? (
          <div className="text-center py-8 text-muted-foreground text-sm">Loading team...</div>
        ) : (
          <MoradaDataTable
            rows={rows}
            rowKey={(u) => u.id}
            columns={tableColumns}
            state={state}
            groups={groups}
            sorts={sorts}
            testId="team-table"
            rowMenu={(u) => (
              <DropdownMenuItem onClick={() => handleRemoveUser(u.id)} className="text-destructive" data-testid={`button-remove-${u.id}`}>
                <Trash2 className="h-4 w-4 mr-2" />Remove from project
              </DropdownMenuItem>
            )}
            onAdd={() => setIsAssignDialogOpen(true)}
            addLabel="Assign user"
            mobileCard={{
              icon: (u) => (
                <Avatar className="h-5 w-5">
                  <AvatarFallback className="text-[9px] bg-primary/10 text-primary">{getUserInitials(u)}</AvatarFallback>
                </Avatar>
              ),
              title: (u) => getUserDisplayName(u),
              meta: (u) => <span className="truncate">{[u.role?.name, u.email].filter(Boolean).join(" · ")}</span>,
            }}
            emptyState={
              <EmptyState
                variant="inline"
                title={searchQuery ? `No one found matching "${searchQuery}"` : "No one is assigned to this project yet"}
                className="py-8"
              />
            }
          />
        )}
      </div>

      <AssignUserDialog
        open={isAssignDialogOpen}
        onOpenChange={setIsAssignDialogOpen}
        projectId={projectId}
      />

      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => {
          if (!o) setConfirmAction(null);
        }}
        title={confirmAction?.title ?? ""}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel ?? "Confirm"}
        destructive={confirmAction?.destructive}
        onConfirm={() => {
          confirmAction?.run();
          setConfirmAction(null);
        }}
      />
    </div>
  );
}
