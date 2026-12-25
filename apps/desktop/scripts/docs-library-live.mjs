/**
 * Live check for the documents pane's Library home (run with: node apps/desktop/scripts/docs-library-live.mjs,
 * after `pnpm build`). Everything here is layout, which jsdom does not have:
 *
 *   1. The list and the grid scroll inside the pane, rather than growing to their content.
 *   2. A folder opens in the pane, with Back, Forward and a crumb, and never in the Finder.
 *   3. The bar is one row at the side pane's width, and the search a compact field.
 *   4. While a list is on the way the pane shows the blue mark with a white glow crossing it.
 *      (The CI runner asks for reduced motion, which drops both glows, so the run turns Realm's own
 *      Reduce motion setting off.)
 *
 * `shell.showItemInFolder` and `shell.openPath` are replaced with recorders over main's inspector, so
 * a folder handed to the Finder shows up as a failure rather than as a Finder window. Nothing is sent
 * to any agent. Quiet window, scratch REALM_HOME and HOME, free ports. LIVE_SHOTS names where the
 * screenshots go; LIVE_TAG prefixes their names (so a run on the old build can sit beside this one).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const SHOTS = process.env.LIVE_SHOTS ?? process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-docs-library-shots");
const TAG = process.env.LIVE_TAG ?? "after";
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;

// A run on the old build is there for its shots: its FAIL rows are the "before", not a broken run.
const check = (name, cond, detail) => {
  if (!cond && TAG !== "before") process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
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

const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-docs-library-home-"));
// HOME is a scratch one too, so nothing of the real ~/.claude reaches a shot.
const app = await launchLiveApp({ name: "docs-library", inspect: true, args: UNTHROTTLED, env: { REALM_HTML_MENUS: "1", HOME: scratchHome } });
const page = app.page;
try {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.main.eval(`(() => { const { shell } = require("electron"); globalThis.__handed = [];
    shell.showItemInFolder = (p) => { globalThis.__handed.push(p); }; shell.openPath = async (p) => { globalThis.__handed.push(p); return ""; }; return true; })()`);
  const handed = () => app.main.eval("globalThis.__handed.splice(0)");

  await setupLiveSpace(page, "notes");
  await page.eval(`window.realm.motion.set("off")`);
  await until(() => page.eval(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "motion on");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.eval(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});

  // A checkout long enough to scroll at the top, and one folder long enough to scroll inside.
  const folder = space.folderPath;
  for (let w = 1; w <= 24; w++) {
    const dir = path.join(folder, `week ${String(w).padStart(2, "0")}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "notes.md"), `# Week ${w}\n`);
  }
  fs.mkdirSync(path.join(folder, "readings", "archive"), { recursive: true });
  for (let i = 1; i <= 40; i++) fs.writeFileSync(path.join(folder, "readings", `reading ${String(i).padStart(2, "0")}.md`), `# Reading ${i}\n`);
  fs.writeFileSync(path.join(folder, "readings", "archive", "old.md"), "# Old\n");
  // And files in the Library itself, so the home is a Library with things in it rather than its welcome.
  const added = path.join(scratchHome, "added");
  fs.mkdirSync(added);
  const picked = ["brief.md", "budget.csv", "kickoff notes.md", "roadmap.md", "research summary.md", "launch plan.md"].map((name) => {
    fs.writeFileSync(path.join(added, name), `# ${name}\n`);
    return path.join(added, name);
  });
  const profile = (await api.call("profiles.list", {}))[0];
  await api.call("library.add", { profileId: profile.id, paths: picked });

  const theme = async (face) => {
    await page.eval(`(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${process.platform === "darwin" ? "metaKey" : "ctrlKey"}: true, bubbles: true })); return true; })()`);
    await until(() => page.eval(`!!document.querySelector(".palette input")`), 5000, "the palette");
    const label = `Theme: ${face[0].toUpperCase()}${face.slice(1)}`;
    await page.eval(`(() => { const input = document.querySelector(".palette input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(label)});
      input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await until(() => page.eval(`(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${JSON.stringify(label)});
      if (!hit) return null; hit.click(); return true; })()`), 3000, `palette row ${label}`);
    await sleep(600);
  };
  const shoot = async (name, selector = null) => {
    const box = selector && await page.eval(`(() => { const r = ${PANE}?.closest('.panel')?.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect() ?? ${PANE}?.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
      return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null; })()`);
    const file = path.join(SHOTS, `${TAG}-${name}.png`);
    await app.screenshot(file, box ?? undefined);
    console.log("SHOT", file);
  };
  const scrollerState = () => page.eval(`(() => { const s = ${PANE}?.querySelector('.docs-home-scroll'); if (!s) return null;
    const pane = ${PANE}.getBoundingClientRect(); const r = s.getBoundingClientRect();
    s.scrollTop = 0; s.scrollTop = 400;
    return { clientHeight: s.clientHeight, scrollHeight: s.scrollHeight, scrolledTo: s.scrollTop, bottomInsidePane: Math.round(r.bottom) <= Math.round(pane.bottom) }; })()`);
  const setView = (v) => page.eval(`(() => { const b = ${PANE}?.querySelector('.library-view button[aria-label=${JSON.stringify(v === "grid" ? "Grid" : "List")}]'); b?.click(); return !!b; })()`);
  const click = (label) => page.eval(`(() => { const b = [...(${PANE}?.querySelectorAll('button') ?? [])].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)} || x.textContent.trim() === ${JSON.stringify(label)}); if (!b || b.disabled) return false; b.click(); return true; })()`);
  const crumb = () => page.eval(`[...(${PANE}?.querySelectorAll('.lib-crumb .seg') ?? [])].map((n) => n.textContent)`);
  const barRows = () => page.eval(`(() => { const bar = ${PANE}?.querySelector('.lib-bar'); if (!bar) return null;
    const kids = [...bar.children].filter((k) => k.getBoundingClientRect().width > 0);
    const tops = new Set(kids.map((k) => Math.round(k.getBoundingClientRect().top + k.getBoundingClientRect().height / 2)));
    const field = bar.querySelector('.search-glass')?.getBoundingClientRect();
    const crumbCut = [...bar.querySelectorAll('.lib-crumb .seg')].filter((s) => s.scrollWidth > s.clientWidth).map((s) => s.textContent);
    const input = bar.querySelector('.search-glass input');
    let wordCut = false;
    if (input && getComputedStyle(input, '::placeholder').color !== 'rgba(0, 0, 0, 0)') {
      const pen = document.createElement('canvas').getContext('2d'); pen.font = getComputedStyle(input).font;
      wordCut = pen.measureText(input.placeholder).width > input.clientWidth;
    }
    return { rows: tops.size, overflow: bar.scrollWidth - bar.clientWidth, crumbCut, wordCut, paneWidth: Math.round(${PANE}.getBoundingClientRect().width), barHeight: Math.round(bar.getBoundingClientRect().height), searchWidth: field ? Math.round(field.width) : null }; })()`);

  await openSideTool(page, null, "Documents");
  await until(() => page.eval(`!!${PANE}?.querySelector('.docs-home .lib-bar')`), 20_000, "the Library home");
  await until(() => page.eval(`!!${PANE}?.querySelector('section[aria-label=Folders]')`), 20_000, "the folders");
  await sleep(600);

  for (const face of ["dark", "light"]) {
    await theme(face);
    await setView("list");
    await sleep(300);
    await page.eval(`(() => { const s = ${PANE}?.querySelector('.docs-home-scroll'); if (s) s.scrollTop = 0; return true; })()`);
    await shoot(`home-${face}`, ".docs-home");
  }
  await theme("dark");

  for (const view of ["list", "grid"]) {
    await setView(view);
    await sleep(500);
    const s = await scrollerState();
    check(`the home's ${view} scrolls inside the pane`, s && s.scrollHeight > s.clientHeight && s.scrolledTo > 0 && s.bottomInsidePane, s);
    await shoot(`home-${view}-scrolled-dark`, ".docs-home");
  }
  await setView("list");
  const wholeBar = (b) => b?.rows === 1 && b.overflow <= 0 && b.crumbCut.length === 0 && !b.wordCut;
  check("the bar is one row at the side pane's width, with nothing cut off", wholeBar(await barRows()), await barRows());

  // Narrower: the bar just over 480px, still one row, and under it, where the search takes a row of
  // its own.
  for (const width of [500, 440]) {
    await page.eval(`(() => { ${PANE}.querySelector('.docs-home').style.maxWidth = '${width}px'; return true; })()`);
    await sleep(500);
    console.log("bar at pane", width, JSON.stringify(await barRows()));
    for (const face of ["dark", "light"]) { await theme(face); await shoot(`bar-${width}-${face}`, ".lib-bar"); }
    await theme("dark");
  }
  await page.eval(`(() => { ${PANE}.querySelector('.docs-home').style.maxWidth = ''; return true; })()`);

  // The boot mark, set over the pane and frozen mid-sweep: its markup is the built index.html's own, so a
  // run on the old build shoots the old sweep.
  const built = fs.readFileSync(path.join(repoRoot, "apps/desktop/out/renderer/index.html"), "utf8");
  const bootOf = (html) => ({ style: html.slice(html.indexOf("<style>") + 7, html.indexOf("</style>")), svg: html.slice(html.indexOf('<svg class="boot-mark"'), html.indexOf("</svg>", html.indexOf('<svg class="boot-mark"')) + 6) });
  for (const [name, html] of [[`${TAG}-boot`, built]]) {
    const { style, svg } = bootOf(html);
    for (const face of ["dark", "light"]) {
      await theme(face);
      await page.eval(`(() => { document.getElementById('live-boot')?.remove();
        const host = document.createElement('div'); host.id = 'live-boot';
        host.style.cssText = 'position:fixed;left:40px;top:40px;width:160px;height:160px;display:grid;place-items:center;z-index:2147483647;background:var(--page)';
        const scoped = ${JSON.stringify(style)}.replace(/#boot\\b[^{]*\\{[^}]*\\}/g, '').replace(/@keyframes boot-(in|out)[^}]*\\}[^}]*\\}/g, '');
        host.innerHTML = '<style>' + scoped + '</style>' + ${JSON.stringify(svg)};
        document.body.appendChild(host);
        const s = host.querySelector('.boot-shine'); s.style.animationPlayState = 'paused'; s.style.animationDelay = '-0.7s';
        return true; })()`);
      await sleep(150);
      await app.screenshot(path.join(SHOTS, `${name}-${face}.png`), { x: 40, y: 40, width: 160, height: 160, scale: 2 });
      console.log("SHOT", path.join(SHOTS, `${name}-${face}.png`));
    }
  }
  await page.eval(`document.getElementById('live-boot')?.remove()`);
  await theme("dark");

  // A folder opens here.
  const opened = await click("readings");
  await sleep(800);
  check("clicking a folder opens it in the pane", opened && (await crumb()).join("/") === "Library/readings", await crumb());
  check("nothing was handed to the Finder", (await handed()).length === 0);
  for (const view of ["list", "grid"]) {
    await setView(view);
    await sleep(500);
    const s = await scrollerState();
    check(`a folder's ${view} scrolls inside the pane`, s && s.scrollHeight > s.clientHeight && s.scrolledTo > 0 && s.bottomInsidePane, s);
  }
  await setView("list");
  check("a folder's bar is one row with its whole crumb", wholeBar(await barRows()), await barRows());
  for (const face of ["dark", "light"]) {
    await theme(face);
    await page.eval(`(() => { const s = ${PANE}?.querySelector('.docs-home-scroll'); if (s) s.scrollTop = 0; return true; })()`);
    await sleep(300);
    await shoot(`folder-${face}`, ".docs-home");
  }
  await theme("dark");
  await click("archive");
  await sleep(700);
  check("a folder inside it opens too", (await crumb()).join("/") === "Library/readings/archive", await crumb());
  const nested = await barRows();
  check("a deeper folder's bar stays one row, the folder shown still whole", nested?.rows === 1 && nested.overflow <= 0 && !nested.crumbCut.includes("archive"), nested);
  await shoot("folder-nested-dark", ".docs-home");
  await click("Back");
  await sleep(700);
  check("Back goes to the folder before", (await crumb()).join("/") === "Library/readings", await crumb());
  await click("Forward");
  await sleep(700);
  check("Forward comes back", (await crumb()).join("/") === "Library/readings/archive", await crumb());
  await click("Library");
  await sleep(700);
  check("the crumb's Library goes home", (await crumb()).join("/") === "Library" && await page.eval(`!!${PANE}?.querySelector('section[aria-label=Folders]')`), await crumb());

  // The loading state: every list request held back until the frames are taken, then a folder opened.
  await page.eval(`(() => { const send = WebSocket.prototype.send; const held = [];
    WebSocket.prototype.send = function (data) { if (typeof data === "string" && data.includes('"documents.list"')) { held.push([this, data]); return; } return send.call(this, data); };
    globalThis.__release = () => { WebSocket.prototype.send = send; for (const [ws, data] of held.splice(0)) send.call(ws, data); return true; };
    return true; })()`);
  await click("week 01");
  const loading = await until(() => page.eval(`!!${PANE}?.querySelector('.loading-mark')`), 3000, "the loading mark").catch(() => false);
  await sleep(700);
  const mark = loading ? await page.eval(`(() => { const m = ${PANE}.querySelector('.loading-mark'); const svg = m.querySelector('svg').getBoundingClientRect(); const home = ${PANE}.querySelector('.docs-home').getBoundingClientRect();
    return { opacity: getComputedStyle(m).opacity, centredX: Math.abs((svg.left + svg.right) / 2 - (home.left + home.right) / 2) < 2, width: Math.round(svg.width), faces: m.querySelectorAll('path[fill]').length,
      shineFill: getComputedStyle(m.querySelector('.loading-mark-shine')).fill, animation: getComputedStyle(m.querySelector('.loading-mark-shine')).animationName }; })()`) : null;
  check("the loading mark is the three-plane mark, centred, with the sweep running", mark?.faces === 3 && mark.centredX && mark.animation === "loading-mark-sweep" && Number(mark.opacity) > 0.9, mark);
  const waiting = await barRows();
  check("the bar of a folder on its way has nothing cut off", wholeBar(waiting), waiting);
  // The pane while it waits, then frames of the sweep frozen at points along it, for the eye.
  for (const face of ["dark", "light"]) {
    await theme(face);
    await shoot(`loading-pane-${face}`, ".docs-home");
    for (const at of loading ? [0.35, 0.5, 0.65] : []) {
      await page.eval(`(() => { const s = ${PANE}.querySelector('.loading-mark-shine'); s.style.animationPlayState = 'paused'; s.style.animationDelay = '-${(1.4 * at).toFixed(2)}s'; return true; })()`);
      await sleep(100);
      await shoot(`loading-${face}-${Math.round(at * 100)}`, ".loading-mark svg");
    }
  }
  await page.eval(`globalThis.__release()`);

} catch (e) {
  console.error("FAIL", e.stack ?? e.message);
  process.exitCode = 1;
  await app.screenshot(path.join(SHOTS, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratchHome, { recursive: true, force: true });
}
