/**
 * Live check and captures for the document bar's ground (3.0.3).
 *
 *   pnpm build && node apps/desktop/scripts/doc-readonly-strip-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, makes a page outside the
 * space this session's file, and opens it in the Documents pane: read-only, with its Preview and
 * Source toggle in the document's bar. Then, in light and dark, it reads the ground the bar computes
 * beside the ground of the row of open files above it, and captures the pane's top.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT. A run on a branch without the
 * fix is expected to fail the ground row.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-doc-readonly-strip-live");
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
  name: "doc-readonly-strip", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const PANE = VISIBLE(".documents-pane");
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const homeRow = (name) => `[...(${PANE})?.querySelectorAll('section[aria-label="This session"] [data-entry]') ?? []].find((r) => r.querySelector('.nm')?.textContent === ${JSON.stringify(name)})`;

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
  const session = (await api.call("sessions.listAllFull", {}))[0];
  // Never a billed turn: the session runs on the scripted agent, and nothing is sent to it.
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});

  const elsewhere = path.join(app.scratch, "elsewhere");
  fs.mkdirSync(elsewhere, { recursive: true });
  const file = path.join(elsewhere, "outside-page.html");
  fs.writeFileSync(file, "<!doctype html><title>Outside page</title><h1>Outside page</h1><p>Read from another folder.</p>\n");
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  execFileSync("sqlite3", [path.join(app.home, "realm.db")], { input:
    `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES (${q(`${session.id}:1`)}, ${q(session.id)}, 1, 'output', ${q(file)}, 'outside-page.html', 'html', ${Date.now()});` });

  await openSideTool(page, null, "Documents");
  await until(() => ev(`!!${homeRow("outside-page.html")}`), 20_000, "the session's row");

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await ev(`(() => { ${PANE}?.querySelector('.documents-home-tab .documents-tab-label')?.click(); return true; })()`);
    await until(() => ev(`!!${homeRow("outside-page.html")}`), 15_000, "the home's row");
    await ev(`(() => { ${homeRow("outside-page.html")}.querySelector('.library-open').click(); return true; })()`);
    await until(() => ev(`!!${PANE}?.querySelector('.documents-head [aria-label="Editor mode"]')`), 20_000, "the document's bar");
    await sleep(500);

    const seen = await ev(`(() => { const pane = ${PANE}; const head = pane.querySelector('.documents-head'); const tabs = pane.querySelector('.documents-tabs');
      const modes = [...head.querySelectorAll('[aria-label="Editor mode"] button')].map((b) => b.textContent.trim());
      return { head: getComputedStyle(head).backgroundColor, tabs: getComputedStyle(tabs).backgroundColor, state: head.querySelector('.documents-state')?.textContent.trim(), modes }; })()`);
    row(`${mode}: the read-only bar stands on the row of open files' ground`,
      seen.head === seen.tabs && seen.state === "Read-only" && seen.modes.join() === "Preview,Source", seen);
    const pane = await rectOf(PANE);
    await app.screenshot(path.join(OUT, `${mode}-doc-readonly-strip.png`), { x: pane.x, y: Math.max(0, pane.y - 50), width: pane.width, height: 220 });
    await app.screenshot(path.join(OUT, `${mode}-window.png`));
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
