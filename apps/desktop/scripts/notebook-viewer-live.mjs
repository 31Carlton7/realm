/**
 * Live check: a Jupyter notebook opens as a page of cells and outputs, in a documents tab and in the
 * viewer from a Library tile, and a big one opens and scrolls without a long frame.
 *
 *   pnpm build && node apps/desktop/scripts/notebook-viewer-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, writes the fixture notebooks
 * and a tour notebook (a heading with math, highlighted code, a pandas table, a plot, a hidden cell, a
 * warning, a long progress log and an error with its coloured traceback) into the space's folder,
 * makes them this session's files, and in One light, Rosé Pine dark and Catppuccin dark:
 *
 *   1. opens the tour from the documents home in a tab: the Notebook view by default, then each state —
 *      the top, the table card, the plot, the traceback opened, the folded log and its Show all, the
 *      hidden cell, Source, an empty notebook and one that is not JSON;
 *   2. opens it from a Library tile in the viewer, as a page on the stage.
 *
 * Then, once, it writes a generated 20 MB notebook (600 cells, 60 plots; made here, never committed),
 * opens it in the viewer and asserts the first cell paints (Element Timing `renderTime`) under 1.5 s,
 * then scrolls ten screens sampling every frame and asserts none is over 50 ms. A film of the tour
 * scrolled top to bottom with a fold opened goes beside the shots as frames (LIVE_FILM=1).
 *
 * A build without the notebook page still runs (LIVE_TAG=before): it shoots what a notebook was and
 * asserts nothing. Shots go to LIVE_OUT_DIR / LIVE_OUT, named <tag>-<light|dark>-<theme>-<surface>.png.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-notebook-viewer-live");
const TAG = process.env.LIVE_TAG ?? "after";
const FILM = process.env.LIVE_FILM === "1";
fs.mkdirSync(OUT, { recursive: true });
const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/renderer/src/components/notebook/fixtures");

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && TAG !== "before") process.exitCode = 1;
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

/* ── The notebooks ─────────────────────────────────────────────────────── */

const lines = (text) => text.split("\n").map((l, i, all) => (i < all.length - 1 ? `${l}\n` : l)).filter((l) => l !== "");
const md = (source) => ({ cell_type: "markdown", metadata: {}, source: lines(source) });
const code = (count, source, outputs = [], metadata = {}) => ({ cell_type: "code", execution_count: count, metadata, source: lines(source), outputs });
const E = "\x1b";

function tourNotebook(plotPng) {
  const progress = Array.from({ length: 41 }, (_, i) => `\rEpoch 3/3: ${String(Math.round(i * 2.5)).padStart(3)}%|${"█".repeat(Math.round(i / 2))}${" ".repeat(20 - Math.round(i / 2))}| ${i * 30}/1200`).join("");
  const log = Array.from({ length: 1204 }, (_, i) => `step ${String(i + 1).padStart(4)}  loss ${(2.4 * Math.exp(-i / 400) + 0.08).toFixed(4)}  lr 3.0e-04`).join("\n") + "\n";
  const table = `<div>
<style scoped>
    .dataframe tbody tr th:only-of-type { vertical-align: middle; }
    .dataframe thead th { text-align: right; }
</style>
<table border="1" class="dataframe">
  <thead><tr style="text-align: right;"><th></th><th>region</th><th>quarter</th><th>units</th><th>revenue</th><th>margin</th></tr></thead>
  <tbody>
    <tr><th>0</th><td>West</td><td>Q1</td><td>1,204</td><td>$84,120</td><td>0.31</td></tr>
    <tr><th>1</th><td>East</td><td>Q1</td><td>986</td><td>$69,950</td><td>0.28</td></tr>
    <tr><th>2</th><td>North</td><td>Q1</td><td>742</td><td>$51,300</td><td>0.26</td></tr>
    <tr><th>3</th><td>South</td><td>Q1</td><td>1,118</td><td>$77,410</td><td>0.30</td></tr>
    <tr><th>4</th><td>Central</td><td>Q1</td><td>655</td><td>$44,980</td><td>0.24</td></tr>
  </tbody>
</table>
</div>`;
  const traceback = [
    `${E}[0;31m---------------------------------------------------------------------------${E}[0m`,
    `${E}[0;31mZeroDivisionError${E}[0m                         Traceback (most recent call last)`,
    `Cell ${E}[0;32mIn[7], line 3${E}[0m`,
    `${E}[1;32m      1${E}[0m ${E}[38;5;66;03m# share of revenue per unit, by region${E}[39;00m`,
    `${E}[1;32m      2${E}[0m totals ${E}[38;5;241m=${E}[39m df${E}[38;5;241m.${E}[39mgroupby(${E}[38;5;124m"region"${E}[39m)[${E}[38;5;124m"units"${E}[39m]${E}[38;5;241m.${E}[39msum()`,
    `${E}[0;32m----> 3${E}[0m share ${E}[38;5;241m=${E}[39m df[${E}[38;5;124m"revenue"${E}[39m] ${E}[38;5;241m/${E}[39m (totals[${E}[38;5;124m"Q2"${E}[39m] ${E}[38;5;241m-${E}[39m totals[${E}[38;5;124m"Q2"${E}[39m])`,
    "",
    `${E}[0;31mZeroDivisionError${E}[0m: division by zero`,
  ];
  return {
    nbformat: 4, nbformat_minor: 5,
    metadata: { kernelspec: { display_name: "Python 3 (ipykernel)", language: "python", name: "python3" }, language_info: { name: "python", version: "3.12.4" } },
    cells: [
      md("# Quarterly sales review\n\nRevenue per region, with the margin $m = \\frac{r - c}{r}$ for each quarter. The model below is refit on the cleaned rows.\n\n$$\\hat{y} = \\beta_0 + \\beta_1 x + \\varepsilon$$"),
      code(1, "import pandas as pd\nimport matplotlib.pyplot as plt\n\ndf = pd.read_csv(\"sales.csv\", parse_dates=[\"date\"])\nprint(f\"{len(df):,} rows, {df['region'].nunique()} regions\")", [
        { output_type: "stream", name: "stdout", text: ["4,705 rows, 5 regions\n"] },
      ]),
      code(2, "df.groupby([\"region\", \"quarter\"]).agg(units=(\"units\", \"sum\"), revenue=(\"revenue\", \"sum\")).head()", [
        { output_type: "execute_result", execution_count: 2, metadata: {}, data: { "text/html": lines(table), "text/plain": ["  region quarter  units  revenue  margin\n0   West      Q1   1204    84120    0.31"] } },
      ]),
      md("## Revenue by month\n\nThe dip in April is the warehouse move; nothing in the data explains it on its own."),
      code(3, "ax = df.resample(\"M\", on=\"date\")[\"revenue\"].sum().plot(figsize=(8, 4))\nax.set_title(\"Monthly revenue\")\nplt.show()", [
        { output_type: "display_data", metadata: { "image/png": { width: 640 } }, data: { "image/png": plotPng, "text/plain": ["<Figure size 800x400 with 1 Axes>"] } },
      ]),
      code(4, "from sklearn.linear_model import LinearRegression\nmodel = LinearRegression().fit(X_train, y_train)", [
        { output_type: "stream", name: "stderr", text: ["/opt/venv/lib/python3.12/site-packages/sklearn/base.py:493: UserWarning: X does not have valid feature names, but LinearRegression was fitted with feature names\n"] },
      ]),
      code(5, "# the credentials helper, kept out of the way\nfrom helpers import connect\nconn = connect(\"warehouse\")", [], { jupyter: { source_hidden: true } }),
      code(6, "for epoch in range(3):\n    train_one_epoch(model, loader, log_every=1)", [
        { output_type: "stream", name: "stdout", text: progress + "\n" },
        { output_type: "stream", name: "stdout", text: log },
      ]),
      code(7, "totals = df.groupby(\"region\")[\"units\"].sum()\nshare = df[\"revenue\"] / (totals[\"Q2\"] - totals[\"Q2\"])", [
        { output_type: "error", ename: "ZeroDivisionError", evalue: "division by zero", traceback },
      ]),
      code(null, "", []),
    ],
  };
}

/* ── The run ───────────────────────────────────────────────────────────── */

const W = 1440, H = 900;
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-notebook-viewer-home-"));
const app = await launchLiveApp({
  name: "notebook-viewer", inspect: true, timeoutMs: 60_000,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;

const VISIBLE = (sel) => `[...document.querySelectorAll(${js(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: an address, the Mac's owner, a home folder and the greeting's name are the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function shot(name, clip) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  const file = `${TAG}-${pass.mode}-${pass.theme}-${name}.png`;
  await app.screenshot(path.join(OUT, file), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};
const PASSES = [{ mode: "light", theme: "one" }, { mode: "dark", theme: "rosepine" }, { mode: "dark", theme: "catppuccin" }];
let pass = PASSES[0];

const PANE = VISIBLE(".documents-pane");
const homeRow = (name) => `[...(${PANE})?.querySelectorAll('section[aria-label="This session"] [data-entry]') ?? []].find((r) => r.querySelector('.nm')?.textContent === ${js(name)})`;
async function openFromHome(name) {
  await ev(`(() => { ${PANE}?.querySelector('.documents-home-tab .documents-tab-label')?.click(); return true; })()`);
  await until(() => ev(`!!${homeRow(name)}`), 15_000, `the home's row for ${name}`);
  await ev(`(() => { ${homeRow(name)}.querySelector('.library-open').click(); return true; })()`);
  await sleep(900);
}
/** Brings the cell holding `sel` to the top of its page, and lets it draw. */
async function toCell(root, sel, offset = 24) {
  const found = await ev(`(() => { const r = ${root}; const el = r?.querySelector(${js(sel)}); const cell = el?.closest('.nb-cell') ?? el; const sc = r?.querySelector('.nb-scroll');
    if (!cell || !sc) return false; sc.scrollTop += cell.getBoundingClientRect().top - sc.getBoundingClientRect().top - ${offset}; return true; })()`);
  await sleep(700);
  return found;
}
const click = (root, sel, text) => ev(`(() => { const b = [...(${root})?.querySelectorAll(${js(sel)}) ?? []].find((e) => ${text ? `e.textContent.trim().startsWith(${js(text)})` : "true"}); b?.click(); return !!b; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");

  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  // A begun session, so the wall is drawn behind it; the agent is the scripted one, never billed.
  await api.call("sessions.send", { id: session.id, text: "Read through the sales notebooks with me.", attachments: [], mentions: [] }).catch((e) => console.log("send", String(e)));
  await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 30_000, "the wall").catch(() => console.log("no wall drawn"));

  // ── The files ──
  const plot = await ev(`(() => { const c = document.createElement("canvas"); c.width = 800; c.height = 400; const x = c.getContext("2d");
    x.fillStyle = "#ffffff"; x.fillRect(0, 0, 800, 400); x.strokeStyle = "#000"; x.lineWidth = 1; x.strokeRect(70, 40, 700, 310);
    x.fillStyle = "#000"; x.font = "15px sans-serif"; x.fillText("Monthly revenue", 360, 28);
    const v = [62, 66, 71, 58, 64, 73, 79, 84, 81, 88, 93, 97]; const m = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    x.font = "12px sans-serif"; m.forEach((s, i) => x.fillText(s, 80 + i * 58, 368));
    [50, 60, 70, 80, 90, 100].forEach((t) => { const y = 350 - (t - 50) * 6; x.fillText(t + "k", 36, y + 4); x.strokeStyle = "#ddd"; x.beginPath(); x.moveTo(70, y); x.lineTo(770, y); x.stroke(); });
    x.strokeStyle = "#1f77b4"; x.lineWidth = 2.5; x.beginPath(); v.forEach((n, i) => { const px = 92 + i * 58, py = 350 - (n - 50) * 6; i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke();
    return c.toDataURL("image/png").split(",")[1]; })()`);
  const folder = space.folderPath;
  const files = [
    { name: "sales-review.ipynb", text: JSON.stringify(tourNotebook(plot), null, 1) },
    { name: "sales.ipynb", text: fs.readFileSync(path.join(FIXTURES, "sales.ipynb"), "utf8") },
    { name: "progress.ipynb", text: fs.readFileSync(path.join(FIXTURES, "progress.ipynb"), "utf8") },
    { name: "ipython2.ipynb", text: fs.readFileSync(path.join(FIXTURES, "ipython2.ipynb"), "utf8") },
    { name: "scratch.ipynb", text: JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [] }) },
    { name: "half-saved.ipynb", text: '{\n "cells": [\n  {\n   "cell_type": "markdown",\n   "source": ["# Draft' },
  ];
  for (const f of files) fs.writeFileSync(path.join(folder, f.name), f.text);
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  const now = Date.now();
  execFileSync("sqlite3", [path.join(app.home, "realm.db")], { input: files.map((f, i) =>
    `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES (${q(`${session.id}:nb${i + 1}`)}, ${q(session.id)}, ${100 + i}, 'output', ${q(path.join(folder, f.name))}, ${q(f.name)}, 'ipynb', ${now - i * 1000});`).join("\n") });

  await openSideTool(page, null, "Documents");
  await until(() => ev(`!!${homeRow("sales-review.ipynb")}`), 20_000, "the session's notebooks in the documents home");

  const ONLY = process.env.LIVE_MEASURE_ONLY ? "measure" : process.env.LIVE_FILM_ONLY ? "film" : null;
  if (ONLY === "film") { pass = PASSES[2]; await api.call("settings.set", { key: "ui.themeName.dark", value: "catppuccin" }); await api.call("settings.set", { key: "ui.theme", value: "dark" }); await sleep(1000); }
  for (pass of ONLY ? [] : PASSES) {
    await api.call("settings.set", { key: "ui.themeName.dark", value: pass.mode === "dark" ? pass.theme : "rosepine" });
    await api.call("settings.set", { key: "ui.theme", value: pass.mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(pass.mode)} && document.documentElement.dataset.theme === ${js(pass.theme)}`), 10_000, `${pass.mode} ${pass.theme}`);
    await sleep(1000);
    const tag = `${pass.mode} ${pass.theme}`;

    // ── 1. A documents tab ──
    await openFromHome("sales-review.ipynb");
    const panel = await rectOf(`${PANE}.closest('.panel')`);
    const isPage = await until(() => ev(`!!${PANE}?.querySelector('.nb-page .nb-cell') || !!${PANE}?.querySelector('.cm-content')`), 15_000, "the notebook open").then(() => ev(`!!${PANE}.querySelector('.nb-page')`));
    // The tab comes back where the last pass left it; each pass starts its stills from the top.
    await ev(`(() => { const sc = ${PANE}?.querySelector('.nb-scroll'); if (sc) sc.scrollTop = 0; return true; })()`);
    await sleep(400);
    if (!isPage) {
      await shot("docs-top", panel);
    } else {
      const top = await ev(`(() => { const p = ${PANE}; return { modes: [...p.querySelectorAll('.documents-modes button')].map((b) => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')),
        kernel: p.querySelector('.nb-kernel')?.textContent, state: p.querySelector('.documents-state')?.textContent,
        counts: [...p.querySelectorAll('.nb-count')].map((c) => c.textContent).filter(Boolean).slice(0, 3),
        math: !!p.querySelector('.nb-md .katex'), hl: p.querySelectorAll('.nb-source .hljs-keyword, .nb-source .hljs-string').length }; })()`);
      // In the space's folder the cells edit and runs are saved, so the head says Saved.
      row(`${tag}: the tab opens on Notebook, saved, the kernel line over highlighted code with its count`,
        top.modes.join() === "Notebook*,Source" && top.kernel === "Python 3 (ipykernel) · 10 cells" && top.state === "Saved" && top.counts[0] === "[1]" && top.math && top.hl > 0, top);
      await shot("docs-top", panel);

      await toCell(PANE, ".nb-html table.dataframe");
      const table = await ev(`(() => { const t = ${PANE}.querySelector('.nb-html table.dataframe'); const card = t?.closest('.md-table');
        return { card: !!card, styled: ${PANE}.querySelectorAll('.nb-html [style], .nb-html style').length, cardBg: card && getComputedStyle(card).backgroundColor }; })()`);
      row(`${tag}: a pandas table takes the table card, with no style of its own`, table.card && table.styled === 0, table);
      await shot("docs-table", panel);

      await toCell(PANE, ".nb-img");
      const img = await ev(`(() => { const i = ${PANE}.querySelector('.nb-img'); return i && { w: Math.round(i.getBoundingClientRect().width), natural: i.naturalWidth, outline: getComputedStyle(i).outlineColor }; })()`);
      row(`${tag}: the plot draws at its notebook width, with the picture's edge`, img?.natural === 800 && img.w <= 640, img);
      await shot("docs-plot", panel);

      await toCell(PANE, ".nb-error");
      await click(PANE, ".nb-error .btn-quiet", "Show traceback");
      await sleep(600);
      const trace = await ev(`(() => { const t = ${PANE}.querySelector('.nb-trace'); const spans = [...(t?.querySelectorAll('span[style]') ?? [])];
        const row = ${PANE}.querySelector('.nb-error .nb-status'); const g = row?.querySelector('.nb-error-glyph');
        return { coloured: new Set(spans.map((s) => getComputedStyle(s).color)).size, glyph: g && getComputedStyle(g).color, text: row && getComputedStyle(row.querySelector('.nb-error-text')).color,
          sentence: row?.textContent, escapes: (t?.textContent ?? '').includes('\\x1b') }; })()`);
      row(`${tag}: the error is a status row, red only on its glyph, its traceback opened in the terminal's colours`,
        trace.coloured >= 3 && trace.glyph !== trace.text && /ZeroDivisionError: division by zero/.test(trace.sentence) && !trace.escapes, trace);
      await shot("docs-error", panel);

      await toCell(PANE, ".nb-long", 180);
      const fold = await ev(`(() => { const l = ${PANE}.querySelector('.nb-long'); return { shown: l?.querySelector(':scope > pre').textContent.trim().split('\\n').length, button: l?.querySelector('.nb-more')?.textContent,
        progress: [...${PANE}.querySelectorAll('.nb-text')].find((p) => p.textContent.startsWith('Epoch'))?.textContent }; })()`);
      // The progress bar and the log are one stdout stream, joined: the bar's last state, then 1,204 steps.
      row(`${tag}: a 1,205-line log folds at 40 under Show all, and a progress bar is its last state`,
        fold.shown === 40 && fold.button === "Show all 1,205 lines" && /^Epoch 3\/3: 100%[^\n]*1200\/1200\nstep    1 /.test(fold.progress ?? ""), fold);
      await shot("docs-long-folded", panel);
      await click(PANE, ".nb-more", "Show all");
      await sleep(700);
      await shot("docs-long-open", panel);
      await click(PANE, ".nb-more", "Show fewer");
      await sleep(400);

      await toCell(PANE, ".nb-hidden", 120);
      const hidden = await ev(`[...${PANE}.querySelectorAll('.nb-hidden')].map((b) => b.textContent)`);
      row(`${tag}: a cell whose author hid its code folds to one quiet line`, hidden.includes("Code hidden · Show"), hidden);
      await shot("docs-hidden", panel);

      await click(PANE, ".documents-modes button", "Source");
      await until(() => ev(`!!${PANE}.querySelector('.cm-content')`), 10_000, "the Source view");
      await sleep(600);
      const source = await ev(`(() => { const c = ${PANE}.querySelector('.cm-content'); return { editable: c.getAttribute('contenteditable'), json: c.textContent.includes('"nbformat"'),
        coloured: new Set([...c.querySelectorAll('span')].map((s) => getComputedStyle(s).color)).size }; })()`);
      row(`${tag}: Source is the JSON, highlighted and read-only`, source.editable === "false" && source.json && source.coloured >= 2, source);
      await shot("docs-source", panel);
      await click(PANE, ".documents-modes button", "Notebook");
      await sleep(400);

      await openFromHome("scratch.ipynb");
      const empty = await until(() => ev(`${PANE}.querySelector('.documents-editor .empty-state')?.textContent ?? null`), 10_000, "the empty notebook");
      row(`${tag}: a notebook with no cells is the empty state`, empty === "Empty notebookThis notebook has no cells yet.", { empty });
      await shot("docs-empty", panel);

      await openFromHome("half-saved.ipynb");
      const broken = await until(() => ev(`${PANE}.querySelector('.nb-problem')?.textContent ?? null`), 10_000, "the broken notebook");
      row(`${tag}: a notebook that is not JSON says so, with Show source`, broken === "This notebook isn't valid JSON.Show source", { broken });
      await shot("docs-broken", panel);
    }

    // ── 2. The viewer, from a Library tile ──
    await ev(`(() => { document.querySelector('.app-rail .rail-btn[aria-label^="Library"]')?.click(); return true; })()`);
    const tile = `[...document.querySelectorAll('.libpage :is(.gi, .li)')].find((t) => t.querySelector('.nm')?.textContent === 'sales-review.ipynb')`;
    await until(() => ev(`!!${tile}`), 15_000, "the notebook in the Library");
    await ev(`(() => { ${tile}.querySelector('.library-open').click(); return true; })()`);
    await until(() => ev(`!!document.querySelector('.media-viewer')`), 10_000, "the viewer");
    const viewerPage = await until(() => ev(`!!document.querySelector('.media-viewer .nb-page .nb-cell') || !!document.querySelector('.media-viewer img.media-viewer-img[src]')`), 20_000, "the notebook on the stage")
      .then(() => ev(`!!document.querySelector('.media-viewer .nb-page')`), () => false);
    await sleep(900);
    if (viewerPage) {
      const v = await ev(`(() => { const s = document.querySelector('.media-viewer .nb-stage'); const sc = s?.querySelector('.nb-scroll'); const pg = s?.querySelector('.nb-page');
        return { scrolls: sc && getComputedStyle(sc).overflowY, card: pg && getComputedStyle(pg).backgroundColor, width: pg && Math.round(pg.getBoundingClientRect().width), kernel: pg?.querySelector('.nb-kernel')?.textContent }; })()`);
      row(`${tag}: the viewer draws the notebook as a page the stage scrolls, on the stage's own ground`,
        v.scrolls === "auto" && v.card === "rgba(0, 0, 0, 0)" && v.kernel === "Python 3 (ipykernel) · 10 cells", v);
    }
    await shot("viewer-top");
    if (viewerPage) {
      const VIEWER = `document.querySelector('.media-viewer')`;
      await toCell(VIEWER, ".nb-html table.dataframe");
      await shot("viewer-table");
    }
    await ev(`(() => { ${STORE}.getState().closeViewer(); return true; })()`);
    await until(() => ev(`!document.querySelector(".media-viewer")`), 5_000, "the viewer closed");
    await ev(`(() => { document.querySelector('.app-rail .rail-btn[aria-label^="Library"]')?.click(); return true; })()`);
    await until(() => ev(`!!${PANE}`), 10_000, "the session's side panel again");
  }

  // ── 3. A 20 MB notebook: the first cell's paint, and ten screens of scrolling ──
  if (TAG !== "before" && ONLY !== "film") {
    const noise = await ev(`(() => { const out = []; for (let k = 0; k < 4; k++) { const c = document.createElement("canvas"); c.width = 520; c.height = 380; const x = c.getContext("2d");
      const d = x.createImageData(520, 380); for (let i = 0; i < d.data.length; i += 4) { const v = (Math.random() * 255) | 0; d.data[i] = v; d.data[i + 1] = (v * (k + 1)) & 255; d.data[i + 2] = 255 - v; d.data[i + 3] = 255; }
      x.putImageData(d, 0, 0); out.push(c.toDataURL("image/png").split(",")[1]); } return out; })()`);
    const cells = [];
    for (let i = 0; i < 600; i++) {
      if (i % 2 === 0) cells.push(md(`## Step ${i / 2 + 1}\n\nWhat this step does, and why the numbers below move the way they do. The margin is $m_{${i}} = r - c$.`));
      else if (i % 10 === 1) cells.push(code(i, `plot_step(${i})`, [{ output_type: "display_data", metadata: {}, data: { "image/png": noise[(i / 10 | 0) % 4], "text/plain": ["<Figure>"] } }]));
      else cells.push(code(i, `result = transform(df, step=${i})\nresult.describe()`, [{ output_type: "stream", name: "stdout", text: Array.from({ length: 12 }, (_, j) => `row ${j}: ${(i * j) % 97}\n`) }]));
    }
    const big = JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: { kernelspec: { display_name: "Python 3 (ipykernel)", language: "python" } }, cells }, null, 1);
    const bigPath = path.join(folder, "generated-20mb.ipynb");
    fs.writeFileSync(bigPath, big);
    const mb = big.length / 1024 / 1024;
    await ev(`(() => { window.__nbPaint = null; window.__nbT0 = null; window.__nbSeen = [];
      new PerformanceObserver((list) => { for (const e of list.getEntries()) { window.__nbSeen.push({ id: e.identifier, renderTime: e.renderTime, loadTime: e.loadTime, startTime: e.startTime });
        // Only this open's paint: the tour's first cell, opened earlier, wears the same mark.
        if (e.identifier === "notebook-first-cell" && window.__nbPaint === null && e.startTime >= (window.__nbT0 ?? Infinity)) window.__nbPaint = e.renderTime || e.startTime; } }).observe({ type: "element", buffered: true }); return true; })()`);
    const t0 = await ev(`(() => { window.__nbT0 = performance.now(); ${STORE}.getState().openViewer({ files: [{ path: ${js(bigPath)} }], index: 0 }); return window.__nbT0; })()`);
    const paint = await until(() => ev(`window.__nbPaint !== null && window.__nbPaint`), 30_000, "the first cell's paint").catch(() => null);
    const firstPaint = paint === null ? null : Math.round(paint - t0);
    const seen = await ev(`window.__nbSeen`);
    row(`a ${mb.toFixed(1)} MB notebook of 600 cells and 60 plots paints its first cell under 1.5 s`, firstPaint !== null && firstPaint < 1500, { firstPaintMs: firstPaint, mb: +mb.toFixed(1), entries: seen.slice(-2), marked: await ev(`document.querySelector('[elementtiming]')?.outerHTML.slice(0, 80) ?? null`) });
    await sleep(1500);
    const scroll = await ev(`new Promise((done) => { const sc = document.querySelector('.media-viewer .nb-scroll'); const goal = sc.clientHeight * 10; const start = sc.scrollTop;
      const frames = []; let last = performance.now();
      const step = (now) => { frames.push(now - last); last = now; sc.scrollTop += sc.clientHeight / 12;
        if (sc.scrollTop - start >= goal || sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1) { done({ frames: frames.length, worst: Math.round(Math.max(...frames.slice(1))), screens: +((sc.scrollTop - start) / sc.clientHeight).toFixed(1), over50: frames.slice(1).filter((f) => f > 50).length }); return; }
        requestAnimationFrame(step); };
      requestAnimationFrame(step); })`);
    row("ten screens of that notebook scroll with no frame over 50 ms", scroll.screens >= 10 && scroll.worst <= 50, scroll);
    await ev(`(() => { ${STORE}.getState().closeViewer(); return true; })()`);
    fs.rmSync(bigPath, { force: true });
  }
  if (TAG !== "before") {
    // ── 4. The film: the tour scrolled top to bottom, and its log's fold opened ──
    if (FILM && ONLY !== "measure") {
      const frames = path.join(OUT, "frames");
      fs.mkdirSync(frames, { recursive: true });
      await ev(`(() => { ${STORE}.getState().openViewer({ files: [{ path: ${js(path.join(folder, "sales-review.ipynb"))} }], index: 0 }); return true; })()`);
      await until(() => ev(`!!document.querySelector('.media-viewer .nb-page .nb-cell')`), 15_000, "the tour in the viewer");
      await sleep(1200);
      await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
      await stub();
      let n = 0;
      page.on("Page.screencastFrame", (f) => {
        fs.writeFileSync(path.join(frames, `f${String(n++).padStart(3, "0")}.jpg`), Buffer.from(f.data, "base64"));
        page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
      });
      await page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
      await sleep(500);
      await ev(`new Promise((done) => { const sc = document.querySelector('.media-viewer .nb-scroll'); const t0 = performance.now(); const to = sc.scrollHeight - sc.clientHeight;
        const step = (now) => { const k = Math.min(1, (now - t0) / 5000); sc.scrollTop = to * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2); k < 1 ? requestAnimationFrame(step) : done(true); }; requestAnimationFrame(step); })`);
      await sleep(600);
      // Back up to the log's fold, low in the view so the lines it opens come in under it.
      await ev(`new Promise((done) => { const sc = document.querySelector('.media-viewer .nb-scroll'); const b = sc.querySelector('.nb-more');
        const from = sc.scrollTop, to = from + b.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight * 0.55, t0 = performance.now();
        const step = (now) => { const k = Math.min(1, (now - t0) / 1200); sc.scrollTop = from + (to - from) * (1 - (1 - k) ** 3); k < 1 ? requestAnimationFrame(step) : done(true); }; requestAnimationFrame(step); })`);
      await sleep(500);
      await click(`document.querySelector('.media-viewer')`, ".nb-more", "Show all");
      await sleep(900);
      await ev(`new Promise((done) => { const sc = document.querySelector('.media-viewer .nb-scroll'); const from = sc.scrollTop, t0 = performance.now();
        const step = (now) => { const k = Math.min(1, (now - t0) / 1500); sc.scrollTop = from + sc.clientHeight * 0.6 * (1 - (1 - k) ** 3); k < 1 ? requestAnimationFrame(step) : done(true); }; requestAnimationFrame(step); })`);
      await sleep(600);
      await page.send("Page.stopScreencast");
      await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
      console.log(`FILM ${n} frames`);
    }
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
