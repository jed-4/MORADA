import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { PanelRightClose, PanelRightOpen, SlidersHorizontal } from 'lucide-react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

export type SidePanelTab = 'details' | 'sections' | 'layout';

const WIDTH_KEY = 'morada.proposalPanel.width';
const COLLAPSED_KEY = 'morada.proposalPanel.collapsed';
export const PANEL_MIN = 300;
export const PANEL_MAX = 520;
export const PANEL_DEFAULT = 360;

function readNumber(key: string, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : fallback;
  } catch {
    return fallback;
  }
}

interface Props {
  tab: SidePanelTab;
  onTabChange: (tab: SidePanelTab) => void;
  /** Tabs offered, in order. A template has no Details tab. */
  tabs: Array<{ key: SidePanelTab; label: string }>;
  children: ReactNode;
  /** Phone: whether the slide-over sheet is open. */
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
}

/**
 * The draft builder's right-hand panel.
 *
 * One scroll container, so the section list and the editor it opens never
 * nest a second scrollbar. ~360px by default, drag the left edge to resize
 * (300–520), or collapse it to give the preview the whole width; both
 * choices are remembered. On a phone the same contents open as a slide-over
 * sheet so the preview keeps the screen.
 */
export function ProposalSidePanel({ tab, onTabChange, tabs, children, mobileOpen, onMobileOpenChange }: Props) {
  const isMobile = useIsMobile();
  const [width, setWidth] = useState(() =>
    Math.min(PANEL_MAX, Math.max(PANEL_MIN, readNumber(WIDTH_KEY, PANEL_DEFAULT))),
  );
  const [collapsed, setCollapsed] = useState(() => readNumber(COLLAPSED_KEY, 0) === 1);

  useEffect(() => {
    try { window.localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* private mode */ }
  }, [width]);
  useEffect(() => {
    try { window.localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0'); } catch { /* private mode */ }
  }, [collapsed]);

  // Drag the left edge. Pointer capture keeps the drag alive over the PDF canvas.
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { startX: e.clientX, startWidth: width };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const next = drag.current.startWidth + (drag.current.startX - e.clientX);
    setWidth(Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(next))));
  }, []);
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const tabBar = (
    <div className="flex h-11 shrink-0 items-end gap-4 border-b border-[#EFECE7] px-4 dark:border-[#36332F]" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={tab === t.key}
          onClick={() => onTabChange(t.key)}
          className={cn(
            '-mb-px h-full border-b-2 px-0.5 text-[13px] transition-colors',
            tab === t.key
              ? 'border-primary font-medium text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
          data-testid={`tab-${t.key}`}
        >
          {t.label}
        </button>
      ))}
      <div className="flex-1" />
      {!isMobile && (
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          className="mb-2 inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E2DC] text-muted-foreground hover:text-foreground dark:border-[#36332F]"
          aria-label="Collapse panel"
          data-testid="button-collapse-panel"
        >
          <PanelRightClose className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );

  const body = (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6" data-testid="proposal-panel-scroll">
      {children}
    </div>
  );

  if (isMobile) {
    return (
      <>
        <button
          type="button"
          onClick={() => onMobileOpenChange(true)}
          className="fixed bottom-5 right-4 z-30 inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground shadow-lg"
          data-testid="button-open-panel-mobile"
        >
          <SlidersHorizontal className="h-4 w-4" />
          Edit
        </button>
        <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
          <SheetContent side="right" className="flex w-full flex-col p-0 sm:max-w-md" data-testid="sheet-proposal-panel">
            <SheetTitle className="sr-only">Edit proposal</SheetTitle>
            {tabBar}
            {body}
          </SheetContent>
        </Sheet>
      </>
    );
  }

  if (collapsed) {
    return (
      <div className="flex w-10 shrink-0 flex-col items-center border-l border-[#E9E9E7] bg-card pt-2 dark:border-[#36332F]">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E2DC] text-muted-foreground hover:text-foreground dark:border-[#36332F]"
          aria-label="Expand panel"
          data-testid="button-expand-panel"
        >
          <PanelRightOpen className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      className="relative flex shrink-0 flex-col border-l border-[#E9E9E7] bg-card dark:border-[#36332F]"
      style={{ width }}
      data-testid="proposal-side-panel"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={() => setWidth(PANEL_DEFAULT)}
        className="group absolute -left-1.5 top-0 z-10 flex h-full w-3 cursor-col-resize items-center justify-center"
        data-testid="handle-resize-panel"
      >
        <span className="h-8 w-[3px] rounded-full bg-[#E5E2DC] transition-colors group-hover:bg-primary/60 dark:bg-[#36332F]" />
      </div>
      {tabBar}
      {body}
    </div>
  );
}
