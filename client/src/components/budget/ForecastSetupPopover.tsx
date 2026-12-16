/**
 * Budget → Forecast header: "Forecast setup" — a four-step checklist for
 * starting a job's forecast. Each step ticks itself off from what the page
 * already knows; nothing here blocks anything.
 */
import { useState } from "react";
import { Link } from "wouter";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Check, ListChecks } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatCents } from "@shared/money";
import type { LabourCostingStatus } from "@shared/projectCost";

export interface ForecastSetupState {
  /** Labour codes on this job and which have a role with a rate — from
   *  labourCostingStatus (shared/projectCost.ts), the one place that counts. */
  labour: LabourCostingStatus;
  /** Any PO on this job that is Approved or later (open or closed). Drafts don't count. */
  hasPurchaseOrders: boolean;
  /** Draft POs still waiting to be approved — listed under the PO step. */
  draftPurchaseOrders?: { id: string; label: string; totalExCents: number }[];
  /** Any accepted fixed-price PO counted in the forecast. */
  hasFixedPrice: boolean;
  /** The forecast has been marked reviewed at least once. */
  reviewed: boolean;
}

/** "127 - Labour - Work to Existing" → "127 · Labour - Work to Existing". */
const codeLabel = (label: string) => label.replace(" - ", " · ");

export function ForecastSetupPopover({
  state,
  onGoToCode,
}: {
  state: ForecastSetupState;
  /** Jump to a code's row on the Forecast tab. */
  onGoToCode?: (costCodeId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { labour } = state;
  const labourDone = labour.total === 0 || labour.costed === labour.total;
  const steps = [
    {
      title: "Confirm labour cost role rates",
      done: labourDone,
      how: (
        <>
          Set what each role costs per hour in <Link href="/settings?tab=budget" className="text-[hsl(var(--bp-purple))] underline-offset-2 hover:underline">Settings → Budget</Link>{" "}
          and give each labour code a role. Override a role for this job in the Role column below.
          {labour.total > 0 && (
            <span className="block text-muted-foreground" data-testid="text-labour-costed">
              {labour.costed} of {labour.total} labour code{labour.total === 1 ? "" : "s"} costed.
            </span>
          )}
          {labour.missing.length > 0 && (
            <span className="mt-1 block space-y-0.5" data-testid="list-labour-missing-role">
              {labour.missing.map((m) => (
                <button
                  key={m.costCodeId}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onGoToCode?.(m.costCodeId);
                  }}
                  className="block text-left text-[hsl(var(--bp-purple))] underline-offset-2 hover:underline"
                  data-testid={`link-missing-role-${m.costCodeId}`}
                >
                  {codeLabel(m.label)} has no role
                </button>
              ))}
            </span>
          )}
        </>
      ),
    },
    {
      title: "Raise trade & major material POs from the Contract Estimate",
      done: state.hasPurchaseOrders,
      how: (
        <>
          On the Contract estimate, tick the lines and choose Create PO. They carry builder cost and the exact cost codes, and show here as Committed once approved.
          {(state.draftPurchaseOrders?.length ?? 0) > 0 && (
            <span className="mt-1 block" data-testid="setup-draft-pos">
              <span className="block text-muted-foreground">
                {state.draftPurchaseOrders!.length} draft{state.draftPurchaseOrders!.length === 1 ? "" : "s"} waiting to be approved (not in the forecast):
              </span>
              {state.draftPurchaseOrders!.slice(0, 6).map((d) => (
                <Link
                  key={d.id}
                  href={`/purchase-orders/${d.id}`}
                  className="block truncate text-[hsl(var(--bp-purple))] underline-offset-2 hover:underline"
                >
                  {d.label} · {formatCents(d.totalExCents)} ex GST
                </Link>
              ))}
              {state.draftPurchaseOrders!.length > 6 && (
                <span className="block text-muted-foreground">and {state.draftPurchaseOrders!.length - 6} more</span>
              )}
            </span>
          )}
        </>
      ),
    },
    {
      title: "Mark accepted fixed-price trade POs",
      done: state.hasFixedPrice,
      how: <>On the PO, turn on Fixed-price quote. Once the supplier has accepted it (status Accepted or later), a quote under budget becomes that code's forecast, so the Day-1 saving shows.</>,
    },
    {
      title: "Review starting cost codes and click “Mark reviewed”",
      done: state.reviewed,
      how: <>Check each code's Forecast cost looks right, then Mark reviewed — later reviews show how far the margin has moved since.</>,
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 gap-1.5 text-xs" data-testid="button-forecast-setup">
          <ListChecks className="h-3.5 w-3.5" />
          Forecast setup
          <span className={cn("tabular-nums", doneCount === steps.length ? "text-muted-foreground" : "text-[hsl(var(--bp-purple))]")}>
            {doneCount}/{steps.length}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[360px] p-0" data-testid="popover-forecast-setup">
        <div className="border-b px-3 py-2">
          <p className="text-sm font-semibold">Starting a job's forecast</p>
          <p className="text-xs text-muted-foreground">Four steps so the forecast is right from Day 1.</p>
        </div>
        <ol className="divide-y">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-2.5 px-3 py-2.5" data-testid={`setup-step-${i + 1}`}>
              <span
                className={cn(
                  "mt-px flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                  s.done ? "bg-[hsl(var(--primary))] text-white" : "border text-muted-foreground",
                )}
              >
                {s.done ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className={cn("text-xs font-medium", s.done && "text-muted-foreground")}>{s.title}</p>
                <p className="text-[11px] leading-snug text-muted-foreground">{s.how}</p>
              </div>
            </li>
          ))}
        </ol>
      </PopoverContent>
    </Popover>
  );
}
