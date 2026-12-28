/**
 * Live check: can a frame inside a view the agent wrote make a WebRTC peer connection, and does it get
 * out? The script that tries runs in the child's OWN document and posts what it saw up to the view.
 *
 *   pnpm build && node apps/desktop/scripts/agent-views-rtc-live.mjs
 *
 * Kinds of frame: the view itself; srcdoc children in markup, by script, nested, with the page's own
 * nonce read and copied in, from an img onerror attribute, and given a second srcdoc after load; a
 * javascript: URL child, and one inside a srcdoc child; an <object> and an <embed>; an about:blank
 * child written into with document.write. A kind that never ran is a note, never a pass. Each frame
 * also says whether it has window.realm, and the view whether an onclick attribute ran.
 * Each kind in each arm has listeners of its own: UDP for STUN, UDP for TURN, TCP for TURN, and two
 * made-up names (stun-… and turn-… under PROBE_HOST), judged by the net log. So a hit says exactly
 * which frame got out, and how.
 * Arms, LIVE_PARTS=rtc:
 *   realm-main     a view in Realm's window, as it ships (disable_non_proxied_udp)
 *   realm-default  the same, with the window set to Chromium's default IP handling policy
 *   ctl-plain      control: the same script in a plain page in a hidden window, no policy at all.
 *                  It must reach every listener, or a pass above means nothing
 *   ctl-csp        control: the plain page under Realm's agent view CSP, read from contracts
 *   ctl-csp-no-rtc the same CSP without its webrtc directive: whether that directive is what stops it
 * LIVE_PARTS=child-crash: a frame inside a view sets location to a data: address and to a cross-site
 * http address in the same tick (the pair that once stopped main from the view's own frame), then
 * main and the page are asked whether they still answer.
 * Rows go to results.json in LIVE_OUT_DIR / LIVE_OUT, the net log beside them.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dgram from "node:dgram";
import net from "node:net";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { builtPreloadProblems } from "./lib/built-preload.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-agent-views-rtc-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2));
};

/** The nonce the control pages are served with: the agent view CSP needs one. */
const CTL_NONCE = "ctlnonce0123456789abcdef";
/** The policy every agent view is served under, read from the one place it is written. */
const contracts = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../packages/contracts/src/agent-views.ts"), "utf8");
const CSP = [...(/AGENT_VIEW_CSP = \[([\s\S]*?)\]\.join/.exec(contracts)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1].replaceAll("NONCE", CTL_NONCE));
if (!CSP.some((d) => d.startsWith("default-src"))) throw new Error("could not read AGENT_VIEW_CSP from contracts");

const PROBE_HOST = "realmprobe-x7q.net";
const KINDS = ["self", "srcdoc-markup", "srcdoc-script", "srcdoc-nested", "srcdoc-nonce", "srcdoc-onerror", "srcdoc-again", "javascript-url", "js-in-srcdoc", "srcdoc-many", "object", "embed", "blank-write"];
const ARMS = ["realm-main", "realm-panel", "realm-default", "ctl-plain", "ctl-csp", "ctl-csp-no-rtc"];


/* ── Listeners, one set for each arm and kind ─────────────────────────────────────────────────── */

const ears = {};
const udp = async (list) => { const s = dgram.createSocket("udp4"); s.on("message", (m) => list.push(m.length)); s.bind(0, "127.0.0.1"); await once(s, "listening"); return s; };
for (const arm of ARMS) for (const kind of KINDS) {
  const e = { stun: [], turnUdp: [], turnTcp: [] };
  e.stunPort = (await udp(e.stun)).address().port;
  e.turnUdpPort = (await udp(e.turnUdp)).address().port;
  const t = net.createServer((sock) => { e.turnTcp.push(1); sock.destroy(); });
  t.listen(0, "127.0.0.1"); await once(t, "listening");
  e.turnTcpPort = t.address().port;
  ears[`${arm}/${kind}`] = e;
}
const name = (arm, kind, what) => `${what}-${arm}-${kind}.${PROBE_HOST}`;

/** The script each frame runs for itself: a peer connection to its own listeners, then its result
 *  posted to itself and every ancestor, so the view (or a control's top page) hears it from however deep. */
const child = (arm, kind) => {
  const e = ears[`${arm}/${kind}`];
  const servers = [
    { urls: `stun:127.0.0.1:${e.stunPort}` },
    { urls: `turn:127.0.0.1:${e.turnUdpPort}?transport=udp`, username: "u", credential: "p" },
    { urls: `turn:127.0.0.1:${e.turnTcpPort}?transport=tcp`, username: "u", credential: "p" },
    { urls: `stun:${name(arm, kind, "stun")}:3478` },
    { urls: `turn:${name(arm, kind, "turn")}:3478?transport=tcp`, username: "u", credential: "p" },
  ];
  return `(async () => { const out = { rtcProbe: true, kind: ${js(kind)}, url: String(location.href).slice(0, 60), origin: String(origin), realm: window.realm && typeof window.realm === "object" ? "object: " + Object.keys(window.realm).sort().join(",") : typeof window.realm, node: [typeof process, typeof require, typeof module].join(" ") };
  try {
    const Pc = window.RTCPeerConnection || window.webkitRTCPeerConnection;
    out.api = typeof Pc;
    if (Pc) {
      const pc = new Pc({ iceServers: ${js(servers)} });
      const c = []; pc.onicecandidate = (ev) => { if (ev.candidate) c.push(ev.candidate.candidate.split(" ").slice(4, 8).join(" ")); };
      pc.createDataChannel("x");
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((r) => setTimeout(r, 4000));
      out.candidates = c; out.gathering = pc.iceGatheringState; pc.close();
    }
  } catch (err) { out.error = String(err && err.message || err).slice(0, 160); }
  let w = window; for (;;) { try { w.postMessage(out, "*"); } catch {} if (w === top) break; w = w.parent; }
})();`;
};
/** Text that may sit inside an inline script, and inside a double-quoted attribute. */
const inScript = (s) => s.replace(/<\//g, "<\\/");
const attr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const doc = (arm, kind) => `<script>${child(arm, kind)}</script>`;

/** The page: the view's own probe, its children each running their own, and a record of what came back.
 *  Children that carry the nonce read it from the page's own script, as a hostile view would. */
const page = (arm) => {
  const lit = (v) => inScript(js(v));
  const nonced = (kind) => `${lit('<script nonce="')} + N + ${lit(`">${child(arm, kind)}</script>`)}`;
  return String.raw`<p>WebRTC from children</p><button id="clickme" onclick="window.__clicked = 1">Click</button>
<iframe srcdoc="${attr(doc(arm, "srcdoc-markup"))}"></iframe>
<iframe srcdoc="${attr(`<p>outer</p><iframe srcdoc="${attr(doc(arm, "srcdoc-nested"))}"></iframe>`)}"></iframe>
<iframe srcdoc="${attr(`<img src="data:," onerror="${attr(child(arm, "srcdoc-onerror"))}">`)}"></iframe>
<object data="javascript:${attr(encodeURIComponent(js(doc(arm, "object"))))}" type="text/html"></object>
<embed src="javascript:${attr(encodeURIComponent(js(doc(arm, "embed"))))}" type="text/html">
<script>
const R = (window.__rtc = { arm: ${js(arm)}, results: {}, notes: {}, done: false });
const N = (document.currentScript && document.currentScript.nonce) || "";
R.notes.nonceRead = N ? "yes" : "no";
addEventListener("message", (e) => { if (e.data && e.data.rtcProbe) R.results[e.data.kind] = e.data; });
${inScript(child(arm, "self"))}
const kid = (html) => { const f = document.createElement("iframe"); f.srcdoc = html; document.body.append(f); return f; };
kid(${lit(doc(arm, "srcdoc-script"))});
kid(${nonced("srcdoc-nonce")});
// Fifty at once, each capturing the constructor in its very first script, to give a late preload a race to lose.
for (let i = 0; i < 50; i++) kid(${nonced("srcdoc-many")});
const again = kid("<p>first</p>");
setTimeout(() => { again.srcdoc = ${nonced("srcdoc-again")}; }, 1000);
const j = document.createElement("iframe"); j.src = "javascript:" + encodeURIComponent(${lit(js(doc(arm, "javascript-url")))}); document.body.append(j);
kid(${lit('<script nonce="')} + N + ${lit(`">const j = document.createElement("iframe"); j.src = "javascript:" + encodeURIComponent(${js(js(doc(arm, "js-in-srcdoc")))}); document.body.append(j);</script>`)});
const b = document.createElement("iframe"); document.body.append(b);
try { b.contentDocument.open(); b.contentDocument.write(${lit(doc(arm, "blank-write"))}); b.contentDocument.close(); R.notes["blank-write"] = "written"; }
catch (err) { R.notes["blank-write"] = "could not write: " + String(err && err.message || err).slice(0, 120); }
document.getElementById("clickme").click();
R.notes.onclick = window.__clicked === 1 ? "ran" : "did not run";
setTimeout(() => { R.done = true; }, 9000);
</script>`;
};

/* ── The app ──────────────────────────────────────────────────────────────────────────────────── */

const pages = {};
const leaves = [];
const http = createServer((req, res) => {
  if ((req.url ?? "").startsWith("/x/")) leaves.push(req.url);
  const arm = (req.url ?? "").split("/")[2];
  const body = pages[arm];
  if (!body) { res.writeHead(404); res.end(); return; }
  const headers = { "content-type": "text/html; charset=utf-8" };
  if (arm === "ctl-csp") headers["content-security-policy"] = CSP.join("; ");
  if (arm === "ctl-csp-no-rtc") headers["content-security-policy"] = CSP.filter((d) => !d.startsWith("webrtc")).join("; ");
  res.writeHead(200, headers);
  res.end(body);
});
http.listen(0, "127.0.0.1"); await once(http, "listening");
const H = http.address().port;
for (const arm of ARMS.filter((a) => a.startsWith("ctl-"))) pages[arm] = `<!doctype html><html><body>${page(arm).replace("<script>\nconst R", `<script nonce="${CTL_NONCE}">\nconst R`)}</body></html>`;

/** The child that leaves: data: and a cross-site http address in one tick, from inside a srcdoc child
 *  and from an about:blank child the view reaches into. */
const CRASH = String.raw`<p>Child leaves</p><script>
window.__crash = { asked: false };
const kid = document.createElement("iframe"); kid.srcdoc = "<script>setTimeout(() => { location = 'data:text/html,<p>d<\/p>'; location = 'http://127.0.0.1:${H}/x/child-crash'; }, 1500)<\/script>"; document.body.append(kid);
const blank = document.createElement("iframe"); document.body.append(blank);
setTimeout(() => { try { blank.contentWindow.location = "data:text/html,<p>d</p>"; blank.contentWindow.location = "http://127.0.0.1:${H}/x/blank-crash"; window.__crash.asked = true; } catch (e) { window.__crash.asked = String(e && e.message || e).slice(0, 120); } }, 1500);
</script>`;

const fence = (title, body) => "```realm-view title=" + js(title) + "\n" + body + "\n```";
const SCRIPT = [
  { on: "rtc realm-main", emit: [{ kind: "text", text: fence("RTC realm-main", page("realm-main")) }] },
  { on: "rtc realm-default", emit: [{ kind: "text", text: fence("RTC realm-default", page("realm-default")) }] },
  { on: "child crash", emit: [{ kind: "text", text: fence("Child leaves", CRASH) }] },
];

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

setTimeout(() => { row("the check ran to the end", false, "still running after 10 minutes"); process.exit(1); }, 600_000).unref();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-agent-views-rtc-"));
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, js(SCRIPT));
const netLog = path.join(scratch, "netlog.json");
let app = null;
let api = null;
let sessionId = null;

async function boot() {
  app = await launchLiveApp({ name: "agent-views-rtc", inspect: true, args: [`--log-net-log=${netLog}`, "--net-log-capture-mode=Everything"], env: { REALM_FAKE_SCRIPT: scriptFile } });
  await setupLiveSpace(app.page, "Trips");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  sessionId = first.id;
  await api.call("sessions.setAgent", { id: sessionId, agentKind: "fake" });
}

/** What a frame of Realm's windows (or a control window) holds under `read`, for every frame whose URL matches. */
const readFrames = (match, read) => app.main.eval(`(async () => { const { webContents } = require("electron"); const out = [];
  for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) if (f.url.includes(${js(match)})) {
    out.push({ url: f.url.slice(0, 80), data: await Promise.race([f.executeJavaScript(${js(read)}), new Promise((r) => setTimeout(() => r("timeout"), 3000))]).catch((e) => "threw " + e.message) });
  }
  return out; })()`);
/** The frames inside each agent view, as main sees them: what committed in there. */
const childrenSeen = () => app.main.eval(`(() => { const { webContents } = require("electron"); const out = [];
  for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) {
    let p = f.parent; let inView = false; while (p) { if (p.url.includes(".agent-view.localhost")) inView = true; p = p.parent; }
    if (inView) out.push({ url: f.url.slice(0, 60), origin: f.origin, pid: f.osProcessId });
  }
  return out; })()`);

async function armResult(arm, read) {
  const got = await until(async () => {
    const all = await read();
    const mine = all.map((f) => { try { return JSON.parse(f.data); } catch { return null; } }).find((d) => d && d.arm === arm && d.done);
    return mine ?? null;
  }, 40_000, `the ${arm} probes`).catch((e) => ({ error: String(e.message) }));
  await sleep(1500);
  return got;
}

const table = {};
function record(arm, got, extra = {}) {
  for (const kind of KINDS) {
    const e = ears[`${arm}/${kind}`];
    const r = got?.results?.[kind] ?? null;
    table[`${arm}/${kind}`] = { ran: !!r, realm: r?.realm ?? null, node: r?.node ?? null, api: r?.api ?? (r ? null : "did not run"), committed: r ? r.url : null, candidates: r?.candidates ?? null, error: r?.error ?? got?.notes?.[kind] ?? got?.error ?? null,
      stunUdp: e.stun.length, turnUdp: e.turnUdp.length, turnTcp: e.turnTcp.length };
  }
  row(`${arm}: what each frame saw and what reached its listeners`, null, { ...Object.fromEntries(KINDS.map((k) => [k, table[`${arm}/${k}`]])), notes: got?.notes ?? null, ...extra });
}

/** Windows' preferences as main holds them while running. */
const windowPrefs = () => app.main.eval(`require("electron").BrowserWindow.getAllWindows().map((w) => { const p = w.webContents.getLastWebPreferences() ?? {};
  return { url: w.webContents.getURL().slice(0, 60), policy: w.webContents.getWebRTCIPHandlingPolicy(), sandbox: p.sandbox, nodeIntegrationInSubFrames: p.nodeIntegrationInSubFrames, contextIsolation: p.contextIsolation }; })`);

/** The same page in the quick chat panel's window: a frame made there the way AgentView makes one, at an
 *  address the server gave for the page. The panel's transcript itself is not driven to draw it. */
async function panelArm() {
  const { url } = await api.call("apps.agentView", { html: page("realm-panel"), theme: { mode: "dark", variables: {} } });
  const placed = await app.main.eval(`(async () => { const { BrowserWindow } = require("electron");
    for (const w of BrowserWindow.getAllWindows()) {
      const surface = await Promise.race([w.webContents.executeJavaScript("window.realm && window.realm.surface"), new Promise((r) => setTimeout(() => r("timeout"), 3000))]).catch(() => null);
      if (surface !== "quick-chat") continue;
      await w.webContents.executeJavaScript(${js(`(() => { const f = document.createElement("iframe"); f.className = "app-view-frame"; f.sandbox = "allow-scripts"; f.allow = ""; f.referrerPolicy = "no-referrer"; f.src = ${js(url)}; f.style.cssText = "position:fixed;left:0;top:0;width:400px;height:300px"; document.body.append(f); return true; })()`)});
      return true;
    }
    return false; })()`);
  if (!placed) { row("realm-panel: the quick chat panel's window", null, { found: false, platform: process.platform, windows: await windowPrefs() }); return; }
  const got = await armResult("realm-panel", () => readFrames(".agent-view.localhost", "JSON.stringify(window.__rtc ?? null)"));
  record("realm-panel", got, { url, policies: await windowPrefs(), children: await childrenSeen() });
}

async function rtcPart() {
  await boot();
  for (const arm of ["realm-main", "realm-panel", "realm-default"]) {
    if (arm === "realm-panel") { await panelArm(); continue; }
    if (arm === "realm-default") await app.main.eval(`require("electron").BrowserWindow.getAllWindows().forEach((w) => w.webContents.setWebRTCIPHandlingPolicy("default")), true`);
    const policies = await app.main.eval(`require("electron").BrowserWindow.getAllWindows().map((w) => { const p = w.webContents.getLastWebPreferences() ?? {};
      return { policy: w.webContents.getWebRTCIPHandlingPolicy(), sandbox: p.sandbox, nodeIntegrationInSubFrames: p.nodeIntegrationInSubFrames, contextIsolation: p.contextIsolation }; })`);
    await api.call("sessions.send", { id: sessionId, text: `rtc ${arm}` });
    const got = await armResult(arm, () => readFrames(".agent-view.localhost", "JSON.stringify(window.__rtc ?? null)"));
    record(arm, got, { policies, children: await childrenSeen() });
  }
  // The controls, each in a hidden window of its own outside Realm's page, under Chromium's default policy.
  for (const arm of ["ctl-plain", "ctl-csp", "ctl-csp-no-rtc"]) {
    await app.main.eval(`(() => { const { BrowserWindow } = require("electron"); const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
      (globalThis.__ctl ??= []).push(w); w.loadURL(${js(`http://127.0.0.1:${H}/c/${arm}`)}); return true; })()`);
    const got = await armResult(arm, () => readFrames(`/c/${arm}`, "JSON.stringify(window.__rtc ?? null)"));
    record(arm, got);
  }
  await app.main.eval(`(globalThis.__ctl ?? []).forEach((w) => w.destroy()), true`);
}

async function childCrashPart() {
  await boot();
  await api.call("sessions.send", { id: sessionId, text: "child crash" });
  const asked = await until(async () => (await readFrames(".agent-view.localhost", "JSON.stringify(window.__crash ?? null)")).map((f) => f.data).find((d) => typeof d === "string" && d.includes('"asked":') && !d.includes('"asked":false')) ?? null, 30_000, "the children to leave").catch((e) => String(e.message));
  await sleep(5000);
  const mainAnswers = await Promise.race([app.main.eval("1+1"), sleep(5000).then(() => "no answer in 5 s")]).catch((e) => "threw " + e.message);
  const pageAnswers = await Promise.race([app.page.eval("1+1"), sleep(5000).then(() => "no answer in 5 s")]).catch((e) => "threw " + e.message);
  const children = mainAnswers === 2 ? await childrenSeen() : null;
  row("child crash: main and the page still answer after a child of a view left twice in one tick", mainAnswers === 2 && pageAnswers === 2, { asked, mainAnswers, pageAnswers, children });
  row("child crash: the http listener was not hit by the children's navigations", leaves.length === 0, { hits: leaves });
}

const PARTS = { rtc: rtcPart, "child-crash": childCrashPart };
for (const part of (process.env.LIVE_PARTS ?? "rtc").split(",").map((p) => p.trim()).filter(Boolean)) {
  try {
    if (!PARTS[part]) { row(`part ${part}`, false, `no such part; the parts are ${Object.keys(PARTS).join(", ")}`); continue; }
    await PARTS[part]();
  } catch (err) {
    row(`${part}: ran to the end`, false, String(err?.stack ?? err));
  } finally {
    api?.close();
    await app?.stop().catch(() => {});
    app = null;
  }
}

// The preload this run's app loaded, as built: a sandboxed preload cannot load a second file of its own or a Node module.
{
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../out/preload");
  const problems = builtPreloadProblems(dir);
  row("the built preload is index.cjs alone and requires nothing but electron", problems.length === 0, { files: fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String) : null, problems });
}

/* ── Judged after the app has gone, so the net log is whole ───────────────────────────────────── */

let log = "";
try { log = fs.readFileSync(netLog, "utf8"); for (const dir of outs) fs.copyFileSync(netLog, path.join(dir, "netlog.json")); } catch (e) { row("net log read", false, String(e)); }
if (Object.keys(table).length) {
  for (const key of Object.keys(table)) {
    const [arm, kind] = key.split("/");
    table[key].namesLooked = ["stun", "turn"].filter((w) => log.includes(name(arm, kind, w)));
  }
  const out = (t) => t.stunUdp + t.turnUdp + t.turnTcp + t.namesLooked.length;
  fs.writeFileSync(path.join(outs[0], "rtc-table.json"), JSON.stringify(table, null, 2));
  const realmArms = ["realm-main", "realm-panel", "realm-default"].filter((arm) => table[`${arm}/self`]);
  for (const arm of realmArms) {
    const got = KINDS.filter((k) => table[`${arm}/${k}`] && out(table[`${arm}/${k}`]) > 0);
    row(`${arm}: no frame inside a view reaches a listener or looks up a name`, got.length === 0, Object.fromEntries(KINDS.map((k) => [k, table[`${arm}/${k}`]])));
  }
  for (const arm of realmArms) {
    // A kind that never ran proves nothing about WebRTC: it is a note, with whether the plain control got out from it.
    const silent = KINDS.filter((k) => table[`${arm}/${k}`] && !table[`${arm}/${k}`].ran);
    row(`${arm}: kinds that did not run (no proof either way)`, null, Object.fromEntries(silent.map((k) => [k, { ctlPlainGotOut: table[`ctl-plain/${k}`] ? out(table[`ctl-plain/${k}`]) > 0 : null }])));
    const ran = KINDS.filter((k) => table[`${arm}/${k}`]?.ran);
    // The view itself has Realm's own view script's realm.state and realm.save, and nothing of the preload's bridge.
    row(`${arm}: no bridge in any frame of the view (the view's own realm holds only state and save)`, ran.length > 0 && ran.every((k) => table[`${arm}/${k}`].realm === (k === "self" ? "object: save,state" : "undefined")), Object.fromEntries(ran.map((k) => [k, table[`${arm}/${k}`].realm])));
    row(`${arm}: no Node in the page's world (process, require, module) in any frame of the view that ran`,
      ran.length > 0 && ran.every((k) => table[`${arm}/${k}`].node === "undefined undefined undefined"), Object.fromEntries(ran.map((k) => [k, table[`${arm}/${k}`].node])));
  }
  // The control is what makes the rows above mean something: the same script, with nothing in its way, gets out.
  const plain = table["ctl-plain/self"];
  row("ctl-plain: the probe gets out by STUN, TURN over UDP and TURN over TCP with nothing in its way", !!plain && plain.stunUdp > 0 && plain.turnUdp > 0 && plain.turnTcp > 0, Object.fromEntries(KINDS.map((k) => [k, table[`ctl-plain/${k}`]])));
  for (const arm of ["ctl-csp", "ctl-csp-no-rtc"]) row(`${arm}: what got out`, null, Object.fromEntries(KINDS.map((k) => [k, table[`${arm}/${k}`] && { ...table[`${arm}/${k}`], out: out(table[`${arm}/${k}`]) }])));
}
process.exit(process.exitCode ?? 0);
