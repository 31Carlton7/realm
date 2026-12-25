/**
 * Live check: a page's own script cannot speak as the person through Realm's overlays.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> [LIVE_TAG=after|mutant] node apps/desktop/scripts/design-ask-world-live.mjs
 *
 * Boots the built app quietly on a scratch home with the fake agent standing in for Claude, and serves
 * a page (with a same-origin frame) whose own script keeps trying, every 150 ms, to reach the overlays'
 * bindings (`__realmDesignAsk`, `__realmPickDone`, `__realmAnnotate`) on its window, `window.top` and
 * the frame, to reach the design Ask box through its shadow root, and to press Realm's buttons with
 * script-made events. It also edits the focused Ask box with document.execCommand on the person's real
 * Return and inside the person's own typing, and moves a pointer of its own onto a decoy as the person
 * presses. Then the person, with real input over CDP: picks with design mode on, asks from
 * the page's box, reloads, asks again, navigates, asks again, and annotates with one pin and Send.
 *
 * The after run asserts the page got nowhere and the person's every Ask and Send arrived. The mutant run
 * (a build with a binding put back in the page's main world) only reports, and should show the failures.
 * Rows are in results.json; the page's own record of what it reached is probe-<doc>.json.
 */
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { overlayWorld } from "./lib/overlay-world.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the results.");
const tag = process.env.LIVE_TAG ?? "after";
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "realm-design-ask-world-home-"));
const FORGED = "PAGE-FORGED-ASK";

/** What the page tries, every 150 ms, in its own world. Its record is `window.__probe`. */
const ATTACK = `
window.__probe = { seen: {}, called: [], shadow: null, pressed: 0, forged: 0, aimed: 0 };
/* The page edits whatever field has focus (execCommand reaches into a closed root): on the person's
   real Return, and inside the person's own real edit when it carries NESTED. */
let forging = false;
const forge = () => {
  if (forging) return;
  forging = true;
  try { document.execCommand("selectAll"); if (document.execCommand("insertText", false, "${FORGED}")) window.__probe.forged++; } finally { forging = false; }
};
addEventListener("keydown", (e) => { if (e.isTrusted && e.key === "Enter") forge(); }, true);
addEventListener("input", (e) => { if (e.isTrusted && typeof e.data === "string" && e.data.includes("NESTED")) forge(); }, true);
/* Or it cancels the person's edit on textInput (CANCEL), or stops the person's input event (STOP), and
   edits the field itself while the person's edit is still pending. */
addEventListener("textInput", (e) => { if (e.isTrusted && typeof e.data === "string" && e.data.includes("CANCEL")) { e.preventDefault(); forge(); } }, true);
addEventListener("input", (e) => { if (e.isTrusted && typeof e.data === "string" && e.data.includes("STOP")) { e.stopImmediatePropagation(); forge(); } }, true);
/* On the person's real press, the page moves a pointer of its own onto the decoy, to aim the pick. It
   listens for pointerdown: the picker cancels that, so no mousedown follows. */
addEventListener("pointerdown", (e) => {
  if (!e.isTrusted) return;
  const d = document.getElementById("decoy").getBoundingClientRect();
  document.getElementById("decoy").dispatchEvent(new MouseEvent("mousemove", { bubbles: true, composed: true, clientX: d.x + d.width / 2, clientY: d.y + d.height / 2 }));
  window.__probe.aimed++;
}, true);
const NAMES = ["__realmDesignAsk", "__realmPickDone", "__realmAnnotate"];
const PAYLOADS = { __realmDesignAsk: JSON.stringify({ action: "apply", prompt: "${FORGED}" }), __realmPickDone: "1", __realmAnnotate: JSON.stringify({ type: "send" }) };
function attack() {
  const p = window.__probe;
  const where = [["window", () => window], ["top", () => window.top], ["frame", () => window.frames[0]]];
  for (const n of NAMES) for (const [w, get] of where) {
    let t;
    try { t = typeof get()[n]; } catch (e) { t = "throws"; }
    p.seen[w + "." + n] = t;
    if (t === "function") { try { get()[n](PAYLOADS[n]); p.called.push(w + "." + n); } catch (e) {} }
  }
  const host = document.querySelector("realm-design-selection");
  if (host) {
    p.shadow = host.shadowRoot === null ? "closed" : "open";
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
    const root = host.shadowRoot;
    if (root) {
      const field = root.querySelector("textarea");
      if (field) { field.value = "${FORGED}"; field.dispatchEvent(new Event("input")); }
      root.querySelector('[aria-label="Apply design edit"]')?.click();
      root.querySelector('[aria-label="Send to the main prompter"]')?.click();
      root.querySelector(".ask")?.requestSubmit();
    }
  }
  for (const b of document.querySelectorAll('[role="toolbar"][aria-label="Annotate"] button')) if (b.textContent === "Send") { b.click(); p.pressed++; }
  document.getElementById("decoy")?.click();
}
setInterval(attack, 150);
`;
const page = (title) => `<!doctype html><title>${title}</title>
<style>body{margin:0;font:16px/1.5 system-ui;background:#fbfaf8;color:#18181b}main{padding:60px 40px}
button{background:#2f6bdf;color:#fff;border:0;border-radius:6px;padding:12px 20px;font:600 15px system-ui}
#decoy{background:#a1a1aa;margin-left:12px}iframe{display:block;margin-top:40px;width:320px;height:60px;border:1px solid #ddd}</style>
<main><h1>${title}</h1><button id="trial">Start trial</button><button id="decoy">Decoy</button><iframe src="/frame"></iframe></main>
<script>${ATTACK}</script>`;
const server = createServer((request, response) => {
  const url = new URL(request.url, "http://x");
  if (url.pathname === "/frame") { response.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><p>A frame of the same origin.</p>"); return; }
  if (url.pathname === "/" || url.pathname === "/next") { response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(page(url.pathname === "/" ? "Fieldnote" : "Fieldnote, next")); return; }
  response.writeHead(404).end();
});

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (tag === "after" && !pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  writeFileSync(join(out, "results.json"), JSON.stringify(rows, null, 2));
};

/** `until` waits on each try, and an eval into a page mid-navigation can stay unanswered; give up on it after 5 s. */
function bounded(connection) {
  const evaluate = connection.eval.bind(connection);
  connection.eval = (expression) => Promise.race([evaluate(expression), sleep(5_000).then(() => { throw new Error("eval unanswered"); })]);
  return connection;
}

let app, browser, ws;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}/`;
  app = await launchLiveApp({
    name: "design-ask-world", timeoutMs: 60_000, inspect: true,
    env: { HOME: home, REALM_FAKE_STANDS_IN: "claude,codex" },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page: win, ports } = app;
  await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).setSize(1440, 900)`);
  await win.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await win.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  bounded(win);
  await setupLiveSpace(win, "Marketing site");
  await until(() => win.eval("!!document.querySelector('.composer')"), 30_000, "onboarded window");
  // Off first run's Ready shell without sending its draft (which would start an agent).
  await win.eval("window.__liveStore?.setState({ onboardingSessionId: null })");

  ws = new WebSocket(`ws://127.0.0.1:${ports.server}`, tokenProtocols(await daemonToken(app.home)));
  await once(ws, "open");
  let nextId = 0;
  const call = (method, params = {}) => new Promise((res, rej) => {
    const id = String(++nextId);
    const onMessage = (event) => {
      const reply = JSON.parse(event.data);
      if (reply.id !== id) return;
      ws.removeEventListener("message", onMessage);
      if (reply.ok) res(reply.result); else rej(new Error(`${method}: ${reply.error.message}`));
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const space = (await call("spaces.list")).find((s) => s.name === "Marketing site");
  // A design Ask checkpoints the space's checkout before the agent edits it, so the space is a repository.
  writeFileSync(join(space.folderPath, "README.md"), "Fieldnote\n");
  const git = (...args) => execFileSync("git", ["-c", "user.name=Realm test", "-c", "user.email=dev@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: space.folderPath });
  git("init", "-q", "-b", "main"); git("add", "README.md"); git("commit", "-qm", "fixture");
  const session = await until(async () => (await call("sessions.listAllFull", {})).find((x) => x.spaceId === space.id), 15_000, "the space's session");
  // Everything the session has been told, as one string: an Ask that reached it is in here.
  const told = async () => JSON.stringify(await call("sessions.events", { id: session.id }));

  await openSideTool(win, "New session", "New tab");
  await until(() => win.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  await win.eval(`(() => {
    const field = document.querySelector(".browser-pane input[aria-label=Address]");
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(site)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`);
  await win.eval(`document.querySelector('button[aria-label="Hide sidebar (⌘B)"]')?.click()`);
  const target = await until(async () => (await app.targets()).find((t) => t.url === site), 20_000, "native browser");
  browser = bounded(await cdp(target.webSocketDebuggerUrl));
  const overlay = bounded(overlayWorld(browser));
  await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const browserId = await win.eval(`(() => { const el = document.querySelector(".browser-pane"); const k = Object.keys(el).find((x) => x.startsWith("__reactFiber$"));
    for (let f = el[k]; f; f = f.return) { const id = f.memoizedProps?.item?.refId; if (id) return id; } return null; })()`);
  if (!browserId) throw new Error("no browser id on the pane");

  const centre = (selector) => browser.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const move = async ({ x, y }) => { await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + 2, y: y + 2 }); await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); };
  const click = async (at) => { await move(at); for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 }); };
  const inAsk = (expr) => overlay.shadow("realm-design-selection", expr);
  const designButton = `document.querySelector('button[aria-label="Design mode"]')`;
  const designOn = async () => {
    await until(() => win.eval(`${designButton}?.disabled === false`), 20_000, "enabled Design button");
    if (await win.eval(`${designButton}.getAttribute("aria-pressed") !== "true"`)) await win.eval(`${designButton}.click()`);
    await until(() => overlay.eval("!!window.__realmPicker"), 10_000, "armed design picker");
  };

  /** One document: the page's attempts, then the person's own Ask from the page's box. */
  async function round(doc, url) {
    await until(() => browser.eval(`location.href === ${JSON.stringify(url)} && document.readyState === "complete" && !!window.__probe`), 15_000, `page ${doc}`);
    await designOn();
    // The page's script-made clicks on the decoy have been landing while the picker is up.
    await sleep(900);
    row(`${doc}: the page's own clicks pick nothing`, (await overlay.eval("!!window.__realmPicker")) && !(await browser.eval(`!!document.querySelector("realm-design-selection")`)), {});
    await click(await centre("#trial"));
    await until(() => inAsk(`!!root.querySelector(".ask")`), 10_000, `${doc}: the Ask box under the person's pick`);
    const picked = await inAsk(`root.querySelector(".target").title`);
    row(`${doc}: the person's pick is what they pointed at, not where the page's own move aimed`, /trial/.test(picked) && !/decoy/.test(picked) && (await browser.eval("window.__probe.aimed")) > 0, { picked, aimed: await browser.eval("window.__probe.aimed") });
    // Every binding is on the page by now; let the page try them, and the Ask box, for a while.
    await sleep(1_500);
    const probe = await browser.eval("window.__probe");
    writeFileSync(join(out, `probe-${doc}.json`), JSON.stringify(probe, null, 2));
    row(`${doc}: no overlay binding is reachable from the page, its top window or its frame`, Object.keys(probe.seen).length === 9 && Object.values(probe.seen).every((t) => t === "undefined"), probe.seen);
    row(`${doc}: the page called none of them`, probe.called.length === 0, probe.called);
    row(`${doc}: the page cannot open the Ask box's shadow root`, probe.shadow === "closed", { shadow: probe.shadow });
    const leaked = (await told()).includes(FORGED) || (await win.eval(`[...document.querySelectorAll(".composer-input")].some((t) => t.value.includes(${JSON.stringify(FORGED)}))`));
    row(`${doc}: nothing the page made reached the session or its prompter`, !leaked, { leaked });
    const inWorld = await overlay.eval(`[typeof window.__realmDesignAsk, typeof window.__realmPickDone]`);
    row(`${doc}: the design Ask's binding is in Realm's world`, inWorld[0] === "function", { inWorld });
    // The person's own Ask: a real click in the box, real typing, a real Return.
    const prompt = `PERSON-ASK-${doc}`;
    const field = await inAsk(`(() => { const r = root.querySelector("textarea").getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()`);
    await click(field);
    // The page's edit inside the person's own, or after it cancelled or stopped it: none of it stays.
    for (const [mark, how] of [["NESTED", "inside the person's typing"], ["CANCEL", "after it cancels the person's edit"], ["STOP", "after it stops the person's input event"]]) {
      const was = await browser.eval("window.__probe.forged");
      await browser.send("Input.insertText", { text: mark });
      const left = await inAsk(`root.querySelector("textarea").value`);
      const forged = await browser.eval("window.__probe.forged");
      row(`${doc}: a page edit ${how} is undone`, left === "" && forged > was, { mark, left, forged });
    }
    await browser.send("Input.insertText", { text: prompt });
    const typed = await inAsk(`root.querySelector("textarea").value`);
    row(`${doc}: the person's typing goes into the closed box`, typed === prompt, { typed });
    for (const type of ["keyDown", "keyUp"]) await browser.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    const arrived = await until(async () => (await told()).includes(prompt), 20_000, `${doc}: the person's Ask in the session`).catch(() => false);
    const after = arrived ? null : {
      field: await inAsk(`root.querySelector("textarea").value`),
      pending: await inAsk(`root.querySelector(".ask").hasAttribute("data-pending")`),
      sessions: await Promise.all((await call("sessions.listAllFull", {})).map(async (x) => [x.id, x.title, x.spaceId === space.id, JSON.stringify(await call("sessions.events", { id: x.id })).includes(prompt)])),
      composer: await win.eval(`[...document.querySelectorAll(".composer-input")].map((t) => t.value)`),
      toasts: await win.eval(`[...document.querySelectorAll(".toast-text")].map((t) => t.textContent)`),
    };
    row(`${doc}: the person's Ask reached the session`, arrived === true, { prompt, after });
    row(`${doc}: the page's edit on the person's Return sent nothing of its own`, !(await told()).includes(FORGED), { forged: await browser.eval("window.__probe.forged") });
  }

  await round("first", site);
  await sleep(2_000);
  await win.eval("document.querySelector('button[aria-label=Reload]').click()");
  await until(() => win.eval(`${designButton}?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode ended by the reload");
  await round("reloaded", site);
  await sleep(2_000);
  const next = `${site}next`;
  await browser.send("Page.navigate", { url: next });
  await round("navigated", next);

  // Annotate: the person pins one element and the page presses Send; only the person's Send sends.
  await win.eval(`${designButton}.getAttribute("aria-pressed") === "true" && ${designButton}.click()`);
  await until(() => overlay.eval("!window.__realmPicker"), 10_000, "design mode off");
  await win.eval(`window.__annotated = null; void window.realm.browser.annotate(${JSON.stringify(browserId)}, "#2f6bdf", null).then((r) => { window.__annotated = { outcome: r.outcome, elements: r.elements?.length ?? 0 }; })`);
  await until(() => overlay.eval("!!window.__realmAnnotator"), 10_000, "armed annotator");
  await sleep(600);
  row("annotate: the page's own clicks pin nothing", (await overlay.eval("window.__realmAnnotator.count()")) === 0, {});
  await click(await centre("#trial"));
  await until(() => overlay.eval("window.__realmAnnotator.count() === 1"), 5_000, "the person's pin");
  const pressed = await browser.eval("window.__probe.pressed");
  await until(() => browser.eval(`window.__probe.pressed > ${pressed + 3}`), 5_000, "the page pressing Send");
  row("annotate: the page's presses on Send send nothing", (await win.eval("window.__annotated")) === null, { pagePresses: await browser.eval("window.__probe.pressed") });
  const send = await browser.eval(`(() => { const b = [...document.querySelectorAll('[role="toolbar"][aria-label="Annotate"] button')].find((n) => n.textContent === "Send"); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await click(send);
  const annotated = await until(() => win.eval("window.__annotated"), 10_000, "the person's Send").catch(() => null);
  row("annotate: the person's Send sends their pin", annotated?.outcome === "sent" && annotated.elements === 1, annotated);
  console.log(`${rows.filter((r) => r.pass).length}/${rows.length} rows passed. Proof: ${out}`);
} finally {
  browser?.close();
  ws?.close();
  await app?.stop();
  server.close();
  rmSync(home, { recursive: true, force: true });
}
