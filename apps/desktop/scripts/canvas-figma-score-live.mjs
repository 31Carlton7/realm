/**
 * Live check: a Figma import scored against Figma's own pictures (Boards K4c), in the built app, on a
 * scratch home, against a made-up Figma this script serves on 127.0.0.1. No real Figma, no token, no
 * keychain: the server takes the fake only with the fake agent every live check boots with.
 *
 *   pnpm build && node apps/desktop/scripts/canvas-figma-score-live.mjs
 *
 * The made-up file holds four components, and "Figma's pictures" of them are drawn here from plain SVG,
 * apart from Realm's converter:
 *   Button   a rounded rectangle
 *   Badge    a rectangle turned 15 degrees clockwise (Figma's REST rotation +0.2618)
 *   Icon     a ring made by a boolean subtract, which Figma gives as an SVG
 *   Broken   a square whose picture from Figma is a circle: it must come in as that picture
 * Rows:
 *   scores     Button, Badge and Icon say editable, Broken says picture
 *   picture    Broken's body is Figma's PNG, and drawn on a board it is the circle
 *   progress   the job says "Checking components against Figma", counted out of 4
 *   tidy       the scratch library is gone and the picture cache kept nothing from the check
 *   timing     40 components of three variants each: how long the import and its check take, beside
 *              how long a board's own picture of a small card takes
 *   errors     no renderer errors
 * Pictures (Figma's and ours, side by side) and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-figma-score-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  write();
};
const save = (name, bytes) => { for (const dir of outs) fs.writeFileSync(path.join(dir, name), bytes); console.log(`SCREENSHOT ${name}`); };

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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

/** A PNG's pixels (8-bit RGB or RGBA, not interlaced). */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 4;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = { 2: 3, 6: 4 }[d[9]]; }
    else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      px[o + x] = (raw[src + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255;
    }
  }
  return { w, h, bpp, px };
}
/** A pixel as [r, g, b], laid on white. */
const pixel = (img, x, y) => {
  const o = (y * img.w + x) * img.bpp, a = img.bpp === 4 ? img.px[o + 3] / 255 : 1;
  return [0, 1, 2].map((k) => Math.round(img.px[o + k] * a + 255 * (1 - a)));
};
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 24);

/* ── The made-up file ──────────────────────────────────────────────────────────────────────────── */

const KEY = "ScoreCheckKit0123456789";
const TOKEN = "figd_made-up-live-token-0123456789";
const box = (x, y, width, height) => ({ x, y, width, height });
const fill = (hex) => [{ type: "SOLID", color: { r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 } }];
const node = (id, name, type, b, extra = {}) => ({ id, name, type, absoluteBoundingBox: b, fills: [], strokes: [], effects: [], ...extra });

const TURN = Math.PI / 12;
const [C, S] = [Math.cos(TURN), Math.sin(TURN)];
const RING_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none"><path fill-rule="evenodd" clip-rule="evenodd" d="M12 0a12 12 0 1 0 0 24a12 12 0 1 0 0-24zM12 6a6 6 0 1 1 0 12a6 6 0 1 1 0-12z" fill="#1F8F4E"/></svg>`;

/** Each component: its node, and Figma's picture of it as plain SVG at its own size. */
const FOUR = [
  { name: "Button", node: node("10:1", "Button", "COMPONENT", box(0, 0, 120, 40), { fills: fill("#0A66FF"), cornerRadius: 8 }),
    svg: `<rect width="120" height="40" rx="8" fill="#0A66FF"/>`, w: 120, h: 40 },
  { name: "Badge", node: node("10:2", "Badge", "COMPONENT", box(0, 100, 80, 48), {
      children: [node("10:21", "Tilt", "RECTANGLE", box(40 - (56 * C + 20 * S) / 2, 124 - (56 * S + 20 * C) / 2, 56 * C + 20 * S, 56 * S + 20 * C), { rotation: TURN, fills: fill("#FF7A00"), cornerRadius: 4 })] }),
    svg: `<rect x="12" y="14" width="56" height="20" rx="4" fill="#FF7A00" transform="rotate(15 40 24)"/>`, w: 80, h: 48 },
  { name: "Icon", node: node("10:3", "Icon", "COMPONENT", box(0, 200, 32, 32), {
      children: [node("10:31", "Ring", "BOOLEAN_OPERATION", box(4, 204, 24, 24), { booleanOperation: "SUBTRACT", fills: fill("#1F8F4E"),
        children: [node("10:32", "Outer", "ELLIPSE", box(4, 204, 24, 24)), node("10:33", "Hole", "ELLIPSE", box(10, 210, 12, 12))] })] }),
    svg: `<circle cx="16" cy="16" r="12" fill="#1F8F4E"/><circle cx="16" cy="16" r="6" fill="#FFFFFF"/>`, w: 32, h: 32 },
  { name: "Broken", node: node("10:4", "Broken", "COMPONENT", box(0, 300, 64, 64), { fills: fill("#8A2BE2") }),
    svg: `<circle cx="32" cy="32" r="32" fill="#8A2BE2"/>`, w: 64, h: 64 },
];

/** Forty sets of three: one colour all over, rounded, and a pill. */
const SETS = Array.from({ length: 40 }, (_, i) => {
  const hex = `#${[40 + i * 5, 90 + i * 3, 200 - i * 4].map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  const id = (k) => `${100 + i}:${k}`;
  const kinds = [["Flat", 0], ["Round", 10], ["Pill", 20]];
  return {
    set: node(id(0), `Swatch ${i + 1}`, "COMPONENT_SET", box(0, 1000 + i * 60, 400, 40), {
      componentPropertyDefinitions: { Style: { type: "VARIANT", defaultValue: "Flat", variantOptions: kinds.map(([k]) => k) } },
      children: kinds.map(([k, r], j) => node(id(j + 1), `Style=${k}`, "COMPONENT", box(j * 140, 1000 + i * 60, 96, 40), { fills: fill(hex), cornerRadius: r })),
    }),
    svgs: Object.fromEntries(kinds.map(([, r], j) => [id(j + 1), `<rect width="96" height="40" rx="${r}" fill="${hex}"/>`])),
  };
});

const NODES = Object.fromEntries([...FOUR.map((c) => [c.node.id, { document: c.node, components: {}, componentSets: {} }]),
  ...SETS.map((s) => [s.set.id, { document: s.set, components: {}, componentSets: {} }])]);
const FILE = {
  name: "Score Check Kit", version: "1", lastModified: "2026-12-30T00:00:00Z",
  document: { children: [{ id: "0:1", name: "Components", type: "CANVAS", children: Object.values(NODES).map((n) => ({ id: n.document.id, name: n.document.name, type: n.document.type, absoluteBoundingBox: n.document.absoluteBoundingBox })) }] },
};

/** Figma's PNGs at scale 2, by node id: drawn in the app's own page from plain SVG. */
const PNGS = new Map();

function fakeFigma() {
  const answer = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const p = url.pathname;
    const here = `http://127.0.0.1:${server.address().port}`;
    if (p.startsWith("/pictures/")) {
      const id = decodeURIComponent(p.slice("/pictures/".length, p.lastIndexOf(".")));
      if (p.endsWith(".svg") && id === "10:31") { res.writeHead(200, { "content-type": "image/svg+xml" }); return res.end(RING_SVG); }
      const png = PNGS.get(id);
      if (!png) return answer(res, 404, { err: "no picture" });
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(png);
    }
    if (req.headers["x-figma-token"] !== TOKEN) return answer(res, 403, { status: 403, err: "Invalid token" });
    if (p === "/v1/me") return answer(res, 200, { handle: "made-up maker" });
    const m = /^\/v1\/(files|images)\/([^/]+)(\/[a-z_]+)?$/.exec(p);
    if (!m || m[2] !== KEY) return answer(res, 404, { status: 404, err: "Not found" });
    const [, kind, , tail] = m;
    if (kind === "files" && !tail) return answer(res, 200, FILE);
    if (tail === "/nodes") return answer(res, 200, { name: FILE.name, nodes: Object.fromEntries(url.searchParams.get("ids").split(",").map((id) => [id, NODES[id] ?? null])) });
    if (tail === "/images") return answer(res, 200, { meta: { images: {} } });
    if (kind === "images") {
      const ext = url.searchParams.get("format") === "svg" ? "svg" : "png";
      return answer(res, 200, { err: null, images: Object.fromEntries(url.searchParams.get("ids").split(",").map((id) => [id, `${here}/pictures/${encodeURIComponent(id)}.${ext}`])) });
    }
    answer(res, 404, { status: 404, err: "Not found" });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

/* ── Driving the app ───────────────────────────────────────────────────────────────────────────── */

let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 10 minutes`); process.exit(1); }, 600_000).unref();

let app = null;
let api = null;
let fake = null;
const errors = [];
const ev = (expr) => limit(app.page.eval(expr), 60_000, `page: ${expr.slice(0, 80)}`);
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

/** Draws each SVG at twice its size on a canvas in the app's page, as Figma's PNG of it. */
async function drawFigma(list) {
  const out = await ev(`(async () => {
    const out = {};
    for (const [id, svg, w, h] of ${js(list)}) {
      const img = new Image();
      img.src = "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' + svg + '</svg>');
      await img.decode();
      const c = document.createElement("canvas");
      c.width = w * 2; c.height = h * 2;
      c.getContext("2d", { colorSpace: "srgb" }).drawImage(img, 0, 0, w * 2, h * 2);
      out[id] = c.toDataURL("image/png").split(",")[1];
    }
    return out;
  })()`);
  for (const [id, b64] of Object.entries(out)) PNGS.set(id, Buffer.from(b64, "base64"));
}

const CHECKING = "Checking components against Figma";
/** Imports `nodes` into `board` and watches its job until it ends: every step seen, and when. */
async function importInto(spaceId, board, nodes) {
  const seen = [];
  const start = Date.now();
  const { job } = await api.call("canvas.figmaImport", { spaceId, board, link: `https://www.figma.com/design/${KEY}/Score-Check-Kit`, nodes, keep: "board" });
  let last = null;
  await until(async () => {
    last = await api.call("canvas.figmaJob", { spaceId, board });
    if (last && (seen.at(-1)?.step !== last.step || seen.at(-1).done !== last.done)) seen.push({ at: Date.now() - start, step: last.step, done: last.done, total: last.total });
    return last && last.job === job && ["done", "failed", "cancelled"].includes(last.state);
  }, 480_000, `the import into ${board}`);
  return { job: last, seen, ms: Date.now() - start };
}

try {
  at("boot");
  fake = await fakeFigma();
  app = await launchLiveApp({ name: "canvas-figma-score", inspect: true, env: { REALM_FAKE_FIGMA: `http://127.0.0.1:${fake.address().port}` },
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
  app.page.on("Runtime.exceptionThrown", (p) => errors.push("EXC " + (p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)));
  app.page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push("ERROR " + p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300)); });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(app.page, "Boards");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = space.folderPath;
  for (const name of ["score", "timing"]) {
    fs.mkdirSync(path.join(root, "boards", `${name}.board`, "cards"), { recursive: true });
    fs.writeFileSync(path.join(root, "boards", `${name}.board`, "board.json"), js({ format: "realm-board/1", title: name, cards: [] }) + "\n");
  }

  at("figma's pictures");
  await drawFigma([...FOUR.map((c) => [c.node.id, c.svg, c.w, c.h]),
    ...SETS.flatMap((s) => s.set.children.map((v) => [v.id, s.svgs[v.id], 96, 40]))]);
  row("Figma's pictures are drawn from plain SVG", PNGS.size === 4 + 120, { pictures: PNGS.size });

  at("connect");
  const status = await api.call("canvas.figmaConnect", { token: TOKEN });
  row("the made-up Figma takes the made-up token, kept in the scratch home and not the keychain", status.connected && fs.existsSync(path.join(app.home, "figma-token.json")), status);

  at("import four");
  const cache = path.join(app.home, "cache", "card-pictures");
  const cachedBefore = files(cache).length;
  const four = await importInto(space.id, "boards/score.board", FOUR.map((c) => c.node.id));
  const reports = Object.fromEntries((four.job.result?.reports ?? []).map((r) => [r.name, r.score ?? null]));
  const kinds = Object.fromEntries(FOUR.map((c) => [c.name, reports[c.name]?.kind ?? null]));
  row("the import finishes", four.job.state === "done", { state: four.job.state, error: four.job.error, notices: four.job.result?.notices });
  row("the plain button, the turned badge and the boolean icon say editable; the broken one says picture",
    js(kinds) === js({ Button: "editable", Badge: "editable", Icon: "editable", Broken: "picture" }), reports);
  const checking = four.seen.filter((s) => s.step === CHECKING);
  row("the job's step counts the components it has checked", checking.some((s) => s.done > 0) && checking.every((s) => s.total === 4), four.seen);
  row("the check kept no picture in the cache and left no scratch library", files(cache).length === cachedBefore && files(path.join(app.home, "cache", "figma-check")).length === 0,
    { cachedBefore, cachedAfter: files(cache).length, scratch: files(path.join(app.home, "cache", "figma-check")) });

  at("ours beside figma's");
  const libId = four.job.result.library.id;
  const libDir = path.join(root, "boards", "score.board", "libraries", libId);
  const library = JSON.parse(fs.readFileSync(path.join(libDir, "library.json"), "utf8"));
  const bodyOf = (name) => fs.readFileSync(path.join(libDir, library.components.find((c) => c.name === name).variants[0].file), "utf8");
  const brokenBody = bodyOf("Broken");
  const brokenPng = /src="(assets\/[0-9a-f]{16}\.png)"/.exec(brokenBody)?.[1];
  row("the broken one's body is Figma's own PNG", brokenBody.startsWith("<div data-figma-picture") && !!brokenPng &&
    fs.readFileSync(path.join(libDir, brokenPng)).equals(PNGS.get("10:4")), { body: brokenBody.slice(0, 200) });
  row("the icon's boolean is Figma's SVG as a picture, not written into the page", /<img [^>]*src="assets\/[0-9a-f]{16}\.svg"/.test(bodyOf("Icon")) && !bodyOf("Icon").includes("<svg"), { body: bodyOf("Icon").slice(0, 300) });
  for (const c of FOUR) {
    const card = `cards/ours-${c.name.toLowerCase()}.html`;
    fs.writeFileSync(path.join(root, "boards", "score.board", card), `<style>html, body { margin: 0; }</style><div data-rc="${libId}/${c.name}"></div>\n`);
    const { png } = await api.call("canvas.cardPicture", { spaceId: space.id, board: "boards/score.board", card, w: c.w, h: c.h, urgent: true });
    save(`figma-${c.name.toLowerCase()}.png`, PNGS.get(c.node.id));
    save(`ours-${c.name.toLowerCase()}.png`, Buffer.from(png, "base64"));
    if (c.name === "Broken") {
      const ours = decodePng(Buffer.from(png, "base64"));
      row("the broken one, on a board, draws Figma's circle and not the square", near(pixel(ours, 4, 4), [255, 255, 255]) && near(pixel(ours, 64, 64), [138, 43, 226]),
        { corner: pixel(ours, 4, 4), middle: pixel(ours, 64, 64) });
    }
    if (c.name === "Badge") {
      // Turned clockwise, the bar's left end sits low and its right end high.
      const ours = decodePng(Buffer.from(png, "base64"));
      const orange = (x, y) => near(pixel(ours, x, y), [255, 122, 0]);
      row("the badge turns clockwise, as Figma's picture does", orange(30, 34) && orange(130, 62) && !orange(30, 62) && !orange(130, 34),
        { leftHigh: pixel(ours, 30, 34), rightLow: pixel(ours, 130, 62), leftLow: pixel(ours, 30, 62), rightHigh: pixel(ours, 130, 34) });
    }
  }

  at("a board's picture");
  // Where the time goes: a board's own picture of a small card, drawn fresh each time, with nothing scored.
  const plain = [];
  for (let i = 0; i < 10; i++) {
    const card = `cards/plain-${i}.html`;
    fs.writeFileSync(path.join(root, "boards", "score.board", card), `<style>html, body { margin: 0; }</style><div style="width: 96px; height: 40px; background: #0a66ff; border-radius: ${i}px"></div>\n`);
    const t = Date.now();
    await api.call("canvas.cardPicture", { spaceId: space.id, board: "boards/score.board", card, w: 96, h: 40, urgent: true });
    plain.push(Date.now() - t);
  }

  at("import forty");
  const forty = await importInto(space.id, "boards/timing.board", SETS.map((s) => s.set.id));
  const fortyKinds = (forty.job.result?.reports ?? []).map((r) => r.score?.kind ?? "none");
  const began = forty.seen.find((s) => s.step === CHECKING)?.at ?? null;
  const ended = forty.seen.find((s, i) => i > 0 && forty.seen[i - 1].step === CHECKING && s.step !== CHECKING)?.at ?? null;
  const checkMs = began !== null && ended !== null ? ended - began : null;
  const timing = { importMs: forty.ms, checkMs, msPerVariant: checkMs === null ? null : Math.round(checkMs / 120), boardPictureMs: plain, variants: 120, editable: fortyKinds.filter((k) => k === "editable").length, picture: fortyKinds.filter((k) => k === "picture").length };
  // Timed, not held to a minute: on GitHub's runners a picture from the hidden window costs about half a
  // second on Linux and a second on a Mac, whatever is scored. `boardPictureMs` is that cost alone.
  row("forty components of three variants import and are checked, and how long it takes", forty.job.state === "done" && fortyKinds.length === 40, { ...timing, withinAMinute: timing.importMs < 60_000 });
  row("all forty plain swatches say editable", timing.editable === 40, { kinds: fortyKinds });
  for (const dir of outs) fs.writeFileSync(path.join(dir, "timing.json"), JSON.stringify({ ...timing, steps: forty.seen }, null, 2));

  const errs = errors.filter((e) => !e.includes("Autofill"));
  row("no renderer errors", errs.length === 0, errs.slice(0, 6));
} catch (err) {
  row("the check ran to the end", false, `${step}: ${String(err?.stack ?? err)}`);
} finally {
  api?.close();
  await app?.stop().catch(() => {});
  fake?.closeAllConnections?.();
  fake?.close();
  write();
  process.exit(process.exitCode ?? 0);
}
