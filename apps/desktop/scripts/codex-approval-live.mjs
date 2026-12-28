/**
 * Live check and captures for Codex's command and file-change approvals, in light and dark.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/codex-approval-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Codex. One
 * session asks to run a command whose request carries a reason of its own words. Its card in the
 * transcript must lead with "Run this command?", draw the command, and quote the reason under it; a
 * second session's request, waiting behind the one on screen, must say "Run a command" in the
 * approval popup with the command in its well. Then a file change that can write anywhere in its
 * folder: its card is titled by the file and names the folder, and so does the popup.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-codex-approval-live");
fs.mkdirSync(OUT, { recursive: true });

const COMMAND = "rm -rf build && pnpm build";
const REASON = "Clear the old build output before rebuilding";
const exec = { kind: "tool", name: "exec_command", needsPermission: true, asksInFullAccess: true, input: { command: COMMAND, cwd: "/Users/ada/atlas" },
  title: COMMAND, reason: REASON, result: "ok" };
const ROOT = "/Users/ada/atlas";
const PATCH_REASON = "Point the docs at the new API";
const patch = { kind: "tool", name: "apply_patch", needsPermission: true, asksInFullAccess: true, input: { itemId: "patch_1", grantRoot: ROOT },
  title: "Edit README.md", reason: PATCH_REASON, writeRoot: ROOT, result: "ok" };
const WRITES = `Can write anywhere in ${ROOT} for this session`;
const SCRIPT = [{ on: "CA run", emit: [exec] }, { on: "CA patch", emit: [patch] }];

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
  };
}

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-codex-approval-script-"));
const scriptFile = path.join(scratchDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-codex-approval-home-"));

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "codex-approval", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

// The first visible one: a transcript shown before stays mounted, hidden, with its own card.
const CARD = `[...document.querySelectorAll(".permission-card")].find((e) => e.offsetParent !== null)`;
const FRONT = `document.querySelector("section.ap .ap-front > .ap-card:not(.behind)")`;
const rectOf = (sel, pad = 0) => ev(`(() => { const e = ${sel}; if (!e) return null; const r = e.getBoundingClientRect();
  return { x: Math.max(0, r.x - ${pad}), y: Math.max(0, r.y - ${pad}), width: r.width + 2 * ${pad}, height: r.height + 2 * ${pad} }; })()`);
const textOf = (sel) => ev(`(${sel})?.textContent ?? null`);

async function shot(name, clip) {
  const file = path.join(OUT, `${name}.png`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 2 } } : {}) });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SHOT ${file}`);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const atlas = (await api.call("spaces.list", {}))[0];

  async function ask(title, text = "CA run") {
    const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "codex", permissionMode: "default", title });
    await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "waiting_permission", 30_000, `${title} waits`);
    return session;
  }
  const here = await ask("Rebuild the server");
  await ask("Rebuild the site");

  /** Reloads onto `session`'s transcript, its card on screen and the newest other request in the popup. */
  async function open(session, head) {
    await page.send("Page.reload", {});
    await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after reload");
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await ev(`window.realm?.motion?.set?.("off")`).catch(() => {});
    await until(() => ev(`[...document.querySelectorAll(".item-row")].some((r) => r.textContent.includes(${JSON.stringify(session.title)}))`), 20_000, "its row");
    await ev(`[...document.querySelectorAll(".item-row")].find((r) => r.textContent.includes(${JSON.stringify(session.title)})).click()`);
    // The reload restores the last transcript shown, whose card is on screen before the click lands.
    await until(async () => (await textOf(`${CARD}?.querySelector(".permission-head")`))?.trim() === head, 20_000, "the card in the transcript");
  }
  await open(here, "Run this command?");

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(1000);

    const head = await textOf(`${CARD}.querySelector(".permission-head")`);
    const drawn = await textOf(`${CARD}.querySelector(".permission-preview .cmd-line code")`);
    const reason = await textOf(`${CARD}.querySelector(".permission-reason")`);
    row(`${mode}: the card asks, draws the command, and quotes the reason`,
      head?.trim() === "Run this command?" && drawn?.trim() === COMMAND && reason === `“${REASON}”`, { head, drawn, reason });
    await shot(`${mode}-card`, await rectOf(CARD, 16));

    await until(() => ev(`!!${FRONT}`), 15_000, "the popup");
    const what = await textOf(`${FRONT}.querySelector(".ap-what")`);
    const well = await textOf(`${FRONT}.querySelector(".ap-well")`);
    row(`${mode}: the popup says Run a command, with the command in its well`, what === "Run a command" && well === COMMAND, { what, well });
    await shot(`${mode}-popup`, await rectOf(FRONT, 16));
    await shot(`${mode}-window`);
  }

  const docs = await ask("Update the docs", "CA patch");
  await ask("Update the changelog", "CA patch");
  await open(docs, "Edit README.md");
  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(1000);

    const head = await textOf(`${CARD}.querySelector(".permission-head")`);
    const writes = await textOf(`${CARD}.querySelector(".permission-write-root")`);
    const reason = await textOf(`${CARD}.querySelector(".permission-reason")`);
    row(`${mode}: a file change's card names its file and the folder it can write to`,
      head?.trim() === "Edit README.md" && writes === WRITES && reason === `“${PATCH_REASON}”`, { head, writes, reason });
    await shot(`${mode}-patch-card`, await rectOf(CARD, 16));

    await until(() => ev(`!!${FRONT}`), 15_000, "the popup");
    const what = await textOf(`${FRONT}.querySelector(".ap-what")`);
    const popupWrites = await textOf(`${FRONT}.querySelector(".ap-writes")`);
    row(`${mode}: the popup names the file change and the folder it can write to`, what === "Edit README.md" && popupWrites === WRITES, { what, writes: popupWrites });
    await shot(`${mode}-patch-popup`, await rectOf(FRONT, 16));
    await shot(`${mode}-patch-window`);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scratchDir, { recursive: true, force: true });
}
