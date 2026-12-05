import { describe, expect, it } from "vitest";
import { parseLog } from "../core/adapters/registry.ts";
import { analyseLogs } from "../core/analysis/index.ts";
import { demoFileTlm } from "../core/demo/demo-file.ts";
import { aircraftShape, exhaustGlow, rotorSpin } from "./aircraft-shape";

describe("aircraft shape in the replay", () => {
  const sessions = analyseLogs([parseLog(demoFileTlm(), "demo-flight.TLM")]).sessions;
  const shapeOf = (i: number) => aircraftShape((id) => sessions[i].grid.has(id), sessions[i].session.aircraft);

  it("is the jet for the turbine model, the helicopter for the helicopter and the plane for the glider and the 3D plane", () => {
    expect([0, 1, 2, 3, 4].map(shapeOf)).toEqual(["plane", "plane", "plane", "jet", "heli"]);
  });

  it("never makes a turbine helicopter a jet", () => {
    expect(aircraftShape((id) => id === "turbine.rpm", "heli")).toBe("heli");
  });

  it("turns the rotors with the rotor speed: still before the spool-up, full at the headspeed", () => {
    const heli = sessions[4];
    const spin = rotorSpin(heli.grid, heli.profile.available ? heli.profile.value : null);
    expect(spin).toHaveLength(heli.grid.n);
    expect(spin.slice(0, 15).every((x) => x === 0)).toBe(true);
    expect(spin[150]).toBeGreaterThan(0.85);
    expect(spin.at(-1)).toBe(0);
  });

  it("does not take fuel flow or a PowerBox alone for a jet", () => {
    expect(aircraftShape((id) => ["fuel.flow.a", "fuel.left", "powerbox.voltage.1"].includes(id))).toBe("plane");
    expect(aircraftShape((id) => id === "turbine.egt")).toBe("jet");
  });

  it("glows only while the turbine runs, longer at full throttle", () => {
    const jet = sessions[3];
    const glow = exhaustGlow(jet.grid);
    expect(glow).toHaveLength(jet.grid.n);
    // Before the start and in the cool-down: nothing.
    expect(glow.slice(0, 40).every((x) => x === 0)).toBe(true);
    expect(glow.slice(-20).every((x) => x === 0)).toBe(true);
    expect(Math.max(...glow)).toBeGreaterThan(0.95);
    expect(exhaustGlow(sessions[0].grid)).toEqual([]);
  });
});
