import { StatusDot, type DotStatus } from '../kit';
import { STATE_LABEL, type SelectionState } from '../../lib/selections';

/** Selection state → the design's dot + word (never a filled pill). */
export function selectionDot(state: SelectionState): { status: DotStatus; label: string } {
  switch (state) {
    case 'approved':
    case 'installed':
      return { status: 'done', label: STATE_LABEL[state] };
    case 'ordered':
    case 'pending_client':
      return { status: 'sent', label: STATE_LABEL[state] };
    case 'on_site':
      return { status: 'inProgress', label: STATE_LABEL[state] };
    case 'awaiting':
    case 'pending_builder':
      // Waiting on sign-off.
      return { status: 'pending', label: STATE_LABEL[state] };
    default:
      return { status: 'upcoming', label: STATE_LABEL[state] };
  }
}

/**
 * Selection state as a 7dp dot + muted word (revamp v1). The file keeps its
 * old name so existing imports still work.
 */
export default function StatusPill({ state, small = true }: { state: SelectionState; small?: boolean }) {
  const { status, label } = selectionDot(state);
  return <StatusDot status={status} label={label} small={small} />;
}
