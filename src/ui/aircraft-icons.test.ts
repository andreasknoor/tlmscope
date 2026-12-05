import { describe, expect, it } from "vitest";
import { parseLog } from "../core/adapters/registry.ts";
import { demoFileTlm } from "../core/demo/demo-file.ts";
import { modelType, sessionType } from "./aircraft-icons";

describe("kind of aircraft for the model badge", () => {
  const sessions = parseLog(demoFileTlm(), "demo-flight.TLM").sessions;

  it("takes the model type from the file, the jet from turbine data", () => {
    expect(sessions.map(sessionType)).toEqual(["glider", "plane", "plane", "jet", "heli"]);
  });

  it("uses the most common kind of a model's sessions, and none when no session says", () => {
    expect(modelType(["heli", null, "heli", "plane"])).toBe("heli");
    expect(modelType([null, null])).toBeNull();
  });
});
