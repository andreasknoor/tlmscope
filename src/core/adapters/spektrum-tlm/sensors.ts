import type { ChannelId, Unit } from "../../model/types.ts";
import { MAX_COUNT } from "./counters.ts";
import { isAddressed } from "./ids.ts";
import { bcdLe, i16be, i16le, i8, u16be, u16le, u32le } from "./bytes.ts";

/**
 * Spektrum X-Bus sensor packets (16 bytes: byte 0 = sensor id, byte 1 = secondary id).
 * Each definition decodes one packet into fields. A field with `channel` feeds that
 * canonical channel; every field also shows up in the data inventory.
 *
 * Sources: Spektrum "spektrumTelemetrySensors.h" structure layouts, checked against
 * the sample logs. Anything marked unverified is a reading of the bytes, not a spec.
 */
export interface Field {
  name: string;
  unit: Unit | string;
  value: number | null;
  channel?: ChannelId;
  /** Cumulative device counter; converted to counts since session start. */
  counter?: boolean;
  /** Value is an index for a categorical channel. */
  categorical?: boolean;
  /** A separate sensor's reading of a value other sensors measure too: used as `fallback.ts` decides. */
  fallback?: boolean;
}

export interface SensorDef {
  label: string;
  understood: "full" | "partial" | "none";
  note?: string;
  decode(p: Uint8Array): Field[];
}

const none16 = (v: number, scale: number) => (v === 0xffff ? null : v * scale);
const none8 = (v: number, scale: number) => (v === 0xff ? null : v * scale);
/** Counters: 0xFFFF, 0xFFFE, 0x8000 and 0x7FFF mean no data; nothing near them is a believable count. */
const count16 = (v: number) => (v >= MAX_COUNT ? null : v);
/** ESC temperatures in 0.1 °C. Above 250 °C it is a no-data value (0xFFFF, 0xFF7F …). */
const escTemp = (v: number) => (v > 2500 ? null : r(v * 0.1));
/** Voltages of a device that is powered by them: 0 means not measured. */
const positive = (v: number | null) => (v === 0 ? null : v);
const r = (v: number | null, d = 3) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

const SWITCHES = ["A", "B", "C", "D", "E", "F", "G", "H"];

/** Stream key: sensor id, plus the message type for Smart Battery packets. */
export function streamKey(p: Uint8Array): string {
  const id = p[0];
  const k = "0x" + id.toString(16).padStart(2, "0");
  if (id === 0x42) return `${k}/0x${(p[2] & 0xf0).toString(16).padStart(2, "0")}`;
  if (id === 0x7a) return `${k}/${p[1]}`;
  if (id === REMOTE_ID) return `${k}/0x${p[1].toString(16).padStart(2, "0")}`;
  return k;
}

/** Remote ID module (Spektrum SkyID): forwards its GPS packets with this id. */
const REMOTE_ID = 0x27;

/** Fewest packets from one address before it counts as a sensor and not as damage. */
const MIN_MOVED = 20;

/**
 * Sensors can be moved to another bus address. Then byte 0 is only the address and byte 1 the device type
 * (0 means byte 0 is the type). Returns the address/type pairs of a session that are real sensors: enough packets, the
 * usual pair for that address, and the only source of that type (two sensors must not end up in one channel).
 */
export function movedSensors(data: Uint8Array, packetOffsets: number[]): Set<number> {
  const pairs = new Map<number, number>();
  const perAddress = new Map<number, number>();
  for (const o of packetOffsets) {
    const pair = (data[o] << 8) | data[o + 1];
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
    perAddress.set(data[o], (perAddress.get(data[o]) ?? 0) + 1);
  }
  const perType = new Map<number, number[]>();
  for (const [pair, n] of pairs) {
    const address = pair >> 8;
    const type = pair & 0xff;
    if (address === REMOTE_ID || !isAddressed(address, type) || n < MIN_MOVED || n < perAddress.get(address)! / 2) continue;
    perType.set(type, [...(perType.get(type) ?? []), pair]);
  }
  const moved = new Set<number>();
  for (const [type, list] of perType) {
    if (list.length === 1 && (pairs.get(type << 8) ?? 0) < MIN_MOVED) moved.add(list[0]);
  }
  return moved;
}

/**
 * A packet from a moved sensor as the normal packet (a copy, byte 0 the type and byte 1 zero), so it decodes
 * like any other. A Remote ID module forwards its GPS packets this way (0x27 with 0x16 or 0x17). A short
 * altitude-zero record holds 8 bytes; what follows in the file belongs to the next record and is cleared.
 */
export function unwrapPacket(p: Uint8Array, moved?: Set<number>): Uint8Array {
  if (p[0] === ALT_ZERO) {
    const q = new Uint8Array(PACKET_SIZE);
    q.set(p.subarray(0, 8));
    return q;
  }
  if (!(p[0] === REMOTE_ID && (p[1] === 0x16 || p[1] === 0x17)) && !moved?.has((p[0] << 8) | p[1])) return p;
  const q = new Uint8Array(p);
  q[0] = p[1];
  q[1] = 0;
  return q;
}
const ALT_ZERO = 0x7b;
const PACKET_SIZE = 16;

export const SENSORS: Record<string, SensorDef> = {
  "0x20": {
    label: "ESC (Smart ESC, e.g. Avian)",
    understood: "full",
    decode: (p) => [
      { name: "Motor speed (electrical)", unit: "1/min", value: none16(u16be(p, 2), 10), channel: "rpm_electrical" },
      { name: "Input voltage", unit: "V", value: positive(r(none16(u16be(p, 4), 0.01))), channel: "pack_voltage" },
      { name: "Controller temperature", unit: "°C", value: escTemp(u16be(p, 6)), channel: "temperature.esc" },
      { name: "Motor current", unit: "A", value: r(none16(u16be(p, 8), 0.01)), channel: "motor_current" },
      { name: "BEC temperature", unit: "°C", value: escTemp(u16be(p, 10)), channel: "temperature.bec" },
      { name: "BEC current", unit: "A", value: r(none8(p[12], 0.1)), channel: "bec_current" },
      { name: "BEC voltage", unit: "V", value: positive(r(none8(p[13], 0.05))), channel: "bec_voltage" },
      { name: "Throttle", unit: "%", value: none8(p[14], 0.5), channel: "throttle_output" },
      { name: "Power output", unit: "%", value: none8(p[15], 0.5), channel: "power_output" },
    ],
  },
  "0x40": {
    label: "Vario",
    understood: "full",
    decode: (p) => {
      const v = (o: number) => i16be(p, o) / 10;
      return [
        { name: "Altitude", unit: "m", value: v(2), channel: "altitude" },
        { name: "Climb rate 0.25 s", unit: "m/s", value: v(4), channel: "climb_rate.0_25s" },
        { name: "Climb rate 0.5 s", unit: "m/s", value: v(6), channel: "climb_rate.0_5s" },
        { name: "Climb rate 1.0 s", unit: "m/s", value: v(8), channel: "climb_rate" },
        { name: "Climb rate 1.5 s", unit: "m/s", value: v(10), channel: "climb_rate.1_5s" },
        { name: "Climb rate 2.0 s", unit: "m/s", value: v(12), channel: "climb_rate.2_0s" },
        { name: "Climb rate 3.0 s", unit: "m/s", value: v(14), channel: "climb_rate.3_0s" },
      ];
    },
  },
  "0x7f": {
    label: "Flight log (link quality)",
    understood: "full",
    note: "Counters are cumulative since receiver power-up; channels hold counts since session start. Some receivers fill the counters with the last packet of another sensor; counters that go down again are left out.",
    decode: (p) => decodeFlightLog(p),
  },
  "0xff": {
    label: "Flight log (link quality, id 0xFF)",
    understood: "full",
    note: "The flight log (0x7F) with the short-range bit (0x80) set: it comes from a short-range telemetry link. Same layout as 0x7F. Some receivers (seen: AR631) send it instead of 0x7F, about 10 times per second, with only the main receiver (A) filled in; the counters only go up and the receiver voltage is steady. It feeds the link quality only when the session has no 0x7F: next to 0x7F it turns up once or twice per session with counters that do not match.",
    decode: (p) => decodeFlightLog(p),
  },
  "0x7e": {
    label: "RPM / signal",
    understood: "partial",
    note: "Offsets 8 and 9: each below −1 is dBm, above 0 percent, 0 or −1 no data. Newer receivers send dBm and percent, older ones the dBm of two antennas. −128 dBm (0x80) with 0 % turns up a few times per flight on some receivers and means no value. Offset 14: bits 0–14 are the receiver's time since power-on in seconds (checked: it keeps pace with the timestamps), bit 15 marks a fast boot, 0 means no data.",
    decode: (p) => decodeRpm(p),
  },
  "0xfe": {
    label: "RPM / signal (id 0xFE)",
    understood: "partial",
    note: "The RPM packet (0x7E) with the short-range bit (0x80) set: it comes from a short-range telemetry link. Feeds channels only when the session has no 0x7E.",
    decode: (p) => decodeRpm(p),
  },
  "0x14": {
    label: "G-meter",
    understood: "full",
    decode: (p) => {
      const g = (o: number) => i16be(p, o) / 100;
      return [
        { name: "G x", unit: "g", value: g(2), channel: "accel.x" },
        { name: "G y", unit: "g", value: g(4), channel: "accel.y" },
        { name: "G z", unit: "g", value: g(6), channel: "accel.z" },
        { name: "Max g x", unit: "g", value: g(8), channel: "accel.max_x" },
        { name: "Max g y", unit: "g", value: g(10), channel: "accel.max_y" },
        { name: "Max g z", unit: "g", value: g(12), channel: "accel.max_z" },
        { name: "Min g z", unit: "g", value: g(14), channel: "accel.min_z" },
      ];
    },
  },
  "0x1a": {
    label: "Gyro",
    understood: "full",
    note: "Axes mapped as x = roll, y = pitch, z = yaw. Checked on the sample flights: y is positive in every turn, z gives the direction. Checked on the ground by tilting the model by hand (AR8360T+): right wing down, nose up and nose right are positive.",
    decode: (p) => {
      const w = (o: number) => i16be(p, o) / 10;
      return [
        { name: "Rate x (roll)", unit: "°/s", value: w(2), channel: "rotation_rate.roll" },
        { name: "Rate y (pitch)", unit: "°/s", value: w(4), channel: "rotation_rate.pitch" },
        { name: "Rate z (yaw)", unit: "°/s", value: w(6), channel: "rotation_rate.yaw" },
        { name: "Max rate x", unit: "°/s", value: w(8), channel: "rotation_rate.max_roll" },
        { name: "Max rate y", unit: "°/s", value: w(10), channel: "rotation_rate.max_pitch" },
        { name: "Max rate z", unit: "°/s", value: w(12), channel: "rotation_rate.max_yaw" },
      ];
    },
  },
  "0x05": {
    label: "Flight controller status (AS3X / SAFE)",
    understood: "partial",
    note: "Byte 4 is 0x80 + the receiver flight mode (0 = FM1, 1 = FM2, 2 = FM3); checked against the flight mode switch, it follows the switch within half a second. Byte 2 is a bit field of the functions set up for that flight mode: bit 0 = AS3X, bit 1 = SAFE, bit 2 = heading hold (1 = AS3X, 3 = AS3X with SAFE self-levelling, 5 = AS3X with heading hold, 0 = stabilization off; every value checked against known receiver setups). Heading hold shows as set up even when its gain is turned down. Byte 3 is 0 for a few seconds after power-up, then 2; meanwhile byte 4 is 0xBE, not a flight mode. Byte 5 cycles 0x80–0x82 like a page number. Pages 0x81 and 0x82 stay the same within a flight mode and change with it (settings per mode, not decoded). Page 0x80 holds the current AS3X gains for roll, pitch and yaw (bytes 6–8): checked against a gain knob, they go from 0 at one end to the set-up gains (40/50/60) at the other; without a gain knob they stay the same for the whole flight. Page 0x82 is most likely the SAFE angle limits: a SAFE mode set up with a 30° climb limit showed 45, 45, 30, 30 there (order of the axes not verified). Page 0x81 is not understood.",
    decode: (p) => [
      { name: "Flight mode", unit: "", value: p[4] >= 0x80 && p[4] < 0x90 ? p[4] - 0x80 : null, channel: "flight_mode", categorical: true },
      { name: "Active functions (byte 2)", unit: "", value: p[2], channel: "stabilization", categorical: true },
      { name: "Byte 3", unit: "", value: p[3] },
      { name: "Page (byte 5)", unit: "", value: p[5] },
      { name: "Page value 1", unit: "", value: p[6] },
      { name: "Page value 2", unit: "", value: p[7] },
      { name: "Page value 3", unit: "", value: p[8] },
      { name: "Page value 4", unit: "", value: p[9] },
      ...(["roll", "pitch", "yaw"] as const).map((axis, k) => ({
        name: `AS3X gain ${axis} (page 0x80)`, unit: "",
        value: p[5] === 0x80 && p[4] >= 0x80 && p[4] < 0x90 ? p[6 + k] : null, channel: `as3x_gain.${axis}`,
      })),
    ],
  },
  "0x42/0x00": {
    label: "Smart battery · live values",
    understood: "partial",
    note: "Little-endian. Fields often arrive partly filled; current and used mAh are sparse and not used. Cell fields are 0 or 0xFFFF without data (0xFFFF would read as 65.535 V).",
    decode: (p) => {
      const cell = (v: number) => (v === 0 || v === 0xffff ? null : v / 1000);
      const vmin = cell(u16le(p, 10));
      const vmax = cell(u16le(p, 12));
      const cellsValid = vmin !== null && vmax !== null;
      const cur = u32le(p, 4);
      const mah = u16le(p, 8);
      return [
        { name: "Battery temperature", unit: "°C", value: cellsValid ? i8(p, 3) : null, channel: "temperature.battery" },
        { name: "Current (unreliable)", unit: "A", value: cur === 0xffffffff ? null : cur / 1000 },
        { name: "Used (unreliable)", unit: "mAh", value: mah === 0xffff ? null : mah },
        { name: "Lowest cell", unit: "V", value: vmin, channel: "cell_voltage_min" },
        { name: "Highest cell", unit: "V", value: vmax, channel: "cell_voltage_max" },
      ];
    },
  },
  "0x42/0x10": {
    label: "Smart battery · cells 1–6",
    understood: "full",
    decode: (p) => {
      const cells = [0, 1, 2, 3, 4, 5].map((k) => u16le(p, 4 + 2 * k));
      const anyCell = cells.some((c) => c !== 0 && c !== 0xffff);
      return [
        { name: "Battery temperature", unit: "°C", value: anyCell ? i8(p, 3) : null, channel: "temperature.battery" },
        ...cells.map((c, k): Field => ({
          name: `Cell ${k + 1}`, unit: "V", value: c === 0 || c === 0xffff ? null : c / 1000, channel: `cell_voltage.${k + 1}`,
        })),
      ];
    },
  },
  "0x42/0x80": {
    label: "Smart battery · identity",
    understood: "full",
    decode: (p) => {
      const ok = p[3] !== 0 && p[8] !== 0 && p[15] !== 0;
      return [
        { name: "Chemistry (1 = LiPo)", unit: "", value: ok ? p[3] : null },
        { name: "Cells", unit: "", value: ok ? p[4] : null },
        { name: "Manufacturer", unit: "", value: ok ? p[5] : null },
        { name: "Charge cycles", unit: "", value: ok ? u16le(p, 6) : null },
      ];
    },
  },
  "0x42/0x90": {
    label: "Smart battery · limits",
    understood: "full",
    decode: (p) => {
      const ok = p.subarray(4).some((x) => x !== 0);
      const v = (x: number) => (ok ? x : null);
      return [
        { name: "Capacity", unit: "mAh", value: v(u16le(p, 4)) },
        { name: "Discharge rating (0.1 C units, unverified)", unit: "C", value: v(u16le(p, 6) / 10) },
        { name: "Empty, hard limit", unit: "V", value: v(u16le(p, 8) / 1000) },
        { name: "Empty, 0 % charge", unit: "V", value: v(u16le(p, 10) / 1000) },
        { name: "Full", unit: "V", value: v(u16le(p, 12) / 1000) },
        { name: "Min temperature", unit: "°C", value: v(i8(p, 14)) },
        { name: "Max temperature", unit: "°C", value: v(i8(p, 15)) },
      ];
    },
  },
  "0x0c": {
    label: "Text generator",
    understood: "full",
    note: "Byte 2 = line number, 13 ASCII characters. Here: the Avian ESC programming-menu text.",
    decode: (p) => [{ name: "Line", unit: "", value: p[2] }],
  },
  "0x7c": {
    label: "Clock",
    understood: "full",
    note: "Bytes 8–15: Unix time (seconds, little-endian, 64 bits; the upper half is zero until 2106) once per session.",
    decode: (p) => [{ name: "Start time (Unix)", unit: "s", value: u32le(p, 8) }],
  },
  "0x16": {
    label: "GPS location",
    understood: "full",
    note: "Little-endian BCD as in the specification. Checked against a real GPS log (Supra Fly, 2025/26): positions, course and HDOP are consistent. The altitude depends on the GPS module: in that log it equals the vario height (relative to the take-off spot) to 0.1 m; in logs from another GPS without a vario it is absolute (the same ground level of about 40–50 m at one field over several days, settling for about a minute after the first fix). The negative-altitude flag (bit 7 of byte 15) can be wrong: in one flight it was set from the first fix on, so the model would have flown below the ground. Remote ID modules (Spektrum SkyID) send the same packet as 0x27 with 0x16 in byte 1; it is read the same way (checked against a KML track made from such a log: same positions within the 0.2 m rounding of the KML).",
    decode: (p) => decodeGpsLoc(p),
  },
  "0x17": {
    label: "GPS status",
    understood: "full",
    note: "Little-endian BCD as in the specification. Checked against a real GPS log: the ground speed (knots) matches the distance between positions. Records that are all zero carry no data. Remote ID modules (Spektrum SkyID) send it as 0x27 with 0x17 in byte 1.",
    decode: (p) => decodeGpsStat(p),
  },
  "0x7a/1": {
    label: "Transmitter stick positions",
    understood: "partial",
    note: "Only in AutoLog files. Signed 12-bit values (−2047…2047), little-endian, 5 to 35 per second depending on the log. Offset 4 is the throttle stick (matches the ESC throttle on several models and receivers, r up to 1.0). In flight, offset 6 follows the pitch rate (elevator), offset 8 the roll rate (aileron) and offset 10 the yaw rate (rudder), checked on several models. The values reach ±2047 with low rates as well, so they are the stick positions before dual rates and expo. The sign against the gyro differs between installations (opposite on two receivers of the same type), so stick directions cannot be taken from the gyro. Offsets 2, 12 and 14 are analog controls (knobs or levers): they jitter by a few units like a potentiometer and sit anywhere in the range. On some transmitters 12 and 14 stay at 0 or −2047; in other logs offset 12 is moved in steps during the flight. Receiver channels such as a flight mode channel are not in this packet.",
    decode: (p) => {
      const v = (o: number) => (((p[o] | (p[o + 1] << 8)) << 16) >> 16);
      return [
        { name: "Knob or slider? @2", unit: "", value: v(2), channel: "raw:spektrum.0x7a.@2" },
        { name: "Throttle stick", unit: "%", value: Math.round(((v(4) + 2047) / 4094) * 1000) / 10, channel: "throttle_command" },
        { name: "Elevator stick @6", unit: "", value: v(6), channel: "stick.elevator" },
        { name: "Aileron stick @8", unit: "", value: v(8), channel: "stick.aileron" },
        { name: "Rudder stick @10", unit: "", value: v(10), channel: "stick.rudder" },
        { name: "Value @12", unit: "", value: v(12) },
        { name: "Value @14", unit: "", value: v(14) },
      ];
    },
  },
  "0x7a/0": {
    label: "Transmitter status bits",
    understood: "partial",
    note: "Only in AutoLog files, alternating with the stick positions. Bytes 2–3 are a 16-bit field (little-endian) of eight two-bit switch positions (0, 1, 2), changing only when a switch is moved. The fields are switches A to H in order (bits 0–1 = A … bits 14–15 = H), with the value equal to the switch position: checked for A (retracts), B and C (against the flight mode the receiver reports) and H; D to G follow from the order. Same layout on an NX8+ and an iX14. Bit 14 is switch H in position 1, the throttle hold on the transmitters seen (checked against the ESC: the motor never ran with it set); which switch is the throttle hold is a setup choice.",
    decode: (p) => [
      { name: "Byte 2", unit: "", value: p[2] },
      { name: "Byte 3", unit: "", value: p[3] },
      ...SWITCHES.map((sw, k) => ({ name: `Switch ${sw}`, unit: "", value: ((p[2] | (p[3] << 8)) >> (2 * k)) & 3 })),
      { name: "Throttle hold (bit 14)", unit: "", value: (p[3] >> 6) & 1 },
    ],
  },
  "0x7b": {
    label: "Altitude zero set",
    understood: "full",
    note: "Written when the pilot sets the height to zero at the transmitter. Bytes 4–7: the height that counts as zero from then on (signed, little-endian, 0.1 m; it equals the vario height at that moment). The recorded heights themselves do not change.",
    decode: (p) => [{ name: "Height set as zero", unit: "m", value: (p[4] | (p[5] << 8) | (p[6] << 16) | (p[7] << 24)) / 10 }],
  },
  "0x03": {
    label: "Current sensor",
    understood: "full",
    note: "Signed, big-endian, 0.196791 A per count. Agrees with the motor controller and with the flight pack sensor (0x34) where a log has both. Some receivers send a constant 5 counts with nothing connected.",
    decode: (p) => [{ name: "Current", unit: "A", value: r(i16be(p, 2) * 0.196791, 2), channel: "motor_current", fallback: true }],
  },
  "0x0a": {
    label: "PowerBox",
    understood: "full",
    note: "Big-endian. Two batteries: voltage (0.01 V) and charge used (mAh). Some other devices send their battery in this packet too. The voltage agrees with the receiver's voltage input in most logs that have both. The charge is near that of the current sensors in some logs and far from it in others. Byte 15: alarms (bits 0–1 voltage, 2–3 capacity).",
    decode: (p) => [
      ...[1, 2].flatMap((k) => {
        const volts = u16be(p, 2 * k);
        const mah = u16be(p, 4 + 2 * k);
        return [
          { name: `Voltage ${k}`, unit: "V", value: volts >= 100 && volts < 10000 ? r(volts / 100) : null, channel: `powerbox.voltage.${k}`, fallback: true },
          { name: `Charge used ${k}`, unit: "mAh", value: mah >= 65_000 ? null : mah, channel: `powerbox.consumed.${k}`, fallback: true },
        ];
      }),
      { name: "Alarms (byte 15)", unit: "", value: p[15] },
    ],
  },
  "0x15": {
    label: "Turbine (JetCat)",
    understood: "partial",
    note: "Decimal digits (BCD), low byte first. Speed, exhaust temperature and battery voltage are plausible on several turbines, and the speed follows the fuel flow. Byte 2 is the state of the control unit (the meaning depends on its maker), byte 14 the reason of the last stop.",
    decode: (p) => {
      const bcd = (o: number, n: number, scale = 1) => { const v = bcdLe(p, o, n); return v === null ? null : r(v * scale); };
      return [
        { name: "State (byte 2)", unit: "", value: p[2] },
        { name: "Turbine throttle", unit: "%", value: bcd(3, 1), channel: "turbine.throttle", fallback: true },
        { name: "Control unit battery", unit: "V", value: positive(bcd(4, 2, 0.01)), channel: "turbine.voltage", fallback: true },
        { name: "Pump voltage", unit: "V", value: bcd(6, 2, 0.01), channel: "turbine.pump_voltage", fallback: true },
        { name: "Turbine speed", unit: "1/min", value: bcd(8, 4), channel: "turbine.rpm", fallback: true },
        { name: "Exhaust temperature", unit: "°C", value: bcd(12, 2), channel: "turbine.egt", fallback: true },
        { name: "Reason of last stop (byte 14)", unit: "", value: p[14] },
      ];
    },
  },
  "0x19": {
    label: "Turbine (JetCat), second message",
    understood: "full",
    note: "Decimal digits (BCD), low byte first. The fuel left falls by as much as the fuel flow adds up to. Below zero the tank value wraps to 65535 and is left out.",
    decode: (p) => {
      const left = bcdLe(p, 4, 4);
      const flow = bcdLe(p, 2, 2);
      return [
        { name: "Turbine fuel flow", unit: "ml/min", value: flow === null || flow > 5000 ? null : flow, channel: "turbine.fuel_flow", fallback: true },
        { name: "Fuel left", unit: "ml", value: left === null || left > 60_000 ? null : left, channel: "fuel.left", fallback: true },
        { name: "Control unit battery charge", unit: "%", value: bcdLe(p, 8, 1) },
      ];
    },
  },
  "0x1f": {
    label: "AS3X gains (legacy)",
    understood: "full",
    note: "Bytes 2–4: set-up gains, 5–7: heading hold gains, 8–10: the gains in use now, for roll, pitch and yaw. The gains in use stay within the set-up or heading hold gains in nearly all packets. Byte 11: flight mode (bits 0–1) when bit 7 is set. The bytes after it are not used.",
    decode: (p) => [
      ...(["roll", "pitch", "yaw"] as const).flatMap((axis, k) => [
        { name: `Set-up gain ${axis}`, unit: "", value: p[2 + k] },
        { name: `Heading hold gain ${axis}`, unit: "", value: p[5 + k] },
        { name: `Gain in use ${axis}`, unit: "", value: p[8 + k] > 200 ? null : p[8 + k], channel: `as3x_gain.${axis}`, fallback: true },
      ]),
      { name: "Flight mode (byte 11)", unit: "", value: p[11] & 0x80 && p[11] !== 0xff ? p[11] & 3 : null },
    ],
  },
  "0x22": {
    label: "Fuel flow",
    understood: "full",
    note: "Little-endian, two tanks: fuel used (0.1 ml), flow (0.01 ml/min), temperature (0.1 °C). In some logs the fuel used matches the flow added up over time, in others the two differ clearly.",
    decode: (p) => [["A", 2], ["B", 8]].flatMap(([n, o]) => {
      const at = o as number;
      const v = (k: number, scale: number) => r(none16(u16le(p, at + k), scale));
      const id = (n as string).toLowerCase();
      return [
        { name: `Fuel used ${n}`, unit: "ml", value: v(0, 0.1), channel: `fuel.used.${id}`, fallback: true },
        { name: `Fuel flow ${n}`, unit: "ml/min", value: v(2, 0.01), channel: `fuel.flow.${id}`, fallback: true },
        { name: `Temperature ${n}`, unit: "°C", value: v(4, 0.1) },
      ];
    }),
  },
  "0x11": {
    label: "Airspeed sensor",
    understood: "partial",
    note: "Big-endian, 1 km/h. Not confirmed yet: in two logs with GPS it follows the ground speed only roughly (wind and pitot errors count too). Shown, not rated.",
    decode: (p) => [
      { name: "Airspeed", unit: "m/s", value: u16be(p, 2) > 500 ? null : r(u16be(p, 2) / 3.6), channel: "airspeed", fallback: true },
      { name: "Highest airspeed", unit: "m/s", value: u16be(p, 4) > 500 ? null : r(u16be(p, 4) / 3.6) },
    ],
  },
  "0x12": {
    label: "Altitude sensor",
    understood: "full",
    note: "Signed, big-endian, 0.1 m. Agrees with the vario (0x40) where a log has both. Feeds the height only when the session has no vario.",
    decode: (p) => {
      const h = (o: number) => (Math.abs(i16be(p, o)) >= 0x7fff ? null : r(i16be(p, o) / 10));
      return [
        { name: "Height", unit: "m", value: h(2), channel: "altitude", fallback: true },
        { name: "Highest height", unit: "m", value: h(4) },
      ];
    },
  },
  "0x18": {
    label: "Receiver pack current and charge",
    understood: "full",
    note: "Little-endian. The voltages match the receiver's own reading, the charge matches the current added up over time.",
    decode: (p) => [["A", 2, 0], ["B", 8, 4]].flatMap(([n, o, shift]) => {
      const amps = i16le(p, o as number);
      const none = amps === 0x7fff || amps === -1;
      return [
        { name: `Current ${n}`, unit: "A", value: none ? null : r(amps / 100) },
        { name: `Charge used ${n}`, unit: "mAh", value: none ? null : r((u16le(p, (o as number) + 2) + (((p[15] >> (shift as number)) & 0xf) << 16)) / 10) },
        { name: `Voltage ${n}`, unit: "V", value: none || u16le(p, (o as number) + 4) === 0xffff ? null : r(u16le(p, (o as number) + 4) / 100) },
      ];
    }),
  },
  "0x34": {
    label: "Flight pack current and charge",
    understood: "full",
    note: "Little-endian. The current agrees with the motor controller, the charge with the current added up over time. The charge starts again now and then, so the app adds up the current itself.",
    decode: (p) => [["A", 2], ["B", 8]].flatMap(([n, o]) => {
      const at = o as number;
      const v = (k: number) => (i16le(p, k) === 0x7fff || i16le(p, k) === -1 ? null : i16le(p, k));
      const tenth = (x: number | null) => (x === null ? null : r(x / 10));
      const temp = tenth(v(at + 4));
      return [
        { name: `Current ${n}`, unit: "A", value: tenth(v(at)), ...(n === "A" ? { channel: "motor_current", fallback: true } : {}) },
        { name: `Charge used ${n}`, unit: "mAh", value: v(at + 2) },
        { name: `Temperature ${n}`, unit: "°C", value: temp !== null && temp > 0 && temp <= 150 ? temp : null },
      ];
    }),
  },
  "0x3a": {
    label: "LiPo monitor, 6 cells",
    understood: "partial",
    note: "Little-endian, 0.01 V per cell. Not confirmed yet: seen on one model only, so the cells are listed here but not rated.",
    decode: (p) => [
      ...[1, 2, 3, 4, 5, 6].map((k) => {
        const c = u16le(p, 2 * k);
        return { name: `Cell ${k}`, unit: "V", value: c === 0 || c > 500 ? null : c / 100 };
      }),
    ],
  },
  "0x00": { label: "Empty slot", understood: "none", note: "No sensor id. Mostly zeros; some records carry fragments of other packets.", decode: () => [] },
};

/** RPM packet (0x7E, and 0xFE from short-range telemetry). */
function decodeRpm(p: Uint8Array): Field[] {
  // Each byte on its own: below −1 = dBm, above 0 = percent, 0 and −1 = no data. −128 comes with 0 % and means no data too.
  const a = i8(p, 8);
  const b = i8(p, 9);
  const dbm = (v: number) => (v < -1 && v > -128 ? v : null);
  const pct = (v: number) => (v > 0 && v <= 100 ? v : null);
  const temp = i16be(p, 6);
  const pulse = u16be(p, 2);
  const volts = u16be(p, 4);
  const uptime = u16be(p, 14);
  return [
    { name: "Signal", unit: "dBm", value: dbm(a), channel: "signal_dbm" },
    { name: "Signal quality", unit: "%", value: pct(b) ?? pct(a), channel: "signal_quality" },
    { name: "Signal, second antenna", unit: "dBm", value: dbm(b) },
    { name: "Pulse time", unit: "µs", value: none16(u16be(p, 2), 1) },
    // Nothing turning: the sensor sends its time-out, about 22 or 60 ms.
    { name: "Speed sensor", unit: "1/min", value: pulse >= 100 && pulse < 60000 && !(pulse >= 22000 && pulse <= 22300) ? Math.round(6e7 / pulse) : null, channel: "rpm_sensor", fallback: true },
    { name: "Voltage", unit: "V", value: volts > 0 && volts < 10000 ? r(volts / 100) : null, channel: "external_voltage", fallback: true },
    // °F in the log. An open input reads far below zero (−115 °F, −46 °F …).
    { name: "Temperature", unit: "°C", value: temp > -22 && temp <= 1112 && temp !== -1 ? r((temp - 32) / 1.8, 1) : null, channel: "temperature.external", fallback: true },
    { name: "Receiver uptime", unit: "s", value: uptime === 0 ? null : uptime & 0x7fff, channel: "raw:spektrum.0x7e.u16@14" },
    { name: "Restarted in flight (fast boot)", unit: "", value: uptime === 0 ? null : uptime >> 15 },
  ];
}

/** Flight log layout (0x7F, and 0xFF from some receivers). Big-endian, 0xFFFF = no data. */
function decodeFlightLog(p: Uint8Array): Field[] {
  return [
    { name: "Fades A", unit: "count", value: count16(u16be(p, 2)), channel: "fades.a", counter: true },
    { name: "Fades B", unit: "count", value: count16(u16be(p, 4)), channel: "fades.b", counter: true },
    { name: "Fades L", unit: "count", value: count16(u16be(p, 6)), channel: "fades.l", counter: true },
    { name: "Fades R", unit: "count", value: count16(u16be(p, 8)), channel: "fades.r", counter: true },
    { name: "Frame losses", unit: "count", value: count16(u16be(p, 10)), channel: "frame_losses", counter: true },
    { name: "Holds", unit: "count", value: count16(u16be(p, 12)), channel: "holds", counter: true },
    // A receiver that sends cannot be at 0 V: simulator dongles (WS3000) send 0 for "no reading".
    { name: "Receiver voltage", unit: "V", value: u16be(p, 14) === 0 ? null : r(none16(u16be(p, 14), 0.01)), channel: "rx_voltage" },
  ];
}

/** Labels for sensors we know by name but do not decode. */
export const KNOWN_UNDECODED: Record<string, string> = {
  "0x01": "Voltage sensor",
  "0x02": "Temperature sensor",
  "0x0b": "Lap timer",
  "0x0d": "Video transmitter",
  "0x1b": "Attitude and compass",
  "0x24": "Alpha6 stabilizer",
  "0x26": "GPS, binary format",
  "0x36": "Digital inputs and tank pressure",
  "0x3f": "LiPo monitor, 14 cells",
  "0x43": "Receiver Smart battery",
  "0x50": "User-defined sensor",
  "0x59": "Multi-cylinder temperature",
  "0x6b": "Unknown 0x6b",
  "0x76": "Unknown 0x76",
  "0x27/0x27": "Remote ID module text (probably its ID)",
};

/** GPS flags, byte 15 of 0x16. */
export const GPS_FLAG = { NORTH: 1, EAST: 2, LON_OVER_99: 4, FIX_VALID: 8, DATA_RECEIVED: 16, FIX_3D: 32, NEGATIVE_ALT: 128 } as const;

/** BCD "DDMM.MMMM" (8 digits) to decimal degrees; null for minutes of 60 or more (damaged data). */
function bcdDegrees(v: number | null): number | null {
  if (v === null) return null;
  const deg = Math.floor(v / 1_000_000);
  const minutes = (v % 1_000_000) / 10_000;
  return minutes >= 60 ? null : deg + minutes / 60;
}

export function decodeGpsLoc(p: Uint8Array): Field[] {
  const flags = p[15];
  const altLow = bcdLe(p, 2, 2);
  let lat = bcdDegrees(bcdLe(p, 4, 4));
  let lon = bcdDegrees(bcdLe(p, 8, 4));
  if (lat !== null && !(flags & GPS_FLAG.NORTH)) lat = -lat;
  if (lon !== null) {
    if (flags & GPS_FLAG.LON_OVER_99) lon += 100;
    if (!(flags & GPS_FLAG.EAST)) lon = -lon;
  }
  // A position off the globe is damaged data; it would also break the map.
  const onGlobe = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  if (!onGlobe) lat = lon = null;
  const fix = (flags & GPS_FLAG.FIX_VALID) !== 0 && onGlobe;
  const course = bcdLe(p, 12, 2);
  const hdop = bcdLe(p, 14, 1);
  return [
    { name: "Latitude", unit: "°", value: fix ? lat : null, channel: "gps.lat" },
    { name: "Longitude", unit: "°", value: fix ? lon : null, channel: "gps.lon" },
    { name: "Altitude, low part", unit: "m", value: altLow === null ? null : altLow / 10 },
    { name: "Course", unit: "°", value: fix && course !== null ? course / 10 : null, channel: "heading" },
    { name: "HDOP", unit: "", value: hdop === null ? null : hdop / 10, channel: "gps.hdop" },
    { name: "Fix (0 none, 1 2D, 2 3D)", unit: "", value: fix ? (flags & GPS_FLAG.FIX_3D ? 2 : 1) : 0, channel: "gps.fix", categorical: true },
    { name: "Flags", unit: "", value: flags },
  ];
}

export function decodeGpsStat(p: Uint8Array): Field[] {
  const speedKnots = bcdLe(p, 2, 2);
  const utc = bcdLe(p, 4, 4);
  const sats = bcdLe(p, 8, 1);
  const altHigh = bcdLe(p, 9, 1);
  return [
    { name: "Ground speed", unit: "m/s", value: speedKnots === null ? null : r((speedKnots / 10) * 0.514444), channel: "ground_speed" },
    { name: "UTC time (HHMMSS.S)", unit: "", value: utc === null ? null : utc / 10 },
    { name: "Satellites", unit: "count", value: sats, channel: "gps.satellites" },
    { name: "Altitude, thousands", unit: "km", value: altHigh },
  ];
}

export const GPS_FIX_CATEGORIES = ["No fix", "2D fix", "3D fix"];
