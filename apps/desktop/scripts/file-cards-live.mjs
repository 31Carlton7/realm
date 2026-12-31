/**
 * Live check and captures for the file cards under a reply: a card keeps its box, its name and the
 * line under it while the pointer is on it, and its meta line never wraps.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/file-cards-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude. Three
 * replies name files in a realm-file fence: six files (a long-named picture, a PDF, Markdown, a video,
 * a web page and a sheet), one file, and two pictures. In light, dark and Rosé Pine, wide and in a
 * narrow chat, it shoots each set at rest and with each card under the pointer, and writes a row per
 * card that fails when hover changes the card's box, the name it shows, or the top of whatever sits
 * below it, when its meta line runs onto a second line or names the session's space, and a row per
 * picture that fails when its thumbnail has not loaded, does not fill the file tile's box and corner
 * with object-fit cover, has no hairline laid over it, or, when tall, does not keep its top. A row
 * per set fails when two names in it start at different x. A fourth reply names a picture outside the checkout, whose meta
 * line must say its folder. A fifth turn writes a picture, a video, a document and a PDF without
 * naming them, and its "Made in this turn" shelf fails a row when an icon's square is off its cell's
 * centre, is not its full size, or its name is narrower than the cell leaves it. Then it films the pointer moving slowly over every row and both of its
 * buttons, from CDP screencast frames, into `film/`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-file-cards-live");
const TAG = process.env.LIVE_TAG ?? "run";
const FILM = process.env.LIVE_FILM_DIR ?? path.join(OUT, "film");
fs.mkdirSync(OUT, { recursive: true });
const REPO = path.resolve(import.meta.dirname, "../../..");

const SIX = ["sheet-3-1-2-light-mode-before-and-after.png", "launch-report.pdf", "release-notes.md", "launch.mp4", "index.html", "pricing.csv"];
const ONE = ["quarterly-plan.md"];
const TWO = ["sheet-light.png", "sheet-dark.png"];
/* A file outside the checkout, where a person keeps one: the runner's own Downloads. Off a runner it
   goes in a folder of its own under /Users/Shared, never in the real home. */
const OUTSIDE_DIR = process.env.CI ? path.join(os.homedir(), "Downloads") : fs.mkdtempSync("/Users/Shared/realm-filecards-");
const OUTSIDE = [path.join(OUTSIDE_DIR, "hero-dusk.png"), "launch-report.pdf"];
const OUTSIDE_LABEL = OUTSIDE_DIR.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");
/* Written but not named: the turn gathers them on its "Made in this turn" shelf. */
const SHELF = ["launch-poster.png", "teaser-cut.mp4", "brief.md", "pricing-plan.pdf"];
const SETS = { "Six files": SIX, "One file": ONE, "Two pictures": TWO, "Outside the checkout": OUTSIDE, "Made shelf": SHELF };
const fence = (names) => `\`\`\`realm-file\n${names.join("\n")}\n\`\`\`\n`;
const write = (name) => ({ kind: "tool", name: "Write", input: { file_path: name, content: "" }, result: "ok" });
const SCRIPT = [
  { on: "FC six", emit: [...SIX.map(write), { kind: "text", text: `The launch kit is ready.\n\n${fence(SIX)}` }] },
  { on: "FC one", emit: [...ONE.map(write), { kind: "text", text: `The plan is written.\n\n${fence(ONE)}` }] },
  { on: "FC two", emit: [...TWO.map(write), { kind: "text", text: `Both sheets are saved.\n\n${fence(TWO)}` }] },
  { on: "FC outside", emit: [...OUTSIDE.map(write), { kind: "text", text: `The hero is in Downloads.\n\n${fence(OUTSIDE)}` }] },
  { on: "FC shelf", emit: [...SHELF.map(write), { kind: "text", text: "The poster, the teaser, the brief and the pricing plan are done." }] },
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

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-filecards-script-"));
const scriptFile = path.join(scratchDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-filecards-home-"));

const W = 1440, H = 900, NARROW = 820;
const app = await launchLiveApp({
  name: "filecards", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const e of document.querySelectorAll("[title]")) e.title = e.title.replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);
const ground = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
const unground = () => ev(`(() => { document.documentElement.style.background = ""; return true; })()`);

/** The transcript on screen: a session switched away from keeps its pane mounted, hidden. */
const LOG = `[...document.querySelectorAll(".transcript")].find((t) => t.checkVisibility())`;
const CARDS = `[...((${LOG})?.querySelectorAll(".fcs > .fc") ?? [])]`;

async function shot(name, clip) {
  await ground();
  await stub();
  const file = path.join(OUT, `${TAG}-${name}.png`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  await unground();
  console.log(`SHOT ${file}`);
}

const setClip = () => ev(`(() => { const a = (${LOG})?.querySelector(".fcs"); if (!a) return null; const r = a.getBoundingClientRect(); const pad = 32;
  const x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad); return { x, y, width: Math.min(r.width + pad * 2 + 120, innerWidth - x), height: r.height + pad * 2 }; })()`);

/** What hover must not change: the card's box, the name it shows, the top of what follows, and the
 *  meta line's line count. Names are read as drawn: the stem's visible width and whether it is cut. */
const measure = (i) => ev(`(() => { const c = ${CARDS}[${i}]; if (!c) return null; const r = c.getBoundingClientRect();
  const stem = c.querySelector(".stem") ?? c.querySelector(".nm"); const meta = c.querySelector(".meta");
  const line = parseFloat(getComputedStyle(meta).lineHeight) || 16;
  const fcs = c.closest(".fcs"); const next = c.nextElementSibling ?? fcs.nextElementSibling ?? fcs.parentElement.nextElementSibling;
  return { box: [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10),
    nameX: Math.round(c.querySelector(".nm").getBoundingClientRect().left * 10) / 10,
    name: { shown: Math.round(stem.clientWidth), cut: stem.scrollWidth > stem.clientWidth + 1, text: c.querySelector(".nm").textContent },
    metaLines: Math.round(meta.getBoundingClientRect().height / line), metaText: meta.textContent,
    below: next ? Math.round(next.getBoundingClientRect().top * 10) / 10 : null,
    fill: getComputedStyle(c).backgroundColor }; })()`);
const mouse = (type, p, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...extra });
const away = () => mouse("mouseMoved", { x: 5, y: H - 5 });
/** A point on the card's open area, left of its end, the way a pointer crosses a card. */
const onCard = (i) => ev(`(() => { const c = ${CARDS}[${i}]; if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.left + r.width * 0.55, y: r.top + r.height / 2 }; })()`);

async function emulate(width) {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

async function openSession(title) {
  await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
  await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes(${JSON.stringify(title)}));
    r?.click(); return !!r; })()`), 10_000, `${title} row`);
  await sleep(800);
}

/** A file row's tile at each window width, from the first set that has one; pictures are held to it. */
const fileTiles = new Map();

async function checkSet(label, title, count) {
  await openSession(title);
  await until(() => ev(`${CARDS}.length === ${count}`), 20_000, `${title} cards`).catch(async (e) => {
    console.log("TRANSCRIPT", await ev(`(${LOG})?.innerText.slice(0, 600) ?? "none"`));
    throw e;
  });
  await ev(`(() => { (${LOG})?.querySelector(".fcs")?.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(1200);
  await away();
  await sleep(300);
  /* A picture or a video draws its thumbnail once it is made; wait for it rather than measure the mark. */
  const drawn = `${CARDS}.every((c) => !/\\.(png|mp4)$/.test(c.querySelector(".nm").textContent) || c.querySelector(".ft.thumb img")?.naturalWidth > 0)`;
  await until(() => ev(drawn), 10_000, `${title} thumbnails`).catch(() => {});
  const clip = await setClip();
  await shot(`${label}-rest`, clip);
  const xs = [];
  for (let i = 0; i < count; i++) {
    const rest = await measure(i);
    row(`${label}: ${rest.name.text} keeps its meta on one line at rest`, rest.metaLines === 1, { metaLines: rest.metaLines, meta: rest.metaText });
    row(`${label}: ${rest.name.text} does not name the session's space`, !rest.metaText.includes("Atlas"), { meta: rest.metaText });
    if (rest.name.text === "hero-dusk.png") row(`${label}: hero-dusk.png, outside the checkout, says its folder`, rest.metaText.endsWith(`·${OUTSIDE_LABEL}`), { meta: rest.metaText, want: OUTSIDE_LABEL });
    xs.push(rest.nameX);
    const tiles = await ev(`(() => { const c = ${CARDS}[${i}]; const box = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
        return { x: r.left, w: r.width, h: r.height, corner: cs.borderTopLeftRadius + " " + cs.getPropertyValue("corner-shape") }; };
      const file = [...c.closest(".fcs").querySelectorAll(".ft:not(.thumb)")][0]; const img = c.querySelector(".ft.thumb img");
      return { width: innerWidth, file: file ? box(file) : null, thumb: img?.naturalWidth ? { ...box(img.parentElement), img: box(img),
        fit: getComputedStyle(img).objectFit, line: getComputedStyle(img.parentElement, "::after").outlineStyle, position: getComputedStyle(img).objectPosition, natural: [img.naturalWidth, img.naturalHeight] } : null }; })()`);
    if (tiles.file) fileTiles.set(tiles.width, tiles.file);
    const { thumb } = tiles;
    if (/\.(png|mp4)$/.test(rest.name.text)) row(`${label}: ${rest.name.text} draws its thumbnail`, !!thumb, { thumb });
    if (thumb) {
      const file = fileTiles.get(tiles.width);
      const near = (a, b) => Math.abs(a - b) <= 0.5;
      row(`${label}: ${rest.name.text} fills the file tile's box and corner, cropped to cover it`,
        !!file && [thumb, thumb.img].every((b) => near(b.x, file.x) && near(b.w, file.w) && near(b.h, file.h)) && thumb.corner === file.corner && thumb.fit === "cover",
        { thumb, file });
      row(`${label}: ${rest.name.text} wears its hairline over the picture, not under it`, thumb.line === "solid", { line: thumb.line });
      if (thumb.natural[1] > thumb.natural[0]) row(`${label}: ${rest.name.text}, a tall picture, keeps its top`, thumb.position.endsWith(" 0%"), { position: thumb.position, natural: thumb.natural });
    }
    await mouse("mouseMoved", await onCard(i));
    await sleep(400);
    const hover = await measure(i);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    row(`${label}: ${rest.name.text} under the pointer keeps its box, its name, the line below and one meta line`,
      same(rest.box, hover.box) && same(rest.name, hover.name) && rest.below === hover.below && hover.metaLines === 1 && rest.fill !== hover.fill,
      { rest: { box: rest.box, name: rest.name, below: rest.below, fill: rest.fill }, hover: { box: hover.box, name: hover.name, below: hover.below, metaLines: hover.metaLines, fill: hover.fill } });
    if (i === 0 || count === 6 && i === 2) await shot(`${label}-hover-${i}`, clip);
  }
  row(`${label}: every name in the set starts at one x`, xs.every((x) => Math.abs(x - xs[0]) < 0.5), { xs });
  await away();
  await sleep(300);
}

/** The shelf under a turn that made files it did not name: each icon's square sits centred in its
 *  cell at its full size, and its name takes the cell's whole width rather than a sliver of it. */
async function checkShelf(label) {
  await openSession("Made shelf");
  const SHELF_ICONS = `[...((${LOG})?.querySelectorAll(".made .made-row .fc.icon") ?? [])]`;
  await until(() => ev(`${SHELF_ICONS}.length === ${SHELF.length}`), 20_000, "shelf icons");
  await ev(`(() => { (${LOG})?.querySelector(".made")?.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(1200);
  await away();
  await sleep(300);
  await until(() => ev(`${SHELF_ICONS}.every((c) => !c.hasAttribute("data-picture") || getComputedStyle(c.querySelector(".sq")).backgroundImage.startsWith("url("))`), 10_000, "shelf pictures").catch(() => {});
  const clip = await ev(`(() => { const m = (${LOG})?.querySelector(".made"); const r = m.getBoundingClientRect(); const pad = 32;
    const x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad); return { x, y, width: Math.min(r.width + pad * 2, innerWidth - x), height: r.height + pad * 2 }; })()`);
  await shot(`${label}-rest`, clip);
  const icons = await ev(`${SHELF_ICONS}.map((c) => { const cell = c.getBoundingClientRect(); const sq = c.querySelector(".sq").getBoundingClientRect();
    const nm = c.querySelector(".nm"); const pad = parseFloat(getComputedStyle(c.querySelector(".fc-open")).paddingLeft);
    const r1 = (v) => Math.round(v * 10) / 10;
    return { name: nm.textContent, cell: [cell.left, cell.width].map(r1), square: [sq.left, sq.width, sq.height].map(r1),
      side: parseFloat(getComputedStyle(c.closest(".made")).getPropertyValue("--shelf-sq")),
      nameWidth: r1(nm.getBoundingClientRect().width), room: r1(cell.width - pad * 2) }; })`);
  for (const icon of icons) {
    const offCentre = Math.abs(icon.square[0] + icon.square[1] / 2 - (icon.cell[0] + icon.cell[1] / 2));
    row(`${label}: ${icon.name}'s square sits centred in its cell`, offCentre <= 0.5, { offCentre: Math.round(offCentre * 10) / 10, cell: icon.cell, square: icon.square });
    row(`${label}: ${icon.name}'s square is its full size`, Math.abs(icon.square[1] - icon.side) <= 0.5 && Math.abs(icon.square[2] - icon.side) <= 0.5, { square: icon.square, side: icon.side });
    row(`${label}: ${icon.name}'s name takes the cell's width`, icon.nameWidth >= icon.room - 0.5, { nameWidth: icon.nameWidth, room: icon.room });
  }
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const LOOK = { "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    // The cards, pictures included, as Pictures in a chat draws them on Cards; the strip has image-strip-live.mjs.
    "sessions.chatPictures": "cards" };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });

  const atlas = (await api.call("spaces.list", {}))[0];
  const art = path.join(REPO, "apps/desktop/src/renderer/src/assets/onboarding/welcome.jpg");
  const sheet = path.join(REPO, "apps/desktop/src/renderer/src/assets/whats-new/attachment-light.png");
  const sheetDark = path.join(REPO, "apps/desktop/src/renderer/src/assets/whats-new/attachment-dark.png");
  const files = {
    [SIX[0]]: sheet, "launch.mp4": path.join(REPO, "site/public/og/doorway/home.mp4"),
    "sheet-light.png": sheet, "sheet-dark.png": sheetDark,
    "launch-poster.png": sheet, "teaser-cut.mp4": path.join(REPO, "site/public/og/doorway/home.mp4"),
  };
  for (const [title, names] of Object.entries(SETS)) {
    const prompt = { "Six files": "FC six", "One file": "FC one", "Two pictures": "FC two", "Outside the checkout": "FC outside", "Made shelf": "FC shelf" }[title];
    const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title });
    const cwd = (await api.call("sessions.get", { id: session.id })).cwd;
    for (const name of names) {
      const from = files[name] ?? (name.endsWith(".png") ? art : null);
      const to = path.isAbsolute(name) ? name : path.join(cwd, name);
      if (from) fs.copyFileSync(from, to);
      else fs.writeFileSync(to, name.endsWith(".pdf") ? Buffer.alloc(580_000) : `# ${name}\n\nWritten for the check.\n`);
    }
    await api.call("sessions.send", { id: session.id, text: prompt, attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, `${title} reply`);
  }

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after reload");
  await emulate(W);

  const passes = [["light", null], ["dark", "default"], ["dark", "rosepine"]];
  for (const [mode, theme] of passes) {
    if (theme === "rosepine") await api.call("settings.set", { key: "ui.themeName.dark", value: theme });
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    if (theme === "rosepine") await until(() => ev(`document.documentElement.dataset.theme === "rosepine"`), 10_000, "rosepine");
    const L = theme === "rosepine" ? "rosepine" : mode;
    await emulate(W);
    await checkSet(`${L}-six`, "Six files", SIX.length);
    await checkSet(`${L}-one`, "One file", ONE.length);
    await checkSet(`${L}-pictures`, "Two pictures", TWO.length);
    await checkSet(`${L}-outside`, "Outside the checkout", OUTSIDE.length);
    await checkShelf(`${L}-shelf`);
    await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${NARROW}, ${H})`);
    await emulate(NARROW);
    await sleep(600);
    await checkSet(`${L}-narrow-six`, "Six files", SIX.length);
    await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
    await emulate(W);
    await sleep(600);
  }

  /* The film: in dark, with motion on, the pointer moves slowly along each of the six rows, the
     long-named picture first, over its name, then its open icon and Reveal, and on to the next. */
  fs.mkdirSync(FILM, { recursive: true });
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  await openSession("Six files");
  await ev(`(() => { (${LOG})?.querySelector(".fcs")?.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(1000);
  await ground(); await stub();
  const clip = await setClip();
  fs.writeFileSync(path.join(FILM, "clip.json"), JSON.stringify(clip));
  const frames = [];
  page.on("Page.screencastFrame", (f) => { frames.push({ t: f.metadata?.timestamp ?? Date.now() / 1000, data: f.data }); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
  await page.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  await sleep(300);
  const stops = (i) => ev(`(() => { const c = ${CARDS}[${i}]; const at = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const r = c.getBoundingClientRect(); return [{ x: r.left + 70, y: r.top + r.height / 2 }, at(c.querySelector(".fc-open-word")), at(c.querySelector(".fc-open-more"))]; })()`);
  let at = { x: (await onCard(0)).x - 200, y: (await onCard(0)).y - 40 };
  const glide = async (to, steps) => {
    for (let s = 1; s <= steps; s++) {
      await mouse("mouseMoved", { x: at.x + (to.x - at.x) * s / steps, y: at.y + (to.y - at.y) * s / steps });
      await sleep(30);
    }
    at = to;
  };
  for (let i = 0; i < SIX.length; i++) {
    const [name, open, reveal] = await stops(i);
    await glide(name, 6);
    await glide(open, 10);
    await sleep(200);
    await glide(reveal, 5);
    await sleep(200);
  }
  await glide({ x: at.x, y: at.y + 60 }, 8);
  await away();
  await sleep(400);
  await page.send("Page.stopScreencast");
  frames.forEach((f, i) => fs.writeFileSync(path.join(FILM, `f${String(i).padStart(3, "0")}.png`), Buffer.from(f.data, "base64")));
  fs.writeFileSync(path.join(FILM, "times.json"), JSON.stringify(frames.map((f) => f.t)));
  console.log(`FILM ${frames.length} frames`);
  await unground();
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scratchDir, { recursive: true, force: true });
  if (process.env.CI) fs.rmSync(OUTSIDE[0], { force: true });
  else fs.rmSync(OUTSIDE_DIR, { recursive: true, force: true });
}
