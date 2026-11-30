import { describe, expect, it } from "vitest";
import { parseLog } from "../core/adapters/registry.ts";
import { analyseSession } from "../core/analysis/index.ts";
import { demoFlightTlm } from "../core/demo/demo-flight.ts";
import { choosePair, compareSeries, compareValues, correlation, DERIVED, together, windowStats } from "./compare";
import { tabMarks } from "./tab-status";

const demo = () => analyseSession(parseLog(demoFlightTlm(), "demo-flight.TLM").sessions[0]);

describe("compare values", () => {
  const a = demo();
  const values = compareValues(a);
  const ids = values.map((v) => v.id);

  it("offers the measured channels and the derived distance and power, but not positions or short averages", () => {
    expect(ids).toContain("altitude");
    expect(ids).toContain("signal_dbm");
    expect(ids).toContain(DERIVED.distance);
    expect(ids).toContain(DERIVED.power);
    expect(ids.some((id) => id.startsWith("climb_rate."))).toBe(false);
    expect(ids).not.toContain("gps.lat");
    expect(ids).not.toContain("flight_mode");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives counters as their increase per second", () => {
    const fl = values.find((v) => v.id === "frame_losses")!;
    expect(fl.perSecond).toBe(true);
    const s = compareSeries(a, fl);
    const total = a.grid.get("frame_losses", "last").reduce<number>((m, v) => (v !== null && v > m ? v : m), 0);
    expect(s.reduce<number>((sum, v) => sum + (v ?? 0), 0)).toBe(total);
  });

  it("works out the power from voltage and current", () => {
    const p = compareSeries(a, values.find((v) => v.id === DERIVED.power)!);
    const i = a.grid.get("motor_current").findIndex((x) => x !== null && x > 5);
    expect(p[i]).toBeCloseTo(a.grid.get("pack_voltage")[i]! * a.grid.get("motor_current")[i]!, 6);
  });

  it("keeps a saved pair the session has and falls back to a quick pick otherwise", () => {
    expect(choosePair(values, { a: "altitude", b: "motor_current" })).toEqual({ a: "altitude", b: "motor_current" });
    expect(choosePair(values, { a: "altitude", b: "fades.r" })).toEqual({ a: "altitude", b: null });
    expect(choosePair(values, { a: "link_quality", b: null })).toEqual({ a: "signal_dbm", b: DERIVED.distance });
    expect(choosePair([], null)).toBeNull();
  });
});

describe("window statistics and correlation", () => {
  it("finds lowest, highest and mean inside the window only, skipping gaps", () => {
    const s = [9, 1, null, 3, 5, 0];
    expect(windowStats(s, 1, 4)).toEqual({ min: 1, max: 5, minAt: 1, maxAt: 4, mean: 3, n: 3 });
    expect(windowStats([null, null], 0, 1)).toBeNull();
  });

  it("tells together, opposite and unrelated apart, and refuses flat or short stretches", () => {
    const x = Array.from({ length: 60 }, (_, i) => i);
    expect(correlation(x, x.map((v) => 2 * v + 1), 0, 59)!.r).toBeCloseTo(1, 9);
    expect(together(correlation(x, x.map((v) => -v), 0, 59)!.r)).toBe("strongOpposite");
    expect(together(0.1)).toBe("hardly");
    expect(together(0.5)).toBe("someSame");
    expect(correlation(x, x.map(() => 3), 0, 59)).toBeNull();
    expect(correlation(x, x, 0, 10)).toBeNull();
  });
});

describe("tab marks", () => {
  it("mark only tabs with weak ratings, naming them worst first", () => {
    const a = demo();
    const m = tabMarks(a, false);
    expect(m.overview).toBeUndefined();
    expect(m.compare).toBeUndefined();
    for (const mark of Object.values(m)) {
      expect(mark!.ratings.length).toBeGreaterThan(0);
      expect(mark!.ratings.every((r) => r.level <= 2)).toBe(true);
      expect(mark!.level).toBe(mark!.ratings[0].level);
    }
    const link = [a.link, a.signal].map((r) => (r.available ? r.value.overall?.level : undefined)).filter((x) => x != null) as number[];
    if (Math.min(...link) <= 2) expect(m.link!.level).toBe(Math.min(...link));
    else expect(m.link).toBeUndefined();
  });
});
