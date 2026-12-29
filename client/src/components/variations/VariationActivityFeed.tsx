import { useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { variationDate, variationDateTime } from "./variationUi";

/**
 * What has actually happened to this variation, derived from its own records.
 *
 * Deliberately not a `variation_activity` table. RFQ's feed makes the argument
 * and it holds here: "deriving also means the feed can't drift from reality the
 * way a separately-written log can" — every entry below is a timestamp the
 * system needed anyway, on the variation or on one of its sends.
 *
 * This is also the only place `clientSignedIp` and `clientSignedUserAgent` are
 * ever shown. They have been recorded since the portal shipped and displayed
 * nowhere, which made the strongest evidence the app holds invisible to the
 * person who might need it.
 */

export interface VariationSendRow {
  id: string;
  sentAt: string | Date;
  sentById?: string | null;
  sentTo?: Array<{ name?: string; email: string }> | null;
  subject?: string | null;
  body?: string | null;
  hasPdf?: boolean;
  firstViewedAt?: string | Date | null;
  lastViewedAt?: string | Date | null;
  viewCount?: number | null;
  /** From the delivery log. Null for sends made before it shipped. */
  delivery?: {
    status?: string | null;
    detail?: string | null;
    updatedAt?: string | Date | null;
    provider?: string | null;
  } | null;
}

interface Entry {
  at: Date;
  label: string;
  detail?: ReactNode;
  tone?: "normal" | "good" | "bad";
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? null : d;
}

export function VariationActivityFeed({
  variation,
  variationId,
  userName,
}: {
  variation: any;
  variationId: string;
  /** A team member's name from their id. */
  userName: (id: string) => string;
}) {
  const { data: sends = [] } = useQuery<VariationSendRow[]>({
    queryKey: ["/api/variations", variationId, "sends"],
    enabled: !!variationId,
  });

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [];

    const created = toDate(variation?.createdAt);
    if (created) out.push({ at: created, label: variation?.createdById ? `Created by ${userName(variation.createdById)}` : "Created" });

    for (const s of sends) {
      const sentAt = toDate(s.sentAt);
      if (sentAt) {
        const to = (s.sentTo ?? []).map((r) => r.name || r.email).join(", ");
        out.push({
          at: sentAt,
          label: s.sentById ? `Sent to client by ${userName(s.sentById)}` : "Sent to client",
          detail: (
            <span className="flex items-center gap-1.5 flex-wrap">
              {to || "Client portal, no email"}
              {s.hasPdf && (
                <a
                  href={`/api/variations/${variationId}/sends/${s.id}/pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                  data-testid={`link-sent-pdf-${s.id}`}
                >
                  <Download className="h-3 w-3" />
                  the document sent
                </a>
              )}
            </span>
          ),
        });
      }

      // What the receiving server did with it, once it told us. "sent" adds
      // nothing here — the Sent entry above already says that — so only an
      // actual outcome earns a row.
      const d = s.delivery;
      const outcomeAt = toDate(d?.updatedAt);
      // "delayed" is not an outcome either — delivered or bounced follows it.
      if (d && d.status && d.status !== "sent" && d.status !== "delayed" && outcomeAt) {
        const bad = d.status === "bounced" || d.status === "failed" || d.status === "complained";
        out.push({
          at: outcomeAt,
          label:
            d.status === "delivered"
              ? "Delivered"
              : d.status === "bounced"
                ? "Bounced"
                : d.status === "complained"
                  ? "Marked as spam"
                  : "Failed to send",
          tone: bad ? "bad" : "good",
          detail: d.detail || undefined,
        });
      }

      // First open is the meaningful event; later opens are a count rather than
      // a row, or a client who re-reads it becomes the whole feed.
      const firstViewed = toDate(s.firstViewedAt);
      if (firstViewed) {
        const n = s.viewCount ?? 0;
        out.push({
          at: firstViewed,
          label: "Opened",
          detail: n > 1 ? `${n} times · last ${variationDateTime(s.lastViewedAt ?? firstViewed)}` : undefined,
        });
      }
    }

    const signed = toDate(variation?.clientSignedDate);
    if (signed) {
      const rejected = variation?.status === "rejected";
      out.push({
        at: signed,
        label: rejected ? "Rejected by client" : "Signed by client",
        tone: rejected ? "bad" : "good",
        detail: (
          <span className="flex flex-col gap-0.5">
            <span>{variation?.clientSignedName}</span>
            {/* The audit line. Quiet, but this is the part that matters if the
                signature is ever questioned. */}
            {(variation?.clientSignedIp || variation?.clientSignedUserAgent) && (
              <span className="break-all">
                {variation?.clientSignedIp ? `IP ${variation.clientSignedIp}` : null}
                {variation?.clientSignedIp && variation?.clientSignedUserAgent ? " · " : null}
                {variation?.clientSignedUserAgent}
              </span>
            )}
            {rejected && variation?.rejectionReason && (
              <span className="text-muted-foreground">{variation.rejectionReason}</span>
            )}
          </span>
        ),
      });
    }

    const approved = toDate(variation?.approvedDate);
    // Only a distinct entry when someone at the builder's end approved it. A
    // client signature stamps the same field in the same second, and showing
    // both would read as two approvals.
    if (approved && (!signed || Math.abs(approved.getTime() - signed.getTime()) > 5000)) {
      out.push({ at: approved, label: variation?.approvedBy ? `Approved by ${userName(variation.approvedBy)}` : "Approved", tone: "good" });
    }

    return out.sort((a, b) => b.at.getTime() - a.at.getTime());
  }, [variation, sends, variationId, userName]);

  if (entries.length === 0) return <p className="text-xs text-muted-foreground">Nothing has happened yet.</p>;

  return (
    <ol className="space-y-1.5" data-testid="variation-activity-feed">
      {entries.map((e, i) => (
        <li key={`${e.label}-${e.at.getTime()}-${i}`} className="text-[11.5px] leading-4">
          <p title={variationDateTime(e.at) ?? undefined}>
            <span className="tabular-nums text-muted-foreground">{variationDate(e.at)} · </span>
            <span className={cn(e.tone === "good" && "text-[hsl(var(--mdt-on))]", e.tone === "bad" && "text-[hsl(var(--mdt-danger))]")}>{e.label}</span>
          </p>
          {e.detail && <div className="break-words text-[11px] text-muted-foreground">{e.detail}</div>}
        </li>
      ))}
    </ol>
  );
}
