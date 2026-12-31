/**
 * Live check and captures for the cards that stand on a wall, a reply's files as one card, and the
 * viewer's "Refresh for latest".
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/wall-cards-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent. One reply names a PDF and two
 * pictures in a realm-file fence, then a second PDF in a second fence. In the owner's Atomize over Sky
 * Canyon (a dithered wall) at pane translucency 0, and in One light, it captures the reply, Settings ▸
 * Usage and the media viewer, and writes rows that fail when the reply's files are not one card, when
 * that card or a Usage card has no hairline in `--card-edge`, when a file row has no Open with its
 * chevron, when a picture rewritten on disk changes the viewer by itself, when no "Refresh for latest"
 * pill comes, when its press does not show the new picture, or when its × does not put it away. Run on a
 * build from before the change, the same rows say what that build drew.
 *
 * The part "messages" reads your own messages in a session, over Ridges, Sky Canyon and no wallpaper: it
 * fails when a bubble has no hairline, when the hairline changes the bubble's size, when dark over a
 * picture wears the card's fainter line, when a message another session delivered loses its accent ring,
 * or when the wallpaper's dots print through a bubble or the code in a reply. Each ground is captured as
 * it is and, as "-without", with no hairline and the see-through bubble the app had before.
 *
 * LIVE_PARTS: "cards", "messages" narrow what runs (default both).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-wall-cards-live");
const TAG = process.env.LIVE_TAG ?? "run";
const PARTS = (process.env.LIVE_PARTS || "cards,messages").split(",").map((p) => p.trim());
fs.mkdirSync(OUT, { recursive: true });
const REPO = path.resolve(import.meta.dirname, "../../..");

const FIRST = ["why-jesus-christ-is-real.pdf", "wide.png", "square.png"];
const SECOND = ["why-mary-is-the-mother-of-god.pdf"];
const fence = (names) => `\`\`\`realm-file\n${names.join("\n")}\n\`\`\`\n`;
const write = (name) => ({ kind: "tool", name: "Write", input: { file_path: name, content: "" }, result: "ok" });
const NOTES = [
  ["Move the trip to the second week", "Done. The trip now starts on the 11th, and the two bookings that moved with it are listed under Changes."],
  ["Can you check the train times too? We land at 9:40 and I'd rather not wait at the station for an hour, so anything that leaves between 10:30 and 11:15 is good.", "The 10:52 fits. It gets in at 12:20, with one change."],
  ["Book it", "Booked, two seats together. The tickets are in `trip/tickets.pdf`."],
];
const SCRIPT = [
  ...NOTES.map(([on, text]) => ({ on, emit: [{ kind: "text", text }] })),
  { on: "WC files", emit: [...[...FIRST, ...SECOND].map(write), { kind: "text",
    text: `The first guide now has two pages on the resurrection, and the pictures are its covers.\n\n${fence(FIRST)}\nThe second guide is new.\n\n${fence(SECOND)}` }] },
];

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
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

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-wallcards-script-"));
const scriptFile = path.join(scratchDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-wallcards-home-"));

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "wallcards", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    // The wallpaper is drawn with WebGL, and the Linux runners have no graphics card.
    ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : [])],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const LOG = `[...document.querySelectorAll(".transcript")].find((t) => t.checkVisibility())`;
/** The reply that holds the fences. */
const REPLY = `(() => { const f = (${LOG})?.querySelector(".md-filecards[data-drawn]"); return f?.closest(".md") ?? f; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/runner\\b/g, "ada");
  return true; })()`);

async function shot(name, clipExpr) {
  await stub();
  const clip = clipExpr ? await ev(`(() => { const r = (${clipExpr})?.getBoundingClientRect(); if (!r) return null; const pad = 32;
    const x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad); return { x, y, width: Math.min(r.width + pad * 2, innerWidth - x), height: Math.min(r.height + pad * 2, innerHeight - y) }; })()`) : null;
  const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, ...(clip ? { clip: { ...clip, scale: 2 } } : {}) });
  const file = path.join(OUT, `${TAG}-${name}.png`);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SHOT ${file}`);
}

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

async function pickSession(title) {
  await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
  await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes(${JSON.stringify(title)}));
    r?.click(); return !!r; })()`), 10_000, `${title} row`);
  await sleep(800);
}

async function openSession(title) {
  await pickSession(title);
  await until(() => ev(`!!(${LOG})?.querySelector(".md-filecards[data-drawn]")`), 20_000, `${title} files`);
  await ev(`(() => { ${REPLY}?.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(600);
  await until(() => ev(`(() => { const imgs = [...(${REPLY}?.querySelectorAll(".fc-strip img, .fc .ft.thumb img") ?? [])];
    return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0); })()`), 10_000, `${title} thumbnails`).catch(() => {});
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: H - 5 });
  await sleep(400);
}

/** A box's drawn edge: its border, or for a painted card the painter's ring. */
const EDGE = (sel) => `((el) => { if (!el) return null; const s = getComputedStyle(el);
  return { border: s.borderTopWidth + " " + s.borderTopStyle + " " + s.borderTopColor, ring: s.getPropertyValue("--sq-ring").trim(), ringW: s.getPropertyValue("--sq-ring-w").trim(),
    edgeToken: s.getPropertyValue("--card-edge").trim(), shadow: s.boxShadow }; })(${sel})`;
const hasEdge = (e) => !!e && (parseFloat(e.border) > 0 && !/none/.test(e.border) || (parseFloat(e.ringW) > 0 && e.ring !== "transparent" && e.ring !== ""));

async function checkReply(look) {
  await openSession("Two guides");
  const seen = await ev(`(() => { const reply = ${REPLY};
    const sets = [...reply.querySelectorAll(".fcs")];
    return { sets: sets.length, rows: sets.map((s) => [...s.querySelectorAll(":scope > .fc")].map((c) => c.querySelector(".nm")?.textContent)),
      pictures: reply.querySelectorAll(".fc-strip .fc-pic").length,
      open: [...reply.querySelectorAll(".fcs .fc-open-word")].map((w) => w.textContent),
      chevrons: reply.querySelectorAll(".fcs .fc-open-more").length }; })()`);
  await shot(`${look}-reply`, REPLY);
  row(`${look}: the reply's two PDFs are rows of one card`, seen.sets === 1 && seen.rows[0]?.length === 2, seen);
  row(`${look}: the pictures keep their strip`, seen.pictures === 2, { pictures: seen.pictures });
  row(`${look}: every file row ends in Open with its chevron`, seen.open.length === 2 && seen.open.every((w) => w === "Open") && seen.chevrons === 2, seen);
  const edge = await ev(EDGE(`${REPLY}?.querySelector(".fcs")`));
  row(`${look}: the files' card wears a hairline in --card-edge`, hasEdge(edge) && !!edge.edgeToken, edge);
  // The row under the pointer: only its fill answers, and nothing moves.
  const before = await ev(`(() => { const r = ${REPLY}.querySelector(".fcs > .fc").getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
  const at = await ev(`(() => { const r = ${REPLY}.querySelector(".fcs > .fc").getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await sleep(400);
  const after = await ev(`(() => { const r = ${REPLY}.querySelector(".fcs > .fc").getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
  await shot(`${look}-reply-hover`, REPLY);
  row(`${look}: a row under the pointer holds its box`, JSON.stringify(before) === JSON.stringify(after), { before, after });
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: H - 5 });
  await sleep(300);
}

async function checkUsage(look) {
  await ev(`(() => { ${STORE}.getState().openSettingsPage("usage"); return true; })()`);
  await until(() => ev(`!!document.querySelector(".settings-page-pane :is(.usage-card, .stat-tile, .sp-card)")`), 20_000, "usage cards").catch(() => {});
  await sleep(1200);
  const edges = await ev(`[...document.querySelectorAll(".settings-page-pane :is(.usage-card, .stat-tile, .sp-card)")].slice(0, 4).map((el) => (${EDGE("el")}))`);
  await shot(`${look}-usage`, null);
  row(`${look}: every Usage card wears a hairline in --card-edge`, edges.length > 0 && edges.every(hasEdge), edges);
  await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
  await sleep(500);
}

const PLAIN = `document.getElementById("wc-plain")`;
/** How far the brightness runs across each empty strip of the window: 0 on a solid, more over dots. */
async function spread(strips) {
  const out = [];
  for (const clip of strips) {
    const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, clip: { ...clip, scale: 1 } });
    out.push(await main.eval(`(() => { const b = require("electron").nativeImage.createFromBuffer(Buffer.from(${JSON.stringify(data)}, "base64")).toBitmap();
      let lo = 255, hi = 0; for (let i = 0; i < b.length; i += 4) { const y = 0.0722 * b[i] + 0.7152 * b[i + 1] + 0.2126 * b[i + 2]; lo = Math.min(lo, y); hi = Math.max(hi, y); }
      return Math.round((hi - lo) * 10) / 10; })()`));
  }
  return out;
}
/** The foot of each bubble under its last line, and the same strip of wall to its left. */
const STRIPS = `(() => { const boxes = [...(${LOG}).querySelectorAll(".msg-user-row .msg-user")].map((el) => el.getBoundingClientRect());
  return { inside: boxes.map((r) => ({ x: r.left + 24, y: r.bottom - 10, width: r.width - 48, height: 7 })),
    beside: boxes.map((r) => ({ x: r.left - 150, y: r.bottom - 10, width: 120, height: 7 })) }; })()`;
async function checkMessages(look, wall) {
  const at = `${look}-messages-${wall}`;
  await pickSession("Trip notes");
  await until(() => ev(`(${LOG})?.querySelectorAll(".msg-user-row .msg-user").length === ${NOTES.length}`), 20_000, `${at} messages`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: H - 5 });
  const ground = await until(() => ev(`(() => { const c = [...document.querySelectorAll(".session-pane > .hero-backdrop")].filter((x) => x.checkVisibility());
    if (${JSON.stringify(wall)} === "off") return c.length ? null : "none";
    return c.length === 1 && c[0].hasAttribute("data-drawn") ? c[0].dataset.look : null; })()`), 15_000, `${at} wallpaper`).catch(() => null);
  await sleep(1200);
  row(`${at}: the session stands on that ground`, ground !== null, { ground });
  const read = () => ev(`[...(${LOG}).querySelectorAll(".msg-user-row .msg-user")].map((el) => { const r = el.getBoundingClientRect();
    return { shadow: getComputedStyle(el).boxShadow, w: r.width, h: r.height }; })`);
  const edged = await read();
  await shot(at, null);
  const strips = await ev(STRIPS);
  const inside = await spread(strips.inside), beside = await spread(strips.beside);
  const code = await ev(`(() => { const c = (${LOG}).querySelector(".msg-assistant p code"); return c && getComputedStyle(c).backgroundColor; })()`);
  await ev(`(() => { const s = document.createElement("style"); s.id = "wc-plain"; const veil = getComputedStyle(document.documentElement).getPropertyValue("--picture-veil");
    s.textContent = ".msg-user { box-shadow: none !important; } .transcript-wrap { --picture-veil: " + veil + " !important; }"; document.head.append(s); return true; })()`);
  await sleep(200);
  const plain = await read();
  await shot(`${at}-without`, null);
  const veiled = await spread(strips.inside);
  await ev(`(() => { ${PLAIN}?.remove(); return true; })()`);
  const alphas = edged.map((e) => Number(/(?:\/ |, )(0?\.\d+)\)/.exec(e.shadow)?.[1] ?? NaN));
  row(`${at}: every message wears an inset hairline`, edged.every((e) => /inset/.test(e.shadow) && / 0\.5px/.test(e.shadow)), edged);
  if (wall !== "off") {
    row(`${at}: no dot of the wallpaper shows through a message`, Math.max(...beside) > 6 && Math.max(...veiled) > 4 && inside.every((s) => s <= 1), { inside, beside, veiled });
    row(`${at}: nor through the code in a reply`, !!code && !/rgba\(|\/ 0?\.\d/.test(code), { code });
  }
  row(`${at}: the hairline changes no size`, edged.every((e, i) => e.w === plain[i].w && e.h === plain[i].h), { edged, plain });
  const want = look === "atomize" ? (wall === "off" ? 0.16 : 0.32) : 0.14;
  row(`${at}: its ink is ${want}`, alphas.every((a) => Math.abs(a - want) < 0.005), { alphas });
  const delivered = await ev(`(() => { const r = (${LOG}).querySelector(".msg-user-row"); const el = r.querySelector(".msg-user");
    const own = getComputedStyle(el).boxShadow; r.setAttribute("data-from", ""); const from = getComputedStyle(el).boxShadow; r.removeAttribute("data-from"); return { own, from }; })()`);
  row(`${at}: a message another session delivered keeps its accent ring`, delivered.from !== delivered.own && / 1px inset|inset.* 1px/.test(delivered.from), delivered);
}

/** Recut `to` from the painting with another crop, so its bytes and size change. */
const cut = (to, scale) => main.eval(`(() => { const { nativeImage } = require("electron");
  const img = nativeImage.createFromPath(${JSON.stringify(path.join(REPO, "apps/desktop/src/renderer/src/assets/onboarding/welcome.jpg"))});
  const { width, height } = img.getSize(); const s = Math.round(Math.min(width, height) * ${scale});
  require("fs").writeFileSync(${JSON.stringify(to)}, img.crop({ x: Math.round((width - s) * ${scale}), y: Math.round((height - s) / 2), width: s, height: s }).toPNG()); return true; })()`);

async function checkRefresh(look, cwd, sessionId) {
  const file = path.join(cwd, `refresh-${look}.png`);
  await cut(file, 0.9);
  await ev(`(() => { ${STORE}.getState().openViewer({ files: [{ path: ${JSON.stringify(file)} }], sessionId: ${JSON.stringify(sessionId)} }); return true; })()`);
  const stage = `[...document.querySelectorAll("img.media-viewer-img")].find((i) => i.checkVisibility())`;
  const first = await until(() => ev(`(() => { const i = ${stage}; return i && i.naturalWidth > 0 ? i.getAttribute("src") : null; })()`), 15_000, "viewer picture");
  await sleep(500);
  await cut(file, 0.4);
  const pill = await until(() => ev(`!!document.querySelector(".media-viewer-fresh")`), 6_000, "pill").catch(() => false);
  await sleep(300);
  const still = await ev(`${stage}?.getAttribute("src") ?? null`);
  await shot(`${look}-viewer-pill`, null);
  row(`${look}: a picture rewritten on disk brings Refresh for latest`, pill === true, { pill });
  row(`${look}: the viewer keeps the version it showed until the press`, still === first, { first, still });
  if (pill) {
    const box = await ev(`(() => { const p = document.querySelector(".media-viewer-fresh"); const r = p.getBoundingClientRect(); const s = getComputedStyle(p);
      return { top: Math.round(r.top), centre: Math.round(r.left + r.width / 2), stage: Math.round((() => { const w = document.querySelector(".media-viewer-stagewrap").getBoundingClientRect(); return w.left + w.width / 2; })()), ground: s.backgroundColor, text: p.textContent }; })()`);
    row(`${look}: the pill floats at the top of the stage, centred, on a solid ground`, Math.abs(box.centre - box.stage) <= 1 && !/rgba\(.*,\s*0(\.\d+)?\)$/.test(box.ground) && box.text.includes("Refresh for latest"), box);
    await ev(`document.querySelector(".media-viewer-fresh-go").click()`);
    const next = await until(() => ev(`(() => { const i = ${stage}; const s = i?.getAttribute("src"); return s && s !== ${JSON.stringify(first)} && i.naturalWidth > 0 ? s : null; })()`), 10_000, "new picture").catch(() => null);
    await sleep(400);
    await shot(`${look}-viewer-refreshed`, null);
    row(`${look}: the press shows the new picture and puts the pill away`, !!next && !(await ev(`!!document.querySelector(".media-viewer-fresh")`)), { next });
    await cut(file, 0.6);
    await until(() => ev(`!!document.querySelector(".media-viewer-fresh")`), 6_000, "pill again").catch(() => {});
    await ev(`document.querySelector(".media-viewer-fresh-x")?.click()`);
    await sleep(1500);
    const kept = await ev(`${stage}?.getAttribute("src") ?? null`);
    row(`${look}: the × puts the pill away and keeps the picture`, !(await ev(`!!document.querySelector(".media-viewer-fresh")`)) && kept === next, { kept, next });
  }
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(500);
}

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };
const LOOKS = [["atomize", { ...HIS, "ui.theme": "dark" }], ["one-light", { ...HIS, "ui.theme": "light" }]];

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const atlas = (await api.call("spaces.list", {}))[0];

  const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: "Two guides" });
  const cwd = (await api.call("sessions.get", { id: session.id })).cwd;
  for (const name of [...FIRST, ...SECOND]) {
    const to = path.join(cwd, name);
    if (name.endsWith(".pdf")) { fs.writeFileSync(to, Buffer.alloc(580_000)); continue; }
    await cut(to, name.startsWith("wide") ? 0.5 : 0.8);
  }
  await api.call("sessions.send", { id: session.id, text: "WC files", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, "reply");
  const { session: notes } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: "Trip notes" });
  for (const [text] of NOTES) {
    await api.call("sessions.send", { id: notes.id, text, attachments: [], mentions: [] });
    await sleep(300);
    await until(async () => (await api.call("sessions.get", { id: notes.id })).status === "idle", 30_000, "note reply");
  }

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app') && !document.querySelector(".onboarding")`), 30_000, "app after reload");
  /* A setting changed before the app has read its settings is read once and not heard, so wait for that. */
  await until(() => ev(`${STORE}?.getState().booted === true`), 30_000, "app to boot");

  for (const [look, settings] of LOOKS) {
    for (const [key, value] of Object.entries(settings)) await api.call("settings.set", { key, value });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 30_000, `${look} mode`);
    await emulate();
    await sleep(800);
    row(`${look}: the look is on`, true, { theme: await ev(`document.documentElement.dataset.theme ?? null`), wall: await ev(`!!document.querySelector(".hero-backdrop")`) });
    if (PARTS.includes("cards")) {
      await checkReply(look);
      await checkUsage(look);
      await openSession("Two guides");
      await checkRefresh(look, cwd, session.id);
    }
    if (PARTS.includes("messages")) {
      for (const wall of ["ridges", "sky-canyon", "off"]) {
        await ev(`(async () => { await ${STORE}.getState().setBackground(${JSON.stringify(wall)}); return true; })()`);
        await checkMessages(look, wall);
      }
    }
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scratchDir, { recursive: true, force: true });
}
