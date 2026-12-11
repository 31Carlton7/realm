/**
 * Live check and captures for going to a space the window has never been in (#513): it opens on the
 * space's Overview, not on its newest session.
 *
 *   pnpm build && node apps/desktop/scripts/space-first-visit-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and names the first space
 * Atlas. Over RPC it makes two more spaces, Release and Homework, each holding two stub sessions, so
 * neither has ever been shown in the window. Then, in light (Release) and dark (Homework), it makes
 * the space current from Atlas, as a click on its rail tile does, and checks:
 *
 *   1. The page up is that space's Overview.
 *   2. None of its sessions was opened into a pane.
 *
 * A capture of the window for each mode goes beside results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-space-first-visit-live");
fs.mkdirSync(OUT, { recursive: true });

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
  name: "space-first-visit", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const atlasId = await ev(`${STORE}.getState().activeSpaceId`);
  const profileId = await ev(`${STORE}.getState().activeProfileId`);
  const made = {};
  for (const [name, titles] of [["Release", ["Release captain", "Cut the build"]], ["Homework", ["Problem set 4", "Essay outline"]]]) {
    const sp = await api.call("spaces.create", { profileId, name });
    made[name] = { id: sp.id, items: [] };
    // The last made is the newest: the session the old landing opened.
    for (const title of titles) {
      const { itemId } = await api.call("sessions.create", { spaceId: sp.id, agentKind: "fake", title });
      made[name].items.push(itemId);
    }
  }
  await until(() => ev(`${STORE}.getState().spaces.length >= 3`), 15_000, "the new spaces");

  for (const [mode, name] of [["light", "Release"], ["dark", "Homework"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await ev(`(async () => { const s = ${STORE}.getState(); s.closePageOverlay?.(); await s.selectSpace(${JSON.stringify(atlasId)}); return true; })()`);
    await sleep(400);

    const sid = made[name].id;
    await ev(`(async () => { await ${STORE}.getState().selectSpace(${JSON.stringify(sid)}); return true; })()`);
    await sleep(1500);
    const seen = await ev(`(() => { const s = ${STORE}.getState();
      const shown = []; const walk = (n) => { if (!n) return; if (n.type === "leaf") { if (n.itemId) shown.push(n.itemId); (n.tabs ?? []).forEach((t) => shown.push(t)); } (n.children ?? []).forEach(walk); };
      walk(s.layout);
      return { activeSpaceId: s.activeSpaceId, pageOverlay: s.pageOverlay, shown,
        overviewVisible: [...document.querySelectorAll(".space-page-pane")].some((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0) }; })()`);
    row(`${mode}: ${name} is current`, seen.activeSpaceId === sid, seen);
    row(`${mode}: ${name} opens on its Overview`,
      seen.pageOverlay?.kind === "space-page" && seen.pageOverlay?.refId === sid && seen.overviewVisible, seen);
    row(`${mode}: none of ${name}'s sessions was opened into a pane`, !made[name].items.some((i) => seen.shown.includes(i)), seen);
    await shot(`${mode}-first-visit.png`);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
