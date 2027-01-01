/**
 * The climber on the page: draws a climb and feeds it the steer. The rules are `climber.ts`; the loop,
 * the pause rules, sound and the best score are `arcade.ts`'s.
 *
 * The column is drawn at the middle of the view, with a vine down each side where the two sides join,
 * and the hills it started from sinking away under it. The camera eases after the hero; under Reduce
 * motion it keeps up at once, the clouds stand still, and the hero lands without a squash.
 */
import { ArcadeView, stamp, type ArcadeViewOptions, type PointerKind } from "./arcade";
import { advance, CLIMB, climbScore, createClimb, wrapDelta, type Climb, type ClimbEvent, type Leaf } from "./climber";
import { formatScore } from "./games";
import { ageEffects, cloudShape, critter, decor, drawEffects, drawEffectWords, earth, grass, hash, hillRange, leaf, shard, type Effect, type Palette } from "./scenery";

const HERO_SIZE = 40;
const CLIMBER_KEYS = new Set([" ", "ArrowUp", "w", "W", "ArrowLeft", "a", "A", "ArrowRight", "d", "D"]);
/** A leaf that gave way, falling and turning as it goes, until it is out of sight. */
type Fallen = { x: number; y: number; w: number; vy: number; turn: number; age: number };

export class ClimberView extends ArcadeView {
  private climb: Climb = createClimb(1);
  /** Keys held, each a direction; the pointer's steer while it is down. */
  private keys = { left: false, right: false };
  private aim: number | null = null;
  private cam = 0;
  /** Time since the last landing, and how hard it was, for the squash. */
  private landed = 9;
  private landHard = 1;
  private facing = 1;
  private effects: Effect[] = [];
  private fallen: Fallen[] = [];
  private crumbled = new WeakSet<Leaf>();

  constructor(canvas: HTMLCanvasElement, opts: ArcadeViewOptions) {
    super(canvas, opts, "realm.climber.best");
    this.ready();
  }

  score() { return climbScore(this.climb); }

  press() {
    if (this.state === "paused") this.resume();
    else if (this.state !== "running") this.start();
  }

  steerKey(dir: "left" | "right", down: boolean) {
    this.keys[dir] = down;
    if (down && this.state !== "running") this.press();
  }

  takes(key: string) { return CLIMBER_KEYS.has(key); }

  key(key: string, down: boolean) {
    if (key === " " || key === "ArrowUp" || key === "w" || key === "W") { if (down) this.press(); return true; }
    if (key === "ArrowLeft" || key === "a" || key === "A") { this.steerKey("left", down); return true; }
    if (key === "ArrowRight" || key === "d" || key === "D") { this.steerKey("right", down); return true; }
    return false;
  }

  /** While the pointer is down, the hero steers towards it. */
  pointer(type: PointerKind, x: number) {
    if (type === "down") { this.press(); this.aim = x; }
    else if (type === "move") { if (this.aim !== null) this.aim = x; }
    else this.aim = null;
  }

  protected onPause() { this.keys = { left: false, right: false }; this.aim = null; }

  protected newRound() {
    this.climb = createClimb((Math.random() * 2 ** 32) >>> 0);
    this.cam = 0;
    this.landed = 9;
    this.effects = [];
    this.fallen = [];
  }

  private layout() {
    // The column and a little of each side fit the width; the height of world shown follows the view.
    const k = Math.min(this.height / CLIMB.view, this.width / (CLIMB.width + 24));
    const W = this.width / k, H = this.height / k;
    return { k, W, H, x0: (W - CLIMB.width) / 2 };
  }

  private steer(): number {
    if (this.keys.left !== this.keys.right) return this.keys.left ? -1 : 1;
    if (this.aim === null) return 0;
    const { k, x0 } = this.layout();
    const rect = this.canvas.getBoundingClientRect();
    const target = (this.aim - rect.left) / k - x0;
    // Full speed past a short reach, easing in as the hero comes under the finger.
    return Math.max(-1, Math.min(1, wrapDelta(this.climb.x, target) / 28));
  }

  protected update(dt: number) {
    const events = advance(this.climb, { steer: this.steer() }, dt);
    this.react(events);
    const c = this.climb;
    if (Math.abs(c.vx) > 20) this.facing = Math.sign(c.vx);
    this.landed += dt;
    // The camera eases up to the rules' camera, so a spring's climb reads as a lift, not a cut.
    this.cam = this.reduced() ? c.camera : this.cam + (c.camera - this.cam) * Math.min(1, dt * 9);
    this.effects = ageEffects(this.effects, dt);
    for (const f of this.fallen) { f.vy -= CLIMB.gravity * 0.6 * dt; f.y += f.vy * dt; f.turn += dt * 2.4; f.age += dt; }
    this.fallen = this.fallen.filter((f) => f.age < 1.4);
  }

  private react(events: ClimbEvent[]) {
    const c = this.climb;
    const still = this.reduced();
    for (const e of events) {
      this.sfx(e === "over" ? "over" : e);
      if (e === "land" || e === "spring") {
        this.landed = 0;
        this.landHard = e === "spring" ? 1.6 : 1;
        if (!still) this.effects.push({ kind: "dust", x: c.x, y: c.y, age: 0 });
      } else if (e === "crumble") {
        // The hero has bounced off by the end of the frame, so the leaf is found by being newly broken.
        const l = c.leaves.find((x) => x.broken && !this.crumbled.has(x));
        if (l) {
          this.crumbled.add(l);
          if (!still) this.fallen.push({ x: l.x, y: l.y, w: l.w, vy: 0, turn: 0, age: 0 });
          if (!still) this.effects.push({ kind: "puff", x: l.x, y: l.y, age: 0 });
        }
      } else if ((e === "shard" || e === "pop") && !still) {
        const cy = c.y + CLIMB.radius;
        this.effects.push({ kind: "spark", x: c.x, y: cy, age: 0 });
        this.effects.push({ kind: "points", x: c.x, y: cy + CLIMB.radius + 6, age: 0, text: `+${e === "shard" ? CLIMB.shardPoints : CLIMB.popPoints}` });
      } else if (e === "over") {
        this.effects = [];
        this.finish();
      }
    }
  }

  protected draw(ctx: CanvasRenderingContext2D, p: Palette) {
    const c = this.climb;
    const still = this.reduced();
    const { k, W, H, x0 } = this.layout();
    const cam = this.cam;
    const sx = (x: number) => x0 + x;
    const sy = (y: number) => H - CLIMB.below - (y - cam);
    ctx.setTransform(this.dpr * k, 0, 0, this.dpr * k, 0, 0);

    // The sky: clouds drifting past slower than the climb, and the hills sinking away underneath.
    ctx.fillStyle = p.accent;
    ctx.globalAlpha = 0.09;
    const drift = still ? 0 : c.t * 6;
    for (let i = Math.floor(cam * 0.35 / 70) - 1; i < Math.floor((cam * 0.35 + H) / 70) + 2; i++) {
      const r = hash(i * 7 + 3);
      if (r < 0.3) continue;
      const y = H - (i * 70 - cam * 0.35) - hash(i * 5) * 30;
      const x = ((hash(i * 13 + 1) * (W + 80) + drift * (0.5 + r)) % (W + 80)) - 50;
      ctx.beginPath();
      cloudShape(ctx, x, y, 0.8 + r * 0.6);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    const ground = sy(0);
    if (ground < H + 10) {
      hillRange(ctx, W, ground, p.green, 0);
      for (let i = -6; i <= 6; i++) decor(ctx, i + 20, sx(CLIMB.width / 2 + i * 26 + hash(i + 50) * 12), ground, p);
      earth(ctx, W, ground, 40, 0, p);
      grass(ctx, 0, W, ground, 0, p.green);
    }

    // The vines down the column's two sides, where walking off one brings the hero in at the other.
    for (const side of [0, CLIMB.width]) vine(ctx, sx(side), H, Math.min(H + 10, ground), cam, p);

    // Height marks every hundred points, quiet, on the left vine.
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.font = `500 10px ${p.font}`;
    ctx.fillStyle = p.ink3;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const step = 100 * CLIMB.pxPerPoint;
    for (let m = Math.max(1, Math.ceil(cam / step)); m * step < cam + H; m++) {
      ctx.fillText(String(m * 100), (sx(0) - 8) * k, sy(m * step) * k);
    }
    ctx.restore();

    // Leaves, the fallen ones under the rest.
    for (const f of this.fallen) {
      ctx.save();
      ctx.translate(sx(f.x), sy(f.y));
      ctx.rotate(f.turn * 0.4);
      leaf(ctx, -f.w / 2, 0, f.w, 8, p.orange, p.ink, Math.max(0, 1 - f.age / 1.4));
      ctx.restore();
    }
    for (const l of c.leaves) {
      if (l.broken) continue;
      const y = sy(l.y);
      if (y < -20 || y > H + 20) continue;
      drawLeaf(ctx, l, sx(l.x), y, c.t, still, p);
    }

    for (const s of c.shards) {
      if (s.taken) continue;
      const y = sy(s.y);
      if (y < -10 || y > H + 10) continue;
      const turn = still ? 1 : Math.max(0.25, Math.abs(Math.cos(c.t * 4 + s.y * 0.05)));
      shard(ctx, sx(s.x), y, CLIMB.shardRadius, turn, p);
    }
    for (const r of c.critters) {
      if (!r.alive) continue;
      critter(ctx, sx(r.x), sy(r.y), CLIMB.critterRadius, still ? 0 : r.spin, p, wrapDelta(r.x, c.x) < 0 ? -1 : 1);
    }

    drawEffects(ctx, this.effects, sx, sy, p);

    // The hero, squashed as it lands and stretched as it rises, drawn again at the far side while
    // it is half through the join, so it never pops from one side to the other.
    const img = this.state === "over" ? this.sprites?.over : this.sprites?.run;
    if (img) {
      let sxs = 1, sys = 1;
      if (!still) {
        const t = this.landed;
        const give = Math.exp(-t * 13) * Math.cos(t * 30) * 0.22 * this.landHard;
        const rise = Math.max(0, Math.min(0.1, (c.vy / CLIMB.bounce) * 0.08));
        sys = 1 - give + rise;
        sxs = 1 + give * 0.8 - rise * 0.6;
      }
      const tilt = still ? 0 : (c.vx / CLIMB.maxRun) * 0.12;
      ctx.save();
      ctx.beginPath();
      ctx.rect(sx(0) - 2, -20, CLIMB.width + 4, H + 40);
      ctx.clip();
      for (const off of [-CLIMB.width, 0, CLIMB.width]) {
        const hx = sx(c.x + off);
        if (hx < sx(0) - HERO_SIZE || hx > sx(CLIMB.width) + HERO_SIZE) continue;
        stamp(ctx, img, hx, sy(c.y), HERO_SIZE, { sx: sxs, sy: sys, tilt, flip: this.facing < 0 });
      }
      ctx.restore();
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    drawEffectWords(ctx, this.effects, sx, sy, k, p);
    const best = `Best ${formatScore(this.best)}`;
    if (this.state === "idle") this.drawTitle(ctx, p, "Press Space to climb", [`Arrows or the pointer to steer  ·  ${best}`]);
    else if (this.state === "paused") this.drawTitle(ctx, p, "Paused", ["Space to carry on"]);
    else if (this.state === "over") this.drawTitle(ctx, p, "Climb over", [`${formatScore(this.score())}  ·  ${best}`, "Space to climb again"]);
  }
}

/** A vine down the view at `x` as far as `bottom` (the grass, while it shows): a stem swaying a
 *  little, with leaves along it at fixed heights, so it scrolls with the climb. */
function vine(ctx: CanvasRenderingContext2D, x: number, H: number, bottom: number, cam: number, p: Palette) {
  ctx.strokeStyle = p.green;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let y = -10; y <= bottom; y += 6) {
    const wy = cam + (H - y);
    const vx = x + Math.sin(wy * 0.045) * 2.4;
    if (y === -10) ctx.moveTo(vx, y); else ctx.lineTo(vx, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 0.4;
  const gap = 34;
  for (let n = Math.floor(cam / gap); n * gap < cam + H + gap; n++) {
    const y = H - CLIMB.below - (n * gap - cam);
    if (y > bottom - 4) continue;
    const side = n % 2 === 0 ? 1 : -1;
    const vx = x + Math.sin(n * gap * 0.045) * 2.4;
    ctx.save();
    ctx.translate(vx, y);
    ctx.rotate(side > 0 ? -0.5 : Math.PI + 0.5);
    leaf(ctx, 0, 0, 9, 3.2, p.green, p.green, 1);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/** One leaf to stand on, by its kind. */
function drawLeaf(ctx: CanvasRenderingContext2D, l: Leaf, x: number, y: number, t: number, still: boolean, p: Palette) {
  const x0 = x - l.w / 2;
  if (l.kind === "drift") {
    // A small cloud that carries the hero across.
    ctx.fillStyle = p.ink;
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    cloudShape(ctx, x0 + 6, y + 3, l.w / 34);
    ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.fillRect(x0 + 6, y - 0.5, l.w - 12, 1.2);
    ctx.globalAlpha = 1;
    return;
  }
  const dry = l.kind === "crumble";
  // A shadow under the leaf, so it reads as standing off the sky.
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.ellipse(x, y + 9, l.w * 0.4, 2.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  leaf(ctx, x0, y + 3, l.w, 8, dry ? p.orange : p.green, dry ? p.ink : "#fff", dry ? 0.75 : 1);
  if (dry) {
    // Cracks across it: this one gives way.
    ctx.strokeStyle = p.ink;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 6, y - 2); ctx.lineTo(x - 2, y + 3); ctx.lineTo(x - 4, y + 6);
    ctx.moveTo(x + 9, y - 1); ctx.lineTo(x + 6, y + 4);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (l.kind === "spring") {
    // A coiled sprout on the leaf, bobbing a little while it waits.
    const bob = still ? 0 : Math.sin(t * 6 + l.x) * 1.2;
    ctx.strokeStyle = p.orange;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const u = i / 12;
      const px = x + Math.sin(u * Math.PI * 4) * 4;
      const py = y - u * (9 + bob);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.fillStyle = p.orange;
    ctx.beginPath();
    ctx.arc(x, y - 11 - bob, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.arc(x - 1, y - 12 - bob, 1.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}
