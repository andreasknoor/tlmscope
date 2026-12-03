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

/** Fewest readings before a percentage is accepted. */
const MIN_PERCENT_READINGS = 50;

/**
 * Receivers of other makes fill only the first field of the flight log, with 0 to 100 (the rest is "no data"):
 * a percentage, not a count. Moves it to the signal quality, unless the session has one. Call before `cleanLinkCounters`.
 */
export function percentInsteadOfFades(channels: Map<ChannelId, Channel>): boolean {
  const a = channels.get("fades.a");
  if (!a) return false;
  const empty = (id: ChannelId) => !channels.has(id) || channels.get(id)!.v.every((x) => Number.isNaN(x));
  if (!LINK_COUNTERS.slice(1).every(empty)) return false;
  const known = a.v.filter((x) => !Number.isNaN(x));
  let max = 0;
  for (const x of known) max = Math.max(max, x);
  if (known.length < MIN_PERCENT_READINGS || max !== 100 || strangeStepsBack(known) < MIN_STEPS_BACK) return false;
  for (const id of LINK_COUNTERS) channels.delete(id);
  if (empty("signal_quality")) {
    channels.set("signal_quality", { ...a, id: "signal_quality", unit: "%", kind: "numeric", source: { ...a.source, note: "Percentage sent in the place of the fades of receiver A." } });
  }
  return true;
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

/**
 * Takes foreign values out of the link counters (raw device values): single readings where most are fine,
 * otherwise the channel. Returns the number of channels removed.
 */
export function cleanLinkCounters(channels: Map<ChannelId, Channel>): number {
  const foreign: ChannelId[] = [];
  for (const id of LINK_COUNTERS) {
    const ch = channels.get(id);
    if (!ch || strangeStepsBack(ch.v) < MIN_STEPS_BACK) continue;
    const keep = risingPart(ch.v);
    let known = 0;
    let kept = 0;
    for (let i = 0; i < ch.v.length; i++) {
      if (!Number.isNaN(ch.v[i])) known++;
      if (keep[i]) kept++;
    }
    if (kept < known * MIN_KEPT) {
      foreign.push(id);
      continue;
    }
    for (let i = 0; i < ch.v.length; i++) {
      if (keep[i] || Number.isNaN(ch.v[i])) continue;
      ch.v[i] = NaN;
      ch.q[i] |= Q.NO_DATA;
    }
  }
  const remove = foreign.length >= MAX_FOREIGN ? LINK_COUNTERS.filter((id) => channels.has(id)) : foreign;
  for (const id of remove) channels.delete(id);
  return remove.length;
}
