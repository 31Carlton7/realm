/**
 * Captures for the empty pane drawn through EmptyState (#1133 follow-up).
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/empty-pane-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, applies one fixed look, then in
 * One light, Rose Pine dark and Catppuccin dark splits a second session in beside a begun one and
 * archives it: the right pane shows the empty pane. A whole-window shot and a close crop of the
 * pane go to LIVE_OUT_DIR, named <tag>-<light|dark>-<theme>-<surface>.png. It only reports; it sets no
 * exit code, so it can run on the build without the change.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "run";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-empty-pane-live");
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
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55,
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};

const W = 1440, H = 900;
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-empty-pane-home-"));
const app = await launchLiveApp({
  name: "empty-pane", inspect: true, timeoutMs: 60_000,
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
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file, clip) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, `${TAG}-${file}`), clip);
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

const panes = () => ev(`(() => [...document.querySelectorAll('.view-main .panel')].filter((p) => p.checkVisibility() && p.getBoundingClientRect().width > 0)
  .map((p) => ({ leaf: p.dataset.leafId, item: p.dataset.item ?? null, empty: !!p.querySelector('.empty-state, .pane-placeholder'),
    kind: ${STORE}.getState().items.find((i) => i.id === p.dataset.item)?.kind ?? null })))()`);

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell")`), 15_000, "the ready screen");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  await ev(`window.realm?.motion?.set?.("off") ?? true`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") || !!document.querySelector(".app")`), 30_000, "the window after a reload");
  await emulate();
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell") || !!document.querySelector(".view-main .panel")`), 30_000, "the app");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);

  // A begun session on the left, so the wall is up behind the pages.
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Plan the week", permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes("Plan the week"))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Plan the week")).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: session.id, text: "Plan the week.", attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 30_000, "the wall").catch((e) => console.log("NOWALL", String(e)));

  // A second session split in on the right.
  await act(`splitNewSession("row")`);
  await until(async () => (await panes()).filter((p) => p.kind === "session").length === 2, 15_000, "two sessions side by side");
  await sleep(800);
  const [, right] = await panes();
  await act(`updateItem({ id: ${js(right.item)}, title: "Scratch" })`);
  const button = `[...document.querySelectorAll('button.item-shelf')].find((b) => b.getAttribute('aria-label') === "Archive Scratch")`;
  await until(() => ev(`!!${button}`), 10_000, "the Archive button");
  await ev(`(() => { ${button}.click(); return true; })()`);
  await until(() => ev(`${STORE}.getState().items.find((i) => i.id === ${js(right.item)})?.archived === true`), 10_000, "archived");
  await sleep(1500);
  const after = await panes();
  console.log("PANES", JSON.stringify(after));

  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]]) {
    await api.call("settings.set", { key: `ui.themeName.${mode}`, value: theme });
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 8000, `${mode} ${theme}`);
    await sleep(1200);
    await shot(`${mode}-${theme}-window.png`);
    const rect = await ev(`(() => { const r = document.querySelector('.view-main .panel .empty-state, .view-main .panel .pane-placeholder').closest('.panel').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await shot(`${mode}-${theme}-pane.png`, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 });
  }
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
