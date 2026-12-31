/**
 * Live check for the code editor's find bar and its ruler (run with: node apps/desktop/scripts/code-find-live.mjs,
 * after `pnpm build`). The BUILT app on a scratch home, quiet, with the scripted agent.
 *
 * A source file of 600 lines is opened in the Documents pane and ⌘F is sent as a real key event. The
 * query is typed with the keyboard, and the check reads what a person sees: the bar's count, the
 * match the editor is on after Enter, Shift-Enter and ⌘G, the ruler's ticks (pixels read back off its
 * canvas) and a press on one, the case toggle, the replace row, and Escape giving the editor back
 * the keyboard. The bar and ruler are captured in Rosé Pine (dark) and One (light).
 *
 * LIVE_OUT_DIR / LIVE_OUT names where results.json and the captures go.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-code-find-live");
fs.mkdirSync(OUT, { recursive: true });
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;
const MOD = process.platform === "darwin" ? 4 : 2;
const LINES = 600;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}`);
  console.log(`  ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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

/** Source with the word "retry" on every seventh line and "Retry" on every fiftieth, so the ruler has a
 *  spread of ticks and the case toggle changes the count. */
const source = Array.from({ length: LINES }, (_, i) => {
  const n = i + 1;
  if (n % 50 === 0) return `// Retry budget, section ${n / 50}`;
  if (n % 7 === 0) return `const retry${n} = budget(${n}); // retry once`;
  return `export const value${n} = ${n};`;
}).join("\n") + "\n";
const lines = source.split("\n");
const withRetry = (s) => [...s.matchAll(/retry/gi)].length;
const TOTAL = withRetry(source);
const LOWER = [...source.matchAll(/retry/g)].length;

const app = await launchLiveApp({ name: "code-find", inspect: true, args: UNTHROTTLED, env: { HOME: fs.mkdtempSync(path.join(os.tmpdir(), "realm-code-find-home-")) } });
const page = app.page;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "course");
  await page.eval(`window.realm.motion.set("off")`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.eval(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});
  const file = path.join(space.folderPath, "src", "budget.ts");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, source);

  const look = (mode, theme) => api.call("settings.set", { key: "ui.themeName." + mode, value: theme });
  await look("light", "one");
  await look("dark", "rosepine");
  const face = async (mode) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `the ${mode} face`);
    await sleep(700);
  };
  await face("dark");

  await openSideTool(page, null, "Documents");
  await until(() => page.eval(`!!${PANE}?.querySelector('.docs-home')`), 20_000, "the documents home");
  await api.call("documents.openPath", { spaceId: space.id, path: "src/budget.ts" });
  await until(() => page.eval(`!!${PANE}?.querySelector('.cm-content')`), 20_000, "the code editor");
  await sleep(600);

  const key = async (k, { code, vk, modifiers = 0 } = {}) => {
    const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    await sleep(120);
  };
  const focusEditor = () => page.eval(`(() => { const c = ${PANE}.querySelector('.cm-content'); c.focus(); return !!c; })()`);
  const bar = () => page.eval(`(() => { const p = ${PANE}; const b = p.querySelector('.code-find');
    const f = b?.querySelector('input[aria-label="Find"]');
    return { open: !!b, focused: !!f && document.activeElement === f, query: f?.value ?? null, count: b?.querySelector('.find-count')?.textContent ?? null,
      line: p.querySelector('.cm-activeLineGutter')?.textContent ?? null }; })()`);
  const ruler = () => page.eval(`(() => { const c = ${PANE}.querySelector('.code-find-ruler'); if (!c || c.hidden) return { shown: false };
    const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; let ticks = 0, was = false;
    for (let y = 0; y < c.height; y++) { let on = false; for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 0) { on = true; break; } if (on && !was) ticks++; was = on; }
    const r = c.getBoundingClientRect(); return { shown: true, ticks, left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
  const shoot = (name) => app.screenshot(path.join(OUT, `${name}.png`));
  const countIs = async (want) => { await until(async () => (await bar()).count === want, 4000, `count ${want}`).catch(() => {}); return bar(); };

  await focusEditor();
  await key("f", { code: "KeyF", vk: 70, modifiers: MOD });
  await until(async () => (await bar()).open, 5000, "the find bar");
  let b = await bar();
  row("⌘F opens the bar with the keyboard in its field", b.open && b.focused, b);

  await page.send("Input.insertText", { text: "retry" });
  b = await countIs(`1 of ${TOTAL}`);
  row("typing a query counts its matches and lands on the first", b.count === `1 of ${TOTAL}`, { ...b, expected: TOTAL });

  await key("Enter", { code: "Enter", vk: 13 });
  b = await countIs(`2 of ${TOTAL}`);
  const second = b.line;
  row("Enter goes to the next match", b.count === `2 of ${TOTAL}`, b);
  await key("Enter", { code: "Enter", vk: 13, modifiers: 8 });
  b = await countIs(`1 of ${TOTAL}`);
  row("Shift-Enter goes back", b.count === `1 of ${TOTAL}`, b);
  await key("g", { code: "KeyG", vk: 71, modifiers: MOD });
  b = await countIs(`2 of ${TOTAL}`);
  row("⌘G steps on from the field", b.count === `2 of ${TOTAL}` && b.line === second, b);
  await key("G", { code: "KeyG", vk: 71, modifiers: MOD | 8 });
  b = await countIs(`1 of ${TOTAL}`);
  row("Shift-⌘G steps back", b.count === `1 of ${TOTAL}`, b);

  let r = await ruler();
  row("the ruler draws ticks down the right edge", r.shown && r.ticks >= 10, r);
  const scrollerRight = await page.eval(`${PANE}.querySelector('.cm-scroller').getBoundingClientRect().right`);
  row("the ruler leaves the scrollbar clear", scrollerRight <= r.left, { scrollerRight, rulerLeft: r.left });
  await shoot("dark-rosepine-find-ruler");

  // A press on the tick for a line far down the file goes to that match.
  const target = lines.findIndex((l, i) => i > 400 && /retry/i.test(l)) + 1;
  const y = r.top + ((target - 1) / LINES) * r.height;
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.left + r.width / 2, y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.left + r.width / 2, y, button: "left", clickCount: 1 });
  await sleep(500);
  b = await bar();
  row("a press on a tick goes to that match", Math.abs(Number(b.line) - target) <= 4 && /^\d+ of /.test(b.count) && b.count !== "1 of " + TOTAL, { target, ...b });

  // The case toggle narrows the matches.
  await page.eval(`${PANE}.querySelector('input[aria-label="Find"]').focus()`);
  await page.eval(`${PANE}.querySelector('button[aria-label="Match case"]').click()`);
  b = await until(async () => { const x = await bar(); return /of \d+/.test(x.count ?? "") && !x.count.endsWith(` of ${TOTAL}`) ? x : null; }, 4000, "the narrower count").catch(() => bar());
  row("Match case narrows the count", b.count?.endsWith(` of ${LOWER}`), { ...b, expected: LOWER });

  // The replace row.
  await page.eval(`${PANE}.querySelector('button[aria-label="Replace"]').click()`);
  await until(() => page.eval(`!!${PANE}.querySelector('input[aria-label="Replace with"]')`), 4000, "the replace row");
  await page.eval(`${PANE}.querySelector('input[aria-label="Replace with"]').focus()`);
  await page.send("Input.insertText", { text: "attempt" });
  await sleep(300);
  await shoot("dark-rosepine-replace");

  await face("light");
  await sleep(400);
  await shoot("light-one-replace");
  await page.eval(`${PANE}.querySelector('button[aria-label="Replace"]').click()`);
  await sleep(400);
  await shoot("light-one-find-ruler");

  // Escape closes the bar and the ruler, and the editor has the keyboard.
  await page.eval(`${PANE}.querySelector('input[aria-label="Find"]').focus()`);
  await key("Escape", { code: "Escape", vk: 27 });
  await sleep(400);
  b = await bar();
  r = await ruler();
  const editorFocused = await page.eval(`document.activeElement === ${PANE}.querySelector('.cm-content')`);
  row("Escape closes the bar and the ruler and gives the editor the keyboard", !b.open && !r.shown && editorFocused, { open: b.open, ruler: r.shown, editorFocused });

  // A file with no matches says so.
  await focusEditor();
  await key("f", { code: "KeyF", vk: 70, modifiers: MOD });
  await until(async () => (await bar()).open, 5000, "the bar again");
  await page.eval(`(() => { const f = ${PANE}.querySelector('input[aria-label="Find"]'); f.select(); return true; })()`);
  await page.send("Input.insertText", { text: "zzzzqx" });
  b = await countIs("No matches");
  await sleep(300);
  row("a query with no match says so and draws no ruler", b.count === "No matches" && !(await ruler()).shown, b);
  const stale = await page.eval(`${PANE}.querySelectorAll('.cm-selectionMatch, .cm-selectionBackground').length`);
  row("no previous match remains highlighted", stale === 0, { stale });
  await shoot("light-one-no-matches");
  api.close();
} finally {
  await app.stop();
}
