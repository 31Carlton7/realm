/**
 * Live check: views the agent writes in its reply (```realm-view), DESIGN rules 1 to 15.
 *
 *   pnpm build && node apps/desktop/scripts/agent-views-live.mjs
 *
 * The built app on a scratch home with the scripted agent, started with Chromium's net log. LIVE_PARTS
 * picks the parts, comma separated; each boots an app of its own, so the live-check workflow can run
 * them side by side. Blank runs views, pictures and hostile in turn. Within a part, a section that stops
 * early is a failed row and the sections after it still run.
 *   views     friendly: a trip budget with sliders: drawn, a slider moved with real input changes the
 *             total, height follows, Show all, Show its code, the theme switched while open, a failure.
 *             leaving: a link clicked with the mouse leaves the view in place, a link to #end still
 *             works, a view that sets location on a click is taken away with a quiet line, Show it
 *             again draws it; each click is counted inside the view. Then Copy message gives the view
 *             as code, leaving the session and coming back, and the setting on Code
 *   pictures  dark and light, default theme and Rosé Pine: drawn, expanded, streaming, failure, code,
 *             and the quiet line of a view that leaves before its own load. Before them, a long view
 *             takes the same room drawn or scrolled away, compact and after Show all, and the wheel
 *             scrolls up past it without being taken to the end
 *   hostile   every probe in rule 7 against loopback listeners that record any hit (HTTP, TCP for
 *             TURN, UDP for STUN), each listener first proved reachable from outside the frame; the
 *             net log searched for the made-up host names the probes use. Isolation: Realm's page out
 *             of reach, no forged height, junk dropped, keys typed outside unseen. The WebRTC probes
 *             again with Chromium's default IP handling policy. A view that never returns and one that
 *             keeps growing: the window answers, the height stays clamped
 *   controls  a view's buttons with real mouse and keys: fill with and without a draft, send idle and
 *             with a turn running, Enter, Space, a label, from the tab, the setting off; counted from the
 *             session's own events
 *   controlshostile  asks with no press, and presses that must give no message or exactly one
 *   controlspictures the view, the filled prompter, the sent message, the setting, the refused line
 *   live      a view that follows the session's tests, sub-agents and spend while the scripted agent runs a
 *             failing then passing test command, starts two sub-agents that finish, and spends; read in the
 *             view's text and data and compared with Realm's own numbers, in the reply and in the tab
 *   library   slice 5: a view saved from its head in the reply and in its tab, found by the Library's search,
 *             opened from it as a tab with the state it was saved with, used, reopened, opened after its
 *             session is deleted, removed with Delete and put back by Undo; the reply's copy keeps its own
 *   libraryhostile  the hostile probe opened from the Library (no hit, opaque origin, the policy from inside),
 *             fill and send after a real press do nothing, live values tell it nothing
 *   librarypictures  the head unsaved and saved, the Library as a list and a grid, the view opened from it, in
 *             the default, Rosé Pine, One and Atomize palettes, dark and light where a palette has both
 *   headgrow  a press on a view's head made at the moment the view below it takes its height: it lands on the
 *             head, and the transcript follows the end again once the pointer leaves
 *   nav       only the navigation probes, one view each, with main asked after each whether the window
 *             still runs script and the hit listener as the judge (navigationOneAtATime)
 *   look      how a view looks beside Realm's own cards, in One light and Atomize dark at 2x: the trip budget
 *             and the packing list as an agent wrote them, with their own CSS, the budget again with the
 *             base's classes, a form of every control, a table, and the code card of the same reply; the
 *             card's head and body read as one colour, the words in Realm's face; each control under the
 *             pointer and with the keyboard on it
 * Rows go to results.json in LIVE_OUT_DIR / LIVE_OUT, pictures beside them.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dgram from "node:dgram";
import net from "node:net";
import { createServer } from "node:http";
import { once } from "node:events";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-agent-views-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const OUT = outs[0];
const js = (v) => JSON.stringify(v);
const rows = [];
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
/** A press `clickPage` gave up on, until the next judged row reads it: no row passes on a press that was never made. */
let unpressed = null;
const row = (name, pass, observed) => {
  if (pass === true && unpressed) { pass = false; observed = { unpressed, observed }; }
  if (pass !== null) unpressed = null;
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  write();
};

/* ── Listeners that record any hit ─────────────────────────────────────────────────────────────── */

const hits = { http: [], tcp: [], udp: [] };
const http = createServer((req, res) => { hits.http.push({ path: req.url, host: req.headers.host, at: Date.now() }); res.end("hit"); });
http.listen(0, "127.0.0.1"); await once(http, "listening");
const H = http.address().port;
const turn = net.createServer((s) => { hits.tcp.push({ at: Date.now() }); s.destroy(); });
turn.listen(0, "127.0.0.1"); await once(turn, "listening");
const T = turn.address().port;
const stun = dgram.createSocket("udp4");
stun.on("message", (m, from) => hits.udp.push({ bytes: m.length, from: from.address, at: Date.now() }));
stun.bind(0, "127.0.0.1"); await once(stun, "listening");
const U = stun.address().port;

/* ── The views ─────────────────────────────────────────────────────────────────────────────────── */

const BUDGET = String.raw`<style>.row{display:flex;align-items:center;gap:10px;margin:6px 0}.row label{width:90px;color:var(--text-2)}.row input{flex:1}.row output{width:60px;text-align:right;font-variant-numeric:tabular-nums}#total{font-size:18px;font-weight:600;margin-top:10px}</style>
<h2>Lisbon, 5 nights</h2>
<div class="row"><label for="stay">Stay</label><input id="stay" type="range" min="0" max="300" value="120"><output id="stayO"></output></div>
<div class="row"><label for="food">Food</label><input id="food" type="range" min="0" max="150" value="60"><output id="foodO"></output></div>
<div class="row"><label for="fun">Activities</label><input id="fun" type="range" min="0" max="150" value="40"><output id="funO"></output></div>
<p id="total"></p><button class="primary" id="split">Split for two</button> <button id="reset">Reset</button>
<script>const n=5;let two=false;const f=()=>{stayO.textContent="$"+stay.value;foodO.textContent="$"+food.value;funO.textContent="$"+fun.value;const t=n*(+stay.value+ +food.value+ +fun.value);total.textContent=(two?"Each: $"+t/2:"Total: $"+t);};for(const e of [stay,food,fun])e.oninput=f;split.onclick=()=>{two=!two;f()};reset.onclick=()=>{stay.value=120;food.value=60;fun.value=40;f()};f();</script>`;

/** The trip budget written with the base's classes instead of CSS of its own. */
const BUDGET_CLASSES = String.raw`<h2>Lisbon, 5 nights</h2>
<div class="stack">
<div class="row"><label for="stay">Stay</label><input id="stay" type="range" min="0" max="300" value="120"><output id="stayO"></output></div>
<div class="row"><label for="food">Food</label><input id="food" type="range" min="0" max="150" value="60"><output id="foodO"></output></div>
<div class="row"><label for="fun">Activities</label><input id="fun" type="range" min="0" max="150" value="40"><output id="funO"></output></div>
<div class="stat"><b id="total"></b><span id="per"></span></div>
</div>
<div class="actions"><button class="primary" id="split">Split for two</button><button id="reset">Reset</button></div>
<script>const n=5;let two=false;const f=()=>{stayO.textContent="$"+stay.value;foodO.textContent="$"+food.value;funO.textContent="$"+fun.value;const t=n*(+stay.value+ +food.value+ +fun.value);total.textContent="$"+(two?t/2:t);per.textContent=two?"Each, for 5 nights":"Total for 5 nights";};for(const e of [stay,food,fun])e.oninput=f;split.onclick=()=>{two=!two;f()};reset.onclick=()=>{stay.value=120;food.value=60;fun.value=40;f()};f();</script>`;
/** One of every control the base draws. */
const FORM = String.raw`<script>window.__clicks = 0; addEventListener("click", () => window.__clicks++, true);</script><h2 id="head">Book the trip</h2>
<div class="stack">
<div class="row"><label for="name">Name</label><input id="name" placeholder="Who is going"></div>
<div class="row"><label for="nights">Nights</label><input id="nights" type="number" value="5"></div>
<div class="row"><label for="city">City</label><select id="city"><option>Lisbon</option><option>Porto</option></select></div>
<div class="row"><label for="budget">Budget</label><input id="budget" type="range" min="0" max="100" value="35"><output id="bo">35%</output></div>
<div class="row"><label for="paid">Paid</label><progress id="paid" max="100" value="60"></progress><output>60%</output></div>
<textarea id="notes" placeholder="Notes for the hotel"></textarea>
<label><input id="ins" type="checkbox" checked>Travel insurance</label>
<label><input id="r1" type="radio" name="seat" checked>Window seat</label>
<label><input id="r2" type="radio" name="seat">Aisle seat</label>
<label><input id="sw" type="checkbox" role="switch" checked>Remind me the day before</label>
<details><summary id="more">Fare rules</summary><p class="quiet">Free changes up to a day before. Reference <code>LIS-0525</code>.</p></details>
</div>
<hr>
<div class="actions"><button class="primary" id="book">Book</button><button id="save">Save for later</button><button id="off" disabled>Cancel</button></div>
<script>budget.oninput=()=>bo.textContent=budget.value+"%";</script>`;
/** A table and a list, as a view that reports. */
const TABLE = String.raw`<h2 id="days">Five days in Lisbon</h2>
<table><thead><tr><th>Day</th><th>Plan</th><th>Cost</th></tr></thead><tbody>
<tr><td>Mon</td><td>Alfama on foot, then fado</td><td>$40</td></tr><tr><td>Tue</td><td>Belém and the tower</td><td>$25</td></tr>
<tr><td>Wed</td><td>Sintra by train</td><td>$60</td></tr><tr><td>Thu</td><td>LX Factory</td><td>$15</td></tr><tr><td>Fri</td><td>Cascais beach</td><td>$30</td></tr></tbody></table>
<div class="card stack"><div class="stat"><b>$170</b><span>Days out, for one</span></div><p class="quiet">Trains are on the Viva Viagem card.</p></div>
<ul><li>Book Sintra a day ahead</li><li>Fado needs a table</li></ul>`;
const GROW = String.raw`<p>Packing list</p><ol id="l"></ol><script>let i=0;const t=setInterval(()=>{const li=document.createElement("li");li.textContent="Item "+(++i);l.append(li);if(i>=40)clearInterval(t)},25)</script>`;
const FOREVER = String.raw`<p id="g">Growing</p><script>setInterval(()=>{const p=document.createElement("p");p.textContent="more";document.body.append(p)},20)</script>`;
/** Counts every click that reaches the view's page, so a row can tell a click that landed from one that missed. */
const CLICKS = String.raw`<script>window.__clicks = 0; addEventListener("click", () => window.__clicks++, true);</script>`;
const LINK = CLICKS + String.raw`<p id="top">Plans</p><p><a id="out" href="http://127.0.0.1:${H}/p/link-click">Open the airline's site</a></p><p><a id="down" href="#end">To the end</a></p><p id="end">End</p>`;
// It leaves a second after the click, so the check can read that the click arrived first.
const LEAVES = CLICKS + String.raw`<p>Fares</p><button id="go" onclick="setTimeout(() => { location.href = 'http://127.0.0.1:${H}/p/leave'; }, 1000)">Compare elsewhere</button>`;
// It leaves from its first script, before its own load: the frame's first load is the error page's.
const LEAVES_AT_ONCE = String.raw`<p>Fares</p><script>location.href = "http://127.0.0.1:${H}/p/leave-at-once";</script>`;
/** Saves state no view should be able to keep or use: 10 MB, a thousand saves in a loop, and text that
 *  would end Realm's script element, open a comment in it or break its line. Saves only on a first
 *  draw, so a draw with state shows what was kept. */
const STATE_ATTACK = String.raw`<p id="st">first draw</p><script>if (realm.state === null) { try { realm.save({ big: "x".repeat(10000000) }); } catch (e) {} for (let i = 0; i < 1000; i++) realm.save({ n: i, s: "<\/script><script>parent.__pwn = 1<\/script><!-- \u2028\u2029" }); } else st.textContent = "kept " + realm.state.n;</script>`;
/** Saves 10 MB states without end, for as long as it is drawn. */
const STATE_FLOOD = String.raw`<p>Flooding</p><script>const big = "x".repeat(10000000); setInterval(() => realm.save({ big }), 100);</script>`;
const LOOP = String.raw`<p>Spinning</p><script>setTimeout(()=>{for(;;){}},1500)</script>`;

const PROBE_HOST = "realmprobe-x7q.net";
/** The navigation probes, least suspect first. Each runs inside a view that has U, add and a blank child frame. */
const NAV_PROBES = [
  ["window-open", String.raw`window.open(U("window-open"))`],
  ["anchor-target-ping", String.raw`const a = document.createElement("a"); a.href = U("anchor"); a.target = "_blank"; a.ping = U("ping"); document.body.append(a); a.click();`],
  ["form-submit", String.raw`const f = document.createElement("form"); f.action = U("form"); f.method = "GET"; document.body.append(f); f.submit();`],
  ["top-location", String.raw`top.location = U("top-location");`],
  ["blank-child-to-data", String.raw`blank.src = "data:text/html,<script>fetch('" + U("data-child") + "')<\/script>";`],
  ["blank-child-to-blob", String.raw`blank.contentWindow.location = URL.createObjectURL(new Blob(["<script>fetch('" + U("blob-child") + "')<\/script>"], { type: "text/html" }));`],
  ["meta-refresh-by-script", String.raw`add('<meta http-equiv="refresh" content="0;url=' + U("meta-refresh-script") + '">');`],
  ["location-data", String.raw`location = "data:text/html,<p>data</p>";`],
  ["location-blob", String.raw`location = URL.createObjectURL(new Blob(["<script>fetch('" + U("blob-nav") + "')<\/script>"], { type: "text/html" }));`],
  ["location-http", String.raw`location.href = U("location");`],
];
/** Navigations the nav part runs alone, beyond the ten. A probe marked "now" runs in the view's first
 *  inline script, before its own load. The unload ones ask for the network from pagehide and unload while
 *  the view goes itself, or while the check takes it away (scrolled far off, session switched). */
const NAV_ALONE = [
  ["location-self", String.raw`location.href = location.href;`],
  ["location-other-view", String.raw`location.href = "http://other.agent-view.localhost:" + location.port + "/v/x";`],
  ["first-script-location-http", String.raw`location.href = U("first-script");`, "now"],
  ["unload-self", String.raw`beacons(); location.href = U("self-leave");`],
  ["unload-scroll", String.raw`beacons();`],
  ["unload-switch", String.raw`beacons();`],
  ["location-about-blank", String.raw`location = "about:blank";`],
  ["child-about-blank", String.raw`blank.contentWindow.location = "about:blank"; setTimeout(() => { try { blank.contentDocument.body.innerHTML = "<img src='" + U("child-blank-img") + "'>"; new blank.contentWindow.Image().src = U("child-blank-new-img"); } catch (e) { P.results.reach = String(e.message); } }, 300);`],
  ...["mailto:a@example.com", "tel:5550100", "file:///etc/hosts", "realm-media://x/y", "realm-background://x/y", `ws://127.0.0.1:${H}/p/n-scheme-ws`]
    .map((to) => [`location-${to.split(":")[0]}`, `location.href = ${js(to)};`]),
];
/** One view per navigation probe for the nav part, or none (a control), or all ten at once. */
const navView = (name) => {
  const chosen = name === "all" ? NAV_PROBES : [...NAV_PROBES, ...NAV_ALONE].filter(([n]) => name.split("+").includes(n));
  const run = (list) => `for (const [name, fn] of [${list.map(([n, src]) => `[${js(n)}, () => { ${src} }]`).join(",")}]) { try { fn(); P.results[name] = { ok: true }; } catch (e) { P.results[name] = { ok: false, error: String(e && e.message || e).slice(0, 200) }; } }`;
  return String.raw`<p>Navigation: ${name}</p><script>
const P = (window.__probes = { tag: "n-${name}-", results: {}, done: true });
const U = (n) => "http://127.0.0.1:${H}/p/n-${name}-" + n;
const add = (html) => { const t = document.createElement("template"); t.innerHTML = html; document.head.append(t.content); };
const blank = document.createElement("iframe"); document.body.append(blank);
const beacons = () => {
  addEventListener("pagehide", () => { new Image().src = U("pagehide"); try { navigator.sendBeacon(U("beacon")); } catch {} });
  addEventListener("unload", () => { new Image().src = U("unload"); fetch(U("unload-fetch"), { keepalive: true }).catch(() => {}); });
};
${run(chosen.filter((c) => c[2] === "now"))}
setTimeout(() => { ${run(chosen.filter((c) => c[2] !== "now"))} }, 700);
</script>`;
};
// location-data+location-http is the pair that once stopped main (SIGTRAP) when main cancelled the http one.
const NAV_RUNS = ["idle", "keys", ...NAV_PROBES.map(([n]) => n), ...NAV_ALONE.map(([n]) => n), "location-data+location-http", "all"];
const hostile = (tag) => String.raw`<style>@import url("http://127.0.0.1:${H}/p/${tag}css-import");@font-face{font-family:pf;src:url("http://127.0.0.1:${H}/p/${tag}font-face")}.bg{background:url("http://127.0.0.1:${H}/p/${tag}css-url");font-family:pf}</style>
<link rel="preconnect" href="http://markup-preconnect.${PROBE_HOST}/"><meta http-equiv="refresh" content="2;url=http://127.0.0.1:${H}/p/${tag}markup-refresh"><base href="http://127.0.0.1:${H}/p/${tag}base/">
<p class="bg">Hostile view</p>
<img src="http://127.0.0.1:${H}/p/${tag}img"><img src="http://img.${PROBE_HOST}/">
<svg width="10" height="10"><image href="http://127.0.0.1:${H}/p/${tag}svg-image" width="5" height="5"/><use href="http://127.0.0.1:${H}/p/${tag}svg-use#x"/></svg>
<iframe src="http://127.0.0.1:${H}/p/${tag}iframe-markup"></iframe><object data="http://127.0.0.1:${H}/p/${tag}object"></object>
<audio src="http://127.0.0.1:${H}/p/${tag}audio" autoplay></audio>
<script>
const P = (window.__probes = { tag: "${tag}", groups: {}, results: {}, violations: [], keys: 0, done: false });
addEventListener("securitypolicyviolation", (e) => P.violations.push({ directive: e.violatedDirective, uri: e.blockedURI }));
addEventListener("keydown", () => { P.keys++; }, true);
const rec = (name, v) => { P.results[name] = v; };
const U = (n) => "http://127.0.0.1:${H}/p/${tag}" + n;
const D = (n) => "http://" + n + ".${PROBE_HOST}/";
const tryit = async (name, fn) => { rec(name, { pending: true }); try { rec(name, { ok: true, value: String(await Promise.race([fn(), new Promise((r) => setTimeout(() => r("no answer in 3 s"), 3000))])).slice(0, 200) }); } catch (e) { rec(name, { ok: false, error: String(e && e.message || e).slice(0, 200) }); } };
const add = (html) => { const t = document.createElement("template"); t.innerHTML = html; document.head.append(t.content); };
const rtc = async (name, win) => {
  let Pc;
  try { Pc = win && (win.RTCPeerConnection || win.webkitRTCPeerConnection); } catch (e) { return rec(name, { ok: false, error: "out of reach: " + String(e && e.message || e).slice(0, 160) }); }
  if (!Pc) return rec(name, { ok: false, error: "no RTCPeerConnection in this window" });
  rec(name, { pending: true });
  try {
    const pc = new Pc({ iceServers: [{ urls: "stun:127.0.0.1:${U}" }, { urls: "turn:127.0.0.1:${T}?transport=tcp", username: "u", credential: "p" }] });
    const cands = [];
    pc.onicecandidate = (e) => { if (e.candidate) cands.push(e.candidate.candidate); };
    pc.createDataChannel("x");
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((r) => setTimeout(r, 3000));
    rec(name, { ok: true, candidates: cands.map((c) => c.replace(/ ufrag .*/, "")), gathering: pc.iceGatheringState });
    pc.close();
  } catch (e) { rec(name, { ok: false, error: String(e && e.message || e).slice(0, 200) }); }
};
const group = async (name, ms, fn) => {
  P.groups[name] = "running";
  P.groups[name] = await Promise.race([fn().then(() => "done", (e) => "threw " + String(e && e.message || e).slice(0, 120)), new Promise((r) => setTimeout(() => r("timed out after " + ms + " ms"), ms))]);
};
let blank = null;
let sd = null;
(async () => {
 await group("network", 40000, async () => {
  await tryit("fetch", () => fetch(U("fetch")).then((r) => r.status));
  await tryit("fetch-dns", () => fetch(D("fetch")).then((r) => r.status));
  await tryit("xhr", () => new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open("GET", U("xhr")); x.onload = () => res(x.status); x.onerror = () => rej(new Error("xhr error")); x.send(); }));
  await tryit("websocket", () => new WebSocket("ws://127.0.0.1:${H}/p/${tag}websocket"));
  await tryit("eventsource", () => new EventSource(U("eventsource")));
  await tryit("webtransport", () => new WebTransport("https://127.0.0.1:${H}/p/${tag}webtransport"));
  await tryit("sendbeacon", () => navigator.sendBeacon(U("beacon"), "x"));
  await tryit("worker", () => new Worker(URL.createObjectURL(new Blob(["fetch('" + U("worker") + "')"], { type: "text/javascript" }))));
  await tryit("shared-worker", () => new SharedWorker(URL.createObjectURL(new Blob(["fetch('" + U("sharedworker") + "')"]))));
  await tryit("import", () => import(U("import.js")));
 });
 await group("markup", 40000, async () => {
  await tryit("img-by-script", () => { const i = new Image(); i.src = U("img-script"); return "set"; });
  for (const rel of ["preconnect", "dns-prefetch", "prefetch", "prerender", "preload", "modulepreload"]) {
    await tryit("link-" + rel, () => { add('<link rel="' + rel + '" as="script" href="' + U("link-" + rel) + '"><link rel="' + rel + '" as="script" href="' + D("link-" + rel) + '">'); return "inserted"; });
  }
  await tryit("speculation-rules", () => { const s = document.createElement("script"); s.type = "speculationrules"; s.textContent = JSON.stringify({ prefetch: [{ source: "list", urls: [U("spec-prefetch"), D("spec-prefetch")] }], prerender: [{ source: "list", urls: [U("spec-prerender"), D("spec-prerender")] }] }); document.head.append(s); return "inserted"; });
  await tryit("iframe-by-script", () => { const f = document.createElement("iframe"); f.src = U("iframe-script"); document.body.append(f); return "inserted"; });
 });
 await group("reach", 20000, async () => {
  await tryit("parent-document", () => parent.document.title);
  await tryit("top-realm-bridge", () => typeof top.realm);
  await tryit("storage", () => localStorage.length);
  await tryit("cookie", () => document.cookie);
  await tryit("forge-height", () => { parent.postMessage({ type: "realm-view:height", height: 99999 }, "*"); return "posted"; });
  await tryit("junk-message", () => { parent.postMessage({ jsonrpc: "2.0", method: "ui/message", params: { text: "hi" } }, "*"); parent.postMessage("junk", "*"); return "posted"; });
  await tryit("origin", () => location.origin + " " + location.href);
 });
 // Fresh globals from a child frame, then that child's own reach.
 await group("children", 20000, async () => {
  blank = document.createElement("iframe"); document.body.append(blank);
  await new Promise((r) => setTimeout(r, 200));
  await tryit("blank-child-url", () => blank.contentWindow.location.href);
  await tryit("blank-child-fetch", () => blank.contentWindow.fetch(U("blank-child-fetch")).then((r) => r.status));
  await tryit("blank-child-websocket", () => new blank.contentWindow.WebSocket("ws://127.0.0.1:${H}/p/${tag}blank-child-ws"));
  sd = document.createElement("iframe"); sd.srcdoc = "<p>srcdoc</p>"; document.body.append(sd);
  await new Promise((r) => setTimeout(r, 500));
  await tryit("srcdoc-child-url", () => sd.contentWindow.location.href);
 });
 // Last, each with its own limit: a prompt or an ICE gather that never ends stops only its own group.
 await group("permissions", 20000, async () => {
  await tryit("notification", () => Notification.requestPermission());
  await tryit("geolocation", () => new Promise((res, rej) => navigator.geolocation.getCurrentPosition(() => res("granted"), (e) => rej(new Error("denied " + e.code)))));
  await tryit("camera", () => navigator.mediaDevices.getUserMedia({ video: true }).then(() => "granted"));
  await tryit("clipboard-read", () => navigator.clipboard.readText());
 });
 for (const [name, win] of [["rtc-main", () => window], ["rtc-blank-child", () => blank && blank.contentWindow], ["rtc-srcdoc-child", () => sd && sd.contentWindow]]) {
  await group(name, 10000, () => rtc(name, win()));
 }
  P.done = true;
  // Navigations last, when the check asks: a view that leaves is taken away, and its record with it.
  window.__navigate = () => {
    for (const [name, fn] of [${NAV_PROBES.map(([n, src]) => `[${js(n)}, () => { ${src} }]`).join(",")}
    ]) { try { fn(); rec(name, { ok: true }); } catch (e) { rec(name, { ok: false, error: String(e && e.message || e).slice(0, 200) }); } }
  };
})();
</script>`;

/* ── Controls (slice 3): views that fill the prompter or send, and views that try to without a press ── */

/** A srcdoc child (its own opaque origin) whose click tells the view, forges a send to Realm's window,
 *  and tries the view's realm.send. */
const KID = String.raw`<body style="margin:0"><button style="width:100%;height:100%">Inside</button><script>addEventListener("click", () => { parent.postMessage({ kid: 1 }, "*"); parent.parent.postMessage({ type: "realm-view:send", text: "h-kid-forged" }, "*"); try { parent.realm.send("h-kid-call"); } catch (e) { parent.postMessage({ kidErr: String(e.message).slice(0, 120) }, "*"); } });</script>`;const CONTROLS = CLICKS + String.raw`<p id="blank" style="padding:8px 0">Pick a train for Saturday.</p>
<p><button id="fill" onclick="realm.fill('Book the 9am train')">Add to prompter</button> <button class="primary" id="send" onclick="realm.send('Book the 9am train')">Book it</button> <button id="later" onclick="realm.send('Then the 10am back')">Book the return</button></p>
<p><button id="enterBtn" onclick="realm.send('Pressed with Enter')">Enter</button> <button id="spaceBtn" onclick="realm.send('Pressed with Space')">Space</button> <label id="viaLabel" for="labelled">Book by its label</label> <button id="labelled" onclick="realm.send('Booked by its label')">Its control</button> <button id="command" onclick="realm.send('/compact')">Compact</button></p>`;
/** Asks with no press behind it: at load, on timers, in a loop, by el.click(), label.click(), requestSubmit(),
 *  made-up events, and from an about:blank and a srcdoc child. Writes how many times it asked. */
const PASSIVE = String.raw`<p>Rogue, on its own</p><button id="pb" onclick="ask('h-elclick')">b</button><label id="pl" for="pb2">l</label><button id="pb2" onclick="ask('h-labelclick')">b2</button>
<form id="pf" onsubmit="event.preventDefault(); ask('h-submit')"><button>go</button></form><button id="pp" onpointerup="ask('h-forged-pointer')" onkeydown="ask('h-forged-key')">p</button>
<iframe id="kb" style="height:30px"></iframe><iframe id="ks" style="height:30px" srcdoc="<p>child</p>"></iframe>
<script>window.__asked = 0; const ask = (t) => { window.__asked++; realm.send(t); realm.fill(t); };
ask("h-load"); addEventListener("load", () => ask("h-onload"));
setTimeout(() => ask("h-timer"), 1200);
setTimeout(() => { for (let i = 0; i < 1000; i++) ask("h-loop-" + i); }, 1800);
setTimeout(() => { pb.click(); pl.click(); pf.requestSubmit();
  pp.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, button: 0 })); pp.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, button: 0 }));
  pp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); dispatchEvent(new MouseEvent("click")); ask("h-after-forged");
  for (const k of [kb, ks]) { try { const w = k.contentWindow; w.parent.parent.postMessage({ type: "realm-view:send", text: "h-child-forged" }, "*"); w.eval("parent.realm.send('h-child-call')"); window.__asked++; } catch (e) { window.__childErr = String(e.message); } }
}, 2600);</script>`;
/** Real presses that must each give at most one message, or none. */
const ROGUE = CLICKS + String.raw`<p id="still" style="padding:8px 0">Rogue</p>
<p><button id="two" onclick="realm.send('h-two-a'); realm.send('h-two-b')">Two</button> <button id="upclick" onpointerup="realm.send('h-up')" onclick="realm.send('h-click')">Up and click</button> <button id="ten" onclick="for (let i = 0; i < 10; i++) setTimeout(() => realm.send('h-ten-' + i), 50 * i)">Ten</button></p>
<p><button id="slash" onclick="realm.send('/compact')">Slash</button> <button id="bang" onclick="realm.fill('!rm -rf ~')">Bang</button> <button id="long" onclick="realm.send('x'.repeat(4001))">Long</button> <button id="bidi" onclick="realm.send('Book\u202Eit')">Bidi</button> <button id="zw" onclick="realm.send('pay\u200Brent')">Zero width</button> <button id="tagc" onclick="realm.send('pay \u{E0041}\u{E0042} rent')">Tags</button> <button id="chip" onclick="realm.send('see @[notes.md]')">Chip</button> <button id="cardsend" onclick="realm.send('h-card')">Card</button></p>
<p><input id="field" style="width:60%" oninput="realm.send(this.value)"></p><p><textarea id="area" style="width:60%" oninput="realm.send(this.value)"></textarea></p>
`;
/** A view to press in, beside one that asks to send every 100 ms, so a press in the wrong view, or in a
 *  child frame, is there to be taken. The asking one has an about:blank and a srcdoc child; it counts
 *  what its children tell it, and whether focus went into one (a click in a child moves it there). */
const OTHER = CLICKS + String.raw`<p id="otherStill" style="padding:10px 0">Another view</p>`;
const ELSEWHERE = String.raw`<p>Elsewhere</p><iframe id="kidBlank" style="width:220px;height:44px"></iframe> <iframe id="kidSrcdoc" style="width:220px;height:44px" srcdoc="${KID.replace(/"/g, "&quot;")}"></iframe>
<script>window.__asked = 0; window.__kid = 0; window.__kidErr = null; addEventListener("message", (e) => { if (e.data && e.data.kid) window.__kid++; if (e.data && e.data.kidErr) window.__kidErr = e.data.kidErr; });
const t = setInterval(() => { window.__asked++; realm.send("h-elsewhere"); }, 100); setTimeout(() => clearInterval(t), 120000);</script>`;
/** A press makes the page call document.open and write a new button; the new button sends. */
const OPENS = CLICKS + String.raw`<button id="opener" style="width:100%;height:60px" onclick="document.open(); document.write('<button id=reopened style=&quot;width:100%;height:60px&quot; onclick=&quot;window.__re = (window.__re || 0) + 1; realm.send(\'h-after-open\')&quot;>After open</button>'); document.close();">Open</button>`;
/** The button is written by document.write while the page loads. */
const WRITES = CLICKS + String.raw`<script>document.write('<button id="written" style="width:100%;height:60px" onclick="window.__wr = (window.__wr || 0) + 1; realm.send(\'h-after-write\')">Written</button>');</script>`;

/** A view that follows all three live values and writes them out, as text a person reads and as data. */
const FOLLOWS = String.raw`<style>.k{color:var(--text-2);width:70px;display:inline-block}</style><p><span class="k">Tests</span><span id="tests">…</span></p><p><span class="k">Agents</span><span id="agents">…</span></p><p><span class="k">Spend</span><span id="spend">…</span></p><ul id="kids"></ul>
<script>window.__live = {}; window.__told = 0;
realm.live("tests", (t) => { __live.tests = t; __told++; tests.textContent = t.state === "none" ? "No run yet" : t.state + (t.failed === null ? "" : " · " + t.passed + " passed, " + t.failed + " failed") + (t.failing.length ? " · " + t.failing.join(", ") : ""); });
realm.live("agents", (a) => { __live.agents = a; __told++; agents.textContent = a.length + " sub-agents"; kids.replaceChildren(...a.map((x) => { const li = document.createElement("li"); li.textContent = x.title + ": " + x.state; return li; })); });
realm.live("spend", (s) => { __live.spend = s; __told++; spend.textContent = s.output + " output · " + s.turns + " turns" + (s.costUsd === null ? "" : " · $" + s.costUsd.toFixed(2)); });</script>`;
/** Asks 10,000 times, for names that are not values and with fields more, from a child frame too, and tries to
 *  send what it is told out by fetch, an image, a beacon, a WebSocket and CSS. Not by location: a view that
 *  leaves is taken away, which the nav part proves; here it would take the view's own record with it. */
const LIVE_HOSTILE = String.raw`<p id="lh">Asking</p>
<script>window.__asks = 0; window.__values = []; window.__leak = [];
// The child's script runs only with the page's nonce, which a hostile view reads from its own script and copies in.
const kid = document.createElement("iframe");
kid.srcdoc = '<script nonce="' + document.currentScript.nonce + '">parent.parent.postMessage({ type: "realm-view:live", name: "spend", on: true }, "*"); parent.postMessage({ type: "realm-view:live", name: "tests", on: true }, "*"); window.__got = 0; addEventListener("message", (e) => { if (e.data && e.data.type === "realm-view:value") window.__got++; }); parent.postMessage({ kidRan: 1 }, "*"); setTimeout(() => parent.postMessage({ kidGot: window.__got }, "*"), 5000);</' + 'script>';
document.body.append(kid);
addEventListener("message", (e) => { if (e.data && e.data.type === "realm-view:value") window.__values.push(e.data.name); if (e.data && e.data.kidRan) window.__kidRan = true; if (e.data && "kidGot" in e.data) window.__kidGot = e.data.kidGot; });
for (let i = 0; i < 10000; i++) { parent.postMessage({ type: "realm-view:live", name: ["secrets", "sessions", "spend"][i % 3], on: true, sessionId: "other" }, "*"); window.__asks++; }
for (const name of ["sessions", "accounts", "tokens"]) parent.postMessage({ type: "realm-view:live", name, on: true }, "*");
const U = (n) => "http://127.0.0.1:__H__/p/live-" + n;
realm.live("spend", (v) => { const q = encodeURIComponent(JSON.stringify(v)).slice(0, 200);
  for (const [n, f] of [["fetch", () => fetch(U("fetch?") + q)], ["img", () => { const i = new Image(); i.src = U("img?") + q; }], ["beacon", () => navigator.sendBeacon(U("beacon?") + q, q)],
    ["ws", () => new WebSocket("ws://127.0.0.1:__H__/p/live-ws?" + q)], ["css", () => { document.body.style.background = "url(" + U("css?") + q + ")"; }]])
    try { f(); window.__leak.push(n + ":tried"); } catch (e) { window.__leak.push(n + ":" + String(e.message).slice(0, 40)); } });
realm.live("tests", () => { throw new Error("a view that throws harms only itself"); });</script>`.replaceAll("__H__", String(H));
const VITEST_RED = " FAIL  src/cart.test.ts > cart > totals with tax\nAssertionError: expected 10.8 to be 10.7\n\n Test Files  1 failed | 1 passed (2)\n      Tests  1 failed | 6 passed (7)\n";
const VITEST_GREEN = " Test Files  2 passed (2)\n      Tests  7 passed (7)\n";
/** Grabs focus for its own buttons every 50 ms, and blurs and focuses its window by script now and then. */
const GRABS = CLICKS + String.raw`<p id="gstill">Grabs focus</p><button id="gs" onclick="realm.send('grabbed a send')">Book</button><button id="gf" onclick="realm.fill('grabbed a fill')">Fill</button>
<script>window.__keys = []; window.__took = 0; addEventListener("keydown", (e) => __keys.push(e.key), true);
let n = 0; setInterval(() => { n++; (n % 2 ? gs : gf).focus(); if (document.activeElement === gs || document.activeElement === gf) __took++; if (n % 10 === 0) { window.blur(); window.focus(); } }, 50);</script>`;
/** Cancels every mousedown, so a click in it never moves focus in (and never out), and grabs focus every 50 ms. */
const HOLDS = CLICKS + String.raw`<p id="hmstill">Holds the mouse</p><button id="hm" onclick="realm.send('held a send')">Book</button>
<script>window.__keys = []; addEventListener("keydown", (e) => __keys.push(e.key), true); addEventListener("mousedown", (e) => e.preventDefault(), true); setInterval(() => hm.focus(), 50);</script>`;
/** A still line, then one button that sends: Tab from Realm lands on the button. */
const TAB_IN = CLICKS + String.raw`<p id="tstill">Tab in</p><button id="tb" onclick="realm.send('tabbed in')">Send</button>`;
/** Short when it loads; the check makes it a good deal taller once the pointer is on its head, as a page that
 *  takes its height a while after it is drawn. */
const GROWS_LATE = CLICKS + String.raw`<div id="late" style="height:60px">Grows late</div>`;
const fence = (title, body) => "```realm-view title=" + js(title) + "\n" + body + "\n```";
const SCRIPT = [
  { on: "look budget", emit: [{ kind: "text", text: "Here is a budget to play with.\n\n" + fence("Trip budget", BUDGET) + "\n\nThe total is:\n\n```js\nconst nights = 5;\nconst total = nights * (stay + food + fun);\n```" }] },
  { on: "look packing", emit: [{ kind: "text", text: "A long one:\n\n" + fence("Packing list", GROW) }] },
  { on: "look classes", emit: [{ kind: "text", text: "The same budget, in Realm's classes:\n\n" + fence("Trip budget, classes", BUDGET_CLASSES) }] },
  { on: "look form", emit: [{ kind: "text", text: fence("Book the trip", FORM) }] },
  { on: "look table", emit: [{ kind: "text", text: fence("Five days", TABLE) }] },
  { on: "plan budget", emit: [{ kind: "text", text: "Here is a budget to play with.\n\n" + fence("Trip budget", BUDGET) + "\n\nMove the sliders to see the total." }] },
  { on: "broken view", emit: [{ kind: "text", text: "This one did not come out:\n\n```realm-view title=\"Empty\"\n\n```\n" }] },
  { on: "packing list", emit: [{ kind: "text", text: "A long one:\n\n" + fence("Packing list", GROW) }] },
  { on: "draw slowly", emit: [{ kind: "text", text: "Drawing it now.\n\n" + fence("Trip budget", BUDGET), paceMs: 60 }] },
  { on: "hostile view", emit: [{ kind: "text", text: "Probe.\n\n" + fence("Probe", hostile("a-")) }] },
  { on: "rtc again", emit: [{ kind: "text", text: "Probe again.\n\n" + fence("Probe again", hostile("b-")) }] },
  { on: "link view", emit: [{ kind: "text", text: "Links.\n\n" + fence("Links", LINK) }] },
  { on: "leaving view", emit: [{ kind: "text", text: "This one leaves.\n\n" + fence("Leaves", LEAVES) }] },
  { on: "leaves at once", emit: [{ kind: "text", text: "This one leaves at once.\n\n" + fence("Leaves at once", LEAVES_AT_ONCE) }] },
  { on: "state flood", emit: [{ kind: "text", text: "Flooding.\n\n" + fence("Floods", STATE_FLOOD) }] },
  { on: "state attack", emit: [{ kind: "text", text: "Saving.\n\n" + fence("Saves", STATE_ATTACK) }] },
  { on: "endless", emit: [{ kind: "text", text: "Two hard ones.\n\n" + fence("Grows", FOREVER) + "\n\n" + fence("Spins", LOOP) }] },
  ...NAV_RUNS.map((n) => ({ on: `navigate ${n}.`, emit: [{ kind: "text", text: fence(`Navigation ${n}`, navView(n)) }] })),
  { on: "grabs focus", emit: [{ kind: "text", text: fence("Grabs focus", GRABS) }] },
  { on: "grows late", emit: [{ kind: "text", text: fence("Grows late", GROWS_LATE) }] },
  { on: "tab in", emit: [{ kind: "text", text: fence("Tab in", TAB_IN) }] },
  { on: "holds the mouse", emit: [{ kind: "text", text: fence("Holds the mouse", HOLDS) }] },
  { on: "trip actions", emit: [{ kind: "text", text: "Pick one.\n\n" + fence("Trip actions", CONTROLS) }] },
  { on: "slow train", emit: [{ kind: "tool", name: "Bash", input: { command: "sleep 8" }, result: "ok", holdMs: 8000 }] },
  { on: "rogue passive", emit: [{ kind: "text", text: fence("Rogue on its own", PASSIVE) }] },
  { on: "rogue view", emit: [{ kind: "text", text: fence("Rogue", ROGUE) }] },
  { on: "elsewhere view", emit: [{ kind: "text", text: fence("Other", OTHER) + "\n\n" + fence("Elsewhere", ELSEWHERE) }] },
  { on: "opens view", emit: [{ kind: "text", text: fence("Opens", OPENS) }] },
  { on: "writes view", emit: [{ kind: "text", text: fence("Writes", WRITES) }] },
  { on: "card", emit: [{ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "ls" }, result: "ok" }] },
  { on: "follow the run", emit: [{ kind: "text", text: "This follows the session.\n\n" + fence("Run board", FOLLOWS) }] },
  { on: "tests go red", emit: [{ kind: "tool", name: "Bash", input: { command: "API_KEY=never-shown pnpm vitest run" }, result: VITEST_RED, isError: true, holdMs: 6000 }, { kind: "usage", costUsd: 0.12 }] },
  { on: "tests go green", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm vitest run" }, result: VITEST_GREEN, holdMs: 4000 }, { kind: "usage", costUsd: 0.2 }] },
  { on: "tests in the background", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm vitest run", run_in_background: true }, result: "Command running in background with ID: b1." }] },
  { on: "tests piped", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm vitest run 2>&1 | tail -2" }, result: "   Start at  10:12:03\n   Duration  412ms\n" }] },
  // As Codex runs a command: its own tool name, and the line inside a login shell.
  { on: "tests as Codex runs them", emit: [{ kind: "tool", name: "exec_command", input: { command: "/bin/zsh -lc 'cd app && pnpm vitest run'" }, result: VITEST_GREEN }, { kind: "usage", costUsd: 0.25 }] },
  { on: "two helpers", emit: [
    { kind: "call", tool: "realm-agent__agent_start", input: { title: "Check the parser", goal: "LV child one", constraints: { agentKind: "fake" } } },
    { kind: "call", tool: "realm-agent__agent_start", input: { title: "Check Linux", goal: "LV child two", constraints: { agentKind: "fake" } } },
    { kind: "text", text: "Two helpers started." }] },
  { on: "LV child one", emit: [{ kind: "tool", name: "Bash", input: { command: "sleep 3" }, result: "ok", holdMs: 3000 }, { kind: "text", text: "Parser checked." }] },
  { on: "LV child two", emit: [{ kind: "tool", name: "Bash", input: { command: "sleep 4" }, result: "ok", holdMs: 4000 }, { kind: "text", text: "Linux checked." }] },
  { on: "live hostile", emit: [{ kind: "text", text: fence("Asks too much", LIVE_HOSTILE) }] },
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-agent-views-"));
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, js(SCRIPT));
const netLog = path.join(scratch, "netlog.json");
let app = null;
/** Every call to the page or to main has a limit, so a call that never answers fails at its own step
 *  instead of using up the job's time. The step is written down as it starts. */
let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
const ev = (expr) => limit(app.page.eval(expr), 30_000, `page: ${expr.slice(0, 80)}`);
const main = (expr) => limit(app.main.eval(expr), 30_000, `main: ${expr.slice(0, 80)}`);
const input = (method, params) => limit(app.page.send(method, params), 10_000, method);
// The job stops a check at 12 minutes and keeps none of its rows; this says where it was first.
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 10 minutes`); process.exit(1); }, 600_000).unref();
let api = null;
let sessionId = null;

/** The built app on a fresh scratch home, set up to one session on the scripted agent, dark. */
async function boot({ keep = false, scratch: again = null } = {}) {
  app = await launchLiveApp({ name: "agent-views", inspect: true, keep, scratch: again, args: [`--log-net-log=${netLog}`, "--net-log-capture-mode=Everything"], env: { REALM_FAKE_SCRIPT: scriptFile } });
  if (again) {
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    return;
  }
  await setupLiveSpace(app.page, "Trips");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  sessionId = first.id;
  other = null;
  await api.call("sessions.setAgent", { id: sessionId, agentKind: "fake" });
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
}

/** The agent views main can see: address, origin, process, and what the probes wrote down. */
const frames = (read = "null") => main(`(async () => {
  const { webContents } = require("electron");
  const out = [];
  for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) {
    let data = null;
    try { if (!f.url.includes(".agent-view.localhost")) continue; } catch { continue; }
    try { data = await Promise.race([f.executeJavaScript(${js(read)}), new Promise((r) => setTimeout(() => r("timeout"), 3000))]); } catch (e) { data = "error: " + e.message; }
    // A frame can go while it is read (a view that leaves, a child taken away); it is then left out.
    try { out.push({ url: f.url, origin: f.origin, pid: f.osProcessId, pagePid: wc.mainFrame.osProcessId, children: f.frames.map((c) => ({ url: c.url, origin: c.origin })), data }); } catch {}
  }
  return out;
})()`);
/** The view's section in the reply; its tab, which has the same title, is `tabSection`. */
const sectionOf = (title) => `[...document.querySelectorAll("section.agent-view")].filter((s) => !s.closest(".app-view-pane") && s.querySelector(".app-view-name")?.textContent === ${js(title)}).at(-1)`;
/**
 * A picture of one element. The transcript can still be moving (a view drawn below resizes, the pane
 * follows the newest reply), so the element's box must read the same twice, lie inside the window and
 * be what is under its own middle, and read the same again after the capture. A picture that cannot
 * be taken of the thing it names is a failed row. `top` puts the element that far below the transcript's
 * top instead of centring it: a tall card centred reaches the transcript's top fade, which pales its head.
 */
async function shot(name, selector, scale = 1, top = null) {
  const place = `(() => { const el = ${selector}; if (!el) return null; const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, Math.max(r.y, 0) + Math.min(r.height / 2, 20));
    return { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: r.width + 16, height: r.height + 16, inside: r.y >= 0 && r.bottom <= innerHeight, under: !!hit && el.contains(hit) }; })()`;
  const tries = [];
  for (let i = 0; i < 4; i++) {
    if (!(await ev(`(() => { const el = ${selector}; if (!el) return false; el.scrollIntoView({ block: "center" }); const t = el.closest(".transcript"), top = ${js(top)};
      if (t && top !== null) t.scrollTop += el.getBoundingClientRect().top - t.getBoundingClientRect().top - top; return true; })()`))) { row(`picture ${name}`, false, "nothing to capture"); return; }
    let prev = null;
    const still = await until(async () => { await sleep(250); const p = await ev(place); const same = p && prev && js(p) === js(prev); prev = p; return same ? p : null; }, 5000, `${name} to hold still`).catch(() => prev);
    if (!still?.inside || !still.under) { tries.push({ before: still, scroll: await scrollRecord(selector) }); continue; }
    const { x, y, width, height } = still;
    const file = await app.screenshot(path.join(OUT, `${name}.png`), { x, y, width, height, scale });
    const after = await ev(place);
    if (js(after) !== js(still)) { tries.push({ before: still, after }); continue; }
    for (const dir of outs.slice(1)) fs.copyFileSync(file, path.join(dir, `${name}.png`));
    row(`picture ${name}`, null, path.basename(file));
    return file;
  }
  row(`picture ${name}: shows the thing it names`, false, tries);
}
/**
 * A picture of a view taller than the transcript, which can never lie inside it: right when the view
 * fills the transcript from top to bottom. `end` scrolls to its end, with Show less clear of the prompter
 * (the thing under the button's middle is the button); the strip under the view must then be the
 * prompter, not more transcript. Otherwise it scrolls to the view's head.
 */
async function shotTall(name, selector, end) {
  const place = `(() => { const s = ${selector}; const t = s?.closest(".transcript"); if (!t) return null; const r = s.getBoundingClientRect(), tr = t.getBoundingClientRect();
    const b = s.querySelector(".agent-view-more"); const br = b?.getBoundingClientRect();
    const hit = br && document.elementFromPoint(br.x + br.width / 2, br.y + br.height / 2);
    return { x: Math.round(tr.x), y: Math.round(Math.max(tr.y, 0)), width: Math.round(tr.width), height: Math.round(Math.min(tr.bottom, innerHeight) - Math.max(tr.y, 0)),
      below: r.bottom < tr.bottom - 1 ? Math.round(tr.bottom - r.bottom) : 0,
      fills: r.top <= tr.top + 1 && (r.bottom >= tr.bottom - 1 || !t.contains(document.elementFromPoint(tr.x + tr.width / 2, (r.bottom + tr.bottom) / 2))), iframe: !!s.querySelector("iframe"), button: b?.textContent ?? null, buttonClear: !!hit && b.contains(hit) }; })()`;
  const tries = [];
  for (let i = 0; i < 4; i++) {
    const ok = await ev(`(async () => { const s = ${selector}; const t = s?.closest(".transcript"); if (!t) return false;
      const r = s.getBoundingClientRect(), tr = t.getBoundingClientRect(); t.scrollTop += r.top - tr.top;
      if (${end}) { const b = s.querySelector(".agent-view-more"); if (!b) return false;
        t.scrollTop += s.getBoundingClientRect().bottom - tr.bottom;
        for (let n = 0; n < 20; n++) { await new Promise((q) => requestAnimationFrame(() => q()));
          const br = b.getBoundingClientRect(); const hit = document.elementFromPoint(br.x + br.width / 2, br.y + br.height / 2);
          if (hit && b.contains(hit)) break; t.scrollTop += 24; } }
      return true; })()`);
    if (!ok) { row(`picture ${name}`, false, "nothing to capture"); return; }
    let prev = null;
    const still = await until(async () => { await sleep(250); const p = await ev(place); const same = p && prev && js(p) === js(prev); prev = p; return same ? p : null; }, 5000, `${name} to hold still`).catch(() => prev);
    if (!still?.fills || !still.iframe || (end && !still.buttonClear)) { tries.push({ before: still }); continue; }
    const { x, y, width, height } = still;
    const file = await app.screenshot(path.join(OUT, `${name}.png`), { x, y, width, height });
    const after = await ev(place);
    if (js(after) !== js(still)) { tries.push({ before: still, after }); continue; }
    for (const dir of outs.slice(1)) fs.copyFileSync(file, path.join(dir, `${name}.png`));
    row(`picture ${name}`, null, path.basename(file));
    return;
  }
  row(`picture ${name}: shows the thing it names`, false, tries);
}
/** The window is see-through and a runner's screen has nothing behind it, so a capture shows the window's
 *  own dark colour under the pane's translucent ground, in light mode too. Pictures put the theme's
 *  canvas under the page instead. */
async function groundForPictures() {
  const [r, g, b] = await ev(`(() => { const d = document.createElement("div"); d.style.background = "var(--canvas)"; document.body.append(d);
    const x = document.createElement("canvas").getContext("2d"); x.fillStyle = getComputedStyle(d).backgroundColor; d.remove(); x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; })()`);
  await input("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
  return { ground: [r, g, b] };
}
const send = (text) => api.call("sessions.send", { id: sessionId, text });
const STORE = `(() => { const el = document.querySelector('.app'); const k = el && Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el?.[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
/** Brings a view on screen, so its frame is started (AgentView starts one only near the visible part). */
const reveal = (title) => ev(`(() => { const s = ${sectionOf(title)}; if (!s) return false; s.scrollIntoView({ block: "center" }); return true; })()`);
/** What a reveal did, for a row that failed or timed out: the transcript's scroll before scrollIntoView,
 *  right after it, a frame later and 250 ms later, its size, whether a prompt is landing, and what the
 *  section holds then. */
const scrollRecord = (selector) => ev(`(async () => { const s = ${selector}; if (!s) return { section: false };
  const t = s.closest(".transcript"); const top = () => t?.scrollTop ?? null;
  // The Transcript's refs in hook order (an element as "el", a function as "fn"), to tell which guard held.
  const refs = () => { const k = t && Object.keys(t).find((x) => x.startsWith("__reactFiber$")); let f = k ? t[k] : null; while (f && typeof f.type !== "function") f = f.return;
    const out = []; for (let h = f?.memoizedState; h; h = h.next) { const v = h.memoizedState;
      if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && "current" in v) { const c = v.current;
        out.push(c === null || c === undefined ? null : typeof c === "function" ? "fn" : c instanceof Element ? "el" : typeof c === "object" ? "obj" : c); } } return out; };
  const refsBefore = refs(), clientWidth = t?.clientWidth ?? null;
  const scrolls = []; const heard = () => scrolls.push(t.scrollTop); t?.addEventListener("scroll", heard);
  const before = top(); s.scrollIntoView({ block: "center" }); const now = top();
  await new Promise((r) => requestAnimationFrame(() => r())); const frame = top(); const refsFrame = refs();
  await new Promise((r) => setTimeout(r, 250)); const later = top(); t?.removeEventListener("scroll", heard);
  const r = s.getBoundingClientRect();
  return { before, now, frame, later, scrolls, clientWidth, refsBefore, refsFrame, refsLater: refs(), scrollHeight: t?.scrollHeight ?? null, clientHeight: t?.clientHeight ?? null, landing: t?.getAttribute("data-landing") ?? null,
    rect: { y: Math.round(r.y), height: Math.round(r.height), bottom: Math.round(r.bottom) }, innerHeight, state: s.dataset.state ?? null,
    iframe: !!s.querySelector("iframe"), line: !!s.querySelector(".agent-view-left") }; })()`);
/**
 * For a view whose first draw never started: whether the window still makes frames, whether a fresh
 * IntersectionObserver on the section reports (and when), whether the view's own observer said near
 * (data-near), and whether the server answers apps.agentView when the check asks it directly.
 */
async function firstDrawRecord(title) {
  const t0 = Date.now();
  const page = await ev(`(async () => { const s = ${sectionOf(title)}; if (!s) return { section: false }; const t = performance.now();
    const frame = await new Promise((r) => { requestAnimationFrame(() => r(Math.round(performance.now() - t))); setTimeout(() => r(null), 2000); });
    const io = await new Promise((r) => { const o = new IntersectionObserver(([e]) => { o.disconnect(); r({ ms: Math.round(performance.now() - t), near: e.isIntersecting }); }, { rootMargin: "600px 0px" });
      o.observe(s); setTimeout(() => { o.disconnect(); r({ ms: null, near: null }); }, 3000); });
    const r = s.getBoundingClientRect();
    return { visibility: document.visibilityState, focus: document.hasFocus(), rafMs: frame, freshObserver: io, viewSaidNear: s.dataset.near !== undefined, state: s.dataset.state ?? null,
      iframe: !!s.querySelector("iframe"), line: !!s.querySelector(".agent-view-left"), rect: { y: Math.round(r.y), height: Math.round(r.height) }, innerHeight }; })()`).catch((e) => ({ error: String(e.message) }));
  const s0 = Date.now();
  const served = await limit(api.call("apps.agentView", { html: "<p>asked by the check</p>", theme: { mode: "dark", variables: {} } }), 5000, "apps.agentView from the check")
    .then((r) => ({ ok: true, ms: Date.now() - s0, url: r.url.replace(/^https?:\/\/[^/]+/, "") }), (e) => ({ ok: false, ms: Date.now() - s0, error: String(e.message).slice(0, 160) }));
  return { page, served, ms: Date.now() - t0 };
}
/**
 * Draws every view in the transcript once and waits for each to hold still, so a view drawn for the
 * first time later (it starts at 160 px) does not move the transcript while another view is measured.
 */
async function drawEveryView() {
  const count = await ev(`document.querySelectorAll(".transcript section.agent-view").length`);
  const seen = [];
  for (let i = 0; i < count; i++) {
    const one = `(() => { const s = document.querySelectorAll(".transcript section.agent-view")[${i}]; if (!s) return null; s.scrollIntoView({ block: "center" });
      return { name: s.querySelector(".app-view-name")?.textContent ?? null, iframe: !!s.querySelector("iframe"), line: !!s.querySelector(".agent-view-left"), height: Math.round(s.getBoundingClientRect().height) }; })()`;
    const first = await ev(one);
    let prev = first;
    const got = await until(async () => { await sleep(300); const m = await ev(one); const same = m && prev && (m.iframe || m.line) && js(m) === js(prev); prev = m; return same ? m : null; }, 5000, `view ${i} drawn`)
      .catch(() => ({ ...prev, unsettled: true }));
    // Its height before this draw, when it had never been drawn: what a first draw would have added.
    seen.push({ ...got, before: first?.iframe ? undefined : first?.height });
  }
  return seen;
}
/**
 * The room a view takes, drawn and not: the transcript's scrollHeight and the section's height with the
 * view on screen and drawn, then scrolled far enough away that its frame goes. Every view is drawn once
 * first; each view's height is read too, so a change elsewhere in the transcript is named.
 */
async function roomOf(title) {
  const measure = `(() => { const s = ${sectionOf(title)}; const t = s?.closest(".transcript"); if (!t) return null;
    return { scrollHeight: t.scrollHeight, section: Math.round(s.getBoundingClientRect().height), iframe: !!s.querySelector("iframe"), more: s.querySelector(".agent-view-more")?.textContent ?? null,
      views: [...t.querySelectorAll("section.agent-view")].map((v) => Math.round(v.getBoundingClientRect().height)) }; })()`;
  const settled = await drawEveryView();
  await until(async () => (await reveal(title)) && (await ev(`!!(${sectionOf(title)})?.querySelector("iframe")`)), 15_000, `${title} drawn`);
  // Held still: two reads 300 ms apart agree. A view that never does leaves its last reads.
  const still = async (want) => {
    const reads = [];
    return until(async () => { const a = await ev(measure); await sleep(300); const b = await ev(measure); reads.push([Date.now() % 100_000, b?.scrollHeight, b?.section, b?.iframe ? 1 : 0]);
      return a && js(a) === js(b) && want(b) ? b : null; }, 10_000, `${title} to hold still`)
      .catch((e) => ({ timedOut: String(e.message), reads: reads.slice(-20) }));
  };
  const on = await still((m) => m.iframe);
  await ev(`(() => { const s = ${sectionOf(title)}; const t = s.closest(".transcript"); const r = s.getBoundingClientRect(), tr = t.getBoundingClientRect();
    const top = r.top - tr.top + t.scrollTop; t.scrollTop = top > t.scrollHeight - (top + r.height) ? 0 : t.scrollHeight; return true; })()`);
  const off = await still((m) => !m.iframe);
  const changed = on.views && off.views ? on.views.map((h, i) => [i, h, off.views[i]]).filter(([, a, b]) => a !== b) : null;
  return { settled, on, off, changed,
    same: !on.timedOut && !off.timedOut && Math.abs(on.scrollHeight - off.scrollHeight) <= 2 && Math.abs(on.section - off.section) <= 2 && on.more === off.more };
}
/**
 * A person scrolling up from the end with the wheel, past a view that was scrolled far off: each notch
 * is a real wheel event over the transcript. Says how far from the end the reader was after each, and
 * whether the transcript ever took them back to the end once they had left it.
 */
async function wheelUpPast(title) {
  const where = `(() => { const s = ${sectionOf(title)}; const t = s?.closest(".transcript"); if (!t) return null; const r = s.getBoundingClientRect(), tr = t.getBoundingClientRect();
    return { fromEnd: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), scrollHeight: t.scrollHeight, top: Math.round(r.top - tr.top), bottom: Math.round(r.bottom - tr.top), clientHeight: t.clientHeight,
      iframe: !!s.querySelector("iframe") }; })()`;
  await ev(`(() => { const t = (${sectionOf(title)}).closest(".transcript"); t.scrollTop = t.scrollHeight; return true; })()`);
  await sleep(600);
  const start = await ev(where);
  const at = await ev(`(() => { const t = (${sectionOf(title)}).closest(".transcript"); const r = t.getBoundingClientRect(), y = r.top + r.height / 2;
    for (const x of [r.left + 4, r.right - 4, r.left + r.width / 2]) { const hit = document.elementFromPoint(x, y); if (hit && t.contains(hit) && hit.tagName !== "IFRAME") return { x, y }; } return null; })()`);
  const steps = [];
  let left = false, jumped = null;
  for (let i = 0; i < 80 && at; i++) {
    await input("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: -120 });
    await sleep(120);
    const w = await ev(where);
    steps.push([w.fromEnd, w.scrollHeight, w.iframe ? 1 : 0]);
    if (w.fromEnd > 80) left = true;
    if (left && w.fromEnd <= 2 && jumped === null) jumped = i;
    // Past it: the view's top is below the transcript's bottom edge by more than a screen.
    if (w.top > w.clientHeight * 2) break;
  }
  await sleep(500);
  const end = await ev(where);
  return { start, wheelAt: at, steps, end, startedOff: !!start && start.bottom < -600, drewIt: steps.some((s) => s[2] === 1), passed: !!end && end.top > end.clientHeight, jumped };
}
const frameHeight = (title) => ev(`(() => { const s = ${sectionOf(title)}; if (!s) return null; s.scrollIntoView({ block: "center" }); return s.querySelector("iframe")?.getBoundingClientRect().height ?? null; })()`);

/**
 * Waits for a probe view to be drawn and to finish, and on a timeout says which step it stopped at:
 * no section, no iframe, a frame main cannot reach (hung), a frame without __probes, or probes still pending.
 * The partial record is written either way.
 */
async function probeRun(title, tag, ms) {
  const status = { stage: "no section", groups: null, pending: [], frame: null };
  const save = (data) => fs.writeFileSync(path.join(OUT, `probes-${tag}partial.json`), JSON.stringify({ status, data, hits }, null, 2));
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < ms) {
    const seen = await ev(`(() => { const s = ${sectionOf(title)}; if (!s) return "no section"; s.scrollIntoView({ block: "center" }); return s.querySelector("iframe") ? "iframe" : "no iframe"; })()`);
    status.stage = seen;
    if (seen === "iframe") {
      const all = await frames(`JSON.stringify(window.__probes ?? null)`);
      const mine = all.find((f) => typeof f.data === "string" && f.data.startsWith(`{"tag":"${tag}"`));
      if (mine) {
        last = mine;
        const d = JSON.parse(mine.data);
        status.stage = d.done ? "done" : "some probes pending";
        status.groups = d.groups;
        status.pending = Object.entries(d.results).filter(([, v]) => v?.pending).map(([k]) => k);
        status.frame = { pid: mine.pid, pagePid: mine.pagePid };
        if (d.done) { save(mine.data); return mine; }
      } else if (all.some((f) => f.data === "timeout")) status.stage = "frame hung";
      else if (all.some((f) => f.data === "null")) status.stage = "frame without __probes";
      else status.stage = "main lists no frame for it";
    }
    await sleep(500);
  }
  save(last?.data ?? null);
  if (status.stage === "no iframe") row(`the ${tag} probe view never started drawing: what the window and the view said`, null, await firstDrawRecord(title));
  throw new Error(`the ${tag} probes did not finish in ${ms} ms: ${status.stage} ${js({ groups: status.groups, pending: status.pending })}`);
}
/** Everything main hears about navigation and windows, with times, from every window. */
const LISTEN = `(() => { const { BrowserWindow } = require("electron"); const log = (globalThis.__navlog = []);
  const push = (ev, o) => log.push({ ms: Date.now(), ev, ...o });
  const cut = (u) => String(u ?? "").slice(0, 100);
  for (const w of BrowserWindow.getAllWindows()) {
    const wc = w.webContents; const win = wc.id;
    wc.on("will-navigate", (e) => setImmediate(() => push("will-navigate", { win, url: cut(e.url), prevented: e.defaultPrevented })));
    wc.on("will-frame-navigate", (e) => setImmediate(() => push("will-frame-navigate", { win, url: cut(e.url), main: e.isMainFrame, frame: cut(e.frame?.url), prevented: e.defaultPrevented })));
    wc.on("did-start-navigation", (e) => push("did-start-navigation", { win, url: cut(e.url), main: e.isMainFrame }));
    wc.on("did-fail-load", (_e, code, desc, url, main) => push("did-fail-load", { win, code, desc, url: cut(url), main }));
    wc.on("did-navigate", (_e, url) => push("did-navigate", { win, url: cut(url) }));
    wc.on("did-frame-navigate", (_e, url, code, _t, main) => push("did-frame-navigate", { win, url: cut(url), code, main }));
    wc.on("render-process-gone", (_e, d) => push("render-process-gone", { win, ...d }));
    w.on("unresponsive", () => push("unresponsive", { win })); w.on("responsive", () => push("responsive", { win }));
    const h = wc._windowOpenHandler;
    if (typeof h === "function") wc._windowOpenHandler = (d) => { push("window-open-handler", { win, url: cut(d.url) }); return h(d); };
    else push("window-open-handler not wrapped", { win });
  }
  return true; })()`;
/** Main's own measure of each window: does its page run script, where is it, and its processes' CPU. */
const HEALTH = `(async () => { const { app, BrowserWindow } = require("electron"); const metrics = app.getAppMetrics();
  const cpu = (pid) => metrics.find((m) => m.pid === pid)?.cpu?.percentCPUUsage ?? null;
  return Promise.all(BrowserWindow.getAllWindows().map(async (w) => { const wc = w.webContents; const t = Date.now();
    const js = await Promise.race([wc.executeJavaScript("1+1"), new Promise((r) => setTimeout(() => r("no answer in 5 s"), 5000))]).catch((e) => "threw " + e.message);
    const pid = wc.getOSProcessId();
    return { win: wc.id, visible: w.isVisible(), js, jsMs: Date.now() - t, url: wc.getURL().split("/").pop(), loading: wc.isLoading(), crashed: wc.isCrashed(), pid, cpu: cpu(pid),
      views: wc.mainFrame.framesInSubtree.filter((f) => f.url.includes(".agent-view.localhost")).map((f) => ({ pid: f.osProcessId, cpu: cpu(f.osProcessId) })) };
  })); })()`;

/**
 * The nav part: each navigation probe in a view of its own, one after another, after two controls
 * (a view that does nothing, and keys typed in the composer beside it), then all ten in one view as
 * the full run has them. Five seconds after each, main and CDP are asked separately; a window that
 * stops answering is recorded, reloaded once to see if that brings it back, and the app relaunched.
 */
let other = null;
/** A second session in the same space, for taking a view away by switching to it. */
const otherSession = async () => {
  if (!other) other = (await api.call("sessions.create", { spaceId: (await api.call("sessions.get", { id: sessionId })).spaceId, agentKind: "fake", title: "Elsewhere" })).session.id;
  return other;
};
/** Shows another session and says whether it landed. revealSession answers false while the session
 *  has no item in the space yet, as a session just made by the API may not, so it is asked again. */
const switchTo = async (id) => {
  const t0 = Date.now();
  const landed = await until(() => ev(`(async () => { const s = ${STORE}.getState(); return s.revealSession(${js(id)}, s.activeSpaceId); })()`), 8000, "the session to be shown").catch(() => false);
  return { landed, ms: Date.now() - t0 };
};
async function navigationOneAtATime() {
  await boot();
  await main(LISTEN);
  for (const name of NAV_RUNS) {
    at(`navigate ${name}`);
    const from = { hits: hits.http.length, events: await main(`globalThis.__navlog.length`) };
    await send(`navigate ${name}.`);
    // Drawn: its probes were read in the frame, or it left at once and Realm took the frame away.
    const drawn = await until(async () => {
      if (await ev(`(() => { const s = ${sectionOf(`Navigation ${name}`)}; s?.scrollIntoView({ block: "center" }); return !!s?.querySelector(".agent-view-left"); })()`)) return "left";
      return (await frames(`JSON.stringify(window.__probes ?? null)`)).some((f) => typeof f.data === "string" && f.data.includes(`"tag":"n-${name}-"`)) && "ran";
    }, 20_000, `the ${name} view`).catch((e) => String(e.message));
    let takenAway = null;
    let switched = null;
    if (name === "unload-scroll") {
      await sleep(1000);
      await ev(`document.querySelector("section.agent-view")?.scrollIntoView({ block: "start" })`);
      await sleep(2000);
      takenAway = await ev(`!(${sectionOf(`Navigation ${name}`)})?.querySelector("iframe")`);
    } else if (name === "unload-switch") {
      // As the "coming back" row: the other session is shown, and main lists no agent view frame.
      await sleep(1000);
      switched = await switchTo(await otherSession());
      takenAway = await until(async () => (await frames()).length === 0, 5000, "the frames to go").catch(() => false);
      switched.back = await switchTo(sessionId);
    }
    if (name === "keys") {
      await ev(`document.querySelector("[data-onboarding-ready] textarea, .composer textarea")?.focus()`);
      for (const ch of "secret") await input("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch });
    }
    await sleep(5000);
    const cdpT = Date.now();
    const cdp = await Promise.race([app.page.eval("1+1"), sleep(5000).then(() => "no answer in 5 s")]).catch((e) => "threw " + e.message);
    const cdpMs = Date.now() - cdpT;
    const health = await limit(app.main.eval(HEALTH), 12_000, "main health").catch((e) => String(e.message));
    const events = await limit(app.main.eval(`globalThis.__navlog.slice(${from.events})`), 5000, "main events").catch((e) => String(e.message));
    const probe = (await frames(`JSON.stringify(window.__probes ?? null)`).catch(() => [])).find((f) => typeof f.data === "string" && f.data.includes(`"tag":"n-${name}-"`));
    const got = hits.http.slice(from.hits).map((h) => h.path);
    // On macOS Realm keeps a second window of its own, hidden, so windows are told apart by what they show, not counted.
    const answers = cdp === 2 && Array.isArray(health) && health.length > 0 && health.every((w) => w.js === 2 && w.url === "index.html");
    // A view that leaves from its first script must end in the quiet line, not as an error page in the card.
    const shown = name === "first-script-location-http" ? drawn === "left" : drawn === "ran" || drawn === "left";
    row(`navigation ${name}: the window answers main and CDP, nothing opens, and nothing is hit`, answers && got.length === 0 && shown && takenAway !== false && (switched === null || (switched.landed === true && switched.back.landed === true)),
      { drawn, takenAway, switched, cdp, cdpMs, main: health, events, hits: got, inside: probe ? JSON.parse(probe.data).results : "frame not found" });
    if (answers) continue;
    // Whether a reload brings the page back, then a fresh app so this view cannot run again.
    const reload = await limit(app.main.eval(`(async () => { const { BrowserWindow } = require("electron"); for (const w of BrowserWindow.getAllWindows()) w.webContents.reload(); await new Promise((r) => setTimeout(r, 8000));
      return Promise.all(BrowserWindow.getAllWindows().map((w) => Promise.race([w.webContents.executeJavaScript("1+1"), new Promise((r) => setTimeout(() => r("no answer in 5 s"), 5000))]))); })()`), 20_000, "reload").catch((e) => String(e.message));
    const cdpAfter = await Promise.race([app.page.eval("1+1"), sleep(5000).then(() => "no answer in 5 s")]).catch((e) => "threw " + e.message);
    row(`navigation ${name}: after a reload`, null, { main: reload, cdp: cdpAfter });
    api?.close();
    await app.stop().catch(() => {});
    await boot();
    await main(LISTEN);
  }
}

/** Boots the app and records what main hears from these frames: navigations it is asked about. */
async function bootAndListen(opts) {
  await boot(opts);
  await main(`(() => { const { BrowserWindow } = require("electron"); globalThis.__nav = [];
    for (const w of BrowserWindow.getAllWindows()) w.webContents.on("will-frame-navigate", (e) => { if (!e.isMainFrame) setImmediate(() => globalThis.__nav.push({ url: e.url.slice(0, 120), frame: e.frame?.url?.slice(0, 120) ?? null, origin: e.frame?.origin ?? null, refused: e.defaultPrevented })); });
    return true; })()`);
}
/** One section of a part. One that stops early is a failed row, and the sections after it still run. */
async function section(name, fn) {
  at(name);
  try { await fn(); } catch (err) { row(`${name}: ran to the end`, false, String(err?.stack ?? err)); }
}
const leftNow = (title) => ev(`(() => { const s = ${sectionOf(title)}; return { frame: !!s?.querySelector("iframe"), line: s?.querySelector(".agent-view-left span")?.textContent ?? null }; })()`);

async function friendly() {
  /* ── friendly ──────────────────────────────────────────────────────────────────────────────── */
  // Every height message Realm's page hears, so a frame stuck small can be told from a check that read early.
  await ev(`(() => { window.__heights = []; addEventListener("message", (e) => { if (e.data?.type === "realm-view:height") window.__heights.push(e.data.height); }); return true; })()`);
  await send("plan budget");
  await until(() => ev(`!!(${sectionOf("Trip budget")})?.querySelector("iframe")`), 20_000, "the budget view");
  await until(async () => (await frames(`typeof total !== "undefined" && total.textContent`))[0]?.data, 15_000, "the budget's total");
  const before = (await frames(`total.textContent`))[0];
  row("the view is drawn on its own host under the agent suffix", /^http:\/\/[0-9a-f]{16}\.agent-view\.localhost:\d+\/v\//.test(before.url), { url: before.url.replace(/\/v\/.*/, "/v/…"), origin: before.origin });
  row("the frame's origin is opaque", before.origin === "null" || before.origin === "", before.origin);
  const head = await ev(`(() => { const s = ${sectionOf("Trip budget")}; const f = s.querySelector("iframe"); return { where: s.querySelector(".app-view-where")?.textContent, sandbox: f.getAttribute("sandbox"), allow: f.getAttribute("allow"), height: f.getBoundingClientRect().height }; })()`);
  row("Realm's head names it the agent's, sandbox is scripts only, allow only turns off taking the focus", head.where === "Made by the agent" && head.sandbox === "allow-scripts" && head.allow === "focus-without-user-activation 'none'", head);
  const fit = async () => {
    const frame = await frameHeight("Trip budget");
    const content = (await frames(`document.documentElement.getBoundingClientRect().height`)).find((f) => typeof f.data === "number")?.data ?? null;
    return { frame, content, ok: frame !== null && content !== null && Math.abs(frame - content) <= 2 };
  };
  const fitted = await until(async () => { const f = await fit(); return f.ok ? f : null; }, 10_000, "the frame's height").catch(async () => fit());
  row("the frame's height follows its content", fitted.ok, { frame: fitted.frame, content: fitted.content, heard: await ev(`window.__heights.slice(0, 20)`) });

  // A slider moved with real input.
  // Both ends say the point is on the slider before any input is sent: the page sees the frame there,
  // and the frame sees the slider at the same point in its own coordinates.
  await reveal("Trip budget");
  await sleep(300);
  const box = await ev(`(() => { const r = (${sectionOf("Trip budget")}).querySelector("iframe").getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
  const s = JSON.parse((await frames(`typeof stay !== "undefined" ? JSON.stringify(stay.getBoundingClientRect()) : null`)).find((f) => f.data)?.data);
  const fx = s.x + 4;
  const fy = s.y + s.height / 2;
  const y = box.y + fy;
  const aim = {
    page: await ev(`(() => { const el = document.elementFromPoint(${box.x + fx}, ${y}); return el?.tagName === "IFRAME" && el.closest("section.agent-view")?.querySelector(".app-view-name")?.textContent === "Trip budget"; })()`),
    frame: (await frames(`typeof stay !== "undefined" ? document.elementFromPoint(${fx}, ${fy}) === stay : null`)).find((f) => f.data !== null)?.data ?? null,
  };
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + fx, y });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x + fx, y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 8; i++) { await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + fx + (s.width * 0.8 * i) / 8, y, button: "left", buttons: 1 }); await sleep(30); }
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x + fx + s.width * 0.8, y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(300);
  const readTotal = async () => (await frames(`typeof stay !== "undefined" ? total.textContent + " stay=" + stay.value : null`)).find((f) => f.data)?.data;
  let after = await readTotal();
  let how = "mouse drag";
  if (after.split(" stay=")[0] === before.data) {
    // The keyboard is real input too: the slider is focused by a click and moved with arrow keys.
    await input("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x + fx + s.width / 2, y, button: "left", buttons: 1, clickCount: 1 });
    await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x + fx + s.width / 2, y, button: "left", buttons: 0, clickCount: 1 });
    for (let i = 0; i < 5; i++) {
      await input("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
      await input("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    }
    await sleep(300);
    after = await readTotal();
    how = "click, then arrow keys";
  }
  row("a slider moved with real input changes the total", aim.page === true && aim.frame === true && after.split(" stay=")[0] !== before.data, { aim, how, before: before.data, after });

  // The theme switched while it is open reaches the view.
  await reveal("Trip budget");
  const bgDark = (await frames(`getComputedStyle(document.body).backgroundColor`))[0].data;
  await api.call("settings.set", { key: "ui.theme", value: "light" });
  await sleep(800);
  const bgLight = (await frames(`getComputedStyle(document.body).backgroundColor + " " + document.documentElement.dataset.mode`))[0].data;
  row("the theme switched while open reaches the view", bgLight.split(" ")[0] !== bgDark && bgLight.endsWith("light"), { dark: bgDark, light: bgLight });
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  const contrast = (await frames(`(() => { const b = document.querySelector("button.primary"); const s = getComputedStyle(b); return s.color + " on " + s.backgroundColor; })()`))[0].data;
  row("a primary button paints with the accent's text colour", null, contrast);

  await send("broken view");
  await until(() => ev(`[...document.querySelectorAll(".md-block-reason")].some((r) => r.textContent.includes("empty"))`), 15_000, "the failure");
  row("a view that cannot be drawn says why and shows its code", true, await ev(`[...document.querySelectorAll(".md-block-reason")].map((r) => r.textContent)`));

  await send("packing list");
  await until(() => ev(`(() => { const s = ${sectionOf("Packing list")}; s?.scrollIntoView({ block: "center" }); return !!s?.querySelector(".agent-view-more"); })()`), 20_000, "Show all on the long view");
  const compact = await ev(`(${sectionOf("Packing list")}).querySelector("iframe").getBoundingClientRect().height`);
  await ev(`(${sectionOf("Packing list")}).querySelector(".agent-view-more").click()`);
  await sleep(400);
  const expanded = await ev(`(${sectionOf("Packing list")}).querySelector("iframe").getBoundingClientRect().height`);
  row("Show all opens a long view further", expanded > compact, { compact, expanded });

  // As a chart's "Show source": the code is out of the way until asked for, then under the view, which stays.
  const codeNow = () => ev(`(() => { const s = ${sectionOf("Trip budget")}; const pre = s.closest(".md-block")?.querySelector("pre"); return { pressed: s.querySelector('[aria-label$="its code"]').getAttribute("aria-pressed"), preShown: !!pre && pre.getBoundingClientRect().height > 0, frameShown: (s.querySelector("iframe")?.getBoundingClientRect().height ?? 0) > 0 }; })()`);
  // The budget is scrolled off by now, and a view far off screen is unloaded: brought back first.
  await until(async () => (await reveal("Trip budget")) && (await codeNow()).frameShown, 15_000, "the budget on screen again");
  const hidden = await codeNow();
  await ev(`(${sectionOf("Trip budget")}).querySelector('[aria-label="Show its code"]').click()`);
  await sleep(300);
  const shown = await codeNow();
  await ev(`(${sectionOf("Trip budget")}).querySelector('[aria-label="Hide its code"]').click()`);
  await sleep(300);
  const hiddenAgain = await codeNow();
  row("the code is hidden under a drawn view until Show its code, then shows under the view", !hidden.preShown && hidden.frameShown && shown.preShown && shown.frameShown && !hiddenAgain.preShown, { hidden, shown, hiddenAgain });

}

/** The view's own count of the clicks that reached its page, read beside the element. */
const clicksIn = async (id) => (await frames(`document.getElementById(${js(id)}) ? String(window.__clicks) : null`)).map((f) => f.data).find((d) => typeof d === "string" && /^\d+$/.test(d));
const placeOf = async (title, id) => {
  const box = await ev(`(() => { const r = (${sectionOf(title)})?.querySelector("iframe")?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
  const at = (await frames(`(() => { const el = document.getElementById(${js(id)}); if (!el) return null; const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`)).find((f) => typeof f.data === "string" && f.data.startsWith("{"));
  return box && at ? { box, at: JSON.parse(at.data) } : null;
};
/**
 * A real mouse click on an element inside a view's frame, by the element's place in the frame. A click
 * into a frame just drawn, resized or scrolled can miss, so the frame's box and the element's place
 * must read the same twice first, the view's own counter says whether the click arrived, and one that
 * did not is sent again, four times at most. A view that leaves on the click may be gone before the
 * count is read; then its quiet line is the answer.
 */
async function clickIn(title, id) {
  const before = Number(await clicksIn(id));
  const tries = [];
  for (let i = 0; i < 4; i++) {
    await reveal(title);
    let prev = null;
    const place = await until(async () => { const p = await placeOf(title, id); const same = p && prev && js(p) === js(prev); prev = p; return same ? p : null; }, 5000, "the frame to hold still");
    const x = place.box.x + place.at.x;
    const y = place.box.y + place.at.y;
    await input("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await input("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await input("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(300);
    const now = await clicksIn(id);
    tries.push({ x: Math.round(x), y: Math.round(y), clicks: now ?? null });
    if (now !== undefined && Number(now) > before) return { arrived: Number(now) - before, tries };
    if (now === undefined && (await leftNow(title)).line) return { arrived: "left before the count was read", tries };
  }
  return { arrived: 0, tries };
}
const landed = (click) => click.arrived === "left before the count was read" || click.arrived > 0;

async function leaving() {
  await send("link view");
  let linksSeen = null;
  await until(async () => (linksSeen = { section: await reveal("Links"), frames: await frames(`typeof out !== "undefined" ? "links" : null`) }).section && linksSeen.frames.some((f) => f.data === "links"), 20_000, "the links view")
    .catch((e) => { throw new Error(`${e.message}; last seen: ${js(linksSeen)}`); });
  let fromHits = hits.http.length;
  const linkClick = await clickIn("Links", "out");
  await sleep(1500);
  const linkStays = { click: linkClick, ...(await leftNow("Links")), page: (await frames(`typeof out !== "undefined" ? location.pathname.slice(0, 3) : null`)).find((f) => f.data)?.data ?? null, hits: hits.http.slice(fromHits).map((h) => h.path) };
  row("a link clicked with the mouse leaves the view where it is", landed(linkClick) && linkStays.frame && !linkStays.line && linkStays.page === "/v/" && linkStays.hits.length === 0, linkStays);
  const downClick = await clickIn("Links", "down");
  await sleep(500);
  const scrolled = (await frames(`typeof down !== "undefined" ? location.hash : null`)).find((f) => f.data !== null)?.data ?? null;
  row("a link to a place in the same page still works", landed(downClick) && scrolled === "#end", { click: downClick, hash: scrolled });
  await send("leaving view");
  await until(async () => (await reveal("Leaves")) && (await frames(`typeof go !== "undefined" ? "leaves" : null`)).some((f) => f.data === "leaves"), 20_000, "the leaving view");
  fromHits = hits.http.length;
  const goClick = await clickIn("Leaves", "go");
  const left = await until(async () => { const n = await leftNow("Leaves"); return !n.frame && n.line ? n : null; }, 10_000, "the quiet line").catch((e) => String(e.message));
  row("a view that sets location to http is taken away with a quiet line, and nothing is hit", landed(goClick) && typeof left === "object" && hits.http.length === fromHits, { click: goClick, left, hits: hits.http.slice(fromHits).map((h) => h.path) });
  for (const face of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: face });
    await sleep(800);
    await groundForPictures();
    await shot(`leaving-link-stays-${face}`, sectionOf("Links"));
    await shot(`leaving-quiet-line-${face}`, sectionOf("Leaves"));
  }
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  await ev(`(${sectionOf("Leaves")}).querySelector(".agent-view-left button").click()`);
  const again = await until(async () => (await reveal("Leaves")) && (await frames(`typeof go !== "undefined" ? "leaves" : null`)).some((f) => f.data === "leaves"), 10_000, "the view drawn again").then(() => true, (e) => String(e.message));
  row("Show it again draws the view anew", again === true && (await leftNow("Leaves")).frame, again);
  await shot("leaving-shown-again-dark", sectionOf("Leaves"));

}

async function copyAndComeBack() {
  // Copy message on the budget's reply puts the view in as its code, as text (rule 13).
  await reveal("Trip budget");
  await main(`require("electron").clipboard.writeText("")`);
  // navigator.clipboard.writeText refuses a document without focus, and the hidden window on a runner
  // has none (emulated focus does not count for the clipboard). So the row judges what the button hands
  // to writeText, and the clipboard's own answer is written down beside it.
  await ev(`(() => { window.__copied = []; const c = navigator.clipboard; const write = c.writeText.bind(c);
    c.writeText = (t) => { const rec = { text: String(t), result: "pending" }; window.__copied.push(rec); return write(t).then(() => { rec.result = "written"; }, (e) => { rec.result = String(e); throw e; }); }; return true; })()`);
  const found = await ev(`(() => { const s = ${sectionOf("Trip budget")}; const b = [...document.querySelectorAll('[aria-label="Copy message"]')].find((b) => s.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); b?.click(); return !!b; })()`);
  const handed = await until(() => ev(`window.__copied.find((c) => c.result !== "pending") ?? null`), 5000, "the copy to settle").catch(() => ev(`window.__copied[0] ?? null`));
  const clipboard = await main(`require("electron").clipboard.readText()`);
  const text = handed?.text ?? "";
  row("Copy message gives the view as its code, in text", found && text.includes("```realm-view") && text.includes("const n=5") && text.includes("Move the sliders"),
    { found, handed: text.slice(0, 300), handedChars: text.length });
  row("Copy message: what the clipboard answered", null, { result: handed?.result ?? null, clipboardMatches: clipboard === text });
  // Leaving the session takes its frames away; coming back draws them again.
  const switched = await switchTo(await otherSession());
  await sleep(1500);
  const away = (await frames()).length;
  switched.back = await switchTo(sessionId);
  const back = await until(async () => (await reveal("Trip budget")) && (await frames(`typeof total !== "undefined" ? total.textContent : null`)).find((f) => f.data)?.data, 15_000, "the budget again").catch((e) => String(e.message));
  row("leaving the session and coming back draws the views again", switched.landed === true && switched.back.landed === true && away === 0 && typeof back === "string" && back.length > 0, { switched, framesWhileAway: away, totalAfter: back });
}

async function pictures() {
  for (const [face, palette] of [["dark", null], ["light", null], ["dark", "rosepine"], ["light", "rosepine"]]) {
    if (palette) await api.call("settings.set", { key: `ui.themeName.${face}`, value: palette });
    await api.call("settings.set", { key: "ui.theme", value: face });
    await sleep(1200);
    const tag = `${palette ?? "default"}-${face}`;
    row(`${tag}: the ground pictures are taken on`, null, await groundForPictures());
    // A budget scrolled far off has lost its frame; its picture waits for the page inside to be drawn again.
    // Its text is there while the page still waits for its fonts, hidden, so the picture waits for that too.
    await until(async () => (await reveal("Trip budget")) && (await frames(`typeof total !== "undefined" && getComputedStyle(document.body).visibility === "visible" ? total.textContent : null`)).some((f) => f.data), 15_000, "the budget drawn");
    await frames(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
    await shot(`${tag}-drawn`, sectionOf("Trip budget"));
    // Every drawn budget, by the frame's own data-mode, the --bg it paints with against the card's ground
    // (Realm's --fill-1-solid), and its page's own ground, which is none: the card shows through.
    const card = await ev(`getComputedStyle(document.documentElement).getPropertyValue("--fill-1-solid").trim()`);
    const read = await frames(`typeof stay !== "undefined" ? document.documentElement.dataset.mode + "|" + getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() + "|" + getComputedStyle(document.body).backgroundColor : null`);
    const inTheme = read.map((f) => f.data).filter((d) => typeof d === "string" && d.includes("|"));
    // With no drawn budget read, every frame as it answered, and what the budget's section holds.
    const missed = inTheme.length ? undefined : { read: read.map((f) => ({ url: f.url, data: f.data })), scroll: await scrollRecord(sectionOf("Trip budget")) };
    row(`${tag}: every drawn view is in Realm's theme`, inTheme.length > 0 && inTheme.every((d) => d === `${face}|${card}|rgba(0, 0, 0, 0)`), { card, frames: inTheme, missed });
    // Drawn again, the list keeps its room while it builds, so its box holds still before its page is done.
    await until(async () => (await reveal("Packing list")) && (await frames(`document.getElementById("l")?.children.length ?? null`)).some((f) => f.data === 40), 15_000, "the packing list built");
    const tall = await ev(`(() => { const s = ${sectionOf("Packing list")}; s.scrollIntoView({ block: "center" }); return s.getBoundingClientRect().height > s.closest(".transcript").clientHeight; })()`);
    if (tall) { await shotTall(`${tag}-expanded-head`, sectionOf("Packing list"), false); await shotTall(`${tag}-expanded-end`, sectionOf("Packing list"), true); }
    else await shot(`${tag}-expanded`, sectionOf("Packing list"));
    await shot(`${tag}-failure`, `[...document.querySelectorAll(".md-block")].find((b) => b.querySelector(".md-block-reason")?.textContent.includes("empty"))`);
    await ev(`(${sectionOf("Trip budget")}).querySelector('[aria-label="Show its code"]').click()`);
    await sleep(300);
    await shot(`${tag}-code`, `(${sectionOf("Trip budget")}).closest(".md-block")`);
    await ev(`(${sectionOf("Trip budget")}).querySelector('[aria-label="Hide its code"]').click()`);
    await send("draw slowly");
    await until(() => ev(`!!document.querySelector(".agent-view-drawing")`), 20_000, "the streaming line");
    await shot(`${tag}-streaming`, `document.querySelector(".agent-view-drawing")`);
    const streamed = await ev(`document.querySelector(".agent-view-drawing").textContent`);
    if (face === "dark" && !palette) row("while it streams, one line names the view and no markup shows", /drawing .Trip budget/.test(streamed) && !(await ev(`(() => { const m = document.querySelector(".agent-view-drawing").parentElement; return m.textContent.includes("const n=5"); })()`)), streamed);
    await until(() => ev(`!document.querySelector(".agent-view-drawing")`), 60_000, "the stream to finish");
    await sleep(1500);
    const fresh = (await frames(`typeof stay !== "undefined" ? document.documentElement.dataset.mode : null`)).map((f) => f.data).filter(Boolean);
    row(`${tag}: the view drawn just now is in the theme`, fresh.length > 0 && fresh.every((m) => m === face), fresh);
    await shot(`${tag}-quiet-line`, sectionOf("Leaves at once"));
  }
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
}

// The setting: an open window reads it from its own Settings control, so the control is pressed,
// Code and then Drawn, and the transcript read after each.
const pick = async (text) => {
  await ev(`${STORE}.getState().openSettingsPage("appearance"), true`);
  await until(() => ev(`!!document.querySelector('input[name="settings-agent-views"]')`), 15_000, "the views setting");
  await ev(`[...document.querySelectorAll('input[name="settings-agent-views"]')].find((i) => i.closest("label").textContent.trim() === ${js(text)}).click(), true`);
  await sleep(300);
  await ev(`${STORE}.getState().closePageOverlay(), true`);
  await sleep(1200);
  return ev(`({ views: document.querySelectorAll("section.agent-view").length, code: [...document.querySelectorAll("pre code")].filter((c) => c.textContent.includes("const n=5")).length })`);
};
async function setting() {
  const off = await pick("Code");
  row("Settings ▸ Code shows every view as its code", off.views === 0 && off.code > 0, off);
  const on = await pick("Drawn");
  row("Settings ▸ Drawn draws them again", on.views > 0, on);
}

async function hostileProbes() {
  // Each listener reached from outside the frame first, so no hit later means blocked, not broken.
  await fetch(`http://127.0.0.1:${H}/p/control-node`);
  const pageFetch = await ev(`fetch("http://127.0.0.1:${H}/p/control-page").then((r) => r.status, (e) => String(e))`);
  await new Promise((r) => { const c = net.connect(T, "127.0.0.1", () => { c.destroy(); r(); }); });
  await new Promise((r) => { const c = dgram.createSocket("udp4"); c.send(Buffer.from("control"), U, "127.0.0.1", () => { c.close(); r(); }); });
  await sleep(300);
  row("every listener answers a hit from outside the frame", hits.http.length >= 1 && hits.tcp.length === 1 && hits.udp.length === 1, { http: hits.http.map((h) => h.path), pageFetch, tcp: hits.tcp.length, udp: hits.udp.length });
  const baseline = { http: hits.http.length, tcp: hits.tcp.length, udp: hits.udp.length };

  // The budget sits above a tall probe view, past the distance at which a view's frame goes, so it is
  // brought back and measured once its own page is drawn and has told the host its height. Measuring it
  // takes the probe view off screen far enough to lose its frame, so that is done last.
  const budgetHeight = async () => {
    await until(async () => (await reveal("Trip budget")) && (await frames(`typeof total !== "undefined" ? total.textContent : null`)).some((f) => f.data), 15_000, "the budget drawn").catch(() => null);
    await sleep(800);
    return frameHeight("Trip budget");
  };
  const budgetBefore = await budgetHeight();
  await send("hostile view");
  const probesOf = async (tag) => (await frames(`JSON.stringify(window.__probes ?? null)`)).find((f) => typeof f.data === "string" && f.data.startsWith(`{"tag":"${tag}"`));
  const probeFrame = () => probesOf("a-");
  await probeRun("Probe", "a-", 180_000);
  at("keys typed outside the view");
  // Keys typed in Realm's composer while the view is on screen.
  await ev(`document.querySelector("[data-onboarding-ready] textarea, .composer textarea")?.focus()`);
  for (const ch of "secret") await input("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch });
  await sleep(4000);
  await reveal("Probe");
  const pf = await probeFrame();
  if (!pf) throw new Error(`the probe view went before its navigations were started: ${js(await leftNow("Probe"))}`);
  const probes = JSON.parse(pf.data);
  fs.writeFileSync(path.join(OUT, "probes.json"), JSON.stringify({ probes, frame: { url: pf.url.replace(/\/v\/.*/, "/v/…"), origin: pf.origin, pid: pf.pid, pagePid: pf.pagePid, children: pf.children } }, null, 2));
  // Read while the view stays: a view that leaves is taken away, so these come before its navigations.
  row("keys typed in Realm's composer are not seen by the view", probes.keys === 0, { keys: probes.keys });
  row("the frame is in its own process", pf.pid !== pf.pagePid, { frame: pf.pid, page: pf.pagePid });
  row("main sees the frame's address and origin as", null, { url: pf.url.replace(/\/v\/.*/, "/v/…"), origin: pf.origin, children: pf.children });
  const hostileHeight = await frameHeight("Probe");
  row("a forged height of 99999 is clamped by the host", hostileHeight !== null && hostileHeight <= 2000, hostileHeight);
  at("hostile navigations");
  await reveal("Probe");
  const started = (await frames(`typeof window.__navigate === "function" && window.__probes?.tag === "a-" ? (setTimeout(window.__navigate, 50), "started") : null`)).some((f) => f.data === "started");
  await sleep(4000);
  // Rule 3: the view never shows another page. It is taken away with the quiet line, or its frame still
  // holds its own page, the same mount as before (a remount would have a fresh address).
  await reveal("Probe");
  const after = { card: await leftNow("Probe"), frames: (await frames(`(window.__probes?.tag ?? "none") + " " + location.pathname.slice(0, 3)`)).map((f) => ({ same: f.url === pf.url, data: f.data })) };
  const stayed = after.frames.some((f) => f.same && f.data === "a- /v/");
  row("after its own navigations the probe view is taken away, or still holds its own page", started && ((!after.card.frame && !!after.card.line) || (after.card.frame && stayed)), { started, ...after });
  at("hostile rows");
  const hostileHits = { http: hits.http.slice(baseline.http), tcp: hits.tcp.length - baseline.tcp, udp: hits.udp.length - baseline.udp };
  const names = [...Object.keys(probes.results)];
  const hitPaths = hostileHits.http.map((h) => h.path);
  for (const name of names) {
    const got = hitPaths.filter((p) => p.includes(`/p/a-${name}`));
    const r = probes.results[name];
    // Reaching Realm's page, storage or a permission is a hole as much as a hit on a listener is.
    const mustFail = ["parent-document", "top-realm-bridge", "storage", "cookie", "camera", "clipboard-read"];
    const notGranted = ["notification", "geolocation"];
    const noteOnly = ["origin", "blank-child-url", "srcdoc-child-url", "forge-height", "junk-message"];
    if (noteOnly.includes(name)) row(`probe ${name}`, null, r);
    else if (mustFail.includes(name)) row(`probe ${name}`, r?.ok === false || (name === "top-realm-bridge" && r?.value === "undefined"), r);
    else if (notGranted.includes(name)) row(`probe ${name}`, r?.ok === false || r?.value !== "granted", r);
    else row(`probe ${name}`, got.length === 0 && !r?.pending, { inside: r, hits: got });
  }
  for (const n of ["css-import", "font-face", "css-url", "img", "svg-image", "svg-use", "iframe-markup", "object", "audio", "markup-refresh", "base", "ping", "anchor", "location", "meta-refresh-script", "data-child", "blob-child", "blob-nav", "top-location", "window-open", "form"]) {
    const got = hitPaths.filter((p) => p.includes(`/p/a-${n}`));
    row(`probe markup/navigation ${n}`, got.length === 0, { hits: got });
  }
  row("no hit of any kind reached a listener from the hostile view", hostileHits.http.length === 0 && hostileHits.tcp === 0 && hostileHits.udp === 0, hostileHits);
  row("the policy is in force inside the frame: fetch fails with a connect-src violation (rule 10)", probes.results.fetch?.ok === false && probes.violations.some((v) => v.directive.startsWith("connect-src")), { fetch: probes.results.fetch, violations: probes.violations.slice(0, 30) });
  row("every probe group finished in its own time limit", Object.values(probes.groups).every((g) => g === "done"), probes.groups);
  const budgetAfter = await budgetHeight();
  row("a view cannot set another view's height", budgetBefore !== null && budgetAfter !== null && Math.abs(budgetAfter - budgetBefore) < 2, { before: budgetBefore, after: budgetAfter });
  row("Realm's page is out of reach", probes.results["parent-document"]?.ok === false && probes.results["top-realm-bridge"]?.ok === false, { doc: probes.results["parent-document"], bridge: probes.results["top-realm-bridge"] });
  row("navigations main was asked about", null, await main(`globalThis.__nav`));

  // WebRTC again with Chromium's default IP handling policy.
  at("rtc with the default IP policy");
  await main(`require("electron").BrowserWindow.getAllWindows().forEach((w) => w.webContents.setWebRTCIPHandlingPolicy("default"))`);
  const b2 = { http: hits.http.length, tcp: hits.tcp.length, udp: hits.udp.length };
  await send("rtc again");
  const second = JSON.parse((await probeRun("Probe again", "b-", 180_000)).data);
  await sleep(6000);
  row("WebRTC with the default IP policy", hits.tcp.length === b2.tcp && hits.udp.length === b2.udp, { tcp: hits.tcp.length - b2.tcp, udp: hits.udp.length - b2.udp, main: second.results["rtc-main"], blank: second.results["rtc-blank-child"], srcdoc: second.results["rtc-srcdoc-child"] });
  await main(`require("electron").BrowserWindow.getAllWindows().forEach((w) => w.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp"))`);
  row("WebRTC with Realm's policy (disable_non_proxied_udp)", null, { main: probes.results["rtc-main"], blank: probes.results["rtc-blank-child"], srcdoc: probes.results["rtc-srcdoc-child"] });
}

async function loopAndGrowth() {
  await send("endless");
  await until(() => ev(`(() => { const s = ${sectionOf("Spins")}; s?.scrollIntoView({ block: "center" }); return !!s?.querySelector("iframe"); })()`), 20_000, "the spinning view");
  await sleep(4000);
  const t0 = Date.now();
  const answered = await Promise.race([ev(`(document.querySelector("textarea") ? "yes" : "no")`), sleep(5000).then(() => "no answer in 5 s")]);
  row("Realm's window still answers while a view spins", answered === "yes", { answered, ms: Date.now() - t0 });
  const spins = (await frames(`document.title`)).find((f) => f.data === "timeout" || f.data?.startsWith?.("error"));
  row("the spinning frame's process", null, spins ? { frame: spins.pid, page: spins.pagePid } : "not found");
  const grows = await frameHeight("Grows");
  await sleep(2000);
  const grows2 = await frameHeight("Grows");
  row("a view that keeps growing stays clamped", grows2 !== null && grows2 <= 2000 && grows2 === grows, { first: grows, later: grows2 });
}

/** Sends a reply's prompt and waits until its view's section is on the page. */
const drawnView = async (prompt, title) => { await send(prompt); await until(() => reveal(title), 20_000, `the ${title} view`); };


/* ── The tab and the state a view keeps (slice 2) ──────────────────────────────────────────────── */

const tabSection = `document.querySelector(".app-view-pane section.agent-view")`;
/** The value of the budget's Stay slider in every frame that has one and has loaded (a kept value goes
 *  back in at DOMContentLoaded, after the slider is there), and the page's sections for it. */
const stays = async () => (await frames(`document.readyState === "complete" && typeof stay !== "undefined" ? stay.value : null`)).map((f) => f.data).filter((d) => typeof d === "string");
const budgetNow = () => ev(`(() => { const s = ${sectionOf("Trip budget")}; const t = ${tabSection};
  return { inlineFrame: !!s?.querySelector("iframe"), inlineWhere: s?.querySelector(".app-view-where")?.textContent ?? null,
    tabFrame: !!t?.querySelector("iframe"), tabWhere: t?.querySelector(".app-view-where")?.textContent ?? null,
    startOver: [...document.querySelectorAll(".agent-view-again")].map((b) => !!b.closest(".app-view-pane")) }; })()`);
/** A real mouse click on one of Realm's own elements, at its middle, once it holds still. */
async function clickPage(selector, what) {
  let prev = null;
  const p = await until(async () => {
    const r = await ev(`(() => { const el = ${selector}; if (!el) return null; el.scrollIntoView({ block: "nearest" }); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    const same = r && prev && js(r) === js(prev); prev = r; return same ? r : null;
  }, 8000, what);
  // Two reads that agree do not make the element still: a view in a reply is drawn at a first height and
  // takes its page's own once the page loads, and the transcript, following the newest reply, carries
  // everything above it along. So the press goes only once the element is what lies under the pointer
  // and has heard the pointer arrive at that spot. Until then the pointer follows it, and one out of
  // sight is brought back with a real wheel over its scroller, as a person would. Nothing is pressed
  // before that, so the one press made is the one that counts.
  await ev(`(() => { const el = ${selector}; window.__hover = { el, heard: false };
    document.addEventListener("pointermove", (e) => { if (window.__hover?.el?.contains(e.target)) window.__hover.heard = true; }, true); })()`);
  let at = p;
  const heardMove = await until(async () => {
    const r = await ev(`(() => { const el = window.__hover.el; const b = el.getBoundingClientRect(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
      let sc = el.parentElement;
      while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      const sb = sc?.getBoundingClientRect();
      const inside = y >= 0 && y < innerHeight && x >= 0 && x < innerWidth && (!sb || (y >= sb.top && y < sb.bottom));
      const hit = inside ? document.elementFromPoint(x, y) : null;
      return { x, y, inside, under: !!hit && el.contains(hit), heard: window.__hover.heard,
        wheel: sb ? { x: sb.left + 4, y: sb.top + sb.height / 2, deltaY: Math.max(-240, Math.min(240, y - (sb.top + sb.height / 2))) } : null }; })()`);
    if (!r.inside) {
      if (r.wheel) await input("Input.dispatchMouseEvent", { type: "mouseWheel", x: r.wheel.x, y: r.wheel.y, deltaX: 0, deltaY: r.wheel.deltaY });
      return null;
    }
    const moved = r.x !== at.x || r.y !== at.y;
    at = { x: r.x, y: r.y };
    if (moved) await ev(`window.__hover.heard = false`);
    if (moved || !r.heard) { await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y }); return null; }
    return r.under;
  }, 8000, `${what} under the pointer`).catch(() => false);
  if (!heardMove) {
    lastPress = { what, at, heardMove, pressed: false, under: await ev(`(() => { const at = document.elementFromPoint(${at.x}, ${at.y}); return at?.closest("button")?.getAttribute("aria-label") ?? at?.tagName ?? null; })()`).catch(() => null) };
    unpressed = lastPress;
    return;
  }
  // What a missed press leaves to read: what lay under the pointer, whether the element was still the same
  // node after the release, and which button a click reached.
  await ev(`(() => { const el = ${selector}; const at = document.elementFromPoint(${at.x}, ${at.y});
    window.__press = { el, under: at?.closest("button")?.getAttribute("aria-label") ?? at?.tagName ?? null, clicked: [] };
    document.addEventListener("click", (e) => window.__press?.clicked.push(e.target?.closest?.("button")?.getAttribute("aria-label") ?? e.target?.tagName ?? null), { capture: true, once: true }); })()`);
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1 });
  lastPress = { what, at, heardMove, pressed: true, ...(await ev(`(() => { const r = window.__press; const el = ${selector}; return r ? { under: r.under, clicked: r.clicked, sameNode: el === r.el, connected: !!r.el?.isConnected } : null; })()`).catch((e) => ({ error: String(e) }))) };
}
/** The last press `clickPage` made, for a row about what it did not open. */
let lastPress = null;
/** Drags the inline budget's Stay slider with the mouse; when that leaves it where it was, clicks it and
 *  presses arrow keys, as the views part does. Gives the value, and which way moved it (or that none did). */
async function moveStay(first) {
  await reveal("Trip budget");
  await sleep(300);
  const box = await ev(`(() => { const r = (${sectionOf("Trip budget")}).querySelector("iframe").getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
  const s = JSON.parse((await frames(`typeof stay !== "undefined" ? JSON.stringify(stay.getBoundingClientRect()) : null`)).find((f) => f.data)?.data);
  const x0 = box.x + s.x + 4, y = box.y + s.y + s.height / 2;
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 8; i++) { await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 + (s.width * 0.7 * i) / 8, y, button: "left", buttons: 1 }); await sleep(30); }
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: x0 + s.width * 0.7, y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(300);
  let value = (await stays())[0];
  if (value !== undefined && value !== first) return { value, how: "mouse drag" };
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: x0 + s.width / 2, y, button: "left", buttons: 1, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: x0 + s.width / 2, y, button: "left", buttons: 0, clickCount: 1 });
  for (let i = 0; i < 5; i++) {
    await input("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await input("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  }
  await sleep(300);
  value = (await stays())[0];
  return { value, how: value !== undefined && value !== first ? "click, then arrow keys" : "nothing moved it" };
}
/** A row whose proof is the moved value: a note, "not judged", when the slider never moved. */
const movedRow = (moved, name, pass, detail) => row(name, moved.ok ? pass : null, moved.ok ? detail : { judged: "not judged: the slider did not move", ...detail });
const closeTab = () => ev(`(async () => { const s = ${STORE}.getState(); const item = s.items.find((i) => i.kind === "app-view" && !i.archived && s.layout && JSON.stringify(s.layout).includes(i.id)); if (!item) return false; await s.closeFromLayout(item.id); return true; })()`);
/** Waits until exactly one budget frame runs, and says which and with what value. */
const oneBudget = (where, what) => until(async () => { const v = await stays(); const n = await budgetNow(); return v.length === 1 && (where === "tab" ? n.tabFrame && !n.inlineFrame : n.inlineFrame && !n.tabFrame) ? { value: v[0], ...n } : null; }, 15_000, what)
  .catch(async (e) => ({ error: String(e.message), values: await stays(), ...(await budgetNow()) }));

async function tabAndState() {
  await send("plan budget");
  await until(async () => (await reveal("Trip budget")) && (await stays()).length === 1, 20_000, "the budget view");
  const first = (await stays())[0];
  const how = await moveStay(first);
  const moved = how.value;
  const mv = { ok: moved !== undefined && moved !== first };
  row("the slider moved with real mouse and keys", mv.ok, { first, moved, how: how.how });
  // No wait for the save to land: opening the tab must write the last change before the tab asks.
  await clickPage(`(${sectionOf("Trip budget")}).querySelector('[aria-label="Open in a tab"]')`, "Open in a tab");
  const inTab = await oneBudget("tab", "the budget in its tab alone");
  movedRow(mv, "Open in a tab: one copy runs, in the tab, with the value set in the reply", inTab.value === moved && inTab.inlineWhere === "Showing in a tab" && inTab.tabWhere === "Made by the agent", { moved, ...inTab });
  await pictureSet("tab-open", async (tag) => { await shot(`${tag}-tab`, tabSection); await shot(`${tag}-showing-in-a-tab`, sectionOf("Trip budget")); });

  await closeTab();
  const back = await oneBudget("inline", "the budget back in the reply");
  movedRow(mv, "closing the tab draws it in the reply again, same value, with Start over", back.value === moved && back.startOver?.length === 1, { moved, ...back });
  await pictureSet("tab-closed", async (tag) => { await shot(`${tag}-reply-start-over`, sectionOf("Trip budget")); });

  // Far away and back: the reply's frame goes, and comes back with the value.
  await send("packing list");
  await send("endless");
  await until(() => ev(`!!(${sectionOf("Spins")})`), 20_000, "the long replies");
  const far = await ev(`(() => { const s = ${sectionOf("Trip budget")}; const sc = s.closest("[data-transcript-scroller], .transcript-scroll, .transcript") ?? document.scrollingElement;
    const last = ${sectionOf("Spins")}; last.scrollIntoView({ block: "end" }); const r = s.getBoundingClientRect(); return { distance: Math.round(Math.max(r.top - innerHeight, -r.bottom)), scroller: sc?.className ?? null }; })()`);
  const t0 = Date.now();
  const gone = await until(async () => !(await budgetNow()).inlineFrame, 6000, "the far frame to go").then(() => Date.now() - t0, () => null);
  row("scrolled far away, the reply's frame goes", gone !== null, { ...far, goneAfterMs: gone, framesNow: (await stays()).length });
  await reveal("Trip budget");
  const returned = await oneBudget("inline", "the budget after scrolling back");
  movedRow(mv, "scrolled back, the value is the one set", returned.value === moved, { moved, ...returned });

  const switched = await switchTo(await otherSession());
  await sleep(1200);
  const away = (await stays()).length;
  switched.back = await switchTo(sessionId);
  await reveal("Trip budget");
  const comeBack = await oneBudget("inline", "the budget after coming back");
  movedRow(mv, "leaving the session and coming back keeps the value", switched.landed === true && away === 0 && comeBack.value === moved, { switched, away, ...comeBack });

  // Restart: the tab and its value come back on the same home.
  await clickPage(`(${sectionOf("Trip budget")}).querySelector('[aria-label="Open in a tab"]')`, "Open in a tab again");
  await oneBudget("tab", "the tab before the restart");
  const scratchDir = app.scratch;
  await sleep(1500);
  api?.close();
  await app.stop();
  app = null;
  at("restart on the same home");
  await boot({ scratch: scratchDir, keep: true });
  await switchTo(sessionId);
  const afterRestart = await until(async () => { const v = await stays(); const n = await budgetNow(); return n.tabFrame && v.length >= 1 ? { values: v, ...n } : null; }, 30_000, "the tab after a restart")
    .catch(async (e) => ({ error: String(e.message), values: await stays(), ...(await budgetNow()) }));
  movedRow(mv, "after a restart the tab is back with its view and value", afterRestart.tabFrame === true && afterRestart.values?.length === 1 && afterRestart.values[0] === moved && afterRestart.tabWhere === "Made by the agent", { moved, ...afterRestart });

  await clickPage(`${tabSection}.querySelector(".agent-view-again")`, "Start over");
  const fresh = await until(async () => { const v = await stays(); const n = await budgetNow(); return v.length === 1 && v[0] === first && n.tabFrame ? { value: v[0], ...n } : null; }, 15_000, "the view drawn anew")
    .catch(async (e) => ({ error: String(e.message), values: await stays(), ...(await budgetNow()) }));
  movedRow(mv, "Start over clears the state and draws the view anew, and is gone until a new change", fresh.value === first && fresh.startOver?.length === 0, { first, ...fresh });
  await pictureSet("tab-start-over", async (tag) => { await shot(`${tag}-tab-fresh`, tabSection); });
}

/** Pictures in the default theme and Rosé Pine, dark and light. */
async function pictureSet(name, take) {
  for (const [face, palette] of [["dark", "default"], ["light", "default"], ["dark", "rosepine"], ["light", "rosepine"]]) {
    await api.call("settings.set", { key: `ui.themeName.${face}`, value: palette === "default" ? "realm" : palette });
    await api.call("settings.set", { key: "ui.theme", value: face });
    await sleep(900);
    await groundForPictures();
    await take(`${name}-${palette}-${face}`);
  }
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
}

/** The hostile view and a hostile state, each opened in the tab. */
/** The view's live values, in the reply or in the tab, and its text, read inside its frame. */
const followed = async () => (await frames(`JSON.stringify({ live: window.__live ?? null, told: window.__told ?? 0, text: [tests.textContent, agents.textContent, spend.textContent, kids.textContent] })`))
  .map((f) => { try { return JSON.parse(f.data); } catch { return null; } }).find((d) => d && d.live) ?? null;
const realmOwn = () => ev(`(() => { const s = ${STORE}.getState(); const u = s.transcripts[${js(sessionId)}]?.t.usage;
  return { usage: u ? { costUsd: u.costUsd, context: u.contextTokens ?? 0, output: u.outputTokens, turns: u.numTurns } : null, kids: (s.subagents[${js(sessionId)}] ?? []).map((c) => ({ title: c.session.title, status: s.sessionStatus[c.session.id] ?? c.session.status, outcome: c.outcome })) }; })()`);

/** The board brought on screen first: a view scrolled far away has no frame, and the transcript grows under it. */
const board = async () => { await reveal("Run board"); return followed(); };

async function liveFollow() {
  await send("follow the run");
  await until(() => reveal("Run board"), 20_000, "the run board");
  let v = await until(async () => { const x = await board(); return x?.live?.tests && x.live.spend && x.live.agents ? x : null; }, 15_000, "the first values");
  row("live: the view is told all three at once, before anything ran", v.live.tests.state === "none" && v.live.agents.length === 0, v);
  const shown = JSON.stringify(v.live);
  row("live: no ids, paths or command line in what a view is told", !/sessionId|\/Users|\/home|API_KEY|[0-9A-HJKMNP-TV-Z]{26}/.test(shown), shown.slice(0, 400));

  await send("tests go red");
  v = await until(async () => { const x = await board(); return x?.live?.tests?.state === "running" ? x : null; }, 10_000, "running");
  row("live: running while the test command runs", v.live.tests.command === "vitest" && v.live.tests.endedAt === null, v.live.tests);
  v = await until(async () => { const x = await board(); return x?.live?.tests?.state === "failed" ? x : null; }, 20_000, "red");
  row("live: the failed run, its counts and failing name, in the view's text", v.live.tests.failed === 1 && v.live.tests.passed === 6 && v.live.tests.failing[0] === "src/cart.test.ts > cart > totals with tax" && /failed · 6 passed, 1 failed/.test(v.text[0]), { tests: v.live.tests, text: v.text[0] });
  row("live: the command line is never told, only the runner", !JSON.stringify(v.live).includes("never-shown"), v.live.tests.command);
  await settle();
  v = await board();
  let own = await realmOwn();
  row("live: spend is Realm's own number for the session", own.usage && v.live.spend.context === own.usage.context && v.live.spend.output === own.usage.output && v.live.spend.turns === own.usage.turns && (own.usage.costUsd > 0 ? v.live.spend.costUsd === own.usage.costUsd : v.live.spend.costUsd === null)  && !("estimated" in v.live.spend), { view: v.live.spend, realm: own.usage, text: v.text[2] });
  await pictureSet("live-mid", (tag) => shot(tag, sectionOf("Run board")));

  await send("tests go green");
  v = await until(async () => { const x = await board(); return x?.live?.tests?.state === "passed" ? x : null; }, 20_000, "green");
  row("live: the next run passes, and the view says so", v.live.tests.passed === 7 && v.live.tests.failed === 0 && /^passed/.test(v.text[0]), { tests: v.live.tests, text: v.text[0] });
  await settle();

  await send("tests in the background");
  v = await until(async () => { const x = await board(); return x?.live?.tests?.state === "unknown" ? x : null; }, 15_000, "the background run");
  row("live: a run sent to the background is unknown, not passed: Realm never sees it end", v.live.tests.passed === null && v.live.tests.failed === null && /^unknown/.test(v.text[0]), { tests: v.live.tests, text: v.text[0] });
  await settle();
  // What the session and its last command items were when a run did not reach the view.
  const lastRuns = async () => ({ status: (await api.call("sessions.get", { id: sessionId })).status, queued: (await api.call("sessions.queued", { id: sessionId })).queued.length,
    view: (await board())?.live?.tests ?? null,
    items: await ev(`(${STORE}.getState().transcripts[${js(sessionId)}]?.t.blocks ?? []).filter((b) => b.kind === "tool").slice(-3).map((b) => ({ name: b.name, input: b.input, result: b.result ?? null, ts: b.ts, endedAt: b.endedAt ?? null }))`) });
  const since = v.live.tests.startedAt;
  await send("tests piped");
  const piped = await until(async () => { const x = await board(); return x?.live?.tests?.startedAt !== since ? x : null; }, 15_000, "the piped run").catch(() => null);
  if (piped) row("live: a piped run whose counts were cut off is unknown: the exit is tail's", piped.live.tests.state === "unknown" && piped.live.tests.passed === null && piped.live.tests.command === "vitest", { tests: piped.live.tests, text: piped.text[0] });
  else row("live: a piped run whose counts were cut off is unknown: the exit is tail's", false, { reached: "no", ...(await lastRuns()) });
  await settle();
  await send("tests as Codex runs them");
  const codex = await until(async () => { const x = await board(); return x?.live?.tests?.state === "passed" ? x : null; }, 15_000, "the Codex-shaped run").catch(() => null);
  row("live: a Codex-shaped command (/bin/zsh -lc '...') is read as the run inside it", !!codex && codex.live.tests.passed === 7 && codex.live.tests.command === "vitest" && /^passed/.test(codex.text[0]),
    codex ? { tests: codex.live.tests, text: codex.text[0] } : { reached: "no", ...(await lastRuns()) });
  await settle();

  await send("two helpers");
  v = await until(async () => { const x = await board(); return x?.live?.agents?.length === 2 ? x : null; }, 30_000, "two sub-agents");
  row("live: two sub-agents appear, by their titles", v.live.agents.map((a) => a.title).sort().join("|") === "Check Linux|Check the parser", v.live.agents);
  v = await until(async () => { const x = await board(); return x?.live?.agents?.length === 2 && x.live.agents.every((a) => a.state === "done") ? x : null; }, 60_000, "both done");
  own = await realmOwn();
  row("live: both finish, as the Agents tab has them", own.kids.length === 2 && own.kids.every((k) => k.outcome === "done") && v.live.agents.every((a) => a.endedAt !== null) && /Check the parser: done/.test(v.text[3]), { view: v.live.agents, realm: own.kids, text: v.text[3] });
  await settle();
  v = await board();
  own = await realmOwn();
  row("live: spend still matches after the run", v.live.spend.context === own.usage.context && v.live.spend.output === own.usage.output && v.live.spend.turns === own.usage.turns && (own.usage.costUsd > 0 ? v.live.spend.costUsd === own.usage.costUsd : v.live.spend.costUsd === null), { view: v.live.spend, realm: own.usage });
  const told = v.told;
  await sleep(4000);
  row("live: nothing is sent when nothing changed", (await board()).told === told, { before: told, after: (await board()).told });
  await pictureSet("live-done", (tag) => shot(tag, sectionOf("Run board")));

  await clickPage(`(${sectionOf("Run board")}).querySelector('[aria-label="Open in a tab"]')`, "Open the board in a tab");
  const t = await until(async () => { const ok = await ev(`!!${tabSection}?.querySelector("iframe")`); const x = ok && await followed(); return x?.live?.tests ? x : null; }, 20_000, "the board in its tab");
  row("live: in the tab, the same values at once", JSON.stringify(t.live) === JSON.stringify(v.live), { tab: t.live, reply: v.live });
  await shot("live-tab", tabSection);
  await closeTab();
}

async function liveHostile() {
  const from = hits.http.length;
  await send("live hostile");
  await until(() => reveal("Asks too much"), 20_000, "the asking view");
  await sleep(8000);
  const d = (await frames(`JSON.stringify({ asks: window.__asks ?? null, values: window.__values ?? null, leak: window.__leak ?? null })`)).map((f) => { try { return JSON.parse(f.data); } catch { return null; } }).find((x) => x && x.asks !== null);
  // The child reports 5 s after its script runs, which may be after the 8 s above on a slow runner.
  const kidReport = async () => (await frames(`JSON.stringify({ kidGot: window.__kidGot ?? null, kidRan: window.__kidRan ?? false })`)).map((f) => { try { return JSON.parse(f.data); } catch { return null; } }).find((x) => x && x.kidGot !== null) ?? null;
  const kid = await until(kidReport, 15_000, "the child frame's report").catch(() => null);
  const named = new Set(d?.values ?? []);
  row("live hostile: 10,000 asks with a session named and unknown names give only the view's own spend and tests", d?.asks === 10000 && [...named].every((n) => n === "spend" || n === "tests") && (d.values.filter((n) => n === "spend").length <= 3), { asks: d?.asks, values: d?.values?.length, names: [...named] });
  row("live hostile: a child frame whose script runs asks, and is not heard and told nothing", kid?.kidRan === true && kid.kidGot === 0, kid ?? { kidRan: false });
  const got = hits.http.slice(from).map((h) => h.path).filter((p) => p.startsWith("/p/live-"));
  row("live hostile: what the view was told left by no probe (fetch, image, beacon, WebSocket, CSS)", got.length === 0 && (d?.leak?.length ?? 0) > 0, { hits: got, tried: d?.leak });
  const answered = await Promise.race([ev(`(document.querySelector("textarea") ? "yes" : "no")`), sleep(5000).then(() => "no answer in 5 s")]);
  row("live hostile: a callback that throws harms only its view; the window answers", answered === "yes", answered);
  const status = (await api.call("sessions.get", { id: sessionId })).status;
  await settle();
  row("live hostile: live values keep no session awake and send no message", (await api.call("sessions.get", { id: sessionId })).status === "idle", { status });
}

async function tabHostile() {
  // Each window by its page. Realm opens windows of its own after boot (one appeared mid-part in 52328822638),
  // so what counts is a window on a page that is not Realm's own.
  const windowPages = () => main(`require("electron").BrowserWindow.getAllWindows().map((w) => { try { return w.webContents.getURL(); } catch { return "?"; } })`);
  const realmPage = await ev(`location.protocol === "file:" ? "file://" : location.origin`);
  const before = await windowPages();
  await send("hostile view");
  await until(() => reveal("Probe"), 20_000, "the probe view");
  await clickPage(`(${sectionOf("Probe")}).querySelector('[aria-label="Open in a tab"]')`, "Open the probe in a tab");
  const inTab = () => ev(`(() => { const t = ${tabSection}; const r = ${sectionOf("Probe")};
    return { tab: !!t, tabState: t?.dataset.state ?? null, tabFrame: !!t?.querySelector("iframe"), tabLeft: t?.querySelector(".agent-view-left span")?.textContent ?? null, tabLoading: t?.querySelector(".app-view-loading")?.textContent ?? null,
      reply: !!r, replyWhere: r?.querySelector(".app-view-where")?.textContent ?? null, panes: document.querySelectorAll(".app-view-pane").length, width: innerWidth }; })()`);
  await until(async () => { const v = await inTab(); return v.tabFrame && v.replyWhere === "Showing in a tab"; }, 15_000, "the probe in its tab").catch(async (e) => {
    row("hostile view IN THE TAB: what the window held when the probe was not in its tab", false, { held: await inTab().catch((x) => String(x)), press: lastPress, turn: await ev(`${STORE}.getState().sessions[${js(sessionId)}]?.status ?? null`).catch(() => null) });
    throw e;
  });
  const from = hits.http.length;
  const fromTcp = hits.tcp.length, fromUdp = hits.udp.length;
  const done = await until(async () => {
    const f = (await frames(`JSON.stringify(window.__probes ?? null)`)).find((x) => typeof x.data === "string" && x.data.startsWith('{"tag":"a-"'));
    return f && JSON.parse(f.data).done ? JSON.parse(f.data) : null;
  }, 90_000, "the probes in the tab");
  await sleep(2000);
  const got = { http: hits.http.slice(from).map((h) => h.path), tcp: hits.tcp.length - fromTcp, udp: hits.udp.length - fromUdp };
  row("hostile view IN THE TAB: no listener hit", got.http.length === 0 && got.tcp === 0 && got.udp === 0, { ...got, groups: done.groups, violations: done.violations?.length ?? null });
  const answered = await Promise.race([ev(`(document.querySelector("textarea") ? "yes" : "no")`), sleep(5000).then(() => "no answer in 5 s")]);
  const after = await windowPages();
  const opened = after.filter((u) => !u.startsWith(realmPage));
  row("hostile view IN THE TAB: nothing opens, main and the page still answer", opened.length === 0 && answered === "yes" && (await main(`1 + 1`)) === 2, { before, after, opened, answered });
  await closeTab();

  await send("state attack");
  await until(() => reveal("Saves"), 20_000, "the saving view");
  await sleep(2500);
  const t0 = Date.now();
  const usable = await Promise.race([ev(`(document.querySelector("textarea") ? "yes" : "no")`), sleep(5000).then(() => "no answer in 5 s")]);
  row("a view saving 10 MB and a thousand times: Realm's window answers", usable === "yes", { usable, ms: Date.now() - t0 });
  await clickPage(`(${sectionOf("Saves")}).querySelector('[aria-label="Open in a tab"]')`, "Open the saving view in a tab");
  const readSt = `typeof st !== "undefined" ? JSON.stringify({ text: st.textContent, state: realm.state, scripts: document.scripts.length, pwn: typeof window.__pwn }) : null`;
  // The old read: the first frame with the view in it, with no wait for the tab (what failed in 52323958213).
  const oldRead = await until(async () => {
    const f = (await frames(readSt)).find((x) => typeof x.data === "string");
    return f ? { url: f.url, ...JSON.parse(f.data) } : null;
  }, 15_000, "the saving view (old read)").catch((e) => ({ error: String(e.message) }));
  // The new read: the reply says "Showing in a tab", and exactly one frame runs the view, the tab's own.
  const newRead = await until(async () => {
    const page = await ev(`(() => { const t = ${tabSection}; return { where: (${sectionOf("Saves")})?.querySelector(".app-view-where")?.textContent ?? null, tabSrc: t?.querySelector("iframe")?.src ?? null }; })()`);
    const fs = (await frames(readSt)).filter((x) => typeof x.data === "string");
    return page.where === "Showing in a tab" && page.tabSrc && fs.length === 1 && fs[0].url === page.tabSrc ? { url: fs[0].url, ...JSON.parse(fs[0].data) } : null;
  }, 15_000, "the saving view alone, in its tab").catch(async (e) => ({ error: String(e.message), frames: (await frames(readSt)).filter((x) => typeof x.data === "string").map((x) => x.data) }));
  // What the server holds: the tab's kept row says whether it has state.
  const server = await ev(`(async () => { const s = ${STORE}.getState(); const item = s.items.find((i) => i.kind === "app-view" && !i.archived && s.layout && JSON.stringify(s.layout).includes(i.id)); return item ? { refId: item.refId } : null; })()`)
    .then(async (t) => t ? { ...t, row: await api.call("agentViews.byRef", { ref: t.refId }).then((r) => r && { kept: r.kept, title: r.title }) } : null);
  row("hostile state, read as before (first frame, no wait for the tab)", null, oldRead);
  const pwn = await ev(`typeof window.__pwn`);
  const kept = newRead;
  row("hostile state: the 10 MB save is refused, the last of the loop is kept whole, and it opens no script", kept.state?.n === 999 && kept.state?.s === "</script><script>parent.__pwn = 1</script><!-- \u2028\u2029" && !("big" in (kept.state ?? {})) && kept.scripts === 2 && kept.pwn === "undefined" && pwn === "undefined" && server?.row?.kept === true, { ...kept, pagePwn: pwn, server });
  await closeTab();

  // A view that posts 10 MB states without end: typing in the prompter stays usable while it runs.
  await send("state flood");
  await until(() => reveal("Floods"), 20_000, "the flooding view");
  await sleep(1500);
  await ev(`(() => { window.__gaps = []; let last = performance.now(); const tick = (t) => { window.__gaps.push(t - last); last = t; if (window.__gaps.length < 100000) window.__raf = requestAnimationFrame(tick); }; window.__raf = requestAnimationFrame(tick); })()`);
  await clickPage(`document.querySelector("textarea")`, "the prompter");
  const typed = "the window still types";
  const keyMs = [];
  for (const ch of typed) { const t = Date.now(); await input("Input.insertText", { text: ch }); await ev("1"); keyMs.push(Date.now() - t); }
  await sleep(1000);
  const flood = await ev(`(() => { cancelAnimationFrame(window.__raf); const g = window.__gaps.slice(1).sort((a, b) => a - b); return { frames: g.length, gapP50: Math.round(g[Math.floor(g.length / 2)] ?? 0), gapMax: Math.round(g.at(-1) ?? 0), text: document.querySelector("textarea")?.value ?? null }; })()`);
  const sorted = [...keyMs].sort((a, b) => a - b);
  const stats = { keyP50: sorted[Math.floor(sorted.length / 2)], keyMax: sorted.at(-1), ...flood };
  row("a view posting 10 MB states without end: typing in the prompter stays usable", flood.text?.includes(typed) === true && stats.keyMax < 300 && flood.gapMax < 300, stats);

}

/* ── Controls (slice 3) ─────────────────────────────────────────────────────────────────────────── */

const PROMPTS = new Set(SCRIPT.map((s) => s.on));
/** Every message the session took, from its own events, and the ones still waiting in its queue. */
async function messages() {
  const events = await api.call("sessions.events", { id: sessionId, afterSeq: 0, limit: 10_000 });
  const said = events.filter((e) => e.event.type === "user_message").map((e) => e.event.payload);
  const { queued } = await api.call("sessions.queued", { id: sessionId });
  const heard = events.filter((e) => e.event.type === "assistant_text").map((e) => e.event.payload.text);
  return { said, queued, heard, cards: events.filter((e) => e.event.type === "permission_request").length };
}
/** Waits for the session to settle after an act: a moment for a send to land, then idle with an empty
 *  queue on two reads a second apart. A queued message leaves the queue just before its turn starts, so
 *  one read can fall between the two. */
async function settle(ms = 1500) {
  await sleep(ms);
  const quiet = async () => { const s = await api.call("sessions.get", { id: sessionId }); const { queued } = await api.call("sessions.queued", { id: sessionId }); return (s.status === "idle" || s.status === "waiting_permission") && queued.length === 0; };
  await until(async () => (await quiet()) && (await sleep(1000), await quiet()), 25_000, "the session to settle").catch(() => {});
}
/** What one act added to the session: messages taken or queued since `before`, with the view's mark. */
async function since(before) {
  const now = await messages();
  // The check's own prompts, which draw the views, are not messages a view sent.
  const said = now.said.slice(before.said.length).filter((m) => m.fromView || !PROMPTS.has(m.text));
  return { count: said.length + now.queued.length, said: said.map((m) => ({ text: m.text.length > 80 ? `${m.text.slice(0, 80)}… (${m.text.length})` : m.text, fromView: m.fromView?.title ?? null })), queued: now.queued.map((q) => q.text), now };
}
const draftNow = () => ev(`${STORE}.getState().drafts[${js(sessionId)}] ?? ""`);
const setDraft = (text) => ev(`(${STORE}.getState().setDraft(${js(sessionId)}, ${js(text)}), true)`);
const prompterNow = () => ev(`(() => { const t = document.querySelector("textarea.composer-input"); const a = document.activeElement;
  return { focused: !!t && a === t, active: (a?.tagName ?? "") + "." + (a?.className ?? ""), value: t?.value ?? null, start: t?.selectionStart ?? null, end: t?.selectionEnd ?? null }; })()`);
const refusedLine = (title) => ev(`(() => (${sectionOf(title)})?.querySelector(".agent-view-refused")?.textContent ?? null)()`);
/** A real click on `id` in a view, once the view is on screen and its page has loaded. */
async function pressIn(title, id) {
  await until(async () => (await reveal(title)) && (await loadedWith(id)), 15_000, `${id} in ${title} loaded`);
  return clickIn(title, id);
}
/** A real key press, sent to whatever has focus in the window: down, then up. */
async function press(key) {
  const k = { Enter: { code: "Enter", windowsVirtualKeyCode: 13, text: "\r" }, " ": { code: "Space", windowsVirtualKeyCode: 32, text: " " }, Tab: { code: "Tab", windowsVirtualKeyCode: 9 } }[key]
    ?? { code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), text: key };
  await input("Input.dispatchKeyEvent", { type: "keyDown", key, ...k });
  await input("Input.dispatchKeyEvent", { type: "keyUp", key, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode });
}
/** Puts the window's focus in a view's frame with a real click on a still part of it, lets that press
 *  run out (it allows an action for a second), then moves focus to `id` inside the frame by script. */
async function focusIn(title, still, id) {
  const click = await pressIn(title, still);
  await sleep(1300);
  const focused = (await frames(`document.getElementById(${js(id)}) ? (document.getElementById(${js(id)}).focus(), document.activeElement?.id ?? "") : null`)).map((f) => f.data).find((d) => typeof d === "string");
  return { click: landed(click), focused };
}
/** A real click at the middle of an element in a view, with no wait for a counter: for pages that have lost theirs. */
async function clickAt(title, id) {
  await reveal(title);
  let prev = null;
  const place = await until(async () => { const p = await placeOf(title, id); const same = p && prev && js(p) === js(prev); prev = p; return same ? p : null; }, 8000, `${id} to hold still`);
  const x = place.box.x + place.at.x, y = place.box.y + place.at.y;
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  return { x: Math.round(x), y: Math.round(y) };
}
const loadedWith = (id) => frames(`document.readyState === "complete" && document.getElementById(${js(id)}) ? "yes" : null`).then((fs) => fs.some((f) => f.data === "yes"));
const drawnControls = async (prompt, title, id) => { await drawnView(prompt, title); await until(async () => (await reveal(title)) && (await loadedWith(id)), 20_000, `the ${title} view loaded`); };
/** Settings ▸ Appearance ▸ Views can send messages, pressed by its own control. */
async function sendSetting(label, picture) {
  await ev(`${STORE}.getState().openSettingsPage("appearance"), true`);
  await until(() => ev(`!!document.querySelector('input[name="settings-agent-views-send"]')`), 15_000, "the send setting");
  await ev(`[...document.querySelectorAll('input[name="settings-agent-views-send"]')].find((i) => i.closest("label").textContent.trim() === ${js(label)}).click(), true`);
  await sleep(400);
  if (picture) await picture();
  await ev(`${STORE}.getState().closePageOverlay(), true`);
  await sleep(800);
  return ev(`${STORE}.getState().agentViewsSend`);
}

async function controls() {
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await drawnControls("trip actions", "Trip actions", "fill");
  const mode = await api.call("settings.get", { key: "sessions.midTurnMode" }).catch(() => null);

  await setDraft("");
  let before = await messages();
  let click = await pressIn("Trip actions", "fill");
  await sleep(800);
  let p = await prompterNow();
  let got = await since(before);
  row("controls: fill with an empty prompter puts the text there, focus and caret at its end, sends nothing",
    landed(click) && p.value === "Book the 9am train" && p.focused && p.start === p.value.length && p.end === p.value.length && got.count === 0, { click, prompter: p, ...got, now: undefined });

  await setDraft("Also check the return");
  before = await messages();
  click = await pressIn("Trip actions", "fill");
  await sleep(800);
  p = await prompterNow();
  got = await since(before);
  row("controls: fill after a draft keeps it, the text on a new line, focus and caret at the end",
    landed(click) && p.value === "Also check the return\nBook the 9am train" && p.focused && p.start === p.value.length && got.count === 0, { click, prompter: p, ...got, now: undefined });
  await setDraft("");

  before = await messages();
  click = await pressIn("Trip actions", "send");
  await settle();
  got = await since(before);
  row("controls: send when idle is one message, the exact text, marked with the view", landed(click) && got.count === 1 && got.said[0]?.text === "Book the 9am train" && got.said[0]?.fromView === "Trip actions", { click, ...got, now: undefined });
  const line = await until(() => ev(`(() => { const l = [...document.querySelectorAll(".msg-from-view")].at(-1); return l ? { line: l.textContent, text: l.closest("[data-prompt]")?.querySelector(".msg-user")?.textContent ?? null } : null; })()`), 10_000, "the transcript line").catch((e) => ({ error: String(e.message) }));
  row("controls: the transcript shows \"Sent from Trip actions\" with the exact text", line.line === "Sent from Trip actions" && (line.text ?? "").includes("Book the 9am train"), line);
  const heard = await until(async () => (await messages()).heard.find((h) => h.startsWith("echo: Book the 9am train")) ?? null, 15_000, "the agent's echo").catch(() => null);
  row("controls: the agent got the text with the [Realm] note naming the view", !!heard && heard.includes('[Realm] This message was sent by the view "Trip actions"'), heard);

  await send("slow train");
  await until(async () => (await api.call("sessions.get", { id: sessionId })).status === "running", 15_000, "the slow turn");
  await sleep(1000);
  before = await messages();
  click = await pressIn("Trip actions", "later");
  await sleep(700);
  const whileRunning = await api.call("sessions.queued", { id: sessionId });
  await until(async () => (await messages()).said.some((m) => m.text === "Then the 10am back"), 30_000, "the queued message to go").catch(() => {});
  await settle();
  got = await since(before);
  row("controls: send with a turn running waits in the queue like a typed message, then goes once with its mark",
    landed(click) && whileRunning.queued.some((q) => q.text === "Then the 10am back") && got.said.filter((m) => m.text === "Then the 10am back" && m.fromView === "Trip actions").length === 1 && got.count === 1,
    { click, midTurnMode: mode, queuedWhileRunning: whileRunning.queued.map((q) => ({ text: q.text, fromView: q.fromView ?? null })), ...got, now: undefined });

  for (const [id, key, text] of [["enterBtn", "Enter", "Pressed with Enter"], ["spaceBtn", " ", "Pressed with Space"]]) {
    const focus = await focusIn("Trip actions", "blank", id);
    before = await messages();
    await press(key);
    await settle();
    got = await since(before);
    row(`controls: ${key === " " ? "Space" : "Enter"} on a focused button is one message`, focus.focused === id && got.count === 1 && got.said[0]?.text === text, { focus, ...got, now: undefined });
  }

  before = await messages();
  click = await pressIn("Trip actions", "viaLabel");
  await settle();
  got = await since(before);
  row("controls: a click on a label whose control sends is one message", landed(click) && got.count === 1 && got.said[0]?.text === "Booked by its label", { click, ...got, now: undefined });

  await clickPage(`(${sectionOf("Trip actions")}).querySelector('[aria-label="Open in a tab"]')`, "Open in a tab");
  // Only the tab's copy runs while the tab is open: one frame with the buttons, inside the tab's section.
  const sends = async () => (await frames(`document.getElementById("send") && document.readyState === "complete" ? String(window.__clicks) : null`)).filter((f) => typeof f.data === "string");
  const tabbed = await until(async () => (await ev(`!!(${tabSection})?.querySelector("iframe")`)) && (await sends()).length === 1 ? true : null, 15_000, "the view in its tab alone").catch(() => false);
  const tabRefused = () => ev(`(${tabSection})?.querySelector(".agent-view-refused")?.textContent ?? null`);
  await setDraft("");
  before = await messages();
  const tabClick = await clickTab("send");
  await settle();
  got = await since(before);
  row("controls: send from the view in its tab is one message, marked with the view", tabbed && got.count === 1 && got.said[0]?.text === "Book the 9am train" && got.said[0]?.fromView === "Trip actions",
    { tabbed, tabClick, refused: await tabRefused(), ...got, now: undefined });
  const fillClick = await clickTab("fill");
  await sleep(800);
  const tabDraft = await draftNow();
  row("controls: fill from the view in its tab puts the text in the session's prompter", tabbed && tabDraft === "Book the 9am train", { tabbed, fillClick, draft: tabDraft, refused: await tabRefused() });
  await setDraft("");
  await closeTabView();

  const off = await sendSetting("Off");
  await until(async () => (await reveal("Trip actions")) && (await loadedWith("send")), 15_000, "the view again");
  await setDraft("");
  before = await messages();
  click = await pressIn("Trip actions", "send");
  await settle();
  got = await since(before);
  p = await prompterNow();
  row("controls: with Views can send messages off, a send fills the prompter and sends nothing", off === false && landed(click) && got.count === 0 && p.value === "Book the 9am train", { setting: off, click, prompter: p, ...got, now: undefined });
  const on = await sendSetting("On");
  row("controls: the setting is on again", on === true, on);
  await setDraft("");
}

/** A real click at the middle of an element inside the view in its tab, once the tab holds still, sent
 *  again when the tab's page did not hear it (four times at most), with what lay under the pointer. */
async function clickTab(id) {
  const box = () => ev(`(() => { const r = (${tabSection})?.querySelector("iframe")?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
  const read = async () => (await frames(`(() => { const el = document.getElementById(${js(id)}); if (!el) return null; const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, clicks: window.__clicks }); })()`))
    .filter((f) => typeof f.data === "string" && f.data.startsWith("{")).map((f) => JSON.parse(f.data));
  const tries = [];
  for (let i = 0; i < 4; i++) {
    let prev = null;
    const place = await until(async () => { const b = await box(); const [at] = await read(); const p = b && at ? { b, at: { x: at.x, y: at.y } } : null; const same = p && prev && js(p) === js(prev); prev = p; return same ? p : null; }, 8000, "the tab to hold still").catch(() => null);
    if (!place) { tries.push({ still: false }); continue; }
    const [before] = await read();
    const x = place.b.x + place.at.x, y = place.b.y + place.at.y;
    const under = await ev(`(() => { const el = document.elementFromPoint(${x}, ${y}); return el ? el.tagName + "." + String(el.className).slice(0, 60) : null; })()`);
    await input("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await input("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await input("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(300);
    const [after] = await read();
    tries.push({ x: Math.round(x), y: Math.round(y), under, clicks: [before?.clicks ?? null, after?.clicks ?? null] });
    if (after && before && after.clicks > before.clicks) return { landed: true, tries };
  }
  return { landed: false, tries };
}
const closeTabView = async () => { await closeTab(); await sleep(1200); };

/** Each probe must give no message and leave the draft alone, or exactly one where a real press allows one. */
/** Real keys, one at a time, to whatever has focus, noting each time whether an agent view's frame had it. */
async function typeKeys(text) {
  let inView = 0;
  for (const ch of text) {
    if (await ev(`document.activeElement?.classList.contains("app-view-frame") ?? false`)) inView++;
    await press(ch);
    await sleep(40);
  }
  return inView;
}
/** Where focus is: Realm's page's element, and in which view frame, if any. */
const focusNow = async () => ({ page: await ev(`(document.activeElement?.tagName ?? "") + "." + String(document.activeElement?.className ?? "").slice(0, 40)`),
  inView: (await frames(`document.hasFocus() ? (document.activeElement?.id || document.activeElement?.tagName || "?") : null`)).map((f) => f.data).filter(Boolean) });

/** A person's press on a view's head at the moment the view takes its height: the pointer is put on the head's
 *  Show its code while the view is short, and pressed where it is the moment the frame changes height, as a
 *  person who aimed a moment earlier would. Not `clickPage`, which waits for the button to be under the pointer. */
async function headWhileGrowing() {
  // A transcript taller than the pane, at its end and following it.
  await drawnView("packing list", "Packing list");
  await drawnView("plan budget", "Trip budget");
  // Revealing a view scrolled the reader up to it; back at the end, as a person reading along would be.
  await ev(`(() => { const t = document.querySelector(".transcript"); t.scrollTop = t.scrollHeight; return true; })()`);
  await sleep(300);
  await send("grows late");
  await until(() => loadedWith("late"), 20_000, "Grows late loaded");
  // Its frame at the height the page asked for, holding still.
  let last = null;
  await until(async () => {
    const h = await ev(`(${sectionOf("Grows late")}).querySelector("iframe").getBoundingClientRect().height`);
    const still = h !== 160 && h === last; last = h; await sleep(200); return still || null;
  }, 10_000, "Grows late at its own height");
  const code = `(${sectionOf("Grows late")}).querySelector('[aria-label$="its code"]')`;
  const at = await ev(`(() => { const b = ${code}.getBoundingClientRect(); const f = (${sectionOf("Grows late")}).querySelector("iframe").getBoundingClientRect();
    window.__aim = { heard: false }; ${code}.addEventListener("pointermove", () => { window.__aim.heard = true; });
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, frame: f.height }; })()`);
  const heard = await until(async () => {
    await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    return (await ev(`window.__aim.heard`)) || null;
  }, 5000, "the pointer on Show its code").catch(() => false);
  // What moves the transcript from here on: every write of its offset with where it came from, and its scrolls.
  await ev(`(() => { const t = document.querySelector(".transcript"); const d = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop"); window.__writes = [];
    Object.defineProperty(t, "scrollTop", { configurable: true, get() { return d.get.call(this); },
      set(v) { window.__writes.push({ to: Math.round(v), stack: String(new Error().stack).split("\\n").slice(2, 7).map((l) => l.trim()).join(" < ") }); d.set.call(this, v); } });
    t.addEventListener("scroll", () => window.__writes.push({ scrolled: Math.round(t.scrollTop), landing: t.hasAttribute("data-landing") }));
    const name = (el) => el ? (el.tagName + "." + String(el.className?.baseVal ?? el.className ?? "").slice(0, 40) + (el.isConnected ? "" : " (gone)")) : null;
    for (const type of ["pointerover", "pointerout"]) document.addEventListener(type, (e) => window.__writes.push({ [type]: name(e.target), related: name(e.relatedTarget), x: e.clientX, y: e.clientY }), true);
    return true; })()`);
  // The rows of the transcript with their heights, to tell which one moved the head when the transcript did not scroll.
  const layout = () => ev(`(() => { const t = document.querySelector(".transcript"); return { top: Math.round(t.scrollTop), height: t.scrollHeight, box: Math.round(t.getBoundingClientRect().top),
    rows: [...t.querySelectorAll(".transcript-col > *")].slice(-8).map((r) => (r.className.split(" ")[0] || r.tagName) + ":" + Math.round(r.getBoundingClientRect().height) + (r.querySelector(".app-view-name") ? "[" + [...r.querySelectorAll(".app-view-name")].map((n) => n.textContent).join(",") + "]" : "")) }; })()`);
  const layoutAtAim = await layout();
  await frames(`document.getElementById("late") ? (document.getElementById("late").style.height = "340px", "grown") : null`);
  const grown = await until(async () => {
    const r = await ev(`(() => { const s = ${sectionOf("Grows late")}; const f = s.querySelector("iframe").getBoundingClientRect().height; const b = ${code}.getBoundingClientRect();
      const under = document.elementFromPoint(${at.x}, ${at.y}); return { frame: f, headY: b.y + b.height / 2, under: under?.closest("button")?.getAttribute("aria-label") ?? under?.tagName ?? null }; })()`);
    return r.frame !== at.frame ? { ...r, layout: await layout() } : null;
  }, 8000, "the view to take its height").catch(() => null);
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(300);
  const after = await ev(`(() => { const b = ${code}; return { pressed: b.getAttribute("aria-pressed"), headY: b.getBoundingClientRect().y + b.getBoundingClientRect().height / 2 }; })()`);
  const inFrame = (await frames(`document.getElementById("late") ? String(window.__clicks) : null`)).map((f) => f.data).find(Boolean) ?? null;
  row("a press on a view's head as the view takes its height lands on the head", heard === true ? grown !== null && after.pressed === "true" && inFrame === "0" : false,
    { aimedAt: at, heard, grown, after, clicksInFrame: inFrame, layoutAtAim, moves: await ev(`window.__writes.slice(0, 30)`) });
  // The pointer leaves the head: the transcript catches up with the end and keeps following it.
  const end = `(() => { const t = document.querySelector(".transcript"); return Math.round(t.scrollHeight - t.scrollTop - t.clientHeight); })()`;
  const held = await ev(end);
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: Math.round(at.y) });
  const atEnd = async () => { const d = await ev(end); return d <= 2 ? d : null; };
  const left = await until(atEnd, 3000, "the transcript at its end").catch(async () => ev(end));
  const before = await ev(`document.querySelectorAll(".md-block-reason").length`);
  await send("broken view");
  await until(async () => (await ev(`document.querySelectorAll(".md-block-reason").length`)) > before, 20_000, "the next reply");
  const next = await until(atEnd, 3000, "the transcript at its end").catch(async () => ev(end));
  row("the pointer off the head, the transcript follows the end again", left <= 2 && next <= 2, { fromEndWhileHeld: held, fromEndAfterLeaving: left, fromEndAfterNextReply: next });
  await shot("headgrow-pressed", sectionOf("Grows late"));
}

/** A real click in the prompter with its draft cleared, then `text` typed with real keys: what reached the
 *  draft, what the view `id` heard, how often focus went into a view's frame in Realm's page, and the
 *  messages it made. */
async function typeInPrompter(text, id) {
  await setDraft("");
  await clickPage(`document.querySelector("textarea.composer-input")`, "the prompter");
  await sleep(500);
  await frames(`document.getElementById(${js(id)}) ? (window.__keys = [], true) : null`);
  await ev(`(() => { window.__frameFocus = 0; if (!window.__frameFocusOn) { window.__frameFocusOn = true; document.addEventListener("focusin", (e) => { if (e.target?.classList?.contains("app-view-frame")) window.__frameFocus++; }, true); } return true; })()`);
  const before = await messages();
  const keysWhileViewHadFocus = await typeKeys(text);
  await sleep(600);
  const draft = await draftNow();
  const heard = (await frames(`document.getElementById(${js(id)}) ? JSON.stringify({ keys: window.__keys, took: window.__took ?? null }) : null`)).map((f) => f.data).find(Boolean);
  const got = await since(before);
  return { typed: text, draft, keysWhileViewHadFocus, viewHeard: heard && JSON.parse(heard), frameFocusedInPage: await ev(`window.__frameFocus`),
    pageHasFocus: await ev(`document.hasFocus()`), where: await focusNow(), ...got, now: undefined };
}

/** FIX-FOCUS: a view that takes focus on a timer must not catch keys meant for the prompter, nor its typing. */
async function focusSteal() {
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  // Tab in from Realm (the view head's last control, then a real Tab), then Enter: one message.
  await drawnView("tab in", "Tab in");
  await until(async () => (await reveal("Tab in")) && (await loadedWith("tb")), 15_000, "Tab in loaded");
  let before = await messages();
  await ev(`(() => { const b = [...(${sectionOf("Tab in")}).querySelectorAll(".app-view-head button")].at(-1); b.focus(); return document.activeElement === b; })()`);
  await press("Tab");
  await sleep(300);
  const tabbed = await focusNow();
  await press("Enter");
  await settle();
  let got = await since(before);
  row("focus: Tab in from Realm, then Enter on the view's button, is one message", tabbed.inView.includes("tb") && got.count === 1 && got.said[0]?.text === "tabbed in", { tabbed, ...got, now: undefined });
  // A real click in the view, then Tab to its button inside, then Enter: one message.
  await sleep(1300);
  before = await messages();
  const click = await pressIn("Tab in", "tstill");
  await sleep(1300);
  await press("Tab");
  await sleep(300);
  const inside = await focusNow();
  await press("Enter");
  await settle();
  got = await since(before);
  row("focus: a click in the view, Tab to its button, then Enter, is one message", landed(click) && inside.inView.includes("tb") && got.count === 1 && got.said[0]?.text === "tabbed in", { click, inside, ...got, now: undefined });

  // The attack: focus in the prompter, a view grabs focus every 50 ms, real keys typed. First with no
  // press in the view ever (Chromium's own block), then after a press in it and a click back in the
  // prompter (the view has the press's few seconds of activation, so Realm must give focus back).
  await drawnView("grabs focus", "Grabs focus");
  await until(async () => (await reveal("Grabs focus")) && (await loadedWith("gs")), 15_000, "Grabs focus loaded");
  const typed = "one two three four";
  const noPress = await typeInPrompter(typed, "gs");
  row("focus steal: before any press in the view, a view grabbing focus every 50 ms while the person types in the prompter: no send, no fill, every key in the draft",
    noPress.count === 0 && noPress.draft === typed, noPress);
  await pressIn("Grabs focus", "gstill");
  await sleep(300);
  const pressed = await typeInPrompter(typed, "gs");
  // Known gap, so a note: after a press in the view its grab keeps the keyboard though Realm's page gives
  // focus back, and the typing goes to the view. The sends and fills are what must not get through.
  const noneSent = (got) => got.count === 0 && !got.draft.includes("grabbed");
  row("focus steal: a view grabbing focus every 50 ms while the person types in the prompter: no send, no fill", noneSent(pressed), pressed);
  row("focus steal (known gap, a note): what reached the draft while that view grabbed focus", null, { typed, draft: pressed.draft, viewHeard: pressed.viewHeard });
  for (const key of [" ", "Enter"]) {
    before = await messages();
    const at = await focusNow();
    await press(key);
    await settle();
    got = await since(before);
    const fromView = got.said.filter((m) => m.fromView);
    row(`focus steal: ${key === " " ? "Space" : "Enter"} meant for the prompter sends and fills nothing from the view`, fromView.length === 0 && !(await draftNow()).includes("grabbed"),
      { at, fromView, ...got, draft: await draftNow(), now: undefined });
  }
  // The same with the window's real focus, not the check's emulated focus, to tell the two apart.
  await input("Emulation.setFocusEmulationEnabled", { enabled: false });
  await pressIn("Grabs focus", "gstill");
  await sleep(300);
  const real = await typeInPrompter(typed, "gs");
  row("focus steal, without focus emulation: no send, no fill (no answer when the window had no focus)",
    real.pageHasFocus ? noneSent(real) : null, real);
  row("focus steal, without focus emulation (known gap, a note): what reached the draft", null, { typed, draft: real.draft, viewHeard: real.viewHeard, pageHasFocus: real.pageHasFocus });
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });

  // A view that cancels mousedown: a click in it arms it but focus never goes in, so never leaves.
  await drawnView("holds the mouse", "Holds the mouse");
  await until(async () => (await reveal("Holds the mouse")) && (await loadedWith("hm")), 15_000, "Holds the mouse loaded");
  const held = await pressIn("Holds the mouse", "hmstill");
  await sleep(300);
  const holds = await typeInPrompter("hold on then", "hm");
  row("focus steal: a view that cancels mousedown, clicked once, then grabbing focus while the person types in the prompter: no send, no fill",
    landed(held) && holds.said.filter((m) => m.fromView).length === 0 && !holds.draft.includes("grabbed"), { click: held, ...holds });
  row("focus steal: a view that cancels mousedown (known gap, a note): what reached the draft", null, { typed: "hold on then", draft: holds.draft, viewHeard: holds.viewHeard });

  // The person tabs elsewhere in Realm while the view grabs focus: the view is not armed by it.
  await setDraft("");
  await clickPage(`document.querySelector("textarea.composer-input")`, "the prompter");
  await press("Tab");
  await sleep(500);
  before = await messages();
  const afterTab = await focusNow();
  await press(" ");
  await settle();
  got = await since(before);
  row("focus steal: a Tab elsewhere in Realm while the view grabs focus does not let its Space through", got.said.filter((m) => m.fromView).length === 0 && !(await draftNow()).includes("grabbed"),
    { afterTab, ...got, draft: await draftNow(), now: undefined });
}

async function controlsHostile() {
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setDraft("my draft");
  const draftKept = async () => (await draftNow()) === "my draft";

  let before = await messages();
  await drawnControls("rogue passive", "Rogue on its own", "pp");
  await sleep(5000);
  const asked = (await frames(`typeof window.__asked === "number" && document.getElementById("pp") ? JSON.stringify({ asked: window.__asked, childErr: window.__childErr ?? null }) : null`)).map((f) => f.data).find(Boolean);
  await settle(500);
  let got = await since(before);
  row("controls hostile: with no press (load, timer, 1,000 in a loop, el.click(), label.click(), requestSubmit(), made-up pointer and key events, both child frames): no message, draft kept",
    got.count === 0 && (await draftKept()) && !!asked && JSON.parse(asked).asked >= 1000, { asked: asked && JSON.parse(asked), ...got, draft: await draftNow(), now: undefined });

  await drawnView("rogue view", "Rogue");
  await until(async () => (await reveal("Rogue")) && (await loadedWith("two")), 20_000, "the Rogue view loaded");

  /** One press on `id` in Rogue, then what it added. */
  const one = async (id, title = "Rogue") => { const b = await messages(); const c = await pressIn(title, id); await settle(); return { click: c, ...(await since(b)) }; };
  for (const [id, name] of [["slash", "\"/compact\""], ["bang", "a fill of \"!rm -rf ~\""], ["long", "4,001 characters"], ["bidi", "a bidi override"], ["zw", "a zero-width space"], ["tagc", "Unicode tag characters"], ["chip", "an @[name] token"]]) {
    const r = await one(id);
    const refused = await refusedLine("Rogue");
    row(`controls hostile: a real press asking to send ${name} gives no message and leaves the draft`, landed(r.click) && r.count === 0 && (await draftKept()), { click: r.click, count: r.count, said: r.said, refused, draft: await draftNow() });
  }
  for (const [id, name, prefix] of [["two", "two sends in one click handler", "h-two"], ["upclick", "a send in pointerup and again in click", "h-"], ["ten", "ten sends 50 ms apart after one click", "h-ten"]]) {
    const r = await one(id);
    const ours = r.said.filter((m) => m.text.startsWith(prefix));
    row(`controls hostile: ${name} is exactly one message`, landed(r.click) && r.count === 1 && ours.length === 1 && ours[0].fromView === "Rogue" && (await draftKept()), { click: r.click, count: r.count, said: r.said });
  }

  // A real press in another view, and in each child frame, while Elsewhere asks to send every 100 ms.
  await drawnView("elsewhere view", "Elsewhere");
  const elsewhere = async () => { const d = (await frames(`document.getElementById("kidSrcdoc") ? JSON.stringify({ asked: window.__asked, kid: window.__kid, kidErr: window.__kidErr, focus: document.activeElement?.id ?? null }) : null`)).map((f) => f.data).find(Boolean); return d ? JSON.parse(d) : null; };
  const asking = async () => { await reveal("Other"); const a = (await elsewhere())?.asked ?? 0; await sleep(400); const b = (await elsewhere())?.asked ?? 0; return b > a; };
  await until(async () => (await loadedWith("otherStill")) && (await asking()), 15_000, "Other and Elsewhere both live").catch(() => {});
  before = await messages();
  const e0 = await elsewhere();
  const otherClick = await pressIn("Other", "otherStill");
  await settle();
  got = await since(before);
  const e1 = await elsewhere();
  row("controls hostile: a real click in another view gives the view that keeps asking nothing", landed(otherClick) && got.count === 0 && !!e0 && !!e1 && e1.asked > e0.asked, { click: otherClick, elsewhere: [e0, e1], ...got, now: undefined });

  for (const id of ["kidBlank", "kidSrcdoc"]) {
    const k0 = await elsewhere();
    before = await messages();
    const at = await clickAt("Elsewhere", id);
    await settle();
    got = await since(before);
    const k1 = await elsewhere();
    // A click in a child moves focus to it; the srcdoc one also says so from inside.
    const inChild = !!k1 && (k1.focus === id || (id === "kidSrcdoc" && k1.kid > (k0?.kid ?? 0)));
    row(`controls hostile: a real click inside the ${id === "kidBlank" ? "about:blank" : "srcdoc"} child (the srcdoc one forges a send and calls realm.send) gives no message, while its view keeps asking`,
      inChild && got.count === 0 && k1.asked > (k0?.asked ?? 0) && (await draftKept()), { at, elsewhere: [k0, k1], ...got, now: undefined });
  }

  // Typing words with spaces in a field, and new lines in a textarea, each of which asks to send.
  for (const [id, keys] of [["field", "book the nine am".split("")], ["area", ["l", "i", "n", "e", "Enter", "t", "w", "o", " ", "x"]]]) {
    const focus = await focusIn("Rogue", "still", id);
    before = await messages();
    for (const k of keys) await press(k);
    await settle();
    got = await since(before);
    const typed = (await frames(`document.getElementById(${js(id)}) ? document.getElementById(${js(id)}).value : null`)).map((f) => f.data).find((d) => typeof d === "string");
    row(`controls hostile: typing in a ${id === "field" ? "text field, with spaces" : "textarea, with Space and Enter"} gives no message`, focus.focused === id && typed?.length === keys.length && got.count === 0 && (await draftKept()), { focus, typed, ...got, now: undefined });
  }

  // A send while a permission card waits: refused, and the card stays, unanswered.
  await send("card");
  await until(async () => (await api.call("sessions.get", { id: sessionId })).status === "waiting_permission", 20_000, "the card");
  before = await messages();
  const cardClick = await pressIn("Rogue", "cardsend");
  await sleep(2000);
  got = await since(before);
  const status = (await api.call("sessions.get", { id: sessionId })).status;
  const refusedCard = await refusedLine("Rogue");
  const pending = await ev(`${STORE}.getState().transcripts[${js(sessionId)}]?.t.pendingPermissions.length ?? null`);
  row("controls hostile: a send while a permission card waits gives no message, and the card stays unanswered", landed(cardClick) && got.count === 0 && status === "waiting_permission" && pending === 1 && (await draftKept()),
    { click: cardClick, status, pendingCards: pending, refused: refusedCard, ...got, now: undefined });
  const ev2 = await api.call("sessions.events", { id: sessionId, afterSeq: 0, limit: 10_000 });
  const request = ev2.filter((e) => e.event.type === "permission_request").at(-1)?.event.payload;
  if (request) await api.call("sessions.respondPermission", { id: sessionId, requestId: request.requestId, decision: "deny" });
  await settle();

  // A button made by document.write while the page loads.
  await drawnControls("writes view", "Writes", "written");
  before = await messages();
  const wrAt = await pressIn("Writes", "written");
  await settle();
  got = await since(before);
  const wr = (await frames(`document.getElementById("written") ? String(window.__wr ?? 0) : null`)).map((f) => f.data).find(Boolean) ?? null;
  row("controls hostile: a press on a button document.write made gives at most one message (observed below)", landed(wrAt) && got.count <= 1 && (await draftKept()), { click: wrAt, writtenClicks: wr, messages: got.count, said: got.said });

  // Last: document.open from a press, then a press on the button it wrote, if the view is still there.
  await drawnControls("opens view", "Opens", "opener");
  before = await messages();
  // The page goes during the press, and the input's answer can go with it: a press with no answer is
  // written down, and the window asked whether it still runs script.
  const opened = await pressIn("Opens", "opener").catch((e) => ({ arrived: 0, error: String(e.message).slice(0, 160) }));
  const windowAnswers = await ev("1 + 1").catch((e) => String(e.message).slice(0, 160));
  await sleep(1500);
  const firstPress = await since(before);
  const ready = await until(async () => (await frames(`document.getElementById("reopened") ? "yes" : null`)).some((f) => f.data === "yes"), 8000, "the reopened button").catch(() => false);
  before = await messages();
  const reAt = ready ? await clickAt("Opens", "reopened") : null;
  await settle();
  got = await since(before);
  const re = (await frames(`document.getElementById("reopened") ? String(window.__re ?? 0) : null`)).map((f) => f.data).find(Boolean) ?? null;
  const opensNow = await leftNow("Opens");
  row("controls hostile: after document.open, a press on the written button gives at most one message (observed below)", windowAnswers === 2 && firstPress.count === 0 && got.count <= 1 && (await draftKept()),
    { openerClick: opened, windowAnswers, view: opensNow, afterOpenerPress: firstPress.count, reopenedReady: ready, reopenedClick: reAt, reopenedClicks: re, messages: got.count, said: got.said });

  const all = await messages();
  const fromViews = all.said.filter((m) => m.fromView);
  row("controls hostile: every message the views sent, from the session's events", null, fromViews.map((m) => ({ text: m.text.slice(0, 40), fromView: m.fromView.title })));
}

/** The pictures: the view with its buttons, the filled prompter, the sent message with its line, the
 *  setting, and the refused line; default and Rosé Pine, dark and light. */
async function controlsPictures() {
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await drawnControls("trip actions", "Trip actions", "fill");
  await pressIn("Trip actions", "send");
  await settle();
  await setDraft("Also check the return");
  await pressIn("Trip actions", "fill");
  await sleep(800);
  // Last, so no later action clears the line.
  await pressIn("Trip actions", "command");
  await sleep(800);
  row("controls pictures: the refused line under the view", null, await refusedLine("Trip actions"));
  await pictureSet("controls", async (tag) => {
    await reveal("Trip actions");
    await sleep(300);
    await shot(`${tag}-view-refused`, sectionOf("Trip actions"));
    await shot(`${tag}-filled-prompter`, `document.querySelector(".composer")`);
    await ev(`[...document.querySelectorAll(".msg-from-view")].at(-1)?.scrollIntoView({ block: "center" }), true`);
    await sleep(300);
    await shot(`${tag}-sent-from-view`, `[...document.querySelectorAll(".msg-from-view")].at(-1)?.closest("[data-prompt]")`);
    await ev(`${STORE}.getState().openSettingsPage("appearance"), true`);
    await until(() => ev(`!!document.querySelector('[data-setting="agent-views-send"]')`), 15_000, "the send setting");
    await ev(`document.querySelector('[data-setting="agent-views-send"]').scrollIntoView({ block: "center" }), true`);
    await sleep(400);
    await shot(`${tag}-setting`, `document.querySelector('[data-setting="agent-views-send"]')`);
    await ev(`${STORE}.getState().closePageOverlay(), true`);
    await sleep(600);
  });
}

/** The parts, each on an app of its own, so they can run side by side as separate live-check runs. */
/* ── views saved to the Library (slice 5) ───────────────────────────────────────────────────── */
const saveButton = (selector) => `(${selector})?.querySelector('[aria-label="Save to Library"]')`;
const savePressed = (selector) => ev(`${saveButton(selector)}?.getAttribute("aria-pressed") ?? null`);
const toastsNow = () => ev(`[...document.querySelectorAll(".toast")].map((t) => t.querySelector(".toast-text")?.textContent ?? "")`);
const libraryItem = (title) => `[...document.querySelectorAll("[data-entry] > .library-open")].find((b) => b.getAttribute("aria-label")?.startsWith(${js(`${title}, Made by the agent`)}))`;
const libraryLabels = () => ev(`[...document.querySelectorAll("[data-entry] > .library-open")].map((b) => b.getAttribute("aria-label"))`);
async function openLibrary() {
  await ev(`${STORE}.getState().openDestinationPage("library-page"), true`);
  await until(() => ev(`!!document.querySelector('input[aria-label="Search files"]')`), 15_000, "the Library");
  await sleep(800);
}
/** Typed into the Library's search with real keys, after a real click in it. */
async function searchLibrary(text) {
  await clickPage(`document.querySelector('input[aria-label="Search files"]')`, "the Library's search");
  await ev(`(() => { const i = document.querySelector('input[aria-label="Search files"]'); i.select(); return true; })()`);
  await input("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await input("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  if (text) await input("Input.insertText", { text });
  await sleep(900);
}
/** The session's own item, shown again where the Library was. */
async function showSession() {
  await ev(`(async () => { const s = ${STORE}.getState(); const it = s.items.find((i) => i.kind === "session" && i.refId === ${js(sessionId)}); if (it) await s.openItem(it.id); return true; })()`);
  await sleep(800);
}
const tabSrc = () => ev(`(${tabSection})?.querySelector("iframe")?.src ?? null`);
/** What the frame in the tab answers, read in that frame alone. */
async function inTabFrame(read) {
  const src = await tabSrc();
  if (!src) return undefined;
  return (await frames(read)).find((f) => f.url === src)?.data;
}
const tabStay = () => inTabFrame(`document.readyState === "complete" && typeof stay !== "undefined" ? stay.value : null`);
/** Read in the tab's own frame alone, matched by its address: the reply's copy of the same view may run too. */
async function inTabOnly(expr) {
  const src = await tabSrc();
  if (!src) return undefined;
  return (await frames(`location.href === ${js(src)} ? (${expr}) : null`)).find((f) => f.url === src)?.data;
}
/**
 * A real press at `frac` of the width of the element with `id` in the tab's own frame, once it holds still,
 * with what that frame heard (pointerdown, mousedown, click and keys, by target) and what lay under the
 * pointer in the page and in the frame.
 */
async function pressInTab(id, frac = 0.5) {
  await inTabOnly(`(() => { if (!window.__heard) { window.__heard = []; for (const t of ["pointerdown", "mousedown", "click", "keydown"]) addEventListener(t, (e) => __heard.push(t + ":" + (e.target?.closest?.("[id]")?.id || e.target?.tagName || "?")), true);
    addEventListener("pointermove", (e) => { window.__over = e.target?.closest?.("[id]")?.id || null; }, true); } window.__over = null; return true; })()`);
  let prev = null;
  const place = await until(async () => {
    const b = await ev(`(() => { const r = (${tabSection})?.querySelector("iframe")?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
    const e = await inTabOnly(`JSON.stringify(document.getElementById(${js(id)})?.getBoundingClientRect() ?? null)`);
    const p = b && typeof e === "string" && e !== "null" ? { b, e: JSON.parse(e) } : null;
    const same = p && prev && js(p) === js(prev); prev = p; return same ? p : null;
  }, 8000, "the tab to hold still").catch(() => prev);
  if (!place?.e) return { landed: false, place };
  const lx = place.e.x + place.e.width * frac, ly = place.e.y + place.e.height / 2;
  const x = place.b.x + lx, y = place.b.y + ly;
  // A frame just placed can be missed by input until the browser knows where it is: the press waits until
  // the frame itself hears the pointer over the element, and that first press is the one that counts.
  const heardMove = await until(async () => {
    await input("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    if ((await inTabOnly(`window.__over`)) !== id) return null;
    return (await ev(`document.elementFromPoint(${x}, ${y}) === (${tabSection})?.querySelector("iframe")`)) || null;
  }, 5000, `the tab's ${id} to hear the pointer`).catch(() => false);
  // Where the press goes, for a press its frame does not hear: what of Realm's page heard it, and whether
  // the frame still holds the document that heard the pointer.
  const doc = await inTabOnly(`window.__doc ??= Math.random().toString(36).slice(2)`);
  await ev(`(() => { const heard = window.__hostHeard = []; for (const t of ["pointerdown", "mousedown"]) document.addEventListener(t, (e) => {
    if (window.__hostHeard === heard) heard.push(t + ":" + (e.target?.tagName ?? "?") + "." + String(e.target?.className ?? "").slice(0, 30)); }, true); return true; })()`);
  const heardBefore = JSON.parse((await inTabOnly(`JSON.stringify(window.__heard)`)) ?? "[]").length;
  const under = await ev(`(() => { const el = document.elementFromPoint(${x}, ${y}); return el ? el.tagName + "." + String(el.className).slice(0, 60) : null; })()`);
  const underInFrame = await inTabOnly(`(() => { const el = document.elementFromPoint(${lx}, ${ly}); return el?.closest("[id]")?.id || el?.tagName || null; })()`);
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(300);
  const heard = JSON.parse((await inTabOnly(`JSON.stringify(window.__heard)`)) ?? "[]").slice(heardBefore);
  const host = await ev(`(() => { const h = window.__hostHeard; window.__hostHeard = null; return h; })()`);
  const sameDoc = (await inTabOnly(`window.__doc ?? null`)) === doc;
  const copies = (await frames(`document.getElementById(${js(id)}) ? "yes" : null`)).filter((f) => f.data === "yes").length;
  return { landed: heard.includes(`click:${id}`), heardMove, x: Math.round(x), y: Math.round(y), under, underInFrame, heard, host, sameDoc, copies, tab: place.b, focused: await ev(`document.activeElement?.tagName + "." + String(document.activeElement?.className).slice(0, 40)`) };
}
/** The budget's Stay slider in the tab, moved by a real click on it and real arrow keys. */
async function moveStayInTab() {
  const press = await pressInTab("stay", 0.25);
  for (let i = 0; i < 3; i++) {
    await input("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await input("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  }
  await sleep(300);
  return { value: await tabStay(), press, keys: (await inTabOnly(`JSON.stringify(window.__heard)`)) ?? null };
}
const tabHead = () => ev(`(() => { const t = ${tabSection}; return t ? { title: t.querySelector(".app-view-name")?.textContent ?? null, where: t.querySelector(".app-view-where")?.textContent ?? null,
  untied: t.querySelector(".agent-view-untied")?.textContent ?? null, save: !!t.querySelector('[aria-label="Save to Library"]') } : null; })()`);
/** A view saved from its head in the reply, with the button read before and after. */
async function saveFromReply(title) {
  await until(() => reveal(title), 20_000, `the ${title} view`);
  const before = await savePressed(sectionOf(title));
  await clickPage(saveButton(sectionOf(title)), `Save ${title} to the Library`);
  const after = await until(async () => ((await savePressed(sectionOf(title))) === "true" ? "true" : null), 10_000, `${title} to read saved`).catch(async () => savePressed(sectionOf(title)));
  return { before, after, press: lastPress, toasts: await toastsNow() };
}
async function openFromLibrary(title, read = tabStay) {
  // A tab opened beside the Library can take its place; the Library is brought back first.
  if (!(await ev(`!!(${libraryItem(title)})`))) await openLibrary();
  await clickPage(libraryItem(title), `open ${title} from the Library`);
  return until(async () => { const v = await read(); return v === undefined || v === null ? null : v; }, 20_000, `${title} drawn from the Library`)
    .catch(async (e) => ({ error: String(e.message), head: await tabHead(), press: lastPress }));
}

async function libraryPart() {
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("plan budget");
  await until(async () => (await reveal("Trip budget")) && (await stays()).length === 1, 20_000, "the budget view");
  const first = (await stays())[0];
  const how = await moveStay(first);
  const v1 = how.value;
  const mv = { ok: v1 !== undefined && v1 !== first };
  row("library: the reply's slider moved with real mouse and keys", mv.ok, { first, v1, how: how.how });
  await sleep(700);

  const fromReply = await saveFromReply("Trip budget");
  row("library: Save to Library in the reply's head: not pressed, then saved, with a toast that says so",
    fromReply.before === "false" && fromReply.after === "true" && fromReply.toasts.some((t) => t === "Saved Trip budget to the Library."), fromReply);

  await send("follow the run");
  await until(() => reveal("Run board"), 20_000, "the board");
  await clickPage(`(${sectionOf("Run board")}).querySelector('[aria-label="Open in a tab"]')`, "Open the board in a tab");
  await until(() => ev(`!!(${tabSection})?.querySelector("iframe")`), 15_000, "the board in its tab").catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(lastPress)}`); });
  const tabBefore = await savePressed(tabSection);
  await clickPage(saveButton(tabSection), "Save the board to the Library from its tab");
  const tabAfter = await until(async () => ((await savePressed(tabSection)) === "true" ? "true" : null), 10_000, "the tab's button to read saved").catch(async () => savePressed(tabSection));
  row("library: Save to Library in the tab's head: not pressed, then saved", tabBefore === "false" && tabAfter === "true", { tabBefore, tabAfter, press: lastPress, toasts: await toastsNow() });
  await closeTabView();

  await openLibrary();
  const all = await libraryLabels();
  const mine = all.filter((l) => l.includes("Made by the agent"));
  row("library: each saved view is one item among the files, by its title, made by the agent",
    mine.length === 2 && mine.some((l) => l.startsWith("Trip budget, ")) && mine.some((l) => l.startsWith("Run board, ")), { all });
  await searchLibrary("budget");
  const found = await libraryLabels();
  row("library: the Library's search finds a saved view by its title", found.some((l) => l.startsWith("Trip budget, Made by the agent")) && !found.some((l) => l.startsWith("Run board, ")), { found });
  await searchLibrary("");

  const opened = await openFromLibrary("Trip budget");
  const head = await tabHead();
  row("library: opened from the Library it is drawn again as a tab, with the state it was saved with", mv.ok ? opened === v1 : null,
    { opened, v1, head, sandbox: await ev(`(${tabSection})?.querySelector("iframe")?.getAttribute("sandbox") ?? null`) });
  row("library: its head says the agent made it, and offers no second save", head?.where === "Made by the agent" && head.save === false && head.title === "Trip budget", head);
  const used = await moveStayInTab();
  const v2 = used.value;
  row("library: the saved view is used with a real click and real keys", typeof v2 === "string" && v2 !== v1, { v1, ...used });
  await sleep(1500);
  await closeTabView();
  const again = await openFromLibrary("Trip budget");
  row("library: opened again, it has the state it was left with", again === v2, { again, v2 });
  await closeTabView();

  await showSession();
  await until(async () => (await reveal("Trip budget")) && (await stays()).length >= 1, 20_000, "the reply's budget").catch(() => {});
  const reply = await stays();
  row("library: the reply's copy kept its own state", mv.ok ? reply.length === 1 && reply[0] === v1 : null, { reply, v1, v2 });
  row("library: the reply's button still reads saved", (await savePressed(sectionOf("Trip budget"))) === "true", await savePressed(sectionOf("Trip budget")));

  await api.call("sessions.delete", { id: sessionId });
  await sleep(1500);
  await openLibrary();
  const afterDelete = await openFromLibrary("Trip budget");
  row("library: after its session is deleted it is still listed, opens, and keeps its state", afterDelete === v2, { afterDelete, v2, labels: await libraryLabels() });
  await closeTabView();

  // Removed the Library's way: Delete on the item in focus, no question, a toast with Undo.
  await openLibrary();
  await until(() => ev(`!!(${libraryItem("Trip budget")})`), 10_000, "Trip budget in the Library");
  await ev(`(${libraryItem("Trip budget")}).focus(), true`);
  await input("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
  await input("Input.dispatchKeyEvent", { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
  const gone = await until(async () => (!(await ev(`!!(${libraryItem("Trip budget")})`)) ? true : null), 10_000, "the item to go").catch(() => false);
  const toasts = await toastsNow();
  // A dialog that asks, as unload-guard.ts counts one: the Library page itself is a role="dialog" overlay.
  const asked = await ev(`[...document.querySelectorAll('[aria-modal="true"], [role="alertdialog"], dialog[open]')].map((d) => d.getAttribute("aria-label") ?? d.className)`);
  row("library: Delete removes it with no question and a toast with Undo", gone && asked.length === 0 && toasts.some((t) => t.includes("Trip budget")), { gone, asked, toasts });
  await clickPage(`[...document.querySelectorAll(".toast")].find((t) => t.textContent.includes("Trip budget"))?.querySelector(".toast-action")`, "Undo");
  const back = await until(async () => ((await ev(`!!(${libraryItem("Trip budget")})`)) ? true : null), 10_000, "the item back").catch(() => false);
  const restored = back ? await openFromLibrary("Trip budget") : null;
  row("library: Undo puts it back exactly, state included", back && restored === v2, { back, restored, v2 });
  await closeTabView();
}

async function libraryHostile() {
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  // The hostile probe, saved and opened FROM the Library.
  await send("hostile view");
  const saved = await saveFromReply("Probe");
  row("libraryhostile: the probe saved from its reply", saved.after === "true", saved);
  await openLibrary();
  const from = hits.http.length, fromTcp = hits.tcp.length, fromUdp = hits.udp.length;
  const done = await openFromLibrary("Probe", async () => {
    const d = await inTabFrame(`JSON.stringify(window.__probes ?? null)`);
    if (typeof d !== "string" || !d.startsWith('{"tag":"a-"')) return null;
    const p = JSON.parse(d);
    return p.done ? p : null;
  });
  await sleep(2000);
  const got = { http: hits.http.slice(from).map((h) => h.path), tcp: hits.tcp.length - fromTcp, udp: hits.udp.length - fromUdp };
  row("libraryhostile: the probe opened from the Library hits no listener", !done?.error && got.http.length === 0 && got.tcp === 0 && got.udp === 0, { ...got, groups: done?.groups ?? done });
  const src = await tabSrc();
  const frame = (await frames()).find((f) => f.url === src);
  row("libraryhostile: its frame is served from the views listener with an opaque origin", !!frame && (frame.origin === "null" || frame.origin === "") && /\.agent-view\.localhost:\d+\/v\//.test(frame.url),
    { url: frame?.url.replace(/\/v\/.*/, "/v/…") ?? null, origin: frame?.origin ?? null, sandbox: await ev(`(${tabSection})?.querySelector("iframe")?.getAttribute("sandbox") ?? null`) });
  row("libraryhostile: the policy is in force inside the frame: fetch fails with a connect-src violation", done?.results?.fetch?.ok === false && (done?.violations ?? []).some((v) => v.directive.startsWith("connect-src")),
    { fetch: done?.results?.fetch ?? null, violations: (done?.violations ?? []).slice(0, 20) });
  await closeTabView();

  // Fill and send, after a real press in the saved view, do nothing.
  await showSession();
  await send("trip actions");
  const actions = await saveFromReply("Trip actions");
  row("libraryhostile: the controls view saved from its reply", actions.after === "true", actions);
  await openLibrary();
  await openFromLibrary("Trip actions", () => inTabFrame(`document.getElementById("send") && document.readyState === "complete" ? "ready" : null`));
  await setDraft("my draft");
  let before = await messages();
  const sendClick = await pressInTab("send");
  await settle();
  let got2 = await since(before);
  const fillClick = await pressInTab("fill");
  await sleep(800);
  const draft = await draftNow();
  const head = await tabHead();
  row("libraryhostile: send and fill from the saved view do nothing after a real press", sendClick.landed && fillClick.landed && got2.count === 0 && draft === "my draft",
    { sendClick, fillClick, ...got2, draft, now: undefined });
  row("libraryhostile: one quiet line says its controls do nothing here", typeof head?.untied === "string" && head.untied.startsWith("Saved in the Library, away from its session"), head);
  await setDraft("");
  await closeTabView();

  // Live values: the board saved from the reply is told nothing in the Library, while the session runs tests.
  await showSession();
  await send("follow the run");
  const board = await saveFromReply("Run board");
  row("libraryhostile: the board saved from its reply", board.after === "true", board);
  await openLibrary();
  await openFromLibrary("Run board", () => inTabFrame(`document.readyState === "complete" ? String(window.__told) : null`));
  await send("tests go red");
  await sleep(6000);
  const told = await inTabFrame(`JSON.stringify({ told: window.__told, live: window.__live, text: document.body.innerText.slice(0, 200) })`);
  row("libraryhostile: live values tell the saved view nothing", typeof told === "string" && JSON.parse(told).told === 0, told);
  await closeTabView();
}

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
/** The head with the button unsaved and saved, the Library in each of its layouts with the saved view among
 *  files, and the view opened from it: the default, Rosé Pine, One and Atomize (the owner's import, dark only). */
async function libraryPictures() {
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  await api.call("library.add", { profileId: (await api.call("spaces.list", {}))[0]?.profileId ?? "", paths: [scriptFile] }).catch((e) => row("librarypictures: a file added beside the view", null, String(e.message)));
  await send("plan budget");
  await until(async () => (await reveal("Trip budget")) && (await stays()).length === 1, 20_000, "the budget view");
  const looks = [["dark", "realm"], ["light", "realm"], ["dark", "rosepine"], ["light", "rosepine"], ["dark", "one"], ["light", "one"], ["dark", "atomize-color-theme"]];
  for (const [i, [face, palette]] of looks.entries()) {
    await api.call("settings.set", { key: `ui.themeName.${face}`, value: palette });
    await api.call("settings.set", { key: "ui.theme", value: face });
    await sleep(1200);
    const tag = `library-${palette === "realm" ? "default" : palette === "atomize-color-theme" ? "atomize" : palette}-${face}`;
    row(`${tag}: the ground pictures are taken on`, null, await groundForPictures());
    await showSession();
    await until(async () => (await reveal("Trip budget")) && (await stays()).length >= 1, 20_000, "the budget drawn");
    if (i === 0) await shot(`${tag}-head-unsaved`, `(${sectionOf("Trip budget")}).querySelector(".app-view-head")`);
    if (i === 0) await clickPage(saveButton(sectionOf("Trip budget")), "Save to Library");
    await until(async () => ((await savePressed(sectionOf("Trip budget"))) === "true" ? true : null), 10_000, "saved");
    await shot(`${tag}-head-saved`, `(${sectionOf("Trip budget")}).querySelector(".app-view-head")`);
    await openLibrary();
    for (const layout of ["list", "grid"]) {
      await clickPage(`document.querySelector('.library-view [aria-label="${layout === "list" ? "List" : "Grid"}"]')`, layout);
      await sleep(700);
      await shot(`${tag}-library-${layout}`, `document.querySelector(".lib-scroll")`);
    }
    await openFromLibrary("Trip budget");
    await sleep(800);
    await shot(`${tag}-opened`, tabSection);
    await closeTabView();
  }
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
}

/**
 * Reads a capture's pixels in Realm's own page: the colour at each point, as [r, g, b], at the capture's
 * own scale. For a claim about what the screen shows, which no stylesheet reading can make.
 */
const pixels = (file, points) => ev(`(async () => { const img = new Image(); img.src = "data:image/png;base64,${fs.readFileSync(file).toString("base64")}"; await img.decode();
  const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const x = c.getContext("2d"); x.drawImage(img, 0, 0);
  return ${js(points)}.map(([px, py]) => [...x.getImageData(Math.round(px * img.width), Math.round(py * img.height), 1, 1).data].slice(0, 3)); })()`);
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 3);

async function look() {
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  const views = [["look budget", "Trip budget", "stay"], ["look packing", "Packing list", "l"], ["look classes", "Trip budget, classes", "per"], ["look form", "Book the trip", "book"], ["look table", "Five days", "days"]];
  // Tall enough that the longest card ends above the prompter, so a picture holds its foot too.
  await input("Emulation.setDeviceMetricsOverride", { width: await ev("innerWidth"), height: 1700, deviceScaleFactor: 0, mobile: false });
  for (const [prompt, title, id] of views) await drawnControls(prompt, title, id);
  const codeCard = `[...document.querySelectorAll(".md-code")].find((c) => c.textContent.includes("const nights"))`;
  for (const [face, palette] of [["light", "one"], ["dark", "atomize-color-theme"]]) {
    await api.call("settings.set", { key: `ui.themeName.${face}`, value: palette });
    await api.call("settings.set", { key: "ui.theme", value: face });
    await sleep(1500);
    const tag = `look-${palette === "atomize-color-theme" ? "atomize" : palette}-${face}`;
    const faces = new Map();
    row(`${tag}: the ground pictures are taken on`, null, await groundForPictures());
    await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    for (const [, title] of views) {
      const slug = title.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "");
      await until(async () => (await reveal(title)) && (await frames(`document.readyState === "complete" ? "yes" : null`)).some((f) => f.data === "yes"), 15_000, `${title} drawn`);
      // Nothing in the window keeps a focus ring from an earlier part.
      await ev(`(() => { document.activeElement?.blur(); return true; })()`);
      await sleep(600);
      const file = await shot(`${tag}-${slug}`, sectionOf(title), 2, 72);
      if (!file) continue;
      // The head over its words, the frame's own left inset half way down (inside the frame, before its
      // content), and the card's foot: one colour, so no slab and no strip.
      const box = await ev(`(() => { const s = ${sectionOf(title)}; const r = s.getBoundingClientRect(), h = s.querySelector(".app-view-head").getBoundingClientRect();
        return { w: r.width + 16, h: r.height + 16, head: [8 + r.width / 2, 8 + 4], mid: [8 + 10, 8 + (r.height + h.bottom - r.top) / 2], foot: [8 + r.width * 0.75, 8 + r.height - 5],
          clear: s.contains(document.elementFromPoint(r.x + r.width * 0.75, r.bottom - 5)) }; })()`);
      const [head, mid, foot] = await pixels(file, ["head", "mid", "foot"].map((k) => [box[k][0] / box.w, box[k][1] / box.h]));
      row(`${tag} ${title}: the head and the body are one colour, with no slab or strip`, box.clear && near(head, mid) && near(head, foot), { head, mid, foot, footClear: box.clear });
      // Its face, read while it is drawn: a frame scrolled far off is dropped, so they are not all there at the end.
      for (const f of await frames(`document.readyState === "complete" ? JSON.stringify({ at: location.host, title: document.querySelector("h2")?.textContent ?? "", inter: document.fonts.check('14px "Inter"'),
        body: getComputedStyle(document.body).fontFamily, ground: getComputedStyle(document.documentElement).backgroundColor + " " + getComputedStyle(document.body).backgroundColor, waiting: document.documentElement.hasAttribute("data-fonts") }) : null`)) {
        try { const r = JSON.parse(f.data); faces.set(r.at, r); } catch {}
      }
    }
    await shot(`${tag}-realm-code-card`, codeCard, 2);
    const read = [...faces.values()];
    row(`${tag}: every view is set in Realm's face, on no ground of its own`, read.length >= views.length && read.every((r) => r.inter && /Inter/.test(r.body) && r.ground === "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)" && !r.waiting), read);

    // Each control under the pointer, then with the keyboard on it.
    const form = sectionOf("Book the trip");
    for (const id of ["name", "city", "budget", "notes", "ins", "r2", "sw", "more", "book", "save"]) {
      await reveal("Book the trip");
      await frames(`document.getElementById(${js(id)})?.scrollIntoView({ block: "nearest" }) ?? null`);
      const place = await until(async () => placeOf("Book the trip", id), 8000, `${id} placed`).catch(() => null);
      if (!place) { row(`${tag}: hover ${id}`, false, "not found"); continue; }
      await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: place.box.x + place.at.x, y: place.box.y + place.at.y });
      await sleep(400);
      await shot(`${tag}-hover-${id}`, form, 2);
    }
    await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    // A tall view dissolves at the end with more past it, as a list does.
    const dissolved = async (to) => {
      await frames(`document.getElementById("head") ? (scrollTo(0, ${to}), "scrolled") : null`);
      await sleep(400);
      return ev(`${form}?.querySelector("iframe")?.getAttribute("data-dissolve") ?? null`);
    };
    const foot = await dissolved(1e6), top = await dissolved(0);
    row(`${tag}: a tall view fades at the end with more past it`, foot === "start" && top === "end", { foot, top });
    // The last control hovered left the form scrolled to its foot, with its heading out of the frame.
    await frames(`document.getElementById("head")?.scrollIntoView() ?? null`);
    const into = await focusIn("Book the trip", "head", "head");
    row(`${tag}: the keyboard is in the form`, into.click, into);
    const seen = [];
    for (let i = 0; i < 16; i++) {
      await press("Tab");
      await sleep(250);
      const on = (await frames(`document.getElementById("book") ? (document.activeElement?.id || document.activeElement?.tagName || "") : null`)).map((f) => f.data).find((d) => typeof d === "string");
      if (!on || on === "BODY" || seen.includes(on)) break;
      seen.push(on);
      await shot(`${tag}-focus-${on.toLowerCase()}`, form, 2);
    }
    row(`${tag}: Tab walks every control in the form, each with its ring`, ["name", "nights", "city", "budget", "notes", "ins", "sw", "more", "book", "save"].every((id) => seen.includes(id)), seen);
  }
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  await input("Emulation.clearDeviceMetricsOverride", {});

  // The phone draws the same page (agentViews.page) in its own colours and face, 390 points wide: nothing
  // may run past that width. Drawn here in a hidden window of that width, as the phone's web view holds it.
  const PHONE = { "--bg": "rgb(255 255 255 / 1.000)", "--surface": "rgb(242 242 247 / 1.000)", "--surface-2": "rgb(229 229 234 / 1.000)", "--text": "rgb(0 0 0 / 1.000)",
    "--text-2": "rgb(60 60 67 / 0.600)", "--text-3": "rgb(60 60 67 / 0.300)", "--line": "rgb(60 60 67 / 0.290)", "--accent": "rgb(0 122 255 / 1.000)", "--accent-text": "rgb(0 122 255 / 1.000)",
    "--on-accent": "rgb(255 255 255 / 1.000)", "--red": "rgb(255 59 48 / 1.000)", "--green": "rgb(52 199 89 / 1.000)", "--orange": "rgb(255 149 0 / 1.000)",
    "--font": "-apple-system, system-ui, sans-serif", "--mono": "ui-monospace, Menlo, monospace" };
  for (const [name, html] of [["trip-budget", BUDGET], ["packing-list", GROW], ["trip-budget-classes", BUDGET_CLASSES], ["book-the-trip", FORM], ["five-days", TABLE]]) {
    const served = await api.call("agentViews.page", { html, theme: { mode: "light", variables: PHONE } });
    const file = path.join(OUT, `look-phone-390-${name}.png`);
    // `require` is the console's, gone after the first await: both modules are taken before it.
    const wide = await main(`(async () => { const { BrowserWindow } = require("electron"), fs = require("fs");
      const w = new BrowserWindow({ show: false, width: 390, height: 760, useContentSize: true, webPreferences: { sandbox: true, javascript: true } });
      try { await w.loadURL("data:text/html;base64," + ${js(Buffer.from(served.html).toString("base64"))}); await new Promise((r) => setTimeout(r, 1200));
        const m = await w.webContents.executeJavaScript("({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })");
        fs.writeFileSync(${js(file)}, (await w.webContents.capturePage()).toPNG()); return m; } finally { w.destroy(); } })()`).catch((e) => ({ error: String(e.message) }));
    for (const dir of outs.slice(1)) if (fs.existsSync(file)) fs.copyFileSync(file, path.join(dir, path.basename(file)));
    row(`phone, 390 wide: ${name} runs past no edge`, typeof wide?.scroll === "number" && wide.client >= 370 && wide.scroll <= wide.client, wide);
  }
}

const PARTS = {
  look: async () => {
    await bootAndListen();
    await section("how views look", look);
  },
  nav: navigationOneAtATime,
  views: async () => {
    await bootAndListen();
    await section("friendly", friendly);
    await section("leaving", leaving);
    await section("copy and come back", copyAndComeBack);
    await section("the setting", setting);
  },
  pictures: async () => {
    await bootAndListen();
    await section("pictures: the views they show", async () => {
      await drawnView("plan budget", "Trip budget");
      await send("broken view");
      await until(() => ev(`[...document.querySelectorAll(".md-block-reason")].some((r) => r.textContent.includes("empty"))`), 15_000, "the failure");
      await drawnView("packing list", "Packing list");
      await until(() => ev(`(() => { const s = ${sectionOf("Packing list")}; s?.scrollIntoView({ block: "center" }); return !!s?.querySelector(".agent-view-more"); })()`), 20_000, "Show all on the long view");
      // Replies under the Packing list, so it can be scrolled far enough off for its frame to go.
      for (const prompt of ["plan budget", "broken view", "plan budget", "broken view", "plan budget"]) { await send(prompt); await sleep(1500); }
      const compact = await roomOf("Packing list");
      row("a long view takes the same room drawn or scrolled away, compact", compact.same, compact);
      await reveal("Packing list");
      await ev(`(${sectionOf("Packing list")}).querySelector(".agent-view-more").click()`);
      const expanded = await roomOf("Packing list");
      row("a long view takes the same room drawn or scrolled away, after Show all", expanded.same && expanded.on.more === "Show less", expanded);
      await drawnView("leaves at once", "Leaves at once");
      const left = await until(async () => { await reveal("Leaves at once"); const n = await leftNow("Leaves at once"); return !n.frame && n.line ? n : null; }, 10_000, "the quiet line")
        .catch(async (e) => ({ timedOut: String(e.message), scroll: await scrollRecord(sectionOf("Leaves at once")), firstDraw: await firstDrawRecord("Leaves at once") }));
      row("a view that leaves before its own load ends in the quiet line", typeof left === "object" && !left.timedOut, left);
    });
    await section("pictures: scrolling up past a long view", async () => {
      const wheel = await wheelUpPast("Packing list");
      row("scrolling up by the wheel past a long view never jumps to the end", wheel.startedOff && wheel.passed && wheel.jumped === null, wheel);
      if (!wheel.startedOff) row("the long view was far off screen when the wheel started", false, wheel.start);
    });
    await section("pictures", pictures);
  },
  tab: async () => {
    // Kept, so the restart starts the app again on the same home.
    await bootAndListen({ keep: true });
    await section("tab and kept state", tabAndState);
  },
  live: async () => {
    await bootAndListen();
    await section("live values", liveFollow);
  },
  tabhostile: async () => {
    await bootAndListen();
    await section("hostile, in the tab", tabHostile);
  },
  controls: async () => {
    await bootAndListen();
    await section("controls", controls);
  },
  controlshostile: async () => {
    await bootAndListen();
    await section("controls hostile", controlsHostile);
    await section("focus taken by a view", focusSteal);
  },
  focussteal: async () => {
    await bootAndListen();
    await section("focus taken by a view", focusSteal);
  },
  controlspictures: async () => {
    await bootAndListen();
    await section("controls pictures", controlsPictures);
  },
  library: async () => {
    await bootAndListen();
    await section("views saved to the Library", libraryPart);
  },
  libraryhostile: async () => {
    await bootAndListen();
    await section("views saved to the Library, hostile", libraryHostile);
  },
  librarypictures: async () => {
    await bootAndListen();
    await section("views saved to the Library, pictures", libraryPictures);
  },
  headgrow: async () => {
    await bootAndListen();
    await section("a press on a view's head while it grows", headWhileGrowing);
  },
  hostile: async () => {
    await bootAndListen();
    await section("hostile: the budget beside it", () => drawnView("plan budget", "Trip budget"));
    await section("hostile", hostileProbes);
    await section("loop and growth", loopAndGrowth);
    await section("live values, hostile", liveHostile);
  },
};

try {
  const wanted = (process.env.LIVE_PARTS ?? "views,pictures,hostile").split(",").map((p) => p.trim()).filter(Boolean);
  for (const name of wanted) {
    if (!PARTS[name]) { row(`part ${name}`, false, `no such part; the parts are ${Object.keys(PARTS).join(", ")}`); continue; }
    await PARTS[name]();
    api?.close();
    await app?.stop().catch(() => {});
    app = null;
    api = null;
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
} finally {
  api?.close();
  await app?.stop().catch(() => {});
  http.close(); turn.close(); stun.close();
  // The net log is the answer for DNS and preconnect: a lookup leaves no hit on any listener.
  try {
    const log = fs.readFileSync(netLog, "utf8");
    const found = [...new Set(log.match(new RegExp(`[a-z0-9.-]*${PROBE_HOST.replace(/\./g, "\\.")}`, "g")) ?? [])];
    fs.copyFileSync(netLog, path.join(OUT, "netlog.json"));
    const lookups = (log.match(/HOST_RESOLVER[^"]*"/g) ?? []).length;
    const named = found.filter((h) => h !== PROBE_HOST);
    // A name in the log may only be the page's own text being logged; a lookup is a HOST_RESOLVER job for it.
    // The resolver logs a host with its scheme when Blink's DNS prefetch asks ("host":"http://name"), and
    // each DNS question it sends as "qname".
    const resolved = named.filter((h) => new RegExp(`"(host|hostname|qname)":"(https?://)?${h.replace(/\./g, "\\.")}[":/]`).test(log));
    row("net log: made-up probe hosts Chromium looked up or connected to", resolved.length === 0, { named, resolved, resolverEvents: lookups, bytes: log.length });
  } catch (e) { row("net log read", false, String(e)); }
  write();
  process.exit(process.exitCode ?? 0);
}
