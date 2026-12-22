/**
 * Live check for the run label pools: a turn recorded under pool 1 keeps its old label and past
 * tense, a new turn takes a pool 2 label while it works and its past tense once it is done.
 *
 *   pnpm build && node apps/desktop/scripts/run-labels-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent (nothing is billed). One
 * quick turn runs, then its recorded pool is rewritten to 1 in the scratch realm.db, as a turn
 * from before this change is. Then, in One light and Rose Pine dark, a held turn runs: the working
 * line is read and shot, the turn settles, and the settled lines of both turns are read and shot.
 * Results and stills go to LIVE_OUT_DIR / LIVE_OUT beside results.json, with the head sha.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-run-labels-live");
fs.mkdirSync(OUT, { recursive: true });
const head = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head, rows }, null, 2));
};

const here = path.dirname(fileURLToPath(import.meta.url));
const sessionDir = path.join(here, "../src/renderer/src/panes/session");
const pairsIn = (file) => [...fs.readFileSync(path.join(sessionDir, file), "utf8").matchAll(/present: "([^"]+)", past: "([^"]+)"/g)]
  .map(([, present, past]) => ({ present, past }));
const oldPairs = pairsIn("run-label.ts").filter((p) => p.present !== "Planning");
const addedPairs = pairsIn("run-label-copy.ts");
const pastOf = (present) => [...oldPairs, ...addedPairs].find((p) => p.present === present)?.past;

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

const scriptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "realm-run-labels-")), "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([
  { on: "hold the turn", emit: [{ kind: "tool", name: "Bash", input: { command: "sleep 6" }, result: "", holdMs: 6000 }, { kind: "text", text: "Done." }] },
]));

const W = 1440, H = 900;
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" } };
const app = await launchLiveApp({
  name: "run-labels", inspect: true, timeoutMs: 60_000, env: { REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
console.log("ports", JSON.stringify(app.ports));
const ev = (expr) => page.eval(expr);
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  const g = document.querySelector(".hero-greeting em"); if (g) g.textContent = "Ada"; return true; })()`);
async function shot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${file}`);
}
const prep = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const rm = () => document.documentElement.removeAttribute("data-window-inactive"); rm();
    new MutationObserver(rm).observe(document.documentElement, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
};
/** Settled lines read "<past> for <time>"; the working line is the shimmer text ending in an ellipsis. */
const settledLines = () => ev(`(() => { const out = []; const w = document.createTreeWalker(document.querySelector(".app"), NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) { const t = n.nodeValue.trim(); if (/^[A-Z][^.…]* for \\d+(\\.\\d+)?(ms|s|m)\\b/.test(t) && t.length < 80) out.push(t); } return out; })()`);
const workingLine = () => ev(`(() => { const e = [...document.querySelectorAll(".shimmer-text")].map((x) => x.textContent.trim()).find((t) => t.endsWith("…")); return e ?? null; })()`);
const sendTurn = (api, id, text) => api.call("sessions.send", { id, text, attachments: [], mentions: [] });
const idle = async (api, id) => until(async () => (await api.call("sessions.get", { id })).status === "idle" || null, 30_000, "the turn to settle");

try {
  await prep();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await prep();
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  await api.call("sessions.setAgent", { id: first.id, agentKind: "fake" });
  await api.call("sessions.setOptions", { id: first.id, permissionMode: "bypassPermissions" });
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: "ui.theme", value: "light" });

  // An old turn: run one, then write it down as pool 1, as a turn from before this change is.
  await sendTurn(api, first.id, "hold the turn");
  await sleep(500);
  await idle(api, first.id);
  const db = path.join(app.home, "realm.db");
  const rewritten = execFileSync("sqlite3", [db, `UPDATE session_events SET payload_json = json_set(payload_json, '$.runLabelPool', 1)
    WHERE session_id = '${first.id}' AND type = 'status' AND json_extract(payload_json, '$.status') = 'running'; SELECT changes();`], { encoding: "utf8" }).trim();
  row("the first turn was recorded under pool 2 and is rewritten to pool 1", rewritten === "1", { rewritten });

  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector(".composer")`), 30_000, "the app after reload");
  await prep();
  await sleep(1500);
  const oldLine = (await settledLines())[0] ?? null;
  const oldPast = oldLine?.replace(/ for .*$/, "");
  row("the old turn reads a pool 1 label's past tense", !!oldPast && oldPairs.some((p) => p.past === oldPast), { oldLine });

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(800);
    let working = null, past = null;
    for (let tries = 0; tries < 8; tries++) {
      await sendTurn(api, first.id, "hold the turn");
      working = await until(async () => { const l = await workingLine(); return l || null; }, 15_000, "the working line");
      past = pastOf(working.replace(/…$/, ""));
      const added = addedPairs.some((p) => `${p.present}…` === working) && !oldPairs.some((p) => `${p.present}…` === working);
      if (added || tries === 7) {
        row(`${mode}: a new turn works under a pool 2 label`, past !== undefined && added, { working, added, tries: tries + 1 });
        await shot(`${mode}-working.png`);
        await idle(api, first.id);
        break;
      }
      await idle(api, first.id);
    }
    await sleep(800);
    const lines = await settledLines();
    row(`${mode}: the new turn settles on its past tense`, !!past && lines.some((l) => l.startsWith(`${past} for `)), { past, lines });
    row(`${mode}: the old turn still reads its old past tense`, !!oldPast && lines.some((l) => l.startsWith(`${oldPast} for `)), { oldPast, lines });
    await shot(`${mode}-settled.png`);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(path.dirname(scriptFile), { recursive: true, force: true });
}
