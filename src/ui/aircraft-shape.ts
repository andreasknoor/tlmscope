import { FLIGHT } from "../core/analysis/flight.ts";
import type { Grid } from "../core/analysis/grid.ts";

/** Shape of the model in the replay when the marker style is "Aircraft". */
export type AircraftShape = "plane" | "jet";

/**
 * The jet for sessions with turbine data, the plane for everything else. Fuel flow or a PowerBox alone do not
 * count: petrol and glow models have them too. Format-neutral: only channel ids, nothing from a file header.
 */
export function aircraftShape(has: (id: string) => boolean): AircraftShape {
  return has("turbine.rpm") || has("turbine.egt") ? "jet" : "plane";
}

/**
 * Length of the exhaust glow per second, 0…1: the turbine's throttle while it runs, 0 while it is stopped or only
 * turned by the starter. Without a throttle reading, the speed between idle and the highest speed of the session.
 */
export function exhaustGlow(g: Grid): number[] {
  if (!g.has("turbine.rpm") && !g.has("turbine.throttle")) return [];
  const rpm = g.has("turbine.rpm") ? g.get("turbine.rpm") : null;
  const thr = g.has("turbine.throttle") ? g.get("turbine.throttle") : null;
  const top = rpm ? Math.max(FLIGHT.turbineRunningRpm + 1, ...rpm.map((x) => x ?? 0)) : 0;
  return Array.from({ length: g.n }, (_, i) => {
    const r = rpm?.[i] ?? null;
    if (rpm && (r === null || r < FLIGHT.turbineRunningRpm)) return 0;
    if (thr && thr[i] !== null) return Math.max(0, Math.min(1, thr[i]! / 100));
    return r === null ? 0 : Math.max(0, Math.min(1, (r - FLIGHT.turbineRunningRpm) / (top - FLIGHT.turbineRunningRpm)));
  });
}
