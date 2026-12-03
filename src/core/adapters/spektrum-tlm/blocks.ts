import { u32le } from "./bytes.ts";
import { plausibleIds } from "./ids.ts";

/**
 * Splits a .TLM file into sessions.
 *
 * File layout (verified on NX8+ logs):
 * - header block: FF FF FF FF + 32 bytes
 * - data record:  uint32 LE timestamp (10 ms ticks) + 16-byte X-Bus packet
 * A few files deviate: header blocks padded to 40 bytes, and altitude-zero records (0x7B) with
 * 8 instead of 16 packet bytes. Both are recognised by what lines up with the records that follow.
 * A run of consecutive header blocks starts a new session (one per model power-up).
 *
 * Damaged files (bad SD card writes, cut-off transfers) are expected. The reader
 * keeps whatever still makes sense and counts what it had to skip.
 */
export const HEADER_SIZE = 36;
export const RECORD_SIZE = 20;
export const PACKET_SIZE = 16;
const LONG_HEADER_SIZE = 40;
const SHORT_RECORD_SIZE = 12;
const ALT_ZERO = 0x7b;
/** Largest time step (10 ms ticks) inside a run that counts as solid. */
const SOLID_STEP = 1_000;
const SOLID_RECORDS = 12;
/** Records in step that are looked at before reading moves to another place. */
const PATIENCE = 200;

/** Largest time step between neighbouring records that is still believable (10 min; real logs stay below 1 min). */
export const MAX_TICK_STEP = 60_000;
/** Longest believable session (24 h). Records further away from the session's typical time are dropped. */
export const MAX_SESSION_TICKS = 24 * 3600 * 100;
/** Records looked at when deciding whether FF FF FF FF starts a header or is a damaged timestamp. */
const PROBE = 8;

export interface RawSession {
  index: number;
  /** Byte offset of the first header block (or first record if the file starts with data). */
  offset: number;
  headers: Uint8Array[];
  /** Tick (10 ms) per record. */
  ticks: number[];
  /** Byte offset of each record's 16-byte packet. */
  packetOffsets: number[];
  /** Records dropped because their timestamp does not fit the session. */
  droppedRecords: number;
}

export interface BlockResult {
  sessions: RawSession[];
  /** Bytes at the end that form neither a header block nor a full record. */
  trailingBytes: number;
  /** Data records that appeared before the first header block. */
  orphanRecords: number;
  /** FF FF FF FF sequences read as a damaged record timestamp rather than a header. */
  falseHeaders: number;
  /** Bytes skipped to get back into step after damage. */
  skippedBytes: number;
  /** Fragments put back together where the transmitter kept restarting the log. */
  joinedFragments: number;
}

const isHeader = (d: Uint8Array, i: number) =>
  d[i] === 0xff && d[i + 1] === 0xff && d[i + 2] === 0xff && d[i + 3] === 0xff;

const isEnd = (d: Uint8Array, i: number) => i + 4 > d.length;

/** Length of the record at `i`: 20 bytes, or 12 for a short altitude-zero record. */
function recordLength(d: Uint8Array, i: number): number {
  if (d[i + 4] !== ALT_ZERO) return RECORD_SIZE;
  const t = u32le(d, i);
  return fit(d, i + SHORT_RECORD_SIZE, t) > fit(d, i + RECORD_SIZE, t) ? SHORT_RECORD_SIZE : RECORD_SIZE;
}

/** How well records starting at `i` follow tick `prev`: 0 (not at all) to PROBE. A header block or the end of the file fits. */
function fit(d: Uint8Array, i: number, prev: number): number {
  let n = 0;
  for (; n < PROBE; n++, i += RECORD_SIZE) {
    if (isEnd(d, i)) return PROBE;
    if (looksLikeHeader(d, i)) return PROBE;
    if (i + RECORD_SIZE > d.length) return n;
    const t = u32le(d, i);
    if (t < prev || t - prev > MAX_TICK_STEP) return n;
    // A second short record inside the probe: what fitted so far has to do.
    if (d[i + 4] === ALT_ZERO) return n + 1;
    prev = t;
  }
  return n;
}

/** FF FF FF FF followed by a model block or a sensor block, not just four bytes of a packet. */
function looksLikeHeader(d: Uint8Array, i: number): boolean {
  if (i + HEADER_SIZE > d.length || !isHeader(d, i)) return false;
  return (d[i + 8] === 0x10 && d[i + 9] === 0x27) || (d[i + 7] === 0x01 && d[i + 5] !== 0 && plausibleIds(d[i + 5], 0));
}

/**
 * Some files pad header blocks to 40 bytes. Recognised where the next block starts at 40 and not at 36;
 * the last block of the run then has the same length.
 */
function headerLength(d: Uint8Array, i: number, previous: number): number {
  const at36 = isHeader(d, i + HEADER_SIZE);
  const at40 = looksLikeHeader(d, i + LONG_HEADER_SIZE);
  if (at36) return HEADER_SIZE;
  if (at40) return LONG_HEADER_SIZE;
  if (previous !== LONG_HEADER_SIZE) return HEADER_SIZE;
  return solidRun(d, i + HEADER_SIZE) && !solidRun(d, i + LONG_HEADER_SIZE) ? HEADER_SIZE : LONG_HEADER_SIZE;
}

/** Number of records from `start` (up to PROBE) whose timestamps follow each other. A header block ends the run. */
function alignedRun(d: Uint8Array, start: number): number {
  let n = 0;
  let prev: number | null = null;
  for (let i = start; n < PROBE && i + RECORD_SIZE <= d.length && !isHeader(d, i); i += recordLength(d, i)) {
    const t = u32le(d, i);
    if (prev !== null && (t < prev || t - prev > MAX_TICK_STEP)) break;
    prev = t;
    n++;
  }
  return n;
}

/**
 * True when SOLID_RECORDS records from `i` are beyond doubt: known sensors, time moving on, small steps.
 * Strict on purpose, because it decides where reading continues after damage.
 */
function solidRun(d: Uint8Array, i: number): boolean {
  let prev = -1;
  let first = 0;
  for (let n = 0; n < SOLID_RECORDS; n++, i += RECORD_SIZE) {
    if (i + RECORD_SIZE > d.length) return false;
    const t = u32le(d, i);
    const id = d[i + 4];
    if (!plausibleIds(id, d[i + 5])) return false;
    if (n === 0) first = t;
    else if (t < prev || t - prev > SOLID_STEP) return false;
    if (id === 0 && n === 0) return false;
    prev = t;
  }
  return prev > first;
}

/** True when reading on in step soon reaches solid records or a header block. */
function recovers(d: Uint8Array, i: number): boolean {
  for (let k = 0; k < PATIENCE; k++, i += RECORD_SIZE) if (isEnd(d, i) || looksLikeHeader(d, i) || solidRun(d, i)) return true;
  return false;
}

/**
 * Between data records, FF FF FF FF is either a new header run or a damaged timestamp.
 * Whichever reading lets the following records line up in time wins; ties go to the header.
 */
function isRealHeader(d: Uint8Array, i: number): boolean {
  let j = i;
  while (j + HEADER_SIZE <= d.length && isHeader(d, j)) j += HEADER_SIZE;
  if (j - i > HEADER_SIZE || j + RECORD_SIZE > d.length) return true;
  return alignedRun(d, j) >= alignedRun(d, i + RECORD_SIZE);
}

/**
 * The next place from which reading makes sense again: a header block or a solid run of records.
 * Found places are remembered, so a long damaged stretch is searched only once.
 */
function nextGoodFinder(d: Uint8Array) {
  let from = -1;
  let found = -1;
  return (i: number): number => {
    if (from >= 0 && i >= from && i <= found) return found;
    from = i;
    found = i;
    while (found < d.length && !looksLikeHeader(d, found) && !solidRun(d, found)) found++;
    return found;
  };
}

/**
 * Drops records whose timestamp fits neither neighbour, then records far away from the
 * session's median time. One damaged timestamp would otherwise stretch a session to days.
 */
function dropImplausibleTicks(s: RawSession): void {
  const n = s.ticks.length;
  if (n < 2) return;
  const near = (a: number, b: number) => Math.abs(s.ticks[a] - s.ticks[b]) <= MAX_TICK_STEP;
  const keep: number[] = [];
  for (let i = 0; i < n; i++) if ((i > 0 && near(i, i - 1)) || (i < n - 1 && near(i, i + 1))) keep.push(i);
  const sorted = keep.map((i) => s.ticks[i]).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const kept = keep.filter((i) => Math.abs(s.ticks[i] - median) <= MAX_SESSION_TICKS);
  if (kept.length === n) return;
  s.droppedRecords = n - kept.length;
  s.ticks = kept.map((i) => s.ticks[i]);
  s.packetOffsets = kept.map((i) => s.packetOffsets[i]);
}

export function readBlocks(data: Uint8Array): BlockResult {
  const sessions: RawSession[] = [];
  const nextGood = nextGoodFinder(data);
  let cur: RawSession | null = null;
  let inHeader = false;
  let headerLen = HEADER_SIZE;
  let orphanRecords = 0;
  let falseHeaders = 0;
  let skippedBytes = 0;
  let prev: number | null = null;
  let i = 0;
  while (i + 4 <= data.length) {
    if (isHeader(data, i)) {
      if (i + HEADER_SIZE > data.length) break;
      const midData = !inHeader && cur !== null && cur.ticks.length > 0;
      if (!midData || looksLikeHeader(data, i) || isRealHeader(data, i)) {
        if (!inHeader) {
          cur = { index: sessions.length, offset: i, headers: [], ticks: [], packetOffsets: [], droppedRecords: 0 };
          sessions.push(cur);
          inHeader = true;
          headerLen = HEADER_SIZE;
        }
        headerLen = headerLength(data, i, headerLen);
        cur!.headers.push(data.subarray(i + 4, i + HEADER_SIZE));
        i += headerLen;
        prev = null;
        continue;
      }
      falseHeaders++;
    }
    const len = i + RECORD_SIZE > data.length && data[i + 4] !== ALT_ZERO ? RECORD_SIZE : recordLength(data, i);
    if (i + len > data.length) break;
    const tick = u32le(data, i);
    // Out of step? If this record fits neither the one before nor the ones after, look for a better place.
    if (prev !== null && (tick < prev || tick - prev > MAX_TICK_STEP) && alignedRun(data, i) < 3 && fit(data, i + RECORD_SIZE, prev) < 3 && !recovers(data, i)) {
      const j = nextGood(i);
      if (j < data.length && (j - i) % RECORD_SIZE !== 0) {
        skippedBytes += j - i;
        i = j;
        prev = null;
        continue;
      }
    }
    inHeader = false;
    if (!cur) {
      // Data before any header: keep it in an implicit session so nothing is lost.
      cur = { index: 0, offset: i, headers: [], ticks: [], packetOffsets: [], droppedRecords: 0 };
      sessions.push(cur);
    }
    if (cur.headers.length === 0) orphanRecords++;
    // A damaged last record must not pull the packet out of the file.
    if (len === RECORD_SIZE || i + 4 + PACKET_SIZE <= data.length) {
      cur.ticks.push(tick);
      cur.packetOffsets.push(i + 4);
    }
    prev = tick;
    i += len;
  }
  for (const s of sessions) dropImplausibleTicks(s);
  const joined = joinFragments(data, sessions);
  return { sessions: joined.sessions, trailingBytes: data.length - i, orphanRecords, falseHeaders, skippedBytes, joinedFragments: joined.count };
}

/** A fragment is at most this many records and this many ticks long. */
const FRAGMENT_RECORDS = 60;
const FRAGMENT_TICKS = 200;
/** Fewest fragments in a row that count as a restarting log; a pilot cannot power up this often within seconds. */
const MIN_FRAGMENTS = 3;
/** Largest step of the clock (s) between fragments that belong together. */
const FRAGMENT_GAP_S = 3;

function clockOf(d: Uint8Array, s: RawSession): number | null {
  for (const o of s.packetOffsets) if (d[o] === 0x7c) return u32le(d, o + 8);
  return null;
}

function sameHeaders(a: RawSession, b: RawSession): boolean {
  return a.headers.length === b.headers.length && a.headers.every((h, k) => h.every((x, n) => x === b.headers[k][n]));
}

/**
 * Some transmitters restart the log about 20 times per second: a few records, then the header blocks again,
 * with the timestamps back at zero while the clock runs on. Such fragments are one recording. The clock gives
 * the second; fragments within a second follow each other in order.
 */
function joinFragments(d: Uint8Array, sessions: RawSession[]): { sessions: RawSession[]; count: number } {
  if (sessions.length < MIN_FRAGMENTS) return { sessions, count: 0 };
  const clocks = sessions.map((s) => {
    const n = s.ticks.length;
    if (!n || n > FRAGMENT_RECORDS || !s.headers.length) return null;
    return Math.max(...s.ticks) - Math.min(...s.ticks) > FRAGMENT_TICKS ? null : clockOf(d, s);
  });
  const out: RawSession[] = [];
  let count = 0;
  for (let a = 0; a < sessions.length; ) {
    let b = a + 1;
    while (b < sessions.length && follows(a, b)) b++;
    if (b - a < MIN_FRAGMENTS) {
      for (; a < b; a++) out.push(sessions[a]);
      continue;
    }
    out.push(join(a, b));
    count += b - a;
    a = b;
  }
  out.forEach((s, k) => (s.index = k));
  return { sessions: out, count };

  function follows(a: number, b: number): boolean {
    const x = clocks[b - 1];
    const y = clocks[b];
    return x !== null && y !== null && y >= x && y - x <= FRAGMENT_GAP_S && sameHeaders(sessions[a], sessions[b]);
  }
  function join(a: number, b: number): RawSession {
    const first = sessions[a];
    const s: RawSession = { ...first, ticks: [], packetOffsets: [], droppedRecords: 0 };
    let last = 0;
    for (let k = a; k < b; ) {
      let e = k;
      while (e < b && clocks[e] === clocks[k]) e++;
      for (let f = k; f < e; f++) {
        const start = (clocks[k]! - clocks[a]!) * 100 + Math.floor(((f - k) * 100) / (e - k));
        s.droppedRecords += sessions[f].droppedRecords;
        sessions[f].packetOffsets.forEach((o, n) => {
          last = Math.max(last, start + sessions[f].ticks[n]);
          s.ticks.push(last);
          s.packetOffsets.push(o);
        });
      }
      k = e;
    }
    return s;
  }
}
