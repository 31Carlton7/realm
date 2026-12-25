/**
 * Live check: an empty pane of the split stands on the canvas whatever the background, so its title
 * and line read in both faces.
 *
 *   pnpm build && node apps/desktop/scripts/empty-pane-ground-live.mjs
 *
 * Boots the built app on a scratch home, splits a second, empty pane in beside the first session and,
 * for the default wave, a wallpaper and the background Off, in light and in dark, captures the window
 * and measures the empty pane's ground against the theme's canvas, and its title and line against that
 * ground. The window's material is not in a capture, so a clear pixel is read over black, as the
 * window shows on a Linux screen. The session pane beside it is sampled too, for comparing runs.
 *
 * Rows go to results.json and pictures to LIVE_OUT_DIR and LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-empty-pane-ground-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });

const rows = [];
const writeRows = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  writeRows();
};
const info = (name, observed) => {
  rows.push({ name, info: true, observed });
  console.log(`INFO ${name} ${JSON.stringify(observed)}`);
  writeRows();
};

/** RGBA or RGB, 8 bits a channel: what Page.captureScreenshot writes. */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4);
      if (d[8] !== 8 || d[12] !== 0) throw new Error(`unexpected PNG: depth ${d[8]}, interlace ${d[12]}`);
      bpp = { 2: 3, 6: 4 }[d[9]];
      if (!bpp) throw new Error(`unexpected PNG colour type ${d[9]}`);
    } else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[o + x] = (raw[src + x] + pred) & 255;
    }
  }
  return { w, h, bpp, px };
}

const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

/** The pixel at (x, y), its alpha laid over black. */
const pixel = (img, x, y) => {
  const o = (Math.round(y) * img.w + Math.round(x)) * img.bpp, a = img.bpp === 4 ? img.px[o + 3] / 255 : 1;
  return [0, 1, 2].map((i) => Math.round(img.px[o + i] * a));
};
/** The middle value of each channel over a box: the ground, with any stray glyph voted out. */
function median(img, r) {
  const all = [];
  for (let y = r.y; y < r.y + r.height; y += 2) for (let x = r.x; x < r.x + r.width; x += 2) all.push(pixel(img, x, y));
  return [0, 1, 2].map((i) => all.map((p) => p[i]).sort((a, b) => a - b)[all.length >> 1]);
}
/** The most contrast any pixel in a box has against `ground`: a run of text's ink, as drawn. */
function inkContrast(img, r, ground) {
  let best = 1;
  for (let y = Math.floor(r.y); y < r.y + r.height; y++) for (let x = Math.floor(r.x); x < r.x + r.width; x++) best = Math.max(best, ratio(pixel(img, x, y), ground));
  return Math.round(best * 100) / 100;
}

const app = await launchLiveApp({
  name: "empty-pane-ground", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'splitFocused' in v.getState()) return v; }
  throw new Error("no store"); })()`;
const box = (selector) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
  return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1440, height: 900 })`);
  await setupLiveSpace(page, "Atlas");
  await page.eval(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  await until(() => page.eval(`!!document.querySelector('.view-main .panel') && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
  // A second pane, empty: the store's own split, as ⌘\ does.
  await page.eval(`(async () => { await ${STORE}.getState().splitFocused("row"); return true; })()`);
  await until(() => box(".view-main .panel[data-empty] .empty-state-title"), 10_000, "the empty pane");
  await page.eval(`document.activeElement?.blur?.()`);
  info("the empty pane offers", { button: await page.eval(`document.querySelector('.view-main .panel[data-empty] .empty-state .btn')?.textContent ?? null`) });

  const ws = new WebSocket(`ws://127.0.0.1:${app.ports.server}`, tokenProtocols(await daemonToken(app.home)));
  await once(ws);
  let id = 0;
  const set = (key, value) => new Promise((res, rej) => {
    const i = String(++id);
    const onMessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id !== i) return;
      ws.removeEventListener("message", onMessage);
      if (msg.ok) res(); else rej(new Error(msg.error?.message));
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id: i, method: "settings.set", params: { key, value } }));
  });

  for (const background of ["wave", "sky-and-cliffs", "off"]) {
    await page.eval(`(async () => { await ${STORE}.getState().setBackground(${JSON.stringify(background)}); return true; })()`);
    await until(() => page.eval(`document.documentElement.hasAttribute("data-background-off") === ${background === "off"}`), 5_000, `background ${background}`);
    for (const face of ["light", "dark"]) {
      await set("ui.theme", face);
      await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(face)}`), 5_000, `${face} mode`);
      await sleep(1500);
      // The session beside it, picture and all, so runs compare like for like. An empty session's
      // picture carries no data-drawn, so its own pixels say when it is painted.
      if (background !== "off") await until(() => page.eval(`(() => { const c = document.querySelector('.view-main .panel:not([data-empty]) canvas.hero-backdrop');
        return !!c?.width && c.getContext("2d")?.getImageData(c.width >> 1, 30, 1, 1).data[3] > 0; })()`), 15_000, "the session's picture")
        .then(() => sleep(500), (e) => info(`${face} on ${background}: the session's picture was not drawn`, { error: String(e.message) }));
      const tag = `${face} on ${background === "off" ? "background Off" : background}`;
      const file = path.join(outs[0], `${face}-${background}.png`);
      await app.screenshot(file);
      const img = decodePng(fs.readFileSync(file));
      const pane = await box(".view-main .panel[data-empty] > .panel-body");
      const title = await box(".view-main .panel[data-empty] .empty-state-title");
      const line = await box(".view-main .panel[data-empty] .empty-state-line");
      const session = await box(".view-main .panel:not([data-empty]) > .panel-body");
      // The token as the page paints it, read back off a 2D canvas, whatever colour syntax it computes to.
      const canvas = await page.eval(`(() => { const s = document.createElement("span"); s.style.color = "var(--canvas)"; document.body.append(s);
        const c = document.createElement("canvas").getContext("2d"); c.fillStyle = getComputedStyle(s).color; c.fillRect(0, 0, 1, 1); s.remove();
        return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);
      // Under the message, clear of it, as wide as the pane allows.
      const ground = median(img, { x: Math.round(pane.x + 24), y: Math.round(pane.y + pane.height - 140), width: Math.round(pane.width - 48), height: 100 });
      const off = Math.max(...ground.map((v, i) => Math.abs(v - canvas[i])));
      row(`${tag}: the empty pane stands on the theme's canvas`, off <= 3, { ground: hex(ground), canvas: hex(canvas), off });
      const titleContrast = inkContrast(img, title, ground), lineContrast = inkContrast(img, line, ground);
      row(`${tag}: the title reads on the pane (4.5:1)`, titleContrast >= 4.5, { contrast: titleContrast });
      row(`${tag}: the line under it reads on the pane (4.5:1)`, lineContrast >= 4.5, { contrast: lineContrast });
      info(`${tag}: the session pane beside it, its ground at three points`, {
        top: hex(pixel(img, session.x + 30, session.y + 30)), middle: hex(pixel(img, session.x + session.width / 2, session.y + session.height / 2)),
        foot: hex(pixel(img, session.x + 30, session.y + session.height - 30)),
      });
      await app.screenshot(path.join(outs[0], `${face}-${background}-pane.png`), pane);
    }
  }
  for (const dir of outs.slice(1)) for (const f of fs.readdirSync(outs[0]).filter((n) => n.endsWith(".png"))) fs.copyFileSync(path.join(outs[0], f), path.join(dir, f));
  ws.close();
} finally {
  writeRows();
  await app.stop();
}

function once(ws) { return new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); }); }
