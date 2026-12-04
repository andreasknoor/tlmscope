import { describe, expect, it } from "vitest";
import { parseLog } from "../adapters/registry.ts";
import { demoFileTlm } from "../demo/demo-file.ts";
import { DEMO_JET_TANK_ML } from "../demo/demo-jet.ts";
import { analyseLogs } from "./index.ts";

describe("turbine run and fuel", () => {
  const sessions = analyseLogs([parseLog(demoFileTlm(), "demo-flight.TLM")]).sessions;
  const jet = sessions[3];

  it("is only there for sessions with turbine data", () => {
    expect(sessions.slice(0, 3).map((a) => a.turbine.available)).toEqual([false, false, false]);
    expect(jet.turbine.available).toBe(true);
  });

  it("finds the hot start before take-off and the turbine's running time", () => {
    const tb = jet.turbine.available ? jet.turbine.value : null;
    expect(tb!.maxEgt!).toBeGreaterThan(800);
    expect(tb!.maxEgtInStart).toBe(true);
    expect(tb!.maxRpm!).toBeGreaterThan(115_000);
    // From the end of the start to the fuel cut-off, on the ground and in the air.
    expect(tb!.runningSecs).toBeGreaterThan(500);
    expect(tb!.runningSecs).toBeLessThan(600);
  });

  it("gives the fuel at landing as share of the start and the use per minute in the air", () => {
    const f = jet.turbine.available ? jet.turbine.value.fuel! : null;
    expect(f!.startMl).toBe(DEMO_JET_TANK_ML);
    expect(f!.landingPct).toBeGreaterThan(18);
    expect(f!.landingPct).toBeLessThan(25);
    expect(f!.endMl).toBeLessThan(f!.landingMl);
    expect(f!.usedInAirMl!).toBeGreaterThan(2500);
    expect(f!.perMinuteInAir!).toBeGreaterThan(300);
    expect(f!.perMinuteInAir!).toBeLessThan(500);
  });
});
