/**
 * Live check and captures for a Library row's press (run with: pnpm build && node
 * apps/desktop/scripts/library-press-live.mjs).
 *
 * The Library section of the Documents home, in One light and Rosé Pine dark, as a list and as a grid.
 * On the first row: a pointer held down on it, then let go, and Space held on it while it has keyboard
 * focus, then let go. Each reads the row's computed background before, mid-press and after, the
 * transitions the row starts on the press and on the release, and crops the row mid-press and after.
 * The click a release ends in is caught before the page sees it, so the row stays on screen.
 *
 * Then a trace of the press itself, on the row and on a button outside the Library (the List toggle,
 * let go off it), sums the elements Chromium restyled for each.
 *
 * The check passes when every press fills the row and every release lets go of it. Whether the fill
 * and its fade are unchanged is read by comparing results.json across two runs.
 *
 * Quiet window, scratch REALM_HOME and HOME, scripted agent, nothing billed. Shots and results.json go
 * to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-library-press-live");
fs.mkdirSync(OUT, { recursive: true });
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;
const ROW = `${PANE}?.querySelector('section[aria-label=Library] [data-entry]')`;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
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

const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-library-press-"));
const app = await launchLiveApp({ name: "library-press", inspect: true, args: UNTHROTTLED, env: { REALM_HTML_MENUS: "1", HOME: scratchHome } });
const page = app.page;
const ev = (expr) => page.eval(expr);
const settle = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
};
const mouse = (type, at) => page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
const space = (type) => page.send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32, autoRepeat: type === "rawKeyDown" });
/** The row's background now, and the transitions running on it. */
const read = () => ev(`(() => { const r = ${ROW}; return { background: getComputedStyle(r).backgroundColor, pressed: r.hasAttribute('data-pressed'),
  transitions: r.getAnimations().map((a) => ({ property: a.transitionProperty, duration: a.effect.getTiming().duration, easing: a.effect.getTiming().easing })) }; })()`);
const crop = async (name) => {
  const box = await ev(`(() => { const r = ${ROW}.getBoundingClientRect(); return { x: r.left - 12, y: r.top - 12, width: r.width + 24, height: r.height + 24 }; })()`);
  await app.screenshot(path.join(OUT, name), box);
  console.log("SHOT", name);
};
/** A click that lands on the page is stopped before React, so a release does not open the file. */
const catchClick = () => ev(`window.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true })`);
const FADE = 500;

/** The elements restyled while a press goes down: UpdateLayoutTree's elementCount over two frames. */
async function restyled(press) {
  const events = [];
  page.on("Tracing.dataCollected", (p) => events.push(...p.value));
  let done;
  const complete = new Promise((r) => { done = r; });
  page.on("Tracing.tracingComplete", () => done());
  await page.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline", transferMode: "ReportEvents" });
  await press();
  await ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  await page.send("Tracing.end");
  await complete;
  const counts = events.filter((e) => e.name === "UpdateLayoutTree").map((e) => e.args?.elementCount ?? e.args?.beginData?.elementCount ?? 0);
  return counts.reduce((a, b) => a + b, 0);
}

try {
  await settle();
  await setupLiveSpace(page, "notes");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const session = (await api.call("sessions.listAllFull", {}))[0];
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});
  for (const [key, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "rosepine" })) await api.call("settings.set", { key, value });

  const added = path.join(scratchHome, "added");
  fs.mkdirSync(added);
  const picked = ["brief", "notes", "plan", "report", "ideas", "draft", "outline", "summary"].map((n) => {
    const p = path.join(added, `${n}.md`); fs.writeFileSync(p, `# ${n}\n\nA short note.\n`); return p;
  });
  const profile = (await api.call("profiles.list", {}))[0];
  await api.call("library.add", { profileId: profile.id, paths: picked });

  for (const mode of ["dark", "light"]) {
    for (const view of ["list", "grid"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await api.call("settings.set", { key: "ui.documentsView", value: view });
      await page.send("Page.reload");
      await sleep(1000);
      await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
      await settle();
      await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
      if (!(await ev(`!!${PANE}`))) await openSideTool(page, null, "Documents");
      await until(() => ev(`!!${ROW}`), 20_000, `${mode} ${view}: the Library's first row`);
      await sleep(800);
      const tag = `${mode}-${view}`;

      // A pointer, held and let go on the row, away from its buttons.
      const at = await ev(`(() => { const r = ${ROW}.getBoundingClientRect(); return { x: Math.round(r.left + r.width * 0.3), y: Math.round(r.top + r.height * 0.8) }; })()`);
      const hit = await ev(`document.elementFromPoint(${at.x}, ${at.y})?.className`);
      await mouse("mouseMoved", at);
      await sleep(FADE);
      const hover = await read();
      await catchClick();
      await mouse("mousePressed", at);
      const pressing = await read();
      await sleep(FADE);
      const pressed = await read();
      await crop(`${tag}-pointer-pressed.png`);
      await mouse("mouseReleased", at);
      const releasing = await read();
      await sleep(FADE);
      const released = await read();
      await crop(`${tag}-pointer-after.png`);
      row(`${tag}, pointer: the press fills the row and the release lets go`,
        hit === "library-open" && pressed.pressed && !released.pressed && pressed.background !== hover.background && released.background === hover.background,
        { hit, hover, pressing, pressed, releasing, released });

      // Space, held on the row with keyboard focus; the pointer is moved off it first.
      await mouse("mouseMoved", { x: 4, y: 890 });
      await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
      await ev(`${ROW}.querySelector(':scope > .library-open').focus()`);
      await sleep(FADE);
      const focused = await read();
      const visible = await ev(`document.activeElement?.matches(':focus-visible') && document.activeElement.parentElement === ${ROW}`);
      await catchClick();
      await space("rawKeyDown");
      const keying = await read();
      await sleep(FADE);
      const keyed = await read();
      await crop(`${tag}-space-pressed.png`);
      await space("keyUp");
      const keyReleasing = await read();
      await sleep(FADE);
      const keyReleased = await read();
      await crop(`${tag}-space-after.png`);
      await ev(`document.activeElement?.blur()`);
      row(`${tag}, Space: the press fills the row and the release lets go`,
        visible && keyed.background !== focused.background && keyReleased.background === focused.background,
        { visible, focused, keying, keyed, keyReleasing, keyReleased });

      if (mode === "dark" && view === "list") {
        // What a press costs: on the row, and on a button outside the Library (let go off it, no click).
        const toggle = await ev(`(() => { const r = ${PANE}?.querySelector('.library-view button[aria-label=List]')?.getBoundingClientRect(); return r && { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
        const counts = { row: [], elsewhere: [] };
        for (let i = 0; i < 5; i++) {
          await mouse("mouseMoved", at);
          await sleep(FADE);
          await catchClick();
          counts.row.push(await restyled(() => mouse("mousePressed", at)));
          await mouse("mouseReleased", at);
          await sleep(FADE);
          if (toggle) {
            await mouse("mouseMoved", toggle);
            await sleep(FADE);
            counts.elsewhere.push(await restyled(() => mouse("mousePressed", toggle)));
            await mouse("mouseMoved", { x: 4, y: 890 });
            await mouse("mouseReleased", { x: 4, y: 890 });
            await sleep(FADE);
          }
        }
        const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? null;
        row("restyled elements on a press (median of 5)", true, { row: median(counts.row), elsewhere: median(counts.elsewhere), counts,
          libraryRows: await ev(`${PANE}?.querySelectorAll('.library-items :is(.li, .gi)').length`), elements: await ev(`document.getElementsByTagName('*').length`) });
      }
    }
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratchHome, { recursive: true, force: true });
}
