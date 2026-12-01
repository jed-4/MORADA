import { useRef } from 'react';
import type { ModalProps } from 'react-native';
import { BIG_SCREEN_SHORT_SIDE, useLayout } from '../../lib/useLayout';
import { DESIGN_PREVIEW } from '../../lib/designPreview';

type Orientations = NonNullable<ModalProps['supportedOrientations']>;

/** Every orientation, for a Modal on a big screen. */
export const ALL_ORIENTATIONS: Orientations = [
  'portrait',
  'portrait-upside-down',
  'landscape',
  'landscape-left',
  'landscape-right',
];

const PORTRAIT_ONLY: Orientations = ['portrait'];

/** Same re-lock point as lib/orientation.ts, so a Modal follows the app's lock. */
const RELOCK_BELOW = 500;

/**
 * `supportedOrientations` for any fullScreen or transparent RN <Modal>.
 *
 * iOS asks the top-most full-screen view controller which way up it may be,
 * and while a Modal is open that is the Modal, not the app's own lock. Left
 * unset, RN answers "portrait" on an iPhone, so opening a Modal on the Duo
 * unfolded sideways turned the whole app upright. Always answering "all" would
 * be as wrong: Info.plist allows landscape, so a portrait-locked phone would
 * turn while a Modal was open. So: the app's own policy (lib/orientation.ts).
 */
export function useModalOrientations(): Orientations {
  const { width, height } = useLayout();
  const shortSide = Math.min(width, height);
  const bigRef = useRef(shortSide >= BIG_SCREEN_SHORT_SIDE);
  if (shortSide >= BIG_SCREEN_SHORT_SIDE) bigRef.current = true;
  else if (shortSide < RELOCK_BELOW) bigRef.current = false;
  return bigRef.current || DESIGN_PREVIEW ? ALL_ORIENTATIONS : PORTRAIT_ONLY;
}
