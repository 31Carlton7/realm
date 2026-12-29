/**
 * The right pane's edge beside Settings ▸ Devices, against the sidebar's (run with: pnpm build && node
 * apps/desktop/scripts/settings-border-live.mjs).
 *
 * Reported 12-26: in light mode, with Pane translucency at 0 and a background on, the Settings pane's
 * 1 pt line read near black along its top and left, where the sidebar's read light grey. The sidebar's
 * line lies on the rim's opaque ground; the pane's lay on the pane's see-through ground, so it showed
 * whatever was behind the window.
 *
 * A CDP capture has no window material in it (design.md), so the material is stood in for by the
 * capture's default background, set to the near black his own screenshot measured on that line
 * (26, 26, 34). Anything see-through under a line comes out that colour; anything opaque does not.
 *
 * Cases: a fresh home's defaults, then his look (light theme One, Pane translucency 0, Sidebar 55,
 * Sky Canyon), each in light and dark. His dark theme is one he imported, so dark runs the default.
 * Rows: the pane's top and left line each within a small distance of the sidebar's top line. Captures
 * of the whole window go to LIVE_OUT_DIR.
 *
 * Reported 12-26 too: along the pane's top-left corner, between the line and the picture, a run of
 * pixels read far darker than either (117 between 219 and 227 in his light look). So each of the
 * sheet's four corners is read as well, on Settings and on a session beside the floating side panel:
 * the darkest pixel in the corner's square, against the darkest of what legitimately lies there (the
 * line past the curve, the ground just inside it, and the frame's colour outside the curve).
 *
 * Over a background the line's own ground runs a line's width on inside it, under the panes, which only
 * works where a pane paints something opaque over that band. Two places paint nothing there (review of
 * #1529): a session in Native terminal, whose TUI draws no wall, and the media viewer over a text file,
 * a page of Markdown or a sound, whose stage is clear. So for each, under the defaults and his look,
 * light and dark, the sheet's straight left, right and bottom edges are read 1 to 3 device px inside the
 * line, against the pane's own ground a few px further in, and its corners as above. The session is set
 * to the scripted agent, which has no TUI, so no agent's CLI starts: its pane shows its note.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/settings-border");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const MATERIAL = { r: 26, g: 26, b: 34, a: 1 };
const NEAR = 24;
/* The band is `--page` beside the pane's canvas: #f6f6f6 on white in default light, 15 apart. */
const EDGE_NEAR = 6;
const HIS_LOOK = { "ui.themeName.light": "one", "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.background": "sky-canyon" };

const scratch = fs.mkdtempSync(path.join(process.env.LIVE_SCRATCH_DIR ?? os.tmpdir(), "realm-settings-border-"));
const home = path.join(scratch, "home");
fs.mkdirSync(home, { recursive: true });

const httpPort = await freePort();
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");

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
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

let app = null, api = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: five minutes"); void teardown().finally(() => process.exit(9)); }, 300_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  web.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

const evalIn = (expr) => app.page.eval(expr);

async function theme(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(600);
}

async function openSettings(tab) {
  const has = () => evalIn(`!!document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]')`);
  if (!(await has())) await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(has, 10_000, "Settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]').click(), true`);
  await until(() => evalIn(`!!document.querySelector('[data-setting="computers"]')`), 10_000, "Devices");
}

/** Where each line is, in CSS px: the pane's sheet (`.main::after`) and the sidebar's (`.workspace-frame::after`). */
const GEOMETRY = `(() => {
  const line = (el, pseudo) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el, pseudo);
    const left = r.left + parseFloat(s.left), top = r.top + parseFloat(s.top);
    return { left, top, right: r.right - parseFloat(s.right), bottom: r.bottom - parseFloat(s.bottom), w: parseFloat(s.borderTopWidth) };
  };
  return { pane: line(document.querySelector('.main'), '::after'), sidebar: line(document.querySelector('.workspace-frame'), '::after') };
})()`;

/** The colour of each line, read off a full capture at 2x: the line's device pixels, averaged. */
const READ = (b64, spots) => `(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(b64)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const ctx = cv.getContext("2d"); ctx.drawImage(img, 0, 0);
  const out = {};
  for (const [name, [x, y, w, h]] of Object.entries(${js(spots)})) {
    const px = ctx.getImageData(x, y, w, h).data; const sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) { sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2]; }
    const n = px.length / 4; out[name] = sum.map((v) => Math.round(v / n));
  }
  return out;
})()`;

const dist = (a, b) => Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));

/** The sheet's line and corner, in CSS px. */
const SHEET = `(() => {
  const el = document.querySelector('.main'), r = el.getBoundingClientRect(), s = getComputedStyle(el, '::after');
  return { left: r.left + parseFloat(s.left), top: r.top + parseFloat(s.top), right: r.right - parseFloat(s.right),
    bottom: r.bottom - parseFloat(s.bottom), w: parseFloat(s.borderTopWidth), radius: parseFloat(s.borderTopLeftRadius) };
})()`;

/** Each corner of the sheet, read off a capture at 2x: the darkest pixel in the corner's square, and
 *  what may lie there: the line just past the curve on both sides, the darkest of the ground just
 *  inside it, and the frame's colour at the square's outer corner, outside the curve. */
const CORNERS = (b64, g) => `(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(b64)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const ctx = cv.getContext("2d"); ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  const g = ${js(g)}, S = 2, w = Math.max(1, Math.round(g.w * S)), r = Math.ceil(g.radius * S);
  const rgb = (x, y) => { const i = (y * img.width + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const lum = (c) => (c[0] + c[1] + c[2]) / 3;
  const L = Math.round(g.left * S), T = Math.round(g.top * S), R = Math.round(g.right * S) - 1, B = Math.round(g.bottom * S) - 1;
  const out = {};
  for (const [name, ox, oy, sx, sy] of [["topLeft", L, T, 1, 1], ["topRight", R, T, -1, 1], ["bottomLeft", L, B, 1, -1], ["bottomRight", R, B, -1, -1]]) {
    const at = (i, j) => rgb(ox + sx * i, oy + sy * j);
    let darkest = null;
    for (let i = 0; i < r + 2; i++) for (let j = 0; j < r + 2; j++) {
      const c = at(i, j); if (!darkest || lum(c) < lum(darkest.rgb)) darkest = { rgb: c, x: ox + sx * i, y: oy + sy * j };
    }
    const avg = (cells) => cells.reduce((a, c) => a.map((v, k) => v + c[k] / cells.length), [0, 0, 0]).map(Math.round);
    const past = [], across = [], ground = [];
    for (let k = 0; k < 16; k++) for (let m = 0; m < w; m++) { past.push(at(r + 4 + k, m)); across.push(at(m, r + 4 + k)); }
    for (let k = 0; k < 16; k++) for (let m = 0; m < 6; m++) { ground.push(at(r + 4 + k, w + 1 + m)); ground.push(at(w + 1 + m, r + 4 + k)); }
    const groundMin = ground.reduce((a, c) => (lum(c) < lum(a) ? c : a));
    const refs = { line: avg(past), lineAcross: avg(across), ground: groundMin, frame: at(0, 0) };
    const ref = Object.values(refs).reduce((a, c) => (lum(c) < lum(a) ? c : a));
    out[name] = { darkest, refs, ref, below: Math.round(lum(ref) - lum(darkest.rgb)) };
  }
  return out;
})()`;

async function measureCorners(tag, where) {
  await evalIn(`document.activeElement?.blur?.(), true`);
  await sleep(300);
  const g = await evalIn(SHEET);
  const shot = await app.page.send("Page.captureScreenshot", { format: "png" });
  const file = path.join(OUT_DIR, `${tag}-corners.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  console.log(`SCREENSHOT ${file}`);
  console.log(`  ${tag} sheet: ${js(g)}`);
  const c = await evalIn(CORNERS(shot.data, g));
  for (const [name, v] of Object.entries(c)) {
    check(`${tag}: ${where}, the ${name.replace(/[A-Z]/, (m) => ` ${m.toLowerCase()}`)} corner has nothing darker than its line or ground`, v.below <= NEAR, v);
  }
}

/** Each straight edge of the sheet, read off a capture at 2x: the device px 0, 1 and 2 inside its line,
 *  each averaged along a run of 40, against the pane's own ground 12 to 20 px in along the same run. The
 *  left and right are read at the sheet's middle height; the foot a sixth of the way along, clear of a
 *  prompter centred over it. */
const EDGES = (b64, g) => `(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(b64)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const ctx = cv.getContext("2d"); ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  const g = ${js(g)}, S = 2, w = Math.max(1, Math.round(g.w * S));
  const rgb = (x, y) => { const i = (y * img.width + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const L = Math.round(g.left * S), T = Math.round(g.top * S), R = Math.round(g.right * S) - 1, B = Math.round(g.bottom * S) - 1;
  const midY = Math.round((T + B) / 2), footX = Math.round(L + (R - L) / 6);
  const avg = (cells) => cells.reduce((a, c) => a.map((v, k) => v + c[k] / cells.length), [0, 0, 0]).map(Math.round);
  const dist = (a, b) => Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  const out = {};
  // [name, the pixel at depth k from the line's inner edge, at step j along the run]
  for (const [name, at] of [
    ["left", (k, j) => rgb(L + w + k, midY - 20 + j)],
    ["right", (k, j) => rgb(R - w - k, midY - 20 + j)],
    ["bottom", (k, j) => rgb(footX - 20 + j, B - w - k)],
  ]) {
    const run = (k) => avg(Array.from({ length: 40 }, (_, j) => at(k, j)));
    const inside = [0, 1, 2].map(run);
    const ground = avg([12, 14, 16, 18, 20].map(run));
    out[name] = { inside, ground, worst: Math.max(...inside.map((c) => dist(c, ground))) };
  }
  return out;
})()`;

/** `wall`: the pane lays its own wall, which covers the edge, so what is read there is not the `--page`
 *  band showing through. Where the wall differs from `--page` 12 to 20 px in, that is the whole check;
 *  where it does not, there is nothing to tell them apart by and the edge is held to the wall instead. */
async function measureEdges(tag, where, wall = false) {
  await evalIn(`document.activeElement?.blur?.(), true`);
  await sleep(300);
  const g = await evalIn(SHEET);
  const shot = await app.page.send("Page.captureScreenshot", { format: "png" });
  const file = path.join(OUT_DIR, `${tag}-edges.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  console.log(`SCREENSHOT ${file}`);
  const page = await evalIn(`getComputedStyle(document.documentElement).getPropertyValue('--page').trim()`);
  const e = await evalIn(EDGES(shot.data, g));
  const pageRgb = wall ? await evalIn(`(() => { const c = document.createElement("canvas").getContext("2d"); c.fillStyle = ${js(page)}; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); })()`) : null;
  for (const [name, v] of Object.entries(e)) {
    if (wall && dist(v.ground, pageRgb) > EDGE_NEAR) {
      const worst = Math.min(...v.inside.map((c) => dist(c, pageRgb)));
      check(`${tag}: ${where}, just inside the ${name} line is the wall, not the page band (${page}) showing through`, worst > EDGE_NEAR, { ...v, pageRgb, worst });
    } else {
      check(`${tag}: ${where}, just inside the ${name} line is the pane's own ground, not the line's (${page})`, v.worst <= EDGE_NEAR, v);
    }
  }
}

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** The session beside the panel in Native terminal, then each file in the media viewer: edges and corners
 *  in light and dark under the current look (`look`). The session goes back to Chat view after. */
async function measureBare(look) {
  const lead = await evalIn(`(() => { const id = document.querySelector('.panehost .view-main .panel[data-item]')?.dataset.item;
    return ${STORE}.getState().items.find((i) => i.id === id)?.refId ?? null; })()`);
  if (!lead) throw new Error("no session in the main panes");
  await api.call("sessions.setAgent", { id: lead, agentKind: "fake" });
  await evalIn(`${STORE}.getState().setSessionView(${js(lead)}, "native").then(() => true)`);
  await until(() => evalIn(`!!document.querySelector('.panehost .view-main .session-tui .session-tui-note')`), 15_000, "Native terminal's note");
  await sleep(600);
  const over = await evalIn(`document.querySelector('.panehost .view-main .panel[data-item]')?.hasAttribute('data-over-wall') ?? null`);
  console.log(`  ${look} native: the pane over a wall ${js(over)}`);
  for (const mode of ["light", "dark"]) {
    await theme(mode);
    await measureEdges(`${look}-${mode}-native`, "a session in Native terminal");
    await measureCorners(`${look}-${mode}-native`, "a session in Native terminal");
  }
  await evalIn(`${STORE}.getState().setSessionView(${js(lead)}, "chat").then(() => true)`);
  await until(() => evalIn(`!document.querySelector('.panehost .view-main .session-tui') && !!document.querySelector('.panehost .view-main .session-pane')`), 15_000, "back to Chat view");
  const back = await evalIn(`document.querySelector('.panehost .view-main .panel[data-item]')?.hasAttribute('data-over-wall') ?? null`);
  check(`${look}: back in Chat view, the session lays its own wall again`, back === false, back);
  await sleep(600);
  await measureEdges(`${look}-dark-chat`, "a session back in Chat view", true);

  for (const [name, settle] of [["notes.txt", ".media-viewer-stage"], ["README.md", ".media-viewer-stage"], ["tone.wav", ".media-viewer-stage"]]) {
    const file = path.join(app.home, name);
    await evalIn(`(() => { const s = ${STORE}; s.getState().openViewer({ files: [{ path: ${js(file)} }], spaceId: s.getState().activeSpaceId }); return true; })()`);
    await until(() => evalIn(`!!document.querySelector(${js(settle)}) && document.body.hasAttribute('data-media-viewer')`), 15_000, `${name} in the viewer`);
    await sleep(1200);
    const kind = name.split(".")[1];
    for (const mode of ["light", "dark"]) {
      await theme(mode);
      await measureEdges(`${look}-${mode}-viewer-${kind}`, `the media viewer over ${name}`);
      await measureCorners(`${look}-${mode}-viewer-${kind}`, `the media viewer over ${name}`);
    }
    await evalIn(`${STORE}.getState().closeViewer(), true`);
    await until(() => evalIn(`!document.body.hasAttribute('data-media-viewer')`), 10_000, "the viewer closed");
    await sleep(400);
  }
}

/** A second of silence as a WAV: the viewer's sound player, with nothing to decode but a header. */
function silentWav() {
  const rate = 8000, n = rate, b = Buffer.alloc(44 + n);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); b.fill(128, 44);
  return b;
}

/** Settings put away, a new session, and a new tab beside it in the floating side panel. */
async function openPanel() {
  const command = (name) => app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", ${js(name)})`);
  if (await evalIn(`!!document.querySelector('.page-overlay')`)) {
    for (const type of ["keyDown", "keyUp"]) await app.page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await until(() => evalIn(`!document.querySelector('.page-overlay')`), 10_000, "Settings put away");
  }
  if (await evalIn(`!!document.querySelector('.panehost[data-panel="beside"]')`)) return;
  await command("session.new");
  await until(() => evalIn(`!!document.querySelector('.panehost .view-main .session-pane')`), 15_000, "a session in the pane");
  await command("pane.newTab");
  await until(() => evalIn(`!!document.querySelector('.panehost[data-panel="beside"] .panel[data-rim-right]')`), 15_000, "the side panel beside the session");
  await sleep(800);
}

async function measure(tag) {
  await evalIn(`document.activeElement?.blur?.(), true`);
  await sleep(300);
  const g = await evalIn(GEOMETRY);
  const S = 2, w = Math.max(1, Math.round(g.pane.w * S));
  const midX = Math.round(((g.pane.left + g.pane.right) / 2) * S), midY = Math.round(((g.pane.top + g.pane.bottom) / 2) * S);
  const sbMidX = Math.round(((g.sidebar.left + g.sidebar.right) / 2) * S);
  const spots = {
    paneTop: [midX - 20, Math.round(g.pane.top * S), 40, w],
    paneLeft: [Math.round(g.pane.left * S), midY - 20, w, 40],
    paneRight: [Math.round(g.pane.right * S) - w, midY - 20, w, 40],
    paneBottom: [midX - 20, Math.round(g.pane.bottom * S) - w, 40, w],
    sidebarTop: [sbMidX - 20, Math.round(g.sidebar.top * S), 40, w],
  };
  const shot = await app.page.send("Page.captureScreenshot", { format: "png" });
  const file = path.join(OUT_DIR, `${tag}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  console.log(`SCREENSHOT ${file}`);
  const c = await evalIn(READ(shot.data, spots));
  console.log(`  ${tag}: ${js(c)}`);
  const ref = c.sidebarTop;
  check(`${tag}: the pane's top line reads as the sidebar's`, dist(c.paneTop, ref) <= NEAR, { pane: c.paneTop, sidebar: ref, distance: dist(c.paneTop, ref) });
  check(`${tag}: the pane's left line reads as the sidebar's`, dist(c.paneLeft, ref) <= NEAR, { pane: c.paneLeft, sidebar: ref, distance: dist(c.paneLeft, ref) });
}

async function main() {
  app = await launchLiveApp({
    name: "settings-border", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), SHELL: "/usr/bin/false", REALM_FAKE_CLOUD: "gcp,blaxel", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.writeFileSync(path.join(app.home, "notes.txt"), "Launch notes\n\nCut the build at noon.\nShip once it installs.\n");
  fs.writeFileSync(path.join(app.home, "README.md"), "# Atlas\n\nA short page of Markdown, read as a page.\n");
  fs.writeFileSync(path.join(app.home, "tone.wav"), silentWav());
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Edge check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });

  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Edge check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.page.send("Emulation.setDefaultBackgroundColorOverride", { color: MATERIAL });
  // A runner reports Reduce Transparency, which makes every pane solid and so hides what this measures.
  await app.page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  await openSettings("devices");
  for (const mode of ["light", "dark"]) { await theme(mode); await measure(`defaults-${mode}`); await measureCorners(`defaults-${mode}`, "on Settings"); }
  await openPanel();
  for (const mode of ["light", "dark"]) { await theme(mode); await measureCorners(`defaults-${mode}-panel`, "beside the side panel"); }
  await measureBare("defaults");

  for (const [key, value] of Object.entries(HIS_LOOK)) await api.call("settings.set", { key, value });
  await sleep(800);
  for (const mode of ["light", "dark"]) { await theme(mode); await measureCorners(`his-${mode}-panel`, "beside the side panel"); }
  await measureBare("his");
  await openSettings("devices");
  for (const mode of ["light", "dark"]) {
    await theme(mode);
    const look = await evalIn(`(() => { const s = getComputedStyle(document.documentElement); return { pane: s.getPropertyValue('--pane-ground').trim(), mode: document.documentElement.dataset.mode }; })()`);
    console.log(`  his-${mode}: ${js(look)}`);
    check(`his-${mode}: the pane is see-through, as his is`, /transparent/.test(look.pane), look.pane);
    await measure(`his-${mode}`);
    await measureCorners(`his-${mode}`, "on Settings");
  }
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
