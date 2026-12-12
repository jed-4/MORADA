/**
 * Budget → Forecast cells for labour cost codes: the role (a per-project
 * override of the code's Settings → Budget role), hours, and the linked
 * "% done" / "Hrs to go" inputs. Typing one clears the other on the server;
 * the other is worked out from staff hours spent, so they always agree.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { formatCents } from "@shared/money";
import type { LabourCostRole } from "@shared/schema";
import type { ProjectCostRow } from "@shared/projectCost";

const CODE_DEFAULT = "__code__";

export function useLabourRoles(enabled: boolean) {
  return useQuery<{ roles: LabourCostRole[] }>({ queryKey: ["/api/labour-cost-roles"], enabled });
}

function useSaveLabour(projectId: string) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: (body: { costCodeId: string; labourRoleId?: string | null; percentComplete?: number | null; remainingHours?: number | null }) =>
      apiRequest(`/api/projects/${projectId}/labour-forecast`, "PUT", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "cost-summary"] }),
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });
}

const fmtHours = (h: number) => (Math.round(h * 10) / 10).toLocaleString("en-AU");

/** Not started / Active chip for the cost code cell (Complete reads from the grey row). */
export function LabourStatusChip({ row }: { row: ProjectCostRow }) {
  const l = row.labour;
  if (!l || l.status === "complete") return null;
  return (
    <span
      className={cn(
        "flex-shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium",
        l.status === "active" ? "bg-[hsl(var(--teal-light))] text-[hsl(184_45%_32%)]" : "bg-muted text-muted-foreground",
      )}
      title={l.status === "active"
        ? "Active — approved staff hours are in. Forecast = spent + committed + hours to go × rate."
        : "Not started — no approved staff hours yet. Forecast = budgeted hours × role rate."}
      data-testid={`chip-labour-status-${row.key}`}
    >
      {l.status === "active" ? "Active" : "Not started"}
    </span>
  );
}

/** The role this code is costed at on this project. */
export function LabourRoleCell({ row, projectId, roles }: { row: ProjectCostRow; projectId: string; roles: LabourCostRole[] }) {
  const save = useSaveLabour(projectId);
  const l = row.labour;
  if (!l) return null;
  const active = roles.filter((r) => !r.isArchived);
  const current = l.roleId ? roles.find((r) => r.id === l.roleId) : undefined;
  // "Code default" = no project override. Shown when the role came from the code (or there is none).
  const value = l.roleSource === "project" && l.roleId ? l.roleId : CODE_DEFAULT;
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <Select
        value={value}
        onValueChange={(v) => {
          if (!v) return; // Radix "" for an unlisted value
          save.mutate({ costCodeId: row.costCodeId!, labourRoleId: v === CODE_DEFAULT ? null : v });
        }}
        disabled={save.isPending}
      >
        <SelectTrigger
          className={cn("h-7 border-transparent bg-transparent px-1.5 text-xs shadow-none hover:border-border", !l.roleId && "text-muted-foreground")}
          title={l.rateCents != null
            ? `${l.roleName} · ${formatCents(l.rateCents)}/h ex GST${l.roleSource === "project" ? " (this project only)" : ""}`
            : "No role — this code is forecast at its budget. Pick a role to forecast from hours."}
          data-testid={`select-labour-role-${row.key}`}
        >
          <SelectValue>
            {l.roleId ? (
              <span className="truncate">
                {l.roleName}
                {l.roleSource === "project" && <span className="ml-1 text-[10px] text-[hsl(var(--bp-purple))]">•</span>}
              </span>
            ) : (
              "No role"
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={CODE_DEFAULT}>
            <span className="text-muted-foreground">Cost code's role (Settings → Budget)</span>
          </SelectItem>
          {active.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {r.name} · {formatCents(r.hourlyRateCents)}/h
            </SelectItem>
          ))}
          {current?.isArchived && l.roleSource === "project" && (
            <SelectItem value={current.id}>{current.name} (archived)</SelectItem>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Staff hours spent / budgeted hours. */
export function LabourHoursCell({ row }: { row: ProjectCostRow }) {
  const l = row.labour;
  if (!l) return null;
  return (
    <span
      className="text-xs tabular-nums text-muted-foreground"
      title="Approved staff hours (subcontractors left out) / hours on the Contract estimate"
      data-testid={`text-labour-hours-${row.key}`}
    >
      <span className={cn(l.hoursSpent > l.budgetedHours && l.budgetedHours > 0 ? "text-[hsl(var(--coral))]" : "text-foreground")}>
        {fmtHours(l.hoursSpent)}
      </span>
      {" / "}
      {fmtHours(l.budgetedHours)} h
    </span>
  );
}

/**
 * "% done" or "Hrs to go". Only for Active labour codes with a rate. Saves on
 * blur / Enter; Esc puts it back. Blank clears both (forecast falls back to
 * max(not-started forecast, spent + committed)).
 */
export function LabourProgressInput({
  row,
  projectId,
  field,
}: {
  row: ProjectCostRow;
  projectId: string;
  field: "percentComplete" | "remainingHours";
}) {
  const save = useSaveLabour(projectId);
  const l = row.labour;
  const shown = l?.[field] ?? null;
  const asText = (v: number | null) => (v == null ? "" : String(Math.round(v * 10) / 10));
  const [text, setText] = useState(asText(shown));
  useEffect(() => setText(asText(shown)), [shown]);

  if (!l || l.status !== "active" || l.rateCents == null) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const typedHere = l.inputMode === (field === "percentComplete" ? "percent" : "hours");
  const commit = () => {
    const trimmed = text.trim();
    const next = trimmed === "" ? null : Number(trimmed);
    if (next !== null && (!Number.isFinite(next) || next < 0 || (field === "percentComplete" && next > 100))) {
      setText(asText(shown));
      return;
    }
    if (next === shown || (next !== null && shown !== null && Math.abs(next - shown) < 0.05)) {
      setText(asText(shown));
      return;
    }
    // Blank clears this one; the server keeps the other cleared too.
    save.mutate({ costCodeId: row.costCodeId!, [field]: next, ...(next === null ? { percentComplete: null, remainingHours: null } : {}) });
  };
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <input
        value={text}
        inputMode="decimal"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setText(asText(shown));
            (e.target as HTMLInputElement).blur();
          }
        }}
        disabled={save.isPending}
        placeholder="—"
        className={cn(
          "h-7 w-full rounded border border-transparent bg-transparent px-1.5 pr-5 text-right text-xs tabular-nums outline-none",
          "hover:border-border focus:border-[hsl(var(--primary))] focus:bg-card",
          typedHere ? "font-medium text-foreground" : "text-muted-foreground",
        )}
        title={field === "percentComplete"
          ? "% complete — sets hours to go from hours spent"
          : "Hours still to go — sets % complete from hours spent"}
        aria-label={field === "percentComplete" ? `% complete for ${row.label}` : `Hours to go for ${row.label}`}
        data-testid={`input-labour-${field}-${row.key}`}
      />
      <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
        {field === "percentComplete" ? "%" : "h"}
      </span>
    </div>
  );
}
