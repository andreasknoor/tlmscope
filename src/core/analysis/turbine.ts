import type { Session } from "../model/types.ts";
import { FLIGHT, type FlightProfile } from "./flight.ts";
import { Grid, maxOf } from "./grid.ts";
import { withNeeds, type Result } from "./requirements.ts";

/**
 * A turbine's run and its fuel. Values only, no ratings: there is no published limit for the exhaust temperature
 * or the fuel reserve that holds for all turbines (decided with the jet demo, docs/jet-demo-plan.md).
 */
export interface TurbineAnalysis {
  /** Seconds the turbine ran (from `FLIGHT.turbineRunningRpm`), on the ground and in the air. */
  runningSecs: number;
  maxRpm: number | null;
  maxEgt: number | null;
  /** Second of the highest exhaust temperature, and whether it was before take-off (in the start). */
  maxEgtAt: number | null;
  maxEgtInStart: boolean;
  /** Fuel left as the control unit counts it (ml); null without that value. */
  fuel: TurbineFuel | null;
}

export interface TurbineFuel {
  /** At the first reading, at landing (last airborne second; the end of the log for a session without a flight), and at the end. */
  startMl: number;
  landingMl: number;
  endMl: number;
  /** Fuel left at landing as share of the fuel at the start (%). */
  landingPct: number;
  /** Used between take-off and landing (ml), and per minute in the air; null without a flight. */
  usedInAirMl: number | null;
  perMinuteInAir: number | null;
}

/** First known value at or after `from` (looking at most `span` seconds ahead), or at or before it. */
function near(s: (number | null)[], from: number, span = 10): number | null {
  for (let i = from; i < Math.min(s.length, from + span); i++) if (s[i] !== null) return s[i];
  for (let i = Math.min(from, s.length - 1); i >= 0; i--) if (s[i] !== null) return s[i];
  return null;
}

export function turbine(session: Session, p: FlightProfile | null, g = new Grid(session)): Result<TurbineAnalysis> {
  return withNeeds(session, [["turbine.rpm", "turbine.egt"]], () => {
    const rpm = g.has("turbine.rpm") ? g.get("turbine.rpm", "max") : null;
    const egt = g.has("turbine.egt") ? g.get("turbine.egt", "max") : null;
    const runningSecs = rpm ? rpm.filter((x) => x !== null && x >= FLIGHT.turbineRunningRpm).length : 0;
    const maxEgt = egt ? maxOf(egt) : null;
    const maxEgtAt = egt && maxEgt !== null ? egt.indexOf(maxEgt) : null;
    const airStart = p?.airStart ?? null, airEnd = p?.airEnd ?? null;
    let fuel: TurbineFuel | null = null;
    if (g.has("fuel.left")) {
      const left = g.filled("fuel.left", "last");
      const first = left.findIndex((x) => x !== null);
      const startMl = first >= 0 ? left[first]! : null;
      const endMl = near(left, left.length - 1);
      const landingMl = airEnd !== null ? near(left, airEnd, 1) : endMl;
      if (startMl !== null && startMl > 0 && endMl !== null && landingMl !== null) {
        const atTakeOff = airStart !== null ? near(left, airStart, 1) : null;
        const usedInAirMl = atTakeOff !== null && airEnd !== null ? Math.max(0, atTakeOff - landingMl) : null;
        const airMin = airStart !== null && airEnd !== null ? (airEnd - airStart) / 60 : 0;
        fuel = {
          startMl, landingMl, endMl, landingPct: (landingMl / startMl) * 100,
          usedInAirMl, perMinuteInAir: usedInAirMl !== null && airMin >= 1 ? usedInAirMl / airMin : null,
        };
      }
    }
    return {
      runningSecs, maxRpm: rpm ? maxOf(rpm) : null, maxEgt, maxEgtAt,
      maxEgtInStart: maxEgtAt !== null && airStart !== null && maxEgtAt < airStart,
      fuel,
    };
  });
}
