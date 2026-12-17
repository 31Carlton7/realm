/**
 * Live check and captures for design mode's marks (hover outline, selection outline, handles, tag) in
 * the theme's accent rather than a fixed blue.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> [LIVE_TAG=after] node apps/desktop/scripts/design-accent-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, serves a local page into a
 * browser pane, and in One light, Rosé Pine dark and Catppuccin dark hovers and then selects the page's
 * heading (a neutral element, so a blue button cannot hide the colour). The page's own view is
 * captured, since the marks are drawn on the page: a full shot, and a close crop of the selection.
 * Files are <tag>-<light|dark>-<theme>-<surface>.png beside results.json.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the captures.");
const tag = process.env.LIVE_TAG ?? "after";
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "realm-design-accent-home-"));
const html = `<!doctype html>
<title>Fieldnote</title>
<style>body{margin:0;font:16px/1.5 system-ui;color:#18181b;background:#fbfaf8}nav{display:flex;gap:28px;align-items:center;padding:20px 32px;font-size:14px}nav b{margin-right:auto;font-size:16px}main{padding:40px 32px}h1{font:700 44px/1.08 system-ui;letter-spacing:-.03em;margin:0 0 16px;max-width:560px}p{color:#52525b;max-width:520px;margin:0 0 24px}button{background:#2f6bdf;color:white;border:0;border-radius:6px;padding:12px 20px;font:600 15px/20px system-ui}</style>
<nav><b>Fieldnote</b><span>Product</span><span>Pricing</span><span>Docs</span></nav>
<main><h1 id="head">Notes that keep up with the field.</h1><p>Capture interviews, photos and sketches anywhere. Fieldnote sorts them while you work.</p><button id="trial">Start trial</button></main>
`;
const server = createServer((request, response) => {
  if (request.url !== "/") { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(html);
});

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (tag === "after" && !pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  writeFileSync(join(out, "results.json"), JSON.stringify(rows, null, 2));
};

/** Carlton's look; the theme names are the ones in play and the rest is what he keeps set. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55,
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};

/** `until` waits on each try, and an eval into a page mid-navigation can stay unanswered; give up on it after 5 s. */
function bounded(connection) {
  const evaluate = connection.eval.bind(connection);
  connection.eval = (expression) => Promise.race([evaluate(expression), sleep(5_000).then(() => { throw new Error("eval unanswered"); })]);
  return connection;
}

let app, browser, ws;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}/`;
  app = await launchLiveApp({
    name: "design-accent", timeoutMs: 60_000, inspect: true,
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
    env: { HOME: home, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
  });
  console.log("PORTS", JSON.stringify(app.ports));
  const { page, ports } = app;
  const emulate = async () => {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    await page.eval(`(() => { const r = document.documentElement; new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); r.removeAttribute("data-window-inactive"); })()`);
  };
  await app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(1440, 900)`);
  await emulate();
  bounded(page);
  await setupLiveSpace(page, "Marketing site");
  await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "onboarded window");

  ws = new WebSocket(`ws://127.0.0.1:${ports.server}`, tokenProtocols(await daemonToken(app.home)));
  await once(ws, "open");
  let nextId = 0;
  const call = (method, params = {}) => new Promise((res, rej) => {
    const id = String(++nextId);
    const onMessage = (event) => {
      const reply = JSON.parse(event.data);
      if (reply.id !== id) return;
      ws.removeEventListener("message", onMessage);
      if (reply.ok) res(reply.result); else rej(new Error(`${method}: ${reply.error.message}`));
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
  for (const [key, value] of Object.entries(LOOK)) await call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "window after the reload");
  await emulate();
  await call("settings.set", { key: "ui.reduceMotion", value: "off" });

  await openSideTool(page, "New session", "New tab");
  await until(() => page.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  await page.eval(`(() => {
    const field = document.querySelector(".browser-pane input[aria-label=Address]");
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(site)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`);
  // The mock's layout: no sidebar, a narrow session and a wide browser.
  await page.eval(`document.querySelector('button[aria-label="Hide sidebar (⌘B)"]')?.click()`);
  await sleep(400);
  const gutter = await page.eval(`(() => {
    const left = document.querySelector(".browser-pane").getBoundingClientRect().left;
    const hit = [...document.querySelectorAll("*")].map((n) => [n, n.getBoundingClientRect()])
      .filter(([n, r]) => getComputedStyle(n).cursor === "col-resize" && r.width < 24 && Math.abs(r.left + r.width / 2 - left) < 30)[0];
    return hit ? { x: hit[1].left + hit[1].width / 2, y: hit[1].top + hit[1].height / 2 } : null;
  })()`);
  if (gutter) {
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...gutter, button: "left", clickCount: 1 });
    for (let i = 1; i <= 10; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: gutter.x - 48 * i, y: gutter.y, button: "left", buttons: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: gutter.x - 480, y: gutter.y, button: "left", clickCount: 1 });
    await sleep(400);
  }
  const target = await until(async () => (await app.targets()).find((candidate) => candidate.url === site), 20_000, "native browser");
  browser = bounded(await cdp(target.webSocketDebuggerUrl));
  await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });

  const shoot = async (name, clip) => {
    const { data } = await browser.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 2 } } : {}) });
    writeFileSync(join(out, `${tag}-${name}.png`), Buffer.from(data, "base64"));
    console.log(`SHOT ${tag}-${name}`);
  };
  const centre = (selector) => browser.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.x, top: r.y, w: r.width, h: r.height }; })()`);
  const sel = (expr) => browser.eval(`(() => { const root = document.querySelector("realm-design-selection")?.shadowRoot; return root ? (${expr}) : null; })()`);
  const hosts = () => browser.eval(`(() => { const out = []; for (const h of document.querySelectorAll("*")) if (h.shadowRoot && /^realm-/.test(h.localName)) out.push(h.shadowRoot.innerHTML); return out.join(""); })()`);

  const passes = [["light", "one", "light"], ["dark", "rosepine", "rosepine"], ["dark", "catppuccin", "catppuccin"]];
  for (const [mode, theme] of passes.map(([m, t]) => [m, t])) {
    if (mode === "dark" && theme !== "rosepine") await call("settings.set", { key: "ui.themeName.dark", value: theme });
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)} && document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(500);
    const name = `${mode}-${theme}`;
    const accent = await page.eval(`getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()`);
    // Design mode on; hover the heading.
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.disabled === false`), 20_000, "enabled Design button");
    if (await page.eval(`document.querySelector('button[aria-label="Design mode"]').getAttribute("aria-pressed") !== "true"`)) await page.eval(`document.querySelector('button[aria-label="Design mode"]').click()`);
    await until(() => browser.eval("!!window.__realmPicker"), 10_000, "armed picker");
    const h = await centre("#head");
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: h.x + 3, y: h.y + 3 });
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: h.x, y: h.y });
    await sleep(400);
    const hover = await hosts();
    row(`${name}: hover outline is the theme's accent at full strength, no hard-coded blue`, !/3a83f7|58 131 247/i.test(hover) && !/70%/.test(hover), { accent, hoverBox: hover.match(/\.box\{[^}]*border-color:[^;]*;/)?.[0], blue: /3a83f7|58 131 247/i.test(hover) });
    await shoot(`${name}-hover`);
    await shoot(`${name}-hover-crop`, { x: Math.max(0, h.left - 40), y: Math.max(0, h.top - 50), width: 640, height: 150 });
    for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, x: h.x, y: h.y, button: "left", clickCount: 1 });
    await until(() => sel(`!!root.querySelector(".sel")`), 10_000, "the selection");
    await sleep(500);
    const css = await sel(`root.querySelector("style").textContent`);
    const tagBg = await sel(`getComputedStyle(root.querySelector(".tag")).backgroundColor`);
    row(`${name}: selection has no hard-coded blue`, !/3a83f7/i.test(css), { tagBg, sel: css.match(/\.sel\{[^}]*\}/)?.[0], hostAccent: await sel(`getComputedStyle(root.querySelector(".sel")).borderTopColor`) });
    await shoot(`${name}-selected`);
    await shoot(`${name}-selected-crop`, { x: Math.max(0, h.left - 40), y: Math.max(0, h.top - 50), width: 640, height: 150 });
    // Back to hovering for the next theme: leave design mode, which clears the selection.
    await page.eval(`document.querySelector('button[aria-label="Design mode"]').click()`);
    await until(() => browser.eval("!window.__realmPicker"), 10_000, "disarmed picker");
  }
  assert.ok(rows.length > 0);
  console.log(`Verified design mode's marks in the accent. Proof: ${out}`);
} finally {
  browser?.close();
  ws?.close();
  await app?.stop();
  server.close();
  rmSync(home, { recursive: true, force: true });
}
