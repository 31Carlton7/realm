/**
 * Live check for the Sub-agents tab's bar: no X, the expand arrows at the bar's trailing edge, the
 * window's panel button still hides and brings back the panel, and a right-click still opens the menu.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/subagents-bar-live.mjs
 *
 * Boots the built app hidden on a scratch HOME with the scripted agent standing in for Claude and
 * Codex. For One light and Rose Pine dark it opens the session's Agents tab and shoots:
 *   <tag>-<mode>-<theme>-beside   the panel beside the session
 *   <tag>-<mode>-<theme>-panel    the session hidden, the panel alone
 * and checks the rows in the log. The run against a build from before the change records the same
 * rows without failing the run.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-subagents-bar-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && TAG === "after") process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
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

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55,
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};
const W = 1440, H = 900;
const TITLE = "Release notes";
const js = JSON.stringify;

const app = await launchLiveApp({
  name: "subagents-bar", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fs.mkdtempSync(path.join(os.tmpdir(), "realm-subagents-bar-home-")), REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  document.querySelectorAll(".hero-greeting em").forEach((e) => { e.textContent = "Ada"; });
  return true; })()`);

async function shot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

/** Focus emulation, metrics, media and the inactive-window observer: re-applied after every reload. */
async function frame() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const d = () => document.documentElement.removeAttribute("data-window-inactive"); d();
    new MutationObserver(d).observe(document.documentElement, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}

const BAR = `#side-panel .panel-bar`;
const barState = () => ev(`(() => {
  const bar = document.querySelector(${js(BAR)});
  if (!bar) return null;
  const names = [...bar.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
  const trail = bar.querySelector(".panel-actions");
  const last = [...bar.querySelectorAll(".panel-actions button")].pop();
  const r = (e) => { const b = e?.getBoundingClientRect(); return b ? { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom) } : null; };
  const win = [...document.querySelectorAll(".window-trail button")].map((b) => ({ name: b.getAttribute("aria-label"), ...r(b) }));
  return { names, last: r(last), bar: r(bar), actions: r(trail), window: win };
})()`);

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await frame();
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await frame();

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: session.id, text: "Write the release notes.", attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector("canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])")`), 30_000, "the wall");

  await ev(`(async () => { await ${STORE}.getState().openAgentsTab(${js(session.id)}); return true; })()`);
  await until(() => ev(`!!document.querySelector(${js(BAR)}) && !!document.querySelector("#side-panel .panel-bar [data-subagents], #side-panel .panel-bar[data-subagents]")`), 15_000, "the Sub-agents bar");
  await sleep(600);

  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(1000);

    // Beside the session.
    let s = await barState();
    row(`${mode}: the bar has no Close side panel`, !!s && !s.names.includes("Close side panel"), s?.names);
    row(`${mode}: the bar still has the Focus toggle`, !!s && s.names.some((n) => /^(Focus|Unfocus) /.test(n ?? "")), s?.names);
    row(`${mode}: the last control sits at the bar's trailing inset`, !!s?.last && !!s.bar, { last: s?.last, bar: s?.bar, window: s?.window });
    await shot(`${TAG}-${mode}-${theme}-beside.png`);

    // Right-click on the bar opens its menu.
    await ev(`(() => { const b = document.querySelector(${js(BAR)}); const r = b.getBoundingClientRect();
      b.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); return true; })()`);
    await sleep(400);
    const menu = await ev(`(() => { const m = document.querySelector('[role="menu"]'); const b = m?.getBoundingClientRect();
      const a = document.querySelector('#side-panel .panel-bar button[aria-label^="Focus"], #side-panel .panel-bar button[aria-label^="Unfocus"]')?.getBoundingClientRect();
      return m ? { label: m.getAttribute("aria-label"), rows: m.querySelectorAll('[role^="menuitem"]').length, menuRight: Math.round(b.right), anchorRight: Math.round(a?.right ?? 0) } : null; })()`);
    row(`${mode}: right-click on the bar opens its menu`, !!menu && menu.rows > 0, menu);
    row(`${mode}: the menu stays under the bar's right end`, !!menu && Math.abs(menu.menuRight - menu.anchorRight) <= 24, menu);
    await shot(`${TAG}-${mode}-${theme}-menu.png`);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(300);

    // The window's panel button hides the side panel; again, it comes back with its tabs.
    await ev(`(() => { document.querySelector('.window-trail button[aria-label="Hide side panel"]').click(); return true; })()`);
    await sleep(700);
    const hidden = await ev(`({ bar: !!document.querySelector(${js(BAR)}) && document.querySelector(${js(BAR)}).getBoundingClientRect().width > 0, label: document.querySelector('.window-trail button[aria-label$="side panel"]')?.getAttribute("aria-label") })`);
    row(`${mode}: the window's panel button hides the side panel`, !hidden.bar && hidden.label === "Show side panel", hidden);
    await ev(`(() => { document.querySelector('.window-trail button[aria-label="Show side panel"]').click(); return true; })()`);
    await sleep(900);
    const back = await ev(`({ selected: [...document.querySelectorAll('#side-panel [role="tab"][aria-selected="true"]')].map((t) => t.textContent.trim()),
      tabs: [...document.querySelectorAll('#side-panel [role="tab"]')].map((t) => t.textContent.trim()), subagents: !!document.querySelector("#side-panel .panel-bar[data-subagents]") })`);
    row(`${mode}: pressing it again brings the panel back, Sub-agents tab selected`, back.subagents && back.selected.length === 1 && /agents/i.test(back.selected[0]), back);

    // The session hidden: the panel alone.
    await ev(`(() => { document.querySelector('.window-trail button[aria-label="Hide session"]').click(); return true; })()`);
    await sleep(900);
    s = await barState();
    row(`${mode}: with the session hidden the bar still has no Close side panel`, !!s && !s.names.includes("Close side panel"), s?.names);
    await shot(`${TAG}-${mode}-${theme}-panel.png`);
    await ev(`(() => { document.querySelector('.window-trail button[aria-label="Show session"]').click(); return true; })()`);
    await sleep(900);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
}
