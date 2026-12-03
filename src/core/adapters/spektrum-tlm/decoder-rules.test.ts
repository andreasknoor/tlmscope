import { describe, expect, it } from "vitest";
import { parseLog } from "../registry.ts";
import { risingPart, strangeStepsBack } from "./counters.ts";
import { encodeTlm, modelHeader, Packet, sensorHeader } from "./encode.ts";
import { SENSORS } from "./sensors.ts";

const N = 200;
type Fields = number[];
const session = (f: (k: number) => Fields) => {
  const log = parseLog(encodeTlm([{
    headers: [modelHeader("Link"), sensorHeader(0x17)],
    records: Array.from({ length: N }, (_, k) => {
      const p = new Packet(0x7f);
      f(k).forEach((v, n) => p.u16be(2 + 2 * n, v));
      return { tick: k * 50, packet: p.u16be(14, 520).b };
    }),
  }]), "link.TLM");
  return { ch: log.sessions[0].channels, codes: log.warnings.map((w) => w.code) };
};
const last = (a: ArrayLike<number>) => a[a.length - 1];

describe("link counters", () => {
  it("stay as they are when they only go up", () => {
    const { ch, codes } = session((k) => [k, k >> 1, 0xffff, 0xffff, k >> 3, 0]);
    expect(last(ch.get("fades.a")!.v)).toBe(N - 1);
    expect(codes).not.toContain("foreign-link-counters");
  });
  it("are left out when the packet holds another sensor's values, the receiver voltage stays", () => {
    const { ch, codes } = session((k) => [370 + (k % 5), 371 + (k % 7), 369 + (k % 3), 372, 0, 0]);
    for (const id of ["fades.a", "fades.b", "fades.l", "fades.r", "frame_losses", "holds"]) expect(ch.has(id), id).toBe(false);
    expect(ch.get("rx_voltage")!.v[0]).toBe(5.2);
    expect(codes).toContain("foreign-link-counters");
  });
  it("lose only single foreign readings", () => {
    const { ch } = session((k) => [k % 40 === 20 ? 5000 : k, 0, 0, 0, 0, 0]);
    const a = ch.get("fades.a")!;
    expect(last(a.v)).toBe(N - 1);
    expect(Number.isNaN(a.v[20])).toBe(true);
  });
  it("survive receiver restarts in flight, however many", () => {
    const { ch, codes } = session((k) => [k % 40, 0, 0, 0, 0, 0]);
    expect(ch.has("fades.a")).toBe(true);
    expect(codes).not.toContain("foreign-link-counters");
  });
  it("of other makes of receivers are a percentage", () => {
    const { ch, codes } = session((k) => [100 - (k * 7) % 40, 0x8000, 0x8000, 0x8000, 0x8000, 0x8000]);
    expect(ch.has("fades.a")).toBe(false);
    expect(ch.get("signal_quality")).toMatchObject({ unit: "%", kind: "numeric" });
    expect(ch.get("signal_quality")!.v[0]).toBe(100);
    expect(codes).not.toContain("foreign-link-counters");
  });
  it.each([0xffff, 0xfffe, 0x8000, 0x7fff])("read %i as no data", (v) => {
    expect(SENSORS["0x7f"].decode(new Packet(0x7f).u16be(2, v).b)[0].value).toBeNull();
  });
  it("helpers", () => {
    expect(strangeStepsBack([1, 2, 5, 3, 4, 2, NaN, 3])).toBe(2);
    expect(risingPart([1, 9, 2, NaN, 3])).toEqual([true, false, true, false, true]);
  });
});

describe("RPM packet (0x7E)", () => {
  const value = (a: number, b: number, name: string, uptime = 0) =>
    SENSORS["0x7e"].decode(new Packet(0x7e).i8(8, a).i8(9, b).u16be(14, uptime).b).find((f) => f.name === name)!.value;
  it("reads dBm and percent per byte", () => {
    expect(value(-60, 95, "Signal")).toBe(-60);
    expect(value(-60, 95, "Signal quality")).toBe(95);
    expect(value(-60, -70, "Signal, second antenna")).toBe(-70);
    expect(value(-60, -70, "Signal quality")).toBeNull();
    expect(value(80, 0, "Signal quality")).toBe(80);
    expect(value(-1, 0, "Signal")).toBeNull();
    expect(value(-128, 0, "Signal")).toBeNull();
  });
  it("separates uptime and fast boot", () => {
    expect(value(0, 0, "Receiver uptime", 0x8000 + 90)).toBe(90);
    expect(value(0, 0, "Restarted in flight (fast boot)", 0x8000 + 90)).toBe(1);
    expect(value(0, 0, "Receiver uptime")).toBeNull();
  });
});

it("ESC: impossible temperatures and zero voltages are no data", () => {
  const f = SENSORS["0x20"].decode(new Packet(0x20).u16be(4, 0).u16be(6, 0xff7f).u16be(10, 0xfe70).b);
  for (const n of ["Input voltage", "Controller temperature", "BEC temperature", "BEC voltage"]) expect(f.find((x) => x.name === n)!.value, n).toBeNull();
});

it("altitude zero is a signed height in 0.1 m", () => {
  expect(SENSORS["0x7b"].decode(new Packet(0x7b).u32le(4, 0xffffffe7).b)[0].value).toBe(-2.5);
});
