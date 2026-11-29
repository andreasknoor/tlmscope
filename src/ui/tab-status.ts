import type { SessionAnalysis } from "@/core/analysis";
import type { Level } from "@/core/analysis/thresholds";
import type { Tab } from "./store";

/**
 * The status dot of a session tab: the worst level of the ratings shown on that tab, so a pilot sees
 * where something is worth a look before opening it. Tabs without ratings get no dot.
 */
export function tabLevels(a: SessionAnalysis, details: boolean): Partial<Record<Tab, Level>> {
  const val = <T,>(r: { available: true; value: T } | { available: false }): T | null => (r.available ? r.value : null);
  const worst = (...levels: (Level | null | undefined)[]): Level | undefined => {
    const l = levels.filter((x): x is Level => x != null);
    return l.length ? (Math.min(...l) as Level) : undefined;
  };
  const flight = a.kind === "flight";
  const out: Partial<Record<Tab, Level>> = {
    // The comparison cards only appear for flights (Motor & energy shows plain tiles otherwise).
    energy: flight ? worst(a.consumption?.level, a.efficiency?.level) : undefined,
    // The cell balance card is a detail: without details it is not on the tab, so it does not colour the dot.
    battery: worst(val(a.batteryCondition)?.level, details ? val(a.cellBalance)?.level : null),
    link: worst(val(a.link)?.overall?.level, val(a.signal)?.overall?.level),
    aircraft: worst(val(a.temperatures)?.level, val(a.receiverPower)?.level),
  };
  for (const k of Object.keys(out) as Tab[]) if (out[k] === undefined) delete out[k];
  return out;
}
