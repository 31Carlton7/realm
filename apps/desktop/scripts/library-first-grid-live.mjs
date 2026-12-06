/**
 * Live check and captures for the 3.0.2 report: the Library's grid first drew as something closer to a
 * list, and only came right after flipping to rows and back.
 *
 *   pnpm build && node apps/desktop/scripts/library-first-grid-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent (nothing is billed), puts eight
 * small files in the Library, then opens the Library for the first time, with no view ever chosen. A
 * sampler running inside the page records, on every frame from the click, how many columns the tiles
 * stand in and how wide the first tile is. In light and dark it checks that the very first frame with
 * tiles already has the settled layout, and shoots that frame ({mode}-first-open.png) and the settled
 * page ({mode}-settled.png) in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-library-first-grid-live");
fs.mkdirSync(OUT, { recursive: true });
const W = 1440, H = 900;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
  });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-library-files-"));
const NAMES = ["brief", "notes", "plan", "report", "ideas", "draft", "outline", "summary"];
const files = NAMES.map((name) => {
  const p = path.join(scratch, `${name}.md`);
  fs.writeFileSync(p, `# ${name}\n\nA short note.\n`);
  return { path: p, mime: "text/markdown", name: `${name}.md`, size: fs.statSync(p).size };
});

const app = await launchLiveApp({
  name: "library-first-grid", inspect: true, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const emulate = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
};
const theme = async (api, mode) => {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
  await sleep(600);
};
const shot = async (name) => {
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(data, "base64"));
  console.log(`SHOT ${name}`);
};
const press = async (sel) => {
  const b = await ev(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!b) throw new Error(`nothing to press: ${sel}`);
  const at = { ...b, button: "left", clickCount: 1 };
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
};

/** Runs in the page from the moment it is injected: each frame, the Library's tiles as laid out. */
const SAMPLER = `(() => {
  window.__frames = [];
  const tick = () => {
    const grid = document.querySelector(".libpage .lib-grid");
    const tile = grid?.querySelector(".gi");
    const list = document.querySelector(".libpage .lib-rows");
    window.__frames.push({
      t: Math.round(performance.now()),
      grid: !!grid, rows: !!list, tiles: grid ? grid.querySelectorAll(".gi").length : 0,
      columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
      tileWidth: tile ? Math.round(tile.getBoundingClientRect().width) : 0,
      gridWidth: grid ? Math.round(grid.getBoundingClientRect().width) : 0,
    });
    window.__raf = requestAnimationFrame(tick);
  };
  window.__raf = requestAnimationFrame(tick);
  return true;
})()`;

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await emulate();
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  await advanceSetup(page, "welcome");
  await waitForSetup(page, "agent");
  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  await ev(`(() => { const input = document.querySelector('.onboarding #onboarding-space-name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Sandbox");
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  for (const step of ["space", "appearance", "extras"]) await advanceSetup(page, step);
  await until(() => ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");

  // The first-run sidebar stays until the window is drawn again, and it has no Library button.
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();
  await until(() => ev(`!!document.querySelector('.app-rail .rail-btn[aria-label^="Library"]')`), 15_000, "the rail's Library button");

  // Eight files in, through the Library's own Add (the picker's answer is the one stand-in).
  await press(`.app-rail .rail-btn[aria-label^="Library"]`);
  await until(() => ev(`!!document.querySelector('.library-add')`), 10_000, "the Library's Add");
  await ev(`(() => { window.__liveStore.setState({ pickFiles: async () => ${JSON.stringify(files)} }); return true; })()`);
  await press(`.library-add`);
  await until(() => ev(`document.querySelectorAll('.libpage .gi, .libpage .li').length >= ${files.length}`), 15_000, "the added files");
  const stored = await api.call("settings.get", { key: "ui.libraryView" }).catch(() => null);
  row("no view was ever chosen", stored === null || stored === undefined || stored === "", { stored });
  await press(`.app-rail .rail-btn[aria-label^="Library"]`);
  await until(() => ev(`!document.querySelector('.page-overlay')`), 5_000, "the Library put away");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();

  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    await ev(SAMPLER);
    await press(`.app-rail .rail-btn[aria-label^="Library"]`);
    await until(() => ev(`document.querySelectorAll('.libpage .gi').length > 0 || document.querySelectorAll('.libpage .li').length > 0`), 15_000, "the first tiles");
    await shot(`${mode}-first-open.png`);
    await sleep(1500);
    await shot(`${mode}-settled.png`);
    const frames = await ev(`(cancelAnimationFrame(window.__raf), window.__frames)`);
    const withFiles = frames.filter((f) => f.tiles > 0 || f.rows);
    const first = withFiles[0], last = frames.at(-1);
    row(`${mode}: the first frame with files is the grid, not rows`, !!first?.grid && !first.rows, first);
    row(`${mode}: that frame already has the settled columns and tile width`, !!first && first.columns === last.columns && Math.abs(first.tileWidth - last.tileWidth) <= 1 && last.columns >= 4,
      { first, settled: last, distinct: [...new Set(withFiles.map((f) => `${f.columns}x${f.tileWidth}`))] });
    await press(`.app-rail .rail-btn[aria-label^="Library"]`);
    await until(() => ev(`!document.querySelector('.page-overlay')`), 5_000, "the Library put away");
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
