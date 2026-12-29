/**
 * Live check: Antigravity's plan card on Settings ▸ Usage (run with: pnpm build && node apps/desktop/scripts/antigravity-usage-live.mjs)
 *
 * Boots the BUILT app on a scratch home with a stand-in agy (packages/adapters/src/acp/fixtures/fake-agy.mjs)
 * named by REALM_ANTIGRAVITY_BIN, so nobody's account is asked:
 *
 *   1. The card shows an Antigravity row in its own logo, with a weekly and a 5-hour meter whose
 *      accessible value states the figure in words.
 *   2. A window agy reports as spent reads "limit reached".
 *   3. Captures of both states in the default light and dark, and in the owner's look (One by day,
 *      Atomize by night), to LIVE_OUT.
 *
 * usage-live.mjs needs a copy of a real home, which a runner does not have; this one needs nothing.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-antigravity-usage-live");
fs.mkdirSync(OUT, { recursive: true });
const head = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const FAKE_AGY = path.join(repoRoot, "packages/adapters/src/acp/fixtures/fake-agy.mjs");
const answer = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "realm-fake-agy-")), "answer.json");
const say = (o) => fs.writeFileSync(answer, JSON.stringify(o));
say({ mode: "limits", weeklyLeft: 0.62, fiveHourLeft: 0.9 });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head, rows }, null, 2));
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

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" };
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const app = await launchLiveApp({
  name: "antigravity-usage", timeoutMs: 60_000,
  env: { REALM_ANTIGRAVITY_BIN: FAKE_AGY, FAKE_AGY_FILE: answer },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
let api;

const prep = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
};

/** Settings ▸ Usage, opened through the palette, then the rail; leaving to Appearance and back asks again. */
const openUsage = () => ev(`(async () => {
  if (!document.querySelector(".settings-page-pane")) {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true }));
    for (let i = 0; i < 40 && !document.querySelector(".palette input"); i++) await new Promise((r) => setTimeout(r, 25));
    const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "settings");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    for (let i = 0; i < 40; i++) {
      const hit = [...document.querySelectorAll(".palette-list [role=option], .palette-list button")].find((b) => /open settings/i.test(b.textContent));
      if (hit) { hit.click(); break; }
      await new Promise((r) => setTimeout(r, 25));
    }
    for (let i = 0; i < 80 && !document.querySelector(".settings-page-pane"); i++) await new Promise((r) => setTimeout(r, 25));
  }
  document.querySelector('.settings-rail input[value="appearance"]')?.click();
  await new Promise((r) => setTimeout(r, 200));
  document.querySelector('.settings-rail input[value="usage"]')?.click();
  return !!document.querySelector('[data-setting="usage-plan"]');
})()`);

const antigravity = () => ev(`(() => {
  const card = document.querySelector('[data-setting="usage-plan"]');
  const who = [...(card?.querySelectorAll(".who") ?? [])].find((w) => /Antigravity/.test(w.textContent));
  if (!who) return null;
  const lines = [];
  for (let n = who.nextElementSibling; n && !n.classList.contains("who"); n = n.nextElementSibling) lines.push(n);
  return {
    logo: !!who.querySelector("svg"), dot: !!who.querySelector(".dot"),
    figures: lines.map((n) => n.querySelector(".l")?.textContent ?? n.textContent),
    meters: lines.flatMap((n) => [...n.querySelectorAll('[role="meter"]')]).map((m) => m.getAttribute("aria-valuetext")),
  };
})()`);

async function shoot(tag) {
  const clip = await ev(`(() => { const r = document.querySelector('[data-setting="usage-plan"]').getBoundingClientRect();
    return { x: Math.max(0, r.left - 16), y: Math.max(0, r.top - 16), width: r.width + 32, height: r.height + 32 }; })()`);
  console.log(`SCREENSHOT ${tag} ${await app.screenshot(path.join(OUT, `antigravity-plan-${tag}.png`), clip)}`);
}

async function faces(state) {
  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(600);
    await shoot(`${state}-${look}-${mode}`);
  }
}
let look = "default";

try {
  await prep();
  await setupLiveSpace(page, "Atlas");
  await prep();
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await until(() => openUsage(), 30_000, "the usage page");
  const first = await until(async () => { const a = await antigravity(); return a && a.meters.length === 2 ? a : null; }, 30_000, "Antigravity's meters");
  row("Antigravity has a plan row in its logo, not a dot", first.logo && !first.dot, first);
  row("its two windows state used, left and reset in words", first.meters.every((t) => /% used, \d+% left\. Resets in/.test(t)), first.meters);
  row("the weekly window reads 38 % used", first.figures.some((f) => /Weekly\s*38 %/.test(f)), first.figures);
  await faces("normal");

  // Antigravity is asked at most once a minute, so a changed answer shows on the next ask after that.
  const next = async (answerWith, tag, test) => {
    say(answerWith);
    await sleep(61_000);
    return until(async () => { await openUsage(); const a = await antigravity(); return a && test(a) ? a : null; }, 30_000, tag);
  };
  const spent = await next({ mode: "limits", weeklyLeft: 0.4, fiveHourLeft: 0 }, "the spent window", (a) => a.figures.some((f) => /limit reached/.test(f)));
  row("a window agy reports as spent reads limit reached", true, spent.figures);
  await faces("spent");

  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(2000);
  await prep();
  await until(() => openUsage(), 30_000, "the usage page in the owner's look");
  look = "owner";
  await faces("spent");
  await next({ mode: "limits", weeklyLeft: 0.62, fiveHourLeft: 0.9 }, "the normal answer again", (a) => !a.figures.some((f) => /limit reached/.test(f)));
  await faces("normal");
} catch (e) {
  row("the check ran to the end", false, String(e?.stack ?? e));
} finally {
  api?.close();
  await app.stop();
}
