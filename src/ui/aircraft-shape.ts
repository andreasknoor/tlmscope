import { FLIGHT, type FlightProfile } from "../core/analysis/flight.ts";
import type { Grid } from "../core/analysis/grid.ts";
import { headspeedRef, rotorChannel } from "../core/analysis/rotor.ts";
import type { AircraftKind } from "../core/model/types.ts";

/** Shape of the model in the replay when the marker style is "Aircraft". */
export type AircraftShape = "plane" | "jet" | "heli";

/**
 * The helicopter for sessions of a helicopter (never the jet: a turbine helicopter is still a helicopter), the jet
 * for sessions with turbine data, the plane for everything else. Fuel flow or a PowerBox alone do not count:
 * petrol and glow models have them too. Format-neutral: channel ids and the session's kind of aircraft.
 */
export function aircraftShape(has: (id: string) => boolean, aircraft?: AircraftKind): AircraftShape {
  if (aircraft === "heli") return "heli";
  return has("turbine.rpm") || has("turbine.egt") ? "jet" : "plane";
}

/**
 * How fast the helicopter's rotors turn in the replay per second, 0…1: the rotor speed against the typical headspeed,
 * or without a speed reading 1 while the motor runs.
 */
export function rotorSpin(g: Grid, p: FlightProfile | null): number[] {
  const id = rotorChannel(g);
  if (!id) return p ? p.motor.map((m) => (m ? 1 : 0)) : [];
  const rpm = g.get(id);
  const ref = headspeedRef(rpm);
  return rpm.map((x) => (ref === null || x === null ? 0 : Math.max(0, Math.min(1, x / ref))));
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
