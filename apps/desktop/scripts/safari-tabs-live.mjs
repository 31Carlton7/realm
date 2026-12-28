/**
 * Live check for tabs that fill their strip and share it evenly, and Show all tabs (run with:
 * node apps/desktop/scripts/safari-tabs-live.mjs, after `pnpm build`).
 *
 *   1. The side panel's tabs and the Documents row's files at 1, 2, 4, 8 and 20 tabs, in a wide window
 *      and a narrow one: every tab the same width within a pixel and none under the minimum; until
 *      the minimum the tabs and the "+" fill the strip to its end; past it the strip scrolls and Show
 *      all tabs is there. A wide tab's glyph and name are centred in it. The tab showing is wholly in
 *      its scroller's view, and in both faces its fill stands off the strip's ground.
 *   2. The list: every tab in the strip's order, a row's click shows its tab and puts the list away,
 *      a row's × closes its tab with the list left up, Escape puts it away. A page's tab is muted from
 *      birth under quiet mode, so its row wears the muted mark (an audible page needs sound, which
 *      quiet mode's --mute-audio refuses; audio-indicators-live.mjs proves the strip's speaker).
 *      Then the list by keyboard, on the Documents row: Tab reaches the lit row's ×, Return on it and
 *      Delete on a row each close one tab, and once closing has taken Show all tabs away the keyboard
 *      is on the tab showing. Return held on a × closes one tab, or only asks where the × asks. And on
 *      both strips, one scrolled by hand stays there as a tab closes.
 *   3. The blue ring: which of a click, a right-click menu closed by the mouse or by Escape (on both
 *      strips), a pick from the list, and Tab leave a tab's label at :focus-visible.
 *   4. The two strips shot at each count and width in dark and light, and a clip in each face of the
 *      Documents row filling until Show all tabs comes in, the list opened, a file closed from it and
 *      another picked (LIVE_OUT/clips).
 *
 * LIVE_PARTS=keys fills the strips once and runs only the list by keyboard and the blue ring.
 *
 * On a build without the even split (main, for the "before" shots) the rows are printed and do not
 * fail the run. Quiet window, scratch REALM_HOME and HOME, the scripted agent, free ports.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const js = (v) => JSON.stringify(v);
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-safari-tabs");
const SHOTS = process.env.LIVE_SHOT_DIR ?? path.join(OUT, "shots");
const WIDE = { width: 1600, height: 900 }, NARROW = { width: 1040, height: 900 };
const SIDE = `[...document.querySelectorAll('.panehost .panel[data-tabbed]')].find((p) => p.getBoundingClientRect().width > 0)`;
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;
const KEYS_ONLY = process.env.LIVE_PARTS === "keys";
let TAG = "after";
let passed = 0, total = 0;

const check = (name, cond, detail) => {
  total++; if (cond) passed++;
  if (!cond && TAG !== "before") process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + js(detail) : ""}`);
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
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** RGBA or RGB, 8 bits a channel: what Page.captureScreenshot writes. */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = { 2: 3, 6: 4 }[d[9]]; }
    else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      px[o + x] = (raw[src + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255;
    }
  }
  return { w, h, bpp, px };
}
/** The mean of a pixel's three channels: the grey level a fill comes to. */
const grey = (img, x, y) => { const o = (Math.round(y) * img.w + Math.round(x)) * img.bpp; return (img.px[o] + img.px[o + 1] + img.px[o + 2]) / 3; };

/** One quiet page, for a tab that is a real page (its sound state comes from its webContents). */
const site = await new Promise((resolve) => {
  const server = http.createServer((_req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>Radio</title><h1>Radio</h1>"); });
  server.listen(0, "127.0.0.1", () => resolve(server));
});
const SITE = `http://127.0.0.1:${site.address().port}/`;

const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-safari-tabs-home-"));
const app = await launchLiveApp({ name: "safari-tabs", inspect: true, args: UNTHROTTLED, env: { REALM_HTML_MENUS: "1", HOME: scratchHome } });
const page = app.page;
const ev = (e) => page.eval(e);
try {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "course");
  await ev(`window.realm.motion.set("off")`);
  const size = (s) => page.send("Emulation.setDeviceMetricsOverride", { ...s, deviceScaleFactor: 2, mobile: false });
  await size(WIDE);
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});
  const root = space.folderPath;
  const NAMES = ["intro", "week one reading", "lab", "syllabus and grading", "notes", "problem set 2", "exam review", "a",
    "office hours", "project brief", "slides", "glossary", "midterm", "final", "readings", "quiz 3", "errata", "faq", "outline", "summary"];
  NAMES.forEach((n, i) => fs.writeFileSync(path.join(root, `${String(i + 1).padStart(2, "0")} ${n}.md`), `# ${n}\n\nPage ${i + 1}.\n`));
  const FILES = NAMES.map((n, i) => `${String(i + 1).padStart(2, "0")} ${n}.md`);

  const theme = async (face) => {
    await ev(`(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
    await until(() => ev(`!!document.querySelector(".palette input")`), 5000, "the palette");
    const label = `Theme: ${face[0].toUpperCase()}${face.slice(1)}`;
    await ev(`(() => { const input = document.querySelector(".palette input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(label)});
      input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await until(() => ev(`(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${js(label)});
      if (!hit) return null; hit.click(); return true; })()`), 3000, `palette row ${label}`);
    await sleep(500);
  };

  // The side panel, on Documents, and the build: a token the even split brought.
  await openSideTool(page, null, "Documents");
  await until(() => ev(`!!${PANE}?.querySelector('.documents-tabs')`), 20_000, "the documents row");
  if (!(await ev(`getComputedStyle(document.documentElement).getPropertyValue('--tab-w-min').trim() !== ''`))) TAG = "before";
  console.log("BUILD", TAG);
  const min = await ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tab-w-min')) || 0`);
  const floor = await ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tab-w-floor')) || 0`);
  console.log("MIN", min, "FLOOR", floor);

  /** A new tab in the side panel, as ⌘⇧B makes one; `url` loads a page in it. */
  const newTab = async (url = null) => {
    const before = await ev(`${SIDE}?.querySelectorAll('.pane-tab').length ?? 0`);
    await ev(`(() => { const p = [...document.querySelectorAll('.panehost .panel')].find((x) => !x.hasAttribute('data-tabbed') && x.getBoundingClientRect().width > 0);
      p?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); document.activeElement?.blur(); return true; })()`);
    await sleep(150);
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, modifiers: process.platform === "darwin" ? 12 : 10, key: "B", code: "KeyB", windowsVirtualKeyCode: 66 });
    await until(() => ev(`(${SIDE}?.querySelectorAll('.pane-tab').length ?? 0) > ${before}`), 10_000, "a new tab");
    if (url) {
      await until(() => ev(`document.activeElement?.getAttribute('aria-label') === 'Address'`), 5_000, "the address field");
      await ev(`(() => { const input = document.activeElement;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(url)});
        input.dispatchEvent(new Event("input", { bubbles: true })); input.closest("form").requestSubmit(); return true; })()`);
      await until(() => app.main.eval(`require("electron").webContents.getAllWebContents().some((w) => w.getURL() === ${js(url)} && !w.isLoading())`), 15_000, url);
    }
  };
  /** The side panel back on its Documents tab, which a new page's tab takes the front from. */
  const showDocs = async () => {
    await ev(`(() => { const t = [...(${SIDE}?.querySelectorAll('.pane-tab') ?? [])].find((x) => /^Documents/.test(x.querySelector('.pane-tab-title')?.textContent ?? ''));
      if (t && !t.hasAttribute('data-active')) t.querySelector('.pane-tab-label').click(); return !!t; })()`);
    await until(() => ev(`!!${PANE}?.querySelector('.documents-tabs')`), 8000, "the Documents tab in front");
  };
  const openFile = async (rel) => {
    await api.call("documents.openPath", { spaceId: space.id, path: rel });
    await until(() => ev(`[...(${PANE}?.querySelectorAll('.documents-tab:not(.documents-home-tab)') ?? [])].some((t) => t.querySelector('button')?.title === ${js(rel)})`), 8000, rel);
  };

  /** A strip as laid out: each scrolling tab's width, whether it runs past its room, how far the "+"
   *  after the tabs stops short of the strip's end, and Show all tabs. */
  const STRIPS = {
    pane: { host: SIDE, scroller: ".pane-tabs", tab: ".pane-tab" },
    docs: { host: PANE, scroller: ".documents-tabs-scroll", tab: ".documents-tab" },
  };
  const read = (which) => {
    const s = STRIPS[which];
    return ev(`(() => { const host = ${s.host}; const sc = host?.querySelector(${js(s.scroller)}); if (!sc) return null;
      const tabs = [...sc.querySelectorAll(':scope > ${s.tab}')];
      const widths = tabs.map((t) => Math.round(t.getBoundingClientRect().width * 100) / 100);
      const bar = (${js(which)} === 'pane' ? host.querySelector('.pane-strip') : host.querySelector('.documents-tabs'));
      const end = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
      const short = Math.round((end - sc.nextElementSibling.getBoundingClientRect().right) * 100) / 100;
      const on = host.querySelector(${js(s.tab + "[data-active]:not(.documents-home-tab)")});
      const box = on?.parentElement.getBoundingClientRect(), t = on?.getBoundingClientRect();
      const shown = on && { name: on.textContent.trim().slice(0, 40), from: Math.round((t.left - box.left) * 100) / 100, to: Math.round((box.right - t.right) * 100) / 100 };
      const cs = getComputedStyle(sc), inner = sc.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), gap = parseFloat(cs.columnGap) || 0;
      return { n: tabs.length, widths, room: sc.clientWidth, inner, gap, wholly: tabs.every((t) => { const b = t.getBoundingClientRect(), c = sc.getBoundingClientRect(); return b.left >= c.left - 0.5 && b.right <= c.right + 0.5; }), short, over: sc.scrollWidth - sc.clientWidth > 1, showAll: !!bar?.querySelector('.tabs-show-all'), shown }; })()`);
  };
  /** A strip's read once its shown tab is wholly in view, or after 2.5 s: the strip brings it in a beat after it stops resizing. */
  const readSettled = async (which) => {
    const end = Date.now() + 2500;
    let r = await read(which);
    while (r?.shown && (r.shown.from < -0.5 || r.shown.to < -0.5) && Date.now() < end) { await sleep(100); r = await read(which); }
    return r;
  };
  const fullMin = min;
  const judge = (which, label, r) => {
    if (!r || r.n === 0) { console.log("SKIP", which, label, "no strip drawn", js(r)); return; }
    const lo = Math.min(...r.widths), hi = Math.max(...r.widths);
    const at = `${which} ${label}`;
    // The minimum a strip's tabs give way to: half its scroller less half the gap, never under the floor.
    // Only a strip of exactly two tabs gives way; from three on the minimum stands.
    const min = r.n === 2 ? Math.max(floor, Math.min(fullMin, (r.inner - r.gap) / 2)) : fullMin;
    check(`${at}: the tabs are one width`, hi - lo <= 1, r);
    check(`${at}: none is under the minimum`, lo >= min - 0.5, { lo, min });
    if (r.over) check(`${at}: the strip scrolls only once its tabs are at the minimum`, lo <= min + 0.5, { lo, min });
    else check(`${at}: the tabs and the "+" fill the strip, no empty bar`, Math.abs(r.short) <= 3, { short: r.short, lo });
    if (r.n === 2 && label.endsWith("narrow")) check(`${at}: both tabs are wholly in view and the strip doesn't scroll`, r.wholly && !r.over, r);
    if (r.n >= 8 && label.endsWith("narrow")) check(`${at}: every tab is at least the minimum wide, not squeezed to a letter`, lo >= fullMin - 0.5, { lo, fullMin });
    check(`${at}: Show all tabs is there exactly when the strip scrolls`, r.showAll === r.over, { showAll: r.showAll, over: r.over });
    if (r.shown) check(`${at}: the tab showing is wholly in the strip's view`, r.shown.from >= -0.5 && r.shown.to >= -0.5, r.shown);
  };
  /** In each tab of a strip, how far its glyph-and-name group's centre is off the centre of the room
   *  the tab gives it: the label, which the tab's close stands beside when it is in the row. */
  const centring = (which) => ev(`(() => { const s = ${js(STRIPS[which])}; const sc = ${STRIPS[which].host}.querySelector(s.scroller);
    return [...sc.querySelectorAll(':scope > ' + s.tab)].map((t) => {
      const label = t.querySelector(${js(which === "pane" ? ".pane-tab-label" : ".documents-tab-label")});
      const parts = [...label.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
      const l = label.getBoundingClientRect(), from = Math.min(...parts.map((r) => r.left)), to = Math.max(...parts.map((r) => r.right));
      return { active: t.hasAttribute('data-active'), off: Math.round(((from + to) / 2 - (l.left + l.right) / 2) * 100) / 100, group: Math.round(to - from), room: Math.round(l.width) };
    }); })()`);
  /** Both strips, as one picture: the side panel's bar, the Documents row and the head under it. */
  const stripsBox = () => ev(`(() => { const s = ${SIDE}.getBoundingClientRect(); const d = ${PANE}.querySelector('.documents-tabs').getBoundingClientRect();
    return { x: s.left, y: s.top, width: s.width, height: d.bottom - s.top + 8 }; })()`);
  /** The side panel's tab showing against the strip's ground, sampled off a capture: the tab's fill
   *  inside its left padding, beside its glyph, and the strip's padding just over it. Light's canvas
   *  is 9 levels off its page, so a margin of 12 tells the fill step from it. */
  const shownFill = async (label, face) => {
    const t = await ev(`(() => { const r = ${SIDE}.querySelector('.pane-tab[data-active]')?.getBoundingClientRect(); return r && { x: r.left, y: r.top - 3, width: 12, height: r.height + 3 }; })()`);
    if (!t) return;
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...t, scale: 1 } });
    const img = decodePng(Buffer.from(data, "base64")), k = img.w / t.width;
    const ground = grey(img, 6 * k, 0.5 * k), fill = grey(img, 6 * k, (3 + (t.height - 3) / 2) * k);
    check(`pane ${label}, ${face}: the tab showing stands off the strip's ground`, Math.abs(fill - ground) >= 12, { fill: Math.round(fill), ground: Math.round(ground) });
  };
  const shoot = async (name, box) => {
    for (const face of ["dark", "light"]) {
      await theme(face);
      if (!box) await shownFill(name, face);
      const file = path.join(SHOTS, `${TAG}-${name}-${face}.png`);
      await app.screenshot(file, box ?? (await stripsBox()));
      console.log("SHOT", file);
    }
    await theme("dark");
  };

  // 1. Counts and widths. The side panel holds Documents and pages; the row holds files.
  const COUNTS = KEYS_ONLY ? [20] : [1, 2, 4, 8, 20];
  let pages = 1, files = 0;
  for (const n of COUNTS) {
    while (files < n) await openFile(FILES[files++]);
    // The first page is a real one, which quiet mode mutes from birth: its tab and its row say so.
    while (pages < n) { await newTab(pages === 1 ? SITE : null); pages++; }
    await showDocs();
    await sleep(500);
    if (KEYS_ONLY) break;
    for (const [label, s] of [["wide", WIDE], ["narrow", NARROW]]) {
      await size(s);
      await sleep(600);
      judge("pane", `${n} tabs, ${label}`, await readSettled("pane"));
      judge("docs", `${n} files, ${label}`, await readSettled("docs"));
      if (n === 2 && label === "wide") for (const which of ["pane", "docs"]) {
        const c = await centring(which);
        for (const t of c) check(`${which}: a wide ${t.active ? "shown" : "hidden"} tab's glyph and name are centred in it`, Math.abs(t.off) <= 2, t);
      }
      if (n === 1 || n === 2 || n === 8 || n === 20) await shoot(`${String(n).padStart(2, "0")}-${label}`);
    }
    await size(WIDE);
    await sleep(400);
  }
  // The side panel's last tab shown in the wide window, then the window narrowed: the Documents tab
  // shows in every row above, at the strip's start, so this is the pane strip's resize.
  await ev(`(() => { const t = [...${SIDE}.querySelectorAll('.pane-tabs > .pane-tab')].at(-1); t.querySelector('.pane-tab-label').click(); return true; })()`);
  await sleep(400);
  await size(NARROW);
  await sleep(600);
  const last = await readSettled("pane");
  check("pane 20 tabs: the last tab, shown wide, is wholly in the strip's view once narrowed", !!last?.shown && last.shown.from >= -0.5 && last.shown.to >= -0.5, last?.shown);
  await size(WIDE);
  await sleep(400);

  // 2. The list, on each strip at 20 tabs in the narrow window, where both scroll.
  await size(NARROW);
  await sleep(600);
  const order = (which) => ev(`(() => { const host = ${STRIPS[which].host};
    const sel = ${js(which)} === 'pane' ? '.pane-tab .pane-tab-title' : '.documents-tab:not(.documents-home-tab) .documents-tab-label > span:not(.file-mark, .documents-dot)';
    return [...host.querySelectorAll(sel)].map((n) => n.textContent); })()`);
  const list = () => ev(`(() => { const l = document.querySelector('[role=listbox][aria-label=Tabs]'); if (!l) return null;
    return [...l.querySelectorAll('[role=option]')].map((o) => ({ title: o.querySelector('.tabs-list-title')?.textContent, chosen: o.getAttribute('aria-selected') === 'true',
      sound: o.querySelector('.tabs-list-sound')?.getAttribute('aria-label') ?? null })); })()`);
  const openList = (which) => ev(`(() => { const b = ${STRIPS[which].host}?.querySelector('.tabs-show-all'); if (!b) return false; if (b.getAttribute('aria-expanded') !== 'true') b.click(); return true; })()`);
  const key = async (k, code, vk) => { for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk }); };
  for (const which of KEYS_ONLY ? [] : ["pane", "docs"]) {
    await showDocs();
    // The button follows the row's own measure, a frame after the pane is back in front.
    await until(() => ev(`!!${STRIPS[which].host}?.querySelector('.tabs-show-all')`), 3000, "Show all tabs").catch(() => null);
    if (!(await openList(which))) { check(`${which}: Show all tabs is there at 20 tabs in a narrow window`, false); continue; }
    const rows = await until(list, 3000, "the list").catch(() => null);
    const strip = await order(which);
    check(`${which}: the list holds every tab in the strip's order`, rows && rows.map((r) => r.title).join("|") === strip.join("|"), { list: rows?.map((r) => r.title), strip });
    check(`${which}: one row is chosen, the tab showing`, rows?.filter((r) => r.chosen).length === 1, rows?.filter((r) => r.chosen));
    if (which === "pane") check("pane: a page muted from birth wears the muted mark in its row", rows?.some((r) => r.title === "Radio" && r.sound === "Muted"), rows?.find((r) => r.title === "Radio"));
    await sleep(300);
    const listBox = await ev(`(() => { const s = ${SIDE}.getBoundingClientRect(); const l = document.querySelector('.tabs-list').getBoundingClientRect();
      const x = Math.min(s.left, l.left); return { x, y: s.top, width: Math.max(s.right, l.right) - x, height: l.bottom - s.top + 8 }; })()`);
    await shoot(`${which}-list`, listBox);
    await openList(which);
    await until(list, 3000, "the list again");
    // A row's ×: the tab goes, the list stays. The pane's pages ask twice, as their own × does.
    const target = rows[rows.length - 1].title;
    await ev(`(() => { const o = [...document.querySelectorAll('[role=listbox][aria-label=Tabs] [role=option]')].find((x) => x.querySelector('.tabs-list-title')?.textContent === ${js(target)});
      o.querySelector('.tabs-list-close, .tabs-list-confirm').click(); return true; })()`);
    await sleep(200);
    await ev(`(() => { const c = document.querySelector('[role=listbox][aria-label=Tabs] .tabs-list-confirm'); c?.click(); return true; })()`);
    await sleep(600);
    const after = await list();
    check(`${which}: a row's × closes its tab and leaves the list up`, !!after && !after.some((r) => r.title === target) && after.length === rows.length - 1,
      { target, left: after?.length, strip: (await order(which)).length });
    // A row's click: that tab shows and the list goes.
    const pick = after[1].title;
    await ev(`(() => { const o = [...document.querySelectorAll('[role=listbox][aria-label=Tabs] [role=option]')].find((x) => x.querySelector('.tabs-list-title')?.textContent === ${js(pick)}); o.click(); return true; })()`);
    await sleep(600);
    const shown = await ev(`(() => { const host = ${STRIPS[which].host};
      const t = ${js(which)} === 'pane' ? host.querySelector('.pane-tab[data-active] .pane-tab-title') : host.querySelector('.documents-tab[data-active]:not(.documents-home-tab) .documents-tab-label > span:not(.file-mark, .documents-dot)');
      return t?.textContent ?? null; })()`);
    check(`${which}: a row's click shows its tab and puts the list away`, shown === pick && !(await list()), { pick, shown });
    // Escape puts it away.
    await openList(which);
    await until(list, 3000, "the list for Escape");
    await key("Escape", "Escape", 27);
    await sleep(300);
    check(`${which}: Escape puts the list away`, !(await list()));
  }

  /** A strip scrolled to its start by hand while its last tab shows, then another tab closed. */
  const closeBehind = async (which) => {
    const st = STRIPS[which], tabs = `[...${st.host}.querySelectorAll('${st.scroller} > ${st.tab}')]`;
    await ev(`(() => { ${tabs}.at(-1).querySelector('${st.tab}-label').click(); return true; })()`);
    await sleep(700);
    const before = await ev(`(() => { const sc = ${st.host}.querySelector('${st.scroller}'); const at = sc.scrollLeft; sc.scrollLeft = 0; return { at, n: ${tabs}.length }; })()`);
    await sleep(500);
    await ev(`(() => { ${tabs}[2].querySelector('${st.tab}-close').click(); return true; })()`);
    await sleep(200);
    await ev(`(() => { ${st.host}.querySelector('.pane-tab-confirm')?.click(); return true; })()`);
    await until(() => ev(`${tabs}.length === ${before.n - 1}`), 5000, `${which}: a tab closed behind the one showing`);
    await sleep(700);
    const left = await ev(`${st.host}.querySelector('${st.scroller}').scrollLeft`);
    check(`${which}: a strip scrolled by hand stays there as another tab closes`, before.at > 0 && left === 0, { shownAt: before.at, left });
  };
  await closeBehind("pane");
  await showDocs();
  await sleep(400);
  await closeBehind("docs");

  // The list by keyboard. Return needs its character, or no button takes it as a press.
  const press = async (k, vk, text) => {
    await page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: k, code: k, windowsVirtualKeyCode: vk, text });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: vk });
    await sleep(250);
  };
  const holdReturn = async () => {
    const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
    for (const autoRepeat of [false, true, true, true]) {
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...enter, text: "\r", autoRepeat });
      await sleep(100);
    }
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
    await sleep(500);
  };
  const button = `${PANE}.querySelector('.tabs-show-all')`;
  const keyboard = () => ev(`(() => { const a = document.activeElement, row = a?.closest('.tabs-list-row');
    return { on: a?.className?.toString?.() || a?.nodeName, label: a?.getAttribute('aria-label') ?? a?.title ?? null, inLitRow: !!row?.hasAttribute('data-active'), visible: !!a?.matches(':focus-visible') }; })()`);
  const openByKey = async () => {
    await ev(`(${button}.focus(), true)`);
    await press("Enter", 13, "\r");
    await until(list, 3000, "the list by keyboard");
    await sleep(200);
  };
  check("Show all tabs says it opens a dialog", (await ev(`${button}.getAttribute('aria-haspopup')`)) === "dialog");
  for (const face of ["dark", "light"]) {
    await theme(face);
    await openByKey();
    await press("Tab", 9);
    const at = await keyboard();
    check(`${face}: Tab from the list reaches the lit row's ×`, at.on === "tabs-list-close" && at.inLitRow && at.visible, at);
    const box = await ev(`(() => { const l = document.querySelector('.tabs-list').getBoundingClientRect(); return { x: l.left - 8, y: l.top - 40, width: l.width + 16, height: l.height + 48 }; })()`);
    await app.screenshot(path.join(SHOTS, `${TAG}-list-keyboard-${face}.png`), box);
    await press("Escape", 27);
  }
  await theme("dark");
  await openByKey();
  let count = (await list()).length;
  await press("Tab", 9);
  await press("Enter", 13, "\r");
  await sleep(300);
  const pressed = await list();
  check("Return on a row's × closes its tab, with the list up and the keyboard in it", pressed?.length === count - 1 && (await keyboard()).label === "Tabs", { was: count, now: pressed?.length, keyboard: await keyboard() });
  if (!pressed) await openByKey();
  count = (await list()).length;
  await press("Delete", 46);
  await sleep(300);
  check("Delete closes the lit row", (await list())?.length === count - 1, { was: count, now: (await list())?.length });
  count = (await list()).length;
  await press("Tab", 9);
  await holdReturn();
  check("Return held on a row's × closes that tab alone, with the list left up", (await list())?.length === count - 1, { was: count, now: (await list())?.length });
  if (await list()) await press("Escape", 27);
  await openList("pane");
  await until(list, 3000, "the side panel's list");
  await sleep(300);
  await press("End", 35);
  await press("Tab", 9);
  count = (await list()).length;
  await holdReturn();
  const held = await keyboard();
  check("Return held on a × that asks leaves it asking, with its tab still there", (await list())?.length === count && held.on.includes("tabs-list-confirm"), { was: count, now: (await list())?.length, keyboard: held });
  if (await list()) await press("Escape", 27);
  await openByKey();
  const runsOver = () => ev(`(() => { const sc = ${PANE}.querySelector('.documents-tabs-scroll'); return sc.scrollWidth - sc.clientWidth > 1; })()`);
  for (let i = 0; i < 20 && (await runsOver()); i++) {
    await ev(`(() => { [...document.querySelectorAll('.tabs-list-row:not([aria-selected=true]) .tabs-list-close')].at(-1).click(); return true; })()`);
    await sleep(300);
  }
  check("the list stays up while closing makes the strip fit", !!(await list()) && !(await runsOver()), { left: (await list())?.length });
  await press("Escape", 27);
  await sleep(300);
  const landed = await ev(`(() => { const a = document.activeElement; return { on: a?.className?.toString?.() || a?.nodeName, title: a?.title ?? null, showing: !!a?.closest('.documents-tab')?.hasAttribute('data-active'), button: !!${button} }; })()`);
  check("with Show all tabs gone, the keyboard is on the tab showing", landed.showing && !landed.button, landed);
  // The tab in focus lends its title to its tooltip, and openFile finds a file by that title.
  await ev(`(document.activeElement.blur(), true)`);
  for (const f of FILES.slice(0, 12)) await openFile(f);

  // 3. The blue ring. Real input through CDP, so the browser's own focus-visible heuristics run.
  await size(WIDE);
  await sleep(600);
  const ring = () => ev(`(() => { const a = document.activeElement;
    return { on: a?.className?.toString?.() ?? a?.nodeName, visible: !!a?.matches?.(':focus-visible'), tabRing: !!document.querySelector('.pane-tab:has(> .pane-tab-label:focus-visible), .documents-tab:has(> .documents-tab-label:focus-visible)') }; })()`);
  const centre = (sel) => ev(`(() => { const e = ${sel}; if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const mouse = async (p, button = "left") => {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button, clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button, clickCount: 1 });
  };
  const tabLabel = (i) => `${SIDE}.querySelectorAll('.pane-tabs .pane-tab .pane-tab-label')[${i}]`;
  const rings = {};
  await mouse(await centre(tabLabel(1)));
  await sleep(300);
  rings.click = await ring();
  await mouse(await centre(tabLabel(2)), "right");
  await until(() => ev(`!!document.querySelector('.menu[role=menu]')`), 3000, "the tab's menu");
  await key("Escape", "Escape", 27);
  await sleep(300);
  rings.menuEscape = await ring();
  await mouse(await centre(tabLabel(2)), "right");
  await until(() => ev(`!!document.querySelector('.menu[role=menu]')`), 3000, "the tab's menu");
  const pin = await centre(`[...document.querySelectorAll('.menu[role=menu] [role^=menuitem]')].find((r) => /^(Pin|Unpin)$/.test(r.textContent.trim()))`);
  if (pin) await mouse(pin);
  await sleep(400);
  rings.menuMouse = await ring();
  if (await ev(`!!${SIDE}.querySelector('.tabs-show-all')`)) {
    await mouse(await centre(`${SIDE}.querySelector('.tabs-show-all')`));
    await until(list, 3000, "the list for the ring");
    await mouse(await centre(`document.querySelectorAll('[role=listbox][aria-label=Tabs] [role=option]')[0]`));
    await sleep(400);
    rings.listMouse = await ring();
  }
  // The Documents row's file tab, whose menu hands the keyboard back by the same code.
  await showDocs();
  const fileTab = `${PANE}?.querySelectorAll('.documents-tabs-scroll .documents-tab .documents-tab-label')[1]`;
  await until(() => ev(`!!${fileTab}`), 8000, "a file tab");
  await mouse(await centre(fileTab), "right");
  await until(() => ev(`!!document.querySelector('.menu[role=menu]')`), 3000, "the file tab's menu");
  await key("Escape", "Escape", 27);
  await sleep(300);
  rings.docsMenuEscape = await ring();
  await mouse(await centre(tabLabel(0)));
  await key("Tab", "Tab", 9);
  await sleep(200);
  rings.tabKey = await ring();
  // A keyboard-opened menu (a contextmenu with no pointer) returns to the tab, even after a click on it.
  const keyboardMenu = async (what, label) => {
    await mouse(await centre(label));
    await sleep(300);
    await ev(`${label}.focus()`);
    await ev(`${label}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
    await until(() => ev(`!!document.querySelector('.menu[role=menu]')`), 3000, `${what}'s keyboard menu`);
    await key("Escape", "Escape", 27);
    await sleep(300);
    check(`${what}: Escape out of a menu the keyboard opened leaves the keyboard on its label`, await ev(`document.activeElement === ${label}`));
  };
  await keyboardMenu("side panel tab", tabLabel(1));
  await showDocs();
  await until(() => ev(`!!${fileTab}`), 8000, "a file tab for the keyboard menu");
  await keyboardMenu("file tab", fileTab);
  console.log("RINGS", js(rings));
  for (const [how, r] of Object.entries(rings)) {
    if (how === "tabKey") console.log("INFO", "Tab from a tab", js(r));
    else check(`no focus ring on a tab after ${how}`, !r.tabRing, r);
  }

  // 4. The clips: the Documents row filling one file at a time until Show all tabs comes in, the list
  // opened, a file closed from it and another picked. A runner without ffmpeg gets it from Homebrew.
  if (TAG === "after" && !KEYS_ONLY) {
    if (spawnSync("ffmpeg", ["-version"]).status !== 0) {
      const got = spawnSync("brew", ["install", "ffmpeg"], { stdio: "inherit", env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_INSTALL_CLEANUP: "1" } });
      console.log("BREW ffmpeg", got.status);
    }
    const clips = path.join(OUT, "clips");
    fs.mkdirSync(clips, { recursive: true });
    await size(NARROW);
    await sleep(600);
    const closeAllFiles = async () => {
      for (let i = 0; i < 40; i++) {
        const left = await ev(`(() => { const c = ${PANE}.querySelector('.documents-tab:not(.documents-home-tab) .documents-tab-close'); if (!c) return false; c.click(); return true; })()`);
        if (!left) break;
        await sleep(120);
      }
    };
    await showDocs();
    for (const face of ["dark", "light"]) {
      await theme(face);
      await closeAllFiles();
      await sleep(500);
      // Wide enough on the left for the list, which hangs from the button at the panel's right end.
      const r = await ev(`(() => { const s = ${SIDE}.getBoundingClientRect(); const d = ${PANE}.querySelector('.documents-tabs').getBoundingClientRect();
        const x = Math.max(0, Math.min(s.left, s.right - 460));
        return { x, y: s.top, width: s.right - x, height: Math.min(d.bottom - s.top + 380, window.innerHeight - s.top) }; })()`);
      const frames = [];
      let filming = true;
      const film = (async () => {
        while (filming) {
          const { data } = await page.send("Page.captureScreenshot", { format: "jpeg", quality: 90, clip: { ...r, scale: 1 } });
          frames.push({ t: Date.now(), data });
        }
      })();
      await sleep(600);
      let opened = 0;
      for (const f of FILES) {
        await openFile(f);
        opened++;
        await sleep(350);
        if (await ev(`!!${PANE}.querySelector('.documents-tabs .tabs-show-all')`)) break;
      }
      for (let i = 0; i < 2 && opened < FILES.length; i++) { await openFile(FILES[opened++]); await sleep(350); }
      await sleep(600);
      // With the mouse, as a person would: the browser rings what the keyboard reaches, not this.
      await mouse(await centre(`${PANE}.querySelector('.documents-tabs .tabs-show-all')`));
      await until(list, 3000, "the clip's list");
      await sleep(900);
      await mouse(await centre(`[...document.querySelectorAll('[role=listbox][aria-label=Tabs] [role=option]')].at(-1).querySelector('.tabs-list-close')`));
      await sleep(900);
      await mouse(await centre(`document.querySelectorAll('[role=listbox][aria-label=Tabs] [role=option]')[1]`));
      await sleep(1200);
      filming = false;
      await film;
      const dir = path.join(clips, `frames-${face}`);
      fs.mkdirSync(dir, { recursive: true });
      const lines = frames.map((f, i) => {
        const name = `f${String(i).padStart(4, "0")}.jpg`;
        fs.writeFileSync(path.join(dir, name), Buffer.from(f.data, "base64"));
        const next = frames[i + 1]?.t ?? f.t + 900;
        return `file '${name}'\nduration ${Math.max(0.02, (next - f.t) / 1000).toFixed(3)}`;
      });
      fs.writeFileSync(path.join(dir, "list.txt"), `${lines.join("\n")}\nfile 'f${String(frames.length - 1).padStart(4, "0")}.jpg'\n`);
      const mp4 = path.join(clips, `safari-tabs-${face}.mp4`);
      execFileSync("ffmpeg", ["-v", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"),
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-r", "30", "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", "-y", mp4]);
      console.log("CLIP", mp4, frames.length, "frames");
      check(`the ${face} clip was filmed`, frames.length > 10 && fs.statSync(mp4).size > 10_000, frames.length);
    }
    await theme("dark");
  }
} catch (e) {
  console.error("FAIL", e.stack ?? e.message);
  process.exitCode = 1;
  await app.screenshot(path.join(SHOTS, `${TAG}-failure.png`)).catch(() => {});
} finally {
  console.log(`${passed}/${total} passed`);
  site.close();
  await app.stop();
  fs.rmSync(scratchHome, { recursive: true, force: true });
}
