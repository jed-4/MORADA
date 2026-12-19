import { useCallback, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { isItemOpen } from "./scopeView";

const NONE: ReadonlySet<string> = new Set();

/**
 * Which items show their full text. View only: nothing here touches a scope
 * item or a template, and nothing is sent to the server. The "Expand items"
 * choice is kept per person in this browser, written only when they change it.
 */
export function useItemExpansion(opts: {
  savedOpen?: ReadonlySet<string>;
  searchOpened?: ReadonlySet<string>;
  closedDuringSearch?: ReadonlySet<string>;
} = {}) {
  const { user } = useAuth();
  const key = `scope-expand-items:${user?.id ?? "me"}`;
  const [all, setAll] = useState<boolean>(() => {
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  });
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());

  const toggleAll = useCallback(() => {
    const next = !all;
    setAll(next);
    setOverrides(new Map());
    try { localStorage.setItem(key, next ? "1" : "0"); } catch { /* private window: this visit only */ }
  }, [all, key]);

  const state = {
    all,
    overrides,
    savedOpen: opts.savedOpen ?? NONE,
    searchOpened: opts.searchOpened ?? NONE,
    closedDuringSearch: opts.closedDuringSearch ?? NONE,
  };
  const isOpen = (id: string) => isItemOpen(id, state);
  const override = (id: string, open: boolean) =>
    setOverrides((prev) => new Map(prev).set(id, open));
  const clearOverride = (id: string) =>
    setOverrides((prev) => { const next = new Map(prev); next.delete(id); return next; });

  return { all, toggleAll, isOpen, override, clearOverride };
}
