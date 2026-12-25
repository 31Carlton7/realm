/**
 * Live check: Send now takes the turn while a lead is reading its agents' reports.
 * (run with: pnpm build && node apps/desktop/scripts/send-now-reports-turn-live.mjs)
 *
 * The BUILT app on a scratch home, with the scripted agent only. A lead is given a teammate whose
 * report lands at once, so Realm starts the lead's reports turn, and that turn holds a ten-minute
 * tool call: the long "Working" a person sees while a lead digests what came back. A message is
 * queued behind it, and the queue row's own Send now button is clicked in the window.
 *
 * Must hold:
 *   1. The queued row shows, with Send now, while the reports turn runs.
 *   2. After the click the message reaches the lead (its `user_message`, then its reply), and the
 *      queue is empty: it was not put back.
 *   3. The report counts as delivered, not as a delivery needing a retry.
 *
 * Captures the pane before and after the click into LIVE_OUT. Every session is `agentKind: "fake"`;
 * the onboarding session, which takes a real engine, is deleted before anything is sent. Nothing is
 * billed; touches only its scratch home.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const out = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-send-now-reports-turn");
const results = [];
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  results.push({ name, pass: !!cond, ...(detail !== undefined ? { detail } : {}) });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const QUEUED = "Stop and look at the login bug first";
const REPLY = "On it: looking at the login bug now.";
const SCRIPT = [
  { on: "Accomplish this goal:\n\nCheck the build", emit: [{ kind: "text", text: "The build is green." }] },
  { on: "[Realm] Your delegated agents have finished.", emit: [
    { kind: "text", text: "Reading the reports." },
    { kind: "tool", name: "Bash", input: { command: "sleep 600" }, result: "done", holdMs: 600_000 },
  ] },
  { on: QUEUED, emit: [{ kind: "text", text: REPLY }] },
];

fs.mkdirSync(out, { recursive: true });
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-send-now-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js(SCRIPT));
const app = await launchLiveApp({
  name: "send-now-reports-turn",
  timeoutMs: 120_000,
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
});
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  await setupLiveSpace(app.page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  // The onboarding session runs a real engine: gone before anything is sent.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) {
    if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  }
  const { session: lead, itemId } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Lead" });

  const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  await until(() => ev(`!!${STORE}`), 15_000, "the store");
  // Off first run's Ready shell without sending its draft, which goes to the real Claude.
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
  await until(() => ev(`!!document.querySelector('.sb-row[data-session=${js(lead.id)}]')`), 20_000, "the lead's row");
  await ev(`(async () => { await ${STORE}.getState().openItem(${js(itemId)}); return true; })()`);

  const events = async (id) => (await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000 })).map((e) => e.event);
  const prompts = async () => (await events(lead.id)).filter((e) => e.type === "user_message").map((e) => e.payload);
  const group = async () => (await api.call("delegation.running", { sessionId: lead.id })).groups?.find((x) => x.id === groupId) ?? null;
  const queued = async () => (await api.call("sessions.queued", { id: lead.id })).queued;

  const { groupId, childId } = await api.call("delegation.addTeammate", { sessionId: lead.id, agentKind: "fake", brief: "Check the build" });
  const childKind = (await api.call("sessions.get", { id: childId })).agentKind;
  check("the teammate is the scripted agent", childKind === "fake", childKind);
  if (childKind !== "fake") throw new Error("the teammate is on a real engine; stopping");
  check("the teammate is in a deferred group", typeof groupId === "string", groupId);
  await until(async () => (await events(lead.id)).some((e) => e.type === "tool_call" && e.payload.input?.command === "sleep 600"), 60_000, "the reports turn's long call");
  const [reportPrompt] = await prompts();
  check("the lead is in its reports turn", reportPrompt?.delegation?.kind === "reports" && (await api.call("sessions.get", { id: lead.id })).status === "running", reportPrompt?.delegation);
  const kinds = (await api.call("sessions.list", { spaceId: space.id })).map((s) => s.agentKind);
  check("every session in the space is the scripted agent", kinds.every((k) => k === "fake"), kinds);
  if (!kinds.every((k) => k === "fake")) throw new Error("a real engine is in the space; stopping");

  await api.call("sessions.send", { id: lead.id, text: QUEUED });
  const row = `[...document.querySelectorAll('.composer-queue-item')].find((r) => r.innerText.includes(${js(QUEUED)}))`;
  const shown = await until(() => ev(`(() => { const r = ${row}; return r && r.querySelector('.queue-send') ? r.innerText : null; })()`), 15_000, "the queued row");
  check("the queued row shows with Send now during the reports turn", shown.includes("Send now"), shown);
  // Unfold the queue so the shot shows the row and its Send now, then let the transcript fade in.
  await ev(`(() => { const f = document.querySelector('.composer-queue .queue-fold'); if (f?.getAttribute('aria-expanded') === 'false') f.click(); return true; })()`);
  await sleep(1_500);
  const before = path.join(out, "before-send-now.png");
  await app.screenshot(before);
  console.log(`shot ${before}`);

  // The real button, so the click goes the whole way: ComposerQueue → SessionPane → sessions.releaseQueued.
  check("Send now is clickable", await ev(`(() => { const b = ${row}?.querySelector('.queue-send'); if (!b || b.disabled) return false; b.click(); return true; })()`));
  const landed = await until(async () => (await prompts()).find((p) => p.text === QUEUED) ?? null, 30_000, "the message reaches the lead").catch(() => null);
  check("the message reached the lead", landed !== null);
  const replied = await until(async () => (await events(lead.id)).some((e) => e.type === "assistant_text" && e.payload.text === REPLY), 30_000, "the lead's reply").catch(() => false);
  check("the lead answered it", replied);
  const left = await queued();
  check("nothing was put back in the queue", left.length === 0, left.map((q) => q.text));
  await until(async () => (await api.call("sessions.get", { id: lead.id })).status === "idle", 20_000, "the lead settles").catch(() => null);
  // `delegation.running` lists every group not yet delivered; one needing a retry stays in it.
  const g = await group();
  check("the report counts as delivered, not as needing a retry", g === null, g?.status);
  await sleep(1_500);
  await ev(`(() => { const rows = document.querySelectorAll('.msg-user-row'); rows[rows.length - 1]?.scrollIntoView({ block: "end" }); return true; })()`);
  await sleep(1_000);
  const after = path.join(out, "after-send-now.png");
  await app.screenshot(after);
  console.log(`shot ${after}`);
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  console.error(`scratch: ${app.scratch}`);
  try { await app.screenshot(path.join(out, "failure.png")); } catch { /* the window may be gone */ }
} finally {
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  api?.close();
  await app.stop();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
