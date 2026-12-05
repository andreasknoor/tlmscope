import type { Session } from "../model/types.ts";
import type { FlightProfile } from "./flight.ts";
import { Grid, maxOf, medianOf, type Series } from "./grid.ts";
import { withNeeds, type Result } from "./requirements.ts";

/**
 * Helicopters: the rotor instead of height. Most heli logs have no vario and no GPS, so the time with the rotor
 * spooled up is the flight time ("rotor time", what a heli pilot's timer counts), and the rotor speed is the key value.
 */
export const ROTOR = {
  /** Spooled up from this share of the headspeed on (the typical speed of the session, see `headspeedRef`). */
  spooledShare: 0.5,
  /** A reference speed below this (1/min) is noise, not a turning rotor. */
  minRpm: 100,
  /** Share of the turning seconds whose speed is the reference headspeed (90th percentile). */
  refPercentile: 0.9,
  /** A helicopter session is a flight with at least this much rotor time (s). Checked on the heli logs of the test files. */
  flightMinS: 60,
  /** The rotor stopped this long (s) between two flights of one session: not rotor time. */
  pauseS: 20,
  /** A governor stage: a speed held within ±`stageBand` (share) … */
  stageBand: 0.02,
  /** … for at least this long (s) and this share of the rotor time. */
  stageMinS: 20,
  stageMinShare: 0.1,
  /** A sag of the rotor speed under load: the speed (lowest reading in the second) at least this share below the level around it. */
  dipShare: 0.06,
  /** Level around a second: median of the seconds 2…`dipWindowS` before it, and of those after it; the lower of the two. */
  dipWindowS: 8,
  /** A drop deeper than this share is a reading error or a spool-down (throttle hold), not a sag the governor let through. */
  dipMaxShare: 0.35,
  /** Sags closer than this (s) are one sag. */
  dipMergeS: 3,
  /** Servo power: a drop of the receiver or BEC voltage of at least this much (V) below the level around it. */
  servoDipV: 0.3,
} as const;

/** Channels that give the rotor's speed, best first. Only the first gives the true headspeed; the others are proportional to it. */
export const ROTOR_CHANNELS = ["rpm_shaft", "rpm_electrical", "rpm_sensor", "turbine.rpm"];

export const isHeli = (session: Session): boolean => session.aircraft === "heli";

/** The rotor speed channel of a session, if it has one with readings. */
export function rotorChannel(g: Grid): string | null {
  return ROTOR_CHANNELS.find((id) => g.has(id) && g.get(id).some((x) => x !== null && x > 0)) ?? null;
}

/** Typical speed of a turning rotor: a high percentile of the readings above `minRpm`; null when it never turns. */
export function headspeedRef(rpm: Series): number | null {
  const v = rpm.filter((x): x is number => x !== null && x > ROTOR.minRpm).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.floor(v.length * ROTOR.refPercentile))];
}

/**
 * Rotor spooled up per second. With a speed reading: at least half the reference headspeed. Without one:
 * the motor on (`motor`, from throttle and current), as the rotor turns whenever the motor drives it.
 */
export function rotorTurning(g: Grid, motor: boolean[]): { spooled: boolean[]; secs: number; channel: string | null } {
  const id = rotorChannel(g);
  let spooled = motor;
  if (id) {
    const rpm = g.get(id);
    const ref = headspeedRef(rpm);
    spooled = rpm.map((x) => ref !== null && x !== null && x >= ref * ROTOR.spooledShare);
    // Seconds without a reading inside a spooled stretch (a dropped packet) keep it going.
    for (let i = 1; i < spooled.length - 1; i++) if (rpm[i] === null && spooled[i - 1] && (spooled[i + 1] || rpm[i + 1] === null)) spooled[i] = true;
  }
  return { spooled, secs: spooled.filter(Boolean).length, channel: id };
}

export interface RotorDip {
  /** Second of the lowest speed, the speed then and the level around it (1/min), and the drop (%). */
  at: number;
  rpm: number;
  level: number;
  dropPct: number;
}

export interface ServoDip { at: number; v: number; dropV: number }

export interface RotorAnalysis {
  /** Channel of the speed; `shaft` when it is the rotor's own speed (poles and gear ratio set at the transmitter). */
  channel: string;
  shaft: boolean;
  /** Seconds with the rotor spooled up, and how often it spooled up. */
  rotorSecs: number;
  spoolUps: number;
  /** Median speed with the rotor spooled up (in the air in a flight). */
  headspeed: number | null;
  /** Speeds the governor held (idle-up stages), lowest first, with the time at each. */
  stages: { rpm: number; secs: number }[];
  /** Sags of the speed under load, in time order. */
  dips: RotorDip[];
  deepest: RotorDip | null;
  /** Highest motor current and electrical power, and when. */
  peakAmps: number | null;
  peakAmpsAt: number | null;
  peakWatts: number | null;
  /** Receiver power under load: BEC voltage, else the receiver voltage. */
  servo: ServoPower | null;
}

export interface ServoPower {
  channel: "bec_voltage" | "rx_voltage";
  /** Lowest reading with the rotor spooled up (in the air in a flight), and when. */
  minV: number;
  minAt: number;
  /** Usual voltage then (median). */
  usualV: number;
  /** Short drops under servo load, in time order. */
  dips: ServoDip[];
  /** Highest BEC current (A), if reported. */
  maxBecAmps: number | null;
}

const percentile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null;
};

/** Merges seconds that are close together into events, keeping the one where `score` is highest. */
function events<T extends { at: number }>(hits: T[], score: (x: T) => number, gap: number): T[] {
  const out: T[] = [];
  for (const h of hits) {
    const last = out[out.length - 1];
    if (last && h.at - last.at <= gap) { if (score(h) > score(last)) out[out.length - 1] = h; }
    else out.push(h);
  }
  return out;
}

/**
 * Level around second `i`: the lower of the medians just before and just after it. With `steady`, null unless both
 * agree within `dipShare / 2`: a spool-up, a spool-down or a change of stage is not a sag.
 */
function levelAround(s: Series, ok: (i: number) => boolean, i: number, w: number, steady = false): number | null {
  const side = (from: number, to: number) => {
    const xs: number[] = [];
    for (let k = Math.max(0, from); k <= Math.min(s.length - 1, to); k++) if (ok(k) && s[k] !== null) xs.push(s[k]!);
    return xs.length >= 3 ? medianOf(xs) : null;
  };
  const a = side(i - w, i - 2), b = side(i + 2, i + w);
  if (steady) return a !== null && b !== null && Math.abs(a - b) <= Math.min(a, b) * (ROTOR.dipShare / 2) ? Math.min(a, b) : null;
  return a === null ? b : b === null ? a : Math.min(a, b);
}

/** Governor stages: speeds held for a good share of the rotor time, found greedily from the densest band. */
function stagesOf(values: number[]): { rpm: number; secs: number }[] {
  let rest = [...values].sort((a, b) => a - b);
  const total = values.length;
  const out: { rpm: number; secs: number }[] = [];
  for (let round = 0; round < 3 && rest.length; round++) {
    let best = -1, bestN = 0;
    for (let i = 0, j = 0; i < rest.length; i++) {
      while (rest[j] < rest[i] * (1 - 2 * ROTOR.stageBand)) j++;
      if (i - j + 1 > bestN) { bestN = i - j + 1; best = i; }
    }
    if (bestN < ROTOR.stageMinS || bestN < total * ROTOR.stageMinShare) break;
    const band = rest.filter((x) => x <= rest[best] && x >= rest[best] * (1 - 2 * ROTOR.stageBand));
    const centre = medianOf(band)!;
    out.push({ rpm: centre, secs: band.length });
    rest = rest.filter((x) => Math.abs(x - centre) > centre * 2 * ROTOR.stageBand);
  }
  return out.sort((a, b) => a.rpm - b.rpm);
}

/**
 * Headspeed, governor stages and sags under load, current peaks and the servo power, for helicopters.
 * Values and plain notes, no ratings: what a good governor holds depends on the model.
 */
export function rotor(session: Session, p: FlightProfile | null, g = new Grid(session)): Result<RotorAnalysis> {
  if (!isHeli(session)) return { available: false, missing: [] };
  return withNeeds(session, [ROTOR_CHANNELS], () => {
    const motor = p?.motor ?? new Array<boolean>(g.n).fill(false);
    const turning = rotorTurning(g, motor);
    const id = turning.channel;
    if (!id) return null;
    const rpm = g.get(id), low = g.get(id, "min");
    const flight = p && p.kind === "flight" && p.airStart !== null;
    const inAir = (i: number) => !flight || (i >= p.airStart! && i <= p.airEnd!);
    const on = (i: number) => turning.spooled[i] && inAir(i);
    const idx = [...Array(g.n).keys()].filter(on);
    const values = idx.map((i) => rpm[i]).filter((x): x is number => x !== null);

    const hits: RotorDip[] = [];
    for (const i of idx) {
      // Inside a spooled stretch only: the first and last seconds are the spool-up and the spool-down.
      const x = low[i], mean = rpm[i];
      if (x === null || mean === null || !on(i - 2) || !on(i + 2)) continue;
      const level = levelAround(rpm, on, i, ROTOR.dipWindowS, true);
      if (level === null) continue;
      const drop = 1 - x / level;
      // The second's average drops too: one stray reading is not a sag.
      if (drop >= ROTOR.dipShare && drop <= ROTOR.dipMaxShare && mean < level * (1 - ROTOR.dipShare / 2)) hits.push({ at: i, rpm: x, level, dropPct: drop * 100 });
    }
    const dips = events(hits, (d) => d.dropPct, ROTOR.dipMergeS);
    const deepest = dips.reduce<RotorDip | null>((m, d) => (!m || d.dropPct > m.dropPct ? d : m), null);

    let spoolUps = 0;
    turning.spooled.forEach((s, i) => { if (s && !turning.spooled[i - 1]) spoolUps++; });

    const amps = g.has("motor_current") ? g.get("motor_current", "max") : null;
    const peakAmps = amps ? maxOf(amps) : null;
    let peakWatts: number | null = null;
    if (amps && g.has("pack_voltage")) {
      const a = g.get("motor_current"), v = g.get("pack_voltage");
      peakWatts = maxOf(a.map((x, i) => (x === null || v[i] === null ? null : x * v[i]!)));
    }

    return {
      channel: id, shaft: id === "rpm_shaft",
      rotorSecs: turning.secs, spoolUps,
      headspeed: medianOf(values),
      stages: stagesOf(values),
      dips, deepest,
      peakAmps, peakAmpsAt: amps && peakAmps !== null ? amps.indexOf(peakAmps) : null, peakWatts,
      servo: servoPower(g, on, idx),
    };
  });
}

function servoPower(g: Grid, on: (i: number) => boolean, idx: number[]): ServoPower | null {
  const channel = g.has("bec_voltage") ? "bec_voltage" : g.has("rx_voltage") ? "rx_voltage" : null;
  if (!channel || !idx.length) return null;
  const v = g.get(channel, "min");
  const read = idx.filter((i) => v[i] !== null);
  if (!read.length) return null;
  const minAt = read.reduce((m, i) => (v[i]! < v[m]! ? i : m), read[0]);
  const hits: ServoDip[] = [];
  for (const i of read) {
    if (!on(i - 2) || !on(i + 2)) continue;
    const level = levelAround(v, on, i, ROTOR.dipWindowS);
    if (level !== null && level - v[i]! >= ROTOR.servoDipV) hits.push({ at: i, v: v[i]!, dropV: level - v[i]! });
  }
  const becA = g.has("bec_current") ? maxOf(g.get("bec_current", "max")) : null;
  return {
    channel, minV: v[minAt]!, minAt, usualV: percentile(read.map((i) => v[i]!), 0.5)!,
    dips: events(hits, (d) => d.dropV, ROTOR.dipMergeS), maxBecAmps: becA,
  };
}
