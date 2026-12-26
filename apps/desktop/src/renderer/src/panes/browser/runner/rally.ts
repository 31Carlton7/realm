/**
 * The rally: the hero's leaf on the left, a friendly rival's on the right, and a hex knocked between
 * them. Every return speeds the hex up; a point resets it. The rival is good but slow to turn, so a
 * steep, fast return gets past it. The rules only, stepped in fixed ticks like the other games.
 *
 * Units are world pixels, y points UP, the grass is y = 0 and the court's ceiling is `RALLY.height`.
 * The court's width is fixed when a match starts (the view picks it from the pane's width).
 */
import { seededRandom } from "./games";

export const RALLY = {
  height: 140,
  /** Each leaf's middle stands this far in from its end of the court; it is `half` either side of
   *  its middle tall and `face` thick. */
  inset: 22,
  half: 18,
  face: 4,
  ball: 7,
  /** The hex's speed at a serve, what each return adds, and its ceiling, px/s. */
  serveSpeed: 170,
  hitSpeedUp: 14,
  maxSpeed: 430,
  /** The widest a return leaves the leaf at, off its very tip. */
  maxAngle: (58 * Math.PI) / 180,
  /** The hero's leaf: its speed on the keys, and how fast it chases the pointer. */
  keySpeed: 280,
  chase: 16,
  /** The rival's leaf: its top speed, growing a little with every point the hero wins, and how often
   *  it looks again at where the hex is going. */
  rivalSpeed: 150,
  rivalSpeedUp: 6,
  rivalMaxSpeed: 205,
  rivalLook: 0.11,
  /** How far off the rival reads a return, at most: a base, more per px/s over a serve's speed, and
   *  more per bounce off a wall before the hex reaches it. A leaf meets the hex `half + ball` either
   *  side of its middle, so a misread past that is a point. */
  misread: 4,
  misreadPerSpeed: 0.12,
  misreadPerBounce: 10,
  /** A beat before each serve, so a point lands before the next one starts. */
  serveWait: 0.85,
  /** Points: a return, a point won. The match is over when the rival has won `lives`. */
  hitPoints: 10,
  pointPoints: 100,
  lives: 3,
} as const;

export type RallyEvent = "hit" | "rivalHit" | "wall" | "point" | "miss" | "over";

export type Rally = {
  rand: () => number;
  t: number;
  width: number;
  /** The leaves' middles, and the hero's speed (for the spin it puts on a return). */
  you: number;
  youV: number;
  rival: number;
  /** Where the rival is heading, chosen afresh every `rivalLook`, and off by a little each time. */
  rivalAim: number;
  rivalLookIn: number;
  rivalMiss: number;
  bx: number;
  by: number;
  vx: number;
  vy: number;
  speed: number;
  /** Time left before the hex is served; 0 while it is in play. */
  serveIn: number;
  /** Which way the next serve goes: -1 to the hero, 1 to the rival. */
  serveTo: -1 | 1;
  returns: number;
  won: number;
  lost: number;
  over: boolean;
};

/** How the hero's leaf is moved: arrows held (-1 down, 1 up, 0 none), or a height to chase. */
export type RallyInput = { dir: number; target: number | null };

export function createRally(seed: number, width: number): Rally {
  const mid = RALLY.height / 2;
  return {
    rand: seededRandom(seed), t: 0, width, you: mid, youV: 0, rival: mid, rivalAim: mid, rivalLookIn: 0, rivalMiss: 0,
    bx: width / 2, by: mid, vx: 0, vy: 0, speed: RALLY.serveSpeed, serveIn: RALLY.serveWait, serveTo: -1,
    returns: 0, won: 0, lost: 0, over: false,
  };
}

export const rallyScore = (r: Rally): number => r.returns * RALLY.hitPoints + r.won * RALLY.pointPoints;

const clampLeaf = (y: number) => Math.max(RALLY.half, Math.min(RALLY.height - RALLY.half, y));

/** Where a hex at (x, y) moving (vx, vy) crosses `toX`, bouncing off the floor and the ceiling, and
 *  how many times it bounces on the way. */
export function crossing(x: number, y: number, vx: number, vy: number, toX: number): { y: number; bounces: number } {
  if (vx === 0) return { y, bounces: 0 };
  const t = (toX - x) / vx;
  const lo = RALLY.ball, hi = RALLY.height - RALLY.ball, span = hi - lo;
  // Unfold the bounces: the path is a straight line in a strip mirrored at every wall.
  const straight = y - lo + vy * t;
  let u = straight % (2 * span);
  if (u < 0) u += 2 * span;
  return { y: lo + (u > span ? 2 * span - u : u), bounces: Math.floor(Math.abs(straight < 0 ? straight - span : straight) / span) };
}

export const crossingY = (x: number, y: number, vx: number, vy: number, toX: number): number => crossing(x, y, vx, vy, toX).y;

/** The angle a return leaves the leaf at, from where on the leaf the hex met it: -1 its foot, 1 its tip. */
export const returnAngle = (offset: number): number => Math.max(-1, Math.min(1, offset)) * RALLY.maxAngle;

function serve(r: Rally) {
  const a = (r.rand() - 0.5) * 0.7;
  r.bx = r.width / 2;
  r.by = RALLY.height / 2 + (r.rand() - 0.5) * 40;
  r.speed = RALLY.serveSpeed;
  // A fresh read for the serve: the misread that lost the last point must not hand over the next.
  r.rivalMiss = (r.rand() * 2 - 1) * RALLY.misread;
  r.vx = Math.cos(a) * r.speed * r.serveTo;
  r.vy = Math.sin(a) * r.speed;
}

export function step(r: Rally, input: RallyInput, dt: number): RallyEvent[] {
  const events: RallyEvent[] = [];
  if (r.over) return events;
  r.t += dt;

  // The hero's leaf: the keys move it at a fixed speed; the pointer, chased fast but eased.
  const before = r.you;
  if (input.dir !== 0) r.you = clampLeaf(r.you + Math.sign(input.dir) * RALLY.keySpeed * dt);
  else if (input.target !== null) r.you = clampLeaf(r.you + (clampLeaf(input.target) - r.you) * Math.min(1, RALLY.chase * dt));
  r.youV = (r.you - before) / dt;

  // The rival: every so often it looks at where the hex will cross its line and heads there, off by
  // its miss; between looks it keeps going. With the hex going away it drifts back to the middle.
  r.rivalLookIn -= dt;
  if (r.rivalLookIn <= 0) {
    r.rivalLookIn = RALLY.rivalLook;
    const line = r.width - RALLY.inset - RALLY.face;
    r.rivalAim = r.serveIn === 0 && r.vx > 0 ? crossingY(r.bx, r.by, r.vx, r.vy, line) + r.rivalMiss : RALLY.height / 2;
  }
  const top = Math.min(RALLY.rivalMaxSpeed, RALLY.rivalSpeed + r.won * RALLY.rivalSpeedUp);
  const want = clampLeaf(r.rivalAim) - r.rival;
  r.rival = clampLeaf(r.rival + Math.max(-top * dt, Math.min(top * dt, want)));

  if (r.serveIn > 0) {
    r.serveIn = Math.max(0, r.serveIn - dt);
    if (r.serveIn === 0) serve(r);
    return events;
  }

  r.bx += r.vx * dt;
  r.by += r.vy * dt;
  if (r.by < RALLY.ball) { r.by = RALLY.ball; r.vy = Math.abs(r.vy); events.push("wall"); }
  if (r.by > RALLY.height - RALLY.ball) { r.by = RALLY.height - RALLY.ball; r.vy = -Math.abs(r.vy); events.push("wall"); }

  const youFace = RALLY.inset + RALLY.face;
  const rivalFace = r.width - RALLY.inset - RALLY.face;
  if (r.vx < 0 && r.bx - RALLY.ball <= youFace && r.bx - RALLY.ball > youFace - 12 && hits(r.by, r.you)) {
    r.bx = youFace + RALLY.ball;
    // The hero's moving leaf puts a little of its own speed on the hex.
    bounceOff(r, (r.by - r.you) / (RALLY.half + RALLY.ball), 1, r.youV * 0.12);
    r.returns += 1;
    // How far off the rival reads this return: a little on a slow one, more as the hex gets faster,
    // and more for every bounce it takes off the walls on the way. That is how it is beaten.
    const { bounces } = crossing(r.bx, r.by, r.vx, r.vy, r.width - RALLY.inset - RALLY.face);
    const reach = RALLY.misread + (r.speed - RALLY.serveSpeed) * RALLY.misreadPerSpeed + bounces * RALLY.misreadPerBounce;
    r.rivalMiss = (r.rand() * 2 - 1) * reach;
    events.push("hit");
  } else if (r.vx > 0 && r.bx + RALLY.ball >= rivalFace && r.bx + RALLY.ball < rivalFace + 12 && hits(r.by, r.rival)) {
    r.bx = rivalFace - RALLY.ball;
    bounceOff(r, (r.by - r.rival) / (RALLY.half + RALLY.ball), -1, 0);
    events.push("rivalHit");
  }

  if (r.bx < -RALLY.ball * 2) {
    r.lost += 1;
    events.push("miss");
    if (r.lost >= RALLY.lives) { r.over = true; events.push("over"); return events; }
    r.serveIn = RALLY.serveWait;
    r.serveTo = -1;
  } else if (r.bx > r.width + RALLY.ball * 2) {
    r.won += 1;
    events.push("point");
    r.serveIn = RALLY.serveWait;
    r.serveTo = 1;
  }
  return events;
}

/** Whether a hex at height `by` meets a leaf whose middle is at `leaf`: anywhere along it, the hex's
 *  own radius included, so a touch on the very tip counts as it looks. */
const hits = (by: number, leaf: number) => Math.abs(by - leaf) <= RALLY.half + RALLY.ball;

function bounceOff(r: Rally, offset: number, dir: 1 | -1, spin: number) {
  r.speed = Math.min(RALLY.maxSpeed, r.speed + RALLY.hitSpeedUp);
  const a = returnAngle(offset);
  r.vx = Math.cos(a) * r.speed * dir;
  r.vy = Math.sin(a) * r.speed + spin;
}

export const TICK = 1 / 240;

export function advance(r: Rally, input: RallyInput, frameDt: number): RallyEvent[] {
  const events: RallyEvent[] = [];
  const dt = Math.min(frameDt, 0.1);
  for (let left = dt; left > 1e-9 && !r.over; left -= TICK) events.push(...step(r, input, Math.min(TICK, left)));
  return events;
}
