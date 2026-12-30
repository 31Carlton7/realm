/**
 * Live check: the Realm Web kit (Boards K3c) in the built app, on a scratch home.
 *
 *   pnpm build && node apps/desktop/scripts/canvas-web-kit-live.mjs
 *
 * A board in the space's folder holds a gallery of every component and the kit's three fixture screens
 * (apps/server/src/canvas/fixtures/web-kit.board/cards), light and dark. Each is served by
 * `canvas.cardPage` and framed as the board frames it. Rows: the kit is found in the built app as
 * Realm's own, every component draws with no "Missing" box, each screen fills its card with nothing
 * passing its width, a switch, a tab, a segmented control and a checkbox answer a click, and the slider
 * dragged to about 80% moves its value and its --rw-fill. Pictures and rows go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-web-kit-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  write();
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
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

let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 10 minutes`); process.exit(1); }, 600_000).unref();

let app = null;
let api = null;
const ev = (expr) => limit(app.page.eval(expr), 30_000, `page: ${expr.slice(0, 80)}`);
const main = (expr) => limit(app.main.eval(expr), 30_000, `main: ${expr.slice(0, 80)}`);
const input = (method, params) => limit(app.page.send(method, params), 10_000, method);
const inCard = (origin, expr) => main(`(async () => {
  const { webContents } = require("electron");
  for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) {
    let url = ""; try { url = f.url; } catch { continue; }
    if (!url.startsWith(${js(origin)})) continue;
    return await Promise.race([f.executeJavaScript(${js(expr)}), new Promise((r) => setTimeout(() => r("timeout"), 5000))]);
  }
  return "no such frame";
})()`);
const mount = (name, url, { x = 20, y = 20, w = 390, h = 844 } = {}) => ev(`(() => {
  const f = document.createElement("iframe");
  f.dataset.card = ${js(name)};
  f.setAttribute("sandbox", "allow-scripts");
  f.src = ${js(url)};
  f.style.cssText = "position: fixed; left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px; border: 0; z-index: 2147483647; background: white";
  document.body.append(f);
  return true;
})()`);
const unmount = (name) => ev(`(() => { for (const f of document.querySelectorAll(${js(`iframe[data-card="${name}"]`)})) f.remove(); return true; })()`);
/** A card opens with the board's Select tool on, where a click picks an element. This is the board's message for using the card instead. */
const useCard = (name) => ev(`(() => { document.querySelector(${js(`iframe[data-card="${name}"]`)}).contentWindow.postMessage({ type: "realm-card:mode", pointer: false }, "*"); return true; })()`);
const clickAt = async (x, y) => {
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
};
/**
 * A card, zoomed as a board zooms it: a capture scaled by the debugger draws glass wrong. Only what is
 * inside the window is drawn, so the card slides up past the camera and each part is a file of its own.
 */
const picture = async (name, file, w, h, zoom) => {
  const place = (top, z) => ev(`(() => { const f = document.querySelector(${js(`iframe[data-card="${name}"]`)}); f.style.transformOrigin = "0 0"; f.style.transform = ${z === 1 ? '""' : js(`scale(${z})`)}; f.style.top = "${20 - top}px"; return innerHeight - 40; })()`);
  const tall = h * zoom;
  const part = await place(0, zoom);
  for (let top = 0, n = 1; top < tall; top += part, n++) {
    await place(top, zoom);
    await sleep(500);
    const shot = await input("Page.captureScreenshot", { format: "png", clip: { x: 20, y: 20, width: w * zoom, height: Math.min(part, tall - top), scale: 1 } });
    for (const dir of outs) fs.writeFileSync(path.join(dir, `${file}-${n}.png`), Buffer.from(shot.data, "base64"));
  }
  await place(0, 1);
  // A click sent before the card is drawn at its own size again lands where it was before.
  await sleep(600);
};

/* ── The cards ── */

const SCREENS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../server/src/canvas/fixtures/web-kit.board/cards");
const rc = (ref, variant = "", inner = "", attrs = "") => `<div data-rc="web/${ref}"${variant ? ` data-variant="${variant}"` : ""}${attrs ? ` ${attrs}` : ""}>${inner}</div>`;
const BODY = `<style>html, body { margin: 0; } body { background: var(--color-page); color: var(--color-ink); }</style>`;

/** Every component's first variant, and every value of its first axis, one under the other. A Dialog, Sheet or Toast is drawn inline, where it takes room instead of covering the page. */
function gallery(lib) {
  const parts = [];
  for (const c of lib.components) {
    if (c.name === "Icon") continue;
    const [axis, values] = Object.entries(c.properties)[0] ?? [null, [""]];
    for (const value of values) {
      const set = [axis ? `${axis}=${value}` : "", c.properties.Placement ? "Placement=Inline" : ""].filter(Boolean).join(",");
      parts.push(`<div class="g-item"><div class="g-name">${c.name}${axis ? ` ${axis}=${value}` : ""}</div>${rc(c.name, set)}</div>`);
    }
  }
  parts.push(`<div class="g-item"><div class="g-name">Icon</div><div style="display: flex; flex-wrap: wrap; gap: 10px; font-size: 20px">` +
    lib.components.find((c) => c.name === "Icon").properties.Name.map((n) => rc("Icon", `Name=${n}`)).join("") + `</div></div>`);
  return BODY + `<style>.g { width: 720px; padding: 16px; box-sizing: border-box; } .g-item { margin-bottom: 18px; } .g-name { padding-bottom: 6px; font: 11px ui-monospace, monospace; color: var(--color-ink-3); }</style><div class="g">${parts.join("")}</div>`;
}

/** The kit's tokens switch on the nearest [data-mode]; a card page has none until something sets it. */
const setMode = (origin, mode) => inCard(origin, `(() => { document.documentElement.dataset.mode = ${js(mode)}; return true; })()`);
/** The card's own measurements: the part of the page that passes the width, and what is missing. */
const measure = (origin) => inCard(origin, `(() => {
  // The page's width is what is left of the frame once a scrollbar takes its share.
  const W = document.documentElement.clientWidth;
  if (document.readyState !== "complete" || !document.querySelector("[class^=rw-], [class*=' rw-']")) return null;
  const over = [...document.body.querySelectorAll("*")].filter((e) => {
    if (e.closest(".rw-sr")) return false;
    const b = e.getBoundingClientRect();
    if (b.width === 0 || b.right <= W + 0.5) return false;
    // A part that scrolls inside its own box (a wide Table, a row of tabs) keeps its overflow to itself.
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o !== "visible" && p.getBoundingClientRect().right <= W + 0.5) return false; }
    return true;
  }).map((e) => e.tagName.toLowerCase() + "." + String(e.className).slice(0, 40)).slice(0, 10);
  return { W, missing: [...document.querySelectorAll("[data-rc-missing]")].map((e) => e.textContent), over, scrollWidth: document.documentElement.scrollWidth,
    height: Math.ceil(document.documentElement.scrollHeight), rw: document.querySelectorAll("[class*=rw-]").length };
})()`);

try {
  at("boot");
  app = await launchLiveApp({ name: "canvas-web-kit", inspect: true });
  await setupLiveSpace(app.page, "Boards");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  const spaceId = first.spaceId;
  const { root } = await api.call("documents.spaceRoot", { spaceId });
  const boardDir = path.join(root, "boards", "kit.board");
  fs.mkdirSync(path.join(boardDir, "cards"), { recursive: true });
  fs.writeFileSync(path.join(boardDir, "board.json"), js({ format: "realm-board/1", title: "Web kit", cards: [] }));
  const card = (file) => api.call("canvas.cardPage", { spaceId, board: "boards/kit.board", card: `cards/${file}` });
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });

  at("the kit in the built app");
  const listed = await api.call("canvas.libraries", { spaceId, board: "boards/kit.board" }).catch((e) => ({ error: String(e) }));
  const kit = listed.libraries?.find((l) => l.id === "web");
  const shippedAt = await main(`(() => { const { app } = require("electron"); return app.isPackaged ? process.resourcesPath : app.getAppPath(); })()`);
  row("the Web kit is listed by the built app, as Realm's own", kit?.place === "realm" && kit.components.length >= 39, { place: kit?.place, components: kit?.components.length, shippedAt, error: listed.error });
  const lib = { components: kit?.components ?? [] };

  for (const mode of ["light", "dark"]) {
    at(`gallery ${mode}`);
    fs.writeFileSync(path.join(boardDir, "cards", `gallery-${mode}.html`), gallery(lib));
    const g = await card(`gallery-${mode}.html`);
    await mount("gallery", g.url, { w: 760, h: 900 });
    const seen = await until(async () => {
      await setMode(g.origin, mode);
      const r = await measure(g.origin);
      return r && typeof r === "object" && r.rw > 100 ? r : null;
    }, 20_000, "the gallery");
    row(`gallery ${mode}: every component draws with no Missing box`, seen.missing.length === 0 && seen.rw > 300, { rw: seen.rw, missing: seen.missing.slice(0, 10) });
    await ev(`(() => { const f = document.querySelector('iframe[data-card="gallery"]'); f.style.height = "${seen.height}px"; return true; })()`);
    await sleep(800);
    await picture("gallery", `gallery-${mode}`, 760, seen.height, 1);
    await unmount("gallery");
    await api.call("apps.release", { url: g.url });
  }

  for (const file of fs.readdirSync(SCREENS).sort()) {
    const name = file.replace(/\.html$/, "");
    fs.copyFileSync(path.join(SCREENS, file), path.join(boardDir, "cards", file));
    for (const mode of ["light", "dark"]) {
      at(`${name} ${mode}`);
      const s = await card(file);
      await mount(name, s.url, { w: 1100, h: 800 });
      const seen = await until(async () => {
        await setMode(s.origin, mode);
        const r = await measure(s.origin);
        return r && typeof r === "object" ? r : null;
      }, 20_000, name);
      const fills = await inCard(s.origin, `(() => { const b = document.body.getBoundingClientRect(); const bg = getComputedStyle(document.body).backgroundColor; return { bodyWidth: Math.round(b.width), bodyHeight: Math.round(b.height), bg, scheme: getComputedStyle(document.documentElement).colorScheme, scrolls: document.documentElement.scrollHeight > document.documentElement.clientHeight }; })()`);
      row(`${name} ${mode}: the screen fills its card, nothing past its width`,
        seen.missing.length === 0 && seen.over.length === 0 && seen.scrollWidth <= seen.W && seen.W >= 1080 && fills.bodyWidth === seen.W && fills.bg !== "rgba(0, 0, 0, 0)", { ...seen, ...fills });
      row(`${name} ${mode}: its scrollbars and fields are drawn ${mode}`, fills.scheme === mode, { scheme: fills.scheme });
      if (name === "sign-in") row(`${name} ${mode}: a screen that fits does not scroll`, !fills.scrolls, { height: seen.height, scrolls: fills.scrolls });
      await sleep(600);
      await ev(`(() => { const f = document.querySelector(${js(`iframe[data-card="${name}"]`)}); f.style.height = "${Math.min(seen.height, 1600)}px"; return true; })()`);
      await sleep(400);
      await picture(name, `${name}-${mode}`, 1100, Math.min(seen.height, 1600), 1);
      await unmount(name);
      await api.call("apps.release", { url: s.url });
    }
    // A phone's width: the page itself must not scroll sideways, whatever scrolls inside it.
    at(`${name} phone`);
    const p = await card(file);
    await mount(`${name}-phone`, p.url, { w: 390, h: 800 });
    const seen = await until(async () => { const r = await measure(p.origin); return r && typeof r === "object" ? r : null; }, 20_000, `${name} phone`);
    row(`${name} on a phone: nothing past 390 points`, seen.over.length === 0 && seen.scrollWidth <= seen.W, { over: seen.over, scrollWidth: seen.scrollWidth });
    await unmount(`${name}-phone`);
    await api.call("apps.release", { url: p.url });
  }

  at("controls");
  const controls = `${BODY}<div style="width: 520px; padding: 24px; display: flex; flex-direction: column; gap: 24px">` +
    rc("Switch", "State=Off") + rc("Checkbox", "State=Unchecked") + rc("Tabs", "Style=Line") + rc("Segmented", "Size=Medium") + rc("Slider", "Value=50,State=Default") + `</div>`;
  fs.writeFileSync(path.join(boardDir, "cards", "controls.html"), controls);
  const c = await card("controls.html");
  await mount("controls", c.url, { w: 600, h: 500 });
  await until(async () => (await inCard(c.origin, `document.querySelectorAll(".rw-choice, .rw-tabs, .rw-slider").length`)) >= 5 || null, 20_000, "the controls");
  await useCard("controls");
  const centre = async (selector) => { const r = await inCard(c.origin, `(() => { const b = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`); return r; };
  const clickIn = async (selector) => { const r = await centre(selector); await clickAt(20 + r.x, 20 + r.y); await sleep(400); };

  const sw = `document.querySelector("input[role=switch]").checked`;
  const swBefore = await inCard(c.origin, sw);
  await clickIn("input[role=switch] + .rw-track");
  row("a switch answers a click", swBefore === false && (await inCard(c.origin, sw)) === true, { before: swBefore });

  const cb = `document.querySelector(".rw-choice input:not([role=switch])").checked`;
  const cbBefore = await inCard(c.origin, cb);
  await clickIn(".rw-choice .rw-box");
  row("a checkbox answers a click", cbBefore === false && (await inCard(c.origin, cb)) === true, { before: cbBefore });

  const picked = (group) => `[...document.querySelectorAll(${js(`.${group} input`)})].findIndex((i) => i.checked)`;
  for (const [what, group] of [["a tab", "rw-tabs-line"], ["a segmented control", "rw-segmented"]]) {
    const before = await inCard(c.origin, picked(group));
    await clickIn(`.${group} label:nth-child(3)`);
    row(`${what} answers a click`, before === 0 && (await inCard(c.origin, picked(group))) === 2, { before });
  }

  const range = await inCard(c.origin, `(() => { const b = document.querySelector(".rw-slider input").getBoundingClientRect(); return { left: b.left, width: b.width, y: b.top + b.height / 2, value: Number(document.querySelector(".rw-slider input").value) }; })()`);
  // The thumb is 16 wide, so its centre runs from 8 in to 8 short of the far edge.
  const xAt = (pct) => 20 + range.left + 8 + (range.width - 16) * pct / 100;
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: xAt(range.value), y: 20 + range.y });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: xAt(range.value), y: 20 + range.y, button: "left", buttons: 1, clickCount: 1 });
  for (const pct of [55, 62, 70, 76, 80]) { await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: xAt(pct), y: 20 + range.y, button: "left", buttons: 1 }); await sleep(50); }
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: xAt(80), y: 20 + range.y, button: "left", buttons: 0, clickCount: 1 });
  const slid = await until(async () => {
    const r = await inCard(c.origin, `(() => { const i = document.querySelector(".rw-slider input"); return { value: Number(i.value), fill: parseFloat(getComputedStyle(i).getPropertyValue("--rw-fill")) }; })()`);
    return r && typeof r === "object" && r.value !== range.value && !Number.isNaN(r.fill) ? r : null;
  }, 5_000, "the slider's value").catch(() => null);
  row("the slider dragged to about 80% moves its value, and --rw-fill follows it",
    !!slid && Math.abs(slid.value - 80) <= 3 && Math.abs(slid.fill - slid.value) <= 0.5, { from: range.value, ...slid });
  await unmount("controls");
  await api.call("apps.release", { url: c.url });
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
} finally {
  api?.close();
  await app?.stop().catch(() => {});
  write();
  process.exit(process.exitCode ?? 0);
}
