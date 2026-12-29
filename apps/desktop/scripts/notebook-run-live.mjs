/**
 * Live check: a notebook's cells run from its page, in a documents tab.
 *
 *   pnpm build && node apps/desktop/scripts/notebook-run-live.mjs
 *
 * Runs on a CI runner only: it installs uv through the page's own card and starts a real Jupyter
 * Server and kernel through it.
 *
 * Boots the built app quietly on a scratch home (and a scratch HOME, so the runner's own tools are not
 * found there) with the scripted agent, writes a notebook into the space's folder and opens it in a
 * documents tab. In default light, default dark and One light it presses a cell's Run and shoots the
 * card that asks before installing uv. Then in the owner's look (the imported Atomize theme over Sky
 * Canyon, panes at 0) it presses Install uv and, once the kernel is up, runs cells from the page: a
 * print, a slow cell (the kernel chip busy), an error, a display updated in place, a clear with wait,
 * Interrupt and Restart. Each is a row checked against the page; the same stills are taken again in
 * the other three looks. The first run is read back from the file on disk, which holds its count and
 * output with every other cell's bytes as they were, and typing in a cell's code is read back the same way.
 *
 * On a build without the run controls (the base this lands on) it shoots the tab in each look and
 * checks nothing: those are the before pictures. Shots go to LIVE_OUT_DIR / LIVE_OUT, named
 * <before|after>-<look>-<name>.png.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

if (!process.env.CI) {
  console.error("notebook-run-live.mjs installs uv and starts Python: it runs on a CI runner only.");
  process.exit(2);
}

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-notebook-run-live");
fs.mkdirSync(OUT, { recursive: true });
let TAG = "after";

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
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

const code = (id, source, count = null, outputs = []) => ({ id, cell_type: "code", execution_count: count, metadata: {}, source, outputs });
const NOTEBOOK = {
  nbformat: 4, nbformat_minor: 5,
  metadata: { kernelspec: { name: "python3", display_name: "Python 3 (ipykernel)", language: "python" }, language_info: { name: "python" } },
  cells: [
    { id: "intro", cell_type: "markdown", metadata: {}, source: "# Warm-up\n\nEach cell runs in this notebook's own kernel." },
    code("hello", "print(\"hello from the kernel\")", 3, [{ output_type: "stream", name: "stdout", text: ["saved output\n"] }]),
    code("slow", "import time\ntime.sleep(6)\nprint(\"slept\")"),
    code("zero", "rates = {\"west\": 0}\n1 / rates[\"west\"]"),
    code("update", "from IPython.display import display\nh = display(\"step 1\", display_id=True)\nh.update(\"step 2\")"),
    code("clear", "from IPython.display import clear_output\nfor i in range(3):\n    clear_output(wait=True)\n    print(f\"tick {i}\")"),
    code("forever", "import time\ntime.sleep(120)"),
  ],
};

/** The owner's imported dark theme and the look it sits in, as frame-edge-live.mjs sets them. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const PLAIN = { "ui.background": "off", "ui.paneAlpha": 100, "ui.backgroundOriginal": false };
const HIS = { "ui.background": "sky-canyon", "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false };
const LOOKS = [
  { name: "light-default", mode: "light", key: "ui.themeName.light", theme: "codex", settings: PLAIN },
  { name: "dark-default", mode: "dark", key: "ui.themeName.dark", theme: "realm", settings: PLAIN },
  { name: "light-one", mode: "light", key: "ui.themeName.light", theme: "one", settings: PLAIN },
  { name: "dark-atomize", mode: "dark", key: "ui.themeName.dark", theme: "atomize-color-theme", settings: HIS },
];
const HIS_LOOK = LOOKS[3];
let look = LOOKS[0];

const W = 1440, H = 900;
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-notebook-run-home-"));
const app = await launchLiveApp({
  name: "notebook-run", inspect: true, timeoutMs: 60_000,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;
const PANE = `[...document.querySelectorAll(".documents-pane")].find((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0)`;
const CELL = (id) => `${PANE}?.querySelector('.nb-cell[data-cell=${js(id)}]')`;

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

/** Stills are posted: an address, a home folder and the greeting's name are the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/tmp\\/[^\\s]+/g, "~/Notebooks");
  return true; })()`);

async function shot(name) {
  await stub();
  const clip = await ev(`(() => { const r = ${PANE}?.closest('.panel')?.getBoundingClientRect(); return r && { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const file = `${TAG}-${look.name}-${name}.png`;
  await app.screenshot(path.join(OUT, file), clip ?? undefined);
  console.log(`SHOT ${file}`);
}

/** Brings a cell to the top of the page, so its outputs are in the still. */
async function toCell(id, offset = 24) {
  await ev(`(() => { const cell = ${CELL(id)}; const sc = ${PANE}?.querySelector('.nb-scroll'); if (!cell || !sc) return false;
    sc.scrollTop += cell.getBoundingClientRect().top - sc.getBoundingClientRect().top - ${offset}; return true; })()`);
  await sleep(500);
}
const toTop = () => ev(`(() => { const sc = ${PANE}?.querySelector('.nb-scroll'); if (sc) sc.scrollTop = 0; return true; })()`).then(() => sleep(300));
const clickRun = (id) => ev(`(() => { const b = ${CELL(id)}?.querySelector('button.nb-run'); b?.click(); return !!b; })()`);
const clickHead = (label) => ev(`(() => { const b = [...(${PANE}?.querySelectorAll('.nb-runbar button, .nb-setup button') ?? [])].find((e) => (e.getAttribute('aria-label') ?? e.textContent.trim()) === ${js(label)}); b?.click(); return !!b; })()`);
const chip = () => ev(`${PANE}?.querySelector('.nb-chip')?.textContent ?? null`);
const count = (id) => ev(`${CELL(id)}?.querySelector('.nb-count')?.textContent ?? null`);
const text = (id) => ev(`[...(${CELL(id)}?.querySelectorAll('.nb-outputs .nb-text') ?? [])].map((p) => p.textContent).join("")`);
const settled = (id, ms = 60_000) => until(async () => /^\[\d+\]$/.test((await count(id)) ?? ""), ms, `cell ${id} to finish`);

let api;
let spaceId;
let nbPath;
const SAVED = JSON.stringify(NOTEBOOK, null, 1) + "\n";
async function openNotebook() {
  await api.call("documents.openPath", { spaceId, path: "warm-up.ipynb" });
  await until(() => ev(`!!${PANE}?.querySelector('.nb-page .nb-cell')`), 20_000, "the notebook's page");
  await toTop();
}

async function wear(next) {
  look = next;
  for (const [key, value] of Object.entries(next.settings)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: next.key, value: next.theme });
  await api.call("settings.set", { key: "ui.theme", value: next.mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(next.mode)}`), 10_000, `${next.mode} mode`);
  await sleep(1000);
}

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Notebooks");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  // The owner's theme is read from the home at boot, so it goes in before the reload.
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();

  const space = (await api.call("spaces.list", {})).find((s) => s.name === "Notebooks");
  spaceId = space.id;
  nbPath = path.join(space.folderPath, "warm-up.ipynb");
  fs.writeFileSync(nbPath, SAVED);
  await openSideTool(page, null, "Documents");
  await wear(LOOKS[0]);
  await openNotebook();
  TAG = (await ev(`!!${PANE}?.querySelector('.nb-runbar')`)) ? "after" : "before";
  const setup = await api.call("notebooks.setup", { path: path.join(space.folderPath, "warm-up.ipynb") }).catch((e) => ({ error: String(e) }));
  console.log("SETUP", JSON.stringify(setup));

  if (TAG === "before") {
    for (const next of LOOKS) {
      await wear(next);
      await toTop();
      await shot("top");
      await toCell("zero");
      await shot("cells");
    }
  } else {
    // ── The card, in each look, before anything is installed ──
    const asks = setup.server === null && setup.canInstallUv;
    row("this runner has no way to start Jupyter, so the card has something to ask", asks, setup);
    for (const next of LOOKS) {
      await wear(next);
      await toTop();
      await shot("idle-page");
      if (!asks) continue;
      await clickRun("hello");
      const card = await until(() => ev(`(() => { const c = ${PANE}?.querySelector('.nb-setup'); return c && { title: c.querySelector('.nb-setup-title')?.textContent,
        buttons: [...c.querySelectorAll('button')].map((b) => b.textContent), radius: getComputedStyle(c).borderRadius, shadow: getComputedStyle(c).boxShadow }; })()`), 15_000, "the card");
      const installed = fs.existsSync(path.join(fakeHome, ".local", "bin", "uv"));
      row(`${look.name}: Run with no Jupyter shows the card, and installs nothing until its button`,
        card.title === "Running cells needs Python with Jupyter" && card.buttons.join() === "Not now,Install uv" && !installed && card.shadow === "none", { ...card, installed });
      await shot("confirm-card");
      if (next !== HIS_LOOK) {
        await clickHead("Not now");
        await until(() => ev(`!${PANE}?.querySelector('.nb-setup')`), 5_000, "the card to go");
      }
    }

    // ── Install, then run from the page, in the owner's look ──
    look = HIS_LOOK;
    if (asks) await clickHead("Install uv");
    else await clickRun("hello");
    await until(async () => (await text("hello")) === "hello from the kernel\n", 300_000, "the first run's output");
    await settled("hello");
    row("Install uv puts uv in, starts the kernel and runs the waiting cell", (await count("hello")) === "[1]" && (await text("hello")) === "hello from the kernel\n",
      { count: await count("hello"), uv: fs.existsSync(path.join(fakeHome, ".local", "bin", "uv")), card: await ev(`!!${PANE}?.querySelector('.nb-setup')`) });
    const disk = await until(async () => { const t = fs.readFileSync(nbPath, "utf8"); return JSON.parse(t).cells[1].execution_count === 1 && t; }, 15_000, "the run in the file").catch(() => fs.readFileSync(nbPath, "utf8"));
    const hello = JSON.parse(disk).cells[1];
    const head = SAVED.indexOf('"execution_count": 3'), tail = (t) => t.slice(t.indexOf('"id": "slow"'));
    row("the run is saved into the file as Jupyter writes it, and the other cells keep their bytes",
      hello.execution_count === 1 && JSON.stringify(hello.outputs) === JSON.stringify([{ name: "stdout", output_type: "stream", text: ["hello from the kernel\n"] }])
        && disk.slice(0, head) === SAVED.slice(0, head) && tail(disk) === tail(SAVED), { count: hello.execution_count, outputs: hello.outputs });
    await until(async () => (await chip()) === "Idle", 20_000, "the chip to read Idle");
    row("the kernel chip reads Idle once the cell is done", (await chip()) === "Idle", { chip: await chip() });

    await clickRun("zero");
    await settled("zero");
    const error = await ev(`(() => { const r = ${CELL("zero")}?.querySelector('.nb-error .nb-status'); return r && { text: r.querySelector('.nb-error-text')?.textContent, glyph: !!r.querySelector('.nb-error-glyph') }; })()`);
    row("an error comes back as the status row", error?.text === "ZeroDivisionError: division by zero" && error.glyph, error);

    await clickRun("update");
    await settled("update");
    row("an updated display replaces its output in place", (await text("update")) === "'step 2'\n", { text: await text("update") });
    await clickRun("clear");
    await settled("clear");
    row("clear_output(wait=True) leaves only the last print", (await text("clear")) === "tick 2\n", { text: await text("clear") });

    // Shift+Enter on the first cell runs it again and moves to the slow one.
    await ev(`(() => { const c = ${CELL("hello")}; c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true })); return true; })()`);
    await until(async () => (await count("hello")) === "[5]", 20_000, "⇧↵ to run the cell");
    row("⇧↵ runs the cell and moves to the next code cell", (await ev(`document.activeElement?.dataset?.cell ?? null`)) === "slow", { count: await count("hello"), focus: await ev(`document.activeElement?.dataset?.cell ?? null`) });

    /** The pointer on a cell, which shows its Run under the count. */
    const hover = async (id) => {
      const at = await ev(`(() => { const r = ${CELL(id)}?.querySelector('.nb-source')?.getBoundingClientRect(); return r && { x: r.x + 40, y: r.y + 12 }; })()`);
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
      await sleep(400);
    };
    const away = () => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: H - 4 });

    // The shots of a run, in each look: done with output, a cell's Run under the pointer, busy, the error.
    for (const next of [HIS_LOOK, ...LOOKS.slice(0, 3)]) {
      await wear(next);
      await toTop();
      await ev(`document.activeElement?.blur?.() ?? true`);
      await shot("output-idle");
      await hover("hello");
      const shown = await ev(`getComputedStyle(${CELL("hello")}.querySelector('.nb-run')).opacity`);
      row(`${look.name}: the cell's Run shows under the pointer`, shown === "1", { opacity: shown });
      await shot("run-button");
      await away();
      await clickRun("slow");
      await until(async () => (await chip()) === "Busy", 15_000, "the chip to read Busy");
      row(`${look.name}: the chip reads Busy and the cell [*] while it runs`, (await count("slow")) === "[*]", { chip: await chip(), count: await count("slow") });
      await shot("busy");
      await settled("slow", 30_000);
      await toCell("zero");
      await shot("error");
    }

    await wear(HIS_LOOK);
    await clickRun("forever");
    await until(async () => (await chip()) === "Busy", 15_000, "the long cell to start");
    await clickHead("Interrupt");
    await settled("forever", 30_000);
    const stopped = await ev(`${CELL("forever")}?.querySelector('.nb-error-text')?.textContent ?? null`);
    row("Interrupt stops a running cell", stopped?.startsWith("KeyboardInterrupt") === true, { stopped });

    const restarting = await clickHead("Restart") && await until(async () => (await chip()) === "Restarting", 5_000, "the chip to read Restarting").then(() => true, () => false);
    // Pressed while the restart is still going: the run waits for the new kernel rather than being lost.
    await clickRun("hello");
    await until(async () => (await count("hello")) === "[1]", 60_000, "the run after Restart").catch(() => null);
    row("Restart reads Restarting, and a run pressed during it starts the count again", restarting && (await count("hello")) === "[1]",
      { restarting, count: await count("hello"), chip: await chip() });

    // A click past the end of the first cell's line opens its editor there; what is typed goes to the file.
    await toTop();
    // Just past the line's last character: the panel's right edge holds the Copy control, which a one-line
    // cell's line sits level with.
    const at = await ev(`(() => { const pre = ${CELL("hello")}?.querySelector('.nb-source pre'); if (!pre) return null;
      const line = document.createRange(); line.selectNodeContents(pre); const r = line.getBoundingClientRect();
      const x = Math.round(r.right + 24), y = Math.round(r.y + r.height / 2);
      return { x, y, hit: document.elementFromPoint(x, y)?.closest('pre') === pre }; })()`);
    if (!at?.hit) throw new Error(`a click past the first cell's line lands off its code ${js(at)}`);
    for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
    await until(() => ev(`!!${CELL("hello")}?.querySelector('.nb-source[data-editing] .cm-content')`), 10_000, "the cell's editor");
    await page.send("Input.insertText", { text: "  # edited" });
    await until(async () => fs.readFileSync(nbPath, "utf8").includes("# edited"), 10_000, "the edit in the file").catch(() => null);
    const source = JSON.parse(fs.readFileSync(nbPath, "utf8")).cells[1].source;
    row("typing in a cell's code writes it to the file, at the end of the line clicked", source.join("") === "print(\"hello from the kernel\")  # edited", { source });
    await shot("cell-editor");
  }
} catch (e) {
  row("the check ran to the end", false, { error: e instanceof Error ? e.message : String(e) });
  await shot("failure").catch(() => {});
} finally {
  api?.close();
  await app.stop();
}
