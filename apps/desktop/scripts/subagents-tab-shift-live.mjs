/**
 * Live check that the session's prompter holds still while its side pane changes tab (run with:
 * node apps/desktop/scripts/subagents-tab-shift-live.mjs; `pnpm build` first). The BUILT app on a
 * scratch home, quiet, with the scripted agent standing in for a real engine.
 *
 * The session gets a side pane with Documents, Terminal, Sub-agents and a web page's tabs. Each tab is
 * clicked in turn, and the prompter's box is read every frame for the next 800 ms: its left edge and
 * width must never move. Dark, then light; a capture of each mode on Documents and on Sub-agents goes to
 * LIVE_OUT_DIR (default: a new folder in the system temp directory), named with LIVE_TAG.
 */
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const js = (v) => JSON.stringify(v);
const TURNS = 12;
let api = null;

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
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
const OUT_DIR = process.env.LIVE_OUT_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-subagents-tab-shift-"));
const TAG = process.env.LIVE_TAG ?? "run";
const MODES = (process.env.LIVE_MODES ?? "dark,light").split(",");

const WEB_TITLE = "Web fixture";
const site = createServer((_req, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(`<title>${WEB_TITLE}</title><h1>${WEB_TITLE}</h1>`));
await new Promise((res) => site.listen(0, "127.0.0.1", res));
const siteUrl = `http://127.0.0.1:${site.address().port}/`;

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const app = await launchLiveApp({ name: "subagents-tab-shift", env: { REALM_HTML_MENUS: "1" },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const ev = (expr) => app.page.eval(expr);
const c = { send: (m, p) => app.page.send(m, p) };

/** Every frame for `ms` after clicking the side pane's tab named `title`: the prompter's left and width. */
const switchTo = (title) => ev(`new Promise((resolve) => {
  const tab = [...document.querySelectorAll('.pane-tab')].find((t) => t.querySelector('.pane-tab-title')?.textContent === ${js(title)});
  if (!tab) return resolve(null);
  const round = (n) => Math.round(n * 10) / 10;
  const read = () => { const r = document.querySelector('.session-pane .composer').getBoundingClientRect(); const p = document.querySelector('.session-pane').getBoundingClientRect();
    return { x: round(r.x), w: round(r.width), paneX: round(p.x), paneW: round(p.width) }; };
  const frames = [read()];
  tab.querySelector('.pane-tab-label').click();
  const t0 = performance.now();
  const tick = () => { frames.push(read()); if (performance.now() - t0 < 800) requestAnimationFrame(tick); else resolve(frames); };
  requestAnimationFrame(tick);
})`);

/** Whether the prompter's left edge and width stayed within half a pixel across `frames`, and how far they ranged. */
function still(frames) {
  const range = (key) => { const v = frames.map((f) => f[key]); return [Math.min(...v), Math.max(...v)]; };
  const [x, w] = [range("x"), range("w")];
  return [x[1] - x[0] < 0.5 && w[1] - w[0] < 0.5, { before: frames[0], after: frames.at(-1), xRange: x, wRange: w }];
}

/** The theme, chosen the way a person does: from the command palette. */
async function theme(name) {
  for (const type of ["rawKeyDown", "keyUp"]) await c.send("Input.dispatchKeyEvent", { type, key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 4 });
  await until(() => ev(`!!document.querySelector('.palette input')`), 5000, "palette");
  await ev(`(() => { const input = document.querySelector('.palette input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${js(`Theme: ${name}`)});
    input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(300);
  await ev(`[...document.querySelectorAll('.palette-list [role=option]')].find((o) => o.textContent.includes(${js(`Theme: ${name}`)}))?.click(); true`);
  await until(() => ev(`!document.querySelector('.palette input')`), 5000, "palette closed");
  await sleep(400);
}

async function shot(name) {
  await sleep(400);
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await app.screenshot(path.join(OUT_DIR, `${TAG}-${name}.png`));
}

try {
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1560, height: 940, deviceScaleFactor: 2, mobile: false });
  await setupLiveSpace(app.page, "Realm");
  // A session with a transcript taller than its pane, so the prompter sits docked at the foot.
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [lead] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "the setup session");
  await api.call("sessions.setAgent", { id: lead.id, agentKind: "fake" });
  for (let i = 1; i <= TURNS; i++) {
    await api.call("sessions.send", { id: lead.id, text: `Turn ${i}: ${"walk through the plan for the next step and say what changes. ".repeat(4)}` });
    await until(async () => (await api.call("sessions.events", { id: lead.id, afterSeq: 0, limit: 5000 })).filter((e) => e.event.type === "assistant_text").length >= i, 20_000, `turn ${i}`);
  }
  await until(() => ev(`!!document.querySelector('.session-pane .composer') && !document.querySelector('[data-onboarding-ready]')`), 15_000, "the docked prompter");
  await openSideTool(c, null, "Documents");
  await openSideTool(c, null, "Terminal");
  await openSideTool(c, null, "New tab");
  await until(() => ev("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  await ev(`(() => { const field = document.querySelector(".browser-pane input[aria-label=Address]"); field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${js(siteUrl)});
    field.dispatchEvent(new Event("input", { bubbles: true })); field.closest("form").requestSubmit(); })()`);
  await until(() => ev(`[...document.querySelectorAll('.pane-tab .pane-tab-title')].some((e) => e.textContent === ${js(WEB_TITLE)})`), 20_000, "the web page's tab");
  await openSideTool(c, null, "Agents");
  const titles = await until(async () => { const t = await ev(`[...document.querySelectorAll('.pane-tab .pane-tab-title')].map((e) => e.textContent)`); return t.length >= 4 ? t : null; }, 15_000, "four side tabs");
  console.log(`     side tabs: ${js(titles)}`);
  const agentsTitle = titles.find((t) => /agent/i.test(t));
  const others = titles.filter((t) => t !== agentsTitle && t !== WEB_TITLE);

  for (const mode of MODES) {
    await theme(mode === "light" ? "Light" : "Dark");
    for (const from of others) {
      await switchTo(from);
      await sleep(300);
      if (from === others[0]) await shot(`${mode}-${from.toLowerCase().replace(/\W+/g, "-")}`);
      const into = await switchTo(agentsTitle);
      await sleep(300);
      if (from === others[0]) await shot(`${mode}-subagents`);
      const back = await switchTo(from);
      for (const [dir, frames] of [[`${from} → Sub-agents`, into], [`Sub-agents → ${from}`, back]]) {
        check(`${mode}: the prompter holds still, ${dir}`, ...still(frames));
      }
    }
    // The web page's tab, to and from each of the others.
    for (const from of [...others, agentsTitle]) {
      await switchTo(from);
      await sleep(300);
      const into = await switchTo(WEB_TITLE);
      await sleep(300);
      if (from === others[0]) await shot(`${mode}-web`);
      const back = await switchTo(from);
      for (const [dir, frames] of [[`${from} → web page`, into], [`web page → ${from}`, back]]) {
        check(`${mode}: the prompter holds still, ${dir}`, ...still(frames));
      }
    }
    // Control: two tabs that are not Sub-agents.
    if (others.length >= 2) {
      await switchTo(others[0]);
      check(`${mode}: the prompter holds still, ${others[0]} → ${others[1]} (control)`, ...still(await switchTo(others[1])));
    }
  }
  console.log(`     captures: ${OUT_DIR}`);
} finally {
  api?.close();
  site.close();
  await app.stop();
}
