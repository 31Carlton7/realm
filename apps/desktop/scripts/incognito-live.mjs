/**
 * Live check for incognito tabs (3.1 spec, I2): a tab that keeps no history, cookies or sign-ins.
 *
 *   pnpm build && node apps/desktop/scripts/incognito-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, serves a fixture site on
 * 127.0.0.1 (`/login` sets a cookie, `/` says "signed in as ada" or "signed out"), and opens tabs from
 * the side panel's "+" the way a person does. A page's text is read through main, from the view's own
 * webContents, because a CDP capture of the window cannot see a native view.
 *
 *   1. A normal tab signs in on /login, and / says "signed in".
 *   2. New incognito tab, on /: "signed out", in an in-memory session.
 *   3. A second incognito tab signs in, and / in the first says "signed in": one jar, shared. A link
 *      the incognito page opens in a new tab opens incognito, in the same jar.
 *   4. Every incognito tab closed, a third one on / says "signed out": the jar was cleared.
 *   5. A VACUUM INTO copy of the scratch DB: no visit for an incognito page, and every incognito row
 *      keeps url ''.
 *   7. The server's browser_list, asked through the fake ACP agent's own MCP connection, leaves the
 *      incognito tab out, and browser_snapshot on its id refuses. (Run before 6, which needs no tab.)
 *   6. Relaunched on the same home: no incognito tab in the layout and no incognito row.
 *
 * Then, in One light, Rosé Pine dark and Catppuccin dark, with the owner's look: the side panel with
 * one normal and one blank incognito tab (the marker, the blank page, the strip), the marker's tooltip,
 * and the "+" menu. A screencast records + → New incognito tab → sign in → close → a new one is signed
 * out. LIVE_TAG=before (an origin/main build) shoots only the "+" menu and sets no exit code.
 * Everything goes to LIVE_OUT_DIR / LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG === "before";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-incognito-live");
const FILM = process.env.LIVE_FILM_DIR ?? null;
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
};
const js = (v) => JSON.stringify(v);

/* ── The fixture site: a cookie, and a page that says whether it is there ───────────────────────── */
const site = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const tab = url.searchParams.get("tab") ?? "";
  if (url.pathname === "/login") {
    res.writeHead(200, { "content-type": "text/html", "set-cookie": "realm_live=ada; Path=/; HttpOnly" });
    res.end(`<!doctype html><title>Logged in</title><p>logged in</p>`);
    return;
  }
  const signedIn = /(?:^|;\s*)realm_live=ada/.test(req.headers.cookie ?? "");
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>${signedIn ? "Signed in" : "Signed out"}</title>
    <p id="who">${signedIn ? "signed in as ada" : "signed out"}</p>
    <a id="pop" href="/?tab=${encodeURIComponent(tab)}-pop" target="_blank">Open in a new tab</a>`);
});
await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
const SITE = `http://127.0.0.1:${site.address().port}`;

/* The fake ACP agent, standing in for Gemini: what step 7 reaches the server's agent tools through. */
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-incognito-home-"));
const agentBin = path.join(fakeHome, "fake-acp");
fs.writeFileSync(agentBin, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "fake-acp 0.0.0"; exit 0; fi\nexec "${process.execPath}" "${path.join(repoRoot, "packages/adapters/src/acp/fixtures/fake-acp-agent.mjs")}" "$@"\n`);
fs.chmodSync(agentBin, 0o755);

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
const TITLE = "Incognito live check";
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
const PASSES = [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]];

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const env = { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1", REALM_GEMINI_BIN: agentBin };
const ARGS = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
let app = await launchLiveApp({ name: "incognito", inspect: true, timeoutMs: 60_000, keep: true, args: ARGS, env });
const home = app.home;
let firstStopped = false;
let relaunched = null;
console.log("PORTS", JSON.stringify(app.ports), "SITE", SITE);
let ev = (expr) => app.page.eval(expr);

/** Stills are posted: any address reads as the stub's, a Mac's owner comes off its name, and the greeting names Ada. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file, clipSel) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  const clip = clipSel ? await ev(`(() => { const r = document.querySelector(${js(clipSel)})?.getBoundingClientRect(); return r ? { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: r.width + 16, height: r.height + 16 } : null; })()`) : null;
  await app.screenshot(path.join(OUT, file), clip ?? undefined);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

async function emulate() {
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await app.page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

/* ── The side panel ─────────────────────────────────────────────────────────────────────────────── */
const browserItems = () => ev(`${STORE}.getState().items.filter((i) => i.kind === "browser").map((i) => ({ id: i.id, refId: i.refId }))`);
const showingTab = () => ev(`(() => { const s = ${STORE}.getState(); const ids = []; const walk = (n) => { if (!n) return; if (n.type === "leaf") { if (n.tabs) ids.push(n.itemId); } else n.children.forEach(walk); }; walk(s.layout); return ids[0] ?? null; })()`);

/** "+" in the side panel's strip, then a row of its menu. Answers the browser item the row made, if any. */
async function plus(label) {
  const before = new Set((await browserItems()).map((b) => b.id));
  await ev(`(() => { document.querySelector('#side-panel .pane-tabs-add').click(); return true; })()`);
  await until(() => ev(`(() => { const r = [...document.querySelectorAll('.menu[aria-label="New tab"] [role^=menuitem]')].find((x) => x.querySelector('.menu-label')?.textContent === ${js(label)}); if (!r) return false; r.click(); return true; })()`), 5_000, `${label} in the + menu`);
  const made = await until(async () => (await browserItems()).find((b) => !before.has(b.id)), 10_000, `the tab ${label} made`);
  await until(async () => (await showingTab()) === made.id, 5_000, "the new tab showing");
  await sleep(400);
  return made;
}

/** The address field of the tab showing: what a person types, then Return. */
async function go(url) {
  await ev(`(() => { const i = [...document.querySelectorAll('#side-panel .browser-address input')].find((e) => e.checkVisibility());
    i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${js(url)});
    i.dispatchEvent(new Event("input", { bubbles: true })); i.closest("form").requestSubmit(); return true; })()`);
}

/** A page's text, from its view's own webContents in main, with whether its session is kept on disk. */
const page = (url) => app.main.eval(`(async (require) => { const { webContents } = require("electron");
  const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === ${js(url)});
  if (!wc || wc.isLoading()) return null;
  return { url: wc.getURL(), text: await wc.executeJavaScript("document.body.innerText"), persistent: wc.session.isPersistent(), wcId: wc.id }; })(require)`);
const loaded = (url) => until(async () => { const p = await page(url); return p?.text ? p : null; }, 15_000, url);
const sameSession = (a, b) => app.main.eval(`(() => { const { webContents } = require("electron"); return webContents.fromId(${a}).session === webContents.fromId(${b}).session; })()`);
const sitePages = () => app.main.eval(`(() => require("electron").webContents.getAllWebContents().filter((w) => !w.isDestroyed() && w.getURL().startsWith(${js(SITE)})).map((w) => w.getURL()))()`);

async function selectTab(itemId) {
  await ev(`(() => { document.querySelector('#side-panel .pane-tab[data-id=${js(itemId)}] .pane-tab-label').click(); return true; })()`);
  await until(async () => (await showingTab()) === itemId, 5_000, "the tab chosen");
  await sleep(300);
}
async function closeTab(itemId) {
  await ev(`(() => { document.querySelector('#side-panel .pane-tab[data-id=${js(itemId)}] .pane-tab-close')?.click(); return true; })()`);
  await sleep(150);
  await ev(`(() => { document.querySelector('#side-panel .pane-tab[data-id=${js(itemId)}] .pane-tab-confirm')?.click(); return true; })()`);
  await until(async () => !(await browserItems()).some((b) => b.id === itemId), 10_000, `tab ${itemId} closed`);
}

/** The session the side panel serves, begun, so the wall behind pages draws; alone in the split. */
async function sessionOnScreen(api) {
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  await ev(`(() => { for (const b of document.querySelectorAll('.panel-bar button[aria-label^="Close"]')) if (!b.closest('.panel').textContent.includes(${js(TITLE)})) b.click(); return true; })()`);
  await api.call("sessions.send", { id: session.id, text: "Look at the fixture site with me.", attachments: [], mentions: [] });
  await sleep(1500);
  return { space, session };
}

async function look(api, mode, theme) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  if (mode === "dark") await api.call("settings.set", { key: "ui.themeName.dark", value: theme });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
  await sleep(1000);
}

/** The "+" menu, open, shot, and put away. */
async function shootPlusMenu(prefix) {
  await ev(`(() => { document.querySelector('#side-panel .pane-tabs-add').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.menu[aria-label="New tab"]')`), 5_000, "the + menu");
  await sleep(300);
  const labels = await ev(`[...document.querySelectorAll('.menu[aria-label="New tab"] [role^=menuitem] .menu-label')].map((e) => e.textContent)`);
  await shot(`${prefix}-plus-menu.png`, "#side-panel");
  await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await app.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(() => ev(`!document.querySelector('.menu[aria-label="New tab"]')`), 5_000, "the + menu closed");
  return labels;
}

let api = null;
let agentClient = null;
try {
  await app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await emulate();
  await setupLiveSpace(app.page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await app.page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30_000, "the window after the reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  const { space } = await sessionOnScreen(api);

  // ── 1. A normal tab signs in ───────────────────────────────────────────────────────────────────
  await openSideTool(app.page, TITLE, "New tab");
  await until(() => ev(`!!document.querySelector('#side-panel .new-tab')`), 10_000, "a blank tab in the side panel");
  if (BEFORE) {
    for (const [mode, theme] of PASSES) {
      await look(api, mode, theme);
      const labels = await shootPlusMenu(`before-${mode}-${theme}`);
      row(`before ${mode} ${theme}: the + menu's rows`, !labels.includes("New incognito tab"), labels);
    }
    throw null;
  }
  const normal = { item: (await browserItems())[0] };
  await go(`${SITE}/login?tab=n1`);
  await loaded(`${SITE}/login?tab=n1`);
  await go(`${SITE}/?tab=n1`);
  const n1 = await loaded(`${SITE}/?tab=n1`);
  row("1. a normal tab, signed in on /login, reads signed in on /", n1.text.includes("signed in as ada") && n1.persistent, n1);

  // ── 2. An incognito tab is signed out ──────────────────────────────────────────────────────────
  const i1 = await plus("New incognito tab");
  const i1Row = await api.call("browsers.get", { browserId: i1.refId });
  await go(`${SITE}/?tab=i1`);
  const p1 = await loaded(`${SITE}/?tab=i1`);
  row("2. New incognito tab, on /, reads signed out, in a session kept in memory", p1.text.includes("signed out") && p1.persistent === false && i1Row.incognito === true, { page: p1, row: i1Row });

  // ── 3. Two incognito tabs share one jar, and a page's new tab joins it ──────────────────────────
  const i2 = await plus("New incognito tab");
  await go(`${SITE}/login?tab=i2`);
  const p2 = await loaded(`${SITE}/login?tab=i2`);
  await selectTab(i1.id);
  await go(`${SITE}/?tab=i1b`);
  const p1b = await loaded(`${SITE}/?tab=i1b`);
  const shared = await sameSession(p1b.wcId, p2.wcId);
  const apart = await sameSession(p1b.wcId, n1.wcId);
  row("3. signed in on a second incognito tab, / in the first reads signed in: one jar", p1b.text.includes("signed in as ada") && shared && !apart, { page: p1b, shared, sharedWithNormal: apart });
  const before = new Set((await browserItems()).map((b) => b.id));
  await app.main.eval(`(async (require) => { const wc = require("electron").webContents.getAllWebContents().find((w) => w.getURL() === ${js(`${SITE}/?tab=i1b`)});
    await wc.executeJavaScript("document.getElementById('pop').click()", true); return true; })(require)`);
  const popItem = await until(async () => (await browserItems()).find((b) => !before.has(b.id)), 10_000, "the tab the link opened");
  const pop = await loaded(`${SITE}/?tab=i1b-pop`);
  const popRow = await api.call("browsers.get", { browserId: popItem.refId });
  const popShared = await sameSession(pop.wcId, p1b.wcId);
  row("3. a link the incognito page opens in a new tab opens incognito, signed in, in the same jar", popRow.incognito === true && pop.text.includes("signed in as ada") && popShared, { page: pop, incognito: popRow.incognito, popShared });

  // ── 4. Closing every incognito tab clears the jar ──────────────────────────────────────────────
  for (const t of [popItem, i2, i1]) await closeTab(t.id);
  await until(async () => !(await sitePages()).some((u) => /tab=i/.test(u)), 10_000, "every incognito page gone");
  await sleep(800);
  const i3 = await plus("New incognito tab");
  await go(`${SITE}/?tab=i3`);
  const p3 = await loaded(`${SITE}/?tab=i3`);
  const normalStill = await page(`${SITE}/?tab=n1`);
  row("4. every incognito tab closed, a third reads signed out: the jar was cleared", p3.text.includes("signed out") && p3.persistent === false, p3);
  row("4. …and the normal tab's own view is untouched", normalStill?.persistent === true, normalStill);

  // ── 5. Nothing about an incognito page reached the database ────────────────────────────────────
  await sleep(1200); // past the page saver's debounce, so a write it should not make would have landed
  const copy = path.join(app.scratch, "realm-copy.db");
  execFileSync("sqlite3", [path.join(home, "realm.db"), `VACUUM INTO '${copy}'`]);
  const q = (sql) => execFileSync("sqlite3", ["-json", copy, sql], { encoding: "utf8" }).trim() || "[]";
  const history = JSON.parse(q(`SELECT url, title FROM browser_history WHERE url LIKE '${SITE}%'`));
  const incognitoRows = JSON.parse(q("SELECT id, url, title, favicon FROM browsers WHERE incognito = 1"));
  row("5. no visit recorded for an incognito page (only the normal tab's)", history.length > 0 && history.every((h) => h.url.includes("tab=n1")), history);
  row("5. every incognito row keeps url ''", incognitoRows.length === 1 && incognitoRows.every((r) => r.url === "" && r.favicon === "" && r.title === "Incognito"), incognitoRows);

  // ── 7. Agents cannot see it (before 6, which leaves no incognito tab to look for) ───────────────
  const sdk = (rel) => import(pathToFileURL(path.join(repoRoot, "apps/server/node_modules/@modelcontextprotocol/sdk/dist/esm", rel)).href);
  const { Client } = await sdk("client/index.js");
  const { StreamableHTTPClientTransport } = await sdk("client/streamableHttp.js");
  const { session: agentSession } = await api.call("sessions.create", { spaceId: space.id, agentKind: "acp:gemini", title: "Incognito agent", permissionMode: "default" });
  await api.call("sessions.send", { id: agentSession.id, text: "REVEAL", attachments: [], mentions: [] });
  const journal = await until(async () => {
    const evs = await api.call("sessions.events", { id: agentSession.id, afterSeq: 0, limit: 2000 });
    const said = evs.find((e) => e.event.type === "assistant_text" && e.event.payload.text.includes("newParams"));
    return said ? JSON.parse(said.event.payload.text) : null;
  }, 30_000, "the fake agent's journal");
  const gw = journal.newParams.mcpServers.find((s) => s.name === "realm");
  agentClient = new Client({ name: "incognito-live", version: "1.0.0" }, { capabilities: {} });
  await agentClient.connect(new StreamableHTTPClientTransport(new URL(gw.url), { requestInit: { headers: Object.fromEntries(gw.headers.map((h) => [h.name, h.value])) } }));
  const text = (r) => (r.content ?? []).filter((x) => x.type === "text").map((x) => x.text).join("\n");
  const call = (name, args = {}) => agentClient.callTool({ name: `realm-browser__${name}`, arguments: args }, undefined, { timeout: 60_000 });
  const listed = text(await call("browser_list", {}));
  row("7. browser_list, asked by the agent, lists the normal tab and leaves the incognito one out", listed.includes(normal.item.refId) && !listed.includes(i3.refId), listed);
  const refused = text(await call("browser_snapshot", { browserId: i3.refId }));
  row("7. browser_snapshot on the incognito tab's id refuses", refused.includes("That tab is incognito"), refused);
  await agentClient.close().catch(() => {});
  agentClient = null;

  // ── Shots: one normal and one blank incognito tab, in the owner's look ─────────────────────────
  await closeTab(i3.id);
  await selectTab(normal.item.id);
  const blank = await plus("New incognito tab");
  for (const [mode, theme] of PASSES) {
    await look(api, mode, theme);
    await selectTab(blank.id);
    await ev(`(() => { document.activeElement?.blur?.(); return true; })()`);
    const seen = await ev(`(() => { const m = [...document.querySelectorAll('#side-panel .browser-incognito')].find((e) => e.checkVisibility());
      const page = [...document.querySelectorAll('#side-panel .new-tab-incognito')].find((e) => e.checkVisibility());
      const tab = document.querySelector('#side-panel .pane-tab[data-id=${js(blank.id)}] .pane-tab-label');
      const cs = m && getComputedStyle(m);
      return { marker: m?.textContent ?? null, markerBg: cs?.backgroundColor ?? null, markerTip: m?.title ?? null, page: page?.textContent ?? null,
        tab: tab?.textContent ?? null, tabTip: tab?.title ?? null, tabImg: !!tab?.querySelector('img') }; })()`);
    row(`${mode} ${theme}: the marker, the blank page and the tab say incognito, with no fill`, seen.marker === "Incognito" && seen.markerBg === "rgba(0, 0, 0, 0)"
      && seen.page?.includes("Realm keeps no history, cookies or sign-ins here") && seen.tab === "Incognito" && seen.tabTip === "Incognito tab · Incognito" && !seen.tabImg, seen);
    await shot(`after-${mode}-${theme}-incognito-tab.png`, "#side-panel");
    // The marker's tooltip, under the pointer.
    const at = await ev(`(() => { const r = [...document.querySelectorAll('#side-panel .browser-incognito')].find((e) => e.checkVisibility()).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    await sleep(900);
    const tip = await ev(`[...document.querySelectorAll('.tooltip')].map((e) => e.textContent).join(" | ")`);
    row(`${mode} ${theme}: the marker's tooltip says what the tab keeps`, tip.includes("Realm keeps no history, cookies or sign-ins from incognito tabs."), tip);
    await shot(`after-${mode}-${theme}-marker-tooltip.png`, "#side-panel");
    await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: H - 5 });
    await sleep(300);
    const labels = await shootPlusMenu(`after-${mode}-${theme}`);
    row(`${mode} ${theme}: the + menu has New incognito tab under New tab`, labels[0] === "New tab" && labels[1] === "New incognito tab", labels);
  }

  // ── The film: + → New incognito tab → sign in → close it → a new one is signed out ─────────────
  if (FILM) {
    fs.mkdirSync(FILM, { recursive: true });
    await look(api, "dark", "rosepine");
    await closeTab(blank.id);
    await selectTab(normal.item.id);
    await ev(`(() => { const r = document.documentElement; r.style.background = "#17181b"; return true; })()`);
    await stub();
    const frames = [];
    app.page.on("Page.screencastFrame", (f) => { frames.push(f); app.page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
    await app.page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
    await sleep(600);
    const f1 = await plus("New incognito tab");
    await sleep(500);
    await go(`${SITE}/login?tab=f1`);
    await loaded(`${SITE}/login?tab=f1`);
    await sleep(500);
    await go(`${SITE}/?tab=f1`);
    const filmIn = await loaded(`${SITE}/?tab=f1`);
    await sleep(900);
    await closeTab(f1.id);
    await sleep(700);
    await plus("New incognito tab");
    await sleep(400);
    await go(`${SITE}/?tab=f2`);
    const filmOut = await loaded(`${SITE}/?tab=f2`);
    await sleep(1200);
    await app.page.send("Page.stopScreencast");
    frames.forEach((f, i) => fs.writeFileSync(path.join(FILM, `f${String(i).padStart(4, "0")}.jpg`), Buffer.from(f.data, "base64")));
    row("film: signed in, then a new incognito tab after the close is signed out", filmIn.text.includes("signed in as ada") && filmOut.text.includes("signed out"), { frames: frames.length });
  }

  // ── 6. A relaunch on the same home brings back no incognito tab ────────────────────────────────
  api.close();
  api = null;
  await app.stop();
  firstStopped = true;
  relaunched = await launchLiveApp({ name: "incognito-again", inspect: true, timeoutMs: 60_000, args: ARGS, env: { ...env, REALM_HOME: home } });
  app = relaunched;
  ev = (expr) => app.page.eval(expr);
  await emulate();
  await until(() => ev(`!!document.querySelector('.panehost') && !document.querySelector('.onboarding')`), 30_000, "the relaunched window");
  await sleep(2500);
  api = rpc(app.ports.server, await daemonToken(home));
  await api.ready;
  const after = await browserItems();
  const rowsAfter = await Promise.all(after.map((b) => api.call("browsers.get", { browserId: b.refId }).catch(() => null)));
  row("6. relaunched: the normal tab is back and no incognito tab is", after.some((b) => b.id === normal.item.id) && rowsAfter.every((r) => r && r.incognito === false), { items: after, incognito: rowsAfter.map((r) => r?.incognito) });
  const copy2 = path.join(app.scratch, "realm-copy-2.db");
  execFileSync("sqlite3", [path.join(home, "realm.db"), `VACUUM INTO '${copy2}'`]);
  const left = execFileSync("sqlite3", [copy2, "SELECT COUNT(*) FROM browsers WHERE incognito = 1"], { encoding: "utf8" }).trim();
  row("6. relaunched: no incognito row is left in the database", left === "0", { incognitoRows: left });
} catch (err) {
  if (err !== null) {
    row("the check ran to the end", false, String(err?.stack ?? err));
    await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  }
} finally {
  await agentClient?.close().catch(() => {});
  api?.close();
  if (relaunched) await relaunched.stop();
  else if (!firstStopped) await app.stop();
  await stopDaemons(home);
  fs.rmSync(path.dirname(home), { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
  site.close();
}
