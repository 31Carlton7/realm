/**
 * Live check and captures for the wallpaper on a computer that has no WebGL (no GPU, or a virtual
 * machine): an empty session, a chat and a page stand on the theme's canvas, never on the bare window.
 *
 *   pnpm build && node apps/desktop/scripts/wallpaper-without-webgl-live.mjs
 *
 * Boots the built app hidden, with WebGL switched off, on a scratch home with the scripted agent, the
 * panes at their see-through default and a two-tone wallpaper on, in One light and Realm dark. Each
 * surface's commonest colour must be `--canvas`. Captures and results.json go to LIVE_OUT_DIR.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openFakeSession, setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-wallpaper-without-webgl-live");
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-no-webgl-home-"));
const scriptFile = path.join(fakeHome, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([{ on: "Plan the", emit: [{ kind: "text", text: "Here is the plan for the billing tests.\n\n1. **Fixtures.** One customer on each plan.\n2. **Failures.** A declined card retries twice, a day apart." }] }]));

const app = await launchLiveApp({
  name: "wallpaper-without-webgl", inspect: true, timeoutMs: 60_000,
  args: ["--disable-3d-apis", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
const { page } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const visible = (sel) => `[...document.querySelectorAll(${js(sel)})].find((p) => p.checkVisibility() && p.getBoundingClientRect().width > 0)`;

/** The colour a surface holds most of, as it is on screen, with the canvas colour it should be. */
async function ground(sel, file) {
  const box = await ev(`(() => { const b = ${visible(sel)}.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, scale: 1 }; })()`);
  const { data: png } = await page.send("Page.captureScreenshot", { format: "png", clip: box });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png, "base64"));
  return ev(`(async () => {
    const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d");
    c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, img.width, img.height).data, seen = new Map();
    for (let i = 0; i < d.length; i += 4) { const k = d[i] + "," + d[i + 1] + "," + d[i + 2]; seen.set(k, (seen.get(k) ?? 0) + 1); }
    const p = document.createElement("i"); p.style.background = "var(--canvas)"; document.body.append(p);
    c.fillStyle = getComputedStyle(p).backgroundColor; p.remove(); c.fillRect(0, 0, 1, 1);
    return { shown: [...seen].sort((a, b) => b[1] - a[1])[0][0], canvas: [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)].join() };
  })()`);
}

let api;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  row("the window has no WebGL", await ev(`!document.createElement("canvas").getContext("webgl2")`), null);

  const open = async (id) => until(() => ev(`(async () => { const s = ${STORE}.getState(), i = s.items.find((x) => x.refId === ${js(id)}); if (!i) return false; await s.openItem(i.id); return true; })()`), 20_000, "the session");
  // Setup's own session goes first: while it is open the window keeps first-run's look, in Realm's colours.
  const chat = await openFakeSession(page, api.call, "Billing tests");
  const { session: empty } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "default", title: "New" });
  await api.call("sessions.send", { id: chat.id, text: "Plan the billing tests", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: chat.id })).status === "idle", 45_000, "the reply");

  for (const [mode, theme] of [["light", "one"], ["dark", "realm"]]) {
    await ev(`(async () => { const s = ${STORE}.getState(); await s.setThemeName(${js(mode)}, ${js(theme)}); await s.setThemePref(${js(mode)}); await s.setBackground("haze"); await s.setPaneAlpha(0); return true; })()`);
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    const surfaces = [
      ["an empty session", '.session-pane[data-composer="hero"]', () => open(empty.id)],
      ["a chat", '.session-pane:not([data-composer="hero"])', () => open(chat.id)],
      ["a page", ".page-wall-host", () => ev(`(() => { ${STORE}.getState().openSettingsPage("appearance"); return true; })()`)],
    ];
    for (const [name, sel, show] of surfaces) {
      await show();
      await until(() => ev(`!!${visible(sel)}?.querySelector("canvas.hero-backdrop")`), 20_000, name);
      await sleep(1500);
      const seen = await ground(sel, `${name.replace(/^an? /, "").replace(" ", "-")}-${mode}.png`);
      row(`${name} stands on the canvas in ${mode}`, seen.shown === seen.canvas, seen);
    }
  }
} catch (e) {
  row("the run finished", false, String(e?.stack ?? e));
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
