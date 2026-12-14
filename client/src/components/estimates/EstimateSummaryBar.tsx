/**
 * The estimate's money, pinned to the bottom of the sheet (revamp frame 1):
 * margin health on the left, then Cost → Line markup → Builder margin →
 * Ex GST → GST → Total, each with an info tooltip.
 *
 * Takes figures from shared/estimateMoney.ts, computed by the page from the
 * SAME items cache the rows render from — so after an edit the bar moves with
 * the rows and never flashes the old server total.
 */
import { Fragment } from "react";
import { ChevronRight, Info, TrendingUp } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCents } from "@shared/money";
import { SUMMARY_STEP_HELP, type EstimateMoneyCents } from "@shared/estimateMoney";

function fmt(cents: number) {
  return formatCents(cents, { alwaysShowDecimals: true });
}

function Step({ label, help, value, testId, signed }: { label: string; help: string; value: number; testId: string; signed?: boolean }) {
  return (
    <div className="flex flex-col min-w-0">
      <span className="flex items-center gap-1 text-[11px] text-muted-foreground whitespace-nowrap">
        {label}
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className="text-muted-foreground/70 hover:text-foreground" aria-label={`About ${label}`}>
              <Info className="h-3 w-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-[240px] text-xs">{help}</TooltipContent>
        </Tooltip>
      </span>
      <span className="text-[14px] font-medium tabular-nums text-foreground whitespace-nowrap" data-testid={testId}>
        {signed && value > 0 ? "+" : ""}{fmt(value)}
      </span>
    </div>
  );
}

export function EstimateSummaryBar({ money, hiddenMargin }: { money: EstimateMoneyCents; hiddenMargin?: boolean }) {
  const steps: Array<{ key: string; label: string; help: string; value: number; signed?: boolean }> = [
    { key: "cost", label: "Cost", help: SUMMARY_STEP_HELP.cost, value: money.costCents },
    { key: "line-markup", label: "Line markup", help: SUMMARY_STEP_HELP.lineMarkup, value: money.lineMarkupCents, signed: true },
  ];
  if (money.showBuilderMargin) {
    steps.push({
      key: "builder-margin",
      label: `Builder margin ${money.builderMarginPercent}%`,
      help: hiddenMargin ? `${SUMMARY_STEP_HELP.builderMargin} ${SUMMARY_STEP_HELP.hiddenMargin}.` : SUMMARY_STEP_HELP.builderMargin,
      value: money.builderMarginCents,
      signed: true,
    });
  }
  steps.push(
    { key: "ex-gst", label: "Ex GST", help: SUMMARY_STEP_HELP.exGst, value: money.exGstCents },
    { key: "gst", label: "GST", help: SUMMARY_STEP_HELP.gst, value: money.gstCents },
  );
  const gpPositive = money.gpCents >= 0;

  return (
    <TooltipProvider delayDuration={200}>
      <div
        className="flex-shrink-0 border-t border-[hsl(var(--sheet-border))] bg-card px-4 py-2.5 flex items-center gap-6 overflow-x-auto"
        data-testid="estimate-summary-bar"
      >
        <div className="flex flex-col pr-6 border-r border-[hsl(var(--sheet-border))]">
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground whitespace-nowrap">
            <TrendingUp className="h-3 w-3" />
            Margin health
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="text-muted-foreground/70 hover:text-foreground" aria-label="About margin health">
                  <Info className="h-3 w-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-[240px] text-xs">{SUMMARY_STEP_HELP.gp}</TooltipContent>
            </Tooltip>
          </span>
          <span className="flex items-center gap-1.5 whitespace-nowrap" data-testid="text-gp">
            <span className={`text-[14px] font-semibold tabular-nums ${gpPositive ? "text-[#3B8160]" : "text-destructive"}`}>
              GP {fmt(money.gpCents)}
            </span>
            <span
              className={`text-[11px] font-medium tabular-nums rounded px-1 ${gpPositive ? "bg-[#3B8160]/10 text-[#3B8160]" : "bg-destructive/10 text-destructive"}`}
              data-testid="text-gp-percent"
            >
              {money.gpPercent.toFixed(1)}%
            </span>
          </span>
        </div>

        <div className="flex-1" />

        {steps.map((s, i) => (
          <Fragment key={s.key}>
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60 flex-shrink-0" />}
            <Step label={s.label} help={s.help} value={s.value} testId={`summary-${s.key}`} signed={s.signed} />
          </Fragment>
        ))}

        <div className="flex flex-col items-end pl-6 border-l border-[hsl(var(--sheet-border))]">
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground whitespace-nowrap">
            Total inc GST
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="text-muted-foreground/70 hover:text-foreground" aria-label="About total">
                  <Info className="h-3 w-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-[240px] text-xs">{SUMMARY_STEP_HELP.total}</TooltipContent>
            </Tooltip>
          </span>
          <span className="text-[18px] font-semibold tabular-nums text-foreground whitespace-nowrap" data-testid="text-total-inc-tax">
            {fmt(money.totalCents)}
          </span>
        </div>
      </div>
    </TooltipProvider>
  );
}
