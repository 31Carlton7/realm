import { afterEach, describe, expect, it, vi } from "vitest";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, type AgentAdapter, type AgentHandle, type FakeScript, type StartOptions } from "@realm/adapters";
import { DEFAULT_MODEL_LABEL, TEAMMATE_HOME_COMPACT_WINDOW, UpdateTeammateSchema, sessionEvent, type AgentModel, type SessionEvent, type StoredSessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { waitFor } from "../test-utils";
import { TeammatesStore } from "./store";

/**
 * Teammates over the real app with the scripted agent: each owns a chat that is an ordinary session,
 * `team_message` is a turn in the other's chat (queued behind a live one, and answered with `wait`),
 * a wait that could never end is refused at once, and what a teammate starts runs in its mode.
 */

let app: App;
afterEach(async () => { await app?.close(); });

const SCRIPT: FakeScript = [
  { on: "hello there", emit: [{ kind: "text", text: "Hi, I am on it." }] },
  { on: "tell design", emit: [{ kind: "call", tool: "realm-team__team_message", input: { to: "@design", message: "the icon needs a second colour" } }, { kind: "text", text: "Told design." }] },
  { on: "ask design", emit: [{ kind: "call", tool: "realm-team__team_message", input: { to: "design", message: "which colour is the icon?", wait: true } }, { kind: "text", text: "Design answered." }] },
  { on: "which colour is the icon?", emit: [{ kind: "text", text: "Violet, on graphite." }] },
  { on: "second colour", emit: [{ kind: "text", text: "Noted." }] },
  { on: "slow work", emit: [{ kind: "text", text: "one two three four five six seven eight nine ten", paceMs: 40 }] },
  { on: "start a task", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "Move search to SQLite", title: "sqlite search" } }, { kind: "text", text: "Started it." }] },
  { on: "Move search to SQLite", emit: [{ kind: "text", text: "Moved." }] },
  { on: "Do your scheduled work.", emit: [{ kind: "text", text: "Nothing is due today." }] },
  { on: "clock task", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "Long migration", title: "long migration" } },
    { kind: "text", text: "a b c d e f g h i j k l m n o p q r s t", paceMs: 150 }] },
  { on: "Long migration", emit: [{ kind: "text", text: "one two three four five six seven eight", paceMs: 400 }] },
  { on: "start a survey", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "Survey the slow paths", title: "survey" } }, { kind: "text", text: "Started it." }] },
  { on: "Survey the slow paths", emit: [{ kind: "text", text: "one two three four five six seven eight", paceMs: 250 }] },
  { on: "start the checks", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "Run the migration check", title: "migration" } },
    { kind: "call", tool: "realm-agent__agent_start", input: { goal: "Ask which colour ships", title: "colour" } },
    { kind: "tool", name: "Bash", input: { command: "git status" }, needsPermission: true, result: "clean" }] },
  { on: "Run the migration check", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm db:check" }, needsPermission: true, result: "reversible" }] },
  { on: "Ask which colour ships", emit: [{ kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "violet",
    input: { questions: [{ question: "Which colour ships?", header: "Colour", multiSelect: false, options: [{ label: "Violet", description: "" }, { label: "Teal", description: "" }] }] } }] },
  { on: "clean the build", emit: [{ kind: "tool", name: "Bash", input: { command: "rm -rf build" }, needsPermission: true, result: "cleaned" }] },
  { on: "read the page", emit: [{ kind: "tool", name: "Bash", input: { command: `node x.mjs '$$(".a")'` }, needsPermission: true, result: "read" }] },
  { on: "leave the sandbox", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm test", dangerouslyDisableSandbox: true }, needsPermission: true, result: "tested" }] },
  { on: "edit the readme", emit: [{ kind: "tool", name: "Edit", input: { file_path: "README.md", old_string: "a", new_string: "b" }, needsPermission: true, result: "edited" }] },
  { on: "start the release", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "Ship the release", title: "release" } }] },
  { on: "Ship the release", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm build" }, needsPermission: true, result: "built" },
    { kind: "text", text: "one two three four five six seven eight", paceMs: 150 },
    { kind: "tool", name: "Bash", input: { command: "gh release create" }, needsPermission: true, result: "released" }] },
  { on: "start the pair", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "Free work", title: "free" } },
    { kind: "call", tool: "realm-agent__agent_start", input: { goal: "Held work", title: "held", constraints: { permissionMode: "askEachTime" } } }] },
  { on: "Free work", emit: [{ kind: "text", text: "one two three four five six seven eight", paceMs: 400 }] },
  { on: "Held work", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "Nested work", title: "nested" } },
    { kind: "text", text: "one two three four five six seven eight", paceMs: 400 }] },
  { on: "Nested work", emit: [{ kind: "text", text: "one two three four five six seven eight", paceMs: 400 }] },
];

/** The scripted agent, keeping what each session was started with. */
class RecordingAdapter extends FakeAdapter {
  starts: StartOptions[] = [];
  override start(opts: StartOptions): AgentHandle { this.starts.push(opts); return super.start(opts); }
}

async function boot(extra: { clockTurnMs?: number; idleCompactMs?: number; maxDepth?: number; fake?: FakeAdapter } = {}) {
  const home = tempDir("realm-teammates-");
  const fake = extra.fake ?? new FakeAdapter({ script: SCRIPT, delayMs: 2 });
  app = await createApp({ home, port: 0, adapters: { fake, claude: fake }, agentRun: { fallbackKind: "fake", ...(extra.maxDepth ? { maxDepth: extra.maxDepth } : {}) },
    teammates: { ...(extra.clockTurnMs ? { clockTurnMs: extra.clockTurnMs } : {}), ...(extra.idleCompactMs ? { idleCompactMs: extra.idleCompactMs } : {}) } });
  const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
  const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "Realm", icon: "folder" });
  const make = (name: string, extra: Record<string, unknown> = {}) =>
    app.team.create({ spaceId: space.id, name, brief: `You are ${name}.`, agentKind: "fake", ...extra });
  return { spaceId: space.id, make };
}

const events = (sessionId: string): SessionEvent[] => app.sessions.events(sessionId, 0, 2_000).map((e: StoredSessionEvent) => e.event);
const userMessages = (sessionId: string) => events(sessionId).flatMap((e) => (e.type === "user_message" ? [e.payload] : []));
const toolResults = (sessionId: string) => events(sessionId).flatMap((e) => (e.type === "tool_result" ? [e.payload.content] : []));
/** The cards a session has asked that nobody has answered, by tool. */
const openCards = (sessionId: string): string[] => {
  const answered = new Set(events(sessionId).flatMap((e) => (e.type === "permission_response" ? [e.payload.requestId] : [])));
  return events(sessionId).flatMap((e) => (e.type === "permission_request" && !answered.has(e.payload.requestId) ? [e.payload.toolName] : []));
};
const answers = (sessionId: string) => events(sessionId).flatMap((e) => (e.type === "permission_response" ? [e.payload.decision] : []));
/** A task the teammate whose chat this is started, or one its task started, by the end of its title. */
const taskOf = (homeSessionId: string, title: string) => {
  const parentOf = (id: string | null | undefined) => (id ? app.sessions.get(id).dispatchedBy?.sessionId : undefined);
  return app.sessions.listAll().find((s) => !s.teammateHome && s.title.endsWith(title)
    && (s.dispatchedBy?.sessionId === homeSessionId || parentOf(s.dispatchedBy?.sessionId) === homeSessionId));
};
const idle = (sessionId: string) => waitFor(() => app.sessions.get(sessionId).status === "idle" && events(sessionId).some((e) => e.type === "assistant_text"));

describe("a teammate", () => {
  it("is made with its chat: a session in its folder, on its agent and mode, titled with its name and tagged as its home", async () => {
    const { spaceId, make } = await boot();
    const cto = make("CTO", { permissionMode: "acceptEdits" });
    expect(cto).toMatchObject({ handle: "cto", lead: false, state: "idle", archived: false });
    const home = app.sessions.get(cto.homeSessionId!);
    expect(home).toMatchObject({ title: "CTO", agentKind: "fake", permissionMode: "acceptEdits", teammateId: cto.id, teammateHome: true });
    expect(home.cwd).toBe(cto.folder);
    expect(app.team.list(spaceId).map((t) => t.handle)).toEqual(["cto"]);
  });

  it("takes the person's message as a turn in its chat, told who it is and who its team is", async () => {
    const { make } = await boot();
    make("Design engineer");
    const cto = make("CTO", { lead: true });
    const { sessionId } = await app.team.message(cto.id, "hello there");
    expect(sessionId).toBe(cto.homeSessionId);
    await idle(sessionId);
    expect(userMessages(sessionId).map((m) => m.text)).toEqual(["hello there"]);
    const context = app.team.contextFor(sessionId)!;
    expect(context).toContain("You are @cto (CTO)");
    expect(context).toContain("- @design-engineer — Design engineer: You are Design engineer.");
    expect(context).toContain("You are the Lead.");
    expect(context).toContain("hand it on with team_board_update");
    expect(context).toContain('kind: "fyi"');
    expect(context).toContain('titled "cto - <task>"');
  });

  it("keeps one Lead per space, and leaves the list and the tools when archived", async () => {
    const { spaceId, make } = await boot();
    const a = make("Ops", { lead: true });
    const b = make("Research");
    expect(app.team.setLead(spaceId, b.id).map((t) => [t.handle, t.lead])).toEqual([["research", true], ["ops", false]]);
    app.team.archive(b.id, true);
    expect(app.team.list(spaceId).map((t) => [t.handle, t.lead])).toEqual([["ops", false]]);
    expect(app.team.list(spaceId, true).map((t) => t.handle)).toEqual(["research"]);
    // Its chat stays a session the person can read.
    expect(app.sessions.get(b.homeSessionId!).teammateHome).toBe(true);
    app.team.archive(a.id, true);
    const s = app.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default" }).session;
    expect(app.gateway.realmProvidersFor(s.id, spaceId)).not.toContain("realm-team");
  });

  it("takes its chat back to the agent's default model and effort when set to Default", async () => {
    const home = tempDir("realm-teammates-");
    const fake = new FakeAdapter({ script: SCRIPT, delayMs: 2 });
    const sent: Parameters<AgentHandle["setOptions"]>[0][] = [];
    const claude: AgentAdapter = {
      kind: "claude",
      probe: () => fake.probe(),
      start: (o) => {
        const handle = fake.start(o);
        return { ...handle, setOptions: async (opts) => { sent.push(opts); await handle.setOptions(opts); } };
      },
    };
    app = await createApp({ home, port: 0, adapters: { fake, claude }, agentRun: { fallbackKind: "fake" } });
    const said: string[] = [];
    const broadcast = app.rpc.broadcast.bind(app.rpc);
    vi.spyOn(app.rpc, "broadcast").mockImplementation((event, payload) => { said.push(event); broadcast(event, payload); });
    const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
    const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "Realm", icon: "folder" });
    const scout = app.team.create({ spaceId: space.id, name: "Scout", brief: "Scouts.", agentKind: "claude", model: "claude-sonnet-5-5", effort: "high" });
    const { sessionId } = await app.team.message(scout.id, "hello there");
    await idle(sessionId);
    said.length = 0;
    app.team.update({ id: scout.id, model: null, effort: null });
    await waitFor(() => sent.length > 0);
    expect(sent).toEqual([{ model: null, effort: null }]);
    expect(app.sessions.get(sessionId)).toMatchObject({ model: null, effort: null });
    // The open chat's chip is re-read too.
    await waitFor(() => said.includes("items.changed"));
  });
});

describe("a teammate's unread mark", () => {
  it("waits for the work its chat started, and clears for every window once the chat is read", async () => {
    const { make } = await boot();
    const cto = make("CTO");
    const home = cto.homeSessionId!;
    const said: { event: string; payload: unknown }[] = [];
    const broadcast = app.rpc.broadcast.bind(app.rpc);
    vi.spyOn(app.rpc, "broadcast").mockImplementation((event, payload) => { said.push({ event, payload }); broadcast(event, payload); });
    await app.team.message(cto.id, "start a survey");
    await waitFor(() => app.sessions.listAll().some((s) => s.dispatchedBy?.sessionId === home));
    const task = app.sessions.listAll().find((s) => s.dispatchedBy?.sessionId === home)!;
    // The chat has ended its turn and the task it started is still going: not unread yet.
    await waitFor(() => app.sessions.get(home).status === "idle" && events(home).some((e) => e.type === "assistant_text"));
    expect(app.sessions.get(task.id).status).toBe("running");
    expect(app.team.get(cto.id).unread).toBe(false);
    // The last of its work is done: now it is.
    await idle(task.id);
    expect(app.team.get(cto.id).unread).toBe(true);
    // What the task's end announces has gone out before the read, so what comes after is the read's.
    await waitFor(() => said.some((s) => s.event === "session.agentSettled"));
    await new Promise((r) => setTimeout(r, 20));
    said.length = 0;
    const seq = app.sessions.get(home).lastEventSeq;
    // THE MUTANT: a read mark that moves in the table and is told to nobody. The sidebar's teammate
    // row reads the server's `unread`, re-read only on `teammates.changed`, so it stayed marked.
    app.sessions.markSeen(home, seq);
    expect(app.team.get(cto.id).unread).toBe(false);
    expect(said).toContainEqual({ event: "session.seen", payload: { sessionId: home, seenSeq: seq } });
    await waitFor(() => said.some((s) => s.event === "teammates.changed"));
    // The chat being watched is read on every event it takes. Nobody has been told it is unread since,
    // so those marks have no window read the team again.
    said.length = 0;
    await app.team.message(cto.id, "and one more thing");
    await idle(home);
    await new Promise((r) => setTimeout(r, 20));
    said.length = 0;
    app.sessions.markSeen(home, app.sessions.get(home).lastEventSeq);
    await new Promise((r) => setTimeout(r, 10));
    expect(said.map((s) => s.event)).toEqual(["session.seen"]);
    // A mark that does not move is not news.
    said.length = 0;
    app.sessions.markSeen(home, seq - 1);
    await new Promise((r) => setTimeout(r, 10));
    expect(said.map((s) => s.event)).toEqual([]);
  });
});

describe("team_list", () => {
  it("names the model each teammate runs: its own, or the one the CLI says it runs when none is picked", async () => {
    const home = tempDir("realm-teammates-");
    const fake = new FakeAdapter({ script: SCRIPT, delayMs: 2 });
    // The account's CLI runs Opus 5.5 when nothing is pinned, not the model Realm's static label names.
    const models: AgentModel[] = [
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", isDefault: true },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    ];
    const claude: AgentAdapter = {
      kind: "claude",
      probe: async () => ({ kind: "claude", available: true, version: "fake", loggedIn: true, reason: null, models }),
      start: (o) => fake.start(o),
    };
    app = await createApp({ home, port: 0, adapters: { fake, claude }, agentRun: { fallbackKind: "fake" } });
    const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
    const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "Realm", icon: "folder" });
    await app.sessions.probe();
    const captain = app.team.create({ spaceId: space.id, name: "Captain", brief: "Releases.", agentKind: "claude" });
    app.team.create({ spaceId: space.id, name: "Scout", brief: "Scouts.", agentKind: "claude", model: "claude-sonnet-5-5" });
    const listed = (await app.team.teamList({ sessionId: captain.homeSessionId!, spaceId: space.id })).content
      .flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
    expect(listed).toContain("@captain (you) — Captain: Releases. · idle · Claude Opus 5.5");
    expect(listed).toContain("@scout — Scout: Scouts. · idle · Claude Sonnet 5.5");
    expect(listed).not.toContain(DEFAULT_MODEL_LABEL.claude);
  });
});

describe("team_message", () => {
  it("puts a turn in the other teammate's chat, marked as from the sender", async () => {
    const { make } = await boot();
    const design = make("Design");
    const cto = make("CTO");
    await app.team.message(cto.id, "tell design");
    await waitFor(() => userMessages(design.homeSessionId!).length === 1);
    const [got] = userMessages(design.homeSessionId!);
    expect(got).toMatchObject({ text: "From @cto: the icon needs a second colour", from: { sessionId: cto.homeSessionId, title: "@cto", teammateId: cto.id } });
    await idle(cto.homeSessionId!);
    expect(toolResults(cto.homeSessionId!)[0]).toMatch(/^Sent to @design\. You are not waiting/);
  });

  it("waits behind a turn the other is on, and with wait answers with its reply", async () => {
    const { make } = await boot();
    const design = make("Design");
    const cto = make("CTO");
    // Design is busy when the question comes.
    await app.team.message(design.id, "slow work");
    await waitFor(() => app.sessions.get(design.homeSessionId!).status === "running");
    await app.team.message(cto.id, "ask design");
    await waitFor(() => toolResults(cto.homeSessionId!).length === 1, { timeout: 10_000 });
    const answer = toolResults(cto.homeSessionId!)[0]!;
    expect(answer).toContain("@design answered");
    expect(answer).toContain("Violet, on graphite.");
    // The question went in after the turn it found running: the slow one's answer is not taken for it.
    expect(answer).not.toContain("one two three");
    expect(userMessages(design.homeSessionId!).map((m) => m.text)).toEqual(["slow work", "From @cto: which colour is the icon?"]);
  });

  it("refuses at once a wait on yourself, or on a teammate that is waiting on you", async () => {
    const { spaceId, make } = await boot();
    const design = make("Design");
    const cto = make("CTO");
    const ctx = (sessionId: string) => ({ sessionId, spaceId });
    const self = await app.team.teamMessage(ctx(cto.homeSessionId!), { to: "cto", message: "anything", wait: true });
    expect(self.isError).toBe(true);
    expect(JSON.stringify(self.content)).toContain("that is you");

    // Design's own task session messaging Design's chat with wait: still Design waiting on itself.
    const task = app.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default",
      teammate: { id: design.id, home: false } }).session;
    const onItself = await app.team.teamMessage(ctx(task.id), { to: "design", message: "anything", wait: true });
    expect(JSON.stringify(onItself.content)).toContain("waiting on yourself would never end");

    // Design waits on the CTO, who is busy, so the wait stays open…
    await app.team.message(cto.id, "slow work");
    await waitFor(() => app.sessions.get(cto.homeSessionId!).status === "running");
    const designWaits = app.team.teamMessage(ctx(design.homeSessionId!), { to: "cto", message: "which colour is the icon?", wait: true });
    // …and the CTO waiting on Design now would never end.
    const started = Date.now();
    const loop = await app.team.teamMessage(ctx(cto.homeSessionId!), { to: "design", message: "and you?", wait: true });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(loop.isError).toBe(true);
    expect(JSON.stringify(loop.content)).toContain("@design is waiting on you");
    expect((await designWaits).isError).toBe(false);
  });

  it("names the sender once, when the sender typed its own name too, and leaves a name it is passing on", async () => {
    // THE MUTANT: always add the prefix — "From @cto: From @cto: …".
    const { spaceId, make } = await boot();
    const cto = make("CTO");
    const [design, ops, research] = [make("Design"), make("Ops"), make("Research")];
    const send = (to: string, message: string) => app.team.teamMessage({ sessionId: cto.homeSessionId!, spaceId }, { to, message });
    await send("design", "From @cto: FROM @CTO: hello there");
    await send("ops", "From @design: hello there");
    await send("research", "From @cto:");
    const heard = async (t: typeof cto) => { await waitFor(() => userMessages(t.homeSessionId!).length === 1); return userMessages(t.homeSessionId!)[0]!.text; };
    expect(await heard(design)).toBe("From @cto: hello there");
    expect(await heard(ops)).toBe("From @cto: From @design: hello there");
    expect(await heard(research)).toBe("From @cto: From @cto:");
  });

  it("reaches a busy teammate as one turn, and a task that turn starts is no single sender's", async () => {
    const { spaceId, make } = await boot();
    const [cto, ops, design] = [make("CTO"), make("Ops"), make("Design")];
    const home = design.homeSessionId!;
    await app.team.message(design.id, "slow work");
    await waitFor(() => app.sessions.get(home).status === "running");
    await app.team.teamMessage({ sessionId: cto.homeSessionId!, spaceId }, { to: "design", message: "start a task" });
    await app.team.teamMessage({ sessionId: ops.homeSessionId!, spaceId }, { to: "design", message: "whenever you can" });
    await waitFor(() => userMessages(home).length === 3, { timeout: 10_000 });
    expect(userMessages(home).slice(1).map((m) => m.from?.teammateId)).toEqual([cto.id, ops.id]);
    // THE MUTANT: the last sender to be read takes the credit.
    expect(app.team.childOf(home)!.askedBy).toBeNull();
    await waitFor(() => app.sessions.get(home).status === "idle" && taskOf(home, "sqlite search") !== undefined, { timeout: 10_000 });
    expect(app.sessions.queuedFor(home)).toEqual([]);
  });

  it("names who is here when the handle is wrong, and finds the Lead by \"lead\"", async () => {
    const { spaceId, make } = await boot();
    const ops = make("Ops");
    const cto = make("CTO");
    const ctx = { sessionId: cto.homeSessionId!, spaceId };
    expect(JSON.stringify((await app.team.teamMessage(ctx, { to: "lead", message: "hi" })).content)).toContain("no Lead");
    expect(JSON.stringify((await app.team.teamMessage(ctx, { to: "@nobody", message: "hi" })).content)).toContain("there is no @nobody here. Teammates here: @ops, @cto");
    app.team.setLead(spaceId, ops.id);
    expect((await app.team.teamMessage(ctx, { to: "lead", message: "hi" })).isError).toBe(false);
    await waitFor(() => userMessages(ops.homeSessionId!).length === 1);
  });

  it("reaches a teammate from the person's own session, and an @ in the person's message passes it on", async () => {
    const { spaceId, make } = await boot();
    const cto = make("CTO");
    const mine = app.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default" }).session;
    expect(app.gateway.realmProvidersFor(mine.id, spaceId)).toContain("realm-team");
    const refs = await app.team.passMentioned(mine.id, "@[cto] hello there", [{ kind: "role", label: "cto", roleId: cto.id }]);
    expect(refs).toEqual([{ kind: "role", label: "cto", roleId: cto.id, sessionId: cto.homeSessionId, delivered: true }]);
    await waitFor(() => userMessages(cto.homeSessionId!).some((m) => m.text === "@cto hello there"));
  });
});

describe("what a teammate starts", () => {
  it("is never hidden: it carries the teammate, leads with its handle, and runs in the teammate's mode", async () => {
    const { spaceId, make } = await boot();
    const cto = make("CTO", { permissionMode: "acceptEdits" });
    // Its chat set lower on its own, not through the chip (which sets the teammate); the task still
    // runs as the teammate does.
    await app.sessions.setOptions(cto.homeSessionId!, { permissionMode: "default" });
    await app.team.message(cto.id, "start a task");
    await waitFor(() => app.sessions.listAll().some((s) => s.dispatchedBy?.sessionId === cto.homeSessionId));
    const task = app.sessions.listAll().find((s) => s.dispatchedBy?.sessionId === cto.homeSessionId)!;
    expect(task).toMatchObject({ teammateId: cto.id, teammateHome: false, title: "cto - sqlite search", permissionMode: "acceptEdits" });
    const view = app.team.get(cto.id);
    expect(view.taskSessions.map((t) => [t.id, t.title, t.parentId])).toEqual([[task.id, "cto - sqlite search", null]]);
    expect((await app.team.sessions(cto.id)).map((t) => t.id)).toEqual([task.id]);
    void spaceId;
  });

  it("runs in Full access when the teammate does", async () => {
    const { make } = await boot();
    const cto = make("CTO", { permissionMode: "bypassPermissions" });
    await app.team.message(cto.id, "start a task");
    await waitFor(() => app.sessions.listAll().some((s) => s.dispatchedBy?.sessionId === cto.homeSessionId));
    expect(app.sessions.listAll().find((s) => s.dispatchedBy?.sessionId === cto.homeSessionId)).toMatchObject({ permissionMode: "bypassPermissions", teammateId: cto.id });
  });
});

describe("a teammate's access, changed", () => {
  it("reaches the task sessions it is running, and no one else's", async () => {
    const { make } = await boot();
    const cto = make("CTO");
    const ops = make("Ops");
    await app.team.message(cto.id, "start a survey");
    await app.team.message(ops.id, "start a survey");
    await waitFor(() => !!taskOf(cto.homeSessionId!, "survey") && !!taskOf(ops.homeSessionId!, "survey"));
    const task = taskOf(cto.homeSessionId!, "survey")!;
    const other = taskOf(ops.homeSessionId!, "survey")!;
    await waitFor(() => app.sessions.get(task.id).status === "running");
    expect(app.sessions.get(task.id).permissionMode).toBe("default");
    app.team.update({ id: cto.id, permissionMode: "acceptEdits" });
    await waitFor(() => app.sessions.get(task.id).permissionMode === "acceptEdits");
    expect(app.sessions.get(cto.homeSessionId!).permissionMode).toBe("acceptEdits");
    expect(app.sessions.get(other.id).permissionMode).toBe("default");
    expect(app.sessions.get(ops.homeSessionId!).permissionMode).toBe("default");
  }, 20_000);

  it("answers Allow on the cards its sessions are waiting on when raised to Full access, and leaves questions and other teammates' cards", async () => {
    const { make } = await boot();
    const cto = make("CTO");
    const ops = make("Ops");
    await app.team.message(cto.id, "start the checks");
    await app.team.message(ops.id, "start the checks");
    await waitFor(() => [cto, ops].every((t) => openCards(t.homeSessionId!).length === 1
      && openCards(taskOf(t.homeSessionId!, "migration")?.id ?? "").length === 1 && openCards(taskOf(t.homeSessionId!, "colour")?.id ?? "").length === 1), { timeout: 10_000 });
    const [migration, colour, opsMigration] = [taskOf(cto.homeSessionId!, "migration")!, taskOf(cto.homeSessionId!, "colour")!, taskOf(ops.homeSessionId!, "migration")!];

    app.team.update({ id: cto.id, permissionMode: "bypassPermissions" });
    await waitFor(() => openCards(migration.id).length === 0 && openCards(cto.homeSessionId!).length === 0);
    expect(answers(migration.id)).toEqual(["allow"]);
    expect(answers(cto.homeSessionId!)).toEqual(["allow"]);
    await waitFor(() => events(migration.id).some((e) => e.type === "tool_result" && e.payload.content === "reversible"));
    expect(app.sessions.get(migration.id).permissionMode).toBe("bypassPermissions");
    // A question is not a permission: Full access does not answer it.
    expect(openCards(colour.id)).toEqual(["AskUserQuestion"]);
    expect(openCards(opsMigration.id)).toEqual(["Bash"]);
    expect(openCards(ops.homeSessionId!)).toEqual(["Bash"]);
    expect(app.team.get(cto.id).permissionMode).toBe("bypassPermissions");
  }, 20_000);

  it("leaves a Claude card Full access would still ask waiting when raised, and allows the rest", async () => {
    const { make } = await boot();
    const asked = async (name: string, message: string, agentKind = "claude") => {
      const t = make(name, { agentKind });
      await app.team.message(t.id, message);
      return t;
    };
    const rm = await asked("Cleaner", "clean the build");
    const snippet = await asked("Reader", "read the page");
    const sandbox = await asked("Tester", "leave the sandbox");
    const edit = await asked("Writer", "edit the readme");
    const otherAgent = await asked("Other", "clean the build", "fake");
    const all = [rm, snippet, sandbox, edit, otherAgent];
    await waitFor(() => all.every((t) => openCards(t.homeSessionId!).length === 1), { timeout: 10_000 });

    for (const t of all) app.team.update({ id: t.id, permissionMode: "bypassPermissions" });
    await waitFor(() => [snippet, edit, otherAgent].every((t) => answers(t.homeSessionId!).length === 1));
    expect(answers(snippet.homeSessionId!)).toEqual(["allow"]);
    expect(answers(edit.homeSessionId!)).toEqual(["allow"]);
    // The line is the Claude adapter's: another agent's card is answered as before.
    expect(answers(otherAgent.homeSessionId!)).toEqual(["allow"]);
    expect(openCards(rm.homeSessionId!)).toEqual(["Bash"]);
    expect(openCards(sandbox.homeSessionId!)).toEqual(["Bash"]);
    expect(app.sessions.get(rm.homeSessionId!).permissionMode).toBe("bypassPermissions");
  }, 20_000);

  it("holds the calls its tasks make after it is lowered, and leaves what they already did", async () => {
    const { make } = await boot();
    const cto = make("CTO", { permissionMode: "bypassPermissions" });
    // Its chat lowered on its own, not through the chip, so the teammate's own mode stays where it was.
    await app.sessions.setOptions(cto.homeSessionId!, { permissionMode: "default" });
    await app.team.message(cto.id, "start the release");
    await waitFor(() => !!taskOf(cto.homeSessionId!, "release"));
    const task = taskOf(cto.homeSessionId!, "release")!;
    await waitFor(() => events(task.id).some((e) => e.type === "tool_result" && e.payload.content === "built"));
    app.team.update({ id: cto.id, permissionMode: "default" });
    await waitFor(() => openCards(task.id).length === 1, { timeout: 10_000 });
    expect(events(task.id).filter((e) => e.type === "permission_request").map((e) => e.type === "permission_request" && e.payload.input)).toEqual([{ command: "gh release create" }]);
    expect(app.sessions.get(task.id).permissionMode).toBe("default");
    expect(events(task.id).some((e) => e.type === "tool_result" && e.payload.content === "built")).toBe(true);
  }, 20_000);

  it("never raises a task above the session that started it, or above what it asked for", async () => {
    const { make } = await boot({ maxDepth: 2 });
    const cto = make("CTO");
    await app.team.message(cto.id, "start the pair");
    await waitFor(() => !!taskOf(cto.homeSessionId!, "free") && !!taskOf(cto.homeSessionId!, "held") && !!taskOf(cto.homeSessionId!, "nested"), { timeout: 10_000 });
    const [free, held, nested] = ["free", "held", "nested"].map((t) => taskOf(cto.homeSessionId!, t)!);
    app.team.update({ id: cto.id, permissionMode: "bypassPermissions" });
    await waitFor(() => app.sessions.get(free!.id).permissionMode === "bypassPermissions");
    expect(app.sessions.get(cto.homeSessionId!).permissionMode).toBe("bypassPermissions");
    expect(app.sessions.get(free!.id).permissionMode).toBe("bypassPermissions");
    // It asked for Ask each time, and the one it started is held to its mode.
    expect(app.sessions.get(held!.id).permissionMode).toBe("default");
    expect(app.sessions.get(nested!.id).permissionMode).toBe("default");
  }, 20_000);

  it("is set by setPermissionMode, which returns once its sessions are in it", async () => {
    const { make } = await boot();
    const cto = make("CTO");
    await app.team.message(cto.id, "start a survey");
    await waitFor(() => !!taskOf(cto.homeSessionId!, "survey"));
    const task = taskOf(cto.homeSessionId!, "survey")!;
    expect((await app.team.setPermissionMode(cto.id, "acceptEdits")).permissionMode).toBe("acceptEdits");
    expect(app.sessions.get(task.id).permissionMode).toBe("acceptEdits");
    expect(app.sessions.get(cto.homeSessionId!).permissionMode).toBe("acceptEdits");
  }, 20_000);

  it("tells every window, once its sessions are in the new mode", async () => {
    const { make } = await boot();
    const cto = make("CTO");
    await app.team.message(cto.id, "start a survey");
    await waitFor(() => !!taskOf(cto.homeSessionId!, "survey"));
    const task = taskOf(cto.homeSessionId!, "survey")!;
    const told: [string, string][] = [];
    const broadcast = app.rpc.broadcast.bind(app.rpc);
    const spy = vi.spyOn(app.rpc, "broadcast").mockImplementation((event, payload) => { told.push([event, app.sessions.get(task.id).permissionMode]); broadcast(event, payload); });
    app.team.update({ id: cto.id, permissionMode: "bypassPermissions" });
    await waitFor(() => told.some(([e, m]) => e === "items.changed" && m === "bypassPermissions"));
    await waitFor(() => told.some(([e, m]) => e === "teammates.changed" && m === "bypassPermissions"));
    spy.mockRestore();
  }, 20_000);
});

describe("the permission chip on a teammate's chat", () => {
  const chip = (id: string, permissionMode: string) => app.rpc.call("sessions.setOptions", { id, permissionMode });

  it("sets the teammate: raised to Full access, its tasks follow and the cards they wait on are answered", async () => {
    const { make } = await boot();
    const cto = make("CTO");
    await app.team.message(cto.id, "start the checks");
    await waitFor(() => { const t = taskOf(cto.homeSessionId!, "migration"); return !!t && openCards(t.id).length === 1; }, { timeout: 10_000 });
    const migration = taskOf(cto.homeSessionId!, "migration")!;

    await chip(cto.homeSessionId!, "bypassPermissions");
    expect(app.team.get(cto.id).permissionMode).toBe("bypassPermissions");
    expect(app.sessions.get(migration.id).permissionMode).toBe("bypassPermissions");
    expect(answers(migration.id)).toEqual(["allow"]);
    await waitFor(() => events(migration.id).some((e) => e.type === "tool_result" && e.payload.content === "reversible"));
  }, 20_000);

  it("on a task session changes that task alone", async () => {
    const { make } = await boot();
    const cto = make("CTO");
    await app.team.message(cto.id, "start a survey");
    await waitFor(() => !!taskOf(cto.homeSessionId!, "survey"));
    const task = taskOf(cto.homeSessionId!, "survey")!;

    await chip(task.id, "acceptEdits");
    expect(app.sessions.get(task.id).permissionMode).toBe("acceptEdits");
    expect(app.team.get(cto.id).permissionMode).toBe("default");
    expect(app.sessions.get(cto.homeSessionId!).permissionMode).toBe("default");
  }, 20_000);

  it("writes the teammate once, and the mode carried back to its chat writes nothing more", async () => {
    const { make } = await boot();
    const cto = make("CTO");
    await app.team.message(cto.id, "start a survey");
    await waitFor(() => !!taskOf(cto.homeSessionId!, "survey"));
    const writes = vi.spyOn(TeammatesStore.prototype, "update");

    await chip(cto.homeSessionId!, "acceptEdits");
    await waitFor(() => app.sessions.get(taskOf(cto.homeSessionId!, "survey")!.id).permissionMode === "acceptEdits");
    expect(writes.mock.calls.filter(([id]) => id === cto.id)).toEqual([[cto.id, { permissionMode: "acceptEdits" }]]);
    writes.mockRestore();
  }, 20_000);

  it("never raises a task above the session that started it, or above what it asked for", async () => {
    const { make } = await boot({ maxDepth: 2 });
    const cto = make("CTO");
    await app.team.message(cto.id, "start the pair");
    await waitFor(() => !!taskOf(cto.homeSessionId!, "free") && !!taskOf(cto.homeSessionId!, "held") && !!taskOf(cto.homeSessionId!, "nested"), { timeout: 10_000 });
    const [free, held, nested] = ["free", "held", "nested"].map((t) => taskOf(cto.homeSessionId!, t)!);

    await chip(cto.homeSessionId!, "bypassPermissions");
    expect(app.sessions.get(free!.id).permissionMode).toBe("bypassPermissions");
    expect(app.sessions.get(held!.id).permissionMode).toBe("default");
    expect(app.sessions.get(nested!.id).permissionMode).toBe("default");
  }, 20_000);
});

describe("a teammate's clock", () => {
  /** The clock's next occurrence is now, and the scheduler's minute has come. */
  /** A fresh occurrence comes due. Clearing `last_slot` keeps two calls in one minute from reading as
   *  the same slot, which the claim drops as a repeat. */
  const due = (scheduleId: string) => {
    app.db.prepare("UPDATE schedules SET next_run_at = ?, last_slot = NULL WHERE id = ?").run(Date.now() - 1_000, scheduleId);
    app.schedules.tick();
  };
  const clockTurns = (sessionId: string) => userMessages(sessionId).filter((m) => m.scheduled);

  it("writes its prompt into the teammate's chat as the clock's turn, in the teammate's mode, unread and without a pane", async () => {
    const { make } = await boot();
    const ops = make("Ops", { permissionMode: "acceptEdits", schedule: { cron: "0 8 * * 1" } });
    expect(ops.schedule).toMatchObject({ cron: "0 8 * * 1", prompt: "Do your scheduled work.", enabled: true, lastRunAt: null });
    expect(ops.schedule!.nextRunAt).toBeGreaterThan(Date.now());
    // Its chat set lower on its own, not through the chip; the clock's turn runs as the teammate does.
    await app.sessions.setOptions(ops.homeSessionId!, { permissionMode: "default" });
    const broadcast = app.rpc.broadcast.bind(app.rpc);
    const said: string[] = [];
    vi.spyOn(app.rpc, "broadcast").mockImplementation((event, payload) => { said.push(event); broadcast(event, payload); });

    due(ops.schedule!.id);
    await waitFor(() => clockTurns(ops.homeSessionId!).length === 1);
    const [turn] = clockTurns(ops.homeSessionId!);
    expect(turn!.text.startsWith("Do your scheduled work.\n\n[Realm] Your schedule sent this")).toBe(true);
    expect(turn!.scheduled).toMatchObject({ task: "Ops", scheduleId: ops.schedule!.id });
    expect(turn!.from).toBeUndefined();
    await idle(ops.homeSessionId!);
    expect(app.sessions.get(ops.homeSessionId!).permissionMode).toBe("acceptEdits");
    // No run, no new session: the chat is where it happened.
    expect(app.sessions.listAll().filter((s) => s.teammateId === ops.id).map((s) => s.id)).toEqual([ops.homeSessionId]);
    const after = app.team.get(ops.id);
    expect(after.unread).toBe(true);
    expect(after.schedule!.lastRunAt).not.toBeNull();
    expect(after.schedule!.nextRunAt).toBeGreaterThan(Date.now());
    expect(said).toContain("teammates.changed");
    expect(said).not.toContain("session.agentOpened");
  });

  it("does not fire while paused, stops while its teammate is archived, and starts again from now when it is back", async () => {
    const { make } = await boot();
    const paused = make("Research", { schedule: { cron: "0 9 * * 1-5", enabled: false } });
    expect(paused.schedule).toMatchObject({ enabled: false, nextRunAt: null });
    due(paused.schedule!.id);
    const ops = make("Ops", { schedule: { cron: "0 8 * * 1" } });
    app.team.archive(ops.id, true);
    expect(app.team.get(ops.id).schedule!.nextRunAt).toBeNull();
    due(ops.schedule!.id);
    await new Promise((r) => setTimeout(r, 300));
    expect(clockTurns(paused.homeSessionId!)).toEqual([]);
    expect(clockTurns(ops.homeSessionId!)).toEqual([]);
    expect(app.team.get(ops.id).schedule!.lastRunAt).toBeNull();

    const back = app.team.archive(ops.id, false);
    expect(back.schedule!.nextRunAt).toBeGreaterThan(Date.now());
  });

  it("is set, changed and removed with the teammate, and a clock that would never run is refused with the rest of the edit", async () => {
    const { spaceId, make } = await boot();
    const ops = make("Ops");
    expect(ops.schedule).toBeNull();
    expect(() => app.team.update({ id: ops.id, schedule: { prompt: "Check the invoices." } })).toThrow(/needs a cron/);
    const set = app.team.update({ id: ops.id, schedule: { cron: "0 8 * * 1", prompt: "Check the invoices." } });
    expect(set.schedule).toMatchObject({ cron: "0 8 * * 1", prompt: "Check the invoices.", enabled: true });
    expect(app.team.update({ id: ops.id, schedule: { enabled: false } }).schedule).toMatchObject({ cron: "0 8 * * 1", prompt: "Check the invoices.", enabled: false, nextRunAt: null });
    expect(() => app.team.update({ id: ops.id, name: "Admin", schedule: { cron: "not a clock", enabled: true } })).toThrow(/will ever run/);
    expect(app.team.get(ops.id).name).toBe("Ops");
    // A rename carries to the clock's title, which the chat draws above its turns.
    app.team.update({ id: ops.id, name: "Admin" });
    expect(app.schedules.forTeammate(ops.id)!.title).toBe("Admin");
    // Its page edits it; the Scheduled page neither lists nor edits it.
    expect(app.schedules.list(spaceId)).toEqual([]);
    expect(() => app.schedules.update({ id: set.schedule!.id, cron: "0 9 * * *" })).toThrow(/teammate's clock/);
    expect(app.team.update({ id: ops.id, schedule: null }).schedule).toBeNull();
    expect(() => make("Bad", { schedule: { cron: "never" } })).toThrow(/will ever run/);
    expect(app.team.list(spaceId).map((t) => t.handle)).toEqual(["ops"]);
  });

  it("skips an occurrence while its last turn is still going", async () => {
    const { make } = await boot();
    const ops = make("Ops", { schedule: { cron: "0 8 * * 1", prompt: "slow work" } });
    due(ops.schedule!.id);
    await waitFor(() => app.sessions.get(ops.homeSessionId!).status === "running");
    due(ops.schedule!.id);
    expect(app.team.get(ops.id).schedule!.lastSkippedAt).not.toBeNull();
    expect(() => app.schedules.runNow(ops.schedule!.id)).toThrow(/has not ended yet/);
    await idle(ops.homeSessionId!);
    expect(clockTurns(ops.homeSessionId!)).toHaveLength(1);
    // Once it has ended, the next one goes.
    app.schedules.runNow(ops.schedule!.id);
    await waitFor(() => clockTurns(ops.homeSessionId!).length === 2);
  });

  it("stops a turn that runs past its time, and leaves the task session it started working", async () => {
    const { make } = await boot({ clockTurnMs: 1_500 });
    const ops = make("Ops", { schedule: { cron: "0 8 * * 1", prompt: "clock task" } });
    due(ops.schedule!.id);
    await waitFor(() => app.sessions.listAll().some((s) => s.dispatchedBy?.sessionId === ops.homeSessionId), { timeout: 10_000 });
    const task = app.sessions.listAll().find((s) => s.dispatchedBy?.sessionId === ops.homeSessionId)!;
    // The settle after its turn began (an engine's start reports one of its own before it).
    const settle = () => {
      const statuses = events(ops.homeSessionId!).flatMap((e) => (e.type === "status" ? [e.payload] : []));
      return statuses.slice(statuses.findIndex((p) => p.status === "running")).find((p) => p.status === "idle") ?? null;
    };
    await waitFor(() => settle() !== null, { timeout: 10_000 });
    expect(settle()).toMatchObject({ interrupted: true });
    expect(app.sessions.get(task.id).status).toBe("running");
    await waitFor(() => app.sessions.get(task.id).status === "idle", { timeout: 10_000 });
    expect(events(task.id).some((e) => e.type === "assistant_text" && e.payload.text.includes("seven eight"))).toBe(true);
    expect(events(task.id).some((e) => e.type === "status" && e.payload.interrupted)).toBe(false);
  });

  it("still stops at its time after it has read another agent's message", async () => {
    // THE MUTANT: any message that is not the clock's ends the clock's turn, and nothing stops it.
    const { spaceId, make } = await boot({ clockTurnMs: 900 });
    const [ops, cto] = [make("Ops", { schedule: { cron: "0 8 * * 1", prompt: "clock task" } }), make("CTO")];
    const home = ops.homeSessionId!;
    due(ops.schedule!.id);
    await waitFor(() => clockTurns(home).length === 1 && app.sessions.get(home).status === "running");
    await app.team.teamMessage({ sessionId: cto.homeSessionId!, spaceId }, { to: "ops", message: "no hurry" });
    expect(app.sessions.readFromAgents(home)).toHaveLength(1);
    expect(events(home).flatMap((e) => (e.type === "user_message" ? [e.payload.joined] : []))).toEqual([undefined, true]);
    await waitFor(() => events(home).some((e) => e.type === "status" && e.payload.interrupted === true), { timeout: 2_500 });
  });
});

describe("a teammate's chat is compacted short of the model's window", () => {
  const started = async (compactWindow?: number) => {
    const fake = new RecordingAdapter({ script: SCRIPT, delayMs: 2 });
    const { make } = await boot({ fake });
    const cto = make("CTO", compactWindow === undefined ? {} : { compactWindow });
    await app.team.message(cto.id, "start a task");
    await waitFor(() => taskOf(cto.homeSessionId!, "sqlite search") !== undefined && fake.starts.length === 2);
    const task = taskOf(cto.homeSessionId!, "sqlite search")!;
    const home = fake.starts.find((o) => o.systemContext?.includes("You are @cto (CTO)"))!;
    const child = fake.starts.find((o) => o !== home)!;
    return { cto, task, home, child };
  };

  it("starts its chat with the default window, and the task it starts with none", async () => {
    const { cto, home, child } = await started();
    expect(cto.compactWindow).toBeNull();
    expect(home.autoCompactWindow).toBe(TEAMMATE_HOME_COMPACT_WINDOW);
    expect(TEAMMATE_HOME_COMPACT_WINDOW).toBe(250_000);
    expect(child.autoCompactWindow).toBeUndefined();
    // The task is a delegated child: after a compaction it is told its goal again, and not the
    // teammate's open tasks.
    expect(child.afterCompaction?.()).toContain("The goal you were delegated");
    expect(child.afterCompaction?.()).not.toContain("Your chat was just compacted.");
  });

  it("takes the teammate's own window over the default, and goes back to the default when it is cleared", async () => {
    const { cto, home, child } = await started(400_000);
    expect(home.autoCompactWindow).toBe(400_000);
    expect(child.autoCompactWindow).toBeUndefined();
    expect(app.team.get(cto.id).compactWindow).toBe(400_000);
    expect(app.team.update({ id: cto.id, compactWindow: null }).compactWindow).toBeNull();
    expect(app.team.compactWindowFor(cto.homeSessionId!)).toBe(TEAMMATE_HOME_COMPACT_WINDOW);
    expect(UpdateTeammateSchema.safeParse({ id: cto.id, compactWindow: 50_000 }).success).toBe(false);
  });

  it("tells its chat, after a compaction, which task sessions it started are still open", async () => {
    const { task, home } = await started();
    const note = home.afterCompaction!();
    expect(note).toContain("Your chat was just compacted.");
    expect(note).toContain(`- [cto - sqlite search](realm://session/${task.id}): `);
    expect(note).toContain("agent_wait");
  });

  it("has no window once the teammate is archived, as its chat has no brief either", async () => {
    const { cto } = await started();
    app.team.archive(cto.id, true);
    expect(app.team.compactWindowFor(cto.homeSessionId!)).toBeUndefined();
  });
});

/** The scripted agent, able to compact when asked, and saying how full its context is. */
class CompactingAdapter extends FakeAdapter {
  asked = 0;
  finish: (compacted: boolean) => void = () => {};
  override start(opts: StartOptions): AgentHandle {
    return { ...super.start(opts), compact: () => { this.asked += 1; return new Promise<boolean>((resolve) => { this.finish = resolve; }); } };
  }
}

describe("a teammate's chat, once it goes quiet", () => {
  const QUIET = 60;
  const started = async (tokens: number) => {
    const fake = new CompactingAdapter({ script: SCRIPT, delayMs: 2 });
    const { make } = await boot({ fake, idleCompactMs: QUIET });
    const cto = make("CTO"), home = cto.homeSessionId!;
    const say = (ev: SessionEvent) => (app.sessions as unknown as { onEvent(id: string, ev: SessionEvent): void }).onEvent(home, ev);
    await app.team.message(cto.id, "hello there");
    await waitFor(() => app.sessions.get(home).status === "idle" && events(home).some((e) => e.type === "assistant_text"));
    say(sessionEvent("usage", { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 1, contextTokens: tokens, contextWindow: 250_000 }));
    return { fake, cto, home, say };
  };
  const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

  it("is summarised when it is filling up, once, and reads as idle and read while it is", async () => {
    const { fake, home, say } = await started(170_000);
    app.sessions.markSeen(home, app.sessions.get(home).lastEventSeq);
    await waitFor(() => fake.asked === 1);
    expect(app.sessions.get(home).status).toBe("idle");
    // The engine is at work, whatever its row says.
    expect(app.sessions.idleEngines()).not.toContain(home);
    say(sessionEvent("compacted", { trigger: "manual", preTokens: 170_000, postTokens: 9_000 }));
    say(sessionEvent("usage", { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0, contextTokens: 9_000, contextWindow: 250_000 }));
    expect(app.sessions.get(home).seenSeq).toBe(app.sessions.get(home).lastEventSeq);
    fake.finish(true);
    await waitFor(() => app.sessions.idleEngines().includes(home));
    await wait(QUIET * 3);
    expect(fake.asked).toBe(1);
  });

  it("stays unread when it was", async () => {
    const { home, say } = await started(1_000);
    say(sessionEvent("compacted", { trigger: "manual", preTokens: 170_000 }));
    expect(app.sessions.get(home).seenSeq).toBeLessThan(app.sessions.get(home).lastEventSeq);
  });

  it("is left alone while there is room in it", async () => {
    const { fake } = await started(150_000);
    await wait(QUIET * 4);
    expect(fake.asked).toBe(0);
  });

  it("is left alone while it is working, and once its teammate is archived", async () => {
    const { fake, cto, home } = await started(1_000);
    await app.team.message(cto.id, "slow work");
    await waitFor(() => app.sessions.get(home).status === "running");
    (app.sessions as unknown as { contextUse: Map<string, unknown> }).contextUse.set(home, { tokens: 170_000, window: 250_000 });
    await wait(QUIET * 3);
    expect(app.sessions.get(home).status).toBe("running");
    expect(fake.asked).toBe(0);
    await waitFor(() => app.sessions.get(home).status === "idle");
    app.team.archive(cto.id, true);
    await wait(QUIET * 3);
    expect(fake.asked).toBe(0);
  });
});
