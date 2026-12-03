import { expect, it } from "vitest";
import { EVIDENCE } from "./evidence.ts";
import { SENSORS } from "./sensors.ts";

it("every decoded stream has an evidence level, and only those", () => {
  expect(Object.keys(EVIDENCE).sort()).toEqual(Object.keys(SENSORS).sort());
});
