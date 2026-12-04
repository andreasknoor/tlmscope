/**
 * The third model of the demo file: a turbine jet on El Mirage Dry Lake in the Mojave desert, a week after the
 * glider and the 3D plane (see docs/jet-demo-plan.md).
 *
 * Power-up, a turbine start with a hot start (exhaust briefly above 800 °C), taxi, take-off into the westerly
 * wind, a fast pass downwind and one upwind at the same airspeed (the ground speeds differ by twice the wind),
 * pull-ups, a split-S, a tight turn at about 9 g, a pass far out behind the field where remote receiver B
 * (behind the turbine) loses frames although the signal is strong, a low pass, the fuel warning at 30 %,
 * a circuit with gear and flaps, the landing with about a fifth of the fuel left, taxi back and the cool-down.
 *
 * Sensors: turbine (JetCat, both messages), fuel flow sensor, PowerBox with two batteries (battery 2 gives more
 * charge), airspeed, altitude sensor (no vario), legacy AS3X gains, G-meter, gyro, GPS, link. No motor
 * controller and no smart battery. The flight is a small point-mass simulation, so speed, throttle, fuel flow,
 * loads and the path fit together. All values are invented and deterministic.
 */
import { modelHeader, Packet, sensorHeader, type EncodedRecord } from "../adapters/spektrum-tlm/encode.ts";

/** Saturday 20 June 2026, 08:30 in California (15:30 UTC): early, before the desert heat. */
export const DEMO_JET_UNIX = Date.UTC(2026, 5, 20, 15, 30, 0) / 1000;
export const DEMO_JET_MODEL = "Demo Jet";
/** Pilot's spot on the dry lake bed. */
export const DEMO_JET_HOME = { lat: 34.6355, lon: -117.605 };
/** Ground level of the lake bed above sea level (m). */
const GROUND_M = 866;
export const DEMO_JET_TANK_ML = 4000;
/** The fuel warning, as share of the tank. */
export const DEMO_JET_WARNING = 0.3;
/** Wind from the west: the air moves east at this speed (m/s). */
export const DEMO_JET_WIND_MS = 6.5;

const DT = 0.1;
const G = 9.81;
const MASS = 18;
const RHO = 1.05;
const T_MAX = 160;
const RPM_MAX = 122_000;
const RPM_IDLE = 35_000;
const T_IDLE = T_MAX * (RPM_IDLE / RPM_MAX) ** 2;
/** Drag area (m²) and induced drag factor (N·m²/s²), tuned for about 350 km/h at full power. */
const CDA = 0.031;
/** Fuel flow at idle and at full power (ml/min). */
const FLOW_IDLE = 115;
const FLOW_FULL = 540;
const K_INDUCED = 13_500;
const LIFTOFF_MS = 30;
const RUNWAY_Y = 40;
/** AS3X gains roll / pitch / yaw: set-up (FM1, take-off and landing) and in cruise (FM2). */
export const DEMO_JET_GAINS = { fm1: [40, 45, 50], fm2: [25, 30, 35] } as const;

function noise(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wrap = (deg: number) => ((deg + 540) % 360) - 180;
const rad = (deg: number) => (deg * Math.PI) / 180;

export type JetPhase =
  | "off" | "start" | "taxi" | "takeoff" | "climb" | "pass-downwind" | "pass-upwind" | "figures" | "turn"
  | "far" | "low-pass" | "circuit" | "landing" | "rollout" | "taxi-back" | "cool-down";

/** One leg of the flight program: fly to a point at a height and airspeed, turning with at most `n` g. */
interface Leg { x: number; y: number; alt: number; v: number; n: number; phase: JetPhase; fm?: 0 | 1; turn360?: boolean }

const PROGRAM: Leg[] = [
  { x: -1300, y: RUNWAY_Y, alt: 120, v: 70, n: 3, phase: "climb" },
  { x: -1800, y: 550, alt: 150, v: 70, n: 4, phase: "climb" },
  { x: -1100, y: 60, alt: 40, v: 95, n: 5, phase: "climb" },
  { x: 1000, y: 60, alt: 40, v: 95, n: 5, phase: "pass-downwind" },
  { x: 1700, y: 60, alt: 450, v: 60, n: 7, phase: "figures" },
  { x: 1500, y: 550, alt: 350, v: 50, n: 4, phase: "figures" },
  { x: 1100, y: 70, alt: 40, v: 95, n: 6, phase: "figures" },
  { x: -1000, y: 70, alt: 40, v: 95, n: 5, phase: "pass-upwind" },
  { x: -1700, y: 70, alt: 400, v: 60, n: 7, phase: "figures" },
  { x: -1300, y: 650, alt: 120, v: 90, n: 6, phase: "figures" },
  { x: -200, y: 450, alt: 120, v: 90, n: 5, phase: "figures" },
  { x: 0, y: 0, alt: 120, v: 92, n: 8.7, phase: "turn", turn360: true },
  { x: -300, y: 1500, alt: 120, v: 75, n: 4, phase: "far" },
  { x: 700, y: 1450, alt: 120, v: 75, n: 4, phase: "far" },
  { x: 1300, y: 300, alt: 80, v: 85, n: 5, phase: "figures" },
  { x: 900, y: 45, alt: 30, v: 83, n: 5, phase: "low-pass" },
  { x: -900, y: 45, alt: 30, v: 83, n: 5, phase: "low-pass" },
  { x: -1500, y: 450, alt: 120, v: 60, n: 4, phase: "figures" },
];
/** The second round of the show: the passes, figures and the low pass again (not the far pass). */
const SECOND_ROUND: Leg[] = [...PROGRAM.slice(2, 11), ...PROGRAM.slice(14, 18)];
/** The circuit after the fuel warning: downwind, base, final, threshold. FM1 from here on. */
const CIRCUIT: Leg[] = [
  { x: 700, y: 480, alt: 100, v: 50, n: 3, phase: "circuit", fm: 0 },
  { x: 1250, y: 260, alt: 70, v: 42, n: 3, phase: "circuit", fm: 0 },
  { x: 950, y: RUNWAY_Y, alt: 35, v: 38, n: 2.5, phase: "landing", fm: 0 },
  { x: 250, y: RUNWAY_Y, alt: -2, v: 31, n: 2, phase: "landing", fm: 0 },
];

export interface JetState {
  t: number; phase: JetPhase;
  x: number; y: number; alt: number;
  /** Airspeed (m/s), heading (deg, 0 = north), climb angle and bank (rad). */
  v: number; psi: number; gamma: number; phi: number;
  /** Ground speed and course over ground. */
  gs: number; course: number;
  n: number; rollRate: number; pitchRate: number; yawRate: number;
  /** Throttle 0…1 as the ECU sees it, turbine speed, exhaust temperature, fuel flow (ml/min), fuel left (ml). */
  thr: number; rpm: number; egt: number; flow: number; fuel: number; state: number;
  ecuV: number; pumpV: number;
  /** PowerBox: charge used (mAh) and voltage of each battery, regulated receiver voltage. */
  mah1: number; mah2: number; v1: number; v2: number; rxV: number;
  fm: 0 | 1; gear: boolean; flaps: boolean;
}

/** ECU states (byte 2): the codes are this demo's own; the meaning depends on the turbine's maker. */
const STATE = { off: 0, starter: 1, ignition: 2, preheat: 3, ramp: 4, running: 5, cooling: 6 } as const;

/** The whole session at 10 Hz. */
export function simulateJet(): JetState[] {
  const out: JetState[] = [];
  const s: JetState = {
    t: 0, phase: "off", x: 300, y: RUNWAY_Y + 15, alt: 0, v: 0, psi: 90, gamma: 0, phi: 0, gs: 0, course: 90,
    n: 1, rollRate: 0, pitchRate: 0, yawRate: 0, thr: 0, rpm: 0, egt: 32, flow: 0, fuel: DEMO_JET_TANK_ML, state: STATE.off,
    ecuV: 6.62, pumpV: 0, mah1: 0, mah2: 0, v1: 8.24, v2: 8.22, rxV: 7.4, fm: 0, gear: true, flaps: false,
  };
  let legs = [...PROGRAM, ...SECOND_ROUND];
  let leg = 0;
  let mode: "ground" | "air" | "rollout" | "taxi-back" | "cool-down" = "ground";
  let warned = false, turned = 0, gearMoveUntil = -1, liftoffAt = -1, taxiBackAt = -1, coolAt = -1;
  for (let k = 0; ; k++) {
    const t = k * DT;
    let thr = 0, rpmTarget = 0, egtTarget = 32 + 0.002 * s.rpm;
    let flowNow = 0;
    let dPhi = 0, dGamma = 0;
    s.state = STATE.off;

    // --- Turbine start, ground and the end of the session ---
    if (t < 40) s.phase = "off";
    else if (t < 75) {
      s.phase = "start";
      if (t < 46) { s.state = STATE.starter; rpmTarget = 6000; }
      else if (t < 50) { s.state = STATE.ignition; rpmTarget = 8000; egtTarget = 260; flowNow = 40; }
      else if (t < 56) {
        // Hot start: too much fuel in the preheat, the exhaust overshoots before the ramp.
        s.state = STATE.preheat; rpmTarget = 9000; flowNow = 95; egtTarget = 560 + 340 * Math.sin((Math.PI * (t - 50)) / 6);
      } else if (t < 68) { s.state = STATE.ramp; rpmTarget = 9000 + (RPM_IDLE - 9000) * ((t - 56) / 12); flowNow = 90 + (t - 56) * 2; egtTarget = 600; }
      else { s.state = STATE.running; rpmTarget = RPM_IDLE; egtTarget = 520; }
    } else if (mode === "ground") {
      // Taxi east to the end of the lake runway, turn, then the take-off roll to the west.
      s.state = STATE.running;
      if (t < 108) {
        s.phase = "taxi";
        thr = (t > 84 && t < 86) || (t > 97 && t < 99) ? 0.3 : 0;
        s.v = Math.min(4, s.v + 0.5 * DT);
        s.psi = 90;
      } else if (t < 112) {
        s.phase = "taxi"; s.v = Math.max(1.5, s.v - 1 * DT); s.psi = 90 + 180 * clamp((t - 108) / 4, 0, 1);
      } else {
        s.phase = "takeoff"; s.psi = 270; thr = 1;
        if (s.v >= LIFTOFF_MS) { mode = "air"; liftoffAt = t; s.gamma = rad(4); }
      }
    }

    // --- In the air: follow the program ---
    let L: Leg | undefined;
    if (mode === "air") {
      if (!warned && s.fuel <= DEMO_JET_TANK_ML * DEMO_JET_WARNING) {
        // The pilot finishes the figure under way, then flies the circuit.
        warned = true;
        let end = leg + 1;
        while (legs[end]?.phase === legs[leg].phase) end++;
        legs = legs.slice(0, end).concat(CIRCUIT);
      }
      if (leg >= legs.length) { legs = legs.concat(CIRCUIT); }
      L = legs[leg];
      s.phase = L.phase;
      if (L.fm !== undefined) s.fm = L.fm; else if (s.alt > 50) s.fm = 1;
      if (liftoffAt >= 0 && t > liftoffAt + 3 && s.gear && s.phase !== "landing" && s.phase !== "circuit") { s.gear = false; gearMoveUntil = t + 5; }
      if (s.phase === "circuit" && !s.gear && s.x > 300) { s.gear = true; gearMoveUntil = t + 5; }
      if ((s.phase === "landing" || (s.phase === "circuit" && legs[leg + 1]?.phase === "landing")) && !s.flaps) s.flaps = true;

      // Lateral: bank towards the next point, or a full turn at the highest load.
      const phiMax = Math.min(rad(84), Math.acos(1 / L.n));
      let phiCmd: number;
      if (L.turn360) {
        const dist = Math.hypot(L.x - s.x, L.y - s.y);
        if (turned === 0 && dist > 250) {
          const brg = (Math.atan2(L.x - s.x, L.y - s.y) * 180) / Math.PI;
          phiCmd = clamp(rad(wrap(brg - s.psi) * 2), -rad(60), rad(60));
        } else {
          phiCmd = phiMax;
          turned += ((G * Math.tan(s.phi)) / Math.max(s.v, 10)) * DT * (180 / Math.PI);
          if (turned >= 360) { leg++; turned = 0; }
        }
      } else {
        const brg = (Math.atan2(L.x - s.x, L.y - s.y) * 180) / Math.PI;
        phiCmd = clamp(rad(wrap(brg - s.psi) * 2), -phiMax, phiMax);
        // Reached: close, or passed it (the point is behind the model).
        const dx = L.x - s.x, dy = L.y - s.y;
        const ahead = dx * Math.sin(rad(s.psi)) + dy * Math.cos(rad(s.psi));
        if (Math.hypot(dx, dy) < 150 || (Math.hypot(dx, dy) < 400 && ahead < 0)) leg++;
      }
      dPhi = clamp(phiCmd - s.phi, -rad(200) * DT, rad(200) * DT);
      s.phi += dPhi;

      // Vertical: climb angle from the height error, limited by the pull the leg allows.
      const up = L.phase === "figures" ? rad(60) : rad(35);
      // On final a flat glide path down to the runway.
      const down = L.phase === "landing" ? rad(5) : rad(45);
      const gammaCmd = clamp((L.alt - s.alt) * 0.012, -down, up);
      const pull = (G * (L.n * Math.cos(s.phi) - Math.cos(s.gamma))) / Math.max(s.v, 10);
      const push = (G * (Math.cos(s.gamma) + 1)) / Math.max(s.v, 10);
      dGamma = clamp((gammaCmd - s.gamma) * 1.5, -push, Math.max(0.05, pull)) * DT;
      s.gamma += dGamma;

      // Throttle: the thrust that holds the leg's airspeed.
      const drag = 0.5 * RHO * s.v * s.v * CDA * (s.gear ? 1.5 : 1) * (s.flaps ? 1.35 : 1) + (K_INDUCED * s.n * s.n) / Math.max(15, s.v) ** 2;
      const need = drag + MASS * G * Math.sin(s.gamma) + MASS * 0.6 * (L.v - s.v);
      thr = clamp((need - T_IDLE) / (T_MAX - T_IDLE), 0, 1);
      // Take-off: full power until the gear is up.
      if (t < liftoffAt + 8) thr = 1;
      s.state = STATE.running;

      if (s.alt <= 0 && (s.phase === "landing") && s.gamma < 0) {
        mode = "rollout"; s.alt = 0; s.gamma = 0; s.phi = 0;
      }
    } else if (mode === "rollout") {
      s.phase = "rollout"; s.state = STATE.running;
      s.v = Math.max(4, s.v - 2.2 * DT);
      s.phi = 0; s.psi = 270;
      if (s.v <= 4.01) { mode = "taxi-back"; taxiBackAt = t; }
    } else if (mode === "taxi-back") {
      s.phase = "taxi-back"; s.state = STATE.running;
      s.psi = t - taxiBackAt < 4 ? 270 - 180 * ((t - taxiBackAt) / 4) : 90;
      s.v = t - taxiBackAt < 30 ? 4 : Math.max(0, s.v - 1 * DT);
      if (t - taxiBackAt > 36) { mode = "cool-down"; coolAt = t; }
    } else if (mode === "cool-down") {
      s.phase = "cool-down"; s.v = 0;
      const c = t - coolAt;
      // Fuel off; then the starter turns the turbine in short runs while the exhaust is hot.
      s.state = c < 8 ? STATE.off : STATE.cooling;
      rpmTarget = c >= 8 && s.egt > 150 && c % 8 < 4 ? 5000 : 0;
      egtTarget = 40;
      if (c > 48) break;
    }

    // --- Turbine ---
    const running = s.state === STATE.running;
    if (running) {
      rpmTarget = RPM_MAX * Math.sqrt(T_IDLE / T_MAX + (1 - T_IDLE / T_MAX) * thr);
      egtTarget = 520 + 165 * thr + 0.004 * Math.max(0, rpmTarget - s.rpm);
    }
    s.rpm += (rpmTarget - s.rpm) * (DT / (rpmTarget > s.rpm ? 0.9 : 0.6));
    s.egt += (egtTarget - s.egt) * (DT / (running || s.state === STATE.preheat ? 1.2 : 6));
    s.thr = thr;
    if (running) flowNow = FLOW_IDLE + (FLOW_FULL - FLOW_IDLE) * Math.max(0, (s.rpm - RPM_IDLE) / (RPM_MAX - RPM_IDLE)) ** 1.6;
    s.flow = flowNow;
    s.fuel = Math.max(0, s.fuel - (flowNow / 60) * DT);
    s.pumpV = flowNow > 0 ? 0.2 + 2.5 * (flowNow / 520) : 0;
    const starter = s.state === STATE.starter || s.state === STATE.ignition || s.state === STATE.preheat || (s.state === STATE.cooling && rpmTarget > 0);
    s.ecuV = 6.62 - (t / 700) * 0.12 - (starter ? 0.65 : 0) - 0.08 * s.pumpV / 2.7;

    // --- Motion ---
    const thrust = s.rpm > 20_000 ? T_MAX * (s.rpm / RPM_MAX) ** 2 : 0;
    if (mode === "air") {
      const drag = 0.5 * RHO * s.v * s.v * CDA * (s.gear ? 1.5 : 1) * (s.flaps ? 1.35 : 1) + (K_INDUCED * s.n * s.n) / Math.max(15, s.v) ** 2;
      s.v = Math.max(20, s.v + ((thrust - drag) / MASS - G * Math.sin(s.gamma)) * DT);
      const psiDot = (G * Math.tan(s.phi)) / s.v;
      s.psi = (s.psi + (psiDot * 180 / Math.PI) * DT + 360) % 360;
      s.alt = Math.max(0, s.alt + s.v * Math.sin(s.gamma) * DT);
      const nv = (s.v * dGamma) / DT / G + Math.cos(s.gamma);
      const nh = (s.v * psiDot * Math.cos(s.gamma)) / G;
      s.n = Math.hypot(nv, nh);
      s.rollRate = (dPhi / DT) * (180 / Math.PI);
      s.pitchRate = ((dGamma / DT) * Math.cos(s.phi) + psiDot * Math.sin(s.phi)) * (180 / Math.PI);
      s.yawRate = psiDot * Math.cos(s.phi) * (180 / Math.PI);
    } else {
      if (s.phase === "takeoff") s.v += ((thrust - 0.03 * MASS * G - 0.5 * RHO * s.v * s.v * CDA * 1.5) / MASS) * DT;
      s.n = 1; s.rollRate = 0; s.pitchRate = 0; s.yawRate = 0; s.gamma = 0; s.phi = 0;
    }
    // Over the ground: the air moves east with the wind, the model with the air once it flies.
    const air = mode === "air" ? 1 : 0;
    const ve = s.v * Math.cos(s.gamma) * Math.sin(rad(s.psi)) + air * DEMO_JET_WIND_MS;
    const vn = s.v * Math.cos(s.gamma) * Math.cos(rad(s.psi));
    s.x += ve * DT; s.y += vn * DT;
    s.gs = Math.hypot(ve, vn);
    if (s.gs > 0.5) s.course = ((Math.atan2(ve, vn) * 180) / Math.PI + 360) % 360;

    // --- Receiver power: servos work harder in hard manoeuvres, the gear servos when they move ---
    const amps = (t < 2 ? 0.2 : 2.1) + 0.0035 * Math.abs(s.rollRate) + 0.012 * Math.abs(s.pitchRate) + 0.18 * Math.max(0, s.n - 1) + (t < gearMoveUntil ? 3.2 : 0) + (s.flaps && mode === "air" ? 0.4 : 0);
    // Battery 1 sits behind a worse connector: battery 2 gives three fifths of the current.
    const a1 = amps * 0.41, a2 = amps * 0.59;
    s.mah1 += (a1 * DT) / 3.6; s.mah2 += (a2 * DT) / 3.6;
    s.v1 = 8.24 - (s.mah1 / 3400) * 0.9 - a1 * 0.09;
    s.v2 = 8.22 - (s.mah2 / 3400) * 0.9 - a2 * 0.06;
    s.rxV = 7.4 - 0.015 * amps;
    s.t = t;
    out.push({ ...s });
    if (k > 20_000) throw new Error("demo jet: the flight program never ends");
  }
  return out;
}

const bcdDeg = (d: number) => Math.floor(d) * 1_000_000 + Math.round((d - Math.floor(d)) * 60 * 10_000);

/** The jet's session: headers and records. */
export function demoJetSession(): { headers: Uint8Array[]; records: EncodedRecord[] } {
  const sim = simulateJet();
  const recs: EncodedRecord[] = [];
  const base = 40_000; // the transmitter has been on for 400 s
  const kx = 6_371_000 * (Math.PI / 180) * Math.cos((DEMO_JET_HOME.lat * Math.PI) / 180);
  const ky = 6_371_000 * (Math.PI / 180);
  let frameLosses = 0, fades = 0, fadesB = 0, maxAlt = 0, maxKmh = 0, usedA = 0;
  sim.forEach((s, i) => {
    const tick = base + i * 10;
    const dist = Math.hypot(s.x, s.y);
    maxAlt = Math.max(maxAlt, s.alt);
    maxKmh = Math.max(maxKmh, s.v * 3.6);
    // The flow sensor in the feed line reads about 3 % more than the ECU's own count.
    usedA += ((s.flow * 1.03) / 60) * DT;
    if (i === 1) recs.push({ tick, packet: new Packet(0x7c).u32le(8, DEMO_JET_UNIX).b });
    if (i % 2 === 0) {
      // Link, 5 Hz. The signal stays strong; far out behind the field receiver B, behind the turbine,
      // loses frames in a row: the installation, not the distance.
      const dbm = Math.round(-40 - 0.016 * dist - s.alt * 0.01 + noise(i * 5) * 2);
      const far = s.phase === "far";
      if (far && noise(i * 7) > -0.3) { frameLosses += 2; fadesB += 3; }
      if (far && noise(i * 11) > 0.7) fades++;
      if (!far && noise(i * 13) > 0.985) fadesB++;
      recs.push({ tick: tick + 1, packet: new Packet(0x7f).u16be(2, fades).u16be(4, fadesB).u16be(6, 0xffff).u16be(8, 0xffff).u16be(10, frameLosses).u16be(12, 0).u16be(14, s.rxV * 100).b });
      recs.push({ tick: tick + 2, packet: new Packet(0x7e).u16be(2, 0xffff).u16be(4, 0xffff).u16be(6, 0x7fff).i8(8, dbm).i8(9, clamp(100 + (dbm + 50) * 1.6, 1, 100)).u16be(14, 400 + Math.floor(i / 10)).b });
      // Altitude sensor, 5 Hz.
      recs.push({ tick: tick + 3, packet: new Packet(0x12).i16be(2, s.alt * 10).i16be(4, maxAlt * 10).b });
    }
    if (i % 5 === 0) {
      // Airspeed, G-meter, gyro, 2 Hz.
      const kmh = s.v * 3.6 + (s.v > 8 ? noise(i * 3) * 1.5 : 0);
      recs.push({ tick: tick + 4, packet: new Packet(0x11).u16be(2, kmh).u16be(4, maxKmh).b });
      const gz = s.n + noise(i * 7) * 0.05;
      recs.push({ tick: tick + 5, packet: new Packet(0x14).i16be(2, noise(i) * 20).i16be(4, noise(i * 2) * 20).i16be(6, -gz * 100).i16be(8, 40).i16be(10, 40).i16be(12, 920).i16be(14, -150).b });
      recs.push({ tick: tick + 6, packet: new Packet(0x1a).i16be(2, s.rollRate * 10).i16be(4, s.pitchRate * 10).i16be(6, s.yawRate * 10).i16be(8, 2400).i16be(10, 1300).i16be(12, 900).b });
      // GPS, 2 Hz. West of Greenwich: no east flag; above 99° the longitude flag.
      const lat = DEMO_JET_HOME.lat + s.y / ky, lon = DEMO_JET_HOME.lon + s.x / kx;
      const gpsAlt = GROUND_M + s.alt;
      recs.push({ tick: tick + 7, packet: new Packet(0x16).bcdLe(2, 2, (gpsAlt % 1000) * 10).bcdLe(4, 4, bcdDeg(lat)).bcdLe(8, 4, bcdDeg(Math.abs(lon) - 100)).bcdLe(12, 2, s.course * 10).bcdLe(14, 1, 8).u8(15, 1 | 4 | 8 | 16 | 32).b });
      const clock = new Date((DEMO_JET_UNIX + s.t) * 1000);
      const hhmmss = clock.getUTCHours() * 10_000 + clock.getUTCMinutes() * 100 + clock.getUTCSeconds();
      recs.push({ tick: tick + 8, packet: new Packet(0x17).bcdLe(2, 2, (s.gs / 0.514444) * 10).bcdLe(4, 4, hhmmss * 10).bcdLe(8, 1, 14).bcdLe(9, 1, Math.floor(gpsAlt / 1000)).b });
      // Turbine, 2 Hz.
      recs.push({ tick: tick + 9, packet: new Packet(0x15).u8(2, s.state).bcdLe(3, 1, s.thr * 99).bcdLe(4, 2, s.ecuV * 100).bcdLe(6, 2, s.pumpV * 100).bcdLe(8, 4, s.rpm).bcdLe(12, 2, s.egt).u8(14, 0).b });
    }
    if (i % 10 === 0) {
      // Turbine second message, fuel flow sensor, PowerBox, AS3X gains: 1 Hz.
      recs.push({ tick: tick + 1, packet: new Packet(0x19).bcdLe(2, 2, s.flow).bcdLe(4, 4, s.fuel).bcdLe(8, 1, 92).b });
      recs.push({ tick: tick + 2, packet: new Packet(0x22).u16le(2, usedA * 10).u16le(4, s.flow * 1.03 * 100).u16le(6, 0xffff).u16le(8, 0xffff).u16le(10, 0xffff).u16le(12, 0xffff).b });
      recs.push({ tick: tick + 3, packet: new Packet(0x0a).u16be(2, s.v1 * 100).u16be(4, s.v2 * 100).u16be(6, s.mah1).u16be(8, s.mah2).u8(15, 0).b });
      const gains = s.fm === 0 ? DEMO_JET_GAINS.fm1 : DEMO_JET_GAINS.fm2;
      recs.push({ tick: tick + 4, packet: new Packet(0x1f).u8(2, DEMO_JET_GAINS.fm1[0]).u8(3, DEMO_JET_GAINS.fm1[1]).u8(4, DEMO_JET_GAINS.fm1[2]).u8(5, 0).u8(6, 0).u8(7, 0)
        .u8(8, gains[0]).u8(9, gains[1]).u8(10, gains[2]).u8(11, 0x80 | s.fm).b });
    }
  });
  recs.sort((a, b) => a.tick - b.tick);
  const headers = [modelHeader(DEMO_JET_MODEL, 7), ...[0x15, 0x19, 0x22, 0x0a, 0x11, 0x12, 0x1f, 0x14, 0x1a, 0x16, 0x17].map((id) => sensorHeader(id)), sensorHeader(0x02, 0x7e)];
  return { headers, records: recs };
}
