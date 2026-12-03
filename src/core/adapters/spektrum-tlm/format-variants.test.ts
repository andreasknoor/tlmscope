import { describe, expect, it } from "vitest";
import { demoFlightTlm } from "../../demo/demo-flight.ts";
import { parseLog } from "../registry.ts";
import { HEADER_SIZE, readBlocks, RECORD_SIZE } from "./blocks.ts";
import { encodeTlm, header, modelHeader, Packet, sensorHeader, type EncodedRecord } from "./encode.ts";
import { readHeaders } from "./index.ts";

const demo = demoFlightTlm();
const isFF = (d: Uint8Array, i: number) => d[i] === 0xff && d[i + 1] === 0xff && d[i + 2] === 0xff && d[i + 3] === 0xff;
const firstRecord = (() => { let i = 0; while (isFF(demo, i)) i += HEADER_SIZE; return i; })();
const concat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => Array.from(p)));
const records = (d: Uint8Array) => readBlocks(d).sessions.reduce((n, s) => n + s.ticks.length, 0);
const total = records(demo);
const tickAt = (i: number) => demo.slice(i, i + 4);
const at = (k: number) => firstRecord + k * RECORD_SIZE;
const altZero = (k: number, bytes: number) => concat(tickAt(at(k)), Uint8Array.from([0x7b, 0, 0, 0, 0x62, 0, 0, 0]), new Uint8Array(bytes - 12));

describe("altitude-zero records (0x7B)", () => {
  it.each([12, 20])("keep the rest of the file in step with %i bytes", (bytes) => {
    const d = concat(demo.subarray(0, at(500)), altZero(500, bytes), demo.subarray(at(500), at(900)), altZero(900, bytes), demo.subarray(at(900)));
    expect(records(d)).toBe(total + 2);
    const a = parseLog(demo, "a.TLM").sessions[0];
    const b = parseLog(d, "b.TLM").sessions[0];
    expect(Array.from(b.channels.get("altitude")!.v)).toEqual(Array.from(a.channels.get("altitude")!.v));
  });

  it("may be the last record, and two may follow each other", () => {
    const last = Math.floor((demo.length - firstRecord) / RECORD_SIZE) - 1;
    expect(records(concat(demo, altZero(last, 12)))).toBeGreaterThanOrEqual(total);
    expect(records(concat(demo.subarray(0, at(500)), altZero(500, 12), altZero(500, 12), demo.subarray(at(500))))).toBe(total + 2);
  });
});

describe("header blocks padded to 40 bytes", () => {
  it("are read like normal ones, whatever the padding holds", () => {
    for (const pad of [[0, 0, 0, 0x10], [0, 0, 0, 0], [0xe8, 3, 0, 0]]) {
      const heads: Uint8Array[] = [];
      for (let i = 0; i < firstRecord; i += HEADER_SIZE) heads.push(demo.subarray(i, i + HEADER_SIZE), Uint8Array.from(pad));
      const d = concat(...heads, demo.subarray(firstRecord));
      expect(records(d)).toBe(total);
      expect(readBlocks(d).sessions).toHaveLength(1);
    }
  });
});

describe("lost bytes", () => {
  it.each([1, 4, 8, 13, 19])("in the middle (%i) cost a few records, not the rest of the file", (n) => {
    const r = readBlocks(concat(demo.subarray(0, at(600) + 3), demo.subarray(at(600) + 3 + n)));
    expect(r.skippedBytes).toBeGreaterThan(0);
    expect(r.skippedBytes).toBeLessThan(400);
    expect(r.sessions).toHaveLength(1);
    expect(r.sessions[0].ticks.length).toBeGreaterThan(total - 25);
  });
});

describe("a log that keeps restarting", () => {
  const clock = (unix: number): EncodedRecord => ({ tick: 1, packet: new Packet(0x7c).u32le(8, unix).b });
  const qos = (tick: number): EncodedRecord => ({ tick, packet: new Packet(0x7f).u16be(14, 600).b });
  const heads = [modelHeader("Restart"), sensorHeader(0x17)];
  it("is put back together along the clock", () => {
    const parts = Array.from({ length: 200 }, (_, k) => ({ headers: heads, records: [clock(1_600_000_000 + Math.floor(k / 20)), qos(1), qos(3)] }));
    const s = readBlocks(encodeTlm(parts));
    expect(s.joinedFragments).toBe(200);
    expect(s.sessions).toHaveLength(1);
    expect(s.sessions[0].ticks).toHaveLength(600);
    expect(s.sessions[0].ticks.at(-1)).toBeGreaterThan(980);
    expect(s.sessions[0].ticks.at(-1)).toBeLessThan(1010);
  });
  it("does not join power-ups minutes apart or of different models", () => {
    const apart = Array.from({ length: 5 }, (_, k) => ({ headers: heads, records: [clock(1_600_000_000 + k * 60), qos(1)] }));
    expect(readBlocks(encodeTlm(apart)).sessions).toHaveLength(5);
    const models = Array.from({ length: 5 }, (_, k) => ({ headers: [modelHeader("Model " + k)], records: [clock(1_600_000_000), qos(1)] }));
    expect(readBlocks(encodeTlm(models)).sessions).toHaveLength(5);
  });
});

it("a file of zeros has no telemetry", () => {
  expect(() => parseLog(new Uint8Array(20_000), "zeros.TLM")).toThrow(/no telemetry/);
});

describe("model block", () => {
  const block = (type: number, flags: number, lead: number[], name: string, rest = [0x10, 0x27]) =>
    header([3, type, 3, flags, ...rest, ...lead, ...Array.from(name, (c) => c.charCodeAt(0))]).subarray(4);
  it.each([0, 1, 2, 3, 4])("is recognised for model type %i", (type) => {
    expect(readHeaders([block(type, 0x20, [], "Test 12")])).toMatchObject({ modelName: "Test 12", modelSlot: 4, modelType: type });
  });
  it.each([[[]], [[0, 0x10]], [[5, 0]], [[2, 0x20]], [[0x40, 0xc2]], [[0x20, 0]]])("reads the name after %j", (lead) => {
    expect(readHeaders([block(1, 0, lead, "Abc 1")]).modelName).toBe("Abc 1");
  });
  it("accepts other values in bytes 4 and 5, but no sensor block", () => {
    expect(readHeaders([block(1, 0, [0x20, 0], "Abc 1", [0x56, 0x0e])]).modelName).toBe("Abc 1");
    expect(readHeaders([sensorHeader(0x01, 0x7e).subarray(4)]).modelName).toBeNull();
  });
});

describe("sensors at another bus address", () => {
  const session = (n: number, type = 0x40, extra: EncodedRecord[] = []) => parseLog(encodeTlm([{
    headers: [modelHeader("Moved"), sensorHeader(0x17)],
    records: [...Array.from({ length: n }, (_, k) => ({ tick: 100 + k * 10, packet: new Packet(0x09, type).i16be(2, 10 * k).b })), ...extra],
  }]), "moved.TLM").sessions[0];
  it("decode by the type in byte 1", () => {
    expect(session(60).channels.get("altitude")!.v[10]).toBe(10);
  });
  it("need enough packets", () => {
    expect(session(10).channels.has("altitude")).toBe(false);
  });
  it("stay separate when the same type is present at its own address", () => {
    const own = Array.from({ length: 40 }, (_, k) => ({ tick: 800 + k * 10, packet: new Packet(0x40).i16be(2, 500).b }));
    expect(Array.from(session(60, 0x40, own).channels.get("altitude")!.v).every((v) => v === 50)).toBe(true);
  });
});

describe("RPM packet from short-range telemetry (0xFE)", () => {
  const make = (ids: number[]) => parseLog(encodeTlm([{
    headers: [modelHeader("Short"), sensorHeader(0x17)],
    records: Array.from({ length: 60 }, (_, k) => { const id = ids[k % ids.length]; return { tick: k * 10, packet: new Packet(id).i8(8, id === 0xfe ? -80 : -50).b }; }),
  }]), "short.TLM").sessions[0].channels.get("signal_dbm")!;
  it("feeds the signal only without 0x7E", () => {
    expect(new Set(make([0xfe]).v)).toEqual(new Set([-80]));
    expect(new Set(make([0xfe, 0x7e]).v)).toEqual(new Set([-50]));
  });
});
