import { createContext, useContext } from "react";

/**
 * Open/closed state for Checklist-type scope items, provided by the Scope page
 * so every row (top-level, nested and in nested stages) reads the same per-user
 * preference without threading props through StageCard.
 */
export interface ScopeChecklistState {
  isOpen: (itemId: string) => boolean;
  toggle: (itemId: string) => void;
}

const fallback: ScopeChecklistState = { isOpen: () => false, toggle: () => {} };

export const ScopeChecklistContext = createContext<ScopeChecklistState>(fallback);

export const useScopeChecklist = () => useContext(ScopeChecklistContext);
