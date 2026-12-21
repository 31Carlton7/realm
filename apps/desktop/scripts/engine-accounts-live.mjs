/**
 * Live check and captures for the Accounts card in an engine's sheet (Settings ▸ Engines ▸ Claude).
 *
 *   pnpm build && node apps/desktop/scripts/engine-accounts-live.mjs
 *
 * Boots the BUILT app quietly on a scratch home and a scratch HOME, with the scripted agent standing
 * in for Claude and a stub `claude` behind REALM_CLAUDE_BIN that keeps one login per folder, so no
 * turn is billed, no real login runs, and nothing reads the owner's `~/.claude`. Then it walks the
 * card through its states and captures each one in One light and Rosé Pine dark (the two-account
 * state in Catppuccin dark too):
 *
 *   two-accounts   Default signed in, Account 2 signed out
 *   menu-open      Account 2's ⋯ menu
 *   renaming       Account 2's name as a field
 *   remove-confirm Account 2's remove confirm
 *   signing-in     Account 2's sign-in, held at the CLI's prompt
 *   failed         Account 2's sign-in, ended without signing in
 *   signed-in      both signed in, Account 2 with a long email
 *   long-email     the same at a narrow window
 *   one-account    the CLI's own account alone
 *
 * The same file runs against an older build (LIVE_TAG=before): where a row has no ⋯, an action is the
 * row's own text button, and a state that build cannot reach is logged and skipped. The renderer is
 * served over http from this process, because the squircle paint worklet does not load from file://.
 * Captures and results.json go to LIVE_OUT_DIR / LIVE_OUT, named <tag>-<light|dark>-<theme>-<state>.png.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, desktopRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-engine-accounts-live");
const TAG = process.env.LIVE_TAG ?? "after";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && TAG !== "before") process.exitCode = 1;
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

/* The renderer, over http from this process: nothing to reap but the server itself. */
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

/* A scratch HOME, and a stub CLI in it. Claude's keeps a login per folder, as the real one does:
   signed in where `.signed-in` is in its CLAUDE_CONFIG_DIR, as `.email` says. Its login prints the
   page and waits for `.go` in the folder (signs in) or `.fail` (ends without). The CLI's own folder is
   the stub's own, always signed in. Neither opens a browser. */
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-engine-accounts-home-"));
const STUBS = path.join(fakeHome, "stubs");
fs.mkdirSync(path.join(STUBS, "own-claude"), { recursive: true });
fs.writeFileSync(path.join(STUBS, "own-claude", ".email"), "ada@example.com");
const stubBin = (name, body) => { const p = path.join(STUBS, name); fs.writeFileSync(p, `#!/bin/bash\n${body}\n`); fs.chmodSync(p, 0o755); return p; };
const claudeBin = stubBin("claude", `D="\${CLAUDE_CONFIG_DIR:-${STUBS}/own-claude}"; mkdir -p "$D"; [ -z "$CLAUDE_CONFIG_DIR" ] && touch "$D/.signed-in"
case "$1 $2" in
  "--version "*) echo "2.1.316 (Claude Code)";;
  "auth status") if [ -f "$D/.signed-in" ]; then echo "{\\"loggedIn\\":true,\\"authMethod\\":\\"claude.ai\\",\\"email\\":\\"$(cat "$D/.email" 2>/dev/null)\\",\\"subscriptionType\\":\\"max\\"}"; else echo '{"loggedIn":false}'; exit 1; fi;;
  "auth login") [ -f "$D/.fail" ] && { echo "Login failed."; exit 1; }
    echo "Opening browser to sign in..."; echo "Browser didn't open? Use the url below to sign in:"; echo ""
    echo "https://claude.ai/oauth/authorize?code=true&client_id=stub-live&response_type=code&state=live"; echo ""; printf "Paste code here if prompted > "
    for i in $(seq 1 1200); do [ -f "$D/.go" ] && break; [ -f "$D/.fail" ] && exit 1; sleep 0.1; done
    [ -f "$D/.go" ] || exit 1; touch "$D/.signed-in"; echo "Login successful."; exit 0;;
  "auth logout") rm -f "$D/.signed-in";;
  *) exit 1;;
esac`);
const codexBin = stubBin("codex", `case "$1 $2" in
  "--version "*) echo "codex-cli 0.166.0";;
  "login status") echo "Logged in using ChatGPT";;
  *) exit 1;;
esac`);

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: `engine-accounts-${TAG}`, inspect: true, timeoutMs: 60_000, rendererUrl,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1", REALM_CLAUDE_BIN: claudeBin, REALM_CODEX_BIN: codexBin },
});
console.log("PORTS", JSON.stringify({ ...app.ports, renderer: web.address().port }));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address but the stubs' own reads as ada@example.com, a Mac's owner comes
 *  off its name, a home path is /Users/ada, and the greeting names Ada. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const mail = (m) => /@example(-research)?\\.(com|org)$/.test(m) ? m : "ada@example.com";
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, mail).replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const e of document.querySelectorAll('[title]')) e.title = e.title.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, mail).replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  for (const g of document.querySelectorAll('.hero-greeting em')) g.textContent = "Ada";
  return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive');
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner();
    new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);
}

const CARD = `document.querySelector('.engine-accounts')?.closest('.sp-card')`;

/** The Accounts heading and its card, with the sheet's ground around them. */
async function clipOfCard(pad = 28) {
  await ev(`(() => { ${CARD}.scrollIntoView({ block: 'center' }); return true; })()`);
  let prev = null;
  for (let i = 0; i < 20; i++) {
    await sleep(120);
    const b = await ev(`(() => { const c = ${CARD}; const h = c.previousElementSibling; const r = c.getBoundingClientRect(); const t = h ? h.getBoundingClientRect().top : r.top;
      const menu = document.querySelector('.menu'); const m = menu ? menu.getBoundingClientRect() : null;
      return { x: Math.round(r.left), y: Math.round(t), w: Math.round(r.width), h: Math.round(Math.max(r.bottom, m ? m.bottom : 0) - t) }; })()`);
    if (prev && JSON.stringify(prev) === JSON.stringify(b)) break;
    prev = b;
  }
  return { x: Math.max(0, prev.x - pad), y: Math.max(0, prev.y - pad), width: prev.w + pad * 2, height: prev.h + pad * 2 };
}

const THEMES = { light: "one", dark: "rosepine" };
async function mode(m, darkTheme = "rosepine") {
  await api.call("settings.set", { key: "ui.themeName.dark", value: darkTheme });
  await api.call("settings.set", { key: "ui.theme", value: m });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(m)}`), 10_000, `${m} mode`);
  await sleep(900);
}

async function shoot(state, { catppuccin = false } = {}) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: H - 2 });
  const passes = [["light", "one"], ["dark", "rosepine"], ...(catppuccin ? [["dark", "catppuccin"]] : [])];
  for (const [m, theme] of passes) {
    await mode(m, m === "dark" ? theme : "rosepine");
    await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
    await stub();
    const file = `${TAG}-${m}-${theme}-${state}.png`;
    await app.screenshot(path.join(OUT, file), await clipOfCard());
    await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
    console.log(`SHOT ${file}`);
  }
}

const rowSel = (label) => `[...document.querySelectorAll('.engine-account')].find((r) => (r.querySelector('.engine-account-name')?.textContent ?? '') === ${js(label)})`;
/** An action on a row: its own text button where the build has one, else the ⋯ menu's row. */
async function rowAction(label, action) {
  const how = await ev(`(() => { const r = ${rowSel(label)}; if (!r) return "no-row";
    const own = [...r.querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(action)});
    if (own) { own.click(); return "button"; }
    const more = r.querySelector('button[aria-label^="More for"]'); if (!more) return "none"; more.click(); return "menu"; })()`);
  if (how === "menu") {
    await until(() => ev(`!!document.querySelector('.menu [role=menuitem]')`), 5_000, "the row's menu");
    await ev(`(() => { [...document.querySelectorAll('.menu [role=menuitem]')].find((m) => m.textContent.trim().startsWith(${js(action)})).click(); return true; })()`);
  }
  await sleep(400);
  return how;
}

let api;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  // His look, then the one reload that boot needs to read it.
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
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Accounts", permissionMode: "default" });
  await api.call("sessions.send", { id: session.id, text: "Hello.", attachments: [], mentions: [] });
  await sleep(1500);

  // The fake engine keeps the server from asking the CLI's own folder who it is (accounts/probe.ts),
  // so the default account is given the email it would have said; whether it is signed in stays unknown.
  execFileSync("sqlite3", [path.join(app.home, "realm.db"), "UPDATE agent_accounts SET email = 'ada@example.com' WHERE id = 'default-claude';"]);

  // Account 2, signed out: added, and its first sign-in cancelled before it finished.
  await api.call("agents.probe", { force: true }).catch(() => {});
  const { account: second, signIn } = await api.call("accounts.add", { kind: "claude", label: "Account 2" });
  await sleep(500);
  await api.call("agentSignIn.cancel", { id: signIn.id });
  await until(async () => (await api.call("accounts.list", { refresh: true })).accounts.find((a) => a.id === second.id)?.signedIn === false, 20_000, "Account 2 signed out");
  const dir = second.configDir;

  // Settings ▸ Engines ▸ Claude.
  await ev(`(() => { ${STORE}.getState().openSettingsPage("engines"); return true; })()`);
  await until(() => ev(`!!document.querySelector('.sp-engine[data-setting="engine:claude"] .sp-engine-open')`), 15_000, "Claude's tile");
  await ev(`(() => { document.querySelector('.sp-engine[data-setting="engine:claude"] .sp-engine-open').click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.engine-account').length === 2`), 15_000, "two accounts on the card");
  const wall = await ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`);
  row("the wall is drawn behind the page", wall, { wall });

  /* ── two accounts ── */
  await until(() => ev(`/Signed out/.test(${rowSel("Account 2")}.textContent)`), 10_000, "Account 2 reads signed out");
  if (TAG !== "before") {
    const geo = await ev(`(() => { const r = (sel, root) => root.querySelector(sel)?.getBoundingClientRect();
      return [...document.querySelectorAll('.engine-account')].map((li) => ({ row: li.querySelector('.engine-account-row').offsetHeight,
        name: Math.round(r('.engine-account-name', li).top), cap: Math.round(r('.engine-account-cap', li)?.top ?? 0),
        buttons: [...li.querySelectorAll('.engine-account-row > button')].map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()) })); })()`);
    row("each row is two lines, who it is under the name", geo.every((g) => g.cap > g.name), geo);
    row("rows are settings-tall", geo.every((g) => g.row >= 56), geo.map((g) => g.row));
    row("a signed-in row has only its menu; a signed-out row has Sign in and its menu",
      js(geo[0].buttons) === js(["More for Default"]) && js(geo[1].buttons) === js(["Sign in", "More for Account 2"]), geo.map((g) => g.buttons));
  }
  await shoot("two-accounts", { catppuccin: true });

  /* ── menu open ── */
  const how = await ev(`(() => { const more = ${rowSel("Account 2")}.querySelector('button[aria-label^="More for"]'); if (!more) return false; more.click(); return true; })()`);
  if (how) {
    await until(() => ev(`!!document.querySelector('.menu [role=menuitem]')`), 5_000, "Account 2's menu");
    const items = await ev(`[...document.querySelectorAll('.menu [role=menuitem]')].map((m) => m.textContent.trim())`);
    row("Account 2's menu holds Rename and Remove…", js(items) === js(["Rename", "Remove…"]), items);
    await shoot("menu-open");
    await ev(`(() => { ${rowSel("Account 2")}.querySelector('button[aria-label^="More for"]').click(); return true; })()`);
    await sleep(400);
    await ev(`(() => { ${rowSel("Default")}.querySelector('button[aria-label^="More for"]').click(); return true; })()`);
    await until(() => ev(`!!document.querySelector('.menu [role=menuitem]')`), 5_000, "Default's menu");
    const own = await ev(`[...document.querySelectorAll('.menu [role=menuitem]')].map((m) => m.textContent.trim())`);
    row("the default account's menu holds Rename only", js(own) === js(["Rename"]), own);
    await ev(`(() => { ${rowSel("Default")}.querySelector('button[aria-label^="More for"]').click(); return true; })()`);
    await sleep(400);
  } else console.log("SKIP menu-open: this build has no row menu");

  /* ── renaming ── */
  await rowAction("Account 2", "Rename");
  await until(() => ev(`!!document.querySelector('.engine-account-rename')`), 5_000, "the name field");
  await shoot("renaming");
  // Put down unchanged (a blur with the same name saves nothing): an Escape here would also reach the sheet.
  await ev(`(() => { document.querySelector('.engine-account-rename').blur(); return true; })()`);
  await until(() => ev(`!document.querySelector('.engine-account-rename')`), 5_000, "the name field gone");

  /* ── remove confirm ── */
  await rowAction("Account 2", "Remove");
  await until(() => ev(`!!document.querySelector('.engine-account-confirm')`), 5_000, "the remove confirm");
  await shoot("remove-confirm");
  await ev(`(() => { [...document.querySelectorAll('.engine-account-confirm button')].find((b) => b.textContent.trim() === 'Cancel').click(); return true; })()`);
  await until(() => ev(`!document.querySelector('.engine-account-confirm')`), 5_000, "the confirm gone");
  row("Cancel keeps Account 2", await ev(`!!${rowSel("Account 2")}`), {});

  /* ── signing in ── */
  const signInButton = `[...${rowSel("Account 2")}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Sign in')`;
  await ev(`(() => { ${signInButton}.click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.engine-account .account-signin')`), 20_000, "the sign-in steps");
  await until(() => ev(`/in your browser/.test(document.querySelector('.engine-account .account-signin').textContent)`), 20_000, "the browser step");
  if (TAG !== "before") row("no second Sign in beside a sign-in in progress", await ev(`!${signInButton}`), {});
  await shoot("signing-in");
  await ev(`(() => { [...document.querySelectorAll('.engine-account .account-signin button')].find((b) => b.textContent.trim() === 'Cancel').click(); return true; })()`);
  await until(() => ev(`!document.querySelector('.engine-account .account-signin')`), 15_000, "the sign-in cancelled");

  /* ── failed ── */
  fs.writeFileSync(path.join(dir, ".fail"), "");
  await sleep(300);
  await ev(`(() => { ${signInButton}.click(); return true; })()`);
  await until(() => ev(`/didn.t finish/.test(${rowSel("Account 2")}.textContent)`), 20_000, "the failure on the row");
  await shoot("failed");
  fs.rmSync(path.join(dir, ".fail"));

  /* ── signed in ── */
  fs.writeFileSync(path.join(dir, ".email"), "ada.lovelace.analytical-engine@example-research.org");
  fs.writeFileSync(path.join(dir, ".go"), "");
  await ev(`(() => { ${signInButton}.click(); return true; })()`);
  await until(async () => (await api.call("accounts.list", { refresh: true })).accounts.find((a) => a.id === second.id)?.signedIn === true, 20_000, "Account 2 signed in");
  await until(() => ev(`/Signed in/.test(${rowSel("Account 2")}.textContent) && !document.querySelector('.engine-account .account-signin')`), 15_000, "Account 2 reads signed in");
  await shoot("signed-in");

  /* ── a long email at a narrow window ── */
  await until(() => ev(`/analytical-engine/.test(${rowSel("Account 2")}.textContent)`), 15_000, "the long email");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 420, height: H, deviceScaleFactor: 2, mobile: false });
  await sleep(800);
  if (TAG !== "before") {
    const fit = await ev(`(() => { const li = ${rowSel("Account 2")}; const e = li.querySelector('.engine-account-email').getBoundingClientRect();
      const s = li.querySelector('.engine-account-state').getBoundingClientRect(); const more = li.querySelector('.engine-account-more').getBoundingClientRect();
      const el = li.querySelector('.engine-account-email');
      return { emailRight: Math.round(e.right), stateLeft: Math.round(s.left), stateRight: Math.round(s.right), moreLeft: Math.round(more.left), truncated: el.scrollWidth > el.clientWidth,
        card: Math.round(${CARD}.getBoundingClientRect().width) }; })()`);
    row("the long email gives way: truncated, clear of the status and the menu", fit.truncated && fit.emailRight <= fit.stateLeft && fit.stateRight <= fit.moreLeft, fit);
  }
  await shoot("long-email");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await sleep(500);

  /* ── one account ── */
  await api.call("accounts.remove", { id: second.id });
  await until(() => ev(`document.querySelectorAll('.engine-account').length === 1`), 15_000, "one account");
  await shoot("one-account");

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
