/**
 * Live check: a hovered background tab fades only the part of its name that runs under its ×.
 *
 *   pnpm build && node apps/desktop/scripts/tab-hover-fade-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent, in the owner's look (theme follows
 * the system, Atomize dark, One light, Sky Canyon, panes at 0). The side panel holds its Documents tab
 * and three pages titled "Computers", "Documents" and a long name; the Documents row holds files with
 * the same short names and a long one. In a wide window and a narrow one, each background tab is read
 * at rest and with :hover forced through CDP, and its name's ink is measured off the captures:
 *
 *   - a name that ends before the fade starts keeps its last letters when hovered (its ink in its
 *     last 24px holds at least 85% of what it had at rest);
 *   - a name that runs into the ×'s spot still fades there (the ink 22 to 34px in from the tab's right
 *     edge drops under 75%), and a cut one still ends in its ellipsis;
 *   - hovered, a press on the tab's padding or on the faded end still lands on the label, and one on
 *     the × on the ×.
 *
 * Both strips are shot at rest and hovered, in dark and light, into LIVE_SHOT_DIR.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-tab-hover-fade");
const SHOTS = process.env.LIVE_SHOT_DIR ?? path.join(OUT, "shots");
fs.mkdirSync(SHOTS, { recursive: true });
const WIDE = { width: 2400, height: 900 }, NARROW = { width: 1040, height: 900 };
const SIDE = `[...document.querySelectorAll('.panehost .panel[data-tabbed]')].find((p) => p.getBoundingClientRect().width > 0)`;
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;
const LONG = "Syllabus, grading and every deadline for the whole semester";

const rows = [];
const check = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), js(rows));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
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
const grey = (img, x, y) => { const o = (Math.round(y) * img.w + Math.round(x)) * img.bpp; return (img.px[o] + img.px[o + 1] + img.px[o + 2]) / 3; };

const LOOK = {
  "ui.theme": "system", "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false, "ui.lowPower": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

/** Pages whose titles name the side panel's tabs. */
const site = await new Promise((resolve) => {
  const server = http.createServer((req, res) => {
    const title = decodeURIComponent(req.url.slice(1)) || "Page";
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><title>${title}</title><h1>${title}</h1>`);
  });
  server.listen(0, "127.0.0.1", () => resolve(server));
});
const pageUrl = (title) => `http://127.0.0.1:${site.address().port}/${encodeURIComponent(title)}`;

const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-tab-hover-home-"));
const app = await launchLiveApp({
  name: "tab-hover-fade", inspect: true, timeoutMs: 60_000,
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { HOME: scratchHome, REALM_HTML_MENUS: "1" },
});
const page = app.page;
const ev = (e) => page.eval(e);
const size = (s) => page.send("Emulation.setDeviceMetricsOverride", { ...s, deviceScaleFactor: 2, mobile: false });
const emulate = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
};

try {
  await emulate();
  await setupLiveSpace(page, "course");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), js(ATOMIZE));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await size(WIDE);
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});
  // The long one last, so it is the file showing and the short ones are background tabs.
  const FILES = ["Computers.md", "Documents.md", `${LONG}.md`];
  for (const f of FILES) fs.writeFileSync(path.join(space.folderPath, f), `# ${f}\n`);

  await openSideTool(page, null, "Documents");
  await until(() => ev(`!!${PANE}?.querySelector('.documents-tabs')`), 20_000, "the documents row");

  const newTab = async (url) => {
    const before = await ev(`${SIDE}?.querySelectorAll('.pane-tab').length ?? 0`);
    await ev(`(() => { const p = [...document.querySelectorAll('.panehost .panel')].find((x) => !x.hasAttribute('data-tabbed') && x.getBoundingClientRect().width > 0);
      p?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); document.activeElement?.blur(); return true; })()`);
    await sleep(150);
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, modifiers: process.platform === "darwin" ? 12 : 10, key: "B", code: "KeyB", windowsVirtualKeyCode: 66 });
    await until(() => ev(`(${SIDE}?.querySelectorAll('.pane-tab').length ?? 0) > ${before}`), 10_000, "a new tab");
    await until(() => ev(`document.activeElement?.getAttribute('aria-label') === 'Address'`), 5_000, "the address field");
    await ev(`(() => { const input = document.activeElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(url)});
      input.dispatchEvent(new Event("input", { bubbles: true })); input.closest("form").requestSubmit(); return true; })()`);
    await until(() => app.main.eval(`require("electron").webContents.getAllWebContents().some((w) => w.getURL() === ${js(url)} && !w.isLoading())`), 15_000, url);
  };
  for (const t of ["Computers", "Documents", LONG]) await newTab(pageUrl(t));
  // Quiet mode mutes every page from birth, and a muted tab keeps its speaker and × in the row. Unmuted
  // (the process stays silent), a page's tab is an ordinary one with its × over its end.
  await ev(`(() => { for (const b of ${SIDE}.querySelectorAll('.pane-tab[data-sound] .pane-tab-sound')) b.click(); return true; })()`);
  await until(() => ev(`!${SIDE}.querySelector('.pane-tab[data-sound]')`), 8000, "the pages unmuted");
  // The panel's own Documents tab is the first one; bring it back to the front.
  await ev(`(() => { const t = ${SIDE}.querySelector('.pane-tabs > .pane-tab'); if (!t.hasAttribute('data-active')) t.querySelector('.pane-tab-label').click(); return true; })()`);
  await until(() => ev(`!!${PANE}?.querySelector('.documents-tabs')`), 8000, "the Documents tab in front");
  for (const f of FILES) {
    await api.call("documents.openPath", { spaceId: space.id, path: f });
    await until(() => ev(`[...(${PANE}?.querySelectorAll('.documents-tab:not(.documents-home-tab)') ?? [])].some((t) => t.querySelector('button')?.title === ${js(f)})`), 8000, f);
  }
  await sleep(600);
  const titles = await ev(`[...${SIDE}.querySelectorAll('.pane-tabs > .pane-tab')].map((t) => (t.hasAttribute('data-active') ? '*' : '') + t.querySelector('.pane-tab-title').textContent)`);
  console.log("PANE TABS", js(titles));

  // CDP hover: the hidden window takes no real pointer, so :hover is forced on the tab's node.
  await page.send("DOM.getDocument", { depth: 0 });
  await page.send("CSS.enable", {});
  const nodeOf = async (expr) => {
    const { result } = await page.send("Runtime.evaluate", { expression: expr });
    if (!result.objectId) return null;
    return (await page.send("DOM.requestNode", { objectId: result.objectId })).nodeId;
  };
  const hover = async (expr, on) => {
    const nodeId = await nodeOf(expr);
    if (nodeId) await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: on ? ["hover"] : [] });
    await sleep(350);
  };

  /** Each background tab of a strip: its box, its label's, its name's, and whether the name is cut. */
  const STRIPS = {
    pane: { host: SIDE, tab: ".pane-tabs > .pane-tab", label: ".pane-tab-label", name: ".pane-tab-title" },
    docs: { host: PANE, tab: ".documents-tabs-scroll > .documents-tab:not(.documents-home-tab)", label: ".documents-tab-label", name: ".documents-tab-label > span:not(.file-mark, .documents-dot)" },
  };
  const tabsOf = (which) => {
    const s = STRIPS[which];
    return ev(`(() => { const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      return [...${s.host}.querySelectorAll(${js(s.tab)})].map((t, i) => { const n = t.querySelector(${js(s.name)}); const range = document.createRange(); range.selectNodeContents(n);
        const ink = range.getBoundingClientRect();
        return { i, active: t.hasAttribute('data-active'), name: n.textContent, tab: box(t), label: box(t.querySelector(${js(s.label)})), title: box(n),
          textRight: Math.min(ink.right, n.getBoundingClientRect().right), cut: n.scrollWidth > n.clientWidth + 1 }; }); })()`);
  };
  const tabExpr = (which, i) => `[...${STRIPS[which].host}.querySelectorAll(${js(STRIPS[which].tab)})][${i}]`;
  /** One tab, scrolled wholly into its strip's view first: a narrow strip scrolls, and a tab out of view
   *  can be neither captured nor hit. */
  const bringIn = async (which, i) => {
    await ev(`(() => { ${tabExpr(which, i)}.scrollIntoView({ block: "nearest", inline: "nearest" }); return true; })()`);
    await sleep(300);
    return (await tabsOf(which))[i];
  };

  /** A name's ink in columns [from, to) of the page, off a capture of its tab: per column, the most any
   *  pixel in the name's rows differs from the tab's own ground two points under its top edge. */
  const inkIn = async (t, from, to) => {
    const clip = { x: t.tab.left, y: t.tab.top, width: t.tab.width, height: t.tab.height, scale: 1 };
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip });
    const img = decodePng(Buffer.from(data, "base64")), k = img.w / t.tab.width;
    let sum = 0;
    for (let x = Math.max(from, t.tab.left) - t.tab.left; x < Math.min(to, t.tab.right) - t.tab.left; x += 1 / k) {
      const ground = grey(img, x * k, 2 * k);
      let most = 0;
      for (let y = t.title.top - t.tab.top; y < t.title.bottom - t.tab.top; y += 1 / k) most = Math.max(most, Math.abs(grey(img, x * k, y * k) - ground));
      sum += most;
    }
    return sum;
  };

  const shoot = async (name) => {
    const box = await ev(`(() => { const s = ${SIDE}.getBoundingClientRect(); const d = ${PANE}.querySelector('.documents-tabs').getBoundingClientRect();
      return { x: s.left, y: s.top, width: s.width, height: d.bottom - s.top + 8 }; })()`);
    const file = path.join(SHOTS, `${name}.png`);
    await app.screenshot(file, box);
    console.log("SHOT", file);
  };
  const face = async (mode) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(700);
  };

  for (const [width, s] of [["wide", WIDE], ["narrow", NARROW]]) {
    await size(s);
    await sleep(800);
    await face("dark");
    // The label's click layer fills the tab, padding included, under the label's mask.
    for (let i = 0; i < (await tabsOf("pane")).length; i++) {
      const t = await bringIn("pane", i);
      if (t.active) continue;
      await hover(tabExpr("pane", t.i), true);
      const y = (t.tab.top + t.tab.bottom) / 2;
      const hits = await ev(`[${t.tab.left + 3}, ${t.tab.right - 28}].map((x) => !!document.elementFromPoint(x, ${y})?.closest('.pane-tab-label'))`);
      const close = await ev(`!!document.elementFromPoint(${t.tab.right - 12}, ${y})?.closest('.pane-tab-close')`);
      await hover(tabExpr("pane", t.i), false);
      check(`pane ${width} "${t.name.slice(0, 24)}": hovered, the padding and the faded end take the label's click, the × its own`, hits.every(Boolean) && close, { hits, close });
    }
    for (const which of ["pane", "docs"]) {
      for (let i = 0; i < (await tabsOf(which)).length; i++) {
        const t = await bringIn(which, i);
        if (t.active) continue;
        const at = `${which} ${width} "${t.name.slice(0, 24)}"`;
        // Where the fade starts: 34px in from a pane tab's right edge, where its × is (main.css). A
        // Documents tab keeps its × in the row, so its name has to end before the ×'s spot.
        const fadeFrom = which === "pane" ? t.tab.right - 34 : t.label.right - 28;
        if (!t.cut && t.textRight <= fadeFrom) {
          const from = t.textRight - 24, to = t.textRight + 1;
          const rest = await inkIn(t, from, to);
          await hover(tabExpr(which, t.i), true);
          const hovered = await inkIn(t, from, to);
          await hover(tabExpr(which, t.i), false);
          check(`${at}: a name clear of the × keeps its last letters when hovered`, rest > 0 && hovered / rest >= 0.85,
            { rest: Math.round(rest), hovered: Math.round(hovered), ratio: Math.round((hovered / rest) * 100) / 100, textRight: Math.round(t.textRight), fadeFrom: Math.round(fadeFrom) });
        } else if (which === "pane") {
          // Cut, or a narrow tab just as wide as the name: either way its end is in the ×'s spot.
          const from = fadeFrom, to = fadeFrom + 12;
          const rest = await inkIn(t, from, to);
          await hover(tabExpr(which, t.i), true);
          const hovered = await inkIn(t, from, to);
          const still = await tabsOf(which);
          await hover(tabExpr(which, t.i), false);
          check(`${at}: a name that runs under the × fades there when hovered`, rest > 0 && hovered / rest < 0.75,
            { rest: Math.round(rest), hovered: Math.round(hovered), ratio: Math.round((hovered / rest) * 100) / 100 });
          if (t.cut) check(`${at}: and still ends in its ellipsis`, !!still[t.i]?.cut, { cut: still[t.i]?.cut });
        } else {
          console.log("NOTE", at, "is cut short of its × in the row, so nothing fades", js({ cut: t.cut, textRight: Math.round(t.textRight), fadeFrom: Math.round(fadeFrom) }));
        }
      }
    }
    // The pictures: both strips at rest, then the short "Computers" tab hovered, then the long name.
    for (const mode of ["dark", "light"]) {
      await face(mode);
      await shoot(`${width}-rest-${mode}`);
      for (const [tag, match] of [["short", "Computers"], ["long", "Syllabus"]]) {
        const p = `[...${SIDE}.querySelectorAll('.pane-tabs > .pane-tab')].find((t) => t.querySelector('.pane-tab-title')?.textContent.startsWith(${js(match)}))`;
        const d = `[...${PANE}.querySelectorAll('.documents-tab:not(.documents-home-tab)')].find((t) => t.textContent.trim().startsWith(${js(match)}))`;
        await ev(`(() => { for (const t of [${p}, ${d}]) t?.scrollIntoView({ block: "nearest", inline: "nearest" }); return true; })()`);
        await hover(p, true);
        await hover(d, true);
        await shoot(`${width}-hover-${tag}-${mode}`);
        await hover(p, false);
        await hover(d, false);
      }
    }
  }
  check("every check ran", rows.length >= 6, { rows: rows.length });
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  site.close();
  await app.stop();
}
