/**
 * The fourth model of the demo file: a 550-size electric helicopter on 6S, back at the field in the Rhön a week after
 * the jet. Model type "helicopter" in the header, so TLMscope counts its rotor time.
 *
 * Power-up, a soft spool-up to the first headspeed, hover practice with slow side moves, circuits and figure eights
 * on the first stage, then 3D on the second stage: five hard pitch punches where the governor lets the speed sag
 * (by about 7–10 % in the second's lowest reading), the HV servos pull the BEC voltage down (once to below 7 V), then an autorotation from height
 * (throttle hold: no current, the rotor slows down), the landing and the spool-down.
 *
 * Sensors: Smart ESC (pole count and gear ratio set at the transmitter, so the log gives the headspeed), Smart
 * battery (6S 3300), GPS, link. No vario and no gyro, as in most heli logs. All values are invented and deterministic.
 */
import { header, modelHeader, Packet, sensorHeader, type EncodedRecord } from "../adapters/spektrum-tlm/encode.ts";
import { DEMO_GROUND_M, DEMO_HOME } from "./demo-flight.ts";

/** Saturday 27 June 2026, 10:20 in the Rhön (08:20 UTC). */
export const DEMO_HELI_UNIX = Date.UTC(2026, 5, 27, 8, 20, 0) / 1000;
export const DEMO_HELI_MODEL = "Demo Heli";
/** Headspeeds of the two flight mode stages (idle-up 1 and 2), 1/min. */
export const DEMO_HELI_STAGES = [2400, 2650] as const;
/** Pitch punches in the 3D part: second and how far the governor lets the speed sag. */
export const DEMO_HELI_SAGS: readonly { at: number; depth: number }[] = [
  { at: 214, depth: 0.09 }, { at: 229, depth: 0.12 }, { at: 243, depth: 0.1 }, { at: 258, depth: 0.13 }, { at: 271, depth: 0.09 },
];
/** The deepest BEC drop: a tic-toc at the second punch. */
export const DEMO_HELI_BEC_LOW = { at: 229, v: 6.85 };
/** Throttle hold for the autorotation, the touchdown, and the end of the spool-down (s). */
export const DEMO_HELI_AUTO = { from: 292, land: 304 };

const POLES = 10;
const RATIO = 8.5;
const CELLS = 6;
const CAPACITY_MAH = 3300;
const BATTERY_ID = [0x7b, 0x22, 0x9e, 0x41, 0x0c, 0x55, 0x01, 0x01];
/** The pad, east of the pilot's spot. */
const PAD = { east: 25, north: 12 };
const DT = 0.1;
const END_S = 345;
/** The heli follows the points of `place` at most this fast (m/s), over the ground and up or down, so the legs join smoothly. */
const MAX_SPEED_MS = 16;
const MAX_CLIMB_MS = 9;

function noise(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smooth = (from: number, to: number, t: number) => { const u = clamp((t - from) / (to - from), 0, 1); return u * u * (3 - 2 * u); };

export type HeliPhase = "off" | "spool-up" | "hover" | "circuits" | "3d" | "autorotation" | "spool-down";

export interface HeliState {
  t: number; phase: HeliPhase;
  east: number; north: number; alt: number; heading: number; speed: number;
  /** Rotor speed (1/min), throttle (%), motor current (A), charge used (mAh). */
  rpm: number; thr: number; amps: number; mah: number;
  escT: number; becT: number; battT: number;
  becV: number; becA: number; rxV: number;
}

/** Where the heli is: hover near the pad, an oval of circuits in front, the 3D box, the autorotation down to the pad. */
function place(t: number): { east: number; north: number; alt: number } {
  if (t < 38) return { east: PAD.east, north: PAD.north, alt: 0 };
  if (t < 100) {
    // Hover practice: up to 2 m, slow side moves left and right, then nose-in.
    const u = t - 38;
    return { east: PAD.east + 6 * Math.sin(u / 7), north: PAD.north + 4 + 2 * Math.sin(u / 11), alt: 2 * smooth(38, 42, t) + 0.3 * Math.sin(u / 3) };
  }
  if (t < 200) {
    // Circuits: an oval 140 m wide in front of the pilot, then figure eights, climbing to 25–35 m.
    const u = (t - 100) / 100;
    const th = u * 2 * Math.PI * 3;
    const eight = t > 160 ? Math.sin(th) * Math.cos(th) * 60 : 0;
    return { east: 10 + 70 * Math.sin(th), north: 70 + 25 * Math.cos(th) + eight * 0.3, alt: 4 + 28 * smooth(100, 115, t) + 4 * Math.sin(th * 2) };
  }
  if (t < DEMO_HELI_AUTO.from - 6) {
    // 3D in a box in front: quick climbs and drops, flips and tic-tocs.
    const u = t - 200;
    return { east: 20 + 25 * Math.sin(u / 9), north: 55 + 10 * Math.sin(u / 5), alt: 30 + 12 * Math.sin(u / 2.3) + 5 * Math.sin(u / 0.9) };
  }
  if (t < DEMO_HELI_AUTO.from) {
    // Climb out to the start of the autorotation, upwind of the pad.
    const u = smooth(DEMO_HELI_AUTO.from - 6, DEMO_HELI_AUTO.from, t);
    return { east: 20 - 50 * u, north: 55 + 25 * u, alt: 30 + 40 * u };
  }
  if (t < DEMO_HELI_AUTO.land) {
    // Autorotation: straight down the glide to the pad, flare at the end.
    const u = (t - DEMO_HELI_AUTO.from) / (DEMO_HELI_AUTO.land - DEMO_HELI_AUTO.from);
    return { east: -30 + (PAD.east + 30) * u, north: 80 + (PAD.north - 80) * u, alt: 70 * (1 - u) ** 1.3 };
  }
  return { east: PAD.east, north: PAD.north, alt: 0 };
}

/** The whole session at 10 Hz. */
export function simulateHeli(): HeliState[] {
  const out: HeliState[] = [];
  const s: HeliState = {
    t: 0, phase: "off", east: PAD.east, north: PAD.north, alt: 0, heading: 0, speed: 0,
    rpm: 0, thr: 0, amps: 0, mah: 0, escT: 21, becT: 22, battT: 22, becV: 8.0, becA: 0.4, rxV: 7.95,
  };
  let prev = place(0);
  for (let k = 0; k <= END_S / DT; k++) {
    const t = k * DT;
    const phase: HeliPhase = t < 15 ? "off" : t < 38 ? "spool-up" : t < 100 ? "hover" : t < 200 ? "circuits" : t < DEMO_HELI_AUTO.from ? "3d" : t < DEMO_HELI_AUTO.land ? "autorotation" : "spool-down";
    const stage = t >= 198 && t < DEMO_HELI_AUTO.from ? DEMO_HELI_STAGES[1] : DEMO_HELI_STAGES[0];
    // Collective load 0…1, and the pitch punches of the 3D part (short, sharp).
    let load = 0, punch = 0, depth = 0;
    for (const p of DEMO_HELI_SAGS) {
      const x = Math.exp(-(((t - p.at) / 0.45) ** 2));
      if (x > punch) { punch = x; depth = p.depth; }
    }
    if (phase === "hover") load = 0.32 + 0.03 * noise(k);
    else if (phase === "circuits") load = 0.42 + 0.06 * Math.sin(t / 4);
    else if (phase === "3d") load = 0.35 + 0.35 * Math.max(0, Math.sin(t * 1.3)) ** 6 + 0.5 * punch;

    // Rotor: soft start, then the governor holds the stage, except under the punches; free-wheeling after the hold.
    if (phase === "spool-up") s.rpm = DEMO_HELI_STAGES[0] * smooth(18, 34, t);
    else if (phase === "hover" || phase === "circuits" || phase === "3d") {
      const target = stage * (1 - depth * punch);
      s.rpm += (target - s.rpm) * Math.min(1, DT / 0.35);
      s.rpm *= 1 + 0.002 * noise(k * 3);
    } else if (phase === "autorotation") s.rpm += (-s.rpm / (t > DEMO_HELI_AUTO.land - 2 ? 9 : 40)) * DT; // the flare costs speed
    else if (phase === "spool-down") s.rpm = Math.max(0, s.rpm - (s.rpm / 6 + 30) * DT);

    const driving = phase === "spool-up" || phase === "hover" || phase === "circuits" || phase === "3d";
    s.thr = !driving ? 0 : phase === "spool-up" ? 60 * smooth(15, 30, t) : 58 + 32 * load;
    s.amps = !driving ? 0 : phase === "spool-up" ? 4 + 8 * smooth(18, 34, t) : 4 + 70 * load + 1.5 * noise(k * 5);
    s.mah += (Math.max(0, s.amps) * DT) / 3.6;

    // Servo power: HV servos on the ESC's BEC; hard stick work and the punches pull the voltage down.
    const stick = phase === "3d" ? 0.4 + 0.6 * Math.max(0, Math.sin(t * 1.3)) ** 4 : phase === "circuits" ? 0.2 : phase === "hover" ? 0.15 : phase === "autorotation" ? 0.3 : 0.02;
    const servoPunch = DEMO_HELI_SAGS.reduce((m, p) => Math.max(m, (p.at === DEMO_HELI_BEC_LOW.at ? 1.6 : 0.6) * Math.exp(-(((t - p.at) / 0.4) ** 2))), 0);
    s.becA = 0.4 + 5 * stick + 9 * servoPunch;
    s.becV = 8.0 - 0.035 * s.becA - 0.33 * servoPunch + 0.01 * noise(k * 7);
    s.rxV = s.becV - 0.04;
    s.escT += (21 + s.amps * 0.55 - s.escT) * 0.004;
    s.becT += (22 + s.becA * 2.2 - s.becT) * 0.003;
    s.battT += (22 + s.amps * 0.22 - s.battT) * 0.002;

    const want = place(t);
    const ge = want.east - prev.east, gn = want.north - prev.north, gd = Math.hypot(ge, gn);
    const k2 = gd > MAX_SPEED_MS * DT ? (MAX_SPEED_MS * DT) / gd : 1;
    const at = { east: prev.east + ge * k2, north: prev.north + gn * k2, alt: Math.max(0, prev.alt + clamp(want.alt - prev.alt, -MAX_CLIMB_MS * DT, MAX_CLIMB_MS * DT)) };
    const de = at.east - prev.east, dn = at.north - prev.north;
    s.speed = Math.hypot(de, dn) / DT;
    if (s.speed > 0.5) s.heading = ((Math.atan2(de, dn) * 180) / Math.PI + 360) % 360;
    Object.assign(s, at, { t, phase });
    prev = at;
    out.push({ ...s });
  }
  return out;
}

const bcdDeg = (d: number) => Math.floor(d) * 1_000_000 + Math.round((d - Math.floor(d)) * 60 * 10_000);

/** Smart ESC header with the pole count and the gear ratio as the transmitter stores them. */
const escHeader = () => {
  const ratio = Math.round(RATIO * 100);
  return header([0x20, 0x20, POLES, 0x01, ...new Array<number>(16).fill(0), ratio & 0xff, ratio >> 8]);
};

/** The helicopter's session: headers and records. */
export function demoHeliSession(): { headers: Uint8Array[]; records: EncodedRecord[] } {
  const sim = simulateHeli();
  const recs: EncodedRecord[] = [];
  const base = 30_000;
  const kx = 6_371_000 * (Math.PI / 180) * Math.cos((DEMO_HOME.lat * Math.PI) / 180);
  const ky = 6_371_000 * (Math.PI / 180);
  let fades = 0, fadesB = 0;
  sim.forEach((s, i) => {
    const tick = base + i * 10;
    const dist = Math.hypot(s.east, s.north);
    if (i === 1) recs.push({ tick, packet: new Packet(0x7c).u32le(8, DEMO_HELI_UNIX).b });
    const dbm = Math.round(-38 - 0.09 * dist - s.alt * 0.03 + noise(i * 5) * 2);
    // A few fades on the remote receiver in the 3D part (carbon frame).
    if (s.phase === "3d" && noise(i * 13) > 0.93) fadesB++;
    if (noise(i * 17) > 0.995) fades++;
    recs.push({ tick: tick + 2, packet: new Packet(0x7f).u16be(2, fades).u16be(4, fadesB).u16be(6, 0xffff).u16be(8, 0xffff).u16be(10, 0).u16be(12, 0).u16be(14, s.rxV * 100).b });
    recs.push({ tick: tick + 3, packet: new Packet(0x7e).u16be(2, 0xffff).u16be(4, 0xffff).u16be(6, 0x7fff).i8(8, dbm).i8(9, clamp(100 + (dbm + 50) * 1.6, 1, 100)).u16be(14, 700 + Math.floor(i / 10)).b });
    // Smart ESC, 10 Hz: the motor's electrical speed (headspeed × ratio × pole pairs), so the sags show.
    const cellV = 4.17 - (s.mah / CAPACITY_MAH) * 0.62;
    const packV = CELLS * cellV - s.amps * 0.011;
    const erpm = s.rpm * RATIO * (POLES / 2);
    recs.push({ tick: tick + 1, packet: new Packet(0x20).u16be(2, erpm / 10).u16be(4, packV * 100).u16be(6, s.escT * 10).u16be(8, Math.max(0, s.amps) * 100)
      .u16be(10, s.becT * 10).u8(12, s.becA * 10).u8(13, s.becV / 0.05).u8(14, s.thr * 2).u8(15, s.thr * 1.9).b });
    if (i % 5 === 0) {
      const lat = DEMO_HOME.lat + s.north / ky, lon = DEMO_HOME.lon + s.east / kx;
      const gpsAlt = DEMO_GROUND_M + s.alt;
      recs.push({ tick: tick + 7, packet: new Packet(0x16).bcdLe(2, 2, (gpsAlt % 1000) * 10).bcdLe(4, 4, bcdDeg(lat)).bcdLe(8, 4, bcdDeg(lon)).bcdLe(12, 2, s.heading * 10).bcdLe(14, 1, 10).u8(15, 1 | 2 | 8 | 16 | 32).b });
      recs.push({ tick: tick + 8, packet: new Packet(0x17).bcdLe(2, 2, (s.speed / 0.514444) * 10).bcdLe(4, 4, 82000).bcdLe(8, 1, 13).bcdLe(9, 1, Math.floor(gpsAlt / 1000)).b });
    }
    if (i % 25 === 0) {
      const kind = (i / 25) % 4;
      const sag = s.amps * 0.0018;
      const cells = [0, 1, 2, 3, 4, 5].map((c) => (cellV - sag - c * 0.003) * 1000);
      if (kind === 0) recs.push({ tick: tick + 9, packet: new Packet(0x42).u8(2, 0x00).i8(3, s.battT).u16le(10, Math.min(...cells)).u16le(12, Math.max(...cells)).b });
      if (kind === 1) recs.push({ tick: tick + 9, packet: new Packet(0x42).u8(2, 0x10).i8(3, s.battT).u16le(4, cells[0]).u16le(6, cells[1]).u16le(8, cells[2]).u16le(10, cells[3]).u16le(12, cells[4]).u16le(14, cells[5]).b });
      if (kind === 2) { const p = new Packet(0x42).u8(2, 0x80).u8(3, 1).u8(4, CELLS).u8(5, 0).u16le(6, 61); p.b.set(BATTERY_ID, 8); recs.push({ tick: tick + 9, packet: p.b }); }
      if (kind === 3) recs.push({ tick: tick + 9, packet: new Packet(0x42).u8(2, 0x90).u16le(4, CAPACITY_MAH).u16le(6, 300).u16le(8, 3000).u16le(10, 3300).u16le(12, 4200).i8(14, -20).i8(15, 60).b });
    }
  });
  recs.sort((a, b) => a.tick - b.tick);
  const headers = [modelHeader(DEMO_HELI_MODEL, 9, 1), escHeader(), ...[0x42, 0x16, 0x17].map((id) => sensorHeader(id)), sensorHeader(0x02, 0x7e)];
  return { headers, records: recs };
}
