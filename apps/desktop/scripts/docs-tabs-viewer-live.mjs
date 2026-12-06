/**
 * Live check and captures for the Documents tab's row of open files, one picture viewer in the side
 * panel, and no glass on the documents pane or the media viewer (12-05).
 *
 *   pnpm build && node apps/desktop/scripts/docs-tabs-viewer-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, writes a note and a test card
 * into the space's folder and a second card outside it, and makes the three this session's files. Then,
 * in light and dark:
 *
 *   1. The Documents tab: opened from the side panel's "+", with the note and the card open, the strip
 *      holds the Documents tab and the open files are a second row of tabs under it, inside the pane.
 *   2. The picture from the Documents pane: the card opens as a tab on the viewer's stage — the dotted
 *      canvas on the theme's --canvas, the zoom bar with Mark up, a middle drag that pans at fit.
 *   3. The read-only picture: the card from outside the space opens the same way, its head saying
 *      Read-only.
 *   4. The picture from the Library: the same card from the Library page opens in the window viewer,
 *      and its canvas and zoom bar are the pane's, control for control. Its head row is opaque: it
 *      computes to --canvas, and a patch of it reads the same with the stand-in stripes under the
 *      window moved half a period.
 *   5. No glass: no element a selector of documents.css or media.css matches computes a backdrop-filter.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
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

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-docs-tabs-viewer-live");
fs.mkdirSync(OUT, { recursive: true });
const STYLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/renderer/src/styles");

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

/** Every selector documents.css and media.css write, reduced to what `querySelectorAll` can match. */
function selectorsOf(file) {
  const css = fs.readFileSync(path.join(STYLES, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Set();
  for (const m of css.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
    for (const raw of m[1].split(",")) {
      const sel = raw.replace(/::?[\w-]+(\([^)]*\))?/g, (p) => (/^:(is|where|not|has)\(/.test(p) ? p : "")).trim();
      if (sel && !/^(:root|from|to|\d)/.test(sel)) out.add(sel);
    }
  }
  return [...out];
}
const SELECTORS = [...selectorsOf("documents.css"), ...selectorsOf("media.css")];

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "docs-tabs-viewer", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com");
  return true; })()`);

/** The stand-in for the desktop: diagonal stripes, moved half a period by `shift`. */
const backdrop = (shift) => ev(`(() => {
  let st = document.getElementById("ground-backdrop");
  if (!st) { st = document.createElement("style"); st.id = "ground-backdrop"; document.head.append(st); }
  st.textContent = "html { background: repeating-linear-gradient(45deg, #ff1f5a 0 24px, #00d9ff 24px 48px, #ffe600 48px 72px, #2a1bff 72px 96px) ${shift ? 48 : 0}px 0 / auto fixed !important; }";
  return true; })()`);

async function grab(clip) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  return data;
}
const diff = (a, b) => ev(`(async () => {
  const load = async (d) => { const img = new Image(); img.src = "data:image/png;base64," + d; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0);
    return x.getImageData(0, 0, img.width, img.height).data; };
  const [p, q] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
  const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  let max = 0; for (let i = 0; i < p.length; i += 4) max = Math.max(max, Math.abs(lum(p, i) - lum(q, i)));
  return { maxDelta: +max.toFixed(1) };
})()`);
async function stillOverStripes(clip) {
  const pair = [];
  for (const shift of [false, true]) { await backdrop(shift); await sleep(250); pair.push(await grab(clip)); }
  return diff(pair[0], pair[1]);
}

/** The ground a surface computes, beside what --canvas resolves to on the same page. */
const groundOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const c = getComputedStyle(e);
  const probe = document.createElement("div"); probe.style.background = "var(--canvas)"; document.body.append(probe);
  const canvas = getComputedStyle(probe).backgroundColor; probe.remove();
  return { backgroundColor: c.backgroundColor, canvasToken: canvas, dots: /radial-gradient/.test(c.backgroundImage), backdropFilter: c.backdropFilter || "none" }; })()`);

/** What a stage offers: the canvas's ground, and the zoom bar's controls by name. */
const stageOf = (scope) => ev(`(() => { const root = ${scope}; const cv = root?.querySelector(".media-viewer-canvas"); if (!cv) return null;
  const probe = document.createElement("div"); probe.style.background = "var(--canvas)"; document.body.append(probe);
  const canvas = getComputedStyle(probe).backgroundColor; probe.remove();
  const bar = root.querySelector('[role=group][aria-label="Zoom"]'); const tools = bar ? getComputedStyle(bar) : null;
  return { ground: getComputedStyle(cv).backgroundColor, canvasToken: canvas, dots: /radial-gradient/.test(getComputedStyle(cv).backgroundImage),
    controls: [...(bar?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? "readout"),
    bar: tools && { background: tools.backgroundColor, backdropFilter: tools.backdropFilter || "none", shadow: tools.boxShadow.slice(0, 60) } }; })()`);

const translate = (scope) => ev(`(() => { const f = ${scope}?.querySelector(".media-viewer-frame"); const m = /translate\\((-?[\\d.]+)px, (-?[\\d.]+)px\\)/.exec(f?.style.transform ?? ""); return m ? { x: +m[1], y: +m[2] } : null; })()`);
const mouse = (type, x, y, button, buttons) => page.send("Input.dispatchMouseEvent", { type, x, y, button, buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
async function middleDrag(scope, dx, dy) {
  const c = await rectOf(`${scope}?.querySelector(".media-viewer-canvas")`);
  const x = Math.round(c.x + c.width / 2), y = Math.round(c.y + c.height / 3);
  await mouse("mousePressed", x, y, "middle", 4);
  for (let i = 1; i <= 6; i++) await mouse("mouseMoved", x + (dx * i) / 6, y + (dy * i) / 6, "middle", 4);
  await mouse("mouseReleased", x + dx, y + dy, "middle", 0);
  await sleep(150);
}

const PANE = VISIBLE(".documents-pane");
const VIEWER = `document.querySelector(".media-viewer")`;
const homeRow = (name) => `[...(${PANE})?.querySelectorAll('section[aria-label="This session"] [data-entry]') ?? []].find((r) => r.querySelector('.nm')?.textContent === ${JSON.stringify(name)})`;
async function openFromHome(name) {
  await ev(`(() => { ${PANE}?.querySelector('.documents-home-tab .documents-tab-label')?.click(); return true; })()`);
  await until(() => ev(`!!${homeRow(name)}`), 15_000, `the home's row for ${name}`);
  await ev(`(() => { ${homeRow(name)}.querySelector('.library-open').click(); return true; })()`);
}
async function pictureInPane() {
  await until(() => ev(`(() => { const i = ${PANE}?.querySelector(".documents-editor img.media-viewer-img"); return !!i && i.naturalWidth > 0 && !!${PANE}.querySelector(".media-viewer-frame")?.style.transform; })()`), 20_000, "the card on the pane's stage");
  await sleep(500);
}

/** Every element a documents.css or media.css selector matches that computes a backdrop-filter. */
const blurred = () => ev(`(() => { const hits = []; const seen = new Set();
  for (const sel of ${JSON.stringify(SELECTORS)}) { let els; try { els = document.querySelectorAll(sel); } catch { continue; }
    for (const e of els) { if (seen.has(e)) continue; seen.add(e); const f = getComputedStyle(e).backdropFilter;
      if (f && f !== "none") hits.push({ sel, cls: String(e.className).slice(0, 60), filter: f }); } }
  return { matched: seen.size, hits }; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  // Never a billed turn: the session runs on the scripted agent, and nothing is sent to it.
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});

  // The files: a note and a test card in the space's folder, and a second card outside it.
  const dataUrl = await ev(`(() => { const c = document.createElement("canvas"); c.width = 1600; c.height = 1000; const x = c.getContext("2d");
    const cols = ["#e8e8e8", "#e6d23a", "#3ad6e6", "#3ae66a", "#d63ae6", "#e63a3a", "#3a5ae6"];
    cols.forEach((col, i) => { x.fillStyle = col; x.fillRect(i * c.width / cols.length, 0, c.width / cols.length + 1, 750); });
    x.fillStyle = "#202020"; x.fillRect(0, 750, 1600, 250); x.fillStyle = "#ffffff"; x.font = "600 96px sans-serif"; x.fillText("Test card", 560, 910);
    return c.toDataURL("image/png"); })()`);
  const png = Buffer.from(dataUrl.split(",")[1], "base64");
  const elsewhere = path.join(app.scratch, "elsewhere");
  fs.mkdirSync(path.join(space.folderPath, "shots"), { recursive: true });
  fs.mkdirSync(elsewhere, { recursive: true });
  const files = [
    { abs: path.join(space.folderPath, "plan.md"), name: "plan.md", ext: "md" },
    { abs: path.join(space.folderPath, "shots", "test-card.png"), name: "test-card.png", ext: "png" },
    { abs: path.join(elsewhere, "outside-card.png"), name: "outside-card.png", ext: "png" },
  ];
  fs.writeFileSync(files[0].abs, "# Plan\n\nThe launch checklist, and who owns each step.\n");
  fs.writeFileSync(files[1].abs, png);
  fs.writeFileSync(files[2].abs, png);
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  const now = Date.now();
  execFileSync("sqlite3", [path.join(app.home, "realm.db")], { input: files.map((f, i) =>
    `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES (${q(`${session.id}:${i + 1}`)}, ${q(session.id)}, ${i + 1}, 'output', ${q(f.abs)}, ${q(f.name)}, ${q(f.ext)}, ${now - i * 1000});`).join("\n") });

  await openSideTool(page, null, "Documents");
  await until(() => ev(`!!${homeRow("test-card.png")}`), 20_000, "the session's rows");

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await backdrop(false);

    // ── 1. The Documents tab's second row ──
    await openFromHome("plan.md");
    await until(() => ev(`!!${PANE}?.querySelector('.documents-editor')`), 15_000, "the note open");
    await openFromHome("test-card.png");
    await pictureInPane();
    const tabs = await ev(`(() => { const pane = ${PANE}; const panel = pane.closest('.panel'); const bar = panel?.querySelector(':scope > .panel-bar');
      const docTab = [...(bar?.querySelectorAll('[role=tab]') ?? [])].find((t) => t.textContent.trim().startsWith('Documents'));
      const row = pane.querySelector('[role=tablist][aria-label="Open documents"]');
      const b = bar?.getBoundingClientRect(), r = row?.getBoundingClientRect();
      return { stripTabs: [...(bar?.querySelectorAll('[role=tab]') ?? [])].map((t) => t.textContent.trim()), documentsSelected: docTab?.getAttribute('aria-selected') ?? null,
        rowInBar: !!(bar && row && bar.contains(row)), rowTop: r && Math.round(r.top), barBottom: b && Math.round(b.bottom),
        rowTabs: [...(row?.querySelectorAll('.documents-tab:not(.documents-home-tab)') ?? [])].map((t) => t.textContent.trim()) }; })()`);
    row(`${mode}: the strip holds the Documents tab, and the open files are a second row under it`,
      tabs.documentsSelected === "true" && !tabs.rowInBar && tabs.rowTop >= tabs.barBottom - 1 && tabs.rowTabs.includes("plan") && tabs.rowTabs.includes("test-card")
        && !tabs.stripTabs.some((t) => t === "plan" || t === "test-card"), tabs);
    await stub();
    const panel = await rectOf(`${PANE}.closest('.panel')`);
    await app.screenshot(path.join(OUT, `${mode}-docs-tabs-row.png`), { x: panel.x, y: Math.max(0, panel.y - 8), width: panel.width, height: Math.min(260, panel.height) });
    await app.screenshot(path.join(OUT, `${mode}-window.png`));

    // ── 2. The picture from the Documents pane ──
    const paneStage = await stageOf(PANE);
    row(`${mode}: a picture from the Documents pane is the viewer's stage: dots on --canvas, the zoom bar and Mark up`,
      paneStage?.ground === paneStage?.canvasToken && paneStage.dots && ["Zoom out", "readout", "Zoom in", "Mark up"].every((n) => paneStage.controls.includes(n)), paneStage);
    const before = await translate(PANE);
    await middleDrag(PANE, 80, 40);
    const after = await translate(PANE);
    row(`${mode}: in the pane, a middle drag at fit pans the picture`, !!before && !!after && Math.round(after.x - before.x) === 80 && Math.round(after.y - before.y) === 40, { before, after });
    const fit = await ev(`${PANE}.querySelector('.media-viewer-zoom')?.textContent ?? null`);
    await ev(`(() => { ${PANE}.querySelector('[aria-label="Zoom in"]')?.click(); return true; })()`);
    await sleep(200);
    const zoomed = await ev(`${PANE}.querySelector('.media-viewer-zoom')?.textContent ?? null`);
    row(`${mode}: in the pane, Zoom in zooms`, /\d+%/.test(fit ?? "") && /\d+%/.test(zoomed ?? "") && zoomed !== fit, { fit, zoomed });
    await stub();
    await app.screenshot(path.join(OUT, `${mode}-pane-picture.png`), panel);

    // ── 3. The read-only picture ──
    await openFromHome("outside-card.png");
    await pictureInPane();
    const readOnly = await stageOf(PANE);
    const head = await ev(`${PANE}.querySelector('.documents-head')?.innerText.replace(/\\s+/g, ' ') ?? null`);
    const paneHead = await groundOf(`${PANE}.querySelector('.documents-head')`);
    const ph = await rectOf(`${PANE}.querySelector('.documents-head')`);
    const paneHeadStill = await stillOverStripes({ x: ph.x + 4, y: ph.y + 4, width: Math.min(200, ph.width - 8), height: ph.height - 8 });
    await backdrop(false);
    row(`${mode}: over a picture, the pane's head row is opaque too: --canvas, and the same over moved stripes`,
      paneHead?.backgroundColor === paneHead?.canvasToken && paneHeadStill.maxDelta <= 2, { paneHead, paneHeadStill });
    row(`${mode}: a read-only picture from outside the space gets the same stage`,
      /Read-only/.test(head ?? "") && readOnly?.ground === readOnly?.canvasToken && readOnly.dots && JSON.stringify(readOnly.controls) === JSON.stringify(paneStage.controls), { head, readOnly });
    await stub();
    await app.screenshot(path.join(OUT, `${mode}-pane-picture-readonly.png`), panel);

    // ── 5. No glass in the pane ──
    const paneGlass = await blurred();
    row(`${mode}: nothing documents.css or media.css styles in the pane computes a backdrop-filter`, paneGlass.hits.length === 0 && paneGlass.matched > 20, paneGlass);

    // ── 4. The picture from the Library page ──
    await ev(`(() => { document.querySelector('.app-rail .rail-btn[aria-label^="Library"]')?.click(); return true; })()`);
    const tile = `[...document.querySelectorAll('.libpage :is(.gi, .li)')].find((t) => t.querySelector('.nm')?.textContent === 'test-card.png')`;
    await until(() => ev(`!!${tile}`), 15_000, "the card in the Library");
    await ev(`(() => { ${tile}.querySelector('.library-open').click(); return true; })()`);
    await until(() => ev(`(() => { const i = document.querySelector(".media-viewer img.media-viewer-img"); return !!i && i.naturalWidth > 0; })()`), 20_000, "the card in the window viewer");
    await sleep(600);
    const libStage = await stageOf(VIEWER);
    row(`${mode}: the Library's viewer and the pane's are one stage: the same ground, dots and zoom bar`,
      libStage?.ground === paneStage.ground && libStage.dots && JSON.stringify(libStage.controls) === JSON.stringify(paneStage.controls)
        && libStage.bar?.background === paneStage.bar?.background, { library: libStage, pane: paneStage });
    const lb = await translate(VIEWER);
    await middleDrag(VIEWER, 80, 40);
    const la = await translate(VIEWER);
    row(`${mode}: in the Library's viewer, a middle drag at fit pans the picture`, !!lb && !!la && Math.round(la.x - lb.x) === 80 && Math.round(la.y - lb.y) === 40, { before: lb, after: la });
    const headGround = await groundOf(`document.querySelector(".media-viewer-head")`);
    const hr = await rectOf(`document.querySelector(".media-viewer-head")`);
    const headStill = await stillOverStripes({ x: hr.x + hr.width / 2 - 120, y: hr.y + 6, width: 240, height: hr.height - 12 });
    await backdrop(false);
    row(`${mode}: the viewer's head row is opaque: --canvas, and the same over stripes moved half a period`,
      headGround?.backgroundColor === headGround?.canvasToken && headGround.backdropFilter === "none" && headStill.maxDelta <= 2, { headGround, headStill });
    const viewerGlass = await blurred();
    row(`${mode}: nothing documents.css or media.css styles in the window viewer computes a backdrop-filter`, viewerGlass.hits.length === 0, viewerGlass);
    await stub();
    await app.screenshot(path.join(OUT, `${mode}-library-viewer.png`));
    await ev(`(() => { ${STORE}.getState().closeViewer(); return true; })()`);
    await until(() => ev(`!document.querySelector(".media-viewer")`), 5_000, "the viewer closed");
    // Back to the session, for the next face.
    await ev(`(() => { document.querySelector('.app-rail .rail-btn[aria-label^="Library"]')?.click(); return true; })()`);
    await until(() => ev(`!!${PANE}`), 10_000, "the session's side panel again");
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
