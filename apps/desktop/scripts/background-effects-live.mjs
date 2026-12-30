/**
 * Live check and captures for the background Effect choice (Settings ▸ Appearance ▸ Effect): Dither,
 * Halftone, Pixel, Smoke and Ribbed glass.
 *
 *   pnpm build && node apps/desktop/scripts/background-effects-live.mjs
 *   LIVE_PARTS=settings,shots node apps/desktop/scripts/background-effects-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent, in the owner's look (Atomize dark,
 * One light, panes at 0), at 1440×900 and 2x. Parts:
 *
 * - settings: picks each effect on its tile, reads back the store, the setting and the backdrop's key,
 *   shoots the choice in both faces, then restarts the app and reads the last pick back.
 * - shots: each effect over Ridges and Twilight in both faces: a new session, a chat and a page.
 * - contrast-light, contrast-dark: each effect over every shipped background. Over an empty session
 *   the guard's own reading of each run of text (colour pictures) or the run's worst ratio read off a
 *   capture with its ink taken away (two-tone pictures); behind a chat and a page, the transcript's or
 *   the page's body ink against the brightest pixel of the wall behind its column, read the same way.
 *   Each must read at least as well as under Dither, or meet its target.
 * - idle: with each effect up, the draws over 10 idle seconds of the new session, the chat and the
 *   page, which must be none.
 * - timing: milliseconds a draw for each effect beside Dither's, at the full 2x window.
 *
 * Captures and results.json go to LIVE_OUT_DIR.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-background-effects-live");
fs.mkdirSync(OUT, { recursive: true });
const PARTS = new Set((process.env.LIVE_PARTS ?? "settings,shots,idle,timing").split(",").map((p) => p.trim()).filter(Boolean));
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};
const data = {};
const keep = (k, v) => { data[k] = v; fs.writeFileSync(path.join(OUT, "measured.json"), JSON.stringify(data, null, 2)); };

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

const EFFECTS = ["dither", "halftone", "pixel", "smoke", "ribbed"];
const REPLY = [
  "Here is the plan for the billing tests.",
  "",
  "1. **Fixtures.** One customer on each plan, with a trial that ends tomorrow and one that ended last week.",
  "2. **Proration.** An upgrade halfway through the month charges half the difference, rounded to the cent.",
  "3. **Failures.** A declined card retries twice, a day apart, and then marks the invoice past due.",
  "",
  "The `invoice.finalize` hook runs after each, so the totals are checked where the customer sees them. [The spec](https://example.com/spec) has the rounding rule.",
  "",
  "Nothing here touches the live keys: every call goes to the test clock.",
].join("\n");
const SCRIPT = [{ on: "BE chat", emit: [{ kind: "text", text: REPLY }] }];

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme",
  "ui.paneAlpha": 0, "ui.lowPower": false, "ui.sidebarWidth": 280, "notifications.approvalPopups": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const GALLERY = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "../src/renderer/src/assets/hero-backdrops/gallery.json"), "utf8"));
const W = 1440, H = 900;

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-bg-effects-home-"));
const scriptFile = path.join(fakeHome, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const launch = (scratch = null) => launchLiveApp({
  name: "background-effects", inspect: true, timeoutMs: 60_000, keep: true, scratch,
  // The wallpaper is WebGL, and a Linux runner has no GPU: Chromium draws it in software only when told to.
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : [])],
  env: { HOME: fakeHome, REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
let app = await launch();
let api;
const ev = (expr) => app.page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const VISIBLE = (sel) => `[...document.querySelectorAll(${js(sel)})].find((p) => p.checkVisibility() && p.getBoundingClientRect().width > 0)`;
const HERO = VISIBLE('.session-pane[data-composer="hero"]');
const CHAT = VISIBLE('.session-pane:not([data-composer="hero"])');

async function emulate() {
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}

/** Haze drifts, so its frames never settle: read and timed under Reduce motion, where it holds still. */
const holdStill = () => app.page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });

const keyOf = (pic, fx) => (fx === "dither" ? pic : `${pic}~${fx}`);
async function choose(pic, fx, mode) {
  await ev(`(async () => { const s = ${STORE}.getState(); await s.setBackground(${js(pic)}); await s.setBackgroundEffect(${js(fx)}); return true; })()`);
  if (mode) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `the ${mode} face`);
  }
}

/** Until the canvas matching `sel` in `pane` shows `key`, has drawn, and nothing has moved for a beat. */
async function drawn(pane, sel, key) {
  let last = "", same = 0;
  await until(async () => {
    const now = await ev(`(() => { const c = ${pane}?.querySelector(${js(sel)}); const h = window.__heroBackdrop;
      return c && !c.hidden && c.dataset.look === ${js(key)} && (c.matches('[data-wall]') ? c.hasAttribute('data-drawn') : (h?.renders?.length ?? h?.frames ?? 0) > 0) ? JSON.stringify([c.dataset.look, c.width, h?.renders?.length ?? h?.frames ?? 0, window.__wall?.stats?.frames ?? 0, document.documentElement.dataset.mode]) : ""; })()`);
    same = now && now === last ? same + 1 : 0;
    last = now;
    return same >= 3;
  }, 30_000, `${key} to draw`);
  await sleep(300);
}
const heroDrawn = (key) => drawn(HERO, "canvas.hero-backdrop:not([data-loop])", key);
const chatDrawn = (key) => drawn(CHAT, "canvas.hero-backdrop[data-wall]", key);
const pageDrawn = (key) => drawn(VISIBLE(".page-wall-host"), "canvas.hero-backdrop[data-wall]", key);

async function openItem(itemId) {
  await until(() => ev(`(async () => { const s = ${STORE}.getState(); if (!s.items.some((i) => i.id === ${js(itemId)})) return false; await s.openItem(${js(itemId)}); return true; })()`), 20_000, "the item");
}
async function fresh(spaceId, title) {
  const made = await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "default", title });
  await openItem(made.itemId);
  await until(() => ev(`!!${HERO}?.querySelector('.hero-greeting')`), 20_000, "the greeting");
  return made;
}
async function chat(spaceId) {
  const made = await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "default", title: "Billing tests" });
  await api.call("sessions.send", { id: made.session.id, text: "BE chat", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: made.session.id })).status === "idle", 45_000, "the reply");
  await openItem(made.itemId);
  await until(() => ev(`!!${CHAT}?.querySelector('.transcript-col')`), 20_000, "the transcript");
  return made;
}
const shot = async (file, sel) => {
  const clip = sel ? await ev(`(() => { const b = (${sel}).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, scale: 1 }; })()`) : null;
  const { data: png } = await app.page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png, "base64"));
};

const CLEAR = "color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important;";
/** A code chip's ground and a link's underline are not the ground behind the rest of the line. */
const BARE = "background: none !important; border-color: transparent !important; box-shadow: none !important; text-decoration-color: transparent !important;";
/** The worst ratio of each run's ink against the ground behind it, its ink taken away, read off a
 *  capture: `lines` is a selector for the runs (the first twelve shown), `within` the pane. */
async function worst(within, lines) {
  await ev(`(() => { const s = document.createElement('style'); s.id = 'fx-probe'; s.textContent = ${js(`${lines} { ${CLEAR} } :is(${lines}) * { ${CLEAR} ${BARE} }`)}; document.head.append(s); return true; })()`);
  await sleep(250);
  const boxes = await ev(`(() => { const pane = ${within}; return [...pane.querySelectorAll(${js(lines)})].filter((el) => { const r = el.getBoundingClientRect(); return el.checkVisibility() && r.top >= 0 && r.bottom <= innerHeight; }).slice(0, 12).map((el) => {
    const r = document.createRange(); r.selectNodeContents(el); const rs = [...r.getClientRects()].filter((x) => x.width >= 1);
    if (!rs.length) return null; const x0 = Math.min(...rs.map((x) => x.left)), y0 = Math.min(...rs.map((x) => x.top));
    const s = document.getElementById('fx-probe'); s.disabled = true; const ink = getComputedStyle(el).color; s.disabled = false;
    return { name: el.textContent.slice(0, 40), greeting: el.classList.contains('hero-greeting'), flipped: el.hasAttribute('data-ink-flip'), ink, clip: { x: x0, y: y0, width: Math.max(...rs.map((x) => x.right)) - x0, height: Math.max(...rs.map((x) => x.bottom)) - y0, scale: 1 } }; }).filter(Boolean); })()`);
  const out = [];
  for (const b of boxes) {
    const { data: png } = await app.page.send("Page.captureScreenshot", { format: "png", clip: b.clip });
    out.push({ name: b.name, greeting: b.greeting, flipped: b.flipped, ink: b.ink, ratio: await ev(`(async () => { const img = new Image(); img.src = 'data:image/png;base64,' + ${js(png)}; await img.decode();
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight); const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, c.width, c.height).data;
      const rgba = (css) => { const k = new OffscreenCanvas(1, 1).getContext('2d'); k.fillStyle = css; k.fillRect(0, 0, 1, 1); const d = k.getImageData(0, 0, 1, 1).data; return [d[0] / 255, d[1] / 255, d[2] / 255, d[3] / 255]; };
      const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const lum = ([r, gg, b]) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
      const ground = rgba(getComputedStyle(document.documentElement).getPropertyValue('--canvas'));
      const ink = rgba(${js(b.ink)});
      let w = Infinity;
      for (let i = 0; i < px.length; i += 4) {
        const a = px[i + 3] / 255; const bg = [0, 1, 2].map((k) => (px[i + k] / 255) * a + ground[k] * (1 - a));
        const fg = [0, 1, 2].map((k) => ink[k] * ink[3] + bg[k] * (1 - ink[3]));
        const L = lum(bg), F = lum(fg); w = Math.min(w, (Math.max(L, F) + 0.05) / (Math.min(L, F) + 0.05));
      }
      return Math.round(w * 100) / 100; })()`) });
  }
  await ev(`(() => { document.getElementById('fx-probe')?.remove(); return true; })()`);
  await sleep(250);
  return out;
}
const HERO_LINES = ".hero-greeting, [data-on-picture]";
const CHAT_LINES = ".transcript-col p, .transcript-col li";
const PAGE_LINES = ".page-title h1, .sp-sec .t, .sp-row .lbl";

/** Each line's ratio under `fx` against its ratio under Dither: at least as good, or at the target.
 *  Reading no line at all fails. */
function compare(where, fxReads, ditherReads, need) {
  const bad = fxReads.filter((r) => {
    const was = ditherReads.find((d) => d.name === r.name)?.ratio ?? 0;
    const target = typeof need === "function" ? need(r) : need;
    return r.ratio + 0.05 < Math.min(was, target);
  });
  return { pass: fxReads.length > 0 && bad.length === 0, low: Math.min(...fxReads.map((r) => r.ratio)), bad };
}

try {
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(app.page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: "ui.lastAgentKind", value: "fake" });
  await ev(`(() => { localStorage.setItem("realm.heroBackdropProfile", "1"); return true; })()`);
  await app.page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  const profiles = await api.call("profiles.list", {});
  const atlas = (await api.call("spaces.list", {})).find((sp) => sp.profileId === profiles[0].id);

  if (PARTS.has("settings")) {
    await choose("ridges", "dither", "dark");
    await fresh(atlas.id, "Settings");
    await ev(`(() => { ${STORE}.getState().openSettingsPage("appearance"); return true; })()`);
    await until(() => ev(`!!document.querySelector('[role="radiogroup"][aria-label="Effect"]')`), 20_000, "the Effect choice");
    const tiles = await ev(`[...document.querySelectorAll('[aria-label="Effect"] input')].map((i) => [i.value, i.closest('label').textContent.trim()])`);
    row("Effect offers Dither, Halftone, Pixel, Smoke and Ribbed glass, in that order", js(tiles) === js([["dither", "Dither"], ["halftone", "Halftone"], ["pixel", "Pixel"], ["smoke", "Smoke"], ["ribbed", "Ribbed glass"]]), tiles);
    row("a home that never chose is on Dither", await ev(`document.querySelector('[aria-label="Effect"] input[value="dither"]').checked`), null);
    for (const mode of ["light", "dark"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
      await until(() => ev(`[...document.querySelectorAll('[aria-label="Effect"] img')].length === 5`), 20_000, "every tile's picture");
      await ev(`(() => { document.querySelector('[data-setting="background"]').scrollIntoView({ block: "start" }); return true; })()`);
      await sleep(500);
      await shot(`settings-${mode}.png`, `document.querySelector('[data-setting="background"]').closest('.sp-card')`);
    }
    for (const fx of [...EFFECTS.slice(1), "dither", "ribbed"]) {
      await ev(`(() => { document.querySelector('[aria-label="Effect"] input[value="${fx}"]').click(); return true; })()`);
      await until(() => ev(`${STORE}.getState().backgroundEffect === ${js(fx)}`), 5_000, fx);
      const stored = (await api.call("settings.get", { key: "ui.backgroundEffect" }).catch(() => null))?.value;
      row(`picking ${fx} saves it`, stored === fx, stored);
    }
    await app.stop();
    app = await launch(app.scratch);
    await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the restart");
    await emulate();
    api.close();
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    await until(() => ev(`${STORE}.getState().booted === true`), 30_000, "the settings to be read");
    const after = await ev(`${STORE}.getState().backgroundEffect`);
    row("the last pick is there after a restart", after === "ribbed", after);
    await choose("ridges", "ribbed");
    await fresh(atlas.id, "After restart");
    await heroDrawn("ridges~ribbed");
    row("the new session draws it", true, "ridges~ribbed");
  }

  if (PARTS.has("shots")) {
    for (const pic of ["ridges", "church"]) {
      for (const mode of ["light", "dark"]) {
        for (const fx of EFFECTS) {
          await choose(pic, fx, mode);
          await fresh(atlas.id, "New");
          await heroDrawn(keyOf(pic, fx));
          await shot(`ns-${pic}-${mode}-${fx}.png`, HERO);
          await chat(atlas.id);
          await chatDrawn(keyOf(pic, fx));
          await shot(`chat-${pic}-${mode}-${fx}.png`, CHAT);
          await ev(`(() => { ${STORE}.getState().openSettingsPage("appearance"); return true; })()`);
          await pageDrawn(keyOf(pic, fx));
          await shot(`page-${pic}-${mode}-${fx}.png`);
        }
      }
    }
    row("every effect was shot over Ridges and Twilight in both faces", true, null);
  }

  for (const mode of ["light", "dark"]) {
    if (!PARTS.has(`contrast-${mode}`)) continue;
    const lows = {};
    await holdStill();
    await choose("ridges", "dither", mode);
    const hero = await fresh(atlas.id, "Contrast");
    for (const g of GALLERY) {
      const dither = {};
      for (const fx of EFFECTS) {
        await choose(g.id, fx);
        await openItem(hero.itemId);
        await heroDrawn(keyOf(g.id, fx));
        const reads = await worst(HERO, HERO_LINES);
        if (fx === "dither") { dither.hero = reads; continue; }
        // The greeting is held to 3:1, every other run to 4.5:1, as the guard holds them.
        const c = compare("hero", reads, dither.hero, (r) => (r.greeting ? 3 : 4.5));
        lows[fx] = Math.min(lows[fx] ?? Infinity, c.low);
        if (c.pass) continue;
        await shot(`failed-${g.id}-${mode}-${fx}.png`, HERO);
        const guard = await ev(`(() => { const d = window.__heroBackdrop?.renders?.at(-1); return d ? { flipped: d.flipped, opacity: d.opacity, hushes: d.hushes, reads: d.reads } : null; })()`);
        row(`${mode}: ${g.id} under ${fx}, a new session's text reads as well as under Dither`, false, { ...c, guard });
      }
    }
    // Behind a chat and a page the wall is in the theme's two tones, the same whatever the picture:
    // read on the owner's picture, a bright one and a two-tone one.
    const talk = await chat(atlas.id);
    for (const pic of ["ridges", "sky-islands", "haze"]) {
      const base = {};
      for (const fx of EFFECTS) {
        await choose(pic, fx);
        await openItem(talk.itemId);
        await chatDrawn(keyOf(pic, fx));
        const inChat = await worst(CHAT, CHAT_LINES);
        await ev(`(() => { ${STORE}.getState().openSettingsPage("appearance"); return true; })()`);
        await pageDrawn(keyOf(pic, fx));
        const onPage = await worst(VISIBLE(".page-wall-host"), PAGE_LINES);
        if (fx === "dither") { Object.assign(base, { inChat, onPage }); continue; }
        for (const [where, reads, was] of [["chat", inChat, base.inChat], ["page", onPage, base.onPage]]) {
          const c = compare(where, reads, was, 4.5);
          lows[`${fx} ${where}`] = Math.min(lows[`${fx} ${where}`] ?? Infinity, c.low);
          if (!c.pass) row(`${mode}: ${pic} under ${fx}, the ${where}'s text reads as well as under Dither`, false, c);
        }
      }
    }
    keep(`lowest-${mode}`, lows);
    row(`${mode}: every effect over every background reads as well as Dither or at its target (lowest per effect in measured.json)`, !rows.some((r) => !r.pass && r.name.startsWith(`${mode}:`)), lows);
  }

  if (PARTS.has("idle")) {
    await choose("ridges", "dither", "dark");
    const hero = await fresh(atlas.id, "Idle");
    const talk = await chat(atlas.id);
    const draws = () => ev(`[window.__heroBackdrop?.renders?.length ?? window.__heroBackdrop?.frames ?? 0, window.__wall?.stats?.frames ?? 0]`);
    for (const fx of EFFECTS) {
      for (const [where, open, ready] of [
        ["new session", () => openItem(hero.itemId), () => heroDrawn(keyOf("ridges", fx))],
        ["chat", () => openItem(talk.itemId), () => chatDrawn(keyOf("ridges", fx))],
        ["page", () => ev(`(() => { ${STORE}.getState().openSettingsPage("appearance"); return true; })()`), () => pageDrawn(keyOf("ridges", fx))],
      ]) {
        await choose("ridges", fx);
        await open();
        await ready();
        const a = await draws();
        await sleep(10_000);
        const b = await draws();
        row(`${fx}: the ${where} draws nothing over 10 idle seconds`, a[0] === b[0] && a[1] === b[1], { before: a, after: b });
      }
    }
  }

  if (PARTS.has("timing")) {
    const ms = {};
    await holdStill();
    await choose("ridges", "dither", "dark");
    const hero = await fresh(atlas.id, "Timing");
    const talk = await chat(atlas.id);
    for (const fx of EFFECTS) {
      // A colour picture's print: worked out on the CPU once per size, then kept.
      await choose("ridges", fx);
      await openItem(hero.itemId);
      await heroDrawn(keyOf("ridges", fx));
      const colour = await ev(`(() => { const r = window.__heroBackdrop.renders.find((x) => !x.cached) ?? window.__heroBackdrop.renders.at(-1); return { print: r.screenMs, guard: r.composeMs, cached: r.cached }; })()`);
      // A two-tone picture's shader, and the wall behind a chat: a frame read back 20 times.
      await choose("haze", fx);
      await heroDrawn(keyOf("haze", fx));
      const shader = await ev(`window.__heroBackdropBench?.(20) ?? null`);
      await choose("ridges", fx);
      await openItem(talk.itemId);
      await chatDrawn(keyOf("ridges", fx));
      const wall = await ev(`window.__wall?.bench?.(20) ?? null`);
      ms[fx] = { colourPrint: colour.print, colourGuard: colour.guard, twoTone: shader, wall, size: [W * 2, H * 2] };
      console.log("MS", fx, js(ms[fx]));
    }
    keep("ms", ms);
    row("every effect's draw was timed at the full 2x window", Object.keys(ms).length === EFFECTS.length, ms);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(app.scratch, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
