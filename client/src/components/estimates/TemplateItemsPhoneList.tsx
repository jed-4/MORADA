/**
 * The estimate items template on a phone (< 768px): a read-only list, one
 * card per group, the line's quantity and amount, and the total. The editor
 * is a desktop tool; this only has to read well at 390px and never scroll
 * sideways. Figures come from the same shared money helpers as the sheet.
 */
import { formatCents } from "@shared/money";
import { lineMoneyCents } from "@shared/estimateMoney";
import type { EstimateMoneyCents } from "@shared/estimateMoney";
import { UNGROUPED } from "./templateGroupTree";
import {
  TEMPLATE_TAX_RATE,
  templateGroups,
  templateLineToEstimateItem,
  type TemplateItem,
} from "./TemplateItemsModel";

const money = (cents: number) => formatCents(cents, { alwaysShowDecimals: true });

export function TemplateItemsPhoneList({ items, total }: { items: TemplateItem[]; total: EstimateMoneyCents }) {
  const groups = templateGroups(items);
  const depthOf = (id: string) => {
    let d = 0;
    let cur = groups.find((g) => g.id === id)?.parentGroupId ?? null;
    while (cur && d < 20) { d++; cur = groups.find((g) => g.id === cur)?.parentGroupId ?? null; }
    return d;
  };
  // Tree order: each group followed by its subgroups.
  const ordered: typeof groups = [];
  const walk = (parent: string | null) => {
    for (const g of groups.filter((x) => (x.parentGroupId ?? null) === parent)) { ordered.push(g); walk(g.id); }
  };
  walk(null);
  const lines = items.filter((i) => !i.isGroup && !i.parentItemId).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const kidsOf = (id: string) => items.filter((i) => i.parentItemId === id);
  const amountOf = (t: TemplateItem) => {
    const kids = kidsOf(t.id);
    const rows = kids.length ? kids : [t];
    return rows.reduce((s, r) => s + lineMoneyCents(templateLineToEstimateItem(r) as any, TEMPLATE_TAX_RATE).amountCents, 0);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-[#F9F6F1] dark:bg-[#1C1A19] px-2 py-2 space-y-2" data-testid="template-items-phone-list">
        {ordered.map((g) => {
          const rows = lines.filter((l) => (l.groupName || UNGROUPED) === g.id);
          if (rows.length === 0 && !groups.some((x) => x.parentGroupId === g.id)) return null;
          return (
            <section
              key={g.id}
              className="rounded-[8px] border border-[#E5E2DC] dark:border-[#36332F] bg-card overflow-hidden"
              style={{ marginLeft: depthOf(g.id) * 12 }}
              data-testid={`phone-template-group-${g.id}`}
            >
              <h3 className="px-3 py-2 text-[13.5px] font-semibold text-[#2C2825] dark:text-foreground border-b border-[#EFECE7] dark:border-[#36332F] truncate">
                {g.name}
              </h3>
              {rows.map((l) => (
                <div key={l.id} className="flex items-start gap-2 px-3 py-2 border-b last:border-b-0 border-[#EFECE7] dark:border-[#36332F]">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] text-[#2C2825] dark:text-foreground truncate">{l.name || "Untitled line"}</div>
                    <div className="text-[11px] text-[#898680] tabular-nums truncate">
                      {(l.quantity ?? 0).toLocaleString("en-AU")} {l.unit || ""}
                      {l.allowance === "Prime Cost" ? " · PC" : l.allowance === "Provisional Sum" ? " · PS" : ""}
                    </div>
                  </div>
                  <div className="text-[13px] tabular-nums text-[#2C2825] dark:text-foreground whitespace-nowrap">{money(amountOf(l))}</div>
                </div>
              ))}
            </section>
          );
        })}
      </div>
      <div className="flex-shrink-0 flex items-center justify-between bg-[#36332F] text-white px-4 py-2" data-testid="template-items-phone-total">
        <span className="text-[11px] text-[#A39E98]">Total inc GST</span>
        <span className="text-[16px] font-semibold tabular-nums">{money(total.totalCents)}</span>
      </div>
    </div>
  );
}
