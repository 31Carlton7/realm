/**
 * Live check: an agent driving a browser pane never takes the keyboard from the person typing in the
 * prompter, and the person's own moves into a page still take it (run with:
 * pnpm build && node apps/desktop/scripts/agent-browser-focus-live.mjs).
 *
 * The BUILT app on a scratch home, quiet, with the scripted agent only (`agentKind: "fake"`; the
 * onboarding session, which takes a real engine, is deleted before a key is pressed). One session,
 * "Worker", is open with its prompter focused. A typist in Electron main presses a letter every
 * TYPE_MS into whatever holds the keyboard, as the person's keyboard would. Meanwhile the Worker's
 * scripted agent calls the realm-browser tools for real, through its gateway, on a fixture site at
 * 127.0.0.1: open a pane, snapshot, type into a field (keys and insertText), press Tab and Meta+f,
 * scroll, right-click a link, click a link that navigates, navigate, click a button that opens a popup
 * window and a link that opens a tab, open a second pane, bring the first back with pane_show, and
 * walk with browser_do.
 *
 * Where the keyboard is, is watched every time it could move:
 *   - every `webContents.focus()` main calls, with its stack (quiet mode records these instead of
 *     letting AppKit move the keyboard, so this is what would move it in the real app);
 *   - the window main makes key (quiet mode's `getFocusedWindow`): a popup shown over Realm;
 *   - the renderer's `document.activeElement`, on every focusin/focusout;
 *   - native menus quiet mode logged instead of opening (an agent's right-click);
 *   - Chromium's own focus state for each page (the prototype's `isFocused`, which quiet mode
 *     shadows), printed as INFO. A quiet window is never key, so Chromium never reports a page in it
 *     focused; what it does report is the page it makes for a new tab, before Realm has put it in a
 *     view, and Realm's `setVisible(false)` blurs that before the view joins the window.
 * The typist follows the first two, so a steal shows as letters missing from the prompter.
 *
 * What quiet mode cannot show is Electron focusing a view's page when a navigation in it commits
 * (`SetInitialFocus`, `focusOnNavigation` in browser-pane.ts): that needs a key window. Electron's own
 * spec for the flag shows it on one (electron/electron#49425, spec/api-web-contents-view-spec.ts).
 *
 * Then the person: they press Return in the pane's address bar, and the page takes the keyboard; they
 * click the page's popup button, and the popup comes up key. Last, with the person in that page, the
 * agent clicks the same button: its popup comes up behind, and the keyboard stays in the page.
 *
 * Writes moves.json, results.json and a screenshot to .verify/agent-browser-focus-live. Touches only
 * its scratch home; browses nothing but its own 127.0.0.1 fixture; nothing is billed.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const out = process.env.LIVE_OUT ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), "../.verify/agent-browser-focus-live");
const TYPE_MS = 40;
const results = [];
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  results.push({ name, pass: !!cond, ...(detail !== undefined ? { detail } : {}) });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

function rpc(port, token, onEvent) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    else if (msg.event) onEvent(msg.event, msg.payload);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/* ---------------------------------- the fixture site ---------------------------------- */

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px/1.5 -apple-system,sans-serif;margin:0;padding:16px 24px} .tall{height:2400px}</style></head><body>${body}</body></html>`;
const ROUTES = {
  "/form": () => page("Form — Fixture", `<h1>Form</h1>
    <label>Name <input id="name" name="name"></label>
    <label>Notes <textarea id="notes" name="notes"></textarea></label>
    <p><a href="/two">Next page</a></p>
    <p><a href="/two?tab" target="_blank">New tab</a></p>
    <p><button id="pop" onclick="window.open('/popup', 'pop' + Date.now(), 'width=420,height=320')">Open popup</button></p>
    <div class="tall"></div>`),
  "/two": () => page("Two — Fixture", `<h1>Two</h1><p><a href="/form">Back to the form</a></p><p><a href="/three">Three</a></p>`),
  "/three": () => page("Three — Fixture", `<h1>Three</h1><p>The end of the walk.</p>`),
  "/popup": () => page("Popup — Fixture", `<h1>Popup</h1><input id="in" autofocus>`),
};
function startSite(port) {
  const server = http.createServer((req, res) => {
    const body = ROUTES[new URL(req.url, "http://127.0.0.1").pathname]?.();
    res.writeHead(body ? 200 : 404, { "content-type": "text/html", "cache-control": "no-store" });
    res.end(body ?? page("Not found", "<h1>Not found</h1>"));
  });
  return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", () => resolve(server)); });
}

/* ---------------------------------- the agent's script ---------------------------------- */

// Each step is one turn: the message names it, and ends with the tool's arguments.
const call = (on, tool) => ({ on, emit: [{ kind: "call", tool, input: {}, argsFromMessage: true }] });
const SCRIPT = [
  call("@@open", "realm-browser__browser_open"),
  call("@@snap", "realm-browser__browser_snapshot"),
  call("@@act", "realm-browser__browser_act"),
  call("@@nav", "realm-browser__browser_navigate"),
  call("@@do", "realm-browser__browser_do"),
  call("@@show", "realm-workspace__pane_show"),
  call("@@list", "realm-browser__browser_list"),
];

/* ---------------------------------- main's watch and typist ---------------------------------- */

/** Installed in Electron main: wraps every webContents' `focus` (quiet mode's recorder) to log who
 *  asked, logs the key window, and types a letter every TYPE_MS into the keyboard's holder. */
const WATCH = `(() => {
  const { app, BrowserWindow, webContents } = require("electron");
  const win = BrowserWindow.getAllWindows().find((w) => w.isResizable());
  const w = globalThis.__focusWatch = { log: [], typed: "", owner: win.webContents, ownerWin: win, step: "setup", timer: null };
  const name = (wc) => wc === win.webContents ? "window" : (wc.getURL() || "blank").slice(0, 80) + " #" + wc.id;
  const wrap = (wc) => {
    if (wc.__watched) return;
    wc.__watched = true;
    const focus = wc.focus;
    wc.focus = function () {
      w.log.push({ t: Date.now(), step: w.step, kind: "wc.focus", to: name(wc), stack: new Error().stack.split("\\n").slice(2, 9).map((s) => s.trim()) });
      w.owner = wc;
      return focus.apply(this, arguments);
    };
  };
  for (const wc of webContents.getAllWebContents()) wrap(wc);
  app.on("browser-window-created", (_e, bw) => w.log.push({ t: Date.now(), step: w.step, kind: "window created", to: "#" + bw.id }));
  app.on("web-contents-created", (_e, wc) => wrap(wc));
  let key = BrowserWindow.getFocusedWindow();
  const keyPoll = setInterval(() => {
    const now = BrowserWindow.getFocusedWindow();
    if (now === key) return;
    w.log.push({ t: Date.now(), step: w.step, kind: "key window", to: now ? (now === win ? "Realm window" : (now.webContents.getURL() || "blank")) : null });
    key = now;
    if (now) { w.owner = now === win ? win.webContents : now.webContents; }
  }, 5);
  // Chromium's own answer: quiet mode shadows \`isFocused\` on each webContents with its recorder.
  const real = (wc) => { try { return Object.getPrototypeOf(wc).isFocused.call(wc); } catch { return false; } };
  const had = new Map(webContents.getAllWebContents().map((wc) => [wc.id, real(wc)]));
  w.initial = webContents.getAllWebContents().map((wc) => name(wc) + "=" + real(wc));
  let windows = BrowserWindow.getAllWindows().length;
  const realPoll = setInterval(() => {
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed()) continue;
      const now = real(wc);
      if (now === (had.get(wc.id) ?? false)) continue;
      had.set(wc.id, now);
      w.log.push({ t: Date.now(), step: w.step, kind: now ? "real focus" : "real blur", to: name(wc) });
    }
    const count = BrowserWindow.getAllWindows().length;
    if (count !== windows) { w.log.push({ t: Date.now(), step: w.step, kind: "windows", to: String(count) }); windows = count; }
  }, 5);
  const letters = "abcdefghijklmnopqrstuvwxyz";
  let n = 0;
  w.start = () => { w.timer = setInterval(() => {
    const ch = letters[n++ % letters.length];
    const wc = w.owner;
    if (!wc || wc.isDestroyed()) return;
    w.typed += ch;
    wc.sendInputEvent({ type: "keyDown", keyCode: ch });
    wc.sendInputEvent({ type: "char", keyCode: ch });
    wc.sendInputEvent({ type: "keyUp", keyCode: ch });
  }, ${TYPE_MS}); };
  w.stop = () => { clearInterval(w.timer); clearInterval(keyPoll); clearInterval(realPoll); };
  return true;
})()`;

/* ---------------------------------- the run ---------------------------------- */

fs.mkdirSync(out, { recursive: true });
const scriptDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-agent-browser-focus-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js(SCRIPT));
const sitePort = await freePort();
const site = await startSite(sitePort);
const SITE = `http://127.0.0.1:${sitePort}`;
const app = await launchLiveApp({
  name: "agent-browser-focus",
  inspect: true,
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
});
let api = null;
const steps = [];
try {
  const ev = (expr) => app.page.eval(expr);
  await app.main.eval(`(() => { const { BrowserWindow } = require("electron"); BrowserWindow.getAllWindows().find((w) => w.isResizable()).setContentSize(1500, 900); return true; })()`);
  await setupLiveSpace(app.page, "Focus");
  let workerId = null;
  api = rpc(app.ports.server, await daemonToken(app.home), (event, payload) => {
    if (event !== "session.event" || payload.sessionId !== workerId || payload.event?.type !== "permission_request") return;
    void api.call("sessions.respondPermission", { id: workerId, requestId: payload.event.payload.requestId, decision: "allow" }).catch(() => {});
  });
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  // The onboarding session runs a real engine: it goes before a key is pressed, so none can reach it.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) {
    if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  }
  const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Worker" });
  workerId = made.session.id;
  const kinds = (await api.call("sessions.list", { spaceId: space.id })).map((s) => s.agentKind);
  if (!kinds.every((k) => k === "fake")) throw new Error(`a real engine is in the space (${kinds}); not typing`);

  const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  await until(() => ev(`!!${STORE}`), 15_000, "the store");
  await until(() => ev(`!!document.querySelector('.sb-row[data-session=${js(workerId)}]')`), 20_000, "the Worker's row");
  await ev(`(async () => { await ${STORE}.getState().openItem(${js(made.itemId)}); return true; })()`);
  const prompter = `[...document.querySelectorAll('.panehost textarea.composer-input')].find((t) => t.closest('.panehost').innerText.includes('Worker'))`;
  await until(() => ev(`!!(${prompter})`), 15_000, "the Worker's prompter");
  await ev(`(() => { const t = ${prompter}; t.setAttribute('data-live-prompter', ''); t.focus(); return true; })()`);
  const P = `document.querySelector('textarea[data-live-prompter]')`;
  // The renderer's side: every focus move inside the window's page.
  await ev(`(() => {
    const log = window.__focusLog = [];
    const desc = (el) => !el ? null : el === document.body ? "body" : el.matches('[data-live-prompter]') ? "prompter" : (el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(" ").join(".") : "") + (el.getAttribute("aria-label") ? "[" + el.getAttribute("aria-label") + "]" : ""));
    document.addEventListener("focusin", (e) => log.push({ t: Date.now(), kind: "focusin", to: desc(e.target) }), true);
    document.addEventListener("focusout", (e) => log.push({ t: Date.now(), kind: "focusout", from: desc(e.target), to: desc(e.relatedTarget) }), true);
    return true; })()`);
  check("the prompter has the focus before anything runs", await ev(`document.activeElement === ${P}`));

  await app.main.eval(WATCH);
  await app.main.eval(`globalThis.__focusWatch.start()`);
  await sleep(600);
  const early = await ev(`${P}.value`);
  check("the typist's letters land in the prompter", early.length > 5, early);

  const events = async () => (await api.call("sessions.events", { id: workerId, afterSeq: 0, limit: 5000 })).map((e) => e.event);
  let seenResults = 0;
  /** One turn of the Worker: the tool's answer text. */
  const turn = async (label, tag, args) => {
    await app.main.eval(`globalThis.__focusWatch.step = ${js(label)}`);
    const t0 = Date.now();
    await api.call("sessions.send", { id: workerId, text: `${tag} ${js(args)}`, attachments: [], mentions: [] });
    const r = await until(async () => {
      const got = (await events()).filter((e) => e.type === "tool_result");
      return got.length > seenResults ? got[seenResults] : null;
    }, 60_000, `the answer to ${label}`);
    seenResults++;
    await until(async () => (await api.call("sessions.get", { id: workerId })).status === "idle", 20_000, `${label} settles`);
    // Long enough for anything the step set off (a load, a shown pane, a popup) to land.
    await sleep(900);
    const text = String(r.payload.content);
    steps.push({ label, t0, t1: Date.now(), isError: r.payload.isError, answer: text.slice(0, 200) });
    console.log(`INFO ${label}: ${r.payload.isError ? "ERROR " : ""}${text.slice(0, 140).replace(/\n/g, " ")}`);
    return text;
  };
  const refOf = (snap, name, role) => {
    for (const line of snap.split("\n").flatMap((l) => l.replace(/^\{offscreen\} /, "").split(/ · (?=\[ref=\d+\])/))) {
      const m = /^\[ref=(\d+)\] (\S+)(?: "(.*?)")?/.exec(line);
      if (m && (m[3] ?? "").trim().toLowerCase() === name.toLowerCase() && (!role || m[2] === role)) return Number(m[1]);
    }
    return null;
  };

  const opened = await turn("browser_open", "@@open", { url: `${SITE}/form` });
  const browserId = /pane (\S+) at/.exec(opened)?.[1];
  if (!browserId) throw new Error(`browser_open opened no pane: ${opened}`);
  let snap = await turn("browser_snapshot", "@@snap", { browserId });
  const nameRef = refOf(snap, "Name", "textbox");
  const notesRef = refOf(snap, "Notes", "textbox");
  await turn("act type (keys)", "@@act", { browserId, action: { kind: "type", ref: nameRef, text: "Ada Lovelace" } });
  await turn("act type (insertText)", "@@act", { browserId, action: { kind: "type", ref: notesRef, text: "Hello there", method: "insertText" } });
  await turn("act key Tab", "@@act", { browserId, action: { kind: "key", key: "Tab" } });
  // Realm's own chord in a page, pressed by the agent: the page's key, not Realm's find field.
  await turn("act key Meta+f", "@@act", { browserId, action: { kind: "key", key: "Meta+f" } });
  await turn("act scroll", "@@act", { browserId, action: { kind: "scroll", deltaY: -400 } });
  await turn("act scroll back", "@@act", { browserId, action: { kind: "scroll", deltaY: 2000 } });
  snap = await turn("browser_snapshot 2", "@@snap", { browserId });
  // A native menu over the page would take the keys: an agent's right-click opens none.
  await turn("act right-click", "@@act", { browserId, action: { kind: "click", ref: refOf(snap, "Next page", "link"), button: "right" } });
  await turn("act click (navigates)", "@@act", { browserId, action: { kind: "click", ref: refOf(snap, "Next page", "link") } });
  await turn("browser_navigate", "@@nav", { browserId, url: `${SITE}/form` });
  snap = await turn("browser_snapshot 3", "@@snap", { browserId });
  await turn("act click (popup)", "@@act", { browserId, action: { kind: "click", ref: refOf(snap, "Open popup", "button") } });
  // Last of the clicks: the tab it opens goes in front, and the pane's first page behind it.
  const tabbed = await turn("act click (new tab)", "@@act", { browserId, action: { kind: "click", ref: refOf(snap, "New tab", "link") } });
  const second = await turn("browser_open 2", "@@open", { url: `${SITE}/two` });
  const secondId = /pane (\S+) at/.exec(second)?.[1];
  await turn("pane_show first", "@@show", { browserId });
  await turn("browser_do", "@@do", { browserId: secondId ?? browserId, intent: "walk to three", path: ["Three"] });

  await app.main.eval(`globalThis.__focusWatch.stop()`);
  await sleep(300);
  const watch = JSON.parse(await app.main.eval(`JSON.stringify({ initial: globalThis.__focusWatch.initial, log: globalThis.__focusWatch.log, typed: globalThis.__focusWatch.typed })`));
  const renderer = await ev(`window.__focusLog`);
  const value = await ev(`${P}.value`);
  const stepAt = (t) => steps.find((s) => t >= s.t0 && t <= s.t1)?.label ?? "between steps";
  const moves = [...watch.log.map((e) => ({ ...e, side: "main" })), ...renderer.map((e) => ({ ...e, side: "renderer", step: stepAt(e.t) }))].sort((a, b) => a.t - b.t);
  for (const m of moves) console.log(`MOVE ${m.side} [${m.step}] ${m.kind} ${m.from ? `${m.from} -> ` : ""}${m.to}${m.stack ? `\n    ${m.stack.join("\n    ")}` : ""}`);

  check("every agent step answered without an error", steps.every((s) => !s.isError), steps.filter((s) => s.isError));
  // Without these the checks below would pass on a click that opened nothing.
  check("the agent's click opened a popup window", watch.log.some((e) => e.kind === "window created" && e.step === "act click (popup)"));
  check("the agent's click opened a tab", tabbed.includes("opened a new tab"), tabbed.slice(0, 160));
  check("main focused no webContents but the window's own", watch.log.filter((e) => e.kind === "wc.focus" && e.to !== "window").length === 0, watch.log.filter((e) => e.kind === "wc.focus").map((e) => ({ step: e.step, to: e.to })));
  console.log(`INFO Chromium's own focus moves (see the header): ${js(watch.log.filter((e) => e.kind.startsWith("real")).map((e) => ({ step: e.step, kind: e.kind, to: e.to })))}`);
  const menus = fs.readFileSync(path.join(app.scratch, "electron.log"), "utf8").split("\n").filter((l) => l.startsWith("[quiet-windows] context menu"));
  check("no native menu opened over the page", menus.length === 0, menus);
  check("no other window became key", watch.log.filter((e) => e.kind === "key window" && e.to !== "Realm window").length === 0, watch.log.filter((e) => e.kind === "key window"));
  check("the focus never left the prompter in the window's page", renderer.filter((e) => e.kind === "focusout").length === 0, renderer);
  check("the prompter has the focus at the end", await ev(`document.activeElement === ${P}`));
  check("every letter typed is in the prompter, in order", value === watch.typed, { typed: watch.typed.length, landed: value.length, lost: watch.typed.length - value.length });

  fs.writeFileSync(path.join(out, "moves.json"), JSON.stringify({ steps, moves, typed: watch.typed, landed: value }, null, 2));
  const shot = path.join(out, "after-agent-steps.png");
  await app.screenshot(shot);
  console.log(`shot ${shot}`);

  /* The person: Return in the address bar of the pane on screen takes the keyboard into its page. */
  await app.main.eval(`(() => { const w = globalThis.__focusWatch; w.log = []; w.step = "person: address bar"; return true; })()`);
  const typedUrl = `${SITE}/form?person`;
  const submitted = await ev(`(() => {
    const input = [...document.querySelectorAll('.browser-address input')].find((i) => i.offsetParent !== null);
    if (!input) return false;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(typedUrl)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.closest("form").requestSubmit();
    return true; })()`);
  await sleep(1500);
  const addressBar = JSON.parse(await app.main.eval(`JSON.stringify(globalThis.__focusWatch.log.filter((e) => e.kind === "wc.focus").map((e) => e.to))`));
  check("the person's Return in the address bar hands the keyboard to the page", submitted && addressBar.length === 1 && addressBar[0] !== "window", { submitted, focused: addressBar });

  /* The person clicks the popup button in the page they are in: the popup comes up key. */
  await app.main.eval(`globalThis.__focusWatch.step = "person: popup"`);
  const personPopup = JSON.parse(await app.main.eval(`(async () => {
    const { BrowserWindow } = require("electron");
    const page = globalThis.__focusWatch.owner;
    const box = await page.executeJavaScript("(() => { const r = document.getElementById('pop').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()");
    const at = { x: Math.round(box[0]), y: Math.round(box[1]) };
    page.sendInputEvent({ type: "mouseDown", ...at, button: "left", clickCount: 1 });
    page.sendInputEvent({ type: "mouseUp", ...at, button: "left", clickCount: 1 });
    await new Promise((r) => setTimeout(r, 1500));
    const key = BrowserWindow.getFocusedWindow();
    return JSON.stringify({ page: page.getURL(), key: key ? key.webContents.getURL() : null });
  })()`));
  check("the person's own popup comes up key", personPopup.key?.startsWith(`${SITE}/popup`), personPopup);

  /* The person is typing in that page when the agent clicks its popup button: the popup still comes
     up behind, since the press was the agent's (\`UserActivation.personPressed\`), not the page's
     keyboard alone. */
  // The person's popup is closed and they are back in the page, in Realm's window.
  await app.main.eval(`(() => { const { BrowserWindow } = require("electron"); const w = globalThis.__focusWatch; w.step = "agent: popup in the person's page";
    for (const bw of BrowserWindow.getAllWindows()) if (bw.webContents.getURL().includes("/popup")) bw.close();
    BrowserWindow.getAllWindows().find((b) => b.isResizable() && !b.getParentWindow()).focus();
    w.owner.focus(); w.owner.executeJavaScript("document.getElementById('notes').focus()"); w.log = []; return true; })()`);
  const listed = await turn("browser_list", "@@list", {});
  const personsPane = /([0-9A-HJKMNP-TV-Z]{26})[^\n]*form\?person/.exec(listed)?.[1];
  const personSnap = await turn("browser_snapshot (person's page)", "@@snap", { browserId: personsPane });
  await turn("act click (popup, person's page)", "@@act", { browserId: personsPane, action: { kind: "click", ref: refOf(personSnap, "Open popup", "button") } });
  const agentInPersons = JSON.parse(await app.main.eval(`(() => { const { BrowserWindow, webContents } = require("electron"); const w = globalThis.__focusWatch;
    const key = BrowserWindow.getFocusedWindow();
    return JSON.stringify({ opened: w.log.filter((e) => e.kind === "window created").length, key: key ? key.webContents.getURL() : null,
      keyboard: webContents.getFocusedWebContents()?.getURL() ?? null }); })()`));
  check("an agent's popup from the page the person is typing in leaves them the keyboard",
    !!personsPane && agentInPersons.opened === 1 && !agentInPersons.key?.includes("/popup") && agentInPersons.keyboard?.includes("form?person"), { personsPane, ...agentInPersons });
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  console.error(`scratch: ${app.scratch}`);
  try { await app.screenshot(path.join(out, "failure.png")); } catch { /* the window may be gone */ }
} finally {
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ at: new Date().toISOString(), results, steps }, null, 2));
  api?.close();
  await app.stop();
  site.closeAllConnections();
  await new Promise((r) => site.close(() => r()));
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
