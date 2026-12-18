/**
 * Live check: the sub-agent viewer and the Agents tab stand on the session pane's ground over a
 * wallpaper (the owner, 12-18: "the background for the subagent view is still the transparent looking
 * color instead of the bg color").
 *
 *   pnpm build && LIVE_TAG=after node apps/desktop/scripts/subagent-viewer-ground-live.mjs
 *
 * Boots the built app hidden on a scratch home and HOME with the scripted agent standing in for Claude,
 * in the owner's look (rain-boulevard, ground 55, pane 0), starts a lead whose sub-agents fan out, and
 * shows the Agents tab beside the session three ways: one sub-agent open, the list, and one sub-agent
 * open as the main pane. For One light, Rosé Pine dark and Catppuccin dark, at pane 0 and 100, it takes
 * one capture with nothing under the window (a see-through pixel keeps its alpha) and reads the most
 * common RGBA over the quiet points of the surface and of the session pane. They must match within 1.
 *
 * Each capture is also composited on an orange desktop, as the window sits on the owner's, and saved as
 * <tag>-<light|dark>-<theme>-<surface>-pane<alpha>.png in LIVE_OUT_DIR; rows go to <tag>-results.json.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-subagent-viewer-ground-live");
const TAG = process.env.LIVE_TAG ?? "after";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && TAG !== "before") process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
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
const TITLE = "Theme work";
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};
const FACES = [
  { mode: "light", theme: "one" },
  { mode: "dark", theme: "rosepine" },
  { mode: "dark", theme: "catppuccin" },
];
const ALPHAS = [0, 100];
/** The owner's desktop behind the window, for the stills only. */
const DESKTOP = "#f07a2c";

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-svground-home-"));
const app = await launchLiveApp({
  name: "svground", inspect: true, timeoutMs: 60_000,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const VISIBLE = (sel) => `[...document.querySelectorAll(${js(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const SESSION = `[...document.querySelectorAll('.panehost .session-pane:not(.session-tui)')].find((p) => !p.closest('#side-panel') && p.checkVisibility())`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

/** Points inside a surface where nothing between the point and the surface is a card or a control. */
const quietPoints = (surfaceExpr, inset) => ev(`(() => {
  const s = ${surfaceExpr}; if (!s) return null;
  const r = s.getBoundingClientRect(), out = [];
  const paints = (e) => { const c = getComputedStyle(e); return !/rgba\\(.*, 0\\)|transparent/.test(c.backgroundColor) || c.backgroundImage !== "none"; };
  const control = (e) => e.matches("button, input, textarea, select, a, code, pre, [role=button], [role=tab], [contenteditable], .composer, .composer *, img, svg, video, .md, .subagent-view-result");
  for (let y = r.top + ${inset}; y <= r.bottom - ${inset}; y += 9) {
    for (let x = r.left + ${inset}; x <= r.right - ${inset}; x += 9) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(hit === s || s.contains(hit))) continue;
      let ok = true;
      for (let e = hit; e && e !== s; e = e.parentElement) {
        if (control(e) || (paints(e) && parseFloat(getComputedStyle(e).borderTopLeftRadius) > 0)) { ok = false; break; }
      }
      if (ok) out.push({ x: Math.round(x), y: Math.round(y) });
    }
  }
  return { box: { x: r.x, y: r.y, width: r.width, height: r.height }, points: out };
})()`);

/** The most common RGBA over the points in a capture, the share of points at it, and the mean alpha. */
const groundOf = (png, points) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const x = cv.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" }); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, img.width, img.height, { colorSpace: "srgb" }).data, counts = new Map(); let alpha = 0;
  for (const p of ${js(points)}) { const i = (p.y * img.width + p.x) * 4; const k = [d[i], d[i + 1], d[i + 2], d[i + 3]].join(","); counts.set(k, (counts.get(k) ?? 0) + 1); alpha += d[i + 3]; }
  const [mode, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  return { rgba: mode ? mode.split(",").map(Number) : null, share: ${points.length} ? Math.round(n / ${points.length} * 100) : 0, meanAlpha: ${points.length} ? Math.round(alpha / ${points.length}) : null, points: ${points.length} };
})()`);

/** What paints under a point, from the top. */
const chainAt = (p) => ev(`(() => { const out = [];
  for (let e = document.elementFromPoint(${p.x}, ${p.y}); e; e = e.parentElement) {
    const c = getComputedStyle(e);
    if (!/rgba\\(.*, 0\\)|transparent/.test(c.backgroundColor) || c.backgroundImage !== "none")
      out.push((typeof e.className === "string" && e.className ? e.className.trim().split(/\\s+/)[0] : e.tagName.toLowerCase()) + " " + c.backgroundColor);
  }
  return out; })()`);

/** The capture laid on the orange desktop, as the owner sees it. */
const onDesktop = (png) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const x = cv.getContext("2d"); x.fillStyle = ${js(DESKTOP)}; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(img, 0, 0);
  return cv.toDataURL("image/png").split(",")[1]; })()`);

async function setFace(api, face, alpha) {
  await api.call("settings.set", { key: `ui.themeName.${face.mode}`, value: face.theme });
  await api.call("settings.set", { key: "ui.theme", value: face.mode });
  await ev(`(async () => { await ${STORE}.getState().setPaneAlpha(${alpha}); return true; })()`);
  await until(() => ev(`document.documentElement.dataset.mode === ${js(face.mode)} && document.documentElement.dataset.theme === ${js(face.theme)}`), 10_000, `${face.theme} ${face.mode}`);
  await sleep(1200);
}

/** One surface, at every face and pane value: its ground against the session pane's, in one capture. */
async function measure(api, surface, surfaceExpr, { withSession = true } = {}) {
  for (const face of FACES) {
    for (const alpha of ALPHAS) {
      await setFace(api, face, alpha);
      await stub();
      const s = await quietPoints(surfaceExpr, 14);
      const p = withSession ? await quietPoints(SESSION, 24) : null;
      const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
      const a = s?.points.length ? await groundOf(data, s.points) : null;
      const b = p?.points.length ? await groundOf(data, p.points) : null;
      const canvas = await ev(`getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim()`);
      const diff = a?.rgba && b?.rgba ? Math.max(...a.rgba.map((v, k) => Math.abs(v - b.rgba[k]))) : null;
      const name = `${TAG}-${face.mode}-${face.theme}-${surface}-pane${alpha}`;
      fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await onDesktop(data), "base64"));
      console.log(`SHOT ${name}.png`);
      const observed = { viewer: a, session: b, diff, canvas, viewerPaints: s?.points[0] ? await chainAt(s.points[Math.floor(s.points.length / 2)]) : "not on screen" };
      if (withSession) row(`${surface}, ${face.theme} ${face.mode}, pane ${alpha}: its ground is the session pane's`, diff !== null && diff <= 1 && a.meanAlpha === 255, observed);
      else row(`${surface}, ${face.theme} ${face.mode}, pane ${alpha}: opaque, as the session pane is`, a?.meanAlpha === 255, observed);
    }
  }
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`).catch(() => {});

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  await ev(`(() => { for (const b of document.querySelectorAll('.panel-bar button[aria-label^="Close"]')) if (!b.closest('.panel').textContent.includes(${js(TITLE)})) b.click(); return true; })()`);
  await sleep(500);

  await api.call("sessions.send", { id: session.id, text: "Orchestrate the theme work.", attachments: [], mentions: [] });
  await until(async () => (await api.call("delegation.children", { sessionId: session.id })).children.length === 4, 30_000, "four children");
  await until(() => ev(`document.querySelectorAll('.transcript .delegation-line .tool-row').length >= 4`), 15_000, "four lines");
  await until(() => ev(`!!document.querySelector('.session-pane canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 20_000, "the session's wall");
  row("the session pane shows its wall", true, {});

  // One sub-agent open in the right-hand pane, beside the session, as in the owner's screenshot.
  await ev(`(() => { document.querySelector('.transcript .delegation-line .tool-row').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('#side-panel .subagent-view')`), 10_000, "the viewer in the side panel");
  await sleep(1200);
  await measure(api, "viewer-side", VISIBLE("#side-panel .subagent-view"));

  // The Agents tab's list, in the same pane.
  await ev(`(() => { ${STORE}.getState().showSubagent(${js(session.id)}, null); return true; })()`);
  await until(() => ev(`!!${VISIBLE("#side-panel .subagents-list")}`), 10_000, "the list in the side panel");
  await sleep(800);
  await measure(api, "list-side", VISIBLE("#side-panel .subagents"));

  // One sub-agent open as a main pane of its own.
  const child = (await api.call("delegation.children", { sessionId: session.id })).children[0];
  const agentsItem = await ev(`${STORE}.getState().items.find((i) => i.kind === "agents")?.id ?? null`);
  // Opened in the session's own pane, in its place: the session is then off screen, so the viewer is held
  // to being opaque, and its colour is in the table beside the side pane's.
  await ev(`(async () => { const s = ${STORE}.getState(); s.showSubagent(${js(session.id)}, ${js(child.session.id)});
    const own = s.items.find((i) => i.kind === "session" && i.refId === ${js(session.id)})?.id;
    const leaves = []; const walk = (n) => { if (!n) return; if (n.type === "leaf") leaves.push(n); for (const c of n.children ?? []) walk(c); }; walk(s.view?.layout);
    const leaf = leaves.find((l) => l.itemId === own) ?? leaves[0];
    await s.openItem(${js(agentsItem)}, leaf.id); return true; })()`);
  await until(() => ev(`!!${VISIBLE(".subagent-view")} && !${VISIBLE("#side-panel .subagent-view")}`), 10_000, "the viewer as the main pane")
    .catch(async (e) => { console.log("LAYOUT", await ev(`JSON.stringify({ side: !!document.querySelector('#side-panel'), views: document.querySelectorAll('.subagent-view').length, layout: ${STORE}.getState().view?.layout })`)); throw e; });
  await sleep(1200);
  await measure(api, "viewer-main", VISIBLE(".subagent-view"), { withSession: false });

  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
