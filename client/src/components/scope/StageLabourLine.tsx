import { useLocation } from "wouter";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { summariseScopeLabour, type ScopeLabourCode, type ScopeLabourTone } from "@shared/scopeLabour";

/** Same rounding as the Forecast tab's hours cell (LabourForecastCells). */
const fmtHours = (h: number) => (Math.round(h * 10) / 10).toLocaleString("en-AU");
const fmtPct = (p: number) => `${Math.round(p * 10) / 10}%`;

const TEXT: Record<ScopeLabourTone, string> = {
  neutral: "text-muted-foreground", // #6B6561
  amber: "text-[hsl(var(--status-warning-fg))]",
  red: "text-[hsl(var(--status-danger-fg))]",
};
const BAR: Record<ScopeLabourTone, string> = {
  neutral: "bg-muted-foreground/60",
  amber: "bg-[hsl(var(--amber))]",
  red: "bg-[hsl(var(--coral))]",
};

/**
 * One quiet line under a scope group's header:
 *   "Labour · 126 Demolition  96.5 / 337 h · 30% complete"  ▬▬▬▭▭
 * Hours only (never $). Clicking opens Budget → Forecast at the code's row.
 * Wraps under the header on a phone, with the bar full width.
 */
export function StageLabourLine({
  stageId,
  projectId,
  codes,
}: {
  stageId: string;
  projectId: string;
  codes: ScopeLabourCode[];
}) {
  const [, navigate] = useLocation();
  const s = summariseScopeLabour(codes);
  if (!s) return null;
  const name = s.codes.length === 1 ? s.codes[0].label : `${s.codes[0].label} +${s.codes.length - 1}`;
  // Full when over budget (including hours against a 0 h budget).
  const barPct = s.hoursSpent > s.budgetedHours ? 100 : s.usedPercent == null ? 0 : Math.min(100, s.usedPercent);

  const line = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        navigate(`/projects/${projectId}/budget?tab=forecast&code=${encodeURIComponent(s.codes[0].costCodeId)}`);
      }}
      className={`w-full flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-left text-xs border-b border-border/60 hover-elevate ${TEXT[s.tone]}`}
      data-testid={`stage-labour-line-${stageId}`}
      data-tone={s.tone}
    >
      <span className="min-w-0 truncate">
        Labour · <span className="font-medium">{name}</span>
      </span>
      <span className="tabular-nums whitespace-nowrap" data-testid={`stage-labour-hours-${stageId}`}>
        {fmtHours(s.hoursSpent)} / {fmtHours(s.budgetedHours)} h
        {s.percentComplete != null && <> · {fmtPct(s.percentComplete)} complete</>}
      </span>
      <span
        className="basis-full sm:basis-auto sm:ml-auto sm:w-24 h-1 rounded-full bg-muted dark:bg-muted-foreground/25 overflow-hidden"
        aria-hidden="true"
      >
        <span className={`block h-full rounded-full ${BAR[s.tone]}`} style={{ width: `${barPct}%` }} />
      </span>
    </button>
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>{line}</TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="text-xs">
        {s.codes.map((c) => (
          <div key={c.costCodeId} className="tabular-nums">
            {c.label} — {fmtHours(c.hoursSpent)} / {fmtHours(c.budgetedHours)} h
            {c.percentComplete != null && ` · ${fmtPct(c.percentComplete)} complete`}
          </div>
        ))}
        <div className="mt-1 text-muted-foreground">Approved timesheets · opens Budget → Forecast</div>
      </TooltipContent>
    </Tooltip>
  );
}

export default StageLabourLine;
