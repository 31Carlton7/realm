/**
 * Live check: the Realm iPhone kit (Boards K3b) in the built app, on a scratch home.
 *
 *   pnpm build && node apps/desktop/scripts/canvas-iphone-kit-live.mjs
 *
 * A board in the space's folder holds a gallery of every component and three habit tracker screens made
 * only from the kit (a home with cards and a tab bar, a settings list, a sheet over a list), light and
 * dark. Each is served by `canvas.cardPage` and framed as the board frames it. Rows: the kit is found in
 * the built app, every component draws with no "Missing" box, controls are at least 44 points, nothing
 * passes the screen's 390 width, and a switch and a segmented control answer a click. Pictures and rows
 * go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-iphone-kit-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  write();
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 10 minutes`); process.exit(1); }, 600_000).unref();

let app = null;
let api = null;
const ev = (expr) => limit(app.page.eval(expr), 30_000, `page: ${expr.slice(0, 80)}`);
const main = (expr) => limit(app.main.eval(expr), 30_000, `main: ${expr.slice(0, 80)}`);
const input = (method, params) => limit(app.page.send(method, params), 10_000, method);
const inCard = (origin, expr) => main(`(async () => {
  const { webContents } = require("electron");
  for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) {
    let url = ""; try { url = f.url; } catch { continue; }
    if (!url.startsWith(${js(origin)})) continue;
    return await Promise.race([f.executeJavaScript(${js(expr)}), new Promise((r) => setTimeout(() => r("timeout"), 5000))]);
  }
  return "no such frame";
})()`);
const mount = (name, url, { x = 20, y = 20, w = 390, h = 844 } = {}) => ev(`(() => {
  const f = document.createElement("iframe");
  f.dataset.card = ${js(name)};
  f.setAttribute("sandbox", "allow-scripts");
  f.src = ${js(url)};
  f.style.cssText = "position: fixed; left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px; border: 0; z-index: 2147483647; background: white";
  document.body.append(f);
  return true;
})()`);
const unmount = (name) => ev(`(() => { for (const f of document.querySelectorAll(${js(`iframe[data-card="${name}"]`)})) f.remove(); return true; })()`);
/** A card opens with the board's Select tool on, where a click picks an element. This is the board's message for using the card instead. */
const useCard = (name) => ev(`(() => { document.querySelector(${js(`iframe[data-card="${name}"]`)}).contentWindow.postMessage({ type: "realm-card:mode", pointer: false }, "*"); return true; })()`);
const clickAt = async (x, y) => {
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
};
/** A card's own debug connection, with Reduce Transparency off: GitHub's Macs have it on, and the page's setting does not reach a frame in its own process. */
const glassOn = async (origin) => {
  const t = await until(async () => (await app.targets()).find((x) => x.type === "iframe" && x.url.startsWith(origin)) ?? null, 10_000, "the card's own target");
  const frame = await cdp(t.webSocketDebuggerUrl);
  await frame.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
};
/**
 * A card, zoomed as a board zooms it: a capture scaled by the debugger draws glass wrong. Only what is
 * inside the window is drawn, so the card slides up past the camera and each part is a file of its own.
 */
const picture = async (name, file, w, h, zoom) => {
  const place = (top, z) => ev(`(() => { const f = document.querySelector(${js(`iframe[data-card="${name}"]`)}); f.style.transformOrigin = "0 0"; f.style.transform = ${z === 1 ? '""' : js(`scale(${z})`)}; f.style.top = "${20 - top}px"; return innerHeight - 40; })()`);
  const tall = h * zoom;
  const part = await place(0, zoom);
  for (let top = 0, n = 1; top < tall; top += part, n++) {
    await place(top, zoom);
    await sleep(500);
    const shot = await input("Page.captureScreenshot", { format: "png", clip: { x: 20, y: 20, width: w * zoom, height: Math.min(part, tall - top), scale: 1 } });
    for (const dir of outs) fs.writeFileSync(path.join(dir, `${file}-${n}.png`), Buffer.from(shot.data, "base64"));
  }
  await place(0, 1);
  // A click sent before the card is drawn at its own size again lands where it was before.
  await sleep(600);
};

/* ── The cards: made-up content of a generic habit tracker ── */

const rc = (ref, variant = "", inner = "", attrs = "") => `<div data-rc="iphone/${ref}"${variant ? ` data-variant="${variant}"` : ""}${attrs ? ` ${attrs}` : ""}>${inner}</div>`;
const icon = (name) => `<span class="ip-icon ip-i-${name}" aria-hidden="true"></span>`;
const BODY = `<style>html, body { margin: 0; } body { width: 390px; }</style>`;
const screen = (mode, background, inner) => BODY + rc("Screen", `Background=${background},Mode=${mode}`, inner);
const habit = (name, streak, tone, done) => rc("Card", "Style=Filled", `<div style="display: flex; align-items: center; gap: 12px">` +
  `<span class="ip-row-tile" style="--ip-tile: var(--color-${tone}); width: 40px; height: 40px; border-radius: 12px; font-size: 22px">${icon("flame-fill")}</span>` +
  `<div style="flex: 1"><div class="ip-card-title">${name}</div><div class="ip-card-body">${streak}-day streak</div></div>` +
  rc("Checkmark", `State=${done ? "On" : "Off"},Style=Circle`) + `</div>`, `style="margin: 0 16px 12px"`);
const HOME = (mode) => screen(mode, "Grouped",
  rc("NavigationBar", "Style=Large title", `<span slot="title">Today</span><div slot="trailing">${rc("ToolbarGroup", "Items=2")}</div>`) +
  `<div style="margin: 4px 0 16px">${rc("Segmented", "Segments=3", `<span slot="first">Today</span><span slot="second">Week</span><span slot="third">Month</span>`)}</div>` +
  habit("Morning walk", 12, "orange", true) + habit("Read 20 pages", 5, "indigo", false) + habit("Drink water", 30, "teal", true) + habit("Stretch", 2, "pink", false) +
  rc("Tip", "", "", `style="margin-top: 4px"`) +
  rc("TabBar", "Items=4,Search=Yes", "", `slot="bottom"`));
const row1 = (title, tone, ic, accessory, extra = "") => rc("ListRow", `Leading=Icon tile,Accessory=${accessory}`, `${icon(ic).replace("<span", '<span slot="icon"')}<span slot="title">${title}</span>${extra}`, `style="--ip-tile: var(--color-${tone})"`);
const SETTINGS = (mode) => screen(mode, "Grouped",
  rc("NavigationBar", "Style=Large title", `<span slot="title">Settings</span>`) +
  `<div style="margin: 4px 0 20px">${rc("SearchField", "Place=Content")}</div>` +
  rc("List", "Style=Inset grouped", row1("Reminders", "red", "bell-fill", "Switch") + row1("Reminder Time", "orange", "clock", "Value and chevron", `<span slot="value">8:00 AM</span>`) +
    row1("Week Starts On", "blue", "calendar-blank-fill", "Value and chevron", `<span slot="value">Monday</span>`)) +
  rc("List", "Style=Inset grouped", rc("ListHeader", "Style=Grouped", "Data", `slot="header"`) + row1("iCloud Sync", "cyan", "cloud", "Switch") +
    row1("Export Data", "green", "export", "Chevron") + rc("ListFooter", "", "Habits sync across your devices signed in to the same account.", `slot="footer"`)) +
  rc("List", "Style=Inset grouped", row1("Rate the App", "yellow", "star-fill", "Chevron") + row1("About", "gray", "info-fill", "Chevron")) +
  rc("TabBar", "Items=4,Search=No", "", `slot="bottom"`));
const SHEET = (mode) => screen(mode, "Grouped",
  rc("NavigationBar", "Style=Large title", `<span slot="title">Habits</span>`) +
  rc("List", "Style=Inset grouped", ["Morning walk", "Read 20 pages", "Drink water", "Stretch", "Journal"].map((t) =>
    rc("ListRow", "Leading=None,Accessory=Chevron,Lines=Two", `<span slot="title">${t}</span><span slot="subtitle">Every day</span>`)).join("")) +
  rc("Sheet", "Detent=Medium", `<span slot="title">New Habit</span>` +
    `<div style="padding: 8px 0 0">${rc("TextField", "Style=Rounded,State=Enabled")}</div>` +
    `<div style="margin: 16px 0 0">${rc("Segmented", "Segments=3", `<span slot="first">Daily</span><span slot="second">Weekly</span><span slot="third">Custom</span>`)}</div>` +
    `<div style="margin-top: 16px">${rc("List", "Style=Inset grouped", rc("ListRow", "Leading=None,Accessory=Switch", `<span slot="title">Remind Me</span>`) + rc("DateRow", "Show=Time", `<span slot="title">Time</span>`))}</div>`, `slot="over"`));

/** Every component's first variant, and every value of its first axis, one under the other. */
function gallery(mode, lib) {
  const parts = [];
  for (const c of lib.components) {
    if (c.name === "Screen" || c.name === "Icon") continue;
    const [axis, values] = Object.entries(c.properties)[0] ?? [null, [""]];
    for (const value of values) {
      parts.push(`<div class="g-item"><div class="g-name">${c.name}${axis ? ` ${axis}=${value}` : ""}</div>` +
        rc(c.name, axis ? `${axis}=${value}` : "", "", c.name === "Sheet" || c.name === "Scrim" ? `style="position: relative; height: 420px"` : "") + `</div>`);
    }
  }
  parts.push(`<div class="g-item"><div class="g-name">Icon</div><div style="display: flex; flex-wrap: wrap; gap: 10px; font-size: 22px; padding: 0 16px">` +
    lib.components.find((c) => c.name === "Icon").properties.Name.map((n) => rc("Icon", `Name=${n}`)).join("") + `</div></div>`);
  return BODY + `<style>.g { width: 390px; padding: 16px 0; } .g-item { margin-bottom: 18px; } .g-name { padding: 0 16px 6px; font: 11px ui-monospace, monospace; color: var(--color-secondary-label); }</style>` +
    `<div class="g" data-mode="${mode}" style="background: var(--color-grouped-background); color: var(--color-label)">${parts.join("")}</div>`;
}

try {
  at("boot");
  app = await launchLiveApp({ name: "canvas-iphone-kit", inspect: true });
  await setupLiveSpace(app.page, "Boards");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  const spaceId = first.spaceId;
  const { root } = await api.call("documents.spaceRoot", { spaceId });
  const boardDir = path.join(root, "boards", "kit.board");
  fs.mkdirSync(path.join(boardDir, "cards"), { recursive: true });
  fs.writeFileSync(path.join(boardDir, "board.json"), js({ format: "realm-board/1", title: "iPhone kit", cards: [] }));
  const card = (file) => api.call("canvas.cardPage", { spaceId, board: "boards/kit.board", card: `cards/${file}` });
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });

  at("the kit in the built app");
  const listed = await api.call("canvas.libraries", { spaceId, board: "boards/kit.board" }).catch((e) => ({ error: String(e) }));
  const kit = listed.libraries?.find((l) => l.id === "iphone");
  const shippedAt = await main(`(() => { const { app } = require("electron"); return app.isPackaged ? process.resourcesPath : app.getAppPath(); })()`);
  row("the iPhone kit is listed by the built app, as Realm's own", kit?.place === "realm" && kit.components.length >= 40, { place: kit?.place, components: kit?.components.length, shippedAt, error: listed.error });
  const lib = { components: kit?.components ?? [] };

  for (const mode of ["Light", "Dark"]) {
    at(`gallery ${mode}`);
    fs.writeFileSync(path.join(boardDir, "cards", `gallery-${mode}.html`), gallery(mode.toLowerCase(), lib));
    const g = await card(`gallery-${mode}.html`);
    await mount("gallery", g.url, { h: 900 });
    await glassOn(g.origin);
    const seen = await until(async () => {
      const r = await inCard(g.origin, `(() => {
        const items = document.querySelectorAll(".g-item");
        if (document.readyState !== "complete" || !items.length) return null;
        const missing = [...document.querySelectorAll("[data-rc-missing]")].map((e) => e.textContent);
        const wide = [...document.querySelectorAll(".g-item > [data-rc]")].filter((e) => e.scrollWidth > 390 || e.getBoundingClientRect().width > 390).map((e) => e.dataset.rc + " " + (e.dataset.variant || ""));
        const small = [...document.querySelectorAll("[data-rc] button, [data-rc] .ip-switch, [data-rc] .ip-checkmark, [data-rc] .ip-slider input")]
          .filter((e) => !e.closest(".ip-tab-group, .ip-bar-group, .ip-segmented, .ip-keyboard, .ip-alert-buttons, .ip-menu, .ip-action-sheet"))
          .map((e) => { const b = e.getBoundingClientRect(); return { rc: e.closest("[data-rc]").dataset.rc, w: Math.round(b.width), h: Math.round(b.height) }; })
          .filter((b) => b.w > 0 && (b.w < 44 || b.h < 44));
        return { items: items.length, height: document.documentElement.scrollHeight, missing, wide, small };
      })()`);
      return r && typeof r === "object" ? r : null;
    }, 20_000, "the gallery");
    row(`gallery ${mode}: every component draws with no Missing box`, seen.missing.length === 0 && seen.items > 60, { items: seen.items, missing: seen.missing.slice(0, 10) });
    row(`gallery ${mode}: nothing passes 390 points`, seen.wide.length === 0, seen.wide.slice(0, 10));
    row(`gallery ${mode}: controls are at least 44 points`, seen.small.length === 0, seen.small.slice(0, 10));
    await ev(`(() => { const f = document.querySelector('iframe[data-card="gallery"]'); f.style.height = "${seen.height}px"; return true; })()`);
    await sleep(800);
    await picture("gallery", `gallery-${mode.toLowerCase()}`, 390, seen.height, 1);
    await unmount("gallery");
    await api.call("apps.release", { url: g.url });
  }

  for (const [name, make] of [["home", HOME], ["settings", SETTINGS], ["sheet", SHEET]]) {
    for (const mode of ["Light", "Dark"]) {
      at(`${name} ${mode}`);
      const file = `${name}-${mode}.html`;
      fs.writeFileSync(path.join(boardDir, "cards", file), make(mode));
      const s = await card(file);
      await mount(name, s.url);
      await glassOn(s.origin);
      const seen = await until(async () => {
        const r = await inCard(s.origin, `(() => {
          const sc = document.querySelector(".ip-screen");
          if (!sc) return null;
          const over = [...sc.querySelectorAll("*")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > 390.5; }).map((e) => e.className || e.tagName).slice(0, 10);
          return { missing: document.querySelectorAll("[data-rc-missing]").length, width: Math.round(sc.getBoundingClientRect().width), height: Math.round(sc.getBoundingClientRect().height), over,
            glass: getComputedStyle(document.querySelector("[data-glass]") || document.body).backdropFilter };
        })()`);
        return r && typeof r === "object" ? r : null;
      }, 20_000, name);
      row(`${name} ${mode}: a whole screen from the kit, 390 by 844, nothing past its edge`, seen.missing === 0 && seen.width === 390 && seen.height === 844 && seen.over.length === 0, seen);
      await sleep(1500);
      await picture(name, `${name}-${mode.toLowerCase()}`, 390, 844, 2);

      if (name === "settings" && mode === "Light") {
        const read = `(() => document.querySelector(".ip-switch input").checked)()`;
        await useCard(name);
        const before = await inCard(s.origin, read);
        const r = await inCard(s.origin, `(() => { const b = document.querySelector(".ip-switch").getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
        await clickAt(20 + r.x, 20 + r.y);
        await sleep(400);
        row("a switch answers a click", before === true && (await inCard(s.origin, read)) === false, { before });
      }
      if (name === "home" && mode === "Light") {
        const read = `(() => [...document.querySelectorAll(".ip-segment input")].findIndex((i) => i.checked))()`;
        await useCard(name);
        const before = await inCard(s.origin, read);
        const r = await inCard(s.origin, `(() => { const b = document.querySelectorAll(".ip-segment")[2].getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
        await clickAt(20 + r.x, 20 + r.y);
        await sleep(400);
        row("a segmented control answers a click", before === 0 && (await inCard(s.origin, read)) === 2, { before });
      }
      await unmount(name);
      await api.call("apps.release", { url: s.url });
    }
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
} finally {
  api?.close();
  await app?.stop().catch(() => {});
  write();
  process.exit(process.exitCode ?? 0);
}
