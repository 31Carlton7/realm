/**
 * The runner on the page: draws a run and feeds it presses. The rules are `runner.ts`; the loop, the
 * pause rules, sound and the best score are `arcade.ts`'s.
 *
 * The world is drawn to the view's height, so a wider pane sees further ahead rather than a bigger
 * hero. Everything is painted from the window's own tokens, and the sky is left clear: the pane's
 * ground shows through. Under Reduce motion the hills stand still, the ball does not spin and nothing
 * sparkles.
 */
import { ArcadeView, stamp, type ArcadeViewOptions, type PointerKind } from "./arcade";
import { formatScore } from "./games";
import { advance, createRun, heroCentre, RUN, score, type Run, type RunEvent } from "./runner";
import { ageEffects, ball, clouds, critter, decor, drawEffects, drawEffectWords, earth, grass, hash, hillRange, shard, type Effect, type Palette } from "./scenery";

/** How many game pixels tall the view is, whatever its CSS height: the canvas scales the world to fit,
 *  so a taller view (the stylesheet grows it with the pane's width) draws everything bigger. */
const WORLD_HEIGHT = 170;
/** How much of it is earth below the running line. */
const EARTH = 30;
/** The Realmite on its feet, in game pixels: its body about as wide as the ball it curls into. */
const HERO_SIZE = 46;
/** The world's own scenery, laid by position so it scrolls with the ground and is the same each pass. */
const DECOR_STEP = 70;
const JUMP_KEYS = new Set([" ", "ArrowUp", "w", "W"]);

export class RunnerView extends ArcadeView {
  private run: Run = createRun(1);
  private pressed = false;
  private held = false;
  private effects: Effect[] = [];

  constructor(canvas: HTMLCanvasElement, opts: ArcadeViewOptions) {
    super(canvas, opts, "realm.runner.best");
    this.ready();
  }

  score() { return score(this.run); }

  /** A jump key or the pointer went down: starts a run that is not going, jumps in one that is. */
  press() {
    this.held = true;
    if (this.state === "running") this.pressed = true;
    else if (this.state === "paused") this.resume();
    else this.start();
  }

  release() { this.held = false; }

  takes(key: string) { return JUMP_KEYS.has(key); }

  key(key: string, down: boolean) {
    if (!JUMP_KEYS.has(key)) return false;
    if (down) this.press(); else this.release();
    return true;
  }

  pointer(type: PointerKind) {
    if (type === "down") this.press();
    else if (type !== "move") this.release();
  }

  protected onPause() { this.held = false; }

  protected newRound() {
    this.run = createRun((Math.random() * 2 ** 32) >>> 0);
    this.effects = [];
  }

  protected update(dt: number) {
    const events = advance(this.run, { pressed: this.pressed, held: this.held }, dt);
    this.pressed = false;
    this.react(events);
    this.effects = ageEffects(this.effects, dt);
  }

  private react(events: RunEvent[]) {
    for (const e of events) {
      if (e !== "land") this.sfx(e);
      if (!this.reduced()) {
        const c = heroCentre(this.run);
        if (e === "shard" || e === "pop") {
          this.effects.push({ kind: "spark", x: c.x, y: c.y, age: 0 });
          this.effects.push({ kind: "points", x: c.x, y: c.y + RUN.radius + 6, age: 0, text: `+${e === "shard" ? RUN.shardPoints : RUN.popPoints}` });
        } else if (e === "land") {
          this.effects.push({ kind: "dust", x: this.run.x, y: this.run.y, age: 0 });
        }
      }
      if (e === "over") {
        // The last frame holds still, so a sparkle caught mid-flight would hang there: let them go.
        this.effects = [];
        this.finish();
      }
    }
  }

  protected draw(ctx: CanvasRenderingContext2D, p: Palette) {
    const run = this.run;
    const k = this.height / WORLD_HEIGHT;
    const W = this.width / k, H = WORLD_HEIGHT, ground = H - EARTH;
    const still = this.reduced();
    const heroX = Math.min(110, Math.round(W * 0.18));
    const sx = (x: number) => x - run.x + heroX;
    const sy = (y: number) => ground - y;

    ctx.setTransform(this.dpr * k, 0, 0, this.dpr * k, 0, 0);

    // The sky's layers, each slower the further off it is. Under Reduce motion they stand still.
    const scroll = still ? 0 : run.distance;
    clouds(ctx, W, scroll * 0.08, p.accent);
    if (!still && this.state === "running" && run.speed >= RUN.maxSpeed * 0.9) speedLines(ctx, W, ground, run.t, p.ink);
    hillRange(ctx, W, ground, p.green, scroll);

    // Scenery on the running line: posts, flowers, tufts. Behind everything that can be touched.
    const first = Math.floor((run.x - heroX - 20) / DECOR_STEP), last = Math.ceil((run.x - heroX + W + 20) / DECOR_STEP);
    // None stands in a spike row or on a ramp, where it could be read as part of the hazard.
    const blocked = run.things.filter((t) => t.kind === "spike" || t.kind === "ramp");
    for (let i = first; i <= last; i++) {
      const at = i * DECOR_STEP + hash(i + 1000) * 40;
      if (blocked.some((t) => at > t.x - 16 && at < t.x + (t.kind === "ramp" ? t.len : RUN.spikeWidth) + 16)) continue;
      decor(ctx, i, sx(at), ground, p);
    }

    earth(ctx, W, ground, EARTH, run.x, p);

    // Ramps: a wedge of the same earth under the same grass.
    for (const t of run.things) {
      if (t.kind !== "ramp" || sx(t.x + t.len) < 0 || sx(t.x) > W) continue;
      ctx.beginPath();
      ctx.moveTo(sx(t.x), ground);
      for (let i = 0; i <= 24; i++) { const u = i / 24; ctx.lineTo(sx(t.x + u * t.len), sy(t.h * u * u)); }
      ctx.lineTo(sx(t.x + t.len), ground);
      ctx.closePath();
      ctx.globalAlpha = 0.2;
      ctx.fillStyle = p.accent;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      for (let i = 0; i <= 24; i++) { const u = i / 24; ctx.lineTo(sx(t.x + u * t.len), sy(t.h * u * u)); }
      ctx.strokeStyle = p.green;
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    grass(ctx, 0, W, ground, run.x, p.green);

    for (const t of run.things) {
      const x = sx(t.x);
      if (x < -30 || x > W + 30) continue;
      if (t.kind === "spike") spike(ctx, x, ground, p);
      else if (t.kind === "shard" && !t.taken) {
        const turn = still ? 1 : Math.max(0.25, Math.abs(Math.cos(run.t * 4 + t.x * 0.05)));
        shard(ctx, x, sy(t.y), RUN.shardRadius, turn, p);
      } else if (t.kind === "critter" && t.alive) {
        critter(ctx, x, sy(RUN.critterRadius), RUN.critterRadius, still ? 0 : -t.spin, p);
      }
    }

    drawEffects(ctx, this.effects, sx, sy, p);

    // The hero: on its feet, the Realmite at work; in the air, curled into a ball.
    const hx = heroX, hy = sy(run.y);
    if (run.grounded || this.state === "over") {
      const img = this.state === "over" ? this.sprites?.over : this.sprites?.run;
      const moving = this.state === "running" && !still;
      const bob = moving ? Math.abs(Math.sin(run.distance / 11)) * 2 : 0;
      if (img) stamp(ctx, img, hx, hy - bob, HERO_SIZE, { tilt: moving ? 0.05 + (run.speed / RUN.maxSpeed) * 0.05 : 0 });
    } else {
      ball(ctx, hx, hy - RUN.radius, RUN.radius, still ? 0 : run.distance / RUN.radius, p.hero);
    }

    // Words, in CSS pixels so they keep the type's own sizes.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    drawEffectWords(ctx, this.effects, sx, sy, k, p);
    const best = `Best ${formatScore(this.best)}`;
    if (this.state === "idle") this.drawTitle(ctx, p, "Press Space to run", [`Hold to jump higher  ·  ${best}`]);
    else if (this.state === "paused") this.drawTitle(ctx, p, "Paused", ["Space to carry on"]);
    else if (this.state === "over") this.drawTitle(ctx, p, "Run over", [`${formatScore(score(run))}  ·  ${best}`, "Space to run again"]);
  }
}

/** Thin streaks across the sky at top speed. */
function speedLines(ctx: CanvasRenderingContext2D, W: number, ground: number, t: number, colour: string) {
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.14;
  ctx.beginPath();
  for (let i = 0; i < 7; i++) {
    const y = 14 + hash(i + 40) * (ground - 30);
    const len = 30 + hash(i + 90) * 50;
    const x = W - ((t * (700 + i * 60) + hash(i) * W) % (W + len));
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function spike(ctx: CanvasRenderingContext2D, x: number, ground: number, p: Palette) {
  const w = RUN.spikeWidth, h = RUN.spikeHeight;
  ctx.beginPath();
  ctx.moveTo(x, ground);
  ctx.lineTo(x + w / 2, ground - h);
  ctx.lineTo(x + w, ground);
  ctx.closePath();
  ctx.fillStyle = p.ink3;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + w / 2, ground - h);
  ctx.lineTo(x + w, ground);
  ctx.lineTo(x + w / 2 + 2, ground);
  ctx.closePath();
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = "#000";
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.moveTo(x + w / 2, ground - h);
  ctx.lineTo(x + w / 2 - 3, ground - 3);
  ctx.strokeStyle = p.ink2;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
