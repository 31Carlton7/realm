/**
 * The canvas half of the effort effects (10-model-picker): sparks off the chip, the Ultra burst, the
 * spectrum racing along the fill, speed streaks, and the one `energy` canvas per track. Ported from the
 * mockup's script with its numbers unchanged; the CSS half is styles/model-picker.css.
 *
 * One loop draws every canvas that is on screen, and it ends with the last of them: taking a canvas out
 * clears it, and the last one out cancels the booked frame. Held still (Reduce Motion, Low power) each
 * canvas draws one frame and stops; with the window quiet the loop skips drawing.
 */
import { prefersReducedMotion } from "../../reduced-motion";

type Draw = (dt: number) => void;
type Setup = { ctx: CanvasRenderingContext2D; w: number; h: number };
type Spark = { x: number; y: number; vx: number; vy: number; life: number; max: number; r: number; col?: string };

/** The level ids the track and chip know, and how loud each is: None to Medium still, High a glow,
 *  Extra high a few sparks, Max neon blue, Ultra explosive. */
export const LEVEL_FX: Record<string, { lv: "calm" | "high" | "xhigh" | "max" | "ultra"; energy: number }> = {
  none: { lv: "calm", energy: 0 }, low: { lv: "calm", energy: 0 }, medium: { lv: "calm", energy: 0 },
  high: { lv: "high", energy: 1 }, xhigh: { lv: "xhigh", energy: 1.4 }, max: { lv: "max", energy: 2 }, ultra: { lv: "ultra", energy: 3 },
};
export const levelFx = (id: string | null | undefined) => LEVEL_FX[id ?? ""] ?? LEVEL_FX.medium!;

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const hexRgb = (v: string) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
const rainbow = () => [1, 2, 3, 4, 5, 6, 7, 8].map((i) => hexRgb(css(`--rb-${i}`)).join(" "));
const isDark = () => document.documentElement.dataset.mode === "dark";

function setup(c: HTMLCanvasElement): Setup | null {
  const r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  c.width = Math.max(1, Math.round(r.width * dpr)); c.height = Math.max(1, Math.round(r.height * dpr));
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const s = c.width / Math.max(1, c.offsetWidth);
  ctx.setTransform(s, 0, 0, s, 0, 0);
  return { ctx, w: c.offsetWidth, h: c.offsetHeight };
}

/** Sparks: tiny points that leave the chip and drift up and forward, fading (Max, Extra high). */
function sparks(s: Setup, n: number): Draw {
  const { ctx, w, h } = s, x0 = 24, x1 = 24, P: Spark[] = [];
  const y = () => 14 + rnd(-1, 1);
  const spawn = (): Spark => ({ x: x0 + rnd(0, w - x0 - x1), y: y(), vx: rnd(4, 18), vy: -rnd(6, 20), life: 0, max: rnd(0.6, 1.4), r: rnd(0.5, 1.3) });
  for (let i = 0; i < n; i++) { P.push(spawn()); P[i]!.life = rnd(0, P[i]!.max); }
  return (dt) => {
    ctx.clearRect(0, 0, w, h); ctx.globalCompositeOperation = "lighter";
    const base = css("--spark");
    for (const p of P) {
      p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.life > p.max) Object.assign(p, spawn());
      const a = Math.sin((p.life / p.max) * Math.PI);
      ctx.fillStyle = `rgb(${base} / ${a * 0.9})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
      ctx.fillStyle = `rgb(${base} / ${a * 0.18})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 3.2, 0, 7); ctx.fill();
    }
  };
}

/** Burst: rainbow sparks flung off the Ultra chip's edge, fast, with short motion trails. */
function burst(s: Setup): Draw {
  const { ctx, w, h } = s, RB = rainbow(), P: (Spark & { col: string })[] = [], ix = 16, iy = 18;
  let acc = 0;
  return (dt) => {
    ctx.clearRect(0, 0, w, h); ctx.globalCompositeOperation = "lighter";
    acc += dt * 46;
    while (acc > 1) {
      acc--;
      const side = Math.random(), cw = w - 2 * ix, ch = h - 2 * iy;
      let x: number, y: number, ang: number;
      if (side < 0.42) { x = ix + rnd(0, cw); y = iy; ang = rnd(-2.6, -0.5); }
      else if (side < 0.84) { x = ix + rnd(0, cw); y = h - iy; ang = rnd(0.5, 2.6); }
      else if (side < 0.92) { x = ix; y = iy + rnd(0, ch); ang = rnd(2.4, 3.9); }
      else { x = w - ix; y = iy + rnd(0, ch); ang = rnd(-0.8, 0.8); }
      const v = rnd(40, 110);
      P.push({ x, y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, life: 0, max: rnd(0.22, 0.5), r: rnd(0.5, 1.1), col: Math.random() < 0.15 ? "255 255 255" : RB[(Math.random() * 8) | 0]! });
    }
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i]!; p.life += dt;
      if (p.life > p.max) { P.splice(i, 1); continue; }
      p.vx *= 1 - 3 * dt; p.vy *= 1 - 3 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      const a = 1 - p.life / p.max;
      ctx.strokeStyle = `rgb(${p.col} / ${a * 0.85})`; ctx.lineWidth = p.r * 1.6; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(p.x - p.vx * 0.05, p.y - p.vy * 0.05); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
  };
}

/** Spectrum: the full rainbow racing toward the knob with a quick shimmer in brightness, drawn at low
 *  resolution and scaled up smooth so it reads as light, not pixels. */
function spectrum(s: Setup): Draw {
  const { ctx, w, h } = s;
  const off = document.createElement("canvas"); off.width = 128; off.height = 6;
  const o = off.getContext("2d");
  if (!o) return () => {};
  const img = o.createImageData(128, 6);
  const stops = [1, 2, 3, 4, 5, 6, 7, 8, 1].map((i) => hexRgb(css(`--rb-${i}`))), n = stops.length - 1;
  let t = 0;
  return (dt) => {
    t += dt;
    for (let y = 0; y < 6; y++) for (let x = 0; x < 128; x++) {
      const f = ((((x / 128) * 1.6 - t * 1.1) % 1) + 1) % 1 * n, k = Math.floor(f), m = f - k, A = stops[k]!, B = stops[k + 1]!;
      const v = (Math.sin(x / 4 - t * 14) + Math.sin((x + y * 4) / 7 + t * 5)) / 2;
      const i = (y * 128 + x) * 4, glow = 0.96 + 0.16 * v;
      img.data[i] = Math.min(255, (A[0]! + (B[0]! - A[0]!) * m) * glow);
      img.data[i + 1] = Math.min(255, (A[1]! + (B[1]! - A[1]!) * m) * glow);
      img.data[i + 2] = Math.min(255, (A[2]! + (B[2]! - A[2]!) * m) * glow);
      img.data[i + 3] = 255;
    }
    o.putImageData(img, 0, 0); ctx.imageSmoothingEnabled = true; ctx.drawImage(off, 0, 0, w, h);
  };
}

/**
 * Energy: everything the effort track throws off, scaled by one number that eases toward the level
 * (`data-energy` on the track: 0 None to Medium, 1 High, 1.4 Extra high, 2 Max, 3 Ultra). From Extra
 * high, charged sparks drift off the fill; at Max surges of light run along it to the knob; at Ultra the
 * surges come fast, particles burst off the knob in every hue and a shockwave ring leaves it on every
 * beat. Between those levels the number eases, so the effects thin out instead of cutting off; below Extra
 * high the track takes the canvas away, and with it everything it threw off.
 */
function energy(c: HTMLCanvasElement, s: Setup): Draw | null {
  const { ctx, w, h } = s, RB = rainbow();
  const tr = c.closest<HTMLElement>(".track"), knob = tr?.querySelector<HTMLElement>(".knob"), fill = tr?.querySelector<HTMLElement>(".fill");
  if (!tr || !knob || !fill) return null;
  const OX = 44, OY = 56, TH = 28;
  let E = +(tr.dataset.energy ?? 0) || 0, t = 0, sAcc = 0, bAcc = 0, uAcc = 0, wave = 0;
  const S: Spark[] = [], B: (Spark & { col: string })[] = [], U: { x: number; v: number; len: number }[] = [], W: { life: number; hue: number }[] = [];
  const spark = () => OX + 5 + Math.random() * Math.max(0, fill.offsetWidth - 10);
  return (dt) => {
    t += dt;
    const T = +(tr.dataset.energy ?? 0) || 0;
    E += (T - E) * (1 - Math.exp(-dt * (T > E ? 7 : 3.2)));
    const u = clamp(E - 2, 0, 1), m = clamp(E - 1.4, 0, 0.6) / 0.6;
    const kx = OX + knob.offsetLeft + knob.offsetWidth / 2, ky = OY + TH / 2;
    const fw = fill.offsetWidth;
    ctx.clearRect(0, 0, w, h); ctx.globalCompositeOperation = "lighter";

    // Charged sparks off the fill: a few at Extra high (x, about 5 a second), many at Max and up.
    const x = clamp((E - 1.2) / 0.2, 0, 1) * (1 - m);
    sAcc += dt * (22 * m + 30 * u + 5 * x);
    while (sAcc > 1) { sAcc--; S.push({ x: spark(), y: OY + rnd(0, 6), vx: rnd(6, 26), vy: -rnd(10, 30) * (1 + u), life: 0, max: rnd(0.5, 1.1), r: rnd(0.5, 1.2), col: Math.random() < u ? RB[(Math.random() * 8) | 0]! : css("--spark") }); }
    for (let i = S.length - 1; i >= 0; i--) {
      const p = S[i]!; p.life += dt; if (p.life > p.max) { S.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      const a = Math.sin((p.life / p.max) * Math.PI);
      ctx.fillStyle = `rgb(${p.col} / ${a * 0.9})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
      ctx.fillStyle = `rgb(${p.col} / ${a * 0.16})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 3.4, 0, 7); ctx.fill();
    }

    // Surges: bright pulses running along the fill to the knob, clipped to the fill's shape.
    uAcc += dt * (1.6 * m + 6 * u);
    while (uAcc > 1) { uAcc--; U.push({ x: -30, v: rnd(380, 520) + 520 * u, len: rnd(26, 46) }); }
    ctx.save(); ctx.beginPath(); ctx.roundRect(OX, OY, fw, TH, TH / 2); ctx.clip();
    for (let i = U.length - 1; i >= 0; i--) {
      const sg = U[i]!; sg.x += sg.v * dt; if (sg.x - sg.len > fw) { U.splice(i, 1); continue; }
      const g = ctx.createLinearGradient(OX + sg.x - sg.len, 0, OX + sg.x, 0);
      const pk = 0.32 + 0.2 * u;
      g.addColorStop(0, "rgb(255 255 255 / 0)"); g.addColorStop(0.8, `rgb(255 255 255 / ${pk})`); g.addColorStop(1, "rgb(255 255 255 / 0)");
      ctx.fillStyle = g; ctx.fillRect(OX + sg.x - sg.len, OY, sg.len, TH);
    }
    ctx.restore();

    // Ultra: particles burst off the knob, and a shockwave ring on every beat.
    bAcc += dt * 150 * u * u;
    while (bAcc > 1) {
      bAcc--;
      const ang = Math.random() < 0.8 ? rnd(-Math.PI * 0.95, -Math.PI * 0.05) : rnd(0, Math.PI), v = rnd(70, 230) * (0.5 + 0.5 * u);
      B.push({ x: kx + Math.cos(ang) * 9, y: ky + Math.sin(ang) * 9, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, life: 0, max: rnd(0.28, 0.7), r: rnd(0.6, 1.6), col: Math.random() < 0.18 ? "255 255 255" : RB[(Math.random() * 8) | 0]! });
    }
    for (let i = B.length - 1; i >= 0; i--) {
      const p = B[i]!; p.life += dt; if (p.life > p.max) { B.splice(i, 1); continue; }
      p.vx *= 1 - 2.8 * dt; p.vy = p.vy * (1 - 2.8 * dt) + 70 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      const a = 1 - p.life / p.max;
      ctx.strokeStyle = `rgb(${p.col} / ${a})`; ctx.lineWidth = p.r * 1.7; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
    wave += dt;
    if (u > 0.35 && wave > 0.64) { wave = 0; W.push({ life: 0, hue: (t * 400) % 360 }); }
    for (let i = W.length - 1; i >= 0; i--) {
      const r = W[i]!; r.life += dt / 0.62; if (r.life > 1) { W.splice(i, 1); continue; }
      const e = 1 - Math.pow(1 - r.life, 3);
      ctx.strokeStyle = `hsl(${r.hue} 95% ${isDark() ? 72 : 58}% / ${(1 - r.life) * 0.85 * u})`; ctx.lineWidth = 2.6 * (1 - r.life) + 0.4;
      ctx.beginPath(); ctx.arc(kx, ky, 11 + 34 * e, 0, 7); ctx.stroke();
    }
  };
}

/** Streaks: thin speed lines with fading tails, running left to right through the chip. */
function streaks(c: HTMLCanvasElement, s: Setup): Draw {
  const { ctx, w, h } = s, colors = c.closest(".ultra") ? rainbow() : null;
  type Streak = { x: number; y: number; len: number; v: number; a: number; col: string | null };
  const spawn = (x?: number): Streak => ({ x: x ?? rnd(-60, -10), y: Math.random() < 0.5 ? rnd(2, 6) : rnd(h - 6, h - 2), len: rnd(18, 54), v: rnd(220, 420), a: rnd(0.45, 0.95), col: colors ? colors[Math.floor(rnd(0, colors.length))]! : null });
  const S: Streak[] = [];
  for (let i = 0; i < 7; i++) S.push(spawn(rnd(-40, w)));
  return (dt) => {
    ctx.clearRect(0, 0, w, h);
    const base = css("--spark");
    for (const sk of S) {
      sk.x += sk.v * dt;
      if (sk.x - sk.len > w) Object.assign(sk, spawn());
      const col = sk.col || base;
      const g = ctx.createLinearGradient(sk.x - sk.len, 0, sk.x, 0);
      g.addColorStop(0, `rgb(${col} / 0)`); g.addColorStop(1, `rgb(${col} / ${sk.a})`);
      ctx.strokeStyle = g; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(sk.x - sk.len, Math.round(sk.y) + 0.5); ctx.lineTo(sk.x, Math.round(sk.y) + 0.5); ctx.stroke();
    }
  };
}

const live = new Map<HTMLCanvasElement, Draw>();
let frame = 0;

const held = () => prefersReducedMotion() || document.documentElement.dataset.quiet === "always";

function run() {
  if (frame || live.size === 0) return;
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    // A quiet window keeps its place and draws nothing.
    if (!document.documentElement.dataset.quiet) for (const draw of live.values()) draw(dt);
    frame = live.size ? requestAnimationFrame(loop) : 0;
  };
  frame = requestAnimationFrame(loop);
}

/** Put a canvas under the shared loop (`data-fx` says which effect), and give back what takes it out. */
export function attachFx(c: HTMLCanvasElement): () => void {
  const s = setup(c);
  if (!s) return () => {};
  const kind = c.dataset.fx;
  const draw = kind === "chipsparks" ? sparks(s, +(c.dataset.n ?? 12))
    : kind === "burst" ? burst(s)
    : kind === "spectrum" ? spectrum(s)
    : kind === "energy" ? energy(c, s)
    : kind === "streaks" ? streaks(c, s)
    : null;
  if (!draw) return () => {};
  // Reduce Motion draws one still frame and stops.
  if (held()) { for (let i = 0; i < 40; i++) draw(1 / 60); return () => s.ctx.clearRect(0, 0, s.w, s.h); }
  live.set(c, draw);
  run();
  return () => {
    live.delete(c);
    s.ctx.clearRect(0, 0, s.w, s.h);
    if (live.size === 0 && frame) { cancelAnimationFrame(frame); frame = 0; }
  };
}

/** What the shared loop is drawing now: how many canvases, and whether a frame is booked. */
export const liveFx = () => ({ canvases: live.size, looping: frame !== 0 });
