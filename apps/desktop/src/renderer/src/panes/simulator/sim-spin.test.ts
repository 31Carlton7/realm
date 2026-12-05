import { describe, expect, it } from "vitest";
import { frontOf, lookOf, settled, step, type SpinState } from "./sim-spin";

/** Steps a let-go device at 60 fps until it settles, or for `seconds`. */
function run(s: SpinState, seconds = 10): { end: SpinState; frames: SpinState[] } {
  const frames: SpinState[] = [];
  for (let i = 0; i < seconds * 60 && !settled(s); i++) frames.push((s = step(s, 1 / 60)));
  return { end: s, frames };
}

describe("the Duo let go of", () => {
  it("swings back to front from a turn and a tip, with no speed", () => {
    const { end, frames } = run({ yaw: 70, pitch: -20, vYaw: 0, vPitch: 0 });
    expect(settled(end)).toBe(true);
    expect(frames.length).toBeLessThan(90); // under a second and a half
    expect(Math.abs(end.yaw)).toBeLessThan(0.05);
  });

  it("keeps turning after a fling, slowing, then comes to rest facing front", () => {
    const { end, frames } = run({ yaw: 10, pitch: 0, vYaw: 1500, vPitch: 0 });
    expect(settled(end)).toBe(true);
    const furthest = Math.max(...frames.map((f) => f.yaw));
    expect(furthest).toBeGreaterThan(360); // a whole turn round, not a spring snapping it back
    expect(end.yaw % 360).toBeCloseTo(0, 1);
  });

  it("settles to the nearest front, never unwinding the turns it made", () => {
    expect(frontOf(710)).toBe(720);
    expect(frontOf(-170)).toBe(-0);
    const { end } = run({ yaw: 700, pitch: 0, vYaw: 0, vPitch: 0 });
    expect(end.yaw).toBeCloseTo(720, 1);
  });

  it("faces away past a quarter turn, with its edge on the receding side", () => {
    expect(lookOf({ yaw: 0, pitch: 0 }, 4)).toEqual({ facing: 1, edge: 0 });
    expect(lookOf({ yaw: 180, pitch: 0 }, 4).facing).toBeCloseTo(-1, 6);
    expect(lookOf({ yaw: 30, pitch: 0 }, 4).edge).toBeCloseTo(2, 6);
    expect(lookOf({ yaw: -30, pitch: 0 }, 4).edge).toBeCloseTo(-2, 6);
  });
});
