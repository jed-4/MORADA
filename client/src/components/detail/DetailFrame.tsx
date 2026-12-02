import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The one frame for a document-shaped detail page — bill, PO, variation,
 * allowance, RFQ, client invoice.
 *
 * The header and every card share the same left and right edge. Before this,
 * each page drew its header full width over a body capped at 896, 1152 or
 * 1240px, so nothing lined up (Jed, 12-01).
 *
 * Why a component that owns the scroll area and not a class on each page: the
 * bill page capped its DIRECT children (`[&>*]:max-w-[1240px]`), and a
 * `<fieldset class="contents">` around the cost lines swallowed the cap — in
 * edit mode only, so the lines ran full width. Here the cap is on the column
 * itself, so no wrapper inside it can escape.
 *
 * The header sticks inside the scroll area rather than sitting above it, so a
 * scrollbar can never push the two out of line with each other.
 */
export function DetailFrame({
  header,
  children,
  className,
  "data-testid": testId,
}: {
  header: ReactNode;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <div className="flex-1 min-h-0 min-w-0 overflow-auto" data-testid={testId}>
      {/* 1280 of content + 12px gutters. */}
      <div className={cn("mx-auto w-full max-w-[1304px] px-3 pb-6", className)}>
        <div className="md:sticky md:top-0 z-20 bg-background pt-3 pb-3 space-y-2">{header}</div>
        {/* gap, not space-y: margins are lost on a `display: contents` wrapper. */}
        <div className="flex flex-col gap-3 min-w-0">{children}</div>
      </div>
    </div>
  );
}
