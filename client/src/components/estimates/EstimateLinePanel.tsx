/**
 * The line side panel (revamp §4.3, frame 1): a slim 300px column beside the
 * grid showing the selected line — qty, unit, rate, waste, markup, allowance,
 * cost code, supplier, price-list source, linked POs / RFQs, description,
 * notes, and who last touched it. Edits go through the same PATCH the grid
 * uses, so they land in History and undo like any cell edit.
 *
 * Opens when a line is selected; Esc or ✕ closes it.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { formatDistanceToNow } from "date-fns";
import { FileText, Package, Tag, X } from "lucide-react";
import { formatCents } from "@shared/money";
import { AllowanceToggle, type AllowanceValue } from "@/components/estimates/AllowanceToggle";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import {
  PRICE_SOURCE_LABEL,
  panelMoney,
  parsePanelNumber,
  priceSourceState,
  type PanelLine,
} from "./linePanelModel";

export interface LinePanelLine extends PanelLine {
  name: string;
  groupId?: string | null;
  unitType?: string | null;
  allowance?: string | null;
  costCode?: string | null;
  priceListItemId?: string | null;
  quantityFormula?: string | null;
  assemblyId?: string | null;
  description?: string | null;
  notes?: string | null;
}

export interface LinePanelLink { id: string; number: string; label: string | null; status: string; href: string }

export function EstimateLinePanel({
  line,
  lines,
  groupName,
  taxRate,
  locked,
  lockedReason,
  allowanceLockedReason,
  costCodeLabel,
  supplierName,
  priceSource,
  links,
  lastEdit,
  onSave,
  onCostCode,
  onReviewDrift,
  onBlocked,
  onClose,
}: {
  line: LinePanelLine;
  lines: PanelLine[];
  groupName: string | null;
  taxRate: number | null | undefined;
  locked: boolean;
  lockedReason?: string;
  allowanceLockedReason?: string;
  costCodeLabel: string | null;
  supplierName: string | null;
  priceSource: { listName: string | null; found: boolean; drifted: boolean };
  links: LinePanelLink[];
  lastEdit: { actorName: string | null; createdAt: string } | null;
  onSave: (data: Record<string, unknown>) => void;
  onCostCode: (costCode: string | null) => void;
  onReviewDrift: () => void;
  onBlocked: (reason: string) => void;
  onClose: () => void;
}) {
  const money = panelMoney(line, lines, taxRate);
  const isParent = money.rollup;
  const onTakeoff = !!line.quantityFormula;
  const source = priceSourceState(line.priceListItemId, priceSource.found, priceSource.drifted);
  const unit = line.unitType?.trim() || "";

  // Esc closes it from anywhere on the page — except while typing in a field
  // (Esc there puts the field back) or with a dialog or menu open over it.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input,textarea,select,[contenteditable=true],[role=combobox],[role=listbox],[role=menu],[role=dialog]")) return;
      if (document.querySelector("[role=dialog][data-state=open],[role=menu][data-state=open],[role=listbox]")) return;
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <aside
      className="w-[300px] shrink-0 border-l border-border bg-card overflow-y-auto min-h-0 flex flex-col"
      aria-label="Line details"
      data-testid="estimate-line-panel"
    >
      <div className="px-4 pt-3 pb-3 border-b border-border">
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground truncate flex-1" data-testid="text-panel-group">
            {groupName ?? "Ungrouped"}
          </span>
          <button
            type="button"
            className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-muted text-muted-foreground"
            onClick={onClose}
            aria-label="Close line details"
            title="Close (Esc)"
            data-testid="button-close-line-panel"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <PanelText
          key={`name-${line.id}`}
          value={line.name}
          disabled={locked}
          className="mt-0.5 text-[15px] font-semibold"
          testId="input-panel-name"
          onCommit={(v) => v.trim() && v !== line.name && onSave({ name: v.trim() })}
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold tabular-nums" data-testid="text-panel-amount">
            {formatCents(money.amountCents, { alwaysShowDecimals: true })}
          </span>
          {money.markupCents !== 0 && (
            <span className="rounded bg-[hsl(var(--primary-light))] text-primary px-1.5 py-0.5 text-xs tabular-nums" data-testid="text-panel-markup">
              +{formatCents(money.markupCents, { alwaysShowDecimals: true })} markup
            </span>
          )}
          {isParent && <span className="text-[11px] text-muted-foreground self-center">Sum of sub-items</span>}
        </div>
      </div>

      <dl className="px-4 py-3 grid grid-cols-[92px_1fr] gap-y-1.5 items-center text-[13px] border-b border-border">
        <Field label="Quantity">
          {onTakeoff ? (
            <span className="tabular-nums" title="From the take-off — edit it in the grid">{fmtNum(line.quantity)} <span className="text-[11px] text-muted-foreground">take-off</span></span>
          ) : (
            <PanelNumber key={`q-${line.id}`} value={line.quantity} disabled={locked} allowNegative testId="input-panel-quantity"
              onCommit={(n) => n !== null && n !== Number(line.quantity ?? 0) && onSave({ quantity: n })} />
          )}
        </Field>
        <Field label="Unit">
          <PanelText key={`u-${line.id}`} value={unit} disabled={locked} placeholder="—" testId="input-panel-unit"
            onCommit={(v) => v.trim() !== unit && onSave({ unitType: v.trim() || null })} />
        </Field>
        <Field label="Rate">
          {isParent || line.assemblyId ? (
            <span className="text-muted-foreground" title="An assembly's rate comes from its sub-items">From sub-items</span>
          ) : (
            <span className="flex items-center gap-1">
              <PanelNumber key={`r-${line.id}`} value={line.unitCostExTax} money disabled={locked} allowNegative testId="input-panel-rate"
                onCommit={(n) => n !== null && Math.abs(n - Number(line.unitCostExTax ?? 0)) >= 0.0001 && onSave({ unitCostExTax: n })} />
              {unit && <span className="text-[11px] text-muted-foreground whitespace-nowrap">/ {unit}</span>}
            </span>
          )}
        </Field>
        <Field label="Waste %">
          <PanelNumber key={`w-${line.id}`} value={line.wastagePercent ?? 0} disabled={locked} suffix="%" testId="input-panel-waste"
            onCommit={(n) => n !== null && n !== Number(line.wastagePercent ?? 0) && onSave({ wastagePercent: n })} />
        </Field>
        <Field label="Markup">
          <PanelNumber key={`m-${line.id}`} value={line.markupPercent} disabled={locked} suffix="%" blankIsNull placeholder="Estimate default" testId="input-panel-markup"
            onCommit={(n) => n !== (line.markupPercent ?? null) && onSave({ markupPercent: n })} />
        </Field>
        <Field label="Allowance">
          <span className="flex items-center gap-2">
            <AllowanceToggle
              value={line.allowance}
              lockedReason={locked ? allowanceLockedReason ?? lockedReason : undefined}
              onBlocked={onBlocked}
              testId="button-panel-allowance"
              onChange={(next: AllowanceValue) => next !== (line.allowance || "None") && onSave({ allowance: next })}
            />
            <span className="text-[11px] text-muted-foreground">
              {line.allowance === "Prime Cost" ? "Prime cost" : line.allowance === "Provisional Sum" ? "Provisional sum" : ""}
            </span>
          </span>
        </Field>
        <Field label="Cost code">
          {/* Codable even when locked — coding isn't changing the price (same as the grid). */}
          <CostCodeSelect
            value={line.costCode ?? ""}
            onValueChange={(v) => (v || null) !== (line.costCode || null) && onCostCode(v || null)}
            placeholder={costCodeLabel ?? "None"}
            triggerClassName="h-7 px-1.5 text-[13px] border-0 shadow-none bg-transparent hover:bg-muted/60"
            data-testid="select-panel-cost-code"
          />
        </Field>
        <Field label="Supplier">
          {supplierName ? (
            <span className="flex items-center gap-1.5 truncate" data-testid="text-panel-supplier"><Package className="w-3.5 h-3.5 text-muted-foreground shrink-0" />{supplierName}</span>
          ) : <span className="text-muted-foreground">—</span>}
        </Field>
        <Field label="Price list">
          {source === "none" ? (
            <span className="text-muted-foreground">Typed in</span>
          ) : (
            <span className="flex items-center gap-1.5 min-w-0">
              <Tag className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              <span className="truncate">{priceSource.listName ?? "Price list"}</span>
              <button
                type="button"
                onClick={source === "out_of_date" ? onReviewDrift : undefined}
                className={`shrink-0 rounded px-1.5 py-px text-[11px] font-medium ${
                  source === "in_sync" ? "bg-status-success-bg text-status-success cursor-default"
                  : source === "out_of_date" ? "bg-status-warning-bg text-status-warning hover:underline"
                  : "bg-muted text-muted-foreground cursor-default"}`}
                title={source === "out_of_date" ? "The price list has a different price — click to review" : undefined}
                data-testid="badge-panel-price-source"
              >
                {PRICE_SOURCE_LABEL[source]}
              </button>
            </span>
          )}
        </Field>
        <Field label="PO / RFQ">
          {links.length === 0 ? <span className="text-muted-foreground">—</span> : (
            <span className="flex flex-col gap-0.5 min-w-0">
              {links.map((l) => (
                <Link key={l.id} href={l.href} className="flex items-center gap-1.5 text-primary hover:underline truncate" data-testid={`link-panel-${l.number}`}>
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{l.number}{l.label ? ` · ${l.label}` : ""}</span>
                </Link>
              ))}
            </span>
          )}
        </Field>
      </dl>

      <PanelArea key={`d-${line.id}`} label="Description / scope" value={line.description ?? ""} disabled={locked} testId="input-panel-description"
        onCommit={(v) => v !== (line.description ?? "") && onSave({ description: v })} />
      <PanelArea key={`n-${line.id}`} label="Notes" value={line.notes ?? ""} disabled={locked} testId="input-panel-notes"
        onCommit={(v) => v !== (line.notes ?? "") && onSave({ notes: v })} />

      {lastEdit && (
        <p className="px-4 py-3 text-[11px] text-muted-foreground" data-testid="text-panel-last-edit">
          Last edited{lastEdit.actorName ? ` by ${lastEdit.actorName}` : ""} · {formatDistanceToNow(new Date(lastEdit.createdAt), { addSuffix: true })}
        </p>
      )}
    </aside>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground text-[12px]">{label}</dt>
      <dd className="min-w-0 min-h-7 flex items-center">{children}</dd>
    </>
  );
}

function fmtNum(n: number | null | undefined) {
  const v = Number(n ?? 0);
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(4)));
}

const inputBase =
  "w-full h-7 rounded px-1.5 bg-transparent hover:bg-muted/60 focus:bg-background focus:outline-none focus:ring-1 focus:ring-primary/40 disabled:hover:bg-transparent disabled:cursor-not-allowed";

/** Text that saves on Enter or blur; Esc puts it back. */
function PanelText({ value, onCommit, disabled, placeholder, className, testId }: {
  value: string; onCommit: (v: string) => void; disabled?: boolean; placeholder?: string; className?: string; testId: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const skip = useRef(false);
  return (
    <input
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      className={`${inputBase} ${className ?? ""}`}
      data-testid={testId}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") { e.stopPropagation(); skip.current = true; setDraft(value); (e.target as HTMLInputElement).blur(); }
      }}
      onBlur={() => { if (skip.current) { skip.current = false; return; } onCommit(draft); }}
    />
  );
}

/** A number that saves on Enter or blur; a bad value puts the old one back. */
function PanelNumber({ value, onCommit, disabled, money, suffix, blankIsNull, allowNegative, placeholder, testId }: {
  value: number | null | undefined; onCommit: (n: number | null) => void; disabled?: boolean; money?: boolean;
  suffix?: string; blankIsNull?: boolean; allowNegative?: boolean; placeholder?: string; testId: string;
}) {
  const shown = value === null || value === undefined ? "" : money ? Number(value).toFixed(2) : fmtNum(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const skip = useRef(false);
  return (
    <span className="flex items-center gap-0.5 w-full">
      {money && <span className="text-muted-foreground">$</span>}
      <input
        inputMode="decimal"
        value={draft}
        disabled={disabled}
        placeholder={placeholder}
        className={`${inputBase} tabular-nums`}
        data-testid={testId}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") { e.stopPropagation(); skip.current = true; setDraft(shown); (e.target as HTMLInputElement).blur(); }
        }}
        onBlur={() => {
          if (skip.current) { skip.current = false; return; }
          if (draft === shown) return;
          const parsed = parsePanelNumber(draft, { blankIsNull, allowNegative });
          if (!parsed.ok) { setDraft(shown); return; }
          onCommit(parsed.value);
        }}
      />
      {suffix && draft !== "" && <span className="text-muted-foreground">{suffix}</span>}
    </span>
  );
}

function PanelArea({ label, value, onCommit, disabled, testId }: {
  label: string; value: string; onCommit: (v: string) => void; disabled?: boolean; testId: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const skip = useRef(false);
  return (
    <div className="px-4 py-3 border-b border-border">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground mb-1.5">{label}</div>
      <textarea
        value={draft}
        disabled={disabled}
        rows={3}
        placeholder={disabled ? "" : "Add…"}
        className="w-full resize-y rounded border border-border bg-muted/30 px-2 py-1.5 text-[13px] leading-snug focus:outline-none focus:ring-1 focus:ring-primary/40 disabled:cursor-not-allowed"
        data-testid={testId}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); skip.current = true; setDraft(value); (e.target as HTMLTextAreaElement).blur(); } }}
        onBlur={() => { if (skip.current) { skip.current = false; return; } onCommit(draft); }}
      />
    </div>
  );
}
