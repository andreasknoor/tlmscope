import { isGpsHeight } from "../model/normalise.ts";
import type { Session } from "../model/types.ts";
import { Grid, maxOf, medianOf, minOf, sumOf, type Series } from "./grid.ts";
import { withNeeds, type Result } from "./requirements.ts";
import { isHeli, ROTOR, ROTOR_CHANNELS, rotorTurning } from "./rotor.ts";
import { isSimulator } from "./simulator.ts";

export type SessionKind = "flight" | "ground-test" | "powered-on" | "transmitter-only" | "simulator";
/**
 * Phases per second. "motor" = climbing with the motor; "powered" = motor on without a
 * measured climb (level flight, or no height sensor); "unpowered" = motor off without
 * a height sensor, so glide and lift cannot be told apart, or motor off in a flight that
 * sinks too fast for a glide (see `maxGlideSinkRate`).
 */
export type PhaseKind = "ground" | "motor" | "powered" | "glide" | "lift" | "unpowered";
/** Where the airborne time of a flight comes from. "rotor": a helicopter's time with the rotor spooled up (rotor time). */
export type FlightBasis = "height" | "gps" | "motion" | "rotor";

export interface Phase { kind: PhaseKind; start: number; end: number }
/** One run of the motor (pauses up to `motorGapS` included) and the height it gained. */
export interface Climb extends Phase { kind: "motor"; gainM: number; mah: number | null; mPer100mAh: number | null }
export interface Lift extends Phase { kind: "lift"; gainM: number }

/** Analysis settings. Changing them changes results, so they live here, not in the UI. */
export const FLIGHT = {
  /** A session is a flight once it climbs above this height (m). */
  flightAltitudeM: 10,
  /** A height channel that varies less than this (m) is not usable (sensor missing or dead). */
  usableAltitudeRangeM: 2,
  /** Without usable height: a flight once the GPS ground speed exceeds this (m/s) … */
  flightGroundSpeed: 5,
  /** … for at least this long (s). */
  flightGroundSpeedS: 10,
  /**
   * Without height and GPS: a second is "moving" when a rotation rate exceeds this (°/s),
   * and a session with this many moving seconds is a flight. Checked on 28 sessions with a
   * working height sensor (two models): same result as the height in all of them.
   */
  motionRateDps: 20,
  motionMinS: 30,
  /**
   * Airborne by motion: from the first to the last 10 s window with at least 4 moving seconds.
   * Against the height-based airtime of 25 flights (two models): within −48 … +76 s.
   */
  motionWindowS: 10,
  motionWindowMinS: 4,
  /** With the motor on, climbing faster than this (m/s, 9 s average) is a motor climb; slower is "motor on". */
  motorClimbRate: 0.5,
  /** A stretch this long (s) on the ground with the motor off, between two flights of one session, is not airtime. */
  groundPauseS: 120,
  /** Airborne while above this height (m). */
  airborneAltitudeM: 3,
  /** Motor on above this throttle (%) or this current (A). */
  motorThrottlePct: 5,
  motorCurrentA: 1,
  /**
   * A turbine runs from this speed (1/min) on. Below it the starter turns it: in the start and to cool it down
   * after the stop (idle of model turbines is about 30 000–50 000).
   */
  turbineRunningRpm: 20_000,
  /** Motor pauses up to this long (s) belong to the same climb. */
  motorGapS: 5,
  /** Lift: climbing faster than this (m/s, 9 s average) … */
  liftClimbRate: 0.2,
  /** … with the motor off for at least this long (s) … */
  liftMotorOffS: 8,
  /** … for at least this long (s). */
  liftMinS: 10,
  /** Motor runs shorter than this (s, first and last second included) are throttle blips. */
  climbMinS: 3,
  /**
   * Sinking faster than this (m/s, median with the motor off) is not a glide: a powered model diving
   * and flying figures. Its motor-off time is then shown as "motor off", without glide values.
   * The sample gliders sink 0.6–1.1 m/s; a sport model sinks 2.2–2.4 in calm flights and 5.8–8.8 in aerobatic ones.
   */
  maxGlideSinkRate: 3,
} as const;

export interface FlightProfile {
  kind: SessionKind;
  /** Source of the airborne time. Only "height" gives climbs, lift, glide and height values. */
  basis: FlightBasis;
  /** Seconds on the analysis grid (1 s per step). */
  n: number;
  motor: boolean[];
  /** Seconds with the motor on: in the motor runs of a flight (not on the ground), else in the whole session. */
  motorSecs: number;
  /** Runs of the motor that reach into the airborne time (pauses up to `motorGapS` included). */
  motorRuns: { start: number; end: number }[];
  maxAltitudeM: number | null;
  /** Where the height comes from: a height sensor, the GPS (height above ground, less exact: no climbs, lift or glide), or nowhere. */
  heightSource: "sensor" | "gps" | null;
  airStart: number | null;
  airEnd: number | null;
  airtimeS: number;
  phases: Phase[];
  phaseAt: (PhaseKind | null)[];
  climbs: Climb[];
  lifts: Lift[];
  liftGainM: number;
  liftSecs: number;
  glideSecs: number;
  /** Median sink rate while gliding (m/s, positive = sinking). */
  glideSinkRate: number | null;
  /** Motor-off time that sinks too fast to be a glide (see `maxGlideSinkRate`); null when it is a glide. */
  fastSink: { secs: number; rate: number } | null;
  /** Height gained per 100 mAh over all motor climbs. */
  mPer100mAh: number | null;
  /** Charge used per minute in the air (mAh/min). */
  mahPerMin: number | null;
  /** 9-second average of the climb rate, per second. */
  smoothedClimb: Series;
}

const motorChannels = ["throttle_output", "motor_current", "throttle_command", "turbine.rpm"];

/**
 * Motor on/off per second, from whatever motor channels the session has. With `turbine`, a running turbine
 * counts as the motor on, all the time it runs (idle included): a jet has no time with the engine off in the air.
 * The classification leaves it out: turbine logs without height or GPS stay "powered on", as a turbine run on
 * the ground cannot be told from a flight without them.
 */
function motorOn(g: Grid, turbine = false): boolean[] {
  const thr = g.get(g.has("throttle_output") ? "throttle_output" : "throttle_command");
  const amps = g.get("motor_current");
  const rpm = turbine && g.has("turbine.rpm") ? g.get("turbine.rpm") : null;
  return Array.from({ length: g.n }, (_, i) => (thr[i] ?? 0) > FLIGHT.motorThrottlePct || (amps[i] ?? 0) > FLIGHT.motorCurrentA || (rpm?.[i] ?? 0) >= FLIGHT.turbineRunningRpm);
}

const ROTATION = ["rotation_rate.roll", "rotation_rate.pitch", "rotation_rate.yaw"];

/** The altitude series if the session has a height sensor that actually varies; else null. A height from GPS does not count. */
function usableAltitude(g: Grid): Series | null {
  if (!g.has("altitude") || isGpsHeight(g.channel("altitude"))) return null;
  const alt = g.get("altitude");
  const hi = maxOf(alt), lo = minOf(alt);
  return hi !== null && lo !== null && hi - lo > FLIGHT.usableAltitudeRangeM ? alt : null;
}

/** True if the session has a height channel that never varies (sensor present but dead). */
export function altitudeFlat(session: Session, g = new Grid(session)): boolean {
  return g.has("altitude") && !isGpsHeight(g.channel("altitude")) && usableAltitude(g) === null;
}

/** Per second: GPS ground speed above the flight limit. */
function gpsMoving(g: Grid): boolean[] | null {
  if (!g.has("ground_speed")) return null;
  const v = g.get("ground_speed");
  return v.map((x) => (x ?? 0) > FLIGHT.flightGroundSpeed);
}

/** Per second: any rotation rate above the motion limit. */
function moving(g: Grid): boolean[] | null {
  const axes = ROTATION.filter((id) => g.has(id)).map((id) => g.get(id));
  if (!axes.length) return null;
  return Array.from({ length: g.n }, (_, i) => axes.some((a) => Math.abs(a[i] ?? 0) > FLIGHT.motionRateDps));
}

const count = (a: boolean[] | null) => (a ? a.reduce((s, x) => s + (x ? 1 : 0), 0) : 0);

/** Classification of a session. Works with whatever channels exist: height, then GPS, then motion. */
export function classify(session: Session, g = new Grid(session)): SessionKind {
  // Only the transmitter's own sticks and switches (or nothing at all): no data came from the model.
  if (![...session.channels.values()].some((c) => !c.source.transmitter)) return "transmitter-only";
  // The transmitter flew a simulator through a dongle: a link report but nothing from a model.
  if (isSimulator(session)) return "simulator";
  // A helicopter flies when its rotor turns long enough: most heli logs have no height, GPS or rotation rates,
  // and a hover low over the field would not count by height.
  const rotor = isHeli(session) ? rotorTurning(g, motorOn(g, true)) : null;
  if (rotor && rotor.secs >= ROTOR.flightMinS) return "flight";
  const alt = usableAltitude(g);
  if (alt) {
    if ((maxOf(alt) ?? 0) > FLIGHT.flightAltitudeM) return "flight";
  } else if (count(gpsMoving(g)) >= FLIGHT.flightGroundSpeedS || count(moving(g)) >= FLIGHT.motionMinS) return "flight";
  if (motorOn(g).some(Boolean) || rotor?.secs) return "ground-test";
  return "powered-on";
}

function runs<T>(labels: T[]): { kind: T; start: number; end: number }[] {
  const out: { kind: T; start: number; end: number }[] = [];
  labels.forEach((k, i) => {
    const last = out[out.length - 1];
    if (last && last.kind === k) last.end = i;
    else out.push({ kind: k, start: i, end: i });
  });
  return out;
}

/**
 * Per second: on the ground between two flights of one session (a battery change without switching the
 * receiver off). Stretches of at least `groundPauseS` seconds inside the air window, by the same basis as the
 * window, with the motor off. Shorter stops count as flying.
 */
export function groundPauses(g: Grid, basis: FlightBasis, alt: Series | null, motor: boolean[], start: number, end: number): boolean[] {
  const flying = basis === "gps" ? gpsMoving(g) : basis === "motion" ? moving(g) : null;
  // Rotor time: the motor array includes the spooled rotor, and a stop of `ROTOR.pauseS` already ends it.
  const still = (i: number) => !motor[i] && (basis === "rotor" || (basis === "height" ? (alt?.[i] ?? Infinity) <= FLIGHT.airborneAltitudeM : flying !== null && !flying[i]));
  const minS = basis === "rotor" ? ROTOR.pauseS : FLIGHT.groundPauseS;
  const out = new Array<boolean>(g.n).fill(false);
  for (let i = start; i <= end; i++) {
    if (!still(i)) continue;
    let j = i;
    while (j + 1 <= end && still(j + 1)) j++;
    if (j - i + 1 >= minS) for (let k = i; k <= j; k++) out[k] = true;
    i = j;
  }
  return out;
}

/** First and last second of the airborne time, by the given basis. */
function airWindow(g: Grid, basis: FlightBasis, alt: Series | null, motor: boolean[]): [number | null, number | null] {
  let s: number | null = null, e: number | null = null;
  if (basis === "rotor") {
    motor.forEach((m, i) => { if (m) { s ??= i; e = i; } });
  } else if (basis === "height") {
    for (let i = 0; i < g.n; i++) if ((alt![i] ?? -Infinity) > FLIGHT.airborneAltitudeM) { s ??= i; e = i; }
  } else if (basis === "gps") {
    gpsMoving(g)!.forEach((m, i) => { if (m) { s ??= i; e = i; } });
  } else {
    const mv = moving(g) ?? [];
    const w = FLIGHT.motionWindowS;
    for (let k = 0; k + w <= mv.length; k++) {
      let c = 0;
      for (let i = k; i < k + w; i++) if (mv[i]) c++;
      if (c < FLIGHT.motionWindowMinS) continue;
      const first = mv.indexOf(true, k);
      let last = k + w - 1;
      while (!mv[last]) last--;
      s ??= first;
      e = last;
    }
  }
  return [s, e];
}

/**
 * Flight phases, climbs, lift and glide. Needs a motor channel and something that shows
 * the model is in the air: height, GPS speed or rotation rates. Without height there are
 * no climbs, lift or glide; the phases are then only motor on and off.
 */
export function flightProfile(session: Session, g = new Grid(session)): Result<FlightProfile> {
  const heli = isHeli(session);
  // A helicopter needs only its motor or rotor data: the rotor time stands in for height, GPS and rotation rates.
  const needs = heli ? [[...motorChannels, ...ROTOR_CHANNELS]] : [motorChannels, ["altitude", "ground_speed", ...ROTATION]];
  return withNeeds(session, needs, () => {
    const n = g.n;
    const heightAlt = usableAltitude(g);
    const gpsHeight = isGpsHeight(g.channel("altitude")) ? g.get("altitude") : null;
    const rotor = heli ? rotorTurning(g, motorOn(g, true)) : null;
    const byRotor = rotor !== null && rotor.secs >= ROTOR.flightMinS;
    // With rotor time the height is only shown (highest point), never used for phases, climbs or lift.
    const alt = byRotor ? null : heightAlt;
    const basis: FlightBasis = byRotor ? "rotor" : alt ? "height" : gpsMoving(g) && count(gpsMoving(g)) >= FLIGHT.flightGroundSpeedS ? "gps" : "motion";
    const climb = alt ? g.get("climb_rate") : new Array<number | null>(n).fill(null);
    const amps = g.get("motor_current");
    const kind = classify(session, g);
    const motor = rotor ? motorOn(g, true).map((m, i) => m || rotor.spooled[i]) : motorOn(g, true);

    const smoothedClimb: Series = Array.from({ length: n }, (_, i) => {
      let s = 0, c = 0;
      for (let k = i - 4; k <= i + 4; k++) if (k >= 0 && k < n && climb[k] !== null) { s += climb[k]!; c++; }
      return c ? s / c : null;
    });

    const [airStart, airEnd] = kind === "flight" ? airWindow(g, basis, alt, motor) : [null, null];
    const paused = airStart === null ? null : groundPauses(g, basis, alt, motor, airStart, airEnd!);

    // motor pauses up to motorGapS belong to the same motor run
    const motorMerged = motor.slice();
    for (let i = 0; i < n; i++) {
      if (motor[i]) continue;
      let j = i;
      while (j < n && !motor[j]) j++;
      if (i > 0 && j < n && j - i <= FLIGHT.motorGapS) for (let k = i; k < j; k++) motorMerged[k] = true;
      i = j;
    }
    const inAir = (i: number) => airStart !== null && i >= airStart && i <= airEnd! && !paused![i];
    const motorOffFor = (i: number) => !motorMerged.slice(Math.max(0, i - FLIGHT.liftMotorOffS), i + 1).some(Boolean);
    const raw: PhaseKind[] = Array.from({ length: n }, (_, i) => {
      if (motorMerged[i]) return alt && (smoothedClimb[i] ?? 0) > FLIGHT.motorClimbRate ? "motor" : "powered";
      if (!inAir(i)) return "ground";
      if (!alt) return "unpowered";
      return (smoothedClimb[i] ?? 0) > FLIGHT.liftClimbRate && motorOffFor(i) ? "lift" : "glide";
    });
    // Short pieces are noise: a short lift is glide, a short motor climb or motor-on piece joins its neighbour.
    const first = runs(raw).map((p, k, all) => {
      // Both ends count: a piece from second 10 to 19 lasts 10 s.
      const secs = p.end - p.start + 1;
      if (p.kind === "lift" && secs < FLIGHT.liftMinS) return { ...p, kind: "glide" as PhaseKind };
      if ((p.kind === "motor" || p.kind === "powered") && secs < FLIGHT.climbMinS && all[k - 1]?.kind !== "ground") {
        const nb = all[k - 1]?.kind ?? all[k + 1]?.kind;
        if (nb === "motor" || nb === "powered") return { ...p, kind: nb };
        return { ...p, kind: (alt ? "glide" : "unpowered") as PhaseKind };
      }
      return p;
    });
    const phases: Phase[] = [];
    for (const p of first) {
      const last = phases[phases.length - 1];
      if (last && last.kind === p.kind) last.end = p.end;
      else phases.push({ ...p });
    }

    // Motor runs (climbs): every run of the motor in the air, whether or not this second climbs.
    // The display phases above split a run into "motor climb" and "motor on"; the climbs and the
    // efficiency keep the whole run, so their values stay comparable between versions.
    // A run on the ground (a motor test before the launch, a blip after landing) is not a climb.
    // A run that starts on the ground and lifts off (hand launch with the motor on) is.
    const runLabels = Array.from({ length: n }, (_, i) => (motorMerged[i] ? "m" : inAir(i) ? "a" : "g"));
    const reachesAir = (p: { start: number; end: number }) => airStart === null || (p.end >= airStart && p.start <= airEnd!);
    const motorRuns = runs(runLabels)
      .filter((p, k, all) => p.kind === "m" && !(p.end - p.start + 1 < FLIGHT.climbMinS && all[k - 1]?.kind !== "g") && reachesAir(p))
      .map(({ start, end }) => ({ start, end }));
    // The height where a climb or lift starts is the first known value in it: with the first second missing,
    // 0 m as the start would make the gain the absolute height.
    const knownFrom = (from: number, to: number): number | null => {
      for (let i = from; i <= Math.min(n - 1, to); i++) if (alt![i] !== null) return alt![i];
      return null;
    };
    const knownUpTo = (from: number, to: number): number | null => {
      for (let i = Math.min(n - 1, to); i >= from; i--) if (alt![i] !== null) return alt![i];
      return null;
    };
    const climbs: Climb[] = !alt ? [] : motorRuns.map((p) => {
      const a0 = knownFrom(p.start, p.end + 8);
      let top = a0 ?? 0;
      for (let i = p.start; i <= Math.min(n - 1, p.end + 8); i++) if (alt[i] !== null) top = Math.max(top, alt[i]!);
      const gainM = a0 === null ? 0 : top - a0;
      const mah = g.has("motor_current") ? sumOf(amps.slice(p.start, p.end + 1)) / 3.6 : null;
      return { kind: "motor", start: p.start, end: p.end, gainM, mah, mPer100mAh: mah !== null && mah > 5 ? (gainM / mah) * 100 : null };
    });
    const lifts: Lift[] = !alt ? [] : phases.filter((p) => p.kind === "lift").map((p) => {
      const a0 = knownFrom(p.start, p.end);
      return { kind: "lift", start: p.start, end: p.end, gainM: a0 === null ? 0 : (knownUpTo(p.start, p.end) ?? a0) - a0 };
    });
    const glideIdx: number[] = [];
    if (alt) for (let i = 0; i < n; i++) if (raw[i] === "glide" && (alt[i] ?? 0) > 5) glideIdx.push(i);
    // Motor-off time that sinks like a dive is not a glide: shown as "motor off" without glide values.
    const sinkRate = glideIdx.length > 20 ? -(medianOf(glideIdx.map((i) => climb[i])) ?? 0) : null;
    const fastSink = sinkRate !== null && sinkRate > FLIGHT.maxGlideSinkRate ? { secs: glideIdx.length, rate: sinkRate } : null;
    if (fastSink) for (const p of phases) if (p.kind === "glide") p.kind = "unpowered";
    const phaseAt: (PhaseKind | null)[] = new Array(n).fill(null);
    for (const p of phases) for (let i = p.start; i <= p.end; i++) phaseAt[i] = p.kind;
    const climbMah = climbs.reduce((s, c) => s + (c.mah ?? 0), 0);
    const climbGain = climbs.reduce((s, c) => s + c.gainM, 0);
    // Seconds in the air, first and last second included (like the lift seconds); the charge rate below uses the interval between the two readings.
    // Pauses on the ground between two flights of one session do not count.
    const airtimeS = airStart === null ? 0 : airEnd! - airStart + 1 - paused!.filter(Boolean).length;

    // charge per minute in the air, from the consumed-charge channel
    let mahPerMin: number | null = null;
    if (airStart !== null && airtimeS >= 60 && g.has("consumed_mah")) {
      const used = g.filled("consumed_mah", "last");
      const a = used[airStart], b = used[airEnd!];
      if (a !== null && b !== null && b > a) mahPerMin = (b - a) / ((airEnd! - airStart) / 60);
    }

    return {
      kind, basis, n, motor,
      motorSecs: airStart === null ? motor.filter(Boolean).length : motorRuns.reduce((s, r) => s + motor.slice(r.start, r.end + 1).filter(Boolean).length, 0),
      motorRuns,
      maxAltitudeM: heightAlt ? maxOf(heightAlt) : gpsHeight ? maxOf(gpsHeight.map((v, i) => (airStart === null || (i >= airStart && i <= airEnd!) ? v : null))) : null,
      heightSource: heightAlt ? "sensor" : gpsHeight ? "gps" : null,
      airStart, airEnd, airtimeS,
      phases, phaseAt, climbs, lifts,
      liftGainM: lifts.reduce((s, l) => s + Math.max(0, l.gainM), 0),
      liftSecs: lifts.reduce((s, l) => s + l.end - l.start + 1, 0),
      glideSecs: fastSink ? 0 : glideIdx.length,
      glideSinkRate: fastSink ? null : sinkRate,
      fastSink,
      mPer100mAh: climbMah > 20 ? (climbGain / climbMah) * 100 : null,
      mahPerMin,
      smoothedClimb,
    };
  });
}

export interface Circling {
  /** Signed turn rate per second (°/s); 0 when not turning. The sign gives the direction. */
  turnRate: number[];
  periods: { start: number; end: number; direction: 1 | -1; circles: number; degrees: number }[];
  circles: number;
  turningSecs: number;
}

export const CIRCLING = { minTurnRate: 15, maxGapS: 2 } as const;

/**
 * Turns and full circles from the rotation sensors. In a turn the model rotates about
 * its pitch and yaw axes; together they give the turn rate, the yaw sign the direction.
 */
export function circling(session: Session, profile: FlightProfile, g = new Grid(session)): Result<Circling> {
  return withNeeds(session, ["rotation_rate.pitch", "rotation_rate.yaw"], () => {
    const pitch = g.get("rotation_rate.pitch");
    const yaw = g.get("rotation_rate.yaw");
    const n = g.n;
    const inAir = (i: number) => profile.airStart !== null && i >= profile.airStart && i <= profile.airEnd!;
    const turnRate = Array.from({ length: n }, (_, i) => {
      if (!inAir(i) || pitch[i] === null) return 0;
      let ys = 0;
      for (let k = i - 2; k <= i + 2; k++) ys += yaw[k] ?? 0;
      const w = Math.hypot(pitch[i]!, yaw[i] ?? 0);
      return w > CIRCLING.minTurnRate ? w * (Math.sign(ys) || 1) : 0;
    });
    const periods: Circling["periods"] = [];
    for (let i = 0; i < n; i++) {
      if (!turnRate[i]) continue;
      const dir = Math.sign(turnRate[i]) as 1 | -1;
      let j = i, deg = 0, gap = 0;
      while (j < n && gap <= CIRCLING.maxGapS) {
        if (Math.sign(turnRate[j]) === dir) { deg += Math.abs(turnRate[j]); gap = 0; } else gap++;
        j++;
      }
      const end = j - gap - 1;
      if (deg >= 360) periods.push({ start: i, end, direction: dir, circles: Math.floor(deg / 360), degrees: deg });
      i = Math.max(i, end);
    }
    return {
      turnRate, periods,
      circles: periods.reduce((s, p) => s + p.circles, 0),
      turningSecs: turnRate.filter((v) => v !== 0).length,
    };
  });
}

