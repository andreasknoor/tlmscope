/**
 * X-Bus device types from Spektrum's public-domain "spektrumTelemetrySensors.h"
 * (github.com/SpektrumRC/SpektrumDocumentation), plus a few only seen in logs.
 */
export const DEVICE_NAMES: Record<number, string> = {
  0x00: "No data", 0x01: "Voltage", 0x02: "Temperature", 0x03: "Current", 0x05: "Flight controller status",
  0x0a: "PowerBox", 0x0b: "Lap timer", 0x0c: "Text generator", 0x0d: "Video transmitter", 0x11: "Airspeed",
  0x12: "Altitude", 0x14: "G-meter", 0x15: "Turbine (JetCat)", 0x16: "GPS location", 0x17: "GPS status",
  0x18: "Receiver pack current and charge", 0x19: "Turbine (JetCat), second message", 0x1a: "Gyro",
  0x1b: "Attitude and compass", 0x1c: "Surface tilt", 0x1e: "AS6X gains", 0x1f: "AS3X gains (legacy)",
  0x20: "ESC", 0x22: "Fuel flow", 0x24: "Alpha6 stabilizer", 0x26: "GPS, binary", 0x27: "Remote ID",
  0x34: "Flight pack current and charge", 0x36: "Digital inputs and tank pressure", 0x38: "Strain gauge",
  0x3a: "LiPo monitor, 6 cells", 0x3f: "LiPo monitor, 14 cells", 0x40: "Vario", 0x42: "Smart battery",
  0x43: "Smart battery (receiver)", 0x50: "User-defined (16-bit values)", 0x52: "User-defined (16/32-bit values)",
  0x54: "User-defined (16/32-bit signed values)", 0x56: "User-defined (16/32-bit unsigned values)",
  0x59: "Multi-cylinder temperature", 0x5a: "Multi-engine temperature and rpm", 0x60: "V-Speak", 0x61: "Smoke-EL",
  0x62: "Crossfire", 0x66: "External RF", 0x71: "External RF link status", 0x7a: "Transmitter inputs",
  0x7b: "Altitude zero set", 0x7c: "Clock", 0x7e: "RPM / signal", 0x7f: "Flight log",
};

/** Seen in real logs, but "do not use" or missing in the header file. */
const UNDOCUMENTED = [0x6b, 0x76];

/** Set in the id when the data comes from a short-range telemetry module (0xFE = 0x7E, 0xFF = 0x7F). */
export const SHORT_RANGE = 0x80;
/** Highest bus address a sensor can be moved to; from there its type is in byte 1. */
const MAX_ADDRESS = 0x70;

const known = new Uint8Array(256);
for (const id of [...Object.keys(DEVICE_NAMES).map(Number), ...UNDOCUMENTED]) known[id] = 1;
known[0x7e | SHORT_RANGE] = known[0x7f | SHORT_RANGE] = 1;

/** True for a packet whose first two bytes make sense: a known id, or a known type at another address. */
export const plausibleIds = (id: number, sid: number): boolean =>
  (known[id] === 1 && (sid === 0 || id >= 0x7a)) || isAddressed(id, sid);

/** Byte 1 holds the device type and byte 0 only the bus address (sID rule of the header file). */
export const isAddressed = (id: number, sid: number): boolean =>
  id > 0 && id <= MAX_ADDRESS && sid > 0 && sid < 0x7a && known[sid] === 1;
