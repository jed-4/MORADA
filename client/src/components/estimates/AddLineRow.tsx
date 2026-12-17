/**
 * The "Add line…" row at the bottom of each group (revamp §3.2, frame 1).
 *
 * Round 5 §5: only a name is needed. Type it, press Enter: the line is added
 * (Qty 1, Unit blank or the price-list item's, Rate 0, Waste 0, the
 * estimate's default markup) and the cursor comes back to a fresh name — type,
 * Enter, type, Enter. Qty / Unit / Rate are optional: Tab moves into them and
 * Enter from any of them adds. Esc clears and leaves. The name cell is the
 * price-list picker (↑/↓ + Enter picks and adds). Pasting a block of rows
 * here makes one line per row (§3.3).
 *
 * It is plain inputs, so ⌘Z / Ctrl+Z is the input's own text undo: the
 * estimate history hook leaves keys alone inside a field, and nothing here
 * listens for Z — undo on this row can never create a line.
 */
import React, { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { AddLinePrompt, ADD_LINE_PLACEHOLDER } from "@/components/estimates/AddLineGhost";
import { PriceListItemPicker, priceListItemToLineFields, type PriceListLookupItem } from "@/components/estimates/PriceListItemPicker";
import { isLineBlock, parseSheetNumber } from "@/components/estimates/pasteLines";
import type { ColumnConfig } from "@/components/estimates/estimateGridRow";
import type { AssemblyWithComponents } from "@shared/schema";

export interface AddLineFields {
  name: string;
  quantity: number;
  /** As typed; the page matches it to the estimate's units. */
  unit: string;
  unitCostExTax: number;
  priceListItemId?: string;
  costCode?: string;
}

type Field = "name" | "quantity" | "unitType" | "unitCostExTax";
/** The columns this row types into, in typing order, and where each lives. */
const FIELD_COLUMN: Record<Field, string> = {
  name: "item",
  quantity: "quantity",
  unitType: "unitType",
  unitCostExTax: "unitCostExTax",
};
const ORDER: Field[] = ["name", "quantity", "unitType", "unitCostExTax"];

export interface AddLineRowProps {
  groupId: string;
  gridTemplate: string;
  tableWidth: number;
  /** Stretch with the floating cards (estimate page, round 2 §2). */
  fluid?: boolean;
  visibleCols: ColumnConfig[];
  /** The estimate's unit names (Field Settings), offered as suggestions. */
  units: string[];
  onCreate: (groupId: string, fields: AddLineFields) => Promise<void>;
  /** A block pasted here. Return true when it was taken as lines. */
  onPasteLines?: (groupId: string, text: string) => boolean;
  /** Focus came into the row: the grid drops its cell cursor. */
  onFocusRow?: () => void;
  /**
   * Round 9 §2: rest as the shared "+ Add line" (estimate + estimate items
   * template). Click opens the row with the name focused; Esc, or leaving it
   * empty, puts it back. Hidden on a phone. POs / variations leave it off.
   */
  resting?: boolean;
  /**
   * Assemblies r1 §1: assemblies list first in this row's search; picking one
   * puts it into THIS group, at the foot where the row is. Leave out where a
   * line can't be an assembly (POs, variations).
   */
  onPickAssembly?: (groupId: string, assembly: AssemblyWithComponents) => Promise<void>;
  /** The group's name, for the list's "Inserts into …" note. */
  groupName?: string;
}

const blank = { name: "", quantity: "", unitType: "", unitCostExTax: "" };

export function AddLineRow({ groupId, gridTemplate, tableWidth, fluid, visibleCols, units, onCreate, onPasteLines, onFocusRow, resting, onPickAssembly, groupName }: AddLineRowProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<Field, string>>(blank);
  const [picked, setPicked] = useState<{ priceListItemId?: string; costCode?: string }>({});
  const [busy, setBusy] = useState(false);
  // Remounts the name picker after each line so its list state starts fresh.
  const [round, setRound] = useState(0);
  const rowRef = useRef<HTMLDivElement>(null);

  const visibleIds = new Set(visibleCols.map((c) => c.id));
  const fields = ORDER.filter((f) => visibleIds.has(FIELD_COLUMN[f]));
  const lastColId = visibleCols[visibleCols.length - 1]?.id;

  const focusField = (f: Field | undefined) => {
    if (!f) return;
    const el = rowRef.current?.querySelector<HTMLInputElement>(`[data-add-field="${f}"] input, input[data-add-field="${f}"]`);
    el?.focus();
    el?.select();
  };

  const set = (f: Field, v: string) => setValues((prev) => ({ ...prev, [f]: v }));
  // A price-list pick made by Enter adds in the same keystroke, before React
  // has re-rendered with the picked values — so the pick is handed over here.
  const busyRef = useRef(false);

  const create = async (override?: { values: Record<Field, string>; picked: typeof picked }) => {
    const v = override?.values ?? values;
    const pk = override?.picked ?? picked;
    const name = v.name.trim();
    if (!name) { focusField("name"); return; }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onCreate(groupId, {
        name,
        quantity: parseSheetNumber(v.quantity) ?? 1,
        unit: v.unitType.trim(),
        unitCostExTax: Math.round((parseSheetNumber(v.unitCostExTax) ?? 0) * 100) / 100,
        ...pk,
      });
      setValues(blank);
      setPicked({});
      setRound((r) => r + 1);
      // Back to the name of the next new line (§3.2).
      requestAnimationFrame(() => focusField("name"));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const next = (f: Field) => fields[fields.indexOf(f) + 1];

  const pickAssembly = async (assembly: AssemblyWithComponents) => {
    if (!onPickAssembly || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onPickAssembly(groupId, assembly);
      setValues(blank);
      setPicked({});
      pickRef.current = null;
      setRound((r) => r + 1);
      requestAnimationFrame(() => focusField("name"));
    } catch {
      // The page has said why (a toast); the typed text stays so nothing is lost.
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const onFieldKey = (f: Field) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      // Enter from any cell adds the line (§5). Tab is what moves along.
      e.preventDefault();
      void create();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      clearAndLeave();
    }
  };

  const clearAndLeave = () => {
    setValues(blank);
    setPicked({});
    pickRef.current = null;
    setRound((r) => r + 1);
    (document.activeElement as HTMLElement | null)?.blur();
    if (resting) setOpen(false);
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData("text/plain");
    if (!onPasteLines || !isLineBlock(text)) return;
    if (onPasteLines(groupId, text)) e.preventDefault();
  };

  const pickRef = useRef<{ values: Record<Field, string>; picked: typeof picked } | null>(null);
  const onPick = (item: PriceListLookupItem) => {
    const f = priceListItemToLineFields(item, { allowedUnits: units });
    const nextValues = {
      ...values,
      name: f.name,
      unitType: f.unitType ?? values.unitType,
      unitCostExTax: String(f.unitCostExTax),
    };
    const nextPicked = { priceListItemId: f.priceListItemId, ...(f.costCode ? { costCode: f.costCode } : {}) };
    pickRef.current = { values: nextValues, picked: nextPicked };
    setValues(nextValues);
    setPicked(nextPicked);
  };

  const inputClass =
    "h-full w-full bg-transparent border-0 outline-none text-xs placeholder:text-[#c9c5bf] dark:placeholder:text-muted-foreground/50";

  const cell = (colId: string) => {
    switch (colId) {
      case "item":
        return (
          <div className={`h-[30px] px-2 flex items-center min-w-0${resting ? " shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]" : ""}`} data-add-field="name" key={colId}>
            <PriceListItemPicker
              key={round}
              value={values.name}
              onChange={(v) => { set("name", v); if (picked.priceListItemId) setPicked({}); }}
              onSelect={onPick}
              onSelectAssembly={onPickAssembly ? (a) => void pickAssembly(a) : undefined}
              footerNote={onPickAssembly && groupName ? `Inserts into ${groupName}` : undefined}
              onAccept={(via) => {
                // ↑/↓ + Enter picks and adds; Tab picks and moves on to Qty.
                if (via === "enter") { const p = pickRef.current; pickRef.current = null; void create(p ?? undefined); }
                else focusField(next("name"));
              }}
              onKeyDown={onFieldKey("name")}
              onCancel={clearAndLeave}
              hints
              preHighlight={false}
              placeholder={resting ? ADD_LINE_PLACEHOLDER : `${ADD_LINE_PLACEHOLDER}, or pick from the price list`}
              className="h-full w-full bg-transparent border-0 rounded-none shadow-none px-0 text-xs md:text-xs focus-visible:ring-0 focus-visible:ring-offset-0 placeholder:text-[#aaa6a0] dark:placeholder:text-muted-foreground/70"
              data-testid={`input-add-line-name-${groupId}`}
            />
          </div>
        );
      case "quantity":
        return (
          <div className="h-[30px] px-2 flex items-center" key={colId}>
            <input
              data-add-field="quantity"
              className={`${inputClass} text-right tabular-nums`}
              inputMode="decimal"
              placeholder="Qty"
              value={values.quantity}
              onChange={(e) => set("quantity", e.target.value)}
              onKeyDown={onFieldKey("quantity")}
              onFocus={(e) => e.target.select()}
              data-testid={`input-add-line-qty-${groupId}`}
            />
          </div>
        );
      case "unitType":
        return (
          <div className="h-[30px] px-2 flex items-center" key={colId}>
            <input
              data-add-field="unitType"
              className={inputClass}
              placeholder="Unit"
              list={`add-line-units-${groupId}`}
              value={values.unitType}
              onChange={(e) => set("unitType", e.target.value)}
              onKeyDown={onFieldKey("unitType")}
              onFocus={(e) => e.target.select()}
              data-testid={`input-add-line-unit-${groupId}`}
            />
            <datalist id={`add-line-units-${groupId}`}>
              {units.map((u) => <option key={u} value={u} />)}
            </datalist>
          </div>
        );
      case "unitCostExTax":
        return (
          <div className="h-[30px] px-2 flex items-center border-l border-border" key={colId}>
            <input
              data-add-field="unitCostExTax"
              className={`${inputClass} text-right tabular-nums`}
              inputMode="decimal"
              placeholder="Rate"
              value={values.unitCostExTax}
              onChange={(e) => set("unitCostExTax", e.target.value)}
              onKeyDown={onFieldKey("unitCostExTax")}
              onFocus={(e) => e.target.select()}
              data-testid={`input-add-line-rate-${groupId}`}
            />
          </div>
        );
      default:
        return (
          <div className="h-[30px] px-2 flex items-center justify-end" key={colId}>
            {colId === lastColId && (
              <span className="text-[11px] text-[#c9c5bf] dark:text-muted-foreground/50 whitespace-nowrap">
                {busy ? "Adding…" : "↵ to add · Tab for qty"}
              </span>
            )}
          </div>
        );
    }
  };

  if (resting && isMobile) return null;
  if (resting && !open) {
    // No cell borders; the prompt sits in the Item column.
    const itemIdx = visibleCols.findIndex((c) => c.id === "item");
    return (
      <div
        role="row"
        data-add-line-row=""
        style={{ display: "grid", gridTemplateColumns: gridTemplate, width: fluid ? "100%" : `${tableWidth}px`, minWidth: `${tableWidth}px` }}
        className="h-[30px] bg-card"
        data-testid={`row-add-line-${groupId}`}
      >
        <div role="gridcell" />
        <div role="gridcell" className="flex items-center px-0.5" style={{ gridColumn: `${Math.max(itemIdx, 0) + 2} / span ${Math.max(1, visibleCols.length - Math.max(itemIdx, 0))}` }}>
          <AddLinePrompt
            onOpen={() => { setOpen(true); requestAnimationFrame(() => focusField("name")); }}
            testId={`button-add-line-${groupId}`}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={rowRef}
      role="row"
      onBlur={resting ? (e) => {
        // Left the row with nothing typed: back to "+ Add line" (blanks are never saved).
        if (rowRef.current?.contains(e.relatedTarget as Node)) return;
        if (!values.name.trim() && !values.quantity && !values.unitCostExTax && !busyRef.current) setOpen(false);
      } : undefined}
      onPaste={onPaste}
      onFocus={onFocusRow}
      data-add-line-row=""
      style={{ display: "grid", gridTemplateColumns: gridTemplate, width: fluid ? "100%" : `${tableWidth}px`, minWidth: `${tableWidth}px` }}
      className="h-[30px] border-t border-border bg-card focus-within:bg-primary/[0.04] transition-colors"
      data-testid={`row-add-line-${groupId}`}
    >
      <div className="h-[30px] pl-5 pr-1 flex items-center text-primary" role="gridcell">
        <Plus className="h-3 w-3" />
      </div>
      {visibleCols.map((c) => cell(c.id))}
      <div className="h-[30px]" role="gridcell" />
    </div>
  );
}
