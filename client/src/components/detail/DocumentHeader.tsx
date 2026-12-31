import { usePageTitle } from "@/components/layout/PageFrame";
import type { ReactNode } from "react";
import { useLocation } from "wouter";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { displayNumber } from "@shared/documentNumbers";
import { MoneyStrip, type MoneyStripItem } from "./MoneySummary";

/**
 * The header card for a document-shaped detail page: an identity row (back,
 * number, status, context, actions) over a strip of the figures that matter.
 *
 * Distinct from `DetailPageHeader`, which is the flush 36px application bar
 * used where a page has no money to state. This one is a card, sits inside the
 * scrolling column, and carries the strip. A page uses one or the other.
 *
 * The strip is the part worth having in one place. Before it, the variation
 * page rendered `Subtotal $1,019.09 | GST $101.91 | Total $1,121` as three
 * figures at one size, one weight and one colour — the total, which is the
 * number the document exists to state, was styled like a footnote.
 */
export interface DocumentHeaderProps {
  /** Business-level list path, e.g. "/variations". Project context is re-applied. */
  backTo?: string;
  projectId?: string | null;
  /** Overrides `backTo` — for a page that has unsaved-changes handling. */
  onBack?: () => void;

  /** The document's number or name — 6702-VO-001, a template's name. */
  title: string;
  /** The number, when `title` is a name. Goes first, and names the breadcrumb and browser tab. */
  number?: string | null;
  /** Right after the number: the pencil on a draft. */
  numberAction?: ReactNode;
  /** The job, for the browser tab. */
  projectName?: string | null;
  /** Status pill. Pass a `<StatusBadge />`. */
  status?: ReactNode;
  /** Quiet context to the right of the status — the project, the estimate. */
  context?: string | null;
  /** A small flag right after the context, e.g. a bill's "Reimburse" chip. */
  contextAfter?: ReactNode;

  /** Secondary buttons. */
  actions?: ReactNode;
  /** The one filled button, rendered last. */
  primaryAction?: ReactNode;

  /** Figures under the identity row. Omit for a document with no money. */
  strip?: MoneyStripItem[];
  /** The headline figure, pushed right. */
  headline?: { label: string; value: string; className?: string };

  className?: string;
  "data-testid"?: string;
}

export function DocumentHeader({
  backTo,
  projectId,
  onBack,
  title,
  number,
  numberAction,
  projectName,
  status,
  context,
  contextAfter,
  actions,
  primaryAction,
  strip,
  headline,
  className,
  "data-testid": testId,
}: DocumentHeaderProps) {
  const [, setLocation] = useLocation();

  const goBack = () => {
    if (onBack) return onBack();
    if (!backTo) return;
    // Back from a project-scoped record returns to that project's list, not the
    // business-level one — losing project context on the way out was a real
    // complaint about the RFQ pages.
    setLocation(projectId ? `/projects/${projectId}${backTo}` : backTo);
  };
  usePageTitle(displayNumber(number) || title, projectName);

  return (
    <div
      className={cn("rounded-[10px] border border-border bg-card overflow-hidden", className)}
      data-testid={testId}
    >
      <div
        className={cn(
          "min-h-11 px-3.5 flex items-center gap-2.5 max-md:flex-wrap max-md:py-2",
          (strip || headline) && "border-b border-border/60",
        )}
      >
        {(backTo || onBack) && (
          <button
            type="button"
            onClick={goBack}
            className="h-6 w-6 rounded-md hover-elevate active-elevate-2 flex items-center justify-center flex-shrink-0"
            aria-label="Back"
            data-testid="button-back"
          >
            <ArrowLeft className="h-4 w-4 text-muted-foreground" />
          </button>
        )}

        {/* The number never gives way to the context beside it — "RF…" told
            you nothing; the context truncates instead. */}
        {number && (
          <span className="flex-shrink-0 whitespace-nowrap text-xs font-medium tabular-nums text-muted-foreground" data-testid="text-detail-number">
            {displayNumber(number)}
          </span>
        )}
        {number && numberAction}
        <span
          className={cn("doc-title whitespace-nowrap tabular-nums", number ? "min-w-0 truncate" : "flex-shrink-0")}
          data-testid="text-detail-title"
        >
          {title}
        </span>
        {!number && numberAction}

        {status}

        {context && <span className="doc-body-muted truncate min-w-0">{context}</span>}
        {contextAfter}

        <span className="flex-1" />

        {actions && <div className="flex items-center gap-1.5 flex-shrink-0">{actions}</div>}
        {primaryAction}
      </div>

      {(strip || headline) && <MoneyStrip items={strip ?? []} headline={headline} />}
    </div>
  );
}
