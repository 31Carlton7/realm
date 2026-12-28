/**
 * Live check and captures for the window frame's edge (12-24): the rim's light line along the top and
 * down the sides, and the shadow beside the sidebar.
 *
 *   pnpm build && node apps/desktop/scripts/frame-edge-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, at 2 device pixels per point,
 * and in the default dark and light, then the owner's (Atomize by night, One by day, Sky Canyon behind
 * the panes, the pane at 0), shows in turn: a session with its side panel open, the same with it closed,
 * the image viewer, the Library, Settings, Code review (the PR viewer), a teammate's Computer and the
 * side panel expanded to the whole host. For each it captures the window and reads:
 *
 *   - the pixel rows across the rim's top edge, at the sidebar, the session, whatever is on the right
 *     and just short of the right-hand corner;
 *   - the pixel columns across the rim's left edge, beside the rail, and across the right-hand sheet's
 *     line, the panel's or the panes', with the gap from it to the window's edge;
 *   - the window's last painted column: the capture again with the page's own ground a colour nothing
 *     in the app uses, so a column nothing paints shows as that colour (12-26: the packaged app showed
 *     its material down the last point beside the floating panel);
 *
 * and prints them, with the rim line's width in points: the run of device rows (or columns) from the rim
 * inward that keep the line's colour and stand off the ground under them. It also saves the top-left
 * corner and the viewer's top edge as crops, and shoots the sidebar's edge in dark at three frame
 * strengths (the prompter's lift, and the two proposed values) for the sheet.
 *
 * LIVE_TAG=before only prints: it runs on a build without the change, so nothing there is asserted.
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-frame-edge-live");
const TAG = process.env.LIVE_TAG ?? "after";
const AFTER = TAG !== "before";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && AFTER) process.exitCode = 1;
  console.log(`${pass ? "PASS" : AFTER ? "FAIL" : "SEEN"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

/** The frame's dark-face values, side by side on the sheet. The shipped one is whatever the build has. */
const STRENGTHS = {
  prompter: "inset 0 1px 0 rgb(255 255 255 / 0.06), 0 0 0 0.5px rgb(0 0 0 / 0.45), 0 6px 18px -8px rgb(0 0 0 / 0.5)",
  a: "0 0 0 0.5px rgb(0 0 0 / 0.3), 0 6px 18px -8px rgb(0 0 0 / 0.3)",
  b: "0 0 0 0.5px rgb(0 0 0 / 0.2), 0 6px 18px -8px rgb(0 0 0 / 0.18)",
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

/** The owner's look, and the one theme in it that is his own import rather than one Realm ships. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
/** The page's own ground for the second capture: a colour no theme has, so an unpainted pixel is plain. */
const UNPAINTED = [255, 0, 255];

const W = 1440, H = 900, DPR = 2;
const app = await launchLiveApp({
  name: "frame-edge", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const S = `${STORE}.getState()`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro");
  return true; })()`);

async function shoot(file, clip) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  if (file) fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  return data;
}

/** Device-pixel RGB along a line of a window capture: a column (`x` fixed, `y0..y1`) or a row. CSS
 *  coordinates in, device pixels out. */
const line = (png, at) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const c = cv.getContext("2d"); c.drawImage(img, 0, 0);
  const at = ${js({ x: null, y: null, ...at })}, d = ${DPR}, out = [];
  if (at.x !== null) { const px = Math.round(at.x * d); for (let py = Math.round(at.y0 * d); py < Math.round(at.y1 * d); py++) out.push([...c.getImageData(px, py, 1, 1).data.slice(0, 3)]); }
  else { const py = Math.round(at.y * d); for (let px = Math.round(at.x0 * d); px < Math.round(at.x1 * d); px++) out.push([...c.getImageData(px, py, 1, 1).data.slice(0, 3)]); }
  return out; })()`);

const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** The edge across `px`, read from outside the rim in, with the rim's own first pixel at `edge` and
 *  the ground under it at `inside`: the contact pixel just outside, and the line, the run of pixels
 *  from the rim inward that stand 3 levels or more off that ground, lighter (dark) or darker (light),
 *  and keep the line's own colour: a dotted texture whose first row lies under the line is not the line. */
function edgeOf(px, edge, inside) {
  const ground = lum(px[inside]);
  const own = (p) => p.every((v, c) => Math.abs(v - px[edge][c]) <= 6);
  let linePx = 0;
  for (let i = edge; i < inside && Math.abs(lum(px[i]) - ground) >= 3 && own(px[i]); i++) linePx++;
  return { linePx, linePt: linePx / DPR, line: px[edge], contact: px[edge - 1], ground: px[inside] };
}

const fmt = (px) => px.map((p) => p.join(",")).join(" | ");

/** The window's material is not in a capture, so the panes' see-through ground comes out clear; the
 *  theme's page stands in for it, so every pixel read is a colour. Again after a reload. */
const ground = () => ev(`(() => { let st = document.getElementById("ground"); if (!st) { st = document.createElement("style"); st.id = "ground"; document.head.append(st); }
  st.textContent = "html { background: var(--page) !important; }"; return true; })()`);

/** The frame's geometry: its box, and where its rim's top runs (the title row's height under it). */
const frame = async () => {
  const f = await rectOf(`document.querySelector(".workspace-frame")`);
  const top = await ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-top"))`);
  const sidebar = await rectOf(`document.querySelector(".sidebar")`);
  const side = await rectOf(`document.querySelector("#side-panel")`);
  // The right-hand sheet's outer edge: the floating panel's, or the panes' own line (\`.main::after\`).
  const sheetRight = await ev(`(() => { const ends = [];
    const main = document.querySelector(".main"); if (main) ends.push(main.getBoundingClientRect().right - parseFloat(getComputedStyle(main, "::after").right));
    const body = document.querySelector('.panehost[data-panel="beside"] > .view-panel > .panel > .panel-body');
    if (body && body.getBoundingClientRect().width > 0) ends.push(body.getBoundingClientRect().right);
    return Math.max(...ends); })()`);
  const corner = await ev(`parseFloat(getComputedStyle(document.querySelector(".main"), "::after").borderTopRightRadius)`);
  return { ...f, rimTop: f.y + top, sidebar, side, sheetRight, corner, windowRight: await ev("window.innerWidth") };
};

/** Every device column at the window's right edge that nothing paints, along a row: the run, from the
 *  last column inward, of pixels in the page's own ground, which the second capture made UNPAINTED. */
async function unpainted(png, y) {
  const px = (await line(png, { y, x0: W - 12, x1: W })).reverse();
  let n = 0;
  while (n < px.length && px[n].every((v, i) => Math.abs(v - UNPAINTED[i]) <= 2)) n++;
  return n;
}

/** Read and print the edges of the window as it stands, save it and its corner, and assert on them. */
async function measure(look, view, extra = {}) {
  await stub();
  await sleep(300);
  const png = await shoot(`${look.name}-${view}.png`);
  const g = await frame();
  const y0 = g.rimTop - 3, y1 = g.rimTop + 6;
  const edgeRow = 3 * DPR, insideRow = 5 * DPR;
  const at = {
    sidebar: g.sidebar && g.sidebar.width > 40 ? g.x + Math.min(120, g.sidebar.width / 2) : null,
    middle: g.x + g.width / 2,
    right: g.side ? g.side.x + g.side.width / 2 : g.x + g.width - 60,
    // Just short of where the right-hand sheet's corner begins, so a step into the corner shows.
    corner: g.sheetRight - g.corner - 2,
    ...extra,
  };
  const top = {};
  for (const [name, x] of Object.entries(at)) {
    if (x === null) continue;
    const px = await line(png, { x, y0, y1 });
    top[name] = edgeOf(px, edgeRow, insideRow);
    console.log(`  ${look.name} ${view} top@${name} x=${Math.round(x)} rows ${y0}..${y1}: ${fmt(px)}`);
  }
  const y = g.rimTop + 220;
  const leftPx = await line(png, { y, x0: g.x - 3, x1: g.x + 6 });
  const left = edgeOf(leftPx, 3 * DPR, 5 * DPR);
  console.log(`  ${look.name} ${view} left y=${Math.round(y)} cols ${g.x - 3}..${g.x + 6}: ${fmt(leftPx)}`);
  // The right-hand line stands the gap in from the window's edge (12-24), so it is read where it runs:
  // from 3 pt outside the sheet's edge in to 6 pt inside it.
  const rightPx = (await line(png, { y, x0: g.sheetRight - 6, x1: g.sheetRight + 3 })).reverse();
  const right = edgeOf(rightPx, 3 * DPR, 5 * DPR);
  console.log(`  ${look.name} ${view} right y=${Math.round(y)} sheet ends at ${g.sheetRight} cols (outside in): ${fmt(rightPx)}`);
  const edgePx = await line(png, { y, x0: W - 12, x1: W });
  console.log(`  ${look.name} ${view} window edge y=${Math.round(y)} last 12 pt: ${fmt(edgePx)}`);
  // Again with the page's own ground UNPAINTED, for the window's last painted column, under the title row
  // and below it, top to foot.
  await ev(`(() => { document.getElementById("ground").textContent = "html { background: rgb(${UNPAINTED.join(" ")}) !important; }"; return true; })()`);
  await sleep(250);
  const bare = await shoot(`${look.name}-${view}-unpainted.png`);
  await ev(`(() => { document.getElementById("ground").textContent = "html { background: var(--page) !important; }"; return true; })()`);
  await sleep(250);
  const ys = { title: g.rimTop / 2, rim: g.rimTop + 4, middle: g.rimTop + 220, foot: H - 3 };
  const bareCols = {};
  for (const [name, at] of Object.entries(ys)) bareCols[name] = await unpainted(bare, at);
  const lastPainted = Math.min(...Object.values(bareCols).map((n) => W * DPR - 1 - n));
  console.log(`  ${look.name} ${view} unpainted device columns at the right edge ${js(bareCols)}, last painted ${lastPainted} of ${W * DPR - 1}`);
  await shoot(`${look.name}-${view}-corner.png`, { x: g.x - 6, y: g.rimTop - 6, width: 34, height: 34 });
  await shoot(`${look.name}-${view}-corner-right.png`, { x: g.windowRight - 34, y: g.rimTop - 6, width: 34, height: 34 });
  const pts = (v) => v.linePt;
  const gap = g.windowRight - g.sheetRight;
  const observed = { top: Object.fromEntries(Object.entries(top).map(([k, v]) => [k, pts(v)])), left: pts(left), right: pts(right), gap, unpainted: bareCols, lastPainted, detail: { top, left, right } };
  row(`${look.name} ${view}: the rim's line is one point along the top wherever it runs, and down both sides`,
    [...Object.values(top), left, right].every((v) => v.linePx === DPR), observed);
  row(`${look.name} ${view}: the right-hand line stands the pane gap in from the window's edge, and every column to the edge is painted`,
    Math.abs(gap - 8) < 0.01 && Object.values(bareCols).every((n) => n === 0), { gap, unpainted: bareCols, lastPainted });
  return { png, g };
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DPR, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(async () => { try { await window.realm?.motion?.set?.("off"); } catch {} return true; })()`);
  await ground();

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const sessionId = await ev(`(() => { const s = ${S}; return s.items.find((i) => i.kind === "session")?.refId ?? null; })()`);
  const spaceId = await ev(`${S}.activeSpaceId`);

  // The test card for the viewer, drawn in the page and written to the scratch home.
  const card = path.join(app.home, "test-card.png");
  const dataUrl = await ev(`(() => { const c = document.createElement("canvas"); c.width = 640; c.height = 400; const x = c.getContext("2d");
    const cols = ["#e8e8e8", "#e6d23a", "#3ad6e6", "#3ae66a", "#d63ae6", "#e63a3a", "#3a5ae6"];
    cols.forEach((col, i) => { x.fillStyle = col; x.fillRect(i * c.width / cols.length, 0, c.width / cols.length + 1, 300); });
    x.fillStyle = "#202020"; x.fillRect(0, 300, 640, 100); x.fillStyle = "#ffffff"; x.font = "600 40px sans-serif"; x.fillText("Test card", 230, 365);
    return c.toDataURL("image/png"); })()`);
  fs.writeFileSync(card, Buffer.from(dataUrl.split(",")[1], "base64"));

  // The side panel, on a new tab beside the session.
  await openSideTool(page, null, "New tab");
  await until(() => rectOf(`document.querySelector("#side-panel")`), 15_000, "the side panel");
  // A teammate, for its Computer.
  const mate = await api.call("teammates.create", { spaceId, agentKind: "fake", name: "Ground", handle: "ground", brief: "" });
  await sleep(800);

  const looks = [{ name: "default-dark", mode: "dark" }, { name: "default-light", mode: "light" },
    { name: "his-dark", mode: "dark", his: true }, { name: "his-light", mode: "light", his: true }];
  const sheets = [];
  for (const look of looks) {
    if (look.his && !(await ev(`${S}.background !== null && JSON.stringify(${S}.background).includes("sky-canyon")`))) {
      fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
      fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
      for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
      await page.send("Page.reload");
      await sleep(1000);
      await until(() => ev(`!!document.querySelector(".app") && !document.querySelector(".onboarding")`), 30_000, "the window after the look's reload");
      await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DPR, mobile: false });
      await ground();
      await ev(`(async () => { const s = ${S}; await s.revealSession(${js(sessionId)}, s.activeSpaceId); return true; })()`).catch(() => {});
      // The session may come back on its sign-in card rather than its prompter: its pane is what counts.
      await until(() => rectOf(`document.querySelector(".panehost > .view-main")`), 30_000, "the session after the look's reload");
      await sleep(600);
      if (!(await rectOf(`document.querySelector("#side-panel")`))) await openSideTool(page, null, "New tab");
      await until(() => rectOf(`document.querySelector("#side-panel")`), 15_000, "the side panel after the look's reload");
    }
    await api.call("settings.set", { key: "ui.theme", value: look.mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(look.mode)}`), 10_000, look.name);
    await sleep(600);
    const shadow = await ev(`getComputedStyle(document.querySelector(".workspace-frame"), "::after").boxShadow`);
    const names = await ev(`(() => { const s = ${S}; return { theme: s.themeNames, background: s.background, pane: s.paneAlpha }; })()`);
    console.log(`${look.name}: ${js(names)}, --shadow-frame computes to ${shadow}`);

    // ── A session with its side panel, and with it closed ──
    const { g } = await measure(look, "session");
    await ev(`(async () => { await ${S}.toggleSidePanes(); return true; })()`);
    await until(async () => !(await rectOf(`document.querySelector("#side-panel")`)), 10_000, "the side panel closed");
    await sleep(700);
    await measure(look, "closed");
    await ev(`(async () => { await ${S}.toggleSidePanes(); return true; })()`);
    await until(() => rectOf(`document.querySelector("#side-panel")`), 10_000, "the side panel back");
    await sleep(700);

    // ── The image viewer ──
    await ev(`(() => { const s = ${S}; s.openViewer({ files: [{ path: ${js(card)} }], spaceId: s.activeSpaceId }); return true; })()`);
    await until(() => ev(`(() => { const i = document.querySelector("img.media-viewer-img"); return !!i && i.naturalWidth > 0; })()`), 20_000, "the test card in the viewer");
    await sleep(700);
    const viewer = await measure(look, "viewer");
    await shoot(`${look.name}-viewer-top.png`, { x: viewer.g.x + viewer.g.width - 260, y: viewer.g.rimTop - 12, width: 260, height: 40 });
    await ev(`(() => { ${S}.closeViewer(); return true; })()`);
    await until(() => ev(`!document.querySelector(".media-viewer")`), 5_000, "the viewer closed");

    // ── Full pages ──
    for (const [view, open] of [["library", `s.openDestinationPage("library-page")`], ["settings", `s.openSettingsPage()`], ["pr-viewer", `s.openDestinationPage("code-review-page")`]]) {
      await ev(`(async () => { const s = ${S}; await ${open}; return true; })()`);
      await until(() => rectOf(`document.querySelector(".page-overlay")`), 10_000, view);
      await sleep(900);
      await measure(look, view);
      await ev(`(() => { ${S}.closePageOverlay(); return true; })()`);
      await until(() => ev(`!document.querySelector(".page-overlay")`), 5_000, `${view} closed`);
      await sleep(300);
    }

    // ── A teammate's Computer, beside its chat ──
    await ev(`(async () => { await ${S}.showTeammateComputer(${js(mate.id)}); return true; })()`);
    await until(() => ev(`!!document.querySelector("#side-panel .computer-pane, #side-panel [class*=computer]")`), 15_000, "the Computer tab").catch(() => {});
    await sleep(900);
    await measure(look, "computer");

    // ── The side panel expanded over the host ──
    await ev(`(async () => { const s = ${S}; const find = (n) => n.type === "leaf" ? (n.tabs ? n : null) : n.children.map(find).find(Boolean) ?? null;
      const panel = find(s.layout); if (panel) await s.focusPaneFull(panel.id); return true; })()`);
    await until(() => ev(`!!document.querySelector("#side-panel[data-full]")`), 10_000, "the expanded side panel");
    await sleep(800);
    await measure(look, "expanded");
    await ev(`(async () => { await ${S}.unfocusPane(); return true; })()`);
    await sleep(600);
    // Back to the session the panel serves, for the next look.
    await ev(`(async () => { const s = ${S}; await s.revealSession(${js(sessionId)}, s.activeSpaceId); return true; })()`).catch(() => {});
    await sleep(600);

    // ── The sidebar's edge at each strength, in one place: the dark faces only, where they differ ──
    if (look.mode !== "dark") continue;
    const clip = { x: g.x - 58, y: g.rimTop - 34, width: 230, height: 300 };
    for (const [name, value] of Object.entries(STRENGTHS)) {
      await ev(`(() => { let st = document.getElementById("strength"); if (!st) { st = document.createElement("style"); st.id = "strength"; document.head.append(st); }
        st.textContent = ${js(look.mode === "dark" ? `:root { --shadow-frame: ${value}; }` : "")}; return true; })()`);
      await sleep(250);
      await shoot(`${look.name}-strength-${name}.png`, clip);
      sheets.push(`${look.name}-strength-${name}.png`);
    }
    await ev(`(() => { document.getElementById("strength")?.remove(); return true; })()`);
    await sleep(250);
  }
  console.log(`SHOT ${sheets.join(" ")}`);
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await shoot("failure.png").catch(() => {});
} finally {
  await app.stop();
}
