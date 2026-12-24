// A page in the browser pane while its tab is dragged along the right pane's strip, in the built app:
// the drag hides the native view, and the pane should still show the page, mid-drag and just after the
// drop. Also times main's capture of the page. Light and dark.
//
//   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/tab-drag-still-live.mjs
//
// The captures are composites: the window's page, with each native view still showing drawn at its own
// bounds from its own capture, since a window's capture has none of them. A view the drag hid is not
// drawn, so what the pane shows in its place is the window's own.
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the captures.");
mkdirSync(out, { recursive: true });
const html = `<!doctype html>
<title>Fieldnote</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui; color: #1d2433; background: #fff; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 20px 40px; border-bottom: 1px solid #eef0f4; }
  .logo { font-weight: 700; }
  nav a { margin-left: 24px; color: #4a5468; text-decoration: none; }
  main { max-width: 720px; margin: 64px auto; padding: 0 40px; }
  h1 { font-size: 44px; line-height: 1.1; margin: 0 0 16px; }
  p { color: #4a5468; margin: 0 0 28px; }
  button { background: #2f6bdf; color: #fff; border: 0; border-radius: 8px; padding: 12px 24px; font: 600 16px system-ui; }
</style>
<header><span class="logo">Fieldnote</span><nav><a href="#">Product</a><a href="#">Pricing</a><a href="#">Docs</a></nav></header>
<main><h1>Notes that keep up with the field.</h1><p>Capture observations offline, sync them when you are back in range, and share a clean report the same day.</p><button>Start trial</button></main>`;
const server = createServer((request, response) => {
  response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(html);
});

const WIN = `require("electron").BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith("file:")).sort((a, b) => b.getContentBounds().width - a.getContentBounds().width)[0]`;
const rows = [];
const row = (name, value) => { rows.push({ name, ...value }); console.log(`  ${name} ${JSON.stringify(value)}`); };

let app, ws;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}/`;
  app = await launchLiveApp({
    name: "tab-drag-still", timeoutMs: 60_000, inspect: true,
    env: { REALM_HTML_MENUS: "1" },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main, home, ports } = app;
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Fieldnote");
  await main.eval(`(() => { ${WIN}.setContentSize(1600, 960); })()`);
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

  async function shot(name) {
    const layers = await main.eval(`(async () => {
      const win = ${WIN};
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
  /** Is the page's view on screen, and is a still of it in the pane? Read in one go, fast. */
  const state = async () => {
    const shown = await main.eval(`${WIN}.contentView.children.some((v) => v.webContents?.getURL() === ${JSON.stringify(site)} && v.getVisible())`);
    const still = await page.eval(`(() => { const i = document.querySelector(".browser-pane .browser-still"); return i ? { w: i.naturalWidth, h: i.naturalHeight } : null; })()`);
    return { viewShown: shown, still };
  };
  const mouse = (type, p, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...extra });
  /** The page's tab, or with `other` the first other tab in the same strip, wherever the drags left them. */
  const tabAt = (other = false) => page.eval(`(() => {
    const page = [...document.querySelectorAll(".pane-tab")].find((t) => t.textContent.includes("Fieldnote"));
    const t = ${other} ? [...(page?.parentElement?.querySelectorAll(":scope > .pane-tab") ?? [])].find((x) => x !== page) : page;
    const r = t?.querySelector(".pane-tab-label").getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);

  // A page, and a second tab beside it so there is a strip to drag along.
  await openSideTool(page, null, "New tab");
  await until(() => page.eval("!!document.querySelector('.browser-pane .new-tab')"), 20_000, "new tab page");
  await page.eval(`(() => {
    const field = document.querySelector(".browser-pane input[aria-label=Address]");
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(site)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`);
  await until(async () => (await state()).viewShown, 20_000, "page view on screen");
  await openSideTool(page, null, "New tab");
  await until(async () => !(await state()).viewShown, 10_000, "second tab chosen");
  const fieldnote = await until(() => tabAt(), 10_000, "the page's tab");
  await mouse("mousePressed", fieldnote, { button: "left", buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", fieldnote, { button: "left", buttons: 0, clickCount: 1 });
  await until(async () => (await state()).viewShown, 10_000, "page shown again");
  await sleep(600);

  // How long main's capture of the page takes, the picture and the JPEG the pane is handed.
  const times = JSON.parse(await main.eval(`(async () => {
    const wc = require("electron").webContents.getAllWebContents().find((w) => w.getURL() === ${JSON.stringify(site)});
    const runs = [];
    for (let i = 0; i < 8; i++) {
      const t0 = performance.now();
      const img = await wc.capturePage();
      const t1 = performance.now();
      const jpeg = img.toJPEG(90);
      runs.push({ capture: Math.round(t1 - t0), jpeg: Math.round(performance.now() - t1), kb: Math.round(jpeg.length / 1024), size: img.getSize() });
    }
    return JSON.stringify(runs);
  })()`));
  row("capturePage", { runs: times });

  await page.send("Input.setInterceptDrags", { enabled: true });
  try {
    for (const mode of ["light", "dark"]) {
      await call("settings.set", { key: "ui.theme", value: mode });
      await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
      await sleep(800);
      await shot(`${mode}-1-before-drag`);
      const from = await tabAt();
      const to = await until(() => tabAt(true), 5_000, "the tab beside it");
      const intercepted = new Promise((res) => page.on("Input.dragIntercepted", res));
      await mouse("mouseMoved", from);
      await mouse("mousePressed", from, { button: "left", buttons: 1, clickCount: 1 });
      await sleep(150);
      for (let s = 1; s <= 10; s++) { await mouse("mouseMoved", { x: from.x + s * 6, y: from.y }, { button: "left", buttons: 1 }); await sleep(30); }
      const drag = await Promise.race([intercepted, sleep(2500).then(() => null)]);
      if (!drag) throw new Error("the tab drag did not start");
      await page.send("Input.dispatchDragEvent", { type: "dragEnter", x: to.x, y: to.y, data: drag.data });
      await page.send("Input.dispatchDragEvent", { type: "dragOver", x: to.x, y: to.y, data: drag.data });
      await sleep(400);
      row(`${mode} mid-drag`, await state());
      await shot(`${mode}-2-mid-drag`);
      await page.send("Input.dispatchDragEvent", { type: "drop", x: to.x, y: to.y, data: drag.data });
      await mouse("mouseReleased", to, { button: "left", buttons: 0, clickCount: 1 });
      await sleep(50);
      row(`${mode} 50 ms after release`, await state());
      await shot(`${mode}-3-after-release`);
      await sleep(800);
      row(`${mode} settled`, await state());
      await shot(`${mode}-4-settled`);
    }
  } finally { await page.send("Input.setInterceptDrags", { enabled: false }); }
  writeFileSync(join(out, "rows.json"), JSON.stringify(rows, null, 2));
  console.log("ok");
} finally {
  ws?.close();
  await app?.stop();
  server.close();
}
