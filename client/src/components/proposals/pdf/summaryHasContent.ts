/**
 * Whether a Summary section has anything to print.
 *
 * With the figures on the payment schedule, a Summary that was only ever its
 * totals has nothing left to say, and every existing proposal has one — so
 * without this they all gained a page holding a heading and white space.
 *
 * ProposalDocument has to ask this BEFORE it opens a sheet: returning null
 * from inside the component is too late, the page already exists.
 */
export function summaryHasContent(
  section: { content?: unknown; description?: string | null; descriptionHtml?: string | null },
  showTotals: boolean,
): boolean {
  if (showTotals) return true;
  const strip = (v: string | null | undefined) => (v ?? '').replace(/<[^>]*>/g, '').trim();
  const body = ((section.content as Record<string, unknown> | null)?.summaryText as string) || '';
  return (
    strip(body).length > 0 ||
    strip(section.descriptionHtml).length > 0 ||
    strip(section.description).length > 0
  );
}
