import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';

/** How long the preview waits after the last edit before rebuilding. */
export const PREVIEW_DEBOUNCE_MS = 500;

export type EstimateFullData = Record<string, unknown>;

/**
 * The estimates a proposal prints, from ONE cache.
 *
 * The builder used to fetch /api/estimates/:id/full twice per build — once in
 * a "hydrate for download" effect whose result nothing read, and again inside
 * every PDF build. Through react-query the request is made once per estimate
 * and shared by every reader, and a rebuild for a text edit costs no network.
 */
export function useProposalEstimates(estimateIds: string[]) {
  const ids = useMemo(() => Array.from(new Set(estimateIds.filter(Boolean))).sort(), [estimateIds]);
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['/api/estimates', id, 'full'],
      staleTime: 30_000,
    })),
  });
  const settled = results.every((r) => r.isFetched || r.isError);
  const dataKey = results.map((r) => r.dataUpdatedAt).join(',');
  const data = useMemo(() => {
    const map: Record<string, EstimateFullData> = {};
    ids.forEach((id, i) => {
      const d = results[i]?.data;
      if (d) map[id] = d as EstimateFullData;
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(','), dataKey]);
  return { data, settled };
}

interface Options {
  /** Off when there is nothing to build (the frozen PDF is shown instead). */
  enabled: boolean;
  /** False until every input the document needs has arrived. */
  ready: boolean;
  /**
   * Builds the document. Read from a ref at the moment a build starts, so it
   * always sees the latest inputs without restarting anything by changing.
   */
  build: () => Promise<Blob>;
  /** Anything whose change should produce a new document. */
  deps: unknown[];
}

/**
 * The live preview's PDF, built at most one at a time.
 *
 * @react-pdf renders on the main thread and cannot be cancelled. The old effect
 * restarted on every input change and "cancelled" by discarding the result, so
 * each restart left the previous render still running: four inputs arriving
 * one after another meant four full renders fighting for the thread, which is
 * how a draft took 25 seconds and a sent proposal 50.
 *
 * Here a change only marks the document dirty. After a short pause (so typing
 * does not rebuild per keystroke) one build runs; anything that changes while
 * it runs waits for it and then triggers exactly one more build with the
 * latest inputs. Only the newest finished build is ever shown.
 */
export function useProposalPdf({ enabled, ready, build, deps }: Options) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const buildRef = useRef(build);
  buildRef.current = build;
  const running = useRef(false);
  const dirty = useRef(false);
  const urlRef = useRef<string | null>(null);
  const alive = useRef(true);
  const hasBuilt = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    };
  }, []);

  const run = async () => {
    if (running.current) {
      dirty.current = true;
      return;
    }
    running.current = true;
    dirty.current = false;
    setIsGenerating(true);
    try {
      const next = await buildRef.current();
      // Builds never overlap, so this is always the newest finished document.
      // If inputs changed while it rendered, it is shown anyway (it is still
      // newer than what is on screen) and the follow-up build replaces it.
      if (alive.current) {
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        const nextUrl = URL.createObjectURL(next);
        urlRef.current = nextUrl;
        setUrl(nextUrl);
        setBlob(next);
        hasBuilt.current = true;
      }
    } catch (error) {
      console.error('Error generating PDF:', error);
    } finally {
      running.current = false;
      if (alive.current) {
        if (dirty.current) {
          void run();
        } else {
          setIsGenerating(false);
        }
      }
    }
  };

  useEffect(() => {
    if (!enabled || !ready) return;
    // The first document is wanted now; later ones wait out the typing.
    const delay = hasBuilt.current ? PREVIEW_DEBOUNCE_MS : 0;
    dirty.current = true;
    if (!running.current) setIsGenerating(true);
    const t = setTimeout(() => { void run(); }, delay);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ready, ...deps]);

  return { blob, url, isGenerating: enabled && isGenerating };
}
