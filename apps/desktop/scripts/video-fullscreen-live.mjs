import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { launchLiveApp, until, sleep } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const out = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "video-fullscreen-proof-"));
fs.mkdirSync(out, { recursive: true });
const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const rapid = process.env.LIVE_PARTS === "rapid";
const app = await launchLiveApp({
  name: "video-exit-fullscreen",
  timeoutMs: 45_000,
  keep: true,
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"],
});
const { page } = app;
const quoted = JSON.stringify;
const facts = { head, rapid, checks: [] };
let socket;
try {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Full screen proof");
  socket = new WebSocket(`ws://127.0.0.1:${app.ports.server}`, tokenProtocols(await daemonToken(app.home)));
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let seq = 0;
  async function call(method, params) {
    const id = String(++seq);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.removeEventListener("message", receive);
        reject(new Error(`Timed out: ${method}`));
      }, 15_000);
      function receive(event) {
        const message = JSON.parse(event.data);
        if (message.id !== id) return;
        socket.removeEventListener("message", receive);
        clearTimeout(timer);
        if (message.ok) resolve(message.result);
        else reject(new Error(`${method}: ${message.error?.message}`));
      }
      socket.addEventListener("message", receive);
      socket.send(quoted({ id, method, params }));
    });
  }

  const session = await until(async () => (await call("sessions.listAllFull", {}))[0], 12_000, "setup session");
  await call("sessions.setAgent", { id: session.id, agentKind: "fake" });
  const [fake] = await call("sessions.listAllFull", {});
  assert.equal(fake.agentKind, "fake");
  const root = (await call("documents.spaceRoot", { spaceId: fake.spaceId })).root;
  assert(root.startsWith(app.home + path.sep), "expected a scratch Documents root");
  fs.mkdirSync(root, { recursive: true });
  const fixture = path.join(root, "Color bars.mp4");
  fs.copyFileSync(new URL("fixtures/video-fullscreen-color-bars.mp4", import.meta.url), fixture);
  await call("sessions.send", { id: fake.id, text: "The sample is at `" + fixture + "`.", attachments: [], mentions: [] });

  const getState = `(() => {
    const shell = document.querySelector(".app");
    if (!shell) return;
    for (let fiber = shell[Object.keys(shell).find((key) => key.startsWith("__reactFiber$"))]; fiber; fiber = fiber.return) {
      const store = fiber.memoizedProps?.value;
      if (typeof store?.getState === "function" && "toasts" in store.getState()) return store.getState();
    }
  })`;
  const button = (player, label) => `${player} button[aria-label="${label}"]`;
  const readButton = (selector) => page.eval(`(() => {
    const node = document.querySelector(${quoted(selector)});
    if (!node) return null;
    return {
      label: node.getAttribute("aria-label"),
      tooltip: node.title,
      paths: [...node.querySelectorAll("svg path")].map((path) => path.getAttribute("d")),
    };
  })()`);
  async function press(selector, scroll = false) {
    const { x, y } = await until(() => page.eval(`(() => {
      const node = document.querySelector(${quoted(selector)});
      if (!node) return null;
      if (${scroll}) node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      const rect = node.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`), 5_000, selector);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }
  async function exercise(variant, name, pair = null) {
    const player = `.video-player[data-variant="${variant}"]`;
    await until(() => page.eval(`document.querySelector(${quoted(player + " video")})?.readyState >= 1`), 25_000, `${name} video`);
    const enter = button(player, "Full screen");
    const exit = button(player, "Exit full screen");
    const inFullscreen = () => page.eval(`document.fullscreenElement?.matches(${quoted(player)}) === true`);
    for (const theme of ["dark", "light"]) {
      await page.eval(`(${getState})().setThemePref(${quoted(theme)})`);
      await until(() => page.eval(`document.documentElement.dataset.mode === ${quoted(theme)}`), 5_000, theme);
      // The DOM updates before macOS finishes moving the window between Spaces.
      if (!rapid) await sleep(1_400);
      assert.equal((await until(() => readButton(enter), 5_000, "the enter control")).tooltip, "Full screen (f)");
      await press(enter, true);
      const control = await until(async () => (await inFullscreen()) && readButton(exit), 8_000, "the exit control after fullscreenchange");
      assert.equal(control.tooltip, "Exit full screen (f)");
      assert(control.paths.length > 0);
      await sleep(550);
      assert(await inFullscreen(), `${name} ${theme} left fullscreen before capture`);
      const strip = await page.eval(`(() => {
        const rect = document.querySelector(${quoted(player + " .video-controls")}).getBoundingClientRect();
        const y = Math.floor(rect.top) - 16;
        return { x: 0, y, width: innerWidth, height: innerHeight - y };
      })()`);
      const tag = pair === null ? `${name}-${theme}` : `pair-${pair}-${name}-${theme}`;
      await app.screenshot(path.join(out, `${tag}.png`), strip);
      assert(await inFullscreen(), `${name} ${theme} left fullscreen during capture`);
      await press(exit);
      await until(() => page.eval("document.fullscreenElement === null"), 8_000, "exit via the button");
      assert.equal((await until(() => readButton(enter), 5_000, "the enter control after fullscreenchange")).label, "Full screen");
      facts.checks.push({ name, theme, pair, ...control, entered: true, exited: true });
      console.log(`${name} ${theme}: entered and exited full screen`);
    }
    if (!rapid) await sleep(1_400);
  }
  try {
    if (rapid) {
      for (let pair = 1; pair <= 6; pair++) await exercise("inline", "inline", pair);
    } else {
      await exercise("inline", "inline");
      await call("documents.openPath", { spaceId: fake.spaceId, environmentId: fake.environmentId, path: fixture, openedBy: fake.id });
      await exercise("pane", "documents");
    }
  } catch (error) {
    if (!rapid || !String(error).includes("left fullscreen")) throw error;
    facts.reentryLoss = String(error);
    console.log(facts.reentryLoss);
  }
} finally {
  fs.writeFileSync(path.join(out, "checks.json"), quoted(facts, null, 2) + "\n");
  socket?.close();
  await app.stop();
}
