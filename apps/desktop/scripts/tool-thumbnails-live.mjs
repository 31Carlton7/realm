/**
 * Live check and captures for what a tool call read, shown small under its line: one call's
 * thumbnail, a folded run's strip, the run opened, a missing file, and a long session whose run's
 * pictures arrive above the reader.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/tool-thumbnails-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, which reads fixture files
 * made on that home: three pictures of different shapes, a PDF, a .ts file and a picture that is not
 * there. In the owner's Atomize over Sky Canyon and in One light, at twice the pixels so a capture
 * matches his reference's scale, it writes a row for each thumbnail's height and left edge against
 * its line's name, its corner, the folded run's line and strip, the opened run, the missing file's
 * card against a plain one, and the reader's place before and after a run's pictures load above it.
 * Run on a build from before the change, the same rows say what the ledger drew there.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-tool-thumbnails-live");
const TAG = process.env.LIVE_TAG ?? "run";
fs.mkdirSync(OUT, { recursive: true });
const REPO = path.resolve(import.meta.dirname, "../../..");

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-toolthumbs-script-"));
const FILES = path.join(scratchDir, "files");
fs.mkdirSync(FILES);
const at = (name) => path.join(FILES, name);
/** Each picture's crop of one painting, in parts of its short side. */
const SHAPES = { "wide.png": [2, 1], "tall.png": [0.6, 1], "square.png": [1, 1], "far-wide.png": [2, 1], "far-tall.png": [0.6, 1] };
const THUMB_H = 72;

const readOf = (name, extra = {}) => ({ kind: "tool", name: "Read", input: { file_path: at(name) }, result: "ok", ...extra });
const ls = { kind: "tool", name: "Bash", input: { command: "ls files" }, result: "wide.png\ntall.png" };
const prose = (n) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}. The flow keeps the same three screens, and each capture is checked against the one before it so nothing drifts between runs.`).join("\n\n");
const SCRIPT = [
  { on: "TT one", emit: [readOf("wide.png"), { kind: "text", text: "That is the hero crop." }] },
  { on: "TT gone", emit: [readOf("gone.png"), { kind: "text", text: "That one has been moved since." }] },
  { on: "TT run", emit: [readOf("wide.png"), readOf("tall.png"), readOf("square.png"), readOf("report.pdf"), readOf("gone.png"), readOf("main.ts"), readOf("wide.png"), ls,
    { kind: "text", text: "Three crops, the report and the entry point are all in order." }] },
  { on: "TT pair", emit: [readOf("tall.png"), readOf("square.png"), { kind: "text", text: "Both crops match the set." }] },
  { on: "TT long", emit: [readOf("far-wide.png"), readOf("far-tall.png"), ls, { kind: "text", text: prose(70) }] },
];
const SESSIONS = { "Single reads": ["TT one", "TT gone"], "A run of reads": ["TT run"], "Two pictures": ["TT pair"], "A long session": ["TT long"] };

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

/** A one-page PDF with a title, a block of colour and a line, written by hand so the check needs no library. */
function writePdf(to) {
  const text = "BT /F1 40 Tf 72 690 Td (Launch report) Tj ET 0.24 0.6 1 rg 72 380 468 260 re f 0 0 0 rg BT /F1 16 Tf 72 340 Td (Three screens, one flow.) Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const offsets = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(to, out, "latin1");
}

fs.writeFileSync(path.join(scratchDir, "fake-script.json"), JSON.stringify(SCRIPT));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-toolthumbs-home-"));
writePdf(at("report.pdf"));
fs.writeFileSync(at("main.ts"), "export const main = () => console.log(\"hello\");\n");

const W = 1100, H = 820;
const app = await launchLiveApp({
  name: "toolthumbs", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: path.join(scratchDir, "fake-script.json"), REALM_HTML_MENUS: "1" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const LOG = `[...document.querySelectorAll(".transcript")].find((t) => t.checkVisibility())`;
/** The tool card whose read names `name`. */
const CARD = (name) => `[...(${LOG})?.querySelectorAll(".tool-card") ?? []].find((c) => c.querySelector(":scope > .tool-row .tool-file-name")?.textContent === ${JSON.stringify(name)})`;
const GROUP = `(${LOG})?.querySelector(".tool-group")`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/\\/(?:Users|home)\\/[^/\\s]+/g, "/Users/ada").replace(/\\/(?:private\\/)?(?:var\\/folders|tmp)\\/[^\\s]*?realm-toolthumbs-script-[^/\\s]+/g, "~/work");
  return true; })()`);

/** A capture of `el`'s box with a margin, at the window's two pixels a point. */
async function shot(name, el) {
  await stub();
  const clip = await ev(`(() => { const r = ${el}?.getBoundingClientRect(); if (!r) return null; const pad = 24;
    const x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad); return { x, y, width: Math.min(r.width + pad * 2, innerWidth - x), height: Math.min(r.height + pad * 2, innerHeight - y) }; })()`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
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

async function openSession(title) {
  await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
  await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes(${JSON.stringify(title)}));
    r?.click(); return !!r; })()`), 10_000, `${title} row`);
  await sleep(800);
  await until(() => ev(`!!(${LOG})?.querySelector(".tool-card, .tool-group")`), 20_000, `${title} calls`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: H - 5 });
}

/** `count` pictures are in `scope`'s strips and decoded: a PDF's first page arrives well after the images do.
 *  A build without thumbnails never has them, so running out of time is an answer too. */
const loaded = (scope, count) => until(() => ev(`(() => { const imgs = [...(${scope}?.querySelectorAll(".tool-thumbs img") ?? [])];
  return imgs.length >= ${count} && imgs.every((i) => i.complete && i.naturalWidth > 0); })()`), 10_000, "thumbnails").then(() => true, () => false);

/** A strip's pictures: name, box, whether its corner is cut and its edge drawn, and where the line's
 *  name starts. `nameSel` is the line's name inside `owner`. */
const strip = (owner, nameSel) => ev(`(() => { const o = ${owner}; if (!o) return null; const r1 = (v) => Math.round(v * 10) / 10;
  const s = o.querySelector(":scope > .tool-thumbs"); const name = o.querySelector(${JSON.stringify(nameSel)})?.getBoundingClientRect();
  const pics = s && !s.hidden ? [...s.querySelectorAll(".fc-pic")].map((b) => { const img = b.querySelector("img"); const r = img.getBoundingClientRect();
    return { name: b.getAttribute("aria-label"), title: b.title, left: r1(r.left), top: r1(r.top), w: r1(r.width), h: r1(r.height),
      corner: (img.style.clipPath || "").startsWith("path("), edge: !!b.querySelector(".fc-pic-edge path") }; }) : [];
  const rule = s && !s.hidden ? { left: r1(s.getBoundingClientRect().left), border: getComputedStyle(s).borderLeftWidth } : null;
  return { pics, rule, nameLeft: name ? r1(name.left) : null, glyphMid: (() => { const g = o.querySelector(".tool-status, .tool-ledger-mark")?.getBoundingClientRect(); return g ? r1(g.left + g.width / 2) : null; })(),
    present: !!s, hidden: s ? s.hidden : null }; })()`);

const near = (a, b, d = 1) => a !== null && b !== null && Math.abs(a - b) <= d;

async function checkSingle(look) {
  await openSession("Single reads");
  await loaded(CARD("wide.png"), 1);
  const one = await strip(CARD("wide.png"), ".tool-name");
  await shot(`${look}-single`, `(${LOG})?.querySelector(".transcript-col")`);
  row(`${look} one call: its picture shows under its row`, one?.pics.length === 1 && one.pics[0].name === "wide.png" && one.pics[0].title === "wide.png", one);
  row(`${look} one call: ${THUMB_H}px tall at the picture's own shape`, one?.pics.length === 1 && near(one.pics[0].h, THUMB_H, 0.5) && one.pics[0].w > one.pics[0].h * 1.8, one?.pics);
  row(`${look} one call: its left edge is the row's name`, one?.pics.length === 1 && near(one.pics[0].left, one.nameLeft), { left: one?.pics[0]?.left, name: one?.nameLeft });
  row(`${look} one call: a squircle corner with the picture's hairline on it`, one?.pics.length === 1 && one.pics[0].corner && one.pics[0].edge, one?.pics);
  row(`${look} one call: the rule hangs from the glyph`, !!one?.rule && near(one.rule.left, one.glyphMid, 1.5), { rule: one?.rule, glyph: one?.glyphMid });
  // The missing file's card is exactly its row: nothing drawn under it, no frame and no gap.
  const gone = await ev(`(() => { const c = ${CARD("gone.png")}; if (!c) return null; const s = c.querySelector(".tool-thumbs");
    return { card: Math.round(c.getBoundingClientRect().height * 10) / 10, row: Math.round(c.querySelector(".tool-row").getBoundingClientRect().height * 10) / 10,
      strip: s ? { hidden: s.hidden, pics: s.querySelectorAll(".fc-pic").length } : null }; })()`);
  row(`${look} missing file: no thumbnail, no frame, no gap`, !!gone && near(gone.card, gone.row, 0.5) && (!gone.strip || (gone.strip.hidden && gone.strip.pics === 0)), gone);
  // Opened, the large picture the card always drew stands in for the small one.
  await ev(`(() => { ${CARD("wide.png")}.querySelector(".tool-row").click(); return true; })()`);
  await sleep(700);
  const open = await ev(`(() => { const c = ${CARD("wide.png")}; return { small: !!c.querySelector(":scope > .tool-thumbs"), large: !!c.querySelector(".tool-media") }; })()`);
  row(`${look} one call opened: the large picture replaces the small one`, !open.small && open.large, open);
  await shot(`${look}-single-open`, CARD("wide.png"));
  await ev(`(() => { ${CARD("wide.png")}.querySelector(".tool-row").click(); return true; })()`);
  await sleep(500);
}

async function checkRun(look) {
  await openSession("A run of reads");
  await loaded(GROUP, 4);
  const label = await ev(`${GROUP}?.querySelector(".tool-group-label")?.textContent ?? null`);
  row(`${look} folded run: its line counts the pictures as their own part`, label === "Viewed 4 images, read 2 files, ran 1 command", label);
  const closed = await strip(GROUP, ".tool-group-label");
  await shot(`${look}-run-closed`, GROUP);
  row(`${look} folded run: one strip of the run's pictures, in order, each once, the missing one left out`,
    JSON.stringify(closed?.pics.map((p) => p.name)) === JSON.stringify(["wide.png", "tall.png", "square.png", "report.pdf"]), closed?.pics.map((p) => p.name));
  row(`${look} folded run: every thumbnail ${THUMB_H}px tall, from the line's words`,
    !!closed?.pics.length && closed.pics.every((p) => near(p.h, THUMB_H, 0.5) && near(p.top, closed.pics[0].top, 0.5)) && near(closed.pics[0].left, closed.nameLeft), { pics: closed?.pics, name: closed?.nameLeft });
  row(`${look} folded run: each keeps its shape (wide, tall, square, a page)`, closed?.pics.length === 4
    && closed.pics[0].w > closed.pics[0].h && closed.pics[1].w < closed.pics[1].h && near(closed.pics[2].w, closed.pics[2].h, 2) && closed.pics[3].w < closed.pics[3].h, closed?.pics);
  row(`${look} folded run: every corner cut and edged`, !!closed?.pics.length && closed.pics.every((p) => p.corner && p.edge), closed?.pics);
  await ev(`(() => { ${GROUP}.querySelector(".tool-group-row").click(); return true; })()`);
  await sleep(800);
  await loaded(GROUP, 5);
  const opened = await ev(`(() => { const g = ${GROUP};
    return { runStrip: !!g.querySelector(":scope > .tool-thumbs:not([hidden])"),
      cards: [...g.querySelectorAll(".tool-card")].map((c) => [c.querySelector(".tool-file-name")?.textContent ?? c.querySelector(".tool-name")?.textContent,
        [...c.querySelectorAll(":scope > .tool-thumbs:not([hidden]) .fc-pic")].map((b) => b.getAttribute("aria-label"))]) }; })()`);
  await shot(`${look}-run-open`, GROUP);
  row(`${look} opened run: the strip goes and each call shows its own`, !opened.runStrip
    && JSON.stringify(opened.cards.filter(([, p]) => p.length).map(([n]) => n)) === JSON.stringify(["wide.png", "tall.png", "square.png", "report.pdf", "wide.png"]), opened);
  row(`${look} opened run: the .ts file and the missing picture stay plain lines`, opened.cards.filter(([n, p]) => (n === "main.ts" || n === "gone.png") && p.length === 0).length === 2, opened.cards);
  await ev(`(() => { ${GROUP}.querySelector(".tool-group-row").click(); return true; })()`);
  await sleep(500);
}

async function checkPair(look) {
  await openSession("Two pictures");
  await loaded(GROUP, 2);
  const seen = await strip(GROUP, ".tool-group-label");
  const label = await ev(`${GROUP}?.querySelector(".tool-group-label")?.textContent ?? null`);
  await shot(`${look}-pair`, GROUP);
  row(`${look} a run of only pictures: its line says so, over its pictures`, label === "Viewed 2 images" && seen?.pics.length === 2, { label, pics: seen?.pics });
}

/** The run's pictures arrive while it is above the view: the words under the reader stay where they were. */
async function checkStill(look) {
  await openSession("A long session");
  await sleep(1000);
  const before = await ev(`(() => { const t = ${LOG}; const g = ${GROUP}; if (!t || !g) return null;
    const s = g.querySelector(":scope > .tool-thumbs"); return { loaded: !!s && !s.hidden, top: t.scrollTop, height: t.scrollHeight, client: t.clientHeight }; })()`);
  row(`${look} still: the run's pictures were not asked for at the foot of a long log`, !!before && !before.loaded, before);
  // A screen and a half above the run: it is now within the screen ahead of the view.
  await ev(`(() => { const t = ${LOG}; const g = ${GROUP}; const off = g.getBoundingClientRect().bottom - t.getBoundingClientRect().top + t.scrollTop;
    t.scrollTop = off + t.clientHeight * 0.5; return true; })()`);
  await sleep(60);
  const mark = await ev(`(() => { const t = ${LOG}; const tr = t.getBoundingClientRect();
    const p = [...t.querySelectorAll(".md p")].find((x) => x.getBoundingClientRect().top > tr.top + 120);
    p.dataset.ttAnchor = ""; return { text: p.textContent.slice(0, 14), top: Math.round(p.getBoundingClientRect().top - tr.top), scrollTop: Math.round(t.scrollTop) }; })()`);
  const came = await loaded(GROUP, 2);
  await sleep(400);
  const after = await ev(`(() => { const t = ${LOG}; const p = t.querySelector("[data-tt-anchor]"); const s = ${GROUP}.querySelector(":scope > .tool-thumbs");
    return { top: Math.round(p.getBoundingClientRect().top - t.getBoundingClientRect().top), scrollTop: Math.round(t.scrollTop), strip: s && !s.hidden ? Math.round(s.getBoundingClientRect().height) : 0 }; })()`);
  row(`${look} still: the pictures came while the run was above the view`, came, after);
  row(`${look} still: the reader's words did not move when they did`, near(mark.top, after.top, 1), { before: mark, after });
}

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon" };
const LOOKS = [["atomize", { ...HIS, "ui.theme": "dark" }], ["one-light", { ...HIS, "ui.theme": "light" }]];

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  const art = path.join(REPO, "apps/desktop/src/renderer/src/assets/onboarding/welcome.jpg");
  for (const [name, [a, b]] of Object.entries(SHAPES)) {
    // Cut in main, which has an image library; the check's own Node has none.
    await main.eval(`(() => { const { nativeImage } = require("electron"); const img = nativeImage.createFromPath(${JSON.stringify(art)});
      const { width, height } = img.getSize(); const unit = Math.min(width / ${a}, height / ${b}) * 0.9; const w = Math.round(${a} * unit), h = Math.round(${b} * unit);
      require("fs").writeFileSync(${JSON.stringify(at(name))}, img.crop({ x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), width: w, height: h }).toPNG()); return true; })()`);
  }
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const atlas = (await api.call("spaces.list", {}))[0];
  for (const [title, prompts] of Object.entries(SESSIONS)) {
    const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title });
    for (const prompt of prompts) {
      await api.call("sessions.send", { id: session.id, text: prompt, attachments: [], mentions: [] });
      await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, `${title} reply`);
    }
  }

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app') && !document.querySelector(".onboarding")`), 30_000, "app after reload");

  let first = true;
  for (const [look, settings] of LOOKS) {
    for (const [key, value] of Object.entries(settings)) await api.call("settings.set", { key, value });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 30_000, `${look} mode`);
    await emulate();
    await sleep(800);
    row(`${look}: the look is on`, true, { theme: await ev(`document.documentElement.dataset.theme ?? null`) });
    // The still check needs a window that has drawn none of the long run's pictures yet: the first look only.
    if (first) await checkStill(look);
    first = false;
    await checkSingle(look);
    await checkRun(look);
    await checkPair(look);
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
