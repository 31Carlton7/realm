/**
 * Captures for the default background and the solid panes with the background Off.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/wave-background-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and runs setup as a new person
 * would, then reports which background setup left and captures the first session. Then, for the
 * default look and for Off, in light and dark: an empty new session, a running chat, the Library and
 * Settings, each a whole-window shot named <tag>-<look>-<mode>-<surface>.png in LIVE_OUT_DIR.
 *
 * A page capture has no window material in it, so the root is painted a bright desktop-like gradient
 * first: wherever a pane is see-through, that gradient shows in the picture. Each surface also logs
 * the computed ground of the panes' sheet (`.main::before`) as GROUND rows. Stub names only. It only
 * reports; it sets no exit code, so it can run on the build without the change.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "run";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-wave-background-live");
fs.mkdirSync(OUT, { recursive: true });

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

const LOOK = {
  "ui.groundAlpha": 55, "ui.paneAlpha": 0, "ui.lowPower": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
};
// The look captured beside Off. LIVE_PARTS names another, for a build whose default is not the wave.
const PICTURE = process.env.LIVE_PARTS || "wave";
const DESKTOP = "linear-gradient(135deg, #ffb37a 0%, #ff8fb1 45%, #8fd3ff 100%)";

const W = 1440, H = 900;
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-wave-background-home-"));
const app = await launchLiveApp({
  name: "wave-background", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const act = (call) => ev(`(async () => { await ${STORE}.getState().${call}; return true; })()`);

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/^(Good (?:morning|afternoon|evening)), [^.]+\\./, "$1, Ada.");
  return true; })()`);

const ground = (label) => ev(`(() => { const m = document.querySelector('.main'); const r = document.documentElement;
  return { off: r.hasAttribute('data-background-off'), sheet: m ? getComputedStyle(m, '::before').backgroundColor : null,
    prompter: getComputedStyle(r).getPropertyValue('--prompter-alpha').trim(), mode: r.dataset.mode,
    look: document.querySelector('canvas.hero-backdrop, .hero-backdrop')?.getAttribute('data-look') ?? null }; })()`)
  .then((g) => console.log(`GROUND ${label} ${js(g)}`));

async function shot(file) {
  await ev(`(() => { document.documentElement.style.background = ${js(DESKTOP)}; return true; })()`);
  await stub();
  await sleep(300);
  await app.screenshot(path.join(OUT, `${TAG}-${file}`));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${TAG}-${file}`);
}

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

const itemId = (title) => ev(`${STORE}.getState().items.find((i) => i.title === ${js(title)})?.id ?? null`);
async function openTitled(title) {
  await ev(`${STORE}.getState().closePageOverlay()`);
  await act(`openItem(${js(await itemId(title))})`);
  await sleep(1200);
}

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await ev(`window.realm?.motion?.set?.("off") ?? true`);

  // A new person runs setup. What background does it leave?
  await setupLiveSpace(page, "Atlas");
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell")`), 15_000, "the ready screen");
  await sleep(1500);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const saved = await api.call("settings.get", { key: "ui.background" }).catch((e) => `error: ${e.message}`);
  console.log("SETUP", js({ background: await ev(`${STORE}.getState().background`), saved, drawn: await ev(`document.querySelector('canvas.hero-backdrop')?.getAttribute('data-look') ?? null`) }));
  await ground("setup-ready");
  await shot("setup-ready.png");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);

  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".app")`), 30_000, "the window after a reload");
  await emulate();
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell") || !!document.querySelector(".view-main .panel")`), 30_000, "the app");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);

  // A running chat and an empty new session, both stub.
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const base = { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default" };
  const { session } = await api.call("sessions.create", { ...base, title: "Plan the week" });
  await api.call("sessions.create", { ...base, title: "Fresh" });
  await until(async () => !!(await itemId("Fresh")) && !!(await itemId("Plan the week")), 20_000, "both rows");
  await openTitled("Plan the week");
  await api.call("sessions.send", { id: session.id, text: "Plan the week.", attachments: [], mentions: [] });
  await sleep(4000);

  for (const look of [PICTURE, "off"]) {
    await act(`setBackground(${js(look)})`);
    for (const mode of ["light", "dark"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && ${STORE}.getState().background === ${js(look)}`), 8000, `${look} ${mode}`);
      const name = look === "off" ? "off" : "default";
      await openTitled("Fresh");
      await ground(`${name}-${mode}-new`);
      await shot(`${name}-${mode}-new.png`);
      await openTitled("Plan the week");
      await ground(`${name}-${mode}-chat`);
      await shot(`${name}-${mode}-chat.png`);
      await ev(`${STORE}.getState().openDestinationPage("library-page")`);
      await sleep(1500);
      await ground(`${name}-${mode}-library`);
      await shot(`${name}-${mode}-library.png`);
      await ev(`${STORE}.getState().openSettingsPage("appearance")`);
      await sleep(1500);
      const paneRow = await ev(`!!document.querySelector('[aria-label="Pane transparency"]')`);
      console.log(`PANEROW ${name}-${mode} ${paneRow}`);
      await ground(`${name}-${mode}-settings`);
      await shot(`${name}-${mode}-settings.png`);
      await ev(`${STORE}.getState().closePageOverlay()`);
    }
  }
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
