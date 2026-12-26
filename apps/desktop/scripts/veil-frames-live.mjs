/**
 * Temporary (tmp/speed-release-compare): a sidebar row's hover fade frozen part way, light and dark, two builds.
 *   LIVE_ORDER=a:off,b:off node apps/desktop/scripts/veil-frames-live.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR;
fs.mkdirSync(OUT, { recursive: true });
const ORDER = process.env.LIVE_ORDER.split(",");
const SESSIONS = 30, SWEEPS = 7, TRACED = 2;
const js = JSON.stringify;
const results = { order: ORDER, launches: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-veil-frames-"));
const scriptFile = path.join(scriptDir, "fake.json");
const prose = "The loader reads each item, retries a failed one twice and writes the result beside it. ".repeat(6);
fs.writeFileSync(scriptFile, js([{ on: "CHAT", emit: [...Array.from({ length: 30 }, (_, i) => ({ kind: "text", text: `## Part ${i + 1}\n\n${prose}\n\n\`\`\`ts\n${"const step = await load(items[0], { retries: 2 });\n".repeat(10)}\`\`\`\n` })), { kind: "text", text: "Marker end." }] }]));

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
const deepNum = (o, key) => { if (!o || typeof o !== "object") return null; if (typeof o[key] === "number") return o[key];
  for (const v of Object.values(o)) { const n = deepNum(v, key); if (n != null) return n; } return null; };
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const OUT_DIR = path.join(desktopRoot, "out");
async function withBuild(build, fn) {
  const from = path.join(desktopRoot, `out-${build}`);
  if (!fs.existsSync(from)) throw new Error(`no ${from}`);
  if (fs.existsSync(OUT_DIR)) throw new Error(`${OUT_DIR} is in the way`);
  const dist = path.join(desktopRoot, "../server/dist");
  if (!fs.existsSync(`${dist}-${build}`) || fs.existsSync(dist)) throw new Error(`the server of ${build} is missing, or ${dist} is in the way`);
  fs.renameSync(from, OUT_DIR);
  fs.renameSync(`${dist}-${build}`, dist);
  try { return await fn(); } finally { fs.renameSync(OUT_DIR, from); fs.renameSync(dist, `${dist}-${build}`); }
}

const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;

async function launch(build, n) {
  const L = { build, n, sweeps: [], traced: [] };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "veil-frames", inspect: true, timeoutMs: 60_000,
    env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  let api = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await main.eval(`(${WIN}.setSize(1600, 1000), true)`);
    await setupLiveSpace(page, "Realm");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const [space] = await api.call("spaces.list", {});
    let last;
    for (let i = 0; i < SESSIONS; i++) last = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Retry the loader twice, then write every result beside its source file" });
    for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
    await until(() => page.eval(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
    await page.eval(`(async () => { const s = ${STORE}.getState(); await s.setBackground(${js(build.split(":")[1])}); await s.setReduceMotion('off'); await s.openItem(${js(last.itemId)}); return true; })()`);
    await api.call("sessions.send", { id: last.session.id, text: "CHAT" });
    await until(() => page.eval(`[...document.querySelectorAll('.transcript')].some((t) => t.textContent.includes('Marker end.'))`), 120_000, "the chat drawn");
    await page.eval(`(() => { [...document.querySelectorAll('button')].find((e) => /^Show all/.test(e.textContent.trim()))?.click(); return true; })()`);
    await until(() => page.eval(`document.querySelectorAll('.item-list .item-row').length >= 20`), 15_000, "every session's row");
    await sleep(2500);
    const col = await page.eval(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].map((e) => e.getBoundingClientRect()).filter((b) => b.height > 0);
      return { x: Math.round(r[0].x + r[0].width / 2), top: Math.max(60, Math.round(Math.min(...r.map((b) => b.top)))), bottom: Math.min(innerHeight - 60, Math.round(Math.max(...r.map((b) => b.bottom)))) }; })()`);
    Object.assign(L, { col, ...(await page.eval(`({ rows: document.querySelectorAll('.item-list .item-row').length, elements: document.getElementsByTagName('*').length, w: innerWidth, h: innerHeight,
      background: ${STORE}.getState().background, ease: getComputedStyle(document.querySelector('.item-list .item-row')).transitionDuration })`)) });
    const move = (x, y) => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, pointerType: "mouse" });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 2, mobile: false });
    // Animations are held still from the moment they start, so a slow machine cannot run one out before its picture.
    await page.send("Animation.enable");
    const ROW = `[...document.querySelectorAll('.item-list .item:not([data-active])')].filter((e) => e.getBoundingClientRect().height > 0)[3]`;
    for (const theme of ["light", "dark"]) {
      await page.eval(`(async () => { await ${STORE}.getState().setThemePref(${js(theme)}); return true; })()`);
      await until(() => page.eval(`document.documentElement.dataset.mode === ${js(theme)}`), 10_000, theme);
      await sleep(1200);
      for (const way of ["in", "out"]) {
        const box = await page.eval(`(() => { const r = ${ROW}.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
        const on = () => move(Math.round(box.x + 90), Math.round(box.y + box.height / 2)), off = () => move(1000, 500);
        await (way === "in" ? off() : on());
        await sleep(700);
        await page.send("Animation.setPlaybackRate", { playbackRate: 0.0001 });
        await (way === "in" ? on() : off());
        await sleep(300);
        for (const at of [0, 40, 80, 120, 159]) {
          const seen = await page.eval(`(() => { const row = ${ROW}; const as = row.getAnimations({ subtree: true }).filter((a) => a.transitionProperty);
            for (const a of as) { a.pause(); a.currentTime = ${at}; }
            const t = row.querySelector('.item-title'); return { props: [...new Set(as.map((a) => a.transitionProperty))].sort(), veil: getComputedStyle(t).getPropertyValue('--item-veil'), mask: getComputedStyle(t).maskImage, pos: getComputedStyle(t).maskPosition,
              actions: getComputedStyle(row.querySelector('.item-actions')).opacity, mode: document.documentElement.dataset.mode }; })()`);
          await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
          const shot = await page.send("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 2 } });
          fs.writeFileSync(path.join(OUT, `${theme}-${way}-${String(at).padStart(3, "0")}-${build[0]}.png`), Buffer.from(shot.data, "base64"));
          L.sweeps.push({ theme, way, at, ...seen });
          console.log(`${build} ${theme} ${way} ${at}: ${js(seen)}`);
        }
        await page.send("Animation.setPlaybackRate", { playbackRate: 1 });
        await page.eval(`(() => { for (const a of ${ROW}.getAnimations({ subtree: true })) a.finish(); return true; })()`);
        await sleep(400);
      }
    }
  } finally { api?.close(); await app.stop(); }
}

let bad = 0;
for (const [i, entry] of ORDER.entries()) {
  try { await withBuild(entry.split(":")[0], () => launch(entry, i + 1)); }
  catch (err) { bad++; results.launches.at(-1).error = String(err?.stack ?? err); console.log(`${i + 1} ${entry} failed: ${err?.stack ?? err}`); if (i < 2 && bad === 2) break; }
  write();
}
fs.rmSync(scriptDir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
