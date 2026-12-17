/**
 * Round 9b §4 — Field Settings → Estimate Statuses.
 *
 * Reads the SAME list the estimate's status chip reads
 * (GET /api/field-categories/by-key/estimate.status), so the two can never
 * disagree again. The rules are shared/estimateStatusList.ts:
 *  - the seven built-ins are always listed, locked: an admin can change the
 *    display name and colour, never delete or rekey them;
 *  - custom statuses can be added, renamed and removed, but can't take a
 *    built-in's name;
 *  - a custom status that already has a built-in's name is flagged as a
 *    duplicate (it's left out of the chip; the data-fix script merges it).
 */
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Lock, Plus, Trash2 } from "lucide-react";
import type { FieldCategoryWithOptions } from "@shared/schema";
import {
  builtinStatusRows,
  customStatusNameError,
  customStatusRows,
  type BuiltinStatusRow,
  type CustomStatusRow,
} from "@shared/estimateStatusList";
import { ESTIMATE_STATUS_DOT_CLASS } from "@/components/estimates/EstimateStatusPill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { MORADA_PALETTE } from "@/lib/colors";
import { cn } from "@/lib/utils";

export const ESTIMATE_STATUS_KEY = ["/api/field-categories/by-key/estimate.status"];

const refresh = () => {
  queryClient.invalidateQueries({ queryKey: ESTIMATE_STATUS_KEY });
  queryClient.invalidateQueries({ queryKey: ["/api/field-options"] });
};

function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e ?? "");
  // apiRequest errors read "400: {...}".
  const json = m.replace(/^\d+:\s*/, "");
  try { return JSON.parse(json).error || JSON.parse(json).message || m; } catch { return m || "Couldn't save."; }
}

function Swatch({ color, tone, onPick, disabled, testId }: {
  color: string | null; tone?: keyof typeof ESTIMATE_STATUS_DOT_CLASS; onPick: (hex: string) => void; disabled?: boolean; testId: string;
}) {
  const dot = (
    <span
      className={cn("inline-block h-3 w-3 rounded-full", !color && tone ? ESTIMATE_STATUS_DOT_CLASS[tone] : "")}
      style={color ? { backgroundColor: color } : undefined}
    />
  );
  if (disabled) return <span className="inline-flex h-7 w-7 items-center justify-center">{dot}</span>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted" aria-label="Colour" data-testid={testId}>
          {dot}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[208px] p-2" align="start">
        <div className="grid grid-cols-8 gap-1.5">
          {MORADA_PALETTE.map((c) => (
            <button
              key={c.hex}
              type="button"
              title={c.name}
              className={cn("h-5 w-5 rounded-full border border-black/5", color === c.hex && "ring-2 ring-primary ring-offset-1")}
              style={{ backgroundColor: c.hex }}
              onClick={() => onPick(c.hex)}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A name cell that saves on blur / Enter, and shows why a name was refused. */
function NameCell({ value, placeholder, validate, onSave, disabled, testId }: {
  value: string; placeholder?: string; validate?: (v: string) => string | null; onSave: (v: string) => void; disabled?: boolean; testId: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? value;
  const commit = () => {
    if (draft === null) return;
    const v = draft.trim();
    if (v === value.trim()) { setDraft(null); setError(null); return; }
    const err = validate?.(v) ?? null;
    if (err) { setError(err); return; }
    setDraft(null); setError(null);
    onSave(v);
  };
  return (
    <div className="min-w-0 flex-1">
      <Input
        value={shown}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => { setDraft(e.target.value); setError(null); }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") { setDraft(null); setError(null); }
        }}
        className={cn("h-8 text-[13px]", error && "border-destructive focus-visible:ring-destructive")}
        data-testid={testId}
      />
      {error && <p className="mt-1 text-[12px] text-destructive" data-testid={`${testId}-error`}>{error}</p>}
    </div>
  );
}

export function EstimateStatusSettings() {
  const { toast } = useToast();
  const { data: category, isLoading } = useQuery<FieldCategoryWithOptions>({ queryKey: ESTIMATE_STATUS_KEY });
  const options = (category?.options ?? []) as any[];
  const builtins = builtinStatusRows(options);
  const customs = customStatusRows(options);
  const [newName, setNewName] = useState("");
  const [newError, setNewError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CustomStatusRow | null>(null);

  const fail = (e: unknown) => toast({ title: "Not saved", description: errorText(e), variant: "destructive" });

  const saveBuiltin = useMutation({
    mutationFn: async ({ row, patch }: { row: BuiltinStatusRow; patch: { name?: string; color?: string } }) => {
      if (row.optionId) return apiRequest(`/api/field-options/${row.optionId}`, "PATCH", patch);
      if (!category?.id) throw new Error("Estimate Statuses isn't set up for this company yet.");
      // First change to a built-in: its settings row, keyed by the built-in.
      return apiRequest("/api/field-options", "POST", {
        categoryId: category.id,
        key: row.key,
        name: patch.name ?? row.defaultLabel,
        color: patch.color ?? null,
        sortOrder: builtins.findIndex((b) => b.key === row.key),
        isActive: true,
        isDefault: row.key === "draft" && !options.some((o) => o.isDefault),
        isCompleted: row.key === "approved" || row.key === "contract",
      });
    },
    onSuccess: refresh,
    onError: fail,
  });

  const saveCustom = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { name?: string; color?: string } }) =>
      apiRequest(`/api/field-options/${id}`, "PATCH", patch),
    onSuccess: refresh,
    onError: fail,
  });

  const addCustom = useMutation({
    mutationFn: async (name: string) => {
      if (!category?.id) throw new Error("Estimate Statuses isn't set up for this company yet.");
      const maxSort = Math.max(...options.map((o) => o.sortOrder ?? 0), builtins.length - 1);
      return apiRequest("/api/field-options", "POST", {
        categoryId: category.id,
        key: name.toLowerCase().replace(/\s+/g, "_"),
        name,
        color: MORADA_PALETTE[0]?.hex ?? null,
        sortOrder: maxSort + 1,
        isActive: true,
        isDefault: false,
        isCompleted: false,
      });
    },
    onSuccess: () => { setNewName(""); refresh(); },
    onError: fail,
  });

  const removeCustom = useMutation({
    mutationFn: async (id: string) => apiRequest(`/api/field-options/${id}`, "DELETE"),
    onSuccess: () => { setRemoving(null); refresh(); },
    onError: fail,
  });

  const add = () => {
    const v = newName.trim();
    const err = customStatusNameError(v, options);
    if (err) { setNewError(err); return; }
    setNewError(null);
    addCustom.mutate(v);
  };

  if (isLoading) {
    return (
      <div className="space-y-2" data-testid="estimate-status-settings-loading">
        {Array.from({ length: 7 }).map((_, i) => <div key={i} className="h-9 animate-pulse rounded-md bg-muted" />)}
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="estimate-status-settings">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Estimate Statuses</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          The statuses an estimate's chip offers. Built-in statuses are always here: you can change their name and colour.
        </p>
      </div>

      <section className="rounded-lg border border-border bg-card" data-testid="estimate-status-builtins">
        <div className="border-b border-border px-4 py-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Built-in</div>
        {builtins.map((row) => (
          <div key={row.key} className="flex items-center gap-2 border-b border-[#EFECE7] px-3 py-1.5 last:border-b-0 dark:border-[#36332F]" data-testid={`status-builtin-${row.key}`}>
            <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Built-in" />
            <Swatch
              color={row.color}
              tone={row.tone}
              onPick={(hex) => saveBuiltin.mutate({ row, patch: { color: hex } })}
              testId={`status-builtin-color-${row.key}`}
            />
            <NameCell
              value={row.label}
              placeholder={row.defaultLabel}
              validate={(v) => (v ? null : "Give the status a name.")}
              onSave={(v) => saveBuiltin.mutate({ row, patch: { name: v } })}
              testId={`status-builtin-name-${row.key}`}
            />
            <span className="hidden w-44 shrink-0 truncate text-right text-[12px] text-muted-foreground sm:block">
              {row.setBy ?? "Picked from the chip"}
            </span>
          </div>
        ))}
      </section>

      <section className="rounded-lg border border-border bg-card" data-testid="estimate-status-customs">
        <div className="border-b border-border px-4 py-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Custom</div>
        {customs.length === 0 && (
          <p className="px-4 py-3 text-[13px] text-muted-foreground" data-testid="estimate-status-customs-empty">No custom statuses.</p>
        )}
        {customs.map((o) => (
          <div key={o.id ?? o.key} className="flex items-center gap-2 border-b border-[#EFECE7] px-3 py-1.5 dark:border-[#36332F]" data-testid={`status-custom-${o.key}`}>
            <span className="w-3.5 shrink-0" />
            <Swatch color={o.color ?? null} onPick={(hex) => o.id && saveCustom.mutate({ id: o.id, patch: { color: hex } })} testId={`status-custom-color-${o.key}`} />
            <NameCell
              value={o.name ?? ""}
              validate={(v) => customStatusNameError(v, options, o.id)}
              onSave={(v) => o.id && saveCustom.mutate({ id: o.id, patch: { name: v } })}
              testId={`status-custom-name-${o.key}`}
            />
            {o.duplicateOf ? (
              <span className="w-28 shrink-0 truncate text-right text-[12px] text-status-warning sm:w-44" data-testid={`status-custom-duplicate-${o.key}`}>
                Same as built-in · hidden from chip
              </span>
            ) : (
              <span className="hidden w-44 shrink-0 sm:block" />
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
              onClick={() => setRemoving(o)}
              aria-label={`Remove ${o.name}`}
              data-testid={`status-custom-remove-${o.key}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
        <div className="flex items-start gap-2 px-3 py-2">
          <span className="w-3.5 shrink-0" />
          <span className="w-7 shrink-0" />
          <div className="min-w-0 flex-1">
            <Input
              value={newName}
              placeholder="New status name"
              onChange={(e) => { setNewName(e.target.value); setNewError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") add(); }}
              className={cn("h-8 text-[13px]", newError && "border-destructive")}
              data-testid="input-new-estimate-status"
            />
            {newError && <p className="mt-1 text-[12px] text-destructive" data-testid="new-estimate-status-error">{newError}</p>}
          </div>
          <Button size="sm" className="h-8" onClick={add} disabled={!newName.trim() || addCustom.isPending} data-testid="button-add-estimate-status">
            <Plus className="mr-1 h-3.5 w-3.5" /> Add
          </Button>
        </div>
      </section>

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title={`Remove "${removing?.name ?? ""}"?`}
        description="Estimates already on this status keep it. It just stops being offered in the chip."
        confirmLabel="Remove"
        destructive
        onConfirm={() => removing?.id && removeCustom.mutate(removing.id)}
      />
    </div>
  );
}
