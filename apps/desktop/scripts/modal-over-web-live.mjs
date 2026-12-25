/**
 * Live check: a modal opened over a web page centres in the whole window and dims the page with
 * everything else.
 *
 *   pnpm build && node apps/desktop/scripts/modal-over-web-live.mjs
 *
 * Boots the built app quietly on a scratch home, opens a local page in the session's side pane, then
 * opens What's new from the palette in light and in dark. Each face passes when main reports the page's view hidden
 * while the sheet is up and shown again once it closes, the pane draws the page's still in its place,
 * and the sheet's centre is the window's. With the view hidden the page's DOM capture is the whole
 * picture, so light.png and dark.png show what is on screen. Rows go to results.json in LIVE_OUT_DIR
 * and LIVE_OUT.
 */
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
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-modal-over-web-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });

const rows = [];
const writeRows = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  writeRows();
};

const PAGE = `<!doctype html><title>Fieldnote</title>
<style>body{margin:0;min-height:100vh;font:16px system-ui;color:#fff;background:linear-gradient(135deg,#2f6bdf,#e0457b 60%,#f6a623)}
main{padding:48px}h1{font-size:44px;margin:0 0 12px}p{max-width:30em;line-height:1.5}</style>
<main><h1>Fieldnote</h1><p>A bright page, so a dim over it shows.</p></main>`;
const server = createServer((_req, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(PAGE));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const site = `http://127.0.0.1:${server.address().port}/`;

const app = await launchLiveApp({
  name: "modal-over-web", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const sheetUp = () => page.eval(`!!document.querySelector('[role=dialog][aria-label="What\\'s new"]')`);
/** Whether main is showing each of the window's views of the page. */
const viewShown = () => main.eval(`require("electron").BrowserWindow.getAllWindows()
  .flatMap((w) => w.contentView.children)
  .filter((v) => v.webContents && !v.webContents.isDestroyed() && v.webContents.getURL() === ${JSON.stringify(site)})
  .map((v) => v.getVisible())`);
const placed = () => page.eval(`(() => {
  const d = document.querySelector('[role=dialog][aria-label="What\\'s new"]')?.getBoundingClientRect();
  const still = document.querySelector('.browser-still');
  return { centre: d ? Math.round(d.left + d.width / 2) : null, window: Math.round(innerWidth / 2), still: still?.naturalWidth ?? 0 };
})()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(1440, 900)`);
  await setupLiveSpace(page, "Realm");
  // CI's macOS runners have Reduce Transparency on; the captures are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await openSideTool(page, null, "New tab");
  await until(() => page.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  await page.eval(`(() => {
    const field = document.querySelector('.browser-pane input[aria-label=Address]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(site)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`);
  await until(async () => (await viewShown()).includes(true), 20_000, "the page's view on screen");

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

  for (const face of ["light", "dark"]) {
    await setTheme(face);
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(face)}`), 5_000, `${face} mode`);
    await sleep(400);
    const before = await viewShown();
    // From the palette: a new session's ready space has no rail, and so no What's new button.
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, modifiers: process.platform === "darwin" ? 4 : 2, key: "k", code: "KeyK", windowsVirtualKeyCode: 75 });
    await until(() => page.eval(`!!document.querySelector('.palette input')`), 5_000, "the palette");
    await page.eval(`(() => { const input = document.querySelector('.palette input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "What's new");
      input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await until(() => page.eval(`(() => { const o = [...document.querySelectorAll('.palette [role=option]')].find((e) => e.textContent.includes("What's new"));
      o?.click(); return !!o; })()`), 5_000, "What's new in the palette");
    await until(sheetUp, 5_000, "the sheet");
    await sleep(800);
    const over = { view: await viewShown(), ...(await placed()) };
    await app.screenshot(path.join(outs[0], `${face}.png`));
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await until(async () => !(await sheetUp()), 5_000, "the sheet closed");
    await sleep(400);
    const after = { view: await viewShown(), still: await page.eval(`!!document.querySelector('.browser-still')`) };
    row(`${face}: the page's view hides for What's new and a still of it stands in`,
      before.includes(true) && over.view.length > 0 && over.view.every((v) => v === false) && over.still > 0, { before, over });
    row(`${face}: the sheet centres in the whole window`, over.centre !== null && Math.abs(over.centre - over.window) <= 2, over);
    row(`${face}: the view comes back when the sheet closes`, after.view.includes(true) && !after.still, after);
  }
  for (const dir of outs.slice(1)) for (const f of ["light.png", "dark.png"]) fs.copyFileSync(path.join(outs[0], f), path.join(dir, f));
  ws.close();
} finally {
  writeRows();
  await app.stop();
  server.close();
}
