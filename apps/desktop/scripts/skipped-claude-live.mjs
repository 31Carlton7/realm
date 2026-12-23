/**
 * Live check and captures for the notice Settings ▸ Engines ▸ Claude gives when Realm passed over a
 * `claude` on PATH older than CLAUDE_MIN_VERSION and runs its own copy instead.
 *
 *   pnpm build && node apps/desktop/scripts/skipped-claude-live.mjs
 *
 * Boots the BUILT app quietly on a scratch home and a scratch HOME. Claude is NOT stood in for by the
 * fake (its probe would answer "fake" and never pass anything over): the real probe runs, finds the
 * stub `claude` first on PATH, reads `2.1.300 (Claude Code)` from it and falls back to the copy the
 * Agent SDK carries, which is only ever asked `--version` and `auth status`. No turn runs on Claude;
 * the session that puts the wall behind the page is on Codex's stand-in. ANTHROPIC_API_KEY is a
 * dummy so the carried copy reads as signed in without the keychain.
 *
 * One launch; between states the stub is moved and the probe forced again:
 *
 *   skipped-brew     a Homebrew-laid-out stub (`bin/claude` → `Cellar/claude-code/2.1.300/bin/claude`)
 *   tile             the Engines grid in the same state: Claude's tile unchanged, green Ready dot
 *   skipped-unknown  a stub at an unattributed path: the notice, no command
 *   skipped-nvm      a stub where nvm puts a global npm install (`~/.nvm/versions/node/<v>/bin/claude`
 *                    → `../lib/node_modules/@anthropic-ai/claude-code/cli.js`): npm's command, and
 *                    the longest real path, kept to two lines inside the sheet
 *   control          no `claude` on PATH: the plain sheet
 *
 * Each in One light and Rosé Pine dark. Renderer over http for the squircle worklet. Captures and
 * results.json go to LIVE_OUT_DIR / LIVE_OUT, named <tag>-<light|dark>-<theme>-<state>[-health].png.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, desktopRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-skipped-claude-live");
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

/* The scratch HOME sits under the account's home folder rather than the temp folder, so the path the
   sheet prints goes through the same `~` shortening a real `~/...` install would. Its name is kept
   short because it lengthens every path shown by that much. It is removed after. */
const fakeHome = fs.mkdtempSync(path.join(os.homedir(), "a"));
const BREW = path.join(fakeHome, "homebrew");
const BREW_BIN = path.join(BREW, "bin");
const KEG = path.join(BREW, "Cellar", "claude-code", "2.1.300", "bin");
const OTHER_BIN = path.join(fakeHome, "Developer", "toolchains", "claude-code-legacy", "bin");
const NVM_NODE = path.join(fakeHome, ".nvm", "versions", "node", "v24.11.1");
const NVM_BIN = path.join(NVM_NODE, "bin");
const NPM_PACKAGE = path.join(NVM_NODE, "lib", "node_modules", "@anthropic-ai", "claude-code");
for (const d of [BREW_BIN, KEG, OTHER_BIN, NVM_BIN, NPM_PACKAGE]) fs.mkdirSync(d, { recursive: true });
const STUB = `#!/bin/bash
case "$1" in
  --version) echo "2.1.300 (Claude Code)";;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai","email":"ada@example.com"}';;
  *) exit 1;;
esac
`;
const kegClaude = path.join(KEG, "claude");
fs.writeFileSync(kegClaude, STUB, { mode: 0o755 });
fs.writeFileSync(path.join(NPM_PACKAGE, "cli.js"), STUB, { mode: 0o755 });
const brewLink = path.join(BREW_BIN, "claude");
const otherClaude = path.join(OTHER_BIN, "claude");
const nvmLink = path.join(NVM_BIN, "claude");
const layout = (state) => {
  for (const f of [brewLink, otherClaude, nvmLink]) fs.rmSync(f, { force: true });
  if (state === "brew") fs.symlinkSync("../Cellar/claude-code/2.1.300/bin/claude", brewLink);
  if (state === "unknown") fs.writeFileSync(otherClaude, STUB, { mode: 0o755 });
  if (state === "nvm") fs.symlinkSync("../lib/node_modules/@anthropic-ai/claude-code/cli.js", nvmLink);
};
layout("brew");

const W = 1440, H = 1100;
const app = await launchLiveApp({
  name: `skipped-claude-${TAG}`, inspect: true, timeoutMs: 60_000, rendererUrl,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: {
    HOME: fakeHome, SHELL: "/usr/bin/false", PATH: `${NVM_BIN}:${BREW_BIN}:${OTHER_BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
    REALM_CLAUDE_BIN: "", ANTHROPIC_API_KEY: "sk-ant-live-check-stub", REALM_FAKE_STANDS_IN: "codex", REALM_HTML_MENUS: "1",
  },
});
console.log("PORTS", JSON.stringify({ ...app.ports, renderer: web.address().port }));
console.log("STUBS", JSON.stringify({ brewLink, otherClaude, nvmLink }));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const mail = (m) => /@example\\.(com|org)$/.test(m) ? m : "ada@example.com";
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

const SHEET = `document.querySelector('[role=dialog].sheet')`;
const HEALTH = `[...document.querySelectorAll('[role=dialog].sheet .sp-sub')].find((s) => s.textContent.trim() === 'Health')?.nextElementSibling`;

async function settled(expr) {
  let prev = null;
  for (let i = 0; i < 20; i++) {
    await sleep(120);
    const b = await ev(expr);
    if (prev && js(prev) === js(b)) return b;
    prev = b;
  }
  return prev;
}
const clipOf = async (expr, pad) => {
  const b = await settled(`(() => { const r = (${expr}).getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })()`);
  return { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.w + pad * 2, height: b.h + pad * 2 };
};
const healthClip = async () => {
  const b = await settled(`(() => { const c = ${HEALTH}; const h = c.previousElementSibling.getBoundingClientRect(); const r = c.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(h.top), w: Math.round(r.width), h: Math.round(r.bottom - h.top) }; })()`);
  return { x: b.x - 24, y: b.y - 20, width: b.w + 48, height: b.h + 40 };
};
const gridClip = () => clipOf(`document.querySelector('.sp-engines')`, 24);

async function mode(m) {
  await api.call("settings.set", { key: "ui.themeName.dark", value: "rosepine" });
  await api.call("settings.set", { key: "ui.theme", value: m });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(m)}`), 10_000, `${m} mode`);
  await sleep(900);
}

/** The sheet whole, and its Health card close, in both themes; `grid` shoots the tiles instead. */
async function shoot(state, { grid = false } = {}) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: H - 2 });
  for (const [m, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await mode(m);
    await stub();
    if (grid) {
      await ev(`(() => { document.querySelector('.sp-engines').scrollIntoView({ block: 'center' }); return true; })()`);
      const file = `${TAG}-${m}-${theme}-${state}.png`;
      await app.screenshot(path.join(OUT, file), await gridClip());
      console.log(`SHOT ${file}`);
      continue;
    }
    await ev(`(() => { ${SHEET}.querySelector('.sheet-body').scrollTop = 0; return true; })()`);
    const whole = `${TAG}-${m}-${theme}-${state}.png`;
    await app.screenshot(path.join(OUT, whole), await clipOf(SHEET, 32));
    await ev(`(() => { (${HEALTH}).scrollIntoView({ block: 'center' }); return true; })()`);
    const close = `${TAG}-${m}-${theme}-${state}-health.png`;
    await app.screenshot(path.join(OUT, close), await healthClip());
    console.log(`SHOT ${whole} ${close}`);
  }
}

/** Probe again with the caches bypassed, as the sheet's Check again does, and wait for the store. */
async function recheck(wantSkipped) {
  await api.call("agents.probe", { force: true }).catch(() => {});
  await ev(`(() => { const s = ${STORE}.getState(); s.probeAgents(true); s.refreshCliStatus(true); return true; })()`);
  await until(() => ev(`(() => { const c = (${STORE}.getState().cliStatus ?? []).find?.((x) => x.kind === 'claude'); return !!c && !!c.skipped === ${wantSkipped}; })()`),
    30_000, `Claude's cli status with skipped=${wantSkipped}`).catch(async (e) => {
    console.log("CLISTATUS", js(await ev(`(() => { const s = ${STORE}.getState(); return { cli: s.cliStatus, probe: s.agentProbe }; })()`)));
    throw e;
  });
  await sleep(600);
}

const openSheet = async () => {
  await ev(`(() => { ${STORE}.getState().openSettingsPage("engines"); return true; })()`);
  await until(() => ev(`!!document.querySelector('.sp-engine[data-setting="engine:claude"] .sp-engine-open')`), 20_000, "Claude's tile");
  if (await ev(`!!${SHEET}`)) return;
  await ev(`(() => { document.querySelector('.sp-engine[data-setting="engine:claude"] .sp-engine-open').click(); return true; })()`);
  await until(() => ev(`!!${SHEET} && !!(${HEALTH})`), 15_000, "Claude's sheet");
  await sleep(500);
};
const closeSheet = async () => {
  await ev(`(() => { ${SHEET}?.querySelector('[aria-label="Close"]')?.click(); return true; })()`);
  await until(() => ev(`!${SHEET}`), 5_000, "the sheet closed");
};

/** What the sheet says and how its Health card is laid out. */
const readSheet = () => ev(`(() => {
  const sheet = ${SHEET}; const card = ${HEALTH};
  const style = (e) => { if (!e) return null; const c = getComputedStyle(e); return { cls: e.className, color: c.color, size: c.fontSize, line: c.lineHeight, weight: c.fontWeight }; };
  const rect = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
  const hints = [...card.querySelectorAll(':scope > .settings-hint')];
  const otherHints = [...sheet.querySelectorAll('.settings-hint')].filter((h) => !card.contains(h));
  const cmd = card.querySelector(':scope > .install-cmd');
  const line = card.querySelector(':scope > .sp-engine-line');
  /* Text only: an icon button's glyph box can be wider than the button without anything showing past it. */
  const holdsText = (e) => !e.closest('button, svg') && [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue.trim());
  const over = [...sheet.querySelectorAll('*')].filter((e) => holdsText(e) && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1
    && !['auto', 'scroll'].includes(getComputedStyle(e).overflowX))
    .map((e) => ({ cls: e.className, sw: e.scrollWidth, cw: e.clientWidth }));
  const sr = sheet.getBoundingClientRect(); const cr = card.getBoundingClientRect();
  /* Lines two ways: the paragraph's height over its line-height, and the distinct line boxes its text
     lays out in (rects whose bottoms sit within a few px are one line, as inline code sits a px off). */
  const lines = (h) => {
    const byHeight = Math.round(h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight));
    const range = document.createRange(); range.selectNodeContents(h);
    const bottoms = [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.bottom).sort((a, b) => a - b);
    const byRects = bottoms.filter((b, i) => i === 0 || b - bottoms[i - 1] > 4).length;
    return { byHeight, byRects };
  };
  const widths = (e) => e && { scrollWidth: e.scrollWidth, clientWidth: e.clientWidth };
  const outside = [...card.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > cr.right + 0.5 || r.left < cr.left - 0.5); }).map((e) => e.className || e.tagName);
  return {
    sheetWidth: Math.round(sr.width),
    dot: sheet.querySelector('.sp-engine-sum .sp-dot')?.dataset.state ?? null,
    state: sheet.querySelector('.sp-engine-sum .st')?.textContent.trim() ?? null,
    facts: sheet.querySelector('.sp-engine-sum .facts')?.textContent ?? null,
    status: line?.querySelector('.txt')?.textContent ?? null,
    hints: hints.map((h) => h.textContent), hintStyle: hints.map(style), hintRects: hints.map(rect),
    hintLines: hints.map(lines), hintWidths: hints.map(widths), cardWidths: widths(card),
    hintCode: hints.map((h) => [...h.querySelectorAll('code')].map((c) => c.textContent)),
    otherHintStyle: otherHints.map(style),
    command: cmd?.querySelector('code')?.textContent ?? null, commandRect: rect(cmd), lineRect: rect(line),
    cardRect: rect(card), cardPad: card ? getComputedStyle(card).padding : null, cardGap: card ? getComputedStyle(card).rowGap : null,
    overflow: over, outside,
    subs: [...sheet.querySelectorAll('.sp-sub')].map((s) => s.textContent.trim()),
  };
})()`);

const NOTICE = (p, v) => `Update the claude at ${p} from ${v} to 2.1.326 or newer, then Check again.`;
const FACTS = /^v\d+\.\d+\.\d+ \(Realm's own copy\) · Signed in$/;
const tilde = (p) => p.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");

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

  // A begun session, so the wall is behind the pages: on Codex's stand-in, never on Claude.
  const [space] = await api.call("spaces.list", {});
  try {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "codex", model: null, title: "Engines", permissionMode: "default" });
    await api.call("sessions.send", { id: session.id, text: "Hello.", attachments: [], mentions: [] });
  } catch (e) { console.log("NO-WALL", String(e)); }
  await sleep(1500);

  /* ── skipped-brew ── */
  await recheck(true);
  await openSheet();
  let s = await readSheet();
  console.log("SHEET brew", js(s));
  const brewPath = tilde(brewLink);
  row("brew: facts read 'v<ours> (Realm's own copy) · Signed in'", FACTS.test(s.facts ?? ""), s.facts);
  row("brew: one notice naming the PATH copy and the floor", s.hints.length === 1 && s.hints[0] === NOTICE(brewPath, "2.1.300"), s.hints);
  row("brew: the path starts with ~", (s.hintCode[0]?.[1] ?? "").startsWith("~/"), s.hintCode[0]);
  row("brew: the command is brew's", s.command === "brew upgrade claude-code", s.command);
  row("brew: still Ready, green dot, no amber", s.dot === "ready" && s.state === "Ready", { dot: s.dot, state: s.state });
  row("brew: hints share the sheet's hint style", s.hintStyle.every((h) => h.cls === "settings-hint") && new Set(s.hintStyle.map((h) => `${h.color}|${h.size}|${h.line}`)).size === 1
    && s.otherHintStyle.every((o) => `${o.color}|${o.size}|${o.line}` === `${s.hintStyle[0].color}|${s.hintStyle[0].size}|${s.hintStyle[0].line}`), { hints: s.hintStyle, others: s.otherHintStyle });
  row("brew: nothing overflows the 480 px sheet", s.sheetWidth <= 480 && s.overflow.length === 0 && s.outside.length === 0, { width: s.sheetWidth, overflow: s.overflow, outside: s.outside });
  row("brew: order is status line, notice, command", s.lineRect.bottom <= s.hintRects[0].top && s.hintRects[0].bottom <= s.commandRect.top,
    { line: s.lineRect, hints: s.hintRects, command: s.commandRect, pad: s.cardPad, gap: s.cardGap });
  await shoot("skipped-brew");

  /* ── tile ── */
  await closeSheet();
  const tile = await ev(`(() => { const t = document.querySelector('.sp-engine[data-setting="engine:claude"]');
    return { state: t.dataset.state, dot: t.querySelector('.sp-dot').dataset.state, dotColor: getComputedStyle(t.querySelector('.sp-dot')).backgroundColor,
      text: t.querySelector('.st').textContent, badge: !!t.querySelector('.sp-badge'), label: t.getAttribute('aria-label') }; })()`);
  console.log("TILE", js(tile));
  row("tile: Claude's tile is Ready with the green dot and no badge", tile.state === "ready" && tile.dot === "ready" && !tile.badge, tile);
  await shoot("tile", { grid: true });

  /* ── skipped-unknown ── */
  layout("unknown");
  await recheck(true);
  await until(async () => (await ev(`(${STORE}.getState().cliStatus ?? []).find((x) => x.kind === 'claude')?.skipped?.binPath ?? ''`)) === otherClaude, 20_000, "the unattributed stub");
  await openSheet();
  s = await readSheet();
  console.log("SHEET unknown", js(s));
  row("unknown: facts read 'v<ours> (Realm's own copy) · Signed in'", FACTS.test(s.facts ?? ""), s.facts);
  row("unknown: one notice naming the PATH copy", s.hints.length === 1 && s.hints[0] === NOTICE(tilde(otherClaude), "2.1.300"), s.hints);
  row("unknown: no command", s.command === null, s.command);
  row("unknown: still Ready", s.dot === "ready", s.dot);
  row("unknown: the long path stays inside the card", s.overflow.length === 0 && s.outside.length === 0, { overflow: s.overflow, outside: s.outside, rects: s.hintRects });
  await shoot("skipped-unknown");

  /* ── skipped-nvm ── */
  await closeSheet();
  layout("nvm");
  await recheck(true);
  await until(async () => (await ev(`(${STORE}.getState().cliStatus ?? []).find((x) => x.kind === 'claude')?.skipped?.binPath ?? ''`)) === nvmLink, 20_000, "the nvm stub");
  await openSheet();
  s = await readSheet();
  console.log("SHEET nvm", js(s));
  const nvmPath = tilde(nvmLink);
  console.log("NVM-PATH", js({ shown: nvmPath, real: "~/.nvm/versions/node/v24.11.1/bin/claude", longerBy: nvmPath.length - "~/.nvm/versions/node/v24.11.1/bin/claude".length }));
  row("nvm: facts read 'v<ours> (Realm's own copy) · Signed in'", FACTS.test(s.facts ?? ""), s.facts);
  row("nvm: one notice naming the nvm copy", s.hints.length === 1 && s.hints[0] === NOTICE(nvmPath, "2.1.300"), s.hints);
  row("nvm: the path is ~/…/.nvm/versions/node/v24.11.1/bin/claude", /^~\/[^/]+\/\.nvm\/versions\/node\/v24\.11\.1\/bin\/claude$/.test(s.hintCode[0]?.[1] ?? ""), s.hintCode[0]);
  row("nvm: the command is npm's", s.command === "npm install -g @anthropic-ai/claude-code@latest", s.command);
  row("nvm: still Ready", s.dot === "ready", s.dot);
  row("nvm: the notice is at most two lines", (s.hintLines[0]?.byHeight ?? 99) <= 2 && (s.hintLines[0]?.byRects ?? 99) <= 2, s.hintLines[0]);
  row("nvm: neither the notice nor the card scrolls sideways", s.hintWidths[0].scrollWidth <= s.hintWidths[0].clientWidth && s.cardWidths.scrollWidth <= s.cardWidths.clientWidth,
    { hint: s.hintWidths[0], card: s.cardWidths });
  row("nvm: nothing overflows the 480 px sheet", s.sheetWidth <= 480 && s.overflow.length === 0 && s.outside.length === 0, { width: s.sheetWidth, overflow: s.overflow, outside: s.outside });
  await shoot("skipped-nvm");

  /* ── control ── */
  await closeSheet();
  layout("none");
  await recheck(false);
  await openSheet();
  s = await readSheet();
  console.log("SHEET control", js(s));
  row("control: no notice, no command, plain facts", s.hints.length === 0 && s.command === null && !/own copy/.test(s.facts ?? ""), { facts: s.facts, hints: s.hints, command: s.command });
  await shoot("control");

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
