import { useCallback, useEffect, useState } from 'react';
import { useLayout } from '../../lib/useLayout';

/** Longer than the viewer's fade; only used if iOS never reports the dismissal. */
const DISMISS_FALLBACK_MS = 800;

interface OpenViewer {
  uris: string[];
  index: number;
  /** Where it was opened from: the phone's full-screen detail Modal, or the root (wide). */
  inModal: boolean;
  /** False while it fades out. It still owns the presentation until it is gone. */
  open: boolean;
}

/**
 * State for a diary screen's full-screen photo viewer, and for whether the
 * phone's detail Modal may show.
 *
 * iOS can't present a root Modal over the detail Modal, so there are two viewer
 * slots: one inside the detail Modal (phone), one at the root (Duo unfolded).
 * The slot is FIXED when a photo opens and held until the viewer has finished
 * fading out. Folding or turning the phone with a photo open used to swap slots
 * (and present or dismiss the detail Modal) while a dismissal was running,
 * which left the two fighting or the detail Modal stuck.
 */
export function useDiaryPhotoViewer(detailOpen: boolean) {
  const { isWide } = useLayout();
  const [viewer, setViewer] = useState<OpenViewer | null>(null);

  const open = useCallback(
    (uris: string[], index: number) => setViewer({ uris, index, inModal: !isWide, open: true }),
    [isWide],
  );
  const close = useCallback(() => setViewer(v => (v ? { ...v, open: false } : v)), []);
  const setIndex = useCallback((index: number) => setViewer(v => (v ? { ...v, index } : v)), []);
  /** The fade is over (or a photo was reopened meanwhile: then leave it). */
  const settle = useCallback(() => setViewer(v => (v && !v.open ? null : v)), []);

  const closing = !!viewer && !viewer.open;
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(settle, DISMISS_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [closing, settle]);

  /** Props for the <DiaryPhotoViewer> in one slot. */
  const viewerProps = (slot: 'modal' | 'root') => ({
    visible: !!viewer?.open && viewer.inModal === (slot === 'modal'),
    uris: viewer?.uris ?? [],
    index: viewer?.index ?? 0,
    onIndexChange: setIndex,
    onClose: close,
    onDismiss: settle,
  });

  return {
    open,
    close,
    /** A photo is up, or still fading out. */
    active: viewer !== null,
    viewerProps,
    /** Frozen while a photo is up; otherwise the Modal shows only when narrow. */
    detailModalVisible: detailOpen && (viewer ? viewer.inModal : !isWide),
  };
}
