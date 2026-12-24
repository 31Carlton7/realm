#!/usr/bin/env node
/**
 * The prompter's queue while a switch of agents writes its hand-off note, on the BUILT app, quietly,
 * with the fake agent only.
 *
 *   pnpm build
 *   node apps/desktop/scripts/handoff-wait-live.mjs [--out dir]
 *
 * The fake build registers no second agent to switch to and makes no model call, so the note is never
 * slow here. The server's `session.queue` broadcast is what the window acts on, so the check applies
 * that same broadcast (`handoff: true`, one message waiting) to the window's store, then lifts it as
 * the note's landing would, and captures the pane both times. The server half is covered by
 * `apps/server/src/sessions/switch-integration.test.ts`.
 */
import os from "node:os";
import path from "node:path";
import { launchLiveApp, until, sleep } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const OUT = arg("--out") ?? path.join(os.tmpdir(), "realm-handoff-wait-live");

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  const call = (method, params) => new Promise((res, rej) => {
    const i = String(++id);
    pending.set(i, (msg) => { pending.delete(i); msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`)); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  return { ready, call, close: () => ws.close() };
}

const STORE = `globalThis.__liveStore ??= (() => {
  const el = document.querySelector('.panehost') ?? document.querySelector('#root > *'); if (!el) return null;
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  for (let f = key ? el[key] : null; f; f = f.return) { const v = f.memoizedProps?.value;
    if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function') { const st = v.getState(); if (st && 'activeProfileId' in st && 'view' in st) return v; } }
  return null;
})(); !!globalThis.__liveStore`;

const app = await launchLiveApp({ name: "handoff-wait", fakeAgent: true, timeoutMs: 60_000 });
const rows = [];
const row = (what, ok, seen) => { rows.push({ what, ok, seen }); console.log(`${ok ? "PASS" : "FAIL"}  ${what}${seen === undefined ? "" : `  (${JSON.stringify(seen)})`}`); };
try {
  const { page } = app;
  const ev = (expr) => page.eval(expr);
  await setupLiveSpace(page, "Switch");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Health endpoint", permissionMode: "default" });
  const id = made.session.id;
  await api.call("sessions.send", { id, text: "Add a /healthz endpoint", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id })).status === "idle", 30_000, "the first turn");
  await until(() => ev(STORE), 20_000, "the window's store");
  // Off the first-run shell without sending its draft, which would start the real Claude.
  await ev(`__liveStore.setState({ onboardingSessionId: null }); true`);
  await ev(`(async () => { const s = __liveStore.getState(); await s.refreshItems(${JSON.stringify(space.id)}); await s.refreshSessions(${JSON.stringify(space.id)}); await s.openItem(${JSON.stringify(made.itemId)}); return true; })()`);
  await until(() => ev(`!!document.querySelector('.composer')`), 20_000, "the session's prompter");
  for (let i = 0; i < 2 && await ev(`!!document.querySelector('[role="dialog"].sheet, .whats-new')`); i++) {
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape" });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape" });
    await sleep(300);
  }

  const waiting = { id: "q-live", text: "Now add a test for it", attachments: [], ts: Date.now(), held: false };
  const apply = (handoff) => ev(`__liveStore.getState().applySessionQueue(${JSON.stringify(id)}, [${JSON.stringify(waiting)}], null, null, ${handoff}); true`);
  const folded = () => ev(`document.querySelector('.prompter-stack-line')?.textContent ?? ''`);
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await apply(true);
    await sleep(600);
    row(`${mode}: the folded queue says it waits for the hand-off note`, (await folded()).includes("Waiting for the hand-off note…"), await folded());
    await app.screenshot(path.join(OUT, `handoff-wait-${mode}-folded.png`));
    await ev(`document.querySelector('.prompter-stack-line')?.click(); true`);
    await sleep(500);
    const status = await ev(`document.querySelector('.composer-queue-item .queue-when')?.textContent ?? document.querySelector('.prompter-stack-meta')?.textContent ?? ''`);
    row(`${mode}: the open queue says what the message waits on`, /hand-off note/.test(status), status);
    await app.screenshot(path.join(OUT, `handoff-wait-${mode}-open.png`));
    await apply(false);
    await sleep(400);
    row(`${mode}: the status goes once the note lands`, !(await ev(`document.body.textContent.includes("hand-off note")`)), null);
    await ev(`__liveStore.getState().applySessionQueue(${JSON.stringify(id)}, [], null, null, false); true`);
    await sleep(400);
  }
  api.close();
} finally {
  await app.stop();
}
console.log(`\n${rows.filter((r) => r.ok).length}/${rows.length} passed; screenshots in ${OUT}`);
if (rows.some((r) => !r.ok)) process.exit(1);
