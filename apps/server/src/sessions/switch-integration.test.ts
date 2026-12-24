import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, type StartOptions } from "@realm/adapters";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";
import { handoffsRoot } from "./handover";

/**
 * A switch of agents through the real RPC surface, database and (scripted) adapters: that the row
 * really moves, that the hand-off note is written where the transcript's line says, and — the half a
 * unit test cannot see — that the incoming adapter's first start is handed that note as context.
 */
let app: App;
afterEach(async () => { await app?.close(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>();
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} (#${id}) timed out`)); }, 10_000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close() };
}

class RecordingFake extends FakeAdapter {
  starts: StartOptions[] = [];
  override start(o: StartOptions) { this.starts.push(o); return super.start(o); }
}

async function setup(permissionMode = "bypassPermissions") {
  const home = tempDir("realm-switch-");
  if (!resolve(home).startsWith(resolve(tmpdir()))) throw new Error(`refusing to run against ${home}`);
  const first = new RecordingFake({ script: [
    { on: "go", emit: [{ kind: "text", text: "first answer" }] },
    { on: "wait", emit: [{ kind: "tool", name: "Bash", input: { command: "ls" }, needsPermission: true, result: "x" }] },
  ] });
  const second = new RecordingFake({ script: [{ on: "next", emit: [{ kind: "text", text: "second answer" }] }] });
  const third = new RecordingFake({ script: [] });
  app = await createApp({ home, port: 0, adapters: { fake: first, codex: second, "acp:cursor": third } });
  const c = await client(app.port);
  const p = (await c.call("profiles.create", { name: "W" })).result;
  const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
  const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", permissionMode })).result;
  return { home, c, sp, session, first, second };
}

const idle = (c: Awaited<ReturnType<typeof client>>, id: string) =>
  waitFor(async () => (await c.call("sessions.get", { id })).result.status === "idle");

describe("sessions.switchAgent", () => {
  it("moves a session that has run, writes its hand-off note, and briefs the new agent with it", async () => {
    const { home, c, session, second } = await setup();
    await c.call("sessions.send", { id: session.id, text: "go" });
    await idle(c, session.id);

    const moved = (await c.call("sessions.switchAgent", { sessionId: session.id, agentKind: "codex", model: "gpt-5.6" })).result;
    expect(moved).toMatchObject({ agentKind: "codex", model: "gpt-5.6", providerSessionId: null, permissionMode: "bypassPermissions" });
    // The old engine leaves quietly: the session is as idle as it was, not ended.
    expect(moved.status).toBe("idle");

    const events = (await c.call("sessions.events", { id: session.id, afterSeq: 0, limit: 500 })).result;
    const handoff = events.find((e: Any) => e.event.type === "handoff").event.payload;
    expect(events.filter((e: Any) => e.event.type === "status").map((e: Any) => e.event.payload.status)).not.toContain("ended");
    const path = join(handoffsRoot(home), session.id, "handoff-1.md");
    expect(handoff).toMatchObject({ from: "fake", to: "codex", reason: "switch", note: "Switched from Fake agent to Codex gpt-5.6", summaryPath: path });
    // No generator in a suite, so the note carries the conversation as it was written.
    const notes = readFileSync(path, "utf8");
    expect(notes).toContain("No summary was written");
    expect(notes).toContain("User: go\n\nAssistant: first answer");

    await c.call("sessions.send", { id: session.id, text: "next" });
    await waitFor(() => second.starts.length === 1);
    const start = second.starts[0]!;
    expect(start.resume ?? null).toBeNull();
    expect(start.model).toBe("gpt-5.6");
    expect(start.systemContext).toContain("# Switched mid-session");
    expect(start.systemContext).toContain(`saved at ${path}`);
    expect(start.systemContext).toContain("User: go");
    c.close();
  });

  it("holds a message sent during the switch for the new agent", async () => {
    const { c, session, first, second } = await setup();
    await c.call("sessions.send", { id: session.id, text: "go" });
    await idle(c, session.id);
    const switching = c.call("sessions.switchAgent", { sessionId: session.id, agentKind: "codex" });
    const sent = c.call("sessions.send", { id: session.id, text: "next" });
    await Promise.all([switching, sent]);
    await waitFor(() => second.starts.length === 1);
    expect(first.starts).toHaveLength(1);
    c.close();
  });

  it("answers the picker before the hand-off note is written, and holds the next message for it", async () => {
    // The note is a model call over the whole conversation, which took as long as it took while the
    // picker said "Switching…". The switch is answered without it, and the new agent still starts on it.
    const home = tempDir("realm-switch-");
    if (!resolve(home).startsWith(resolve(tmpdir()))) throw new Error(`refusing to run against ${home}`);
    const first = new RecordingFake({ script: [{ on: "go", emit: [{ kind: "text", text: "first answer" }] }] });
    const second = new RecordingFake({ script: [{ on: "next", emit: [{ kind: "text", text: "second answer" }] }] });
    // The generator runs only where Claude can answer, so the probe says it can.
    const claude = Object.assign(new FakeAdapter({ script: [] }), {
      kind: "claude", probe: async () => ({ kind: "claude", available: true, version: "x", loggedIn: true, reason: null }),
    }) as Any;
    let release!: (notes: string) => void;
    const written = new Promise<string>((r) => { release = r; });
    let asked = 0;
    app = await createApp({ home, port: 0, adapters: { fake: first, codex: second, claude }, handoffGenerator: async () => { asked++; return written; } });
    const c = await client(app.port);
    const p = (await c.call("profiles.create", { name: "W" })).result;
    const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await idle(c, session.id);

    const moved = (await c.call("sessions.switchAgent", { sessionId: session.id, agentKind: "codex", model: "gpt-5.6" })).result;
    expect(moved).toMatchObject({ agentKind: "codex", model: "gpt-5.6" });
    expect(asked).toBe(1); // asked, and still writing
    const path = join(handoffsRoot(home), session.id, "handoff-1.md");
    const events = (await c.call("sessions.events", { id: session.id, afterSeq: 0, limit: 500 })).result;
    expect(events.find((e: Any) => e.event.type === "handoff").event.payload.summaryPath).toBe(path);
    // The line's link opens from the start, and says the note is on its way.
    expect(readFileSync(path, "utf8")).toContain("still being written");

    // Sent meanwhile, it waits in the queue, which says it waits for the note — not out of sight.
    await c.call("sessions.send", { id: session.id, text: "next" });
    const queue = (await c.call("sessions.queued", { id: session.id })).result;
    expect(queue.handoff).toBe(true);
    expect(queue.queued.map((q: Any) => q.text)).toEqual(["next"]);
    await new Promise((r) => setTimeout(r, 100));
    expect(second.starts).toHaveLength(0);
    release("## The ask\n\nA WRITTEN NOTE");
    await waitFor(() => second.starts.length === 1);
    const after = (await c.call("sessions.queued", { id: session.id })).result;
    expect(after.queued).toEqual([]);
    expect(after.handoff).toBeUndefined();
    expect(second.starts[0]!.systemContext).toContain("A WRITTEN NOTE");
    expect(second.starts[0]!.systemContext).toContain(`saved at ${path}`);
    expect(readFileSync(path, "utf8")).toContain("A WRITTEN NOTE");
    c.close();
  });

  /** A session on the fake agent, one turn in, with Claude able to write a note `generate` controls. */
  async function heldNote(generate: (signal?: AbortSignal) => Promise<string>, timeoutMs?: number, before?: (c: Awaited<ReturnType<typeof client>>, id: string) => Promise<void>) {
    const home = tempDir("realm-switch-");
    if (!resolve(home).startsWith(resolve(tmpdir()))) throw new Error(`refusing to run against ${home}`);
    const first = new RecordingFake({ script: [
      { on: "go", emit: [{ kind: "text", text: "first answer" }] },
      { on: "wait", emit: [{ kind: "tool", name: "Bash", input: { command: "ls" }, needsPermission: true, result: "x" }] },
    ] });
    const second = new RecordingFake({ script: [{ on: "next", emit: [{ kind: "text", text: "second answer" }] }] });
    const claude = Object.assign(new FakeAdapter({ script: [] }), {
      kind: "claude", probe: async () => ({ kind: "claude", available: true, version: "x", loggedIn: true, reason: null }),
    }) as Any;
    app = await createApp({ home, port: 0, adapters: { fake: first, codex: second, claude },
      handoffGenerator: (_input, opts) => generate(opts?.signal), ...(timeoutMs ? { handoff: { timeoutMs } } : {}) });
    const c = await client(app.port);
    const p = (await c.call("profiles.create", { name: "W" })).result;
    const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await idle(c, session.id);
    await before?.(c, session.id);
    await c.call("sessions.switchAgent", { sessionId: session.id, agentKind: "codex", model: "gpt-5.6" });
    return { home, c, session, second };
  }

  it("leaves a queue Stop parked where it is when the note lands", async () => {
    let release!: (notes: string) => void;
    const { c, session, second } = await heldNote(() => new Promise<string>((r) => { release = r; }), undefined, async (c, id) => {
      await c.call("sessions.send", { id, text: "wait" });
      await waitFor(async () => (await c.call("sessions.get", { id })).result.status === "waiting_permission");
      await c.call("sessions.send", { id, text: "parked", delivery: "queue" });
      await c.call("sessions.interrupt", { id });
      await idle(c, id);
    });
    release("## The ask\n\nA WRITTEN NOTE");
    await new Promise((r) => setTimeout(r, 150));
    expect(second.starts).toHaveLength(0);
    expect((await c.call("sessions.queued", { id: session.id })).result.queued.map((q: Any) => q.text)).toEqual(["parked"]);
    c.close();
  });

  it("holds a queued message sent now during a switch for the hand-off note (`deliver`'s wait)", async () => {
    // Send-now on the waiting message skips the queue and `send`'s own gate: only `deliver` holds it.
    let release!: (notes: string) => void;
    const { c, session, second } = await heldNote(() => new Promise<string>((r) => { release = r; }));
    await c.call("sessions.send", { id: session.id, text: "next" });
    const [queued] = (await c.call("sessions.queued", { id: session.id })).result.queued;
    const now = c.call("sessions.releaseQueued", { id: session.id, queuedId: queued.id });
    await new Promise((r) => setTimeout(r, 100));
    expect(second.starts).toHaveLength(0);
    release("## The ask\n\nA WRITTEN NOTE");
    await now;
    await waitFor(() => second.starts.length === 1);
    expect(second.starts[0]!.systemContext).toContain("A WRITTEN NOTE");
    c.close();
  });

  it("holds another session's question during a switch for the hand-off note", async () => {
    // `agent_ask` reaches a session by `deliverInterjection`, not `send`, so it needs the hold too.
    let release!: (notes: string) => void;
    const { c, session, second } = await heldNote(() => new Promise<string>((r) => { release = r; }));
    const asked = app.sessions.deliverInterjection(session.id, { text: "next", from: { sessionId: "peer", title: "Peer" } }, { interruptFirst: false });
    await new Promise((r) => setTimeout(r, 100));
    expect(second.starts).toHaveLength(0);
    release("## The ask\n\nA WRITTEN NOTE");
    await asked;
    await waitFor(() => second.starts.length === 1);
    expect(second.starts[0]!.systemContext).toContain("A WRITTEN NOTE");
    c.close();
  });

  it("gives up on a hung note and sends the held message with the conversation verbatim", async () => {
    let aborted = false;
    const { home, c, session, second } = await heldNote((signal) => new Promise<string>(() => {
      signal?.addEventListener("abort", () => { aborted = true; });
    }), 300);
    await c.call("sessions.send", { id: session.id, text: "next" });
    expect((await c.call("sessions.queued", { id: session.id })).result.handoff).toBe(true);
    await waitFor(() => second.starts.length === 1);
    expect(aborted).toBe(true);
    expect(second.starts[0]!.systemContext).toContain("first answer");
    const after = (await c.call("sessions.queued", { id: session.id })).result;
    expect(after.queued).toEqual([]);
    expect(after.handoff).toBeUndefined();
    const path = join(handoffsRoot(home), session.id, "handoff-1.md");
    expect(readFileSync(path, "utf8")).toContain("No summary was written");
    c.close();
  });

  it("refuses while a turn is live, and says why", async () => {
    const { c, session } = await setup("default");
    await c.call("sessions.send", { id: session.id, text: "wait" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "waiting_permission");
    const r = await c.call("sessions.switchAgent", { sessionId: session.id, agentKind: "codex" });
    expect(r.error.code).toBe("SESSION_BUSY");
    expect(r.error.message).toBe("Fake agent is still working on this turn. Stop it or let it finish, then switch.");
    expect((await c.call("sessions.get", { id: session.id })).result.agentKind).toBe("fake");
    c.close();
  });

  it("drops a permission mode the new agent has no lever for", async () => {
    const { c, session } = await setup();
    await c.call("sessions.send", { id: session.id, text: "go" });
    await idle(c, session.id);
    const moved = (await c.call("sessions.switchAgent", { sessionId: session.id, agentKind: "acp:cursor" })).result;
    expect(moved).toMatchObject({ agentKind: "acp:cursor", permissionMode: "default", model: null });
    c.close();
  });

  it("takes a teammate with its chat, so the chat stays its own and an edit after does not move it back", async () => {
    const { c, sp } = await setup();
    const mate = (await c.call("teammates.create", { spaceId: sp.id, name: "Reviewer", brief: "Reviews.", agentKind: "fake", permissionMode: "default" })).result;
    const { sessionId } = (await c.call("teammates.home", { id: mate.id })).result;
    await c.call("sessions.send", { id: sessionId, text: "go" });
    await idle(c, sessionId);

    await c.call("sessions.switchAgent", { sessionId, agentKind: "codex", model: "gpt-5.6" });
    expect((await c.call("teammates.get", { id: mate.id })).result).toMatchObject({ agentKind: "codex", model: "gpt-5.6", homeSessionId: sessionId });
    // The mutant this guards: an edit reading the row's old agent and starting a new chat, or putting
    // the old model back on this one.
    await c.call("teammates.update", { id: mate.id, name: "Code reviewer" });
    expect((await c.call("teammates.get", { id: mate.id })).result.homeSessionId).toBe(sessionId);
    expect((await c.call("sessions.get", { id: sessionId })).result).toMatchObject({ agentKind: "codex", model: "gpt-5.6" });
    expect((await c.call("teammates.home", { id: mate.id })).result.sessionId).toBe(sessionId);
    c.close();
  });

  it("only re-points an untouched session — nothing to hand over, no note", async () => {
    const { home, c, session } = await setup();
    const moved = (await c.call("sessions.switchAgent", { sessionId: session.id, agentKind: "codex", model: "gpt-5.6" })).result;
    expect(moved).toMatchObject({ agentKind: "codex", model: "gpt-5.6" });
    expect((await c.call("sessions.events", { id: session.id, afterSeq: 0, limit: 50 })).result).toEqual([]);
    expect(existsSync(join(handoffsRoot(home), session.id))).toBe(false);
    c.close();
  });
});

describe("sessions.setOptions", () => {
  it("unpins the model when a session that has run picks its agent's own default (#1170)", async () => {
    const { c, session } = await setup();
    await c.call("sessions.setOptions", { id: session.id, model: "fake-2" });
    await c.call("sessions.send", { id: session.id, text: "go" });
    await idle(c, session.id);

    const reply = await c.call("sessions.setOptions", { id: session.id, model: null });
    expect(reply.error).toBeUndefined();
    expect(reply.result).toMatchObject({ model: null });
    expect((await c.call("sessions.get", { id: session.id })).result.model).toBeNull();
    c.close();
  });
});

describe("a model, level or mode picked on a teammate's chat", () => {
  it("is saved to the teammate", async () => {
    const { c, sp } = await setup();
    const mate = (await c.call("teammates.create", { spaceId: sp.id, name: "Reviewer", brief: "Reviews.", agentKind: "fake", model: "fake-1", permissionMode: "default" })).result;
    const { sessionId } = (await c.call("teammates.home", { id: mate.id })).result;
    await c.call("sessions.send", { id: sessionId, text: "go" });
    await idle(c, sessionId);

    await c.call("sessions.setOptions", { id: sessionId, model: "fake-2" });
    await c.call("sessions.setOptions", { id: sessionId, effort: "high" });
    await c.call("sessions.setOptions", { id: sessionId, permissionMode: "acceptEdits" });
    expect((await c.call("teammates.get", { id: mate.id })).result).toMatchObject({ model: "fake-2", effort: "high", permissionMode: "acceptEdits", homeSessionId: sessionId });
    expect((await c.call("sessions.get", { id: sessionId })).result).toMatchObject({ model: "fake-2", effort: "high", permissionMode: "acceptEdits" });
    c.close();
  });

  it("takes the agent with it when the model picked is another agent's, before the chat has run", async () => {
    const { c, sp } = await setup();
    const mate = (await c.call("teammates.create", { spaceId: sp.id, name: "Reviewer", brief: "Reviews.", agentKind: "fake", model: "fake-1", permissionMode: "default" })).result;
    await c.call("sessions.setAgent", { id: mate.homeSessionId, agentKind: "codex" });
    expect((await c.call("teammates.get", { id: mate.id })).result).toMatchObject({ agentKind: "codex", model: null });
    await c.call("sessions.setOptions", { id: mate.homeSessionId, model: "gpt-5.6" });
    expect((await c.call("teammates.get", { id: mate.id })).result).toMatchObject({ agentKind: "codex", model: "gpt-5.6", homeSessionId: mate.homeSessionId });
    c.close();
  });

  it("is not saved from a task session the teammate started", async () => {
    const { c, sp } = await setup();
    const mate = (await c.call("teammates.create", { spaceId: sp.id, name: "Reviewer", brief: "Reviews.", agentKind: "fake", model: "fake-1", permissionMode: "default" })).result;
    const home = (await c.call("sessions.get", { id: mate.homeSessionId })).result;
    const { session: task } = app.sessions.create({ spaceId: sp.id, agentKind: "fake", projectId: null, environmentId: home.environmentId, model: "fake-1", effort: null,
      permissionMode: "default", title: "reviewer - task", teammate: { id: mate.id, home: false } });
    await c.call("sessions.setOptions", { id: task.id, model: "fake-2", effort: "high" });
    expect((await c.call("teammates.get", { id: mate.id })).result).toMatchObject({ model: "fake-1", effort: null });
    c.close();
  });
});
