/**
 * The games' shared art: the hills, clouds, flowers, hexes, the red roller and the curled-up hero the
 * runner first drew, so the climber and the rally stand in the same little world. Plain canvas calls
 * in whatever units the caller's transform is set to; colours come from the caller's palette.
 */
import type { Colours } from "@realm/ui";

/** The window's tokens the games paint with, read off the canvas (and again when the theme changes). */
export type Palette = {
  green: string; orange: string; font: string; accent: string; accentInk: string; red: string; ink: string; ink2: string; ink3: string; hero: Colours;
};

/** A small integer hash, so scenery is laid the same at the same place on every pass. */
export function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** One soft cloud: three puffs on a flat base, `s` times the runner's size. */
export function cloudShape(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.arc(x, y, 9 * s, 0, Math.PI * 2);
  ctx.arc(x + 11 * s, y - 5 * s, 11 * s, 0, Math.PI * 2);
  ctx.arc(x + 24 * s, y, 8 * s, 0, Math.PI * 2);
  ctx.rect(x, y, 24 * s, 8 * s);
}

/** A row of clouds across the sky, scrolled sideways by `scroll`. */
export function clouds(ctx: CanvasRenderingContext2D, W: number, scroll: number, colour: string, top = 18, band = 34) {
  const step = 150;
  ctx.fillStyle = colour;
  ctx.globalAlpha = 0.09;
  for (let i = Math.floor(scroll / step) - 1; i * step - scroll < W + step; i++) {
    const r = hash(i * 7 + 3);
    if (r < 0.35) continue;
    const x = i * step - scroll + r * 60, y = top + hash(i * 13 + 1) * band, s = 0.7 + r * 0.5;
    ctx.beginPath();
    cloudShape(ctx, x, y, s);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** One rolling band of hills standing on `ground`, scrolled sideways by `scroll`. */
export function hills(ctx: CanvasRenderingContext2D, W: number, ground: number, colour: string, alpha: number, scroll: number, height: number, freq: number, phase: number) {
  ctx.beginPath();
  ctx.moveTo(0, ground);
  for (let x = 0; x <= W + 8; x += 8) {
    const u = x + scroll;
    const y = height * (0.55 + 0.3 * Math.sin(u * freq + phase) + 0.15 * Math.sin(u * freq * 2.3 + phase * 2));
    ctx.lineTo(x, ground - y);
  }
  ctx.lineTo(W + 8, ground);
  ctx.closePath();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** The runner's three bands of hills, far to near. */
export function hillRange(ctx: CanvasRenderingContext2D, W: number, ground: number, colour: string, scroll: number) {
  hills(ctx, W, ground, colour, 0.06, scroll * 0.12, 74, 0.007, 0.4);
  hills(ctx, W, ground, colour, 0.1, scroll * 0.3, 48, 0.012, 1.7);
  hills(ctx, W, ground, colour, 0.16, scroll * 0.55, 24, 0.021, 4.1);
}

/** Earth under the grass: a checker in the accent, scrolled by `offset`, darker under the grass. */
export function earth(ctx: CanvasRenderingContext2D, W: number, ground: number, depth: number, offset: number, p: Palette) {
  const CHECK = 13;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, ground, W, depth);
  ctx.clip();
  ctx.fillStyle = p.accent;
  const off = ((offset % (CHECK * 2)) + CHECK * 2) % (CHECK * 2);
  for (let row = 0; row * CHECK < depth; row++) {
    const fade = 1 - row * 0.28;
    for (let x = -off - CHECK * 2; x < W + CHECK; x += CHECK) {
      const dark = (Math.round((x + off) / CHECK) + row) % 2 === 0;
      ctx.globalAlpha = (dark ? 0.24 : 0.1) * fade;
      ctx.fillRect(x, ground + row * CHECK, CHECK, CHECK);
    }
  }
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, ground + 5, W, 3);
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** The grass lip along `ground`, from `x0` to `x1`: a band, a lighter top edge, a scallop below. */
export function grass(ctx: CanvasRenderingContext2D, x0: number, x1: number, ground: number, offset: number, colour: string) {
  ctx.fillStyle = colour;
  ctx.fillRect(x0, ground - 1, x1 - x0, 6);
  const bOff = ((offset % 9) + 9) % 9;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, ground, x1 - x0, 12);
  ctx.clip();
  ctx.beginPath();
  for (let x = x0 - bOff; x < x1 + 9; x += 9) { ctx.moveTo(x, ground + 5); ctx.arc(x + 4.5, ground + 5, 4.5, Math.PI, 0, true); }
  ctx.fill();
  ctx.restore();
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = "#fff";
  ctx.fillRect(x0, ground - 1, x1 - x0, 1.2);
  ctx.globalAlpha = 1;
}

/** One piece of scenery for slot `i`, standing on `ground`: a hexagon-topped post, a flower, a tuft, or nothing. */
export function decor(ctx: CanvasRenderingContext2D, i: number, at: number, ground: number, p: Palette) {
  const r = hash(i);
  if (r < 0.14) {
    ctx.strokeStyle = p.ink3;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(at, ground);
    ctx.lineTo(at, ground - 26);
    ctx.stroke();
    ctx.beginPath();
    hexPath(ctx, at, ground - 31, 6, 1);
    ctx.fillStyle = p.orange;
    ctx.globalAlpha = 0.85;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    hexPath(ctx, at, ground - 31, 2.4, 1);
    ctx.fillStyle = "#fff";
    ctx.globalAlpha = 0.6;
    ctx.fill();
    ctx.globalAlpha = 1;
  } else if (r < 0.5) {
    flower(ctx, at, ground, 8 + hash(i + 3) * 6, hash(i + 7) < 0.6 ? p.orange : p.ink2, p.green);
  } else if (r < 0.85) {
    tuft(ctx, at, ground, p.green);
  }
}

/** A flower on a stem `h` tall. Never the hazards' red nor the hexes' blue: a flower is scenery,
 *  never a thing to dodge or take. */
export function flower(ctx: CanvasRenderingContext2D, at: number, ground: number, h: number, petal: string, stem: string) {
  ctx.strokeStyle = stem;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(at, ground);
  ctx.lineTo(at, ground - h);
  ctx.stroke();
  ctx.fillStyle = petal;
  for (let j = 0; j < 5; j++) {
    const a = (j * 2 * Math.PI) / 5;
    ctx.beginPath();
    ctx.arc(at + Math.cos(a) * 2.6, ground - h + Math.sin(a) * 2.6, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(at, ground - h, 1.3, 0, Math.PI * 2);
  ctx.fill();
}

export function tuft(ctx: CanvasRenderingContext2D, at: number, ground: number, colour: string) {
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [dx, h] of [[-3, 6], [0, 9], [3, 6]] as const) { ctx.moveTo(at + dx * 0.4, ground); ctx.lineTo(at + dx, ground - h); }
  ctx.stroke();
}

export function hexPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, squeeze: number, turn = 0) {
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3 + turn;
    const px = x + Math.cos(a) * r * squeeze, py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function hexagon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, squeeze: number, colour: string, turn = 0) {
  ctx.beginPath();
  hexPath(ctx, x, y, r, squeeze, turn);
  ctx.fillStyle = colour;
  ctx.fill();
}

/** The blue hex the games pay out: a shard turning on its axis (`turn` squeezes it, 1 is face on). */
export function shard(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, turn: number, p: Palette) {
  hexagon(ctx, x, y, r, turn, p.accent);
  hexagon(ctx, x, y, r * 0.45, turn, p.accentInk);
}

/** A round little roller in the warning hue, its shell's seams turning as it comes, its one eye on
 *  the hero (`look` -1 left, 1 right). */
export function critter(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, spin: number, p: Palette, look = -1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = p.red;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = "rgba(0,0,0,0.28)";
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 3; i++) {
    const a = spin + (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    ctx.lineTo(x - Math.cos(a) * r, y - Math.sin(a) * r);
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x + look * r * 0.45, y - r * 0.32, r * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + look * r * 0.53, y - r * 0.32, r * 0.15, 0, Math.PI * 2);
  ctx.fillStyle = "#111";
  ctx.fill();
}

/** The Realmite curled up: its body's colours in a ball, with a light seam that rolls. */
export function ball(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, turn: number, c: Colours) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = c.body;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, Math.PI * 0.15, Math.PI * 0.85);
  ctx.arc(x, y + r * 0.2, r * 0.8, Math.PI * 0.85, Math.PI * 0.15, true);
  ctx.closePath();
  ctx.fillStyle = c.shade;
  ctx.fill();
  ctx.strokeStyle = c.light;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  for (let i = 0; i < 2; i++) {
    const a = turn + i * Math.PI;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.62, a, a + 1.1);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = c.ink;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** A leaf `len` long lying along the x axis from its stem at `x`, its vein drawn in. The climber's
 *  platforms and the rally's paddles (turned upright) are both this leaf. */
export function leaf(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, thick: number, fill: string, vein: string, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x + len * 0.5, y - thick * 1.25, x + len, y);
  ctx.quadraticCurveTo(x + len * 0.5, y + thick * 1.05, x, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.globalAlpha = 0.45 * alpha;
  ctx.strokeStyle = vein;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + len * 0.08, y);
  ctx.lineTo(x + len * 0.9, y);
  for (let i = 1; i <= 3; i++) {
    const vx = x + len * (0.18 + i * 0.18);
    ctx.moveTo(vx - len * 0.07, y); ctx.lineTo(vx, y - thick * 0.55);
    ctx.moveTo(vx - len * 0.07, y); ctx.lineTo(vx, y + thick * 0.45);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** A flourish that lives a moment, in the game's own world units so it stays where it happened. */
export type Effect = { kind: "spark" | "dust" | "points" | "puff"; x: number; y: number; age: number; text?: string };
export const EFFECT_LIFE = { spark: 0.4, dust: 0.35, points: 0.7, puff: 0.45 } as const;

/** Age the flourishes by `dt` and drop the spent ones. */
export function ageEffects(effects: Effect[], dt: number): Effect[] {
  for (const f of effects) f.age += dt;
  return effects.filter((f) => f.age < EFFECT_LIFE[f.kind]);
}

/** Draw the shapes of the flourishes (not their words) at screen points `sx`, `sy` of their places. */
export function drawEffects(ctx: CanvasRenderingContext2D, effects: readonly Effect[], sx: (x: number) => number, sy: (y: number) => number, p: Palette) {
  for (const f of effects) {
    const a = f.age / EFFECT_LIFE[f.kind];
    const x = sx(f.x), y = sy(f.y);
    ctx.globalAlpha = 1 - a;
    if (f.kind === "spark") {
      ctx.strokeStyle = p.accentInk;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      hexPath(ctx, x, y, 7 + a * 16, 1);
      ctx.stroke();
      ctx.fillStyle = p.accentInk;
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 3;
        ctx.fillRect(x + Math.cos(ang) * (8 + a * 22) - 1, y + Math.sin(ang) * (8 + a * 22) - 1, 2, 2);
      }
    } else if (f.kind === "dust") {
      ctx.fillStyle = p.ink2;
      ctx.globalAlpha = 0.35 * (1 - a);
      for (const d of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(x + d * (6 + a * 14), y - 3 - a * 3, 3 + a * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (f.kind === "puff") {
      // Crumbs off a leaf that gave way: a few flecks in the warm hue, falling.
      ctx.fillStyle = p.orange;
      for (let i = 0; i < 5; i++) {
        const dx = (hash(i + 31) - 0.5) * 30 * (0.4 + a);
        ctx.fillRect(x + dx - 1.2, y + a * a * 26 + hash(i + 77) * 4, 2.4, 2.4);
      }
    }
    ctx.globalAlpha = 1;
  }
}

/** Draw the flourishes' words ("+10") in CSS pixels, `k` CSS pixels to a world unit, rising as they fade. */
export function drawEffectWords(ctx: CanvasRenderingContext2D, effects: readonly Effect[], sx: (x: number) => number, sy: (y: number) => number, k: number, p: Palette) {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const f of effects) {
    if (f.kind !== "points") continue;
    const a = f.age / EFFECT_LIFE.points;
    ctx.globalAlpha = 1 - a * a;
    ctx.font = `600 12px ${p.font}`;
    ctx.fillStyle = p.accentInk;
    ctx.fillText(f.text ?? "", sx(f.x) * k, (sy(f.y) - a * 18) * k);
  }
  ctx.globalAlpha = 1;
}
