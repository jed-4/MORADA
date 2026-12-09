/**
 * Make a saved navigation state safe to reopen on. Pure, so it can be tested
 * without the app (restoredState.test.ts).
 *
 * A saved state could trap you. Opening a form from another tab used to make
 * it the ONLY page in the Projects stack, so there was nothing to go back to,
 * and the next launch put you straight back in it (Jed, Dec 1: "I went into a
 * defect and I can't get out"). Three repairs:
 *
 * 1. Every tab's stack starts at its own root.
 * 2. Capture forms aren't reopened: their photos and text are gone, and
 *    DefectCapture would open the camera at launch.
 * 3. "Open this screen" params left on a tab are dropped. After a relaunch
 *    the navigator no longer knows they were used, and would follow them
 *    again instead of the saved screens.
 * 4. One copy of the app ('Main'), and Share into Morada is closed: its files
 *    are gone, and older builds stacked a second Main on top of the modal.
 * 5. More reopens on its last page only (see moreStack.ts).
 */

/** First page of each tab's stack. More has no real root (see AppNavigator). */
export const TAB_ROOTS: Record<string, string> = {
  Workspace: 'WorkspaceHome',
  Projects: 'ProjectsList',
  Messages: 'MessagesList',
};

const TRANSIENT = new Set(['DefectCapture', 'ReceiptCapture', 'SitePO', 'DeliveryCheckIn']);

type AnyRoute = { name: string; key?: string; params?: any; state?: AnyState };
type AnyState = { index?: number; routes: AnyRoute[] } & Record<string, any>;

function withoutNestedTarget(params: any) {
  if (!params || typeof params !== 'object' || !('screen' in params || 'state' in params)) return params;
  const { screen, params: nested, initial, state, path, pop, merge, ...rest } = params;
  return Object.keys(rest).length ? rest : undefined;
}

function cleanStack(root: string, state: AnyState): AnyState {
  let routes = state.routes.filter((r) => !TRANSIENT.has(r.name));
  if (routes[0]?.name !== root) routes = [{ name: root }, ...routes.filter((r) => r.name !== root)];
  // Keep the same page in front when it survived; else the last one left.
  const open = state.routes[state.index ?? state.routes.length - 1];
  const at = routes.indexOf(open);
  return { ...state, routes, index: at >= 0 ? at : routes.length - 1 };
}

/** More has one page: the one in front. */
function lastPageOnly(state: AnyState): AnyState {
  const page = state.routes[state.index ?? state.routes.length - 1] ?? state.routes[state.routes.length - 1];
  return page ? { ...state, routes: [page], index: 0 } : state;
}

/** One-off requests ("open a new diary entry") must not run again at launch. */
function withoutRequests(params: any): any {
  if (!params || typeof params !== 'object') return params;
  const { openCreate, ...rest } = params;
  const out = openCreate === undefined ? params : Object.keys(rest).length ? rest : undefined;
  return out?.params ? { ...out, params: withoutRequests(out.params) } : out;
}

/** The app itself: no share modal, and only the copy that was in front. */
function cleanRoot(state: AnyState): AnyState {
  if (!state.routes.some((r) => r.name === 'ShareTarget' || r.name === 'Main')) return state;
  const front = state.routes[state.index ?? state.routes.length - 1];
  const mains = state.routes.filter((r) => r.name === 'Main');
  const main = front?.name === 'Main' ? front : mains[mains.length - 1] ?? { name: 'Main' };
  return { ...state, routes: [main], index: 0 };
}

export function cleanRestoredState<T>(state: T): T {
  const walk = (s: AnyState): AnyState => ({
    ...s,
    routes: s.routes.map((r) => {
      const root = TAB_ROOTS[r.name];
      const params = withoutRequests(r.state || root ? withoutNestedTarget(r.params) : r.params);
      // A tab still on the single page it was opened with has no saved stack.
      if (!r.state?.routes) return params === r.params ? r : { ...r, params };
      const inner = root ? cleanStack(root, r.state) : r.name === 'More' ? lastPageOnly(r.state) : r.state;
      return { ...r, params, state: walk(inner) };
    }),
  });
  const s = state as unknown as AnyState;
  return s?.routes ? (walk(cleanRoot(s)) as unknown as T) : state;
}
