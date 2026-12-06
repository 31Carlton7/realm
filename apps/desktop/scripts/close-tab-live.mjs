/**
 * Live check and captures for the 3.0.2 report: ⌘W did not close the right-hand pane's tab.
 *
 *   pnpm build && node apps/desktop/scripts/close-tab-live.mjs
 *
 * Boots the built app quietly on a scratch home. Seeds a session whose reply ends in a realm-file
 * block, opens the note from it (which puts a Documents tab in the side panel), puts the caret in the
 * note — a text field, which is where ⌘W was swallowed — and sends a real ⌘W. In light and dark it
 * shoots the panel before and after ({mode}-before.png, {mode}-after.png) and checks the Documents tab
 * left the side panel while the session stayed.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-close-tab-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Survey notes";
const REPORT = "# Field survey, week two\n\nThe team logged forty markers on the ridge.\n";

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}\n  ${JSON.stringify(observed)}`);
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

const app = await launchLiveApp({ name: "close-tab", args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const page = app.page;
const ev = (expr) => page.eval(expr);
const CARD = `document.querySelector('.md-filecards button[aria-label^="Open survey.md"]')`;
const PANE = `[...document.querySelectorAll(".documents-pane")].find((p) => p.getBoundingClientRect().width > 0)`;
const state = () => ev(`(() => { const s = window.__liveStore.getState(); const panes = [...document.querySelectorAll(".documents-pane")].filter((p) => p.getBoundingClientRect().width > 0).length;
  return { documentsOnScreen: panes, items: s.items.filter((i) => i.kind === "documents").length, tabbedLeaf: JSON.stringify(s.layout).includes('"tabs"') }; })()`);

try {
  await setupLiveSpace(page, "Survey");
  await page.eval("location.reload()").catch(() => {});
  await until(() => ev(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = (await api.call("environments.list", { spaceId: space.id })).find((e) => e.kind === "primary").path;
  for (const s of await api.call("sessions.listAllFull", {})) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" }).catch(() => {});
  fs.mkdirSync(path.join(root, "notes"), { recursive: true });
  const report = path.join(root, "notes", "survey.md");
  fs.writeFileSync(report, REPORT);
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  const at = Date.now() - 60_000;
  const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const events = [
    [at, "user_message", { text: "Write up this week's survey.", attachments: [] }],
    [at + 1_000, "status", { status: "running" }],
    [at + 4_000, "assistant_text", { messageId: "m1", text: `Wrote it up.\n\n\`\`\`realm-file\n${report}\n\`\`\`\n` }],
    [at + 5_000, "status", { status: "idle" }],
  ];
  execFileSync("sqlite3", ["-cmd", ".timeout 5000", path.join(app.home, "realm.db"),
    `BEGIN;\n${events.map(([ts, type, payload]) => `INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (${q(session.id)}, ${ts}, ${q(type)}, ${q(JSON.stringify(payload))});`).join("\n")}\nCOMMIT;`]);

  await until(() => ev(`[...document.querySelectorAll(".item-row")].some((r) => r.textContent.includes(${JSON.stringify(TITLE)}))`), 20_000, "the session's row");
  await ev(`[...document.querySelectorAll(".item-row")].find((r) => r.textContent.includes(${JSON.stringify(TITLE)})).click()`);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 5_000, `${mode} mode`);
    await until(() => ev(`!!${CARD}`), 20_000, "the realm-file card");
    await ev(`${CARD}.click()`);
    await until(() => ev(`!!(${PANE})?.querySelector(".documents-editor")?.textContent.includes("Field survey")`), 30_000, "the note in the side panel");
    // The caret goes into the note: a text field is what held ⌘W back.
    await ev(`(() => { const e = ${PANE}.querySelector(".documents-editor [contenteditable], .documents-editor textarea, .documents-editor"); e.focus(); return true; })()`);
    await sleep(500);
    const before = await state();
    const focus = await ev(`(() => { const a = document.activeElement; return { tag: a?.tagName, editable: !!a?.isContentEditable || a?.tagName === "TEXTAREA" || a?.tagName === "INPUT" }; })()`);
    await app.screenshot(path.join(OUT, `${mode}-before.png`));
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", modifiers: 4, key: "w", code: "KeyW", windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 13 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 4, key: "w", code: "KeyW", windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 13 });
    await sleep(900);
    const after = await state();
    await app.screenshot(path.join(OUT, `${mode}-after.png`));
    const sessionStays = await ev(`[...document.querySelectorAll(".item-row")].some((r) => r.textContent.includes(${JSON.stringify(TITLE)}))`);
    row(`${mode}: ⌘W with the caret in the note closes the Documents tab and leaves the session`,
      before.documentsOnScreen === 1 && after.documentsOnScreen === 0 && sessionStays, { before, after, focus, sessionStays });
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
