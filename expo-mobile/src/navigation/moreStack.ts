import { useEffect } from 'react';
import { hasOpenForm } from './openForms';

/**
 * The More stack holds one opened page at a time.
 *
 * Every navigate('More', { screen }) — the More panel, dashboard cards, the
 * calendar, notification taps — used to push on top of the last page, so the
 * stack grew forever ([Timesheets, Tasks, Timesheets, …]), Back walked through
 * old pages instead of returning to the tab you came from, and the whole pile
 * was remembered between launches.
 *
 * Moves made INSIDE the stack (My defects › a defect, Notes › a note) are
 * untouched: those actions name the page they came from (`source`), and the
 * ones that arrive through the tab's params don't.
 */

/** Pages that can hold unsaved work: they leave only after being asked. */
const ASK_FIRST = new Set(['NoteEditor']);

/** Drop everything under the given page. Guarded, unlike the navigate itself. */
export const KEEP_FROM = 'MORE_KEEP_FROM';

type Route = { key: string; name: string };

/** For the More stack's UNSTABLE_router prop. */
export function moreStackRouter(original: any) {
  return {
    getStateForAction(state: any, action: any, options: any) {
      if (action.type === KEEP_FROM) {
        const at = state.routes.findIndex((r: Route) => r.key === action.payload.key);
        if (at <= 0) return state;
        const routes = state.routes.filter((r: Route, i: number) => i >= at || hasOpenForm(r.key));
        if (routes.length === state.routes.length) return state;
        return { ...state, routes, index: routes.length - 1 };
      }
      const next = original.getStateForAction(state, action, options);
      if (!next || action.type !== 'NAVIGATE' || action.source) return next;
      const top: Route = next.routes[next.routes.length - 1];
      const routes = next.routes.filter((r: Route) => r.key === top.key || ASK_FIRST.has(r.name) || hasOpenForm(r.key));
      return routes.length === next.routes.length ? next : { ...next, routes, index: routes.length - 1 };
    },
  };
}

/**
 * Params can't run a leave guard, so a note left underneath by the router
 * above is removed here with a real action: it saves (or asks) first. If it
 * can't be saved and you keep it, it stays under the new page, one Back away.
 */
export function useKeepOpenedPage({ navigation, route }: { navigation: any; route: any }) {
  const params = route.params as { screen?: string } | undefined;
  useEffect(() => {
    if (!params?.screen) return;
    const nested = navigation.getState().routes.find((r: Route) => r.key === route.key)?.state;
    const top = nested?.routes[nested.index];
    if (!nested?.key || nested.index < 1 || top.name !== params.screen) return;
    navigation.dispatch({ type: KEEP_FROM, payload: { key: top.key }, target: nested.key });
    // Only when something opened a page in More.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
}
