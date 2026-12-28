/**
 * Live check and captures for "Move to" in a session's ⋯ menu.
 *
 *   pnpm build && node apps/desktop/scripts/session-menu-move-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent. The space is a git repo with one
 * extra worktree, the prompter is "One row, under", and a session has sent its first message, so the
 * checkout chip is gone and the ⋯ menu is the only way to the Move sheet. The menu is opened and its
 * Move to submenu shot, a target is picked, and the Move sheet must open naming that target. A new
 * session, which still has its chip, must not list Move to. Shot in default and in the owner's look,
 * each in light and dark.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-session-menu-move-live");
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

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-menu-move-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "session-menu-move", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, HOME: fakeHome, GIT_CONFIG_NOSYSTEM: "1" } }).trim();

let api;
let sessionId;
let title;

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}
async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(800);
}
async function open(itemId, id, name) {
  await until(() => ev(`(async () => { const s = ${STORE}.getState(); if (!s.items.some((i) => i.id === ${js(itemId)})) return false; await s.openItem(${js(itemId)}); return true; })()`), 20_000, "the session's item");
  sessionId = id;
  title = name;
  await until(() => ev(`!!document.querySelector(".session-pane .composer-dock")`), 20_000, "the session's prompter");
  await sleep(800);
}
const menuButton = () => `document.querySelector('[aria-label="Pane menu for ${title}"]')`;
const closeMenus = async () => { await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(400); };
const openMenu = async () => {
  await ev(`(() => { ${menuButton()}.click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('[role="menu"]')`), 10_000, "the ⋯ menu");
  await sleep(500);
};
const menuLabels = () => ev(`[...document.querySelectorAll('[role="menu"]')][0] ? [...[...document.querySelectorAll('[role="menu"]')][0].querySelectorAll('[role="menuitem"],[role="menuitemcheckbox"]')].map((n) => n.textContent.trim()) : []`);
const openMoveTo = async () => {
  await ev(`(() => { [...document.querySelectorAll('[role="menuitem"]')].find((n) => n.textContent.trim().startsWith("Move to")).click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('[role="menu"]').length > 1`), 10_000, "the Move to submenu");
  await sleep(500);
};
const subLabels = () => ev(`[...document.querySelectorAll('[role="menu"]')][1] ? [...[...document.querySelectorAll('[role="menu"]')][1].querySelectorAll('[role="menuitem"],[role="menuitemcheckbox"]')].map((n) => n.textContent.trim()) : []`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries({ "ui.lowPower": false, "ui.sidebarWidth": 280 })) await api.call("settings.set", { key, value });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await ev(`window.realm.motion.set("on")`).catch(() => {});

  const [space] = await api.call("spaces.list", {});
  const repo = space.folderPath;
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "ada@example.com");
  git(repo, "config", "user.name", "Ada");
  git(repo, "config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(repo, "notes.md"), "# Notes\n");
  git(repo, "add", ".");
  git(repo, "commit", "-m", "init");
  const wt = await api.call("environments.createWorktree", { spaceId: space.id, title: "light mode" });
  await api.call("agents.probe", { force: false });
  const layout = () => ev(`(() => { ${STORE}.setState({ prompterLayout: "one-row-below" }); return true; })()`);
  await layout();

  // A new session still has its checkout chip, so its ⋯ menu offers no Move to.
  const fresh = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Fresh", permissionMode: "default" });
  await open(fresh.itemId, fresh.session.id, "Fresh");
  await openMenu();
  const freshRows = await menuLabels();
  row("a new session's ⋯ menu has no Move to", !freshRows.some((l) => l.startsWith("Move to")), freshRows);
  await closeMenus();

  const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Started", permissionMode: "default" });
  await open(made.itemId, made.session.id, "Started");
  await api.call("sessions.send", { id: sessionId, text: "Show me the prompter in one row.", attachments: [], mentions: [] });
  await sleep(1500);
  await until(() => ev(`${STORE}.getState().sessionStatus[${js(sessionId)}] !== "running"`), 30_000, "the first turn to end");
  await sleep(1000);
  await layout();
  await sleep(600);
  const chipGone = await until(() => ev(`(() => { const s = [...document.querySelectorAll(".session-pane .composer-settings")].find((e) => e.getBoundingClientRect().width > 0); return !!s && !s.textContent.includes("Atlas"); })()`), 15_000, "the chip to go").then(() => true, () => false);
  row("a started session has no checkout chip in One row, under", chipGone, { chipGone });

  for (const look of ["default", "his"]) {
    if (look === "his") {
      for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
      await page.send("Page.reload", {});
      await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the look's reload");
      await emulate();
      await open(made.itemId, made.session.id, "Started");
      await layout();
      await sleep(700);
    }
    for (const mode of ["light", "dark"]) {
      await face(mode);
      const tag = `${look} ${mode}`;
      await openMenu();
      const top = await menuLabels();
      const share = top.findIndex((l) => l.startsWith("Share as web page"));
      row(`${tag}: ⋯ lists Move to beside Share as web page`, share >= 0 && top[share + 1]?.startsWith("Move to"), top);
      await openMoveTo();
      const sub = await subLabels();
      console.log("SUBMENU", js(sub));
      row(`${tag}: Move to lists the checkouts and New worktree…`, sub.length === 3 && sub.some((l) => l.includes("light")) && sub.at(-1)?.startsWith("New worktree"), sub);
      await app.screenshot(path.join(OUT, `${tag.replace(" ", "-")}-menu.png`));
      await ev(`(() => { [...document.querySelectorAll('[role="menu"]')][1].querySelector('[role="menuitemcheckbox"]:not([aria-checked="true"])').click(); return true; })()`);
      await until(() => ev(`[...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent.includes("Move this session"))`), 10_000, "the Move sheet");
      await sleep(900);
      const sheet = await ev(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => x.textContent.includes("Move this session")); return d ? d.textContent : ""; })()`);
      row(`${tag}: the Move sheet opens naming the picked checkout`, sheet.includes(path.basename(wt.path)), sheet.slice(0, 200));
      await app.screenshot(path.join(OUT, `${tag.replace(" ", "-")}-sheet.png`));
      await ev(`(() => { [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === "Cancel")?.click(); return true; })()`);
      await sleep(600);
      // The other target: a new worktree.
      await openMenu();
      await openMoveTo();
      await ev(`(() => { [...[...document.querySelectorAll('[role="menu"]')][1].querySelectorAll('[role="menuitem"]')].find((n) => n.textContent.trim().startsWith("New worktree")).click(); return true; })()`);
      await until(() => ev(`[...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent.includes("New worktree"))`), 10_000, "the Move sheet for a new worktree");
      await sleep(500);
      row(`${tag}: New worktree… opens the Move sheet for a new worktree`, true, null);
      await ev(`(() => { [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === "Cancel")?.click(); return true; })()`);
      await sleep(600);
    }
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
