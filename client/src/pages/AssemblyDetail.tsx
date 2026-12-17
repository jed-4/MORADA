import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation, useRoute, useSearch } from "wouter";
import { Archive, ArchiveRestore, Copy, Layers, Loader2, MoreVertical, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import {
  PriceListItemPicker, lookupItemExGstCents, unitCarriesToEstimate, type PriceListLookupItem,
} from "@/components/estimates/PriceListItemPicker";
import { usePageTitle } from "@/components/layout/PageFrame";
import { ToolbarPrimaryButton } from "@/components/layout/PageToolbar";
import {
  MoradaDataTable, useMoradaTableState,
  type MoradaColumn, type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { assemblyMoney, useCostCodeLabels } from "@/components/assemblies/assemblyLabels";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLeaveGuard } from "@/hooks/useLeaveGuard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDate } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import type { AssemblyComponentInput, AssemblyWithComponents, FieldCategoryWithOptions } from "@shared/schema";
import {
  assemblyPricingChanged, assemblyRateBreakdown, hasNumberOnlyInputName, mainInputLabel, newInputKey,
  qtyRuleText, recipeFromDisplay, recipeToDisplay, shownInputLabel, type AssemblyInputDef,
} from "@shared/assemblies";
import { dollarsToCents } from "@shared/money";

/**
 * One assembly (assemblies r1, frames A / B / E / F).
 *
 * Opens to read it: a summary strip, its inputs, and its components grouped by
 * type with a subtotal each and the rate per unit at the foot. Edit turns the
 * same page into inputs, with a Save / Cancel bar; leaving with unsaved edits
 * asks first. Saving only makes a new version when what it prices at or how its
 * quantities work changed — not a rename (assemblyPricingChanged).
 */

/** The component types, in the order their groups show. */
export const COMPONENT_TYPES = ["Material", "Labour", "Subcontractor", "Equipment", "Fee"] as const;
const TYPE_GROUP_LABEL: Record<string, string> = {
  Material: "Materials", Labour: "Labour", Subcontractor: "Subcontractor", Equipment: "Equipment", Fee: "Fees",
};
const groupLabelOf = (type: string) => TYPE_GROUP_LABEL[type] ?? type;

/** Light / dark tokens the brief names, used where Tailwind has no name for them. */
const FAINT = "text-[#898680]";
const TINT = "bg-[#F6F3EE] dark:bg-[#24221F]";
const HAIR = "border-[#E5E2DC] dark:border-[#36332F]";

type DraftComponent = AssemblyComponentInput & { key: string };

interface Draft {
  name: string;
  description: string;
  unitType: string;
  costCodeId: string | null;
  /** What the line's own quantity is called — the first input ("Length"). */
  quantityLabel: string;
  /** The other named inputs (Thickness, Edge…), each with a default. */
  inputs: AssemblyInputDef[];
  components: DraftComponent[];
}

/** A row of the components table: a component, or the total at the foot. */
type Row = DraftComponent & { __total?: true };

let keySeq = 0;
const newKey = () => `new-${++keySeq}`;

function toDraft(a: AssemblyWithComponents): Draft {
  return {
    name: a.name,
    description: a.description ?? "",
    unitType: a.unitType,
    costCodeId: a.costCodeId,
    quantityLabel: a.quantityLabel ?? "",
    inputs: (a.inputs ?? []).map((i) => ({ key: i.key, label: i.label, unit: i.unit ?? null, defaultValue: Number(i.defaultValue) || 0 })),
    components: a.components.map((c) => ({
      key: c.id,
      id: c.id,
      name: c.name,
      type: c.type,
      priceListItemId: c.priceListItemId,
      unitType: c.unitType,
      unitCostCents: c.unitCostCents,
      qtyMode: c.qtyMode === "fixed" || c.qtyMode === "formula" ? c.qtyMode : "per_unit",
      qtyFactor: c.qtyFactor,
      qtyFormula: c.qtyFormula,
      wastagePercent: c.wastagePercent,
      markupPercent: c.markupPercent,
      costCodeId: c.costCodeId,
    })),
  };
}

/** A new component starts on the assembly's own unit, in the group it was added to. */
function blankComponent(unitType: string, type: string = "Material"): DraftComponent {
  return {
    key: newKey(), name: "", type, priceListItemId: null, unitType,
    unitCostCents: 0, qtyMode: "per_unit", qtyFactor: 1, wastagePercent: 0, markupPercent: null, costCodeId: null,
  };
}

/** What the PATCH sends, from a draft. */
function draftPayload(draft: Draft) {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    unitType: draft.unitType,
    costCodeId: draft.costCodeId || null,
    quantityLabel: draft.quantityLabel.trim() || null,
    inputs: draft.inputs.map((i) => ({ ...i, label: i.label.trim(), unit: i.unit?.trim() || null })),
    components: draft.components
      .filter((c) => c.name.trim() !== "")
      .map(({ key: _key, ...c }) => c),
  };
}

/** Would saving this draft make a new version? */
export function draftMakesNewVersion(a: AssemblyWithComponents, draft: Draft): boolean {
  const p = draftPayload(draft);
  return assemblyPricingChanged(
    { unitType: a.unitType, costCodeId: a.costCodeId, inputs: (a.inputs ?? []) as AssemblyInputDef[], components: a.components },
    { unitType: p.unitType, costCodeId: p.costCodeId, inputs: p.inputs, components: p.components },
  );
}

/** A component's cost for ONE unit of the assembly (or its fixed cost). */
function componentRate(c: DraftComponent, inputs: AssemblyInputDef[]) {
  return assemblyRateBreakdown([c], inputs);
}

const pct = (n: number | null | undefined) => `${Number(n ?? 0).toLocaleString("en-AU", { maximumFractionDigits: 2 })}%`;

/**
 * A number input that lets you type freely ("0.", "12.5") and commits a parsed
 * number on blur. A plain controlled number input fights the cursor.
 */
function NumberCell({
  value, onCommit, className, placeholder, allowEmpty = false, "aria-label": ariaLabel, "data-testid": testId,
}: {
  value: number | null | undefined;
  onCommit: (n: number | null) => void;
  className?: string;
  placeholder?: string;
  allowEmpty?: boolean;
  "aria-label"?: string;
  "data-testid"?: string;
}) {
  const shown = value === null || value === undefined ? "" : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  return (
    <Input
      value={text}
      inputMode="decimal"
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const t = text.trim().replace(/[$,%\s]/g, "");
        if (t === "") {
          const empty = allowEmpty ? null : 0;
          if (empty !== (value ?? null)) onCommit(empty);
          return;
        }
        const n = Number(t);
        if (!Number.isFinite(n) || n < 0) setText(shown);
        else if (n !== value) onCommit(n); // blur alone is not an edit
      }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      className={cn("h-7 px-1.5 text-xs text-right tabular-nums", className)}
      data-testid={testId}
    />
  );
}

/**
 * A component's recipe over the assembly's inputs, typed with their NAMES —
 * `Area × Thickness × 1.05` — and saved by key, so renaming an input never
 * breaks it. Checked as you leave the cell; a recipe that doesn't read stays
 * red and blocks Save rather than pricing at 0.
 */
function RecipeCell({
  formula, labels, defaults, onCommit, onError, "data-testid": testId,
}: {
  formula: string | null | undefined;
  labels: { mainLabel: string; inputs: AssemblyInputDef[] };
  defaults: AssemblyInputDef[];
  onCommit: (formula: string) => void;
  onError: (error: string | null) => void;
  "data-testid"?: string;
}) {
  const shown = recipeToDisplay(formula, labels);
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!error) setText(shown); }, [shown, error]);
  const check = () => {
    const r = recipeFromDisplay(text, { ...labels, defaults });
    if (!r.ok) {
      setError(r.error);
      onError(r.error);
      return;
    }
    setError(null);
    onError(null);
    if (r.formula !== formula) onCommit(r.formula);
  };
  return (
    <Input
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={check}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      placeholder={`${mainInputLabel(labels.mainLabel)} × 1.1`}
      title={error ?? "A recipe over the inputs: + − × ÷, ROUND() rounds up. Names with spaces go in { }."}
      className={cn("h-7 px-1.5 text-xs font-mono", error && "border-destructive text-destructive")}
      data-testid={testId}
    />
  );
}

const MANAGE_UNITS = "__manage_units__";

/**
 * The unit picker: Field Settings → Estimate Units is the only list. A stored
 * unit that isn't in it shows once, marked "(not in list)", rather than being
 * quietly dropped (the Radix value-wipe trap) or added to the top as if it were
 * one. "Manage units…" at the foot goes to the list itself.
 */
export function UnitSelect({ value, units, onChange, onManage, className, testId }: {
  value: string;
  units: string[];
  onChange: (u: string) => void;
  onManage: () => void;
  className?: string;
  testId?: string;
}) {
  const known = !value || units.includes(value);
  return (
    <select
      value={value}
      onChange={(e) => {
        if (e.target.value === MANAGE_UNITS) onManage();
        else onChange(e.target.value);
      }}
      className={cn("h-7 w-full rounded-md border border-input bg-background px-1.5 text-xs", className)}
      data-testid={testId}
    >
      {units.map((u) => <option key={u} value={u}>{u}</option>)}
      {!known && <option value={value}>{value} (not in list)</option>}
      <option disabled>──────────</option>
      <option value={MANAGE_UNITS}>Manage units…</option>
    </select>
  );
}

/** One label / value cell of the summary strip. */
function SummaryCell({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="min-w-0 px-3 py-2" data-testid={testId}>
      <div className={cn("text-[10px] font-medium uppercase tracking-[0.04em]", FAINT)}>{label}</div>
      <div className="mt-0.5 min-w-0 truncate text-[13px] text-foreground">{children}</div>
    </div>
  );
}

/** A cost code as the table shows it: the component's own, or the assembly's in grey with a "default" tag. */
function CostCodeText({ own, fallback, labels }: { own: string | null | undefined; fallback: string | null | undefined; labels: Map<string, string> }) {
  if (own) return <span className="truncate">{labels.get(own) ?? "—"}</span>;
  if (fallback) {
    return (
      <span className={cn("flex min-w-0 items-center gap-1", FAINT)} data-testid="cost-code-default">
        <span className="truncate">{labels.get(fallback) ?? "—"}</span>
        <span className={cn("flex-shrink-0 rounded px-1 text-[10px] leading-[15px]", TINT)}>default</span>
      </span>
    );
  }
  return <span className={FAINT}>—</span>;
}

export default function AssemblyDetail() {
  const [, params] = useRoute("/assemblies/:id");
  const id = params?.id ?? "";
  const [, navigate] = useLocation();
  const search = useSearch();
  const { toast } = useToast();
  const isMobile = useIsMobile();

  // The list already holds every assembly with its components, so a page
  // opened from it draws at once; the page's own fetch refreshes it.
  const fromList = useMemo(() => {
    const lists = queryClient.getQueriesData<AssemblyWithComponents[]>({ queryKey: ["/api/assemblies"] });
    for (const [, data] of lists) {
      const hit = Array.isArray(data) ? data.find((a) => a.id === id) : undefined;
      if (hit) return hit;
    }
    return undefined;
  }, [id]);
  const { data: assembly, isLoading } = useQuery<AssemblyWithComponents>({
    queryKey: ["/api/assemblies", id],
    enabled: !!id,
    placeholderData: fromList,
  });
  const { data: unitCategory, isLoading: unitsLoading } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/estimate_item.unit"],
  });
  const units = useMemo(
    () => (unitCategory?.options ?? []).filter((o) => o.isActive !== false).map((o) => o.name).filter(Boolean) as string[],
    [unitCategory],
  );
  const costCodeLabels = useCostCodeLabels();

  // r1 §3 / r1b §3: the crumb names the assembly. Until the name arrives the
  // frame draws a skeleton bar in its place, never "Details" or a stand-in.
  usePageTitle(assembly?.name || fromList?.name || (!isLoading && !assembly ? "Not found" : null));

  const [editing, setEditing] = useState(() => new URLSearchParams(search).get("edit") === "1");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [leaveProceed, setLeaveProceed] = useState<(() => void) | null>(null);
  // Component key → why its recipe doesn't read. Any entry blocks Save.
  const [recipeErrors, setRecipeErrors] = useState<Record<string, string>>({});
  const setRecipeError = (key: string, error: string | null) =>
    setRecipeErrors((m) => {
      if ((m[key] ?? null) === error) return m;
      const next = { ...m };
      if (error) next[key] = error; else delete next[key];
      return next;
    });

  // Take the server copy whenever we have no unsaved edits.
  useEffect(() => {
    if (assembly && !dirty) setDraft(toDraft(assembly));
  }, [assembly, dirty]);

  useLeaveGuard(editing && dirty, (proceed) => setLeaveProceed(() => proceed));

  const update = (fn: (d: Draft) => Draft) => {
    setDraft((d) => (d ? fn(d) : d));
    setDirty(true);
  };
  const updateComponent = (key: string, patch: Partial<DraftComponent>) => {
    const current = draft?.components.find((c) => c.key === key);
    if (current && Object.entries(patch).every(([k, v]) => (current as any)[k] === v)) return; // nothing changed
    update((d) => ({ ...d, components: d.components.map((c) => (c.key === key ? { ...c, ...patch } : c)) }));
  };

  const stopEditing = () => {
    setEditing(false);
    setDirty(false);
    setRecipeErrors({});
    if (assembly) setDraft(toDraft(assembly));
    if (new URLSearchParams(search).get("edit")) navigate(`/assemblies/${id}`, { replace: true });
  };

  const save = useMutation({
    mutationFn: async () => (draft ? apiRequest(`/api/assemblies/${id}`, "PATCH", draftPayload(draft)) as Promise<AssemblyWithComponents> : null),
    onSuccess: (saved) => {
      if (saved) {
        queryClient.setQueryData(["/api/assemblies", id], saved);
        setDraft(toDraft(saved));
      }
      setDirty(false);
      setEditing(false);
      queryClient.invalidateQueries({ queryKey: ["/api/assemblies"] });
      toast({ title: "Assembly saved", description: saved ? `Version ${saved.version}` : undefined });
    },
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });

  const archive = useMutation({
    mutationFn: (isArchived: boolean) => apiRequest(`/api/assemblies/${id}`, "PATCH", { isArchived }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/assemblies"] }),
    onError: (e: Error) => toast({ title: "Couldn't archive", description: e.message, variant: "destructive" }),
  });

  const duplicate = useMutation({
    mutationFn: async () => {
      if (!assembly) return null;
      const p = draftPayload(toDraft(assembly));
      return apiRequest("/api/assemblies", "POST", {
        ...p,
        name: `${assembly.name} (copy)`,
        components: p.components.map(({ id: _id, ...c }) => c),
      }) as Promise<AssemblyWithComponents>;
    },
    onSuccess: (copy) => {
      queryClient.invalidateQueries({ queryKey: ["/api/assemblies"] });
      if (copy) navigate(`/assemblies/${copy.id}`);
    },
    onError: (e: Error) => toast({ title: "Couldn't duplicate", description: e.message, variant: "destructive" }),
  });

  const remove = useMutation({
    mutationFn: () => apiRequest(`/api/assemblies/${id}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/assemblies"] });
      navigate("/assemblies");
    },
    onError: (e: Error) => toast({ title: "Couldn't delete", description: e.message, variant: "destructive" }),
  });

  const pickFromCatalogue = (key: string, item: PriceListLookupItem) => {
    updateComponent(key, {
      name: item.name,
      unitCostCents: lookupItemExGstCents(item),
      priceListItemId: item.id,
      ...(unitCarriesToEstimate(item.unitType, units) ? { unitType: item.unitType } : {}),
      ...(item.costCodeId ? { costCodeId: item.costCodeId } : {}),
    });
    if (!unitCarriesToEstimate(item.unitType, units)) {
      toast({
        title: "Priced from catalogue — check the unit",
        description: `Estimate Units has no "${item.unitType}", so the component kept its unit.`,
      });
    }
  };
  const manageUnits = () => navigate("/field-settings?category=estimate_item.unit");

  const d = draft;
  const labels = { mainLabel: d?.quantityLabel ?? "", inputs: d?.inputs ?? [] };
  const mainName = shownInputLabel(d?.quantityLabel);
  const unit = d?.unitType ?? "";

  // ── Components table ────────────────────────────────────────────────────
  const order = useMemo(() => new Map((d?.components ?? []).map((c, i) => [c.key, i])), [d?.components]);
  const columns = useMemo<MoradaColumn<Row>[]>(() => {
    if (!d) return [];
    const total = (r: Row) => !!r.__total;
    const cols: MoradaColumn<Row>[] = [
      {
        id: "item", label: "Item", width: "flex", minWidth: 220, primary: true, resizable: !editing,
        cell: (r) => {
          if (total(r)) return <span className="font-semibold text-foreground" data-testid="text-total-label">Total per {unit}</span>;
          if (!editing) {
            return (
              <span className="flex min-w-0 items-center gap-1.5">
                {r.priceListItemId && <Tag className={cn("h-3 w-3 flex-shrink-0", FAINT)} aria-label="From the price list" />}
                <span className="truncate text-foreground">{r.name || "Untitled"}</span>
              </span>
            );
          }
          const index = order.get(r.key) ?? 0;
          return (
            <div className="flex w-full min-w-0 items-center gap-1">
              {r.priceListItemId && <Tag className="h-3 w-3 flex-shrink-0 text-primary" aria-label="From the price list" />}
              <PriceListItemPicker
                value={r.name}
                onChange={(name) => updateComponent(r.key, { name })}
                onSelect={(item) => pickFromCatalogue(r.key, item)}
                linked={!!r.priceListItemId}
                placeholder="Type to search the price list…"
                className="h-7 px-1.5 text-xs"
                data-testid={`input-component-name-${index}`}
              />
            </div>
          );
        },
      },
      ...(editing ? [{
        id: "type", label: "Type", width: 104, resizable: false,
        cell: (r: Row) => total(r) ? null : (
          <select
            value={r.type}
            onChange={(e) => updateComponent(r.key, { type: e.target.value })}
            className="h-7 w-full rounded-md border border-input bg-background px-1 text-xs"
            aria-label="Type"
          >
            {COMPONENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        ),
      } satisfies MoradaColumn<Row>] : []),
      {
        id: "qtyRule", label: "Qty rule", width: editing ? 172 : 150, resizable: !editing,
        cell: (r) => {
          if (total(r)) return null;
          if (!editing) return <span className="truncate tabular-nums" data-testid="text-qty-rule">{qtyRuleText(r, labels)}</span>;
          const index = order.get(r.key) ?? 0;
          return (
            <div className="flex w-full items-center gap-1">
              {r.qtyMode === "formula" ? (
                <div className="min-w-0 flex-1">
                  <RecipeCell
                    formula={r.qtyFormula}
                    labels={labels}
                    defaults={d.inputs}
                    onCommit={(qtyFormula) => updateComponent(r.key, { qtyFormula })}
                    onError={(e) => setRecipeError(r.key, e)}
                    data-testid={`input-component-recipe-${index}`}
                  />
                </div>
              ) : (
                <NumberCell
                  value={r.qtyFactor}
                  onCommit={(n) => updateComponent(r.key, { qtyFactor: n ?? 0 })}
                  className="w-14"
                  aria-label="Quantity factor"
                  data-testid={`input-component-factor-${index}`}
                />
              )}
              <select
                value={r.qtyMode}
                onChange={(e) => {
                  const mode = e.target.value as "per_unit" | "fixed" | "formula";
                  setRecipeError(r.key, null);
                  updateComponent(r.key, mode === "formula"
                    // Start the recipe from what the line already said.
                    ? { qtyMode: mode, qtyFormula: r.qtyFormula || (r.qtyMode === "fixed" ? String(r.qtyFactor) : `{input:qty} × ${r.qtyFactor}`) }
                    : { qtyMode: mode });
                }}
                className="h-7 min-w-0 rounded-md border border-input bg-background px-1 text-xs"
                aria-label="How the quantity works"
                data-testid={`select-component-mode-${index}`}
              >
                <option value="per_unit">× {mainName}</option>
                <option value="fixed">fixed</option>
                <option value="formula">recipe</option>
              </select>
            </div>
          );
        },
      },
      {
        id: "unit", label: "Unit", width: editing ? 84 : 64, resizable: !editing,
        cell: (r) => {
          if (total(r)) return null;
          if (!editing) return <span className="text-muted-foreground">{r.unitType}</span>;
          return <UnitSelect value={r.unitType ?? ""} units={units} onChange={(u) => updateComponent(r.key, { unitType: u })} onManage={manageUnits} />;
        },
      },
      {
        id: "unitCost", label: "Unit cost", width: 96, align: "right", resizable: !editing,
        cell: (r) => {
          if (total(r)) return null;
          if (!editing) return <span className="tabular-nums">{assemblyMoney((r.unitCostCents ?? 0) / 100)}</span>;
          return (
            <NumberCell
              value={(r.unitCostCents ?? 0) / 100}
              aria-label="Unit cost"
              onCommit={(n) => {
                const cents = dollarsToCents(n ?? 0);
                // Same rule as an estimate line: a hand-typed cost leaves the price list.
                updateComponent(r.key, cents === r.unitCostCents ? {} : { unitCostCents: cents, priceListItemId: null });
              }}
              data-testid={`input-component-cost-${order.get(r.key) ?? 0}`}
            />
          );
        },
      },
      {
        id: "waste", label: "Waste %", width: 76, align: "right", resizable: !editing,
        cell: (r) => {
          if (total(r)) return null;
          if (!editing) return <span className={cn("tabular-nums", !r.wastagePercent && FAINT)}>{pct(r.wastagePercent)}</span>;
          return <NumberCell value={r.wastagePercent} aria-label="Waste %" onCommit={(n) => updateComponent(r.key, { wastagePercent: Math.round(n ?? 0) })} />;
        },
      },
      {
        id: "markup", label: "Markup %", width: 80, align: "right", resizable: !editing,
        cell: (r) => {
          if (total(r)) return null;
          // A blank markup prices at 0% (shared/pricing.ts): say so, in grey.
          if (!editing) {
            return r.markupPercent == null
              ? <span className={cn("tabular-nums", FAINT)} data-testid="text-markup-blank">0%</span>
              : <span className="tabular-nums">{pct(r.markupPercent)}</span>;
          }
          return <NumberCell value={r.markupPercent} allowEmpty placeholder="0" aria-label="Markup %" onCommit={(n) => updateComponent(r.key, { markupPercent: n })} />;
        },
      },
      {
        id: "costCode", label: "Cost code", width: editing ? 160 : 180, resizable: !editing,
        cell: (r) => {
          if (total(r)) return null;
          if (!editing) return <CostCodeText own={r.costCodeId} fallback={d.costCodeId} labels={costCodeLabels} />;
          return (
            <CostCodeSelect
              value={r.costCodeId ?? ""}
              onValueChange={(v) => updateComponent(r.key, { costCodeId: v && v !== "none" ? v : null })}
              placeholder={d.costCodeId ? `${costCodeLabels.get(d.costCodeId) ?? "Assembly default"} · default` : "Assembly default"}
              triggerClassName="h-7 text-xs"
            />
          );
        },
      },
      {
        id: "perUnit", label: `Cost / ${unit}`, width: 112, align: "right", resizable: !editing,
        cell: (r) => {
          if (total(r)) {
            const { perUnitExTax, fixedExTax } = assemblyRateBreakdown(d.components, d.inputs);
            return (
              <span className="font-semibold tabular-nums text-foreground" data-testid="text-assembly-total">
                {assemblyMoney(perUnitExTax)} / {unit}
                {fixedExTax > 0 && <span className="font-normal text-muted-foreground"> + {assemblyMoney(fixedExTax)}</span>}
              </span>
            );
          }
          const { perUnitExTax, fixedExTax } = componentRate(r, d.inputs);
          return fixedExTax > 0 && perUnitExTax === 0
            ? <span className="tabular-nums">{assemblyMoney(fixedExTax)} <span className={FAINT}>fixed</span></span>
            : <span className="tabular-nums">{assemblyMoney(perUnitExTax)}</span>;
        },
      },
    ];
    if (editing) {
      cols.push({
        id: "remove", label: "", width: 36, resizable: false,
        cell: (r) => total(r) ? null : (
          <button
            type="button"
            className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
            onClick={() => {
              setRecipeError(r.key, null);
              update((x) => ({ ...x, components: x.components.filter((c) => c.key !== r.key) }));
            }}
            aria-label={`Remove ${r.name || "component"}`}
            data-testid={`button-remove-component-${order.get(r.key) ?? 0}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        ),
      });
    }
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, editing, units, costCodeLabels, order]);

  const groups = useMemo<MoradaGroupOption<Row>[]>(() => [{
    id: "type",
    label: "Type",
    key: (r) => (COMPONENT_TYPES as readonly string[]).includes(r.type) ? r.type : "Material",
    groupLabel: groupLabelOf,
    // r1b §2: only types that have a row. The order still follows
    // COMPONENT_TYPES; an empty type takes no space in view or edit.
    allKeys: () => [...COMPONENT_TYPES],
    keepEmpty: false,
    summary: (_key, rows) => {
      if (rows.length === 0) return <span className={FAINT}>none</span>;
      const { perUnitExTax: per, fixedExTax: fixed } = assemblyRateBreakdown(rows, d?.inputs ?? []);
      return (
        <span className="text-foreground">
          {per > 0 || fixed === 0 ? assemblyMoney(per) : null}
          {fixed > 0 && <span className="text-muted-foreground">{per > 0 ? " + " : ""}{assemblyMoney(fixed)} fixed</span>}
        </span>
      );
    },
  }], [d?.inputs]);
  const sorts = useMemo<MoradaSortOption<Row>[]>(() => [
    { id: "order", label: "As built", compare: (a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0) },
  ], [order]);
  // Separate saved layouts for view and edit, so the edit-only columns never
  // vanish behind a view-mode snapshot (column-config snapshot trap).
  const tableState = useMoradaTableState({
    storageKey: editing ? "assembly-components-edit" : "assembly-components-view",
    viewKey: id,
    columns,
    defaultGroupBy: "type",
    defaultSortBy: "order",
  });

  // ── Loading ─────────────────────────────────────────────────────────────
  // View mode doesn't need the unit list (only Edit's dropdowns do), so it
  // never waits on it.
  if ((isLoading && !assembly) || (editing && unitsLoading) || !d) {
    if (!isLoading && !assembly) {
      return <div className="p-6 text-sm text-muted-foreground" data-testid="assembly-not-found">Assembly not found.</div>;
    }
    return (
      <div className="flex h-full flex-col" data-testid="assembly-loading">
        <div className="flex items-center gap-2.5 border-b border-[hsl(var(--sheet-border))] px-4 pb-3 pt-3.5">
          <Skeleton className="h-[26px] w-56 max-w-[60%]" />
          <Skeleton className="h-5 w-16" />
        </div>
        <div className="space-y-3 p-4">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-16 w-full" />
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-9 w-full" />)}
        </div>
      </div>
    );
  }
  if (!assembly) return null;

  const hasRecipeErrors = Object.keys(recipeErrors).length > 0;
  const newVersion = dirty && draftMakesNewVersion(assembly, d);
  const usedKeys = new Set(
    d.components.filter((c) => c.qtyMode === "formula").flatMap((c) =>
      Array.from((c.qtyFormula ?? "").matchAll(/\{input:([0-9a-zA-Z_-]+)\}/g)).map((m) => m[1])),
  );
  const updateInput = (key: string, patch: Partial<AssemblyInputDef>) =>
    update((x) => ({ ...x, inputs: x.inputs.map((i) => (i.key === key ? { ...i, ...patch } : i)) }));
  const { perUnitExTax, fixedExTax } = assemblyRateBreakdown(d.components, d.inputs);
  const componentCount = d.components.filter((c) => c.name.trim()).length;
  const totalRow: Row = { ...blankComponent(unit), key: "__total", __total: true };

  // ── Header (r1b §1) ─────────────────────────────────────────────────────
  // The name is the page title: 20px semibold at the top of the sheet with
  // the Version chip beside it. Edit and ⋮ stay right-aligned; a long name
  // wraps instead of pushing them off a phone.
  const toolbar = (
    <header
      className={cn("flex flex-shrink-0 items-start gap-3 border-b border-[hsl(var(--sheet-border))]", isMobile ? "px-3 pb-2.5 pt-3" : "px-4 pb-3 pt-3.5")}
      data-testid="assembly-toolbar"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
        <h1
          className={cn("min-w-0 break-words font-semibold leading-tight tracking-[-0.01em] text-[#2C2825] dark:text-[#F5F3EF]", isMobile ? "text-[20px]" : "text-[22px]")}
          data-testid="text-assembly-title"
        >
          {d.name || "Untitled"}
        </h1>
        <span className={cn("flex-shrink-0 rounded px-1.5 text-[11px] leading-[20px] text-[#6B6561] dark:text-[#A39E98]", TINT)} data-testid="chip-assembly-version">
          Version {assembly.version}
        </span>
        {assembly.isArchived && <span className="flex-shrink-0 rounded bg-muted px-1.5 text-[11px] leading-[20px] text-muted-foreground" data-testid="chip-assembly-archived">Archived</span>}
      </div>
      <div className="flex flex-shrink-0 items-center gap-1.5 pt-0.5">
          {editing ? (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-md bg-primary/10 px-2 text-xs font-medium text-primary" data-testid="pill-editing">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />Editing
            </span>
          ) : (
            <ToolbarPrimaryButton icon={Pencil} onClick={() => setEditing(true)} data-testid="button-edit-assembly">Edit</ToolbarPrimaryButton>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="More" data-testid="button-assembly-menu">
                <MoreVertical className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => duplicate.mutate()} disabled={duplicate.isPending} data-testid="menu-duplicate-assembly">
                <Copy className="mr-2 h-3.5 w-3.5" />Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => archive.mutate(!assembly.isArchived)} data-testid="menu-archive-assembly">
                {assembly.isArchived ? <ArchiveRestore className="mr-2 h-3.5 w-3.5" /> : <Archive className="mr-2 h-3.5 w-3.5" />}
                {assembly.isArchived ? "Restore" : "Archive"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive" onClick={() => setConfirmDelete(true)} data-testid="menu-delete-assembly">
                <Trash2 className="mr-2 h-3.5 w-3.5" />Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
      </div>
    </header>
  );

  // ── Summary strip ───────────────────────────────────────────────────────
  const updated = formatDate(assembly.updatedAt);
  const summary = (
    <div
      className={cn(
        "rounded-lg border",
        HAIR,
        TINT,
        isMobile ? "divide-y divide-[#E5E2DC] dark:divide-[#36332F]" : "grid grid-cols-[110px_minmax(180px,240px)_minmax(0,1fr)_110px_130px] divide-x divide-[#E5E2DC] dark:divide-[#36332F]",
      )}
      data-testid="assembly-summary"
    >
      {isMobile ? (
        // Phone (frame E): a stacked label / value list.
        [
          ["Unit", editing ? null : d.unitType],
          ["Rate", `${assemblyMoney(perUnitExTax)} / ${d.unitType}${fixedExTax > 0 ? ` + ${assemblyMoney(fixedExTax)}` : ""}`],
          ["Default cost code", editing ? null : (d.costCodeId ? costCodeLabels.get(d.costCodeId) ?? "—" : "—")],
          ["Components", String(componentCount)],
          ["Updated", updated],
        ].map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
            <span className={FAINT}>{label}</span>
            {value != null ? (
              <span className={cn("min-w-0 truncate text-right", label === "Rate" && "font-semibold")}>{value}</span>
            ) : label === "Unit" ? (
              <div className="w-28"><UnitSelect value={d.unitType} units={units} onChange={(u) => update((x) => ({ ...x, unitType: u }))} onManage={manageUnits} testId="select-assembly-unit" /></div>
            ) : (
              <div className="w-48"><CostCodeSelect value={d.costCodeId ?? ""} onValueChange={(v) => update((x) => ({ ...x, costCodeId: v && v !== "none" ? v : null }))} triggerClassName="h-7 text-xs" data-testid="select-assembly-cost-code" /></div>
            )}
          </div>
        ))
      ) : (
        <>
          <SummaryCell label="Unit" testId="summary-unit">
            {editing
              ? <UnitSelect value={d.unitType} units={units} onChange={(u) => update((x) => ({ ...x, unitType: u }))} onManage={manageUnits} testId="select-assembly-unit" />
              : d.unitType}
          </SummaryCell>
          <SummaryCell label="Rate" testId="summary-rate">
            <span className="font-semibold tabular-nums">{assemblyMoney(perUnitExTax)} / {d.unitType}</span>
            {fixedExTax > 0 && <span className="text-muted-foreground"> + {assemblyMoney(fixedExTax)}</span>}
          </SummaryCell>
          <SummaryCell label="Default cost code" testId="summary-cost-code">
            {editing ? (
              <CostCodeSelect
                value={d.costCodeId ?? ""}
                onValueChange={(v) => update((x) => ({ ...x, costCodeId: v && v !== "none" ? v : null }))}
                triggerClassName="h-7 text-xs"
                data-testid="select-assembly-cost-code"
              />
            ) : d.costCodeId ? (costCodeLabels.get(d.costCodeId) ?? "—") : <span className={FAINT}>None</span>}
          </SummaryCell>
          <SummaryCell label="Components" testId="summary-components">{componentCount}</SummaryCell>
          <SummaryCell label="Updated" testId="summary-updated">{updated}</SummaryCell>
        </>
      )}
    </div>
  );

  // ── Inputs ──────────────────────────────────────────────────────────────
  const inputsBlock = (
    <section className={cn("rounded-lg border", HAIR)} data-testid="section-assembly-inputs">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 pt-2.5">
        <div className="text-[13px] font-semibold">Inputs <span className={cn("ml-1 font-normal", FAINT)}>{1 + d.inputs.length}</span></div>
        <div className={cn("text-[11px]", FAINT)}>Values come from the estimate line</div>
      </div>
      {!editing ? (
        <div className="px-3 pb-2.5 pt-1.5 text-xs">
          {!isMobile && (
            <div className={cn("grid grid-cols-[160px_80px_minmax(0,1fr)] gap-3 pb-1 text-[10px] font-medium uppercase tracking-[0.04em]", FAINT)}>
              <span>Name</span><span>Unit</span><span>Used as</span>
            </div>
          )}
          {[
            { key: "qty", label: mainName, unit: d.unitType, use: `Line quantity — every component qty rule is multiplied by ${mainName}` },
            ...d.inputs.map((i) => ({ key: i.key, label: shownInputLabel(i.label), unit: i.unit || "—", use: `Set on the line · default ${i.defaultValue}` })),
          ].map((row) => isMobile ? (
            <div key={row.key} className="border-t border-[#EFECE7] py-1.5 first:border-t-0 dark:border-[#36332F]" data-testid={`input-row-${row.key}`}>
              <div className="font-medium">{row.label}</div>
              <div className="text-muted-foreground">{row.key === "qty" ? "Line quantity" : row.use} · unit {row.unit}</div>
            </div>
          ) : (
            <div key={row.key} className="grid grid-cols-[160px_80px_minmax(0,1fr)] gap-3 border-t border-[#EFECE7] py-1.5 dark:border-[#36332F]" data-testid={`input-row-${row.key}`}>
              <span className="truncate font-medium">{row.label}</span>
              <span className="text-muted-foreground">{row.unit}</span>
              <span className="truncate text-muted-foreground">{row.use}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-1.5 px-3 pb-3 pt-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Input
              value={d.quantityLabel}
              onChange={(e) => update((x) => ({ ...x, quantityLabel: e.target.value }))}
              placeholder="Qty"
              aria-label="Name of the line quantity"
              className="h-7 w-40 px-1.5 text-xs"
              data-testid="input-assembly-quantity-label"
            />
            <span className="w-16 text-muted-foreground">{d.unitType}</span>
            <span className={cn("text-[11px]", FAINT)}>the line's quantity</span>
          </div>
          {d.inputs.map((i, n) => (
            <div key={i.key} className="flex flex-wrap items-center gap-1.5">
              <Input value={i.label} onChange={(e) => updateInput(i.key, { label: e.target.value })} placeholder="e.g. Thickness" aria-label="Input name" className="h-7 w-40 px-1.5 text-xs" data-testid={`input-assembly-input-label-${n}`} />
              <Input value={i.unit ?? ""} onChange={(e) => updateInput(i.key, { unit: e.target.value })} placeholder="m" aria-label="Input unit" className="h-7 w-16 px-1.5 text-xs" data-testid={`input-assembly-input-unit-${n}`} />
              <NumberCell value={i.defaultValue} onCommit={(v) => updateInput(i.key, { defaultValue: v ?? 0 })} className="w-20" aria-label="Default" data-testid={`input-assembly-input-default-${n}`} />
              <button
                type="button"
                className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:text-destructive disabled:opacity-30"
                onClick={() => update((x) => ({ ...x, inputs: x.inputs.filter((y) => y.key !== i.key) }))}
                disabled={usedKeys.has(i.key)}
                title={usedKeys.has(i.key) ? "A recipe uses this input — change the recipe first" : `Remove ${i.label || "input"}`}
                aria-label={`Remove ${i.label || "input"}`}
                data-testid={`button-remove-input-${n}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => update((x) => ({ ...x, inputs: [...x.inputs, { key: newInputKey(), label: "", unit: null, defaultValue: 0 }] }))}
            data-testid="button-add-input"
          >
            <Plus className="h-3.5 w-3.5" />Add input
          </button>
        </div>
      )}
    </section>
  );

  // ── Adding a component (r1b §2) ─────────────────────────────────────────
  // Empty types are hidden, so the type is picked when adding; the group
  // appears as soon as it has a row. From view mode this starts editing.
  const addComponent = (type: string) => {
    if (!editing) setEditing(true);
    update((x) => ({ ...x, components: [...x.components, blankComponent(x.unitType, type)] }));
  };
  const addComponentMenu = (primary = false) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs",
            primary
              ? "bg-primary font-medium text-primary-foreground hover:bg-primary/90"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
          data-testid={primary ? "button-add-first-component" : "button-add-component"}
        >
          <Plus className="h-3.5 w-3.5" />Add component
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {COMPONENT_TYPES.map((t) => (
          <DropdownMenuItem key={t} onClick={() => addComponent(t)} data-testid={`menu-add-component-${t.toLowerCase()}`}>
            {groupLabelOf(t)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const noComponents = d.components.length === 0;
  const componentsEmpty = (
    <div className={cn("flex flex-col items-center gap-2 rounded-lg border px-4 py-8 text-center", HAIR)} data-testid="assembly-components-empty">
      <Layers className={cn("h-5 w-5", FAINT)} />
      <div className="text-[13px] font-medium text-foreground">No components yet</div>
      <div className={cn("max-w-[320px] text-xs", FAINT)}>Add the materials, labour and other costs that one {d.unitType} of this assembly takes.</div>
      {addComponentMenu(true)}
    </div>
  );

  // ── Phone components (frame E): cards, never a sideways-scrolling table ──
  const phoneComponents = noComponents ? componentsEmpty : (
    <div className="space-y-3" data-testid="assembly-component-cards">
      {COMPONENT_TYPES.map((type) => {
        const rows = d.components.filter((c) => ((COMPONENT_TYPES as readonly string[]).includes(c.type) ? c.type : "Material") === type);
        if (rows.length === 0) return null; // r1b §2: empty types take no space
        return (
          <div key={type} className="space-y-1.5">
            <div className="flex items-center justify-between px-1 text-xs font-semibold">
              <span>{groupLabelOf(type)} <span className={cn("font-normal", FAINT)}>{rows.length}</span></span>
              <span className="tabular-nums">{assemblyMoney(assemblyRateBreakdown(rows, d.inputs).perUnitExTax)}</span>
            </div>
            {rows.map((c) => {
              const index = order.get(c.key) ?? 0;
              const { perUnitExTax: each } = componentRate(c, d.inputs);
              return (
                <div key={c.key} className={cn("rounded-lg border bg-card p-2.5 text-xs", HAIR)} data-testid={`card-component-${index}`}>
                  {editing ? (
                    <div className="space-y-1.5">
                      <PriceListItemPicker
                        value={c.name}
                        onChange={(name) => updateComponent(c.key, { name })}
                        onSelect={(item) => pickFromCatalogue(c.key, item)}
                        linked={!!c.priceListItemId}
                        placeholder="Type to search the price list…"
                        className="h-8 text-xs"
                        data-testid={`input-component-name-${index}`}
                      />
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="space-y-0.5"><span className={FAINT}>× {mainName}</span>
                          <NumberCell value={c.qtyFactor} onCommit={(n) => updateComponent(c.key, { qtyFactor: n ?? 0 })} /></label>
                        <label className="space-y-0.5"><span className={FAINT}>Unit</span>
                          <UnitSelect value={c.unitType ?? ""} units={units} onChange={(u) => updateComponent(c.key, { unitType: u })} onManage={manageUnits} /></label>
                        <label className="space-y-0.5"><span className={FAINT}>Unit cost</span>
                          <NumberCell value={(c.unitCostCents ?? 0) / 100} onCommit={(n) => {
                            const cents = dollarsToCents(n ?? 0);
                            updateComponent(c.key, cents === c.unitCostCents ? {} : { unitCostCents: cents, priceListItemId: null });
                          }} /></label>
                        <label className="space-y-0.5"><span className={FAINT}>Type</span>
                          <select value={c.type} onChange={(e) => updateComponent(c.key, { type: e.target.value })} className="h-7 w-full rounded-md border border-input bg-background px-1 text-xs">
                            {COMPONENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                          </select></label>
                        <label className="space-y-0.5"><span className={FAINT}>Waste %</span>
                          <NumberCell value={c.wastagePercent} onCommit={(n) => updateComponent(c.key, { wastagePercent: Math.round(n ?? 0) })} /></label>
                        <label className="space-y-0.5"><span className={FAINT}>Markup %</span>
                          <NumberCell value={c.markupPercent} allowEmpty placeholder="0" onCommit={(n) => updateComponent(c.key, { markupPercent: n })} /></label>
                      </div>
                      <CostCodeSelect value={c.costCodeId ?? ""} onValueChange={(v) => updateComponent(c.key, { costCodeId: v && v !== "none" ? v : null })} placeholder="Assembly default" triggerClassName="h-8 text-xs" />
                      <button type="button" className="flex items-center gap-1 text-destructive" onClick={() => update((x) => ({ ...x, components: x.components.filter((y) => y.key !== c.key) }))}>
                        <Trash2 className="h-3.5 w-3.5" />Remove
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 font-medium text-foreground">{c.name}</span>
                        <span className="flex-shrink-0 font-medium tabular-nums">{assemblyMoney(each)}</span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-3 gap-x-2 gap-y-1">
                        <div><div className={FAINT}>Qty rule</div><div className="truncate">{qtyRuleText(c, labels)}</div></div>
                        <div><div className={FAINT}>Unit</div><div>{c.unitType}</div></div>
                        <div><div className={FAINT}>Unit cost</div><div className="tabular-nums">{assemblyMoney((c.unitCostCents ?? 0) / 100)}</div></div>
                        <div><div className={FAINT}>Waste %</div><div>{pct(c.wastagePercent)}</div></div>
                        <div><div className={FAINT}>Markup %</div><div className={c.markupPercent == null ? FAINT : undefined}>{pct(c.markupPercent)}</div></div>
                        <div className="min-w-0"><div className={FAINT}>Cost code</div><CostCodeText own={c.costCodeId} fallback={d.costCodeId} labels={costCodeLabels} /></div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
            {editing && (
              <button type="button" className="flex h-7 items-center gap-1 px-1 text-xs text-muted-foreground" onClick={() => update((x) => ({ ...x, components: [...x.components, blankComponent(x.unitType, type)] }))}>
                <Plus className="h-3.5 w-3.5" />Add {groupLabelOf(type).toLowerCase()}
              </button>
            )}
          </div>
        );
      })}
      {editing && <div>{addComponentMenu()}</div>}
      <div className={cn("flex items-center justify-between rounded-lg border px-3 py-2 text-[13px] font-semibold", HAIR, TINT)}>
        <span>Total per {d.unitType}</span>
        <span className="tabular-nums">{assemblyMoney(perUnitExTax)} / {d.unitType}</span>
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="page-assembly-detail">
      {toolbar}
      <div className={cn("min-h-0 flex-1 overflow-y-auto overflow-x-hidden", editing && dirty && "pb-14")}>
        <div className={cn("space-y-3", isMobile ? "p-3" : "px-4 py-3")}>
          {editing && (
            <div className={cn("grid gap-2", isMobile ? "grid-cols-1" : "grid-cols-[minmax(0,360px)_minmax(0,1fr)]")}>
              <label className="space-y-1">
                <span className={cn("text-[11px]", FAINT)}>Name</span>
                <Input value={d.name} onChange={(e) => update((x) => ({ ...x, name: e.target.value }))} className="h-8 text-sm" data-testid="input-assembly-name" />
              </label>
              <label className="space-y-1">
                <span className={cn("text-[11px]", FAINT)}>Description (prints on the estimate line)</span>
                <Textarea value={d.description} onChange={(e) => update((x) => ({ ...x, description: e.target.value }))} className="min-h-[32px] text-xs" rows={1} data-testid="input-assembly-description" />
              </label>
            </div>
          )}
          {!editing && d.description && <p className="text-xs text-muted-foreground" data-testid="text-assembly-description">{d.description}</p>}
          {summary}
          {inputsBlock}
          {hasNumberOnlyInputName(labels) && (
            <p className={cn("text-[11px]", FAINT)} data-testid="note-number-input-name">
              An input here is named with a number, so it shows as "Qty". Rename it in Edit to say what it measures.
            </p>
          )}

          <section data-testid="section-assembly-components">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-0.5 pb-1.5">
              <div className="text-[13px] font-semibold">Components <span className={cn("ml-1 font-normal", FAINT)}>{componentCount}</span></div>
              <div className={cn("text-[11px]", FAINT)}>Costs shown per 1 {d.unitType} of assembly · ex GST, before your margin</div>
            </div>
            {isMobile ? phoneComponents : noComponents ? componentsEmpty : (
              <>
              <MoradaDataTable
                rows={d.components as Row[]}
                rowKey={(r) => r.key}
                columns={columns}
                state={tableState}
                groups={groups}
                sorts={sorts}
                totalRow={totalRow}
                rowHeight={editing ? "auto" : 34}
                ownProperties
                onAdd={editing ? (groupKey) => update((x) => ({ ...x, components: [...x.components, blankComponent(x.unitType, groupKey ?? "Material")] })) : undefined}
                addLabel="Add component"
                testId="assembly-components-table"
                emptyState={componentsEmpty}
              />
              {editing && <div className="pt-1.5">{addComponentMenu()}</div>}
              </>
            )}
          </section>
        </div>
      </div>

      {editing && (
        <div
          className={cn("flex flex-shrink-0 items-center gap-2 border-t bg-card px-3 py-2", HAIR, isMobile && "flex-wrap")}
          data-testid="assembly-edit-bar"
        >
          <span className="min-w-0 flex-1 text-xs text-muted-foreground" data-testid="text-edit-bar-status">
            {!dirty
              ? "No changes yet"
              : newVersion
                ? `Unsaved changes · Saving creates Version ${assembly.version + 1}`
                : "Unsaved changes · Name and notes don't change the version"}
            {hasRecipeErrors && <span className="text-destructive"> · Fix the red recipes first</span>}
          </span>
          <button
            type="button"
            className="h-7 rounded-md border border-border px-3 text-xs hover:bg-muted"
            onClick={stopEditing}
            disabled={save.isPending}
            data-testid="button-cancel-assembly"
          >
            Cancel
          </button>
          <button
            type="button"
            className="flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            onClick={() => save.mutate()}
            disabled={!dirty || save.isPending || !d.name.trim() || hasRecipeErrors}
            data-testid="button-save-assembly"
          >
            {save.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
            Save
          </button>
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${assembly.name}?`}
        description="Estimates that already use it keep their lines and prices; they just stop being linked to this assembly. Archive instead if you only want to hide it."
        confirmLabel="Delete"
        destructive
        onConfirm={() => remove.mutate()}
      />
      <ConfirmDialog
        open={leaveProceed !== null}
        onOpenChange={(open) => { if (!open) setLeaveProceed(null); }}
        title="Leave without saving?"
        description="Your changes to this assembly haven't been saved."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => {
          const proceed = leaveProceed;
          setLeaveProceed(null);
          setDirty(false);
          proceed?.();
        }}
      />
    </div>
  );
}
