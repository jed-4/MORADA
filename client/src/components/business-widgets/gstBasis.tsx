// The company dashboard's single inc/ex GST switch.
//
// Every money endpoint behind the Business → Overview widgets returns both
// bases (see shared/businessMoney.ts), so flipping this never refetches. The
// choice is a per-viewer convenience, remembered in localStorage.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { GstBasis } from "@shared/businessMoney";

export type { GstBasis };

const STORAGE_KEY = "business-dashboard-gst-basis";
const listeners = new Set<(b: GstBasis) => void>();

function readStored(): GstBasis {
  try {
    return localStorage.getItem(STORAGE_KEY) === "inc" ? "inc" : "ex";
  } catch {
    return "ex";
  }
}

interface GstBasisValue {
  basis: GstBasis;
  setBasis: (b: GstBasis) => void;
}

const GstBasisContext = createContext<GstBasisValue | null>(null);

export function GstBasisProvider({ children }: { children: ReactNode }) {
  const [basis, setBasisState] = useState<GstBasis>(readStored);
  useEffect(() => {
    listeners.add(setBasisState);
    return () => {
      listeners.delete(setBasisState);
    };
  }, []);
  const setBasis = useCallback((b: GstBasis) => {
    try {
      localStorage.setItem(STORAGE_KEY, b);
    } catch {}
    listeners.forEach((l) => l(b));
  }, []);
  return <GstBasisContext.Provider value={{ basis, setBasis }}>{children}</GstBasisContext.Provider>;
}

/** Current GST basis. Outside the dashboard (e.g. a widget preview) it defaults to ex. */
export function useGstBasis(): GstBasisValue {
  return useContext(GstBasisContext) ?? { basis: "ex", setBasis: () => {} };
}

/** Pick the ex or inc variant of a `{ fooEx, fooInc }` dollar pair, falling back to `fallback`. */
export function pickBasis(
  basis: GstBasis,
  ex: number | null | undefined,
  inc: number | null | undefined,
  fallback?: number | null,
): number | null {
  const v = basis === "inc" ? inc : ex;
  if (v != null) return v;
  return fallback ?? null;
}

/** Pick from a `{ exGstCents, incGstCents }` pair, returned as DOLLARS. */
export function pickPairDollars(
  basis: GstBasis,
  pair: { exGstCents: number; incGstCents: number } | null | undefined,
): number | null {
  if (!pair) return null;
  return (basis === "inc" ? pair.incGstCents : pair.exGstCents) / 100;
}

export function GstBasisToggle() {
  const { basis, setBasis } = useGstBasis();
  return (
    <div
      className="flex items-center h-6 rounded-md border border-border/50 overflow-hidden text-[11px] font-medium flex-shrink-0"
      role="group"
      aria-label="GST basis for money figures"
      data-testid="gst-basis-toggle"
    >
      {(["ex", "inc"] as const).map((b) => (
        <button
          key={b}
          type="button"
          onClick={() => setBasis(b)}
          aria-pressed={basis === b}
          className={
            basis === b
              ? "h-full px-2 bg-primary/10 text-primary"
              : "h-full px-2 text-muted-foreground hover:text-foreground"
          }
          data-testid={`gst-basis-${b}`}
        >
          {b === "ex" ? "Ex GST" : "Inc GST"}
        </button>
      ))}
    </div>
  );
}
