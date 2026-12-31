import { supplierRfqNumber } from "@shared/documentNumbers";
import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { MoradaGroupOption } from "@/components/morada-data-table";
import { cn } from "@/lib/utils";
import { DueText, money, RfqStatusDot, SupplierStatusDot } from "./rfqUi";
import { chasing, parentOf, receivedOn, time, type ChildRow, type RegisterRow } from "./rfqRegister";

/** The register at 390px: hairline rows that open to their suppliers. */
export function RfqPhoneList({ rows, group, childrenOf, onOpen, action, empty }: {
  rows: RegisterRow[];
  group?: MoradaGroupOption<RegisterRow>;
  childrenOf: Map<string, ChildRow[]>;
  onOpen: (r: RegisterRow) => void;
  action: (c: ChildRow) => React.ReactNode;
  empty: React.ReactNode;
}) {
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOpened((s) => {
    const next = new Set(s);
    next.has(k) ? next.delete(k) : next.add(k);
    return next;
  });
  if (!rows.length) return <div className="flex-1 overflow-y-auto p-4 text-center text-sm text-muted-foreground">{empty}</div>;

  const sorted = [...rows].sort((a, b) => time(parentOf(b).rfq.createdAt)! - time(parentOf(a).rfq.createdAt)!);
  const sections = !group
    ? [{ key: "all", label: "", rows: sorted }]
    : (group.allKeys?.() ?? [])
        .map((key) => ({ key: key || "none", label: group.groupLabel(key), rows: sorted.filter((r) => group.key(r) === key) }))
        .filter((s) => s.rows.length);

  const supplier = (c: ChildRow, nested: boolean) => (
    <div
      key={c.key}
      className={cn("flex items-center gap-3 text-[13px]", nested ? "py-2 pl-11 pr-4" : "border-b border-[hsl(var(--sheet-border))] px-4 py-3")}
      data-testid={`phone-supplier-${c.row.key}`}
    >
      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(c)}>
        <span className={cn("block break-words", !nested && "text-[15px] font-medium")}>
          {c.row.name}
          {nested && c.row === c.parent.figures.lowest && c.parent.figures.quoted > 1 && <span className="ml-2 text-xs text-[hsl(var(--mdt-on))]">Lowest</span>}
        </span>
        {!nested && <span className="block text-xs text-muted-foreground"><span className="whitespace-nowrap tabular-nums">{supplierRfqNumber(c.parent.rfq.rfqNumber, c.row.recipient?.letter)}</span> · {c.parent.rfq.title}</span>}
        <span className="mt-0.5 block text-xs text-muted-foreground">{c.row.quote ? `Received ${receivedOn(c.row.quote)}` : chasing(c.row)}</span>
      </button>
      <span className="flex flex-shrink-0 flex-col items-end gap-1">
        {c.row.exGst !== null && (
          <span className="font-medium tabular-nums">{money(c.row.exGst)} <span className="text-xs font-normal text-muted-foreground">ex GST</span></span>
        )}
        {action(c) ?? <SupplierStatusDot status={c.row.status} className="text-xs text-muted-foreground" />}
      </span>
    </div>
  );

  return (
    <div className="flex-1 overflow-y-auto pb-24" data-testid="rfqs-phone-list">
      {sections.map((s) => (
        <section key={s.key}>
          {s.label && <h2 className="border-b border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-band))] px-4 py-2 text-[13px] font-semibold">{s.label}</h2>}
          {s.rows.map((r) => {
            if (r.kind === "supplier") return supplier(r, false);
            const open = opened.has(r.key);
            const low = r.figures.lowestExGst;
            return (
              <div key={r.key} className="border-b border-[hsl(var(--sheet-border))]" data-testid={`phone-rfq-${r.key}`}>
                <div className="flex items-start gap-1 py-3 pl-1.5 pr-4">
                  <button
                    type="button" onClick={() => toggle(r.key)} disabled={!r.suppliers.length} aria-expanded={open}
                    aria-label={open ? "Hide suppliers" : "Show suppliers"}
                    className="-mt-1.5 flex h-8 w-8 flex-shrink-0 items-center justify-center text-muted-foreground disabled:opacity-0"
                    data-testid={`phone-expand-${r.key}`}
                  >
                    {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  </button>
                  <button type="button" onClick={() => onOpen(r)} className="min-w-0 flex-1 text-left">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 break-words text-[15px] font-medium leading-5">{r.rfq.title}</span>
                      <span className="flex-shrink-0 text-right leading-5">
                        <span className={cn("block text-[15px] tabular-nums", low !== null ? "font-semibold" : "text-muted-foreground")}>{low !== null ? money(low) : "—"}</span>
                        {low !== null && <span className="block text-[11px] leading-4 text-muted-foreground">ex GST</span>}
                      </span>
                    </span>
                    <span className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      <span>
                        <span className="whitespace-nowrap tabular-nums">{r.rfq.rfqNumber}</span> · {r.figures.total ? `${r.figures.quoted}/${r.figures.total} quoted` : "No suppliers"} · <DueText rfq={r.rfq} prefix="Due " />
                      </span>
                      <RfqStatusDot status={r.rfq.status} />
                    </span>
                  </button>
                </div>
                {open && <div className="pb-2">{(childrenOf.get(r.key) ?? []).map((c) => supplier(c, true))}</div>}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
