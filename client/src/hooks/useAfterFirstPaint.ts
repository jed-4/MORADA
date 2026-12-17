import { useEffect, useState } from "react";

/**
 * Round 9b §1.4: false until `ready` has been true for one painted frame
 * (plus a short beat), then true for good. Queries for things that aren't on
 * screen when a page opens wait on it, so they don't queue in front of the
 * requests the first paint is waiting for.
 */
export function useAfterFirstPaint(ready: boolean, delayMs = 150): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (done || !ready) return;
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => setDone(true), delayMs);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [ready, done, delayMs]);
  return done;
}
