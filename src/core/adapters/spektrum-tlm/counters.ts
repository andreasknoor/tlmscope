import { u16be } from "./bytes.ts";
import { Q, type Channel, type ChannelId } from "../../model/types.ts";

/**
 * Some receivers fill the flight log packet with whatever another sensor sent last (cell voltages, a current,
 * positions); only the receiver voltage is real then. Such values look like counts but go up and down,
 * which a counter never does, except when the receiver restarts.
 */
export const LINK_COUNTERS: ChannelId[] = ["fades.a", "fades.b", "fades.l", "fades.r", "frame_losses", "holds"];

/** From here up a counter value cannot be real: 0x7FF0 lost frames in one go would be more than ten minutes without signal. */
export const MAX_COUNT = 0x7ff0;
/** Steps back that are allowed before the counter is checked. */
const MIN_STEPS_BACK = 3;
/** After a restart the counter goes on without a step back for at least this many readings. */
const RESTART_RUN = 20;
const RECENT = 5;
/** A counter with a few foreign readings in between keeps at least this share. */
const MIN_KEPT = 0.9;
/** If this many of the six fields are not counters, the whole packet is foreign. */
const MAX_FOREIGN = 3;

/** Share of the flight log packets that must be of the percentage kind. */
export const MIN_PERCENT_SHARE = 0.9;
const NOT_FILLED = 0x8000;

/**
 * Lemon receivers fill only the first field of the flight log, with 0 to 100 (0x8000 in all others):
 * a percentage, not a count.
 */
export const isPercentFlightLog = (p: Uint8Array): boolean =>
  [4, 6, 8, 10, 12].every((o) => u16be(p, o) === NOT_FILLED) && (u16be(p, 2) <= 100 || u16be(p, 2) >= MAX_COUNT);

/** Moves the percentage to the signal quality, unless the session has one. Call before `cleanLinkCounters`. */
export function percentInsteadOfFades(channels: Map<ChannelId, Channel>): void {
  const a = channels.get("fades.a");
  for (const id of LINK_COUNTERS) channels.delete(id);
  const quality = channels.get("signal_quality");
  if (!a || (quality && !quality.v.every((x) => Number.isNaN(x)))) return;
  for (let i = 0; i < a.v.length; i++) {
    if (!(a.v[i] > 100)) continue;
    a.v[i] = NaN;
    a.q[i] |= Q.NO_DATA;
  }
  channels.set("signal_quality", { ...a, id: "signal_quality", unit: "%", kind: "numeric", source: { ...a.source, note: "Percentage sent in the place of the fades of receiver A." } });
}

/** Steps back that are no restart of the receiver. */
export function strangeStepsBack(v: ArrayLike<number>): number {
  const vals: number[] = [];
  for (let i = 0; i < v.length; i++) if (!Number.isNaN(v[i])) vals.push(v[i]);
  let count = 0;
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] >= vals[i - 1]) continue;
    let run = 1;
    while (run < RESTART_RUN && i + run < vals.length && vals[i + run] >= vals[i + run - 1]) run++;
    // Below all recent readings, not just below one odd reading before.
    const recent = Math.min(...vals.slice(Math.max(0, i - RECENT), i));
    const restart = vals[i] < recent / 2 && (run >= RESTART_RUN || i + run >= vals.length);
    if (!restart) count++;
  }
  return count;
}

/** True per reading that belongs to the longest series that never goes down. */
export function risingPart(v: ArrayLike<number>): boolean[] {
  const tails: number[] = [];
  const before = new Int32Array(v.length).fill(-1);
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (v[tails[mid]] <= v[i]) lo = mid + 1;
      else hi = mid;
    }
    before[i] = lo ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const keep = new Array<boolean>(v.length).fill(false);
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = before[i]) keep[i] = true;
  return keep;
}

/** A bad reading is over after this many readings, and after this many seconds. */
const MAX_BLIP = 3;
const MAX_BLIP_S = 5;

/** The most a counter can really grow in `dt` seconds (frames come at most every 5.5 ms, a hold takes 45 of them). */
const mostIn = (id: ChannelId, dt: number): number => (id === "holds" ? 1 + 4 * dt : 2 + 182 * dt);

/**
 * Readings that leave the count, up or down, and come back to it at once (29, 140, 29). After a restart of the
 * receiver the count stays low instead. A count of 0 that returns to 0 could be a restart; it is a bad reading
 * only if the count grew faster than it can.
 */
export function blips(id: ChannelId, t: ArrayLike<number>, v: ArrayLike<number>): number[] {
  const found: number[] = [];
  const known: number[] = [];
  for (let i = 0; i < v.length; i++) if (!Number.isNaN(v[i])) known.push(i);
  for (let k = 1; k < known.length - 1; k++) {
    const from = known[k - 1];
    const before = v[from];
    const first = v[known[k]];
    if (first === before) continue;
    const up = first > before;
    if (up && before === 0 && first <= mostIn(id, t[known[k]] - t[from])) continue;
    for (let m = 1; m <= MAX_BLIP && k + m < known.length; m++) {
      const at = known[k + m];
      const dt = t[at] - t[from];
      if (dt < 0 || dt > MAX_BLIP_S) break;
      const after = v[at];
      if (after < before || after - before > mostIn(id, dt)) continue;
      const bad = known.slice(k, k + m);
      if (!bad.every((i) => (up ? v[i] > after : v[i] < before))) continue;
      found.push(...bad);
      k += m - 1;
      break;
    }
  }
  return found;
}

/** A field with readings in no more than this share of the packets is a receiver that is not there. */
const MAX_STRAY = 0.05;

/** Short runs of readings in a field that is otherwise empty. */
export function strays(v: ArrayLike<number>): number[] {
  const found: number[] = [];
  let known = 0;
  for (let i = 0; i < v.length; ) {
    if (Number.isNaN(v[i])) {
      i++;
      continue;
    }
    let end = i;
    while (end < v.length && !Number.isNaN(v[end])) end++;
    known += end - i;
    if (i > 0 && end < v.length && end - i <= MAX_BLIP) for (let k = i; k < end; k++) found.push(k);
    i = end;
  }
  return known <= v.length * MAX_STRAY ? found : [];
}

/**
 * Takes foreign values and bad readings out of the link counters (raw device values): single packets where
 * most are fine, otherwise the channel. A bad reading in one counter means that the packet holds other data,
 * so all its counters go; the receiver voltage in it is right and stays. Returns the number of channels removed.
 */
export function cleanLinkCounters(channels: Map<ChannelId, Channel>): number {
  const foreign: ChannelId[] = [];
  const bad = new Set<number>();
  for (const id of LINK_COUNTERS) {
    const ch = channels.get(id);
    if (!ch || strangeStepsBack(ch.v) < MIN_STEPS_BACK) continue;
    const keep = risingPart(ch.v);
    const out: number[] = [];
    let known = 0;
    for (let i = 0; i < ch.v.length; i++) {
      if (Number.isNaN(ch.v[i])) continue;
      known++;
      if (!keep[i]) out.push(i);
    }
    if (known - out.length < known * MIN_KEPT) foreign.push(id);
    else for (const i of out) bad.add(i);
  }
  const remove = foreign.length >= MAX_FOREIGN ? LINK_COUNTERS.filter((id) => channels.has(id)) : foreign;
  for (const id of remove) channels.delete(id);
  const drop = (): void => {
    for (const id of LINK_COUNTERS) {
      const ch = channels.get(id);
      if (!ch) continue;
      for (const i of bad) {
        ch.v[i] = NaN;
        ch.q[i] |= Q.NO_DATA;
      }
    }
  };
  // All counters come from the same packets, so an index means the same packet in each of them.
  drop();
  for (const id of LINK_COUNTERS) {
    const ch = channels.get(id);
    if (!ch) continue;
    for (const i of blips(id, ch.t, ch.v)) bad.add(i);
    for (const i of strays(ch.v)) bad.add(i);
  }
  drop();
  // Nothing left: the receiver was never there.
  for (const id of LINK_COUNTERS) if (channels.get(id)?.v.every((x) => Number.isNaN(x))) channels.delete(id);
  return remove.length;
}
