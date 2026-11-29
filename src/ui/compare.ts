import type { SessionAnalysis } from "@/core/analysis";
import type { Series } from "@/core/analysis/grid";
import { CATALOGUE, type CatalogueEntry } from "../core/model/catalogue.ts";

/**
 * The values the Compare tab offers: measured channels plus a few values the analysis works out
 * (distance from the start, electrical power). All in SI units; the tab converts them for display.
 */
export type CompareGroup = CatalogueEntry["group"];
export const COMPARE_GROUPS: CompareGroup[] = ["flight", "gps", "motor", "power", "battery", "link", "motion", "controls", "status"];

export interface CompareValue {
  id: string;
  group: CompareGroup;
  /** Catalogue unit (SI). */
  unit: string;
  /** Counters are offered as their increase per second: "frame losses per second", not the running total. */
  perSecond: boolean;
  /** Catalogue label; null for derived values, whose label comes from the translations (`compare.derived.<id>`). */
  label: { en: string; de: string } | null;
}

/** Derived values, by id. */
export const DERIVED = { distance: "derived.distance", power: "derived.power" } as const;

/** Channels left out: the shorter climb rate averages, positions, the course and the sensors' own peak values. */
const SKIP = (id: string) => id.startsWith("climb_rate.") || id === "gps.lat" || id === "gps.lon" || id === "heading" || /\.(max|min)_/.test(id);

/** The values this session has, in catalogue order, derived values next to their group. */
export function compareValues(a: SessionAnalysis): CompareValue[] {
  const g = a.grid;
  const out: CompareValue[] = [];
  for (const c of CATALOGUE) {
    if (c.kind === "categorical" || SKIP(c.id) || !g.has(c.id)) continue;
    out.push({ id: c.id, group: c.group, unit: c.unit, perSecond: c.kind === "counter", label: c.label });
    if (c.id === "ground_speed" && a.track.available) out.push({ id: DERIVED.distance, group: "gps", unit: "m", perSecond: false, label: null });
    if (c.id === "motor_current" && g.has("pack_voltage")) out.push({ id: DERIVED.power, group: "motor", unit: "W", perSecond: false, label: null });
  }
  // A track without a GPS speed channel (speeds from positions): the distance still belongs to the GPS group.
  if (a.track.available && !out.some((v) => v.id === DERIVED.distance)) out.push({ id: DERIVED.distance, group: "gps", unit: "m", perSecond: false, label: null });
  return out;
}

/** One value per second, in SI units. */
export function compareSeries(a: SessionAnalysis, v: CompareValue): Series {
  const g = a.grid;
  if (v.id === DERIVED.distance) return a.track.available ? a.track.value.distance : [];
  if (v.id === DERIVED.power) {
    const volts = g.get("pack_voltage"), amps = g.get("motor_current");
    return volts.map((u, i) => (u === null || amps[i] === null ? null : u * amps[i]!));
  }
  return g.get(v.id, v.perSecond ? "increase" : "mean");
}

/** Comparisons pilots ask about most; only those whose two values the session has are offered. */
export const QUICK_PICKS: { key: string; a: string; b: string }[] = [
  { key: "signalDistance", a: "signal_dbm", b: DERIVED.distance },
  { key: "signalLosses", a: "signal_dbm", b: "frame_losses" },
  { key: "throttleClimb", a: "throttle_output", b: "climb_rate" },
  { key: "currentVoltage", a: "motor_current", b: "pack_voltage" },
  { key: "speedHeight", a: "ground_speed", b: "altitude" },
  { key: "currentTemp", a: "motor_current", b: "temperature.esc" },
];

export interface Pair { a: string; b: string | null }

/** The pair to show: the saved one where the session has it, else the first quick pick it has, else its first value. */
export function choosePair(values: CompareValue[], saved: Pair | null): Pair | null {
  const has = (id: string | null) => id !== null && values.some((v) => v.id === id);
  if (saved && has(saved.a)) return { a: saved.a, b: saved.b !== saved.a && has(saved.b) ? saved.b : null };
  const q = QUICK_PICKS.find((p) => has(p.a) && has(p.b));
  if (q) return { a: q.a, b: q.b };
  return values.length ? { a: values[0].id, b: values[1]?.id ?? null } : null;
}

export interface WindowStats { min: number; max: number; minAt: number; maxAt: number; mean: number; n: number }

/** Lowest, highest and mean value in seconds `from`…`to` (inclusive); null without a value there. */
export function windowStats(s: Series, from: number, to: number): WindowStats | null {
  let min = Infinity, max = -Infinity, minAt = 0, maxAt = 0, sum = 0, n = 0;
  for (let i = Math.max(0, from); i <= Math.min(s.length - 1, to); i++) {
    const v = s[i];
    if (v === null || Number.isNaN(v)) continue;
    if (v < min) { min = v; minAt = i; }
    if (v > max) { max = v; maxAt = i; }
    sum += v; n++;
  }
  return n ? { min, max, minAt, maxAt, mean: sum / n, n } : null;
}

/** Fewest seconds with both values for a statement about how they move together. */
export const MIN_PAIRED_S = 20;

/**
 * Pearson correlation over the seconds `from`…`to` that have both values. Null with too few such seconds,
 * or when one value does not change there (then there is nothing to compare).
 */
export function correlation(x: Series, y: Series, from: number, to: number): { r: number; n: number } | null {
  const xs: number[] = [], ys: number[] = [];
  for (let i = Math.max(0, from); i <= Math.min(x.length - 1, y.length - 1, to); i++) {
    if (x[i] === null || y[i] === null || Number.isNaN(x[i]!) || Number.isNaN(y[i]!)) continue;
    xs.push(x[i]!); ys.push(y[i]!);
  }
  const n = xs.length;
  if (n < MIN_PAIRED_S) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  if (sxx < 1e-12 || syy < 1e-12) return null;
  return { r: sxy / Math.sqrt(sxx * syy), n };
}

/** How two values move together, in words: the strength of a correlation and its direction. */
export type Together = "strongSame" | "someSame" | "strongOpposite" | "someOpposite" | "hardly";
export function together(r: number): Together {
  const s = Math.abs(r);
  if (s < 0.3) return "hardly";
  if (s >= 0.7) return r > 0 ? "strongSame" : "strongOpposite";
  return r > 0 ? "someSame" : "someOpposite";
}
