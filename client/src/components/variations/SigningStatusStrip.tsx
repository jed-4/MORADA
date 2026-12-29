import { cn } from "@/lib/utils";
import { variationDateTime } from "./variationUi";

/**
 * Where a variation is up to with the client: sent → opened → signed.
 *
 * All four timestamps have been recorded since the portal shipped, and none of
 * them were shown anywhere in the app — a grep for `clientSignedName`,
 * `portalViewedAt` and `portalSentAt` across VariationDetail returned nothing.
 * So you could send a variation and have no way to tell whether it had been
 * delivered, opened, or signed.
 *
 * It also disambiguates `pending`, which means two different things: sending
 * sets it, and the client signing ALSO sets it. Nothing on the status chip
 * distinguishes "waiting on them" from "they have signed, waiting on you" —
 * only `clientSignedName` does, and it was invisible.
 */

/** What became of the last email, from the delivery log. */
export interface SigningDelivery {
  status?: string | null;
  detail?: string | null;
}

export interface SigningStatusStripProps {
  portalSentAt?: string | Date | null;
  portalViewedAt?: string | Date | null;
  clientSignedName?: string | null;
  clientSignedDate?: string | Date | null;
  status?: string | null;
  rejectionReason?: string | null;
  /** The outcome of the most recent send. Without it "Sent" means only that a
   *  provider accepted the message — which is exactly how a variation went to
   *  a mistyped address and sat there looking fine. */
  delivery?: SigningDelivery | null;
  className?: string;
}

const when = variationDateTime;

function Step({ label, detail, done, tone = "done" }: { label: string; detail: string; done: boolean; tone?: "done" | "bad" }) {
  return (
    <div className="flex items-start gap-2 py-1 text-xs leading-4">
      <span
        className={cn(
          "mt-[4.5px] h-[7px] w-[7px] flex-shrink-0 rounded-full",
          !done ? "bg-[hsl(var(--mdt-off))]" : tone === "bad" ? "bg-[hsl(var(--mdt-danger))]" : "bg-[hsl(var(--mdt-on))]",
        )}
        aria-hidden
      />
      <span className={cn("flex-shrink-0", done ? "font-medium" : "text-muted-foreground")}>{label}</span>
      <span className="ml-auto min-w-0 break-words text-right tabular-nums text-muted-foreground">{detail}</span>
    </div>
  );
}

export function SigningStatusStrip({
  portalSentAt,
  portalViewedAt,
  clientSignedName,
  clientSignedDate,
  status,
  rejectionReason,
  delivery,
  className,
}: SigningStatusStripProps) {
  const sent = when(portalSentAt);
  const viewed = when(portalViewedAt);
  const signed = when(clientSignedDate);
  const rejected = status === "rejected";

  // A bounce or a hard failure means the client never received it. That has to
  // outrank the timestamp, or the strip keeps reassuring you about an email
  // that was rejected minutes later.
  const undelivered =
    delivery?.status === "bounced" || delivery?.status === "failed" || delivery?.status === "complained";
  const deliveryLabel =
    delivery?.status === "bounced"
      ? "Bounced"
      : delivery?.status === "failed"
        ? "Failed to send"
        : delivery?.status === "complained"
          ? "Marked as spam"
          : delivery?.status === "delivered"
            ? "Delivered"
            : "Sent";

  return (
    <div className={className} data-testid="signing-status">
      <Step
        label={sent ? deliveryLabel : "Sent"}
        detail={sent ?? "Not sent yet"}
        done={!!sent}
        tone={undelivered ? "bad" : "done"}
      />
      <Step
        label="Opened"
        detail={viewed ?? (sent ? "Not opened yet" : "—")}
        done={!!viewed}
      />
      {rejected ? (
        <Step
          label="Rejected"
          detail={clientSignedName ? `${clientSignedName}${signed ? ` · ${signed}` : ""}` : (signed ?? "Rejected")}
          done
          tone="bad"
        />
      ) : (
        <Step
          label="Signed"
          detail={
            clientSignedName
              ? `${clientSignedName}${signed ? ` · ${signed}` : ""}`
              : sent
                ? "Awaiting signature"
                : "—"
          }
          done={!!clientSignedName}
        />
      )}

      {undelivered && (
        <p className="mt-1.5 text-xs text-[hsl(var(--mdt-danger))]" data-testid="text-delivery-problem">
          <span className="mr-1 font-semibold">Not delivered.</span>
          {delivery?.detail || "The email did not reach the recipient. Check the address and send it again."}
        </p>
      )}

      {rejected && rejectionReason && (
        <p className="mt-1.5 whitespace-pre-wrap text-xs text-muted-foreground">
          <span className="mr-1 font-semibold text-foreground">Reason:</span>
          {rejectionReason}
        </p>
      )}
    </div>
  );
}
