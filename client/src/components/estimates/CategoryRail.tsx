/**
 * Round 9 §5 (Figma 212:13146 / 214:12021): the one category rail and the one
 * category header, shared by Details, Labour and the templates built on them.
 * Don't fork a copy per tab or per template — pass slots instead.
 *
 *  - CategoryRail: "Required · n" list, a collapsed "Not required · n" at the
 *    bottom (with its note), an optional footer (Labour's job total, Details'
 *    "New category…").
 *  - CategoryRailRow: status circle (open = not complete, green tick =
 *    complete, faint ring = not required), name on ONE line with an ellipsis
 *    and a tooltip, right-aligned count ("0/12") or hours ("38 h"). Same height
 *    and selected state on both tabs.
 *  - CategoryHeader: name, a muted chip ("0 / 12 done" / "15 hrs"), an info
 *    icon tooltip, and a right-hand slot for the status / Required chips.
 *  - CategoryPhonePicker: phone (390): a button (☰ + name + count/hours) that
 *    stands in for the rail and opens the same list.
 */
import { useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Info, ListIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export type RailStatus = "complete" | "open" | "not_required";

/** Width of the rail on every tab (Figma: ~216px at 1440). */
export const RAIL_WIDTH = 216;
/** Row height on every tab. */
export const RAIL_ROW_HEIGHT = 32;

export function RailStatusIcon({ status, className }: { status: RailStatus; className?: string }) {
  if (status === "complete") {
    return (
      <span className={cn("flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-full bg-[#3B8160] text-white dark:bg-[#4E9A75]", className)} aria-label="Complete" data-status="complete">
        <Check className="h-2.5 w-2.5" strokeWidth={3} />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "h-3.5 w-3.5 flex-shrink-0 rounded-full border",
        status === "not_required" ? "border-dashed border-[#C9C4BD] dark:border-[#5A5550]" : "border-[#A39E98] dark:border-[#6B6561]",
        className,
      )}
      aria-label={status === "not_required" ? "Not required" : "Not complete"}
      data-status={status}
    />
  );
}

export function CategoryRailRow({
  name,
  status,
  right,
  selected,
  onSelect,
  onStatusClick,
  statusTitle,
  leading,
  menu,
  hideRightOnHover,
  testId,
  statusTestId,
  className,
}: {
  name: string;
  status: RailStatus;
  /** "0/12" or "38 h"; empty for none. */
  right?: ReactNode;
  selected?: boolean;
  onSelect: () => void;
  /** Labour sets its status by hand: click the circle. */
  onStatusClick?: () => void;
  statusTitle?: string;
  /** e.g. a drag handle (Labour). */
  leading?: ReactNode;
  /** Shown on hover over the count, e.g. a ⋯ menu. */
  menu?: ReactNode;
  hideRightOnHover?: boolean;
  testId?: string;
  statusTestId?: string;
  className?: string;
}) {
  const muted = status === "not_required";
  const icon = <RailStatusIcon status={status} />;
  return (
    <div
      className={cn(
        "group/rail relative flex items-center rounded-md transition-colors",
        selected
          ? "bg-card shadow-[0_0_0_1px_#E5E2DC] dark:bg-[#282623] dark:shadow-[0_0_0_1px_#36332F]"
          : "hover:bg-[#F2EFEA] dark:hover:bg-[#2A2724]",
        className,
      )}
      style={{ height: RAIL_ROW_HEIGHT }}
      data-selected={selected || undefined}
      data-testid={testId}
    >
      {/* Floats in the rail's left padding, so rows line up with or without it. */}
      {leading && <div className="absolute -left-2 top-0 flex h-full w-2.5 items-center justify-center">{leading}</div>}
      {onStatusClick ? (
        <button
          type="button"
          onClick={e => { e.stopPropagation(); onStatusClick(); }}
          className="ml-0.5 flex h-full w-7 flex-shrink-0 items-center justify-center"
          title={statusTitle}
          data-testid={statusTestId}
          data-status={status}
        >
          {icon}
        </button>
      ) : (
        <span className="ml-0.5 flex h-full w-7 flex-shrink-0 items-center justify-center" title={statusTitle} data-testid={statusTestId} data-status={status}>
          {icon}
        </span>
      )}
      <Tooltip delayDuration={500}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onSelect}
            className={cn(
              "flex h-full min-w-0 flex-1 items-center gap-2 pr-2 text-left text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-primary/40",
              muted ? "text-[#898680]" : "text-[#2C2825] dark:text-foreground",
              selected && "font-medium",
            )}
            aria-current={selected ? "true" : undefined}
          >
            <span className="min-w-0 flex-1 truncate whitespace-nowrap" data-testid={testId ? `${testId}-name` : undefined}>{name}</span>
            {right !== undefined && right !== "" && (
              <span
                className={cn(
                  "flex-shrink-0 text-[11px] tabular-nums",
                  status === "complete" ? "font-medium text-[#3B8160] dark:text-[#7FC29C]" : "text-[#898680]",
                  menu && hideRightOnHover !== false && "group-hover/rail:invisible",
                )}
              >
                {right}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-[280px]">{name}</TooltipContent>
      </Tooltip>
      {menu && <div className="absolute right-1 top-1/2 hidden -translate-y-1/2 group-hover/rail:flex has-[[data-state=open]]:flex">{menu}</div>}
    </div>
  );
}

export function CategoryRail({
  requiredLabel = "Required",
  requiredCount,
  requiredRight,
  children,
  emptyRequired,
  notRequiredCount,
  notRequiredOpen,
  onToggleNotRequired,
  notRequiredNote,
  notRequiredChildren,
  top,
  footer,
  testIdPrefix,
  className,
  loading = false,
}: {
  requiredLabel?: string;
  requiredCount: number;
  /** Right of the "Required · n" label, e.g. "0/76". */
  requiredRight?: ReactNode;
  /** The Required rows. */
  children: ReactNode;
  /** Shown when there are no Required rows. */
  emptyRequired?: ReactNode;
  notRequiredCount: number;
  notRequiredOpen: boolean;
  onToggleNotRequired: () => void;
  notRequiredNote: string;
  notRequiredChildren: ReactNode;
  /** Above the list, e.g. "Categories 66". */
  top?: ReactNode;
  /** Pinned under the list, e.g. Labour's job total or "New category…". */
  footer?: ReactNode;
  testIdPrefix: string;
  className?: string;
  /** Round 9b: still loading — no counts (never a placeholder "0"). */
  loading?: boolean;
}) {
  const count = (n: number) => (loading ? null : <> · {n}</>);
  return (
    <nav
      className={cn("flex flex-shrink-0 flex-col border-r border-[#EFECE7] bg-[#FBF9F6] dark:border-[#36332F] dark:bg-[#1F1D1B]", className)}
      style={{ width: RAIL_WIDTH }}
      aria-label="Categories"
      data-testid={`${testIdPrefix}-rail`}
    >
      {top}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <div className="flex items-center justify-between px-2 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wide text-[#898680]" data-testid={`${testIdPrefix}-rail-required-head`}>
          <span>{requiredLabel}{count(requiredCount)}</span>
          {requiredRight !== undefined && <span className="tabular-nums normal-case tracking-normal">{requiredRight}</span>}
        </div>
        {requiredCount === 0 && emptyRequired}
        {children}
        <button
          type="button"
          onClick={onToggleNotRequired}
          className="mt-3 flex w-full items-center gap-1 px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-[#898680] hover:text-[#6B6561] dark:hover:text-[#D9D4CE]"
          aria-expanded={notRequiredOpen}
          data-testid={`${testIdPrefix}-not-required-toggle`}
        >
          <ChevronRight className={cn("h-3 w-3 transition-transform", notRequiredOpen && "rotate-90")} />
          <span className="flex-1 text-left">Not {requiredLabel.toLowerCase()}{count(notRequiredCount)}</span>
        </button>
        {notRequiredOpen && (
          <>
            <div className="px-2 pb-1 text-[11px] leading-snug text-[#A39E98]" data-testid={`${testIdPrefix}-not-required-note`}>{notRequiredNote}</div>
            {notRequiredCount === 0 ? <div className="px-2 py-1 text-xs text-[#898680]">None</div> : notRequiredChildren}
          </>
        )}
      </div>
      {footer}
    </nav>
  );
}

export function CategoryHeader({
  title,
  muted,
  chip,
  chipStruck,
  info,
  extras,
  right,
  testIdPrefix,
}: {
  title: string;
  muted?: boolean;
  /** "0 / 12 done" or "15 hrs". */
  chip?: ReactNode;
  chipStruck?: boolean;
  /** The info-icon tooltip next to the chip. */
  info?: string;
  /** After the info icon, e.g. "not counted", "Mark required". */
  extras?: ReactNode;
  /** Status + Required chips, ⋯ menu. */
  right?: ReactNode;
  testIdPrefix: string;
}) {
  return (
    <div className={cn("flex flex-shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 px-5 pb-2 pt-3", muted && "opacity-90")} data-testid={`${testIdPrefix}-sheet-header`}>
      <div className="flex min-w-0 items-center gap-2">
        <h2 className={cn("truncate text-[16px] font-semibold", muted ? "text-[#898680]" : "text-[#2C2825] dark:text-foreground")} data-testid={`${testIdPrefix}-category-title`} title={title}>
          {title}
        </h2>
        {chip !== undefined && chip !== null && chip !== "" && (
          <span
            className={cn(
              "whitespace-nowrap rounded-full bg-[#F2EFEA] px-2 py-0.5 text-[12px] tabular-nums text-[#6B6561] dark:bg-[#2E2B28] dark:text-[#A39E98]",
              chipStruck && "line-through decoration-[#C9C4BD]",
            )}
            data-testid={`${testIdPrefix}-category-count`}
          >
            {chip}
          </span>
        )}
        {info && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="flex h-5 w-5 items-center justify-center rounded-full text-[#A39E98] hover:text-[#6B6561] dark:hover:text-[#D9D4CE]" aria-label={info} data-testid={`${testIdPrefix}-header-info`}>
                <Info className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{info}</TooltipContent>
          </Tooltip>
        )}
        {extras}
      </div>
      <span className="flex-1" />
      {right && <div className="flex flex-shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}

export interface PhonePickerItem {
  key: string;
  name: string;
  status: RailStatus;
  right?: string;
}

/** Phone: the rail becomes one button that opens the same list. */
export function CategoryPhonePicker({
  items,
  notRequired,
  selectedKey,
  onSelect,
  requiredLabel = "Required",
  testIdPrefix,
}: {
  items: PhonePickerItem[];
  notRequired: PhonePickerItem[];
  selectedKey: string;
  onSelect: (key: string) => void;
  requiredLabel?: string;
  testIdPrefix: string;
}) {
  const [open, setOpen] = useState(false);
  const current = [...items, ...notRequired].find(i => i.key === selectedKey);
  const row = (i: PhonePickerItem) => (
    <button
      key={i.key}
      type="button"
      onClick={() => { onSelect(i.key); setOpen(false); }}
      className={cn("flex h-10 w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px]", i.key === selectedKey ? "bg-[#F6F3EE] dark:bg-[#2E2B28]" : "hover:bg-[#F6F3EE] dark:hover:bg-[#2A2724]", i.status === "not_required" ? "text-[#898680]" : "text-foreground")}
      data-testid={`${testIdPrefix}-picker-option-${i.key}`}
    >
      <RailStatusIcon status={i.status} />
      <span className="min-w-0 flex-1 truncate">{i.name}</span>
      {i.right && <span className="flex-shrink-0 text-[12px] tabular-nums text-[#898680]">{i.right}</span>}
    </button>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-11 w-full items-center gap-2.5 rounded-lg border border-[#E5E2DC] bg-card px-3 text-left text-[14px] dark:border-[#36332F]"
          data-testid={`${testIdPrefix}-phone-picker`}
        >
          <ListIcon className="h-4 w-4 flex-shrink-0 text-[#6B6561] dark:text-[#A39E98]" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-medium">{current?.name ?? "Choose a category"}</span>
          {current?.right && <span className="flex-shrink-0 text-[13px] tabular-nums text-[#898680]">{current.right}</span>}
          <ChevronDown className="h-4 w-4 flex-shrink-0 text-[#898680]" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[60vh] w-[calc(100vw-32px)] max-w-[358px] overflow-y-auto rounded-lg border-[#E5E2DC] p-1.5 dark:border-[#36332F]" data-testid={`${testIdPrefix}-phone-picker-list`}>
        <div className="px-2 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wide text-[#898680]">{requiredLabel} · {items.length}</div>
        {items.map(row)}
        {notRequired.length > 0 && (
          <>
            <div className="px-2 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-[#898680]">Not {requiredLabel.toLowerCase()} · {notRequired.length}</div>
            {notRequired.map(row)}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
