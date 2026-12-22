/**
 * Captures for the prompter's attachment squares (3.1, slice 1): the prompter and the sent message.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> LIVE_STUBS=<dir of stub files> node apps/desktop/scripts/attachment-squares-live.mjs
 *
 * Boots the built app quietly on a scratch HOME with the scripted agent, applies the owner's look
 * (Rosé Pine dark and One light over rain-boulevard), begins a session so the wall is drawn, and for
 * each face attaches stub files to the session's prompter and captures it: one screenshot, one PDF, a
 * mix, nine files closed and opened, the remove control over a white and a black picture, the
 * keyboard on remove, a narrow pane, the viewer's compact prompter and a sent message.
 *
 * The same script runs on an origin/main build (LIVE_TAG=before), so a before and an after are the
 * same scenario. It logs rows rather than asserting the new design, so the before run completes.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-attachment-squares-live");
const STUBS = process.env.LIVE_STUBS;
if (!STUBS || !fs.existsSync(STUBS)) throw new Error("LIVE_STUBS must name the folder of stub files");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  console.log(`${pass ? "PASS" : "NOTE"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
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
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-attachment-squares-home-"));
const app = await launchLiveApp({
  name: "attachment-squares", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

/** The prompter's box, grown to take in what floats over it, for a crop. */
async function prompterClip(pad = 28) {
  return ev(`(() => { const d = [...document.querySelectorAll('.session-pane .composer')].find((e) => e.checkVisibility());
    const b = d.getBoundingClientRect(); const p = ${pad};
    return { x: Math.max(0, b.x - p), y: Math.max(0, b.y - p - 40), width: b.width + 2 * p, height: b.height + 2 * p + 40 }; })()`);
}

async function shot(file, clip) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

const stubPath = (name) => path.join(STUBS, name);
let sessionId = null;

/** Puts exactly these files in the session's prompter, through the same store action a Finder drop
 *  of paths takes, and waits for their pictures. */
async function attach(names) {
  await ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(sessionId)}: [] } }); return true; })()`);
  await sleep(300);
  await ev(`(async () => { await ${STORE}.getState().attachPaths(${js(sessionId)}, ${js(names.map(stubPath))}); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.session-pane .composer-attach-item').length === ${names.length}`), 10_000, `${names.length} attachments`);
  await sleep(2500); // thumbnails come from main (nativeImage, QuickLook)
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(300);
}

async function hoverAt(selector) {
  const p = await ev(`(() => { const e = document.querySelector(${js(selector)}); if (!e) return null; const b = e.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  if (!p) return false;
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y });
  await sleep(500);
  return true;
}

/** What the row draws, for the log. */
const describe = () => ev(`(() => { const items = [...document.querySelectorAll('.session-pane .composer-attach-item')];
  return items.map((li) => { const t = li.firstElementChild; const b = t.getBoundingClientRect();
    return { cls: t.className, w: Math.round(b.width), h: Math.round(b.height), hidden: li.hasAttribute('data-overflow'),
      thumb: !!t.querySelector('img'), text: t.textContent.trim().slice(0, 40) }; }); })()`);

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  await ev(`(() => { for (const b of document.querySelectorAll('.whats-new button[aria-label^="Close"], .whats-new .btn')) { b.click(); break; } return true; })()`);

  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Q4 planning", permissionMode: "default" });
  sessionId = session.id;
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes("Q4 planning"))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Q4 planning")).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: sessionId, text: "Draft the Q4 plan from the roadmap.", attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 30_000, "the wall").catch(() => row("the wall is drawn", false, {}));
  await sleep(2500);

  const passes = [["dark", "rosepine"], ["light", "one"]];
  for (const [mode, theme] of passes) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(1500);
    const name = (surface) => `${TAG}-${mode}-${theme}-${surface}.png`;

    await attach(["roadmap.png"]);
    row(`${mode}: one screenshot`, true, await describe());
    await shot(name("one-screenshot"), await prompterClip());

    await attach(["report.pdf"]);
    row(`${mode}: one PDF`, true, await describe());
    await shot(name("one-pdf"), await prompterClip());

    const mix = ["roadmap.png", "report.pdf", "server-configuration.ts", "sales-2026.csv", "assets"];
    await attach(mix);
    row(`${mode}: a mix`, true, await describe());
    await shot(name("mix"), await prompterClip());

    const nine = ["roadmap.png", "report.pdf", "server-configuration.ts", "sales-2026.csv", "assets", "white.png", "black.png", "clip.mp4", "notes.md"];
    await attach(nine);
    const closed = await describe();
    row(`${mode}: nine files, closed`, true, { shown: closed.filter((c) => !c.hidden).length, asked: await ev(`document.querySelectorAll('.session-pane .composer-attach-item:not([data-overflow]) img').length`) });
    await shot(name("nine-closed"), await prompterClip());
    const opened = await ev(`(() => { const b = document.querySelector('.session-pane .attachment-disclosure:not([data-overflow]) button'); if (!b) return false; b.click(); return true; })()`);
    await sleep(2500);
    row(`${mode}: nine files, opened`, opened, await describe());
    await shot(name("nine-open"), await prompterClip());

    // The remove control over a white and a black picture, under the pointer and from the keyboard.
    await attach(["white.png", "black.png"]);
    for (const file of ["white.png", "black.png"]) {
      const tile = `.session-pane .composer-attach-item:has([aria-label="Remove ${file}"]) > *`;
      await hoverAt(tile);
      await hoverAt(`.session-pane [aria-label="Remove ${file}"]`);
      await shot(name(`remove-hover-${file.replace(".png", "")}`), await prompterClip());
    }
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    await ev(`(() => { document.querySelector('.session-pane [aria-label="Open black.png"]')?.focus(); return true; })()`);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await sleep(400);
    row(`${mode}: Tab from a square lands on its remove`, true, await ev(`document.activeElement?.getAttribute('aria-label')`));
    await shot(name("remove-keyboard"), await prompterClip());

    // Remove the middle one of three, with motion and under Reduce motion: it leaves the row, and the
    // square after it closes up into its place.
    const places = () => ev(`[...document.querySelectorAll('.session-pane .composer-attach-item')].map((li) => ({
      file: li.querySelector('[aria-label^="Remove "]')?.getAttribute('aria-label').slice(7), left: Math.round(li.firstElementChild.getBoundingClientRect().left),
      leaving: li.hasAttribute('data-leaving') }))`);
    for (const reduce of ["off", "on"]) {
      await ev(`window.realm.motion.set(${js(reduce)})`).catch(() => {});
      await sleep(400);
      await attach(["roadmap.png", "report.pdf", "notes.md"]);
      const was = await places();
      await ev(`(() => { document.querySelector('.session-pane [aria-label="Remove report.pdf"]')?.click(); return true; })()`);
      await sleep(1500);
      const now = await places();
      const closed = now.length === 2 && now.every((p) => !p.leaving) && now[1]?.file === "notes.md" && now[1].left === was[1]?.left;
      row(`${mode}: remove leaves and the row closes up (reduce motion ${reduce})`, closed, { was, now });
    }
    await ev(`window.realm.motion.set("off")`).catch(() => {});

    // A narrow pane, about 420px: the side panel takes the rest of the window.
    await attach(mix);
    const paneW = await ev(`Math.round([...document.querySelectorAll('.session-pane')].find((e) => e.checkVisibility()).getBoundingClientRect().width)`);
    const narrowW = W - (paneW - 420);
    await page.send("Emulation.setDeviceMetricsOverride", { width: narrowW, height: H, deviceScaleFactor: 2, mobile: false });
    await sleep(1200);
    row(`${mode}: narrow pane`, true, { pane: await ev(`Math.round([...document.querySelectorAll('.session-pane')].find((e) => e.checkVisibility()).getBoundingClientRect().width)`), row: await describe() });
    await shot(name("narrow"), await prompterClip());
    await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
    await sleep(800);

    // The compact prompter: the file viewer's chat holds the session's own row.
    await attach(["roadmap.png", "report.pdf", "server-configuration.ts"]);
    await ev(`(() => { document.querySelector('.session-pane [aria-label="Open roadmap.png"]')?.click(); return true; })()`);
    const compact = await until(() => ev(`(() => { const c = document.querySelector('.media-viewer-chat .composer'); return c ? true : null; })()`), 8000, "the viewer's prompter").catch(() => false);
    await sleep(1500);
    const compactRow = await ev(`document.querySelectorAll('.media-viewer-chat .composer-attach-item, .media-viewer-chat .attach-tile, .media-viewer-chat .attachment-chip').length`);
    row(`${mode}: the viewer's compact prompter`, !!compact, { files: compactRow });
    if (compact) {
      const clip = await ev(`(() => { const b = document.querySelector('.media-viewer-chat').getBoundingClientRect(); return { x: b.x - 24, y: b.y - 40, width: b.width + 48, height: b.height + 64 }; })()`);
      await shot(name("compact"), clip);
    }
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(800);
  }

  // A sent message, in both faces: sent once, shot twice.
  await ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(sessionId)}: [] } }); return true; })()`);
  const sent = ["roadmap.png", "report.pdf", "server-configuration.ts", "sales-2026.csv"];
  const mimes = { png: "image/png", pdf: "application/pdf", ts: "text/plain", csv: "text/csv" };
  const wire = sent.map((f) => ({ path: stubPath(f), mime: mimes[f.split(".").pop()] }));
  await api.call("sessions.send", { id: sessionId, text: "Here are the files for the plan.", attachments: wire, mentions: [] });
  await until(() => ev(`document.querySelectorAll('.msg-user-files .attach-tile').length >= ${sent.length}`), 20_000, "the sent squares").catch(() => row("the sent squares landed", false, {}));
  await sleep(3000);
  for (const [mode, theme] of passes) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(1500);
    const clip = await ev(`(() => { const rows = [...document.querySelectorAll('.msg-user-files')]; const b = rows.at(-1).closest('.msg-user-row').getBoundingClientRect();
      return { x: b.x - 24, y: b.y - 24, width: b.width + 48, height: b.height + 48 }; })()`);
    row(`${mode}: sent message`, true, await ev(`[...document.querySelectorAll('.msg-user-files')].at(-1).querySelectorAll('.attach-tile').length`));
    await shot(`${TAG}-${mode}-${theme}-sent.png`, clip);
    await shot(`${TAG}-${mode}-${theme}-window.png`);
  }
  api.close();
} catch (err) {
  row("the run reached its end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
