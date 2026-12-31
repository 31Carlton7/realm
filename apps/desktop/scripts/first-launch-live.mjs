/**
 * The opening, end to end in the built app on a scratch home. Runs on a
 * GitHub Mac only (live-check.yml): the opening covers the whole screen, so it never plays on a Mac
 * someone is using. Quiet mode keeps its layer off the runner's screen too; CDP reads its page.
 *
 *   gh workflow run live-check.yml -f ref=<branch> -f script=first-launch-live.mjs
 *
 * Each part is a fresh scratch home started with REALM_OPENING=1, the switch nothing but a check sets:
 *   1. A first launch, played through: the layer opens before the window, the window shows only at the
 *      handover, the layer's last frame matches the window's first, the line settles and focus lands
 *      on Get started, which opens setup.
 *   2. The second launch of that home does not play it.
 *   3. A key in the layer jumps to the button; 4. so does a click.
 *   4b. A click before Realm is ready clears the layer at once, and the window still arrives at the button.
 *   5. Reduce Motion: no grain and no sound, and the window shows its last frame.
 *   6. Help ▸ Play the Intro plays it over the window, and leaves the window as it was.
 *
 * GitHub's Macs have Reduce Motion on and a 1x display, so the parts that play the motion ask for it
 * (REALM_OPENING_MOTION=full) and the window's page is told prefers-reduced-motion: no-preference.
 *
 * Touches only scratch folders; kills only what it started. Sends no message to any agent.
 */
import fs from "node:fs";
import path from "node:path";
import { cdp, desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT = process.env.LIVE_SHOT_DIR ?? "/tmp/realm-first-launch";
fs.mkdirSync(OUT, { recursive: true });
let failed = 0, passed = 0;
const row = (name, ok, detail) => {
  if (ok) passed++; else { failed++; process.exitCode = 1; }
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};

/** The app's page targets: the layer's (opening.html) and the window's (index.html). */
const pages = async (app) => (await app.targets()).filter((t) => t.type === "page" && t.url.startsWith("file://"));
const layerTarget = async (app) => (await pages(app)).find((t) => t.url.includes("/opening.html"));
const attach = async (t) => { const c = await cdp(t.webSocketDebuggerUrl); await c.send("Runtime.enable"); await c.send("Page.enable"); return c; };
/** The quick chat panel is the same page and is made at start-up too: it names itself, and it floats. */
const windowTarget = async (app) => {
  for (const t of (await pages(app)).filter((p) => p.url.includes("/index.html"))) {
    const c = await attach(t);
    const panel = await c.eval(`!!window.realm?.surface`).catch(() => true);
    c.close();
    if (!panel) return t;
  }
  return null;
};
/** A page's window, as main holds it. By the page's own id: a quiet run floats every window, so the level cannot tell the panel apart. */
const windowOf = (t) => `(({ BrowserWindow, webContents }) => BrowserWindow.fromWebContents(webContents.fromDevToolsTargetId(${JSON.stringify(t.id)})))(require("electron"))`;

async function launch(name, env = {}, scratch = null) {
  return launchLiveApp({
    name, inspect: true, keep: true, scratch, timeoutMs: 60_000,
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
    env: { REALM_OPENING: "1", ...env },
  });
}

const setMotion = (c, motion) => c.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: motion }] });
/** The window's page, told the motion the check wants and that it is in front. */
async function windowPage(app, motion = "no-preference") {
  const t = await until(() => windowTarget(app), 45_000, "the window's page");
  const c = await attach(t);
  // A page still loading drops it, so it is told again until the loaded page answers.
  await until(async () => {
    await setMotion(c, motion);
    return c.eval(`document.readyState === "complete" && matchMedia("(prefers-reduced-motion: ${motion})").matches`);
  }, 30_000, "the page to take the motion setting");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  return Object.assign(c, { inMain: windowOf(t) });
}

const sheet = (c) => c.eval(`(() => { const s = document.querySelector('.opening-sheet'); if (!s) return null;
  const b = s.querySelector('.opening-start'); const h = s.querySelector('.opening-line');
  return { held: s.hasAttribute('data-held'), still: s.hasAttribute('data-still'), button: !!b && !b.hasAttribute('data-waiting'),
    focused: document.activeElement === b, line: h?.textContent ?? null, mask: h ? getComputedStyle(h).webkitMaskImage : null,
    label: s.getAttribute('aria-labelledby'), hidden: [...s.querySelectorAll('canvas')].every((c) => c.getAttribute('aria-hidden') === 'true') }; })()`);

/** Two PNGs compared in a page: how many pixels differ, and by how much at most, per channel. */
async function compare(c, a, b) {
  return c.eval(`(async () => {
    const load = async (d) => { const i = new Image(); i.src = 'data:image/png;base64,' + d; await i.decode(); return i; };
    const [x, y] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
    if (x.width !== y.width || x.height !== y.height) return { size: [x.width, x.height, y.width, y.height] };
    const px = (i) => { const k = document.createElement('canvas'); k.width = i.width; k.height = i.height;
      const g = k.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; };
    const p = px(x), q = px(y);
    let differ = 0, max = 0;
    for (let i = 0; i < p.length; i += 4) {
      const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]));
      if (d > 2) differ++;
      if (d > max) max = d;
    }
    return { width: x.width, height: x.height, pixels: p.length / 4, differ, max };
  })()`);
}

const shot = async (c, name, clip) => {
  const { data } = await c.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
  return data;
};

async function getStarted(c) {
  await c.eval(`document.querySelector('.opening-start').click(), true`);
  return until(() => c.eval(`!document.querySelector('.opening-sheet')`), 5000, "the sheet to go").then(() => true, () => false);
}

/* 1 and 2: a first launch played through, then its second launch. */
async function playedThrough() {
  const started = Date.now();
  const app = await launch("first-launch", { REALM_OPENING_MOTION: "full" });
  let next = null;
  try {
    const lt = await until(() => layerTarget(app), 20_000, "the layer's page").catch(() => null);
    row("a first launch opens the layer", !!lt);
    if (!lt) return;
    const layer = await attach(lt);
    const heldEarly = await app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes("/index.html") && w.isVisible())`);
    row("Realm's window is not on screen while the layer plays", heldEarly === false, heldEarly);
    const over = await app.main.eval(`(() => { const { BrowserWindow, screen } = require("electron");
      const l = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/opening.html")); const d = screen.getPrimaryDisplay();
      return { layer: l.getBounds(), display: d.bounds, workArea: d.workArea, level: l.isAlwaysOnTop() }; })()`);
    row("the layer covers the whole display, menu bar and Dock included", ["x", "y", "width", "height"].every((k) => over.layer[k] === over.display[k]), over);
    // Midway through the rise, and while the mark holds.
    await until(() => layer.eval(`(window.__openingState?.t ?? 0) > 1500`), 10_000, "the rise");
    const rising = await layer.eval(`({ ...window.__openingState })`);
    row("grains rise from the bottom edge", rising.grains > 1000, { t: Math.round(rising.t), grains: rising.grains });
    await shot(layer, "1-rise");
    await until(() => layer.eval(`(window.__openingState?.t ?? 0) >= 3200`), 10_000, "the mark");
    await shot(layer, "1-mark");
    const win = await windowPage(app);
    // The line is stepped by hand from here, so the window's first frame is the wall alone.
    await win.eval(`localStorage.setItem("realm.openingClock", "1"), window.__openingAt = 0, true`);
    // The handover: the window shows, told it was not skipped.
    const early = await app.main.eval(`${win.inMain}.isVisible()`);
    // Told again until then: on a slow start the window can lose the motion setting while it boots, and the sheet reads it at the handover.
    const state = await until(async () => {
      await setMotion(win, "no-preference");
      return layer.eval(`window.__openingState.handedAt === null ? null : { ...window.__openingState }`);
    }, 30_000, "the handover");
    const visible = await until(() => app.main.eval(`${win.inMain}.isVisible()`), 2000, "the window to show").catch(() => false);
    row("the window shows at the handover, and not before it", !early && visible, { early, visible });
    row("the layer hands over when the burst ends, at 4.5 s or once Realm was ready", state.handedAt >= 4500 && !state.skipped,
      state && { handedAt: Math.round(state.handedAt), readyAt: Math.round(state.readyAt), rect: state.rect });
    const centred = await app.main.eval(`(() => { const a = require("electron").screen.getPrimaryDisplay().workArea; const b = ${win.inMain}.getBounds();
      return { x: Math.abs(2 * b.x + b.width - 2 * a.x - a.width), y: Math.abs(2 * b.y + b.height - 2 * a.y - a.height), window: b }; })()`);
    row("the window is centred where the mark gathered", centred.x <= 2 && centred.y <= 2, centred);
    const played = fs.existsSync(path.join(app.scratch, "userData", "opening-played"));
    row("it counts as played once handed over", played);
    // The layer's last frame against the window's first: the same wall, through the same function.
    if (state?.rect) {
      const palette = await win.eval(`(() => { const s = getComputedStyle(document.documentElement);
        const rgb = (css) => { const k = document.createElement('canvas'); k.width = k.height = 1; const g = k.getContext('2d'); g.fillStyle = css; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255); };
        return { ground: rgb(s.getPropertyValue('--canvas')), ink: rgb(s.getPropertyValue('--ink')), accent: rgb(s.getPropertyValue('--accent')), dark: document.documentElement.dataset.mode !== 'light' }; })()`);
      const wallOf = await win.eval(`(() => { const k = document.querySelector('.opening-fill'); return { w: k.width, h: k.height, cw: k.clientWidth, ch: k.clientHeight }; })()`);
      const winPng = await shot(win, "1-window-first", { x: 0, y: 0, width: wallOf.cw, height: wallOf.ch });
      // The layer's last frame, drawn again by the page it came from, at the rectangle and colours it was handed.
      await app.main.eval(`(() => { const { BrowserWindow, screen } = require("electron"); const a = screen.getPrimaryDisplay().bounds;
        const w = new BrowserWindow({ ...a, show: false, transparent: true, frame: false, focusable: false, opacity: 1 / 255, hasShadow: false });
        w.loadFile(${JSON.stringify(path.join(desktopRoot, "out/renderer/opening.html"))}, { query: { capture: "1", mode: ${JSON.stringify(palette.dark ? "dark" : "light")} } });
        w.once("ready-to-show", () => w.showInactive());
        globalThis.__checkLayer = w; return true; })()`);
      const ct = await until(async () => (await pages(app)).find((t) => t.url.includes("opening.html?capture")), 15_000, "the layer's page again");
      const cap = await attach(ct);
      await until(() => cap.eval(`document.body.dataset.ready !== undefined`), 15_000, "the capture page");
      await cap.eval(`window.__opening.ready(${JSON.stringify(state.rect)}, ${JSON.stringify(palette)}).then(() => (window.__opening.render(4500), true))`);
      await sleep(300);
      const layerPng = await shot(cap, "1-layer-last", { x: state.rect.x, y: state.rect.y, width: state.rect.w, height: state.rect.h });
      // The corners are the window's own curve in both; compare inside them.
      const inset = 20;
      const cmp = await compare(win, ...(await Promise.all([
        cap.send("Page.captureScreenshot", { format: "png", clip: { x: state.rect.x + inset, y: state.rect.y + inset, width: state.rect.w - 2 * inset, height: state.rect.h - 2 * inset, scale: 1 } }).then((r) => r.data),
        win.send("Page.captureScreenshot", { format: "png", clip: { x: inset, y: inset, width: wallOf.cw - 2 * inset, height: wallOf.ch - 2 * inset, scale: 1 } }).then((r) => r.data),
      ])));
      row("the layer's last frame is the window's first, cell for cell", cmp.pixels > 0 && cmp.differ / cmp.pixels <= 0.001, cmp);
      row("the wall fills the window's rectangle exactly", state.rect.w === wallOf.cw && state.rect.h === wallOf.ch, { rect: state.rect, wall: wallOf });
      void layerPng; void winPng;
      cap.close();
      await app.main.eval(`globalThis.__checkLayer?.destroy(), true`);
    }
    // The line settles, then Get started waits with the keyboard on it.
    await win.eval(`window.__openingAt = 600, true`);
    await sleep(300);
    const mid = await sheet(win);
    row("the line is settling out of the grain, cell rank by cell rank", mid?.mask?.startsWith("url(") && !mid.button, mid);
    await shot(win, "1-line");
    await win.eval(`window.__openingAt = 1700, true`);
    await until(async () => (await sheet(win))?.button, 5000, "the button").catch(() => {});
    const end = await sheet(win);
    row("Get started waits after the line, with focus on it", end?.button && end.focused, end);
    const ring = () => win.eval(`getComputedStyle(document.querySelector('.opening-start')).outlineStyle`);
    const quiet = await ring();
    row("VoiceOver hears the line and the button, not the show", end?.line === "Ask for anything." && end.label === "opening-line" && end.hidden, end);
    await shot(win, "1-button");
    await win.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await win.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    row("Tab stays on Get started rather than reaching setup underneath", (await sheet(win))?.focused, await win.eval(`document.activeElement?.className`));
    row("its focus ring waits for a key", quiet === "none" && await ring() !== "none", { before: quiet, after: await ring() });
    const layerGone = await until(async () => !(await layerTarget(app)), 8000, "the layer to go").then(() => true, () => false);
    row("the layer has gone once the window took over", layerGone);
    row("Get started opens Bring your work with you", await getStarted(win) && await win.eval(`document.querySelector('.onboarding[data-step="import"] h1')?.textContent === "Bring your work with you"`));
    row("the whole first launch, from start to setup", true, { seconds: Math.round((Date.now() - started) / 1000) });
    await win.eval(`localStorage.removeItem("realm.openingClock"), true`);
    win.close(); layer.close();
    // 2. The same home again.
    const scratch = app.scratch;
    await app.stop();
    next = await launch("first-launch", { REALM_OPENING_MOTION: "full" }, scratch);
    await until(() => windowTarget(next), 45_000, "the window on the second launch");
    await sleep(3000);
    row("the second launch does not play it", !(await layerTarget(next)));
    const w2 = await windowPage(next);
    row("…and its window has no sheet", !(await w2.eval(`!!document.querySelector('.opening-sheet')`)));

    // 6. Help ▸ Play the Intro, over that window. The held clock is cleared again here: the app was
    // quit too soon after part 1 cleared it for that to be sure of reaching the disk.
    await w2.eval(`localStorage.removeItem("realm.openingClock"), true`);
    const before = await w2.eval(`document.querySelector('#root').innerHTML.length`);
    await next.main.eval(`(() => { const { Menu } = require("electron"); const w = ${w2.inMain}; w.focus();
      const find = (items) => { for (const i of items) { if (i.label === "Play the Intro") return i; const s = i.submenu && find(i.submenu.items); if (s) return s; } return null; };
      find(Menu.getApplicationMenu().items).click(undefined, w); return true; })()`);
    const replayLayer = await until(() => layerTarget(next), 10_000, "the replay's layer").catch(() => null);
    row("Help ▸ Play the Intro opens the layer over the window", !!replayLayer);
    const heldSheet = await sheet(w2);
    row("…with the window's sheet drawn unseen until the handover", heldSheet?.held === true, heldSheet);
    await until(async () => (await sheet(w2))?.held === false, 20_000, "the replay's handover").catch(() => {});
    await until(async () => (await sheet(w2))?.button, 5000, "the replay's button").catch(() => {});
    const ended = await sheet(w2);
    row("…and ends on Get started", ended?.button === true, ended);
    const closed = await getStarted(w2);
    await sleep(300);
    const after = await w2.eval(`document.querySelector('#root').innerHTML.length`);
    row("…which leaves the window as it was", closed && Math.abs(after - before) < 200, { before, after });
    row("…and does not play on the next launch", fs.existsSync(path.join(scratch, "userData", "opening-played")));
    w2.close();
  } finally {
    await app.stop().catch(() => {});
    await next?.stop().catch(() => {});
  }
}

/* 3 and 4: a key or a click in the layer jumps to the button. */
async function skipped(by) {
  const app = await launch(`first-launch-skip-${by}`, { REALM_OPENING_MOTION: "full" });
  try {
    const layer = await attach(await until(() => layerTarget(app), 20_000, "the layer"));
    const win = await windowPage(app);
    // Once Realm is ready, so the skip lands on the button at once.
    await until(() => layer.eval(`window.__openingState?.readyAt != null`), 30_000, "Realm ready");
    const t = await layer.eval(`window.__openingState.t`);
    if (by === "key") {
      await layer.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
      await layer.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
    } else {
      await layer.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 40, y: 40, button: "left", clickCount: 1 });
      await layer.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 40, y: 40, button: "left", clickCount: 1 });
    }
    const at = Date.now();
    await until(async () => (await sheet(win))?.button, 3000, "the button").catch(() => {});
    const s = await sheet(win);
    row(`a ${by} in the layer jumps straight to the button`, s?.button && !s.held && s.mask === "none", { atLayerT: Math.round(t), ms: Date.now() - at, sheet: s });
    row(`…and counts as played (${by})`, fs.existsSync(path.join(app.scratch, "userData", "opening-played")));
    await shot(win, `${by === "key" ? 3 : 4}-skipped-${by}`);
    layer.close(); win.close();
  } finally {
    await app.stop().catch(() => {});
  }
}

/* 4b. A click before Realm's window is ready: the layer clears at once and the window still comes. */
async function skippedEarly() {
  const app = await launch("first-launch-skip-early", { REALM_OPENING_MOTION: "full" });
  try {
    const layer = await attach(await until(() => layerTarget(app), 20_000, "the layer"));
    await until(() => layer.eval(`(window.__openingState?.t ?? 0) > 300`), 10_000, "the rise");
    const before = await layer.eval(`({ ...window.__openingState })`);
    await shot(layer, "4b-before-click");
    await layer.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 40, y: 40, button: "left", clickCount: 1 });
    await layer.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 40, y: 40, button: "left", clickCount: 1 });
    const at = Date.now();
    row("the click lands before Realm's window is ready", before.readyAt === null, { t: Math.round(before.t), readyAt: before.readyAt });
    const going = until(async () => !(await app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes("/opening.html"))`)), 5000, "the layer to go")
      .then(() => Date.now() - at, () => null);
    // Best effort: a capture of a page that is going away never answers, so it is not waited on.
    await sleep(100);
    await Promise.race([shot(layer, "4b-100ms-after-click").catch(() => {}), going]);
    layer.close();
    const gone = await going;
    row("…and the layer window itself has gone", gone !== null && gone < 1000, { msFromClick: gone });
    const win = await windowPage(app);
    await until(async () => (await sheet(win))?.button, 45_000, "the button").catch(() => {});
    const s = await sheet(win);
    const shownAfter = Date.now() - at;
    const visible = await app.main.eval(`${win.inMain}.isVisible()`);
    row("…Realm's window still arrives, at the button", visible && s?.button && !s.held && s.mask === "none", { msFromClick: shownAfter, sheet: s });
    row("…and the layer never came back over it", !(await layerTarget(app)));
    await shot(win, "4b-window-after-early-click");
    win.close();
  } finally {
    await app.stop().catch(() => {});
  }
}

/* 5. Reduce Motion: a plain fade, no grain, no sound. */
async function stillOpening() {
  const app = await launch("first-launch-still", { REALM_OPENING_MOTION: "reduced" });
  try {
    const layer = await attach(await until(() => layerTarget(app), 20_000, "the layer"));
    await sleep(1500);
    const s = await layer.eval(`({ ...window.__openingState })`);
    row("under Reduce Motion the layer draws no grain and makes no sound", s.reduced && s.grains === 0 && s.sound === false, s);
    const win = await windowPage(app, "reduce");
    // On a first launch the sheet is never held, so the button is what says main has handed over.
    await until(async () => (await sheet(win))?.button, 30_000, "the button").catch(() => {});
    const end = await sheet(win);
    row("…and the window fades to its last frame: the line and the button at once", end?.button && end.still && end.mask === "none", end);
    await shot(win, "5-still");
    layer.close(); win.close();
  } finally {
    await app.stop().catch(() => {});
  }
}

try {
  await playedThrough();
  await skipped("key");
  await skipped("click");
  await skippedEarly();
  await stillOpening();
} catch (e) {
  row("the check ran to its end", false, String(e?.stack ?? e));
}
console.log(`\n${passed} PASS, ${failed} FAIL. Shots in ${OUT}`);
