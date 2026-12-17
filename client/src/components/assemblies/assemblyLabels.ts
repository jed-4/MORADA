/**
 * Small shared bits for the Assemblies pages (assemblies r1): cost code names
 * and an assembly's rate, worked out the same way on the list and the detail.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CostCode } from "@shared/schema";
import { assemblyRateBreakdown, type PricedComponent } from "@shared/assemblies";
import { dollarsToCents, formatCents } from "@shared/money";

/** "210 - MAT - Framing", the way every cost code picker writes it. */
export function costCodeLabel(code: Pick<CostCode, "code" | "title"> | null | undefined): string | null {
  return code ? `${code.code} - ${code.title}` : null;
}

/** Cost code id → label, from the company's cost codes (shared cache with the pickers). */
export function useCostCodeLabels(): Map<string, string> {
  const { data: codes = [] } = useQuery<CostCode[]>({ queryKey: ["/api/cost-codes"] });
  return useMemo(() => new Map(codes.map((c) => [c.id, costCodeLabel(c)!])), [codes]);
}

/** Dollars, always with cents: $32.25. */
export const assemblyMoney = (dollars: number): string =>
  formatCents(dollarsToCents(dollars), { alwaysShowDecimals: true });

/**
 * "$32.25 / lm" — the rate per unit, plus any fixed costs ("+ $180.00").
 * Ex GST, with line markup and wastage, before the builder's margin.
 */
export function assemblyRateText(
  components: PricedComponent[],
  inputs: Array<{ key: string; defaultValue: number }> | null | undefined,
  unitType: string,
): { rate: string; fixed: string | null } {
  const { perUnitExTax, fixedExTax } = assemblyRateBreakdown(components, inputs);
  return {
    rate: `${assemblyMoney(perUnitExTax)} / ${unitType}`,
    fixed: fixedExTax > 0 ? `+ ${assemblyMoney(fixedExTax)} fixed` : null,
  };
}
