import type { Proposal } from '@shared/schema';
import { queryClient } from '@/lib/queryClient';
import { frozenPdfHref, loadFrozenPdf } from '@/components/proposals/frozenPdf';

const PROPOSAL_PATH =
  /^\/(?:projects\/[^/]+\/)?proposals\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

/** The proposal a path opens, or null. */
export function proposalIdFromPath(pathname: string): string | null {
  return PROPOSAL_PATH.exec(pathname)?.[1] ?? null;
}

/**
 * A new tab opened straight onto a proposal.
 *
 * Left to itself everything queues: sign-in check, then the page's code, then
 * the proposal, then its PDF, each waiting for the last. None of them needs
 * the one before to have finished, only to be asked for, so they all start
 * here. The server still decides who may read what: signed out, these come
 * back 401 and the sign-in page shows as usual.
 */
export function warmProposalFromUrl(pathname: string = window.location.pathname): void {
  const id = proposalIdFromPath(pathname);
  if (!id) return;
  const quiet = () => {};
  import('@/pages/ProposalDetail').catch(quiet);
  import('@/components/proposals/PDFPreview').catch(quiet);
  import('@/lib/pdfWorker').then((m) => m.primePdfWorker()).catch(quiet);
  queryClient
    .fetchQuery<Proposal>({ queryKey: ['/api/proposals', id] })
    .then((proposal) => {
      const href = frozenPdfHref(proposal);
      if (href) return loadFrozenPdf(href);
    })
    .catch(quiet);
}
