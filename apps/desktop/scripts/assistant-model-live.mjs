/**
 * Live check: the Assistant model row in Settings ▸ Keys ▸ Meeting assistant, on the built app, with
 * nothing billed.
 *
 *   pnpm build && node apps/desktop/scripts/assistant-model-live.mjs
 *
 * Boots the built app quietly on a scratch home under the rig's default env, so the assistant's answers
 * are the scripted ones and no Claude request is made. Sets the Quick chat model to Haiku, asks for an
 * answer (it must start on Haiku), opens the row, picks Opus in the same picker the prompter uses, and
 * reads back that the pick is stored as `assistantModel` and that the next answer starts on it, while
 * the Quick chat model is unchanged. Then "Use the Quick chat model" must put the assistant back on
 * Haiku. Pictures of the row, light and dark, in the default themes and in the owner's (Atomize by
 * night, One by day, Sky Canyon behind), go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-assistant-model-live");
fs.mkdirSync(OUT, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + js(detail) : ""}`);
};

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

function rpc(port, token, onEvent) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
    else if (msg.event) onEvent(msg.event, msg.payload);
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

const T0 = Date.now();
const lines = [{ source: "them", text: "So how many seats would we need for a team of twelve?", start: 0, end: 3_000, at: T0 }];
const answers = [];

const app = await launchLiveApp({
  name: "assistant-model", timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
const ROW = '[data-setting="assistant-model"]';
try {
  await until(() => ev(`!!document.querySelector('.onboarding input:not([type=radio])')`), 30_000, "onboarding");
  await ev(`(() => { const input = document.querySelector('.onboarding input:not([type=radio])');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Realm"); input.dispatchEvent(new Event("input", { bubbles: true }));
    input.closest("form").requestSubmit(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  const api = rpc(app.ports.server, await daemonToken(app.home), (event, payload) => { if (event === "meetings.answer") answers.push(payload); });
  await api.ready;

  const answerModel = async () => {
    const { answerId } = await api.call("meetings.answer", { lines, customInfo: "", trigger: "key" });
    await until(async () => answers.some((e) => e.answerId === answerId && (e.t === "done" || e.t === "error")), 30_000, "the answer");
    return answers.find((e) => e.answerId === answerId && e.t === "start")?.model ?? null;
  };
  const rowChip = () => ev(`document.querySelector('${ROW} button[aria-label="Model"]')?.textContent ?? null`);
  const openRow = async () => {
    await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open"); true`);
    await until(() => ev(`!!document.querySelector('input[name="settings-page-tab"][value="keys"]')`), 10_000, "Settings");
    await ev(`document.querySelector('input[name="settings-page-tab"][value="keys"]').click(); true`);
    await until(() => ev(`!!document.querySelector('${ROW} button[aria-label="Model"]')`), 10_000, "the Assistant model row");
    await ev(`document.querySelector('${ROW}').scrollIntoView({ block: "center" }); true`);
    await sleep(500);
  };
  const shoot = async (name) => {
    const box = await ev(`(() => { const r = document.querySelector('${ROW}').closest(".sp-card").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, box.x - 20), y: Math.max(0, box.y - 20), width: box.w + 40, height: box.h + 40, scale: 1 } });
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
    console.log(`SHOT ${path.join(OUT, `${name}.png`)}`);
  };
  const setMode = async (mode) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(600);
  };
  const pickOpus = async () => {
    await ev(`document.querySelector('${ROW} button[aria-label="Model"]').click(); true`);
    await until(() => ev(`!!document.querySelector('[role="dialog"][aria-label="Model picker"]')`), 5_000, "the picker");
    await ev(`(() => { const o = [...document.querySelectorAll('[role="dialog"][aria-label="Model picker"] [role="option"]')].find((r) => /Opus/.test(r.textContent)); o.click(); return true; })()`);
  };

  await api.call("settings.set", { key: "quickChatModel", value: { agentKind: "claude", model: "claude-haiku-5-5" } });
  check("before a pick, the assistant answers on the Quick chat model", await answerModel() === "claude-haiku-5-5");
  await openRow();
  check("and the row says it follows the Quick chat model", /Follows the Quick chat model/.test(await ev(`document.querySelector('${ROW}').innerText`)));
  check("with no way back offered", await ev(`![...document.querySelectorAll('${ROW} button')].some((b) => /Use the Quick chat model/.test(b.textContent))`));
  check("and no other agent's model in its picker", await (async () => {
    await ev(`document.querySelector('${ROW} button[aria-label="Model"]').click(); true`);
    await until(() => ev(`!!document.querySelector('[role="dialog"][aria-label="Model picker"]')`), 5_000, "the picker");
    const others = await ev(`[...document.querySelectorAll('[role="dialog"][aria-label="Model picker"] [role="option"]')].filter((r) => /GPT|Gemini|Codex/.test(r.textContent)).length`);
    await ev(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true`);
    await sleep(300);
    return others === 0;
  })());

  const looks = [{ name: "default", his: false }, { name: "his", his: true }];
  for (const look of looks) {
    if (look.his) {
      fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
      fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
      for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
      await page.send("Page.reload");
      await until(() => ev(`!!document.querySelector(".app") && !document.querySelector(".onboarding")`), 30_000, "the window after the look");
      await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
    }
    for (const mode of ["light", "dark"]) {
      await setMode(mode);
      await openRow();
      await shoot(`row-follows-${look.name}-${mode}`);
    }
  }

  await pickOpus();
  await until(async () => (await api.call("settings.get", { key: "assistantModel" })).value?.agentKind === "claude", 5_000, "the pick stored");
  const stored = (await api.call("settings.get", { key: "assistantModel" })).value;
  check("the pick is stored as assistantModel, on Claude, on Opus", stored?.agentKind === "claude" && /opus/.test(stored?.model ?? ""), stored);
  check("the Quick chat model is unchanged", (await api.call("settings.get", { key: "quickChatModel" })).value?.model === "claude-haiku-5-5");
  check("the chip names Opus", /Opus/.test(await rowChip() ?? ""), await rowChip());
  const used = await answerModel();
  check("the next answer starts on the pick", used === stored.model, used);
  for (const look of looks.slice().reverse()) {
    for (const mode of ["light", "dark"]) {
      await setMode(mode);
      await openRow();
      await shoot(`row-opus-${look.name}-${mode}`);
    }
    break;
  }

  await ev(`[...document.querySelectorAll('${ROW} button')].find((b) => /Use the Quick chat model/.test(b.textContent)).click(); true`);
  await until(async () => (await api.call("settings.get", { key: "assistantModel" })).value === "", 5_000, "the pick cleared");
  check("going back puts the assistant on the Quick chat model again", await answerModel() === "claude-haiku-5-5");
  check("the row follows again", /Follows the Quick chat model/.test(await ev(`document.querySelector('${ROW}').innerText`)));
  check("and the row promises nothing about being undetectable", !/undetectable|invisible/i.test(await ev(`document.querySelector('${ROW}').innerText`)));
  api.close();
} finally {
  await app.stop();
}
