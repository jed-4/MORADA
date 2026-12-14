/**
 * Hidden margin on allowances — the builder's controls and internal view.
 *
 * The switch, the per-line "hide margin" overrides, the groups that receive
 * the moved margin, and a per-group breakdown (true sell, what the client
 * sees, the difference) with a check row proving the client split ties to the
 * estimate total. All the money comes from shared/hiddenMargin.ts — the same
 * function the proposal PDF prints from.
 */
import { useMemo } from "react";
import { gstRuleFor } from "@shared/pricing";
import { useMutation } from "@tanstack/react-query";
import type { Estimate, EstimateGroup, EstimateItem } from "@shared/schema";
import { computeClientLineValues, HIDE_MARGIN_ALLOWANCE_TYPES } from "@shared/hiddenMargin";
import { formatCents } from "@shared/money";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";

const money = (c: number) => formatCents(c, { alwaysShowDecimals: true });

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  estimate: Estimate;
  items: EstimateItem[];
  groups: EstimateGroup[];
}

export function HiddenMarginDialog({ open, onOpenChange, estimate, items, groups }: Props) {
  const { toast } = useToast();
  const locked = !!estimate.isLocked;
  const estimateKey = ["/api/estimates", estimate.id];

  const values = useMemo(
    () =>
      computeClientLineValues(items as any, groups as any, {
        hideAllowanceMargin: estimate.hideAllowanceMargin,
        roundRedistributedGroups: estimate.roundRedistributedGroups,
        projectMarkupPercent: estimate.projectMarkupPercent,
        taxRate: estimate.taxRate,
        estimateId: estimate.id,
        gstRule: gstRuleFor(estimate),
      }),
    [items, groups, estimate],
  );

  const onError = (error: any) =>
    toast({ title: "Couldn't save", description: error?.message || "Please try again.", variant: "destructive" });

  const patchEstimate = useMutation({
    mutationFn: (data: Partial<Pick<Estimate, "hideAllowanceMargin" | "roundRedistributedGroups">>) =>
      apiRequest(`/api/estimates/${estimate.id}`, "PATCH", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: estimateKey }),
    onError,
  });
  const patchItem = useMutation({
    mutationFn: ({ id, hideMargin }: { id: string; hideMargin: boolean | null }) =>
      apiRequest(`/api/estimate-items/${id}`, "PATCH", { hideMargin }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...estimateKey, "items"] }),
    onError,
  });
  const patchGroup = useMutation({
    mutationFn: ({ id, receivesMargin }: { id: string; receivesMargin: boolean }) =>
      apiRequest(`/api/estimate-groups/${id}`, "PATCH", { receivesMargin }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...estimateKey, "groups"] }),
    onError,
  });

  // Lines worth listing: every PC/PS line, plus any other line with an override.
  const candidateLines = items.filter(
    (i) => HIDE_MARGIN_ALLOWANCE_TYPES.has(String(i.allowance ?? "None")) || i.hideMargin != null,
  );

  // Group tree, depth-first, with every line under a group (any depth) summed.
  const kids = new Map<string, EstimateGroup[]>();
  for (const g of groups) {
    const key = g.parentGroupId ?? "";
    kids.set(key, [...(kids.get(key) ?? []), g]);
  }
  Array.from(kids.values()).forEach((list) => list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
  const groupRows: { group: EstimateGroup; depth: number; trueInc: number; clientInc: number }[] = [];
  const sumUnder = (groupId: string, seen = new Set<string>()): { t: number; c: number } => {
    if (seen.has(groupId)) return { t: 0, c: 0 };
    seen.add(groupId);
    let t = 0;
    let c = 0;
    for (const it of items) {
      if (it.groupId !== groupId) continue;
      const v = values.lines.get(it.id);
      if (!v) continue;
      t += v.trueIncTaxCents;
      c += v.incTaxCents;
    }
    for (const k of kids.get(groupId) ?? []) {
      const s = sumUnder(k.id, seen);
      t += s.t;
      c += s.c;
    }
    return { t, c };
  };
  const walk = (parent: string, depth: number, seen = new Set<string>()) => {
    for (const g of kids.get(parent) ?? []) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      const s = sumUnder(g.id);
      groupRows.push({ group: g, depth, trueInc: s.t, clientInc: s.c });
      walk(g.id, depth + 1, seen);
    }
  };
  walk("", 0);

  let trueTotal = 0;
  let clientTotal = 0;
  Array.from(values.lines.values()).forEach((v) => {
    trueTotal += v.trueIncTaxCents;
    clientTotal += v.incTaxCents;
  });
  const ties = clientTotal === values.totalIncTaxCents;

  /** Internal export: true and client values per line, with a check row. */
  const exportCsv = () => {
    const c = (n: number) => (n / 100).toFixed(2);
    const q = (t: string) => `"${String(t).replace(/"/g, '""')}"`;
    const groupName = new Map(groups.map((g) => [g.id, g.name]));
    const rows = [
      ["Group", "Line", "Allowance", "Hides margin", "Takes margin", "True ex GST", "True inc GST", "Client ex GST", "Client inc GST", "Redistributed inc GST"].join(","),
    ];
    let te = 0, ti = 0, ce = 0, ci = 0;
    for (const it of items) {
      const v = values.lines.get(it.id);
      if (!v) continue;
      te += v.trueExTaxCents; ti += v.trueIncTaxCents; ce += v.exTaxCents; ci += v.incTaxCents;
      rows.push([
        q(groupName.get(it.groupId ?? "") ?? ""), q(it.name || it.description || ""), q(it.allowance || "None"),
        v.hidesMargin ? "Yes" : "", v.receivesMargin ? "Yes" : "",
        c(v.trueExTaxCents), c(v.trueIncTaxCents), c(v.exTaxCents), c(v.incTaxCents), c(v.redistributedIncTaxCents),
      ].join(","));
    }
    rows.push(["", q("Total"), "", "", "", c(te), c(ti), c(ce), c(ci), c(ci - ti)].join(","));
    rows.push(["", q("Estimate total"), "", "", "", "", "", c(values.totalExTaxCents), c(values.totalIncTaxCents), ""].join(","));
    rows.push(["", q("Check: client total = estimate total"), "", "", "", "", "",
      ce === values.totalExTaxCents ? "OK" : "MISMATCH", ci === values.totalIncTaxCents ? "OK" : "MISMATCH", ""].join(","));
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${estimate.name.replace(/[^a-z0-9]/gi, "_")}_client_split.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const reasonText: Record<string, string> = {
    off: "Off — the proposal prints every line with its share of the margin, as before.",
    "nothing-to-hide": "On, but no line is hiding any margin, so nothing moves.",
    "no-receiving-lines": "On, but no group can take the margin. Tick at least one group below; until then nothing moves.",
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl" data-testid="dialog-hidden-margin">
        <DialogHeader>
          <DialogTitle>Hidden margin on allowances</DialogTitle>
          <DialogDescription>
            Allowances print at cost + GST, and the margin they carry is spread over the other groups by sell value.
            The proposal total, GST and your margin $ don't change. Only the split the client sees moves.
          </DialogDescription>
        </DialogHeader>

        {locked && (
          <p className="text-sm text-muted-foreground" data-testid="text-hidden-margin-locked">
            This estimate is locked. The client split is part of what was signed, so these settings can't change.
          </p>
        )}

        <div className="space-y-3">
          <label className="flex items-center justify-between gap-4">
            <span className="text-sm">Hide margin on allowances</span>
            <Switch
              checked={!!estimate.hideAllowanceMargin}
              disabled={locked || patchEstimate.isPending}
              onCheckedChange={(v) => patchEstimate.mutate({ hideAllowanceMargin: v })}
              data-testid="switch-hide-allowance-margin"
            />
          </label>
          <label className="flex items-center justify-between gap-4">
            <span className="text-sm">Round each receiving group to the nearest $1 (cents go to the largest group)</span>
            <Switch
              checked={!!estimate.roundRedistributedGroups}
              disabled={locked || patchEstimate.isPending || !estimate.hideAllowanceMargin}
              onCheckedChange={(v) => patchEstimate.mutate({ roundRedistributedGroups: v })}
              data-testid="switch-round-redistributed-groups"
            />
          </label>
          {!values.active && values.inactiveReason && (
            <p className="text-sm text-muted-foreground" data-testid="text-hidden-margin-status">
              {reasonText[values.inactiveReason]}
            </p>
          )}
          {values.active && (
            <p className="text-sm" data-testid="text-hidden-margin-moved">
              {money(values.movedIncTaxCents)} inc GST moved off allowances onto the other groups.
            </p>
          )}
        </div>

        <div className="max-h-[50vh] overflow-auto space-y-4">
          <section>
            <p className="text-table font-medium text-muted-foreground uppercase tracking-wide mb-1.5">Lines</p>
            {candidateLines.length === 0 ? (
              <p className="text-sm text-muted-foreground">No Prime Cost or Provisional Sum lines on this estimate.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="font-normal py-1">Hide</th>
                    <th className="font-normal">Line</th>
                    <th className="font-normal text-right">True sell</th>
                    <th className="font-normal text-right">Client sees</th>
                  </tr>
                </thead>
                <tbody>
                  {candidateLines.map((it) => {
                    const v = values.lines.get(it.id);
                    return (
                      <tr key={it.id} className="border-t" data-testid={`row-hidden-margin-line-${it.id}`}>
                        <td className="py-1">
                          <Checkbox
                            checked={!!v?.hidesMargin}
                            disabled={locked || patchItem.isPending}
                            onCheckedChange={(c) => {
                              const isAllowance = HIDE_MARGIN_ALLOWANCE_TYPES.has(String(it.allowance ?? "None"));
                              // Back to "default" when the tick matches what the allowance type would do.
                              const next = c === true;
                              patchItem.mutate({ id: it.id, hideMargin: next === isAllowance ? null : next });
                            }}
                            data-testid={`checkbox-hide-margin-${it.id}`}
                          />
                        </td>
                        <td>
                          {it.name || it.description || "Untitled line"}
                          <span className="text-muted-foreground"> · {it.allowance}</span>
                        </td>
                        <td className="text-right tabular-nums">{v ? money(v.trueIncTaxCents) : "—"}</td>
                        <td className="text-right tabular-nums">{v ? money(v.incTaxCents) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <p className="text-table font-medium text-muted-foreground uppercase tracking-wide mb-1.5">
              Groups (tick the ones that take the margin)
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="font-normal py-1">Takes</th>
                  <th className="font-normal">Group</th>
                  <th className="font-normal text-right">True sell</th>
                  <th className="font-normal text-right">Client sees</th>
                  <th className="font-normal text-right">Redistributed</th>
                </tr>
              </thead>
              <tbody>
                {groupRows.map(({ group, depth, trueInc, clientInc }) => (
                  <tr key={group.id} className="border-t" data-testid={`row-hidden-margin-group-${group.id}`}>
                    <td className="py-1">
                      <Checkbox
                        checked={group.receivesMargin !== false}
                        disabled={locked || patchGroup.isPending}
                        onCheckedChange={(c) => patchGroup.mutate({ id: group.id, receivesMargin: c === true })}
                        data-testid={`checkbox-receives-margin-${group.id}`}
                      />
                    </td>
                    <td style={{ paddingLeft: depth * 16 }}>
                      {group.name}
                      {group.proposalVisible === false && <span className="text-muted-foreground"> · hidden</span>}
                    </td>
                    <td className="text-right tabular-nums">{money(trueInc)}</td>
                    <td className="text-right tabular-nums">{money(clientInc)}</td>
                    <td className="text-right tabular-nums">{money(clientInc - trueInc)}</td>
                  </tr>
                ))}
                <tr className="border-t font-medium" data-testid="row-hidden-margin-check">
                  <td />
                  <td className="py-1">Total (check)</td>
                  <td className="text-right tabular-nums">{money(trueTotal)}</td>
                  <td className="text-right tabular-nums">{money(clientTotal)}</td>
                  <td className="text-right">
                    {values.active ? (ties ? "✓ ties to estimate" : `✗ off by ${money(clientTotal - values.totalIncTaxCents)}`) : "—"}
                  </td>
                </tr>
              </tbody>
            </table>
            <div className="flex items-center justify-between mt-1">
              <p className="text-xs text-muted-foreground">Estimate total {money(values.totalIncTaxCents)} inc GST.</p>
              <button
                className="px-2 h-7 text-xs rounded-md border border-border hover-elevate active-elevate-2"
                onClick={exportCsv}
                data-testid="button-export-client-split"
              >
                Export true vs client (CSV)
              </button>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
