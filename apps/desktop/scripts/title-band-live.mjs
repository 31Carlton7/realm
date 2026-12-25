/**
 * Live check and captures for the title row's two ticks, the sidebar's sheet and the top-right buttons
 * (12-25).
 *
 *   pnpm build && node apps/desktop/scripts/title-band-live.mjs
 *
 * Boots the built app on a scratch home with the scripted agent. In Rosé Pine dark and One light it reads,
 * at the sidebar's three widths, with the sidebar folded, at two side-panel widths, with the panel put
 * away and with one button at the top right:
 * - each tick's centre against the centre of the gutter between the two sheets under it, and the room
 *   from the tick to the control on either side of it;
 * - the last top-right button's right edge against the right edge of the sheet under it;
 * - the sidebar sheet's four corners and the frame's line round them against the chat's, and its gap to the chat and to the window's foot.
 * A row fails when a reading is more than 0.5 px off. On a build whose sidebar draws no tick of its own
 * (`.sb-resize::before`) it only prints (LIVE_TAG=before forces that). Rows go to results.json
 * beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-title-band-live");
let TAG = process.env.LIVE_TAG ?? "after";
let AFTER = TAG !== "before";
const TOLERANCE = 0.5;
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && AFTER) process.exitCode = 1;
  console.log(`${pass ? "PASS" : AFTER ? "FAIL" : "SEEN"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};
const near = (a, b) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= TOLERANCE;

const S2 = 2;
let W = 1440, H = 860;
const app = await launchLiveApp({
  name: "title-band", inspect: true, timeoutMs: 60_000,
  env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const S = `${STORE}.getState()`;

async function shoot(file) {
  await sleep(400);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: W, height: H, scale: S2 } });
  if (file) fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  return data;
}
const crop = (png, file, r) => ev(`(async () => { const i = new Image(); i.src = "data:image/png;base64," + ${js(png)}; await i.decode();
  const r = ${js(r)}, k = ${S2}, cv = document.createElement("canvas"); cv.width = Math.round(r.width * k); cv.height = Math.round(r.height * k);
  cv.getContext("2d").drawImage(i, r.x * k, r.y * k, r.width * k, r.height * k, 0, 0, cv.width, cv.height); return cv.toDataURL("image/png").split(",")[1]; })()`)
  .then((b) => fs.writeFileSync(path.join(OUT, file), Buffer.from(b, "base64")));

/**
 * Everything the rows compare, read off the laid-out window. A tick is whichever hairline the build
 * draws over the seam: the sidebar resize handle's (`.sb-resize::before`) or the first pane bar's (`::before`).
 */
const MEASURE = `(() => {
  const px = (v) => parseFloat(v) || 0, r2 = (v) => v == null ? null : +v.toFixed(2);
  const seen = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return b.width > 0 && b.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" ? b : null; };
  const tick = (el, pseudo) => {
    if (!el) return null; const cs = getComputedStyle(el, pseudo);
    if (cs.content === "none" || cs.display === "none" || px(cs.width) === 0) return null;
    const cb = getComputedStyle(el).position !== "static" ? el : el.offsetParent; if (!cb) return null;
    const box = cb.getBoundingClientRect();
    const left = cs.left !== "auto" ? box.left + px(cs.left) : box.right - px(cs.right) - px(cs.width);
    const top = box.top + px(cs.top);
    return { left, right: left + px(cs.width), centre: left + px(cs.width) / 2, top, height: px(cs.height) };
  };
  const controls = (root, sel) => root ? [...root.querySelectorAll(sel)].map(seen).filter((b) => b && b.top < 40) : [];
  const frameTop = px(getComputedStyle(document.documentElement).getPropertyValue("--frame-top")) || 40;
  const sidebar = document.querySelector(".sidebar"), mainEl = document.querySelector(".main");
  const sbBox = sidebar.getBoundingClientRect(), sbBefore = getComputedStyle(sidebar, "::before");
  const mBox = mainEl.getBoundingClientRect(), mAfter = getComputedStyle(mainEl, "::after");
  const folded = document.querySelector(".app").hasAttribute("data-sidebar-folded") || sidebar.hasAttribute("data-collapsed");
  const sbSheet = folded || sbBox.width === 0 ? null : { top: sbBox.top + px(sbBefore.top), left: sbBox.left + px(sbBefore.left), right: sbBox.right - px(sbBefore.right), bottom: sbBox.bottom - px(sbBefore.bottom),
    radius: [sbBefore.borderTopLeftRadius, sbBefore.borderTopRightRadius, sbBefore.borderBottomRightRadius, sbBefore.borderBottomLeftRadius] };
  // The sheet's line is the frame's (\`.workspace-frame::after\`), drawn over the column's ground, not the ground's own border.
  const frame = document.querySelector(".workspace-frame"), fBox = frame.getBoundingClientRect(), fAfter = getComputedStyle(frame, "::after");
  const line = fAfter.content === "none" || fAfter.display === "none" ? null : {
    top: fBox.top + px(fAfter.top), left: fBox.left + px(fAfter.left), right: fBox.right - px(fAfter.right), bottom: fBox.bottom - px(fAfter.bottom),
    radius: [fAfter.borderTopLeftRadius, fAfter.borderTopRightRadius, fAfter.borderBottomRightRadius, fAfter.borderBottomLeftRadius],
    width: [fAfter.borderTopWidth, fAfter.borderRightWidth, fAfter.borderBottomWidth, fAfter.borderLeftWidth], colour: fAfter.borderTopColor };
  const chat = { left: mBox.left + px(mAfter.left), right: mBox.right - px(mAfter.right),
    radius: [mAfter.borderTopLeftRadius, mAfter.borderTopRightRadius, mAfter.borderBottomRightRadius, mAfter.borderBottomLeftRadius],
    line: [mAfter.borderTopWidth, mAfter.borderRightWidth, mAfter.borderBottomWidth, mAfter.borderLeftWidth], colour: mAfter.borderTopColor };
  const panelBody = seen(document.querySelector(".panehost[data-panel='beside'] > .view-panel > .panel > .panel-body"));

  // The left tick, over the gutter between the sidebar's sheet and the chat's.
  const firstBar = document.querySelector(".view-main .panel[data-first-leaf] > .panel-bar");
  const leftTick = tick(sidebar.querySelector(".sb-resize"), "::before") ?? tick(firstBar, "::before");
  let left = null;
  if (leftTick && sbSheet) {
    const gutter = (sbSheet.right + chat.left) / 2;
    const before = controls(sidebar.querySelector(".sb-header-actions"), "button").filter((b) => b.right <= leftTick.left);
    const after = controls(firstBar, "button, img, svg, .crumb, [class*='space-icon']").filter((b) => b.left >= leftTick.right);
    const lc = before.length ? Math.max(...before.map((b) => b.right)) : null, rc = after.length ? Math.min(...after.map((b) => b.left)) : null;
    left = { tick: r2(leftTick.centre), gutter: r2(gutter), off: r2(leftTick.centre - gutter), roomLeft: r2(lc == null ? null : leftTick.left - lc), roomRight: r2(rc == null ? null : rc - leftTick.right) };
  } else if (leftTick) left = { tick: r2(leftTick.centre), gutter: null, note: "a tick with no gutter under it" };

  // The right tick, over the gutter between the chat's sheet and the floating side panel.
  const sideBar = document.querySelector(".panehost[data-panel='beside'] > .view-panel > .panel[data-window-top] > .panel-bar");
  const rightTick = tick(sideBar, "::before");
  let right = null;
  if (rightTick && panelBody) {
    const gutter = (chat.right + panelBody.left) / 2;
    const before = controls(document.querySelector(".panehost > .view-main"), ".panel-bar button").filter((b) => b.right <= rightTick.left);
    const after = controls(sideBar, "button, .pane-tab, .documents-tab").filter((b) => b.left >= rightTick.right);
    const lc = before.length ? Math.max(...before.map((b) => b.right)) : null, rc = after.length ? Math.min(...after.map((b) => b.left)) : null;
    right = { tick: r2(rightTick.centre), gutter: r2(gutter), off: r2(rightTick.centre - gutter), roomLeft: r2(lc == null ? null : rightTick.left - lc), roomRight: r2(rc == null ? null : rc - rightTick.right) };
  }

  // The top right: the trail's last button against the sheet under it.
  const trail = [...document.querySelectorAll(".window-trail button")].map(seen).filter(Boolean);
  const paneRight = panelBody ? panelBody.right : chat.right;
  const topRight = trail.length ? { buttons: trail.length, button: r2(Math.max(...trail.map((b) => b.right))), pane: r2(paneRight), off: r2(Math.max(...trail.map((b) => b.right)) - paneRight) } : { buttons: 0 };

  const sheet = sbSheet ? { radius: sbSheet.radius, chatRadius: chat.radius,
    line: line && { radius: line.radius, width: line.width, colour: line.colour, inset: [r2(sbSheet.top - line.top), r2(line.right - sbSheet.right), r2(line.bottom - sbSheet.bottom), r2(sbSheet.left - line.left)] },
    chatLine: chat.line, chatColour: chat.colour, gapRight: r2(chat.left - sbSheet.right), gapBottom: r2(innerHeight - sbSheet.bottom),
    chatGapBottom: r2(innerHeight - (mBox.bottom - px(mAfter.bottom))) } : null;
  return { folded, sidebarWidth: r2(sbBox.width), panel: document.querySelector(".panehost")?.dataset.panel ?? null, trail: document.querySelector(".app").dataset.trail ?? null,
    left, right, topRight, sheet, sidebarRight: sbSheet ? r2(sbSheet.right) : r2(sbBox.right), chatLeft: r2(chat.left), chatRight: r2(chat.right), panelLeft: panelBody ? r2(panelBody.left) : null, frameTop };
})()`;
const measure = () => ev(MEASURE);

const look = async (l) => {
  await ev(`(async () => { const s = ${S}; await s.setThemeName(${js(l.mode)}, ${js(l.theme)}); await s.setThemePref(${js(l.mode)}); return true; })()`);
  await until(() => ev(`document.documentElement.dataset.mode === ${js(l.mode)}`), 10_000, l.name);
  await sleep(600);
};
const click = (label) => ev(`(() => { const b = document.querySelector('[aria-label=${js(label)}]'); b?.click(); return !!b; })()`);
const sidebarWidth = async (px) => { await ev(`(async () => { await ${S}.setSidebarWidth(${px}); return true; })()`); await sleep(500); };
const panelShare = async (v) => { await ev(`(() => { ${S}.resizePanel(${v}, { commit: false }); return true; })()`); await sleep(500); };
const fold = async (folded) => {
  const now = await ev(`document.querySelector(".app").hasAttribute("data-sidebar-folded")`);
  if (now !== folded) await ev(`(async () => { await ${S}.toggleSidebar(); return true; })()`);
  await until(async () => (await ev(`document.querySelector(".app").hasAttribute("data-sidebar-folded")`)) === folded, 5_000, folded ? "the sidebar folded" : "the sidebar open").catch(() => {});
  await sleep(700);
};

/** The sidebar's ground has the chat's corners, and the frame's line runs round all four of them, as wide and
 *  as strong as the chat's line. The line's outer edge is the sheet's edge, and the ground meets the line on
 *  every side: it starts under the line or at its inner edge (the frame's padding puts the column there on
 *  the left), never short of it and never past it. */
const sheetLike = (s) => !!s && s.radius.every((r, i) => r === s.chatRadius[i]) && !!s.line
  && s.line.radius.every((r, i) => r === s.chatRadius[i])
  && s.line.width.every((w, i) => w === s.chatLine[i] && parseFloat(w) > 0) && s.line.colour === s.chatColour
  && s.line.inset.every((d, i) => d >= -TOLERANCE && d <= parseFloat(s.line.width[i]) + TOLERANCE);

/** The rows for one state; `want` says which measures the state has. */
function judge(tag, state, m, want) {
  console.log(`${tag} ${state} ${js(m)}`);
  if (!AFTER) { row(`${tag} ${state}`, true, m); return; }
  if (want.left) {
    row(`${tag} ${state}: the left tick stands on the gutter's centre`, near(m.left?.off, 0), m.left);
    row(`${tag} ${state}: the left tick has the same room on both sides`, near(m.left?.roomLeft, m.left?.roomRight), m.left);
  }
  if (want.noLeft) row(`${tag} ${state}: folded, no left tick`, m.left === null, m.left);
  if (want.right) {
    row(`${tag} ${state}: the right tick stands on the gutter's centre`, near(m.right?.off, 0), m.right);
    row(`${tag} ${state}: the right tick has the same room on both sides`, near(m.right?.roomLeft, m.right?.roomRight), m.right);
  }
  if (want.topRight) row(`${tag} ${state}: the last top-right button ends on the pane's right edge`, m.topRight.buttons === want.topRight && near(m.topRight.off, 0), m.topRight);
  if (want.sheet) {
    const s = m.sheet;
    row(`${tag} ${state}: the sidebar is a sheet with the chat's four corners`, sheetLike(s), s);
    row(`${tag} ${state}: the sidebar's gap to the chat and to the window's foot is the chat's`, !!s && near(s.gapRight, 8) && near(s.gapBottom, s.chatGapBottom), s);
  }
}

/** Crops of what the rows read, at 2x: the two ticks, the sidebar's right edge top to bottom, the top right. */
async function pictures(file, m) {
  const png = await shoot(`${file}.png`);
  if (m.left?.tick != null) await crop(png, `${file}-tick-left.png`, { x: Math.max(0, m.left.tick - 70), y: 0, width: 140, height: 64 });
  if (m.right?.tick != null) await crop(png, `${file}-tick-right.png`, { x: m.right.tick - 70, y: 0, width: 140, height: 64 });
  if (!m.folded) await crop(png, `${file}-sidebar-edge.png`, { x: m.sidebarRight - 36, y: 0, width: 72, height: H });
  await crop(png, `${file}-top-right.png`, { x: W - 180, y: 0, width: 180, height: 96 });
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`(() => { ${WIN}.setContentSize(${W}, ${H}); return true; })()`);
  ({ W, H } = await ev(`({ W: innerWidth, H: innerHeight })`));
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await until(() => ev(`!!document.querySelector(".sb-resize")`), 10_000, "the sidebar");
  if (await ev(`getComputedStyle(document.querySelector(".sb-resize"), "::before").content === "none"`)) { TAG = "before"; AFTER = false; }
  console.log(`window ${W}x${H} tag ${TAG}`);
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(async () => { try { await window.realm?.motion?.set?.("off"); } catch {} return true; })()`);
  // The window's material is not in a CDP capture; the theme's page stands in for it.
  await ev(`(() => { const st = document.createElement("style"); st.id = "ground"; st.textContent = "html { background: var(--page) !important; }"; document.head.append(st); return true; })()`);

  let first = true;
  for (const l of [{ name: "dark", mode: "dark", theme: "rosepine" }, { name: "light", mode: "light", theme: "one" }]) {
    await look(l);
    const tag = `${TAG}-${l.name}`;
    await fold(false);
    await sidebarWidth(280);

    // One button at the top right: a session and no side panel yet.
    if (first) {
      let m = await measure();
      judge(tag, "one button", m, { left: true, topRight: 1, sheet: true });
      await pictures(`${tag}-1-one-button`, m);
      await openSideTool(page, null, "Documents");
      await until(() => ev(`!!document.querySelector("#side-panel")`), 15_000, "the side panel");
      await sleep(1200);
      first = false;
    } else {
      await click("Show side panel");
      await until(() => ev(`document.querySelector(".panehost")?.dataset.panel === "beside"`), 5_000, "the panel beside").catch(() => {});
      await sleep(900);
    }

    // The sidebar at its three widths, the panel beside.
    await panelShare(0.42);
    for (const [n, w] of [["min", 200], ["default", 280], ["max", 400]]) {
      await sidebarWidth(w);
      const m = await measure();
      judge(tag, `sidebar ${n} (${w})`, m, { left: true, right: true, topRight: 2, sheet: true });
      await pictures(`${tag}-2-sidebar-${n}`, m);
    }
    await sidebarWidth(280);

    // The panel at two widths.
    for (const v of [0.3, 0.5]) {
      await panelShare(v);
      const m = await measure();
      judge(tag, `panel ${v}`, m, { left: true, right: true, topRight: 2, sheet: true });
      await pictures(`${tag}-3-panel-${v}`, m);
    }
    await panelShare(0.42);

    // Halfway through a fold: the sheet keeps its corners.
    await ev(`(() => { const s = document.querySelector(".sidebar"); s.style.transition = "none"; s.style.setProperty("--sidebar-open", "0.5"); return true; })()`);
    await sleep(300);
    {
      const m = await measure();
      console.log(`${tag} mid-fold ${js(m.sheet)}`);
      if (AFTER) row(`${tag} mid-fold: the sidebar keeps the chat's four corners`, sheetLike(m.sheet), m.sheet);
      const png = await shoot(`${tag}-4-mid-fold.png`);
      await crop(png, `${tag}-4-mid-fold-sidebar-edge.png`, { x: m.sidebarRight - 36, y: 0, width: 72, height: H });
    }
    await ev(`(() => { const s = document.querySelector(".sidebar"); s.style.removeProperty("--sidebar-open"); s.style.removeProperty("transition"); return true; })()`);
    await sleep(300);

    // Folded: no gutter under the left tick.
    await fold(true);
    {
      const m = await measure();
      judge(tag, "sidebar folded", m, { noLeft: true, right: true, topRight: 2 });
      await pictures(`${tag}-5-folded`, m);
    }
    await fold(false);

    // The background picture on.
    await ev(`(async () => { await ${S}.setBackground("hubble"); document.getElementById("ground").disabled = true; return true; })()`);
    await sleep(1500);
    {
      const m = await measure();
      judge(tag, "background on", m, { left: true, right: true, topRight: 2, sheet: true });
      await pictures(`${tag}-6-background`, m);
    }
    await ev(`(async () => { await ${S}.setBackground("off"); document.getElementById("ground").disabled = false; return true; })()`);
    await sleep(800);

    // The panel full: the sheet under the trail is the panel's.
    await ev(`(async () => { const s = ${S}; const find = (n) => n.type === "leaf" ? (n.tabs ? n : null) : n.children.map(find).find(Boolean) ?? null;
      const panel = find(s.layout); if (panel) await s.focusPaneFull(panel.id); return true; })()`);
    await until(() => ev(`!!document.querySelector("#side-panel[data-full]")`), 10_000, "the panel full").catch(() => {});
    await sleep(900);
    {
      const m = await measure();
      const body = await ev(`(() => { const b = document.querySelector("#side-panel .panel-body")?.getBoundingClientRect(); return b ? +b.right.toFixed(2) : null; })()`);
      console.log(`${tag} panel full ${js({ m, body })}`);
      if (AFTER) row(`${tag} panel full: the sidebar keeps its sheet`, sheetLike(m.sheet) && near(m.sheet.gapRight, 8), m.sheet);
      await pictures(`${tag}-7-panel-full`, m);
    }
    await ev(`(async () => { await ${S}.unfocusPane(); return true; })()`);
    await sleep(900);

    // Put away: the chat's sheet under the trail.
    await click("Hide side panel");
    await until(() => ev(`document.querySelector(".panehost")?.dataset.panel !== "beside"`), 5_000, "the panel away").catch(() => {});
    await sleep(900);
    {
      const m = await measure();
      judge(tag, "panel away", m, { left: true, topRight: 2, sheet: true });
      await pictures(`${tag}-8-panel-away`, m);
    }

    // Full pages: the sidebar keeps its sheet beside them.
    for (const [n, name, open] of [[9, "library", `${S}.openDestinationPage("library-page")`], [10, "settings", `${S}.openSettingsPage()`]]) {
      await ev(`(() => { ${open}; return true; })()`);
      await until(() => ev(`!!document.querySelector(".page-overlay")`), 10_000, `the ${name} page`);
      await sleep(1300);
      const m = await measure();
      console.log(`${tag} ${name} ${js(m)}`);
      if (AFTER) row(`${tag} ${name}: the sidebar keeps its sheet, corners and gaps`, sheetLike(m.sheet) && near(m.sheet.gapRight, 8) && near(m.sheet.gapBottom, m.sheet.chatGapBottom), m.sheet);
      await pictures(`${tag}-${n}-${name}`, m);
      await ev(`(() => { ${S}.closePageOverlay(); return true; })()`);
      await until(() => ev(`!document.querySelector(".page-overlay")`), 10_000, "the page closed");
      await sleep(600);
    }
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, "failure.png"), Buffer.from(data, "base64"))).catch(() => {});
} finally {
  await app.stop();
}
