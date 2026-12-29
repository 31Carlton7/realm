import { describe, expect, it, afterEach, vi } from "vitest";
import WebSocket from "ws";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, type AgentAdapter, type AgentHandle, type StartOptions, type FakeScript, type UserMessage } from "@realm/adapters";
import { SUBAGENTS_NEST_KEY, sessionEvent, type AgentModel } from "@realm/contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createApp, type App } from "../app";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { EnvironmentsStore } from "../store/environments";
import { GoalsStore } from "../store/goals";
import { CheckpointService } from "../checkpoints/service";
import { waitFor } from "../test-utils";

/**
 * Teammates, driven through the real app and its RPC socket, as the prompter's "+" reaches them.
 * The mutants this suite exists to kill:
 *
 *   - a second spawn path (sessions.create)        → "adds the teammate through agent_start's path"
 *   - the child put in the space's primary          → "…in the lead's own checkout"
 *   - the lead never told / told twice / on the log  → "the lead's agent is told on its next message"
 *   - a dismissal that does not reach the list      → "dismissing takes it off the lead's list"
 *   - a message to a teammate steered mid-turn      → "a message naming a teammate is passed to it"
 *   - the lead's Stop killing the person's teammate / sparing its agent's own child / a deleted
 *     lead's teammate left running                → "the lead's Stop leaves the person's teammate"
 *   - agent_ask still refusing every child / any session asking another's child / asking mid-run
 *                                                   → "the lead can ask its own teammate"
 */

let app: App;
afterEach(async () => { vi.restoreAllMocks(); await app?.close(); });

/** Every message a session's agent is handed, by session — the wire, after Realm has added to it. */
class WireFake extends FakeAdapter {
  readonly wire: { cwd: string; text: string }[] = [];
  override start(o: StartOptions): AgentHandle {
    const handle = super.start(o);
    const send = handle.send.bind(handle);
    return { ...handle, events: handle.events, send: async (m: UserMessage) => { this.wire.push({ cwd: o.cwd, text: m.text }); await send(m); } };
  }
}

const SCRIPT: FakeScript = [
  { on: "Plan the release", emit: [{ kind: "text", text: "We ship on Friday once the migration lands." }] },
  { on: "You are a delegated agent.", emit: [{ kind: "text", text: "partial: reading" }, { kind: "text", text: "FINAL: tests written" }] },
];

const WORKING_TEAMMATE: FakeScript = [{ on: "You are a delegated agent.", emit: [
  { kind: "tool", name: "Bash", input: { command: "check" }, needsPermission: true, result: "ok" },
] }];

async function boot(opts: { leadMode?: string; script?: FakeScript; delayMs?: number; claudeModels?: AgentModel[] } = {}) {
  const home = tempDir("realm-tm-");
  const fake = new WireFake({ script: opts.script ?? SCRIPT, delayMs: opts.delayMs ?? 5 });
  // Claude on the fake's body, probing with the model list a real Claude CLI would report.
  const claude: AgentAdapter = opts.claudeModels
    ? { kind: "claude", probe: async () => ({ kind: "claude", available: true, version: "fake", loggedIn: true, reason: null, models: opts.claudeModels }), start: (o) => fake.start(o) }
    : fake;
  app = await createApp({
    home, port: 0, adapters: { fake, claude },
    browserAgent: { fallbackKind: "fake", timeouts: { baseMs: 5000, perActMs: 0, pollMs: 20 } },
    agentRun: { timeouts: { baseMs: 5000, perTurnMs: 0, pollMs: 20 } },
    ask: { timeouts: { budgetMs: 5000, pollMs: 20 } },
  });
  const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
  const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "S", icon: "folder" });
  const lead = app.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: opts.leadMode ?? "default" });
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${app.port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: { result?: unknown; error?: { code: string; message: string } }) => void>();
  const frames: { event: string; payload: Record<string, unknown> }[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else frames.push(m); });
  let n = 0;
  const call = <T>(method: string, params: unknown) => new Promise<T>((res, rej) => {
    const id = String(++n);
    pending.set(id, (v) => (v.error ? rej(Object.assign(new Error(v.error.message), { code: v.error.code })) : res(v.result as T)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { home, fake, spaceId: space.id, folder: space.folderPath, leadId: lead.session.id, call, frames, close: () => ws.close() };
}

const childrenOf = (spaceId: string, leadId: string) => app.sessions.list(spaceId).filter((s) => s.id !== leadId);
const text = (r: CallToolResult): string => r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
const settled = (childId: string) => () => app.agentRuns.record(childId)?.outcome !== undefined;

describe("adding a teammate", () => {
  it("adds the teammate through agent_start's path: the lead's sub-agent, its run in the lead's registry, in the lead's mode", async () => {
    // Held at a permission card, so it is still running when the lead's live runs are read: a teammate
    // that finishes first is rightly off that list.
    const b = await boot({ leadMode: "acceptEdits", script: WORKING_TEAMMATE });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake", brief: "Write the tests" });
    const child = app.sessions.get(childId);
    expect(child.dispatchedBy).toEqual({ sessionId: b.leadId, kind: "agent_run" });
    expect(child.permissionMode).toBe("acceptEdits");
    expect(child.title).toBe("Write the tests");
    expect(app.agentRuns.record(childId)).toMatchObject({ parentSessionId: b.leadId, mode: { granted: "acceptEdits", inherited: true } });
    const { running } = await b.call<{ running: { sessionId: string; owned: boolean; detached: boolean }[] }>("delegation.running", { sessionId: b.leadId });
    expect(running).toEqual([expect.objectContaining({ sessionId: childId, owned: true, detached: true })]);
    await waitFor(() => app.sessions.get(childId).status === "waiting_permission");
    await b.call("sessions.interrupt", { id: childId });
    await waitFor(settled(childId));
    b.close();
  });

  it("stops a teammate whose Stop came before its first step: it settles as stopped, never at its card", async () => {
    // Its first step is held a whole second, so the Stop always lands before the card is raised.
    const b = await boot({ script: WORKING_TEAMMATE, delayMs: 1_000 });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake", brief: "Write the tests" });
    await b.call("sessions.interrupt", { id: childId });
    await waitFor(settled(childId));
    expect(app.agentRuns.record(childId)?.outcome).toBe("stopped");
    expect(app.sessions.events(childId, 0, 500).some((e) => e.event.type === "permission_request")).toBe(false);
    b.close();
  });

  it("works in the lead's own checkout when asked for the same folder — not the space's primary", async () => {
    const b = await boot();
    const envs = new EnvironmentsStore(app.db);
    const primary = envs.ensurePrimary(b.spaceId);
    const other = envs.create({ spaceId: b.spaceId, path: join(b.folder, ".."), kind: "checkout", branch: null });
    const lead = app.sessions.create({ spaceId: b.spaceId, agentKind: "fake", projectId: null, environmentId: other.id, model: null, effort: null, permissionMode: "default" });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: lead.session.id });
    const child = app.sessions.get(childId);
    expect(child.environmentId).toBe(other.id);
    expect(child.environmentId).not.toBe(primary.id);
    expect(child.cwd).toBe(app.sessions.get(lead.session.id).cwd);
    await waitFor(settled(childId));
    b.close();
  });

  it("names a teammate given no brief after what runs it, and briefs it with the session's goal and the tail of its conversation", async () => {
    const b = await boot();
    await app.sessions.send(b.leadId, { text: "Plan the release", attachments: [] });
    await waitFor(() => app.sessions.get(b.leadId).status === "idle" && app.sessions.events(b.leadId, 0, 500).some((e) => e.event.type === "assistant_text"));
    new GoalsStore(app.db).start({ sessionId: b.leadId, objective: "Ship 2.4 by Friday", tokenBudget: null });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId });
    expect(app.sessions.get(childId).title).toBe("Fake agent teammate");
    await waitFor(() => b.fake.wire.some((w) => w.text.startsWith("You are a delegated agent.")));
    const handed = b.fake.wire.find((w) => w.text.startsWith("You are a delegated agent."))!.text;
    // The brief is the task, so it is the goal's first line — where its card and its name are read from.
    expect(handed).toMatch(/Accomplish this goal:\n\nHelp with the work in this session wherever you can\./);
    expect(handed).toContain("The session's goal: Ship 2.4 by Friday");
    expect(handed).toContain("User: Plan the release");
    expect(handed).toContain("Assistant: We ship on Friday once the migration lands.");
    await waitFor(settled(childId));
    b.close();
  });

  it("tells a teammate where the session stands only from a recap that covers what was last said", async () => {
    const b = await boot();
    await app.sessions.send(b.leadId, { text: "Plan the release", attachments: [] });
    await waitFor(() => app.sessions.get(b.leadId).status === "idle" && app.sessions.events(b.leadId, 0, 500).some((e) => e.event.type === "assistant_text"));
    const recap = (text: string) => sessionEvent("summary", { text, throughSeq: app.sessions.get(b.leadId).lastEventSeq });
    app.sessions.publishServerEvent(b.leadId, recap("You planned the release for Friday."));
    // The first teammate's report reaches the lead as a turn of its own. Hold that turn at its
    // checkpoint so the person's next message always arrives while it is on its way.
    const original = CheckpointService.prototype.captureTurn;
    let releaseReport!: () => void;
    const reportHeld = new Promise<void>((resolve) => { releaseReport = resolve; });
    const checkpoint = vi.spyOn(CheckpointService.prototype, "captureTurn").mockImplementation(async function (this: CheckpointService, sessionId, text, onLog) {
      if (sessionId === b.leadId) await reportHeld;
      return original.call(this, sessionId, text, onLog);
    });
    const handed = async () => {
      const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId });
      await waitFor(() => b.fake.wire.some((w) => w.text.startsWith("You are a delegated agent.")));
      const text = b.fake.wire.filter((w) => w.text.startsWith("You are a delegated agent.")).at(-1)!.text;
      await waitFor(settled(childId));
      return text;
    };
    expect(await handed()).toContain("Where the session stands: You planned the release for Friday.");
    // The person carries on before the next quiet spell: that recap no longer covers the session.
    await waitFor(() => checkpoint.mock.calls.some(([sessionId]) => sessionId === b.leadId));
    // Queued behind the report, the message is not said yet, and the lead still reads idle: wait for
    // it to reach the transcript, not for the status.
    await app.sessions.send(b.leadId, { text: "Plan the release notes too", attachments: [] });
    releaseReport();
    await waitFor(() => app.sessions.get(b.leadId).status === "idle"
      && app.sessions.events(b.leadId, 0, 500).some((e) => e.event.type === "user_message" && e.event.payload.text === "Plan the release notes too"));
    b.fake.wire.length = 0;
    expect(await handed()).not.toContain("Where the session stands");
    b.close();
  });

  it("refuses for a session that cannot delegate, in words the prompter can show, creating nothing", async () => {
    const b = await boot();
    await b.call("settings.set", { key: SUBAGENTS_NEST_KEY, value: false });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId });
    await waitFor(settled(childId));
    const refused = b.call("delegation.addTeammate", { sessionId: childId });
    await expect(refused).rejects.toMatchObject({ code: "TEAMMATE_REFUSED" });
    await expect(refused).rejects.toThrow(/maximum delegation depth/);
    expect(childrenOf(b.spaceId, b.leadId)).toHaveLength(1);
    b.close();
  });
});

describe("the lead's agent is told on its next message", () => {
  it("says the handle and how to coordinate once, on the wire only — the transcript keeps what the user typed", async () => {
    const b = await boot({ script: WORKING_TEAMMATE });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake", brief: "Write the tests" });
    await waitFor(() => app.sessions.get(childId).status === "waiting_permission");
    await b.call("sessions.send", { id: b.leadId, text: "Plan the release" });
    await waitFor(() => b.fake.wire.some((w) => w.text.startsWith("Plan the release")));
    const told = b.fake.wire.filter((w) => w.text.startsWith("Plan the release"))[0]!.text;
    expect(told).toContain(`"Write the tests" (handle ${childId})`);
    expect(told).toContain("asked to: Write the tests");
    expect(told).toContain("It is working now.");
    expect(told).toMatch(/agent_status lists it and Realm delivers its report when it finishes/);
    const said = app.sessions.events(b.leadId, 0, 500).find((e) => e.event.type === "user_message")!.event;
    expect(said.type === "user_message" && said.payload.text).toBe("Plan the release");
    // Spent: the next message says nothing more about it.
    await waitFor(() => app.sessions.get(b.leadId).status === "idle");
    await b.call("sessions.send", { id: b.leadId, text: "Plan the release again" });
    await waitFor(() => b.fake.wire.some((w) => w.text.startsWith("Plan the release again")));
    const again = b.fake.wire.find((w) => w.text.startsWith("Plan the release again"))!.text;
    expect(again).not.toContain("asked to: Write the tests");
    expect(again).not.toContain(childId);
    b.close();
  });

  it("names the model a teammate with none pinned runs as its CLI's default", async () => {
    const b = await boot({ script: WORKING_TEAMMATE, claudeModels: [{ id: "claude-fable-5-1", label: "Claude Fable 5.1" }, { id: "claude-opus-5-5", label: "Claude Opus 5.5", isDefault: true }] });
    await app.sessions.probe();
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "claude", brief: "Write the tests" });
    expect(app.sessions.get(childId).model).toBeNull();
    await waitFor(() => app.sessions.get(childId).status === "waiting_permission");
    await b.call("sessions.send", { id: b.leadId, text: "Plan the release" });
    await waitFor(() => b.fake.wire.some((w) => w.text.startsWith("Plan the release")));
    const told = b.fake.wire.filter((w) => w.text.startsWith("Plan the release"))[0]!.text;
    expect(told).toContain(`(handle ${childId}) on Claude · Claude Opus 5.5,`);
    b.close();
  });

  it("can then list it with agent_status and collect its report with agent_wait, as if it had started it", async () => {
    const b = await boot();
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake" });
    const ctx = { sessionId: b.leadId, spaceId: b.spaceId };
    await waitFor(settled(childId));
    expect(text(app.agentRuns.status(ctx))).toContain(`${childId}: finished (done)`);
    const report = await app.agentRuns.wait(ctx, { handles: [childId] });
    expect(report.isError).toBe(false);
    expect(text(report)).toContain("FINAL: tests written");
    b.close();
  });
});

describe("stopping and dismissing", () => {
  it("a teammate the person stops settles as stopped, and its lead is told so", async () => {
    const long: FakeScript = [{ on: "You are a delegated agent.", emit: [
      { kind: "text", text: "partial: starting" }, ...Array.from({ length: 60 }, (_, i) => ({ kind: "text" as const, text: `step ${i}` })),
    ] }];
    const b = await boot({ script: long, delayMs: 50 });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake" });
    await waitFor(() => app.sessions.events(childId, 0, 500).some((e) => e.event.type === "assistant_text"));
    await b.call("sessions.interrupt", { id: childId });
    await waitFor(settled(childId));
    expect(app.agentRuns.record(childId)!.outcome).toBe("stopped");
    expect(text(await app.agentRuns.wait({ sessionId: b.leadId, spaceId: b.spaceId }, { handles: [childId] }))).toContain("did NOT finish (stopped)");
    b.close();
  });

  it("dismissing takes it off the lead's list for every window, and stops nothing", async () => {
    const long: FakeScript = [{ on: "You are a delegated agent.", emit: Array.from({ length: 40 }, (_, i) => ({ kind: "text" as const, text: `step ${i}` })) }];
    const b = await boot({ script: long, delayMs: 50 });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake" });
    await waitFor(() => app.sessions.get(childId).status === "running");
    const before = (await b.call<{ dismissed: string[] }>("delegation.children", { sessionId: b.leadId })).dismissed;
    expect(before).toEqual([]);
    const seen = b.frames.length;
    expect((await b.call<{ dismissed: string[] }>("delegation.dismiss", { sessionId: b.leadId, id: childId })).dismissed).toEqual([childId]);
    // A harness's own sub-agent is dismissed by its launching call's id, on the same list.
    await b.call("delegation.dismiss", { sessionId: b.leadId, id: "toolu_01harness" });
    const after = await b.call<{ children: { session: { id: string } }[]; dismissed: string[] }>("delegation.children", { sessionId: b.leadId });
    expect(after.dismissed).toEqual([childId, "toolu_01harness"]);
    expect(after.children.map((c) => c.session.id)).toEqual([childId]);
    await waitFor(() => b.frames.slice(seen).some((f) => f.event === "delegation.changed" && f.payload.sessionId === b.leadId));
    expect(app.sessions.get(childId).status).toBe("running");
    // Deleting the lead forgets what it hid.
    await app.sessions.interrupt(b.leadId);
    app.teammates.release(b.leadId);
    expect(app.teammates.dismissed(b.leadId)).toEqual([]);
    b.close();
  });
});

describe("the lead's Stop leaves the person's teammate", () => {
  // The child's entry first: a teammate's message carries the lead's conversation, the lead's line too.
  const LONG: FakeScript = [
    { on: "You are a delegated agent.", emit: Array.from({ length: 40 }, (_, i) => ({ kind: "text" as const, text: `child ${i}` })) },
    { on: "Lead's long turn", emit: Array.from({ length: 60 }, (_, i) => ({ kind: "text" as const, text: `lead ${i}` })) },
  ];

  it("stops the lead and what its agent started, and leaves running the teammate the person added", async () => {
    const b = await boot({ script: LONG, delayMs: 30 });
    const lead = { sessionId: b.leadId, spaceId: b.spaceId };
    await app.sessions.send(b.leadId, { text: "Lead's long turn", attachments: [] });
    await waitFor(() => app.sessions.get(b.leadId).status === "running");
    const { childId: teammate } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake", brief: "Write the tests" });
    const started = await app.agentRuns.start(lead, { goal: "Survey the docs", title: "Survey the docs", constraints: { agentKind: "fake" } });
    const agents = app.sessions.list(b.spaceId).find((x) => x.title === "Survey the docs")!.id;
    expect(started.isError).toBe(false);
    await waitFor(() => app.sessions.get(teammate).status === "running" && app.sessions.get(agents).status === "running");
    // The Stop button on the lead's prompter.
    await b.call("sessions.interrupt", { id: b.leadId });
    await waitFor(settled(agents));
    expect(app.agentRuns.record(agents)!.outcome).toBe("interrupted");
    // Still working while the agent's child is already stopped, and it finishes as itself.
    expect(app.sessions.get(teammate).status).toBe("running");
    await waitFor(settled(teammate), { timeout: 10_000 });
    expect(app.agentRuns.record(teammate)!.outcome).toBe("done");
    // And its report is still the lead's to collect.
    expect(text(await app.agentRuns.wait(lead, { handles: [teammate] }))).toContain("child 39");
    b.close();
  });

  it("deleting the lead stops its teammate too: there is no session left for it to help", async () => {
    const b = await boot({ script: LONG, delayMs: 30 });
    const { childId: teammate } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake" });
    await waitFor(() => app.sessions.get(teammate).status === "running");
    const before = app.sessions.events(teammate, 0, 500).length;
    await app.sessions.delete(b.leadId);
    await waitFor(() => app.sessions.get(teammate).status === "idle");
    // Stopped mid-script: it never reached its last line.
    expect(app.sessions.events(teammate, before, 500).some((e) => e.event.type === "assistant_text" && e.event.payload.text === "child 39")).toBe(false);
    b.close();
  });
});

describe("a message naming a teammate", () => {
  it("is passed to it, queued behind the turn it is in, and the lead is told it was — by handle", async () => {
    const long: FakeScript = [
      { on: "You are a delegated agent.", emit: Array.from({ length: 30 }, (_, i) => ({ kind: "text" as const, text: `step ${i}` })) },
      { on: "Plan the release", emit: [{ kind: "text", text: "ok" }] },
    ];
    const b = await boot({ script: long, delayMs: 40 });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake", brief: "Write the tests" });
    await waitFor(() => app.sessions.get(childId).status === "running");
    await b.call("sessions.send", { id: b.leadId, text: "Plan the release, and @[Write the tests] cover the parser too",
      mentionRefs: [{ kind: "agent", label: "Write the tests", sessionId: childId, delivered: true }] });
    // Queued, not steered: the child's run is not interrupted by it, so its report is still a finish.
    await waitFor(() => app.sessions.queuedPrompts(childId).length === 1);
    expect(app.sessions.queuedPrompts(childId)[0]!.text).toBe("Plan the release, and @Write the tests cover the parser too");
    const told = b.fake.wire.find((w) => w.text.startsWith("Plan the release"))!.text;
    expect(told).toContain(`@[Write the tests] — Realm passed this message to Write the tests (handle ${childId})`);
    await waitFor(settled(childId), { timeout: 10_000 });
    expect(app.agentRuns.record(childId)!.outcome).toBe("done");
    await waitFor(() => b.fake.wire.some((w) => w.text.includes("cover the parser too") && w.text.startsWith("Plan the release, and @Write")));
    b.close();
  });

  it("refuses a session that is not one of this session's sub-agents, and passes it nothing", async () => {
    const b = await boot();
    const stranger = app.sessions.create({ spaceId: b.spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default" });
    await b.call("sessions.send", { id: b.leadId, text: "Plan the release with @[Other]",
      mentionRefs: [{ kind: "agent", label: "Other", sessionId: stranger.session.id }] });
    await waitFor(() => b.fake.wire.some((w) => w.text.startsWith("Plan the release")));
    expect(b.fake.wire.find((w) => w.text.startsWith("Plan the release"))!.text).toContain("@[Other] — not passed on: it is not one of this session's sub-agents");
    expect(app.sessions.events(stranger.session.id, 0, 500).some((e) => e.event.type === "user_message")).toBe(false);
    b.close();
  });
});

describe("agent_ask on a teammate", () => {
  it("the lead can ask its own teammate once the task is done — not while it works, and nobody else can", async () => {
    const script: FakeScript = [
      { on: "You are a delegated agent.", emit: Array.from({ length: 20 }, (_, i) => ({ kind: "text" as const, text: `step ${i}` })) },
      { on: "[Realm]", emit: [{ kind: "text", text: "The parser is in src/parse.ts." }] },
    ];
    // Full access, so the consent card agent_ask raises on the asker answers itself.
    const b = await boot({ leadMode: "bypassPermissions", script, delayMs: 30 });
    const { childId } = await b.call<{ childId: string }>("delegation.addTeammate", { sessionId: b.leadId, agentKind: "fake" });
    await waitFor(() => app.sessions.get(childId).status === "running");
    const lead = { sessionId: b.leadId, spaceId: b.spaceId };
    const busy = await app.asks.ask(lead, { sessionId: childId, question: "Where is the parser?" });
    expect(busy.isError).toBe(true);
    expect(text(busy)).toContain("still on the task it was given");
    await waitFor(settled(childId), { timeout: 10_000 });
    const stranger = app.sessions.create({ spaceId: b.spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "bypassPermissions" }).session;
    const theirs = await app.asks.ask({ sessionId: stranger.id, spaceId: b.spaceId }, { sessionId: childId, question: "Where is the parser?" });
    expect(text(theirs)).toContain("working on one goal for another session");
    const answered = await app.asks.ask(lead, { sessionId: childId, question: "Where is the parser?" });
    expect(answered.isError).toBe(false);
    expect(text(answered)).toContain("The parser is in src/parse.ts.");
    // Its run was over before the question, so the report the lead collects is still the task's.
    expect(text(await app.agentRuns.wait(lead, { handles: [childId] }))).toContain("step 19");
    b.close();
  });
});
