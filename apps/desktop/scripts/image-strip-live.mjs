/**
 * Live check and captures for the pictures a reply names: one row of thumbnails at one height, no
 * card, name or size, scrolling sideways past the column, and a click that opens the viewer.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/image-strip-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent. One reply names a wide, a
 * tall and a square picture and a PDF; another names ten pictures, more than the column holds. In
 * the owner's Atomize over Sky Canyon at pane translucency 0, and in One light, it captures each
 * reply and writes a row that fails when the pictures are not one row at one height, a picture is
 * not at its own shape, any name or size is drawn with them, the PDF is not a card, the long row
 * wraps, widens the column or does not scroll, or a click on a picture opens no viewer. Run on a
 * build from before the change, the same rows say what the reply drew there.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-image-strip-live");
const TAG = process.env.LIVE_TAG ?? "run";
fs.mkdirSync(OUT, { recursive: true });
const REPO = path.resolve(import.meta.dirname, "../../..");

/** Each picture's crop of one painting as its width and height, in parts of the painting's short side. */
const SHAPES = { wide: [2, 1], tall: [0.5, 1], square: [1, 1] };
const MIXED = ["wide.png", "tall.png", "square.png", "launch-report.pdf"];
const MANY = Array.from({ length: 10 }, (_, i) => `shot-${i + 1}-${["wide", "tall", "square"][i % 3]}.png`);
const fence = (names) => `\`\`\`realm-file\n${names.join("\n")}\n\`\`\`\n`;
const write = (name) => ({ kind: "tool", name: "Write", input: { file_path: name, content: "" }, result: "ok" });
const SCRIPT = [
  { on: "IS mixed", emit: [...MIXED.map(write), { kind: "text", text: `The three crops and the report are ready.\n\n${fence(MIXED)}\nThe tall one is for the phone.` }] },
  { on: "IS many", emit: [...MANY.map(write), { kind: "text", text: `Ten captures, one for each screen.\n\n${fence(MANY)}\nThey are in the order the flow visits them.` }] },
];
const SETS = { "Three shapes and a PDF": ["IS mixed", MIXED], "Ten pictures": ["IS many", MANY] };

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

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-imagestrip-script-"));
const scriptFile = path.join(scratchDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-imagestrip-home-"));

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "imagestrip", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const LOG = `[...document.querySelectorAll(".transcript")].find((t) => t.checkVisibility())`;
/** The reply that holds the fence: the assistant message around the drawn files. */
const REPLY = `(() => { const f = (${LOG})?.querySelector(".md-filecards[data-drawn]"); return f?.closest(".md") ?? f; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

async function shot(name) {
  await stub();
  const clip = await ev(`(() => { const r = ${REPLY}?.getBoundingClientRect(); if (!r) return null; const pad = 32;
    const x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad); return { x, y, width: Math.min(r.width + pad * 2, innerWidth - x), height: Math.min(r.height + pad * 2, innerHeight - y) }; })()`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  const file = path.join(OUT, `${TAG}-${name}.png`);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SHOT ${file}`);
}

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

async function openSession(title) {
  await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
  await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes(${JSON.stringify(title)}));
    r?.click(); return !!r; })()`), 10_000, `${title} row`);
  await sleep(800);
  await until(() => ev(`!!(${LOG})?.querySelector(".md-filecards[data-drawn]")`), 20_000, `${title} files`);
  await ev(`(() => { ${REPLY}?.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(600);
  // Every picture's thumbnail, before anything is measured; a build without the strip draws cards.
  await until(() => ev(`(() => { const imgs = [...(${REPLY}?.querySelectorAll(".fc-strip img, .fc .ft.thumb img") ?? [])];
    return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0); })()`), 10_000, `${title} thumbnails`).catch(() => {});
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: H - 5 });
  await sleep(400);
}

/** What the reply drew: the strip's pictures with their boxes and natural shapes, any text inside
 *  it, the cards beside it, and the row's width against the column's. */
const read = () => ev(`(() => { const reply = ${REPLY}; const strip = reply.querySelector(".fc-strip");
  const r1 = (v) => Math.round(v * 10) / 10;
  const pics = strip ? [...strip.querySelectorAll(".fc-pic")].map((b) => { const img = b.querySelector("img"); const r = (img ?? b).getBoundingClientRect();
    return { name: b.getAttribute("aria-label"), top: r1(r.top), w: r1(r.width), h: r1(r.height), natural: img ? [img.naturalWidth, img.naturalHeight] : null }; }) : [];
  const cards = [...reply.querySelectorAll(".fcs > .fc")].map((c) => ({ name: c.querySelector(".nm")?.textContent, meta: c.querySelector(".meta")?.textContent ?? null }));
  const column = reply.getBoundingClientRect();
  return { pics, cards, stripText: strip?.textContent ?? null, named: strip ? strip.querySelectorAll(".nm, .meta, .fc").length : null,
    scroll: strip ? { client: strip.clientWidth, width: strip.scrollWidth, wrap: getComputedStyle(strip).flexWrap, right: r1(strip.getBoundingClientRect().right) } : null,
    column: { width: r1(column.width), right: r1(column.right) } }; })()`);

const near = (a, b, d = 0.5) => Math.abs(a - b) <= d;

async function checkMixed(look) {
  await openSession("Three shapes and a PDF");
  const seen = await read();
  await shot(`${look}-mixed`);
  row(`${look} mixed: the three pictures are one strip`, seen.pics.length === 3, { pics: seen.pics.map((p) => p.name), cards: seen.cards });
  const hs = seen.pics.map((p) => p.h);
  row(`${look} mixed: every picture is one height, on one row`, hs.length === 3 && hs.every((h) => near(h, hs[0])) && seen.pics.every((p) => near(p.top, seen.pics[0].top)), seen.pics);
  row(`${look} mixed: each keeps its own shape`, seen.pics.length === 3 && seen.pics.every((p) => p.natural && near(p.w / p.h, p.natural[0] / p.natural[1], 0.02)), seen.pics);
  row(`${look} mixed: wide is wide, tall is tall`, seen.pics.length === 3 && seen.pics[0].w > seen.pics[0].h && seen.pics[1].w < seen.pics[1].h && near(seen.pics[2].w, seen.pics[2].h, 2), seen.pics);
  row(`${look} mixed: no name or size is drawn with the pictures`, seen.stripText === "" && seen.named === 0, { text: seen.stripText, named: seen.named });
  row(`${look} mixed: the PDF keeps its card`, seen.cards.length === 1 && seen.cards[0].name === "launch-report.pdf", seen.cards);
  row(`${look} mixed: each picture is named for assistive tech by its file`, JSON.stringify(seen.pics.map((p) => p.name)) === JSON.stringify(MIXED.slice(0, 3)), seen.pics.map((p) => p.name));
}

async function checkMany(look) {
  await openSession("Ten pictures");
  const seen = await read();
  await shot(`${look}-many-start`);
  row(`${look} many: all ten are in one strip on one row`, seen.pics.length === 10 && seen.pics.every((p) => near(p.top, seen.pics[0]?.top)) && seen.scroll?.wrap === "nowrap", { count: seen.pics.length, wrap: seen.scroll?.wrap });
  row(`${look} many: the row runs past the column and scrolls rather than widening it`,
    !!seen.scroll && seen.scroll.width > seen.scroll.client && seen.scroll.right <= seen.column.right + 0.5, { scroll: seen.scroll, column: seen.column });
  const moved = await ev(`(() => { const s = ${REPLY}.querySelector(".fc-strip"); if (!s) return 0; s.scrollLeft = 400; return s.scrollLeft; })()`);
  await sleep(500);
  row(`${look} many: the strip scrolls sideways`, moved > 0, { scrollLeft: moved });
  await shot(`${look}-many-scrolled`);
  await ev(`(() => { const s = ${REPLY}.querySelector(".fc-strip"); if (s) s.scrollLeft = 0; return true; })()`);
}

async function checkOpens(look) {
  await openSession("Three shapes and a PDF");
  // The first picture, as a strip's thumbnail or, on a build without one, as its card.
  const at = await ev(`(() => { const b = ${REPLY}.querySelector(".fc-strip .fc-pic, .fcs .fc-open"); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
  const opened = await until(() => ev(`(() => { const img = [...document.querySelectorAll("img.media-viewer-img")].find((i) => i.checkVisibility());
    return img && img.naturalWidth > 0 ? { viewer: !!img.closest(".media-viewer"), src: img.src.slice(0, 40) } : null; })()`), 10_000, "viewer").catch(() => null);
  row(`${look}: a click on a picture opens it in the viewer`, !!opened, opened);
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(OUT, `${TAG}-${look}-opened.png`), Buffer.from(data, "base64"));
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
  const art = path.join(REPO, "apps/desktop/src/renderer/src/assets/onboarding/welcome.jpg");

  for (const [title, [prompt, names]] of Object.entries(SETS)) {
    const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title });
    const cwd = (await api.call("sessions.get", { id: session.id })).cwd;
    for (const name of names) {
      const to = path.join(cwd, name);
      if (name.endsWith(".pdf")) { fs.writeFileSync(to, Buffer.alloc(580_000)); continue; }
      const shape = SHAPES[name.match(/(wide|tall|square)/)[1]];
      // Cut in main, which has an image library; the check's own Node has none.
      await main.eval(`(() => { const { nativeImage } = require("electron"); const img = nativeImage.createFromPath(${JSON.stringify(art)});
        const { width, height } = img.getSize(); const [a, b] = ${JSON.stringify(shape)}; const unit = Math.min(width / a, height / b) * 0.9;
        const w = Math.round(a * unit), h = Math.round(b * unit);
        require("fs").writeFileSync(${JSON.stringify(to)}, img.crop({ x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), width: w, height: h }).toPNG()); return true; })()`);
    }
    await api.call("sessions.send", { id: session.id, text: prompt, attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, `${title} reply`);
  }

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app') && !document.querySelector(".onboarding")`), 30_000, "app after reload");
  const themes = (await api.call("themes.list", {})).themes.map((t) => t.id);
  row("the owner's theme is on the scratch home", themes.includes(ATOMIZE.id), themes);

  for (const [look, settings] of LOOKS) {
    for (const [key, value] of Object.entries(settings)) await api.call("settings.set", { key, value });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 10_000, `${look} mode`);
    await emulate();
    await sleep(800);
    const ground = await ev(`getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim()`);
    row(`${look}: the look is on`, true, { theme: await ev(`document.documentElement.dataset.theme ?? null`), canvas: ground });
    await checkMixed(look);
    await checkMany(look);
    await checkOpens(look);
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
