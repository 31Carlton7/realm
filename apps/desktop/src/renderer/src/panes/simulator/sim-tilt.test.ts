import { describe, expect, it } from "vitest";
import { MAX_TILT, tiltToward } from "./sim-tilt";

const DEVICE = { left: 100, top: 100, width: 200, height: 400 };
const STAGE = { width: 400, height: 800 };
const at = (clientX: number, clientY: number) => tiltToward(DEVICE, STAGE, { clientX, clientY });

describe("tiltToward", () => {
  it("turns the face toward the pointer: right is +y, above is +x", () => {
    expect(at(400, 300).y).toBeCloseTo(MAX_TILT);
    expect(at(0, 300).y).toBeCloseTo(-MAX_TILT);
    expect(at(200, -100).x).toBeCloseTo(MAX_TILT);
    expect(at(200, 700).x).toBeCloseTo(-MAX_TILT);
  });

  it("is flat with the pointer at the device's centre, and never past the most it turns", () => {
    expect(at(200, 300)).toEqual({ x: -0, y: 0 });
    const far = at(5000, -5000);
    expect([far.x, far.y]).toEqual([MAX_TILT, MAX_TILT]);
  });

  it("does not turn in a stage with no size", () => {
    expect(tiltToward(DEVICE, { width: 0, height: 0 }, { clientX: 400, clientY: 300 })).toEqual({ x: 0, y: 0 });
  });
});
