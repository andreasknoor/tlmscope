import { describe, expect, it } from "vitest";
import { parseLog } from "../registry.ts";
import { encodeTlm, header, modelHeader, Packet, sensorHeader } from "./encode.ts";

const N = 200;
const parse = (...make: ((k: number) => Packet)[]) =>
  parseLog(encodeTlm([{
    headers: [modelHeader("Power"), sensorHeader(0x34)],
    records: Array.from({ length: N }, (_, k) => make.map((m, j) => ({ tick: k * 50 + j, packet: m(k).b }))).flat(),
  }]), "power.TLM").sessions[0].channels;

const load = (k: number) => (k % 40 < 20 ? 0 : 20);
const fp = (k: number) => new Packet(0x34).u16le(2, load(k) * 10).u16le(4, k).u16le(6, 0x7fff).u16le(8, 0x7fff);
const ihigh = (k: number, zero = 0) => new Packet(0x03).u16be(2, zero + load(k) / 0.196791);
const rpm = (k: number, volts = 12.4 - load(k) / 20) => new Packet(0x7e).u16be(2, 0xffff).u16be(4, volts * 100).u16be(6, 212);
const esc = (amps: number) => new Packet(0x20).u16be(4, 1600).u16be(8, amps * 100);
const max = (v: ArrayLike<number>) => Math.max(...Array.from(v).filter((x) => !Number.isNaN(x)));

describe("separate power sensors", () => {
  it("fill in current, charge and battery voltage without a controller", () => {
    const ch = parse(fp, rpm);
    expect(ch.get("motor_current")!.source.sensor).toContain("0x34");
    expect(max(ch.get("motor_current")!.v)).toBe(20);
    expect(ch.get("consumed_mah")!.origin).toBe("derived");
    expect(ch.get("pack_voltage")!.v[0]).toBe(12.4);
    expect(ch.has("external_voltage")).toBe(false);
    expect(ch.get("temperature.external")!.v[0]).toBe(100);
  });
  it("give way to the controller", () => {
    const ch = parse(fp, rpm, () => esc(7));
    expect(max(ch.get("motor_current")!.v)).toBe(7);
    expect(ch.get("pack_voltage")!.v[0]).toBe(16);
    expect(ch.get("external_voltage")!.v[0]).toBe(12.4);
  });
  it("replace a controller that measures no current", () => {
    expect(max(parse(fp, () => esc(0)).get("motor_current")!.v)).toBe(20);
  });
  it("prefer 0x34 over 0x03", () => {
    expect(parse((k) => ihigh(k), fp).get("motor_current")!.source.sensor).toContain("0x34");
  });
  it("0x03: the zero offset goes, a sensor without anything connected is absent", () => {
    const v = parse((k) => ihigh(k, 5)).get("motor_current")!.v;
    expect(v[0]).toBe(0);
    expect(max(v)).toBeCloseTo(20, 0);
    expect(parse(() => new Packet(0x03).u16be(2, 5)).has("motor_current")).toBe(false);
  });
  it("leave out damaged current data", () => {
    expect(parse((k) => new Packet(0x03).u16be(2, k % 4 ? 100 : 0x7000)).has("motor_current")).toBe(false);
  });
  it("a steady or low voltage is not taken for the flight battery", () => {
    for (const volts of [12.4, 7.7]) {
      const ch = parse((k) => rpm(k, volts));
      expect(ch.has("pack_voltage")).toBe(false);
      expect(ch.get("external_voltage")!.v[0]).toBe(volts);
    }
  });
  it("readings from plugging in are left out", () => {
    const v = parse((k) => rpm(k, k < 2 ? 1 : 12.4 - load(k) / 20)).get("pack_voltage")!.v;
    expect(Number.isNaN(v[0])).toBe(true);
  });
});

describe("separate height and airspeed sensors", () => {
  const height = (k: number) => 5 + 40 * Math.sin(k / 30);
  const alt = (k: number, bad = false) => new Packet(0x12).u16be(2, bad && k === 50 ? 20000 : Math.round(height(k) * 10)).u16be(4, 450);
  it("give the height and a climb rate without a vario, less single jumps", () => {
    const ch = parse((k) => alt(k, true));
    expect(ch.get("altitude")!.v[10]).toBeCloseTo(height(10), 1);
    expect(Number.isNaN(ch.get("altitude")!.v[50])).toBe(true);
    expect(ch.get("climb_rate")!.origin).toBe("derived");
  });
  it("give way to the vario", () => {
    const ch = parse((k) => alt(k), (k) => new Packet(0x40).u16be(2, k));
    expect(ch.get("altitude")!.source.sensor).toContain("0x40");
  });
  it("a height that never moves is no height", () => {
    expect(parse(() => new Packet(0x12).u16be(2, 3)).has("altitude")).toBe(false);
  });
  it("airspeed in m/s, absent when always 0", () => {
    const ch = parse((k) => new Packet(0x11).u16be(2, k === 60 ? 65535 : 72));
    expect(ch.get("airspeed")!.v[0]).toBe(20);
    expect(Number.isNaN(ch.get("airspeed")!.v[60])).toBe(true);
    expect(parse(() => new Packet(0x11)).has("airspeed")).toBe(false);
  });
});

describe("settings in the header blocks", () => {
  const log = (headers: Uint8Array[], packet: (k: number) => Packet) =>
    parseLog(encodeTlm([{ headers, records: Array.from({ length: N }, (_, k) => ({ tick: k * 50, packet: packet(k).b })) }]), "h.TLM").sessions[0];
  const escHeader = (poles: number, ratio: number) => {
    const b = new Array<number>(32).fill(0);
    b[0] = b[1] = 0x20; b[2] = poles; b[3] = 1; b[20] = ratio & 0xff; b[21] = ratio >> 8;
    return header(b);
  };
  const rpmHeader = (poles: number, ratio: number) => header([0x7e, 0x7e, poles, 1, 0, 0, ratio & 0xff, ratio >> 8]);

  it("give the rotor speed from the controller", () => {
    const s = log([modelHeader("Heli"), escHeader(10, 1000)], () => new Packet(0x20).u16be(2, 10000));
    expect(s.channels.get("rpm_shaft")!.v[0]).toBeCloseTo(2000);
  });
  it("give the rotor speed from the speed sensor", () => {
    const s = log([modelHeader("Heli"), rpmHeader(8, 700)], (k) => new Packet(0x7e).u16be(2, 900 + k));
    expect(s.channels.get("rpm_shaft")!.v[0]).toBeCloseTo(6e7 / 900 / 4 / 7, 0);
  });
  it("give no speed without a pole count", () => {
    expect(log([modelHeader("Heli"), escHeader(0, 100)], () => new Packet(0x20).u16be(2, 10000)).channels.has("rpm_shaft")).toBe(false);
  });
  it("set the length of a time step", () => {
    const h = modelHeader("Heli");
    expect(log([h], () => new Packet(0x7f)).durationS).toBeCloseTo((N - 1) * 0.5);
    h[8] = 0x56; h[9] = 0x0e;
    expect(log([h], () => new Packet(0x7f)).durationS).toBeCloseTo((N - 1) * 50 * 0.00367);
    h[8] = 0x03; h[9] = 0x03;
    expect(log([h], () => new Packet(0x7f)).durationS).toBeCloseTo((N - 1) * 0.5);
  });
});

describe("PowerBox, turbine, fuel and legacy gains", () => {
  const bytes = (p: Packet, o: number, ...b: number[]) => { b.forEach((x, k) => p.i8(o + k, x)); return p; };
  it("PowerBox: voltage and charge, an unused second battery is absent", () => {
    const ch = parse((k) => new Packet(0x0a).u16be(2, 1537).u16be(4, 0xff9c).u16be(6, k));
    expect(ch.get("powerbox.voltage.1")!.v[0]).toBe(15.37);
    expect(ch.get("powerbox.consumed.1")!.v[N - 1]).toBe(N - 1);
    expect(ch.has("powerbox.voltage.2")).toBe(false);
    expect(ch.has("powerbox.consumed.2")).toBe(false);
    expect(ch.has("pack_voltage")).toBe(false);
  });
  it("turbine: BCD values, damaged digits are no data", () => {
    const ch = parse((k) => bytes(new Packet(0x15), 2, 0x57, k ? 0x89 : 0xff, 0x30, 0x08, 0x97, 0x01, 0x00, 0x65, 0x14, 0x00, 0x48, 0x03));
    expect(ch.get("turbine.rpm")!.v[0]).toBe(146500);
    expect(ch.get("turbine.egt")!.v[0]).toBe(348);
    expect(ch.get("turbine.voltage")!.v[0]).toBe(8.3);
    expect(ch.get("turbine.pump_voltage")!.v[0]).toBe(1.97);
    expect(Number.isNaN(ch.get("turbine.throttle")!.v[0])).toBe(true);
    expect(ch.get("turbine.throttle")!.v[1]).toBe(89);
  });
  it("turbine: fuel left, also below zero", () => {
    const ch = parse((k) => bytes(new Packet(0x19), 2, 0x16, 0x05, ...(k < 100 ? [0x31, 0x07] : [0x94, 0x46, 0x06])));
    expect(ch.get("turbine.fuel_flow")!.v[0]).toBe(516);
    expect(ch.get("fuel.left")!.v[0]).toBe(731);
    expect(Number.isNaN(ch.get("fuel.left")!.v[150])).toBe(true);
  });
  it("fuel flow", () => {
    const ch = parse((k) => new Packet(0x22).u16le(2, 10 * k).u16le(4, 25043).u16le(6, 0xffff).u16le(8, 0xffff).u16le(10, 0xffff));
    expect(ch.get("fuel.used.a")!.v[5]).toBe(5);
    expect(ch.get("fuel.flow.a")!.v[0]).toBe(250.43);
    expect(ch.has("fuel.used.b")).toBe(false);
  });
  it("legacy AS3X gains in use, 0x05 comes first", () => {
    const legacy = () => bytes(new Packet(0x1f), 2, 50, 40, 30, 0, 0, 0, 25, 20, 15, 0x82);
    expect(parse(legacy).get("as3x_gain.pitch")!.v[0]).toBe(20);
    expect(parse(legacy, () => bytes(new Packet(0x05), 2, 1, 2, 0x80, 0x80, 44, 45, 46)).get("as3x_gain.pitch")!.v[0]).toBe(45);
  });
});
