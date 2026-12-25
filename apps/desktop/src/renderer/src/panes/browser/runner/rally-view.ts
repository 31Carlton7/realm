/**
 * The rally on the page: draws a match and feeds it the hero's leaf. The rules are `rally.ts`; the
 * loop, the pause rules, sound and the best score are `arcade.ts`'s.
 *
 * The court stands on the runner's grass under its hills, the net a row of dots down the middle, each
 * player's Realmite behind its leaf. A return squashes the leaf and the hex; a point makes its winner
 * hop and nudges the court. Under Reduce motion there is no nudge, no hop, no trail and no squash.
 */
import { ArcadeView, heroSpec, stamp, type ArcadeViewOptions, type PointerKind, type Pose } from "./arcade";
import { formatScore } from "./games";
import { advance, createRally, RALLY, rallyScore, type Rally, type RallyEvent } from "./rally";
import { ageEffects, clouds, drawEffects, drawEffectWords, earth, grass, hexPath, hillRange, leaf, tuft, type Effect, type Palette } from "./scenery";

const WORLD_HEIGHT = 170;
const EARTH = WORLD_HEIGHT - RALLY.height;
const PLAYER_SIZE = 30;
const RALLY_KEYS = new Set([" ", "ArrowUp", "w", "W", "ArrowDown", "s", "S"]);
/** How wide a court the view lays out, in world pixels, from the room it has. */
const courtWidth = (W: number) => Math.max(260, Math.min(560, W - 40));

export class RallyView extends ArcadeView {
  private rally: Rally = createRally(1, 400);
  private dir = { up: false, down: false };
  private target: number | null = null;
  private effects: Effect[] = [];
  /** Time since the last thing worth a flourish: a return on either leaf, a point, a hop. */
  private youHit = 9;
  private rivalHit = 9;
  private ballHit = 9;
  private nudge = 9;
  private youHop = 9;
  private rivalHop = 9;
  private trail: { x: number; y: number }[] = [];

  constructor(canvas: HTMLCanvasElement, opts: ArcadeViewOptions) {
    super(canvas, opts, "realm.rally.best");
    this.ready();
  }

  score() { return rallyScore(this.rally); }

  protected poses(): Record<string, Pose> {
    const spec = heroSpec(this.opts.seed);
    // The rival is another Realmite, never in the hero's own hue.
    let rival = heroSpec(`${this.opts.seed}:rival`);
    if (rival.palette === spec.palette) rival = heroSpec(`${this.opts.seed}:rival:2`);
    return {
      run: { spec, state: "working" }, over: { spec, state: "needs-you" },
      rival: { spec: rival, state: "working" },
    };
  }

  press() {
    if (this.state === "paused") this.resume();
    else if (this.state !== "running") this.start();
  }

  moveKey(dir: "up" | "down", down: boolean) {
    this.dir[dir] = down;
    if (down) this.target = null;
    if (down && this.state !== "running") this.press();
  }

  takes(key: string) { return RALLY_KEYS.has(key); }

  key(key: string, down: boolean) {
    if (key === " ") { if (down) this.press(); return true; }
    if (key === "ArrowUp" || key === "w" || key === "W") { this.moveKey("up", down); return true; }
    if (key === "ArrowDown" || key === "s" || key === "S") { this.moveKey("down", down); return true; }
    return false;
  }

  /** The hero's leaf follows the pointer over the court; a press also starts a match. */
  pointer(type: PointerKind, _x: number, y: number) {
    if (type === "down") this.press();
    if (type === "leave") this.aimAt(null);
    else this.aimAt(y);
  }

  private aimAt(clientY: number | null) {
    if (clientY === null) { this.target = null; return; }
    const rect = this.canvas.getBoundingClientRect();
    const { k, oy } = this.layout();
    this.target = RALLY.height - ((clientY - rect.top) / k - oy);
  }

  protected onPause() { this.dir = { up: false, down: false }; }

  protected newRound() {
    const k = this.height / WORLD_HEIGHT;
    this.rally = createRally((Math.random() * 2 ** 32) >>> 0, courtWidth(this.width / k || 400));
    this.effects = [];
    this.trail = [];
    this.youHit = this.rivalHit = this.ballHit = this.nudge = this.youHop = this.rivalHop = 9;
  }

  protected update(dt: number) {
    const dir = this.dir.up === this.dir.down ? 0 : this.dir.up ? 1 : -1;
    const events = advance(this.rally, { dir, target: this.target }, dt);
    this.react(events);
    for (const key of ["youHit", "rivalHit", "ballHit", "nudge", "youHop", "rivalHop"] as const) this[key] += dt;
    this.effects = ageEffects(this.effects, dt);
    const r = this.rally;
    if (!this.reduced() && r.serveIn === 0) {
      this.trail.unshift({ x: r.bx, y: r.by });
      this.trail.length = Math.min(this.trail.length, 6);
    } else this.trail = [];
  }

  private react(events: RallyEvent[]) {
    const r = this.rally;
    const still = this.reduced();
    for (const e of events) {
      this.sfx(e === "rivalHit" ? "hit" : e === "point" ? "point" : e === "miss" ? "miss" : e);
      if (e === "hit") {
        this.youHit = 0; this.ballHit = 0;
        if (!still) this.effects.push({ kind: "points", x: r.bx, y: r.by + 14, age: 0, text: `+${RALLY.hitPoints}` });
      } else if (e === "rivalHit") {
        this.rivalHit = 0; this.ballHit = 0;
      } else if (e === "wall") {
        this.ballHit = 0;
      } else if (e === "point") {
        this.youHop = 0; this.nudge = 0;
        if (!still) {
          this.effects.push({ kind: "spark", x: r.width - RALLY.inset, y: r.by, age: 0 });
          this.effects.push({ kind: "points", x: RALLY.inset + 20, y: r.you + 34, age: 0, text: `+${RALLY.pointPoints}` });
        }
      } else if (e === "miss") {
        this.rivalHop = 0; this.nudge = 0;
        if (!still) this.effects.push({ kind: "dust", x: RALLY.inset, y: Math.max(0, r.by - 6), age: 0 });
      } else if (e === "over") {
        this.effects = [];
        this.trail = [];
        this.finish();
      }
    }
  }

  /** The scale and the court's place: drawn to the view's height, unless the court would not fit across,
   *  when it is drawn to the width and stands on the view's foot. */
  private layout() {
    const k = Math.min(this.height / WORLD_HEIGHT, this.width / (this.rally.width + 40));
    return { k, W: this.width / k, oy: this.height / k - WORLD_HEIGHT };
  }

  protected draw(ctx: CanvasRenderingContext2D, p: Palette) {
    const still = this.reduced();
    // At rest the court takes the room it has; a match keeps the width it started on.
    const room = courtWidth(this.width / (this.height / WORLD_HEIGHT));
    if (this.state === "idle" && this.rally.width !== room) this.rally = createRally(1, room);
    const { k, W, oy } = this.layout();
    const ground = oy + RALLY.height;
    const r = this.rally;
    const x0 = (W - r.width) / 2;
    // A point nudges the whole court sideways, a few pixels, settling at once.
    const shake = still ? 0 : Math.sin(this.nudge * 70) * 3 * Math.exp(-this.nudge * 14);
    const sx = (x: number) => x0 + x + shake;
    const sy = (y: number) => ground - y;
    ctx.setTransform(this.dpr * k, 0, 0, this.dpr * k, 0, 0);

    clouds(ctx, W, still ? 0 : r.t * 8, p.accent, oy + 18);
    hillRange(ctx, W, ground, p.green, 0);
    earth(ctx, W, ground, EARTH, 0, p);
    grass(ctx, 0, W, ground, 0, p.green);

    // The net: a row of dots down the middle, a tuft at its foot.
    ctx.fillStyle = p.green;
    ctx.globalAlpha = 0.35;
    for (let y = 6; y < RALLY.height - 4; y += 9) { ctx.beginPath(); ctx.arc(sx(r.width / 2), sy(y), 1.4, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
    tuft(ctx, sx(r.width / 2), ground, p.green);

    // The tallies, quiet, either side of the net; under the rival's, how many points it still needs.
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.font = `600 22px ${p.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = p.ink3;
    ctx.globalAlpha = 0.6;
    ctx.fillText(String(r.won), sx(r.width / 2 - 34) * k, (oy + 22) * k);
    ctx.fillText(String(r.lost), sx(r.width / 2 + 34) * k, (oy + 22) * k);
    ctx.restore();
    for (let i = 0; i < RALLY.lives; i++) {
      ctx.beginPath();
      hexPath(ctx, sx(r.width / 2 + 24 + i * 10), sy(RALLY.height - 36), 3, 1);
      ctx.fillStyle = i < r.lost ? p.red : p.ink3;
      ctx.globalAlpha = i < r.lost ? 0.9 : 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // The players, each behind its leaf: the hero on the left, the rival facing it on the right.
    const hop = (t: number) => (still || t > 0.6 ? 0 : Math.abs(Math.sin((t / 0.3) * Math.PI)) * 8 * (1 - t / 0.6));
    const youX = sx(RALLY.inset), rivalX = sx(r.width - RALLY.inset);
    const youImg = this.state === "over" ? this.sprites?.over : this.sprites?.run;
    const rivalImg = this.sprites?.rival;
    if (youImg) stamp(ctx, youImg, youX - 15, sy(r.you - RALLY.half) - hop(this.youHop), PLAYER_SIZE, { tilt: still ? 0 : Math.max(-0.15, Math.min(0.15, -r.youV * 0.0006)) });
    if (rivalImg) stamp(ctx, rivalImg, rivalX + 15, sy(r.rival - RALLY.half) - hop(this.rivalHop), PLAYER_SIZE, { flip: true });
    paddle(ctx, youX, sy(r.you), still ? 0 : this.youHit, 1, p);
    paddle(ctx, rivalX, sy(r.rival), still ? 0 : this.rivalHit, -1, p);

    // The hex: waiting at the middle before a serve, in play otherwise, with a short trail when fast.
    if (this.state !== "over") {
      const fast = (r.speed - RALLY.serveSpeed) / (RALLY.maxSpeed - RALLY.serveSpeed);
      if (r.serveIn > 0) {
        const pulse = still ? 1 : 0.85 + Math.sin(r.serveIn * 14) * 0.15;
        hexBall(ctx, sx(r.width / 2), sy(RALLY.height / 2), RALLY.ball * pulse, 0, 1, 1, p);
      } else {
        this.trail.forEach((t, i) => {
          if (i === 0) return;
          ctx.globalAlpha = (0.25 - i * 0.04) * fast;
          ctx.beginPath();
          hexPath(ctx, sx(t.x), sy(t.y), RALLY.ball * (1 - i * 0.1), 1);
          ctx.fillStyle = p.accent;
          ctx.fill();
        });
        ctx.globalAlpha = 1;
        // Squashed along its path the moment it is struck, back round over a tenth of a second.
        const give = still ? 0 : Math.max(0, 1 - this.ballHit / 0.12) * 0.3;
        hexBall(ctx, sx(r.bx), sy(r.by), RALLY.ball, still ? 0 : r.t * (4 + fast * 10), 1 - give, 1 + give * 0.6, p, Math.atan2(-r.vy, r.vx));
      }
    }

    drawEffects(ctx, this.effects, sx, sy, p);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    drawEffectWords(ctx, this.effects, sx, sy, k, p);
    const best = `Best ${formatScore(this.best)}`;
    if (this.state === "idle") this.drawTitle(ctx, p, "Press Space to rally", [`Arrows or the pointer move your leaf  ·  ${best}`]);
    else if (this.state === "paused") this.drawTitle(ctx, p, "Paused", ["Space to carry on"]);
    else if (this.state === "over") this.drawTitle(ctx, p, "Match over", [`${formatScore(this.score())}  ·  ${best}`, "Space to play again"]);
  }
}

/** A leaf stood on its stem, face towards the court (`facing` 1 for right), pressed flat for a moment
 *  after a return (`since` seconds ago). */
function paddle(ctx: CanvasRenderingContext2D, x: number, y: number, since: number, facing: 1 | -1, p: Palette) {
  const give = Math.max(0, 1 - since / 0.14);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1 - give * 0.35, 1 + give * 0.08);
  ctx.rotate(facing > 0 ? -Math.PI / 2 : Math.PI / 2);
  leaf(ctx, -RALLY.half - 2, 0, RALLY.half * 2 + 4, 7, p.green, "#fff");
  ctx.restore();
}

/** The hex in play: turning, and squashed to `sx` × `sy` along `heading`. */
function hexBall(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, turn: number, sx: number, sy: number, p: Palette, heading = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.scale(sx, sy);
  ctx.rotate(-heading);
  ctx.beginPath();
  hexPath(ctx, 0, 0, r, 1, turn);
  ctx.fillStyle = p.accent;
  ctx.fill();
  ctx.beginPath();
  hexPath(ctx, 0, 0, r * 0.45, 1, turn);
  ctx.fillStyle = p.accentInk;
  ctx.fill();
  ctx.restore();
}
