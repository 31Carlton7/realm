/**
 * Live check and captures for the floating chat pane (12-24): the panes' sheet with the pane corner on all
 * four corners, the frame's line, and the 8 pt gap below it and at the window's right edge when no
 * floating panel is beside it. Also the chat's ⋯ beside "Hide session" with the side panel put away.
 *
 *   pnpm build && node apps/desktop/scripts/floating-chat-live.mjs
 *
 * Boots the built app on a scratch home with the scripted agent. In Rosé Pine dark and One light it
 * captures at 2x: the session with Documents in the side panel, the panel put away with the chat's pane
 * menu open, the panel full, the sidebar folded, the Library, Settings, a split, and the background
 * picture at the sheet's bottom corners, with crops of those corners. It prints the sheet's gaps and
 * corners, where the ⋯ and "Hide session" sit, and `--pane-view-radius` read through a panel drag.
 *
 * On a build without the sheet (`.main::after` draws nothing) it only prints (LIVE_TAG=before forces
 * that). Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-floating-chat-live");
let TAG = process.env.LIVE_TAG ?? "after";
let AFTER = TAG !== "before";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && AFTER) process.exitCode = 1;
  console.log(`${pass ? "PASS" : AFTER ? "FAIL" : "SEEN"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

const S2 = 2;
let W = 1280, H = 760;
const app = await launchLiveApp({
  name: "floating-chat", inspect: true, timeoutMs: 60_000,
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
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom } : null; })()`);

async function shoot(file) {
  await sleep(400);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: W, height: H, scale: S2 } });
  if (file) fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  return data;
}
const crop = (png, file, r) => ev(`(async () => { const i = new Image(); i.src = "data:image/png;base64," + ${js(png)}; await i.decode();
  const r = ${js(r)}, k = ${S2}, cv = document.createElement("canvas"); cv.width = r.width * k; cv.height = r.height * k;
  cv.getContext("2d").drawImage(i, r.x * k, r.y * k, r.width * k, r.height * k, 0, 0, cv.width, cv.height); return cv.toDataURL("image/png").split(",")[1]; })()`)
  .then((b) => fs.writeFileSync(path.join(OUT, file), Buffer.from(b, "base64")));

/** The sheet as drawn: `.main::after`'s box against the window, its corners, and the line's colour. */
const sheet = () => ev(`(() => {
  const m = document.querySelector(".main"), r = m.getBoundingClientRect(), a = getComputedStyle(m, "::after");
  const px = (v) => parseFloat(v) || 0;
  return { drawn: a.content !== "none" && a.display !== "none",
    gapRight: +(innerWidth - (r.right - px(a.right))).toFixed(2), gapBottom: +(innerHeight - (r.bottom - px(a.bottom))).toFixed(2),
    radius: [a.borderTopLeftRadius, a.borderTopRightRadius, a.borderBottomRightRadius, a.borderBottomLeftRadius], shape: a.getPropertyValue("corner-shape"),
    viewMain: (() => { const v = document.querySelector(".panehost > .view-main"); if (!v) return null; const cs = getComputedStyle(v), b = v.getBoundingClientRect();
      return { bottomGap: +(innerHeight - b.bottom).toFixed(2), rightGap: +(innerWidth - b.right).toFixed(2), radius: [cs.borderBottomRightRadius, cs.borderBottomLeftRadius], overflow: cs.overflowY, viewRadius: cs.getPropertyValue("--pane-view-radius") }; })() };
})()`);
const corners = async (png, tag) => {
  const s = await rectOf(`document.querySelector(".main")`);
  const sh = await sheet();
  const right = W - sh.gapRight, bottom = H - sh.gapBottom;
  await crop(png, `${tag}-corner-bottom-left.png`, { x: s.x - 10, y: bottom - 36, width: 48, height: 48 });
  await crop(png, `${tag}-corner-bottom-right.png`, { x: right - 38, y: bottom - 36, width: 48, height: 48 });
  return sh;
};
const look = async (l) => {
  await ev(`(async () => { const s = ${S}; await s.setThemeName(${js(l.mode)}, ${js(l.theme)}); await s.setThemePref(${js(l.mode)}); return true; })()`);
  await until(() => ev(`document.documentElement.dataset.mode === ${js(l.mode)}`), 10_000, l.name);
  await sleep(600);
};
const panelPlace = () => ev(`document.querySelector(".panehost")?.dataset.panel ?? null`);
const click = (label) => ev(`(() => { const b = document.querySelector('[aria-label=${js(label)}]'); b?.click(); return !!b; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`(() => { ${WIN}.setContentSize(${W}, ${H}); return true; })()`);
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
  if (!(await sheet()).drawn) { TAG = "before"; AFTER = false; }
  console.log(`tag ${TAG}`);
  await openSideTool(page, null, "Documents");
  await until(() => rectOf(`document.querySelector("#side-panel")`), 15_000, "the side panel");
  await sleep(1200);

  for (const l of [{ name: "dark", mode: "dark", theme: "rosepine" }, { name: "light", mode: "light", theme: "one" }]) {
    await look(l);
    const tag = `${TAG}-${l.name}`;

    // 1. Documents beside the chat.
    await ev(`(() => { ${S}.resizePanel(0.42, { commit: false }); return true; })()`);
    await sleep(600);
    let png = await shoot(`${tag}-1-panel-open.png`);
    let sh = await corners(png, `${tag}-1-panel-open`);
    console.log(`${tag} panel open ${js(sh)}`);
    if (AFTER) row(`${tag}: beside the panel the chat's sheet has four corners and the gap below`, sh.radius.every((r) => r === "13.68px") && Math.abs(sh.gapBottom - 8) <= 0.5 && sh.viewMain?.bottomGap === 8, sh);

    // --pane-view-radius through a drag of the panel's edge: it must hold still.
    const radii = new Set();
    for (const v of [0.3, 0.36, 0.44, 0.5, 0.42]) {
      await ev(`(() => { ${S}.resizePanel(${v}, { commit: false }); return true; })()`);
      await sleep(120);
      radii.add(await ev(`getComputedStyle(document.querySelector("#side-panel .panel-body") ?? document.body).getPropertyValue("--pane-view-radius") + " / " + getComputedStyle(document.querySelector(".panehost > .view-main")).getPropertyValue("--pane-view-radius")`));
    }
    console.log(`${tag} --pane-view-radius through a drag (panel / main) ${js([...radii])}`);
    if (AFTER) row(`${tag}: --pane-view-radius does not change while the panel is dragged`, radii.size === 1, [...radii]);

    // 2. Put away, with the chat's pane menu open beside "Hide session".
    await click("Hide side panel");
    await until(async () => (await panelPlace()) !== "beside", 5_000, "the panel away");
    await sleep(900);
    const where = await ev(`(() => { const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: +b.x.toFixed(1), right: +b.right.toFixed(1) }; };
      const menu = document.querySelector('.view-main .panel[data-top-right] [aria-label^="Pane menu for"]');
      return { menu: r(menu), hide: r(document.querySelector('.window-trail [aria-label="Hide session"]')), show: r(document.querySelector('.window-trail [aria-label="Show side panel"]')),
        trail: document.querySelector(".app").dataset.trail ?? null }; })()`);
    console.log(`${tag} put away: ${js(where)}`);
    if (AFTER) row(`${tag}: put away, the chat's ⋯ ends left of "Hide session"`, !!where.menu && !!where.hide && where.menu.right <= where.hide.x, where);
    await ev(`(() => { document.querySelector('.view-main .panel[data-top-right] [aria-label^="Pane menu for"]')?.click(); return true; })()`);
    await sleep(500);
    png = await shoot(`${tag}-2-put-away-menu.png`);
    await crop(png, `${tag}-2-put-away-menu-top-right.png`, { x: W - 260, y: 0, width: 260, height: 160 });
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(400);
    sh = await sheet();
    console.log(`${tag} put away sheet ${js(sh)}`);
    if (AFTER) row(`${tag}: put away, the sheet keeps the gap at the window's right and below`, Math.abs(sh.gapRight - 8) <= 0.5 && Math.abs(sh.gapBottom - 8) <= 0.5 && sh.viewMain?.rightGap === 8, sh);

    // 8. The background picture at the sheet's bottom corners.
    await ev(`(async () => { await ${S}.setBackground("hubble"); document.getElementById("ground").disabled = true; return true; })()`);
    await sleep(1800);
    png = await shoot(`${tag}-8-picture.png`);
    sh = await corners(png, `${tag}-8-picture`);
    if (AFTER) row(`${tag}: the panes' place clips the picture to the sheet's bottom corners`, sh.viewMain?.radius.every((r) => r === "13.68px") && sh.viewMain.overflow === "clip", sh.viewMain);
    await ev(`(async () => { await ${S}.setBackground("off"); document.getElementById("ground").disabled = false; return true; })()`);
    await sleep(800);

    // 7. A split, side by side.
    await ev(`(async () => { await ${S}.splitNewSession("row"); return true; })()`);
    await sleep(1500);
    png = await shoot(`${tag}-7-split.png`);
    await corners(png, `${tag}-7-split`);
    await ev(`(async () => { await ${S}.closeInPane(); return true; })()`);
    await sleep(900);

    // 3. The panel full.
    await click("Show side panel");
    await sleep(900);
    await ev(`(async () => { const s = ${S}; const find = (n) => n.type === "leaf" ? (n.tabs ? n : null) : n.children.map(find).find(Boolean) ?? null;
      const panel = find(s.layout); if (panel) await s.focusPaneFull(panel.id); return true; })()`);
    await until(() => ev(`!!document.querySelector("#side-panel[data-full]")`), 10_000, "the panel full").catch(() => {});
    await sleep(900);
    png = await shoot(`${tag}-3-panel-full.png`);
    sh = await corners(png, `${tag}-3-panel-full`);
    console.log(`${tag} full ${js(sh)}`);
    if (AFTER) row(`${tag}: full, the panel is the sheet, with the gap right and below`, Math.abs(sh.gapRight - 8) <= 0.5 && Math.abs(sh.gapBottom - 8) <= 0.5, sh);
    await ev(`(async () => { await ${S}.unfocusPane(); return true; })()`);
    await sleep(900);

    // 4. The sidebar folded, panel beside.
    await ev(`(async () => { await ${S}.toggleSidebar(); return true; })()`);
    await until(() => ev(`document.querySelector(".app").hasAttribute("data-sidebar-folded")`), 5_000, "the sidebar folded").catch(() => {});
    await sleep(900);
    png = await shoot(`${tag}-4-sidebar-folded.png`);
    await corners(png, `${tag}-4-sidebar-folded`);
    await crop(png, `${tag}-4-sidebar-folded-top-left.png`, { x: 30, y: 20, width: 80, height: 80 });
    await ev(`(async () => { await ${S}.toggleSidebar(); return true; })()`);
    await sleep(900);

    // 5 and 6. The Library and Settings over the split: the sheet runs to the window's gap, with no line where the chat ended.
    for (const [n, name, open] of [[5, "library", `${S}.openDestinationPage("library-page")`], [6, "settings", `${S}.openSettingsPage()`]]) {
      await ev(`(() => { ${open}; return true; })()`);
      await until(() => ev(`!!document.querySelector(".page-overlay")`), 10_000, `the ${name} page`);
      await sleep(1300);
      png = await shoot(`${tag}-${n}-${name}.png`);
      sh = await corners(png, `${tag}-${n}-${name}`);
      const wall = await ev(`(() => { const w = document.querySelector(".page-overlay .page-wall-host"); if (!w) return null; const cs = getComputedStyle(w);
        return [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius, cs.overflowY]; })()`);
      console.log(`${tag} ${name} ${js({ sh, wall })}`);
      if (AFTER) row(`${tag}: the ${name} page is the sheet, to the window's gap, its wall clipped on four corners`, Math.abs(sh.gapRight - 8) <= 0.5 && Math.abs(sh.gapBottom - 8) <= 0.5 && wall?.slice(0, 4).every((r) => r === "13.68px"), { sh, wall });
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
