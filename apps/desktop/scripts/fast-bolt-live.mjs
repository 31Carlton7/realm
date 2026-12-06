/**
 * Live check and captures for the 3.0.2 report: the fast-mode bolt kept flashing, on the prompter's
 * model chip and in the model picker.
 *
 *   pnpm build && node apps/desktop/scripts/fast-bolt-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude (nothing
 * is billed), asks a session for fast mode, and in light and dark reads the bolt on the chip and in the
 * picker: its computed animation, and its opacity and colour over twelve samples spread across 1.5 s.
 * Shots of each, taken 1.5 s apart, are {mode}-chip-1.png, {mode}-chip-2.png, {mode}-picker-1.png and
 * {mode}-picker-2.png in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-fast-bolt-live");
fs.mkdirSync(OUT, { recursive: true });
const W = 1440, H = 900;
const TITLE = "Fast bolt";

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

const app = await launchLiveApp({
  name: "fast-bolt", inspect: true, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const emulate = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
};
const theme = async (api, mode) => {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
  await sleep(600);
};
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const shot = async (name, r, pad) => {
  const clip = { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2, scale: 1 };
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(data, "base64"));
  console.log(`SHOT ${name}`);
};

/** What the bolt is doing: the animation it carries, and twelve samples of what it looks like. */
const watch = async (sel) => {
  const first = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? getComputedStyle(e).animationName : null; })()`);
  const samples = [];
  for (let i = 0; i < 12; i++) {
    samples.push(await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const s = getComputedStyle(e); return { opacity: s.opacity, color: s.color }; })()`));
    await sleep(125);
  }
  const distinct = new Set(samples.map((s) => `${s.opacity} ${s.color}`));
  return { animation: first, distinct: distinct.size, first: samples[0] };
};

const CHIP_BOLT = `.composer button[aria-label="Model"] .chip-fast`;
const PICK_BOLT = `.model-picker .mp-bolt.bolt`;

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await emulate();
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  await advanceSetup(page, "welcome");
  await waitForSetup(page, "agent");
  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  await ev(`(() => { const input = document.querySelector('.onboarding #onboarding-space-name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Sandbox");
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  for (const step of ["space", "appearance", "extras"]) await advanceSetup(page, step);
  await until(() => ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();

  // The harness has said the default model can run fast mode, so the picker's row is lit, not refused.
  await api.call("settings.set", { key: "models.fastSupport", value: { "claude:": true } });
  const [space] = await api.call("spaces.list", {});
  await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", title: TITLE, permissionMode: "default" });
  const mine = async () => (await api.call("sessions.listAllFull", { profileId: null })).find((s) => s.title === TITLE);
  const { id } = await until(mine, 20_000, "the session");
  await api.call("sessions.setOptions", { id, fastMode: true });
  await until(async () => (await mine())?.fastMode === true, 5_000, "fast mode saved");

  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
    await until(() => ev(`!!document.querySelector(${JSON.stringify(CHIP_BOLT)})`), 20_000, "the bolt on the chip");
    await sleep(600);

    const chipBox = () => rectOf(`document.querySelector('.composer button[aria-label="Model"]')`);
    await shot(`${mode}-chip-1.png`, await chipBox(), 12);
    const chip = await watch(CHIP_BOLT);
    await sleep(1000);
    await shot(`${mode}-chip-2.png`, await chipBox(), 12);
    row(`${mode}: the chip's bolt carries no animation and looks the same across 1.5 s`, chip.animation === "none" && chip.distinct === 1, chip);

    await ev(`(document.querySelector('.composer button[aria-label="Model"]').click(), true)`);
    await until(() => ev(`!!document.querySelector(".model-picker .fastrow")`), 5_000, "the Fast mode row");
    // Switched on from the row itself when the session's request has not lit it.
    await ev(`(() => { const r = document.querySelector(".model-picker .fastrow"); if (r.getAttribute("aria-pressed") !== "true") r.click(); return true; })()`);
    await until(() => ev(`!!document.querySelector(${JSON.stringify(PICK_BOLT)})`), 10_000, "the bolt in the picker").catch(async (err) => { await app.screenshot(path.join(OUT, "picker-failure.png")).catch(() => {}); throw err; });
    await sleep(900); // the opening and the switch-on moment have run out
    const pickBox = () => rectOf(`document.querySelector(".model-picker")`);
    await shot(`${mode}-picker-1.png`, await pickBox(), 8);
    const pick = await watch(PICK_BOLT);
    await sleep(1000);
    await shot(`${mode}-picker-2.png`, await pickBox(), 8);
    row(`${mode}: the picker's bolt carries no animation and looks the same across 1.5 s`, pick.animation === "none" && pick.distinct === 1, pick);
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
