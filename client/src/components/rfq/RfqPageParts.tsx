/** Layout shared by the RFQ page and a supplier's page under it. */
import { useMemo } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { usePageCrumbs, type PageCrumb } from "@/components/layout/PageFrame";
import { cn } from "@/lib/utils";
import type { Project } from "@shared/schema";
import { formatRfqDate, type SupplierRfq } from "@shared/rfqSummary";
import { FileChip, money, quoteFiles, rfqListPath, rfqPath } from "./rfqUi";
import { chasing, receivedOn } from "./rfqRegister";

/** `<Project> › RFQs › RFQ-014 › Howes Linings`, whichever list you came through. */
export function useRfqCrumbs(inProject: string | undefined, rfq?: { id: string; rfqNumber: string; projectId?: string | null } | null, last?: string | null) {
  const { data: projects } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const crumbs = useMemo<PageCrumb[]>(() => [
    ...(inProject ? [{ label: projects?.find((p) => p.id === inProject)?.name ?? "Project", href: `/projects/${inProject}` }] : []),
    { label: "RFQs", href: rfqListPath(inProject) },
    ...(rfq ? [{ label: rfq.rfqNumber, href: last ? rfqPath(rfq.id, inProject) : undefined }] : []),
    ...(last ? [{ label: last }] : []),
    ...(!rfq && !last ? [{ label: "", pending: true }] : []),
  ], [inProject, projects, rfq?.id, rfq?.rfqNumber, last]);
  usePageCrumbs(crumbs, projects?.find((p) => p.id === (rfq?.projectId || inProject))?.name);
}

export const barButton = "h-6 rounded-md px-2 text-[13px] text-foreground hover:bg-[hsl(var(--mdt-hover))] disabled:opacity-50 whitespace-nowrap";

export function RfqBar({ back, onBack, label, children }: { back: string; onBack?: () => void; label: React.ReactNode; children?: React.ReactNode }) {
  const [, navigate] = useLocation();
  return (
    <div className="flex h-10 flex-shrink-0 items-center gap-1 border-b border-[hsl(var(--sheet-border))] px-3 sm:px-5" data-testid="rfq-toolbar">
      <button type="button" onClick={() => (onBack ? onBack() : navigate(back))} aria-label="Back" className="-ml-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md hover:bg-[hsl(var(--mdt-hover))]" data-testid="button-back"><ArrowLeft className="h-4 w-4" /></button>
      <span className="flex min-w-0 flex-1 items-center gap-1 truncate text-[13px] text-muted-foreground">{label}</span>
      <div className="flex flex-shrink-0 items-center gap-0.5 sm:gap-1.5">{children}</div>
    </div>
  );
}

export function Section({ title, hint, actions, small, children, testId }: {
  title: string; hint?: React.ReactNode; actions?: React.ReactNode; small?: boolean; children: React.ReactNode; testId?: string;
}) {
  return (
    <section data-testid={testId}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className={cn("font-semibold", small ? "text-base lg:text-sm" : "text-base")}>
          {title}{hint && <span className="ml-2 text-xs font-normal text-muted-foreground">{hint}</span>}
        </h2>
        {actions && <div className="flex items-center gap-4 text-[13px]">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
export const textButton = "text-[13px] text-muted-foreground hover:text-foreground";

/** Label on the left, value on the right. */
export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[104px_minmax(0,1fr)] items-start gap-2 py-1 text-xs leading-5">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

/** Everything about one supplier's quote: what a row opens to, and what their own page shows. */
export function QuoteFacts({ row }: { row: SupplierRfq }) {
  const { quote, recipient } = row;
  const files = quoteFiles(quote);
  const muted = <span className="text-muted-foreground">Not given</span>;
  return (
    <>
      {quote && (
        <>
          <Fact label="GST"><span className="tabular-nums">{money(row.gst!)} · {money(row.incGst!)} inc GST</span></Fact>
          <Fact label="Inclusions"><span className="whitespace-pre-wrap">{quote.inclusions || muted}</span></Fact>
          <Fact label="Exclusions"><span className="whitespace-pre-wrap">{quote.exclusions || muted}</span></Fact>
          <Fact label="Quote PDF">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {files.length ? files.map((f, i) => <FileChip key={i} {...f} />) : <span className="text-muted-foreground">None attached</span>}
              <span className="text-muted-foreground">
                Received {receivedOn(quote)}{quote.validUntil && ` · valid until ${formatRfqDate(quote.validUntil)}`}{quote.quoteReference && ` · ${quote.quoteReference}`}
              </span>
            </span>
          </Fact>
          {quote.leadTime && <Fact label="Lead time">{quote.leadTime}</Fact>}
          {quote.notes && <Fact label="Notes"><span className="whitespace-pre-wrap">{quote.notes}</span></Fact>}
        </>
      )}
      <Fact label="Delivery">
        {recipient?.isExternal || !recipient ? "Tracked only" : recipient.sentAt ? "Sent via Morada" : "Send via Morada"}
        {!quote && <span className="text-muted-foreground"> · {chasing(row)}</span>}
      </Fact>
    </>
  );
}

export function RfqMissing({ loading, back }: { loading: boolean; back: string }) {
  const [, navigate] = useLocation();
  return loading ? (
    <div className="flex h-full items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" /></div>
  ) : (
    <div className="flex h-full flex-col items-center justify-center gap-3">
      <p className="text-sm text-muted-foreground">This isn't here any more, or you can't see it.</p>
      <Button variant="outline" size="sm" onClick={() => navigate(back)}>Back to RFQs</Button>
    </div>
  );
}
