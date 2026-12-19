import { useEffect, useState } from 'react';
import type { Proposal } from '@shared/schema';
import { isProposalEditable } from '@shared/proposalLock';

/*
 * The stored PDF of a locked proposal: where it is, and fetching it once.
 *
 * Kept free of anything heavy — the app's start-up code imports it
 * (proposalWarmup.ts), so whatever it imports is in everyone's first download.
 */

type FrozenFacts = Pick<Proposal, 'id' | 'status' | 'sentPdfPath'> & { hasSentPdf?: boolean };

/**
 * Where a locked proposal's stored PDF is served from, or null if it has none.
 *
 * Sent proposals store the file the client was given; a Ready one stores the
 * document as it was when it was locked. The version in the query string is
 * the file itself: unlock, edit and lock again and the same proposal has a new
 * file, which a browser holding yesterday's would otherwise never ask for.
 */
export function frozenPdfHref(proposal: FrozenFacts | null | undefined): string | null {
  if (!proposal || isProposalEditable(proposal.status)) return null;
  if (!(proposal.hasSentPdf ?? !!proposal.sentPdfPath)) return null;
  const file = proposal.sentPdfPath?.split('/').pop();
  return `/api/proposals/${proposal.id}/frozen-pdf${file ? `?v=${encodeURIComponent(file)}` : ''}`;
}

let latest: { href: string; blob: Promise<Blob> } | null = null;

/**
 * The stored PDF's bytes. Whoever asks first starts the download — the start-up
 * warm-up, the page, or Send — and everyone else shares it. Only the latest
 * file is held; the browser's own cache keeps the rest.
 */
export function loadFrozenPdf(href: string): Promise<Blob> {
  if (latest?.href === href) return latest.blob;
  const blob = fetch(href, { credentials: 'include' }).then(async (res) => {
    if (!res.ok) throw new Error('Could not load the saved PDF. Unlock the proposal and lock it again.');
    return new Blob([await res.arrayBuffer()], { type: 'application/pdf' });
  });
  const entry = { href, blob };
  latest = entry;
  // A failed download is not an answer to keep: the next ask tries again.
  blob.catch(() => { if (latest === entry) latest = null; });
  return blob;
}

/** The stored PDF for the viewer. Null while it is on its way. */
export function useFrozenPdf(href: string | null): { blob: Blob | null; failed: boolean } {
  const [state, setState] = useState<{ href: string | null; blob: Blob | null; failed: boolean }>({ href: null, blob: null, failed: false });
  useEffect(() => {
    if (!href) return;
    let live = true;
    loadFrozenPdf(href).then(
      (blob) => { if (live) setState({ href, blob, failed: false }); },
      () => { if (live) setState({ href, blob: null, failed: true }); },
    );
    return () => { live = false; };
  }, [href]);
  return state.href === href ? state : { blob: null, failed: false };
}
