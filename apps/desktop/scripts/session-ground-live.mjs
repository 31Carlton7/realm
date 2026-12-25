/**
 * Live check and captures for the surfaces that stand on the session's ground (12-06): the sub-agent
 * viewer, the Documents pane's two strips (the open files and the document's bar), the machine
 * viewer's well, and the terminal wherever one shows (the side pane's tab, Native terminal, and the
 * Bottom dock while it is pinned).
 *
 *   pnpm build && node apps/desktop/scripts/session-ground-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, opens
 * each surface beside a session pane, and for every look (Realm dark and light, Catppuccin dark, One
 * light) at Pane translucency 100, 60 and 0 takes one capture and samples a quiet, text-free patch of
 * the surface and one of the session pane in it. A patch is quiet when nothing between the point and
 * the surface paints a card or a control, and its pixels are flat. The two means may differ by at most
 * 1 in any channel, alpha included: a surface with a ground of its own (a fill, the page, the canvas
 * over a see-through sheet, or the sheet laid twice) misses that at one of the three.
 *
 * The window's material is not in the DOM, so the root is painted one flat colour in its place: at 0
 * the session pane is that colour, and so is every surface that paints nothing. CI's runners have
 * Reduce Transparency on, which makes the sheet solid; the captures emulate a Mac with it off.
 *
 * The viewer's prompter is the one thing on these surfaces that stays solid: its patch at 60 and at 0
 * must match its patch at 100, and its contact sheet (`subagent-viewer-prompter.png`) is the viewer's
 * foot alone at all three.
 *
 * Then, over a wallpaper (12-22), the machine tab in the side panel (its margin, its well with an
 * empty state, and a new machine's connect form) against the Documents tab's two strips and the
 * resolved `--canvas`, in One light and Rosé Pine dark at pane 0 and 60 (`wall-*.png`). The same over
 * a wallpaper for every kind that can be a main pane, opened as a pane of the split beside the
 * session, against that `--canvas` (`main-*.png`), and the divider between them (`seam-*.png`).
 * An app view is the one kind with a card of its own: the ring round it is the canvas, and the card
 * is `--fill-1` on the canvas.
 *
 * Each surface gets one contact sheet of its looks at 100 and at 0 (`<surface>.png`), and every row,
 * with the paint chain under each patch, goes to results.json, in LIVE_OUT_DIR / LIVE_OUT.
 *
 * With SESSION_GROUND_MATERIAL=1 it is the same check through the window's real material, which no
 * CDP capture can see: the window is shown over the desktop and each capture is the window's own,
 * taken by `screencapture -l`, at pane 0 and 60 in Catppuccin dark and One light. That run is seen on
 * screen, so it waits until the Mac has been left alone (awayGate in lib/live-app.mjs).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OWNER_MAC, STUB_MACHINE_NAME, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-session-ground-live");
fs.mkdirSync(OUT, { recursive: true });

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

const MATERIAL = process.env.SESSION_GROUND_MATERIAL === "1";
const W = 1440, H = 900;
const TITLE = "Theme work";
const ALL_LOOKS = [
  { name: "realm-dark", mode: "dark", theme: "realm" },
  { name: "realm-light", mode: "light", theme: "realm" },
  { name: "catppuccin-dark", mode: "dark", theme: "catppuccin" },
  { name: "one-light", mode: "light", theme: "one" },
];
const ALPHAS = MATERIAL ? [0, 60] : [100, 60, 0];
const LOOKS = MATERIAL ? ALL_LOOKS.filter((l) => l.name === "catppuccin-dark" || l.name === "one-light") : ALL_LOOKS;
/** Where the window's material would be: one flat colour no theme uses. */
const DESKTOP = "#3a7d5c";

const app = await launchLiveApp({
  name: "session-ground", inspect: true, timeoutMs: 60_000,
  visible: MATERIAL ? "the window's material, which only a capture of the screen holds" : undefined,
  env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const VISIBLE = (sel) => `[...document.querySelectorAll(${js(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
/** The session's pane: the one on screen outside the side panel that is showing its transcript. */
const SESSION = `[...document.querySelectorAll('.panehost .session-pane:not(.session-tui)')].find((p) => !p.closest('#side-panel') && p.checkVisibility())`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(${OWNER_MAC}, ${JSON.stringify(STUB_MACHINE_NAME)});
  return true; })()`);

const desktop = () => ev(`(() => {
  let st = document.getElementById("ground-desktop");
  if (!st) { st = document.createElement("style"); st.id = "ground-desktop"; document.head.append(st); }
  st.textContent = "html { background: ${DESKTOP} !important; }";
  return true; })()`);

async function setLook(look, alpha) {
  await ev(`(async () => { const s = ${STORE}.getState();
    await s.setThemeName(${js(look.mode)}, ${js(look.theme)}); await s.setThemePref(${js(look.mode)}); await s.setPaneAlpha(${alpha}); return true; })()`);
  await until(() => ev(`document.documentElement.dataset.mode === ${js(look.mode)}`), 10_000, `${look.name}`);
  await sleep(450);
}

/**
 * Candidate points inside a box, bottom right first: a point counts when the element under it is the
 * surface or inside it, and nothing between the two paints a card or a control (a fill on a rounded
 * box, a field, a button). What the surface itself paints, and anything it lays flat under its
 * content, is what is being measured.
 */
const candidates = (surfaceExpr, inset) => ev(`(() => {
  const s = ${surfaceExpr}; if (!s) return null;
  const r = s.getBoundingClientRect(), out = [];
  const paints = (e) => { const c = getComputedStyle(e); return !/rgba\\(.*, 0\\)|transparent/.test(c.backgroundColor) || c.backgroundImage !== "none"; };
  const control = (e) => e.matches("button, input, textarea, select, [role=button], [role=tab], [contenteditable], .composer, .composer *, img, canvas, svg, video");
  for (let y = r.bottom - ${inset}; y >= r.top + ${inset}; y -= 12) {
    for (let x = r.right - ${inset}; x >= r.left + ${inset}; x -= 12) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(hit === s || s.contains(hit))) continue;
      let ok = true;
      for (let e = hit; e && e !== s; e = e.parentElement) {
        if (control(e) || (paints(e) && parseFloat(getComputedStyle(e).borderTopLeftRadius) > 0)) { ok = false; break; }
      }
      if (ok) out.push({ x: Math.round(x), y: Math.round(y) });
    }
  }
  return { box: { x: r.x, y: r.y, width: r.width, height: r.height }, points: out.slice(0, 400) };
})()`);

/** What paints under a point, from the top: every element up to the root with a background. */
const chainAt = (x, y) => ev(`(() => { const out = [];
  for (let e = document.elementFromPoint(${x}, ${y}); e; e = e.parentElement) {
    const c = getComputedStyle(e);
    if (!/rgba\\(.*, 0\\)|transparent/.test(c.backgroundColor) || c.backgroundImage !== "none")
      out.push({ el: e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\\s+/).slice(0, 3).join(".") : ""), bg: c.backgroundColor, image: c.backgroundImage.slice(0, 60) });
    for (const pseudo of ["::before", "::after"]) {
      const p = getComputedStyle(e, pseudo);
      if (p.content !== "none" && p.content !== "normal" && (!/rgba\\(.*, 0\\)|transparent/.test(p.backgroundColor) || p.backgroundImage !== "none")) out.push({ el: e.tagName.toLowerCase() + "." + (typeof e.className === "string" ? e.className.trim().split(/\\s+/)[0] : "") + pseudo, bg: p.backgroundColor });
    }
  }
  return out; })()`);

/** The first flat patch among the candidates, in a capture: its mean RGBA, over a square `size` device
 *  pixels a side. A window capture is in device pixels, so the points are scaled by its width over the
 *  window's. */
const flatPatch = (png, points, size = 10) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const x = cv.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0);
  const k = img.width / ${W};
  for (const p of ${js(points)}) {
    const d = x.getImageData(Math.round(p.x * k) - ${size / 2}, Math.round(p.y * k) - ${size / 2}, ${size}, ${size}).data;
    const lo = [255, 255, 255, 255], hi = [0, 0, 0, 0], sum = [0, 0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 4; k++) { lo[k] = Math.min(lo[k], d[i + k]); hi[k] = Math.max(hi[k], d[i + k]); sum[k] += d[i + k]; }
    if (hi.every((h, k) => h - lo[k] <= 1)) return { at: p, rgba: sum.map((v) => Math.round(v / (d.length / 4))) };
  }
  return null;
})()`);

/** The session's prompter card and Working pill, where each is on screen. */
const prompterBoxes = () => ev(`(() => { const pane = ${SESSION};
  const box = (e) => { if (!e?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null; const r = e.getBoundingClientRect(); return r.width > 8 && r.height > 8 ? [r.x, r.y, r.width, r.height] : null; };
  return { card: box(pane?.querySelector('.composer')), pill: box(pane?.querySelector('.composer-status')) }; })()`);

/** The luminance spread of each box in a capture, inset 2 points. Drawn, a card reads 5 and up (an
 *  empty one in Catppuccin dark is the faintest) and the Working pill ~25-30; drawn as a flat fill, a
 *  card reads under 1 and the pill, whose spinner stays, under 10. */
const spreads = (png, boxes) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const x = cv.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0);
  const k = img.width / ${W}, out = {};
  for (const [name, b] of Object.entries(${js(boxes)})) {
    if (!b) { out[name] = null; continue; }
    const d = x.getImageData(Math.round((b[0] + 2) * k), Math.round((b[1] + 2) * k), Math.round((b[2] - 4) * k), Math.round((b[3] - 4) * k)).data;
    let n = 0, sum = 0, sq = 0;
    for (let i = 0; i < d.length; i += 4) { const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += l; sq += l * l; n++; }
    out[name] = Math.sqrt(sq / n - (sum / n) ** 2);
  }
  return out; })()`);

/**
 * A capture with the prompter drawn. On the runner a box that has just repainted (the card after a
 * theme switch, the Working pill when its time ticks over each second) can come back as a flat fill of
 * its background while its tiles are still being rastered: the DOM is right, and the next frame has it.
 * So wait for the prompter's animations, take the shot, and take it again while the card or the pill
 * reads flat.
 */
async function capture() {
  await ev(`Promise.race([Promise.all(document.getAnimations().filter((a) => a.effect?.target?.closest?.('.composer-dock')).map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 2000))]).then(() => true)`);
  let png;
  for (let i = 0; i < 8; i++) {
    png = await grab();
    const boxes = await prompterBoxes();
    const read = await spreads(png, boxes);
    if ((!boxes.card || read.card > 4) && (!boxes.pill || read.pill > 15)) return png;
    await sleep(250);
  }
  console.log("NOTE the prompter still read flat after 8 captures");
  return png;
}

async function grab() {
  if (MATERIAL) {
    const id = /^window:(\d+):/.exec(await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].getMediaSourceId()`))[1];
    const file = path.join(app.scratch, "window.png");
    execFileSync("screencapture", ["-l", id, "-o", "-x", file]);
    return fs.readFileSync(file).toString("base64");
  }
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
  return data;
}

/** A contact sheet: the shots for one surface, a row per look, at 100 and at 0, each at half size. With
 *  a crop (a box in window points), each shot is that box alone, at full size. */
const contact = (shots, file, { crop = null, cols = 2 } = {}) => ev(`(async () => {
  const shots = ${js(shots)}, crop = ${js(crop)};
  const sw = crop ? crop.width : ${W / 2}, sh = crop ? crop.height : ${H / 2}, cols = ${cols}, rows = Math.ceil(shots.length / cols);
  const cv = document.createElement("canvas"); cv.width = sw * cols; cv.height = (sh + 20) * rows;
  const x = cv.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, cv.width, cv.height);
  x.font = "600 13px sans-serif";
  for (let i = 0; i < shots.length; i++) {
    const img = new Image(); img.src = "data:image/png;base64," + shots[i].png; await img.decode();
    const cx = (i % cols) * sw, cy = Math.floor(i / cols) * (sh + 20), k = img.width / ${W};
    if (crop) x.drawImage(img, crop.x * k, crop.y * k, crop.width * k, crop.height * k, cx, cy + 20, sw, sh);
    else x.drawImage(img, cx, cy + 20, sw, sh);
    x.fillStyle = "#fff"; x.fillText(shots[i].label, cx + 6, cy + 14);
  }
  return cv.toDataURL("image/png").split(",")[1];
})()`).then((b64) => fs.writeFileSync(path.join(OUT, file), Buffer.from(b64, "base64")));

/** One surface beside the session pane, at every look and slider value. */
async function measure(name, surfaceExpr, { inset = 16 } = {}) {
  const shots = [];
  for (const look of LOOKS) {
    for (const alpha of ALPHAS) {
      await setLook(look, alpha);
      await stub();
      const [surface, session] = [await candidates(surfaceExpr, inset), await candidates(SESSION, 24)];
      const png = await capture();
      const a = surface ? await flatPatch(png, surface.points) : null;
      const b = session ? await flatPatch(png, session.points) : null;
      const diff = a && b ? Math.max(...a.rgba.map((v, k) => Math.abs(v - b.rgba[k]))) : null;
      row(`${name}, ${look.name}, pane ${alpha}: a quiet patch matches the session pane's`, diff !== null && diff <= 1, {
        surface: a?.rgba ?? null, session: b?.rgba ?? null, diff,
        surfacePaints: a ? await chainAt(a.at.x, a.at.y) : surface ? "no flat patch" : "surface not on screen",
        sessionPaints: b ? await chainAt(b.at.x, b.at.y) : null, at: { surface: a?.at, session: b?.at },
      });
      if (MATERIAL || alpha !== 60) shots.push({ label: `${look.name} · pane ${alpha}`, png });
    }
  }
  await contact(shots, `${name}.png`);
  console.log(`SHOT ${name}.png`);
}

/**
 * The viewer's prompter is solid, as on main: nothing of the window shows through it at any slider
 * value. Its patch is inside the field, right of the placeholder and left of Send, with the caret
 * gone; `candidates` skips everything in a `.composer`, so it has its own picker. At 100 nothing
 * shows through anywhere, so the patch at 60 and at 0 must match the one at 100, and must not be the
 * stand-in for the window's material.
 */
async function measurePrompter(name, viewerExpr) {
  const field = `(${viewerExpr})?.querySelector('.subagent-view-compose input')`;
  const shots = [];
  let crop = null;
  for (const look of LOOKS) {
    let solid = null;
    for (const alpha of [100, ...ALPHAS.filter((a) => a !== 100)]) {
      await setLook(look, alpha);
      await stub();
      const spot = await ev(`(() => { document.activeElement?.blur();
        const f = ${field}; if (!f) return null;
        const r = f.getBoundingClientRect(), foot = f.closest('.subagent-view-foot').getBoundingClientRect(), y = Math.round(r.top + r.height / 2), out = [];
        for (let x = r.right - 8; x >= r.left + r.width / 2; x -= 6) if (document.elementFromPoint(x, y) === f) out.push({ x: Math.round(x), y });
        return { points: out, foot: { x: Math.floor(foot.x), y: Math.floor(foot.y), width: Math.ceil(foot.width), height: Math.ceil(foot.height) } }; })()`);
      const png = await capture();
      const a = spot ? await flatPatch(png, spot.points) : null;
      if (alpha === 100) solid = a;
      const standIn = a ? Math.max(...a.rgba.slice(0, 3).map((v, k) => Math.abs(v - [0x3a, 0x7d, 0x5c][k]))) <= 1 : null;
      const diff = a && solid ? Math.max(...a.rgba.map((v, k) => Math.abs(v - solid.rgba[k]))) : null;
      row(`${name} prompter, ${look.name}, pane ${alpha}: solid, nothing of the window shows through`, diff !== null && diff <= 1 && !standIn, {
        prompter: a?.rgba ?? null, atPane100: solid?.rgba ?? null, diff, standIn,
        paints: a ? await chainAt(a.at.x, a.at.y) : spot ? "no flat patch" : "prompter not on screen", at: a?.at,
      });
      crop ??= spot?.foot ?? null;
      shots.push({ label: `${look.name} · pane ${alpha}`, png });
    }
  }
  if (crop) await contact(shots, `${name}-prompter.png`, { crop, cols: 3 });
  console.log(`SHOT ${name}-prompter.png`);
}

/** Points inside `surfaceExpr` whose topmost element passes `test` (a function of the hit, as source). */
const pointsWhere = (surfaceExpr, test) => ev(`(() => {
  const s = ${surfaceExpr}; if (!s) return null;
  const r = s.getBoundingClientRect(), out = [], test = ${test};
  for (let y = r.bottom - 6; y >= r.top + 6; y -= 8) for (let x = r.right - 6; x >= r.left + 6; x -= 8) {
    const hit = document.elementFromPoint(x, y);
    if (hit && s.contains(hit) && test(hit)) out.push({ x: Math.round(x), y: Math.round(y) });
  }
  return out.slice(0, 400); })()`);

/** Points on the ground round the card in `bodyExpr`: 4px in from each side of the body, clear of its
 *  corners, where the card's inset leaves a ring too thin for `candidates`. */
const ringPoints = (bodyExpr) => ev(`(() => {
  const s = ${bodyExpr}, card = s?.querySelector('.app-view'); if (!card) return null;
  const r = s.getBoundingClientRect(), c = card.getBoundingClientRect(), out = [];
  const at = (x, y) => { const hit = document.elementFromPoint(x, y);
    const outside = x < c.left - 2 || x > c.right + 2 || y < c.top - 2 || y > c.bottom + 2;
    if (outside && hit && s.contains(hit) && !card.contains(hit)) out.push({ x: Math.round(x), y: Math.round(y) }); };
  for (let y = r.top + 40; y <= r.bottom - 40; y += 12) { at(r.right - 4, y); at(r.left + 4, y); }
  for (let x = r.left + 40; x <= r.right - 40; x += 12) { at(x, r.bottom - 4); at(x, r.top + 4); }
  return out; })()`);

/** The side panel showing the tab of item `id`, picked from its strip. */
async function showTab(id) {
  await ev(`(() => { document.querySelector('#side-panel .pane-tab[data-id=${js(id)}] .pane-tab-label').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('#side-panel .panel[data-item=${js(id)}]')`), 10_000, `the tab ${id}`);
  await sleep(900);
}

/**
 * Over a wallpaper (the owner, 12-22): the machine tab's margin, its well with the empty state in it,
 * and a new machine's connect form are the canvas the session's wall is laid on, as the Documents
 * tab's open files and document bar are, and no pixel of the desktop's stand-in shows through. One
 * light and Rosé Pine dark, at pane 0 and 60. Both machines are tabs of the session's side panel.
 */
async function overAWall(sessionId) {
  const ids = await ev(`(async () => { const s = ${STORE}.getState();
    const docs = s.items.find((i) => i.kind === "documents").id, dialled = s.items.find((i) => i.kind === "machine").id;
    await s.openInSidePane(${js(sessionId)}, dialled, { show: true });
    await s.newMachine(null, { sessionId: ${js(sessionId)} });
    const fresh = ${STORE}.getState().items.find((i) => i.kind === "machine" && i.id !== dialled).id;
    await s.setBackground("rain-boulevard");
    return { docs, dialled, fresh }; })()`);
  await sleep(1500);
  const looks = [{ name: "one-light", mode: "light", theme: "one" }, { name: "rosepine-dark", mode: "dark", theme: "rosepine" }];
  // Drawn and read back, because a computed colour may come as `color(srgb …)` or `oklch(…)`.
  const canvasRgb = () => ev(`(() => { const p = document.createElement("i"); p.style.background = "var(--canvas)"; document.body.append(p);
    const c = getComputedStyle(p).backgroundColor; p.remove();
    const x = document.createElement("canvas").getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 1, 1);
    return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);
  const hex = (rgba) => rgba ? "#" + rgba.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("") : null;
  const near = (a, b) => !!a && !!b && Math.max(...b.map((v, k) => Math.abs(v - a[k]))) <= 1;
  const pane = VISIBLE("#side-panel .machine-pane");
  const shots = [];
  for (const look of looks) {
    for (const alpha of [0, 60]) {
      await setLook(look, alpha);
      const canvas = await canvasRgb();
      const label = `${look.mode}-${look.theme}-pane${alpha}`;
      const shoot = async (surface) => { await stub(); const png = await capture();
        fs.writeFileSync(path.join(OUT, `wall-${label}-${surface}.png`), Buffer.from(png, "base64")); return png; };

      await showTab(ids.docs);
      const docs = `(${VISIBLE("#side-panel .documents-pane")})`;
      const docsPng = await shoot("documents");
      const docTabs = await flatPatch(docsPng, (await candidates(`${docs}?.querySelector('.documents-tabs')`, 6))?.points ?? []);
      const docHead = await flatPatch(docsPng, (await candidates(`${docs}?.querySelector('.documents-head')`, 6))?.points ?? []);

      await showTab(ids.dialled);
      const wellPng = await shoot("machine-well");
      const margin = await flatPatch(wellPng, await pointsWhere(pane, `(e) => e.classList.contains("machine-pane")`) ?? []);
      const well = await flatPatch(wellPng, await pointsWhere(pane, `(e) => e.classList.contains("machine-screen") || e.classList.contains("machine-empty")`) ?? []);
      const strip = await flatPatch(wellPng, (await candidates(`document.querySelector('#side-panel .panel-bar')`, 4))?.points ?? []);
      const marginPaints = margin ? await chainAt(margin.at.x, margin.at.y) : "no flat patch";
      const wellPaints = well ? await chainAt(well.at.x, well.at.y) : "no flat patch";

      await showTab(ids.fresh);
      const formPng = await shoot("machine-connect");
      const form = await flatPatch(formPng, (await candidates(pane, 16))?.points ?? []);

      row(`over a wallpaper, ${look.name}, pane ${alpha}: the machine tab is the canvas the Documents strips stand on`,
        [margin, well, form, docTabs, docHead].every((p) => near(p?.rgba, canvas)), {
          canvas: hex(canvas), documentsOpenFiles: hex(docTabs?.rgba), documentsHead: hex(docHead?.rgba),
          machineMargin: hex(margin?.rgba), machineWell: hex(well?.rgba), machineConnectForm: hex(form?.rgba), panelStrip: hex(strip?.rgba),
          desktopStandIn: DESKTOP, marginPaints, wellPaints });
      shots.push({ label: `${look.name} · pane ${alpha} · Documents`, png: docsPng }, { label: `${look.name} · pane ${alpha} · Machine`, png: wellPng },
        { label: `${look.name} · pane ${alpha} · New machine`, png: formPng });
    }
  }
  await contact(shots, "wall-machine-beside-documents.png", { cols: 3 });
  console.log("SHOT wall-machine-beside-documents.png");
  await ev(`(async () => { await ${STORE}.getState().setBackground("off"); return true; })()`);
  await sleep(800);
  return ids;
}

/** The new item of `kind` that `make` (an expression run in the page) leaves in the store. */
async function made(kind, make) {
  const before = await ev(`${STORE}.getState().items.filter((i) => i.kind === ${js(kind)}).map((i) => i.id)`);
  await ev(`(async () => { const s = ${STORE}.getState(); await (${make}); return true; })()`);
  let id = null;
  await until(async () => (id = await ev(`${STORE}.getState().items.find((i) => i.kind === ${js(kind)} && !${js(before)}.includes(i.id))?.id ?? null`)), 15_000, `a new ${kind}`);
  return id;
}

/**
 * The divider between the session and the pane beside it (12-22, for 3.0.11): over a wallpaper at
 * pane 0 its 1px column showed the desktop. Samples the handle's column and one either side (the
 * median down a quiet band of rows) at rest and while it is being dragged, with and without the
 * wallpaper, in One light and Rosé Pine dark at pane 0 and 60 (`seam-*.png`). Over a wallpaper the
 * resting column must be `--line` laid on `--canvas`, the side panel's edge; without one the panes
 * are see-through and the row records what shows.
 */
async function seamBesideTheSession() {
  const s = `${STORE}.getState()`;
  const HANDLE = `${VISIBLE(".view-main .resize-handle")}`;
  const looks = [{ name: "one-light", mode: "light", theme: "one" }, { name: "rosepine-dark", mode: "dark", theme: "rosepine" }];
  // `top` over `under`, drawn and read back, because a computed colour may come as `color(srgb …)` or `oklch(…)`.
  const laid = (top, under) => ev(`(() => { const rgb = (v) => { const p = document.createElement("i"); p.style.background = v; document.body.append(p);
      const c = getComputedStyle(p).backgroundColor; p.remove(); return c; };
    const x = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    x.fillStyle = rgb(${js(under)}); x.fillRect(0, 0, 1, 1); x.fillStyle = rgb(${js(top)}); x.fillRect(0, 0, 1, 1);
    return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);
  const desktopRgb = [0x3a, 0x7d, 0x5c];
  const hex = (rgba) => rgba ? "#" + rgba.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("") : null;
  const near = (a, b, d = 2) => !!a && !!b && Math.max(...b.map((v, k) => Math.abs(v - a[k]))) <= d;
  /** The median colour of each column from x-1 to x+1, down y0..y1. */
  const columns = (png, x, y0, y1) => ev(`(async () => {
    const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
    const c = cv.getContext("2d", { willReadFrequently: true }); c.drawImage(img, 0, 0);
    const out = {};
    for (const dx of [-1, 0, 1]) {
      const d = c.getImageData(${x} + dx, ${y0}, 1, ${y1 - y0}).data, px = [];
      for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
      px.sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
      out[dx] = px[px.length >> 1];
    }
    return out; })()`);
  const box = await ev(`(() => { const h = ${HANDLE}; if (!h) return null; const r = h.getBoundingClientRect(); return { left: r.left, width: r.width, top: r.top, bottom: r.bottom }; })()`);
  if (!box) { row("seam: a divider beside the session", false, "no handle on screen"); return; }
  // A split at a fractional point lays the 1px handle on the pixel its left edge rounds to.
  const x = Math.round(box.left), y0 = Math.max(Math.ceil(box.top), 120), y1 = Math.min(Math.floor(box.bottom), H - 220);
  const shots = [];
  for (const wall of ["rain-boulevard", "off"]) {
    await ev(`(async () => { await ${s}.setBackground(${js(wall)}); return true; })()`);
    await sleep(1200);
    for (const look of looks) {
      for (const alpha of [0, 60]) {
        await setLook(look, alpha);
        for (const state of ["rest", "dragged"]) {
          await ev(`(() => { const h = ${HANDLE}; if (${js(state)} === "dragged") h.setAttribute("data-resize-handle-active", "pointer"); else h.removeAttribute("data-resize-handle-active"); return true; })()`);
          await sleep(400);
          await stub();
          const png = await capture();
          const label = `${look.mode}-${look.theme}-pane${alpha}-${wall === "off" ? "nowall" : "wall"}-${state}`;
          fs.writeFileSync(path.join(OUT, `seam-${label}.png`), Buffer.from(png, "base64"));
          const col = await columns(png, x, y0, y1);
          const want = state === "rest" ? await laid("var(--line)", "var(--canvas)") : await laid("var(--accent)", "var(--canvas)");
          const observed = { handleX: box.left, at: x, rows: [y0, y1], left: hex(col[-1]), seam: hex(col[0]), right: hex(col[1]), want: hex(want), desktopStandIn: DESKTOP, shot: `seam-${label}.png` };
          if (wall === "off") row(`seam, no wallpaper, ${look.name}, pane ${alpha}, ${state}: recorded`, true, observed);
          else row(`seam over a wallpaper, ${look.name}, pane ${alpha}, ${state}: the divider is ${state === "rest" ? "the line laid on the canvas" : "lit"}, never the desktop`,
            near(col[0], want) && !near(col[0], desktopRgb, 24), observed);
          if (alpha === 0 && state === "rest") shots.push({ label: `${look.name} · pane 0 · ${wall === "off" ? "no wallpaper" : "wallpaper"}`, png });
        }
        await ev(`(() => { ${HANDLE}?.removeAttribute("data-resize-handle-active"); return true; })()`);
      }
    }
  }
  await ev(`(async () => { await ${s}.setBackground("rain-boulevard"); return true; })()`);
  await sleep(1200);
  await contact(shots, "seam.png", { crop: { x: x - 12, y: y0, width: 24, height: 96 }, cols: 4 });
  console.log("SHOT seam.png");
}

/**
 * Over a wallpaper (12-22, for 3.0.11): every kind that can be a MAIN pane, opened as a pane of the
 * split beside the session rather than as a tab of the side panel, against the `--canvas` the
 * session's wall is laid on. One light and Rosé Pine dark, at pane 0 and 60 (`main-*.png`).
 */
async function mainPanesOverAWall(sessionId, spaceId, machines, api) {
  const s = `${STORE}.getState()`;
  const kinds = [];
  const have = (kind) => ev(`${s}.items.find((i) => i.kind === ${js(kind)})?.id ?? null`);
  const add = async (name, get) => { try { const id = await get(); if (id) kinds.push({ name, id }); else row(`main pane ${name}: opened`, false, "no item"); } catch (err) { row(`main pane ${name}: opened`, false, String(err?.message ?? err)); } };
  await add("terminal", () => have("terminal"));
  await add("machine-well", async () => machines.dialled);
  await add("machine-connect", async () => machines.fresh);
  await add("documents", () => have("documents"));
  await add("agents", () => have("agents"));
  await add("browser", () => made("browser", `s.newBrowser(null, { sessionId: ${js(sessionId)} })`));
  await add("simulator", () => made("simulator", `s.newSimulator(null, { sessionId: ${js(sessionId)} })`));
  await add("viewer", () => made("viewer", `s.newViewer(null, { sessionId: ${js(sessionId)} })`));
  await add("outputs", () => made("outputs", `s.openSessionOutputs(${js(sessionId)})`));
  await add("diff", () => made("diff", `s.openDiff(s.sessions[${js(sessionId)}].environmentId, null)`));
  // A teammate's computer reads the teammate its refId names; the rest open on an id nothing holds.
  await add("computer", async () => {
    const mate = await api.call("teammates.create", { spaceId, agentKind: "claude", name: "Ground", handle: "ground", brief: "" });
    return (await api.call("items.create", { spaceId, kind: "computer", title: mate.name, refId: mate.id })).id;
  });
  const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const ulid = () => Array.from({ length: 26 }, () => CROCKFORD[Math.floor(Math.random() * 32)]).join("");
  for (const kind of ["app-view", "pull-request", "artifact", "context", "review"]) {
    await add(kind, () => api.call("items.create", { spaceId, kind, title: kind, refId: ulid() }).then((i) => i.id));
  }
  await until(() => ev(`${js(kinds.map((k) => k.id))}.every((id) => ${s}.items.some((i) => i.id === id))`), 15_000, "every item in the store");

  // The split needs the room the side panel takes, so its tabs leave the layout (nothing is deleted).
  await ev(`(async () => { const st = ${STORE}; const find = (n) => n.type === "leaf" ? (n.tabs ? n : null) : n.children.map(find).find(Boolean) ?? null;
    const panel = find(st.getState().layout); for (const t of panel?.tabs ?? []) await st.getState().closeFromLayout(t); return true; })()`);
  await ev(`(async () => { await ${s}.setBackground("rain-boulevard"); return true; })()`);
  await sleep(1500);
  const sessionLeaf = await ev(`(() => { const it = ${s}.items.find((i) => i.kind === "session" && i.refId === ${js(sessionId)}); return document.querySelector('.view-main .panel[data-item="' + it.id + '"]')?.dataset.leafId ?? null; })()`);

  const looks = [{ name: "one-light", mode: "light", theme: "one" }, { name: "rosepine-dark", mode: "dark", theme: "rosepine" }];
  const canvasRgb = () => ev(`(() => { const p = document.createElement("i"); p.style.background = "var(--canvas)"; document.body.append(p);
    const c = getComputedStyle(p).backgroundColor; p.remove();
    const x = document.createElement("canvas").getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 1, 1);
    return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);
  const hex = (rgba) => rgba ? "#" + rgba.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("") : null;
  const near = (a, b) => !!a && !!b && Math.max(...b.map((v, k) => Math.abs(v - a[k]))) <= 1;
  /* `--fill-1` as the card resolves it (over a wallpaper it is a solid step), laid on the canvas. */
  const cardRgb = (body) => ev(`(() => { const card = ${body}?.querySelector('.app-view'); if (!card) return null;
    const p = document.createElement("i"); card.append(p);
    const x = document.createElement("canvas").getContext("2d");
    for (const v of ["var(--canvas)", "var(--fill-1)"]) { p.style.background = v; x.fillStyle = getComputedStyle(p).backgroundColor; x.fillRect(0, 0, 1, 1); }
    p.remove();
    return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);
  let leaf = sessionLeaf;
  for (const k of kinds) {
    const body = `document.querySelector('.view-main .panel[data-item="${k.id}"] > .panel-body')`;
    try {
      await ev(`(async () => { await ${s}.openItemAt(${js(k.id)}, ${js(leaf)}, ${js(leaf === sessionLeaf ? "right" : "center")}); return true; })()`);
      await until(() => ev(`!!${body}?.querySelector('.pane-slot:not([hidden]) > *')`), 15_000, `${k.name} as a main pane`);
      leaf = await ev(`${body}.parentElement.dataset.leafId`);
      await sleep(1200);
      if (k === kinds[0]) await seamBesideTheSession().catch((err) => row("seam: the check ran to the end", false, String(err?.stack ?? err)));
    } catch (err) {
      row(`main pane ${k.name}: opened beside the session`, false, String(err?.message ?? err));
      continue;
    }
    for (const look of looks) {
      for (const alpha of [0, 60]) {
        await setLook(look, alpha);
        await stub();
        const canvas = await canvasRgb();
        const png = await capture();
        const file = `main-${look.mode}-${look.theme}-pane${alpha}-${k.name}.png`;
        fs.writeFileSync(path.join(OUT, file), Buffer.from(png, "base64"));
        // An MCP app view frames itself on a `--fill-1` card, so its ground is the ring round the card.
        const framed = k.name === "app-view";
        const pane = framed ? await flatPatch(png, (await ringPoints(body)) ?? [], 4)
          : await flatPatch(png, (await candidates(body, 16))?.points ?? []);
        const session = await flatPatch(png, (await candidates(SESSION, 24))?.points ?? []);
        row(`over a wallpaper, ${look.name}, pane ${alpha}: a ${k.name} main pane is the canvas the session's wall is laid on`, near(pane?.rgba, canvas), {
          canvas: hex(canvas), pane: hex(pane?.rgba), paneAlpha: pane?.rgba[3] ?? null, session: hex(session?.rgba), desktopStandIn: DESKTOP,
          paints: pane ? await chainAt(pane.at.x, pane.at.y) : "no flat patch", at: pane?.at ?? null, shot: file });
        if (framed) {
          const want = await cardRgb(body);
          const card = await flatPatch(png, (await candidates(`${body}?.querySelector('.app-view')`, 16))?.points ?? []);
          row(`over a wallpaper, ${look.name}, pane ${alpha}: a ${k.name} main pane's card is --fill-1 on the canvas`, near(card?.rgba, want), {
            fill: hex(want), card: hex(card?.rgba), canvas: hex(canvas),
            paints: card ? await chainAt(card.at.x, card.at.y) : "no flat patch", at: card?.at ?? null, shot: file });
        }
      }
    }
  }
  for (const k of kinds) await ev(`(async () => { await ${s}.closeFromLayout(${js(k.id)}); return true; })()`).catch(() => {});
  await ev(`(async () => { await ${s}.setBackground("off"); return true; })()`);
  await sleep(800);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  // A window capture is the screen's own pixels, so the material run keeps the display's scale.
  if (!MATERIAL) await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  if (MATERIAL) await main.eval(`(() => { const w = require("electron").BrowserWindow.getAllWindows()[0]; w.center(); w.show(); w.moveTop(); return true; })()`);
  else await desktop();
  // No picture behind the transcript: the session's ground is the sheet and nothing over it.
  await ev(`(async () => { await ${STORE}.getState().setBackground("off"); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  await ev(`(() => { for (const b of document.querySelectorAll('.panel-bar button[aria-label^="Close"]')) if (!b.closest('.panel').textContent.includes(${js(TITLE)})) b.click(); return true; })()`);
  await sleep(500);

  // ── The sub-agent viewer: the scripted fan-out, and one child opened from its line ──
  await api.call("sessions.send", { id: session.id, text: "Orchestrate the theme work.", attachments: [], mentions: [] });
  await until(async () => (await api.call("delegation.children", { sessionId: session.id })).children.length === 4, 30_000, "four children");
  await until(() => ev(`document.querySelectorAll('.transcript .delegation-line .tool-row').length >= 4`), 15_000, "four lines");
  await ev(`(() => { document.querySelector('.transcript .delegation-line .tool-row').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('#side-panel .subagent-view')`), 10_000, "the viewer in the side panel");
  await sleep(1200);
  await measure("subagent-viewer", VISIBLE("#side-panel .subagent-view"));
  await measurePrompter("subagent-viewer", VISIBLE("#side-panel .subagent-view"));

  // ── The Documents pane's two strips, with a file open ──
  const file = path.join(space.folderPath, "notes.md");
  fs.writeFileSync(file, "# Notes\n\nA page of writing.\n");
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  execFileSync("sqlite3", [path.join(app.home, "realm.db")], { input:
    `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES (${q(`${session.id}:ground`)}, ${q(session.id)}, 1, 'output', ${q(file)}, 'notes.md', 'md', ${Date.now()});` });
  await openSideTool(page, null, "Documents");
  const docs = VISIBLE(".documents-pane");
  const homeRow = `[...(${docs})?.querySelectorAll('[data-entry]') ?? []].find((r) => r.querySelector('.nm')?.textContent === "notes.md")`;
  await until(() => ev(`!!${homeRow}`), 20_000, "the file's row");
  await ev(`(() => { ${homeRow}.querySelector('.library-open').click(); return true; })()`);
  await until(() => ev(`!!(${docs})?.querySelector('.documents-head [aria-label="Editor mode"]')`), 20_000, "the document's bar");
  await sleep(800);
  await measure("documents-open-files", `(${docs})?.querySelector('.documents-tabs')`, { inset: 6 });
  await measure("documents-head", `(${docs})?.querySelector('.documents-head')`, { inset: 6 });

  // ── The terminal in its default place, a tab of the side pane ──
  await ev(`(async () => { await ${STORE}.getState().showSessionTerminal(${js(session.id)}); return true; })()`);
  await until(() => ev(`!!(${VISIBLE("#side-panel .terminal-pane")})?.querySelector('.xterm-rows')`), 20_000, "the terminal tab");
  await sleep(1500);
  await measure("terminal-tab", VISIBLE("#side-panel .terminal-pane"));

  // ── The machine viewer: a dial to a port nobody listens on leaves the well up, empty ──
  await ev(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ${MOD_KEY}: true, bubbles: true })); return true; })()`);
  await until(() => ev(`(() => { const row = [...document.querySelectorAll('.cmdk-row, .cmdk-item, [role="option"]')].find((r) => /Connect a machine/i.test(r.textContent ?? '')); if (!row) return false; row.click(); return true; })()`), 10_000, "the palette's machine row");
  await until(() => ev(`!!document.querySelector('.machine-connect')`), 15_000, "the connect form");
  await ev(`(() => { [...document.querySelectorAll('.machine-routes button')].find((b) => /Host and port/.test(b.textContent))?.click(); return true; })()`);
  await sleep(200);
  await ev(`(() => { const f = [...document.querySelectorAll('.machine-field')].find((x) => x.querySelector('span')?.textContent.trim().startsWith('Host and port'));
    const input = f.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '127.0.0.1:9');
    input.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.machine-connect').requestSubmit(); return true; })()`);
  await until(() => ev(`!!${VISIBLE(".machine-screen")}`), 20_000, "the machine's well");
  await sleep(1500);
  await measure("machine-viewer", VISIBLE(".machine-screen"));
  const machines = await overAWall(session.id);
  await mainPanesOverAWall(session.id, space.id, machines, api);

  // ── The terminal docked to the session's foot, pinned ──
  await ev(`(async () => { const s = ${STORE}.getState(); await s.setTerminalDock("bottom"); await s.showSessionTerminal(${js(session.id)}); return true; })()`);
  await until(() => ev(`!!document.querySelector('.terminal-dock[data-pinned] .xterm-rows')`), 20_000, "the pinned dock");
  await sleep(1200);
  await measure("terminal-dock-pinned", `document.querySelector('.terminal-dock[data-pinned] .terminal-pane')`);
  await ev(`(() => { ${STORE}.getState().toggleSessionDock(${js(session.id)}, { kind: "terminal" }); return true; })()`);
  await ev(`(async () => { await ${STORE}.getState().setTerminalDock("right"); return true; })()`);

  // ── Native terminal, in a split beside another session's pane ──
  // A plain shell stands in for the agent's TUI: the pane draws whatever terminal it is handed.
  const { terminalId } = await api.call("terminals.create", { spaceId: space.id, cols: 100, rows: 30 });
  await ev(`(async () => { const s = ${STORE}; await s.getState().splitNewSession("row"); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.panehost .session-pane').length >= 2`), 15_000, "a second session pane");
  await ev(`(async () => { const s = ${STORE};
    s.setState({ sessionTui: { ...s.getState().sessionTui, ${js(session.id)}: { terminalId: ${js(terminalId)} } } });
    await s.getState().setSessionView(${js(session.id)}, "native"); return true; })()`);
  await until(() => ev(`!!(${VISIBLE(".session-tui")})?.querySelector('.xterm-rows')`), 20_000, "Native terminal");
  await sleep(1500);
  await measure("native-terminal", `(${VISIBLE(".session-tui")})?.querySelector('.terminal-pane')`);

  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
