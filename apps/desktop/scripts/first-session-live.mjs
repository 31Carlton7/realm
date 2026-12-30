/**
 * Live check for the first session after setup, on the built app and scratch homes only.
 *
 *   pnpm build && node apps/desktop/scripts/first-session-live.mjs
 *
 * Two runs, both on the import fixture home (scripts/lib/import-fixture.mjs) with Start fresh at Bring
 * your work with you, so the import starts only once the first session is up and its ask joins late:
 *   1. A folder of their own. The asks read it first; the import's pick-up joins in front without
 *      moving the prompter or taking the caret; a click fills the prompter and sends nothing. The first
 *      send folds the setup sidebar into the space's own (recorded frame by frame); after the answer,
 *      a fresh prompter has the iPhone card under the groups. Pair… opens pairing; put away, it stays
 *      away after the app is opened again.
 *   2. A folder Realm makes. The plain asks, then the pick-up joining them. Under Reduce Motion,
 *      opening Settings swaps the sidebars plainly and the typed draft and caret are still there.
 *
 * Each mix of asks and Home with the card are pictured in One light and Atomize dark at 1400x900 and
 * 900x600. Rows, pictures and frames go in LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { writeImportFixture } from "./lib/import-fixture.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-first-session-live");
fs.mkdirSync(OUT, { recursive: true });
const js = JSON.stringify;
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), js(rows, null, 2));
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

/** The owner's dark theme, as their themes folder holds it. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const SIZES = [[1400, 900], [900, 600]];
const ARGS = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
const ENV = { REALM_FAKE_STANDS_IN: "claude,codex", REALM_NO_LAYA_AUTO_INSTALL: "1" };
const PLAIN = [
  "Look around this folder and tell me what's in it.",
  "Help me plan the first thing to build here.",
  "Make a simple web page that says hello, and show it to me.",
];

async function open(name, env = {}, scratch = null) {
  const app = await launchLiveApp({ name, env: { ...ENV, ...env }, args: ARGS, keep: true, scratch, timeoutMs: 60_000 });
  const { page } = app;
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await motion(page, "no-preference");
  await size(page, 1400, 900);
  const api = rpc(app.ports.server, await until(() => daemonToken(app.home), 30_000, "daemon token"));
  await api.ready;
  return { app, page, api, ev: (expr) => page.eval(expr) };
}
/** GitHub's Macs have Reduce motion on, and a page still loading can lose the emulation, so it is set again where motion is judged. */
const motion = (page, value) => page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
const size = (page, width, height) => page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });

/** A real pointer press at the middle of the element `find` returns. */
async function click(page, find, what) {
  const box = await until(() => page.eval(`(() => { const el = ${find}; if (!el) return null;
    el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect();
    return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`), 15_000, what);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
  }
}
const button = (label) => `[...document.querySelectorAll('.onboarding button')].find((b) => b.textContent.trim().startsWith(${js(label)}))`;
const reach = (ev, id) => until(async () => (await ev(`document.querySelector('.onboarding')?.dataset.step ?? null`)) === id, 15_000, `step ${id}`);

/** The app's store, found through the React root's fiber: the harness's way to answer for the native
 *  folder dialog, which no CDP command can drive, and to open a fresh prompter. */
const STORE = `(() => {
  if (window.__liveStore) return true;
  const root = document.getElementById("root");
  const k = root && Object.keys(root).find((x) => x.startsWith("__reactContainer$"));
  if (!k) return false;
  const stack = [root[k]];
  for (let n = 0; stack.length && n < 400000; n++) {
    const f = stack.pop();
    const v = f && f.memoizedProps && f.memoizedProps.value;
    if (v && typeof v.getState === "function" && typeof v.getState().completeOnboarding === "function") { window.__liveStore = v; return true; }
    if (f && f.sibling) stack.push(f.sibling);
    if (f && f.child) stack.push(f.child);
  }
  return false; })()`;
const store = (ev) => until(() => ev(STORE), 10_000, "the store");

const asks = (ev) => ev(`[...document.querySelectorAll('[aria-label="First asks"] [data-ask]')].map((b) => b.dataset.ask)`);
const composer = `document.querySelector('.composer')`;
const box = (ev) => ev(`(() => { const r = ${composer}?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`);
const still = (a, b) => !!a && !!b && ["x", "y", "w", "h"].every((k) => Math.abs(a[k] - b[k]) <= 0.5);
const caret = (ev) => ev(`(() => { const t = ${composer}?.querySelector('textarea'); return t ? { value: t.value, start: t.selectionStart, focused: document.activeElement === t } : null; })()`);

async function faces(api, app) {
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), js(ATOMIZE));
  await api.call("settings.set", { key: "ui.themeName.light", value: "one" });
  await api.call("settings.set", { key: "ui.themeName.dark", value: "atomize-color-theme" });
}

/** One state in both faces and both sizes, for the contact sheets. */
async function picture(s, name) {
  for (const mode of ["light", "dark"]) {
    await s.api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => s.ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    for (const [w, h] of SIZES) {
      await size(s.page, w, h);
      await sleep(700);
      await s.app.screenshot(path.join(OUT, "first-session", `${name}-${mode === "light" ? "one" : "atomize"}-${w}x${h}.png`));
    }
  }
  await size(s.page, 1400, 900);
  await sleep(700); // A Mac routes a click by the size before for a moment, and it lands on nothing.
}

/** Setup from Welcome to the first session, passing Bring your work with you with Start fresh. */
async function setUp(s, name, folder = null) {
  await advanceSetup(s.page, "welcome");
  await waitForSetup(s.page, "agent");
  await click(s.page, button("Continue"), "Continue");
  await reach(s.ev, "space");
  await click(s.page, `document.querySelector('#onboarding-space-name')`, "name");
  await s.page.send("Input.insertText", { text: name });
  if (folder) {
    await store(s.ev);
    await s.ev(`window.__liveStore.setState({ pickFolder: async () => ${js(folder)} }); true`);
    await click(s.page, `[...document.querySelectorAll('.folder-field button')].find((b) => b.textContent.startsWith('Choose'))`, "Choose…");
    await until(() => s.ev(`!!document.querySelector('.folder-field .mono')`), 10_000, "the folder chosen");
  }
  await click(s.page, button("Continue"), "Continue");
  await reach(s.ev, "appearance");
  await click(s.page, button("Continue"), "Continue");
  await until(() => s.ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
  await until(async () => (await asks(s.ev)).length === 3, 10_000, "the first asks");
  await sleep(800);
}

/** Starts the import from outside the window, as Settings would, and waits for its ask to join. */
async function lateImport(s) {
  await s.api.call("import.sessions.start", {});
  await until(async () => (await asks(s.ev))[0] === "pick-up", 90_000, "the pick-up ask");
  await sleep(500);
}

const { HOME, CLAUDE, CODEX } = writeImportFixture();
const FIXTURE_ENV = { HOME, CLAUDE_CONFIG_DIR: CLAUDE, CODEX_HOME: CODEX };

/* ── 1. A folder of their own, the late pick-up, the fold, and the phone card ─────────────────── */
{
  const s = await open("first-session-folder", FIXTURE_ENV);
  const scratch = s.app.scratch;
  try {
    await faces(s.api, s.app);
    await waitForSetup(s.page, "welcome");
    await setUp(s, "Infragrid", path.join(HOME, "Documents", "Infragrid"));
    const first = await asks(s.ev);
    row("A folder of their own: reading it comes first, then two plain asks", js(first) === js(["project", PLAIN[0], PLAIN[1]]), first);
    await picture(s, "1-asks-folder");

    await s.ev(`${composer}.querySelector('textarea').focus(); true`);
    const before = { box: await box(s.ev), caret: await caret(s.ev) };
    await lateImport(s);
    const after = { box: await box(s.ev), caret: await caret(s.ev) };
    const joined = await asks(s.ev);
    row("The import's pick-up joins in front and the last ask drops", js(joined) === js(["pick-up", "project", PLAIN[0]]), joined);
    row("The prompter's box does not move when it joins", still(before.box, after.box), { before: before.box, after: after.box });
    row("The caret and the draft stay where they were", js(before.caret) === js(after.caret) && after.caret?.focused, { before: before.caret, after: after.caret });
    const detail = await s.ev(`(() => { const d = document.querySelector('[data-ask="pick-up"] .ask-detail');
      return d ? { text: d.textContent, lines: d.getClientRects().length } : null; })()`);
    row("Pick-up names the newest session in plain words on one line", !!detail?.text && detail.lines === 1 && !/[\n/\\$`]/.test(detail.text), detail);
    await picture(s, "2-asks-folder-import");

    await click(s.page, `document.querySelector('[data-ask="pick-up"]')`, "Pick up where I left off");
    await sleep(1200);
    const filled = await s.ev(`({ draft: ${composer}.querySelector('textarea').value, sent: document.querySelectorAll('.msg-user-row').length })`);
    row("A click fills the prompter with a request to read that session, and sends nothing",
      /^Pick up where I left off\. Read my session .+ \(session [\w-]+\)/.test(filled.draft) && filled.sent === 0, filled);

    // The fold, recorded frame by frame with full motion.
    await motion(s.page, "no-preference");
    await s.ev(`window.__fold = null; new MutationObserver(() => { const f = document.querySelector('.ob-fold');
      if (f && !window.__fold) window.__fold = { name: getComputedStyle(f).animationName, ms: parseFloat(getComputedStyle(f).animationDuration) * 1000 }; })
      .observe(document.body, { childList: true, subtree: true }); true`);
    const frames = path.join(OUT, "fold");
    fs.mkdirSync(frames, { recursive: true });
    let n = 0;
    s.page.on?.("Page.screencastFrame", async ({ data, sessionId }) => {
      fs.writeFileSync(path.join(frames, `frame-${String(++n).padStart(4, "0")}.jpg`), Buffer.from(data, "base64"));
      await s.page.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await s.page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
    await sleep(400);
    await click(s.page, `${composer}.querySelector('.composer-send')`, "Send");
    await until(() => s.ev(`!!document.getElementById('app-sidebar') && !document.querySelector('.ob-fold, .ob-sidebar')`), 10_000, "the space's own sidebar");
    await sleep(600);
    await s.page.send("Page.stopScreencast");
    const fold = await s.ev(`window.__fold`);
    row("The first send folds the setup sidebar away in one short move", fold?.name === "ob-fold-out" && fold.ms > 0 && fold.ms <= 400, fold);
    row("The space's own sidebar is there after it", await s.ev(`!!document.getElementById('app-sidebar') && !document.querySelector('.onboarding-ready-shell')`), true);
    row("The fold is recorded", n > 0 || !s.page.on, { frames: n });

    await store(s.ev);
    await until(() => s.ev(`window.__liveStore.getState().phoneCard?.at === "due"`), 60_000, "the first answer");
    row("No card over the session itself", await s.ev(`!document.querySelector('.phone-card')`), true);
    await s.ev(`window.__liveStore.getState().newSessionInstant().then(() => true)`);
    await until(() => s.ev(`!!document.querySelector('.phone-card')`), 15_000, "the phone card");
    const placed = await s.ev(`(() => { const c = document.querySelector('.phone-card'); return { last: c.parentElement.lastElementChild === c,
      groups: c.parentElement.querySelectorAll('.home-group').length, dialog: !!c.closest('dialog'), buttons: c.querySelectorAll('button').length,
      fill: getComputedStyle(c).backgroundColor, shadow: getComputedStyle(c).boxShadow }; })()`);
    row("After the first answer, Home has the card under the groups, not a pop-up", placed.last && !placed.dialog && placed.buttons === 2, placed);
    row("The card is a solid fill with no shadow", !/rgba\(.*,\s*0?\.\d+\)|transparent/.test(placed.fill) && placed.shadow === "none", placed);
    await sleep(500);
    await picture(s, "3-home-card");

    const pairButton = `[...document.querySelectorAll('.phone-card button')].find((b) => b.textContent.startsWith('Pair'))`;
    const under = await s.ev(`(() => { const r = ${pairButton}.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return e ? e.tagName.toLowerCase() + "." + [...e.classList].join(".") + " " + (e.textContent ?? "").trim().slice(0, 20) : null; })()`);
    await click(s.page, pairButton, "Pair…");
    const pairing = await until(() => s.ev(`document.querySelector('dialog.ob-dialog[open]')?.getAttribute('aria-label') ?? null`), 15_000, "pairing").catch(() => null);
    row("Pair… opens the pairing that already exists", !!pairing, pairing ?? { under, dialog: await s.ev(`document.querySelector('dialog.ob-dialog')?.outerHTML.slice(0, 120) ?? null`) });
    if (pairing) {
      await sleep(500);
      await picture(s, "4-pairing");
      await s.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await s.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await until(() => s.ev(`!document.querySelector('dialog.ob-dialog[open]')`), 5_000, "pairing closed");
      await sleep(300);
      row("Escape closes pairing, and without a phone the card stays", await s.ev(`!!document.querySelector('.phone-card')`), true);
    }

    await click(s.page, `document.querySelector('.phone-card-close')`, "Don’t show again");
    await until(() => s.ev(`!document.querySelector('.phone-card')`), 5_000, "the card put away");
    const kept = (await s.api.call("settings.get", { key: "ui.phoneCard" })).value;
    const done = (typeof kept === "string" ? JSON.parse(kept) : kept)?.at === "done";
    row("Put away, the card goes and the app remembers", done, kept);

    await s.app.stop();
    const again = await open("first-session-folder", FIXTURE_ENV, scratch);
    Object.assign(s, again);
    await until(() => s.ev(`!!document.querySelector('.composer textarea')`), 30_000, "the app again");
    await store(s.ev);
    await s.ev(`window.__liveStore.getState().newSessionInstant().then(() => true)`);
    await until(() => s.ev(`!!document.querySelector('.home-groups, [aria-label="Recent"]') || !!document.querySelector('.composer textarea')`), 15_000, "Home");
    await sleep(1500);
    row("Opened again, the card stays away", await s.ev(`!document.querySelector('.phone-card')`), true);
  } finally {
    await s.app.stop().catch(() => {});
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/* ── 2. A folder Realm makes, then Settings under Reduce Motion ───────────────────────────────── */
{
  const s = await open("first-session-made", FIXTURE_ENV);
  const scratch = s.app.scratch;
  try {
    await faces(s.api, s.app);
    await waitForSetup(s.page, "welcome");
    await setUp(s, "Notes");
    const plain = await asks(s.ev);
    row("A folder Realm makes: the three plain asks", js(plain) === js(PLAIN), plain);
    await picture(s, "0-asks-plain");
    await lateImport(s);
    const joined = await asks(s.ev);
    row("The pick-up joins the plain asks in front", js(joined) === js(["pick-up", PLAIN[0], PLAIN[1]]), joined);
    await picture(s, "2-asks-import");

    await s.ev(`(() => { const t = ${composer}.querySelector('textarea'); t.focus(); t.select(); return true; })()`);
    await s.page.send("Input.insertText", { text: "Sort my notes by topic" });
    await s.ev(`(() => { const t = ${composer}.querySelector('textarea'); t.setSelectionRange(4, 4); return true; })()`);
    const before = await caret(s.ev);

    await motion(s.page, "reduce");
    await s.ev(`window.__fold = false; new MutationObserver(() => { if (document.querySelector('.ob-fold')) window.__fold = true; })
      .observe(document.body, { childList: true, subtree: true }); true`);
    await store(s.ev);
    await s.ev(`window.__liveStore.getState().openSettingsPage(); true`);
    await until(() => s.ev(`!!document.getElementById('app-sidebar') && !document.querySelector('.ob-sidebar')`), 10_000, "the space's own sidebar");
    row("Under Reduce Motion, going elsewhere swaps the sidebars plainly", (await s.ev(`window.__fold`)) === false, await s.ev(`window.__fold`));
    await s.ev(`window.__liveStore.getState().goHome().then(() => true)`);
    await until(() => s.ev(`!!${composer}?.querySelector('textarea')`), 10_000, "the session again");
    await s.ev(`${composer}.querySelector('textarea').focus(); true`);
    const after = await caret(s.ev);
    row("Back from Settings, the typed draft and the caret are still there", after?.value === "Sort my notes by topic" && after.start === before.start, { before, after });
    row("No first session was sent", await s.ev(`document.querySelectorAll('.msg-user-row').length === 0`), true);
  } finally {
    await s.app.stop().catch(() => {});
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const failed = rows.filter((r) => !r.pass).length;
console.log(`${rows.length - failed} PASS, ${failed} FAIL`);
