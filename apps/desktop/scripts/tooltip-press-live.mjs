/**
 * Live check: a divider's hover tooltip never opens during a drag, however the press came about.
 *
 *   pnpm build && node apps/desktop/scripts/tooltip-press-live.mjs
 *
 * Boots the built app on a scratch home, opens a local page in the side pane, splits the main area, and
 * presses and drags three dividers (the side panel's edge, the split divider, the sidebar's edge) after
 * each of these:
 *
 * - timing: the pointer glides onto the divider, the page hears it, and the press comes 50, 100, 150 or
 *   190 ms after it lands, inside the tooltip's delay.
 * - hidden: the same glide with the page's pointer events stopped before the tooltip layer hears them,
 *   as a recording's guard did. Not a person's case.
 * - quick: a short fast approach and a press 20 ms after it lands.
 * - blur: the pointer rests on the divider, another window takes the focus and gives it back, then a
 *   press with no move first.
 * - resize: the pointer rests on the divider, the window gets shorter, then a press with no move.
 * - second: a drag, and a second press straight after its release with no move between.
 *
 * Every pointer event the document hears and every time the tooltip opens or closes is logged. On Linux
 * the quick, blur and second cases are also done with xdotool, the X server's own pointer.
 *
 * Rows go to results.json and pictures (mid-drag after the blur, per face) to LIVE_OUT_DIR and LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-tooltip-press-live"));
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

const PAGE = `<!doctype html><title>Fieldnote</title>
<style>body{margin:0;min-height:100vh;font:16px system-ui;color:#fff;background:linear-gradient(135deg,#2f6bdf,#e0457b 60%,#f6a623)}
main{padding:48px}h1{font-size:44px;margin:0 0 12px}</style><main><h1>Fieldnote</h1><p>A page beside the divider.</p></main>`;
const server = createServer((_req, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(PAGE));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const site = `http://127.0.0.1:${server.address().port}/`;

const linux = process.platform === "linux";
const app = await launchLiveApp({
  name: "tooltip-press", inspect: true, timeoutMs: 60_000,
  visible: linux ? "xdotool presses the side panel's edge, and a second window takes the focus" : undefined,
  env: { REALM_HTML_MENUS: "1", ...(linux ? { REALM_LIVE_SEEN_OK: "CI runner under Xvfb, nobody at the screen" } : {}) },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;

/** Logs every pointer event the document hears, the window's focus, and the tooltip opening and closing.
 *  A press records whether the tooltip layer was holding a title then (the title it holds reads empty).
 *  `__hideArrival` stops pointer boundary and move events at the window, before the layer hears them. */
const LOG = `(() => {
  if (window.__tipLog) return true;
  const log = window.__tipLog = [];
  const t0 = performance.now();
  const at = () => Math.round(performance.now() - t0);
  const name = (n) => !n ? null : n.nodeType !== 1 ? n.nodeName : n.tagName.toLowerCase() + (typeof n.className === "string" && n.className.trim() ? "." + n.className.trim().split(/\\s+/).slice(0, 2).join(".") : "");
  window.__hideArrival = false;
  for (const type of ["pointerover", "pointerout", "pointerenter", "pointerleave", "pointermove", "mouseover", "mouseout", "mousemove"])
    addEventListener(type, (e) => { if (window.__hideArrival) { e.stopImmediatePropagation(); if (type === "pointerover") log.push({ t: at(), type: "hidden-pointerover", target: name(e.target) }); } }, true);
  for (const type of ["pointerover", "pointerout", "pointerdown", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture"])
    document.addEventListener(type, (e) => log.push({ t: at(), type, target: name(e.target), related: e.relatedTarget === undefined ? undefined : name(e.relatedTarget), buttons: e.buttons,
      ...(type === "pointerdown" ? { held: e.target.closest?.("[title]")?.getAttribute("title") === "" } : {}) }), true);
  addEventListener("blur", () => log.push({ t: at(), type: "window-blur" }));
  addEventListener("focus", () => log.push({ t: at(), type: "window-focus" }));
  addEventListener("resize", () => log.push({ t: at(), type: "window-resize" }));
  document.addEventListener("scroll", (e) => log.push({ t: at(), type: "scroll", target: name(e.target === document ? document.documentElement : e.target) }), { capture: true, passive: true });
  document.addEventListener("keydown", (e) => log.push({ t: at(), type: "keydown", key: e.key }), true);
  document.addEventListener("wheel", () => log.push({ t: at(), type: "wheel" }), { capture: true, passive: true });
  const tip = document.body.querySelector(":scope > .tooltip");
  new MutationObserver(() => log.push({ t: at(), type: tip.hasAttribute("data-open") ? "TIP-OPEN" : "tip-close", label: tip.textContent }))
    .observe(tip, { attributes: true, attributeFilter: ["data-open"] });
  return true;
})()`;
const mark = () => page.eval(`window.__tipLog.length`);
const since = (n) => page.eval(`window.__tipLog.slice(${n})`);
const tipOpen = () => page.eval(`(() => { const t = document.body.querySelector(":scope > .tooltip"); return t?.hasAttribute("data-open") ? t.textContent : null; })()`);
const centre = (selector) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
  return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`);
const hideArrival = (on) => page.eval(`(window.__hideArrival = ${on}, true)`);
/** The app's main window: the largest that is not the one opened here to take the focus. */
const WIN = `require("electron").BrowserWindow.getAllWindows().filter((w) => !w.__other).sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;

/** One pointer, sent through CDP (trusted input through the renderer's input pipeline) or xdotool. */
function makePointer(kind, bounds) {
  if (kind === "cdp") {
    const send = (type, x, y, buttons) => page.send("Input.dispatchMouseEvent", {
      type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse",
    });
    return { move: (p, held = 0) => send("mouseMoved", p.x, p.y, held), down: (p) => send("mousePressed", p.x, p.y, 1), up: (p) => send("mouseReleased", p.x, p.y, 1) };
  }
  const xdo = (...args) => execFileSync("xdotool", args.map(String));
  const abs = (p) => [bounds.x + p.x, bounds.y + p.y];
  return { move: async (p) => xdo("mousemove", ...abs(p)), down: async (p) => { xdo("mousemove", ...abs(p)); xdo("mousedown", 1); }, up: async () => xdo("mouseup", 1) };
}

async function glide(ptr, from, to, steps, every = 16) {
  for (let i = 1; i <= steps; i++) {
    await ptr.move({ x: Math.round(from.x + ((to.x - from.x) * i) / steps), y: Math.round(from.y + ((to.y - from.y) * i) / steps) });
    await sleep(every);
  }
}

const DIVIDERS = [
  { label: "side panel edge", selector: ".panehost > .panel-edge", dx: 140 },
  { label: "split divider", selector: ".view-main .resize-handle:not(.panel-edge)", dx: 110 },
  { label: "sidebar edge", selector: ".sb-resize", dx: 80 },
  // Wider, over the chat, as the recording dragged it: over the side panel's web view the tooltip has
  // no clear spot and hands its title back to the system's instead.
  { label: "side panel edge dragged wider", selector: ".panehost > .panel-edge", dx: -140 },
];
const DRAG_MOVES = 50;

/** What happens before the press, with the pointer on the divider. */
const BEFORE = {
  async blur() {
    // Another window takes the focus and gives it back: the window's blur, as switching apps away and back.
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    await main.eval(`(() => { const { BrowserWindow } = require("electron"); const b = new BrowserWindow({ x: 1330, y: 790, width: 100, height: 100, show: true });
      b.__other = true; globalThis.__otherWindow = b; b.focus(); return true; })()`);
    await sleep(400);
    await main.eval(`(() => { ${WIN}.focus(); globalThis.__otherWindow.destroy(); return true; })()`);
    await sleep(400);
    const heard = (await since(0)).slice(-12).some((e) => e.type === "window-blur");
    if (!heard) {
      // No window manager to move the focus: the blur the page would hear, sent to it directly.
      await page.eval(`(window.dispatchEvent(new Event("blur")), true)`);
      await sleep(100);
    }
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return { realBlur: heard };
  },
  /** With the hover tooltip up, the blur the page hears when the window loses the focus, sent to it
   *  directly, then a wait before the press. */
  async blurEvent(wait) {
    await sleep(600);
    const up = await tipOpen();
    await page.eval(`(window.dispatchEvent(new Event("blur")), true)`);
    await sleep(wait);
    return { tipUpBeforeBlur: up !== null };
  },
  async resize() {
    await main.eval(`(${WIN}.setBounds({ x: 0, y: 0, width: 1440, height: 860 }), true)`);
    await sleep(500);
    return {};
  },
};

/**
 * Away, approach, whatever `before` does, a press `delay` ms after, a held drag out and back with a still
 * longer than the tooltip's delay in the middle, and a release. With `second`, another press and drag
 * straight after the release, and that one is the one judged.
 */
async function press(d, { ptr, approach = 8, every = 16, delay = 150, hidden = false, before = null, beforeArg, second = false, shot = null }) {
  const start = await centre(d.selector);
  if (!start) return { missing: true };
  const away = { x: start.x + (d.dx > 0 ? -150 : 150), y: start.y + 60 };
  await ptr.move(away);
  await sleep(400);
  const from = await mark();
  if (hidden) await hideArrival(true);
  await glide(ptr, away, start, approach, every);
  const extra = before ? await BEFORE[before](beforeArg) : {};
  if (hidden) await hideArrival(false);
  await sleep(Math.max(0, delay - every));

  const dragOnce = async (takeShot) => {
    const pressedAt = await mark();
    await ptr.down(start);
    let x = start.x;
    let still = null;
    for (let k = 1; k <= DRAG_MOVES; k++) {
      x = Math.round(start.x + d.dx * Math.sin((Math.PI * k) / DRAG_MOVES));
      await ptr.move({ x, y: start.y }, 1);
      await sleep(16);
      if (k === DRAG_MOVES / 2) {
        await sleep(350);
        still = await tipOpen();
        if (takeShot) await app.screenshot(takeShot);
      }
    }
    await sleep(300);
    const log = await since(pressedAt);
    await ptr.up({ x, y: start.y });
    return { log, still };
  };
  let r = await dragOnce(second ? null : shot);
  if (second) { await sleep(120); r = await dragOnce(shot); }
  await sleep(300);
  const all = await since(from);
  const down = r.log.find((e) => e.type === "pointerdown");
  const opened = r.log.filter((e) => e.type === "TIP-OPEN");
  if (before === "resize") { await main.eval(`(${WIN}.setBounds({ x: 0, y: 0, width: 1440, height: 900 }), true)`); await sleep(500); }
  return {
    ...extra,
    opened: opened.length, openedAfterPressMs: opened.length && down ? opened[0].t - down.t : null, still: r.still,
    heldAtPress: down?.held ?? null,
    arrivalHeard: all.some((e) => e.type === "pointerover" && e.t <= (down?.t ?? Infinity) && /resize|panel-edge|sb-resize/.test(e.target ?? "")),
    log: r.log.filter((e) => e.type !== "pointermove").slice(0, 14),
  };
}

function judge(tag, r, { person }) {
  if (r.missing) { row(`${tag}: the divider is on screen`, false, {}); return; }
  const observed = { opened: r.opened, openedAfterPressMs: r.openedAfterPressMs, still: r.still, heldAtPress: r.heldAtPress, arrivalHeard: r.arrivalHeard,
    ...(r.realBlur !== undefined ? { realBlur: r.realBlur } : {}), ...(r.tipUpBeforeBlur !== undefined ? { tipUpBeforeBlur: r.tipUpBeforeBlur } : {}), ...(r.log ? { log: r.log } : {}) };
  const pass = r.opened === 0 && r.still === null;
  if (person) row(`${tag}: no tooltip during the drag`, pass, observed);
  else info(`${tag}: ${pass ? "no tooltip" : "TOOLTIP"} during the drag (scripted, not a person's case)`, observed);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`${WIN}.setBounds({ x: 0, y: 0, width: 1440, height: 900 })`);
  await setupLiveSpace(page, "Atlas");
  await page.eval(`(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'onboardingSessionId' in v.getState()) { v.setState({ onboardingSessionId: null }); return true; } }
    throw new Error("no store"); })()`);
  await until(() => page.eval(`!!document.querySelector('.sb-resize') && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
  await openSideTool(page, null, "New tab");
  await until(() => page.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  await page.eval(`(() => {
    const field = document.querySelector('.browser-pane input[aria-label=Address]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(site)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`);
  await sleep(1500);
  await page.eval(`(async () => {
    const el = document.querySelector('.panehost');
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let f = el[key]; f; f = f.return) { const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && 'splitFocused' in v.getState()) { await v.getState().splitFocused("row"); return true; } }
    throw new Error("no store");
  })()`);
  await until(() => centre(DIVIDERS[1].selector), 10_000, "the split divider");
  await page.eval(`document.activeElement?.blur?.()`);
  await page.eval(LOG);

  const ws = new WebSocket(`ws://127.0.0.1:${app.ports.server}`, tokenProtocols(await daemonToken(app.home)));
  await once(ws, "open");
  let id = 0;
  const setTheme = (value) => new Promise((res, rej) => {
    const i = String(++id);
    const onMessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id !== i) return;
      ws.removeEventListener("message", onMessage);
      if (msg.ok) res(); else rej(new Error(msg.error?.message));
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id: i, method: "settings.set", params: { key: "ui.theme", value } }));
  });

  const cdpPtr = makePointer("cdp");
  for (const face of ["dark", "light"]) {
    await setTheme(face);
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(face)}`), 5_000, `${face} mode`);
    await sleep(400);
    if (face === "dark") {
      for (const d of DIVIDERS) {
        const tries = d.selector === DIVIDERS[0].selector ? 3 : 1;
        for (let n = 1; n <= tries; n++) {
          for (const delay of [50, 100, 150, 190]) judge(`${d.label}, timing, press ${delay} ms after landing, try ${n}`, await press(d, { ptr: cdpPtr, delay }), { person: true });
          judge(`${d.label}, hidden arrival, press 150 ms after, try ${n}`, await press(d, { ptr: cdpPtr, hidden: true }), { person: false });
          judge(`${d.label}, quick approach, try ${n}`, await press(d, { ptr: cdpPtr, approach: 5, every: 12, delay: 20 }), { person: true });
          judge(`${d.label}, blur and refocus, then a press with no move, try ${n}`, await press(d, { ptr: cdpPtr, delay: 200, before: "blur" }), { person: true });
          for (const wait of [100, 700]) judge(`${d.label}, blur event with the tooltip up, press ${wait} ms after, try ${n}`, await press(d, { ptr: cdpPtr, delay: 0, before: "blurEvent", beforeArg: wait }), { person: true });
          judge(`${d.label}, window resize, then a press with no move, try ${n}`, await press(d, { ptr: cdpPtr, delay: 200, before: "resize" }), { person: true });
          judge(`${d.label}, a second drag straight after the first, try ${n}`, await press(d, { ptr: cdpPtr, delay: 600, second: true }), { person: true });
        }
      }
    }
    const shot = path.join(outs[0], `${face}-side-panel-edge-wider-after-blur-mid-drag.png`);
    judge(`${face}: side panel edge, blur and refocus, picture`, await press(DIVIDERS[3], { ptr: cdpPtr, delay: 200, before: "blur", shot }), { person: true });

    if (linux && face === "dark") {
      try { execFileSync("xdotool", ["version"], { stdio: "ignore" }); } catch {
        try { execFileSync("sudo", ["apt-get", "install", "-y", "-qq", "xdotool"], { stdio: "ignore", timeout: 120_000 }); } catch (e) { info("no xdotool", { error: String(e.message).slice(0, 200) }); }
      }
      const bounds = await main.eval(`(() => { const w = ${WIN}; w.show(); w.focus(); return w.getContentBounds(); })()`);
      const xPtr = makePointer("xdotool", bounds);
      for (const d of [DIVIDERS[0], DIVIDERS[3]]) for (let n = 1; n <= 2; n++) {
        judge(`xdotool: ${d.label}, quick approach, try ${n}`, await press(d, { ptr: xPtr, approach: 5, every: 12, delay: 20 }), { person: true });
        judge(`xdotool: ${d.label}, blur and refocus, then a press with no move, try ${n}`, await press(d, { ptr: xPtr, delay: 200, before: "blur" }), { person: true });
        judge(`xdotool: ${d.label}, a second drag straight after the first, try ${n}`, await press(d, { ptr: xPtr, delay: 600, second: true }), { person: true });
      }
    }
  }
  // The hover tooltip still comes before a press, and again on a fresh hover after a release.
  for (const d of [DIVIDERS[0], DIVIDERS[2]]) {
    const start = await centre(d.selector);
    const away = { x: start.x - 150, y: start.y + 60 };
    await cdpPtr.move(away); await sleep(400);
    await glide(cdpPtr, away, start, 8); await sleep(600);
    row(`${d.label}: its tooltip shows on hover`, (await tipOpen()) !== null, { tip: await tipOpen() });
    await cdpPtr.down(start); await sleep(50); await cdpPtr.up(start); await sleep(100);
    await glide(cdpPtr, start, away, 8); await sleep(400);
    await glide(cdpPtr, away, start, 8); await sleep(600);
    row(`${d.label}: its tooltip shows on a fresh hover after a press`, (await tipOpen()) !== null, { tip: await tipOpen() });
    await glide(cdpPtr, start, away, 8); await sleep(400);
  }
  for (const dir of outs.slice(1)) for (const f of fs.readdirSync(outs[0]).filter((n) => n.endsWith(".png"))) fs.copyFileSync(path.join(outs[0], f), path.join(dir, f));
  ws.close();
} finally {
  writeRows();
  await app.stop();
  server.close();
}
