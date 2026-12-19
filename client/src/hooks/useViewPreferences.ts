/**
 * A page's saved preferences (filters, grouping, columns, card settings).
 *
 * Loading a page must never write: what's on screen once the saved settings
 * have been applied is the starting point, and only a change from there is
 * sent, once, a second after the last change.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";

const DELAY = 1000;

export function useViewPreferences<P extends object>({ viewKey, current, extra, apply }: {
  viewKey: string;
  /** The preferences as they are on screen. A change here is what gets saved. */
  current: P;
  /** Sent along with a save, but changing it alone doesn't cause one (which view is open). */
  extra?: object;
  /** Put saved preferences on screen. Called once, with null when there are none. */
  apply: (saved: any | null) => void;
}) {
  const { data, isError } = useQuery<{ preferences?: any } | null>({
    queryKey: ["/api/user-view-preferences", viewKey],
    queryFn: async () => {
      const res = await fetch(`/api/user-view-preferences/${viewKey}`, { credentials: "include" });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to fetch view preferences");
      return res.json();
    },
  });

  const [ready, setReady] = useState(false);
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || (data === undefined && !isError)) return;
    applied.current = true;
    apply(data?.preferences ?? null);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, isError]);

  const serialised = JSON.stringify(current);
  const latest = useRef({ current, extra, serialised });
  latest.current = { current, extra, serialised };
  /** What was last loaded or saved; null until the page has settled. */
  const baseline = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [rebase, setRebase] = useState(0);
  const seenRebase = useRef(0);

  const flush = useCallback(() => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    const sent = latest.current;
    const previous = baseline.current;
    baseline.current = sent.serialised;
    const preferences = { ...sent.extra, ...sent.current };
    apiRequest("/api/user-view-preferences", "POST", { viewKey, preferences })
      .then(() => queryClient.setQueryData(["/api/user-view-preferences", viewKey], (old: any) => ({ ...old, viewKey, preferences })))
      // Not saved: the next change tries again.
      .catch(() => { if (baseline.current === sent.serialised) baseline.current = previous; });
  }, [viewKey]);

  useEffect(() => {
    if (!ready) return;
    if (baseline.current === null || seenRebase.current !== rebase) {
      seenRebase.current = rebase;
      baseline.current = serialised;
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = serialised === baseline.current ? null : setTimeout(flush, DELAY);
  }, [ready, serialised, rebase, flush]);

  // Leaving the page within the second still keeps the change.
  useEffect(() => () => flush(), [flush]);

  /** Call with a change that isn't the person editing their settings (picking a saved view). */
  const withoutSaving = useCallback((change: () => void) => {
    flush();
    change();
    setRebase((n) => n + 1);
  }, [flush]);

  return { ready, withoutSaving };
}
