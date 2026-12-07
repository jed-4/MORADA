import { useEffect } from "react";
import type { TakeoffMeasurement } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { wallTotalIfWrong } from "./useTakeoffGeometry";

/**
 * A vertical wall's total is its marks × its height. One was found saved as
 * the bare length (8 Lutana, "LG Ensuite Wall Tiles": one 4.97 m run at 2.7 m
 * high, saved as 4.97 m² instead of 13.42) — the height never applied. Every
 * save path re-totals with the height, so how it got there is not known.
 *
 * This puts any such total right when the take-off is opened: if a wall's
 * saved quantity is not what its marks and height make, the right figure is
 * saved, which also reprices the estimate lines built on it.
 *
 * Narrow on purpose: walls only (the only type the height touches), and only
 * when every mark carries its own measured length — a legacy mark without one
 * would total to 0 and must never zero a real figure. Locked estimates are
 * left alone, like their lines.
 */
// Each fix is tried once per page load: if a save is refused or the figure
// comes back different, it is not retried in a loop.
const attempted = new Map<string, number>();


export function useHealWallTotals(
  projectId: string,
  measurements: TakeoffMeasurement[],
  locked: boolean,
) {
  useEffect(() => {
    if (locked || !projectId) return;
    const fixes = measurements
      .map((m) => ({ m, right: wallTotalIfWrong(m) }))
      .filter((f): f is { m: TakeoffMeasurement; right: number } => f.right !== null && attempted.get(f.m.id) !== f.right);
    if (fixes.length === 0) return;
    for (const { m, right } of fixes) attempted.set(m.id, right);
    (async () => {
      try {
        for (const { m, right } of fixes) {
          await apiRequest(`/api/projects/${projectId}/takeoff/measurements/${m.id}`, "PATCH", { quantity: right });
        }
      } catch (e) {
        console.error("[takeoff] wall total fix:", e);
      } finally {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/measurements"] });
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/pages"] });
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/measurement-usage"] });
        queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      }
    })();
  }, [projectId, measurements, locked]);
}
