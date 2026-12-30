/**
 * Live check: Apple's symbols on a board's Apple-platform screen (Boards, symbols.ts), in the built app on
 * a scratch home.
 *
 *   pnpm build && node apps/desktop/scripts/canvas-symbols-live.mjs
 *
 * symbols.board holds one made-up notes app screen from Realm's iPhone kit, light and dark: a toolbar, a
 * list and a tab bar in symbols, three weights of one symbol, symbols beside text at 17 and 28 points,
 * and one name no Mac has. Each is served by `canvas.cardPage` and framed as the board frames it. Rows:
 *   Mac    every real name is drawn from this Mac as a mask in the text's colour; the unknown name is a
 *          stand-in titled with it; a symbol is its own box at either size and sits on the baseline; the
 *          heavier weights draw more ink; no file in the board or Realm's home holds a mask; the card's
 *          file is as written
 *   Linux  every symbol is a stand-in, one em square, titled with its name
 * Pictures in One light and Atomize, the screen at 100% and 200% and the samples cropped close. They hold
 * Apple's symbols, so they stay in this run's artifact. Pictures and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-symbols-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  write();
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** A PNG's pixels (8-bit RGB or RGBA, not interlaced), as CDP writes them. */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 4;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = { 2: 3, 6: 4 }[d[9]]; }
    else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      px[o + x] = (raw[src + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255;
    }
  }
  return { w, h, bpp, px };
}
/** How much of a picture is darker than its white page. */
function inked(img) {
  let n = 0;
  for (let i = 0; i < img.w * img.h; i++) { const o = i * img.bpp; if (Math.min(img.px[o], img.px[o + 1], img.px[o + 2]) < 200) n++; }
  return n / (img.w * img.h);
}

/* ── The screen: a made-up notes app ── */

const UNKNOWN = "realm.not.a.symbol";
const rc = (ref, variant = "", inner = "", attrs = "") => `<div data-rc="iphone/${ref}"${variant ? ` data-variant="${variant}"` : ""}${attrs ? ` ${attrs}` : ""}>${inner}</div>`;
const sym = (name, weight = "", extra = "") => `<span data-symbol="${name}"${weight ? ` data-symbol-weight="${weight}"` : ""}${extra ? ` ${extra}` : ""}></span>`;
const listRow = (title, symbol, tone) => rc("ListRow", "Leading=Icon tile,Accessory=Chevron",
  `${sym(symbol, "", 'slot="icon"')}<span slot="title">${title}</span>`, `style="--ip-tile: var(--color-${tone})"`);
const tab = (symbol, label, on) => `<div class="tab${on ? " on" : ""}"><span class="glyph">${sym(symbol, on ? "semibold" : "regular")}</span><span>${label}</span></div>`;
const STYLE = `<style>html, body { margin: 0; } body { width: 390px; }
  .tb { display: flex; align-items: center; gap: 22px; font-size: 22px; color: var(--color-blue); }
  .samples { margin: 8px 16px 20px; padding: 14px 16px; border-radius: 12px; background: var(--color-secondary-grouped-background); color: var(--color-label); }
  .samples p { margin: 0 0 10px; font-family: -apple-system, system-ui, sans-serif; }
  .s17 { font-size: 17px; } .s28 { font-size: 28px; font-weight: 600; } .weights { font-size: 28px; word-spacing: 10px; }
  .base { display: inline-block; width: 0; height: 0; }
  .tabs { display: flex; justify-content: space-around; padding: 8px 0 28px; border-top: 0.5px solid var(--color-separator); background: var(--color-secondary-grouped-background); }
  .tab { display: flex; flex-direction: column; align-items: center; gap: 3px; font: 500 10px -apple-system, system-ui, sans-serif; color: var(--color-secondary-label); }
  .glyph { display: flex; align-items: center; justify-content: center; height: 30px; font-size: 24px; } .tab.on { color: var(--color-blue); }</style>`;
const SCREEN = (mode) => STYLE + rc("Screen", `Background=Grouped,Mode=${mode}`,
  rc("NavigationBar", "Style=Large title", `<span slot="title">Notes</span><div slot="trailing" class="tb">` +
    `${sym("magnifyingglass", "light", 'aria-label="Search"')}${sym("square.and.pencil", "regular", 'aria-label="New note"')}${sym("ellipsis.circle", "bold", 'aria-label="More"')}</div>`) +
  `<div class="samples">` +
  `<p class="s17" id="s17">${sym("folder", "", 'id="folder17"')}<i class="base" id="base17"></i> Folders ${sym("chevron.right", "semibold")} Work</p>` +
  `<p class="s28" id="s28">${sym("star.fill", "", 'id="star28"')}<i class="base" id="base28"></i> Starred ${sym("star.fill", "", 'id="star28b"')}</p>` +
  `<p class="weights">${sym("heart", "ultralight", 'id="w-ultralight"')} ${sym("heart", "regular", 'id="w-regular"')} ${sym("heart", "black", 'id="w-black"')} <span class="s17">Ultralight, regular, black</span></p>` +
  `<p class="s17">Not on any Mac: ${sym(UNKNOWN, "", 'id="unknown"')}</p>` +
  `</div>` +
  rc("List", "Style=Inset grouped", listRow("All iCloud", "tray.full.fill", "blue") + listRow("Shared", "person.2.fill", "orange") + listRow("Recently Deleted", "trash.fill", "red")) +
  `<nav class="tabs" slot="bottom">${tab("note.text", "Notes", true)}${tab("folder", "Folders")}${tab("magnifyingglass", "Search")}${tab("gearshape", "Settings")}</nav>`);

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

/* ── Driving the app ── */

let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 8 minutes`); process.exit(1); }, 480_000).unref();

let app = null;
let api = null;
const ev = (expr) => limit(app.page.eval(expr), 30_000, `page: ${expr.slice(0, 80)}`);
const main = (expr) => limit(app.main.eval(expr), 30_000, `main: ${expr.slice(0, 80)}`);
const send = (method, params) => limit(app.page.send(method, params), 10_000, method);
const inCard = (origin, expr) => main(`(async () => {
  const { webContents } = require("electron");
  for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) {
    let url = ""; try { url = f.url; } catch { continue; }
    if (!url.startsWith(${js(origin)})) continue;
    return await Promise.race([f.executeJavaScript(${js(expr)}), new Promise((r) => setTimeout(() => r("timeout"), 5000))]);
  }
  return "no such frame";
})()`);
const mount = (url) => ev(`(() => {
  const f = document.createElement("iframe");
  f.dataset.card = "notes";
  f.setAttribute("sandbox", "allow-scripts");
  f.src = ${js(url)};
  f.style.cssText = "position: fixed; left: 20px; top: 20px; width: 390px; height: 844px; border: 0; z-index: 2147483647; background: white; transform-origin: 0 0";
  document.body.append(f);
  return true;
})()`);
const unmount = () => ev(`(() => { for (const f of document.querySelectorAll('iframe[data-card="notes"]')) f.remove(); return true; })()`);
/** The card zoomed as a board zooms it and slid up by `top`, so the part wanted is inside the window. */
const place = (top, zoom) => ev(`(() => { const f = document.querySelector('iframe[data-card="notes"]'); f.style.transform = ${zoom === 1 ? '""' : js(`scale(${zoom})`)}; f.style.top = "${20 - top}px"; return innerHeight - 40; })()`);
const save = (file, data) => { for (const dir of outs) fs.writeFileSync(path.join(dir, file), data); console.log(`SCREENSHOT ${file}`); };
/** The whole screen at `zoom`, in parts the height of the window. */
async function screenShots(file, zoom) {
  const tall = 844 * zoom;
  const part = await place(0, zoom);
  for (let top = 0, n = 1; top < tall; top += part, n++) {
    await place(top, zoom);
    await sleep(500);
    const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: 20, y: 20, width: 390 * zoom, height: Math.min(part, tall - top), scale: 1 } });
    save(`${file}-${n}.png`, Buffer.from(shot.data, "base64"));
  }
  await place(0, 1);
}
/** A box of the card, in the card's points, at `zoom`, cropped close. */
async function crop(file, box, zoom) {
  await place(Math.max(0, box.y * zoom - 40), zoom);
  await sleep(500);
  const top = 20 - Math.max(0, box.y * zoom - 40);
  const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: 20 + box.x * zoom, y: top + box.y * zoom, width: box.w * zoom, height: box.h * zoom, scale: 1 } });
  await place(0, 1);
  const png = Buffer.from(shot.data, "base64");
  if (file) save(file, png);
  return png;
}

try {
  at("boot");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-canvas-symbols-live-"));
  fs.mkdirSync(path.join(scratch, "home", "themes"), { recursive: true });
  fs.writeFileSync(path.join(scratch, "home", "themes", "atomize-color-theme.json"), js(ATOMIZE));
  app = await launchLiveApp({ name: "canvas-symbols", inspect: true, scratch,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 1000, deviceScaleFactor: 2, mobile: false });
  await setupLiveSpace(app.page, "Boards");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  const spaceId = first.spaceId;
  const { root } = await api.call("documents.spaceRoot", { spaceId });
  const boardDir = path.join(root, "boards", "symbols.board");
  fs.mkdirSync(path.join(boardDir, "cards"), { recursive: true });
  fs.writeFileSync(path.join(boardDir, "board.json"), js({ format: "realm-board/1", title: "Symbols", cards: [] }));
  for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
  const mac = process.platform === "darwin";

  for (const [face, theme, mode] of [["light", "one-light", "Light"], ["dark", "atomize", "Dark"]]) {
    at(`${theme}`);
    await until(async () => {
      if (await ev(`document.documentElement.dataset.mode === ${js(face)}`)) return true;
      await api.call("settings.set", { key: "ui.theme", value: face });
      return false;
    }, 10_000, `mode ${face}`);
    const file = `notes-${mode.toLowerCase()}.html`;
    const source = SCREEN(mode);
    fs.writeFileSync(path.join(boardDir, "cards", file), source);
    const s = await api.call("canvas.cardPage", { spaceId, board: "boards/symbols.board", card: `cards/${file}` });
    await mount(s.url);
    const seen = await until(async () => {
      const r = await inCard(s.origin, `(() => {
        if (document.readyState !== "complete" || !document.querySelector(".samples")) return null;
        // Laid out: a symbol with no box yet is a page still drawing, not a stand-in.
        if ([...document.querySelectorAll("[data-symbol]")].some((e) => !e.getBoundingClientRect().width)) return null;
        const box = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, bottom: b.bottom }; };
        const all = [...document.querySelectorAll("[data-symbol]")].map((e) => {
          const cs = getComputedStyle(e);
          return { name: e.dataset.symbol, drawn: e.hasAttribute("data-symbol-drawn"), title: e.getAttribute("title"), hidden: e.getAttribute("aria-hidden"), role: e.getAttribute("role"),
            mask: (cs.maskImage || cs.webkitMaskImage || "").slice(0, 40), fill: cs.backgroundColor, color: cs.color, font: parseFloat(cs.fontSize), ...box(e) };
        });
        const mask = getComputedStyle(document.querySelector("#star28")).maskImage || "";
        return { all, mask: mask.slice(200, 264), samples: box(document.querySelector(".samples")),
          s17: { folder: box(document.querySelector("#folder17")), base: box(document.querySelector("#base17")) },
          s28: { star: box(document.querySelector("#star28")), base: box(document.querySelector("#base28")) },
          weights: ["ultralight", "regular", "black"].map((w) => box(document.querySelector("#w-" + w))) };
      })()`);
      return r && typeof r === "object" ? r : null;
    }, 20_000, "the screen");
    await sleep(800);

    const known = seen.all.filter((e) => e.name !== UNKNOWN);
    const unknown = seen.all.find((e) => e.name === UNKNOWN);
    if (mac) {
      row(`${mode}: every real name is drawn from this Mac as a mask in the text's colour`,
        known.length >= 15 && known.every((e) => e.drawn && e.mask.startsWith('url("data:image/png;base64,') && e.fill === e.color),
        known.filter((e) => !e.drawn || !e.mask.startsWith('url("data:image/png') || e.fill !== e.color).map((e) => ({ name: e.name, mask: e.mask, fill: e.fill, color: e.color })).slice(0, 6));
      row(`${mode}: the unknown name is a stand-in one em square, titled with it and hidden from a screen reader`,
        !!unknown && !unknown.drawn && unknown.title === UNKNOWN && unknown.hidden === "true" && Math.abs(unknown.w - unknown.font) < 0.5 && Math.abs(unknown.h - unknown.font) < 0.5 && !/rgba\(0, 0, 0, 0\)/.test(unknown.fill), unknown);
      const ratio17 = seen.s17.folder.h / 17, ratio28 = seen.s28.star.h / 28;
      const drop17 = (seen.s17.folder.bottom - seen.s17.base.bottom) / 17, drop28 = (seen.s28.star.bottom - seen.s28.base.bottom) / 28;
      row(`${mode}: a symbol is its own box at 17 and 28 points, and sits on the text's baseline`,
        ratio17 > 0.8 && ratio17 < 1.6 && ratio28 > 0.8 && ratio28 < 1.6 && drop17 > 0.05 && drop17 < 0.45 && drop28 > 0.05 && drop28 < 0.45,
        { ratio17, ratio28, drop17, drop28 });
      const ink = [];
      for (const b of seen.weights) ink.push(inked(decodePng(await crop(null, { x: b.x, y: b.y, w: b.w, h: b.h }, 2))));
      row(`${mode}: the heavier the weight, the more ink`, mode === "Dark" || (ink[0] > 0.03 && ink[0] < ink[1] && ink[1] < ink[2]), { ultralight: ink[0], regular: ink[1], black: ink[2] });
      row(`${mode}: a label is kept and read as a picture`, known.filter((e) => e.role === "img").length === 3 && known.filter((e) => e.role !== "img").every((e) => e.hidden === "true"), {});
    } else {
      row(`${mode}: on Linux every symbol is a stand-in one em square, titled with its name`,
        seen.all.length >= 16 && seen.all.every((e) => !e.drawn && e.title === e.name && Math.abs(e.w - e.font) < 0.5 && Math.abs(e.h - e.font) < 0.5 && !/rgba\(0, 0, 0, 0\)/.test(e.fill)),
        seen.all.filter((e) => e.drawn || e.title !== e.name || Math.abs(e.w - e.font) >= 0.5).slice(0, 6));
    }

    at(`${theme} pictures`);
    await screenShots(`symbols-${theme}-100`, 1);
    await screenShots(`symbols-${theme}-200`, 2);
    const near = { x: seen.samples.x - 8, y: seen.samples.y - 8, w: seen.samples.w + 16, h: seen.samples.h + 16 };
    await crop(`symbols-${theme}-samples-100.png`, near, 1);
    await crop(`symbols-${theme}-samples-200.png`, near, 2);

    if (mac) {
      at(`${theme} nothing on disk`);
      const holders = [];
      const walk = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) walk(p);
          else if (e.isFile() && fs.statSync(p).size < 64 * 1024 * 1024 && fs.readFileSync(p).includes(seen.mask)) holders.push(p);
        }
      };
      if (seen.mask.length === 64) { walk(boardDir); walk(app.home); }
      row(`${mode}: no file in the board or Realm's home holds a mask`, seen.mask.length === 64 && holders.length === 0, { slice: seen.mask.slice(0, 16), holders });
      row(`${mode}: the card's file is as written`, fs.readFileSync(path.join(boardDir, "cards", file), "utf8") === source, {});
    }
    await unmount();
    await api.call("apps.release", { url: s.url });
  }
} catch (err) {
  row("the check ran to the end", false, `${step}: ${String(err?.stack ?? err)}`);
} finally {
  api?.close();
  await app?.stop().catch(() => {});
  write();
  process.exit(process.exitCode ?? 0);
}
