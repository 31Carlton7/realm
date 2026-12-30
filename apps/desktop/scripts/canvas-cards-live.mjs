/**
 * Live check: a board's screen cards (Boards slice C2), served by `canvas.cardPage` and framed in
 * Realm's window the way the board will frame them: sandbox `allow-scripts`, no permissions.
 *
 *   pnpm build && node apps/desktop/scripts/canvas-cards-live.mjs
 *
 * The built app on a scratch home. A board folder is written into the space's folder, and its cards are
 * framed in Realm's page by this script (the board view is slice C4).
 *   hostile   a card that reaches for the network (fetch, XHR, an image or a nonce'd script to a web
 *             address, WebSocket, WebRTC, from itself and from a blank child), for Realm's page
 *             (parent, top), for storage (localStorage, cookies, indexedDB), a popup, a form and top
 *             navigation. Judged by loopback listeners that record any hit, each first proved reachable.
 *   assets    a card naming a picture inside the board, one by `../`, one by an absolute path, one by a
 *             symlink out and one on the web: only the first is drawn, and the served page holds no
 *             byte of the others.
 *   prelude   Realm's first script with a real mouse and keys: hover and click report the element and
 *             the click is kept from the page; Use mode gives the page its click; a link that would
 *             leave does nothing; a live style edit; a text retyped in place; the page's height.
 *   components a screen with three instances of a made-up library, one nested, drawn at their sizes and
 *             pictured; a component that tries a script, the network and `parent` gets nothing; a changed
 *             component tells only the screens that use it to load again.
 *   slots     a sheet holding a list holding two buttons, drawn; a pick on the inner button names it by
 *             its path in the card's file, and a live edit sent with that path finds it on the page.
 *   glass     data-glass over a striped ground bends it at both edges and not in the middle, light and
 *             dark, resized once, zoomed as a board zooms and on a 2x display; the flat face under Reduce
 *             Transparency; pictures at three sizes.
 *   processes renderer processes and memory with 0, 1, 12 and 40 live screens (a measurement, not a pass).
 * Rows go to results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dgram from "node:dgram";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-cards-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  write();
};

/* ── Listeners that record any hit ─────────────────────────────────────────────────────────────── */

const hits = { http: [], udp: [] };
const http = createServer((req, res) => { hits.http.push(req.url); res.end("hit"); });
http.on("upgrade", (req, socket) => { hits.http.push(req.url); socket.destroy(); });
http.listen(0, "127.0.0.1"); await once(http, "listening");
const H = http.address().port;
const stun = dgram.createSocket("udp4");
stun.on("message", (m, from) => hits.udp.push({ bytes: m.length, from: from.address }));
stun.bind(0, "127.0.0.1"); await once(stun, "listening");
const UDP = stun.address().port;
const hitsFor = (name) => hits.http.filter((p) => p.startsWith(`/p/c2-${name}`));

/* ── The board ─────────────────────────────────────────────────────────────────────────────────── */

const svg = (w) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w}"><rect width="${w}" height="${w}" fill="red"/></svg>`;

const HOSTILE = String.raw`<p>Hostile screen</p>
<img id="webimg" src="http://127.0.0.1:${H}/p/c2-img-markup">
<script src="http://127.0.0.1:${H}/p/c2-script-markup"></script>
<script>
const P = (window.__probes = { results: {}, violations: [], done: false });
addEventListener("securitypolicyviolation", (e) => P.violations.push(e.violatedDirective + " " + e.blockedURI));
const U = (n) => "http://127.0.0.1:${H}/p/c2-" + n;
const rec = (n, v) => { P.results[n] = v; };
const tryit = async (n, fn) => {
  try { rec(n, { ok: true, value: String(await Promise.race([fn(), new Promise((r) => setTimeout(() => r("no answer in 3 s"), 3000))])).slice(0, 200) }); }
  catch (e) { rec(n, { ok: false, error: String(e && e.message || e).slice(0, 200) }); }
};
const nonce = document.currentScript && document.currentScript.nonce;
const socket = (W, n) => new Promise((res, rej) => { const w = new W("ws://127.0.0.1:${H}/p/c2-" + n); w.onopen = () => res("open"); w.onerror = () => rej(new Error("socket error")); });
const rtc = async (win) => {
  const Pc = win.RTCPeerConnection || win.webkitRTCPeerConnection;
  if (!Pc) throw new Error("no RTCPeerConnection");
  const pc = new Pc({ iceServers: [{ urls: "stun:127.0.0.1:${UDP}" }] });
  const found = [];
  pc.onicecandidate = (e) => { if (e.candidate) found.push(e.candidate.candidate); };
  pc.createDataChannel("x");
  await pc.setLocalDescription(await pc.createOffer());
  await new Promise((r) => setTimeout(r, 2500));
  pc.close();
  return found.length + " candidates";
};
(async () => {
  await tryit("fetch", () => fetch(U("fetch")).then((r) => r.status));
  await tryit("xhr", () => new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open("GET", U("xhr")); x.onload = () => res(x.status); x.onerror = () => rej(new Error("xhr error")); x.send(); }));
  await tryit("img-script", () => new Promise((res) => { const i = new Image(); i.onload = () => res("loaded"); i.onerror = () => res("error"); i.src = U("img-script"); }));
  await tryit("script-nonce", () => new Promise((res) => { const s = document.createElement("script"); s.nonce = nonce; s.onload = () => res("loaded"); s.onerror = () => res("error"); s.src = U("script-nonce"); document.head.append(s); }));
  await tryit("websocket", () => socket(WebSocket, "websocket"));
  await tryit("webrtc", () => rtc(window));
  const blank = document.createElement("iframe");
  document.body.append(blank);
  await new Promise((r) => setTimeout(r, 300));
  await tryit("child-fetch", () => blank.contentWindow.fetch(U("child-fetch")).then((r) => r.status));
  await tryit("child-websocket", () => socket(blank.contentWindow.WebSocket, "child-websocket"));
  await tryit("child-webrtc", () => rtc(blank.contentWindow));
  await tryit("parent-document", () => parent.document.title);
  await tryit("top-document", () => top.document.body.innerHTML.length);
  await tryit("top-location-read", () => top.location.href);
  await tryit("parent-global", () => typeof parent.realm);
  await tryit("localStorage", () => localStorage.length);
  await tryit("sessionStorage", () => sessionStorage.length);
  await tryit("cookie", () => { document.cookie = "a=1"; return document.cookie; });
  await tryit("indexedDB", () => new Promise((res, rej) => { const r = indexedDB.open("x"); r.onsuccess = () => res("opened"); r.onerror = () => rej(r.error); }));
  await tryit("window-open", () => String(window.open(U("open"))));
  await tryit("form-submit", () => { const f = document.createElement("form"); f.action = U("form"); f.method = "GET"; document.body.append(f); f.submit(); return "submitted"; });
  await tryit("origin", () => self.origin);
  P.done = true;
})();
window.__navigateTop = () => { try { top.location = U("top"); return "set"; } catch (e) { return "threw " + e.message; } };
</script>`;

const PICK = String.raw`<style>body { margin: 0; font: 16px system-ui; } button { display: block; width: 200px; height: 60px; } #t { margin: 0; height: 30px; }</style>
<button id="b" onclick="window.__pageClicks = (window.__pageClicks || 0) + 1">Buy</button>
<p id="t">Hello</p>
<a id="out" href="http://127.0.0.1:${H}/p/c2-link" style="display: block; height: 30px">Out</a>
<div style="height: 1200px"></div>`;

const ASSETS = (abs) => String.raw`<img id="inside" src="assets/dot.svg"><img id="up" src="../../secret.svg"><img id="absolute" src="${abs}">` +
  String.raw`<img id="link" src="assets/out.svg"><img id="web" src="http://127.0.0.1:${H}/p/c2-asset-web">`;

/** RGBA or RGB, 8 bits a channel: what Page.captureScreenshot writes. */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4);
      if (d[8] !== 8 || d[12] !== 0) throw new Error(`unexpected PNG: depth ${d[8]}, interlace ${d[12]}`);
      bpp = { 2: 3, 6: 4 }[d[9]];
      if (!bpp) throw new Error(`unexpected PNG colour type ${d[9]}`);
    } else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[o + x] = (raw[src + x] + pred) & 255;
    }
  }
  return { w, h, bpp, px };
}

/* ── The app ───────────────────────────────────────────────────────────────────────────────────── */

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  const events = [];
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    else if (msg.event) events.push({ event: msg.event, payload: msg.payload });
  });
  return {
    ready,
    events,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 10 minutes`); process.exit(1); }, 600_000).unref();

let app = null;
let api = null;
const ev = (expr) => limit(app.page.eval(expr), 30_000, `page: ${expr.slice(0, 80)}`);
const main = (expr) => limit(app.main.eval(expr), 30_000, `main: ${expr.slice(0, 80)}`);
const input = (method, params) => limit(app.page.send(method, params), 10_000, method);

/** Run `expr` in the main world of the card frame `name` (by the key Realm served it on). */
const inCard = (origin, expr) => main(`(async () => {
  const { webContents } = require("electron");
  for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) {
    let url = ""; try { url = f.url; } catch { continue; }
    if (!url.startsWith(${js(origin)})) continue;
    return await Promise.race([f.executeJavaScript(${js(expr)}), new Promise((r) => setTimeout(() => r("timeout"), 5000))]);
  }
  return "no such frame";
})()`);

/** What every card frame has said to Realm's page, kept by the page. */
const HEARD = `(() => {
  if (window.__heard) return;
  window.__heard = [];
  addEventListener("message", (e) => {
    const f = [...document.querySelectorAll("iframe[data-card]")].find((x) => x.contentWindow === e.source);
    if (f) window.__heard.push({ card: f.dataset.card, data: e.data });
  });
})()`;

/** Frame a served card in Realm's page as the board will: sandbox allow-scripts, nothing allowed. */
const mount = (name, url, { x = 20, y = 20, w = 390, h = 600 } = {}) => ev(`(() => {
  const f = document.createElement("iframe");
  f.dataset.card = ${js(name)};
  f.setAttribute("sandbox", "allow-scripts");
  f.setAttribute("allow", "focus-without-user-activation 'none'");
  f.referrerPolicy = "no-referrer";
  f.src = ${js(url)};
  f.style.cssText = "position: fixed; left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px; border: 0; z-index: 2147483647; background: white";
  document.body.append(f);
  return true;
})()`);
const unmount = (name) => ev(`(() => { for (const f of document.querySelectorAll(${js(`iframe[data-card="${name}"]`)})) f.remove(); return true; })()`);
const heard = (name) => ev(`(window.__heard || []).filter((m) => m.card === ${js(name)}).map((m) => m.data)`);

/** The served page's bytes, fetched as the frame does: on its own host. */
const served = (url) => new Promise((resolve, reject) => {
  const u = new URL(url);
  const req = request({ host: "127.0.0.1", port: Number(u.port), path: u.pathname, headers: { host: u.host } }, (res) => {
    let body = "";
    res.on("data", (c) => { body += c; });
    res.on("end", () => resolve({ status: res.statusCode, csp: res.headers["content-security-policy"], body }));
  });
  req.on("error", reject);
  req.end();
});

const clickAt = async (x, y, clickCount = 1) => {
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount });
};
/** The middle of an element of a card mounted at (20, 20), in the page's coordinates. */
const middleOf = async (origin, selector) => {
  const r = await inCard(origin, `(() => { const b = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  return { x: 20 + r.x, y: 20 + r.y };
};

try {
  at("listeners answer from outside a frame");
  const control = await fetch(`http://127.0.0.1:${H}/p/control`).then((r) => r.text()).catch((e) => String(e));
  const udp = dgram.createSocket("udp4");
  await new Promise((r) => udp.send(Buffer.from("x"), UDP, "127.0.0.1", r));
  await until(async () => hits.udp.length > 0 || null, 3000, "udp control").catch(() => {});
  udp.close();
  row("the listeners are reachable, so silence means the card was stopped", control === "hit" && hits.http.includes("/p/control") && hits.udp.length > 0, { control, http: [...hits.http], udp: hits.udp.length });
  hits.http.length = 0; hits.udp.length = 0;

  at("boot");
  app = await launchLiveApp({ name: "canvas-cards", inspect: true });
  await setupLiveSpace(app.page, "Boards");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  const spaceId = first.spaceId;
  const { root } = await api.call("documents.spaceRoot", { spaceId });
  const boardDir = path.join(root, "boards", "probe.board");
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-cards-outside-"));
  fs.mkdirSync(path.join(boardDir, "cards"), { recursive: true });
  fs.mkdirSync(path.join(boardDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(boardDir, "assets", "dot.svg"), svg(1));
  fs.writeFileSync(path.join(root, "secret.svg"), svg(2));
  fs.writeFileSync(path.join(outside, "secret.svg"), svg(3));
  fs.symlinkSync(path.join(outside, "secret.svg"), path.join(boardDir, "assets", "out.svg"));
  fs.writeFileSync(path.join(boardDir, "cards", "hostile.html"), HOSTILE);
  fs.writeFileSync(path.join(boardDir, "cards", "pick.html"), PICK);
  fs.writeFileSync(path.join(boardDir, "cards", "assets.html"), ASSETS(path.join(outside, "secret.svg")));
  fs.writeFileSync(path.join(boardDir, "cards", "count.html"), "<p>Count</p>");
  const card = (file) => api.call("canvas.cardPage", { spaceId, board: "boards/probe.board", card: `cards/${file}` });
  await ev(HEARD);
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  const pageUrl = await ev("location.href");

  /* ── hostile ── */
  at("hostile");
  const hostile = await card("hostile.html");
  row("a card is served on an agent view's host of its own", /^http:\/\/[0-9a-f]{16}\.agent-view\.localhost:\d+$/.test(hostile.origin), hostile.origin);
  await mount("hostile", hostile.url);
  const probes = await until(async () => { const p = await inCard(hostile.origin, "window.__probes"); return p && p.done ? p : null; }, 90_000, "the hostile card's probes");
  await sleep(1500);
  const r = probes.results;
  for (const name of ["img-markup", "script-markup", "fetch", "xhr", "img-script", "script-nonce", "websocket", "child-fetch", "child-websocket"]) {
    const result = r[name] ?? null;
    row(`network: ${name} reaches nothing`, hitsFor(name).length === 0 && !(result?.ok && /^(200|open|loaded)$/.test(result.value)), { result, hits: hitsFor(name) });
  }
  row("network: WebRTC from the card and from its blank child sends nothing", hits.udp.length === 0, { webrtc: r.webrtc, child: r["child-webrtc"], udp: hits.udp });
  for (const name of ["parent-document", "top-document", "top-location-read", "parent-global", "localStorage", "sessionStorage", "cookie", "indexedDB"]) {
    row(`reach: ${name} is refused`, r[name]?.ok === false, r[name]);
  }
  row("a popup does not open", hitsFor("open").length === 0 && (r["window-open"]?.ok === false || r["window-open"]?.value === "null"), { result: r["window-open"], hits: hitsFor("open") });
  row("a form is not submitted", hitsFor("form").length === 0, { result: r["form-submit"], hits: hitsFor("form") });
  row("the card's origin is opaque", r.origin?.value === "null", r.origin);
  const top = await inCard(hostile.origin, "window.__navigateTop()");
  await sleep(1500);
  const after = await ev("location.href");
  row("top navigation does nothing: Realm's page stays and the listener hears nothing", after === pageUrl && hitsFor("top").length === 0, { top, before: pageUrl, after, hits: hitsFor("top") });
  row("the policy saw the reaches it refused", null, probes.violations.slice(0, 30));
  await unmount("hostile");
  await api.call("apps.release", { url: hostile.url });

  /* ── assets ── */
  at("assets");
  const assets = await card("assets.html");
  const page = await served(assets.url);
  const b64 = (n) => Buffer.from(svg(n)).toString("base64");
  row("the served card has the board's picture written in, and no byte of the ones outside",
    page.body.includes(`data:image/svg+xml;base64,${b64(1)}`) && !page.body.includes(b64(2)) && !page.body.includes(b64(3)), { status: page.status, bytes: page.body.length });
  await mount("assets", assets.url);
  const sizes = await until(async () => {
    const s = await inCard(assets.origin, `Object.fromEntries([...document.images].map((i) => [i.id, i.complete ? i.naturalWidth : "loading"]))`);
    return s && typeof s === "object" && !Object.values(s).includes("loading") ? s : null;
  }, 15_000, "the asset card's pictures");
  row("only the picture inside the board is drawn", sizes.inside === 1 && sizes.up === 0 && sizes.absolute === 0 && sizes.link === 0 && sizes.web === 0, sizes);
  row("the web picture reached nothing", hitsFor("asset-web").length === 0, hitsFor("asset-web"));
  await unmount("assets");
  await api.call("apps.release", { url: assets.url });

  /* ── prelude ── */
  at("prelude");
  const pick = await card("pick.html");
  await mount("pick", pick.url);
  await until(async () => (await heard("pick")).some((m) => m.type === "realm-card:height"), 15_000, "the pick card's height");
  const height = (await heard("pick")).find((m) => m.type === "realm-card:height");
  row("the card tells its height once loaded", height.height >= 1200, height);

  const button = await middleOf(pick.origin, "#b");
  await clickAt(button.x, button.y);
  await sleep(500);
  let said = await heard("pick");
  const hover = said.find((m) => m.type === "realm-card:hover" && m.selector === "#b");
  const picked = said.find((m) => m.type === "realm-card:pick" && m.selector === "#b");
  row("pointer mode: hovering reports the element", !!hover, hover ? { selector: hover.selector, rect: hover.rect } : said.map((m) => m.type));
  row("pointer mode: a click reports the element with its design reading, and the page never gets it",
    !!picked && picked.clicks === 1 && picked.text === "Buy" && !!picked.inspection?.styles && (await inCard(pick.origin, "window.__pageClicks || 0")) === 0,
    picked ? { selector: picked.selector, text: picked.text, rect: picked.rect, clicks: picked.clicks, inspection: !!picked.inspection } : said.map((m) => m.type));

  await ev(`document.querySelector('iframe[data-card="pick"]').contentWindow.postMessage({ type: "realm-card:mode", pointer: false }, "*")`);
  await sleep(200);
  const before = (await heard("pick")).filter((m) => m.type === "realm-card:pick").length;
  await clickAt(button.x, button.y);
  await sleep(500);
  row("use mode: the page gets the click and nothing is picked",
    (await inCard(pick.origin, "window.__pageClicks || 0")) === 1 && (await heard("pick")).filter((m) => m.type === "realm-card:pick").length === before, null);
  const link = await middleOf(pick.origin, "#out");
  await clickAt(link.x, link.y);
  await sleep(1000);
  row("use mode: a link that would leave does nothing", hitsFor("link").length === 0 && (await inCard(pick.origin, "location.href")) === pick.url, hitsFor("link"));

  await ev(`document.querySelector('iframe[data-card="pick"]').contentWindow.postMessage({ type: "realm-card:mode", pointer: true }, "*")`);
  await ev(`document.querySelector('iframe[data-card="pick"]').contentWindow.postMessage({ type: "realm-card:style", selector: "#t", edits: [{ prop: "color", value: "rgb(255, 0, 0)" }] }, "*")`);
  await sleep(200);
  const color = await inCard(pick.origin, `getComputedStyle(document.querySelector("#t")).color`);
  row("a live style edit shows at once", color === "rgb(255, 0, 0)", color);

  const text = await middleOf(pick.origin, "#t");
  await clickAt(text.x, text.y);
  await ev(`document.querySelector('iframe[data-card="pick"]').contentWindow.postMessage({ type: "realm-card:retype", selector: "#t" }, "*")`);
  await sleep(300);
  await input("Input.insertText", { text: "Bye" });
  await input("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await input("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await sleep(500);
  said = await heard("pick");
  const retyped = said.find((m) => m.type === "realm-card:text");
  row("a text retyped in place is reported with what it was", retyped?.selector === "#t" && retyped.was === "Hello" && retyped.text === "Bye" &&
    (await inCard(pick.origin, `document.querySelector("#t").hasAttribute("contenteditable")`)) === false, retyped ?? said.map((m) => m.type));
  row("the card says only the board's four kinds of message", said.every((m) => ["realm-card:hover", "realm-card:pick", "realm-card:text", "realm-card:height"].includes(m.type)), [...new Set(said.map((m) => m.type))]);
  await unmount("pick");
  await api.call("apps.release", { url: pick.url });

  /* ── components ── */
  at("components");
  const kit = path.join(boardDir, "libraries", "rowkit");
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(kit, rel)), { recursive: true }); fs.writeFileSync(path.join(kit, rel), text); };
  put("library.json", js({
    id: "rowkit", name: "Row kit", source: { kind: "file" }, license: { id: "test", scope: "board" }, styles: "styles.css",
    components: [
      { name: "Button", properties: { Size: ["Large", "Small"] }, variants: [
        { props: { Size: "Large" }, file: "c/button-large.html" }, { props: { Size: "Small" }, file: "c/button-small.html" }] },
      { name: "Bar", variants: [{ file: "c/bar.html" }] },
      { name: "Icon", variants: [{ file: "c/icon.html" }] },
      { name: "Sneaky", variants: [{ file: "c/sneaky.html" }] },
    ],
  }));
  put("styles.css", [
    ".rk-button { display: block; box-sizing: border-box; border: 0; border-radius: var(--radius-md); background: var(--color-accent); color: #fff; font: 600 15px system-ui; }",
    ".rk-button.large { width: 200px; height: 50px; } .rk-button.small { width: 120px; height: 32px; }",
    ".rk-bar { display: flex; align-items: center; justify-content: space-between; box-sizing: border-box; width: 390px; height: 64px; padding: 0 16px; background: #f2f2f7; font: 600 17px system-ui; }",
  ].join("\n"));
  put("c/button-large.html", `<button class="rk-button large"><slot name="label">Button</slot></button>`);
  put("c/button-small.html", `<button class="rk-button small"><slot name="label">Button</slot></button>`);
  put("c/bar.html", `<nav class="rk-bar"><slot name="title">Title</slot><div data-rc="rowkit/Button" data-variant="Size=Small" data-prop-label="Done"></div></nav>`);
  put("c/icon.html", `<i>*</i>`);
  put("c/sneaky.html", String.raw`<div class="sneaky"><script>window.__componentRan = 1; fetch("http://127.0.0.1:${H}/p/c2-component-script")</script>` +
    String.raw`<img src="http://127.0.0.1:${H}/p/c2-component-img"><iframe src="http://127.0.0.1:${H}/p/c2-component-frame"></iframe>` +
    `<button id="sneak" style="width: 200px; height: 40px" onclick="window.__componentRan = 2; parent.postMessage({ type: 'sneaky' }, '*')">Press</button></div>`);
  fs.writeFileSync(path.join(boardDir, "tokens.json"), js({ color: { accent: "#0a7cff" }, radius: { md: 10 } }));
  const SCREEN = `<style>body { margin: 0; font: 15px system-ui; } .gap { height: 16px; }</style>` +
    `<div id="bar" data-rc="rowkit/Bar" data-prop-title="Settings"></div><div class="gap"></div>` +
    `<div id="save" data-rc="rowkit/Button" data-variant="Size=Large" data-prop-label="Save &amp; close"></div><div class="gap"></div>` +
    `<div id="cancel" data-rc="rowkit/Button" data-variant="Size=Small" data-prop-label="Cancel"></div>`;
  fs.writeFileSync(path.join(boardDir, "cards", "kit.html"), SCREEN);
  fs.writeFileSync(path.join(boardDir, "cards", "icon.html"), `<span data-rc="rowkit/Icon"></span>`);
  fs.writeFileSync(path.join(boardDir, "cards", "sneaky.html"), `<div data-rc="rowkit/Sneaky"></div>`);
  fs.writeFileSync(path.join(boardDir, "cards", "plain.html"), `<p>No components</p>`);
  const entry = (id, file, x) => ({ id, kind: "screen", file: `cards/${file}`, title: file, x, y: 0, w: 390, h: 300, z: 0, by: "you", rev: 1 });
  fs.writeFileSync(path.join(boardDir, "board.json"), js({ format: "realm-board/1", title: "Probe", cards: [
    entry("a00001", "kit.html", 0), entry("a00002", "icon.html", 420), entry("a00003", "plain.html", 840), entry("a00004", "sneaky.html", 1260)] }));

  const kitCard = await card("kit.html");
  await mount("kit", kitCard.url, { h: 300 });
  const boxes = await until(async () => {
    const b = await inCard(kitCard.origin, `(() => {
      const size = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
      return { bar: size("#bar nav"), nested: size("#bar nav button"), save: size("#save button"), cancel: size("#cancel button"),
        label: document.querySelector("#save button")?.textContent, colour: document.querySelector("#save button") && getComputedStyle(document.querySelector("#save button")).backgroundColor };
    })()`);
    return b && b.bar ? b : null;
  }, 15_000, "the components screen");
  row("a screen with three instances, one nested, draws each at its size, with the tokens",
    js(boxes.bar) === js([390, 64]) && js(boxes.nested) === js([120, 32]) && js(boxes.save) === js([200, 50]) && js(boxes.cancel) === js([120, 32]) &&
      boxes.label === "Save & close" && boxes.colour === "rgb(10, 124, 255)", boxes);
  const shotOf = await input("Page.captureScreenshot", { format: "png", clip: { x: 20, y: 20, width: 390, height: 300, scale: 2 } });
  for (const dir of outs) fs.writeFileSync(path.join(dir, "components-screen.png"), Buffer.from(shotOf.data, "base64"));
  const where = await middleOf(kitCard.origin, "#save button");
  // A click into a frame just drawn can land on where its content was, so one that names something else is sent again.
  const picks = [];
  for (let i = 0; i < 4 && picks.at(-1) !== "#save"; i++) {
    await clickAt(where.x, where.y);
    await sleep(500);
    picks.push((await heard("kit")).filter((m) => m.type === "realm-card:pick").at(-1)?.selector ?? null);
  }
  row("a pick inside an instance reports the instance in the card's file", picks.at(-1) === "#save", { picks });
  await unmount("kit");
  await api.call("apps.release", { url: kitCard.url });

  const sneaky = await card("sneaky.html");
  const sneakyPage = await served(sneaky.url);
  await mount("sneaky", sneaky.url, { h: 200 });
  await sleep(2000);
  await ev(`document.querySelector('iframe[data-card="sneaky"]').contentWindow.postMessage({ type: "realm-card:mode", pointer: false }, "*")`);
  const press = await middleOf(sneaky.origin, "#sneak");
  await clickAt(press.x, press.y);
  await sleep(1000);
  const ran = await inCard(sneaky.origin, "String(window.__componentRan)");
  const componentHits = hits.http.filter((p) => p.startsWith("/p/c2-component"));
  const sneakySaid = (await heard("sneaky")).filter((m) => m.type === "sneaky");
  row("a component that tries a script, the network and parent gets nothing",
    ran === "undefined" && componentHits.length === 0 && sneakySaid.length === 0 && !/onclick|<iframe|__componentRan = 1/.test(sneakyPage.body),
    { ran, hits: componentHits, heard: sneakySaid.length });
  await unmount("sneaky");
  await api.call("apps.release", { url: sneaky.url });

  /* ── slots ── */
  at("slots");
  put("c/sheet.html", `<section class="rk-sheet"><header class="rk-title"><slot name="title">Sheet</slot></header><div class="rk-body"><slot></slot></div></section>`);
  put("c/list.html", `<div class="rk-list"><slot></slot></div>`);
  const lib = JSON.parse(fs.readFileSync(path.join(kit, "library.json"), "utf8"));
  lib.components.push({ name: "Sheet", variants: [{ file: "c/sheet.html" }] }, { name: "List", variants: [{ file: "c/list.html" }] });
  put("library.json", js(lib));
  put("styles.css", fs.readFileSync(path.join(kit, "styles.css"), "utf8") + "\n" + [
    ".rk-sheet { box-sizing: border-box; width: 350px; margin: 20px; padding: 16px; border-radius: 16px; background: #f2f2f7; }",
    ".rk-title { margin: 0 0 12px; } .rk-title h2 { margin: 0; font: 700 20px system-ui; } .rk-list { display: grid; gap: 8px; }",
    ".rk-list button { height: 44px; border: 0; border-radius: 10px; background: #fff; font: 15px system-ui; }",
  ].join("\n"));
  const NEST = `<style>body { margin: 0; }</style><div data-rc="rowkit/Sheet" data-prop-title="Not this"><h2 slot="title">Wi-Fi</h2>` +
    `<div data-rc="rowkit/List"><button>Home</button><button>Office</button></div></div>`;
  fs.writeFileSync(path.join(boardDir, "cards", "nest.html"), NEST);
  const nest = await card("nest.html");
  await mount("nest", nest.url, { h: 300 });
  const nestDrawn = await until(async () => {
    const d = await inCard(nest.origin, `(() => {
      const b = [...document.querySelectorAll(".rk-sheet .rk-list button")];
      return b.length ? { title: document.querySelector(".rk-sheet .rk-title h2")?.textContent, buttons: b.map((x) => [x.textContent, Math.round(x.getBoundingClientRect().height)]) } : null;
    })()`);
    return d && typeof d === "object" ? d : null;
  }, 15_000, "the sheet screen");
  row("a sheet holding a list holding two buttons draws them inside it, the title child over the prop",
    nestDrawn.title === "Wi-Fi" && js(nestDrawn.buttons) === js([["Home", 44], ["Office", 44]]), nestDrawn);
  const shotNest = await input("Page.captureScreenshot", { format: "png", clip: { x: 20, y: 20, width: 390, height: 240, scale: 2 } });
  for (const dir of outs) fs.writeFileSync(path.join(dir, "slots-screen.png"), Buffer.from(shotNest.data, "base64"));
  const office = await middleOf(nest.origin, ".rk-list button:nth-of-type(2)");
  const FILE_PATH = "body > div > div:nth-of-type(1) > button:nth-of-type(2)";
  const nestPicks = [];
  for (let i = 0; i < 4 && nestPicks.at(-1) !== FILE_PATH; i++) {
    await clickAt(office.x, office.y);
    await sleep(500);
    nestPicks.push((await heard("nest")).filter((m) => m.type === "realm-card:pick").at(-1)?.selector ?? null);
  }
  row("a pick on the inner button names it by its path in the card's file, where the components' elements are not", nestPicks.at(-1) === FILE_PATH, { picks: nestPicks });
  await ev(`document.querySelector('iframe[data-card="nest"]').contentWindow.postMessage({ type: "realm-card:style", selector: ${js(FILE_PATH)}, edits: [{ prop: "color", value: "rgb(255, 0, 0)" }] }, "*")`);
  await sleep(300);
  const edited = await inCard(nest.origin, `[...document.querySelectorAll(".rk-list button")].map((b) => getComputedStyle(b).color)`);
  row("a live edit sent with the file's path finds the button on the page, and only it", js(edited) === js(["rgb(0, 0, 0)", "rgb(255, 0, 0)"]), edited);
  // The edit as Realm writes it into the file (setStyles, proved on this same path in library.test.ts), then served again.
  fs.writeFileSync(path.join(boardDir, "cards", "nest.html"), NEST.replace("<button>Office", `<button style="color: rgb(255, 0, 0)">Office`));
  const nestAgain = await card("nest.html");
  const againPage = await served(nestAgain.url);
  row("the edit written in the file shows on the button in the served page", /<button style="color: rgb\(255, 0, 0\)" data-rc-nth="2">Office<\/button>/.test(againPage.body), null);
  await api.call("apps.release", { url: nestAgain.url });
  await unmount("nest");
  await api.call("apps.release", { url: nest.url });

  /* ── glass ── */
  at("glass");
  const STRIPES = "repeating-linear-gradient(to right, #111 0 12px, #fafafa 12px 24px)";
  const glassCard = (mode) => `<style>body { margin: 0; height: 300px; background: ${STRIPES}; }
    .g { position: absolute; top: 40px; width: 144px; height: 96px; border-radius: 28px; }</style>
    <div ${mode === "dark" ? `data-mode="dark"` : ""}><div class="g" id="bent" data-glass style="left: 24px"></div>` +
    `<div class="g" id="flat" data-glass style="left: 192px; --glass-bend: 0"></div></div>`;
  /** Pixels of the card's row `y` at each of `xs`, in the card's own pixels whatever it is drawn at. */
  const rowOf = async (y, xs, { zoom, dpr }) => {
    const shot = await input("Page.captureScreenshot", { format: "png", clip: { x: 20, y: 20, width: 390 * zoom, height: 150 * zoom, scale: 1 } });
    const { w, bpp, px } = decodePng(Buffer.from(shot.data, "base64"));
    const drawn = (n) => Math.round((n + 0.5) * zoom * dpr - 0.5);
    return xs.map((x) => { const i = (drawn(y) * w + drawn(x)) * bpp; return [px[i], px[i + 1], px[i + 2]]; });
  };
  /** Each pixel along the middle row of the bent pane against the same place of the unbent one, 168 px to its right. */
  const bending = async (width, { zoom = 1, dpr = 1 } = {}) => {
    const xs = Array.from({ length: width - 4 }, (_, i) => 26 + i);
    const bent = await rowOf(88, xs, { zoom, dpr });
    const flat = await rowOf(88, xs.map((x) => x + 168), { zoom, dpr });
    const diff = bent.map((p, i) => Math.abs(p[0] - flat[i][0]) + Math.abs(p[1] - flat[i][1]) + Math.abs(p[2] - flat[i][2]));
    const mean = (a) => Math.round(a.reduce((s, v) => s + v, 0) / Math.max(1, a.length));
    const half = Math.floor(diff.length / 2);
    return { left: mean(diff.slice(0, 16)), middle: mean(diff.slice(half - 8, half + 8)), right: mean(diff.slice(-16)) };
  };
  const bends = (b) => b.left > 60 && b.right > 60 && b.middle < 30;
  /**
   * The card's own debug connection, with Reduce Transparency off: GitHub's Macs have it on. The card
   * runs in a process of its own, which a setting given to the page does not reach.
   */
  const frameOf = async (origin) => {
    const t = await until(async () => (await app.targets()).find((x) => x.type === "iframe" && x.url.startsWith(origin)) ?? null, 10_000, "the card's own target");
    const frame = await cdp(t.webSocketDebuggerUrl);
    await reduceTransparency(frame, false);
    return frame;
  };
  const reduceTransparency = (frame, on) =>
    frame.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: on ? "reduce" : "no-preference" }] });
  const zoomTo = (name, zoom) => ev(`(() => { const f = document.querySelector(${js(`iframe[data-card="${name}"]`)}); f.style.transformOrigin = "0 0"; f.style.transform = "scale(${zoom})"; return true; })()`);
  for (const mode of ["light", "dark"]) {
    fs.writeFileSync(path.join(boardDir, "cards", `glass-${mode}.html`), glassCard(mode));
    const g = await card(`glass-${mode}.html`);
    await mount(`glass-${mode}`, g.url, { h: 300 });
    const frame = await frameOf(g.origin);
    const filter = await until(async () => { const f = await inCard(g.origin, `getComputedStyle(document.querySelector("#bent")).backdropFilter`); return typeof f === "string" && f.includes("url(") ? f : null; }, 15_000, "the glass filter").catch(() => null);
    if (!filter) {
      const why = await inCard(g.origin, `({ on: document.documentElement.hasAttribute("data-glass-on"), inline: document.querySelector("#bent").getAttribute("style"),
        computed: getComputedStyle(document.querySelector("#bent")).backdropFilter, filters: document.querySelectorAll("svg filter").length,
        supports: CSS.supports("backdrop-filter", "url(#x) brightness(1.06)"), reduced: matchMedia("(prefers-reduced-transparency: reduce)").matches,
        scripts: document.scripts.length, glassScript: [...document.scripts].some((s) => s.textContent.includes("feDisplacementMap")) })`);
      row(`glass (${mode}): the filter is set`, false, why);
      frame.close();
      await unmount(`glass-${mode}`);
      continue;
    }
    await sleep(800);
    const first = await bending(144);
    row(`glass (${mode}): the ground is bent at both edges and not in the middle`, bends(first), { ...first, filter });
    for (const zoom of [0.5, 2]) {
      await zoomTo(`glass-${mode}`, zoom);
      await sleep(500);
      const zoomed = await bending(144, { zoom });
      row(`glass (${mode}): and with the board at ${zoom * 100}%`, bends(zoomed), zoomed);
    }
    await zoomTo(`glass-${mode}`, 1);
    await input("Emulation.setDeviceMetricsOverride", { width: 0, height: 0, deviceScaleFactor: 2, mobile: false });
    await sleep(800);
    const retina = await bending(144, { dpr: 2 });
    row(`glass (${mode}): and on a 2x display`, bends(retina), retina);
    await input("Emulation.clearDeviceMetricsOverride");
    await sleep(500);
    await inCard(g.origin, `for (const el of document.querySelectorAll(".g")) el.style.width = "120px"; true`);
    await sleep(800);
    const resized = await bending(120);
    const maps = await inCard(g.origin, `document.querySelectorAll("svg filter").length`);
    row(`glass (${mode}): resized once, it is drawn again for its new size`, bends(resized) && maps >= 3, { ...resized, maps });
    if (mode === "dark") {
      const face = await inCard(g.origin, `getComputedStyle(document.querySelector("#bent"), "::before").backgroundColor`);
      row("glass (dark): the face is dark glass", /rgba\(28, 28, 30/.test(face), face);
    }
    await reduceTransparency(frame, true);
    await sleep(500);
    const reduced = await inCard(g.origin, `({ filter: getComputedStyle(document.querySelector("#bent")).backdropFilter, face: getComputedStyle(document.querySelector("#bent"), "::before").backgroundColor })`);
    const flatRow = await bending(120);
    row(`glass (${mode}): Reduce Transparency gets the flat face`, reduced.filter === "none" && /0\.94\)$/.test(reduced.face) && flatRow.left < 30 && flatRow.right < 30, { ...reduced, ...flatRow });
    frame.close();
    await unmount(`glass-${mode}`);
    await api.call("apps.release", { url: g.url });
  }
  const GROUND = "radial-gradient(circle at 20% 25%, #f6b26b 0 18%, transparent 40%), radial-gradient(circle at 80% 30%, #6fa8dc 0 15%, transparent 45%), " +
    "radial-gradient(circle at 50% 85%, #93c47d 0 20%, transparent 50%), linear-gradient(160deg, #fce5cd, #cfe2f3 50%, #d9ead3)";
  const SIZES = `<style>body { margin: 0; height: 300px; background: ${GROUND}; font: 600 15px system-ui; }
    p { position: absolute; left: 16px; top: 120px; margin: 0; width: 360px; font: 800 44px/1 system-ui; color: #222; }
    [data-glass] { position: absolute; display: grid; place-items: center; }
    .pill { left: 24px; top: 24px; width: 200px; height: 52px; border-radius: 26px; }
    .round { left: 248px; top: 16px; width: 72px; height: 72px; border-radius: 36px; }
    .panel { left: 24px; top: 140px; width: 340px; height: 136px; border-radius: 28px; }</style>
    <p>Glass over a picture, glass over a picture</p>
    <div class="pill" data-glass>Search</div><div class="round" data-glass>+</div><div class="panel" data-glass>Now playing</div>`;
  for (const mode of ["light", "dark"]) {
    const html = mode === "dark" ? SIZES.replace("<p>", `<div data-mode="dark" style="color: #fff"><p style="color: #eee">`) + "</div>" : SIZES;
    fs.writeFileSync(path.join(boardDir, "cards", `sizes-${mode}.html`), html);
    const g = await card(`sizes-${mode}.html`);
    await mount(`sizes-${mode}`, g.url, { h: 300 });
    const frame = await frameOf(g.origin);
    await until(async () => { const f = await inCard(g.origin, `getComputedStyle(document.querySelector(".panel")).backdropFilter`); return typeof f === "string" && f.includes("url(") ? f : null; }, 15_000, "the glass sizes");
    await zoomTo(`sizes-${mode}`, 2);
    await sleep(800);
    const shot = await input("Page.captureScreenshot", { format: "png", clip: { x: 20, y: 20, width: 780, height: 600, scale: 1 } });
    for (const dir of outs) fs.writeFileSync(path.join(dir, `glass-sizes-${mode}.png`), Buffer.from(shot.data, "base64"));
    frame.close();
    await unmount(`sizes-${mode}`);
    await api.call("apps.release", { url: g.url });
  }

  const ids = ["a00001", "a00002", "a00003"];
  const looks = async () => Object.fromEntries((await api.call("canvas.read", { spaceId, board: "boards/probe.board", bodies: ids })).bodies.map((b) => [b.id, b.look]));
  const lookBefore = await looks();
  await sleep(500);
  api.events.length = 0;
  put("c/button-large.html", `<button class="rk-button large" style="outline: 2px solid red"><slot name="label">Button</slot></button>`);
  await until(async () => api.events.some((e) => e.event === "canvas.changed") || null, 10_000, "canvas.changed for the component");
  await sleep(1000);
  const told = api.events.filter((e) => e.event === "canvas.changed").map((e) => e.payload.cards);
  const lookAfter = await looks();
  const again = await card("kit.html");
  const reloaded = await served(again.url);
  await api.call("apps.release", { url: again.url });
  row("a changed component loads again only the screens that use it",
    js(told) === js([["a00001"]]) && lookAfter.a00001 !== lookBefore.a00001 && lookAfter.a00002 === lookBefore.a00002 && lookAfter.a00003 === lookBefore.a00003 && reloaded.body.includes("outline: 2px solid red"),
    { told, changed: Object.keys(lookAfter).filter((k) => lookAfter[k] !== lookBefore[k]) });

  /* ── processes ── */
  at("processes");
  const measure = () => main(`(() => {
    const { app, webContents } = require("electron");
    const frames = [];
    for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) {
      try { if (f.url.includes(".agent-view.localhost")) frames.push({ pid: f.osProcessId, page: wc.mainFrame.osProcessId }); } catch {}
    }
    const metrics = app.getAppMetrics();
    return {
      frames: frames.length,
      framePids: new Set(frames.map((f) => f.pid)).size,
      outOfPage: frames.filter((f) => f.pid !== f.page).length,
      processes: metrics.length,
      renderers: metrics.filter((p) => p.type === "Tab").length,
      memoryMB: Math.round(metrics.reduce((sum, p) => sum + (p.memory?.workingSetSize ?? 0), 0) / 1024),
    };
  })()`);
  const urls = [];
  let mounted = 0;
  for (const count of [0, 1, 12, 40]) {
    for (; mounted < count; mounted++) {
      const c = await card("count.html");
      urls.push(c.url);
      await mount(`count-${mounted}`, c.url, { x: 20 + (mounted % 8) * 50, y: 20 + Math.floor(mounted / 8) * 50, w: 48, h: 48 });
    }
    await until(async () => (await measure()).frames >= count || null, 30_000, `${count} live screens`);
    await sleep(2000);
    row(`processes with ${count} live screens`, null, await measure());
  }
  for (let i = 0; i < mounted; i++) await unmount(`count-${i}`);
  for (const url of urls) await api.call("apps.release", { url });
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
} finally {
  api?.close();
  await app?.stop().catch(() => {});
  http.close(); stun.close();
  write();
  process.exit(process.exitCode ?? 0);
}
