/**
 * Live check for the six setup steps, on the built app and scratch homes only.
 *
 *   pnpm build && node apps/desktop/scripts/setup-steps-live.mjs
 *
 * Three runs:
 *   1. Keyboard, on an empty home: Enter from Welcome to the first session on Continue's path, which
 *      skips Bring your work with you because nothing is found. Back, the dots, the plain agent
 *      statuses and the live repaint on Make it yours are checked on the way. Quit at Space and
 *      opened again, setup is back on Space.
 *   2. Mouse, on the import fixture home (scripts/lib/import-fixture.mjs): Choose each step walks
 *      every step, Bring your work with you lists what it found, and Continue brings it over. Every
 *      step is pictured in One light and Atomize dark at 1400x900 and 900x600, and the repaint is
 *      recorded frame by frame.
 *   3. Mouse, on the fixture home again: Start fresh brings nothing.
 *
 * Motion is emulated as allowed (`prefers-reduced-motion: no-preference`), so the steps move and the
 * repaint washes. Rows, pictures and frames go in LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { writeImportFixture } from "./lib/import-fixture.mjs";
import { waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-setup-steps-live");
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
const LONGEST_STATUS = "Claude could not be added. Check the internet connection and try again.";
const ARGS = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
const ENV = { REALM_FAKE_STANDS_IN: "claude,codex", REALM_NO_LAYA_AUTO_INSTALL: "1" };

async function open(name, env = {}, scratch = null) {
  const app = await launchLiveApp({ name, env: { ...ENV, ...env }, args: ARGS, keep: true, scratch, timeoutMs: 60_000 });
  const { page } = app;
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await moving(page);
  await size(page, 1400, 900);
  const api = rpc(app.ports.server, await until(() => daemonToken(app.home), 30_000, "daemon token"));
  await api.ready;
  return { app, page, api, ev: (expr) => page.eval(expr) };
}
/** Full motion on a Mac set to Reduce motion. A page still loading can lose it, so it is asked for again where motion is judged. */
const motion = (page, value) => page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
const moving = (page) => motion(page, "no-preference");
const size = (page, width, height) => page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
const step = (ev) => ev(`document.querySelector('.onboarding')?.dataset.step ?? null`);
const sidebar = (ev) => ev(`[...document.querySelectorAll('.onboarding-progress li')].map((li) => li.textContent.trim())`);

async function key(page, k = "Enter") {
  const code = { Enter: 13, Tab: 9 }[k];
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: code, text: k === "Enter" ? "\r" : undefined });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: code });
}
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
const reach = (ev, id) => until(async () => (await step(ev)) === id, 15_000, `step ${id}`);
const settled = () => sleep(700);

async function faces(api, app) {
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), js(ATOMIZE));
  await api.call("settings.set", { key: "ui.themeName.light", value: "one" });
  await api.call("settings.set", { key: "ui.themeName.dark", value: "atomize-color-theme" });
}

/** Every setup step in both faces and both sizes, for the contact sheets. */
async function picture(s, name) {
  for (const mode of ["light", "dark"]) {
    await s.api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => s.ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    for (const [w, h] of SIZES) {
      await size(s.page, w, h);
      await settled();
      await s.app.screenshot(path.join(OUT, "steps", `${name}-${mode === "light" ? "one" : "atomize"}-${w}x${h}.png`));
    }
  }
  await size(s.page, 1400, 900);
}

/* ── 1. Keyboard, empty home ─────────────────────────────────────────────────────────────────── */
let scratch = null;
{
  // An empty home of its own, so a machine with real Claude Code or Codex history finds nothing.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "realm-setup-steps-empty-"));
  const bare = { HOME: empty, CLAUDE_CONFIG_DIR: path.join(empty, ".claude"), CODEX_HOME: path.join(empty, ".codex") };
  const s = await open("setup-steps-keys", bare);
  scratch = s.app.scratch;
  try {
    await waitForSetup(s.page, "welcome");
    // Until the look for past sessions answers, Your work stays on the path; on an empty home it goes.
    const t0 = Date.now();
    await until(async () => !(await sidebar(s.ev)).includes("Your work"), 60_000, "the look for past sessions");
    console.log(`the look for past sessions answered in about ${Date.now() - t0} ms`);
    await until(() => s.ev(`document.querySelector('.ob-mark .ob-plane:last-child') && getComputedStyle(document.querySelector('.ob-mark .ob-plane:last-child')).opacity === "1"`), 5_000, "mark drawn");
    row("Welcome draws the three-plane mark, hidden from a screen reader",
      await s.ev(`(() => { const m = document.querySelector('.ob-mark'); return m?.getAttribute('aria-hidden') === 'true' && m.querySelectorAll('.ob-plane').length === 3; })()`), true);
    const dots = await s.ev(`(() => { const d = document.querySelector('.ob-dots'); return { hidden: d?.getAttribute('aria-hidden'), n: d?.querySelectorAll('i').length, at: d?.querySelectorAll('i[data-at]').length }; })()`);
    row("Dots sit at the foot, aria-hidden, one marked as here", dots.hidden === "true" && dots.n === 4 && dots.at === 1, dots);
    row("Nothing found: Continue's path skips Bring your work with you", js(await sidebar(s.ev)) === js(["Welcome", "Agent", "Space", "Make it yours", "First session"]), await sidebar(s.ev));
    row("The primary button shows Enter", await s.ev(`${button("Continue")}?.querySelector('kbd')?.textContent === '↵'`), true);

    await s.ev(`document.activeElement?.blur(); true`);
    await key(s.page);
    await reach(s.ev, "agent");
    row("Enter from the page itself continues from Welcome", true, "agent");
    await until(() => s.ev(`!document.querySelector('.agent-card[aria-busy], .onboarding-step[aria-busy]')`), 20_000, "agents probed");
    const statuses = await s.ev(`[...document.querySelectorAll('.agent-card .row-copy small')].map((e) => e.textContent.trim())`);
    row("Each agent card says one plain status, no path, command or error", statuses.length === 2 && statuses.every((t) => t && !/[\\/]|ENOENT|npm|spawn|Error|\bexit\b/.test(t)), statuses);
    const cards = [];
    for (const [w, h] of [...SIZES, [520, 600]]) {
      await size(s.page, w, h);
      cards.push({ w, boxes: await s.ev(`(() => {
        const form = document.querySelector('.onboarding').getBoundingClientRect();
        return [...document.querySelectorAll('.agent-card')].map((card) => {
          const status = card.querySelector('.row-copy small'), was = status.textContent;
          status.textContent = ${js(LONGEST_STATUS)};
          const box = (el) => el?.getBoundingClientRect();
          const c = box(card), text = box(card.querySelector('.row-copy')), end = box(card.querySelector('.agent-card-end'));
          const inside = c.left >= form.left && c.right <= form.right && status.scrollWidth <= status.clientWidth + 1 && box(status).bottom <= c.bottom;
          const clear = !end || (text.right <= end.left + 0.5 && end.right <= c.right);
          status.textContent = was;
          return { inside, clear };
        });
      })()`) });
    }
    await size(s.page, 1400, 900);
    row("With its longest status an agent card stays inside the panel, clear of its action", cards.every(({ boxes }) => boxes.length === 2 && boxes.every((c) => c.inside && c.clear)), cards);

    await key(s.page);
    await reach(s.ev, "space");
    const focus = await s.ev(`document.activeElement?.id`);
    row("Space puts the caret in Name, first", focus === "onboarding-space-name", focus);
    await s.page.send("Input.insertText", { text: "Keys" });

    await s.app.stop();
    const again = await open("setup-steps-keys", bare, scratch);
    Object.assign(s, again);
    await until(() => step(s.ev), 30_000, "setup again");
    row("Quit at Space and opened again, setup is back on Space", (await step(s.ev)) === "space", await step(s.ev));

    await click(s.page, button("Back"), "Back");
    await reach(s.ev, "agent");
    row("Back goes the way it came", true, "agent");
    await key(s.page);
    await reach(s.ev, "space");
    await click(s.page, `document.querySelector('#onboarding-space-name')`, "name");
    await s.page.send("Input.insertText", { text: "Keys" });
    await key(s.page);
    await reach(s.ev, "appearance");
    row("Enter in Name continues to Make it yours", true, "appearance");
    const preset = await s.ev(`[...document.querySelectorAll('.theme-choices input')].findIndex((i) => i.checked)`);
    row("Match the Mac is chosen to begin with", preset === 0, preset);

    // The repaint: a theme and a background, each through the wash, with the panel staying opaque.
    await moving(s.page);
    await s.ev(`window.__washes = []; new MutationObserver(() => window.__washes.push(document.documentElement.dataset.wash ?? null))
      .observe(document.documentElement, { attributes: true, attributeFilter: ["data-wash"] }); true`);
    await click(s.page, `[...document.querySelectorAll('.theme-choice')].find((l) => l.textContent.includes('Dark'))`, "Dark");
    await until(() => s.ev(`document.documentElement.dataset.mode === 'dark' && !document.documentElement.dataset.wash`), 5_000, "dark");
    await click(s.page, `document.querySelector('.look-choice input[aria-label="Aurora"]')?.parentElement`, "Aurora");
    const behind = await until(() => s.ev(`document.querySelector('.ob-backdrop .hero-backdrop:is([data-look="aurora"], [data-look^="aurora~"])')?.dataset.look ?? null`), 8_000, "aurora behind")
      .catch(() => s.ev(`({ checked: document.querySelector('.look-choice input:checked')?.getAttribute('aria-label'), behind: document.querySelector('.ob-backdrop')?.innerHTML.slice(0, 300) ?? null })`));
    row("The background picked is printed behind the panel", typeof behind === "string", behind);
    await sleep(900);
    const settings = await Promise.all(["ui.theme", "ui.background"].map((k) => s.api.call("settings.get", { key: k }).then((r) => r.value, (e) => e.message)));
    row("Picks write the theme and background settings", js(settings) === js(["dark", "aurora"]), settings);
    const washes = await s.ev(`window.__washes`);
    row("Each pick washes across the window rather than blinking", washes.filter((w) => w === "open").length >= 2, washes);
    const panel = await s.ev(`getComputedStyle(document.querySelector('.onboarding')).backgroundColor`);
    row("The panel stays opaque over the new look", !/rgba\(.*,\s*0(\.\d+)?\)|transparent/.test(panel), panel);

    await key(s.page);
    await until(() => s.ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
    const ready = await s.ev(`({ card: [...document.querySelectorAll('h1')].some((h) => h.textContent.includes('Your space is ready')),
      asks: !!document.querySelector('[aria-label="First asks"]'), look: document.querySelector('.hero-backdrop')?.dataset.look ?? null })`);
    row("First session: no ready card, the first asks stay, the chosen look behind", !ready.card && ready.asks && /^aurora(~|$)/.test(ready.look ?? ""), ready);
  } finally {
    await s.app.stop().catch(() => {});
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
    fs.rmSync(empty, { recursive: true, force: true });
  }
}

/* ── 2. Mouse, Choose each step, a found import, pictures and the repaint clip ───────────────── */
{
  const { HOME, CLAUDE, CODEX } = writeImportFixture();
  const s = await open("setup-steps-mouse", { HOME, CLAUDE_CONFIG_DIR: CLAUDE, CODEX_HOME: CODEX });
  try {
    await faces(s.api, s.app);
    await waitForSetup(s.page, "welcome");
    await until(() => s.ev(`document.querySelectorAll('.onboarding-progress li').length === 6`), 30_000, "the look for past sessions");
    await sleep(1200);
    await picture(s, "1-welcome");
    await click(s.page, button("Choose each step"), "Choose each step");
    await reach(s.ev, "import");
    await until(() => s.ev(`!!document.querySelector('fieldset.import-found')`), 30_000, "what was found");
    row("Choose each step walks every step", js(await sidebar(s.ev)) === js(["Welcome", "Your work", "Agent", "Space", "Make it yours", "iPhone", "First session"]), await sidebar(s.ev));
    const found = await s.ev(`[...document.querySelectorAll('.import-found .import-card strong')].map((e) => e.textContent)`);
    row("Bring your work with you lists what it found", js(found) === js(["Claude Code", "Codex"]), found);
    row("Start fresh sits beside Continue", await s.ev(`!!${button("Start fresh")}`), true);
    await picture(s, "2-your-work");
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "agent");
    await until(async () => (await s.api.call("spaces.list", {})).length > 0, 60_000, "imported spaces");
    row("Continue brings the found sessions over in the background", true, (await s.api.call("spaces.list", {})).length);
    await until(() => s.ev(`!document.querySelector('.agent-card[aria-busy], .onboarding-step[aria-busy]')`), 20_000, "agents probed");
    await picture(s, "3-agent");
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "space");
    await click(s.page, `document.querySelector('#onboarding-space-name')`, "name");
    await s.page.send("Input.insertText", { text: "Atlas" });
    await picture(s, "4-space");
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "appearance");
    await s.api.call("settings.set", { key: "ui.theme", value: "system" });
    await picture(s, "5-make-it-yours");

    // The clip: every frame of a theme change and a background change, washed and then faded.
    await s.api.call("settings.set", { key: "ui.theme", value: "light" });
    await until(() => s.ev(`document.documentElement.dataset.mode === 'light'`), 10_000, "light");
    await settled();
    await moving(s.page);
    let frames = path.join(OUT, "repaint");
    fs.mkdirSync(frames, { recursive: true });
    let n = 0;
    s.page.on?.("Page.screencastFrame", async ({ data, sessionId }) => {
      fs.writeFileSync(path.join(frames, `frame-${String(++n).padStart(4, "0")}.jpg`), Buffer.from(data, "base64"));
      await s.page.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await s.page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
    await sleep(400);
    await click(s.page, `[...document.querySelectorAll('.theme-choice')].find((l) => l.textContent.includes('Dark'))`, "Dark");
    await sleep(1200);
    await click(s.page, `document.querySelector('.look-choice input[aria-label="Sky and Cliffs"]')?.parentElement`, "Sky and Cliffs");
    await sleep(1200);
    await click(s.page, `[...document.querySelectorAll('.theme-choice')].find((l) => l.textContent.includes('Light'))`, "Light");
    await sleep(1200);
    await s.page.send("Page.stopScreencast");
    row("The repaint is recorded", n > 0 || !s.page.on, { frames: n });

    await motion(s.page, "reduce");
    frames = path.join(OUT, "repaint-fade");
    fs.mkdirSync(frames, { recursive: true });
    await s.ev(`window.__fade = []; (function read() {
      const root = document.documentElement;
      const [old, now] = ["old", "new"].map((side) => getComputedStyle(root, "::view-transition-" + side + "(root)").opacity);
      if (root.dataset.wash === "fade" && now !== "") window.__fade.push([old, now]);
      if (window.__fade) requestAnimationFrame(read);
    })(); true`);
    await s.page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
    await click(s.page, `[...document.querySelectorAll('.theme-choice')].find((l) => l.textContent.includes('Dark'))`, "Dark");
    await sleep(1200);
    await s.page.send("Page.stopScreencast");
    const fade = await s.ev(`(() => { const f = window.__fade; window.__fade = null; return f; })()`);
    row("Under Reduce motion a pick fades in over the old look, which stays whole under it",
      fade.some(([, now]) => now > 0 && now < 1) && fade.every(([old]) => old === "1"), fade.slice(0, 12));
    await moving(s.page);
    await click(s.page, `[...document.querySelectorAll('.theme-choice')].find((l) => l.textContent.includes('Light'))`, "Light");
    await sleep(900);

    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "extras");
    await picture(s, "6-iphone");
    await click(s.page, button("Continue"), "Continue");
    await until(() => s.ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
    await sleep(1500);
    await picture(s, "7-first-session");
    const strip = await s.ev(`(() => { const e = document.querySelector('.composer-understrip'); const at = e.getBoundingClientRect();
      const words = document.createRange(); words.selectNodeContents(e); const inner = words.getBoundingClientRect();
      return [inner.left - at.left, at.right - inner.right].map(Math.round); })()`);
    row("The strip under the prompter keeps its words clear of its round ends", strip.every((gap) => gap >= 10), strip);
    row("Choose each step ends in the first session", true, "ready");
  } finally {
    await s.app.stop().catch(() => {});
    fs.rmSync(s.app.scratch, { recursive: true, force: true });
  }
}

/* ── 3. Mouse, Start fresh ────────────────────────────────────────────────────────────────────── */
{
  const { HOME, CLAUDE, CODEX } = writeImportFixture();
  const s = await open("setup-steps-fresh", { HOME, CLAUDE_CONFIG_DIR: CLAUDE, CODEX_HOME: CODEX });
  try {
    await waitForSetup(s.page, "welcome");
    await until(() => s.ev(`document.querySelectorAll('.onboarding-progress li').length === 6`), 30_000, "the look for past sessions");
    row("Found work puts Bring your work with you on Continue's path", js(await sidebar(s.ev)) === js(["Welcome", "Your work", "Agent", "Space", "Make it yours", "First session"]), await sidebar(s.ev));
    await click(s.page, button("Continue"), "Continue");
    await reach(s.ev, "import");
    await until(() => s.ev(`!!document.querySelector('fieldset.import-found')`), 30_000, "what was found");
    await settled();
    await click(s.page, button("Start fresh"), "Start fresh");
    await reach(s.ev, "agent");
    for (const id of ["agent", "space", "appearance"]) {
      await reach(s.ev, id);
      await click(s.page, button("Continue"), "Continue");
    }
    await until(() => s.ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
    await sleep(5_000);
    const spaces = (await s.api.call("spaces.list", {})).map((sp) => sp.name);
    const job = await s.api.call("import.sessions.status", {});
    row("Start fresh brings nothing over", js(spaces) === js(["Home"]) && !job, { spaces, job });
  } finally {
    await s.app.stop().catch(() => {});
    fs.rmSync(s.app.scratch, { recursive: true, force: true });
  }
}

const failed = rows.filter((r) => !r.pass).length;
console.log(`${rows.length - failed} PASS, ${failed} FAIL`);
