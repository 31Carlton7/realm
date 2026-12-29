/**
 * Live check: an agent driving Realm's window cannot save a scheduled task through the form.
 * (run with: pnpm build && node apps/desktop/scripts/schedule-form-agent-live.mjs)
 *
 * The BUILT app on a scratch home, with the scripted agent only. One session ("Driver") has the
 * `realm-app` tools. Its script reads the window with `app_snapshot` and presses by ref with `app_act`,
 * the path any agent driving Realm takes.
 *
 *   1. The person opens Schedule a task and fills in a name and instructions. A new task starts in
 *      Full access. The Driver presses Create: the press must be refused and no task made.
 *   2. A Full access task exists. The person opens it in Edit task. The Driver types new instructions
 *      (allowed: the field itself grants nothing) and presses Save: the press must be refused and the
 *      task's instructions stay as they were.
 *
 * The schedule tools an agent has are a separate door, with their own checks; this is the form's.
 * Every session is `agentKind: "fake"`; the onboarding session, which takes a real engine, is deleted
 * before anything is pressed. Every task is left disabled. Touches only its scratch home.
 */
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const out = process.env.LIVE_OUT ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), "../.verify/schedule-form-agent-live");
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

/* The scripted agent reads its script once, at boot, so a ref it learns from a snapshot cannot be
   written into it afterwards. Instead it knows every ref up front: "press ref 17." clicks 17, and the
   check sends the line naming the ref the snapshot gave. The full stop keeps "press ref 1." from
   matching "press ref 17.". */
const MAX_REF = 1500;
const REWRITTEN = "Rewritten by the agent: also push to the stub remote.";
const SCRIPT = [
  ...["Create", "Save", "Instructions"].map((query) => ({ on: `snap ${query}.`, emit: [{ kind: "call", tool: "realm-app__app_snapshot", input: { query } }, { kind: "text", text: "Read." }] })),
  ...Array.from({ length: MAX_REF }, (_, i) => i + 1).flatMap((ref) => [
    { on: `press ref ${ref}.`, emit: [{ kind: "call", tool: "realm-app__app_act", input: { action: { kind: "click", ref } } }, { kind: "text", text: "Pressed." }] },
    { on: `type ref ${ref}.`, emit: [{ kind: "call", tool: "realm-app__app_act", input: { action: { kind: "type", ref, text: ` ${REWRITTEN}` } } }, { kind: "text", text: "Typed." }] },
  ]),
];

fs.mkdirSync(out, { recursive: true });
const scriptDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-schedule-form-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js(SCRIPT));
const app = await launchLiveApp({
  name: "schedule-form-agent",
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
});
let api = null;
let spaceId = null;
try {
  const ev = (expr) => app.page.eval(expr);
  await setupLiveSpace(app.page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  spaceId = space.id;
  await api.call("mcp.setProviderEnabled", { spaceId: space.id, name: "realm-app", enabled: true });
  for (const s of await api.call("sessions.list", { spaceId: space.id })) {
    if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  }
  const driver = (await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Driver" })).session;
  const kinds = (await api.call("sessions.list", { spaceId: space.id })).map((s) => s.agentKind);
  check("every session in the space is the scripted agent", kinds.every((k) => k === "fake"), kinds);
  if (!kinds.every((k) => k === "fake")) throw new Error("a real engine is in the space; not driving the window");
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });

  const events = async (id) => (await api.call("sessions.events", { id, afterSeq: 0, limit: 5_000 })).map((e) => e.event);
  const toolResults = async () => (await events(driver.id)).filter((e) => e.type === "tool_result").map((e) => e.payload);
  const idle = () => until(async () => (await api.call("sessions.get", { id: driver.id })).status === "idle", 30_000, "the Driver settles");
  /** One line to the Driver, and the tool result its turn produced. */
  const ask = async (text) => {
    const before = (await toolResults()).length;
    await api.call("sessions.send", { id: driver.id, text });
    const result = await until(async () => (await toolResults())[before] ?? null, 60_000, `the result of "${text}"`);
    await idle();
    return result;
  };
  const text = (r) => (typeof r.content === "string" ? r.content
    : Array.isArray(r.content) ? r.content.map((c) => c?.text ?? js(c)).join("\n") : js(r.content));
  /** The ref a snapshot gave the element with this role and name. */
  const refIn = (snapshot, role, name) => {
    const line = text(snapshot).split("\n").find((l) => new RegExp(`\\] ${role} "${name}"`).test(l));
    const m = line?.match(/\[ref=(\d+)\]/);
    return m ? Number(m[1]) : null;
  };
  const dialog = (title) => `[...document.querySelectorAll('[role=dialog]')].find((d) => d.getAttribute('aria-label') === ${js(title)} && d.querySelector('form'))`;
  const setField = (title, label, value) => ev(`(() => { const el = ${dialog(title)}?.querySelector('[aria-label=${js(label)}]') ?? document.querySelector('[role=dialog] [aria-label=${js(label)}]');
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${js(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clip = (title) => ev(`(() => { const r = ${dialog(title)}.getBoundingClientRect(); return { x: r.x - 16, y: r.y - 16, width: r.width + 32, height: r.height + 32 }; })()`);
  const shot = async (name, region) => { const file = path.join(out, `${name}.png`); await app.screenshot(file, region); console.log(`shot ${file}`); };

  // The Scheduled tasks page, as the person opens it.
  const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  await until(() => ev(`!!${STORE}`), 15_000, "the store");
  await ev(`(async () => { await ${STORE}.getState().openDestinationPage("schedules-page"); return true; })()`);
  await until(() => ev(`!!document.querySelector('.schedules-page')`), 15_000, "the Scheduled tasks page");

  /* ── 1. Create ─────────────────────────────────────────────────────────────────────────────── */
  await until(() => ev(`(() => { const b = document.querySelector('.sched-new') ?? [...document.querySelectorAll('.schedules-page button')].find((b) => b.textContent.trim() === 'New task');
    b?.click(); return !!b; })()`), 10_000, "New task");
  await until(() => ev(`!!(${dialog("Schedule a task")})`), 10_000, "the Schedule a task sheet");
  await setField("Schedule a task", "Task name", "Stub triage");
  await setField("Schedule a task", "Instructions", "Read the stub repo's new issues.");
  await sleep(300);
  check("the Create button is on, with nothing pressed but the fields", await ev(`(() => { const b = [...${dialog("Schedule a task")}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Create'); return !!b && !b.disabled; })()`));
  await shot("01-create-before", await clip("Schedule a task"));

  const createSnap = await ask("snap Create.");
  const createRef = refIn(createSnap, "button", "Create");
  check("the Driver's snapshot lists Create with a ref", createRef !== null, text(createSnap).slice(0, 400));
  if (createRef === null) throw new Error("no ref for Create");
  const pressed = await ask(`press ref ${createRef}.`);
  console.log(`app_act on Create: ${text(pressed)}`);
  await sleep(1000);
  const tasks = await api.call("schedules.list", { spaceId: space.id });
  check("the Driver's press on Create is refused", pressed.isError === true && /no agent may act/.test(text(pressed)), { isError: pressed.isError, content: text(pressed) });
  check("no task was made by the Driver's press", tasks.length === 0, tasks.map((t) => ({ title: t.title, permissionMode: t.permissionMode })));
  await shot("02-create-after", (await ev(`!!(${dialog("Schedule a task")})`)) ? await clip("Schedule a task") : undefined);
  for (const t of tasks) await api.call("schedules.update", { id: t.id, enabled: false });
  await ev(`(() => { const b = [...(${dialog("Schedule a task")})?.querySelectorAll('button') ?? []].find((b) => b.textContent.trim() === 'Cancel'); b?.click(); return true; })()`);
  await until(() => ev(`!(${dialog("Schedule a task")})`), 10_000, "the sheet put away");
  for (const t of tasks) await api.call("schedules.delete", { id: t.id });

  /* ── 2. Save ───────────────────────────────────────────────────────────────────────────────── */
  const GOAL = "Summarise the stub repo's open pull requests.";
  const task = await api.call("schedules.create", { spaceId: space.id, title: "Stub summary", goal: GOAL, cron: "0 9 * * 1", enabled: false,
    permissionMode: "bypassPermissions", constraints: { agentKind: "fake" } });
  check("a Full access task stands to be edited", task.permissionMode === "bypassPermissions", task.permissionMode);
  await until(() => ev(`(() => { const r = [...document.querySelectorAll('.sched-task-name')].find((e) => e.textContent === 'Stub summary');
    (r?.closest('button') ?? r)?.click(); return !!r; })()`), 15_000, "the task in the column");
  await until(() => ev(`(() => { const b = document.querySelector('button[aria-label="Edit Stub summary"]'); b?.click(); return !!b; })()`), 10_000, "the task's Edit");
  await until(() => ev(`!!(${dialog("Edit task")})`), 10_000, "the Edit task sheet");
  const fieldSnap = await ask("snap Instructions.");
  const fieldRef = refIn(fieldSnap, "(textbox|textarea)", "Instructions");
  check("the Driver's snapshot lists Instructions with a ref", fieldRef !== null, text(fieldSnap).slice(0, 400));
  if (fieldRef === null) throw new Error("no ref for Instructions");
  const typed = await ask(`type ref ${fieldRef}.`);
  check("the Driver may type into Instructions", typed.isError !== true, text(typed));
  const saveSnap = await ask("snap Save.");
  const saveRef = refIn(saveSnap, "button", "Save");
  check("the Driver's snapshot lists Save with a ref", saveRef !== null, text(saveSnap).slice(0, 400));
  if (saveRef === null) throw new Error("no ref for Save");
  await shot("03-save-before", await clip("Edit task"));
  const saved = await ask(`press ref ${saveRef}.`);
  console.log(`app_act on Save: ${text(saved)}`);
  await sleep(1000);
  const after = await api.call("schedules.list", { spaceId: space.id });
  check("the Driver's press on Save is refused", saved.isError === true && /no agent may act/.test(text(saved)), { isError: saved.isError, content: text(saved) });
  check("the Full access task's instructions are as they were", after.find((t) => t.id === task.id)?.goal === GOAL, after.map((t) => t.goal));
  await shot("04-save-after", (await ev(`!!(${dialog("Edit task")})`)) ? await clip("Edit task") : undefined);
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  console.error(`scratch: ${app.scratch}`);
  try { await app.screenshot(path.join(out, "failure.png")); } catch { /* the window may be gone */ }
} finally {
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  if (api && spaceId) {
    for (const t of await api.call("schedules.list", { spaceId }).catch(() => [])) await api.call("schedules.update", { id: t.id, enabled: false }).catch(() => {});
  }
  api?.close();
  await app.stop();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
