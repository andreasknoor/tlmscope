import type { ChannelSet } from "../../model/builder.ts";
import { Q, type Channel, type ChannelId } from "../../model/types.ts";

/**
 * Values that several sensors can measure. The motor controller comes first; a separate sensor fills in only
 * when the controller has no value at all. Sources are never mixed within a session.
 */
const ORDER = ["0x12", "0x11", "0x34", "0x03", "0x7e", "0xfe", "0x0a", "0x15", "0x19", "0x1f", "0x22"];

/** More readings than this share out of range: the sensor's data is damaged, the whole channel is left out. */
const MAX_OUT_OF_RANGE = 0.01;
/** Fewer readings are no current sensor worth using. */
const MIN_READINGS = 20;
/** A zero offset of a current sensor is at most this (A); a higher lowest value is real current. */
const MAX_ZERO_OFFSET_A = 1.6;
/** A connected pack never falls below this share of its median voltage, except while being (un)plugged. */
const MIN_OF_MEDIAN = 0.6;
/** Without any current sensor, a measured voltage counts as the flight battery from here up (V) … */
const MIN_PACK_V = 9;
/** … and if it moves by at least this share, as a battery under load does. */
const MIN_SAG = 0.04;

/** Height steps faster than this (m/s) in both directions are damaged readings; a model cannot do it. */
const MAX_HEIGHT_RATE = 100;
/** Airspeed steps faster than this (m/s per s, about 12 g) in both directions are damaged readings. */
const MAX_AIRSPEED_RATE = 120;
/** A height sensor that moves less than this (m) all session tells nothing. */
const MIN_HEIGHT_RANGE = 1;

/** Taken over as they are, unless always 0 (nothing connected) or the session has them already. */
const PLAIN: ChannelId[] = [
  "rpm_sensor", "temperature.external", "powerbox.voltage.1", "powerbox.voltage.2", "powerbox.consumed.1", "powerbox.consumed.2",
  "turbine.throttle", "turbine.voltage", "turbine.pump_voltage", "turbine.rpm", "turbine.egt", "turbine.fuel_flow", "fuel.left",
  "fuel.used.a", "fuel.used.b", "fuel.flow.a", "fuel.flow.b", "as3x_gain.roll", "as3x_gain.pitch", "as3x_gain.yaw",
];

const known = (ch: Channel | undefined) => (ch ? Array.from(ch.v).filter((x) => !Number.isNaN(x)) : []);
const hasValue = (ch: Channel | undefined) => known(ch).some((x) => x !== 0);

function blank(ch: Channel, bad: (x: number) => boolean): number {
  let n = 0;
  for (let i = 0; i < ch.v.length; i++) {
    if (Number.isNaN(ch.v[i]) || !bad(ch.v[i])) continue;
    ch.v[i] = NaN;
    ch.q[i] |= Q.NO_DATA;
    n++;
  }
  return n;
}

/** Takes out single readings that jump away from both neighbours. */
export function dropSpikes(ch: Channel, maxRate: number): void {
  const idx = [...ch.v.keys()].filter((i) => !Number.isNaN(ch.v[i]));
  const away = (a: number, b: number) => Math.abs(ch.v[a] - ch.v[b]) / Math.max(0.2, Math.abs(ch.t[a] - ch.t[b])) > maxRate;
  const spikes = idx.filter((i, k) => {
    if (k === 0 || k === idx.length - 1) return false;
    const up = ch.v[i] > ch.v[idx[k - 1]], down = ch.v[i] > ch.v[idx[k + 1]];
    return up === down && away(i, idx[k - 1]) && away(i, idx[k + 1]);
  });
  for (const i of spikes) {
    ch.v[i] = NaN;
    ch.q[i] |= Q.NO_DATA;
  }
}

/** Current of a separate sensor, or null if it is not connected or damaged. */
export function cleanCurrent(ch: Channel, maxA: number): Channel | null {
  const n = known(ch).length;
  if (n < MIN_READINGS) return null;
  if (blank(ch, (x) => x < -MAX_ZERO_OFFSET_A || x > maxA) > n * MAX_OUT_OF_RANGE) return null;
  const v = known(ch);
  let min = Infinity, max = -Infinity;
  for (const x of v) { min = Math.min(min, x); max = Math.max(max, x); }
  if (!(max > MAX_ZERO_OFFSET_A)) return null;
  const offset = min > 0 && min <= MAX_ZERO_OFFSET_A ? min : 0;
  for (let i = 0; i < ch.v.length; i++) if (!Number.isNaN(ch.v[i])) ch.v[i] = Math.max(0, Math.round((ch.v[i] - offset) * 100) / 100);
  if (offset) ch.source.note = `Zero offset of ${offset.toFixed(2)} A subtracted.`;
  return ch;
}

/** Voltage of a separate sensor without readings from plugging in, or null if nothing is connected. */
export function cleanVoltage(ch: Channel): Channel | null {
  const sorted = known(ch).sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  if (!(median >= 1)) return null;
  blank(ch, (x) => x < median * MIN_OF_MEDIAN);
  return ch;
}

/** True if a measured voltage behaves like a flight battery. */
function looksLikePack(ch: Channel, withCurrent: boolean): boolean {
  const s = known(ch).sort((a, b) => a - b);
  const median = s[s.length >> 1];
  if (withCurrent) return median >= MIN_PACK_V / 2;
  const at = (f: number) => s[Math.floor(f * (s.length - 1))];
  return median >= MIN_PACK_V && at(0.98) - at(0.02) >= median * MIN_SAG;
}

/** Adds the values of separate sensors (one channel set per stream) to the session's channels. */
export function applyFallbacks(channels: Map<ChannelId, Channel>, sets: Map<string, ChannelSet>): void {
  const built = ORDER.flatMap((key) => {
    const set = sets.get(key);
    return set ? [{ key, ch: set.build() }] : [];
  });
  for (const { ch } of built) {
    const height = ch.get("altitude");
    if (height && !hasValue(channels.get("altitude"))) {
      dropSpikes(height, MAX_HEIGHT_RATE);
      const v = known(height);
      let min = Infinity, max = -Infinity;
      for (const x of v) { min = Math.min(min, x); max = Math.max(max, x); }
      if (max - min >= MIN_HEIGHT_RANGE) channels.set("altitude", height);
    }
    const speed = ch.get("airspeed");
    if (speed && !channels.has("airspeed")) {
      dropSpikes(speed, MAX_AIRSPEED_RATE);
      if (hasValue(speed)) channels.set("airspeed", speed);
    }
  }
  for (const { key, ch } of built) {
    const raw = ch.get("motor_current");
    if (!raw || hasValue(channels.get("motor_current"))) continue;
    const clean = cleanCurrent(raw, key === "0x03" ? 150 : 400);
    if (clean) channels.set("motor_current", clean);
  }
  for (const { ch } of built) {
    const raw = ch.get("external_voltage");
    const volts = raw && !channels.has("external_voltage") ? cleanVoltage(raw) : null;
    if (!volts) continue;
    if (!hasValue(channels.get("pack_voltage")) && looksLikePack(volts, channels.has("motor_current"))) {
      channels.set("pack_voltage", { ...volts, id: "pack_voltage" });
    } else channels.set("external_voltage", volts);
    break;
  }
  for (const { ch } of built) {
    for (const id of PLAIN) {
      const c = ch.get(id);
      if (!c || channels.has(id) || !hasValue(c)) continue;
      // A speed that never changes is the sensor's time-out value: nothing turns.
      if (id === "rpm_sensor") {
        const v = known(c);
        if (v.every((x) => Math.abs(x - v[0]) < v[0] * 0.01)) continue;
      }
      channels.set(id, c);
    }
  }
}
