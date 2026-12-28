/**
 * Live check for voice mode (run with: pnpm build && node apps/desktop/scripts/voice-mode-live.mjs).
 *
 * The BUILT app, quiet, on a scratch home with the scripted agent. Nothing here opens a microphone or
 * plays a sound: a spoken message is sent the way voice mode sends one, as text marked spoken.
 *
 *   spoken   a message said aloud is marked Spoken over its bubble and a typed one is not, and the
 *            agent alone is told its reply will be heard.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-voice-mode-live");
fs.mkdirSync(OUT, { recursive: true });
const js = JSON.stringify;
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-voice-mode-"));
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "repeat this back", emit: [{ kind: "echo" }] },
  { on: "", emit: [{ kind: "text", text: "Two things changed today. Search now finds a note as soon as it is saved, and the nightly rebuild only runs when a file changed outside the app." }] },
]));

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params = {}) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
  };
}

const app = await launchLiveApp({
  name: "voice-mode", timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
const SHOWN = (sel) => `[...document.querySelectorAll(${js(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;

/** The window in each face, and `sel` alone beside it when one is named. */
async function shots(name, sel) {
  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 15_000, mode);
    await sleep(800);
    await app.screenshot(path.join(OUT, `${name}-${mode}.png`));
    if (sel) {
      const box = await ev(`(() => { const r = ${SHOWN(sel)}.getBoundingClientRect(); return { x: r.x - 16, y: r.y - 16, width: r.width + 32, height: r.height + 32 }; })()`);
      await app.screenshot(path.join(OUT, `${name}-close-${mode}.png`), box);
    }
  }
}

let api;
try {
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list");
  for (const [key, value] of Object.entries({ "ui.themeName.dark": "rosepine", "ui.themeName.light": "one", "ui.background": "off" })) await api.call("settings.set", { key, value });

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", permissionMode: "default", title: "Morning catch-up" });
  const events = async () => (await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 500 })).map((e) => e.event);
  const replies = async () => (await events()).filter((e) => e.type === "assistant_text").map((e) => e.payload.text);
  const send = async (message) => {
    const before = (await replies()).length;
    await api.call("sessions.send", { id: session.id, ...message });
    await until(async () => (await replies()).length > before && (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, "the reply");
  };

  // spoken
  await send({ text: "Hello, repeat this back to me.", spoken: true });
  const [echoed] = await replies();
  check("spoken: the agent is told the message was said aloud", echoed.includes("said this aloud in voice mode"), echoed);
  await send({ text: "What changed today?", spoken: true });
  await send({ text: "And what about yesterday?" });
  const said = (await events()).filter((e) => e.type === "user_message").map((e) => ({ text: e.payload.text, spoken: e.payload.spoken ?? false }));
  check("spoken: the log keeps the words alone, and marks the two that were spoken",
    js(said) === js([{ text: "Hello, repeat this back to me.", spoken: true }, { text: "What changed today?", spoken: true }, { text: "And what about yesterday?", spoken: false }]), said);

  // Setup's Ready screen holds the window until a reload.
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sb-sessions .item-row") && !document.querySelector("[data-onboarding-ready]")`), 30_000, "the window after a reload");
  await until(() => ev(`(() => { const b = [...document.querySelectorAll(".sb-sessions .item-row")].find((e) => e.textContent.includes("Morning catch-up")); b?.click(); return !!b; })()`), 15_000, "the session's row");
  await until(() => ev(`document.querySelectorAll(".transcript-col .msg-user-row").length === 3`), 20_000, "the transcript");
  const marks = await ev(`[...document.querySelectorAll(".transcript-col .msg-user-row")].map((r) => r.querySelector(".msg-spoken")?.textContent ?? null)`);
  check("spoken: the transcript says so over those two alone", js(marks) === js(["Spoken", "Spoken", null]), marks);
  await shots("1-spoken", ".transcript-col .msg-user-row[data-spoken]");
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
  await app.screenshot(path.join(OUT, "failed.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
