/**
 * The side panel — the ONLY place a line or a group is edited in full
 * (revamp round 2 §6; frame 168-2709). The centre edit modal is gone: row
 * click, double click, Enter, row ⋮ → Edit, group ⋮ → Edit Group and ?line=
 * deep links all open this.
 *
 * Line: qty, unit, rate, waste, markup, allowance (3-way), cost code,
 * supplier, price-list source, PO / RFQ, then the details the modal used to
 * hold (group, type, status, labour hours, proposal, shown as, RFQ, selection,
 * attachment), description, notes and who last touched it.
 * Group: name, parent, status, default cost code, description.
 *
 * Every field saves on blur / Enter through the same PATCH the grid uses, so
 * edits land in History and undo like a cell edit. The header says Saving… /
 * Saved; a failed save says so and KEEPS what was typed (the optimistic cache
 * rolls back, the field does not).
 *
 * Esc or ✕ closes it. On a phone-width window it fills the screen with a back
 * arrow (the phone view itself stays read-only — see EstimatePhoneView).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { DescriptionEditor } from "./DescriptionEditor";
import { cn } from "@/lib/utils";
import { Link } from "wouter";
import { formatDistanceToNow } from "date-fns";
import { ArrowLeft, FileText, Lock, Package, Tag, X } from "lucide-react";
import { formatCents } from "@shared/money";
import { AllowanceToggle, type AllowanceValue } from "@/components/estimates/AllowanceToggle";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  PRICE_SOURCE_LABEL,
  panelMoney,
  parsePanelNumber,
  priceSourceState,
  type PanelLine,
} from "./linePanelModel";
import { LINE_TYPE_OPTIONS, SHOWN_AS_OPTIONS, TOP_LEVEL, panelSaveLabel, type PanelSaveState } from "./panelModel";

export interface LinePanelLine extends PanelLine {
  name: string;
  groupId?: string | null;
  parentItemId?: string | null;
  unitType?: string | null;
  allowance?: string | null;
  costCode?: string | null;
  priceListItemId?: string | null;
  quantityFormula?: string | null;
  assemblyId?: string | null;
  description?: string | null;
  notes?: string | null;
  type?: string | null;
  status?: string | null;
  trackLabourHours?: boolean | null;
  proposalVisible?: boolean | null;
  shownAs?: string | null;
  requestForQuote?: boolean | null;
  isSelection?: boolean | null;
  attachmentUrl?: string | null;
}

export interface LinePanelLink { id: string; number: string; label: string | null; status: string; href: string }
export interface PanelGroupOption { id: string; label: string; depth: number }
export interface PanelStatusOption { key: string; name: string }
/**
 * Panel fields a caller can leave out (round 9: the estimate items TEMPLATE
 * has no supplier, POs, notes thread, workflow status, labour tracking, RFQ,
 * selection or attachment). The estimate page passes none, so it is unchanged.
 */
export type LinePanelOmittableField =
  | "supplier" | "links" | "notes" | "status" | "trackLabourHours"
  | "requestForQuote" | "isSelection" | "attachment";

/** Returns false when the save failed, so the field keeps what was typed. */
export type PanelSave = (data: Record<string, unknown>) => Promise<boolean>;

/** Tracks the panel's last save for the header indicator. */
export function usePanelSave(save: PanelSave) {
  const [state, setState] = useState<PanelSaveState>("idle");
  const inFlight = useRef(0);
  const run = useCallback(async (data: Record<string, unknown>) => {
    inFlight.current += 1;
    setState("saving");
    const ok = await save(data).catch(() => false);
    inFlight.current -= 1;
    if (!ok) setState("error");
    else if (inFlight.current === 0) setState("saved");
    return ok;
  }, [save]);
  return { state, save: run };
}

// ───────────────────────────── shell ─────────────────────────────

/**
 * r10: the side panels are an overlay drawer on the right edge — the table
 * behind never moves or reflows when one opens or closes. No backdrop: the
 * table still scrolls and takes clicks. The parent must be `relative`. Full
 * screen on a phone, as before.
 */
export function panelOverlayClass(width: string = "w-[340px]") {
  return cn(
    "absolute right-0 top-0 bottom-0 z-30 max-w-full flex flex-col min-h-0 overflow-y-auto",
    width,
    "border-l border-[#E5E2DC] bg-card shadow-[-8px_0_24px_-12px_rgba(44,40,37,0.18)]",
    "dark:border-[#36332F] dark:bg-[#282623] dark:shadow-[-8px_0_24px_-12px_rgba(0,0,0,0.5)]",
    "max-[640px]:fixed max-[640px]:inset-0 max-[640px]:z-50 max-[640px]:w-full max-[640px]:border-l-0 max-[640px]:shadow-none",
  );
}

export function PanelShell({ label, testId, kicker, onClose, onClickAway, saveState, readOnlyReason, head, children, className }: {
  label: string; testId: string; kicker: ReactNode; onClose: () => void;
  /** Replaces the default overlay drawer (panelOverlayClass()). */
  className?: string;
  /** A press outside the panel (round 5 §7). Defaults to onClose. */
  onClickAway?: () => void;
  saveState: PanelSaveState;
  readOnlyReason?: string; head: ReactNode; children: ReactNode;
}) {
  // Round 5 §7: a press anywhere outside closes it — another row, a blank
  // area, the header, the summary bar. Not a press inside a menu, popover,
  // dialog or list the panel opened (they're portalled outside it). A field
  // being typed in is blurred first, so its own commit-on-blur saves the
  // typing before the panel goes.
  const asideRef = useRef<HTMLElement>(null);
  const awayRef = useRef(onClickAway ?? onClose);
  awayRef.current = onClickAway ?? onClose;
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || !asideRef.current || asideRef.current.contains(t)) return;
      if (t.closest?.("[data-radix-popper-content-wrapper],[role=dialog],[role=menu],[role=listbox],[data-panel-keep-open]")) return;
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && asideRef.current.contains(active)) active.blur();
      awayRef.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);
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
  const saveLabel = panelSaveLabel(saveState);

  return (
    <aside
      ref={asideRef}
      className={className ?? panelOverlayClass()}
      aria-label={label}
      data-testid={testId}
    >
      <div className="px-4 pt-3 pb-3 border-b border-[#EFECE7] dark:border-[#36332F]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="hidden max-[640px]:inline-flex h-7 w-7 -ml-1.5 items-center justify-center rounded hover:bg-muted text-muted-foreground"
            onClick={onClose}
            aria-label="Back"
            data-testid="button-back-panel"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="text-[11px] text-muted-foreground truncate flex-1" data-testid="text-panel-group">{kicker}</span>
          {saveLabel && (
            <span
              className={`flex items-center gap-1 text-[11px] whitespace-nowrap ${saveState === "error" ? "text-destructive" : "text-muted-foreground"}`}
              role="status"
              data-testid="text-panel-save-state"
            >
              {saveState !== "error" && (
                <span className={`h-1.5 w-1.5 rounded-full ${saveState === "saving" ? "bg-muted-foreground/60 animate-pulse" : "bg-[#3B8160]"}`} />
              )}
              {saveLabel}
            </span>
          )}
          <button
            type="button"
            className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-muted text-muted-foreground max-[640px]:hidden"
            onClick={onClose}
            aria-label="Close panel"
            title="Close (Esc)"
            data-testid="button-close-line-panel"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        {readOnlyReason && (
          <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground" data-testid="text-panel-read-only">
            <Lock className="h-3 w-3 shrink-0" />
            {readOnlyReason}
          </p>
        )}
        {head}
      </div>
      {children}
    </aside>
  );
}

// ───────────────────────────── line ─────────────────────────────

export function EstimateLinePanel({
  line,
  lines,
  groupName,
  taxRate,
  locked,
  lockedReason,
  allowanceLockedReason,
  costCodeLocked,
  costCodeLabel,
  supplierName,
  priceSource,
  links,
  lastEdit,
  groupOptions,
  statusOptions,
  onSave,
  onMoveToGroup,
  onCostCode,
  onReviewDrift,
  onBlocked,
  onClose,
  onClickAway,
  omitFields,
  typeOptions,
}: {
  line: LinePanelLine;
  lines: PanelLine[];
  groupName: string | null;
  taxRate: number | null | undefined;
  locked: boolean;
  lockedReason?: string;
  allowanceLockedReason?: string;
  /** Cost codes stay editable on a locked estimate, but not an archived one. */
  costCodeLocked?: boolean;
  costCodeLabel: string | null;
  supplierName: string | null;
  priceSource: { listName: string | null; found: boolean; drifted: boolean };
  links: LinePanelLink[];
  lastEdit: { actorName: string | null; createdAt: string } | null;
  groupOptions: PanelGroupOption[];
  statusOptions: PanelStatusOption[];
  onSave: PanelSave;
  onMoveToGroup: (groupId: string | null) => void;
  onCostCode: (costCode: string | null) => void;
  onReviewDrift: () => void;
  onBlocked: (reason: string) => void;
  onClose: () => void;
  onClickAway?: () => void;
  /** Optional: fields to leave out. Default none (the estimate page). */
  omitFields?: LinePanelOmittableField[];
  /**
   * Optional: the Type choices, as the caller stores them. Default the
   * estimate's (material / labour / equipment).
   */
  typeOptions?: Array<{ value: string; label: string }>;
}) {
  const { state, save } = usePanelSave(onSave);
  const omit = new Set<LinePanelOmittableField>(omitFields ?? []);
  const types = typeOptions ?? LINE_TYPE_OPTIONS;
  const defaultType = types[0]?.value ?? "material";
  const money = panelMoney(line, lines, taxRate);
  const isParent = money.rollup;
  const isComponent = !!line.parentItemId;
  const onTakeoff = !!line.quantityFormula;
  const source = priceSourceState(line.priceListItemId, priceSource.found, priceSource.drifted);
  const unit = line.unitType?.trim() || "";
  const status = line.status || "pending";
  const knownStatus = statusOptions.some((o) => o.key === status);

  return (
    <PanelShell
      label="Line details"
      testId="estimate-line-panel"
      kicker={groupName ?? "Ungrouped"}
      onClose={onClose}
      onClickAway={onClickAway}
      saveState={state}
      readOnlyReason={locked ? lockedReason : undefined}
      head={
        <>
          <PanelText
            key={`name-${line.id}`}
            value={line.name}
            disabled={locked}
            className="mt-0.5 text-[15px] font-semibold"
            testId="input-panel-name"
            onCommit={(v) => !!v.trim() && v !== line.name && save({ name: v.trim() })}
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
        </>
      }
    >
      <dl className="px-4 py-3 grid grid-cols-[92px_1fr] gap-y-1.5 items-center text-[13px] border-b border-[#EFECE7] dark:border-[#36332F]">
        <Field label="Quantity">
          {onTakeoff ? (
            <span className="tabular-nums" title="From the take-off — edit it in the grid">{fmtNum(line.quantity)} <span className="text-[11px] text-muted-foreground">take-off</span></span>
          ) : (
            <PanelNumber key={`q-${line.id}`} value={line.quantity} disabled={locked} allowNegative testId="input-panel-quantity"
              onCommit={(n) => n !== null && n !== Number(line.quantity ?? 0) && save({ quantity: n })} />
          )}
        </Field>
        <Field label="Unit">
          <PanelText key={`u-${line.id}`} value={unit} disabled={locked} placeholder="—" testId="input-panel-unit"
            onCommit={(v) => v.trim() !== unit && save({ unitType: v.trim() || null })} />
        </Field>
        <Field label="Rate">
          {isParent || line.assemblyId ? (
            <span className="text-muted-foreground" title="An assembly's rate comes from its sub-items">From sub-items</span>
          ) : (
            <span className="flex items-center gap-1">
              <PanelNumber key={`r-${line.id}`} value={line.unitCostExTax} money disabled={locked} allowNegative testId="input-panel-rate"
                onCommit={(n) => n !== null && Math.abs(n - Number(line.unitCostExTax ?? 0)) >= 0.0001 && save({ unitCostExTax: n })} />
              {unit && <span className="text-[11px] text-muted-foreground whitespace-nowrap">/ {unit}</span>}
            </span>
          )}
        </Field>
        <Field label="Waste %">
          <PanelNumber key={`w-${line.id}`} value={line.wastagePercent ?? 0} disabled={locked} suffix="%" testId="input-panel-waste"
            onCommit={(n) => n !== null && n !== Number(line.wastagePercent ?? 0) && save({ wastagePercent: n })} />
        </Field>
        <Field label="Markup">
          {line.assemblyId ? (
            <span className="text-muted-foreground" title="Each sub-item carries its own markup">On sub-items</span>
          ) : (
            <PanelNumber key={`m-${line.id}`} value={line.markupPercent} disabled={locked} suffix="%" blankIsNull placeholder="Estimate default" testId="input-panel-markup"
              onCommit={(n) => n !== (line.markupPercent ?? null) && save({ markupPercent: n })} />
          )}
        </Field>
        <Field label="Allowance">
          <span className="flex items-center gap-2">
            <AllowanceToggle
              value={line.allowance}
              lockedReason={locked ? allowanceLockedReason ?? lockedReason : undefined}
              onBlocked={onBlocked}
              testId="button-panel-allowance"
              onChange={(next: AllowanceValue) => { if (next !== (line.allowance || "None")) void save({ allowance: next }); }}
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
            disabled={costCodeLocked}
            triggerClassName="h-7 px-1.5 text-[13px] border-0 shadow-none bg-transparent hover:bg-muted/60"
            data-testid="select-panel-cost-code"
          />
        </Field>
        {!omit.has("supplier") && (
        <Field label="Supplier">
          {supplierName ? (
            <span className="flex items-center gap-1.5 truncate" data-testid="text-panel-supplier"><Package className="w-3.5 h-3.5 text-muted-foreground shrink-0" />{supplierName}</span>
          ) : <span className="text-muted-foreground">—</span>}
        </Field>
        )}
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
        {!omit.has("links") && (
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
        )}
      </dl>

      <PanelRichArea key={`d-${line.id}`} label="Description / scope" value={line.description ?? ""} disabled={locked} testId="input-panel-description"
        onCommit={(v) => v !== (line.description ?? "") && save({ description: v })} />
      {!omit.has("notes") && (
      <PanelArea key={`n-${line.id}`} label="Notes" value={line.notes ?? ""} disabled={locked} testId="input-panel-notes"
        onCommit={(v) => v !== (line.notes ?? "") && save({ notes: v })} />
      )}

      {/* What the old centre modal also held. */}
      <div className="px-4 py-3 border-b border-[#EFECE7] dark:border-[#36332F]">
        <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground mb-1.5">Details</div>
        <dl className="grid grid-cols-[92px_1fr] gap-y-1.5 items-center text-[13px]">
          {!isComponent && (
            <Field label="Group">
              <PanelSelect
                value={line.groupId ?? TOP_LEVEL}
                disabled={locked}
                testId="select-panel-group"
                onChange={(v) => { const next = v === TOP_LEVEL ? null : v; if (next !== (line.groupId ?? null)) onMoveToGroup(next); }}
                options={[{ value: TOP_LEVEL, label: "Ungrouped" }, ...groupOptions.map((g) => ({ value: g.id, label: `${"  ".repeat(g.depth)}${g.label}` }))]}
              />
            </Field>
          )}
          <Field label="Type">
            <PanelSelect
              value={line.type || defaultType}
              disabled={locked}
              testId="select-panel-type"
              onChange={(v) => { if (v !== (line.type || defaultType)) void save(v === "labour" || omit.has("trackLabourHours") ? { type: v } : { type: v, trackLabourHours: false }); }}
              options={types}
            />
          </Field>
          {!omit.has("status") && (
          <Field label="Status">
            <PanelSelect
              value={status}
              disabled={locked}
              testId="select-panel-status"
              onChange={(v) => { if (v !== status) void save({ status: v }); }}
              options={[
                ...(knownStatus ? [] : [{ value: status, label: status }]),
                ...statusOptions.map((o) => ({ value: o.key, label: o.name })),
              ]}
            />
          </Field>
          )}
          {line.type === "labour" && !omit.has("trackLabourHours") && (
            <Field label="Labour hours">
              <PanelCheck checked={!!line.trackLabourHours} disabled={locked} testId="check-panel-track-hours" label="Track against timesheets"
                onChange={(v) => void save({ trackLabourHours: v })} />
            </Field>
          )}
          <Field label="In proposal">
            <span className="flex items-center gap-2">
              <Switch
                checked={line.proposalVisible !== false}
                disabled={locked}
                onCheckedChange={(v) => void save({ proposalVisible: v })}
                data-testid="switch-panel-proposal-visible"
              />
              <span className="text-[11px] text-muted-foreground">{line.proposalVisible !== false ? "Shown" : "Hidden"}</span>
            </span>
          </Field>
          <Field label="Shown as">
            <PanelSelect
              value={line.shownAs || "price"}
              disabled={locked}
              testId="select-panel-shown-as"
              onChange={(v) => { if (v !== (line.shownAs || "price")) void save({ shownAs: v }); }}
              options={SHOWN_AS_OPTIONS}
            />
          </Field>
          {!omit.has("requestForQuote") && (
          <Field label="Quote">
            <PanelCheck checked={!!line.requestForQuote} disabled={locked} testId="check-panel-rfq" label="Request for quote"
              onChange={(v) => void save({ requestForQuote: v })} />
          </Field>
          )}
          {!omit.has("isSelection") && (
          <Field label="Selection">
            <PanelCheck checked={!!line.isSelection} disabled={locked} testId="check-panel-selection" label="Link to Selections"
              onChange={(v) => void save({ isSelection: v })} />
          </Field>
          )}
          {!omit.has("attachment") && (
          <Field label="Attachment">
            <PanelText key={`a-${line.id}`} value={line.attachmentUrl ?? ""} disabled={locked} placeholder="Paste a link" testId="input-panel-attachment"
              onCommit={(v) => v.trim() !== (line.attachmentUrl ?? "") && save({ attachmentUrl: v.trim() })} />
          </Field>
          )}
        </dl>
      </div>

      {lastEdit && (
        <p className="px-4 py-3 text-[11px] text-muted-foreground" data-testid="text-panel-last-edit">
          Last edited{lastEdit.actorName ? ` by ${lastEdit.actorName}` : ""} · {formatDistanceToNow(new Date(lastEdit.createdAt), { addSuffix: true })}
        </p>
      )}
    </PanelShell>
  );
}

// ───────────────────────────── group ─────────────────────────────

export interface GroupPanelGroup {
  id: string;
  name: string;
  parentGroupId?: string | null;
  description?: string | null;
  defaultCostCode?: string | null;
  status?: string | null;
}

export function EstimateGroupPanel({
  group,
  parentName,
  countLabel,
  amountCents,
  locked,
  lockedReason,
  parentOptions,
  statusOptions,
  onSave,
  onMoveToParent,
  onClose,
}: {
  group: GroupPanelGroup;
  parentName: string | null;
  countLabel: string;
  amountCents: number;
  locked: boolean;
  lockedReason?: string;
  /** Groups it may move under — never itself or one of its own descendants. */
  parentOptions: PanelGroupOption[];
  statusOptions: PanelStatusOption[];
  onSave: PanelSave;
  onMoveToParent: (parentId: string | null) => void;
  onClose: () => void;
}) {
  const { state, save } = usePanelSave(onSave);
  const status = group.status || "";
  return (
    <PanelShell
      label="Group details"
      testId="estimate-group-panel"
      kicker={parentName ? `Group in ${parentName}` : "Group"}
      onClose={onClose}
      saveState={state}
      readOnlyReason={locked ? lockedReason : undefined}
      head={
        <>
          <PanelText
            key={`gname-${group.id}`}
            value={group.name}
            disabled={locked}
            className="mt-0.5 text-[15px] font-semibold"
            testId="input-panel-group-name"
            onCommit={(v) => !!v.trim() && v !== group.name && save({ name: v.trim() })}
          />
          <div className="mt-2 flex flex-wrap gap-1.5 items-center">
            <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold tabular-nums" data-testid="text-panel-group-amount">
              {formatCents(amountCents, { alwaysShowDecimals: true })}
            </span>
            <span className="text-[11px] text-muted-foreground">{countLabel}</span>
          </div>
        </>
      }
    >
      <dl className="px-4 py-3 grid grid-cols-[92px_1fr] gap-y-1.5 items-center text-[13px] border-b border-[#EFECE7] dark:border-[#36332F]">
        <Field label="Parent">
          <PanelSelect
            value={group.parentGroupId ?? TOP_LEVEL}
            disabled={locked}
            testId="select-panel-group-parent"
            onChange={(v) => { const next = v === TOP_LEVEL ? null : v; if (next !== (group.parentGroupId ?? null)) onMoveToParent(next); }}
            options={[{ value: TOP_LEVEL, label: "Top level" }, ...parentOptions.map((g) => ({ value: g.id, label: `${"  ".repeat(g.depth)}${g.label}` }))]}
          />
        </Field>
        {statusOptions.length > 0 && (
          <Field label="Status">
            <PanelSelect
              value={status || statusOptions[0].key}
              disabled={locked}
              testId="select-panel-group-status"
              onChange={(v) => { if (v !== status) void save({ status: v }); }}
              options={statusOptions.map((o) => ({ value: o.key, label: o.name }))}
            />
          </Field>
        )}
        <Field label="Cost code">
          <CostCodeSelect
            value={group.defaultCostCode ?? ""}
            onValueChange={(v) => { if ((v || null) !== (group.defaultCostCode || null)) void save({ defaultCostCode: v || null }); }}
            placeholder="None"
            disabled={locked}
            triggerClassName="h-7 px-1.5 text-[13px] border-0 shadow-none bg-transparent hover:bg-muted/60"
            data-testid="select-panel-group-cost-code"
          />
        </Field>
      </dl>
      {/* Round 6 §4–5: the same rich-text editor as a line's description and
          the group Description cell — formatted text, never raw HTML. */}
      <div className="px-4 py-3 border-b border-[#EFECE7] dark:border-[#36332F]">
        <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Description / scope</div>
        <DescriptionEditor
          key={group.id}
          value={group.description ?? ""}
          disabled={locked}
          onCommit={(html) => void save({ description: html || null })}
          testId="panel-group-description"
        />
      </div>
    </PanelShell>
  );
}

// ───────────────────────────── fields ─────────────────────────────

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
const failedRing = " ring-1 ring-destructive/60";

/** A commit returns a save promise, or false / undefined when nothing changed. */
type Commit<T> = (v: T) => Promise<boolean> | false | undefined | void;

/**
 * A field's typed value, kept through a failed save: the cache rolls back to
 * the old value, but the field holds what was typed (and shows red) until the
 * next try saves it.
 */
function useHeldDraft(value: string) {
  const [draft, setDraft] = useState(value);
  const [failed, setFailed] = useState(false);
  const held = useRef(false);
  useEffect(() => { if (!held.current) setDraft(value); }, [value]);
  const commit = async (r: ReturnType<Commit<any>>) => {
    if (!r || typeof (r as Promise<boolean>).then !== "function") { setFailed(false); return; }
    held.current = true;
    const ok = await r;
    held.current = !ok;
    setFailed(!ok);
  };
  return { draft, setDraft, failed, commit };
}

/** Text that saves on Enter or blur; Esc puts it back. */
function PanelText({ value, onCommit, disabled, placeholder, className, testId }: {
  value: string; onCommit: Commit<string>; disabled?: boolean; placeholder?: string; className?: string; testId: string;
}) {
  const { draft, setDraft, failed, commit } = useHeldDraft(value);
  const skip = useRef(false);
  return (
    <input
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      className={`${inputBase} ${className ?? ""}${failed ? failedRing : ""}`}
      data-testid={testId}
      aria-invalid={failed || undefined}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") { e.stopPropagation(); skip.current = true; setDraft(value); (e.target as HTMLInputElement).blur(); }
      }}
      onBlur={() => { if (skip.current) { skip.current = false; return; } void commit(onCommit(draft)); }}
    />
  );
}

/** A number that saves on Enter or blur; a bad value puts the old one back. */
function PanelNumber({ value, onCommit, disabled, money, suffix, blankIsNull, allowNegative, placeholder, testId }: {
  value: number | null | undefined; onCommit: Commit<number | null>; disabled?: boolean; money?: boolean;
  suffix?: string; blankIsNull?: boolean; allowNegative?: boolean; placeholder?: string; testId: string;
}) {
  const shown = value === null || value === undefined ? "" : money ? Number(value).toFixed(2) : fmtNum(value);
  const { draft, setDraft, failed, commit } = useHeldDraft(shown);
  const skip = useRef(false);
  return (
    <span className="flex items-center gap-0.5 w-full">
      {money && <span className="text-muted-foreground">$</span>}
      <input
        inputMode="decimal"
        value={draft}
        disabled={disabled}
        placeholder={placeholder}
        className={`${inputBase} tabular-nums${failed ? failedRing : ""}`}
        data-testid={testId}
        aria-invalid={failed || undefined}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") { e.stopPropagation(); skip.current = true; setDraft(shown); (e.target as HTMLInputElement).blur(); }
        }}
        onBlur={() => {
          if (skip.current) { skip.current = false; return; }
          if (draft === shown && !failed) return;
          const parsed = parsePanelNumber(draft, { blankIsNull, allowNegative });
          if (!parsed.ok) { setDraft(shown); return; }
          void commit(onCommit(parsed.value));
        }}
      />
      {suffix && draft !== "" && <span className="text-muted-foreground">{suffix}</span>}
    </span>
  );
}

function PanelArea({ label, value, onCommit, disabled, testId }: {
  label: string; value: string; onCommit: Commit<string>; disabled?: boolean; testId: string;
}) {
  const { draft, setDraft, failed, commit } = useHeldDraft(value);
  const skip = useRef(false);
  return (
    <div className="px-4 py-3 border-b border-[#EFECE7] dark:border-[#36332F]">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground mb-1.5">{label}</div>
      <textarea
        value={draft}
        disabled={disabled}
        rows={3}
        placeholder={disabled ? "" : "Add…"}
        className={`w-full resize-y rounded border border-[#E5E2DC] dark:border-[#36332F] bg-muted/30 px-2 py-1.5 text-[13px] leading-snug focus:outline-none focus:ring-1 focus:ring-primary/40 disabled:cursor-not-allowed${failed ? failedRing : ""}`}
        data-testid={testId}
        aria-invalid={failed || undefined}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); skip.current = true; setDraft(value); (e.target as HTMLTextAreaElement).blur(); } }}
        onBlur={() => { if (skip.current) { skip.current = false; return; } void commit(onCommit(draft)); }}
      />
    </div>
  );
}

/** Description / scope: rich text (round 5 §8), saved on blur like the other fields. */
function PanelRichArea({ label, value, onCommit, disabled, testId }: {
  label: string; value: string; onCommit: Commit<string>; disabled?: boolean; testId: string;
}) {
  const { failed, commit } = useHeldDraft(value);
  return (
    <div className="px-4 py-3 border-b border-[#EFECE7] dark:border-[#36332F]">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground mb-1.5">{label}</div>
      <DescriptionEditor value={value} disabled={disabled} failed={failed} testId={testId} onCommit={(html) => void commit(onCommit(html))} />
    </div>
  );
}

function PanelSelect({ value, options, onChange, disabled, testId }: {
  value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void; disabled?: boolean; testId: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)} disabled={disabled}>
      <SelectTrigger className="h-7 px-1.5 text-[13px] border-0 shadow-none bg-transparent hover:bg-muted/60 focus:ring-1 focus:ring-primary/40" data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function PanelCheck({ checked, onChange, disabled, label, testId }: {
  checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string; testId: string;
}) {
  return (
    <label className={`flex items-center gap-2 text-[13px] ${disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}>
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} data-testid={testId} />
      {label}
    </label>
  );
}
