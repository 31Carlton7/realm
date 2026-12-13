/**
 * Live check and captures for opening Settings straight after setup (#1111): its rail of sections
 * shows, with no reload.
 *
 *   pnpm build && node apps/desktop/scripts/settings-rail-first-run-live.mjs
 *
 * Boots the built app quietly on a fresh scratch home with the scripted agent and walks setup to its
 * ready screen, the one with the getting-started list. Then, in light and dark, it opens Settings as
 * ⌘, does and checks:
 *
 *   1. The Settings rail is in the window and visible.
 *   2. Its tabs answer: picking Appearance shows the Appearance page.
 *
 * and that closing Settings gives the ready screen back. A capture of the window for each mode goes
 * beside results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-settings-rail-first-run-live");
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
  name: "settings-rail-first-run", inspect: true, timeoutMs: 60_000,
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

const visible = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0)`;

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await until(() => ev(`!!document.querySelector(".onboarding-ready-shell")`), 15_000, "the ready screen");
  row("setup ends on the ready screen", true, {});
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await ev(`(() => { ${STORE}.getState().openSettingsPage("general"); return true; })()`);
    await sleep(800);
    const seen = await ev(`({ rail: ${visible(".settings-rail")}, tabs: document.querySelectorAll(".settings-rail .settings-tab").length,
      page: ${visible(".settings-page-pane")} })`);
    row(`${mode}: Settings is up`, seen.page, seen);
    row(`${mode}: the Settings rail shows`, seen.rail && seen.tabs > 0, seen);
    await shot(`${mode}-settings.png`);

    const picked = await ev(`(async () => { const t = [...document.querySelectorAll(".settings-rail .settings-tab")].find((e) => e.textContent.trim() === "Appearance");
      if (!t) return null; t.click(); await new Promise((r) => setTimeout(r, 400));
      return document.querySelector(".settings-page-pane .page-title h1")?.textContent ?? null; })()`);
    row(`${mode}: a rail tab opens its page`, picked === "Appearance", { picked });

    await ev(`(() => { ${STORE}.getState().closePageOverlay(); return true; })()`);
    await sleep(600);
    const back = await ev(`({ ready: ${visible(".onboarding-ready-shell")}, page: ${visible(".settings-page-pane")} })`);
    row(`${mode}: closing Settings gives the ready screen back`, back.ready && !back.page, back);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
