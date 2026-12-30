/** What a supplier sees from their link: the package, and a form to price it. No login. */
import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/ui/numeric-input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { PortalLayout } from "@/components/portal/PortalLayout";
import { PortalError, PortalLoading } from "@/components/portal/PortalStateBoundary";
import { groupBySection, qtyText } from "@/components/rfq/RfqScopeTable";
import { money, RfqDateField } from "@/components/rfq/rfqUi";
import { plainText } from "@/components/rfq/useRfqPdf";
import { cn } from "@/lib/utils";
import { dollarsToCents, exGstFromInc, incGstFromEx } from "@shared/money";
import { formatRfqDate, rfqNumberText } from "@shared/rfqSummary";
import { isPastDue } from "@shared/rfqStatus";

interface PortalRfq {
  rfq: {
    rfqNumber: string; title: string; description?: string | null; scope?: string | null; dueDate?: string | null; deadline?: string | null;
    customTerms?: string | null; attachmentFileNames?: string[] | null;
  };
  items: { id: string; section: string | null; description: string; quantity: string | null; unit: string | null; notes: string | null }[];
  project: { name: string; address: string | null } | null;
  builder: { companyName: string | null; contactName: string | null; email: string | null; phone: string | null };
  supplierName: string | null;
  supplierEmail: string | null;
  alreadySubmitted: boolean;
}

const GRID = "grid grid-cols-[minmax(0,1fr)_64px_64px] gap-x-3 px-3";

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return <section><h2 className="mb-3 text-base font-semibold">{title}</h2>{children}</section>;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0 space-y-1 font-normal"><span className="text-[13px] text-muted-foreground">{label}</span>{children}</label>;
}

export default function RFQPortal() {
  const { token } = useParams<{ token: string }>();
  const { toast } = useToast();
  const [data, setData] = useState<PortalRfq | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [form, setForm] = useState({
    supplierName: "", supplierEmail: "", amount: null as number | null, basis: "ex" as "ex" | "inc", quoteReference: "", leadTime: "",
    validUntil: null as Date | null, inclusions: "", exclusions: "", notes: "",
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const res = await fetch(`/api/portal/rfq/${token}`);
        const body = await res.json();
        if (!res.ok) return setError(body.error || "Couldn't load this request");
        setData(body);
        setSubmitted(!!body.alreadySubmitted);
        set({ supplierName: body.supplierName ?? "", supplierEmail: body.supplierEmail ?? "" });
      } catch {
        setError("Couldn't connect. Check your internet and try again.");
      }
    })();
  }, [token]);

  const cents = form.amount === null ? 0 : dollarsToCents(form.amount);
  const inc = form.basis === "ex" ? incGstFromEx(cents) : cents;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cents <= 0) return;
    setSubmitting(true);
    try {
      const { amount, basis, validUntil, ...rest } = form;
      const res = await fetch(`/api/portal/rfq/${token}/submit-quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...rest, totalAmount: amount, amountIsExGst: basis === "ex", validUntil: validUntil?.toISOString() }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Try again in a moment.");
      setSubmitted(true);
      window.scrollTo(0, 0);
    } catch (err: any) {
      toast({ title: "Your quote didn't send", description: err.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  if (error) return <PortalError title="Couldn't open this request" description={error} />;
  if (!data) return <PortalLoading message="Loading request…" />;

  const { rfq, items, project, builder } = data;
  const from = builder.companyName || "The builder";
  const late = !!rfq.dueDate && isPastDue(rfq.dueDate);

  if (submitted) return (
    <PortalLayout title="Request for quote" subtitle={rfqNumberText(rfq.rfqNumber)} maxWidth="max-w-3xl">
      <div className="flex items-start gap-3 py-10" data-testid="portal-submitted">
        <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0 text-status-success" />
        <div>
          <h1 className="text-lg font-semibold">Quote sent</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {from} has your quote for {rfq.title}.{builder.email && ` If anything changes, email ${builder.email}.`}
          </p>
        </div>
      </div>
    </PortalLayout>
  );

  const facts: [string, React.ReactNode][] = [
    ["Project", project?.name],
    ["Site", project?.address],
    ["Quote due", rfq.dueDate && <span className={late ? "text-destructive" : ""}>{formatRfqDate(rfq.dueDate)}{late && " (past due)"}</span>],
    ["Work needed by", formatRfqDate(rfq.deadline)],
    ["Contact", [builder.contactName, builder.phone, builder.email].filter(Boolean).join(" · ")],
  ];
  const words = [rfq.description, rfq.scope].map(plainText).filter(Boolean);
  const terms = plainText(rfq.customTerms);

  return (
    <PortalLayout title="Request for quote" subtitle={rfqNumberText(rfq.rfqNumber)} maxWidth="max-w-3xl">
      <div className="space-y-8 text-sm">
        <div>
          <h1 className="break-words text-2xl font-bold">{rfq.title}</h1>
          <p className="mt-1 text-muted-foreground">{from} would like a price from you.</p>
          <dl className="mt-4 grid grid-cols-[112px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
            {facts.filter(([, v]) => v).map(([label, v]) => (
              <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 break-words">{v}</dd></div>
            ))}
          </dl>
        </div>

        {(words.length > 0 || items.length > 0) && (
          <Block title="Scope of work">
            {words.map((w, i) => <p key={i} className="mb-3 whitespace-pre-wrap break-words">{w}</p>)}
            {items.length > 0 && (
              <div className="overflow-hidden rounded-lg border bg-card text-[13px]" data-testid="portal-scope">
                <div className={cn(GRID, "bg-muted/50 py-2 text-xs text-muted-foreground")}><span>Item</span><span className="text-right">Qty</span><span>Unit</span></div>
                {groupBySection(items).map((s) => (
                  <div key={s.name || "none"}>
                    {s.name && <p className="border-t bg-muted px-3 py-2 font-semibold">{s.name}</p>}
                    {s.items.map((i) => (
                      <div key={i.id} className={cn(GRID, "border-t py-2")}>
                        <span className="min-w-0 break-words">{i.description}{i.notes && <span className="block text-xs text-muted-foreground">{i.notes}</span>}</span>
                        <span className="text-right tabular-nums">{qtyText(i.quantity)}</span>
                        <span className="break-words">{i.unit}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </Block>
        )}

        {!!rfq.attachmentFileNames?.length && (
          <Block title="Drawings and documents">
            <ul className="space-y-1.5">
              {/* Through the token: the plain file address needs a login. */}
              {rfq.attachmentFileNames.map((name, i) => (
                <li key={i}>
                  <a href={`/api/portal/rfq/${token}/attachments/${i}`} target="_blank" rel="noopener noreferrer" className="break-words underline underline-offset-2">{name || `Attachment ${i + 1}`}</a>
                </li>
              ))}
            </ul>
          </Block>
        )}

        {terms && (
          <details>
            <summary className="cursor-pointer text-base font-semibold">Terms and conditions</summary>
            <p className="mt-3 whitespace-pre-wrap break-words text-[13px] text-muted-foreground">{terms}</p>
          </details>
        )}

        <Block title="Your quote">
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name or company"><Input value={form.supplierName} onChange={(e) => set({ supplierName: e.target.value })} data-testid="input-supplier-name" /></Field>
              <Field label="Email"><Input type="email" value={form.supplierEmail} onChange={(e) => set({ supplierEmail: e.target.value })} data-testid="input-supplier-email" /></Field>
            </div>
            <div>
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Field label="Total price">
                    <span className="relative block">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
                      <NumericInput
                        value={form.amount} onCommit={(amount) => set({ amount })} min={0} placeholder="0.00" data-testid="input-total-amount"
                        className="h-9 w-full rounded-md border border-input bg-card pl-7 pr-3 outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      />
                    </span>
                  </Field>
                </div>
                <div className="flex h-9 rounded-md border bg-card p-0.5" role="radiogroup" aria-label="GST">
                  {(["ex", "inc"] as const).map((b) => (
                    <button
                      key={b} type="button" role="radio" aria-checked={form.basis === b} onClick={() => set({ basis: b })} data-testid={`basis-${b}`}
                      className={cn("whitespace-nowrap rounded px-3 text-[13px]", form.basis === b ? "bg-muted font-medium" : "text-muted-foreground")}
                    >
                      {b} GST
                    </button>
                  ))}
                </div>
              </div>
              {cents > 0 && <p className="mt-1.5 text-[13px] tabular-nums text-muted-foreground">{money(exGstFromInc(inc))} ex GST · {money(inc)} inc GST</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Your quote number"><Input value={form.quoteReference} onChange={(e) => set({ quoteReference: e.target.value })} placeholder="Optional" data-testid="input-quote-reference" /></Field>
              <Field label="Lead time"><Input value={form.leadTime} onChange={(e) => set({ leadTime: e.target.value })} placeholder="e.g. 2 weeks" data-testid="input-lead-time" /></Field>
              <Field label="Valid until">
                <RfqDateField
                  value={form.validUntil} onChange={(validUntil) => set({ validUntil })} placeholder="Optional" testId="button-valid-until"
                  className="flex h-9 w-full items-center rounded-md border border-input bg-card px-3 text-left text-sm"
                />
              </Field>
            </div>
            <Field label="What's included"><Textarea rows={3} value={form.inclusions} onChange={(e) => set({ inclusions: e.target.value })} data-testid="textarea-inclusions" /></Field>
            <Field label="What's not included"><Textarea rows={3} value={form.exclusions} onChange={(e) => set({ exclusions: e.target.value })} data-testid="textarea-exclusions" /></Field>
            <Field label="Anything else"><Textarea rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} data-testid="textarea-notes" /></Field>
            <Button type="submit" className="w-full sm:w-auto" disabled={submitting || cents <= 0} data-testid="button-submit-quote">
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send quote
            </Button>
          </form>
        </Block>
      </div>
    </PortalLayout>
  );
}
