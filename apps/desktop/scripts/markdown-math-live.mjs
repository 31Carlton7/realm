/**
 * Live check: TeX in a Markdown document's rich view is drawn as math, not left as `$` source
 * (run with: node apps/desktop/scripts/markdown-math-live.mjs, after `pnpm build`)
 *
 * Writes one sample document — inline formulas in prose, a one-line and a multi-line display
 * formula, a table with a formula in its cells, and prices that must stay text — into the space's
 * folder, makes it this session's file, opens it from the side Documents pane, focuses the pane so it
 * fills the window, and counts and shoots the formulas in the dark face and the light one. A build
 * without the math rules still runs, so the same script takes the before shots (LIVE_TAG=before).
 *
 * Ports: LIVE_SERVER_PORT (8853), LIVE_CDP_PORT (9295); refuses to run on a port somebody holds. HOME
 * and REALM_HOME are both scratch. Shots go to LIVE_SHOTS, else LIVE_OUT (the CI artifact).
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9295), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8853);
const SHOTS = process.env.LIVE_SHOTS ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-markdown-math-shots");
const TAG = process.env.LIVE_TAG ?? "after";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-markdown-math-"));
const home = path.join(scratch, "home");
const user = path.join(scratch, "user");
let electron = null;
let ownsPorts = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const portFree = (port) => new Promise((resolve) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(false); });
  s.once("error", () => resolve(true));
});

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(150);
  }
}

function socket(url, protocols) {
  const ws = new WebSocket(url, protocols);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return { ws, ready, pending, next: () => ++id };
}

function cdp(wsUrl) {
  const s = socket(wsUrl);
  return {
    ready: s.ready,
    send: (method, params) => new Promise((res, rej) => {
      const i = s.next();
      s.pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      s.ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

function rpc(port, token) {
  const s = socket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  return {
    ready: s.ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(s.next());
      s.pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      s.ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

const SAMPLE = String.raw`# Secant method

The secant method finds a root of $f$ from two starting guesses $x_0$ and $x_1$, replacing the derivative in Newton's method with the slope of the line through the last two points, \(x_{n-1}\) and \(x_n\).

$$x_{n+1} = x_n - f(x_n)\,\frac{x_n - x_{n-1}}{f(x_n) - f(x_{n-1})}$$

Near a simple root the error shrinks superlinearly:

$$
|e_{n+1}| \approx C\,|e_n|^{\varphi}, \qquad \varphi = \frac{1 + \sqrt{5}}{2} \approx 1.618
$$

## Iterations for $f(x) = x^2 - 2$

| $n$ | $x_n$ | $f(x_n)$ |
| --- | --- | --- |
| 0 | $1$ | $-1$ |
| 1 | $2$ | $2$ |
| 2 | $1.3333$ | $-0.2222$ |
| 3 | $1.4$ | $-0.04$ |

Written as \$x$ it stays a dollar sign, and a calculator costs $5 and a textbook $10.
`;

const READ = `(() => {
  const pane = [...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0);
  const surface = pane?.querySelector('.documents-rich-surface');
  if (!surface) return null;
  const last = [...surface.querySelectorAll(':scope > p')].pop();
  return {
    katex: surface.querySelectorAll('.katex').length,
    display: surface.querySelectorAll('.math-display .katex-display').length,
    inTable: surface.querySelectorAll('table .katex').length,
    raw: surface.querySelectorAll('.math-raw').length,
    pending: surface.querySelectorAll('.math-pending').length,
    prices: last?.textContent ?? null,
  };
})()`;

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  ownsPorts = true;
  fs.mkdirSync(user, { recursive: true });
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);',
    "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, ...UNTHROTTLED], {
    env: { ...process.env, HOME: user, REALM_HOME: home, REALM_ENABLE_FAKE_AGENT: "1", REALM_HTML_MENUS: "1", REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"), LIVE_USER_DATA: path.join(scratch, "userData"),
      LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace({ eval: (expr) => evalIn(c, expr) }, "realm");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await evalIn(c, `(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);

  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  // Never a billed turn: the onboarding session is moved to the fake agent, and nothing is sent to it.
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});

  const file = path.join(space.folderPath, "secant-method.md");
  fs.writeFileSync(file, SAMPLE);
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  execFileSync("sqlite3", [path.join(home, "realm.db")], { input:
    `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES (${q(`${session.id}:1`)}, ${q(session.id)}, 1, 'output', ${q(file)}, 'secant-method.md', 'md', ${Date.now()});` });

  await openSideTool(c, null, "Documents");
  await until(() => evalIn(c, `!!document.querySelector('section[aria-label="This session"] [data-entry]')`), 20000, "the session's row");
  await evalIn(c, `(() => { document.querySelector('section[aria-label="This session"] [data-entry] > .library-open').click(); return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector('.documents-editor .ProseMirror h1')`), 10000, "the document drawn");

  // ⌘⇧F from inside the pane: the side panel's focus is the full view, taking the main panes' place.
  await evalIn(c, `(() => { const pane = [...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0);
    pane?.querySelector('.documents-rich-scroll')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return true; })()`);
  for (const type of ["keyDown", "keyUp"]) {
    await c.send("Input.dispatchKeyEvent", { type, modifiers: 4 | 8, key: "F", code: "KeyF", windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70 });
  }

  const setFace = async (face) => {
    await evalIn(c, `(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
    await until(() => evalIn(c, `!!document.querySelector(".palette input")`), 5000, "the palette");
    const label = `Theme: ${face[0].toUpperCase()}${face.slice(1)}`;
    await evalIn(c, `(() => { const input = document.querySelector(".palette input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(label)});
      input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await until(() => evalIn(c, `(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${JSON.stringify(label)});
      if (!hit) return null; hit.click(); return true; })()`), 3000, `palette row ${label}`);
    await sleep(800);
  };

  for (const face of ["dark", "light"]) {
    await setFace(face);
    if (TAG !== "before") await until(() => evalIn(c, `${READ}?.pending === 0`), 8000, "KaTeX loaded").catch(() => false);
    const m = await evalIn(c, READ);
    console.log(`INFO ${face} ${JSON.stringify(m)}`);
    const shot = await c.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(SHOTS, `${TAG}-${face}.png`), Buffer.from(shot.data, "base64"));
    if (TAG === "before" || !m) continue;
    // Five in the first paragraph, one in the heading, two displays, and the table's 3 + 4 × 2 cells.
    check(`${face}: every formula is drawn by KaTeX`, m.katex === 19 && m.raw === 0 && m.pending === 0, m);
    check(`${face}: both display formulas are set as display math`, m.display === 2, m.display);
    check(`${face}: the table's cells hold drawn formulas`, m.inTable === 11, m.inTable);
    check(`${face}: prices and an escaped dollar stay text`, m.prices === "Written as $x$ it stays a dollar sign, and a calculator costs $5 and a textbook $10.", m.prices);
  }
}

main()
  .catch((e) => { console.error("FAIL", e.message); process.exitCode = 1; })
  .finally(async () => {
    await stopDaemons(home).catch(() => {});
    if (electron && electron.exitCode === null) { electron.kill("SIGTERM"); await sleep(1500); if (electron.exitCode === null) electron.kill("SIGKILL"); }
    if (ownsPorts) for (const port of [SERVER_PORT, CDP_PORT]) reapPort(port);
    fs.rmSync(scratch, { recursive: true, force: true });
    process.exit();
  });
