// The browser pane's chrome and its docked DevTools, in the built app: a new tab, a loaded page,
// DevTools at the foot and on the right, Inspect Element from the page's own menu, and the element
// picker still taking the page while DevTools are open. Light and dark.
//
//   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/browser-devtools-live.mjs
//
// The captures are composites: the window's page, with each native view (the page, DevTools) drawn
// at its own bounds from its own capture, since a window's capture has none of them.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { overlayWorld } from "./lib/overlay-world.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the captures.");
mkdirSync(out, { recursive: true });
const html = `<!doctype html>
<title>Fieldnote</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui; color: #1d2433; background: #fff; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 20px 40px; border-bottom: 1px solid #eef0f4; }
  .logo { font-weight: 700; letter-spacing: -0.01em; }
  nav a { margin-left: 24px; color: #4a5468; text-decoration: none; }
  main { max-width: 720px; margin: 64px auto; padding: 0 40px; }
  h1 { font-size: 44px; line-height: 1.1; letter-spacing: -0.02em; margin: 0 0 16px; }
  p { color: #4a5468; margin: 0 0 28px; }
  #trial { background: #2f6bdf; color: #fff; border: 0; border-radius: 8px; padding: 12px 24px; font: 600 16px system-ui; }
</style>
<header><span class="logo">Fieldnote</span><nav><a href="#">Product</a><a href="#">Pricing</a><a href="#">Docs</a></nav></header>
<main><h1>Notes that keep up with the field.</h1><p>Capture observations offline, sync them when you are back in range, and share a clean report the same day.</p><button id="trial">Start trial</button></main>`;
const server = createServer((request, response) => {
  response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(html);
});

function submit(selector, value) {
  return `(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`;
}

let app, ws;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}/`;
  app = await launchLiveApp({
    name: "browser-devtools", timeoutMs: 60_000, inspect: true,
    env: { REALM_HTML_MENUS: "1" },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main, home, ports } = app;
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Fieldnote");
  // Room for a page and DevTools side by side in the side panel.
  await main.eval(`(() => { const { BrowserWindow } = require("electron");
    const win = BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith("file:")).sort((a, b) => b.getContentBounds().width - a.getContentBounds().width)[0];
    win.setContentSize(1720, 1000); })()`);
  await sleep(500);

  ws = new WebSocket(`ws://127.0.0.1:${ports.server}`, tokenProtocols(await daemonToken(home)));
  await once(ws, "open");
  let nextId = 0;
  const call = (method, params = {}) => new Promise((res, rej) => {
    const id = String(++nextId);
    const signal = AbortSignal.timeout(10_000);
    const onMessage = (event) => {
      const reply = JSON.parse(event.data);
      if (reply.id !== id) return;
      ws.removeEventListener("message", onMessage);
      if (reply.ok) res(reply.result); else rej(new Error(`${method}: ${reply.error.message}`));
    };
    ws.addEventListener("message", onMessage, { signal });
    signal.addEventListener("abort", () => rej(new Error(`${method} timed out`)), { once: true });
    ws.send(JSON.stringify({ id, method, params }));
  });

  /** The window as a person sees it: its page, flattened over `--page`, with every native view drawn
   *  at its bounds from its own capture. */
  async function shot(name) {
    const layers = await main.eval(`(async () => {
      const { BrowserWindow } = require("electron");
      const win = BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith("file:")).sort((a, b) => b.getContentBounds().width - a.getContentBounds().width)[0];
      const base = await win.webContents.capturePage();
      const views = [];
      for (const v of win.contentView.children) {
        if (!v.webContents || v.webContents === win.webContents || !v.getVisible()) continue;
        const img = await v.webContents.capturePage();
        if (!img.isEmpty()) views.push({ b: v.getBounds(), png: img.toPNG().toString("base64") });
      }
      return JSON.stringify({ base: base.toPNG().toString("base64"), width: win.getContentBounds().width, views });
    })()`);
    const png = await page.eval(`(async () => {
      const d = JSON.parse(${JSON.stringify(layers)});
      const bitmap = (b64) => createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
      const base = await bitmap(d.base);
      const s = base.width / d.width;
      const canvas = new OffscreenCanvas(base.width, base.height);
      const g = canvas.getContext("2d");
      g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--page").trim() || "#000";
      g.fillRect(0, 0, base.width, base.height);
      g.drawImage(base, 0, 0);
      for (const v of d.views) g.drawImage(await bitmap(v.png), v.b.x * s, v.b.y * s, v.b.width * s, v.b.height * s);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    })()`);
    writeFileSync(join(out, `${name}.png`), Buffer.from(png, "base64"));
    console.log(`  ${name}.png`);
  }
  const themed = async (name) => {
    for (const mode of ["light", "dark"]) {
      await call("settings.set", { key: "ui.theme", value: mode });
      await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
      await sleep(700);
      await shot(`${name}-${mode}`);
    }
  };
  const click = async (label) => {
    const button = `button[aria-label=${JSON.stringify(label)}]`;
    await until(() => page.eval(`document.querySelector(${JSON.stringify(button)})?.disabled === false`), 15_000, label);
    await page.eval(`document.querySelector(${JSON.stringify(button)}).click()`);
  };
  const views = () => main.eval(`(() => {
    const { BrowserWindow } = require("electron");
    const win = BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith("file:")).sort((a, b) => b.getContentBounds().width - a.getContentBounds().width)[0];
    return JSON.stringify(win.contentView.children.filter((v) => v.webContents && v.webContents !== win.webContents && v.getVisible())
      .map((v) => ({ url: v.webContents.getURL(), ...v.getBounds() })));
  })()`).then(JSON.parse);

  await openSideTool(page, null, "New tab");
  await until(() => page.eval("!!document.querySelector('.browser-pane .new-tab')"), 20_000, "new tab page");

  console.log("new tab");
  await themed("01-new-tab");
  await page.eval(`(() => {
    const field = document.querySelector(".browser-pane input[aria-label=Address]");
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "fieldnote docs");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await until(() => page.eval("!!document.querySelector('.browser-suggest')"), 5_000, "suggestions");
  await themed("02-new-tab-typing");
  await page.eval(`document.querySelector(".browser-pane input[aria-label=Address]").blur()`);

  console.log("loaded page");
  await page.eval(submit(".browser-pane input[aria-label=Address]", site));
  const target = await until(async () => (await app.targets()).find((t) => t.url === site), 20_000, "native browser");
  const browser = await cdp(target.webSocketDebuggerUrl);
  const overlay = overlayWorld(browser);
  await until(async () => (await views()).some((v) => v.url === site), 20_000, "page view on screen");
  await themed("03-page");

  console.log("DevTools at the foot");
  await click("DevTools");
  await until(async () => (await views()).some((v) => v.url.startsWith("devtools://")), 20_000, "DevTools view on screen");
  await sleep(2500); // the front end draws its panels after it loads
  const docked = await views();
  const pv = docked.find((v) => v.url === site), dv = docked.find((v) => v.url.startsWith("devtools://"));
  assert.ok(dv.y >= pv.y + pv.height, `DevTools sit under the page (page ${JSON.stringify(pv)}, DevTools ${JSON.stringify(dv)})`);
  assert.equal(dv.x, pv.x);
  await themed("04-devtools-bottom");

  console.log("Inspect Element");
  await main.eval(`(() => { const { Menu } = require("electron"); Menu.prototype.popup = function () { globalThis.__lastMenu = this; }; })()`);
  const at = await browser.eval(`(() => { const r = document.querySelector("#trial").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, ...at, button: "right", clickCount: 1 });
  const labels = await until(() => main.eval(`JSON.stringify(globalThis.__lastMenu?.items.map((i) => i.label || i.type) ?? null)`).then((v) => JSON.parse(v)), 5_000, "the page's menu");
  assert.equal(labels.at(-1), "Inspect Element", `the page's menu ends in Inspect Element: ${labels}`);
  await main.eval(`globalThis.__lastMenu.items.find((i) => i.label === "Inspect Element").click()`);
  await sleep(1500);
  await themed("06-inspect-element");

  console.log("the picker with DevTools open");
  await click("Pick an element");
  await until(() => overlay.eval("!!window.__realmPicker"), 10_000, "armed picker");
  await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
  const toast = await until(() => page.eval(`[...document.querySelectorAll(".toast-text")].map((t) => t.textContent).at(-1) ?? null`), 10_000, "the pick's receipt");
  assert.match(toast, /^Added /, `the pick lands with DevTools open: ${toast}`);
  console.log(`  ${toast}`);

  console.log("DevTools on the right");
  await click("Dock DevTools to the right");
  await until(async () => { const v = await views(); const p = v.find((x) => x.url === site), d = v.find((x) => x.url.startsWith("devtools://")); return p && d && d.x >= p.x + p.width; }, 10_000, "DevTools right of the page");
  await sleep(800);
  await themed("05-devtools-right");

  console.log("⌥⌘I in the page closes them; closing the tab takes them along");
  // Through main's input path, which is where `before-input-event` hears it; CDP's input skips it.
  await main.eval(`(() => { const { webContents } = require("electron");
    webContents.getAllWebContents().find((w) => w.getURL() === ${JSON.stringify(site)}).sendInputEvent({ type: "keyDown", keyCode: "I", modifiers: ["meta", "alt"] }); })()`);
  await until(async () => !(await views()).some((v) => v.url.startsWith("devtools://"))
    && await page.eval(`document.querySelector('button[aria-label="DevTools"]').getAttribute("aria-pressed") === "false"`), 10_000, "DevTools closed by the chord");
  await click("DevTools");
  await until(async () => (await views()).some((v) => v.url.startsWith("devtools://")), 20_000, "DevTools open again");
  const tab = `[...document.querySelectorAll(".pane-tab")].find((t) => t.textContent.includes("Fieldnote"))`;
  await page.eval(`${tab}.querySelector(".pane-tab-close").click()`);
  await sleep(200);
  await page.eval(`${tab}?.querySelector(".pane-tab-confirm")?.click()`);
  await until(() => main.eval(`(() => { const { webContents } = require("electron"); return !webContents.getAllWebContents().some((w) => w.getURL().startsWith("devtools://")); })()`), 10_000, "DevTools gone with the tab");
  console.log("ok");
} finally {
  ws?.close();
  await app?.stop();
  server.close();
}
