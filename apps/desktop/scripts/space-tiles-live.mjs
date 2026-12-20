/**
 * Live check and captures for a space's tile on every surface that names a space.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/space-tiles-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, so
 * nothing is billed. "Atlas" is a glyph space (a rocket on a strong blue) and "Orbit" a picture space
 * (LIVE_PICTURE, or the app's own icon, on white, the colour that made the prompter chip's ring). Each
 * has a session whose reply names a file in a realm-file fence, so a file card carries the space's label. In One light,
 * Rosé Pine dark and Catppuccin dark it shoots, for each space, the sidebar's title and rail, the file
 * card, the prompter's workspace chip and the approval card's head, each with a 3x crop of the tile,
 * and measures the tile from the page. In Rosé Pine it also shoots the space page, the profile page,
 * the Library, Connections and the media viewer's crumb.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-space-tiles-live");
const TAG = process.env.LIVE_TAG ?? "after";
const STRICT = TAG !== "before";
const PICTURE = process.env.LIVE_PICTURE ?? path.resolve(import.meta.dirname, "../src/renderer/src/assets/app-icons/default.png");
fs.mkdirSync(OUT, { recursive: true });

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-sptiles-script-"));
const FILE = path.join(scratchDir, "report.pdf");
fs.writeFileSync(FILE, Buffer.alloc(580_000));
const reply = { kind: "text", text: `The report is written.\n\n\`\`\`realm-file\n${FILE}\n\`\`\`\n` };
const SCRIPT = [
  { on: "ST card", emit: [reply] },
  { on: "ST ask", emit: [{ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm test" }, result: "ok" }] },
];

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && STRICT) process.exitCode = 1;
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

const scriptFile = path.join(scratchDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-sptiles-home-"));

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "sptiles", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

const ground = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
const unground = () => ev(`(() => { document.documentElement.style.background = ""; return true; })()`);

async function shot(name, clip, scale = 1) {
  if (!clip) { row(`${name}: something to shoot`, false, {}); return; }
  await ground();
  await stub();
  const file = path.join(OUT, `${TAG}-${name}.png`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale } });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  await unground();
  console.log(`SHOT ${file}`);
}

const rectOf = (sel, pad = 0) => ev(`(() => { const e = ${sel}; if (!e) return null; const r = e.getBoundingClientRect();
  if (!r.width) return null;
  return { x: Math.max(0, r.x - ${pad}), y: Math.max(0, r.y - ${pad}), width: r.width + 2 * ${pad}, height: r.height + 2 * ${pad} }; })()`);

/* Each surface's tile, by the class the build in front of it draws it with (before: its own; after:
   .space-tile-mark), so one harness reads both builds. */
const vis = (q) => `[...document.querySelectorAll(${JSON.stringify(q)})].find((e) => e.getBoundingClientRect().width > 0)`;
const TILE = {
  sidebar: vis(".sb-space-title :is(.sb-space-icon, .space-tile-mark)"),
  rail: (name) => vis(`.rail-space[aria-label^="${name}"] :is(.rail-space-tile, .space-tile-mark)`),
  card: vis(".fc .spc > :first-child"),
  chip: vis(".composer-understrip :is(.composer-space-mark, .space-tile-mark)"),
  approval: vis("section.ap .ap-head :is(.space-tile, .space-tile-mark)"),
  spacePage: vis(".page-head :is(.sf-tile, .space-tile-mark)"),
  profileRow: (name) => `[...document.querySelectorAll("button")].find((b) => b.textContent.startsWith("${name}") && /session/.test(b.textContent))?.querySelector(":is(.sf-tile, .space-tile-mark)")`,
  library: (name) => `[...document.querySelectorAll(".library-sidebar .sb-row")].find((r) => r.textContent.includes("${name}"))?.querySelector(":is(.space-tile, .space-tile-mark)")`,
  connections: vis(".cx-side :is(.space-tile, .space-tile-mark)"),
  viewer: vis(".media-viewer-crumb > :first-child"),
};

const measure = (sel) => ev(`(() => {
  const t = ${sel}; if (!t) return null;
  const px = (v) => Math.round(v * 100) / 100;
  const box = (r) => [px(r.left), px(r.top), px(r.width), px(r.height)];
  const cs = getComputedStyle(t);
  const img = t.querySelector("img");
  const svg = t.querySelector("svg");
  return { cls: t.className, size: box(t.getBoundingClientRect()), radius: cs.borderTopLeftRadius, cornerShape: cs.getPropertyValue("corner-shape"),
    background: cs.backgroundColor, transition: cs.transitionProperty + " " + cs.transitionDuration,
    img: img ? { box: box(img.getBoundingClientRect()), edgeToEdge: JSON.stringify(box(img.getBoundingClientRect())) === JSON.stringify(box(t.getBoundingClientRect())) } : null,
    glyph: svg ? { drawing: [...svg.innerHTML].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36), size: svg.getAttribute("width"), fill: getComputedStyle(svg).color } : null,
    text: img || svg ? null : t.textContent };
})()`);

async function tileShots(L, surface, sel, clipSel, pad = 12) {
  const m = await measure(sel);
  row(`${L} ${surface}: tile`, !!m, m);
  await shot(`${L}-${surface}`, await rectOf(clipSel, pad));
  await shot(`${L}-${surface}-3x`, await rectOf(sel, 4), 3);
  return m;
}

/** Re-applied after every reload, per the capture recipe. */
async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });

  const atlas = (await api.call("spaces.list", {}))[0];
  await api.call("spaces.update", { id: atlas.id, color: "#1a9fe0", icon: "rocket" });
  const orbit = await api.call("spaces.create", { profileId: atlas.profileId, name: "Orbit", icon: "cube", color: "#ffffff" });
  const asset = await api.call("iconAssets.upload", { profileId: atlas.profileId, path: PICTURE });
  await api.call("spaces.update", { id: orbit.id, icon: `asset:${asset.id}` });
  const spaces = await api.call("spaces.list", {});
  console.log("SPACES", JSON.stringify(spaces.map((s) => ({ name: s.name, icon: s.icon, color: s.color }))));

  const SPACES = [{ key: "glyph", name: "Atlas", id: atlas.id }, { key: "picture", name: "Orbit", id: orbit.id }];
  for (const s of SPACES) {
    const { session } = await api.call("sessions.create", { spaceId: s.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: "Write the report" });
    await api.call("sessions.send", { id: session.id, text: "ST card", attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, `${s.name} reply`);
    s.session = session.id;
  }

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after reload");
  await emulate();
  await ev(`window.realm?.motion?.set?.("off")`).catch(() => {});

  const front = async (s) => {
    await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
    await ev(`(async () => { await ${STORE}.getState().selectSpace(${JSON.stringify(s.id)}); return true; })()`);
    await until(() => ev(`document.querySelector(".sb-space-title")?.textContent.includes(${JSON.stringify(s.name)})`), 10_000, `${s.name} selected`);
    await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes("Write the report"));
      r?.click(); return !!r; })()`), 10_000, `${s.name} row`);
    await until(() => ev(`!!(${vis(".fc .spc")})`), 20_000, `${s.name}'s file card`).catch(async (e) => {
      console.log("FRONT", await ev(`document.querySelector(".transcript")?.innerText.slice(0, 400) ?? "no transcript"`));
      throw e;
    });
    await sleep(600);
  };

  async function ask(s) {
    const { session } = await api.call("sessions.create", { spaceId: s.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: "Run the tests" });
    await api.call("sessions.send", { id: session.id, text: "ST ask", attachments: [], mentions: [] });
    const request = await until(async () => {
      const events = await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 2_000 });
      return events.find((e) => e.event.type === "permission_request")?.event.payload;
    }, 30_000, `${s.name} asks`);
    await until(() => ev(`!!document.querySelector("section.ap .ap-head")`), 15_000, `${s.name} on the card`);
    await ev(`(() => { ${STORE}.getState().openSession(${JSON.stringify(s.session)}); return true; })()`);
    await sleep(800);
    return { id: session.id, requestId: request.requestId };
  }

  const PASSES = [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]];
  for (const [mode, theme] of PASSES) {
    if (mode === "dark") await api.call("settings.set", { key: "ui.themeName.dark", value: theme });
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    if (mode === "dark") await until(() => ev(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 10_000, theme).catch(() => {});
    await sleep(1000);
    const L = `${mode}-${theme}`;

    for (const s of SPACES) {
      await front(s);
      const K = `${L}-${s.key}`;
      await tileShots(K, "sidebar", TILE.sidebar, vis(".sb-space-title"), 6);
      await tileShots(K, "rail", TILE.rail(s.name), `document.querySelector(".rail-spaces")`, 6);
      await tileShots(K, "card", TILE.card, vis(".fc"), 8);
      await tileShots(K, "chip", TILE.chip, vis(".composer-understrip"), 8);
      const req = await ask(s);
      await tileShots(K, "approval", TILE.approval, `document.querySelector("section.ap .ap-head")`, 8);
      await api.call("sessions.respondPermission", { id: req.id, requestId: req.requestId, decision: "deny" });
      await until(() => ev(`!document.querySelector("section.ap .ap-head")`), 10_000, "card gone");
    }

    if (theme !== "rosepine") continue;
    for (const s of SPACES) {
      const K = `${L}-${s.key}`;
      await front(s);
      // The media viewer's crumb, over the space's own session.
      await ev(`(() => { ${STORE}.getState().openViewer({ files: [{ path: ${JSON.stringify(PICTURE)}, mime: "image/png" }], sessionId: ${JSON.stringify(s.session)}, spaceId: ${JSON.stringify(s.id)} }); return true; })()`);
      await until(() => ev(`!!(${TILE.viewer})`), 10_000, "viewer crumb").catch(() => {});
      await sleep(500);
      await tileShots(K, "viewer", TILE.viewer, `document.querySelector(".media-viewer-crumb")`, 8);
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await ev(`(() => { const st = ${STORE}.getState(); st.closeViewer?.(); return true; })()`).catch(() => {});
      await sleep(400);
      // The space's own page.
      await ev(`(() => { ${STORE}.getState().openSpacePage(${JSON.stringify(s.id)}, "general"); return true; })()`);
      await until(() => ev(`!!(${TILE.spacePage})`), 10_000, "space page").catch(() => {});
      await sleep(500);
      await tileShots(K, "spacepage", TILE.spacePage, `document.querySelector(".page-head")`, 8);
      // Connections, seen from this space.
      await ev(`(() => { ${STORE}.getState().openDestinationPage("connections-page"); return true; })()`);
      await until(() => ev(`!!(${TILE.connections})`), 10_000, "connections").catch(() => {});
      await sleep(500);
      await tileShots(K, "connections", TILE.connections, `[...document.querySelectorAll(".cx-side .sb-row")].find((r) => r.querySelector(":is(.space-tile, .space-tile-mark)"))`, 8);
    }
    await ev(`(() => { ${STORE}.getState().openProfilePage("general"); return true; })()`);
    await until(() => ev(`!!(${TILE.profileRow("Orbit")})`), 10_000, "profile page").catch(() => {});
    await sleep(500);
    for (const s of SPACES) await tileShots(`${L}-${s.key}`, "profile", TILE.profileRow(s.name), TILE.profileRow(s.name).replace(/\?\.querySelector\(.*$/, ""), 6);
    await ev(`(() => { ${STORE}.getState().openDestinationPage("library-page"); return true; })()`);
    await until(() => ev(`!!(${TILE.library("Orbit")})`), 10_000, "library").catch(() => {});
    await sleep(500);
    for (const s of SPACES) await tileShots(`${L}-${s.key}`, "library", TILE.library(s.name), TILE.library(s.name).replace(/\?\.querySelector\(.*$/, ""), 6);
    await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scratchDir, { recursive: true, force: true });
}
