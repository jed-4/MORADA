import { useQuery } from "@tanstack/react-query";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  LabelList,
} from "recharts";
import type { WidgetProps } from "@/types/widgets";
import { WidgetSkeleton, WidgetEmpty, WidgetError } from "@/components/ui/widget-states";
import { useFinancialPermission } from "@/hooks/use-permission";
import { useGstBasis, pickBasis } from "./gstBasis";

interface ProjectMargin {
  id: string;
  name: string;
  /** Dollars, ex GST. The Ex/Inc pairs feed the GST switch. */
  revenue: number;
  costs: number;
  revenueEx?: number;
  revenueInc?: number;
  costsEx?: number;
  costsInc?: number;
  labourCost?: number;
  /**
   * Always ex GST: invoiced vs bills + labour (the Budget page's Spent), all
   * time. Null when the job has costs but nothing invoiced yet.
   */
  margin: number | null;
}

/** Worst first from the server; the card has room for this many. */
const SHOWN = 8;

const money = (v: number) => `$${v.toLocaleString("en-AU", { maximumFractionDigits: 0 })}`;

interface ProfitabilityResponse {
  projects: ProjectMargin[];
}

function marginColour(margin: number | null): string {
  if (margin === null) return "hsl(var(--bp-coral))";
  if (margin >= 20) return "hsl(var(--bp-green))";
  if (margin >= 10) return "hsl(var(--bp-amber))";
  return "hsl(var(--bp-coral))";
}

function CustomTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as ProjectMargin;
  return (
    <div className="bg-bp-card border border-bp-border rounded-md shadow-sm p-2 text-[11px]">
      <p className="font-semibold text-bp-card-foreground">{row.name}</p>
      <p className="text-bp-muted">Margin: <span className="font-semibold text-bp-card-foreground">{row.margin === null ? "Not invoiced yet" : `${row.margin.toFixed(1)}%`}</span></p>
      <p className="text-bp-muted">Invoiced: <span className="text-bp-card-foreground">{money(row.revenue)}</span></p>
      <p className="text-bp-muted">Costs: <span className="text-bp-card-foreground">{money(row.costs)}</span></p>
      {row.labourCost ? (
        <p className="text-bp-muted pl-2">incl. labour {money(row.labourCost)}</p>
      ) : null}
    </div>
  );
}

export default function BusinessProfitabilityWidget({}: WidgetProps) {
  const canViewFinancials = useFinancialPermission();
  const { basis } = useGstBasis();
  const { data, isLoading, isError, refetch } = useQuery<ProfitabilityResponse>({
    queryKey: ["/api/business/project-profitability"],
    enabled: canViewFinancials,
  });

  if (!canViewFinancials) {
    return <WidgetEmpty message="You don't have permission to view financial data." />;
  }
  if (isLoading) return <WidgetSkeleton />;
  if (isError) return <WidgetError onRetry={() => refetch()} message="Couldn't load profitability." />;

  const all = data?.projects ?? [];
  const projects = all.slice(0, SHOWN).map((p) => ({
    ...p,
    revenue: pickBasis(basis, p.revenueEx, p.revenueInc, p.revenue) ?? 0,
    costs: pickBasis(basis, p.costsEx, p.costsInc, p.costs) ?? 0,
    // The bar's length; the label says "Not invoiced" when margin is null.
    bar: p.margin ?? 0,
    // Recharts drops a label whose value is null, so the text is precomputed.
    label: p.margin === null ? "Not invoiced" : `${p.margin.toFixed(1)}%`,
  }));
  if (projects.length === 0) {
    return <WidgetEmpty message="No project profitability data yet — needs invoices or bills on a job" />;
  }
  const hidden = all.length - projects.length;
  // A loss is a negative margin: give it room left of zero.
  const lowest = Math.min(0, ...projects.map((p) => p.bar));

  const chartHeight = projects.length * 36 + 16;

  return (
    <div className="flex flex-col h-full" data-testid="widget-project-profitability">
      <div className="px-5 py-3" style={{ height: chartHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            layout="vertical"
            data={projects}
            margin={{ left: 0, right: 40, top: 4, bottom: 4 }}
          >
            <XAxis type="number" domain={[Math.floor(lowest), 100]} hide />
            <YAxis
              type="category"
              dataKey="name"
              width={140}
              tick={{ fontSize: 11, fill: "hsl(var(--bp-card-foreground))" }}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              content={<CustomTooltip />}
              cursor={{ fill: "hsl(var(--bp-subtle))" }}
            />
            <Bar dataKey="bar" radius={[0, 4, 4, 0]} minPointSize={4}>
              {projects.map((p) => (
                <Cell key={p.id} fill={marginColour(p.margin)} />
              ))}
              <LabelList
                dataKey="label"
                position="right"
                style={{ fontSize: 10, fontWeight: 500, fill: "hsl(var(--bp-card-foreground))" }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <p className="text-[10px] text-bp-muted px-5 pb-1">
        Lowest margin first, each job all time{hidden > 0 ? ` · ${hidden} more job${hidden === 1 ? "" : "s"} not shown` : ""}
      </p>
      {/* Legend */}
      <div className="text-[10px] text-bp-muted flex gap-4 px-5 pb-3">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-bp-green" /> ≥20% Healthy
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-bp-amber" /> 10–20% Watch
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-bp-coral" /> &lt;10% Concern
        </span>
      </div>
    </div>
  );
}
