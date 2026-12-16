/**
 * Settings → Budget. Labour cost roles (an hourly COST rate ex GST per role)
 * and which role each labour cost code is costed at. Budget → Forecast uses
 * them to forecast labour codes from hours: budgeted hours × rate before work
 * starts, then hours spent + hours to go.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { dollarsToCents, formatCents } from "@shared/money";
import type { LabourCostRole } from "@shared/schema";

type LabourCode = { id: string; code: string; title: string; labourRoleId: string | null };
/** An archived labour code that jobs still use — "127 is used on 3 projects". */
type ArchivedLabourCode = LabourCode & { usage: string };
type RolesResponse = { roles: LabourCostRole[]; labourCodes: LabourCode[]; archivedLabourCodesInUse?: ArchivedLabourCode[] };

const QUERY_KEY = ["/api/labour-cost-roles"];
const NO_ROLE = "__none__";

/** After any change: the settings list and every budget that costs labour. */
function invalidate() {
  queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  queryClient.invalidateQueries({
    predicate: (q) => q.queryKey[0] === "/api/projects" && q.queryKey[2] === "cost-summary",
  });
}

/** One editable role row. Saves on blur / Enter; Esc puts the old value back. */
function RoleRow({ role }: { role: LabourCostRole }) {
  const { toast } = useToast();
  const [name, setName] = useState(role.name);
  const [rate, setRate] = useState((role.hourlyRateCents / 100).toFixed(2));
  useEffect(() => {
    setName(role.name);
    setRate((role.hourlyRateCents / 100).toFixed(2));
  }, [role.name, role.hourlyRateCents]);

  const save = useMutation({
    mutationFn: (body: Partial<Pick<LabourCostRole, "name" | "hourlyRateCents" | "isArchived">>) =>
      apiRequest(`/api/labour-cost-roles/${role.id}`, "PATCH", body),
    onSuccess: invalidate,
    onError: (e: Error) => toast({ title: "Couldn't save the role", description: e.message, variant: "destructive" }),
  });

  const commitName = () => {
    const n = name.trim();
    if (!n) return setName(role.name);
    if (n !== role.name) save.mutate({ name: n });
  };
  const commitRate = () => {
    const cents = dollarsToCents(rate);
    if (!Number.isFinite(cents) || cents < 0) return setRate((role.hourlyRateCents / 100).toFixed(2));
    setRate((cents / 100).toFixed(2));
    if (cents !== role.hourlyRateCents) save.mutate({ hourlyRateCents: cents });
  };

  return (
    <div
      className={cn("grid grid-cols-[1fr_160px_100px] items-center gap-3 py-1.5", role.isArchived && "opacity-60")}
      data-testid={`row-labour-role-${role.id}`}
    >
      <Input
        value={name}
        disabled={role.isArchived}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setName(role.name);
        }}
        className="h-8 text-sm"
        aria-label="Role name"
        data-testid={`input-role-name-${role.id}`}
      />
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
        <Input
          value={rate}
          disabled={role.isArchived}
          inputMode="decimal"
          onChange={(e) => setRate(e.target.value)}
          onBlur={commitRate}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setRate((role.hourlyRateCents / 100).toFixed(2));
          }}
          className="h-8 pl-6 pr-10 text-right text-sm tabular-nums"
          aria-label="Hourly cost rate ex GST"
          data-testid={`input-role-rate-${role.id}`}
        />
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">/h</span>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 justify-start gap-1.5 text-xs text-muted-foreground"
        onClick={() => save.mutate({ isArchived: !role.isArchived })}
        disabled={save.isPending}
        data-testid={`button-archive-role-${role.id}`}
      >
        {role.isArchived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
        {role.isArchived ? "Restore" : "Archive"}
      </Button>
    </div>
  );
}

export function BudgetSettingsSection() {
  const { toast } = useToast();
  const { data, isLoading, error } = useQuery<RolesResponse>({ queryKey: QUERY_KEY });
  const [newName, setNewName] = useState("");
  const [newRate, setNewRate] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  const add = useMutation({
    mutationFn: () =>
      apiRequest("/api/labour-cost-roles", "POST", { name: newName.trim(), hourlyRateCents: dollarsToCents(newRate || "0") }),
    onSuccess: () => {
      setNewName("");
      setNewRate("");
      invalidate();
    },
    onError: (e: Error) => toast({ title: "Couldn't add the role", description: e.message, variant: "destructive" }),
  });

  const assign = useMutation({
    mutationFn: ({ costCodeId, labourRoleId }: { costCodeId: string; labourRoleId: string | null }) =>
      apiRequest("/api/labour-cost-roles/assignment", "PUT", { costCodeId, labourRoleId }),
    onSuccess: invalidate,
    onError: (e: Error) => toast({ title: "Couldn't assign the role", description: e.message, variant: "destructive" }),
  });

  if (error) {
    return (
      <Card className="border-2">
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Labour cost rates are budget figures — your role doesn't have full budget access.
        </CardContent>
      </Card>
    );
  }

  const roles = data?.roles ?? [];
  const activeRoles = roles.filter((r) => !r.isArchived);
  const archivedCount = roles.length - activeRoles.length;
  const shownRoles = showArchived ? roles : activeRoles;
  const archivedInUse = data?.archivedLabourCodesInUse ?? [];
  const canAdd = newName.trim().length > 0 && !add.isPending;

  return (
    <div className="space-y-6">
      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Labour cost roles</CardTitle>
          <p className="text-sm text-muted-foreground">
            What each role costs you per hour, ex GST — wages plus on-costs, not the charge-out rate. The Forecast
            tab costs labour codes at these rates, so the margin against your estimate shows from day one.
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-[1fr_160px_100px] gap-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <span>Role</span>
            <span className="text-right">Hourly cost ex GST</span>
            <span />
          </div>
          {isLoading ? (
            <div className="space-y-2 py-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : (
            <div className="divide-y">
              {shownRoles.map((role) => <RoleRow key={role.id} role={role} />)}
              {shownRoles.length === 0 && (
                <p className="py-3 text-sm text-muted-foreground">
                  No roles yet — e.g. Construction Manager, Site Supervisor, Carpenter, Apprentice.
                </p>
              )}
            </div>
          )}
          <form
            className="mt-3 grid grid-cols-[1fr_160px_100px] items-center gap-3 border-t pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (canAdd) add.mutate();
            }}
          >
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New role, e.g. Carpenter"
              className="h-8 text-sm"
              data-testid="input-new-role-name"
            />
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
              <Input
                value={newRate}
                onChange={(e) => setNewRate(e.target.value)}
                inputMode="decimal"
                placeholder="0.00"
                className="h-8 pl-6 pr-10 text-right text-sm tabular-nums"
                data-testid="input-new-role-rate"
              />
              <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">/h</span>
            </div>
            <Button type="submit" size="sm" className="h-8 gap-1" disabled={!canAdd} data-testid="button-add-role">
              <Plus className="h-3.5 w-3.5" /> Add
            </Button>
          </form>
          {archivedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="mt-3 text-xs text-muted-foreground underline-offset-2 hover:underline"
              data-testid="button-toggle-archived-roles"
            >
              {showArchived ? "Hide archived" : `Show ${archivedCount} archived`}
            </button>
          )}
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Labour cost codes</CardTitle>
          <p className="text-sm text-muted-foreground">
            The role each labour cost code is costed at. A project can pick a different role for a code on its
            Budget → Forecast tab. Codes are marked as labour on the Cost Codes page.
          </p>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-8 w-full" />
          ) : (data?.labourCodes ?? []).length === 0 && archivedInUse.length === 0 ? (
            <p className="text-sm text-muted-foreground">No cost codes are marked as labour yet.</p>
          ) : (
            <div className="divide-y">
              {(data?.labourCodes ?? []).map((code) => (
                <CodeRoleRow key={code.id} code={code} roles={roles} onAssign={(labourRoleId) => assign.mutate({ costCodeId: code.id, labourRoleId })} />
              ))}
            </div>
          )}
          {archivedInUse.length > 0 && (
            <div className="mt-5" data-testid="section-archived-labour-codes">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Archived, still in use</p>
              <p className="mb-1 text-xs text-muted-foreground">
                Hidden from pickers for new lines, but jobs still have lines on these. Give them a role so those
                lines forecast from hours.
              </p>
              <div className="divide-y">
                {archivedInUse.map((code) => (
                  <CodeRoleRow
                    key={code.id}
                    code={code}
                    roles={roles}
                    archivedUsage={code.usage}
                    onAssign={(labourRoleId) => assign.mutate({ costCodeId: code.id, labourRoleId })}
                  />
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** One labour code and the role it's costed at. */
function CodeRoleRow({
  code,
  roles,
  archivedUsage,
  onAssign,
}: {
  code: LabourCode;
  roles: LabourCostRole[];
  /** Set for an archived code: "127 is used on 3 projects". */
  archivedUsage?: string;
  onAssign: (labourRoleId: string | null) => void;
}) {
  const activeRoles = roles.filter((r) => !r.isArchived);
  const current = code.labourRoleId ? roles.find((r) => r.id === code.labourRoleId) : undefined;
  return (
    <div className="grid grid-cols-[1fr_260px] items-center gap-3 py-1.5" data-testid={`row-labour-code-${code.id}`}>
      <span className="flex min-w-0 items-center gap-1.5 text-sm">
        <span className="truncate">
          {code.code} - {code.title}
        </span>
        {archivedUsage && (
          <Badge variant="secondary" className="h-4 flex-shrink-0 px-1 text-[10px] font-normal" title={archivedUsage}>
            Archived
          </Badge>
        )}
        {archivedUsage && <span className="truncate text-xs text-muted-foreground">{archivedUsage.replace(/^\S+ is /, "")}</span>}
      </span>
      <Select
        value={current ? current.id : NO_ROLE}
        onValueChange={(v) => {
          // Radix sends "" for a value it doesn't list — ignore it.
          if (!v) return;
          onAssign(v === NO_ROLE ? null : v);
        }}
      >
        <SelectTrigger className="h-8 text-sm" data-testid={`select-code-role-${code.id}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_ROLE}>
            <span className="text-muted-foreground">No role — forecast at budget</span>
          </SelectItem>
          {activeRoles.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {r.name} · {formatCents(r.hourlyRateCents)}/h
            </SelectItem>
          ))}
          {current?.isArchived && (
            <SelectItem value={current.id}>
              {current.name} · {formatCents(current.hourlyRateCents)}/h <Badge variant="secondary" className="ml-1 h-4 px-1 text-[10px]">Archived</Badge>
            </SelectItem>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}
