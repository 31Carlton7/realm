/**
 * Live check and captures for a space's Sessions, Skills and settings pages (12-05: "NO GLASS INPUTS
 * OR BUTTONS", and a hovered row "slightly transparent, not fully full").
 *
 *   pnpm build && node apps/desktop/scripts/space-pages-flat-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, names the space Atlas and
 * starts five stub sessions in it, one of them archived. Then, in light and dark, it opens the space's
 * page on Sessions, General, the Sessions page's Worktrees and History, and Skills, and:
 *
 *   1. The controls: the search fields, the filter button, the view pill and New session compute no
 *      backdrop filter, no gradient and no shadow.
 *   2. The Sessions toolbar: the pill, the search and New session share one height and one middle,
 *      and the toolbar starts on the rows' left edge.
 *   3. The hover: a row and New session under the pointer (forced through CDP) take a fill whose alpha
 *      is under 1, so whatever is behind them shows through.
 *
 * Captures of each page, and of the Sessions page with a row hovered, go beside results.json in
 * LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-space-pages-flat-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLES = ["Search migration", "Release notes", "Onboarding copy", "Billing export", "Docs sweep"];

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

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "space-pages-flat", inspect: true, timeoutMs: 60_000, env: { REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file, clip) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

/** Forces :hover on what the expression names, and returns how to clear it on the same node. */
let probe = 0;
async function forceHover(expr) {
  const tag = `p${++probe}`;
  const ok = await ev(`(() => { const e = ${expr}; if (!e) return false; e.setAttribute("data-hover-probe", ${JSON.stringify(tag)}); return true; })()`);
  if (!ok) throw new Error(`nothing to hover for ${expr}`);
  const { root } = await page.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-hover-probe="${tag}"]` });
  await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
  await sleep(350);
  return async () => {
    await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
    await ev(`(() => { document.querySelectorAll("[data-hover-probe]").forEach((e) => e.removeAttribute("data-hover-probe")); return true; })()`);
    await sleep(350);
  };
}

/** What a control is drawn with: its fill (or the painter's), and anything that would make it glass or raised. */
const look = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const s = getComputedStyle(e);
  return { background: s.backgroundColor, image: s.backgroundImage.slice(0, 60), fill: s.getPropertyValue("--fill").trim(), sqFill: s.getPropertyValue("--sq-fill").trim(),
    sqRing: s.getPropertyValue("--sq-ring").trim(), sqLight: s.getPropertyValue("--sq-light").trim(),
    backdrop: s.backdropFilter || "none", boxShadow: s.boxShadow }; })()`);
/** A painter's ring or light that draws nothing: unset, or a colour with no alpha. */
const clear = (c) => !c || c === "transparent" || /^rgba\(.*,\s*0\)$/.test(c);
const flat = (l) => !!l && l.backdrop === "none" && l.boxShadow === "none" && !/gradient/.test(l.image) && clear(l.sqRing) && clear(l.sqLight);
/** The alpha of the colour a hovered surface paints: its own fill, or the painter's when it paints. */
const alphaOf = (l) => {
  const painted = /paint\(/.test(l.image) ? l.sqFill : l.background;
  if (!painted || painted === "transparent") return 0;
  const slash = /\/\s*([\d.]+)\s*\)$/.exec(painted);
  if (slash) return Number(slash[1]);
  const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(painted);
  return rgba ? Number(rgba[1]) : 1;
};

const PANE = VISIBLE(".space-page-pane");
async function openTab(tab, ready) {
  await ev(`(() => { const s = ${STORE}.getState(); s.openSpacePage(s.activeSpaceId, ${JSON.stringify(tab)}); return true; })()`);
  await until(() => ev(`!!${VISIBLE(ready)}`), 20_000, `the ${tab} page`);
  await until(() => ev(`!!document.querySelector(".page-wall-host:has(> .hero-backdrop) .space-page-pane")`), 10_000, "the page's wall").catch(() => {});
  await sleep(1200);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("DOM.enable");
  await page.send("CSS.enable");
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  // CI's runners have Reduce Transparency on, which makes every ground solid; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });

  // Five stub sessions in Atlas, named, and the last one archived so the pill counts both views.
  const made = await ev(`(async () => { const st = ${STORE}; const sid = st.getState().activeSpaceId; const titles = ${JSON.stringify(TITLES)}; const ids = [];
    for (const title of titles) {
      const before = new Set(st.getState().items.map((i) => i.id));
      await st.getState().newSessionInstant(null, undefined, sid);
      const item = st.getState().items.find((i) => !before.has(i.id) && i.kind === "session");
      if (item) { await st.getState().updateItem({ id: item.id, title }); ids.push(item.id); }
    }
    if (ids.length) await st.getState().archiveItem(ids[ids.length - 1], true);
    return ids.length; })()`);
  row("five stub sessions were made in Atlas", made === TITLES.length, { made });
  // A picture behind the pages, as on the owner's Mac: over a wall the fills go solid, which is where a
  // hover on them stopped reading as a tint.
  await ev(`(async () => { await ${STORE}.getState().setBackground("hubble"); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);

    // ── Sessions ──
    await openTab("sessions", ".space-sessions-toolbar");
    await ev(`(() => { document.activeElement?.blur?.(); return true; })()`);
    await shot(`${mode}-sessions.png`, await rectOf(PANE));
    await shot(`${mode}-sessions-window.png`);
    row(`${mode}: the page stands on the space's wall`, await ev(`!!document.querySelector(".page-wall-host:has(> .hero-backdrop) .space-page-pane")`), {});

    const bar = await ev(`(() => { const t = ${VISIBLE(".space-sessions-toolbar")}; const box = (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), h: Math.round(r.height), mid: Math.round(r.y + r.height / 2) }; };
      const seg = t.querySelector(".seg"), search = t.querySelector(".space-sessions-search"), add = t.querySelector(".space-sessions-new"), first = document.querySelector(".space-sessions-row");
      return { seg: box(seg), search: box(search), add: box(add), toolbar: box(t), firstRow: first ? box(first) : null }; })()`);
    row(`${mode}: the pill, the search and New session share one height and one middle`,
      bar.seg.h === bar.search.h && bar.search.h === bar.add.h && bar.seg.mid === bar.search.mid && bar.search.mid === bar.add.mid, bar);
    row(`${mode}: the toolbar starts on the rows' left edge`, !!bar.firstRow && bar.toolbar.x === bar.firstRow.x && bar.seg.x === bar.firstRow.x, bar);

    for (const [name, expr] of [["the search", VISIBLE(".space-sessions-search")], ["New session", VISIBLE(".space-sessions-new")],
      ["the view pill", VISIBLE(".space-sessions-toolbar .seg")], ["the chosen segment", VISIBLE(".space-sessions-toolbar .seg-opt[data-selected]")]]) {
      const l = await look(expr);
      row(`${mode}: ${name} is flat (no blur, sheen, ring or shadow)`, flat(l), l);
    }

    // A row under the pointer.
    const clearRow = await forceHover(`[...document.querySelectorAll(".space-sessions-row")].find((r) => r.textContent.includes("Release notes"))`);
    const hoveredRow = await look(`document.querySelector("[data-hover-probe]")`);
    await shot(`${mode}-sessions-hover.png`, await rectOf(PANE));
    row(`${mode}: a hovered row is a see-through tint (alpha under 1)`, (alphaOf(hoveredRow) ?? 1) < 1 && hoveredRow.boxShadow === "none", { ...hoveredRow, alpha: alphaOf(hoveredRow) });
    await clearRow();

    // New session under the pointer.
    const clearAdd = await forceHover(VISIBLE(".space-sessions-new"));
    const hoveredAdd = await look(`document.querySelector("[data-hover-probe]")`);
    await shot(`${mode}-sessions-new-hover.png`, await rectOf(VISIBLE(".space-sessions-toolbar")));
    row(`${mode}: a hovered New session is a see-through tint and stays flat`, flat(hoveredAdd) && (alphaOf(hoveredAdd) ?? 1) < 1, { ...hoveredAdd, alpha: alphaOf(hoveredAdd) });
    await clearAdd();

    // ── The Sessions page's Worktrees and History ──
    await openTab("worktrees", ".space-merged-section");
    await shot(`${mode}-session-settings.png`, await rectOf(PANE));

    // ── General (the space's settings) ──
    await openTab("general", ".space-general");
    await shot(`${mode}-space-settings.png`, await rectOf(PANE));
    for (const [name, expr] of [["Delete space…", `[...document.querySelectorAll(".space-general .sf-btn")].find((b) => b.textContent.includes("Delete space"))`],
      ["the Profile button", VISIBLE(".space-general .space-select")]]) {
      const l = await look(expr);
      row(`${mode}: ${name} is flat`, flat(l), l);
    }

    // ── Skills ──
    await openTab("skills", ".space-skills");
    await until(() => ev(`!document.querySelector(".space-skills .sf-lede-note")?.textContent?.includes("Loading")`), 15_000, "the skills list").catch(() => {});
    await shot(`${mode}-skills.png`, await rectOf(PANE));
    for (const [name, expr] of [["the skills search", VISIBLE(".space-skills .sf-search-field")], ["the filter button", VISIBLE(".space-skills .sf-search-action")]]) {
      const l = await look(expr);
      row(`${mode}: ${name} is flat`, flat(l), l);
    }
    const clearSearch = await forceHover(VISIBLE(".space-skills .sf-search-field"));
    const hoveredSearch = await look(`document.querySelector("[data-hover-probe]")`);
    row(`${mode}: a hovered skills search is a see-through tint`, (alphaOf(hoveredSearch) ?? 1) < 1 && flat(hoveredSearch), { ...hoveredSearch, alpha: alphaOf(hoveredSearch) });
    await clearSearch();
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
