import { format } from "date-fns";
import { ClientAccessList, type ClientAccessRow } from "@/components/team/ClientAccessList";
import { usePermission } from "@/hooks/use-permission";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { usePageTitle } from "@/hooks/usePageTitle";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { 
  UserPlus, 
  Mail, 
  Search, 
  Users,
  Clock,
  Send,
  XCircle,
  HardHat,
  ArchiveRestore,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { StatusBadge } from "@/components/StatusBadge";
import InviteUserDialog from "@/components/InviteUserDialog";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { type UserInvitation } from "@shared/schema";
import { BouncedAddressWarning } from "@/components/email-log/BouncedAddressWarning";

export default function TeamManagement() {
  const [, navigate] = useLocation();
  const pageTitle = usePageTitle({ pageName: "Team" });
  const [isInviteDialogOpen, setIsInviteDialogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmAction, setConfirmAction] = useState<{ title: string; description?: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);
  const { toast } = useToast();

  // Staff, the clients who can sign in to the portal, and archived staff.
  // Clients used to be mixed in with the team.
  const [tab, setTab] = useState<"team" | "clients" | "archived">("team");
  const showArchived = tab === "archived";
  const canSeeClientAccess = usePermission("sales.client_portal", "view");
  const { data: clientAccess = [] } = useQuery<ClientAccessRow[]>({
    queryKey: ["/api/team/client-access"],
    enabled: canSeeClientAccess,
  });

  const { data: activeUsers = [], isLoading: activeLoading } = useQuery<any[]>({
    queryKey: ["/api/users"],
  });

  // Fetched up front so the Archived tab can show its count.
  const { data: archivedUsers = [], isLoading: archivedLoading } = useQuery<any[]>({
    queryKey: ["/api/users?status=archived"],
  });

  const allUsers = showArchived ? archivedUsers : activeUsers;
  const usersLoading = showArchived ? archivedLoading : activeLoading;
  const archivedCount = archivedUsers.filter((u: any) => u.userCategory === "team").length;

  const unarchiveMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiRequest(`/api/users/${userId}/unarchive`, "POST");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/users?status=archived"] });
      queryClient.invalidateQueries({ queryKey: ["/api/users?status=all"] });
      queryClient.invalidateQueries({ queryKey: ["/api/users/assignable"] });
      toast({ title: "Team member restored", description: "They can sign in again and appear in the team list." });
    },
    onError: (error: any) => {
      toast({
        title: "Couldn't restore team member",
        description: error?.payload?.error === "user_limit_reached"
          ? "Your plan's user limit has been reached. Archive someone else or upgrade first."
          : undefined,
        variant: "destructive",
      });
    },
  });

  const { data: pendingInvitations = [], isLoading: invitationsLoading } = useQuery<UserInvitation[]>({
    queryKey: ["/api/invitations", "pending"],
    queryFn: async () => {
      const response = await fetch("/api/invitations?status=pending");
      if (!response.ok) throw new Error("Failed to fetch invitations");
      return response.json();
    },
  });

  const resendInvitationMutation = useMutation({
    mutationFn: async (invitationId: string) => {
      return await apiRequest(`/api/invitations/${invitationId}/resend`, "POST");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/invitations"] });
      toast({ title: "Invitation resent successfully" });
    },
    onError: () => {
      toast({ title: "Failed to resend invitation", variant: "destructive" });
    },
  });

  const cancelInvitationMutation = useMutation({
    mutationFn: async (invitationId: string) => {
      return await apiRequest(`/api/invitations/${invitationId}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/invitations"] });
      toast({ title: "Invitation cancelled" });
    },
    onError: () => {
      toast({ title: "Failed to cancel invitation", variant: "destructive" });
    },
  });

  const users = allUsers.filter((user: any) =>
    (user.firstName || user.lastName || user.email) &&
    // Clients have their own tab; revoked client logins are inactive too, so
    // the archived list is staff only.
    (showArchived ? user.userCategory === "team" : user.userCategory !== "client")
  );
  // Client invitations belong with the clients.
  const teamInvitations = pendingInvitations.filter((inv: any) => inv.userCategory !== "client");

  const filteredUsers = users.filter((user: any) => {
    if (!searchQuery) return true;
    const searchLower = searchQuery.toLowerCase();
    return (
      `${user.firstName} ${user.lastName}`.toLowerCase().includes(searchLower) ||
      user.email?.toLowerCase().includes(searchLower) ||
      user.role?.name?.toLowerCase().includes(searchLower)
    );
  });

  return (
    <div className="flex flex-col h-full" data-testid="team-management-page">
      {/* Row 1 - Title, Search */}
      <div className="h-9 bg-background flex items-center justify-between px-3 border-b border-border flex-shrink-0">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold" data-testid="text-page-title">{pageTitle}</h2>
          
          <div className="relative w-40">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
            <Input
              placeholder="Search members..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-7 pr-2 py-0 h-6 text-xs border"
              data-testid="input-search"
            />
          </div>

          <div className="flex items-center border rounded-md overflow-hidden h-6 text-xs">
            {([
              ["team", "Team"],
              ...(canSeeClientAccess ? [["clients", `Client access${clientAccess.length ? ` (${clientAccess.length})` : ""}`]] : []),
              ["archived", `Archived${archivedCount > 0 ? ` (${archivedCount})` : ""}`],
            ] as [typeof tab, string][]).map(([key, label], i) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`px-2 h-full ${i > 0 ? "border-l" : ""} ${tab === key ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover-elevate"}`}
                data-testid={key === "team" ? "button-show-active" : key === "archived" ? "button-show-archived" : "button-show-clients"}
              >
                {label}
                {key === "clients" && clientAccess.some((r) => r.flags.length > 0) && (
                  <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-[hsl(var(--amber))] align-middle" aria-label="Some access needs review" />
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setIsInviteDialogOpen(true)}
            className="h-6 px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5"
            data-testid="button-invite-user"
          >
            <UserPlus className="w-3 h-3" />
            <span>Invite Member</span>
          </button>
        </div>
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-auto p-3">
        {tab === "clients" ? (
          <ClientAccessList search={searchQuery} />
        ) : usersLoading || invitationsLoading ? (
          <div className="flex items-center justify-center h-full text-muted-foreground">
            Loading...
          </div>
        ) : filteredUsers.length === 0 && (showArchived || teamInvitations.length === 0) ? (
          <div className="flex flex-col items-center justify-center h-full">
            <Users className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">{showArchived ? "No archived team members" : "No team members found"}</h3>
            <p className="text-muted-foreground text-sm">
              {searchQuery
                ? "Try adjusting your search"
                : showArchived
                  ? "Archive someone from their profile and they'll appear here"
                  : "Get started by inviting your first team member"}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Pending Invitations Section */}
            {!showArchived && teamInvitations.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  Pending Invitations ({teamInvitations.length})
                </h3>
                {/* One check for all of them — resending to an address that
                    already bounced will bounce again. */}
                <BouncedAddressWarning emails={teamInvitations.map((i) => i.email)} />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {teamInvitations.map((invitation) => (
                    <PendingInvitationCard
                      key={invitation.id}
                      invitation={invitation}
                      onResend={() => resendInvitationMutation.mutate(invitation.id)}
                      onCancel={() => {
                        setConfirmAction({
                          title: "Cancel this invitation?",
                          description: "The invitation link will stop working and the person will no longer be able to join.",
                          confirmLabel: "Cancel Invitation",
                          destructive: true,
                          run: () => cancelInvitationMutation.mutate(invitation.id),
                        });
                      }}
                      isResending={resendInvitationMutation.isPending}
                      isCancelling={cancelInvitationMutation.isPending}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Team Members Section */}
            {filteredUsers.length > 0 && (
              <div className="space-y-2">
                {!showArchived && teamInvitations.length > 0 && (
                  <h3 className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" />
                    Active Members ({filteredUsers.length})
                  </h3>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {filteredUsers.map((user: any) => (
                    <TeamMemberCard
                      key={user.id}
                      user={user}
                      onView={(id) => navigate(`/business-team/${id}`)}
                      onRestore={showArchived ? (id) => unarchiveMutation.mutate(id) : undefined}
                      isRestoring={unarchiveMutation.isPending}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Invite User Dialog */}
      <InviteUserDialog
        open={isInviteDialogOpen}
        onOpenChange={setIsInviteDialogOpen}
      />

      {/* Confirmation dialog (replaces native confirm() calls) */}
      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => { if (!o) setConfirmAction(null); }}
        title={confirmAction?.title ?? ""}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel ?? "Confirm"}
        destructive={confirmAction?.destructive}
        onConfirm={() => { confirmAction?.run(); setConfirmAction(null); }}
      />

    </div>
  );
}

function TeamMemberCard({ 
  user,
  onView,
  onRestore,
  isRestoring,
}: {
  user: any;
  onView: (id: string) => void;
  onRestore?: (id: string) => void;
  isRestoring?: boolean;
}) {
  const getInitials = (firstName?: string | null, lastName?: string | null, email?: string | null) => {
    if (firstName && lastName) {
      return `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
    }
    if (firstName) return firstName.charAt(0).toUpperCase();
    if (lastName) return lastName.charAt(0).toUpperCase();
    if (email) return email.charAt(0).toUpperCase();
    return "?";
  };

  const getDisplayName = (user: any) => {
    if (user.firstName && user.lastName) {
      return `${user.firstName} ${user.lastName}`;
    }
    if (user.firstName) return user.firstName;
    if (user.lastName) return user.lastName;
    return user.email || "Unknown";
  };

  const userStatus = !user.isActive ? "Archived" : user.isInvitePending ? "Pending" : "Active";

  return (
    <Card
      className="min-h-20 border-2 transition-all duration-200 cursor-pointer hover-elevate"
      onClick={() => onView(user.id)}
      data-testid={`team-member-card-${user.id}`}
    >
      <CardContent className="p-3 h-full flex items-center gap-3">
        <Avatar className="h-12 w-12 shrink-0">
          <AvatarFallback className="bg-primary/10 text-primary font-semibold">
            {getInitials(user.firstName, user.lastName, user.email)}
          </AvatarFallback>
        </Avatar>

        <div className="flex-1 min-w-0 flex flex-col justify-between h-full py-0.5">
          <div className="flex items-start gap-1.5">
            <h3 className="text-sm leading-5 truncate flex-1 text-foreground font-medium" data-testid={`team-member-name-${user.id}`}>
              {getDisplayName(user)}
            </h3>
            
            <Badge 
              className="text-data px-1.5 py-0 h-4 rounded-full border no-default-hover-elevate no-default-active-elevate shrink-0"
              style={{
                backgroundColor: 'hsl(var(--primary) / 0.08)',
                color: 'hsl(var(--primary-text))',
                borderColor: 'hsl(var(--primary) / 0.19)'
              }}
            >
              {user.role?.name || "No Role"}
            </Badge>
            {user.isSubcontractor && (
              <Badge 
                className="text-data px-1.5 py-0 h-4 rounded-full border no-default-hover-elevate no-default-active-elevate shrink-0"
                style={{
                  backgroundColor: 'hsl(var(--amber-light))',
                  color: 'hsl(var(--amber))',
                  borderColor: 'hsl(var(--amber) / 0.19)'
                }}
              >
                <HardHat className="w-2.5 h-2.5 mr-0.5" />
                Sub
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-2 text-data text-muted-foreground">
            <Mail className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate flex-1">{user.email}</span>
            
            <StatusBadge
              status={userStatus}
              tone={!user.isActive ? "neutral" : undefined}
              className="shrink-0"
            />
          </div>
          {!user.isActive && user.archivedAt && (
            <div className="text-data text-muted-foreground truncate" data-testid={`text-archived-on-${user.id}`}>
              Archived {format(new Date(user.archivedAt), "d MMM yyyy")}
              {user.archivedByName ? ` by ${user.archivedByName}` : ""}
              {user.archivedReassignedToName ? ` · work handed to ${user.archivedReassignedToName}` : ""}
            </div>
          )}
        </div>

        {onRestore && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs shrink-0"
            disabled={isRestoring}
            onClick={(e) => { e.stopPropagation(); onRestore(user.id); }}
            data-testid={`button-restore-${user.id}`}
          >
            <ArchiveRestore className="w-3 h-3 mr-1" />
            Restore
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function PendingInvitationCard({ 
  invitation,
  onResend,
  onCancel,
  isResending,
  isCancelling
}: {
  invitation: UserInvitation;
  onResend: () => void;
  onCancel: () => void;
  isResending: boolean;
  isCancelling: boolean;
}) {
  const [isHovered, setIsHovered] = useState(false);
  
  const getInitials = (firstName: string | null, lastName: string | null, email: string) => {
    if (firstName && lastName) {
      return `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
    }
    return email.slice(0, 2).toUpperCase();
  };

  const getDisplayName = () => {
    if (invitation.firstName && invitation.lastName) {
      return `${invitation.firstName} ${invitation.lastName}`;
    }
    return invitation.email;
  };

  const isExpired = invitation.expiresAt && new Date(invitation.expiresAt) < new Date();

  return (
    <Card
      className="h-20 border-2 transition-all duration-200 hover-elevate"
      style={{
        borderColor: isExpired ? 'hsl(var(--coral) / 0.19)' : 'hsl(var(--amber) / 0.19)',
        backgroundColor: isExpired ? 'hsl(var(--coral) / 0.03)' : 'hsl(var(--amber) / 0.03)'
      }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      data-testid={`pending-invitation-card-${invitation.id}`}
    >
      <CardContent className="p-3 h-full flex items-center gap-3">
        <Avatar className="h-12 w-12 shrink-0">
          <AvatarFallback 
            className="font-semibold"
            style={{
              backgroundColor: isExpired ? 'hsl(var(--coral-light))' : 'hsl(var(--amber-light))',
              color: isExpired ? 'hsl(var(--coral))' : 'hsl(var(--amber))'
            }}
          >
            {getInitials(invitation.firstName, invitation.lastName, invitation.email)}
          </AvatarFallback>
        </Avatar>

        <div className="flex-1 min-w-0 flex flex-col justify-between h-full py-0.5">
          <div className="flex items-start gap-1.5">
            <h3 className="text-sm leading-5 truncate flex-1 text-foreground font-medium" data-testid={`invitation-name-${invitation.id}`}>
              {getDisplayName()}
            </h3>
            
            <StatusBadge status={isExpired ? "Expired" : "Pending"} className="shrink-0" />
          </div>

          <div className="flex items-center gap-2 text-data text-muted-foreground">
            <Mail className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate flex-1">{invitation.email}</span>
            
            {invitation.expiresAt && (
              <span className="shrink-0 text-muted-foreground">
                {isExpired ? "Expired" : `Expires ${new Date(invitation.expiresAt).toLocaleDateString()}`}
              </span>
            )}
          </div>
        </div>

        <div className={`flex items-center gap-1 shrink-0 ${isHovered ? 'visible' : 'invisible'}`}>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={(e) => { e.stopPropagation(); onResend(); }}
            disabled={isResending}
            title="Resend Invitation"
            data-testid={`button-resend-${invitation.id}`}
          >
            <Send className="h-3 w-3 text-amber" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={(e) => { e.stopPropagation(); onCancel(); }}
            disabled={isCancelling}
            title="Cancel Invitation"
            data-testid={`button-cancel-${invitation.id}`}
          >
            <XCircle className="h-3 w-3 text-destructive" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
