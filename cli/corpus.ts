/**
 * Surveys a folder of logs: what reads cleanly, what is a duplicate, which sensors are really there.
 * Usage: node cli/corpus.ts <folder> <output folder> [--baseline]
 *
 * Writes manifest.json (class, origin group and holdout flag per file; a group and its holdout flag, once
 * written, stay) and survey.json. With --baseline the survey is also saved as baseline.json; later runs list
 * what changed against it. Keep the output private: it describes other people's logs.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseLog } from "../src/core/adapters/registry.ts";
import { readBlocks, RECORD_SIZE } from "../src/core/adapters/spektrum-tlm/blocks.ts";

const [folder, outDir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!folder || !outDir) {
  console.error("Usage: node cli/corpus.ts <folder> <output folder> [--baseline]");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const load = <T>(name: string, none: T): T => (existsSync(join(outDir, name)) ? JSON.parse(readFileSync(join(outDir, name), "utf8")) : none);

interface Stream { records: number; sessions: number; b1: Record<string, number> }
interface FileInfo {
  file: string; hash: string; bytes: number; duplicateOf?: string; subsetOf?: string; cls: string; reason: string; names: string[];
  sessions: number; records: number; dropped: number; skipped: number; trailing: number; falseHeaders: number; joined: number; withName: number; withClock: number; ms: number;
  error?: string; streams: Record<string, Stream>; ranges: Record<string, [number, number, number]>;
}
interface Manifest { [file: string]: { group: string; holdout: boolean; cls: string; reason: string; note?: string } }

const files = (readdirSync(folder, { recursive: true }) as string[]).filter((f) => /\.tlm$/i.test(f)).sort();
const byHash = new Map<string, string>();
const recordOwner = new Map<string, Set<string>>();
const infos: FileInfo[] = [];
const prints = new Map<string, string[]>();

for (const file of files) {
  const d = new Uint8Array(readFileSync(join(folder, file)));
  const hash = createHash("sha1").update(d).digest("hex");
  const b = readBlocks(d);
  const info: FileInfo = {
    file, hash, bytes: d.length, cls: "A", reason: "", names: [], sessions: b.sessions.length, records: 0, dropped: 0, skipped: b.skippedBytes,
    trailing: b.trailingBytes, falseHeaders: b.falseHeaders, joined: b.joinedFragments, withName: 0, withClock: 0, ms: 0, streams: {}, ranges: {},
  };
  infos.push(info);
  const dup = byHash.get(hash);
  if (dup) {
    info.duplicateOf = dup;
    continue;
  }
  byHash.set(hash, file);
  const some: string[] = [];
  for (const s of b.sessions) {
    info.records += s.ticks.length;
    info.dropped += s.droppedRecords;
    const perId = new Map<number, Map<number, number>>();
    s.packetOffsets.forEach((o, k) => {
      const m = perId.get(d[o]) ?? new Map<number, number>();
      perId.set(d[o], m.set(d[o + 1], (m.get(d[o + 1]) ?? 0) + 1));
      // A sample of records, to find files cut out of others.
      const packet = Buffer.from(d.subarray(o, o + 16));
      if (k % 40 === 0 && packet.some((x) => x !== 0)) some.push(s.ticks[k] + packet.toString("hex"));
    });
    for (const [id, m] of perId) {
      const n = [...m.values()].reduce((x, y) => x + y, 0);
      const [top, count] = [...m].sort((x, y) => y[1] - x[1])[0];
      // Noise: too few records, or no steady second byte (0x7A and 0x27 use it as a page).
      if (n < 20 || (count / n < 0.5 && id !== 0x7a && id !== 0x27)) continue;
      const e = (info.streams["0x" + id.toString(16).padStart(2, "0")] ??= { records: 0, sessions: 0, b1: {} });
      e.records += n;
      e.sessions++;
      e.b1["0x" + top.toString(16).padStart(2, "0")] = (e.b1["0x" + top.toString(16).padStart(2, "0")] ?? 0) + count;
    }
  }
  prints.set(file, some);
  for (const x of some) recordOwner.set(x, (recordOwner.get(x) ?? new Set()).add(file));
  try {
    const t0 = performance.now();
    const log = parseLog(d, "x.TLM");
    info.ms = Math.round(performance.now() - t0);
    for (const s of log.sessions) {
      if (s.modelName && s.meta.modelNameSource !== "file name") { info.withName++; if (!info.names.includes(s.modelName)) info.names.push(s.modelName); }
      if (s.start.utcMs !== null) info.withClock++;
      for (const [id, ch] of s.channels) {
        const r = (info.ranges[id] ??= [0, Infinity, -Infinity]);
        for (const v of ch.v) if (!Number.isNaN(v)) { r[0]++; r[1] = Math.min(r[1], v); r[2] = Math.max(r[2], v); }
      }
    }
  } catch (e) {
    info.error = (e as Error).message;
  }
}

for (const i of infos) {
  if (i.duplicateOf) { i.cls = "F"; i.reason = "duplicate of " + i.duplicateOf; continue; }
  const own = prints.get(i.file)!;
  const share = new Map<string, number>();
  for (const x of own) for (const f of recordOwner.get(x)!) if (f !== i.file) share.set(f, (share.get(f) ?? 0) + 1);
  const best = [...share].sort((x, y) => y[1] - x[1])[0];
  // Equal pairs: only the smaller file is the subset.
  const bigger = best && infos.find((k) => k.file === best[0])!;
  const lost = i.dropped * RECORD_SIZE + i.skipped;
  if (i.error || !i.records) { i.cls = "D"; i.reason = i.error ?? "no records"; }
  else if (bigger && own.length >= 5 && best[1] / own.length > 0.8 && bigger.records > i.records) { i.cls = "F"; i.subsetOf = best[0]; i.reason = "mostly contained in " + best[0]; }
  else if (lost > 0.5 * i.bytes) { i.cls = "D"; i.reason = "more than half damaged"; }
  else if (lost || i.falseHeaders) { i.cls = "C"; i.reason = `${lost} bytes damaged`; }
  else if (i.joined || i.trailing) { i.cls = "B"; i.reason = i.joined ? "restarting log" : "cut off"; }
}

// Origin groups: files that share a model name or records belong together (rather too large than too small).
const parent = new Map(infos.map((i) => [i.file, i.file]));
const root = (f: string): string => (parent.get(f) === f ? f : root(parent.get(f)!));
const unite = (a: string, b: string) => parent.set(root(a), root(b));
const firstWith = new Map<string, string>();
for (const i of infos) {
  if (i.duplicateOf) unite(i.file, i.duplicateOf);
  if (i.subsetOf) unite(i.file, i.subsetOf);
  for (const n of i.names) {
    const key = n.toLowerCase().replace(/[^a-z0-9]/g, "");
    // The transmitter's default names ("12: Heli") say nothing about the owner.
    if (/^\d*(acro|heli|sail|multi|newmodel)?$/.test(key)) continue;
    if (firstWith.has(key)) unite(i.file, firstWith.get(key)!);
    else firstWith.set(key, i.file);
  }
}
for (const owners of recordOwner.values()) {
  const [a, ...rest] = owners;
  for (const b of rest) unite(a, b);
}
const old = load<Manifest>("manifest.json", {});
const manifest: Manifest = {};
for (const i of infos) {
  const group = root(i.file);
  const holdout = parseInt(createHash("sha1").update(group).digest("hex").slice(0, 8), 16) % 10 < 3;
  manifest[i.file] = old[i.file] ? { ...old[i.file], cls: i.cls, reason: i.reason } : { group, holdout, cls: i.cls, reason: i.reason };
}
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 1));
writeFileSync(join(outDir, "survey.json"), JSON.stringify(infos, null, 1));

const sum = (k: "sessions" | "records" | "dropped" | "skipped" | "withName" | "withClock" | "joined") => infos.reduce((n, i) => n + i[k], 0);
console.log(`${infos.length} files, ${new Set(Object.values(manifest).map((m) => m.group)).size} origin groups, ${Object.values(manifest).filter((m) => m.holdout).length} files held out`);
console.log("classes", Object.entries(Object.groupBy(infos, (i) => i.cls)).sort().map(([c, l]) => `${c} ${l!.length}`).join(", "));
console.log({ sessions: sum("sessions"), records: sum("records"), dropped: sum("dropped"), skippedBytes: sum("skipped"), withName: sum("withName"), withClock: sum("withClock"), joined: sum("joined") });
const ids = new Map<string, { files: number; records: number; groups: Set<string> }>();
for (const i of infos) if (i.cls !== "F") for (const [k, s] of Object.entries(i.streams)) {
  const e = ids.get(k) ?? { files: 0, records: 0, groups: new Set() };
  ids.set(k, e);
  e.files++; e.records += s.records; e.groups.add(manifest[i.file].group);
}
for (const [k, e] of [...ids].sort((a, b) => b[1].files - a[1].files)) console.log(k, "files", e.files, "groups", e.groups.size, "records", e.records);

if (process.argv.includes("--baseline")) writeFileSync(join(outDir, "baseline.json"), JSON.stringify(infos, null, 1));
else {
  for (const was of load<FileInfo[]>("baseline.json", [])) {
    const now = infos.find((i) => i.file === was.file);
    if (!now || was.duplicateOf) continue;
    const diff = (["sessions", "records", "dropped", "withName", "error"] as const).filter((k) => was[k] !== now[k]).map((k) => `${k} ${was[k]} -> ${now[k]}`);
    if (JSON.stringify(was.ranges) !== JSON.stringify(now.ranges)) diff.push("values");
    if (diff.length) console.log(was.file, "|", diff.join(", "));
  }
}
