/**
 * The climber: the hero bounces up from leaf to leaf on its own, and the person steers it left and
 * right. The rules only, with no drawing and no clock, stepped like the runner's so the same seed and
 * the same inputs make the same climb.
 *
 * Units are world pixels, y points UP, the grass it starts on is y = 0, and x runs across a column
 * `CLIMB.width` wide whose two sides are joined: walk off one and you come in at the other.
 */
import { seededRandom } from "./games";

export const CLIMB = {
  /** The column's width, and the height of world the view shows above its camera line. */
  width: 300,
  view: 230,
  /** Downward pull, px/s², and the take-off off a leaf and off a spring. */
  gravity: 980,
  bounce: 450,
  springBounce: 760,
  /** Steering: top speed across, how fast it gets there, and how fast it slows with no input. */
  maxRun: 240,
  accel: 1700,
  friction: 1100,
  /** The hero's feet reach this far either side of its middle when it lands; its body is a ball of
   *  `radius` above its feet for everything it touches. */
  feet: 9,
  radius: 12,
  leafWidth: 54,
  shardRadius: 7,
  critterRadius: 10,
  /** Points: a stretch of height, a shard, a critter landed on. */
  pxPerPoint: 4,
  shardPoints: 10,
  popPoints: 50,
  /** Where the camera keeps the hero: no higher than this share of the view. */
  hold: 0.5,
  /** How much of the view is below the camera line: the grass at the start, then the drop. */
  below: 34,
} as const;

export type LeafKind = "leaf" | "spring" | "crumble" | "drift";
export type Leaf = {
  kind: LeafKind; x: number; y: number; w: number;
  /** A crumbling leaf that has been used falls away, and is never stood on again. */
  broken: boolean;
  /** A drifting leaf's speed across, px/s; it turns at the column's sides. */
  dx: number;
};
export type Shard = { x: number; y: number; taken: boolean };
export type Critter = { x: number; y: number; alive: boolean; dx: number; spin: number };

export type ClimbEvent = "land" | "spring" | "crumble" | "shard" | "pop" | "over";

export type Climb = {
  rand: () => number;
  t: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** The world height at the view's foot. It only ever rises. */
  camera: number;
  /** The highest the hero's feet have been. */
  top: number;
  bonus: number;
  over: boolean;
  leaves: Leaf[];
  shards: Shard[];
  critters: Critter[];
  /** The height of the leaf laid last. */
  laidTo: number;
};

/** How the person is steering: -1 full left, 1 full right, 0 hands off. */
export type ClimbInput = { steer: number };

export function createClimb(seed: number): Climb {
  const climb: Climb = {
    rand: seededRandom(seed), t: 0, x: CLIMB.width / 2, y: 0, vx: 0, vy: 0, camera: 0, top: 0, bonus: 0,
    over: false, leaves: [], shards: [], critters: [], laidTo: 0,
  };
  layWorld(climb);
  return climb;
}

export const climbScore = (c: Climb): number => Math.floor(c.top / CLIMB.pxPerPoint) + c.bonus;

/** The shortest way across from `a` to `b` in a column whose sides are joined. */
export function wrapDelta(a: number, b: number): number {
  const W = CLIMB.width;
  let d = (b - a) % W;
  if (d > W / 2) d -= W;
  if (d < -W / 2) d += W;
  return d;
}

const wrap = (x: number) => ((x % CLIMB.width) + CLIMB.width) % CLIMB.width;

/** How far apart leaves are laid at a height: close at the foot, wider as the climb goes on, never
 *  more than a plain bounce clears with room to steer. */
export function gapAt(height: number, r: number): number {
  const reach = CLIMB.bounce ** 2 / (2 * CLIMB.gravity); // ≈ 103
  const spread = Math.min(1, height / 6000);
  const lo = 30 + spread * 22, hi = 52 + spread * 30;
  return Math.min(reach * 0.84, lo + r * (hi - lo));
}

function layWorld(c: Climb) {
  while (c.laidTo < c.camera + CLIMB.view + 160) {
    const height = c.laidTo;
    const y = height + gapAt(height, c.rand());
    const r = c.rand();
    // Kinds come in as the climb goes up: springs early, as a treat; dry leaves and drifting ones later.
    let kind: LeafKind = "leaf";
    if (height > 160 && r < 0.07) kind = "spring";
    else if (height > 700 && r < 0.2) kind = "crumble";
    else if (height > 1400 && r < 0.32) kind = "drift";
    const w = kind === "drift" ? CLIMB.leafWidth - 6 : CLIMB.leafWidth - Math.min(14, height / 600);
    const x = w / 2 + c.rand() * (CLIMB.width - w);
    const dx = kind === "drift" ? (c.rand() < 0.5 ? -1 : 1) * (40 + Math.min(50, height / 120)) : 0;
    c.leaves.push({ kind, x, y, w, broken: false, dx });
    // A dry leaf holds once: lay a sound one near it, so a climb never hangs on a leaf that crumbles.
    if (kind === "crumble") {
      const y2 = y + 14 + c.rand() * 20;
      const w2 = CLIMB.leafWidth - 6;
      // Kept whole inside the column: a leaf is drawn once, so one across the join would be half air.
      const x2 = Math.max(w2 / 2, Math.min(CLIMB.width - w2 / 2, wrap(x + CLIMB.width / 2 + (c.rand() - 0.5) * 80)));
      c.leaves.push({ kind: "leaf", x: x2, y: y2, w: w2, broken: false, dx: 0 });
    }
    const extra = c.rand();
    if (extra < 0.3) {
      // A trail of hexes rising off the leaf, where the bounce will carry the hero.
      for (let i = 0; i < 3; i++) c.shards.push({ x, y: y + 26 + i * 20, taken: false });
    } else if (extra < 0.38 && height > 1100) {
      // A roller floating in the gap above, away from the leaf, steering round it or landing on it.
      const cx = wrap(x + CLIMB.width / 2);
      c.critters.push({ x: cx, y: y + 50, alive: true, dx: c.rand() < 0.5 ? -30 : 30, spin: 0 });
    }
    c.laidTo = y;
  }
  const floor = c.camera - 80;
  c.leaves = c.leaves.filter((l) => l.y > floor);
  c.shards = c.shards.filter((s) => s.y > floor && !s.taken);
  c.critters = c.critters.filter((k) => k.y > floor && k.alive);
}

/** Advance the climb by `dt` seconds. Returns what happened, for sound and the drawing's flourishes. */
export function step(c: Climb, input: ClimbInput, dt: number): ClimbEvent[] {
  const events: ClimbEvent[] = [];
  if (c.over) return events;
  c.t += dt;

  // Across: towards the steer's speed, eased; with hands off, slowing to a stop.
  const steer = Math.max(-1, Math.min(1, input.steer));
  const want = steer * CLIMB.maxRun;
  const rate = steer === 0 ? CLIMB.friction : CLIMB.accel;
  c.vx += Math.max(-rate * dt, Math.min(rate * dt, want - c.vx));
  c.x = wrap(c.x + c.vx * dt);

  for (const l of c.leaves) {
    if (l.dx !== 0) {
      l.x += l.dx * dt;
      if (l.x < l.w / 2) { l.x = l.w / 2; l.dx = -l.dx; }
      if (l.x > CLIMB.width - l.w / 2) { l.x = CLIMB.width - l.w / 2; l.dx = -l.dx; }
    }
  }
  for (const k of c.critters) {
    k.x += k.dx * dt;
    k.spin += (k.dx * dt) / CLIMB.critterRadius;
    // Turned by the side it is on, so one laid inside the margin walks out of it rather than jittering.
    if (k.x < 20) k.dx = Math.abs(k.dx);
    else if (k.x > CLIMB.width - 20) k.dx = -Math.abs(k.dx);
  }

  const prevY = c.y;
  c.vy -= CLIMB.gravity * dt;
  c.y += c.vy * dt;

  // Landing: only on the way down, only feet that cross a leaf's top this tick. Rising through a leaf
  // from below is fine, as it is in every game of this kind.
  if (c.vy < 0) {
    if (prevY >= 0 && c.y <= 0) land(c, 0, CLIMB.bounce, events, "land");
    else {
      for (const l of c.leaves) {
        if (l.broken || prevY < l.y || c.y > l.y) continue;
        if (Math.abs(wrapDelta(l.x, c.x)) > l.w / 2 + CLIMB.feet) continue;
        if (l.kind === "spring") land(c, l.y, CLIMB.springBounce, events, "spring");
        else {
          land(c, l.y, CLIMB.bounce, events, "land");
          if (l.kind === "crumble") { l.broken = true; events.push("crumble"); }
        }
        break;
      }
    }
  }

  // Things the body touches: a ball `radius` above the feet.
  const cy = c.y + CLIMB.radius;
  for (const s of c.shards) {
    if (s.taken) continue;
    if (Math.hypot(wrapDelta(s.x, c.x), s.y - cy) < CLIMB.radius + CLIMB.shardRadius) {
      s.taken = true;
      c.bonus += CLIMB.shardPoints;
      events.push("shard");
    }
  }
  for (const k of c.critters) {
    if (!k.alive) continue;
    if (Math.hypot(wrapDelta(k.x, c.x), k.y - cy) < CLIMB.radius + CLIMB.critterRadius - 3) {
      if (c.vy < 0 && cy > k.y + 3) {
        // Coming down on it from above: it pops, and the hero bounces off it.
        k.alive = false;
        c.bonus += CLIMB.popPoints;
        c.vy = CLIMB.bounce;
        events.push("pop");
      } else {
        c.over = true;
        events.push("over");
        return events;
      }
    }
  }

  c.top = Math.max(c.top, c.y);
  c.camera = Math.max(c.camera, c.y - CLIMB.view * CLIMB.hold);
  // Off the foot of the view, the hero's head and all: the climb is over.
  if (c.y + 40 < c.camera - CLIMB.below) {
    c.over = true;
    events.push("over");
    return events;
  }
  layWorld(c);
  return events;
}

function land(c: Climb, y: number, speed: number, events: ClimbEvent[], event: ClimbEvent) {
  c.y = y;
  c.vy = speed;
  events.push(event);
}

export const TICK = 1 / 240;

/** Advance by a frame's worth of time in fixed ticks. */
export function advance(c: Climb, input: ClimbInput, frameDt: number): ClimbEvent[] {
  const events: ClimbEvent[] = [];
  const dt = Math.min(frameDt, 0.1);
  for (let left = dt; left > 1e-9 && !c.over; left -= TICK) events.push(...step(c, input, Math.min(TICK, left)));
  return events;
}
