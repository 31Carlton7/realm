/**
 * Live check and captures for what stands behind the home's group names (4.0): in a light face the
 * picture's own blur a shade darker, never the picture lowered toward the near-white ground; in a
 * dark face the same as before.
 *
 *   pnpm build && node apps/desktop/scripts/home-dark-veil-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent, in the owner's look (Atomize dark,
 * One light, panes at 0). The empty home (the greeting and the ask box) is shot first, then sessions
 * are driven into every group the home reads (one waiting on a command, one running, one finished
 * unread) and the home with rows is shot. Each is shot in both faces over three pictures: the owner's
 * Sky Canyon, the default wave and Sky Islands, the brightest light picture the gallery ships.
 *
 * For each shot it writes the page capture (`*.page.png`) and, from a second capture with the names'
 * ink taken away, the luminance behind each group name and the greeting (mean, darkest, lightest) and
 * the worst ratio of the ink the line wears against it. It also writes what the backdrop's guard
 * chose there: the veils and their darkening, the hushes, and which lines flipped ink. It runs as it
 * is on a build from before the veil, for the before pictures; there it reports no veils.
 *
 * On the empty home it also reads the band round the greeting, its ink taken away: the luminance of
 * each cell of a grid over it, and how much fine detail (the wall's dots) it holds. The greeting takes
 * no veil (the owner, #1555), so in a light face that band must match what a run of this script on
 * next/4.0 read (home-dark-veil-before.json beside it, written from that run's greeting-band.json).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const BEFORE = path.join(path.dirname(new URL(import.meta.url).pathname), "home-dark-veil-before.json");
/** How far a cell of the band may sit from the before, in luminance, and the share of its fine detail it must keep. */
const BAND_LUM = 0.02, BAND_DETAIL = [0.8, 1.25];
/** VEIL_REACH in hero-backdrop-color.ts. */
const REACH = 48;
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-home-dark-veil-live");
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

const SCRIPT = [
  { on: "HV runs a command", emit: [{ kind: "tool", name: "Bash", needsPermission: true, input: { command: "pnpm test --filter web" }, result: "ok" }] },
  { on: "HV works", emit: [{ kind: "text", paceMs: 2_000, text: Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ") }] },
  { on: "HV finishes", emit: [{ kind: "text", text: "Done. The draft is in notes.md." }] },
];

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme",
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.sidebarWidth": 280,
  "notifications.approvalPopups": false,
};
/** The owner's dark theme, as his ~/Realm/themes/atomize-color-theme.json holds it. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
/** The owner's picture, the default, and the brightest light picture in the gallery. */
const PICTURES = ["sky-canyon", "wave", "sky-islands"];

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-home-veil-home-"));
const scriptFile = path.join(fakeHome, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "home-dark-veil", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
/** The hero pane on screen: a session kept warm in a hidden pane is a hero pane too. */
const PANE = `[...document.querySelectorAll('.session-pane[data-composer="hero"]')].find((p) => p.checkVisibility() && p.getBoundingClientRect().width > 0)`;

let api;

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}

/** Until the backdrop has drawn for the look on screen and held still. */
async function settled() {
  let last = "";
  let same = 0;
  await until(async () => {
    const now = await ev(`(() => { const r = window.__heroBackdrop?.renders; const c = ${PANE}?.querySelector('canvas.hero-backdrop:not([data-loop])');
      return r && r.length && c ? JSON.stringify([r.length, c.dataset.look, document.documentElement.dataset.mode]) : ""; })()`);
    same = now && now === last ? same + 1 : 0;
    last = now;
    return same >= 3;
  }, 20_000, "the backdrop to draw");
  await sleep(400);
}

/** What the guard chose on its last draw, and each line it reads, by name. */
const chosen = () => ev(`(() => { const r = window.__heroBackdrop.renders.at(-1); const pane = ${PANE}; const box = pane.getBoundingClientRect();
  // The words' own box, not the element's, which runs wider than the line.
  const words = (el) => { const r = document.createRange(); r.selectNodeContents(el); const rs = [...r.getClientRects()].filter((x) => x.width >= 1);
    const x0 = Math.min(...rs.map((x) => x.left)), y0 = Math.min(...rs.map((x) => x.top));
    return { left: x0, top: y0, width: Math.max(...rs.map((x) => x.right)) - x0, height: Math.max(...rs.map((x) => x.bottom)) - y0 }; };
  const lines = [...pane.querySelectorAll('.hero-greeting, [data-on-picture]')].map((el) => { const b = words(el);
    return { name: el.classList.contains('hero-greeting') ? 'greeting' : el.textContent, flipped: el.hasAttribute('data-ink-flip'), full: el.hasAttribute('data-ink-full'),
      ink: getComputedStyle(el).color, halo: getComputedStyle(el).textShadow !== 'none',
      rect: { x: b.left - box.left, y: b.top - box.top, w: b.width, h: b.height } }; });
  const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  return { opacity: r.opacity, flipped: r.flipped, full: r.full, reads: r.reads,
    veils: (r.veils ?? []).map((v) => ({ dim: v.dim, rect: v.rect, reach: v.reach, over: lines.filter((l) => meets(l.rect, v.rect)).map((l) => l.name) })),
    hushes: r.hushes.map((h) => ({ level: h.level, over: lines.filter((l) => meets(l.rect, h.rect)).map((l) => l.name) })), lines }; })()`);

/** Each line's box shot with the lines' ink set to `css`. */
async function shots(lines, css) {
  await ev(`(() => { const s = document.createElement('style'); s.id = 'veil-probe';
    s.textContent = ${js(`.hero-greeting, [data-on-picture] { ${css} }`)}; document.head.append(s); return true; })()`);
  await sleep(300);
  const pane = await ev(`(() => { const b = ${PANE}.getBoundingClientRect(); return { x: b.left, y: b.top }; })()`);
  const out = [];
  for (const l of lines) {
    const clip = { x: pane.x + l.rect.x, y: pane.y + l.rect.y, width: l.rect.w, height: l.rect.h };
    out.push((await page.send("Page.captureScreenshot", { format: "png", clip: { scale: 1, ...clip } })).data);
  }
  await ev(`(() => { document.getElementById('veil-probe')?.remove(); return true; })()`);
  await sleep(300);
  return out;
}

const CLEAR = "color: transparent !important; -webkit-text-fill-color: transparent !important;";

/** The page under each line, its ink taken away: the luminance there, and the worst ratio the ink
 *  it wears holds against it. Read off a page capture, so what is measured is what was shot. A line
 *  in a halo is measured where its letters sit: on the pixels one device pixel out from its ink, with
 *  the halo in, at the lightest of the darkest nine in ten of them, the ground the guard models
 *  (NAME_HALO_SHADE). Its whole box's worst is kept beside it as `boxRatio`. */
async function behind(lines) {
  const grounds = await shots(lines, CLEAR);
  const haloed = lines.some((l) => l.halo);
  const bare = haloed ? await shots(lines, `${CLEAR} text-shadow: none !important;`) : [];
  const inked = haloed ? await shots(lines, "color: #ff00ff !important; -webkit-text-fill-color: #ff00ff !important; text-shadow: none !important;") : [];
  const out = [];
  for (const [i, l] of lines.entries()) {
    const data = grounds[i];
    out.push({ name: l.name, flipped: l.flipped, full: l.full, halo: l.halo, rect: l.rect, ...(await ev(`(async () => {
      const read = async (b64) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight); const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        return { w: c.width, h: c.height, px: g.getImageData(0, 0, c.width, c.height).data }; };
      const shot = await read(${js(data)}); const px = shot.px;
      // Where the ink lands: the pixels the magenta ink moves off the bare ground.
      let ring = null;
      if (${js(l.halo)}) {
        const a = (await read(${js(bare[i] ?? "")})).px, b = (await read(${js(inked[i] ?? "")})).px;
        const ink = new Uint8Array(shot.w * shot.h);
        for (let k = 0; k < ink.length; k++) ink[k] = Math.max(...[0, 1, 2].map((c) => Math.abs(a[k * 4 + c] - b[k * 4 + c]))) > 64 ? 1 : 0;
        ring = new Uint8Array(ink.length);
        for (let y = 0; y < shot.h; y++) for (let x = 0; x < shot.w; x++) {
          const k = y * shot.w + x;
          if (ink[k]) continue;
          ring[k] = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const xx = x + dx, yy = y + dy;
            return xx >= 0 && yy >= 0 && xx < shot.w && yy < shot.h && ink[yy * shot.w + xx]; }) ? 1 : 0;
        }
      }
      const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const lum = ([r, gg, b]) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
      // Any CSS colour to sRGB and alpha, 0..1, by painting it.
      const rgba = (css) => { const k = new OffscreenCanvas(1, 1).getContext('2d'); k.fillStyle = css; k.fillRect(0, 0, 1, 1);
        const d = k.getImageData(0, 0, 1, 1).data; return [d[0] / 255, d[1] / 255, d[2] / 255, d[3] / 255]; };
      const mix = (top, a, under) => top.map((v, i) => v * a + under[i] * (1 - a));
      // A see-through pixel of the capture is the pane's canvas there, which is the ground the guard reads.
      const ground = rgba(getComputedStyle(document.documentElement).getPropertyValue('--canvas')).slice(0, 3);
      const ink = rgba(${js(l.ink)});
      let sum = 0, min = 1, max = 0, n = 0, worst = Infinity;
      const near = [];
      const ratio = (L, inkL) => (Math.max(L, inkL) + 0.05) / (Math.min(L, inkL) + 0.05);
      for (let i = 0; i < px.length; i += 4) {
        const bg = mix([px[i] / 255, px[i + 1] / 255, px[i + 2] / 255], px[i + 3] / 255, ground);
        const L = lum(bg), inkL = lum(mix(ink.slice(0, 3), ink[3], bg));
        sum += L; n++; min = Math.min(min, L); max = Math.max(max, L);
        worst = Math.min(worst, ratio(L, inkL));
        if (ring?.[i / 4]) near.push(ratio(L, inkL));
      }
      const r3 = (v) => Math.round(v * 1000) / 1000, r2 = (v) => Math.round(v * 100) / 100;
      near.sort((a, b) => a - b);
      const atLetters = near.length ? near[Math.floor(near.length * 0.1)] : null;
      return { ink: ${js(l.ink)}, meanL: r3(sum / n), minL: r3(min), maxL: r3(max),
        worstRatio: r2(atLetters ?? worst), ...(atLetters ? { boxRatio: r2(worst), ringPixels: near.length } : {}) };
    })()`)) });
  }
  return out;
}

/** The band round the greeting, its ink taken away: its box in the pane, the mean luminance of each
 *  cell of an 8 by 3 grid over it, and its fine detail, the mean gap between a pixel's luminance and
 *  its four neighbours' mean. */
async function band(greeting) {
  const PAD = 40;
  const rect = { x: Math.round(greeting.rect.x - PAD), y: Math.round(greeting.rect.y - PAD),
    w: Math.round(greeting.rect.w + 2 * PAD), h: Math.round(greeting.rect.h + 2 * PAD) };
  const [data] = await shots([{ rect }], CLEAR);
  return { rect, ...(await ev(`(async () => {
    const img = new Image(); img.src = 'data:image/png;base64,' + ${js(data)}; await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight, c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, w, h).data;
    const ground = (() => { const k = new OffscreenCanvas(1, 1).getContext('2d'); k.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--canvas');
      k.fillRect(0, 0, 1, 1); return [...k.getImageData(0, 0, 1, 1).data].slice(0, 3); })();
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const L = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) { const a = px[i * 4 + 3] / 255;
      const [r, gg, b] = [0, 1, 2].map((k) => (px[i * 4 + k] * a + ground[k] * (1 - a)) / 255);
      L[i] = 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b); }
    const cells = [];
    for (let cy = 0; cy < 3; cy++) for (let cx = 0; cx < 8; cx++) {
      let sum = 0, n = 0;
      for (let y = Math.floor(cy * h / 3); y < Math.floor((cy + 1) * h / 3); y++) for (let x = Math.floor(cx * w / 8); x < Math.floor((cx + 1) * w / 8); x++) { sum += L[y * w + x]; n++; }
      cells.push(Math.round(sum / n * 1000) / 1000);
    }
    let detail = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x; detail += Math.abs(L[i] - (L[i - 1] + L[i + 1] + L[i - w] + L[i + w]) / 4); n++;
    }
    return { cells, detail: Math.round(detail / n * 10000) / 10000 };
  })()`)) };
}

const bands = {};
const report = {};
async function shoot(state) {
  for (const picture of PICTURES) {
    await ev(`(async () => { await ${STORE}.getState().setBackground(${js(picture)}); return true; })()`);
    for (const mode of ["light", "dark"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && ${PANE}?.querySelector('canvas.hero-backdrop')?.dataset.look === ${js(picture)}`), 15_000, `${picture} ${mode}`);
      await settled();
      const name = `${state}-${picture}-${mode}`;
      await app.screenshot(path.join(OUT, `${name}.page.png`));
      const guard = await chosen();
      const measured = await behind(guard.lines);
      report[name] = { guard: { ...guard, lines: undefined }, measured };
      const greeting = guard.lines.find((l) => l.name === "greeting");
      if (state === "empty" && greeting) {
        bands[name] = await band(greeting);
        fs.writeFileSync(path.join(OUT, "greeting-band.json"), JSON.stringify(bands, null, 2));
      }
      fs.writeFileSync(path.join(OUT, "measured.json"), JSON.stringify(report, null, 2));
      console.log("MEASURED", name, js(report[name]));
    }
  }
}

const reach = (id, status, tag) => until(async () => {
  const log = await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000, types: ["user_message", "status"] });
  const sent = log.findLastIndex((e) => e.event.type === "user_message");
  const after = sent < 0 ? null : log.slice(sent + 1).filter((e) => e.event.type === "status").at(-1);
  return after?.event.payload.status === status && (await api.call("sessions.get", { id })).status === status;
}, 45_000, `${tag} ${status}`);
async function drive(title, spaceId, text, status) {
  const { session } = await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "default", title });
  await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
  await reach(session.id, status, title);
  return session;
}

/** The greeting pool's pick for a session (greeting.ts): FNV-1a of its id over the five plain lines
 *  and the three that name the person. */
const variant = (id) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h % 8;
};

/** A session whose greeting is the longest line (the one that greets the person by name and asks
 *  what's next), so every run shoots the same words, and the widest of them over the picture. */
async function openFresh(spaceId, title) {
  let fresh = await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "default", title });
  for (let tries = 0; variant(fresh.session.id) !== 6 && tries < 64; tries++) {
    await api.call("sessions.delete", { id: fresh.session.id });
    fresh = await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "default", title });
  }
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await until(() => ev(`(async () => { const s = ${STORE}.getState(); if (!s.items.some((i) => i.id === ${js(fresh.itemId)})) return false; await s.openItem(${js(fresh.itemId)}); return true; })()`), 20_000, "the fresh session");
  await until(() => ev(`!!${PANE}?.querySelector('.hero-greeting')`), 20_000, "the greeting");
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: "ui.lastAgentKind", value: "fake" });
  await ev(`(() => { localStorage.setItem("realm.heroBackdropProfile", "1"); return true; })()`);
  const profiles = await api.call("profiles.list", {});
  const atlas = (await api.call("spaces.list", {})).find((sp) => sp.profileId === profiles[0].id);

  // The empty home: nothing waits, so the greeting and the ask box are all there is.
  await openFresh(atlas.id, "Empty");
  row("the empty home draws no group", (await ev(`${PANE}.querySelectorAll('.home-group').length`)) === 0, null);
  await shoot("empty");

  await drive("Fix the login redirect", atlas.id, "HV runs a command", "waiting_permission");
  // Read once, then sent again: finished after it was last read, which is what unread means.
  const unread = await drive("Draft the launch post", atlas.id, "HV finishes", "idle");
  await api.call("sessions.markSeen", { id: unread.id, seq: (await api.call("sessions.get", { id: unread.id })).lastEventSeq });
  await api.call("sessions.send", { id: unread.id, text: "HV finishes", attachments: [], mentions: [] });
  await reach(unread.id, "idle", "the unread session");
  const working = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "fake", permissionMode: "default", title: "Write the billing tests" });
  await api.call("sessions.send", { id: working.session.id, text: "HV works", attachments: [], mentions: [] });
  await reach(working.session.id, "running", "the running turn");
  await openFresh(atlas.id, "Fresh");
  await until(() => ev(`${PANE}?.querySelectorAll('.home-group').length === 3`), 30_000, "a row in every group");
  const groups = await ev(`[...${PANE}.querySelectorAll('.home-group')].map((g) => g.getAttribute('aria-label'))`);
  row("the home holds a row in every group", groups.length === 3, groups);
  await shoot("rows");

  // The greeting takes no veil: in a light face the band round it is what next/4.0 drew there, dots and all.
  const before = fs.existsSync(BEFORE) ? JSON.parse(fs.readFileSync(BEFORE, "utf8")) : null;
  for (const [name, b] of Object.entries(bands)) {
    const was = before?.[name];
    if (!before || !name.endsWith("-light")) continue;
    const off = was ? Math.max(...b.cells.map((c, i) => Math.abs(c - was.cells[i]))) : null;
    const kept = was ? b.detail / was.detail : null;
    row(`${name}: the band round the greeting is next/4.0's, within ${BAND_LUM} a cell, its fine detail kept`,
      !!was && off <= BAND_LUM && kept >= BAND_DETAIL[0] && kept <= BAND_DETAIL[1],
      { off: off === null ? null : Math.round(off * 1000) / 1000, detail: b.detail, before: was?.detail ?? null, kept: kept && Math.round(kept * 100) / 100 });
  }

  // What the veil must hold to, where it is drawn: a light face only, and every name reading.
  for (const [name, r] of Object.entries(report)) {
    const light = name.endsWith("-light");
    const names = r.measured.filter((m) => m.name !== "greeting");
    // A name lowered toward the ground stands on a veil as well: the guard's last resort past the cap.
    const veiled = new Set(r.guard.veils.flatMap((v) => v.over));
    if (light) row(`${name}: no name stands on the picture lowered toward the ground alone`, r.guard.hushes.every((h) => h.over.every((o) => o === "greeting" || veiled.has(o))), r.guard);
    // Each veil is whole over one name's words and gone VEIL_REACH out from them: no box round it.
    if (light) {
      const off = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h));
      const gone = r.guard.veils.map((v) => ({ over: v.over, reach: v.reach,
        off: Math.min(...names.map((m) => off(m.rect, v.rect))) }));
      row(`${name}: every veil is gone ${REACH}px out from its name's words`, gone.every((g) => g.over.length === 1 && g.reach === REACH && g.off <= 1), gone);
    }
    else row(`${name}: a dark face lays no veil`, r.guard.veils.length === 0, r.guard.veils);
    // A name in its halo that misses 4.5 at the darkening's cap stays there in near-white (the owner
    // chose that over the white patch, 12-29): it is held to what the guard expects of it instead.
    for (const [i, m] of names.entries()) {
      const expects = r.guard.reads?.[`picture:${i}`]?.ratio;
      const capped = light && m.halo && expects < 4.5;
      row(`${name}: "${m.name}" reads at ${m.worstRatio}${capped ? `, short of 4.5 at the cap, guard expects ${expects}` : ""}`,
        capped ? m.worstRatio >= expects : m.worstRatio >= 4.5, m);
    }
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.page.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
