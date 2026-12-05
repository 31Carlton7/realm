/**
 * The canvas half of the effort effects (10-model-picker): the spectrum racing along the fill and the
 * one `energy` canvas per track. Ported from the mockup's script with its numbers unchanged; the CSS
 * half is styles/model-picker.css.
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

function setup(c: HTMLCanvasElement): Setup | null {
  const r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  c.width = Math.max(1, Math.round(r.width * dpr)); c.height = Math.max(1, Math.round(r.height * dpr));
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const s = c.width / Math.max(1, c.offsetWidth);
  ctx.setTransform(s, 0, 0, s, 0, 0);
  return { ctx, w: c.offsetWidth, h: c.offsetHeight };
}

/** Spectrum: the full rainbow racing toward the knob at one steady brightness (a shimmer in it read as
 *  blinking, 12-05), drawn at low resolution and scaled up smooth so it reads as light, not pixels. */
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
      const i = (y * 128 + x) * 4;
      img.data[i] = A[0]! + (B[0]! - A[0]!) * m;
      img.data[i + 1] = A[1]! + (B[1]! - A[1]!) * m;
      img.data[i + 2] = A[2]! + (B[2]! - A[2]!) * m;
      img.data[i + 3] = 255;
    }
    o.putImageData(img, 0, 0); ctx.imageSmoothingEnabled = true; ctx.drawImage(off, 0, 0, w, h);
  };
}

/**
 * Energy: everything the effort track throws off, scaled by one number that eases toward the level
 * (`data-energy` on the track: 0 None to Medium, 1 High, 1.4 Extra high, 2 Max, 3 Ultra). From Extra
 * high, charged sparks drift off the fill; at Max surges of light run along it to the knob; at Ultra the
 * surges give way to particles bursting off the knob in every hue. Ultra has no flash and no beat: its
 * pulses and shockwave read as blinking (12-05). Between those levels the number eases, so the effects
 * thin out instead of cutting off; below Extra high the track takes the canvas away, and with it
 * everything it threw off.
 */
function energy(c: HTMLCanvasElement, s: Setup): Draw | null {
  const { ctx, w, h } = s, RB = rainbow();
  const tr = c.closest<HTMLElement>(".track"), knob = tr?.querySelector<HTMLElement>(".knob"), fill = tr?.querySelector<HTMLElement>(".fill");
  if (!tr || !knob || !fill) return null;
  const OX = 44, OY = 56, TH = 28;
  let E = +(tr.dataset.energy ?? 0) || 0, sAcc = 0, bAcc = 0, uAcc = 0;
  const S: Spark[] = [], B: (Spark & { col: string })[] = [], U: { x: number; v: number; len: number }[] = [];
  const spark = () => OX + 5 + Math.random() * Math.max(0, fill.offsetWidth - 10);
  return (dt) => {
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
    uAcc += dt * 1.6 * m * (1 - u);
    while (uAcc > 1) { uAcc--; U.push({ x: -30, v: rnd(380, 520), len: rnd(26, 46) }); }
    ctx.save(); ctx.beginPath(); ctx.roundRect(OX, OY, fw, TH, TH / 2); ctx.clip();
    for (let i = U.length - 1; i >= 0; i--) {
      const sg = U[i]!; sg.x += sg.v * dt; if (sg.x - sg.len > fw) { U.splice(i, 1); continue; }
      const g = ctx.createLinearGradient(OX + sg.x - sg.len, 0, OX + sg.x, 0);
      g.addColorStop(0, "rgb(255 255 255 / 0)"); g.addColorStop(0.8, "rgb(255 255 255 / 0.32)"); g.addColorStop(1, "rgb(255 255 255 / 0)");
      ctx.fillStyle = g; ctx.fillRect(OX + sg.x - sg.len, OY, sg.len, TH);
    }
    ctx.restore();

    // Ultra: particles burst off the knob.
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
  const draw = kind === "spectrum" ? spectrum(s)
    : kind === "energy" ? energy(c, s)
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
