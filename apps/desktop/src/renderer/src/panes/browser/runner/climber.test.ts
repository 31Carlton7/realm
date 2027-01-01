import { describe, expect, it } from "vitest";
import { advance, CLIMB, climbScore, createClimb, gapAt, step, TICK, wrapDelta, type Climb, type Leaf } from "./climber";

/** A climb with only the leaves a test lays, the hero falling onto them from `y`. */
function bare(leaves: Partial<Leaf>[] = [], y = 0): Climb {
  const c = createClimb(1);
  c.leaves = leaves.map((l) => ({ kind: "leaf", x: CLIMB.width / 2, y: 0, w: CLIMB.leafWidth, broken: false, dx: 0, ...l }));
  c.shards = [];
  c.critters = [];
  c.laidTo = Infinity;
  c.y = y;
  return c;
}

const hands = { steer: 0 };

function play(c: Climb, seconds: number, steer = 0) {
  const events: string[] = [];
  let peak = c.y;
  for (let i = 0, n = Math.round(seconds / TICK); i < n && !c.over; i++) {
    events.push(...step(c, { steer }, TICK));
    peak = Math.max(peak, c.y);
  }
  return { events, peak };
}

describe("bouncing", () => {
  it("bounces off the grass on its own, to v²/2g", () => {
    const c = bare();
    const { events, peak } = play(c, 1);
    expect(events[0]).toBe("land");
    expect(Math.abs(peak - CLIMB.bounce ** 2 / (2 * CLIMB.gravity))).toBeLessThan(1.5);
  });

  it("lands on a leaf only on the way down, and rises through it from below", () => {
    const c = bare([{ y: 60 }]);
    const { events } = play(c, 0.3); // up from the grass, through the leaf
    expect(events.filter((e) => e === "land")).toHaveLength(1);
    expect(c.y).toBeGreaterThan(60);
    // Falling back, it stands on the leaf this time, not the grass.
    while (c.vy > 0 || c.y > 61) step(c, hands, TICK);
    expect(c.y).toBeCloseTo(60, 0);
  });

  it("goes past a leaf it does not reach across, feet and all", () => {
    const miss = bare([{ y: 20, x: CLIMB.width / 2 + CLIMB.leafWidth / 2 + CLIMB.feet + 2 }], 40);
    expect(play(miss, 0.2).events).not.toContain("land");
    const edge = bare([{ y: 20, x: CLIMB.width / 2 + CLIMB.leafWidth / 2 + CLIMB.feet - 1 }], 40);
    expect(play(edge, 0.2).events).toContain("land");
  });

  it("goes much higher off a spring", () => {
    const c = bare([{ y: 20, kind: "spring" }], 21);
    const { events, peak } = play(c, 1.2);
    expect(events[0]).toBe("spring");
    expect(peak - 20).toBeGreaterThan(CLIMB.springBounce ** 2 / (2 * CLIMB.gravity) - 2);
  });

  it("a dry leaf holds once, then gives way", () => {
    const c = bare([{ y: 20, kind: "crumble" }], 21);
    expect(play(c, 0.1).events).toEqual(["land", "crumble"]);
    expect(c.leaves[0]!.broken).toBe(true);
  });

  it("runs the same at 60 and 144 frames a second", () => {
    const a = bare(), b = bare();
    for (let i = 0; i < 60; i++) advance(a, { steer: 1 }, 1 / 60);
    for (let i = 0; i < 144; i++) advance(b, { steer: 1 }, 1 / 144);
    expect(b.x).toBeCloseTo(a.x, 0);
    expect(b.y).toBeCloseTo(a.y, 0);
  });
});

describe("steering", () => {
  it("eases up to its top speed and back to a stop", () => {
    const c = bare();
    play(c, 0.05, 1);
    expect(c.vx).toBeGreaterThan(0);
    expect(c.vx).toBeLessThan(CLIMB.maxRun);
    play(c, 0.5, 1);
    expect(c.vx).toBeCloseTo(CLIMB.maxRun, 5);
    play(c, 0.5, 0);
    expect(c.vx).toBe(0);
  });

  it("walks off one side and comes in at the other", () => {
    const c = bare();
    c.x = 2;
    play(c, 0.4, -1);
    expect(c.x).toBeGreaterThan(CLIMB.width / 2);
    expect(c.x).toBeLessThan(CLIMB.width);
  });

  it("lands on a leaf across the join", () => {
    const c = bare([{ x: 4, y: 20 }], 40);
    c.x = CLIMB.width - 4;
    expect(play(c, 0.2).events).toContain("land");
    expect(wrapDelta(CLIMB.width - 4, 4)).toBe(8);
  });
});

describe("the world", () => {
  it("is the same from the same seed", () => {
    expect(createClimb(9).leaves).toEqual(createClimb(9).leaves);
    expect(createClimb(9).leaves).not.toEqual(createClimb(10).leaves);
  });

  it("never lays the next leaf higher than a plain bounce reaches", () => {
    const reach = CLIMB.bounce ** 2 / (2 * CLIMB.gravity);
    for (let h = 0; h < 20_000; h += 500) for (const r of [0, 0.5, 1]) expect(gapAt(h, r)).toBeLessThan(reach * 0.85);
  });

  it("can always go on from the leaves it lays: a climb with good steering keeps climbing", () => {
    // Steer at the highest sound leaf this bounce can still reach, as a person would, and see the climb
    // rise a long way.
    for (const seed of [1, 2, 3, 4, 5]) {
      const c = createClimb(seed);
      c.critters = [];
      for (let i = 0; i < 240 * 40 && !c.over; i++) {
        const apex = c.y + Math.max(0, c.vy) ** 2 / (2 * CLIMB.gravity);
        const next = c.leaves.filter((l) => !l.broken && l.kind !== "drift" && l.y < apex - 3).sort((a, b) => b.y - a.y)[0];
        const steer = next ? Math.max(-1, Math.min(1, wrapDelta(c.x, next.x) / 10)) : 0;
        c.critters = [];
        step(c, { steer }, TICK);
      }
      expect(c.top, `seed ${seed}`).toBeGreaterThan(3000);
    }
  });

  it("lays every leaf whole inside the column, never across the join, which is drawn once", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const c = createClimb(seed);
      c.camera = 30_000;
      for (let i = 0; i < 60; i++) { c.camera += 400; step(c, hands, TICK); c.over = false; }
      for (const l of c.leaves) {
        expect(l.x - l.w / 2).toBeGreaterThanOrEqual(-1e-9);
        expect(l.x + l.w / 2).toBeLessThanOrEqual(CLIMB.width + 1e-9);
      }
    }
  });

  it("walks a roller laid at the edge out of it", () => {
    const c = bare([], 400);
    c.critters = [{ x: 5, y: 900, alive: true, dx: -30, spin: 0 }];
    for (let i = 0; i < 240; i++) { c.y = 400; c.vy = 0; step(c, hands, TICK); }
    expect(c.critters[0]!.x).toBeGreaterThan(25);
  });

  it("ends the climb once the hero drops off the foot of the view", () => {
    const c = bare([], 0);
    c.camera = 500;
    c.y = 450;
    c.vy = 0;
    expect(play(c, 2).events).toContain("over");
  });
});

describe("score", () => {
  it("is the height reached, plus the hexes and the rollers popped", () => {
    const c = bare([], 0);
    c.shards = [{ x: CLIMB.width / 2, y: 40, taken: false }];
    play(c, 0.4);
    expect(c.bonus).toBe(CLIMB.shardPoints);
    expect(climbScore(c)).toBe(Math.floor(c.top / CLIMB.pxPerPoint) + CLIMB.shardPoints);
  });

  it("pops a roller landed on from above, and ends on one met from below", () => {
    const top = bare([], 60);
    top.critters = [{ x: CLIMB.width / 2, y: 40, alive: true, dx: 0, spin: 0 }];
    top.vy = -50;
    const { events } = play(top, 0.3);
    expect(events).toContain("pop");
    expect(top.over).toBe(false);
    expect(top.vy).toBeGreaterThan(0);

    const below = bare([], 0);
    below.critters = [{ x: CLIMB.width / 2, y: 60, alive: true, dx: 0, spin: 0 }];
    expect(play(below, 0.4).events).toContain("over");
  });
});
