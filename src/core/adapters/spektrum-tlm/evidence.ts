/**
 * How well the reading of each stream is backed by data.
 * - verified: several independent sources of logs, checked against a second sensor or plain physics
 * - consistent: fits all data, but with few independent sources or no second sensor
 * - provisional: one source, or only a rough match; shown, never rated
 * - documented: layout known from Spektrum's public header, not checked on data
 * - unknown: seen, not understood
 * The level is that of the weakest important field.
 */
export type Evidence = "verified" | "consistent" | "provisional" | "documented" | "unknown";

export const EVIDENCE: Record<string, { level: Evidence; weak?: string }> = {
  "0x00": { level: "consistent" },
  "0x03": { level: "consistent", weak: "second sensor in two sources only" },
  "0x05": { level: "consistent", weak: "pages 0x81 and 0x82 only partly read" },
  "0x0a": { level: "consistent", weak: "charge differs from the current sensors in some logs; second battery seldom in use" },
  "0x0c": { level: "consistent" },
  "0x11": { level: "provisional", weak: "follows GPS speed only roughly" },
  "0x12": { level: "consistent", weak: "exact match with a vario in one source" },
  "0x14": { level: "consistent", weak: "two devices use another scale" },
  "0x15": { level: "consistent", weak: "no second speed or temperature sensor; state names unchecked" },
  "0x16": { level: "verified" },
  "0x17": { level: "verified" },
  "0x18": { level: "consistent" },
  "0x19": { level: "consistent", weak: "few sources" },
  "0x1a": { level: "consistent", weak: "axes checked on own models only" },
  "0x1f": { level: "consistent", weak: "flight mode byte seldom set" },
  "0x20": { level: "consistent", weak: "no-data values vary by maker" },
  "0x22": { level: "provisional", weak: "fuel used and summed flow differ in several logs; temperature never connected" },
  "0x34": { level: "verified", weak: "pack B and temperature unchecked" },
  "0x3a": { level: "provisional", weak: "one source" },
  "0x40": { level: "verified" },
  "0x42/0x00": { level: "consistent" },
  "0x42/0x10": { level: "consistent" },
  "0x42/0x80": { level: "consistent" },
  "0x42/0x90": { level: "consistent" },
  "0x7a/0": { level: "consistent", weak: "positions of rare switches" },
  "0x7a/1": { level: "consistent", weak: "sticks verified, knobs and sliders not told apart" },
  "0x7b": { level: "consistent" },
  "0x7c": { level: "verified" },
  "0x7e": { level: "consistent", weak: "speed needs the pilot's settings; temperature without a second sensor" },
  "0x7f": { level: "verified", weak: "meaning of the percentage some makers send" },
  "0xfe": { level: "consistent" },
  "0xff": { level: "consistent" },
};
