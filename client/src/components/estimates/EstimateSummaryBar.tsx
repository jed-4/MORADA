/**
 * The estimate's money, pinned to the bottom of the sheet (revamp round 2 §8,
 * design 2b): a charcoal bar. GP on the left, quieter; then
 * Cost + Line markup + Builder margin = Subtotal ex GST + GST, and the Total
 * inc GST on a lighter right panel. Each term has an info tooltip.
 *
 * Figures come from shared/estimateMoney.ts, computed by the page from the
 * SAME items cache the rows render from — so after an edit the bar moves with
 * the rows and never flashes the old server total. Order and hide rules live
 * in summaryBarModel.ts.
 */
import { Fragment } from "react";
import { Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCents } from "@shared/money";
import { SUMMARY_STEP_HELP, type EstimateMoneyCents } from "@shared/estimateMoney";
import { showZeroMarkupChip, summaryTerms, type SummaryTerm } from "./summaryBarModel";

function fmt(cents: number) {
  return formatCents(cents, { alwaysShowDecimals: true });
}

function Help({ label, help }: { label: string; help: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="text-[#A39E98] hover:text-white" aria-label={`About ${label}`}>
          <Info className="h-3 w-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[240px] text-xs">{help}</TooltipContent>
    </Tooltip>
  );
}

function Term({ term }: { term: SummaryTerm }) {
  const primary = term.kind === "primary";
  return (
    <div className="flex flex-col min-w-0" data-term={term.key}>
      <span className="flex items-center gap-1 text-[11px] text-[#A39E98] whitespace-nowrap">
        {term.label}
        <Help label={term.label} help={term.help} />
      </span>
      <span
        className={
          primary
            ? "text-[18px] font-semibold leading-tight tabular-nums text-white whitespace-nowrap"
            : "text-[13px] leading-tight tabular-nums text-[#A39E98] whitespace-nowrap"
        }
        data-testid={`summary-${term.key}`}
      >
        {!primary && term.cents >= 0 ? "+" : ""}
        {fmt(term.cents)}
      </span>
    </div>
  );
}

export function EstimateSummaryBar({ money, hiddenMargin }: { money: EstimateMoneyCents; hiddenMargin?: boolean }) {
  const terms = summaryTerms(money, { hiddenMargin });
  const total = terms[terms.length - 1];
  const steps = terms.slice(0, -1);
  const gpPositive = money.gpCents >= 0;

  return (
    <TooltipProvider delayDuration={200}>
      {/* Round 3 §20: the bar is #36332F in both themes; on the dark page
          (#1C1A19) a 1px #4A4641 hairline marks its top, and the Total panel
          sits one step lighter (#4A4641; #423E3A in dark, round 5 §24). Labels: #A39E98 on the bar 4.7:1,
          #CFCAC4 on the panel 5.8:1. */}
      <div className="flex-shrink-0 flex flex-wrap items-stretch bg-[#36332F] text-white dark:border-t dark:border-[#4A4641]" data-testid="estimate-summary-bar">
        {/* GP — quieter, on the left */}
        <div className="flex flex-col justify-center px-4 py-2" data-testid="text-gp">
          <span className="flex items-center gap-1 text-[11px] text-[#A39E98] whitespace-nowrap">
            Gross profit
            <Help label="gross profit" help={SUMMARY_STEP_HELP.gp} />
          </span>
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <span className={`text-[13px] font-medium tabular-nums ${gpPositive ? "text-[#8FC9A9]" : "text-[#E59A9A]"}`}>
              {fmt(money.gpCents)}
            </span>
            <span className="text-[11px] tabular-nums text-[#A39E98]" data-testid="text-gp-percent">
              {money.gpPercent.toFixed(1)}%
            </span>
          </span>
        </div>

        {showZeroMarkupChip(money) && (
          <div className="flex items-center px-2">
            <span
              className="inline-flex h-6 items-center rounded-[6px] bg-[#D5B772]/20 px-2 text-[11px] font-medium text-[#E8CF94] whitespace-nowrap"
              title="No line markup and no builder margin on this estimate"
              data-testid="chip-zero-markup"
            >
              Markup 0% · typical 10–15%
            </span>
          </div>
        )}

        <div className="flex-1" />

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          {steps.map((t) => (
            <Fragment key={t.key}>
              {t.glyph && (
                <span className="text-[14px] text-[#A39E98] select-none" aria-hidden data-testid={`summary-glyph-${t.key}`}>
                  {t.glyph}
                </span>
              )}
              <Term term={t} />
            </Fragment>
          ))}
          <span className="text-[14px] text-[#A39E98] select-none" aria-hidden>=</span>
        </div>

        {/* Total inc GST — the lighter right panel */}
        <div className="flex flex-col items-end justify-center bg-[#4A4641] dark:bg-[#423E3A] px-5 py-2" data-testid="summary-total-panel">
          <span className="flex items-center gap-1 text-[11px] text-[#CFCAC4] whitespace-nowrap">
            {total.label}
            <Help label="total" help={total.help} />
          </span>
          <span className="text-[24px] font-semibold leading-tight tabular-nums text-white whitespace-nowrap" data-testid="text-total-inc-tax">
            {fmt(total.cents)}
          </span>
        </div>
      </div>
    </TooltipProvider>
  );
}
