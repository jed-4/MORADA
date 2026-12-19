import { useState } from "react";
import { isItemOpen } from "./scopeView";

const NONE: ReadonlySet<string> = new Set();

/**
 * Which items show their full text, one chevron at a time. View only: nothing
 * here touches a scope item or a template, and nothing is sent to the server.
 */
export function useItemExpansion(opts: {
  savedOpen?: ReadonlySet<string>;
  searchOpened?: ReadonlySet<string>;
  closedDuringSearch?: ReadonlySet<string>;
} = {}) {
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const state = {
    overrides,
    savedOpen: opts.savedOpen ?? NONE,
    searchOpened: opts.searchOpened ?? NONE,
    closedDuringSearch: opts.closedDuringSearch ?? NONE,
  };
  const isOpen = (id: string) => isItemOpen(id, state);
  const override = (id: string, open: boolean) =>
    setOverrides((prev) => new Map(prev).set(id, open));

  return { isOpen, override };
}
