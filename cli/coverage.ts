/**
 * How much of a private folder of logs the decoder explains, and what changed since the last accepted run.
 * Usage: node cli/coverage.ts <folder> <output folder> [--accept]
 *
 * Needs manifest.json from cli/corpus.ts (origin groups, holdout). Writes coverage.md. With --accept the decoded
 * values are saved as values.json; later runs list every channel that differs. Keep the output private.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseLog } from "../src/core/adapters/registry.ts";
import { PACKET_SIZE, readBlocks } from "../src/core/adapters/spektrum-tlm/blocks.ts";
import { EVIDENCE } from "../src/core/adapters/spektrum-tlm/evidence.ts";
import { KNOWN_UNDECODED, movedSensors, SENSORS, streamKey, unwrapPacket } from "../src/core/adapters/spektrum-tlm/sensors.ts";

const [folder, outDir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!folder || !outDir || !existsSync(join(outDir, "manifest.json"))) {
  console.error("Usage: node cli/coverage.ts <folder> <output folder with manifest.json> [--accept]");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8")) as Record<string, { group: string; holdout: boolean; cls: string }>;

/** Fewer packets in a session are damage, not a sensor. */
const MIN_PACKETS = 20;
const DATA_BYTES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

interface Side { records: number; groups: Set<string>; packets: number }
interface Stream { train: Side; hold: Side; read: Set<number>; values: Map<number, Set<number>> }
const streams = new Map<string, Stream>();
const side = (): Side => ({ records: 0, groups: new Set(), packets: 0 });

/** The packet bytes a decoder looks at. */
function bytesRead(key: string, p: Uint8Array, into: Set<number>) {
  const spy = new Proxy(p, {
    get(t, k) {
      if (typeof k === "string" && /^\d+$/.test(k)) into.add(Number(k));
      const v = Reflect.get(t, k, t);
      if (k === "subarray") return (a = 0, b = t.length) => { for (let i = a; i < b; i++) into.add(i); return t.subarray(a, b); };
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  SENSORS[key]?.decode(spy);
}

const values: Record<string, string> = {};
const total = { train: 0, hold: 0 };
const damage = { train: 0, hold: 0 };
for (const [file, m] of Object.entries(manifest)) {
  if ("FD".includes(m.cls)) continue;
  const path = join(folder, file);
  if (!existsSync(path)) continue;
  const d = new Uint8Array(readFileSync(path));
  const part = m.holdout ? "hold" : "train";
  for (const s of readBlocks(d).sessions) {
    const moved = movedSensors(d, s.packetOffsets);
    const perKey = new Map<string, Uint8Array[]>();
    for (const o of s.packetOffsets) {
      const p = unwrapPacket(d.subarray(o, o + PACKET_SIZE), moved);
      const k = streamKey(p);
      const list = perKey.get(k);
      if (list) list.push(p);
      else perKey.set(k, [p]);
    }
    for (const [key, list] of perKey) {
      total[part] += list.length;
      if (list.length < MIN_PACKETS && !["0x7b", "0x7c", "0x42/0x80", "0x42/0x90"].includes(key)) {
        damage[part] += list.length;
        continue;
      }
      const st = streams.get(key) ?? { train: side(), hold: side(), read: new Set<number>(), values: new Map<number, Set<number>>() };
      streams.set(key, st);
      st[part].records += list.length;
      st[part].groups.add(m.group);
      const step = Math.max(1, Math.floor(list.length / 20));
      for (let i = 0; i < list.length; i += step) {
        bytesRead(key, list[i], st.read);
        for (const b of DATA_BYTES) {
          const seen = st.values.get(b) ?? new Set<number>();
          st.values.set(b, seen.add(list[i][b]));
        }
      }
    }
  }
  const log = parseLog(d, file);
  for (const s of log.sessions) for (const [id, ch] of s.channels) {
    const h = createHash("sha1").update(new Uint8Array(ch.t.buffer, ch.t.byteOffset, ch.t.byteLength)).update(new Uint8Array(ch.v.buffer, ch.v.byteOffset, ch.v.byteLength));
    values[`${file}|${s.index}|${id}`] = h.digest("hex").slice(0, 12);
  }
}

/** Share of data bytes that are read, or never change (padding). */
const explained = (st: Stream) => DATA_BYTES.filter((b) => st.read.has(b) || (st.values.get(b)?.size ?? 0) <= 1).length / DATA_BYTES.length;
const pct = (x: number) => `${(x * 100).toFixed(2)} %`;
const status = (k: string): string => EVIDENCE[k]?.level ?? (KNOWN_UNDECODED[k] ? "named, not decoded" : "unknown");
const rows = [...streams].sort((a, b) => b[1].train.records + b[1].hold.records - a[1].train.records - a[1].hold.records);

const lines = ["# Coverage (generated, private)", "", "| Stream | Name | Level | Groups (dev / holdout) | Records | Bytes explained | Weak spot |", "|---|---|---|---|---|---|---|"];
for (const [k, st] of rows) {
  lines.push(`| ${k} | ${SENSORS[k]?.label ?? KNOWN_UNDECODED[k] ?? "?"} | ${status(k)} | ${st.train.groups.size} / ${st.hold.groups.size} | ${st.train.records + st.hold.records} | ${SENSORS[k] ? pct(explained(st)) : "–"} | ${EVIDENCE[k]?.weak ?? ""} |`);
}
lines.push("", "## Share of records", "", "| | Development | Holdout |", "|---|---|---|");
const share = (part: "train" | "hold", test: (k: string) => boolean) => {
  const all = rows.reduce((n, [, s]) => n + s[part].records, 0) + damage[part];
  return pct(rows.reduce((n, [k, s]) => n + (test(k) ? s[part].records : 0), 0) / all);
};
for (const [name, test] of [
  ["verified", (k: string) => status(k) === "verified"], ["verified or consistent", (k: string) => ["verified", "consistent"].includes(status(k))],
  ["decoded at all", (k: string) => k in EVIDENCE], ["named, not decoded", (k: string) => status(k) === "named, not decoded"], ["unknown", (k: string) => status(k) === "unknown"],
] as [string, (k: string) => boolean][]) lines.push(`| ${name} | ${share("train", test)} | ${share("hold", test)} |`);
lines.push(`| too few packets (damage or rare) | ${pct(damage.train / total.train)} | ${pct(damage.hold / total.hold)} |`);
const bytes = (part: "train" | "hold") => {
  let a = 0, n = 0;
  for (const [k, s] of rows) { a += SENSORS[k] ? s[part].records * explained(s) : 0; n += s[part].records; }
  return pct(a / n);
};
lines.push(`| data bytes explained | ${bytes("train")} | ${bytes("hold")} |`);

// Would more logs teach something? Streams seen in one group only estimate the chance that the next group brings a new one.
const groupsOf = (s: Stream) => new Set([...s.train.groups, ...s.hold.groups]);
const all = new Set(rows.flatMap(([, s]) => [...groupsOf(s)]));
const single = rows.filter(([, s]) => groupsOf(s).size === 1).map(([k]) => k);
lines.push("", "## Saturation", "", `${rows.length} streams in ${all.size} groups; ${single.length} in one group only (${single.join(", ")}). Chance that the next group brings a new stream: about ${pct(single.length / all.size)}.`);
const unseenInTrain = rows.filter(([, s]) => !s.train.groups.size).map(([k]) => k);
lines.push(`Holdout streams missing in the development files: ${unseenInTrain.join(", ") || "none"}.`);

const before = join(outDir, "values.json");
let changed: string[] = [];
if (existsSync(before)) {
  const was = JSON.parse(readFileSync(before, "utf8")) as Record<string, string>;
  changed = [...new Set([...Object.keys(was), ...Object.keys(values)])].filter((k) => was[k] !== values[k]);
  const perChannel = new Map<string, number>();
  for (const k of changed) perChannel.set(k.split("|")[2], (perChannel.get(k.split("|")[2]) ?? 0) + 1);
  console.log(changed.length ? `${changed.length} channels differ from the accepted run: ${[...perChannel].map(([k, n]) => `${k} ${n}`).join(", ")}` : "All decoded values equal the accepted run.");
}
if (process.argv.includes("--accept")) {
  writeFileSync(before, JSON.stringify(values));
  console.log(`${Object.keys(values).length} channels accepted.`);
}
writeFileSync(join(outDir, "coverage.md"), lines.join("\n") + "\n");
console.log(lines.join("\n"));
if (changed.length && !process.argv.includes("--accept")) process.exitCode = 1;
