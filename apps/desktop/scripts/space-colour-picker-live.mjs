/**
 * Live check and captures for the space colour picker (#1213).
 *
 *   pnpm build && node apps/desktop/scripts/space-colour-picker-live.mjs
 *
 * Boots the built app quietly on a fresh scratch home with the scripted agent and walks setup into a
 * space, Atlas, then opens its page's General tab. The custom dot after the presets opens the picker;
 * real mouse events drag across the saturation and brightness field and along the hue track. Each drag
 * must be saved once, on release, to the server (read back over its own socket) and show on the rail's
 * tile. A run of Shift+arrows on the hue track is one save once the keys rest. Reopened, a drag then
 * Escape puts back the colour the picker opened on. The picker repeats none of the row's presets. A very
 * light colour typed in gives the rail's tile a dark glyph, and a preset gives it back its white one.
 * The picker is captured in dark and light.
 *
 * Captures and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-space-colour-picker-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

/** The server's own socket, so "saved" means what the server holds, not what the window drew. */
function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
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

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "space-colour-picker", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let api = null;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/private\\/var\\/folders\\/\\S+/g, "/Users/ada/Atlas").replace(/\\/var\\/folders\\/\\S+/g, "/Users/ada/Atlas");
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

const rect = (sel) => ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`);
const mouse = (type, x, y, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", ...extra });
async function click(sel) {
  const r = await rect(sel);
  if (!r) throw new Error(`nothing to click at ${sel}`);
  await mouse("mouseMoved", r.x + r.w / 2, r.y + r.h / 2);
  await mouse("mousePressed", r.x + r.w / 2, r.y + r.h / 2, { buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", r.x + r.w / 2, r.y + r.h / 2, { buttons: 0, clickCount: 1 });
}
/** A real press, a drag in steps, and a release, at fractions of `sel`'s box. */
async function drag(sel, [fx0, fy0], [fx1, fy1], steps = 12) {
  const r = await rect(sel);
  const at = (f, g) => [r.x + r.w * f, r.y + r.h * g];
  const [x0, y0] = at(fx0, fy0);
  await mouse("mouseMoved", x0, y0);
  await mouse("mousePressed", x0, y0, { buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    const [x, y] = at(fx0 + ((fx1 - fx0) * i) / steps, fy0 + ((fy1 - fy0) * i) / steps);
    await mouse("mouseMoved", x, y, { buttons: 1 });
    await sleep(16);
  }
  const [x1, y1] = at(fx1, fy1);
  await mouse("mouseReleased", x1, y1, { buttons: 0, clickCount: 1 });
}
const key = async (k, code, shift = false) => {
  const modifiers = shift ? 8 : 0;
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: { ArrowRight: 39, Escape: 27 }[k], modifiers });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: { ArrowRight: 39, Escape: 27 }[k], modifiers });
};

const saves = () => ev(`(window.__colourSaves ?? []).length`);
const stored = async (id) => (await api.call("spaces.list", {})).find((s) => s.id === id)?.color;
const tileColour = () => ev(`(() => { const t = document.querySelector('.rail-btn.rail-space[aria-pressed="true"] .space-tile-mark');
  const m = t && getComputedStyle(t).backgroundColor.match(/\\d+/g); return m ? "#" + m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, "0")).join("") : null; })()`);
const glyphColour = () => ev(`(() => { const t = document.querySelector('.rail-btn.rail-space[aria-pressed="true"] .space-tile-mark svg');
  const m = t && getComputedStyle(t).color.match(/\\d+/g); return m ? "#" + m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, "0")).join("") : null; })()`);
const hexShown = () => ev(`document.querySelector('.colour-picker .cp-hex input')?.value ?? null`);
const pickerOpen = () => ev(`!!document.querySelector('.colour-picker:not(.leave)')`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell")`), 15_000, "the ready screen");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const space = await ev(`(() => { const s = ${STORE}.getState(); const sp = s.spaces.find((x) => x.id === s.activeSpaceId); return { id: sp.id, color: sp.color }; })()`);
  // Every save the page asks for is counted on its way to the server: a drag must be one, not one a frame.
  await ev(`(() => { const st = ${STORE}; const real = st.getState().updateSpace; window.__colourSaves = [];
    st.setState({ updateSpace: (input) => { if ("color" in input) window.__colourSaves.push(input.color); return real(input); } }); return true; })()`);
  await ev(`(() => { ${STORE}.getState().openSpacePage(${JSON.stringify(space.id)}, "general"); return true; })()`);
  await until(() => ev(`!!document.querySelector(".sf-sw-custom")`), 10_000, "the custom colour dot");
  await sleep(500);

  await click(".sf-sw-custom");
  await until(pickerOpen, 5_000, "the colour picker");
  await sleep(400);
  const a11y = await ev(`[...document.querySelectorAll('.colour-picker [role="slider"]')].map((e) => ({ name: e.getAttribute("aria-label"), text: e.getAttribute("aria-valuetext"), focusable: e.tabIndex === 0 }))`);
  row("the picker opens from the custom dot with two labelled sliders", a11y.length === 2 && a11y.every((s) => s.name && s.text && s.focusable), a11y);
  const focused = await ev(`document.activeElement?.getAttribute('aria-label') ?? null`);
  row("the keyboard lands in the picker's field once it is placed", focused === "Saturation and brightness", { focused });
  const inPicker = await ev(`({ swatches: document.querySelectorAll('.colour-picker .sf-sw').length, inRow: document.querySelectorAll('[role="radiogroup"] .sf-sw').length })`);
  row("the picker is the field, the hue track and the hex, with the presets left to the row", inPicker.swatches === 0 && inPicker.inRow === 10, inPicker);
  await shot("1-picker-open-dark.png");

  await drag(".colour-picker .cp-field", [0.2, 0.2], [0.85, 0.15]);
  await sleep(400);
  const afterField = { saves: await saves(), hex: await hexShown(), stored: await stored(space.id), tile: await tileColour() };
  row("a drag across the field is saved once, on release", afterField.saves === 1 && afterField.stored === afterField.hex && afterField.hex !== space.color, { original: space.color, ...afterField });

  await drag(".colour-picker .cp-hue", [0.05, 0.5], [0.55, 0.5]);
  await sleep(400);
  const afterHue = { saves: await saves(), hex: await hexShown(), stored: await stored(space.id), tile: await tileColour() };
  row("a drag along the hue track is saved once, on release", afterHue.saves === 2 && afterHue.stored === afterHue.hex && afterHue.hex !== afterField.hex, afterHue);
  row("the rail's tile wears the saved colour", afterHue.tile === afterHue.stored, { tile: afterHue.tile, stored: afterHue.stored });
  await shot("2-after-drags-dark.png");

  await ev(`(() => { document.querySelector('.colour-picker .cp-hue').focus(); return true; })()`);
  for (let i = 0; i < 4; i++) await key("ArrowRight", "ArrowRight", true);
  await sleep(700);
  const afterKeys = { saves: await saves(), hex: await hexShown(), stored: await stored(space.id), hue: await ev(`document.querySelector('.colour-picker .cp-hue').getAttribute('aria-valuetext')`) };
  row("four Shift+arrows on the hue track are one save once the keys rest", afterKeys.saves === 3 && afterKeys.stored === afterKeys.hex && afterKeys.hex !== afterHue.hex, afterKeys);

  // A click outside keeps what was picked.
  await mouse("mousePressed", W - 40, H - 40, { buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", W - 40, H - 40, { buttons: 0, clickCount: 1 });
  await until(async () => !(await pickerOpen()), 3_000, "the picker to close");
  await sleep(300);
  const kept = await stored(space.id);
  const custom = await ev(`(() => { const b = document.querySelector('.sf-sw-custom'); return { on: b?.classList.contains('on'), name: b?.getAttribute('aria-label') }; })()`);
  row("closing by clicking away keeps the colour, and the custom dot is the choice", kept === afterKeys.hex && custom.on && custom.name === `Custom colour ${kept}`, { kept, ...custom });
  await shot("3-row-with-custom-dark.png");

  // Escape cancels: reopen, drag, press Escape, and the colour the picker opened on comes back.
  await click(".sf-sw-custom");
  await until(pickerOpen, 5_000, "the colour picker again");
  await sleep(300);
  await drag(".colour-picker .cp-field", [0.5, 0.5], [0.1, 0.9]);
  await sleep(300);
  const dragged = await stored(space.id);
  await key("Escape", "Escape");
  await until(async () => !(await pickerOpen()), 3_000, "the picker to close on Escape");
  await sleep(400);
  const back = { dragged, stored: await stored(space.id), tile: await tileColour(), kept };
  row("Escape puts back the colour the picker opened on", dragged !== kept && back.stored === kept && back.tile === kept, back);

  // A hex typed and then cancelled is never sent, not even for a moment on the way out.
  await click(".sf-sw-custom");
  await until(pickerOpen, 5_000, "the colour picker for typing");
  await sleep(300);
  const savesBefore = await ev(`window.__colourSaves.slice()`);
  await click(".colour-picker .cp-hex input");
  await ev(`(() => { const i = document.querySelector('.colour-picker .cp-hex input'); i.select(); return true; })()`);
  await page.send("Input.insertText", { text: "#00ff00" });
  await sleep(200);
  const typedShown = await ev(`document.querySelector('.colour-picker .cp-swatch').style.background`);
  await key("Escape", "Escape");
  await until(async () => !(await pickerOpen()), 3_000, "the picker to close on Escape after typing");
  await sleep(400);
  const sent = (await ev(`window.__colourSaves.slice()`)).slice(savesBefore.length);
  row("a typed hex then Escape sends nothing", sent.length === 0 && (await stored(space.id)) === kept, { typedShown, sent, stored: await stored(space.id) });

  // Shift+arrows then the dot pressed again: the pending run of keys is saved, not dropped.
  await click(".sf-sw-custom");
  await until(pickerOpen, 5_000, "the colour picker for keys");
  await sleep(300);
  await ev(`(() => { document.querySelector('.colour-picker .cp-hue').focus(); return true; })()`);
  for (let i = 0; i < 3; i++) await key("ArrowRight", "ArrowRight", true);
  const shown = await hexShown();
  await click(".sf-sw-custom");
  await until(async () => !(await pickerOpen()), 3_000, "the picker to close from its dot");
  await sleep(400);
  const afterToggle = await stored(space.id);
  row("pressing the dot again keeps a pending run of keys", afterToggle === shown && shown !== kept, { shown, stored: afterToggle });

  // A very light colour hides a white glyph: the tile's glyph goes dark, and a preset brings white back.
  await click(".sf-sw-custom");
  await until(pickerOpen, 5_000, "the colour picker for a light colour");
  await sleep(300);
  await click(".colour-picker .cp-hex input");
  await ev(`(() => { const i = document.querySelector('.colour-picker .cp-hex input'); i.select(); return true; })()`);
  await page.send("Input.insertText", { text: "#fff7c2" });
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await mouse("mousePressed", W - 40, H - 40, { buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", W - 40, H - 40, { buttons: 0, clickCount: 1 });
  await until(async () => (await stored(space.id)) === "#fff7c2" && !(await pickerOpen()), 3_000, "the light colour saved");
  await sleep(300);
  const light = { stored: await stored(space.id), glyph: await glyphColour() };
  await shot("6-light-colour-dark-glyph.png");
  await click('[role="radiogroup"] .sf-sw');
  await until(async () => (await stored(space.id)) !== "#fff7c2", 3_000, "a preset saved");
  await sleep(300);
  const preset = { stored: await stored(space.id), glyph: await glyphColour() };
  row("a very light colour gives the tile a dark glyph, a preset a white one", light.glyph === "#1c1c1e" && preset.glyph === "#ffffff", { light, preset });

  await ev(`(() => { document.documentElement.setAttribute('data-mode', 'light'); return true; })()`);
  await sleep(300);
  await click(".sf-sw-custom");
  await until(pickerOpen, 5_000, "the colour picker in light");
  await sleep(400);
  await shot("4-picker-open-light.png");
  await key("Escape", "Escape");
  await sleep(300);
  await shot("5-row-with-custom-light.png");
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
}
