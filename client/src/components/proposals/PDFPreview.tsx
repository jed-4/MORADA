import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Document, Page } from 'react-pdf';
import { Loader2, Minus, Plus } from 'lucide-react';
import { usePdfWorkerReady } from '@/lib/pdfWorker';
import { cn } from '@/lib/utils';

/** Prefix of the named destination each proposal section carries (ProposalDocument). */
export const SECTION_DESTINATION_PREFIX = 'morada-section-';

type PdfFile = Blob | string;

/** What pdf.js hands back from <Document onLoadSuccess>, as far as we use it. */
interface LoadedPdf {
  numPages: number;
  getDestinations: () => Promise<Record<string, unknown[]>>;
  getPageIndex: (ref: unknown) => Promise<number>;
}

interface PDFPreviewProps {
  /**
   * The document: a Blob in the builder, where the PDF is generated in-page, or
   * a URL where a stored copy is streamed (the frozen PDF of a sent proposal,
   * the client portal).
   */
  pdfBlob: PdfFile;
  /** A newer document is being built. Shown as a pill; the current pages stay. */
  busy?: boolean;
  /** Show the floating "Page X of Y · − 100% + · Fit width" bar. */
  showToolbar?: boolean;
  /** Extra note at the end of the bar, e.g. "Served from frozen PDF". */
  toolbarNote?: React.ReactNode;
  /** Zero-based page to outline in the brand colour (the selected section). */
  highlightPage?: number | null;
  /** Pill shown above the highlighted page. */
  highlightLabel?: string | null;
  /** Bump `nonce` to scroll to `page` (zero-based) again. */
  scrollRequest?: { page: number; nonce: number } | null;
  /** A page was clicked (zero-based). */
  onPageClick?: (page: number) => void;
  /** Section id → zero-based page, read from the document's named destinations. */
  onSectionPages?: (pages: Record<string, number>) => void;
  className?: string;
}

/** A4 at 72dpi — the width pdf.js renders at scale 1, before the first page reports. */
const A4_WIDTH_PT = 595;
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const PAGE_GAP_PX = 16;

/**
 * Two slots, one visible.
 *
 * A new document is drawn into the hidden slot while the visible one stays on
 * screen; only when every page of the new one has painted do the slots swap.
 * The old viewer remounted <Document> on every change (its `key` was the
 * document epoch), which dropped the page count to zero and left a blank white
 * pane for the whole of the next build — ~25 seconds on a draft.
 *
 * Both slots live in the same scroll container and lay out identically, so the
 * swap keeps the reader's place: no jump to page one after every keystroke.
 */
interface Slot {
  file: PdfFile | null;
  /** Bumped whenever a new file lands in the slot, so a stale render cannot complete it. */
  gen: number;
}

export function PDFPreview({
  pdfBlob,
  busy,
  showToolbar = false,
  toolbarNote,
  highlightPage = null,
  highlightLabel = null,
  scrollRequest = null,
  onPageClick,
  onSectionPages,
  className,
}: PDFPreviewProps) {
  const workerState = usePdfWorkerReady();

  const [slots, setSlots] = useState<[Slot, Slot]>(() => [
    { file: pdfBlob, gen: 1 },
    { file: null, gen: 0 },
  ]);
  const [visible, setVisible] = useState<0 | 1>(0);
  const visibleRef = useRef<0 | 1>(0);
  visibleRef.current = visible;
  const [pageCounts, setPageCounts] = useState<[number, number]>([0, 0]);
  const renderedRef = useRef<[Set<number>, Set<number>]>([new Set(), new Set()]);
  const pdfRef = useRef<[LoadedPdf | null, LoadedPdf | null]>([null, null]);
  const [failed, setFailed] = useState(false);
  // Loaded, and it really has no pages (a proposal with every section off).
  const [loadedEmpty, setLoadedEmpty] = useState<[boolean, boolean]>([false, false]);
  // Page elements per slot, so a swap never leaves the old document's pages
  // answering for the new one's.
  const pageEls = useRef<[Map<number, HTMLDivElement>, Map<number, HTMLDivElement>]>([new Map(), new Map()]);

  // A new file goes into whichever slot is NOT on screen — unless nothing is
  // showing yet (the first load is still drawing, or failed), when it simply
  // replaces that load in place.
  const lastFile = useRef<PdfFile>(pdfBlob);
  useEffect(() => {
    if (pdfBlob === lastFile.current) return;
    lastFile.current = pdfBlob;
    setFailed(false);
    const showing = !!slots[visible].file && pageCounts[visible] > 0;
    const slot: 0 | 1 = showing ? (visible === 0 ? 1 : 0) : visible;
    renderedRef.current[slot] = new Set();
    pdfRef.current[slot] = null;
    pageEls.current[slot].clear();
    setSlots((prev) => {
      const next: [Slot, Slot] = [{ ...prev[0] }, { ...prev[1] }];
      next[slot] = { file: pdfBlob, gen: prev[slot].gen + 1 };
      return next;
    });
    setPageCounts((c) => {
      const n: [number, number] = [c[0], c[1]];
      n[slot] = 0;
      return n;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfBlob]);

  const incoming: 0 | 1 = visible === 0 ? 1 : 0;
  const swapPending = !!slots[incoming].file && slots[incoming].gen > 0 && lastFile.current === slots[incoming].file;

  // ---- width / zoom ------------------------------------------------------
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [workerState]);

  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const fitWidth = Math.max(240, Math.min(containerWidth - 32, 900));
  const pageWidth = zoom === 'fit' ? fitWidth : Math.round(A4_WIDTH_PT * zoom);
  const zoomPercent = Math.round((pageWidth / A4_WIDTH_PT) * 100);

  const stepZoom = (dir: 1 | -1) => {
    const current = pageWidth / A4_WIDTH_PT;
    const next = dir > 0
      ? ZOOM_STEPS.find((z) => z > current + 0.01) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
      : [...ZOOM_STEPS].reverse().find((z) => z < current - 0.01) ?? ZOOM_STEPS[0];
    setZoom(next);
  };

  // ---- page tracking -----------------------------------------------------
  const [currentPage, setCurrentPage] = useState(0);
  const numPages = pageCounts[visible];

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const mid = el.scrollTop + el.clientHeight * 0.35;
    let page = 0;
    pageEls.current[visibleRef.current].forEach((node, idx) => {
      if (node.offsetTop <= mid && idx > page) page = idx;
    });
    setCurrentPage(page);
  }, []);

  useEffect(() => {
    if (!scrollRequest) return;
    const node = pageEls.current[visible].get(scrollRequest.page);
    const el = scrollRef.current;
    if (!node || !el) return;
    el.scrollTo({ top: Math.max(0, node.offsetTop - 40), behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRequest?.nonce, numPages]);

  // ---- section destinations ---------------------------------------------
  const onSectionPagesRef = useRef(onSectionPages);
  onSectionPagesRef.current = onSectionPages;
  const reportDestinations = useCallback(async (slot: 0 | 1) => {
    const pdf = pdfRef.current[slot];
    if (!pdf || !onSectionPagesRef.current) return;
    try {
      const dests = await pdf.getDestinations();
      const pages: Record<string, number> = {};
      await Promise.all(
        Object.entries(dests ?? {}).map(async ([name, dest]) => {
          if (!name.startsWith(SECTION_DESTINATION_PREFIX) || !Array.isArray(dest) || !dest[0]) return;
          pages[name.slice(SECTION_DESTINATION_PREFIX.length)] = await pdf.getPageIndex(dest[0]);
        }),
      );
      onSectionPagesRef.current?.(pages);
    } catch {
      // A document without destinations (a frozen PDF from before they existed)
      // simply has no sync; nothing to report.
    }
  }, []);

  // ---- slot lifecycle ----------------------------------------------------
  const onLoad = (slot: 0 | 1, gen: number) => (pdf: LoadedPdf) => {
    if (slots[slot].gen !== gen) return;
    pdfRef.current[slot] = pdf;
    setLoadedEmpty((e) => {
      const n: [boolean, boolean] = [e[0], e[1]];
      n[slot] = pdf.numPages === 0;
      return n;
    });
    setPageCounts((c) => {
      const n: [number, number] = [c[0], c[1]];
      n[slot] = pdf.numPages;
      return n;
    });
    if (slot === visible) void reportDestinations(slot);
  };

  const onPageRendered = (slot: 0 | 1, gen: number, idx: number) => () => {
    if (slots[slot].gen !== gen) return;
    const set = renderedRef.current[slot];
    set.add(idx);
    if (slot !== visible && pageCounts[slot] > 0 && set.size >= pageCounts[slot]) {
      setVisible(slot);
      void reportDestinations(slot);
    }
  };

  const onError = (error: Error) => {
    console.error('Error loading PDF:', error);
    setFailed(true);
  };

  const emptyDocument = numPages === 0 && loadedEmpty[visible];
  const pageCountLabel = numPages > 0
    ? `Page ${Math.min(currentPage + 1, numPages)} of ${numPages}`
    : emptyDocument ? 'No pages' : 'Loading…';
  const placeholderHeight = Math.round(pageWidth * 1.414);

  const renderSlot = (slot: 0 | 1) => {
    const { file, gen } = slots[slot];
    if (!file) return null;
    const isVisible = slot === visible;
    const count = pageCounts[slot];
    return (
      <div
        key={`slot-${slot}`}
        aria-hidden={!isVisible}
        className={cn(
          'flex flex-col items-center',
          !isVisible && 'pointer-events-none invisible absolute inset-x-0 top-0',
        )}
        style={{ gap: PAGE_GAP_PX }}
        data-testid={isVisible ? 'pdf-slot-visible' : 'pdf-slot-incoming'}
      >
        <Document
          key={`doc-${slot}-${gen}`}
          file={file}
          onLoadSuccess={onLoad(slot, gen) as never}
          onLoadError={onError}
          loading={
            isVisible ? (
              <div
                className="rounded-sm bg-white shadow-sm ring-1 ring-black/5"
                style={{ width: pageWidth, height: placeholderHeight }}
              />
            ) : null
          }
          error={null}
          className="flex flex-col items-center"
        >
          {Array.from({ length: count }, (_, index) => {
            const highlighted = isVisible && highlightPage === index;
            return (
              <div
                key={`page_${index + 1}`}
                ref={(node) => {
                  if (node) pageEls.current[slot].set(index, node);
                  else pageEls.current[slot].delete(index);
                }}
                className="relative"
                style={{ marginBottom: PAGE_GAP_PX }}
              >
                {highlighted && highlightLabel && (
                  <div className="absolute -top-6 left-0 z-10 inline-flex items-center gap-1.5 rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-medium text-primary-foreground shadow-sm">
                    <span className="h-1.5 w-1.5 rounded-full bg-white/90" />
                    {highlightLabel}
                  </div>
                )}
                <div
                  role={onPageClick ? 'button' : undefined}
                  tabIndex={onPageClick ? 0 : undefined}
                  onClick={onPageClick ? () => onPageClick(index) : undefined}
                  onKeyDown={
                    onPageClick
                      ? (e) => { if (e.key === 'Enter') onPageClick(index); }
                      : undefined
                  }
                  className={cn(
                    'rounded-sm bg-white shadow-sm ring-1 ring-black/5 transition-shadow',
                    onPageClick && 'cursor-pointer',
                    highlighted && 'ring-2 ring-primary shadow-md',
                  )}
                  data-testid={isVisible ? `pdf-page-${index + 1}` : undefined}
                >
                  <Page
                    pageNumber={index + 1}
                    width={pageWidth}
                    renderTextLayer={false}
                    renderAnnotationLayer={false}
                    onRenderSuccess={onPageRendered(slot, gen, index)}
                    loading={<div style={{ width: pageWidth, height: placeholderHeight }} className="bg-white" />}
                  />
                </div>
              </div>
            );
          })}
        </Document>
      </div>
    );
  };

  const updating = busy || swapPending;

  if (workerState !== 'ready') {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-sm text-muted-foreground">
          {workerState === 'error' ? 'Could not start the PDF viewer.' : 'Preparing preview…'}
        </p>
      </div>
    );
  }

  return (
    <div className={cn('relative flex h-full flex-col', className)}>
      {(showToolbar || updating) && (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-3">
          <div className="pointer-events-auto flex max-w-full items-center gap-3 overflow-x-auto whitespace-nowrap rounded-full border border-[#E5E2DC] bg-background/95 px-3.5 py-1.5 text-xs shadow-sm backdrop-blur dark:border-[#36332F]">
            {updating && (
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground" data-testid="indicator-pdf-regenerating">
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
                Updating preview…
              </span>
            )}
            {showToolbar && (
              <>
                {updating && <span className="h-3 w-px bg-border" />}
                <span className="tabular-nums text-foreground" data-testid="text-pdf-page-count">{pageCountLabel}</span>
                <span className="h-3 w-px bg-border" />
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => stepZoom(-1)}
                    className="rounded p-0.5 hover:bg-muted"
                    aria-label="Zoom out"
                    data-testid="button-pdf-zoom-out"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="w-9 text-center tabular-nums" data-testid="text-pdf-zoom">{zoomPercent}%</span>
                  <button
                    type="button"
                    onClick={() => stepZoom(1)}
                    className="rounded p-0.5 hover:bg-muted"
                    aria-label="Zoom in"
                    data-testid="button-pdf-zoom-in"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </span>
                <span className="h-3 w-px bg-border" />
                <button
                  type="button"
                  onClick={() => setZoom('fit')}
                  className={cn('rounded px-1 hover:bg-muted', zoom === 'fit' ? 'text-foreground' : 'text-muted-foreground')}
                  data-testid="button-pdf-fit-width"
                >
                  Fit width
                </button>
                {toolbarNote && (
                  <>
                    <span className="hidden h-3 w-px bg-border sm:block" />
                    {toolbarNote}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="relative flex-1 overflow-auto bg-[#F6F3EE] px-4 pb-6 pt-16 dark:bg-[#24221F]"
        data-testid="pdf-scroll"
      >
        {failed && numPages === 0 ? (
          <div className="flex items-center justify-center p-8">
            <p className="text-sm text-destructive">Failed to load PDF</p>
          </div>
        ) : emptyDocument ? (
          <div className="flex items-center justify-center p-8" data-testid="text-pdf-empty">
            <p className="max-w-sm text-center text-sm text-muted-foreground">
              This document has no pages — every section is switched off or none have been added.
            </p>
          </div>
        ) : (
          <div className="relative mx-auto" style={{ width: Math.max(pageWidth, 0) }}>
            {renderSlot(0)}
            {renderSlot(1)}
          </div>
        )}
      </div>
    </div>
  );
}

