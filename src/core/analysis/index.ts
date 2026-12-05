import { modelKey } from "../model/model-name.ts";
import type { LogFile, Session } from "../model/types.ts";
import { batteryCondition, batteryUse, cellBalance, chargeEstimate, type BatteryCondition, type BatteryUse, type CellBalance, type ChargeEstimate } from "./battery.ts";
import { simulatorTime, type SimulatorTime } from "./simulator.ts";
import { altitudeFlat, circling, classify, flightProfile, type Circling, type FlightProfile, type SessionKind } from "./flight.ts";
import { track, type Track } from "./gps.ts";
import { stabilization, type Stabilization } from "./stabilization.ts";
import { thermals, type Thermals } from "./thermals.ts";
import { rotor, type RotorAnalysis } from "./rotor.ts";
import { turbine, type TurbineAnalysis } from "./turbine.ts";
import { Grid, medianOf } from "./grid.ts";
import { dataIssues, loads, moments, receiverPower, temperatures, type DataIssue, type Loads, type Moment, type ReceiverPower, type Temperatures } from "./health.ts";
import { linkQuality, signalStrength, type LinkAnalysis, type SignalAnalysis } from "./link.ts";
import type { Result } from "./requirements.ts";
import { rate, resistanceScale, THRESHOLDS, type Level } from "./thresholds.ts";

export interface SessionAnalysis {
  session: Session;
  kind: SessionKind;
  /** Connected and actively flown time; only for simulator sessions. */
  simulator: SimulatorTime | null;
  grid: Grid;
  profile: Result<FlightProfile>;
  circling: Result<Circling>;
  track: Result<Track>;
  /** Lift phases as thermals; null without a flight profile. */
  thermals: Thermals | null;
  link: Result<LinkAnalysis>;
  signal: Result<SignalAnalysis>;
  batteryUse: Result<BatteryUse>;
  batteryCondition: Result<BatteryCondition>;
  charge: Result<ChargeEstimate>;
  cellBalance: Result<CellBalance>;
  temperatures: Result<Temperatures>;
  receiverPower: Result<ReceiverPower>;
  loads: Result<Loads>;
  /** Turbine run and fuel; only for sessions with turbine data. */
  turbine: Result<TurbineAnalysis>;
  /** Headspeed, governor, current peaks and servo power; only for helicopters with a rotor speed. */
  rotor: Result<RotorAnalysis>;
  /** Time per set of stabilization functions (AS3X, SAFE, heading hold, off). */
  stabilization: Stabilization;
  issues: DataIssue[];
  moments: Moment[];
  /** Usual values of the other flights of the same model (set by `analyseLogs`); null for sessions that are not flights and for a model's only flight. */
  baseline: Baseline | null;
  /** Compared with the other flights of the same model (set by `analyseLogs`). */
  efficiency: { ratio: number; level: Level | null } | null;
  /** Charge per minute in the air compared with the same model (ratio = usual / this flight). */
  consumption: { ratio: number; level: Level | null } | null;
  sinkComparison: { ratio: number } | null;
}

export interface AnalysisOptions {
  /** Capacity entered by the user for a session whose battery does not report one. */
  capacityFor?: CapacityFor;
  /** True when a missing smart battery is worth reporting. */
  batteryExpected?: boolean;
}

const val = <T>(r: Result<T>): T | null => (r.available ? r.value : null);

export function analyseSession(session: Session, opts: AnalysisOptions = {}): SessionAnalysis {
  const grid = new Grid(session);
  const kind = classify(session, grid);
  const profile = flightProfile(session, grid);
  const p = val(profile);
  const circ = p ? circling(session, p, grid) : ({ available: false, missing: [] } as Result<Circling>);
  const link = linkQuality(session, p, grid);
  const signal = signalStrength(session, p, grid);
  const ld = loads(session, grid, p);
  const tr = track(session, grid, p);
  return {
    session, kind, grid, profile,
    simulator: kind === "simulator" ? simulatorTime(session) : null,
    circling: circ,
    track: tr,
    thermals: p && kind === "flight" ? thermals(p, grid, val(circ), val(tr)) : null,
    link, signal,
    batteryUse: batteryUse(session, opts.capacityFor?.(session)),
    batteryCondition: batteryCondition(session, grid, session.battery?.capacityMah ?? opts.capacityFor?.(session) ?? null),
    charge: chargeEstimate(session, p, grid),
    cellBalance: cellBalance(session, grid),
    temperatures: temperatures(session, grid),
    receiverPower: receiverPower(session, p && kind === "flight" ? p : null),
    loads: ld,
    turbine: turbine(session, p && kind === "flight" ? p : null, grid),
    rotor: rotor(session, p, grid),
    stabilization: stabilization(grid, p && kind === "flight" ? p : null),
    issues: dataIssues(session, kind, opts.batteryExpected ?? false, altitudeFlat(session, grid)),
    moments: p && kind === "flight" ? moments(p, grid, { circling: val(circ), loads: val(ld), signal: val(signal), link: val(link) }) : [],
    baseline: null,
    efficiency: null,
    consumption: null,
    sinkComparison: null,
  };
}

/** Capacity (mAh) the user entered for the battery of a session, if any. */
export type CapacityFor = (session: Session) => number | null | undefined;

/**
 * The same analysis with battery use worked out again for user-entered capacities. Cheap: only the
 * charge share changes, so the UI can apply new capacities without analysing the files again.
 */
export function withCapacities(logs: LogsAnalysis, capacityFor: CapacityFor): LogsAnalysis {
  return { ...logs, sessions: logs.sessions.map((a) => ({ ...a, batteryUse: batteryUse(a.session, capacityFor(a.session)), batteryCondition: rescaleCondition(a.batteryCondition, a.session.battery?.capacityMah ?? capacityFor(a.session) ?? null) })) };
}

/** The condition rated again for another capacity; the estimate itself does not change. */
function rescaleCondition(r: Result<BatteryCondition>, capacityMah: number | null): Result<BatteryCondition> {
  if (!r.available || r.value.capacityMah === capacityMah) return r;
  const scale = resistanceScale(capacityMah);
  return { available: true, value: { ...r.value, capacityMah, steps: scale.steps, level: rate(r.value.resistancePerCellMilliOhm, scale) } };
}

/** Usual values of one model: medians over its other flights in the loaded files. */
export interface Baseline {
  /** Median height per 100 mAh; the reference for "better / worse than usual". */
  efficiency: number | null;
  /** Median glide sink rate. */
  sink: number | null;
  /** Median charge per minute in the air (mAh/min). */
  mahPerMin: number | null;
  /** Number of flights the medians come from. */
  flights: number;
  /** Number of flights behind each median. */
  counts: { efficiency: number; sink: number; mahPerMin: number };
}

/** A flight is compared with its model's usual values only when at least this many other flights have the value. */
export const COMPARE_MIN_FLIGHTS = 3;

function baselineOf(flights: SessionAnalysis[]): Baseline {
  const values = (pick: (p: FlightProfile) => number | null) => flights.map((a) => { const p = val(a.profile); return p ? pick(p) : null; });
  const eff = values((p) => p.mPer100mAh), sink = values((p) => p.glideSinkRate), mpm = values((p) => p.mahPerMin);
  const count = (xs: (number | null)[]) => xs.filter((x) => x !== null).length;
  return {
    efficiency: medianOf(eff), sink: medianOf(sink), mahPerMin: medianOf(mpm),
    flights: flights.length,
    counts: { efficiency: count(eff), sink: count(sink), mahPerMin: count(mpm) },
  };
}

export interface LogsAnalysis {
  sessions: SessionAnalysis[];
  /** Usual values per model over all its flights, keyed by `modelKey()`. Different models are never compared with each other. */
  baselines: Map<string, Baseline>;
}

/**
 * Analyses all sessions of one or more files. Comparisons ("better than usual") use the
 * other flights of the same model in the same files; no data from other sessions enters a session's own values.
 */
export function analyseLogs(logs: LogFile[], opts: Omit<AnalysisOptions, "batteryExpected"> = {}): LogsAnalysis {
  const all = logs.flatMap((l) => l.sessions);
  const batteryExpected = all.some((s) => s.battery);
  const sessions = all.map((s) => analyseSession(s, { ...opts, batteryExpected }));
  const byModel = new Map<string, SessionAnalysis[]>();
  for (const a of sessions) {
    if (a.kind !== "flight") continue;
    const k = modelKey(a.session.modelName);
    byModel.set(k, [...(byModel.get(k) ?? []), a]);
  }
  const baselines = new Map<string, Baseline>();
  for (const [k, flights] of byModel) {
    baselines.set(k, baselineOf(flights));
    for (const a of flights) {
      // A flight is compared with the other flights of its model, never with itself.
      // One or two other flights are no "usual": they would rate a flight against chance.
      const b = baselineOf(flights.filter((x) => x !== a));
      if (!b.flights) continue;
      a.baseline = b;
      const enough = (n: number) => n >= COMPARE_MIN_FLIGHTS;
      const p = val(a.profile);
      if (p?.mPer100mAh != null && b.efficiency && enough(b.counts.efficiency)) {
        const ratio = p.mPer100mAh / b.efficiency;
        a.efficiency = { ratio, level: rate(ratio, THRESHOLDS.efficiencyRatio) };
      }
      if (p?.mahPerMin != null && b.mahPerMin && enough(b.counts.mahPerMin)) {
        const ratio = b.mahPerMin / p.mahPerMin;
        a.consumption = { ratio, level: rate(ratio, THRESHOLDS.consumptionRatio) };
      }
      if (p?.glideSinkRate != null && b.sink && enough(b.counts.sink)) a.sinkComparison = { ratio: p.glideSinkRate / b.sink };
      // A flight without motor climbs prices its thermals at the model's usual mAh per metre (any number of flights: an estimate, not a rating).
      if (p && p.mPer100mAh == null && b.efficiency && a.thermals?.list.length) {
        a.thermals = thermals(p, a.grid, val(a.circling), val(a.track), b.efficiency);
      }
    }
  }
  return { sessions, baselines };
}

export * from "./thresholds.ts";
export { attitudeFromPath, type Attitude } from "./attitude.ts";
export { batteryUse } from "./battery.ts";
export { batteryAgeing, AGEING, type Ageing, type AgeingPoint } from "./ageing.ts";
export type { Thermal, Thermals, ThermalCircle } from "./thermals.ts";
export type { SimulatorTime } from "./simulator.ts";
export type { TurbineAnalysis, TurbineFuel } from "./turbine.ts";
export { isHeli, ROTOR } from "./rotor.ts";
export type { RotorAnalysis, RotorDip, ServoPower, ServoDip } from "./rotor.ts";
export type { SessionKind, FlightProfile, Circling, Track, LinkAnalysis, SignalAnalysis, BatteryUse, BatteryCondition, ChargeEstimate, CellBalance, Temperatures, ReceiverPower, Loads, DataIssue, Moment, Result };
