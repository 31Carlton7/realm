/**
 * Live check: a hidden browser pane is throttled once its grace is over, and one an agent keeps
 * driving is not (run with: pnpm build && node apps/desktop/scripts/pane-throttling-live.mjs).
 *
 * The BUILT app on a scratch home, with the throttle grace cut to `GRACE_MS`
 * (`REALM_LIVE_THROTTLE_AFTER_MS`, which shortens both the hidden grace and the agent's). The scripted
 * agent shows two pages, then the window leaves for another space, hiding both. The agent goes on
 * reading one of them every few seconds; the server's clock sweeps once a minute. Main's own
 * `webContents.getBackgroundThrottling()` is what says which is throttled.
 */
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const GRACE_MS = 15_000;
const js = (v) => JSON.stringify(v);
const results = [];
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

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
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const site = createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`<title>${req.url}</title><body>${req.url}</body>`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${site.address().port}`;

const scriptDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-pane-throttling-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "Show the pane", emit: [{ kind: "call", tool: "realm-workspace__pane_show", input: {}, argsFromMessage: true }, { kind: "text", text: "Shown." }] },
  { on: "Read the page", emit: [{ kind: "call", tool: "realm-browser__browser_snapshot", input: {}, argsFromMessage: true }, { kind: "text", text: "Read." }] },
]));
const app = await launchLiveApp({
  name: "pane-throttling", inspect: true,
  env: { REALM_LIVE_SCRATCH: "1", REALM_LIVE_THROTTLE_AFTER_MS: String(GRACE_MS), REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
let api = null;
let driving = null;
try {
  const ev = (expr) => app.page.eval(expr);
  /** Each browser page main has loaded, by path: whether Chromium throttles it in the background. */
  const throttling = () => app.main.eval(`Object.fromEntries(require("electron").webContents.getAllWebContents()
    .filter((w) => !w.isDestroyed() && w.getURL().startsWith(${js(base)}))
    .map((w) => [new URL(w.getURL()).pathname, w.getBackgroundThrottling()]))`);

  await setupLiveSpace(app.page, "Live");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [lead] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  const one = (await api.call("spaces.list", {})).find((s) => s.id === lead.spaceId);
  const send = (text) => api.call("sessions.send", { id: lead.id, text, attachments: [], mentions: [] });

  const browsers = {};
  for (const name of ["idle", "held"]) {
    browsers[name] = (await api.call("browsers.create", { spaceId: one.id, url: `${base}/${name}` })).browserId;
    await send(`Show the pane ${js({ browserId: browsers[name] })}`);
    await until(async () => (name in (await throttling())) || null, 30_000, `${name} loaded`);
    await sleep(1_000);
  }
  check("while shown, neither page is throttled", Object.values(await throttling()).every((t) => t === false), await throttling());

  // Leave for another space: both panes unmount and their views are hidden.
  const away = await api.call("spaces.create", { profileId: one.profileId, name: "Away", icon: "folder" });
  await api.call("sessions.create", { spaceId: away.id, agentKind: "claude", permissionMode: "default" });
  const left = await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.executeJavaScript(${js(`(async () => {
      const el = document.querySelector('.app') ?? document.querySelector('#root > *');
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      for (let f = el[key]; f; f = f.return) { const v = f.memoizedProps?.value;
        if (v && typeof v.getState === 'function' && 'selectSpace' in v.getState()) {
          await v.getState().refreshSpaces(); await v.getState().selectSpace(${js(away.id)}); return v.getState().activeSpaceId === ${js(away.id)}; } }
      return false; })()`)})`);
  check("the window leaves for another space", left === true);
  const hiddenAt = Date.now();
  driving = setInterval(() => { void send(`Read the page ${js({ browserId: browsers.held })}`).catch(() => {}); }, 4_000);
  check("just hidden, neither is throttled yet (grace)", Object.values(await throttling()).every((t) => t === false), await throttling());

  const after = await until(async () => { const t = await throttling(); return t["/idle"] === true ? t : null; }, GRACE_MS + 150_000, "the clock's sweep to throttle the idle page");
  check("past its grace, the hidden page nobody drives is throttled", after["/idle"] === true, { ...after, hiddenForMs: Date.now() - hiddenAt });
  check("the hidden page an agent is driving is not", after["/held"] === false, after);
  clearInterval(driving); driving = null;
} finally {
  if (driving) clearInterval(driving);
  api?.close();
  await app.stop();
  site.close();
  fs.rmSync(scriptDir, { recursive: true, force: true });
  const out = process.env.PANE_THROTTLING_OUT;
  if (out) fs.writeFileSync(out, js({ at: new Date().toISOString(), graceMs: GRACE_MS, results }, null, 2));
}
