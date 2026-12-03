import { describe, expect, it } from "vitest";
import type { Channel, ChannelId } from "../../model/types.ts";
import { toSessionCounter } from "../../model/normalise.ts";
import { cleanLinkCounters } from "./counters.ts";

/** Count since the session start after cleaning, readings 0.1 s apart. */
function total(values: number[], id: ChannelId = "frame_losses"): number {
  const ch = { t: Float64Array.from(values, (_, i) => i / 10), v: Float64Array.from(values), q: new Uint8Array(values.length) } as unknown as Channel;
  cleanLinkCounters(new Map([[id, ch]]));
  return Math.max(...[...toSessionCounter(ch.v)].filter((x) => !Number.isNaN(x)));
}
const flat = (x: number, n = 30) => new Array<number>(n).fill(x);

describe("single bad readings in link counters", () => {
  it("takes one out, up or down", () => {
    expect(total([...flat(50), 170, ...flat(50)])).toBe(0);
    expect(total([...flat(90), 70, ...flat(91)])).toBe(1);
    expect(total([...flat(90), 0, ...flat(90)])).toBe(0);
  });
  it("takes out up to three in a row, and any number of dips", () => {
    expect(total([...flat(50), 170, 140, 170, ...flat(51)])).toBe(1);
    expect(total([0, 1, 2, 3, 4].flatMap((k) => [...flat(90 + k), 3]).concat(flat(95)))).toBe(5);
  });
  it("takes impossible counts out of a counter at 0", () => {
    expect(total([...flat(0), 255, ...flat(0)], "holds")).toBe(0);
  });
  it("keeps real growth, also a jump that stays", () => {
    expect(total([...flat(10), 25, ...flat(40)])).toBe(30);
    expect(total([...flat(10), ...flat(200)])).toBe(190);
  });
  it("keeps restarts of the receiver and a possible hold right before one", () => {
    expect(total([...flat(50), ...flat(0), ...flat(4)])).toBe(4);
    expect(total([...flat(0), 1, ...flat(0)], "holds")).toBe(1);
  });
});

describe("flight log packets with other data in them", () => {
  const NONE = NaN;
  const run = (fields: Record<string, number[]>) => {
    const channels = new Map<ChannelId, Channel>();
    for (const [id, values] of Object.entries(fields)) {
      channels.set(id as ChannelId, { t: Float64Array.from(values, (_, i) => i / 10), v: Float64Array.from(values), q: new Uint8Array(values.length) } as unknown as Channel);
    }
    cleanLinkCounters(channels);
    return channels;
  };
  const last = (ch: Channel | undefined) => Math.max(...[...toSessionCounter(ch!.v)].filter((x) => !Number.isNaN(x)));

  it("drops all counters of the packet when one of them is bad", () => {
    const c = run({ "fades.a": [...flat(5), 9000, ...flat(5)], holds: [...flat(0), 1, ...flat(0)] });
    expect(last(c.get("fades.a"))).toBe(0);
    expect(last(c.get("holds"))).toBe(0);
    expect(c.get("holds")!.v.filter((x) => Number.isNaN(x)).length).toBe(1);
  });
  it("drops a receiver that only shows up in stray packets, and what else these hold", () => {
    const gap = flat(NONE, 100);
    const c = run({ "fades.b": [...gap, 12000, ...gap, 25000, ...gap], holds: [...flat(0, 100), 1, ...flat(0, 201)] });
    expect(c.has("fades.b")).toBe(false);
    expect(last(c.get("holds"))).toBe(0);
  });
  it("keeps a receiver that is there now and then, and growth right after a bad packet", () => {
    const c = run({ "fades.b": [...flat(NONE), ...flat(3), ...flat(NONE), ...flat(7), ...flat(NONE)], "fades.a": [...flat(5), 9000, ...flat(8, 119)], holds: [...flat(0), 1, ...flat(1, 119)] });
    expect(last(c.get("fades.b"))).toBe(4);
    expect(last(c.get("fades.a"))).toBe(3);
    expect(last(c.get("holds"))).toBe(1);
  });
});
