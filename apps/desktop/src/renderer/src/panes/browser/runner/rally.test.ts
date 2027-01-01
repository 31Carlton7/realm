import { describe, expect, it } from "vitest";
import { createRally, crossingY, RALLY, rallyScore, returnAngle, step, TICK, type Rally } from "./rally";

const WIDTH = 400;

/** A match with the hex already in play at (bx, by), going (vx, vy). */
function inPlay(bx: number, by: number, vx: number, vy: number): Rally {
  const r = createRally(1, WIDTH);
  Object.assign(r, { serveIn: 0, bx, by, vx, vy, speed: Math.hypot(vx, vy) });
  return r;
}

function play(r: Rally, seconds: number, input: (r: Rally) => { dir: number; target: number | null } = () => ({ dir: 0, target: null })) {
  const events: string[] = [];
  for (let i = 0, n = Math.round(seconds / TICK); i < n && !r.over; i++) events.push(...step(r, input(r), TICK));
  return events;
}

describe("returns", () => {
  it("leave straight off the middle of the leaf and steeper towards its ends", () => {
    expect(returnAngle(0)).toBe(0);
    expect(returnAngle(0.5)).toBeCloseTo(RALLY.maxAngle / 2);
    expect(returnAngle(-1)).toBeCloseTo(-RALLY.maxAngle);
    expect(returnAngle(3)).toBeCloseTo(RALLY.maxAngle);
  });

  it("count a touch on the very tip, hex radius and all, and miss past it", () => {
    const tip = inPlay(60, RALLY.height / 2 + RALLY.half + RALLY.ball - 1, -200, 0);
    expect(play(tip, 0.3)).toContain("hit");
    const past = inPlay(60, RALLY.height / 2 + RALLY.half + RALLY.ball + 2, -200, 0);
    expect(play(past, 0.3)).not.toContain("hit");
  });

  it("speed the hex up with every return, to a ceiling", () => {
    const r = inPlay(60, RALLY.height / 2, -RALLY.serveSpeed, 0);
    play(r, 0.4);
    expect(r.speed).toBe(RALLY.serveSpeed + RALLY.hitSpeedUp);
    expect(r.vx).toBeGreaterThan(0);
    r.speed = RALLY.maxSpeed;
    r.bx = 60; r.vx = -300; r.by = r.you;
    play(r, 0.3);
    expect(r.speed).toBe(RALLY.maxSpeed);
  });
});

describe("the walls", () => {
  it("bounce the hex off the floor and the ceiling", () => {
    const r = inPlay(200, RALLY.ball + 1, 0.0001, -100);
    expect(play(r, 0.05)).toContain("wall");
    expect(r.vy).toBeGreaterThan(0);
  });

  it("are where the rival looks for the crossing", () => {
    // Straight across: the same height. Up into the ceiling and back: mirrored about it.
    expect(crossingY(0, 50, 100, 0, 200)).toBeCloseTo(50);
    const hi = RALLY.height - RALLY.ball;
    expect(crossingY(0, hi - 10, 100, 100, 100)).toBeCloseTo(hi - 90);
    // Checked against stepping the hex for real.
    const r = inPlay(100, 30, 160, 230);
    const predicted = crossingY(r.bx, r.by, r.vx, r.vy, 300);
    while (r.bx < 300) step(r, { dir: 0, target: null }, TICK);
    expect(r.by).toBeCloseTo(predicted, -0.5);
  });
});

describe("points", () => {
  it("go to the rival when the hex gets past the hero, and end the match at the last life", () => {
    const r = inPlay(30, 10, -250, 0);
    r.you = RALLY.height - RALLY.half;
    expect(play(r, 0.3)).toContain("miss");
    expect(r.lost).toBe(1);
    expect(r.serveIn).toBeGreaterThan(0);
    r.lost = RALLY.lives - 1;
    Object.assign(r, { serveIn: 0, bx: 30, by: 10, vx: -250, vy: 0 });
    expect(play(r, 0.3)).toContain("over");
    expect(r.over).toBe(true);
  });

  it("score the returns and the points won", () => {
    const r = createRally(1, WIDTH);
    r.returns = 4; r.won = 2;
    expect(rallyScore(r)).toBe(4 * RALLY.hitPoints + 2 * RALLY.pointPoints);
  });

  it("serve again after a beat, towards whoever lost the point", () => {
    const r = inPlay(WIDTH - 10, 10, 300, 0);
    r.rival = RALLY.height - RALLY.half;
    expect(play(r, 0.2)).toContain("point");
    play(r, RALLY.serveWait + 0.05);
    expect(r.serveIn).toBe(0);
    expect(r.vx).toBeGreaterThan(0);
  });
});

describe("the rival", () => {
  it("returns a slow, gentle hex", () => {
    const r = inPlay(200, 70, RALLY.serveSpeed, 30);
    expect(play(r, 2)).toContain("rivalHit");
    expect(r.lost + r.won).toBe(0);
  });

  it("reads a serve afresh, so a point lost to a misread never hands it the next one", () => {
    const r = inPlay(WIDTH - 10, 10, 300, 0);
    r.rival = RALLY.height - RALLY.half;
    r.rivalMiss = 500;
    play(r, 0.2);
    play(r, RALLY.serveWait + 0.02);
    expect(Math.abs(r.rivalMiss)).toBeLessThanOrEqual(RALLY.misread);
  });

  it("can be beaten: a fast return off the leaf's tip gets past it", () => {
    let beaten = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = createRally(seed, WIDTH);
      Object.assign(r, { serveIn: 0, bx: 60, by: RALLY.height / 2, vx: -300, vy: 0, speed: 380, rival: RALLY.half });
      // Meet it with the top of the leaf, sending it off at the steepest angle, away from the rival.
      r.you = RALLY.height / 2 - RALLY.half - RALLY.ball + 2;
      const events = play(r, 2.5, () => ({ dir: 0, target: null }));
      if (events.includes("point")) beaten++;
    }
    expect(beaten).toBeGreaterThan(3);
    expect(beaten).toBeLessThan(20);
  });
});
