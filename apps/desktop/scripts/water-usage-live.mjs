/**
 * Live check: the water estimate on Settings ▸ Usage (run with: pnpm build && node apps/desktop/scripts/water-usage-live.mjs)
 *
 * Boots the BUILT app on a scratch home, sends the fake agent a turn (10 tokens in, 10 out), and reads
 * the Usage page:
 *
 *   1. The water line sits under the totals, as a range with "about" and "estimate", and opens to say
 *      how it is worked out, with its two sources.
 *   2. A second turn doubles it: the line follows the tokens in range.
 *   3. Captures in the default light and dark and the owner's look (One by day, Atomize by night).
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

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-water-usage-live");
fs.mkdirSync(OUT, { recursive: true });
const head = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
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
  name: "water-usage", timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
let api, session;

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

const water = () => ev(`(() => {
  const d = document.querySelector('[data-setting="usage-water"]');
  if (!d) return null;
  d.open = true;
  return { line: d.querySelector("summary").textContent, how: d.querySelector("p").textContent, links: [...d.querySelectorAll("a")].map((a) => a.href) };
})()`);

const turn = async () => {
  await api.call("sessions.send", { id: session.id, text: "hello", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle" || null, 40_000, "the turn to settle");
};

async function shoot(tag) {
  const clip = await ev(`(() => { const a = document.querySelector('.sp-stats').getBoundingClientRect(); const b = document.querySelector('[data-setting="usage-water"]').getBoundingClientRect();
    return { x: Math.max(0, a.left - 16), y: Math.max(0, a.top - 16), width: a.width + 32, height: b.bottom - a.top + 32 }; })()`);
  console.log(`SCREENSHOT ${tag} ${await app.screenshot(path.join(OUT, `water-${tag}.png`), clip)}`);
}

async function faces(look) {
  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await until(() => openUsage(), 30_000, "the usage page");
    await until(() => water(), 15_000, "the water line");
    await sleep(600);
    await shoot(`${look}-${mode}`);
  }
}

try {
  await prep();
  await setupLiveSpace(page, "Atlas");
  await prep();
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  [session] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  await api.call("sessions.setAgent", { id: session.id, agentKind: "fake" });
  await api.call("sessions.setOptions", { id: session.id, permissionMode: "bypassPermissions" });

  await until(() => openUsage(), 30_000, "the usage page");
  await sleep(1500);
  row("no water line with no tokens in range", (await water()) === null, await water());

  await turn();
  await until(() => openUsage(), 30_000, "the usage page");
  const one = await until(() => water(), 15_000, "the water line");
  row("the line is a range, said as about and an estimate", /^Water, about [\d.,]+ mL to [\d.,]+ (mL|L) \(estimate\)$/.test(one.line), one.line);
  row("it says how it is worked out, with both sources", /How this is worked out/.test(one.how) && one.links.length === 2, one);
  await faces("default");

  await turn();
  await until(() => openUsage(), 30_000, "the usage page");
  const two = await until(async () => { const w = await water(); return w && w.line !== one.line ? w : null; }, 15_000, "the line after a second turn");
  const high = (l) => Number(/to ([\d.]+)/.exec(l)[1]);
  row("a second turn doubles the estimate", Math.abs(high(two.line) / high(one.line) - 2) < 0.15, { one: one.line, two: two.line });

  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(2000);
  await prep();
  await faces("owner");
} catch (e) {
  row("the check ran to the end", false, String(e?.stack ?? e));
} finally {
  api?.close();
  await app.stop();
}
