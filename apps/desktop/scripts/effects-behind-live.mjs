#!/usr/bin/env node
/**
 * Live check that a space's wallpaper and its dither stay behind the content they sit under
 * (run with: pnpm build && node apps/desktop/scripts/effects-behind-live.mjs)
 *
 * Boots the BUILT app on a scratch home with the scripted agent, so nothing is billed. One session
 * runs a turn with a plan, tool calls and prose, then asks a question, over a gallery wallpaper; a
 * second session is left empty, so its hero picture is under the greeting and the prompter. Then the
 * Library and Settings are opened, over the page's wallpaper; the chat's Documents pane opens beside
 * it with the file the turn wrote. Each surface is captured in both faces, to LIVE_OUT as
 * `<LIVE_TAG>-<face>-<surface>.png`. Judge the pictures: the backdrop layers take no pointer, so no
 * hit test can see them.
 *
 * Ports: REALM_PORT / REALM_DEVTOOLS_PORT (8788 / 9223 by default). It touches only its own scratch
 * home, deletes it at the end, and reaps only what holds its own ports.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-effects-behind-live");
const TAG = process.env.LIVE_TAG ?? "run";
const LOOK = process.env.LIVE_LOOK ?? "webb";
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
fs.mkdirSync(OUT, { recursive: true });

const SCRIPT = [
  { on: "Draft the rollout", emit: [
    { kind: "plan", planId: "rollout", text: "Roll the theme switch out in three steps.", steps: [
      { text: "Store the choice in a column of its own", status: "completed" },
      { text: "Add the toggle to Settings", status: "in_progress" },
      { text: "Follow the Mac until someone picks", status: "pending" },
    ] },
    { kind: "tool", name: "Write", input: { file_path: "notes/rollout.md", content: "# Rollout\n" }, result: "File created successfully at: notes/rollout.md", apply: true },
    { kind: "tool", name: "Bash", input: { command: "pnpm vitest run theme" }, result: "Tests  6 passed (6)" },
    { kind: "text", paceMs: 5, text: "Wrote the rollout down and made the default follow the Mac.\n\n```ts\nexport const theme = \"system\";\n```\n\n| Step | State |\n| --- | --- |\n| Store | Done |\n| Toggle | Next |\n\nThe six theme tests pass, and `pnpm vitest run theme` is the command to rerun them." },
  ] },
  { on: "Ask me first", emit: [
    { kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "Answered", input: { questions: [{ question: "Which channel should the release go to first?", header: "Channel",
      multiSelect: false, options: [{ label: "Beta", description: "The people who asked for early builds" }, { label: "Everyone" }] }] } },
    { kind: "text", text: "Going to the beta channel first." },
  ] },
];

const HELPERS = `globalThis.__live = {
  store() {
    if (globalThis.__liveStore) return globalThis.__liveStore;
    const el = document.querySelector('.panehost') ?? document.querySelector('#root > *'); if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let f = key ? el[key] : null; f; f = f.return) { const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function') { const st = v.getState(); if (st && 'activeProfileId' in st && 'view' in st) { globalThis.__liveStore = v; return v; } } }
    return null;
  },
  st() { return __live.store().getState(); },
};
true`;

/** The renderer over http, as the paint worklet needs (file:// refuses it). */
function serveRenderer() {
  const root = path.join(desktopRoot, "out/renderer");
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".wasm": "application/wasm", ".json": "application/json", ".mp4": "video/mp4" };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const file = path.join(root, rel === "/" ? "index.html" : rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end(); return; }
    res.setHeader("content-type", types[path.extname(file)] ?? "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

const evalIn = (page, expr) => page.eval(expr);

async function setTheme(page, mode) {
  await evalIn(page, `(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
  await until(() => evalIn(page, `!!document.querySelector(".palette input")`), 5000, "the palette");
  const label = `Theme: ${mode[0].toUpperCase()}${mode.slice(1)}`;
  await evalIn(page, `(() => { const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(label)});
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await until(() => evalIn(page, `(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${JSON.stringify(label)});
    if (!hit) return null; hit.click(); return true; })()`), 4000, label);
  await until(() => evalIn(page, `document.documentElement.getAttribute("data-mode") === ${JSON.stringify(mode)}`), 4000, `mode ${mode}`);
  await sleep(1200);
}

async function openPage(page, re) {
  await evalIn(page, `(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true }));
    for (let i = 0; i < 40 && !document.querySelector(".palette-list"); i++) await new Promise((r) => setTimeout(r, 25));
    const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(re)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));
    const open = [...document.querySelectorAll(".palette-list [role=option]")].find((b) => new RegExp(${JSON.stringify(re)}, "i").test(b.textContent));
    if (!open) throw new Error("no palette entry: " + ${JSON.stringify(re)});
    open.click(); return true; })()`);
  await sleep(1500);
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const user = fs.mkdtempSync(path.join(os.tmpdir(), "realm-effects-behind-user-"));
const script = path.join(user, "script.json");
fs.writeFileSync(script, JSON.stringify(SCRIPT));
const renderer = await serveRenderer();
const app = await launchLiveApp({
  name: "effects-behind", inspect: true, rendererUrl: `http://127.0.0.1:${renderer.address().port}/`, args: UNTHROTTLED, timeoutMs: 120_000,
  env: {
    HOME: user, REALM_LAYA_VENV: path.join(user, "laya-venv"), REALM_LAYA_HF_HOME: path.join(user, "laya-hf"),
    REALM_PORT: process.env.REALM_PORT ?? "8788", REALM_DEVTOOLS_PORT: process.env.REALM_DEVTOOLS_PORT ?? "9223",
    REALM_FAKE_SCRIPT: script, REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1",
  },
});
let api = null;
try {
  const { page } = app;
  await until(() => page.eval(`document.readyState === "complete" && !!document.querySelector("#root > *")`), 60_000, "the first load");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.main.eval(`(() => { const w = require("electron").BrowserWindow.getAllWindows().find((x) => x.isResizable()); w.setContentSize(1440, 900); return true; })()`);
  await until(() => page.eval(`!!document.querySelector('.onboarding') || !!document.querySelector('.composer')`), 60_000, "onboarding or a composer");
  await page.eval(HELPERS);
  if (await page.eval(`!!document.querySelector('.onboarding')`)) {
    await page.eval(`(async () => { await __live.st().completeOnboarding({ name: "Realm", agentKind: "fake", folder: null, icon: "folder", color: "#4f8cf5" }); return true; })()`);
  }
  await until(() => page.eval(`!!document.querySelector('.composer')`), 60_000, "a composer");
  await page.eval(HELPERS);
  // Keep the window counting as in front and awake, so nothing is held for a quiet window.
  await page.eval(`(() => { const r = document.documentElement; const strip = () => { for (const a of ['data-quiet', 'data-window-inactive', 'data-window-covered']) if (r.hasAttribute(a)) r.removeAttribute(a); };
    strip(); new MutationObserver(strip).observe(r, { attributes: true }); return true; })()`);
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const space = { id: await page.eval(`__live.st().activeSpaceId`) };
  const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Theme rollout", permissionMode: "default" });
  const blank = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Empty session" });
  const chat = { id: made.session.id, itemId: made.itemId };
  const empty = { id: blank.session.id, itemId: blank.itemId };
  const S = (expr) => page.eval(`(async () => { const s = __live.st(); ${expr}; return true; })()`);
  await S(`await s.setBackground(${JSON.stringify(LOOK)}); await s.setBackgroundMotion(false)`);
  await S(`await s.refreshItems(${JSON.stringify(space.id)}); await s.refreshSessions(${JSON.stringify(space.id)})`);
  for (const text of ["Draft the rollout", "Ask me first"]) {
    await api.call("sessions.send", { id: chat.id, text, attachments: [], mentions: [] });
    await sleep(2500);
  }

  for (const mode of ["light", "dark"]) {
    await setTheme(page, mode);
    const shots = [
      ["chat", async () => { await S(`await s.openItem(${JSON.stringify(chat.itemId)})`); }],
      ["empty", async () => { await S(`await s.openItem(${JSON.stringify(empty.itemId)})`); }],
      ["library", async () => { await openPage(page, "Library"); }],
      ["settings", async () => { await S(`s.openSettingsPage("appearance")`); }],
    ];
    for (const [surface, go] of shots) {
      try { await go(); } catch (err) { console.log(`SKIP ${mode} ${surface}: ${err.message}`); continue; }
      await sleep(2500);
      const file = path.join(OUT, `${TAG}-${mode}-${surface}.png`);
      await app.screenshot(file);
      console.log(`${mode} ${surface} -> ${file}`);
    }
  }
} catch (err) {
  await app.screenshot(path.join(OUT, `${TAG}-error.png`)).catch(() => {});
  console.log("DOM:", await app.page.eval(`document.body.innerText.slice(0, 600)`).catch(() => ""));
  throw err;
} finally {
  api?.close();
  await app.stop();
  renderer.close();
  fs.rmSync(user, { recursive: true, force: true });
}
