/**
 * Live check for the 3:1 floor on the outlines Realm draws on a page: design mode's hover and
 * selection, the picker's hover, and annotate's hover and pins, against light, dark and mid pages.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> [LIVE_TAG=after|before|mutant] node apps/desktop/scripts/design-outline-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, serves nine pages into a
 * browser pane and, in One light, Rosé Pine dark and Catppuccin dark, draws each outline round the same
 * card. Each is measured off the page's own capture, the design.md hairline way: the line's core and
 * the ground either side of it, on a straight run along every side away from the corners, in 8-bit
 * pixels. The after run asserts 3:1 on every light page and the theme's accent untouched on the dark
 * ones; the before and mutant runs only report. Files are <tag>-<mode>-<theme>-<page>-<state>.png
 * beside results.json.
 */
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { overlayWorld } from "./lib/overlay-world.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the captures.");
const tag = process.env.LIVE_TAG ?? "after";
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "realm-design-outline-home-"));

/** Each page is the same card on a different ground. The card has no background of its own, so every
 *  outline round it stands on the page. */
const card = `<div id="card"><h2>Field notes</h2><p>Capture interviews, photos and sketches anywhere. Fieldnote sorts them while you work.</p></div>`;
const PAGES = {
  "/light": { ground: "background:#ffffff", ink: "#18181b", light: true },
  "/subtle": { ground: "background:#f6f8fa", ink: "#18181b", light: true },
  "/": { ground: "background:#fbfaf8", ink: "#18181b", light: true },
  "/oklch": { ground: "background:oklch(0.985 0.002 247.84)", ink: "#18181b", light: true },
  "/dark": { ground: "background:#121212", ink: "#e4e4e7", meta: true, dark: true },
  "/meta-dark": { ground: "", ink: "", meta: true, dark: true },
  "/mid": { ground: "background:#666666", ink: "#ffffff" },
  "/grey": { ground: "background:#b3b3b3", ink: "#18181b" },
  "/hero": { ground: "background:#ffffff", ink: "#18181b", hero: true },
};
const NAMES = { "/": "home", "/light": "light", "/subtle": "subtle", "/oklch": "oklch", "/dark": "dark", "/meta-dark": "meta-dark", "/mid": "mid", "/grey": "grey", "/hero": "hero" };
const hero = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset=".5" stop-color="#f59e0b"/><stop offset="1" stop-color="#fef3c7"/></linearGradient></defs><rect width="600" height="300" fill="url(#g)"/></svg>`;
const pageHtml = (p) => `<!doctype html>${p.meta ? '<meta name="color-scheme" content="dark">' : ""}<title>Fieldnote</title>
<style>html,body{margin:0;height:100%}body{${p.ground};color:${p.ink || "CanvasText"};font:16px/1.5 system-ui}
#wrap{position:absolute;left:100px;top:90px}#card{position:relative;width:300px;height:110px;padding:16px 20px;box-sizing:border-box}
h2{margin:0 0 8px;font:700 22px/28px system-ui}p{margin:0;font-size:14px}
#hero{position:absolute;left:-30px;top:-30px;width:360px;height:170px}</style>
<div id="wrap">${p.hero ? '<img id="hero" src="/hero.svg" alt="">' : ""}${card}</div>`;
const server = createServer((request, response) => {
  if (request.url === "/hero.svg") { response.writeHead(200, { "Content-Type": "image/svg+xml" }).end(hero); return; }
  const p = PAGES[request.url];
  if (!p) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(pageHtml(p));
});

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (tag === "after" && !pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  writeFileSync(join(out, "results.json"), JSON.stringify(rows, null, 2));
};

/** Carlton's look; the theme names are the ones in play and the rest is what he keeps set. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55,
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};

/** RGBA or RGB, 8 bits a channel: what Page.captureScreenshot writes. */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4);
      if (d[8] !== 8 || d[12] !== 0) throw new Error(`unexpected PNG: depth ${d[8]}, interlace ${d[12]}`);
      bpp = { 2: 3, 6: 4 }[d[9]];
      if (!bpp) throw new Error(`unexpected PNG colour type ${d[9]}`);
    } else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[o + x] = (raw[src + x] + pred) & 255;
    }
  }
  return { w, h, bpp, px };
}
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/** `until` waits on each try, and an eval into a page mid-navigation can stay unanswered; give up on it after 5 s. */
function bounded(connection) {
  const evaluate = connection.eval.bind(connection);
  connection.eval = (expression) => Promise.race([evaluate(expression), sleep(5_000).then(() => { throw new Error("eval unanswered"); })]);
  return connection;
}

let app, browser, ws;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  app = await launchLiveApp({
    name: "design-outline", timeoutMs: 60_000, inspect: true,
    // sRGB rendering, so a captured pixel is the sRGB value WCAG is defined on rather than the display's.
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--force-color-profile=srgb"],
    env: { HOME: home, REALM_FAKE_STANDS_IN: "claude,codex" },
  });
  console.log("PORTS", JSON.stringify(app.ports));
  const { page, ports } = app;
  const emulate = async () => {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    await page.eval(`(() => { const r = document.documentElement; new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); r.removeAttribute("data-window-inactive"); })()`);
  };
  // The first window can be the hidden assistant panel; the app's own window is the one that resizes.
  await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).setSize(1440, 900)`);
  await emulate();
  bounded(page);
  await setupLiveSpace(page, "Marketing site");
  await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "onboarded window");

  ws = new WebSocket(`ws://127.0.0.1:${ports.server}`, tokenProtocols(await daemonToken(app.home)));
  await once(ws, "open");
  let nextId = 0;
  const call = (method, params = {}) => new Promise((res, rej) => {
    const id = String(++nextId);
    const onMessage = (event) => {
      const reply = JSON.parse(event.data);
      if (reply.id !== id) return;
      ws.removeEventListener("message", onMessage);
      if (reply.ok) res(reply.result); else rej(new Error(`${method}: ${reply.error.message}`));
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
  for (const [key, value] of Object.entries(LOOK)) await call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "window after the reload");
  await emulate();
  await call("settings.set", { key: "ui.reduceMotion", value: "off" });

  const first = `${origin}/light`;
  await openSideTool(page, "New session", "New tab");
  await until(() => page.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  await page.eval(`(() => {
    const field = document.querySelector(".browser-pane input[aria-label=Address]");
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(first)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`);
  // No sidebar and a wide browser, so the card and the room round it fit the page.
  await page.eval(`document.querySelector('button[aria-label="Hide sidebar (⌘B)"]')?.click()`);
  await sleep(400);
  const gutter = await page.eval(`(() => {
    const left = document.querySelector(".browser-pane").getBoundingClientRect().left;
    const hit = [...document.querySelectorAll("*")].map((n) => [n, n.getBoundingClientRect()])
      .filter(([n, r]) => getComputedStyle(n).cursor === "col-resize" && r.width < 24 && Math.abs(r.left + r.width / 2 - left) < 30)[0];
    return hit ? { x: hit[1].left + hit[1].width / 2, y: hit[1].top + hit[1].height / 2 } : null;
  })()`);
  if (gutter) {
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...gutter, button: "left", clickCount: 1 });
    for (let i = 1; i <= 10; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: gutter.x - 48 * i, y: gutter.y, button: "left", buttons: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: gutter.x - 480, y: gutter.y, button: "left", clickCount: 1 });
    await sleep(400);
  }
  const target = await until(async () => (await app.targets()).find((candidate) => candidate.url === first), 20_000, "native browser");
  browser = bounded(await cdp(target.webSocketDebuggerUrl));
  await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await browser.send("Page.enable");
  console.log("VIEWPORT", JSON.stringify(await browser.eval(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`)));
  const browserId = await page.eval(`(() => { const el = document.querySelector(".browser-pane"); const k = Object.keys(el).find((x) => x.startsWith("__reactFiber$"));
    for (let f = el[k]; f; f = f.return) { const id = f.memoizedProps?.item?.refId; if (id) return id; } return null; })()`);
  if (!browserId) throw new Error("no browser id on the pane");

  /** The mark's box in the page, its computed border colour, and its border width. */
  const MARKS = {
    box: `document.querySelector("realm-picker")?.shadowRoot?.querySelector(".box")`,
    hover: `[...document.documentElement.children].find((n) => n.localName === "div" && n.style.zIndex === "2147483647")?.firstElementChild`,
    pin: `[...document.documentElement.children].find((n) => n.localName === "div" && n.style.zIndex === "2147483647")?.children[1]?.firstElementChild`,
  };
  // The selection's shadow root is closed, and every overlay's state is in Realm's world (lib/overlay-world.mjs).
  const overlay = bounded(overlayWorld(browser));
  const measureMark = `(n) => { if (!n) return null; const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
    return { left: r.left, top: r.top, width: r.width, height: r.height, b: parseFloat(cs.borderTopWidth), colour: cs.borderTopColor }; }`;
  const markOf = (which) => which === "sel"
    ? overlay.shadow("realm-design-selection", `(${measureMark})(root.querySelector(".sel"))`)
    : browser.eval(`(${measureMark})(${MARKS[which]})`);
  const handles = async () => (await overlay.shadow("realm-design-selection", `[...root.querySelectorAll(".h")].map((n) => getComputedStyle(n).borderTopColor)`)) ?? [];

  /**
   * The line and the ground either side of it, off the page's own pixels. Along the middle 30% of each
   * side (no corner, no label, no badge), each device-pixel column or row through the stroke gives its
   * core (the pixel furthest in luminance from the outer ground, inside the stroke's own span), the
   * outer side 3 CSS px out and the inner side 3 CSS px in. Medians per side; the worst side is the
   * mark's figure. Alpha is flattened: the capture is opaque.
   */
  async function measure(which, name) {
    // A hidden window paints late: capture until the line's core is the colour the mark was given,
    // which is when it has finished fading in.
    let got = null;
    for (let attempt = 1; attempt <= 12; attempt++) {
      got = await measureOnce(which, name);
      if (!got) { await sleep(250); continue; }
      const want = hex(await toAccentRgb(got.colour));
      got.attempts = attempt;
      if (Object.values(got.sides).every((side) => Math.max(...[1, 3, 5].map((i) => Math.abs(parseInt(side.line.slice(i, i + 2), 16) - parseInt(want.slice(i, i + 2), 16)))) <= 1)) return got;
      await sleep(250);
    }
    if (got) got.settled = false;
    return got;
  }
  async function measureOnce(which, name) {
    const m = await markOf(which);
    if (!m || !m.width) return null;
    const pad = 12;
    const clip = { x: Math.max(0, Math.floor(m.left - pad)), y: Math.max(0, Math.floor(m.top - pad)) };
    clip.width = Math.ceil(m.left + m.width + pad) - clip.x;
    clip.height = Math.ceil(m.top + m.height + pad) - clip.y;
    const { data } = await browser.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
    const png = Buffer.from(data, "base64");
    writeFileSync(join(out, `${name}.png`), png);
    const { w, h, bpp, px } = decodePng(png);
    const k = w / clip.width;
    const at = (x, y) => { const i = (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * bpp; return [px[i], px[i + 1], px[i + 2]]; };
    // In device pixels relative to the capture.
    const L = (m.left - clip.x) * k, T = (m.top - clip.y) * k, R = L + m.width * k, B = T + m.height * k, b = m.b * k, off = 3 * k;
    const sides = {
      top: { run: [L + 0.35 * (R - L), L + 0.65 * (R - L)], span: [T, T + b], out: T - off, in: T + b + off, across: false },
      bottom: { run: [L + 0.35 * (R - L), L + 0.65 * (R - L)], span: [B - b, B], out: B + off, in: B - b - off, across: false },
      left: { run: [T + 0.35 * (B - T), T + 0.65 * (B - T)], span: [L, L + b], out: L - off, in: L + b + off, across: true },
      right: { run: [T + 0.35 * (B - T), T + 0.65 * (B - T)], span: [R - b, R], out: R + off, in: R - b - off, across: true },
    };
    const result = {};
    for (const [side, s] of Object.entries(sides)) {
      const lines = [], outs = [], ins = [];
      for (let t = Math.ceil(s.run[0]); t < s.run[1]; t++) {
        const pick = (u) => (s.across ? at(Math.floor(u), t) : at(t, Math.floor(u)));
        const outer = pick(s.out), inner = pick(s.in);
        let core = null, far = -1;
        for (let u = Math.floor(s.span[0]); u < Math.ceil(s.span[1]); u++) {
          const c = pick(u + 0.5), d = Math.abs(lum(c) - lum(outer));
          if (d > far) { far = d; core = c; }
        }
        lines.push(core); outs.push(outer); ins.push(inner);
      }
      const mid = (list) => [0, 1, 2].map((c) => median(list.map((v) => v[c])));
      const [line, outer, inner] = [mid(lines), mid(outs), mid(ins)];
      result[side] = { line: hex(line), out: hex(outer), in: hex(inner), vsOut: +ratio(line, outer).toFixed(3), vsIn: +ratio(line, inner).toFixed(3) };
    }
    const worst = Math.min(...Object.values(result).flatMap((s) => [s.vsOut, s.vsIn]));
    return { colour: m.colour, worst: +worst.toFixed(3), line: result.top.line, sides: result };
  }

  const toAccentRgb = (accent) => page.eval(`(() => { const c = document.createElement("canvas").getContext("2d"); c.fillStyle = ${JSON.stringify(accent)}; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); })()`);
  const away = () => browser.eval(`({ x: innerWidth - 12, y: innerHeight - 12 })`);
  /** Annotate's toolbar: resting there hides its hover, so a pin is measured on its own. */
  const toolbar = () => browser.eval(`(() => { const r = document.querySelector('[role="toolbar"][aria-label="Annotate"] span').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const cardPoint = () => browser.eval(`(() => { const r = document.querySelector("#card").getBoundingClientRect(); return { x: r.left + 8, y: r.top + 8 }; })()`);
  const move = async (x, y) => {
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + 2, y: y + 2 });
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  };
  /** Point at the card until the picker's outline is on: the first move after arming can land before its listeners. */
  const hoverBox = (pt) => until(async () => { await move(pt.x, pt.y); await sleep(150); return browser.eval(`!!${MARKS.box}?.hasAttribute("data-on")`); }, 10_000, "the picker's outline");
  const press = async (x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
  const designButton = `document.querySelector('button[aria-label="Design mode"]')`;
  const setDesign = async (on) => {
    await until(() => page.eval(`${designButton}?.disabled === false`), 20_000, "enabled Design button");
    if (await page.eval(`(${designButton}.getAttribute("aria-pressed") === "true") !== ${on}`)) await page.eval(`${designButton}.click()`);
    await until(() => overlay.eval(on ? "!!window.__realmPicker" : "!window.__realmPicker"), 10_000, on ? "armed design picker" : "disarmed design picker");
  };

  /** One state's figure against what this run must show. */
  async function judge(label, path, accentRgb, got) {
    const p = PAGES[path];
    if (!got) { row(`${label}: drawn`, false, null); return; }
    const isAccent = (await toAccentRgb(got.colour)).every((v, c) => v === accentRgb[c]);
    if (p.light) row(`${label}: the line holds 3:1 against both its sides`, got.worst >= 3, got);
    else if (p.dark) row(`${label}: the theme's accent, untouched`, isAccent, got);
    else if (p.hero) row(`${label}: measured (over a picture, the accent stands)`, true, got);
    else row(`${label}: 3:1 where a rung clears, else the accent`, got.worst >= 3 || isAccent, got);
  }

  const passes = [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]];
  for (const [mode, theme] of passes) {
    if (mode === "dark") await call("settings.set", { key: "ui.themeName.dark", value: theme });
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)} && document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(600);
    const accent = await page.eval(`getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()`);
    const accentRgb = await toAccentRgb(accent);
    console.log("ACCENT", mode, theme, accent, hex(accentRgb));
    for (const path of Object.keys(PAGES)) {
      const url = origin + path;
      await browser.send("Page.navigate", { url });
      await until(() => browser.eval(`document.readyState === "complete" && location.href === ${JSON.stringify(url)} && !!document.querySelector("#card")`), 15_000, `page ${path}`);
      await sleep(300);
      const base = `${tag}-${mode}-${theme}-${NAMES[path]}`;
      const label = (state) => `${mode}/${theme} ${path} ${state}`;
      const pt = await cardPoint(), far = await away();

      await setDesign(true);
      await hoverBox(pt);
      await sleep(350);
      await judge(label("design hover"), path, accentRgb, await measure("box", `${base}-design-hover`));
      await press(pt.x, pt.y);
      await until(() => overlay.shadow("realm-design-selection", `!!root.querySelector(".sel")`), 10_000, "the selection");
      await move(far.x, far.y);
      await sleep(450);
      const selected = await measure("sel", `${base}-design-selected`);
      if (selected) selected.handles = await handles();
      await judge(label("design selection"), path, accentRgb, selected);
      if (selected) row(`${label("design selection")}: the four handles share the outline's colour`, selected.handles.length === 4 && selected.handles.every((c) => c === selected.colour), { colour: selected.colour, handles: selected.handles });
      await setDesign(false);

      await page.eval(`void window.realm.browser.pickElement(${JSON.stringify(browserId)}, ${JSON.stringify(accent)})`);
      await until(() => overlay.eval("!!window.__realmPicker"), 10_000, "armed picker");
      await hoverBox(pt);
      await sleep(350);
      await judge(label("picker hover"), path, accentRgb, await measure("box", `${base}-picker-hover`));
      await page.eval(`window.realm.browser.cancelPick(${JSON.stringify(browserId)})`);
      await until(() => overlay.eval("!window.__realmPicker"), 10_000, "disarmed picker");

      await page.eval(`void window.realm.browser.annotate(${JSON.stringify(browserId)}, ${JSON.stringify(accent)}, null)`);
      await until(() => overlay.eval("!!window.__realmAnnotator"), 10_000, "armed annotator");
      await move(pt.x, pt.y);
      await sleep(350);
      await judge(label("annotate hover"), path, accentRgb, await measure("hover", `${base}-annotate-hover`));
      await press(pt.x, pt.y);
      await until(() => browser.eval(`!!${MARKS.pin}`), 10_000, "a pin");
      const bar = await toolbar();
      await move(bar.x, bar.y);
      await until(() => browser.eval(`${MARKS.hover}?.style.opacity === "0"`), 5_000, "annotate's hover gone");
      await sleep(350);
      await judge(label("annotate pin"), path, accentRgb, await measure("pin", `${base}-annotate-pin`));
      await page.eval(`window.realm.browser.cancelAnnotate(${JSON.stringify(browserId)})`);
      await until(() => overlay.eval("!window.__realmAnnotator"), 10_000, "disarmed annotator");
    }
  }
  console.log(`Measured the outlines on ${Object.keys(PAGES).length} pages. Proof: ${out}`);
} finally {
  browser?.close();
  ws?.close();
  await app?.stop();
  server.close();
  rmSync(home, { recursive: true, force: true });
}
