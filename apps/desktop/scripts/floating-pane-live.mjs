/**
 * Live check and captures for the floating side panel (12-24): the panel as a sheet of its own beside
 * the panes, a gap round it on the frame's colour, every pane on the one small corner (`--pane-corner`).
 *
 *   pnpm build && node apps/desktop/scripts/floating-pane-live.mjs
 *
 * Boots the built app on a scratch home with the scripted agent and opens four tabs in the side panel:
 * an empty new tab (the Tools list), a local page, Documents and a Terminal. In Rosé Pine dark and One
 * light it captures at 2x the panel wide and narrow on each tab, over a plain ground and over a
 * wallpaper, the session's picture at its corner beside the panel, the Library and Settings over the
 * split, expanded, and closed, and prints what the panel is: its gap on each side, the divider's hit
 * area and cursor, the rim's end, the top lines' colours, and the corner read from the pixels (where
 * the panel's line leaves its top edge, and how far in it is along the diagonal).
 *
 * Over the split it opens every page in turn (the Library, Connections, Schedules, Changes, Settings,
 * Profile and the space's page), one while the divider is held mid-drag, and the Library with the
 * sidebar folded and with the panel put away, reading the rim's end, the column where the split was and
 * the corners each time. Under a loop background it reads the corners beside the panel, at the panel's
 * foot and on the Library's wall from 3x captures.
 *
 * The page's native view is not in a CDP capture. The 2x pictures draw the view's own capture into its
 * place, cut to the radius main gives it (`setBorderRadius` cuts a circle on all four corners). On a Mac
 * CI runner (`GITHUB_ACTIONS=true`) the window is shown and `screencapture -l` takes it as composited,
 * native view and all, at the runner's scale: crops of the page's corners come from that.
 *
 * On a build without the change (`--pane-corner` not 8 pt, or LIVE_TAG=before) it only prints. Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-floating-pane-live");
let TAG = process.env.LIVE_TAG ?? "after";
let AFTER = TAG !== "before";
// GITHUB_ACTIONS, not CI: plenty of local tools export CI=true, and that would put a window on the screen of whoever ran this.
const onCi = process.env.GITHUB_ACTIONS === "true";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && AFTER) process.exitCode = 1;
  console.log(`${pass ? "PASS" : AFTER ? "FAIL" : "SEEN"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

const server = createServer((req, res) => {
  if (req.url !== "/") { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(`<!doctype html><title>Fieldnote</title>
<style>body{margin:0;font:16px/1.5 system-ui;color:#18181b;background:#fbfaf8}nav{display:flex;gap:28px;align-items:center;padding:20px 32px;font-size:14px}
nav b{margin-right:auto;font-size:16px}main{padding:40px 32px}h1{font:700 40px/1.08 system-ui;letter-spacing:-.03em;margin:0 0 16px}
p{color:#52525b;margin:0 0 24px}button{background:#2f6bdf;color:white;border:0;border-radius:6px;padding:12px 20px;font:600 15px/20px system-ui}</style>
<nav><b>Fieldnote</b><span>Product</span><span>Pricing</span></nav><main><h1>Notes that keep up with the field.</h1>
<p>Capture interviews, photos and sketches anywhere. Fieldnote sorts them while you work.</p><button>Start trial</button></main>`);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const SITE = `http://127.0.0.1:${server.address().port}/`;

const S2 = 2;
// The window asks for this; a runner's screen can be shorter, so what it got is read back below.
let W = 1280, H = 760;
const app = await launchLiveApp({
  name: "floating-pane", inspect: true, timeoutMs: 60_000,
  ...(onCi ? { visible: "the page's native view is only in a capture of the screen" } : {}),
  env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude", ...(onCi ? { REALM_LIVE_SEEN_OK: "a CI runner, with nobody at it" } : {}) },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const S = `${STORE}.getState()`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom } : null; })()`);
/** The one of these on screen: a side panel keeps its other tabs mounted, out of sight. */
const shown = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getBoundingClientRect().width > 0)`;
const BODY = shown("#side-panel .panel-body");
const VIEW = shown("#side-panel .browser-view-host");

/** The window at 2x, with the page's native view drawn into its place, cut as main cuts it. */
async function shoot2x(file) {
  await sleep(350);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: W, height: H, scale: S2 } });
  let png = data;
  // Under a page the app hides the native view (BrowserPane), so it is not drawn in then.
  const view = await ev(`(() => { const e = ${VIEW}; if (!e || !e.hasAttribute("data-page") || document.querySelector(".page-overlay")) return null;
    const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, radius: parseFloat(getComputedStyle(e).getPropertyValue("--pane-view-radius")) || 0 }; })()`);
  if (view && view.width > 0) {
    const shot = await main.eval(`(async () => { const w = require("electron").webContents.getAllWebContents().find((c) => c.getURL() === ${js(SITE)});
      if (!w) return null; const img = await w.capturePage(); return img.toPNG().toString("base64"); })()`);
    if (shot) png = await ev(`(async () => {
      const load = async (b) => { const i = new Image(); i.src = "data:image/png;base64," + b; await i.decode(); return i; };
      const base = await load(${js(data)}), pageImg = await load(${js(shot)});
      const cv = document.createElement("canvas"); cv.width = base.width; cv.height = base.height; const c = cv.getContext("2d");
      c.drawImage(base, 0, 0); const v = ${js(view)}, k = ${S2};
      c.save(); c.beginPath(); c.roundRect(v.x * k, v.y * k, v.width * k, v.height * k, v.radius * k); c.clip();
      c.drawImage(pageImg, v.x * k, v.y * k, v.width * k, v.height * k); c.restore();
      return cv.toDataURL("image/png").split(",")[1]; })()`);
  }
  if (file) fs.writeFileSync(path.join(OUT, file), Buffer.from(png, "base64"));
  return png;
}

/** A crop of a 2x capture, in points. */
const crop = (png, file, r) => ev(`(async () => { const i = new Image(); i.src = "data:image/png;base64," + ${js(png)}; await i.decode();
  const r = ${js(r)}, k = ${S2}, cv = document.createElement("canvas"); cv.width = r.width * k; cv.height = r.height * k;
  cv.getContext("2d").drawImage(i, r.x * k, r.y * k, r.width * k, r.height * k, 0, 0, cv.width, cv.height); return cv.toDataURL("image/png").split(",")[1]; })()`)
  .then((b) => fs.writeFileSync(path.join(OUT, file), Buffer.from(b, "base64")));

/** The panel's top-right corner, read from a capture at `scale`: from the corner of its box, how far
 *  left along its top edge the line runs before the curve (the corner's extent), and how far in along
 *  the diagonal the first pixel off the gap's colour is. `inside` reads the first pixel like the page. */
const cornerOf = (png, scale, box, mode) => ev(`(async () => {
  const i = new Image(); i.src = "data:image/png;base64," + ${js(png)}; await i.decode();
  const cv = document.createElement("canvas"); cv.width = i.width; cv.height = i.height; const c = cv.getContext("2d"); c.drawImage(i, 0, 0);
  const px = (x, y) => [...c.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)];
  const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const k = ${scale}, b = ${js(box)}, mode = ${js(mode)};
  const right = b.right * k - 1, top = b.y * k, bottom = b.bottom * k - 1;
  const ground = lum(px(right + 3 * k, top + 20 * k));
  const off = (p) => mode === "page" ? lum(p) > 200 : Math.abs(lum(p) - ground) >= 3;
  let extent = 0; const lineY = mode === "page" ? bottom : top;
  for (let x = right; x > right - 60 * k && !off(px(x, lineY)); x--) extent++;
  let diag = 0; const dy = mode === "page" ? -1 : 1;
  for (let d = 0; d < 30 * k && !off(px(right - d, (mode === "page" ? bottom : top) + d * dy)); d++) diag++;
  return { extentPt: +(extent / k).toFixed(2), diagonalPt: +(diag / k).toFixed(2), ground: Math.round(ground) }; })()`);

/** What the panel is, from the DOM. */
const panelFacts = () => ev(`(() => {
  const body = ${BODY}?.getBoundingClientRect(), edge = document.querySelector(".panehost > .panel-edge"), frame = document.querySelector(".workspace-frame");
  const main = document.querySelector(".panehost > .view-main")?.getBoundingClientRect();
  if (!body) return null; const f = frame.getBoundingClientRect(), e = edge?.getBoundingClientRect(), after = edge ? getComputedStyle(edge, "::after") : null;
  const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-top"));
  const cs = getComputedStyle(${BODY});
  return {
    gap: { top: +(body.y - f.y - top).toFixed(2), right: +(f.right - body.right).toFixed(2), bottom: +(f.bottom - body.bottom).toFixed(2), left: e ? +(body.x - e.left).toFixed(2) : null },
    radius: [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius], cornerShape: cs.getPropertyValue("corner-shape"),
    viewRadius: getComputedStyle(${BODY}).getPropertyValue("--pane-view-radius"),
    divider: e ? { width: e.width, hit: [after.left, after.right], cursor: getComputedStyle(edge).cursor } : null,
    rimRight: getComputedStyle(frame, "::after").right, mainRight: main ? +(f.right - main.right).toFixed(2) : null,
  }; })()`);

const setTab = async (id) => {
  await ev(`(() => { document.querySelector('#side-panel .pane-tab[data-id=${js(id)}] .pane-tab-label')?.click(); return true; })()`);
  await sleep(700);
};

/** The pages over the split, and the store call that opens each. */
const PAGES = [
  ["library", `openDestinationPage("library-page")`], ["connections", `openDestinationPage("connections-page")`],
  ["schedules", `openDestinationPage("schedules-page")`], ["changes", `openDestinationPage("code-review-page")`],
  ["settings", `openDestinationPage("settings-page")`], ["profile", `openDestinationPage("you-page")`],
  ["space", `openSpacePage(${S}.activeSpaceId)`],
];
/** A gallery entry with a loop. */
const LOOP = "lantern-market";
/** The pane's corner as computed (`--pane-corner`), and where the sheet ends with no panel beside it. */
const CORNER = "13.68px";
let GAP_END = 7;
const near = (v, want, tol = 0.05) => Math.abs(parseFloat(v) - want) <= tol;

/** The rim's boxes: the computed `right` of the frame's two and the sheet's two, and, beside the floating
 *  panel, how far in from the frame's right and the sheet's box the chat ends, from the laid-out boxes. */
const rimFacts = () => ev(`(() => { const f = document.querySelector(".workspace-frame"), m = document.querySelector(".main"), r = f.getBoundingClientRect();
  const right = (e, p) => getComputedStyle(e, p).right;
  const v = document.querySelector('.panehost[data-panel="beside"] > .view-main')?.getBoundingClientRect();
  return { pageOpen: document.querySelector(".app").hasAttribute("data-page-open"), kind: ${S}.pageOverlay?.kind ?? null,
    frame: [right(f, "::before"), right(f, "::after")], sheet: [right(m, "::before"), right(m, "::after")],
    rimEnd: v ? r.right - v.right : 0, sheetEnd: v ? m.getBoundingClientRect().right - v.right : 0,
    frameRight: r.right, bottom: r.bottom }; })()`);

/** One row of a 2x capture at `y`: the column at `x0` against its neighbours 12 pt either side. */
const seamAt = (png, x0, y) => ev(`(async () => { const i = new Image(); i.src = "data:image/png;base64," + ${js(png)}; await i.decode();
  const cv = document.createElement("canvas"); cv.width = i.width; cv.height = i.height; const c = cv.getContext("2d"); c.drawImage(i, 0, 0);
  const lum = (x) => { const [r, g, b] = c.getImageData(Math.round(x * ${S2}), Math.round(${y} * ${S2}), 1, 1).data; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const near = [-1.5, -1, -0.5, 0, 0.5].map((d) => lum(${x0} + d)), away = (lum(${x0} - 12) + lum(${x0} + 12)) / 2;
  return { away: Math.round(away), worst: Math.round(Math.max(...near.map((v) => Math.abs(v - away)))) }; })()`);

const openPage = async (name, call) => {
  await ev(`(() => { ${S}.${call}; return true; })()`);
  await until(() => ev(`!!document.querySelector(".page-overlay")`), 10_000, `the ${name} page`);
  await sleep(1200);
};
const closePage = async () => {
  await ev(`(() => { ${S}.closePageOverlay(); return true; })()`);
  await until(() => ev(`!document.querySelector(".page-overlay")`), 10_000, "the page closed");
  await sleep(600);
};
const panelRadius = () => ev(`(() => { const b = ${BODY}; if (!b) return []; const cs = getComputedStyle(b);
  return [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius]; })()`);

/** A box's corner (`tr`, `br`, `bl`) at 3x, saved to `file`: the pixels at the tip of the square corner,
 *  outside any curve, against the gap's colour just outside the box and the picture 20 pt inside it. */
async function cornerTip(file, box, corner) {
  const sx = corner.endsWith("r") ? 1 : -1, sy = corner.startsWith("t") ? -1 : 1;
  const C = { x: sx > 0 ? box.right : box.x, y: sy < 0 ? box.y : box.bottom };
  const r = { x: C.x - (sx > 0 ? 34 : 12), y: C.y - (sy < 0 ? 12 : 34), width: 46, height: 46 };
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 3 } });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  return ev(`(async () => { const i = new Image(); i.src = "data:image/png;base64," + ${js(data)}; await i.decode();
    const cv = document.createElement("canvas"); cv.width = i.width; cv.height = i.height; const c = cv.getContext("2d"); c.drawImage(i, 0, 0);
    const o = ${js(r)}, k = i.width / o.width, C = ${js(C)}, sx = ${sx}, sy = ${sy};
    const lum = (x, y) => { const [r, g, b] = c.getImageData(Math.floor((x - o.x) * k), Math.floor((y - o.y) * k), 1, 1).data; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ground = lum(C.x + sx * 4, C.y - sy * 6), picture = lum(C.x - sx * 20, C.y - sy * 20);
    const tip = [0.17, 0.5].flatMap((a) => [0.17, 0.5].map((b) => lum(C.x - sx * a, C.y - sy * b)));
    return { ground: Math.round(ground), picture: Math.round(picture), tip: tip.map(Math.round), worst: Math.round(Math.max(...tip.map((v) => Math.abs(v - ground)))) }; })()`);
}

try {
  console.log(`electron ${await main.eval("process.versions.electron")}`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`(() => { const w = ${WIN}; w.setContentSize(${W}, ${H}); ${onCi ? "w.center(); w.show(); w.moveTop();" : ""} return true; })()`);
  ({ W, H } = await ev(`({ W: innerWidth, H: innerHeight })`));
  console.log(`window ${W}x${H}`);
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(async () => { try { await window.realm?.motion?.set?.("off"); } catch {} return true; })()`);
  // The window's material is not in a CDP capture; the theme's page stands in for it.
  await ev(`(() => { const st = document.createElement("style"); st.id = "ground"; st.textContent = "html { background: var(--page) !important; }"; document.head.append(st); return true; })()`);
  if (!/\b8px\b/.test(await ev(`getComputedStyle(document.documentElement).getPropertyValue("--pane-corner")`))) { TAG = "before"; AFTER = false; }
  console.log(`tag ${TAG}`);
  GAP_END = await ev(`(() => { const cs = getComputedStyle(document.querySelector(".main")); return parseFloat(cs.getPropertyValue("--pane-gap")) - parseFloat(cs.getPropertyValue("--frame-border")); })()`) || GAP_END;
  const sessionId = await ev(`(() => { const s = ${S}; return s.items.find((i) => i.kind === "session")?.refId ?? null; })()`);

  // ── The four tabs ──
  await openSideTool(page, null, "New tab");
  await until(() => rectOf(`document.querySelector("#side-panel")`), 15_000, "the side panel");
  await openSideTool(page, null, "New tab");
  await until(() => ev(`document.querySelectorAll("#side-panel .pane-tab").length >= 2`), 10_000, "a second tab");
  // The field can take the address while its suggestions are still settling and drop the submit:
  // submit again, then press Return, until the page is there.
  const loaded = () => main.eval(`require("electron").webContents.getAllWebContents().some((c) => c.getURL() === ${js(SITE)} && !c.isLoading())`);
  await sleep(800);
  for (let i = 0; i < 4 && !(await loaded()); i++) {
    await ev(`(() => { const f = ${shown("#side-panel input[aria-label=Address]")};
      f.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, ${js(SITE)});
      f.dispatchEvent(new Event("input", { bubbles: true })); if (${i % 2 === 0}) f.closest("form").requestSubmit(); return true; })()`);
    if (i % 2 === 1) for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
    await until(loaded, 5_000, "the local page").catch(() => {});
  }
  await until(loaded, 5_000, "the local page");
  await openSideTool(page, null, "Documents");
  await sleep(800);
  await openSideTool(page, null, "Terminal");
  await sleep(1500);
  const tabs = {};
  for (const id of await ev(`[...document.querySelectorAll("#side-panel .pane-tab")].map((t) => t.dataset.id)`)) {
    await setTab(id);
    const kind = await ev(`(() => { const p = ${BODY}.querySelector(".pane-slot:not([hidden])"); if (p.querySelector(".xterm")) return "terminal";
      if (p.querySelector(".new-tab")) return "tools"; if (p.querySelector(".browser-pane")) return "web"; return "doc"; })()`);
    tabs[kind] ??= id;
  }
  console.log(`tabs ${js(tabs)}`);

  const looks = [{ name: "dark", mode: "dark", theme: "rosepine" }, { name: "light", mode: "light", theme: "one" }];
  const versions = [{ name: AFTER ? "after" : "main" }];
  const share = (v) => ev(`(() => { ${S}.resizePanel(${v}, { commit: false }); return true; })()`);

  for (const look of looks) {
    await ev(`(async () => { const s = ${S}; await s.setThemeName(${js(look.mode)}, ${js(look.theme)}); await s.setThemePref(${js(look.mode)}); return true; })()`);
    await until(() => ev(`document.documentElement.dataset.mode === ${js(look.mode)}`), 10_000, look.name);
    await sleep(600);
    for (const ver of versions) {
      const tag = `${ver.name}-${look.name}`;
      for (const [width, v] of [["wide", 0.5], ["narrow", 0.3]]) {
        await share(v);
        for (const kind of width === "wide" ? ["web", "doc", "terminal", "tools"] : ["web", "doc"]) {
          if (!tabs[kind]) continue;
          await setTab(tabs[kind]);
          const png = await shoot2x(`${tag}-${width}-${kind}.png`);
          if (width === "wide" && kind === "web") {
            const facts = await panelFacts();
            console.log(`${tag} panel ${js(facts)}`);
            const body = await rectOf(BODY);
            await crop(png, `${tag}-corner-top-right.png`, { x: body.right - 34, y: body.y - 12, width: 46, height: 46 });
            await crop(png, `${tag}-corner-bottom-right.png`, { x: body.right - 34, y: body.bottom - 34, width: 46, height: 46 });
            await crop(png, `${tag}-corner-bottom-left.png`, { x: body.x - 12, y: body.bottom - 34, width: 46, height: 46 });
            await crop(png, `${tag}-divider.png`, { x: body.x - 40, y: body.y - 12, width: 80, height: 120 });
            const corner = await cornerOf(png, S2, body, "line");
            console.log(`${tag} top-right corner from the pixels ${js(corner)}`);
            if (AFTER) {
              const want = 8;
              // The top line is the rim's (gap 0), level with the sidebar's; the gap is on the other three sides.
              row(`${tag}: the top is on the rim's line, and the gap is 8 pt right, bottom and to the chat`, !!facts && Math.abs(facts.gap.top) <= 0.5 && ["right", "bottom", "left"].every((k) => Math.abs(facts.gap[k] - 8) <= 0.5), facts?.gap);
              row(`${tag}: the divider takes the whole gap and keeps its cursor`, facts?.divider?.cursor === "col-resize" && facts.divider.hit.join() === "-3px,-7px", facts?.divider);
              // superellipse(1.89) is |x|^3.7 + |y|^3.7 = 1 over the extent, so the curve crosses the
              // diagonal 1 - 2^(-1/3.7) of the extent in from the box's corner. The first pixel off the
              // gap is antialiased, so it reads up to a device pixel or two early.
              const diagonal = want * 1.71 * (1 - 2 ** (-1 / 2 ** 1.89));
              row(`${tag}: the top right corner reads ${want} pt on the Mac's curve (diagonal ${diagonal.toFixed(2)} pt)`, Math.abs(corner.diagonalPt - diagonal) <= 1, { ...corner, diagonal });
            }
          }
        }
      }
      await share(0.5);
      // Over a wallpaper: the gap is the frame's colour, as beside the sidebar.
      await ev(`(async () => { await ${S}.setBackground("hubble"); document.getElementById("ground").disabled = true; return true; })()`);
      await sleep(1500);
      await setTab(tabs.web);
      await shoot2x(`${tag}-wide-web-wallpaper.png`);
      await ev(`(async () => { await ${S}.setBackground("off"); document.getElementById("ground").disabled = false; return true; })()`);
      await sleep(800);

      // Native: the window as composited, with the page's own view in it.
      if (onCi && process.platform === "darwin" && look.mode === "dark") {
        const id = /^window:(\d+):/.exec(await main.eval(`${WIN}.getMediaSourceId()`))[1];
        const file = path.join(OUT, `${tag}-native.png`);
        await sleep(600);
        execFileSync("screencapture", ["-l", id, "-o", "-x", file]);
        const native = fs.readFileSync(file).toString("base64");
        const scale = await ev(`(async () => { const i = new Image(); i.src = "data:image/png;base64," + ${js(native)}; await i.decode(); return i.width / ${W}; })()`);
        const view = await rectOf(VIEW);
        const body = await rectOf(BODY);
        const pageCorner = await cornerOf(native, scale, view, "page");
        const htmlCorner = await cornerOf(await shoot2x(null), S2, body, "line");
        console.log(`${tag} native scale ${scale}: the page's bottom-right corner ${js(pageCorner)}; the panel's top-right line ${js(htmlCorner)}`);
        row(`${tag}: the page's native view is rounded (setBorderRadius), not square`, !AFTER || pageCorner.diagonalPt >= 1, { scale, pageCorner, htmlCorner });
        for (const [name, r] of [["native-bottom-left", { x: view.x - 6, y: view.bottom - 30, width: 36, height: 36 }], ["native-bottom-right", { x: view.right - 30, y: view.bottom - 30, width: 36, height: 36 }]]) {
          const b = await ev(`(async () => { const i = new Image(); i.src = "data:image/png;base64," + ${js(native)}; await i.decode();
            const r = ${js(r)}, k = ${scale}, cv = document.createElement("canvas"); cv.width = r.width * k; cv.height = r.height * k;
            cv.getContext("2d").drawImage(i, r.x * k, r.y * k, r.width * k, r.height * k, 0, 0, cv.width, cv.height); return cv.toDataURL("image/png").split(",")[1]; })()`);
          fs.writeFileSync(path.join(OUT, `${tag}-${name}.png`), Buffer.from(b, "base64"));
        }
      }

      // The divider under the pointer: the lit line down the gap's middle, stopping short of the corners.
      {
        await setTab(tabs.doc ?? tabs.web);
        const e = await rectOf(`document.querySelector(".panehost > .panel-edge")`);
        const top = await ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-top"))`);
        if (e) {
          const y = Math.round((top + e.bottom) / 2);
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: e.x + 0.5, y });
          await sleep(500);
          const png = await shoot2x(`${tag}-divider-hover.png`);
          await crop(png, `${tag}-divider-hover-top.png`, { x: e.x - 30, y: top - 10, width: 60, height: 60 });
          await crop(png, `${tag}-divider-hover-bottom.png`, { x: e.x - 30, y: e.bottom - 50, width: 60, height: 50 });
          const lit = await ev(`(() => { const edge = document.querySelector(".panehost > .panel-edge"), b = getComputedStyle(edge, "::before");
            return { hovered: edge.matches(":hover"), opacity: b.opacity, left: b.left, width: b.width, top: b.top, bottom: b.bottom, radius: b.borderTopLeftRadius }; })()`);
          console.log(`${tag} divider hover ${js(lit)}`);
          if (AFTER) row(`${tag}: hovered, the line is 3 pt down the gap's middle with round ends, clear of the corners`,
            lit.hovered && lit.opacity === "1" && lit.left === "2.5px" && lit.width === "3px" && parseFloat(lit.top) > top + 13 && parseFloat(lit.bottom) > 21 && parseFloat(lit.radius) > 1, lit);
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: H - 5 });
          await sleep(400);
        }
      }

      // The top lines side by side: the panel's, the session's rim and the sidebar's (light and thin, one token).
      {
        const png = await shoot2x(null);
        const body = await rectOf(BODY), lead = await rectOf(`document.querySelector(".panehost > .view-main")`), side = await rectOf(`document.querySelector(".sidebar")`);
        const top = await ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-top"))`);
        const lines = await ev(`(async () => { const i = new Image(); i.src = "data:image/png;base64," + ${js(png)}; await i.decode();
          const cv = document.createElement("canvas"); cv.width = i.width; cv.height = i.height; const c = cv.getContext("2d"); c.drawImage(i, 0, 0);
          const at = (x, y) => [...c.getImageData(Math.round(x * ${S2}), Math.round(y * ${S2}), 1, 1).data.slice(0, 3)];
          return { panel: at(${body.x + body.width / 2}, ${body.y}), session: at(${lead ? lead.x + lead.width / 2 : 0}, ${top}), sidebar: at(${side ? side.x + side.width / 2 : 0}, ${top}) }; })()`);
        console.log(`${tag} top lines ${js(lines)}`);
        await crop(png, `${tag}-top-lines.png`, { x: body.x - 60, y: top - 10, width: 120, height: 40 });
      }

      // Every page over the split: the rim and its outline are the page's, full width, with no line where
      // the split was; closed, the rim ends at the chat again and the panel keeps its corners.
      for (const [name, open] of PAGES) {
        const before = await rimFacts();
        const opened = await openPage(name, open).then(() => null, (err) => String(err?.message ?? err));
        if (opened) { if (AFTER) row(`${tag}: the ${name} page opens over the split`, false, { couldNotOpen: opened }); continue; }
        const png = await shoot2x(`${tag}-${name}-over-split.png`);
        const facts = await rimFacts();
        // Across the page near its foot, where nothing is drawn: the old rim end's column against its neighbours.
        const x0 = before.frameRight - before.rimEnd, y = before.bottom - 24;
        const seam = await seamAt(png, x0, y);
        console.log(`${tag} ${name} over the split ${js({ before, facts, seam })}`);
        await crop(png, `${tag}-${name}-over-split-seam.png`, { x: x0 - 40, y: Math.max(0, y - 120), width: 80, height: 140 });
        await closePage();
        const back = await rimFacts(), radius = await panelRadius();
        console.log(`${tag} back from ${name} ${js({ back, radius })}`);
        if (AFTER) {
          row(`${tag}: the ${name} page owns the sheet, to the window's gap`,
            facts.pageOpen && facts.sheet.every((r) => near(r, GAP_END)) && facts.frame.join() === before.frame.join(),
            { kind: facts.kind, sheet: facts.sheet, gapEnd: GAP_END, frame: facts.frame, frameBefore: before.frame });
          row(`${tag}: no stray line in the ${name} page where the split was`, before.rimEnd > 0 && seam.worst < 4, { rimEnd: before.rimEnd, seam });
          row(`${tag}: back from the ${name} page, the rim ends at the chat again and the panel keeps its corners`,
            !back.pageOpen && back.sheetEnd > 0 && near(back.sheetEnd, before.sheetEnd) && back.sheet.every((r) => near(r, back.sheetEnd)) && radius.every((r) => r === CORNER),
            { sheet: back.sheet, rimEnd: back.sheetEnd, rimEndBefore: before.sheetEnd, radius });
        }
      }

      // A page opened mid-drag: pressed on the panel's divider and moved 60 pt, the Library opens, then the
      // press lets go. Under the page the rim is the page's; after it, the rim ends where the chat now does.
      {
        const before = await rimFacts();
        const e = await rectOf(`document.querySelector('.panehost[data-panel="beside"] > .panel-edge')`);
        const top = await ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-top"))`);
        if (!e) { if (AFTER) row(`${tag}: a page opened mid-drag`, false, "no divider beside the panel"); }
        else {
          const x = e.x + e.width / 2, y = Math.round((top + e.bottom) / 2);
          const mouse = (type, mx, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x: mx, y, button: "left", ...extra });
          await mouse("mouseMoved", x, { button: "none" });
          await mouse("mousePressed", x, { buttons: 1, clickCount: 1 });
          for (let d = 10; d <= 60; d += 10) { await mouse("mouseMoved", x - d, { buttons: 1 }); await sleep(30); }
          await sleep(300);
          const opened = await openPage("library mid-drag", `openDestinationPage("library-page")`).then(() => null, (err) => String(err?.message ?? err));
          const png = opened ? null : await shoot2x(`${tag}-mid-drag-library.png`);
          const facts = await rimFacts();
          const x0 = before.frameRight - before.rimEnd, sy = before.bottom - 24;
          const seam = png ? await seamAt(png, x0, sy) : null;
          if (png) await crop(png, `${tag}-mid-drag-library-seam.png`, { x: x0 - 100, y: Math.max(0, sy - 120), width: 160, height: 140 });
          await mouse("mouseReleased", x - 60, { buttons: 0, clickCount: 1 });
          await sleep(400);
          if (!opened) await closePage();
          await sleep(400);
          const after = await rimFacts();
          const chatEnd = await ev(`(() => { const m = document.querySelector(".main").getBoundingClientRect(), v = document.querySelector(".panehost > .view-main")?.getBoundingClientRect();
            return v ? +(m.right - v.right).toFixed(2) : null; })()`);
          await shoot2x(`${tag}-mid-drag-after.png`);
          console.log(`${tag} mid-drag ${js({ before, facts, seam, after, chatEnd })}`);
          if (AFTER) {
            row(`${tag}: a page opened mid-drag owns the sheet, to the window's gap, with no line where the split was`,
              !opened && facts.pageOpen && facts.sheet.every((r) => near(r, GAP_END)) && seam.worst < 4,
              { couldNotOpen: opened, sheet: facts.sheet, gapEnd: GAP_END, seam });
            row(`${tag}: after the drag and the page, the rim ends where the chat now ends`,
              !after.pageOpen && chatEnd != null && near(after.sheetEnd, chatEnd, 0.5) && after.sheet.every((r) => near(r, after.sheetEnd)),
              { rimEnd: after.sheetEnd, chatEnd, rimEndBefore: before.sheetEnd, moved: +(after.sheetEnd - before.sheetEnd).toFixed(2), sheet: after.sheet });
          }
        }
        await share(0.5);
        await sleep(500);
      }

      // A page opened with the sidebar folded, and with the side panel put away: no stray edge where the
      // split was, the wall's folded corner clips, and coming back restores the split's rim.
      for (const [name, away, back, gone] of [
        ["sidebar folded", `${S}.toggleSidebar()`, `${S}.toggleSidebar()`, `document.querySelector(".app").hasAttribute("data-sidebar-folded")`],
        ["panel put away", `document.querySelector('[aria-label="Hide side panel"]')?.click()`, `document.querySelector('[aria-label="Show side panel"]')?.click()`, `!${BODY}`],
      ]) {
        const split = await rimFacts();
        const slug = name.replaceAll(" ", "-");
        await ev(`(async () => { await ${away}; return true; })()`);
        const went = await until(() => ev(gone), 5_000, name).then(() => true, () => false);
        await sleep(900);
        const now = await rimFacts();
        const at = now.rimEnd > 0 ? now : split;
        const opened = await openPage(`library, ${name}`, `openDestinationPage("library-page")`).then(() => null, (err) => String(err?.message ?? err));
        const png = opened ? null : await shoot2x(`${tag}-${slug}-library.png`);
        const x0 = at.frameRight - at.rimEnd, y = at.bottom - 24;
        const seam = png ? await seamAt(png, x0, y) : null;
        const wall = opened ? null : await ev(`(() => { const cs = getComputedStyle(document.querySelector(".page-overlay .page-wall-host"));
          return { topLeft: cs.borderTopLeftRadius, topRight: cs.borderTopRightRadius, overflow: cs.overflowX }; })()`);
        if (png) {
          const w = await rectOf(`document.querySelector(".page-overlay .page-wall-host")`);
          if (w) await crop(png, `${tag}-${slug}-wall-corner.png`, { x: w.x - 12, y: w.y - 12, width: 46, height: 46 });
          await crop(png, `${tag}-${slug}-seam.png`, { x: x0 - 40, y: Math.max(0, y - 120), width: 80, height: 140 });
        }
        if (!opened) await closePage();
        await ev(`(async () => { await ${back}; return true; })()`);
        await until(() => ev(`!(${gone})`), 5_000, `${name}, undone`).catch(() => {});
        await sleep(900);
        const restored = await rimFacts();
        console.log(`${tag} ${name} ${js({ went, split, now, seam, wall, restored })}`);
        if (AFTER) {
          row(`${tag}: ${name}, the Library has no stray edge and its wall's corners clip`,
            went && !opened && seam.worst < 4 && wall.topLeft === CORNER && wall.overflow === "clip",
            { went, couldNotOpen: opened, column: +x0.toFixed(2), seam, wall });
          row(`${tag}: ${name} and back, the split's rim is restored`,
            restored.sheetEnd > 0 && near(restored.sheetEnd, split.sheetEnd, 1) && restored.sheet.every((r) => near(r, restored.sheetEnd)),
            { rimEnd: restored.sheetEnd, rimEndBefore: split.sheetEnd, sheet: restored.sheet });
        }
      }

      // The background picture at the pane's corner: the session's beside the panel, and the Library's wall.
      await ev(`(async () => { await ${S}.setBackground("hubble"); document.getElementById("ground").disabled = true; return true; })()`);
      await sleep(1800);
      {
        const png = await shoot2x(`${tag}-picture-beside-panel.png`);
        const lead = await rectOf(`document.querySelector(".panehost > .view-main")`);
        const top = await ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-top"))`);
        if (lead) await crop(png, `${tag}-picture-corner.png`, { x: lead.right - 34, y: top - 12, width: 46, height: 46 });
        const clip = await ev(`(() => { const b = document.querySelector(".panehost > .view-main .panel[data-rim-right] > .panel-body"); if (!b) return null;
          const cs = getComputedStyle(b); return { radius: cs.borderTopRightRadius, shape: cs.getPropertyValue("corner-shape"), overflow: cs.overflowX }; })()`);
        console.log(`${tag} session picture corner ${js(clip)}`);
        if (AFTER) row(`${tag}: the session's picture stops at the pane's corner beside the panel`, clip?.radius === "13.68px" && clip.overflow === "clip", clip);
        await ev(`(() => { ${S}.openDestinationPage("library-page"); return true; })()`);
        await until(() => ev(`!!document.querySelector(".page-overlay .page-wall-host")`), 10_000, "the Library over its wall");
        await sleep(1800);
        const wallPng = await shoot2x(`${tag}-library-picture.png`);
        const frame = await rectOf(`document.querySelector(".workspace-frame")`);
        await crop(wallPng, `${tag}-library-picture-corner.png`, { x: frame.right - 46, y: top - 12, width: 46, height: 46 });
        const wall = await ev(`(() => { const cs = getComputedStyle(document.querySelector(".page-overlay .page-wall-host")); return { radius: cs.borderTopRightRadius, overflow: cs.overflowX }; })()`);
        console.log(`${tag} library wall corner ${js(wall)}`);
        if (AFTER) row(`${tag}: the page's picture stops at the pane's corner`, wall.radius === "13.68px" && wall.overflow === "clip", wall);
        await ev(`(() => { ${S}.closePageOverlay(); return true; })()`);
        await sleep(600);
      }
      // A loop at the corners: the session's beside the panel, the Library's wall, and the panel's two at
      // its foot. Outside each curve is the gap's colour, never the picture.
      {
        await ev(`(() => { if (!window.__liveVideos) { window.__liveVideos = new Set(); const play = HTMLMediaElement.prototype.play;
          HTMLMediaElement.prototype.play = function () { window.__liveVideos.add(this); return play.call(this); }; } return true; })()`);
        await ev(`(async () => { await ${S}.setBackground(${js(LOOP)}); await ${S}.setBackgroundMotion(true); document.getElementById("ground").disabled = true; return true; })()`);
        // The window goes quiet after half a minute untouched (use-idle.ts) and a quiet window stops its loop: a nudge each poll.
        let nudge = 0;
        const playing = () => until(() => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5 + (nudge++ % 2), y: H - 5 }).then(() => ev(`(() => { const v = [...window.__liveVideos].find((v) => v.src.includes(${js(`${LOOP}-${look.mode}`)}) && !v.paused && v.currentTime > 0);
          return v ? { src: v.src.split("/").pop(), currentTime: +v.currentTime.toFixed(2) } : null; })()`)), 20_000, "the loop playing").catch((err) => ({ error: String(err?.message ?? err) }));
        // A Linux runner has no WebGL2 (Xvfb, no GPU), and the loop draws only through it: there the corners
        // are read over the loop's still, and the row for the loop says why it did not run.
        const webgl2 = await ev(`!!document.createElement("canvas").getContext("webgl2")`);
        const video = webgl2 ? await playing() : { skipped: "no WebGL2 on this runner, so no loop can play; the corners are read over its still" };
        await sleep(800);
        // What stopped it, when it did not play: the gates loop-player reads, the loop canvases, the videos.
        if (webgl2 && !video.currentTime) video.why = await ev(`(() => { const r = document.documentElement;
          return { attrs: ["data-quiet", "data-low-power-mode", "data-window-covered", "data-display-asleep", "data-screen-locked"].filter((a) => r.hasAttribute(a)).map((a) => a + "=" + r.getAttribute(a)),
            reduce: matchMedia("(prefers-reduced-motion: reduce)").matches, hidden: document.hidden, motion: ${S}.backgroundMotion, background: ${S}.background,
            canvases: [...document.querySelectorAll("canvas[data-loop]")].map((c) => ({ phase: c.dataset.phase ?? "hero", drawn: c.hasAttribute("data-drawn") })),
            videos: [...window.__liveVideos].map((v) => ({ src: v.src.split("/").pop(), paused: v.paused, t: v.currentTime, ready: v.readyState, error: v.error?.code ?? null })) }; })()`);
        console.log(`${tag} loop ${js(video)}`);
        if (AFTER && video.skipped) console.log(`SKIP ${tag}: the ${LOOP} loop plays ${js(video)}`);
        else if (AFTER) row(`${tag}: the ${LOOP} loop plays`, !!video.currentTime, video);
        const under = video.skipped ? "the loop's still" : "a loop";
        const reads = [];
        const lead = await rectOf(`document.querySelector(".panehost > .view-main .panel[data-rim-right] > .panel-body")`);
        const leadClip = await ev(`(() => { const b = document.querySelector(".panehost > .view-main .panel[data-rim-right] > .panel-body"); if (!b) return null;
          const cs = getComputedStyle(b); return { radius: cs.borderTopRightRadius, overflow: cs.overflowX }; })()`);
        if (lead) reads.push(["session's top right beside the panel", leadClip, await cornerTip(`${tag}-loop-session-top-right-3x.png`, lead, "tr")]);
        else reads.push(["session's top right beside the panel", null, null]);
        const panel = await rectOf(BODY), panelR = await panelRadius();
        for (const [c, i] of [["br", 2], ["bl", 3]]) {
          reads.push([`panel's bottom ${c === "br" ? "right" : "left"}`, { radius: panelR[i], overflow: "clip" }, panel ? await cornerTip(`${tag}-loop-panel-${c === "br" ? "bottom-right" : "bottom-left"}-3x.png`, panel, c) : null]);
        }
        const opened = await openPage("library over the loop", `openDestinationPage("library-page")`).then(() => null, (err) => String(err?.message ?? err));
        if (!opened) {
          await until(() => ev(`!!document.querySelector(".page-overlay .page-wall-host")`), 10_000, "the Library over its wall").catch(() => {});
          const wallVideo = webgl2 ? await playing() : video;
          await sleep(800);
          const wall = await rectOf(`document.querySelector(".page-overlay .page-wall-host")`);
          const wallClip = await ev(`(() => { const cs = getComputedStyle(document.querySelector(".page-overlay .page-wall-host")); return { radius: cs.borderTopRightRadius, overflow: cs.overflowX }; })()`);
          await shoot2x(`${tag}-loop-library.png`);
          reads.push(["Library wall's top right", { ...wallClip, video: wallVideo }, wall ? await cornerTip(`${tag}-loop-library-top-right-3x.png`, wall, "tr") : null]);
          await closePage();
        } else reads.push(["Library wall's top right", { couldNotOpen: opened }, null]);
        await shoot2x(`${tag}-loop-beside-panel.png`);
        for (const [where, clip, tip] of reads) {
          console.log(`${tag} loop ${where} ${js({ clip, tip })}`);
          if (AFTER) row(`${tag}: under ${under}, the ${where} corner clips at ${CORNER} with no picture outside its curve`,
            clip?.radius === CORNER && clip.overflow === "clip" && !!tip && tip.worst <= 10, { ...clip, ...tip });
        }
        await ev(`(async () => { await ${S}.setBackgroundMotion(false); return true; })()`);
      }
      await ev(`(async () => { await ${S}.setBackground("off"); document.getElementById("ground").disabled = false; return true; })()`);
      await sleep(800);

      // Expanded, then closed: the chat must not change.
      await ev(`(async () => { const s = ${S}; const find = (n) => n.type === "leaf" ? (n.tabs ? n : null) : n.children.map(find).find(Boolean) ?? null;
        const panel = find(s.layout); if (panel) await s.focusPaneFull(panel.id); return true; })()`);
      await until(() => ev(`!!document.querySelector("#side-panel[data-full]")`), 10_000, "the expanded side panel").catch(() => {});
      await sleep(800);
      await shoot2x(`${tag}-expanded.png`);
      await ev(`(async () => { await ${S}.unfocusPane(); return true; })()`);
      await sleep(800);
    }
  }
  // Closed: the panel's toggle; the chat is the whole host and the rim reaches the window's edge again.
  for (const look of looks) {
    await ev(`(async () => { const s = ${S}; await s.setThemeName(${js(look.mode)}, ${js(look.theme)}); await s.setThemePref(${js(look.mode)}); return true; })()`);
    await sleep(600);
    await ev(`(async () => { const s = ${S}; await s.revealSession(${js(sessionId)}, s.activeSpaceId); return true; })()`).catch(() => {});
    const toggle = await ev(`(() => { const b = document.querySelector('[aria-label="Hide side panel"]'); if (!b) return null; b.click(); return b.getAttribute("aria-label"); })()`);
    await until(() => ev(`!${BODY}`), 5_000, "the panel closed").catch(() => {});
    await sleep(900);
    await shoot2x(`${TAG}-${look.name}-closed.png`);
    const rim = await ev(`({ rimEnd: document.querySelector(".main").style.getPropertyValue("--rim-end"), right: getComputedStyle(document.querySelector(".main"), "::after").right })`);
    console.log(`${look.name} closed via ${toggle}: ${js(rim)}`);
    if (AFTER) row(`${look.name}: closed, the sheet ends at the window's gap`, rim.rimEnd === "" && rim.right === "7px", rim);
    await ev(`(() => { document.querySelector('[aria-label="Show side panel"]')?.click(); return true; })()`);
    await sleep(600);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, "failure.png"), Buffer.from(data, "base64"))).catch(() => {});
} finally {
  server.close();
  await app.stop();
}
