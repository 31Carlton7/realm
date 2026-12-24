/**
 * Live check and captures for the window frame's edge (12-24): the rim's light line along the top and
 * down the sides, and the shadow beside the sidebar.
 *
 *   pnpm build && node apps/desktop/scripts/frame-edge-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, at 2 device pixels per point,
 * and in Rosé Pine dark and One light shows, in turn: a session with its side panel open, the image
 * viewer, the Library, Settings, Code review (the PR viewer), a teammate's Computer and the side panel
 * expanded to the whole host. For each it captures the window and reads:
 *
 *   - the pixel rows across the rim's top edge, at the sidebar, the session and whatever is on the right;
 *   - the pixel columns across the rim's left edge, beside the rail, and its right edge;
 *
 * and prints them, with the light line's width in points: the run of device rows (or columns) after the
 * rim's dark contact pixel that stand lighter than the ground under them. It also saves the top-left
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
/** The edge across `px`, which runs from outside the rim (index 0) to the ground under it (`inside`):
 *  - `lightPx`, the light line: after the darkest pixel near the edge (the contact edge), the run of
 *    pixels standing at least 3 levels over the ground inside. Dark's measure.
 *  - `edgePx`, the whole edge: every pixel before `inside` that stands 3 levels past BOTH grounds, out
 *    and in, either way. Light's measure, where the rim's line is darker than the paper. */
function edgeOf(px, edge, inside) {
  const out = lum(px[0]), ground = lum(px[inside]);
  let dark = edge - 2;
  for (let i = edge - 2; i <= edge + 1; i++) if (lum(px[i]) < lum(px[dark])) dark = i;
  let lightPx = 0;
  for (let i = dark + 1; i < inside && lum(px[i]) >= ground + 3; i++) lightPx++;
  const lo = Math.min(out, ground) - 3, hi = Math.max(out, ground) + 3;
  const edgePx = px.slice(1, inside).filter((p) => lum(p) < lo || lum(p) > hi).length;
  return { lightPx, edgePx, lightPt: lightPx / DPR, edgePt: edgePx / DPR, contact: px[dark], ground: px[inside], outside: px[0] };
}

const fmt = (px) => px.map((p) => p.join(",")).join(" | ");

/** The frame's geometry: its box, and where its rim's top runs (the title row's height under it). */
const frame = async () => {
  const f = await rectOf(`document.querySelector(".workspace-frame")`);
  const top = await ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-top"))`);
  const sidebar = await rectOf(`document.querySelector(".sidebar")`);
  const side = await rectOf(`document.querySelector("#side-panel")`);
  return { ...f, rimTop: f.y + top, sidebar, side };
};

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
  const rightPx = (await line(png, { y, x0: g.x + g.width - 6, x1: g.x + g.width + 3 })).reverse();
  const right = edgeOf(rightPx, 3 * DPR, 5 * DPR);
  console.log(`  ${look.name} ${view} right y=${Math.round(y)} cols (outside in): ${fmt(rightPx)}`);
  await shoot(`${look.name}-${view}-corner.png`, { x: g.x - 6, y: g.rimTop - 6, width: 34, height: 34 });
  await shoot(`${look.name}-${view}-corner-right.png`, { x: g.x + g.width - 28, y: g.rimTop - 6, width: 34, height: 34 });
  const pts = (v) => ({ light: v.lightPt, edge: v.edgePt });
  const observed = { top: Object.fromEntries(Object.entries(top).map(([k, v]) => [k, pts(v)])), left: pts(left), right: pts(right), detail: { top, left, right } };
  if (look.mode === "dark") {
    row(`${look.name} ${view}: the light line is one point along the top wherever it runs, and down both sides`,
      [...Object.values(top), left, right].every((v) => v.lightPx === DPR), observed);
  } else {
    row(`${look.name} ${view}: the edge along the top is as wide as the edge down the sides`,
      Object.values(top).every((v) => v.edgePx === left.edgePx) && left.edgePx === right.edgePx, observed);
  }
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

  const looks = [{ name: "rosepine-dark", mode: "dark", theme: "rosepine" }, { name: "one-light", mode: "light", theme: "one" }];
  const sheets = [];
  for (const look of looks) {
    await ev(`(async () => { const s = ${S}; await s.setThemeName(${js(look.mode)}, ${js(look.theme)}); await s.setThemePref(${js(look.mode)}); return true; })()`);
    await until(() => ev(`document.documentElement.dataset.mode === ${js(look.mode)}`), 10_000, look.name);
    await sleep(600);
    const shadow = await ev(`getComputedStyle(document.querySelector(".workspace-frame"), "::after").boxShadow`);
    console.log(`${look.name}: --shadow-frame computes to ${shadow}`);

    // ── A session with its side panel ──
    const { g } = await measure(look, "session");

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

    // ── The sidebar's edge at each strength, in one place ──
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
