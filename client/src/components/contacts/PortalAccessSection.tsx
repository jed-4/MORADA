import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Eye, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { announceViewAsClientChange } from "@/components/ImpersonationBanner";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/StatusBadge";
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
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { Contact } from "@shared/schema";
import { usePermission } from "@/hooks/use-permission";
import { CLIENT_PORTAL_ACCESS_KEY } from "@shared/clientPortalPermissions";
import { GivePortalAccessDialog } from "./GivePortalAccessDialog";
import { BouncedAddressWarning } from "@/components/email-log/BouncedAddressWarning";

type PortalAccessInfo = {
  status: "none" | "invited" | "active" | "revoked";
  email?: string | null;
  invitedAt?: string;
  expiresAt?: string;
  expired?: boolean;
  lastLoginAt?: string | null;
  projects: { id: string; name: string }[];
};

export function PortalAccessSection({ contact }: { contact: Contact }) {
  const { toast } = useToast();
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [revokeConfirmOpen, setRevokeConfirmOpen] = useState(false);

  const portalAccessKey = ["/api/contacts", contact.id, "portal-access"];

  // Roles & Permissions → Sales & CRM → "Client portal access". Without these
  // the section used to offer "Give portal access" anyway and fail on click.
  const canView = usePermission(CLIENT_PORTAL_ACCESS_KEY, "view");
  const canInvite = usePermission(CLIENT_PORTAL_ACCESS_KEY, "add");
  const canManage = usePermission(CLIENT_PORTAL_ACCESS_KEY, "edit");

  const { data: access, isLoading } = useQuery<PortalAccessInfo>({
    queryKey: portalAccessKey,
    enabled: !!contact.id && canView,
  });

  const actionMutation = useMutation({
    mutationFn: ({ action }: { action: "resend" | "revoke" | "restore"; successMessage: string }) =>
      apiRequest(`/api/contacts/${contact.id}/portal-access/${action}`, "POST"),
    onSuccess: (_data, { successMessage }) => {
      queryClient.invalidateQueries({ queryKey: portalAccessKey });
      toast({ title: successMessage });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: "Something went wrong",
        description: error?.message || "Please try again.",
      });
    },
  });

  // "View as client": admins only (the server enforces the same rule — a
  // built-in admin-like role on a team login).
  const { user } = useAuth();
  const canViewAsClient = !!(user as any)?.isAdminLike && (user as any)?.userCategory === "team";
  const viewAsMutation = useMutation({
    mutationFn: () => apiRequest("/api/impersonation/start", "POST", { contactId: contact.id }),
    onSuccess: () => {
      // Every tab shares this sign-in, so the others switch too: tell them.
      announceViewAsClientChange();
      // Full reload: the session is now the client's, and every cached query
      // was fetched as staff.
      window.location.assign("/");
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: "Couldn't view as this client",
        description: error?.message || "Please try again.",
      });
    },
  });

  const resend = () => actionMutation.mutate({ action: "resend", successMessage: "Invite resent" });
  const revoke = () => actionMutation.mutate({ action: "revoke", successMessage: "Portal access revoked" });
  const restore = () => actionMutation.mutate({ action: "restore", successMessage: "Portal access restored" });

  const status = access?.status ?? "none";
  const email = access?.email || contact.email;

  if (!canView) {
    return (
      <div className="rounded-md border-2 border-input p-4 space-y-1" data-testid="section-portal-access">
        <p className="text-base font-medium">Portal access</p>
        <p className="text-sm text-muted-foreground" data-testid="text-portal-no-permission">
          Your role can't give clients portal access. An admin can turn on
          {" "}<span className="font-medium text-foreground">Client portal access</span>{" "}
          for your role in Roles &amp; Permissions, under Sales &amp; CRM.
        </p>
      </div>
    );
  }

  // The action this status offers, and whether this role may take it.
  const allowedHere = status === "none" ? canInvite : canManage;

  return (
    <div className="rounded-md border-2 border-input p-4 space-y-3" data-testid="section-portal-access">
      <div className="flex items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-base font-medium">Portal access</p>
          {status === "invited" && <BouncedAddressWarning emails={[email]} />}
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Checking access…</p>
          ) : status === "none" ? (
            <p className="text-sm text-muted-foreground">
              Let this client log in to view their project
            </p>
          ) : status === "invited" ? (
            <p className="text-sm text-muted-foreground" data-testid="text-portal-status-detail">
              Invite sent to {email}
              {access?.expiresAt && (
                <> · {access.expired ? "expired" : "expires"} {format(new Date(access.expiresAt), "d MMM yyyy")}</>
              )}
            </p>
          ) : status === "active" ? (
            <p className="text-sm text-muted-foreground" data-testid="text-portal-status-detail">
              {email}
              {access?.lastLoginAt
                ? <> · last login {format(new Date(access.lastLoginAt), "d MMM yyyy")}</>
                : <> · hasn't logged in yet</>}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="text-portal-status-detail">
              {email} can no longer log in
            </p>
          )}
        </div>
        {status !== "none" && !isLoading && (
          <StatusBadge
            status={status === "invited" ? "Invited" : status === "active" ? "Active" : "Revoked"}
            tone={status === "invited" ? "warning" : status === "active" ? "success" : "danger"}
            data-testid="badge-portal-status"
          />
        )}
      </div>

      {!isLoading && !allowedHere && (
        <p className="text-xs text-muted-foreground text-right" data-testid="text-portal-no-action-permission">
          {status === "none"
            ? "Your role can see portal access but not send invites."
            : "Your role can see portal access but not resend or revoke it."}
        </p>
      )}

      {!isLoading && allowedHere && (
        <div className="flex justify-end gap-2">
          {status === "none" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setInviteDialogOpen(true)}
              disabled={!contact.email}
              title={!contact.email ? "Add an email address first" : undefined}
              data-testid="button-give-portal-access"
            >
              Give portal access
            </Button>
          )}
          {status === "invited" && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={resend}
                disabled={actionMutation.isPending}
                data-testid="button-resend-portal-invite"
              >
                {actionMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Resend invite
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRevokeConfirmOpen(true)}
                data-testid="button-revoke-portal-invite"
              >
                Revoke
              </Button>
            </>
          )}
          {status === "active" && canViewAsClient && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => viewAsMutation.mutate()}
              disabled={viewAsMutation.isPending}
              title="See their portal exactly as they do. Read-only."
              data-testid="button-view-as-client"
            >
              {viewAsMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />}
              View as client
            </Button>
          )}
          {status === "active" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRevokeConfirmOpen(true)}
              data-testid="button-revoke-portal-access"
            >
              Revoke access
            </Button>
          )}
          {status === "revoked" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={restore}
              disabled={actionMutation.isPending}
              data-testid="button-restore-portal-access"
            >
              {actionMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Restore access
            </Button>
          )}
        </div>
      )}
      {status === "none" && !contact.email && !isLoading && canInvite && (
        <p className="text-xs text-muted-foreground text-right">Add an email address first</p>
      )}

      <GivePortalAccessDialog
        open={inviteDialogOpen}
        onOpenChange={setInviteDialogOpen}
        contactId={contact.id}
        contactName={contact.firstName || contact.name}
        email={contact.email || ""}
        projects={access?.projects ?? []}
      />

      <AlertDialog open={revokeConfirmOpen} onOpenChange={setRevokeConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke portal access?</AlertDialogTitle>
            <AlertDialogDescription>
              {status === "invited"
                ? "The invite link will stop working immediately."
                : `${contact.firstName || contact.name} will be logged out and can no longer log in. You can restore their access later.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-revoke">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={revoke}
              data-testid="button-confirm-revoke"
            >
              Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
