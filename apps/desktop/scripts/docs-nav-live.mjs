/**
 * Live check for the documents pane's one Back and Forward and the open file's crumb (run with:
 * node apps/desktop/scripts/docs-nav-live.mjs, after `pnpm build`).
 *
 *   1. Home → a folder → a file in it → a second, deeper file; then Back three times and Forward once,
 *      with what the pane shows and the buttons' disabled state read at every step.
 *   2. The deep file's crumb: "Library", "…" folding all but the file's own folder (its menu lists
 *      them), a click on a folder opening it in the home as a stop Back returns from, and "Library"
 *      opening the home's top. The home's crumb in that deep folder folds the same way, nothing cut.
 *   3. ⌘[ and ⌘] from the pane walk the same history; inside the code editor ⌘] indents instead.
 *   4. The top bar and head shot at each step in dark and light, and the walk filmed in each face from
 *      CDP screencast frames, cropped to the pane, into an mp4 (LIVE_OUT/clips).
 *
 * On a build without the pane's Back and Forward (main, for the "before" shots) the walk is shot as far
 * as it goes and the rows that need the new controls do not fail the run. Quiet window, scratch
 * REALM_HOME and HOME, the scripted agent, free ports.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-docs-nav");
const SHOTS = process.env.LIVE_SHOT_DIR ?? path.join(OUT, "shots");
const PANE = `[...document.querySelectorAll('.documents-pane')].find((p) => p.getBoundingClientRect().width > 0)`;
let TAG = "after";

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

const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-docs-nav-home-"));
const app = await launchLiveApp({ name: "docs-nav", inspect: true, args: UNTHROTTLED, env: { REALM_HTML_MENUS: "1", HOME: scratchHome } });
const page = app.page;
try {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "course");
  await page.eval(`window.realm.motion.set("off")`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.eval(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const session = (await api.call("sessions.listAllFull", {}))[0];
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" }).catch(() => {});

  const root = space.folderPath;
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  write("lectures/intro.md", "# Intro\n\nWhat the course covers, week by week.\n");
  write("lectures/demo.ts", "export const greet = (name: string) => `hi ${name}`;\nconsole.log(greet(\"there\"));\n");
  write("lectures/2024/fall/week 3/notes.md", "# Week 3\n\nNotes from the third week.\n");
  const DEEP = "lectures/2024/fall/week 3/notes.md";

  const theme = async (face) => {
    await page.eval(`(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
    await until(() => page.eval(`!!document.querySelector(".palette input")`), 5000, "the palette");
    const label = `Theme: ${face[0].toUpperCase()}${face.slice(1)}`;
    await page.eval(`(() => { const input = document.querySelector(".palette input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(label)});
      input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await until(() => page.eval(`(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${JSON.stringify(label)});
      if (!hit) return null; hit.click(); return true; })()`), 3000, `palette row ${label}`);
    await sleep(600);
  };
  /** The pane's top bar and head, and a little of what is under them. */
  const barBox = () => page.eval(`(() => { const p = ${PANE}; if (!p) return null; const r = p.getBoundingClientRect();
    const head = p.querySelector('.documents-head') ?? p.querySelector('.lib-bar'); const top = p.querySelector('.documents-topbar') ?? p;
    const t = top.getBoundingClientRect().top; const b = head ? head.getBoundingClientRect().bottom + 24 : t + 140;
    return { x: r.left, y: t, width: r.width, height: b - t }; })()`);
  const shoot = async (name) => {
    const box = await barBox();
    for (const face of ["dark", "light"]) {
      await theme(face);
      const file = path.join(SHOTS, `${TAG}-${name}-${face}.png`);
      await app.screenshot(file, box ?? undefined);
      console.log("SHOT", file);
    }
    await theme("dark");
  };
  const state = () => page.eval(`(() => { const p = ${PANE}; if (!p) return null;
    const btn = (n) => p.querySelector('.documents-nav button[aria-label=' + n + ']');
    return {
      file: p.querySelector('.documents-head .documents-name')?.textContent ?? null,
      home: [...p.querySelectorAll('.docs-home .lib-crumb .seg')].map((n) => n.textContent),
      crumb: [...p.querySelectorAll('.documents-crumb .seg')].map((n) => n.textContent),
      back: btn('Back') ? !btn('Back').disabled : null, forward: btn('Forward') ? !btn('Forward').disabled : null,
      backs: p.querySelectorAll('button[aria-label=Back]').length,
    }; })()`);
  const showing = (want) => until(async () => {
    const s = await state();
    return s && (want.file !== undefined ? s.file === want.file : s.file === null && s.home.join("/") === want.home) ? s : null;
  }, 8000, JSON.stringify(want)).catch(async () => null);
  const press = (label) => page.eval(`(() => { const b = ${PANE}?.querySelector('.documents-nav button[aria-label=${JSON.stringify(label)}]'); if (!b || b.disabled) return false; b.click(); return true; })()`);
  const openFolder = (name) => page.eval(`(() => { const b = ${PANE}?.querySelector('.docs-home .library-open[aria-label=${JSON.stringify(name)}]'); if (!b) return false; b.click(); return true; })()`);
  const openRow = (name) => page.eval(`(() => { const b = [...(${PANE}?.querySelectorAll('.docs-home .library-open') ?? [])].find((x) => x.closest('[data-entry]')?.querySelector('.nm')?.textContent === ${JSON.stringify(name)}); if (!b) return false; b.click(); return true; })()`);
  const goHome = () => page.eval(`(() => { const b = ${PANE}?.querySelector('.documents-home-tab button'); if (!b) return false; b.click(); return true; })()`);
  const showLibrary = () => page.eval(`(() => { const r = [...(${PANE}?.querySelectorAll('[role=radio]') ?? [])].find((x) => /^Library/.test(x.getAttribute('aria-label') ?? x.textContent)); r?.click(); return !!r; })()`);
  /** A real ⌘ chord through CDP, with the keyboard in `selector` (in the pane), or on the pane itself.
   *  What reached the window, and where the keyboard was, are logged with it. */
  await page.eval(`(() => { globalThis.__keys = []; window.addEventListener("keydown", (e) => {
    if (e.key === "[" || e.key === "]") __keys.push({ key: e.key, code: e.code, meta: e.metaKey, prevented: e.defaultPrevented, target: e.target?.className?.toString?.() ?? e.target?.nodeName });
  }); return true; })()`);
  const chord = async (key, selector = null) => {
    await page.eval(`(() => { const p = ${PANE}; const t = ${selector ? `p.querySelector(${JSON.stringify(selector)})` : "p"}; t?.focus(); return !!t; })()`);
    console.log("FOCUS", await page.eval(`document.activeElement?.className?.toString?.() ?? document.activeElement?.nodeName`));
    const code = key === "[" ? "BracketLeft" : "BracketRight";
    const base = { modifiers: 4, key, code, windowsVirtualKeyCode: key === "[" ? 219 : 221, nativeVirtualKeyCode: key === "[" ? 219 : 221 };
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    await sleep(100);
    console.log("KEYS", JSON.stringify(await page.eval(`__keys.splice(0)`)));
  };

  await openSideTool(page, null, "Documents");
  await until(() => page.eval(`!!${PANE}?.querySelector('.docs-home .lib-bar')`), 20_000, "the documents home");
  await showLibrary();
  await until(() => page.eval(`!!${PANE}?.querySelector('section[aria-label=Folders]')`), 20_000, "the folders");
  if (!(await page.eval(`!!${PANE}?.querySelector('.documents-nav')`))) TAG = "before";
  console.log("BUILD", TAG);
  await goHome();
  await sleep(600);

  /** The walk: home → lectures → intro.md → the deep file, Back ×3, Forward, then the deep file's crumb.
   *  `first` is the walk on a fresh history, where Back starts disabled. */
  const walk = async ({ first, shots }) => {
    const step = async (name) => { await sleep(700); if (shots) await shoot(name); };
    await goHome(); await showLibrary();
    let s = await showing({ home: "Library" });
    if (first) check("a fresh pane has one Back and one Forward, Forward disabled", s?.backs === 1 && s.forward === false, s);
    await step("1-home");
    await openFolder("lectures");
    s = await showing({ home: "Library/lectures" });
    check("a folder opens in the home, and Back can go to the home", s?.back === true && s.forward === false, s);
    await step("2-folder");
    await openRow("intro.md");
    s = await showing({ file: "intro" });
    check("a file from the folder opens, its crumb the Library and the folder", s?.crumb.join("/") === "Library/lectures" && s.back === true && s.forward === false, s);
    await step("3-file");
    await api.call("documents.openPath", { spaceId: space.id, path: DEEP });
    s = await showing({ file: "notes" });
    check("a second, deeper file folds its crumb's top folders into …", s?.crumb.join("/") === "Library/…/week 3", s);
    // One row: every chevron and folder of the crumb centred on the name's line, none cut short.
    const row = await page.eval(`(() => { const p = ${PANE}; const name = p.querySelector('.documents-name').getBoundingClientRect();
      const mid = (r) => Math.round(r.top + r.height / 2); const parts = [...p.querySelectorAll('.documents-crumb svg, .documents-crumb .seg')];
      return { off: parts.filter((n) => Math.abs(mid(n.getBoundingClientRect()) - mid(name)) > 2).length, cut: parts.filter((n) => n.scrollWidth > n.clientWidth).map((n) => n.textContent) }; })()`);
    check("the crumb is one row with the name, and at this width nothing in it is cut", row.off === 0 && row.cut.length === 0, row);
    await step("4-deep-file");
    await press("Back");
    s = await showing({ file: "intro" });
    check("Back 1: the first file, Forward enabled", s?.forward === true && s.back === true, s);
    await step("5-back-1");
    await press("Back");
    s = await showing({ home: "Library/lectures" });
    check("Back 2: the folder", s?.forward === true && s.back === true, s);
    await step("6-back-2");
    await press("Back");
    s = await showing({ home: "Library" });
    // On a fresh history the home is the first stop, so Back has nowhere left to go.
    check("Back 3: the home", s?.forward === true && (first ? s.back === false : s.back === true), s);
    await step("7-back-3");
    await press("Forward");
    s = await showing({ home: "Library/lectures" });
    check("Forward: the folder again", s?.back === true && s.forward === true, s);
    await step("8-forward");
    await press("Forward"); await showing({ file: "intro" });
    await press("Forward"); s = await showing({ file: "notes" });
    check("Forward to the end: the deep file, Forward disabled", s?.forward === false, s);
    await page.eval(`(() => { const b = [...${PANE}.querySelectorAll('.documents-crumb button.seg')].find((x) => x.textContent === "week 3"); b?.click(); return !!b; })()`);
    s = await showing({ home: "Library/…/week 3" });
    check("a crumb's folder opens in the home", !!s, s);
    // The home's crumb in the deep folder: the folders between folded into "…", no step cut short.
    const home = await page.eval(`(() => { const c = ${PANE}.querySelector('.docs-home .lib-crumb');
      return { cut: [...c.querySelectorAll('.seg')].filter((n) => n.scrollWidth > n.clientWidth).map((n) => n.textContent), fold: !!c.querySelector('button[aria-haspopup=menu]') }; })()`);
    check("the home's crumb in the deep folder folds into …, and no step is cut", home.cut.length === 0 && home.fold, home);
    await step("9-crumb");
    await page.eval(`(() => { const b = ${PANE}.querySelector('.docs-home .lib-crumb button[aria-haspopup=menu]'); b?.click(); return !!b; })()`);
    const folded = await until(() => page.eval(`(() => { const m = document.querySelector('[role=menu][aria-label=Folders]'); return m ? [...m.querySelectorAll('[role^=menuitem]')].map((r) => r.textContent.trim()) : null; })()`), 3000, "the home's folded folders").catch(() => null);
    check("the home's … opens a menu of the folded folders", folded?.join("/") === "lectures/2024/fall", folded);
    await page.eval(`(() => { document.querySelector('[role=menu][aria-label=Folders]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; })()`);
    await until(() => page.eval(`!document.querySelector('[role=menu][aria-label=Folders]')`), 3000, "the menu closed").catch(() => null);
    await press("Back");
    s = await showing({ file: "notes" });
    check("Back from the crumb's folder comes back to the file", !!s, s);
    check("the file's crumb starts at the Library", s?.crumb[0] === "Library", s?.crumb);
    await page.eval(`(() => { const b = ${PANE}.querySelector('.documents-crumb button.seg'); b?.click(); return !!b; })()`);
    s = await showing({ home: "Library" });
    const side = await until(() => page.eval(`(() => { const r = [...(${PANE}?.querySelectorAll('input[type=radio]') ?? [])].find((x) => x.checked); return r?.value === "library" ? true : null; })()`), 5000, "the Library side").catch(() => false);
    check("the file crumb's Library opens the home's top, on the Library side", !!s && side, { s, side });
    await step("9b-library");
    await press("Back");
    s = await showing({ file: "notes" });
    check("Back from the Library comes back to the file", !!s, s);
  };

  await walk({ first: true, shots: true });

  // The "…" lists the folded folders, and one of them opens.
  await page.eval(`(() => { const b = ${PANE}.querySelector('.documents-crumb button[aria-haspopup=menu]'); b?.click(); return !!b; })()`);
  const rows = await until(() => page.eval(`(() => { const m = document.querySelector('[role=menu][aria-label=Folders]'); return m ? [...m.querySelectorAll('[role^=menuitem]')].map((r) => r.textContent.trim()) : null; })()`), 3000, "the folded folders").catch(() => null);
  check("the … menu lists the folded folders", rows?.join("/") === "lectures/2024/fall", rows);
  if (rows) {
    const box = await barBox();
    const menu = await page.eval(`(() => { const r = document.querySelector('[role=menu][aria-label=Folders]').getBoundingClientRect(); return { b: r.bottom }; })()`);
    for (const face of ["dark", "light"]) {
      await theme(face);
      await page.eval(`(() => { const b = ${PANE}.querySelector('.documents-crumb button[aria-haspopup=menu]'); if (!document.querySelector('[role=menu][aria-label=Folders]')) b?.click(); return true; })()`);
      await sleep(300);
      await app.screenshot(path.join(SHOTS, `${TAG}-10-fold-menu-${face}.png`), { ...box, height: Math.max(box.height, menu.b - box.y + 12) });
    }
    await theme("dark");
    await page.eval(`(() => { const m = document.querySelector('[role=menu][aria-label=Folders]'); const r = [...m.querySelectorAll('[role^=menuitem]')].find((x) => x.textContent.trim() === "2024"); r?.click(); return !!r; })()`);
    const s = await showing({ home: "Library/lectures/2024" });
    check("a folded folder opens from the menu", !!s, s);
    await press("Back");
    await showing({ file: "notes" });
  }

  // ⌘[ and ⌘] from the pane. The folder just left is ahead now, so back is the first file.
  await chord("[");
  let s = await showing({ file: "intro" });
  check("⌘[ goes back", !!s, s);
  await chord("]");
  s = await showing({ file: "notes" });
  check("⌘] goes forward", !!s, s);

  // Inside the code editor ⌘] indents, and the pane stays on the file.
  await api.call("documents.openPath", { spaceId: space.id, path: "lectures/demo.ts" });
  await showing({ file: "demo.ts" });
  await until(() => page.eval(`!!${PANE}?.querySelector('.cm-content')`), 10_000, "the code editor").catch(() => null);
  await page.eval(`(() => { const c = ${PANE}.querySelector('.cm-content'); c?.focus(); return !!c; })()`);
  await chord("]", ".cm-content");
  await sleep(500);
  const line = await page.eval(`${PANE}?.querySelector('.cm-line')?.textContent ?? null`);
  s = await state();
  check("⌘] in the code editor indents the line and leaves the pane on the file", line?.startsWith("  export") && s?.file === "demo.ts", { line, file: s?.file });
  await chord("[", ".cm-content");
  await sleep(300);

  // The clips: the same walk, filmed once in each face. A runner without ffmpeg gets it from Homebrew.
  if (spawnSync("ffmpeg", ["-version"]).status !== 0) {
    const got = spawnSync("brew", ["install", "ffmpeg"], { stdio: "inherit", env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_INSTALL_CLEANUP: "1" } });
    console.log("BREW ffmpeg", got.status);
  }
  if (TAG === "after") {
    const clips = path.join(OUT, "clips");
    fs.mkdirSync(clips, { recursive: true });
    // Filmed by CDP's screencast, which sees the native window rather than the emulated viewport: for
    // the clips the window is made the viewport's size and the emulation dropped, so the side panel
    // is in the frame where the shots had it.
    await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).setContentSize(1440, 900)`);
    await page.send("Emulation.clearDeviceMetricsOverride");
    await sleep(800);
    const r = await page.eval(`(() => { const r = ${PANE}.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: Math.min(r.height, 420), vw: innerWidth, vh: innerHeight }; })()`);
    console.log("VIEWPORT", JSON.stringify(r));
    const share = (n, of) => (n / of).toFixed(4);
    for (const face of ["dark", "light"]) {
      await theme(face);
      const frames = [];
      page.on("Page.screencastFrame", (f) => { frames.push(f); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
      await page.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: 2880, maxHeight: 1800, everyNthFrame: 1 });
      await sleep(600);
      await walk({ first: false, shots: false });
      await sleep(900);
      await page.send("Page.stopScreencast");
      const take = frames.splice(0);
      const dir = path.join(clips, `frames-${face}`);
      fs.mkdirSync(dir, { recursive: true });
      // Each frame held until the next one came, so the clip runs at the walk's own pace.
      const list = take.map((f, i) => {
        const name = `f${String(i).padStart(4, "0")}.jpg`;
        fs.writeFileSync(path.join(dir, name), Buffer.from(f.data, "base64"));
        const next = take[i + 1]?.metadata.timestamp ?? f.metadata.timestamp + 0.9;
        return `file '${name}'\nduration ${Math.max(0.02, next - f.metadata.timestamp).toFixed(3)}`;
      });
      fs.writeFileSync(path.join(dir, "list.txt"), `${list.join("\n")}\nfile 'f${String(take.length - 1).padStart(4, "0")}.jpg'\n`);
      const mp4 = path.join(clips, `docs-nav-${face}.mp4`);
      execFileSync("ffmpeg", ["-v", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"),
        "-vf", `crop=iw*${share(r.w, r.vw)}:ih*${share(r.h, r.vh)}:iw*${share(r.x, r.vw)}:ih*${share(r.y, r.vh)},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`,
        "-r", "30", "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", "-y", mp4]);
      console.log("CLIP", mp4, take.length, "frames");
      check(`the ${face} clip was filmed`, take.length > 10 && fs.statSync(mp4).size > 10_000, take.length);
    }
    await theme("dark");
  }
} catch (e) {
  console.error("FAIL", e.stack ?? e.message);
  process.exitCode = 1;
  await app.screenshot(path.join(SHOTS, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratchHome, { recursive: true, force: true });
}
