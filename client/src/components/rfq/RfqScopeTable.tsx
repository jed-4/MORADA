import type { RfqItem } from "@shared/schema";
import { rfqItemTotalCents, sumRfqItemsCents } from "@shared/rfqSummary";
import { money } from "./rfqUi";

/** Lines under their sections, in the order the sections first appear. Lines with none come first. */
export function groupBySection<T extends { section?: string | null }>(items: T[]): { name: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const i of items) {
    const key = i.section?.trim() || "";
    map.set(key, [...(map.get(key) ?? []), i]);
  }
  return Array.from(map, ([name, list]) => ({ name, items: list })).sort((a, b) => Number(!!a.name) - Number(!!b.name));
}

export const qtyText = (q: string | number | null | undefined) =>
  q === null || q === undefined || q === "" ? "" : Number(q).toLocaleString("en-AU", { maximumFractionDigits: 2 });

const COLS = "grid grid-cols-[minmax(0,1fr)_56px_80px] sm:grid-cols-[36px_minmax(0,1fr)_64px_56px_108px_116px] gap-x-2 px-3 sm:gap-x-3";

/** The package's lines, read-only. The money here is ours: a supplier never sees it. */
export function RfqScopeTable({ items }: { items: RfqItem[] }) {
  const sections = groupBySection(items);
  let n = 0;
  return (
    <div className="overflow-hidden rounded-lg border border-[hsl(var(--sheet-border))] text-[13px]" data-testid="rfq-scope-table">
      <div className={`${COLS} bg-[hsl(var(--sheet-tint))] py-2 text-xs text-muted-foreground`}>
        <span className="hidden sm:block">#</span>
        <span>Item / description</span>
        <span className="text-right">Qty</span>
        <span className="hidden sm:block">Unit</span>
        <span className="hidden text-right sm:block">Estimate ex GST</span>
        <span className="text-right">Total ex GST</span>
      </div>
      {sections.map((s) => (
        <div key={s.name || "none"}>
          {s.name && (
            <div className="flex justify-between gap-3 border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-band))] px-3 py-2 font-semibold">
              <span className="min-w-0 break-words sm:pl-12">{s.name}</span>
              <span className="flex-shrink-0 tabular-nums">{money(sumRfqItemsCents(s.items))}</span>
            </div>
          )}
          {s.items.map((i) => {
            const total = rfqItemTotalCents(i);
            return (
              <div key={i.id} className={`${COLS} border-t border-[hsl(var(--sheet-border))] py-2`} data-testid={`scope-line-${i.id}`}>
                <span className="hidden tabular-nums text-muted-foreground sm:block">{++n}</span>
                <span className="min-w-0 break-words">
                  {i.description}
                  {i.notes && <span className="block text-xs text-muted-foreground">{i.notes}</span>}
                </span>
                <span className="text-right tabular-nums">{qtyText(i.quantity)}<span className="text-muted-foreground sm:hidden"> {i.unit}</span></span>
                <span className="hidden break-words text-muted-foreground sm:block">{i.unit}</span>
                <span className="hidden text-right tabular-nums text-muted-foreground sm:block">{i.unitPrice === null ? "—" : money(i.unitPrice)}</span>
                <span className="text-right tabular-nums">{total === null ? "—" : money(total)}</span>
              </div>
            );
          })}
        </div>
      ))}
      <div className="flex justify-between gap-3 border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-tint))] px-3 py-2.5 font-semibold">
        <span className="sm:pl-12">Scope total <span className="font-normal text-muted-foreground">ex GST</span></span>
        <span className="tabular-nums" data-testid="scope-total">{money(sumRfqItemsCents(items))}</span>
      </div>
    </div>
  );
}
