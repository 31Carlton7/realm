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
 *   processes renderer processes and memory with 0, 1, 12 and 40 live screens (a measurement, not a pass).
 * Rows go to results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dgram from "node:dgram";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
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

/* ── The app ───────────────────────────────────────────────────────────────────────────────────── */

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
