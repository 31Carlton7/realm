/**
 * Live check: a message an agent types into another session through Realm's window is the agent's.
 * (run with: pnpm build && node apps/desktop/scripts/agent-typed-turn-live.mjs)
 *
 * The BUILT app on a scratch home, with the scripted agent only. One session ("Driver") has the
 * `realm-app` tools; another ("Target") is open in the window with its prompter focused. The Driver's
 * script presses keys in Realm's window with `app_act`: it types a prompt into the Target's prompter
 * and presses Enter. The Target's script answers that prompt by calling `space_create`, which only a
 * turn the person started may do.
 *
 * Must hold:
 *   1. The Target's message is recorded as the Driver's (`from`), and the transcript row says so.
 *   2. `space_create` in that turn is refused as "not by the person", and no space is made.
 *   3. Right after, the person types into the same prompter (real key input over CDP, which main did
 *      not mark) and sends: that message is the person's, and `space_create` in its turn makes the space.
 *
 * Captures the Target's transcript. Every session is `agentKind: "fake"`; the onboarding session,
 * which takes a real engine, is never sent a word. Nothing is billed; touches only its scratch home.
 */
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const out = process.env.LIVE_OUT ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), "../.verify/agent-typed-turn-live");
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

// What the Driver's agent types, one key at a time, into whatever has focus: the Target's prompter.
const AGENT_WORDS = "agentgate";
const PERSON_WORDS = "persongate";
const key = (k) => ({ kind: "call", tool: "realm-app__app_act", input: { action: { kind: "key", key: k } } });
const SCRIPT = [
  { on: "drive the window", emit: [...[...AGENT_WORDS].map(key), key("Enter"), { kind: "text", text: "Pressed Enter in the other session." }] },
  { on: AGENT_WORDS, emit: [{ kind: "call", tool: "realm-workspace__space_create", input: { name: "Made by the agent" } }, { kind: "text", text: "Tried." }] },
  { on: PERSON_WORDS, emit: [{ kind: "call", tool: "realm-workspace__space_create", input: { name: "Made by the person" } }, { kind: "text", text: "Made it." }] },
];

fs.mkdirSync(out, { recursive: true });
const scriptDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-agent-typed-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js(SCRIPT));
const app = await launchLiveApp({
  name: "agent-typed-turn",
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
  await api.call("mcp.setProviderEnabled", { spaceId: space.id, name: "realm-app", enabled: true });
  // The onboarding session runs a real engine. It goes before anything is typed in the window, so no
  // key an agent or this check presses can ever reach it and bill anyone.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) {
    if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  }
  const made = async (title) => { const r = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title }); return { ...r.session, itemId: r.itemId }; };
  const target = await made("Target");
  const driver = await made("Driver");

  const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  await until(() => ev(`!!${STORE}`), 15_000, "the store");
  await until(() => ev(`!!document.querySelector('.sb-row[data-session=${js(target.id)}]')`), 20_000, "the Target's row");
  await ev(`(async () => { await ${STORE}.getState().openItem(${js(target.itemId)}); return true; })()`);
  // The prompter in the pane that shows the Target (its title is in the pane, the Driver's is not).
  // Found once, while only the Target's pane names it, and marked for the rest of the run.
  const prompter = `(document.querySelector('textarea[data-live-target]') ?? (() => { const t = [...document.querySelectorAll('.panehost textarea')].find((t) => { const p = t.closest('.panehost'); return p.innerText.includes('Target') && !p.innerText.includes('Driver'); }); t?.setAttribute('data-live-target', ''); return t; })())`;
  await until(() => ev(`!!(${prompter})`), 15_000, "the Target's prompter");
  const focus = () => ev(`(() => { const t = ${prompter}; t.focus(); return document.activeElement === t; })()`);
  check("the Target's prompter has focus", await focus());
  const kinds = (await api.call("sessions.list", { spaceId: space.id })).map((s) => s.agentKind);
  check("every session in the space is the scripted agent", kinds.every((k) => k === "fake"), kinds);
  if (!kinds.every((k) => k === "fake")) throw new Error("a real engine is in the space; not driving the window");

  const events = async (id) => (await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000 })).map((e) => e.event);
  const toolResults = async (id) => (await events(id)).filter((e) => e.type === "tool_result").map((e) => e.payload);
  const userMessages = async (id) => (await events(id)).filter((e) => e.type === "user_message").map((e) => e.payload);

  // 1–2: the agent drives the window.
  await api.call("sessions.send", { id: driver.id, text: "drive the window" });
  const refused = await until(async () => (await toolResults(target.id))[0] ?? null, 60_000, "the Target's space_create");
  const [agentMsg] = await userMessages(target.id);
  check("the agent-typed message is recorded as the Driver's", agentMsg?.text === AGENT_WORDS && agentMsg?.from?.sessionId === driver.id, agentMsg);
  check("space_create in that turn is refused as not the person's", refused.isError === true && String(refused.content).includes("not by the person"), refused);
  const spacesAfterAgent = (await api.call("spaces.list", {})).map((s) => s.name);
  check("no space was made by the agent's turn", !spacesAfterAgent.includes("Made by the agent"), spacesAfterAgent);
  await until(async () => (await api.call("sessions.get", { id: driver.id })).status === "idle", 20_000, "the Driver settles");
  const driverResults = await toolResults(driver.id);
  check("every app_act the Driver made went through", driverResults.length === AGENT_WORDS.length + 1 && driverResults.every((r) => !r.isError), driverResults.filter((r) => r.isError));

  await until(async () => (await api.call("sessions.get", { id: target.id })).status === "idle", 20_000, "the Target settles");
  const row = await until(() => ev(`(() => { const r = [...document.querySelectorAll('.msg-user-row[data-from]')].find((r) => r.innerText.includes(${js(AGENT_WORDS)})); if (!r) return null;
    r.scrollIntoView({ block: "center" }); return r.innerText; })()`), 10_000, "the transcript row").catch(() => null);
  check("the transcript row names the Driver, not the person", typeof row === "string" && row.includes("Driver"), row);
  await sleep(400);
  const shot = path.join(out, "agent-typed-row.png");
  await app.screenshot(shot);
  console.log(`shot ${shot}`);

  // 3: the person, right after the drive, types into the same prompter and sends.
  check("the prompter still has focus for the person", await focus());
  for (const ch of PERSON_WORDS) {
    await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch });
    await app.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
  }
  await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await app.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  const allowed = await until(async () => (await toolResults(target.id))[1] ?? null, 30_000, "the person's space_create");
  const personMsg = (await userMessages(target.id))[1];
  check("the person's message is theirs (no from)", personMsg?.text === PERSON_WORDS && personMsg.from === undefined, personMsg);
  check("space_create in the person's turn makes the space", allowed.isError === false, allowed);
  const spacesAfterPerson = (await api.call("spaces.list", {})).map((s) => s.name);
  check("the person's space exists", spacesAfterPerson.includes("Made by the person"), spacesAfterPerson);
  await until(async () => (await api.call("sessions.get", { id: target.id })).status === "idle", 20_000, "the Target settles again");
  await sleep(400);
  const both = path.join(out, "agent-then-person.png");
  await ev(`(() => { const rows = document.querySelectorAll('.msg-user-row'); rows[rows.length - 1]?.scrollIntoView({ block: "end" }); return true; })()`);
  await app.screenshot(both);
  console.log(`shot ${both}`);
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
