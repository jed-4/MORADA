/**
 * The "Add line…" row at the bottom of each group (revamp §3.2, frame 1).
 *
 * Typed straight across, like a spreadsheet's next empty row: name → qty →
 * unit → rate. Enter moves along; Enter on the last cell creates the line and
 * the cursor comes back to an empty name, ready for the next one. The name
 * cell is the price-list picker, so picking a catalogue item fills the unit
 * and rate. Pasting a block of rows here makes one line per row (§3.3).
 *
 * It is plain inputs, so ⌘Z / Ctrl+Z is the input's own text undo: the
 * estimate history hook leaves keys alone inside a field, and nothing here
 * listens for Z — undo on this row can never create a line.
 */
import React, { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { PriceListItemPicker, priceListItemToLineFields, type PriceListLookupItem } from "@/components/estimates/PriceListItemPicker";
import { isLineBlock, parseSheetNumber } from "@/components/estimates/pasteLines";
import type { ColumnConfig } from "@/components/estimates/estimateGridRow";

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
}

const blank = { name: "", quantity: "", unitType: "", unitCostExTax: "" };

export function AddLineRow({ groupId, gridTemplate, tableWidth, fluid, visibleCols, units, onCreate, onPasteLines, onFocusRow }: AddLineRowProps) {
  const [values, setValues] = useState<Record<Field, string>>(blank);
  const [picked, setPicked] = useState<{ priceListItemId?: string; costCode?: string }>({});
  const [busy, setBusy] = useState(false);
  // Remounts the name picker after each line so its list state starts fresh.
  const [round, setRound] = useState(0);
  const rowRef = useRef<HTMLDivElement>(null);

  const visibleIds = new Set(visibleCols.map((c) => c.id));
  const fields = ORDER.filter((f) => visibleIds.has(FIELD_COLUMN[f]));
  const lastField = fields[fields.length - 1];
  const lastColId = visibleCols[visibleCols.length - 1]?.id;

  const focusField = (f: Field | undefined) => {
    if (!f) return;
    const el = rowRef.current?.querySelector<HTMLInputElement>(`[data-add-field="${f}"] input, input[data-add-field="${f}"]`);
    el?.focus();
    el?.select();
  };

  const set = (f: Field, v: string) => setValues((prev) => ({ ...prev, [f]: v }));

  const create = async () => {
    const name = values.name.trim();
    if (!name) { focusField("name"); return; }
    if (busy) return;
    setBusy(true);
    try {
      await onCreate(groupId, {
        name,
        quantity: parseSheetNumber(values.quantity) ?? 1,
        unit: values.unitType.trim(),
        unitCostExTax: Math.round((parseSheetNumber(values.unitCostExTax) ?? 0) * 100) / 100,
        ...picked,
      });
      setValues(blank);
      setPicked({});
      setRound((r) => r + 1);
      // Back to the name of the next new line (§3.2).
      requestAnimationFrame(() => focusField("name"));
    } finally {
      setBusy(false);
    }
  };

  const next = (f: Field) => fields[fields.indexOf(f) + 1];

  const onFieldKey = (f: Field) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (f === lastField) void create();
      else focusField(next(f));
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setValues(blank);
      setPicked({});
      (e.target as HTMLInputElement).blur();
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData("text/plain");
    if (!onPasteLines || !isLineBlock(text)) return;
    if (onPasteLines(groupId, text)) e.preventDefault();
  };

  const onPick = (item: PriceListLookupItem) => {
    const f = priceListItemToLineFields(item, { allowedUnits: units });
    setValues((prev) => ({
      ...prev,
      name: f.name,
      unitType: f.unitType ?? prev.unitType,
      unitCostExTax: String(f.unitCostExTax),
    }));
    setPicked({ priceListItemId: f.priceListItemId, ...(f.costCode ? { costCode: f.costCode } : {}) });
  };

  const inputClass =
    "h-full w-full bg-transparent border-0 outline-none text-xs placeholder:text-[#c9c5bf] dark:placeholder:text-muted-foreground/50";

  const cell = (colId: string) => {
    switch (colId) {
      case "item":
        return (
          <div className="h-[30px] px-2 flex items-center min-w-0" data-add-field="name" key={colId}>
            <PriceListItemPicker
              key={round}
              value={values.name}
              onChange={(v) => { set("name", v); if (picked.priceListItemId) setPicked({}); }}
              onSelect={onPick}
              onAccept={(via) => { if (via === "enter" || via === "tab") focusField(next("name")); }}
              onKeyDown={onFieldKey("name")}
              onCancel={() => { setValues(blank); setPicked({}); }}
              hints
              placeholder="Add line…  type a name or pick from price list"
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
                {busy ? "Adding…" : "↵ to add"}
              </span>
            )}
          </div>
        );
    }
  };

  return (
    <div
      ref={rowRef}
      role="row"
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
