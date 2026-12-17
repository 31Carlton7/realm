/**
 * Live check for #1131: the PDF bar's ‹ and › take a real mouse click over a text page.
 *
 *   pnpm build && node apps/desktop/scripts/pdf-bar-click-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, opens a 40-page text PDF
 * (pdf-fixtures.mjs) in the Documents pane, and with a page behind the bar:
 *
 *   1. reads what a pointer at the middle of each control in the bar lands on;
 *   2. presses › and then ‹ with Input events, through hit testing, as a person does;
 *   3. clicks the page field, types 12 and presses Return.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { textPdf } from "./pdf-fixtures.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-pdf-bar-click-live");
fs.mkdirSync(OUT, { recursive: true });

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

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "pdf-bar-click", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const field = () => ev(`document.querySelector('.pdf-page-field')?.value ?? null`);
const center = (sel) => ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
async function click(sel) {
  const at = await center(sel);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  }
}
const key = async (k, code, vk) => {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk, text: type === "keyDown" && k.length === 1 ? k : undefined });
};
const fieldBecomes = (v) => until(async () => (await field()) === v, 4_000, `page ${v}`).catch(() => null);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  // Never a billed turn: the session runs on the scripted agent, and nothing is sent to it.
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});
  fs.writeFileSync(path.join(space.folderPath, "lecture.pdf"), textPdf(40, 30));

  await openSideTool(page, null, "Documents");
  await until(() => ev(`!!document.querySelector('.documents-pane')`), 15_000, "the documents pane");
  await api.call("documents.openPath", { spaceId: space.id, path: "lecture.pdf" });
  await until(() => ev(`!!document.querySelector('.pdf-glassbar') && !!document.querySelector('.pdf-page[data-painted] .textLayer span')`), 30_000, "the PDF painted with its text");
  await sleep(500);

  const behind = await ev(`(() => { const b = document.querySelector('.pdf-glassbar').getBoundingClientRect();
    return [...document.querySelectorAll('.pdf-page')].some((p) => { const r = p.getBoundingClientRect(); return r.top < b.top && r.bottom > b.bottom && r.left < b.left && r.right > b.right; }); })()`);
  const covered = await ev(`[...document.querySelectorAll('.pdf-glassbar :is(button, input)')].map((b) => {
    const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return b.contains(hit) ? null : (b.getAttribute('aria-label') ?? b.className) + ' under ' + (hit?.className || hit?.tagName); }).filter(Boolean)`);
  row("a page sits behind the bar, and nothing on it covers a control in the bar", behind && covered.length === 0, { behind, covered });

  await click('[aria-label="Next page"]');
  await fieldBecomes("2");
  row("› pressed with the mouse goes to page 2", (await field()) === "2", { field: await field() });
  await sleep(700);
  await click('[aria-label="Previous page"]');
  await fieldBecomes("1");
  row("‹ pressed with the mouse comes back to page 1", (await field()) === "1", { field: await field() });
  await sleep(700);

  await click('.pdf-page-field');
  const focused = await ev(`document.activeElement === document.querySelector('.pdf-page-field')`);
  await key("1", "Digit1", 49); await key("2", "Digit2", 50); await key("Enter", "Enter", 13);
  await fieldBecomes("12");
  row("the page field takes a click, and 12 then Return goes to page 12", focused && (await field()) === "12", { focused, field: await field() });
  await sleep(700);

  const pane = await ev(`(() => { const r = document.querySelector('.documents-pane').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  await app.screenshot(path.join(OUT, "pdf-bar-page-12.png"), pane);
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
