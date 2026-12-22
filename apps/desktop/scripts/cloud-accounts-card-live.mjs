/**
 * Live check and captures for Settings ▸ Devices ▸ Cloud machines, drawn as the engine Accounts card.
 *
 *   pnpm build && node apps/desktop/scripts/cloud-accounts-card-live.mjs
 *
 * Boots the BUILT app quietly on a scratch home and a scratch HOME. `gcloud` and `bl` on the PATH are
 * stand-ins that answer from a table: gcloud is ada@example.com, or ada.lab@example.com when handed a
 * folder under the Realm home, with one billing account and research-project; bl's own config in the
 * scratch HOME is the ada-team workspace, and its browser sign-in writes the next workspace name into
 * whatever HOME it is given. No real CLI, cloud API or billing is reached, REALM_AWS_HOSTS is unset,
 * and the scratch HOME has no Keychain of its own, so Realm's key lookups find nothing. Machines are
 * written straight into the scratch DB. States, each in One light and Rosé Pine dark (two-accounts in
 * Catppuccin dark too):
 *
 *   two-accounts    a stored Google Cloud and a stored Blaxel account beside each CLI sign-in, the
 *                   machines under the account each was made on, one of them failed
 *   account-menu    the stored Blaxel account's ⋯: Disconnect, then Remove in red
 *   machine-menu    a sandbox's ⋯: Settings and Remove
 *   disconnect      the stored Google Cloud account's Disconnect confirm
 *   remove-account  the stored Blaxel account's Remove confirm
 *   remove-machine  the failed sandbox's Remove confirm
 *   disconnected    the stored Google Cloud account disconnected, with Reconnect
 *   long-name       a stored Blaxel account with a long name, at a narrow window
 *   empty           no machines
 *
 * The same file runs against an older build (LIVE_TAG=before): where a row has no ⋯, an action is the
 * row's own button, and a state that build cannot reach is logged and skipped. Captures and
 * <tag>-results.json go to LIVE_OUT_DIR, named <tag>-<light|dark>-<theme>-<state>.png.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, desktopRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-cloud-accounts-card-live");
const TAG = process.env.LIVE_TAG ?? "after";
fs.mkdirSync(OUT, { recursive: true });
const js = JSON.stringify;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && TAG !== "before") process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), js(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/* The renderer, over http from this process, so the squircle paint worklet loads. */
const RENDERER = path.join(desktopRoot, "out/renderer");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".webp": "image/webp" };
const web = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html";
  const file = path.join(RENDERER, rel);
  if (!file.startsWith(RENDERER) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const rendererUrl = `http://127.0.0.1:${web.address().port}/index.html`;

/* The scratch HOME, bl's own config in it, and the two stand-ins. */
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-cloud-accounts-card-home-"));
const bin = path.join(fakeHome, "bin");
const cliLog = path.join(fakeHome, "cli.log");
fs.mkdirSync(bin);
fs.mkdirSync(path.join(fakeHome, ".blaxel"));
fs.writeFileSync(path.join(fakeHome, ".blaxel", "config.yaml"), "context:\n  workspace: ada-team\n");
const LONG = "ada-lovelace-analytical-engine-research-sandbox";
fs.writeFileSync(path.join(bin, "gcloud"), `#!${process.execPath}
const said = process.argv.slice(2).filter((a) => a !== "--format=json" && a !== "--quiet").join(" ");
const config = process.env.CLOUDSDK_CONFIG ?? "";
require("node:fs").appendFileSync(${js(cliLog)}, JSON.stringify({ cli: "gcloud", said, config }) + "\\n");
const out = (v) => { process.stdout.write(JSON.stringify(v)); process.exit(0); };
if (said.startsWith("auth login")) process.exit(0);
if (said.startsWith("auth list")) out([{ account: config.includes("cloud-accounts") ? "ada.lab@example.com" : "ada@example.com", status: "ACTIVE" }]);
if (said.startsWith("billing accounts list")) out([{ name: "billingAccounts/000000-AAAAAA-000000", displayName: "Ada's credits", open: true }]);
if (said.startsWith("billing projects list")) out([{ projectId: "research-project", billingEnabled: true }]);
process.stderr.write("stand-in gcloud has no answer for: " + said + "\\n"); process.exit(2);
`, { mode: 0o755 });
fs.writeFileSync(path.join(bin, "bl"), `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const said = process.argv.slice(2).filter((a) => a !== "--skip-version-warning").join(" ");
fs.appendFileSync(${js(cliLog)}, JSON.stringify({ cli: "bl", said, home: process.env.HOME }) + "\\n");
if (said === "login") {
  const count = path.join(${js(fakeHome)}, "bl-logins");
  const n = fs.existsSync(count) ? Number(fs.readFileSync(count, "utf8")) : 0;
  fs.writeFileSync(count, String(n + 1));
  fs.mkdirSync(path.join(process.env.HOME, ".blaxel"), { recursive: true });
  fs.writeFileSync(path.join(process.env.HOME, ".blaxel", "config.yaml"), "context:\\n  workspace: " + (n === 0 ? "ada-sandbox" : ${js(LONG)}) + "\\n");
  process.exit(0);
}
process.stderr.write("stand-in bl has no answer for: " + said + "\\n"); process.exit(2);
`, { mode: 0o755 });

const W = 1440, H = 900, TALL = 2200;
const app = await launchLiveApp({
  name: `cloud-accounts-card-${TAG}`, inspect: true, timeoutMs: 60_000, rendererUrl,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, SHELL: "/usr/bin/false", PATH: `${bin}:${process.env.PATH}`, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1", REALM_AWS_HOSTS: "" },
});
console.log("PORTS", js({ ...app.ports, renderer: web.address().port }));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const sql = (query) => execFileSync("/usr/bin/sqlite3", [path.join(app.home, "realm.db"), query], { encoding: "utf8" }).trim();

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address off example.com reads as ada@example.com, a home path is /Users/ada. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const mail = (m) => /@example\\.com$/.test(m) ? m : "ada@example.com";
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, mail).replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  for (const e of document.querySelectorAll('[title]')) e.title = e.title.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, mail).replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  for (const g of document.querySelectorAll('.hero-greeting em')) g.textContent = "Ada";
  return true; })()`);

let width = W, height = TALL;
async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive');
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner();
    new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);
}

const HEAD = `document.querySelector('[data-setting="cloud-machines"]')`;
const LIST = (name) => `document.querySelector('ul[aria-label=${js(name)}]')`;
const MACHINES = LIST("Cloud machines");
const DIALOG = `document.querySelector('.sheet[role="dialog"]')`;

/** A box, read again until it holds still, padded with the page's ground round it. */
async function settle(box, pad = 28) {
  let prev = null;
  for (let i = 0; i < 20; i++) {
    await sleep(120);
    const b = await ev(box);
    if (prev && js(prev) === js(b)) break;
    prev = b;
  }
  if (!prev) throw new Error("nothing to capture");
  return { x: Math.max(0, prev.x - pad), y: Math.max(0, prev.y - pad), width: prev.w + pad * 2, height: prev.h + pad * 2 };
}
/** From the section's head (or a list) down to the last list, the open menu included. */
const sectionBox = (from = HEAD) => `(() => { const a = ${from};
  const last = ${MACHINES}; const top = a.getBoundingClientRect(); const end = last.getBoundingClientRect();
  const menu = document.querySelector('.menu'); const m = menu ? menu.getBoundingClientRect() : null;
  return { x: Math.round(end.left), y: Math.round(top.top), w: Math.round(end.width), h: Math.round(Math.max(end.bottom, m ? m.bottom : 0) - top.top) }; })()`;
/** One list and the menu opened from it. */
const listBox = (list) => `(() => { const r = ${list}.getBoundingClientRect(); const menu = document.querySelector('.menu'); const m = menu ? menu.getBoundingClientRect() : null;
  const top = Math.min(r.top, m ? m.top : r.top), bottom = Math.max(r.bottom, m ? m.bottom : 0);
  return { x: Math.round(r.left), y: Math.round(top), w: Math.round(r.width), h: Math.round(bottom - top) }; })()`;
const dialogBox = `(() => { const r = ${DIALOG}?.getBoundingClientRect(); return r ? { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } : null; })()`;

async function mode(m, darkTheme = "rosepine") {
  await api.call("settings.set", { key: "ui.themeName.dark", value: darkTheme });
  await api.call("settings.set", { key: "ui.theme", value: m });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(m)}`), 10_000, `${m} mode`);
  await sleep(900);
}

async function shoot(state, box, { catppuccin = false } = {}) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  const passes = [["light", "one"], ["dark", "rosepine"], ...(catppuccin ? [["dark", "catppuccin"]] : [])];
  for (const [m, theme] of passes) {
    await mode(m, m === "dark" ? theme : "rosepine");
    await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
    await stub();
    const file = `${TAG}-${m}-${theme}-${state}.png`;
    await app.screenshot(path.join(OUT, file), await settle(box));
    await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
    console.log(`SHOT ${file}`);
  }
}

/** The settings row named `name` inside `list`. */
const rowIn = (list, name) => `[...${list}.querySelectorAll('li')].find((li) => li.querySelector('.settings-row-name')?.textContent === ${js(name)})`;
const menuItem = (label) => `[...document.querySelectorAll('.menu [role=menuitem]')].find((m) => m.querySelector('.menu-label')?.textContent.trim() === ${js(label)})`;
/** Opens the ⋯ on a row. False on a build whose rows have none. */
async function openMenu(list, name) {
  const ok = await ev(`(() => { const more = ${rowIn(list, name)}?.querySelector('button[aria-label^="More for"]'); if (!more) return false; more.click(); return true; })()`);
  if (ok) await until(() => ev(`!!document.querySelector('.menu [role=menuitem]')`), 5_000, `${name}'s menu`);
  return ok;
}
/** Puts the menu away with its own ⋯: an Escape would also leave the Settings page. */
async function closeMenu(list, name) {
  await ev(`(() => { ${rowIn(list, name)}.querySelector('button[aria-label^="More for"]').click(); return true; })()`);
  await until(() => ev(`!document.querySelector('.menu')`), 5_000, "the menu gone");
}
/** An action on a row: its own button (by aria-label, as the older build drew it), else its ⋯ menu's row. */
async function rowAction(list, name, action) {
  const own = await ev(`(() => { const b = document.querySelector('button[aria-label=${js(`${action} ${name}`)}]'); if (!b) return false; b.click(); return true; })()`);
  if (!own) {
    if (!(await openMenu(list, name))) throw new Error(`no ${action} for ${name}`);
    await ev(`(() => { ${menuItem(action)}.click(); return true; })()`);
  }
  await until(() => ev(`!!${DIALOG}`), 5_000, `${action} ${name}'s confirm`);
}
async function cancelDialog() {
  await ev(`(() => { [...${DIALOG}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel').click(); return true; })()`);
  await until(() => ev(`!${DIALOG}`), 5_000, "the confirm gone");
}
/** Asks the server again, as opening the page does. */
const reload = () => ev(`(async () => { await ${STORE}.getState().loadCloud(); return true; })()`);

let api;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after reload");
  await emulate();
  await sleep(1500);
  await ev(`(() => { for (const b of document.querySelectorAll('.whats-new button[aria-label^="Close"], .whats-new .btn')) { b.click(); break; } return true; })()`);
  await ev(`(window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), true)`);

  // A begun session, so the wall is behind the pages.
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Machines", permissionMode: "default" });
  await api.call("sessions.send", { id: session.id, text: "Hello.", attachments: [], mentions: [] });
  await sleep(1500);

  // gcloud's billing account and project, then a stored account beside each CLI sign-in.
  await api.call("cloud.gcp.choose", { billingAccount: "000000-AAAAAA-000000", project: "research-project" });
  const g = (await api.call("cloud.accounts.add", { provider: "gcp", method: "browser", project: "research-project" })).accounts.find((a) => a.provider === "gcp");
  const b = (await api.call("cloud.accounts.add", { provider: "blaxel", method: "browser" })).accounts.find((a) => a.provider === "blaxel");
  row("both stored accounts carry the stand-ins' names", g?.name === "ada.lab@example.com" && b?.name === "ada-sandbox", { g: g?.name, b: b?.name });
  const gcpSpec = js({ provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false });
  const blSpec = js({ provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false });
  sql(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, provider_ref, last_state, account, account_id, created_at, updated_at) VALUES
    ('stub-g1', 'gcp', 'ada-research-1', 'us-central1', '${gcpSpec}', 'ada-research-1', 'paused', 'ada@example.com', NULL, 1, 1),
    ('stub-g2', 'gcp', 'ada-lab-1', 'us-central1', '${gcpSpec}', 'ada-lab-1', 'paused', 'ada.lab@example.com', '${g.id}', 2, 2),
    ('stub-b1', 'blaxel', 'ada-team-box', 'us-pdx-1', '${blSpec}', 'ada-team-box', 'paused', 'ada-team', NULL, 3, 3),
    ('stub-b2', 'blaxel', 'ada-sandbox-1', 'us-pdx-1', '${blSpec}', 'ada-sandbox-1', 'paused', 'ada-sandbox', '${b.id}', 4, 4),
    ('stub-b3', 'blaxel', 'ada-sandbox-2', 'us-pdx-1', '${blSpec}', NULL, 'failed', 'ada-sandbox', '${b.id}', 5, 5)`);

  // Settings ▸ Devices.
  await ev(`(() => { ${STORE}.getState().openSettingsPage("devices"); return true; })()`);
  await until(() => ev(`!!${LIST("Blaxel")} && !!${MACHINES}`), 15_000, "Cloud machines");
  await reload();
  await until(() => ev(`${MACHINES}.textContent.includes("ada-sandbox-2") && ${LIST("Blaxel")}.textContent.includes("ada-sandbox")`), 15_000, "the machines and accounts");
  const wall = await ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`);
  row("the wall is drawn behind the page", wall, { wall });

  /* ── two accounts ── */
  if (TAG !== "before") {
    const geo = await ev(`(() => [...document.querySelectorAll('.cloud-row')].filter((li) => !li.classList.contains('cloud-sub-row')).map((li) => {
      const r = (sel) => li.querySelector(sel)?.getBoundingClientRect();
      return { name: li.querySelector('.settings-row-name')?.textContent, h: Math.round(li.getBoundingClientRect().height), tile: Math.round(r('.sp-tile32')?.width ?? 0),
        text: Math.round(r('.settings-row-main').left - li.getBoundingClientRect().left),
        buttons: [...li.querySelectorAll(':scope > button')].map((x) => x.getAttribute('aria-label') ?? x.textContent.trim()) }; }))()`);
    row("every row is settings-tall with a 32px tile and its text at one column", geo.every((r) => r.h >= 56 && r.tile === 32 && r.text === geo[0].text), geo);
    const acct = geo.find((r) => r.name === "ada-sandbox");
    row("a stored account has one button and its ⋯", js(acct?.buttons) === js(["Add a sandbox on ada-sandbox", "More for ada-sandbox"]), acct);
    const failed = await ev(`${rowIn(MACHINES, "ada-sandbox-2")}.querySelector('.account-state')?.dataset.tone`);
    row("the failed sandbox's state is a warning", failed === "warning", { failed });
  }
  await ev(`(() => { ${HEAD}.scrollIntoView({ block: 'start' }); return true; })()`);
  await shoot("two-accounts", sectionBox(), { catppuccin: true });

  /* ── the account's menu ── */
  if (await openMenu(LIST("Blaxel"), "ada-sandbox")) {
    const items = await ev(`[...document.querySelectorAll('.menu [role=menuitem]')].map((m) => ({ name: m.querySelector('.menu-label').textContent, line: m.querySelector('.menu-detail')?.textContent, danger: m.classList.contains('danger') }))`);
    const sep = await ev(`!!document.querySelector('.menu [role=separator]')`);
    row("the account's ⋯ holds Disconnect, then Remove in red after a separator, each with its line",
      items.length === 2 && items[0].name === "Disconnect" && !items[0].danger && items[1].name === "Remove" && items[1].danger && sep && items.every((i) => !!i.line), { items, sep });
    await ev(`(() => { ${LIST("Blaxel")}.scrollIntoView({ block: 'center' }); return true; })()`);
    await shoot("account-menu", listBox(LIST("Blaxel")));
    await closeMenu(LIST("Blaxel"), "ada-sandbox");
  } else console.log("SKIP account-menu: this build has no row menu");

  /* ── the machine's menu ── */
  if (await openMenu(MACHINES, "ada-sandbox-1")) {
    const items = await ev(`[...document.querySelectorAll('.menu [role=menuitem]')].map((m) => m.textContent.trim())`);
    row("a sandbox's ⋯ holds Settings and Remove", js(items) === js(["Settings", "Remove"]), items);
    await ev(`(() => { ${MACHINES}.scrollIntoView({ block: 'center' }); return true; })()`);
    await shoot("machine-menu", listBox(MACHINES));
    await closeMenu(MACHINES, "ada-sandbox-1");
  } else console.log("SKIP machine-menu: this build has no row menu");

  /* ── the confirms ── */
  await rowAction(LIST("Google Cloud"), "ada.lab@example.com", "Disconnect");
  row("Disconnect asks first, saying the machines are hidden", /hidden, not deleted/.test(await ev(`${DIALOG}.textContent`)), {});
  await shoot("disconnect", dialogBox);
  await cancelDialog();
  await rowAction(LIST("Blaxel"), "ada-sandbox", "Remove");
  row("Remove asks first, saying what it deletes", /Deletes its sign-in and its folder/.test(await ev(`${DIALOG}.textContent`)), {});
  await shoot("remove-account", dialogBox);
  await cancelDialog();
  await rowAction(MACHINES, "ada-sandbox-2", "Remove");
  row("a machine's Remove asks first", /Remove ada-sandbox-2\?/.test(await ev(`${DIALOG}.textContent`)), {});
  await shoot("remove-machine", dialogBox);
  await cancelDialog();
  row("nothing was disconnected or removed by the confirms", (await api.call("cloud.status", {})).accounts.every((a) => !a.disconnected) && sql("SELECT count(*) FROM cloud_hosts") === "5", {});

  /* ── disconnected ── */
  await api.call("cloud.accounts.disconnect", { provider: "gcp", accountId: g.id });
  await reload();
  await until(() => ev(`!!document.querySelector('button[aria-label="Reconnect ada.lab@example.com"]')`), 10_000, "Reconnect");
  await ev(`(() => { ${HEAD}.scrollIntoView({ block: 'start' }); return true; })()`);
  await shoot("disconnected", listBox(LIST("Google Cloud")));
  await api.call("cloud.accounts.reconnect", { provider: "gcp", account: g.name, accountId: g.id });

  /* ── a long name at a narrow window ── */
  await api.call("cloud.accounts.add", { provider: "blaxel", method: "browser" });
  width = 760; height = H;
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await reload();
  await until(() => ev(`${LIST("Blaxel")}.textContent.includes(${js(LONG)})`), 10_000, "the long name");
  await sleep(600);
  if (TAG !== "before") {
    const fit = await ev(`(() => { const li = ${rowIn(LIST("Blaxel"), LONG)}; const n = li.querySelector('.settings-row-name'); const lr = li.getBoundingClientRect();
      const kids = [...li.querySelectorAll(':scope > button')].map((x) => x.getBoundingClientRect());
      return { truncated: n.scrollWidth > n.clientWidth, nameRight: Math.round(n.getBoundingClientRect().right), firstButton: Math.round(kids[0]?.left ?? 0), lastRight: Math.round(kids.at(-1)?.right ?? 0), rowRight: Math.round(lr.right) }; })()`);
    row("the long name gives way: truncated, clear of the button, the ⋯ inside the row", fit.truncated && fit.nameRight <= fit.firstButton && fit.lastRight <= fit.rowRight, fit);
    const lists = await ev(`[...document.querySelectorAll('.cloud-select-row')].map((li) => { const r = li.getBoundingClientRect(); const s = li.querySelector('select').getBoundingClientRect();
      return { right: Math.round(s.right), rowRight: Math.round(r.right), left: Math.round(s.left), rowLeft: Math.round(r.left) }; })`);
    row("every list on a narrow pane stays inside its row", lists.length > 0 && lists.every((l) => l.right <= l.rowRight && l.left >= l.rowLeft), lists);
  }
  await ev(`(() => { ${LIST("Blaxel")}.scrollIntoView({ block: 'center' }); return true; })()`);
  await shoot("long-name", listBox(LIST("Blaxel")));
  width = W; height = TALL;
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });

  /* ── empty ── */
  sql("DELETE FROM cloud_hosts");
  await reload();
  await until(() => ev(`${MACHINES}.textContent.includes("No cloud machines yet.")`), 10_000, "the empty list");
  await ev(`(() => { ${MACHINES}.scrollIntoView({ block: 'center' }); return true; })()`);
  await shoot("empty", listBox(MACHINES));

  const calls = fs.readFileSync(cliLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  row("only the stand-ins were run, and nothing signed out or made a machine", calls.every((c) => !/revoke|logout|create|delete|run-instances/.test(c.said)), calls.map((c) => `${c.cli} ${c.said}`));
  row("the check ran to the end", true, {});
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  try { api?.close(); } catch { /* closed */ }
  await app.stop();
  web.close();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
