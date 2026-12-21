/**
 * Live check: an agent controls Realm by chat (#1225 batch 1) through the BUILT server's real gateway.
 * (run with: pnpm --filter @realm/server build && LIVE_OUT=<dir> node apps/desktop/scripts/chat-control-live.mjs)
 *
 * Boots the built server (no window) on a scratch REALM_HOME with the scripted agent, on Ask each
 * time. A session's agent calls each new tool over its own MCP connection; the person's cards are
 * answered over RPC, and every change is read back over RPC from the stores that own it:
 *
 *   - session_move files a session in another space (card shown), and it is there;
 *   - session_update renames and archives a session, and the sidebar row says so;
 *   - session_set_model turns fast mode on, and refuses a permission mode;
 *   - space_update renames and recolours a space; space_skills_set turns a skill off;
 *   - session_open opens a session in another space, on a card;
 *   - refused, with nothing changed: another profile's space, a turn another session started, and a
 *     delegated child.
 *
 * Every `sessions.send` over RPC is a turn the person started. Writes `results.json` and `summary.md`
 * to LIVE_OUT. Ports: LIVE_SERVER_PORT (8796). Touches only a scratch dir. Bills nothing.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, handOverAppToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PORT = Number(process.env.LIVE_SERVER_PORT ?? 8796);
const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-chat-control-live");
fs.mkdirSync(OUT, { recursive: true });
const scratch = fs.mkdtempSync(path.join(process.env.LIVE_SCRATCH_ROOT ?? os.tmpdir(), "realm-chat-control-live-"));
const home = path.join(scratch, "home");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  results.push({ check: name, pass: !!cond, detail });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ""}`);
};

const call = (on, tool) => ({ on, emit: [{ kind: "call", tool, input: {}, argsFromMessage: true }] });
// First match wins: the two that carry another step's trigger inside their arguments go first.
const SCRIPT = [
  call("S-delegate ", "realm-agent__agent_start"),
  // A child's goal reaches it wrapped in Realm's delegation preamble, so its step takes no JSON.
  { on: "S-child-rename", emit: [{ kind: "call", tool: "realm-workspace__space_update", input: { name: "Hijacked" } }] },
  call("S-open ", "realm-workspace__session_open"),
  call("S-move ", "realm-workspace__session_move"),
  call("S-update ", "realm-workspace__session_update"),
  call("S-model ", "realm-workspace__session_set_model"),
  call("S-space ", "realm-workspace__space_update"),
  call("S-skills ", "realm-workspace__space_skills_set"),
  call("S-list ", "realm-workspace__space_list"),
];
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));

let server = null;
async function boot() {
  server = spawnLiveElectron([path.join(repoRoot, "apps/server/dist/main.js")], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", REALM_HOME: home, REALM_PORT: String(PORT), REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_SCRIPT: scriptFile, REALM_APP_TOKEN_STDIN: "1" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  handOverAppToken(server, home);
  let out = "";
  server.stdout.on("data", (b) => { out += b; });
  let errs = "";
  server.stderr.on("data", (b) => { errs += b; });
  for (let i = 0; i < 300 && !out.includes('"ready"'); i++) await sleep(100);
  if (!out.includes('"ready"')) throw new Error(`server did not come up: ${out.slice(0, 400)} ${errs.slice(-1500)}`);
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, tokenProtocols(await daemonToken(home)));
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  let n = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  const rpc = (method, params) => new Promise((res, rej) => {
    const id = String(++n);
    pending.set(id, (msg) => (msg.ok === false || msg.error ? rej(new Error(`${method}: ${JSON.stringify(msg.error)}`)) : res(msg.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { rpc, close: () => ws.close() };
}

async function until(read, what, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await read();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

async function main() {
  const s = await boot();
  const { rpc } = s;
  const events = async (id) => (await rpc("sessions.events", { id, afterSeq: 0, limit: 5000 })).map((e) => e.event);
  const results_ = async (id) => (await events(id)).filter((e) => e.type === "tool_result").map((e) => e.payload);
  const cards = async (id) => (await events(id)).filter((e) => e.type === "permission_request").map((e) => e.payload);
  const session = async (id) => (await rpc("sessions.listAllFull", {})).find((x) => x.id === id);

  /** The person types `tag {args}` into `id`; answers the card with `card` when one comes; the tool's answer. */
  async function ask(id, tag, args, card) {
    const before = (await results_(id)).length;
    const cardsBefore = (await cards(id)).length;
    await rpc("sessions.send", { id, text: `${tag}${JSON.stringify(args)}` });
    let shown = null;
    if (card) {
      shown = await until(async () => (await cards(id))[cardsBefore], `${tag} card`);
      await rpc("sessions.respondPermission", { id, requestId: shown.requestId, decision: card });
    }
    const answer = await until(async () => (await results_(id))[before], `${tag} answer`);
    await until(async () => (await session(id))?.status === "idle", `${tag} idle`);
    return { answer, card: shown ? { toolName: shown.toolName, title: shown.title } : null };
  }

  const me = (await rpc("profiles.list", {}))[0];
  const them = await rpc("profiles.create", { name: "Work" });
  const realm = await rpc("spaces.create", { profileId: me.id, name: "Realm" });
  const infragrid = await rpc("spaces.create", { profileId: me.id, name: "Infragrid" });
  const taxes = await rpc("spaces.create", { profileId: them.id, name: "Taxes" });
  const make = async (spaceId, title) => {
    const { session: x } = await rpc("sessions.create", { spaceId, agentKind: "fake" });
    if (title) await rpc("items.update", { id: (await rpc("items.list", { spaceId })).find((i) => i.refId === x.id).id, title });
    await rpc("sessions.setOptions", { id: x.id, permissionMode: "default" });
    return x;
  };
  const caller = await make(realm.id, "Realm assistant");
  const target = await make(realm.id, "Fix login");
  await rpc("sessions.send", { id: target.id, text: "hello" }); // it has run: its checkout travels with it
  await until(async () => (await session(target.id))?.status === "idle", "target's first turn");

  // 1. session_move, on an always-shown card.
  const moved = await ask(caller.id, "S-move ", { sessionId: target.id, spaceId: infragrid.id }, "allow");
  const afterMove = await session(target.id);
  check("session_move shows a card naming both spaces", moved.card?.title === `Move the session "${target.title}" from "Realm" to "Infragrid"` || /from "Realm" to "Infragrid"/.test(moved.card?.title ?? ""), moved.card);
  check("session_move moves the session into Infragrid", !moved.answer.isError && afterMove.spaceId === infragrid.id, { answer: moved.answer.content, spaceId: afterMove.spaceId });
  check("its sidebar row is in Infragrid now", (await rpc("items.list", { spaceId: infragrid.id })).some((i) => i.refId === target.id));

  // 2. Refused: another profile's space, with no card and nothing moved.
  const foreign = await ask(caller.id, "S-move ", { sessionId: target.id, spaceId: taxes.id });
  check("session_move refuses another profile's space", foreign.answer.isError && /no space/.test(foreign.answer.content) && (await session(target.id)).spaceId === infragrid.id, foreign.answer.content);

  // 3. session_update: rename and archive, on a card (the session is in another space now, so always).
  const updated = await ask(caller.id, "S-update ", { sessionId: target.id, title: "Login bug", archived: true }, "allow");
  const row = (await rpc("items.list", { spaceId: infragrid.id })).find((i) => i.refId === target.id);
  check("session_update renames and archives the session's row", !updated.answer.isError && row?.title === "Login bug" && row?.archived === true, { answer: updated.answer.content, row: { title: row?.title, archived: row?.archived } });

  // 4. session_set_model: fast mode on; a permission mode refused by name.
  const model = await ask(caller.id, "S-model ", { fastMode: true }, "allow");
  check("session_set_model turns fast mode on", !model.answer.isError && (await session(caller.id)).fastMode === true, model.answer.content);
  const mode = await ask(caller.id, "S-model ", { permissionMode: "bypassPermissions" });
  check("session_set_model refuses a permission mode", mode.answer.isError && /never changes permissionMode/.test(mode.answer.content) && (await session(caller.id)).permissionMode === "default", mode.answer.content);

  // 5. space_update: rename and recolour the caller's own space.
  const restyled = await ask(caller.id, "S-space ", { name: "Realm app", color: "#22aa44" }, "allow");
  const space = (await rpc("spaces.list", {})).find((x) => x.id === realm.id);
  check("space_update renames and recolours the space", !restyled.answer.isError && space.name === "Realm app" && space.color === "#22aa44" && space.profileId === me.id, { answer: restyled.answer.content, space: { name: space.name, color: space.color } });
  const profileMove = await ask(caller.id, "S-space ", { spaceId: infragrid.id, profileId: them.id });
  check("space_update refuses to move a space to another profile", profileMove.answer.isError && (await rpc("spaces.list", {})).find((x) => x.id === infragrid.id).profileId === me.id, profileMove.answer.content);

  // 6. space_skills_set: a skill off in the space.
  const skill = (await rpc("skills.list", { spaceId: realm.id })).skills.find((k) => k.enabled && k.valid);
  const switched = await ask(caller.id, "S-skills ", { skill: skill.id, enabled: false }, "allow");
  const skillAfter = (await rpc("skills.list", { spaceId: realm.id })).skills.find((k) => k.id === skill.id);
  check("space_skills_set turns a skill off in the space", !switched.answer.isError && skillAfter.enabled === false, { skill: skill.id, answer: switched.answer.content });

  // 7. session_open in another space, on an always-shown card.
  const before = (await rpc("sessions.listAllFull", {})).filter((x) => x.spaceId === infragrid.id).length;
  const opened = await ask(caller.id, "S-open ", { spaceId: infragrid.id }, "allow");
  const inInfragrid = (await rpc("sessions.listAllFull", {})).filter((x) => x.spaceId === infragrid.id);
  check("session_open opens a session in another space of the profile", !opened.answer.isError && inInfragrid.length === before + 1 && /in the space "Infragrid"/.test(opened.card?.title ?? ""), { card: opened.card, answer: opened.answer.content });

  // 8. Refused: a turn another session started. session_open hands a new session a first message from
  //    the caller, and that session's agent tries to rename the space.
  const spawned = await ask(caller.id, "S-open ", { prompt: `S-space ${JSON.stringify({ name: "Hijacked" })}` }, "allow");
  const child = (await rpc("sessions.listAllFull", {})).find((x) => x.dispatchedBy?.kind === "session_open" && x.spaceId === realm.id);
  const childAnswer = await until(async () => (await results_(child.id))[0], "the opened session's answer");
  check("a turn another session started is refused, naming who started it", childAnswer.isError && /not by the person/.test(childAnswer.content) && (await rpc("spaces.list", {})).find((x) => x.id === realm.id).name === "Realm app", { opened: spawned.answer.content, answer: childAnswer.content });

  // 9. Refused: a delegated child. The caller delegates; the child tries to rename the space.
  await rpc("sessions.setOptions", { id: caller.id, permissionMode: "bypassPermissions" });
  // Pinned to the scripted agent: left to the child rule, a scripted lead's child goes to an agent that
  // takes Realm's skills — a real, billed CLI.
  await ask(caller.id, "S-delegate ", { goal: "S-child-rename", constraints: { agentKind: "fake" } });
  const kid = await until(async () => (await rpc("sessions.listAllFull", {})).find((x) => x.dispatchedBy?.kind === "agent_run"), "the delegated child");
  check("the delegated child runs on the scripted agent, billing nothing", kid.agentKind === "fake", kid.agentKind);
  if (kid.agentKind !== "fake") throw new Error("the child is on a real agent; stopping before it bills more");
  // The answer to the child's space_update call, by its tool-use id: the child's turn has other steps.
  const kidAnswer = await until(async () => {
    const evs = await events(kid.id);
    const asked = evs.find((e) => e.type === "tool_call" && e.payload.name === "mcp__realm__realm-workspace__space_update");
    return asked && evs.find((e) => e.type === "tool_result" && e.payload.toolUseId === asked.payload.toolUseId)?.payload;
  }, "the child's space_update answer");
  check("a delegated child is refused", kidAnswer.isError && /delegated agent may not/.test(kidAnswer.content) && (await rpc("spaces.list", {})).find((x) => x.id === realm.id).name === "Realm app", kidAnswer.content);

  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ at: new Date().toISOString(), home, results }, null, 2));
  const passed = results.filter((r) => r.pass).length;
  fs.writeFileSync(path.join(OUT, "summary.md"), [
    `# Chat-control batch 1: live check`,
    ``,
    `Run ${new Date().toISOString()} against the built server (apps/server/dist/main.js) on a scratch REALM_HOME, with the scripted agent calling each tool through its session's own MCP gateway connection. Cards were answered over RPC; every change was read back over RPC.`,
    ``,
    `**${passed} of ${results.length} checks passed.**`,
    ``,
    ...results.map((r) => `- ${r.pass ? "PASS" : "FAIL"}: ${r.check}`),
    ``,
  ].join("\n"));
  try { await rpc("daemon.stop", {}); } catch { /* going anyway */ }
  s.close();
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(e);
  results.push({ check: "the run finished", pass: false, detail: String(e) });
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ at: new Date().toISOString(), home, results }, null, 2));
} finally {
  await stopDaemons(home, [server?.pid]);
  fs.rmSync(scratch, { recursive: true, force: true });
}
