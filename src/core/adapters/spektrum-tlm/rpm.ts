import { Q, type Channel, type ChannelId } from "../../model/types.ts";
import { u16le } from "./bytes.ts";

/** Pole count and gear ratio the pilot entered at the transmitter, from the sensor's header block. */
export interface RpmSetting { poles: number; ratio: number }
export interface RpmSettings { esc?: RpmSetting; sensor?: RpmSetting }

/** Byte 2: pole count. The ratio (0.01, little-endian) is at byte 6 for the speed sensor and at byte 20 for the controller. */
export function rpmSettings(headers: Uint8Array[]): RpmSettings {
  const out: RpmSettings = {};
  for (const h of headers) {
    // Only blocks that name the sensor in both bytes; poles 0 or 1 is not a setting.
    if (h[0] !== h[1] || h[2] < 2) continue;
    const at = (o: number) => ({ poles: h[2], ratio: u16le(h, o) ? u16le(h, o) / 100 : 1 });
    if (h[0] === 0x20) out.esc = at(20);
    else if (h[0] === 0x7e || h[0] === 0xfe) out.sensor = at(6);
  }
  return out;
}

/** Faster than this nothing turns in a model. */
const MAX_SHAFT_RPM = 60_000;

/** Speed of the rotor, propeller or shaft, where the transmitter knows poles and ratio. The controller comes first. */
export function addShaftRpm(channels: Map<ChannelId, Channel>, s: RpmSettings): void {
  const pick = (id: ChannelId, set?: RpmSetting) => {
    const ch = channels.get(id);
    return ch && set && ch.v.some((x) => x > 0) ? { ch, set } : null;
  };
  const from = pick("rpm_electrical", s.esc) ?? pick("rpm_sensor", s.sensor);
  if (!from) return;
  const { ch, set } = from;
  const v = ch.v.map((x) => x / (set.poles / 2) / set.ratio);
  const q = ch.q.map((x) => x | Q.DERIVED);
  for (let i = 0; i < v.length; i++) {
    if (!(v[i] > MAX_SHAFT_RPM)) continue;
    v[i] = NaN;
    q[i] |= Q.NO_DATA;
  }
  channels.set("rpm_shaft", {
    ...ch, id: "rpm_shaft", v, q, origin: "derived",
    source: { ...ch.source, note: `Worked out with ${set.poles} poles and ratio ${set.ratio}, as set at the transmitter.` },
  });
}
