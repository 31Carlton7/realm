import { describe, expect, it, afterEach, vi } from "vitest";
import WebSocket from "ws";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, RestartRequiredError } from "@realm/adapters";
import { createApp, type App } from "../app";
import { DEFAULT_PERMISSION_MODE_KEY, SessionListRowSchema, adaptIdleMinutes, sessionEvent, sessionListRow, type SessionEvent } from "@realm/contracts";
import { AGENT_PROBE_TTL_MS, ENGINE_IDLE_MINUTES_KEY, PROBE_CRASH_BACKOFF_MS, titleFromMessage, TITLE_MAX } from "./service";
import { waitFor } from "../test-utils";
import { SessionEventsStore } from "../store/sessions";
import { ToolImages } from "./tool-images";

let app: App;
afterEach(async () => { await app?.close(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>(); const events: Any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} (#${id}) timed out`)); }, 5000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const eventTypes = (sessionId: string) => events.filter((e) => e.event === "session.event" && e.payload.sessionId === sessionId).map((e) => e.payload.event.type as string);
  return { call, events, eventTypes, close: () => ws.close() };
}

async function boot(fake = new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "ok" }, { kind: "tool", name: "Bash", input: { command: "ls" }, needsPermission: true, result: "x" }] }] })) {
  const home = tempDir("realm-");
  app = await createApp({ home, port: 0, adapters: { fake } });
  const c = await client(app.port);
  const p = (await c.call("profiles.create", { name: "W" })).result;
  const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
  return { home, c, sp };
}

describe("SessionService over rpc", () => {
  it("boot terminates a run the log left open, dated where the evidence stops", async () => {
    // A crash mid-turn leaves `running` (or `waiting_permission`) as the log's last word. The row is
    // reset, but the transcript replays the LOG — and a run nothing ever closes is a run whose next
    // settle reports a span reaching back across however long the app was shut down.
    const { home, c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => c.eventTypes(session.id).includes("permission_request"));
    const before = (await c.call("sessions.events", { id: session.id })).result;
    expect(before.at(-1).event.type).toBe("permission_request"); // the log stops here; nothing closes the run
    c.close();
    await app.close();

    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }) } });
    const c2 = await client(app.port);
    const after = (await c2.call("sessions.events", { id: session.id })).result;
    expect(after.at(-1).event).toMatchObject({ type: "status", payload: { status: "idle" } });
    // Dated at the last event the log actually has — not `Date.now()`, which would bill the run for
    // every hour the app spent closed. The synthetic deny appended just above must not become that
    // timestamp either, which is why the read happens before the denies are written.
    expect(after.at(-1).event.ts).toBe(before.at(-1).event.ts);
    c2.close();
  });

  it("sessions.listAll spans spaces (sessionId→spaceId map for cross-space badges)", async () => {
    const { c, sp } = await boot();
    const p2 = (await c.call("profiles.create", { name: "X" })).result;
    const sp2 = (await c.call("spaces.create", { profileId: p2.id, name: "T" })).result;
    const a = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const b = (await c.call("sessions.create", { spaceId: sp2.id, agentKind: "fake" })).result.session;
    const all = (await c.call("sessions.listAll", {})).result;
    expect(all.map((s: Any) => [s.id, s.spaceId])).toEqual([[a.id, sp.id], [b.id, sp2.id]]);
    // per-space list stays scoped
    expect((await c.call("sessions.list", { spaceId: sp2.id })).result.map((s: Any) => s.id)).toEqual([b.id]);
    c.close();
  });

  it("lists where each session runs, and refuses one made for a computer this Mac has no record of", async () => {
    const { c, sp } = await boot();
    const made = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    expect(made.host).toBe("local");
    expect((await c.call("sessions.listAll", {})).result.map((s: Any) => s.host)).toEqual(["local"]);
    const refused = await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", host: "cloud-1" });
    expect(refused.error.code).toBe("HOST_UNAVAILABLE");
    expect((await c.call("sessions.listAll", {})).result).toHaveLength(1);
    c.close();
  });

  it("a session started by one a Mac made through its link is marked too, and so is the one that one starts", async () => {
    const { sp } = await boot();
    const make = (dispatchedBy: { kind: "agent_run" | "fork"; sessionId: string } | null) =>
      app.sessions.create({ spaceId: sp.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, dispatchedBy }).session.id;
    const viaLink = make(null);
    app.sessions.markMadeThroughLink(viaLink);
    const child = make({ kind: "agent_run", sessionId: viaLink });
    const grandchild = make({ kind: "fork", sessionId: child });
    const own = make(null);
    const ownChild = make({ kind: "agent_run", sessionId: own });
    expect([viaLink, child, grandchild, own, ownChild].map((id) => app.sessions.madeThroughLink(id))).toEqual([true, true, true, false, false]);
  });

  it("sessions.listAll answers list rows, a fraction of the whole sessions sessions.listAllFull answers", async () => {
    const { c, sp } = await boot();
    for (let i = 0; i < 20; i++) {
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", title: `Session ${i}` })).result;
      await c.call("sessions.setOptions", { id: session.id, model: "fake-xl", effort: "high", permissionMode: "acceptEdits" });
    }
    const rows = (await c.call("sessions.listAll", { profileId: null })).result;
    const whole = (await c.call("sessions.listAllFull", { profileId: null })).result;
    expect(rows).toHaveLength(20);
    // Every field of a row, but a checklist count only a running session carries.
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(Object.keys(SessionListRowSchema.shape).filter((k) => k !== "progress").sort());
    expect(rows.map((r: Any) => r.id)).toEqual(whole.map((s: Any) => s.id));
    expect(rows[0]).toEqual(sessionListRow(whole[0]));
    // The options and the checkout come whole only where they are asked for.
    expect(whole[0]).toMatchObject({ model: "fake-xl", effort: "high", permissionMode: "acceptEdits", cwd: sp.folderPath });
    const bytes = (v: unknown) => JSON.stringify(v).length;
    expect(bytes(rows)).toBeLessThan(bytes(whole) * 0.6);
    c.close();
  });

  it("sessions.listAll carries a running session's newest checklist count, and no other session's", async () => {
    // THE MUTANTS: the count is not put on the row, so a window opened mid-turn drops it; or it rides
    // on a session that is not running, where an old list says nothing about now.
    const { c, sp } = await boot();
    const make = async () => (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const [busy, quiet] = [await make(), await make()];
    const events = new SessionEventsStore(app.db);
    const todos = (statuses: string[], parentToolUseId: string | null = null) => sessionEvent("tool_call", { toolUseId: "t", name: "TodoWrite", parentToolUseId,
      input: { todos: statuses.map((status, i) => ({ content: `Step ${i}`, status, activeForm: `Doing ${i}` })) } });
    const plan = events.append(busy.id, todos(["completed", "in_progress", "pending"]));
    events.append(quiet.id, todos(["completed", "pending"]));
    app.db.prepare("UPDATE sessions SET status = 'running' WHERE id = ?").run(busy.id);
    const rows = (await c.call("sessions.listAll", {})).result;
    expect(rows.find((r: Any) => r.id === busy.id).progress).toEqual({ seq: plan.seq, done: 1, total: 3 });
    expect(rows.find((r: Any) => r.id === quiet.id).progress).toBeUndefined();
    c.close();
  });

  it("create → send → permission → respond → idle, all persisted and broadcast", async () => {
    const { c, sp } = await boot();
    const { session, itemId } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    expect(itemId).toBeTruthy();
    expect(session).toMatchObject({ agentKind: "fake", status: "idle", cwd: sp.folderPath, title: "New session", permissionMode: "default" });
    const items = (await c.call("items.list", { spaceId: sp.id })).result;
    expect(items).toMatchObject([{ id: itemId, kind: "session", refId: session.id, title: "New session" }]);
    expect((await c.call("sessions.list", { spaceId: sp.id })).result.map((s: Any) => s.id)).toEqual([session.id]);

    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => c.eventTypes(session.id).includes("permission_request"));
    expect(c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "waiting_permission")).toBe(true);
    expect((await c.call("sessions.get", { id: session.id })).result.status).toBe("waiting_permission");
    const req = c.events.find((e) => e.event === "session.event" && e.payload.event.type === "permission_request")!.payload.event.payload.requestId;
    await c.call("sessions.respondPermission", { id: session.id, requestId: req, decision: "allow" });
    await waitFor(() => c.eventTypes(session.id).includes("tool_result") && c.events.some((e) => e.event === "session.status" && e.payload.status === "idle" && e.payload.sessionId === session.id));

    // deltas were broadcast (ephemeral, seq -1) but not persisted
    const deltas = c.events.filter((e) => e.event === "session.event" && e.payload.event.type === "assistant_delta");
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.every((e) => e.payload.ephemeral === true && e.payload.seq === -1)).toBe(true);
    const stored = (await c.call("sessions.events", { id: session.id })).result;
    const types = stored.map((s: Any) => s.event.type);
    expect(types).toEqual(expect.arrayContaining(["init", "user_message", "assistant_text", "tool_call", "permission_request", "permission_response", "tool_result", "usage", "status"]));
    expect(types).not.toContain("assistant_delta");
    expect(types.indexOf("user_message")).toBeLessThan(types.indexOf("assistant_text"));
    for (let i = 1; i < stored.length; i++) expect(stored[i].seq).toBeGreaterThan(stored[i - 1].seq);
    // persisted broadcasts carry the same seqs as the stored rows
    const broadcastSeqs = c.events.filter((e) => e.event === "session.event" && !e.payload.ephemeral).map((e) => e.payload.seq);
    expect(broadcastSeqs).toEqual(stored.map((s: Any) => s.seq));
    // afterSeq pagination
    const tail = (await c.call("sessions.events", { id: session.id, afterSeq: stored[2].seq })).result;
    expect(tail.map((s: Any) => s.seq)).toEqual(stored.slice(3).map((s: Any) => s.seq));

    const got = (await c.call("sessions.get", { id: session.id })).result;
    expect(got.status).toBe("idle"); expect(got.lastEventSeq).toBe(stored.at(-1).seq); expect(got.providerSessionId).toMatch(/^fake-/);
    expect(app.sessions.isLive(session.id)).toBe(true);

    await c.call("sessions.delete", { id: session.id });
    expect(app.sessions.isLive(session.id)).toBe(false);
    expect((await c.call("items.list", { spaceId: sp.id })).result).toEqual([]);
    expect((await c.call("sessions.get", { id: session.id })).error.code).toBe("NOT_FOUND");
    c.close();
  });

  it("gives the session's agent a picture saver, and forgets the session's pictures when the session is deleted", async () => {
    // A fake in place of the folder's removal: deleting on disk is tested on a GitHub runner only.
    const forget = vi.spyOn(ToolImages.prototype, "forget").mockImplementation(() => {});
    const saver = vi.spyOn(ToolImages.prototype, "saver");
    try {
      const { c, sp } = await boot();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => c.eventTypes(session.id).includes("permission_request"));
      expect(saver).toHaveBeenCalledWith(session.id);
      expect(forget).not.toHaveBeenCalled();
      await c.call("sessions.delete", { id: session.id });
      // THE MUTANT: drop `toolImages.forget` from `delete`, and every screenshot outlives its session.
      expect(forget).toHaveBeenCalledWith(session.id);
      c.close();
    } finally { forget.mockRestore(); saver.mockRestore(); }
  });

  /* #266: a reply's text lives only in its deltas until its `assistant_text` lands, so a window that
     reloads mid-turn has nowhere to read the part already said. `sessions.streaming` is that part,
     and each delta's `at` is where it joins it. */
  it("sessions.streaming holds the reply so far, and every delta says where it joins it", async () => {
    const reply = "Reading the fixtures and the helpers they share.";
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: reply, paceMs: 40 }] }] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    expect((await c.call("sessions.streaming", { id: session.id })).result.message).toBeNull();
    await c.call("sessions.send", { id: session.id, text: "go" });
    const deltas = () => c.events.filter((e) => e.event === "session.event" && e.payload.sessionId === session.id && e.payload.event.type === "assistant_delta").map((e) => e.payload.event.payload);
    await waitFor(() => deltas().length >= 3);

    const mid = (await c.call("sessions.streaming", { id: session.id })).result;
    const stored = (await c.call("sessions.events", { id: session.id })).result;
    expect(mid.seq).toBe(stored.at(-1).seq);
    expect(mid.message.messageId).toBe(deltas()[0].messageId);
    expect(reply.startsWith(mid.message.text)).toBe(true);
    expect(mid.message.text.length).toBeGreaterThanOrEqual(deltas().slice(0, 3).map((d) => d.delta).join("").length);

    await waitFor(() => c.eventTypes(session.id).includes("assistant_text"));
    let said = "";
    for (const d of deltas()) { expect(d.at).toBe(said.length); said += d.delta; }
    expect(said).toBe(reply);
    // Once the whole text is stored there is nothing left only the stream holds.
    expect((await c.call("sessions.streaming", { id: session.id })).result.message).toBeNull();
    c.close();
  });

  /* A token per frame to every client made the socket the bottleneck while agents streamed. Deltas
     now go out a batch per session per window, and still before the event that followed them. */
  it("batches a reply's deltas into a few frames that spell it out, all before its assistant_text", async () => {
    const reply = "x".repeat(400);
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: reply }] }] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => c.eventTypes(session.id).includes("assistant_text"));
    const types = c.eventTypes(session.id);
    const deltas = c.events.filter((e) => e.event === "session.event" && e.payload.sessionId === session.id && e.payload.event.type === "assistant_delta").map((e) => e.payload.event.payload);
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.length).toBeLessThan(reply.length / 10); // the fake sends one character per delta
    expect(deltas.map((d) => d.delta).join("")).toBe(reply);
    expect(types.lastIndexOf("assistant_delta")).toBeLessThan(types.indexOf("assistant_text"));
    c.close();
  });

  it("does not send transcript events to Electron main's bridge, which said it never reads them", async () => {
    const { c, sp } = await boot();
    const main = await client(app.port);
    await main.call("browserHost.register", { hasWindow: true, ignore: ["session.event"] });
    await main.call("browserHost.register", { hasWindow: false }); // a window closing keeps the list
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => c.eventTypes(session.id).includes("permission_request")
      && main.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "waiting_permission"));
    expect(main.events.filter((e) => e.event === "session.event")).toEqual([]);
    main.close(); c.close();
  });

  it("the first message titles the session and its item (clipped); later messages and custom titles are left alone", async () => {
    const { c, sp } = await boot();
    const long = "Please refactor the   authentication module\nand add tests for everything";
    const { session, itemId } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: long });
    const title = titleFromMessage(long);
    expect(title).toBe("Please refactor the authentication…"); // first line only, spaces collapsed, ≤ TITLE_MAX, at a word
    expect(title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect((await c.call("sessions.get", { id: session.id })).result.title).toBe(title);
    expect((await c.call("items.list", { spaceId: sp.id })).result.find((i: Any) => i.id === itemId).title).toBe(title);
    await waitFor(() => c.eventTypes(session.id).includes("usage"));
    await c.call("sessions.send", { id: session.id, text: "second message" });
    expect((await c.call("sessions.get", { id: session.id })).result.title).toBe(title);
    const custom = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", title: "Mine" })).result;
    await c.call("sessions.send", { id: custom.session.id, text: "hello there" });
    expect((await c.call("sessions.get", { id: custom.session.id })).result.title).toBe("Mine");
    c.close();
  });

  it("upgrades the heuristic title to the configured titleGenerator's summary once it resolves", async () => {
    const home = tempDir("realm-");
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }) }, titleGenerator: async (text) => `Summary of: ${text}` });
    const c = await client(app.port);
    const p = (await c.call("profiles.create", { name: "W" })).result;
    const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
    const { session, itemId } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    // The generator here resolves on the same tick, so the heuristic title (set synchronously in
    // `maybeTitleFrom`, before the generator is even awaited) may already be overwritten by the
    // time this call round-trips — asserted directly in the synchronous-titling test above instead.
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.title === "Summary of: go");
    expect((await c.call("items.list", { spaceId: sp.id })).result.find((i: Any) => i.id === itemId).title).toBe("Summary of: go");
    c.close();
  });

  it("never clobbers a title a rename already moved past by the time the generator resolves", async () => {
    const home = tempDir("realm-");
    let resolveTitle!: (v: string) => void;
    const slow = new Promise<string>((res) => { resolveTitle = res; });
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }) }, titleGenerator: () => slow });
    const c = await client(app.port);
    const p = (await c.call("profiles.create", { name: "W" })).result;
    const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
    const { session, itemId } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await c.call("items.update", { id: itemId, title: "Renamed by hand" });
    resolveTitle("Summary of: go"); // arrives after the manual rename; must lose
    await new Promise((r) => setTimeout(r, 30));
    expect((await c.call("sessions.get", { id: session.id })).result.title).toBe(titleFromMessage("go"));
    expect((await c.call("items.list", { spaceId: sp.id })).result.find((i: Any) => i.id === itemId).title).toBe("Renamed by hand");
    c.close();
  });

  it("agents.probe lists registered adapters; a throwing probe reports unavailable with the reason", async () => {
    const { c } = await boot();
    expect((await c.call("agents.probe", {})).result).toEqual([{ kind: "fake", available: true, version: "fake", loggedIn: true, reason: null }]);
    c.close(); await app.close();
    class BadProbe extends FakeAdapter { override async probe(): Promise<never> { throw new Error("probe exploded"); } }
    const home = tempDir("realm-");
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }), claude: Object.assign(new BadProbe({ script: [] }), { kind: "claude" as const }) } });
    const c2 = await client(app.port);
    expect((await c2.call("agents.probe", {})).result).toEqual([
      { kind: "fake", available: true, version: "fake", loggedIn: true, reason: null },
      { kind: "claude", available: false, version: null, loggedIn: null, reason: "probe exploded" },
    ]);
    c2.close();
  });

  it("agents.probe is cached; force re-asks the adapters", async () => {
    // Probing spawns a child process per registered agent, so the prompter's per-mount call must be
    // cheap. The install card's "Check again" is the one caller that must see through the cache.
    let n = 0;
    class Counting extends FakeAdapter {
      override async probe() { return { kind: this.kind, available: true, version: `v${++n}`, loggedIn: true, reason: null }; }
    }
    const home = tempDir("realm-");
    app = await createApp({ home, port: 0, adapters: { fake: new Counting({ script: [] }) } });
    const c = await client(app.port);
    expect((await c.call("agents.probe", {})).result[0].version).toBe("v1");
    expect((await c.call("agents.probe", {})).result[0].version).toBe("v1"); // served from the cache
    expect((await c.call("agents.probe", { force: false })).result[0].version).toBe("v1");
    expect((await c.call("agents.probe", { force: true })).result[0].version).toBe("v2");
    expect((await c.call("agents.probe", {})).result[0].version).toBe("v2"); // force refilled the cache
    expect(n).toBe(2);
    c.close();
  });

  it("probeAgent asks one adapter, and the cached probe answers with what it learned", async () => {
    // A finished sign-in confirms its own agent with this. Asking every adapter waited on the
    // slowest — half a minute, for an ACP agent's throwaway session — to say nothing about this one.
    let signedIn = false;
    let others = 0;
    class Claude extends FakeAdapter { override async probe() { return { kind: "claude" as const, available: true, version: null, loggedIn: signedIn, reason: null }; } }
    class Other extends FakeAdapter { override async probe() { others++; return { kind: this.kind, available: true, version: "fake", loggedIn: true, reason: null }; } }
    const home = tempDir("realm-");
    app = await createApp({ home, port: 0, adapters: { fake: new Other({ script: [] }), claude: Object.assign(new Claude({ script: [] }), { kind: "claude" as const }) } });
    const c = await client(app.port);
    expect((await c.call("agents.probe", {})).result.find((r: Any) => r.kind === "claude").loggedIn).toBe(false);
    signedIn = true;
    expect(await app.sessions.probeAgent("claude")).toMatchObject({ kind: "claude", loggedIn: true });
    expect(others).toBe(1);
    // Served from the cache — no adapter asked again — and it says what probeAgent was just told.
    const rows = (await c.call("agents.probe", {})).result;
    expect(rows.find((r: Any) => r.kind === "claude").loggedIn).toBe(true);
    expect(others).toBe(1);
    // Over the wire, as first run asks it; a kind with no adapter is null rather than an error.
    expect((await c.call("agents.probeOne", { kind: "claude" })).result).toMatchObject({ kind: "claude", loggedIn: true });
    expect((await c.call("agents.probeOne", { kind: "acp:gemini" })).result).toBeNull();
    c.close();
  });

  it("agents.probe leaves a CLI that crashed on its probe alone for an hour, unless asked on purpose", async () => {
    // A homebrew opencode macOS refused to run was SIGKILLed on every probe: a dozen crash reports in
    // twenty minutes. Its row says Realm couldn't check it; only a forced probe spawns it again.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let crashes = 0;
      class Crashing extends FakeAdapter {
        override async probe() { crashes++; return { kind: this.kind, available: false, version: null, loggedIn: null, reason: "Command failed: opencode --version", crashed: true }; }
      }
      const home = tempDir("realm-");
      app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }), "acp:opencode": Object.assign(new Crashing({ script: [] }), { kind: "acp:opencode" as const }) } });
      const c = await client(app.port);
      const row = async (force = false) => (await c.call("agents.probe", { force })).result.find((r: Any) => r.kind === "acp:opencode");
      expect(await row()).toMatchObject({ available: false, crashed: true, reason: "couldn't check: Command failed: opencode --version" });
      expect(await row(true)).toMatchObject({ crashed: true });
      expect(crashes).toBe(2);
      // Past the probe TTL: the refresh behind the reader asks every other agent, not this one.
      vi.setSystemTime(Date.now() + AGENT_PROBE_TTL_MS + 1);
      await row();
      await new Promise((r) => setTimeout(r, 20));
      expect(crashes).toBe(2);
      // And once the hour is up it is asked again.
      vi.setSystemTime(Date.now() + PROBE_CRASH_BACKOFF_MS);
      await row();
      await waitFor(() => crashes === 3);
      c.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("an engine idle past sessions.engineIdleMinutes is stopped, the row stays idle, and the next send resumes it", async () => {
    // 15 idle claude engines, some 14 h old, held ~1.6 GB. Stopping one must look like nothing at all
    // to the user: no "ended" in the transcript, and the next message carries on the conversation.
    const starts: (string | null | undefined)[] = [];
    class Counting extends FakeAdapter {
      override start(opts: Parameters<FakeAdapter["start"]>[0]) { starts.push(opts.resume); return super.start(opts); }
    }
    const { c, sp } = await boot(new Counting({ script: [{ on: "hi", emit: [{ kind: "text", text: "hello" }] }] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const status = async () => (await c.call("sessions.get", { id: session.id })).result;
    await c.call("sessions.send", { id: session.id, text: "hi" });
    await waitFor(async () => (await status()).status === "idle" && (await status()).providerSessionId !== null);
    const provider = (await status()).providerSessionId;
    const seq = (await status()).lastEventSeq;
    expect(app.sessions.isLive(session.id)).toBe(true);

    expect(await app.sessions.reapIdle(Date.now() + 29 * 60_000)).toEqual([]);
    expect(app.sessions.isLive(session.id)).toBe(true);
    expect(await app.sessions.reapIdle(Date.now() + 31 * 60_000)).toEqual([session.id]);
    expect(app.sessions.isLive(session.id)).toBe(false);
    // The teardown's own `ended` is dropped: same row, same log.
    expect(await status()).toMatchObject({ status: "idle", providerSessionId: provider, lastEventSeq: seq });

    await c.call("sessions.send", { id: session.id, text: "hi" });
    await waitFor(() => starts.length === 2);
    expect(starts).toEqual([null, provider]);
    await waitFor(async () => (await status()).status === "idle" && (await status()).lastEventSeq > seq);
    c.close();
  });

  it("a mode the running engine takes only at launch starts it again on the same conversation, before the next message", async () => {
    // Claude Code takes Full access from launch on a CLI that will not switch a running session into
    // it. The switch must still land — and the person must never see the CLI's refusal.
    const starts: { resume: string | null | undefined; mode: string | undefined }[] = [];
    class LaunchOnly extends FakeAdapter {
      override start(opts: Parameters<FakeAdapter["start"]>[0]) {
        starts.push({ resume: opts.resume, mode: opts.permissionMode });
        const handle = super.start(opts);
        return { ...handle, setOptions: async (o: Parameters<typeof handle.setOptions>[0]) => {
          if (o.permissionMode === "bypassPermissions") throw new RestartRequiredError("not launched with it");
          await handle.setOptions(o);
        } };
      }
    }
    const { c, sp } = await boot(new LaunchOnly({ script: [
      { on: "go", emit: [{ kind: "tool", name: "Bash", input: { command: "ls" }, needsPermission: true, result: "x" }] },
    ] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", permissionMode: "default" })).result;
    const status = async () => (await c.call("sessions.get", { id: session.id })).result;
    const cards = () => c.eventTypes(session.id).filter((t) => t === "permission_request").length;
    const results = () => c.eventTypes(session.id).filter((t) => t === "tool_result").length;

    // Switched while the turn waits on a card — the moment someone reaches for Full access.
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(async () => (await status()).status === "waiting_permission");
    const provider = (await status()).providerSessionId;
    // The named mutant for the server half: letting the error through, so the switch reads as a failure.
    const switched = await c.call("sessions.setOptions", { id: session.id, permissionMode: "bypassPermissions" });
    expect(switched.ok).toBe(true);
    expect(switched.result.permissionMode).toBe("bypassPermissions");

    // Nothing is torn down under the turn: its card is still there to answer, and it finishes.
    const req = c.events.find((e) => e.event === "session.event" && e.payload.event.type === "permission_request")!.payload.event.payload.requestId;
    expect((await c.call("sessions.respondPermission", { id: session.id, requestId: req, decision: "allow" })).ok).toBe(true);
    await waitFor(async () => (await status()).status === "idle" && results() === 1);

    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(async () => (await status()).status === "idle" && results() === 2);
    expect(starts).toEqual([{ resume: null, mode: "default" }, { resume: provider, mode: "bypassPermissions" }]);
    // …and the engine that answered runs it: the command went through with no second card. Kept on the
    // old engine (the mutant that never restarts), it would have asked again.
    expect(cards()).toBe(1);
    c.close();
  });

  it("a mode the agent refuses outright leaves the row on the mode it still runs, and says why", async () => {
    const refusal = "Full access is turned off in Claude Code's settings (permissions.disableBypassPermissionsMode). The session keeps its current mode.";
    class Refusing extends FakeAdapter {
      override start(opts: Parameters<FakeAdapter["start"]>[0]) {
        return { ...super.start(opts), setOptions: async () => { throw new Error(refusal); } };
      }
    }
    const { c, sp } = await boot(new Refusing({ script: [{ on: "hi", emit: [{ kind: "text", text: "hello" }] }] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", permissionMode: "acceptEdits" })).result;
    await c.call("sessions.send", { id: session.id, text: "hi" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    const switched = await c.call("sessions.setOptions", { id: session.id, permissionMode: "bypassPermissions" });
    expect(switched.error.message).toBe(refusal);
    // The mutant: the row left on Full access, which the prompter would show and the next start launch.
    expect((await c.call("sessions.get", { id: session.id })).result.permissionMode).toBe("acceptEdits");
    c.close();
  });

  it("never stops an engine waiting on the user, however long it has waited", async () => {
    const { c, sp } = await boot(); // "go" stops on a permission card
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "waiting_permission");
    const later = Date.now() + 24 * 60 * 60_000;
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    expect(app.sessions.isLive(session.id)).toBe(true);
    c.close();
  });

  it("leaves an idle engine running when keepEngine says something counts on it, or the setting is 0", async () => {
    let kept = true;
    const home = tempDir("realm-");
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [{ on: "hi", emit: [{ kind: "text", text: "hello" }] }] }) } });
    (app.sessions as unknown as { d: { keepEngine: (id: string) => boolean } }).d.keepEngine = () => kept;
    const c = await client(app.port);
    const prof = (await c.call("profiles.create", { name: "W" })).result;
    const sp = (await c.call("spaces.create", { profileId: prof.id, name: "S" })).result;
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hi" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    const later = Date.now() + 24 * 60 * 60_000;
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    kept = false;
    await c.call("settings.set", { key: ENGINE_IDLE_MINUTES_KEY, value: 0 });
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    await c.call("settings.set", { key: ENGINE_IDLE_MINUTES_KEY, value: 5 });
    expect(await app.sessions.reapIdle(Date.now() + 6 * 60_000)).toEqual([session.id]);
    c.close();
  });

  it("under memory pressure stops an idle engine sooner — the window shrinks, what counts as idle does not", async () => {
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "hi", emit: [{ kind: "text", text: "hello" }] }] }));
    let pressure = "normal";
    (app.sessions as unknown as { d: { adaptIdle: (m: number) => number } }).d.adaptIdle = (m) => adaptIdleMinutes(m, pressure as "normal", true);
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hi" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    expect(await app.sessions.reapIdle(Date.now() + 11 * 60_000)).toEqual([]);
    pressure = "warn";
    expect(app.sessions.idleMinutes()).toBe(10);
    expect(await app.sessions.reapIdle(Date.now() + 11 * 60_000)).toEqual([session.id]);
    c.close();
  });

  it("never stops an engine waiting on the user, even when memory is critical", async () => {
    const { c, sp } = await boot(); // "go" stops on a permission card
    (app.sessions as unknown as { d: { adaptIdle: (m: number) => number } }).d.adaptIdle = (m) => adaptIdleMinutes(m, "critical", true);
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "waiting_permission");
    expect(await app.sessions.reapIdle(Date.now() + 24 * 60 * 60_000)).toEqual([]);
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    c.close();
  });

  it("never stops an engine whose background agent is still working after the turn settled", async () => {
    // THE MUTANT: reading only the row's status. The turn is over, the row is idle — and the sub-agent
    // the agent sent off in the background dies with its engine.
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "bg", emit: [{ kind: "background", description: "Long job", runMs: 400 }, { kind: "text", text: "sent it off" }] }] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "bg" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    const later = Date.now() + 24 * 60 * 60_000;
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    await waitFor(() => c.eventTypes(session.id).filter((t) => t === "background_task").length === 2);
    expect(await app.sessions.reapIdle(later)).toEqual([session.id]);
    c.close();
  });

  it("stops a background agent's row when its engine goes, since the agent died with it", async () => {
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "bg", emit: [{ kind: "background", description: "Long job", runMs: 60_000 }, { kind: "text", text: "sent it off" }] }] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "bg" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    const launched = (await c.call("sessions.events", { id: session.id })).result.find((e: Any) => e.event.type === "background_task").event.payload.toolUseId;
    await app.sessions.stopAll();
    const stops = (await c.call("sessions.events", { id: session.id })).result.filter((e: Any) => e.event.type === "background_task" && e.event.payload.status === "stopped");
    expect(stops.map((e: Any) => e.event.payload)).toEqual([{ toolUseId: launched, status: "stopped", outcome: "stopped" }]);
    await waitFor(() => c.eventTypes(session.id).filter((t) => t === "background_task").length === 2);
    c.close();
  });

  it("boot stops a background agent the log left running, dated where the evidence stops", async () => {
    const { home, c, sp } = await boot(new FakeAdapter({ script: [{ on: "bg", emit: [{ kind: "background", description: "Long job", runMs: 60_000 }, { kind: "text", text: "sent it off" }] }] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "bg" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    const before = (await c.call("sessions.events", { id: session.id })).result;
    c.close();
    await app.close();

    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }) } });
    const c2 = await client(app.port);
    const after = (await c2.call("sessions.events", { id: session.id })).result;
    const launched = before.find((e: Any) => e.event.type === "background_task").event.payload.toolUseId;
    expect(after.at(-1).event).toEqual({ type: "background_task", ts: before.at(-1).event.ts, payload: { toolUseId: launched, status: "stopped", outcome: "stopped" } });
    c2.close();
    await app.close();
    // Once is enough: the next boot finds nothing left open.
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }) } });
    expect(app.sessions.events(session.id, 0, 1000)).toHaveLength(after.length);
  });

  it("never stops an engine still running a command its agent backgrounded", async () => {
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "hi", emit: [{ kind: "text", text: "hello" }] }] }));
    let shells = new Set<string>();
    (app.sessions as unknown as { d: { backgroundShells: () => Promise<ReadonlySet<string>> } }).d.backgroundShells = async () => shells;
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hi" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    shells = new Set([session.id]);
    const later = Date.now() + 24 * 60 * 60_000;
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    shells = new Set();
    expect(await app.sessions.stopIdleNow()).toEqual([session.id]);
    c.close();
  });

  it("never stops an engine holding a cron it created, or whose last turn scheduled a wakeup — /loop lives in the engine", async () => {
    // THE MUTANT: counting only background_task events. A `/loop` waiting for its next wake, or a cron
    // set to run hourly, has no event on the wire; stopping the engine silently ends it.
    const { c, sp } = await boot(new FakeAdapter({ script: [
      { on: "addcron", emit: [{ kind: "tool", name: "CronCreate", input: { cron: "0 * * * *", prompt: "check the build" }, result: "job-1" }, { kind: "text", text: "scheduled" }] },
      { on: "delcron", emit: [{ kind: "tool", name: "CronDelete", input: { id: "job-1" }, result: "deleted" }, { kind: "text", text: "done" }] },
      { on: "wake", emit: [{ kind: "tool", name: "ScheduleWakeup", input: { delaySeconds: 1200, prompt: "look again" }, result: "ok" }, { kind: "text", text: "see you" }] },
      { on: "plain", emit: [{ kind: "text", text: "hello" }] },
    ] }));
    const later = Date.now() + 24 * 60 * 60_000;
    const settle = async (id: string, text: string) => {
      const replies = () => c.eventTypes(id).filter((t) => t === "assistant_text").length;
      const before = replies();
      await c.call("sessions.send", { id, text });
      await waitFor(async () => replies() > before && (await c.call("sessions.get", { id })).result.status === "idle");
      // A turn that called a tool is measured after it settles, and the engine is not idle until that ends.
      await (app.sessions as unknown as { measuring: Map<string, Promise<void>> }).measuring.get(id);
    };
    const cron = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    await settle(cron.id, "addcron");
    await settle(cron.id, "plain");
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    await settle(cron.id, "delcron");
    expect(await app.sessions.stopIdleNow()).toEqual([cron.id]);

    const loop = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    await settle(loop.id, "wake");
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    // The person's message between two firings leaves the next firing pending. THE MUTANT: any turn
    // that schedules nothing ending the hold — this one, which is not the loop's.
    await settle(loop.id, "plain");
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    // Nor does a turn failover sends again, which carries no message of its own.
    const replies = c.eventTypes(loop.id).filter((t) => t === "assistant_text").length;
    await app.sessions.resendTurn(loop.id, { text: "plain", attachments: [] });
    await waitFor(async () => c.eventTypes(loop.id).filter((t) => t === "assistant_text").length > replies && (await c.call("sessions.get", { id: loop.id })).result.status === "idle");
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    // The wakeup fires: a turn the engine starts on its own, with no message from Realm. One that
    // schedules again keeps the hold; one that does not ends the loop.
    const fire = (events: SessionEvent[]) => { for (const ev of events) (app.sessions as unknown as { onEvent(id: string, ev: SessionEvent): void }).onEvent(loop.id, ev); };
    fire([sessionEvent("tool_call", { toolUseId: "w2", name: "ScheduleWakeup", input: { delaySeconds: 1200 }, parentToolUseId: null }), sessionEvent("status", { status: "idle" })]);
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    fire([sessionEvent("assistant_text", { text: "nothing new", messageId: "w-reply" }), sessionEvent("status", { status: "idle" })]);
    expect(await app.sessions.stopIdleNow()).toEqual([loop.id]);
    c.close();
  });

  it("stops nothing when the process table could not be read — unknown is not \"no background work\"", async () => {
    // THE MUTANT: a failed `ps` read as an empty set, which stops the engine and the dev server under it.
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "hi", emit: [{ kind: "text", text: "hello" }] }] }));
    let shells: (() => Promise<ReadonlySet<string> | null>) = async () => null;
    (app.sessions as unknown as { d: { backgroundShells: () => Promise<ReadonlySet<string> | null> } }).d.backgroundShells = () => shells();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hi" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    const later = Date.now() + 24 * 60 * 60_000;
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    shells = async () => { throw new Error("ps timed out"); };
    expect(await app.sessions.reapIdle(later)).toEqual([]);
    expect(await app.sessions.stopIdleNow()).toEqual([]);
    shells = async () => new Set();
    expect(await app.sessions.stopIdleNow()).toEqual([session.id]);
    c.close();
  });

  it("respondPermission routes broker-owned requestIds (bperm_) even with NO live handle (Plan 11 W3)", async () => {
    // The browser permission broker's prompts block an MCP call in the gateway, not the adapter — so
    // answering one must not require a live adapter. A bperm_ id on a handle-less session resolves ok
    // (a stale/unknown id is a broker no-op), where any other id is SESSION_NOT_LIVE above.
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const res = await c.call("sessions.respondPermission", { id: session.id, requestId: "bperm_stale", decision: "allow" });
    expect(res.ok).toBe(true);
    c.close();
  });

  it("a verdict on an answer is written to the session's own log and replayed from it", async () => {
    // The whole case for making feedback an event: it comes back with the transcript, from the same
    // rows, with no second lookup to drift. And it goes nowhere else — the assertion below is the
    // full list of places it lands.
    const { c, sp } = await boot();
    const s1 = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    expect((await c.call("sessions.recordFeedback", { id: s1.id, messageId: "m1", rating: "up" })).result).toEqual({ ok: true });
    await c.call("sessions.recordFeedback", { id: s1.id, messageId: "m1", rating: "down" });

    const rows = (await c.call("sessions.events", { id: s1.id })).result
      .filter((r: Any) => r.event.type === "feedback").map((r: Any) => r.event.payload);
    expect(rows).toEqual([{ messageId: "m1", rating: "up" }, { messageId: "m1", rating: "down" }]);
    c.close();
  });

  it("refuses a verdict on a session that does not exist, rather than orphaning a row", async () => {
    const { c } = await boot();
    expect((await c.call("sessions.recordFeedback", { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", messageId: "m1", rating: "up" })).error.code).toBe("NOT_FOUND");
    c.close();
  });

  it("rejects unknown agents, unknown sessions and unknown projects", async () => {
    const { c, sp } = await boot();
    expect((await c.call("sessions.create", { spaceId: sp.id, agentKind: "codex" })).error.code).toBe("AGENT_UNAVAILABLE");
    expect((await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", projectId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })).error.code).toBe("NOT_FOUND");
    expect((await c.call("sessions.send", { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", text: "x" })).error.code).toBe("NOT_FOUND");
    expect((await c.call("sessions.events", { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })).error.code).toBe("NOT_FOUND");
    c.close();
  });

  it("uses the project root as cwd, items.delete routes through the service, spaces.delete removes sessions", async () => {
    const { c, sp } = await boot();
    const pr = (await c.call("projects.create", { spaceId: sp.id, name: "repo", rootPath: "/tmp" })).result;
    const a = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", projectId: pr.id, title: "  My task " })).result;
    expect(a.session.cwd).toBe("/tmp"); expect(a.session.title).toBe("My task"); expect(a.session.projectId).toBe(pr.id);
    await c.call("sessions.send", { id: a.session.id, text: "hello" });
    await waitFor(() => c.eventTypes(a.session.id).includes("assistant_text"));
    expect((await c.call("items.delete", { id: a.itemId })).ok).toBe(true);
    expect(app.sessions.isLive(a.session.id)).toBe(false);
    expect((await c.call("sessions.list", { spaceId: sp.id })).result).toEqual([]);

    const b = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: b.session.id, text: "hello" });
    await waitFor(() => c.eventTypes(b.session.id).includes("assistant_text"));
    expect((await c.call("spaces.delete", { id: sp.id })).ok).toBe(true);
    expect(app.sessions.isLive(b.session.id)).toBe(false);
    expect((await c.call("sessions.get", { id: b.session.id })).error.code).toBe("NOT_FOUND");
    c.close();
  });

  it("interrupt, setOptions, and error events from the adapter", async () => {
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "boom", emit: [{ kind: "throw", message: "kaboom" }] }, { on: "slow", emit: [{ kind: "text", text: "a" }, { kind: "text", text: "b" }, { kind: "text", text: "c" }, { kind: "text", text: "d" }, { kind: "text", text: "e" }] }], delayMs: 80 }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", model: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "boom" });
    await waitFor(() => c.eventTypes(session.id).includes("error"));
    const err = c.events.find((e) => e.event === "session.event" && e.payload.event.type === "error")!.payload.event.payload;
    expect(err.message).toBe("kaboom");
    await waitFor(() => (c.events.filter((e) => e.event === "session.status" && e.payload.status === "idle").length >= 2));

    await c.call("sessions.send", { id: session.id, text: "slow" });
    await waitFor(() => c.eventTypes(session.id).filter((t) => t === "assistant_text").length >= 1);
    expect((await c.call("sessions.interrupt", { id: session.id })).ok).toBe(true);
    await waitFor(() => c.eventTypes(session.id).includes("usage"));
    expect(c.eventTypes(session.id).filter((t) => t === "assistant_text").length).toBeLessThan(5);

    const updated = (await c.call("sessions.setOptions", { id: session.id, permissionMode: "acceptEdits", effort: "high" })).result;
    expect(updated).toMatchObject({ permissionMode: "acceptEdits", effort: "high", model: "fake" });
    expect((await c.call("sessions.get", { id: session.id })).result.permissionMode).toBe("acceptEdits");
    c.close();
  });

  describe("sessions.setAgent", () => {
    /** Two kinds registered so a switch has somewhere to go; both are the scripted fake. */
    async function bootTwo() {
      const home = tempDir("realm-");
      const script = [{ on: "go", emit: [{ kind: "text" as const, text: "ok" }] }];
      app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script }), codex: new FakeAdapter({ script }) } });
      const c = await client(app.port);
      const p = (await c.call("profiles.create", { name: "W" })).result;
      const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
      return { c, sp };
    }

    it("re-points an untouched session, clears the old kind's model, and leaves the default title alone", async () => {
      const { c, sp } = await bootTwo();
      const { session, itemId } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", model: "fake", effort: "high", permissionMode: "plan" })).result;
      const r = await c.call("sessions.setAgent", { id: session.id, agentKind: "codex" });
      expect(r.ok).toBe(true);
      // model is per-kind and must not survive; effort and permission mode are not.
      expect(r.result).toMatchObject({ agentKind: "codex", model: null, effort: "high", permissionMode: "plan", title: "New session" });
      expect((await c.call("sessions.get", { id: session.id })).result.agentKind).toBe("codex");
      // The default title names no agent, so switching agents cannot make it wrong — and the sidebar
      // row is not rewritten for a change that did not alter what it says.
      const items = (await c.call("items.list", { spaceId: sp.id })).result;
      expect(items.find((i: Any) => i.id === itemId).title).toBe("New session");
      c.close();
    });

    it("leaves a title the user chose alone", async () => {
      const { c, sp } = await bootTwo();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", title: "Ship the parser" })).result;
      const r = await c.call("sessions.setAgent", { id: session.id, agentKind: "codex" });
      expect(r.result).toMatchObject({ agentKind: "codex", title: "Ship the parser" });
      c.close();
    });

    it("refuses once the session has ANY event — the server is the authority, and it is events, not status", async () => {
      const { c, sp } = await bootTwo();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => c.eventTypes(session.id).includes("usage"));
      // Back to idle: a status check would wave this through. It has a transcript, so it is locked.
      await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));
      expect((await c.call("sessions.get", { id: session.id })).result.status).toBe("idle");
      const r = await c.call("sessions.setAgent", { id: session.id, agentKind: "codex" });
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe("SESSION_STARTED");
      expect((await c.call("sessions.get", { id: session.id })).result.agentKind).toBe("fake"); // nothing moved
      c.close();
    });

    it("rejects an unregistered kind and an unknown session", async () => {
      const { c, sp } = await bootTwo();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      expect((await c.call("sessions.setAgent", { id: session.id, agentKind: "acp:gemini" })).error.code).toBe("AGENT_UNAVAILABLE");
      expect((await c.call("sessions.setAgent", { id: session.id, agentKind: "not-an-agent" })).error.code).toBe("INVALID_PARAMS");
      expect((await c.call("sessions.setAgent", { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", agentKind: "codex" })).error.code).toBe("NOT_FOUND");
      c.close();
    });
  });

  describe("sessions.setEnvironment (Plan 12 W1 — the under-strip's workspace selector)", () => {
    /** Two environments in one space: the primary (materialised by a plain session) and a project
     *  checkout (materialised by a session created with `projectId`). Text-only script: the tests
     *  that send a message need an event, not a turn parked on a permission prompt at teardown. */
    async function bootTwoEnvs() {
      const booted = await boot(new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "ok" }] }] }));
      const root = tempDir("realm-checkout-");
      const project = (await booted.c.call("projects.create", { spaceId: booted.sp.id, name: "web", rootPath: root })).result;
      const anchor = (await booted.c.call("sessions.create", { spaceId: booted.sp.id, agentKind: "fake", projectId: project.id })).result.session;
      return { ...booted, anchor };
    }

    it("re-points an untouched session at EXACTLY the named environment; cwd follows the row", async () => {
      const { c, sp, anchor } = await bootTwoEnvs();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      expect(session.environmentId).not.toBe(anchor.environmentId); // primary vs checkout — a real move
      const r = await c.call("sessions.setEnvironment", { id: session.id, environmentId: anchor.environmentId });
      expect(r.ok).toBe(true);
      expect(r.result.environmentId).toBe(anchor.environmentId);
      // cwd is derived from the environment row on every read — the move carries the checkout with it.
      expect(r.result.cwd).toBe(anchor.cwd);
      expect((await c.call("sessions.get", { id: session.id })).result.cwd).toBe(anchor.cwd);
      c.close();
    });

    it("refuses once the session has ANY event — same authority as setAgent, and nothing moves", async () => {
      const { c, sp, anchor } = await bootTwoEnvs();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => c.eventTypes(session.id).includes("usage"));
      const r = await c.call("sessions.setEnvironment", { id: session.id, environmentId: anchor.environmentId });
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe("SESSION_STARTED");
      expect((await c.call("sessions.get", { id: session.id })).result.environmentId).toBe(session.environmentId);
      c.close();
    });

    it("re-pointing at the environment it is already in is a no-op, even after events exist", async () => {
      const { c, sp } = await bootTwoEnvs();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => c.eventTypes(session.id).includes("usage"));
      const r = await c.call("sessions.setEnvironment", { id: session.id, environmentId: session.environmentId });
      expect(r.ok).toBe(true); // where it already runs — nothing to refuse
      expect(r.result.environmentId).toBe(session.environmentId);
      c.close();
    });

    it("refuses another space's environment (ENVIRONMENT_WRONG_SPACE) and an unknown one (NOT_FOUND)", async () => {
      const { c, sp } = await bootTwoEnvs();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      const profileId = (await c.call("profiles.list", {})).result[0].id;
      const sp2 = (await c.call("spaces.create", { profileId, name: "Elsewhere" })).result;
      const other = (await c.call("sessions.create", { spaceId: sp2.id, agentKind: "fake" })).result.session;
      expect((await c.call("sessions.setEnvironment", { id: session.id, environmentId: other.environmentId })).error.code).toBe("ENVIRONMENT_WRONG_SPACE");
      expect((await c.call("sessions.setEnvironment", { id: session.id, environmentId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })).error.code).toBe("NOT_FOUND");
      expect((await c.call("sessions.get", { id: session.id })).result.environmentId).toBe(session.environmentId); // nothing moved
      c.close();
    });
  });

  describe("sessions.moveToSpace (sidebar's \"Move to space…\")", () => {
    // Text-only script (like bootTwoEnvs above): tests that send a message need an event, not a turn
    // parked on a permission prompt at teardown.
    async function twoSpaces(fake = new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "ok" }] }] })) {
      const booted = await boot(fake);
      const profileId = (await booted.c.call("profiles.list", {})).result[0].id;
      const other = (await booted.c.call("spaces.create", { profileId, name: "Other" })).result;
      return { ...booted, other };
    }

    it("moves an untouched session: space/environment/cwd land on the destination's primary, item follows", async () => {
      const { c, sp, other } = await twoSpaces();
      const { session, itemId } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      const r = await c.call("sessions.moveToSpace", { id: session.id, spaceId: other.id });
      expect(r.ok).toBe(true);
      expect(r.result.spaceId).toBe(other.id);
      expect(r.result.cwd).toBe(other.folderPath);
      expect((await c.call("items.list", { spaceId: other.id })).result.map((i: Any) => i.id)).toContain(itemId);
      expect((await c.call("items.list", { spaceId: sp.id })).result.map((i: Any) => i.id)).not.toContain(itemId);
      c.close();
    });

    it("clears projectId on move — a project is scoped to the space it was left in", async () => {
      const { c, sp, other } = await twoSpaces();
      const root = tempDir("realm-checkout-");
      const project = (await c.call("projects.create", { spaceId: sp.id, name: "web", rootPath: root })).result;
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", projectId: project.id })).result;
      expect(session.projectId).toBe(project.id);
      const r = await c.call("sessions.moveToSpace", { id: session.id, spaceId: other.id });
      expect(r.result.projectId).toBeNull();
      c.close();
    });

    it("tears down an open terminal panel — its pty was rooted at the OLD cwd", async () => {
      const { c, sp, other } = await twoSpaces();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      const { terminalId } = (await c.call("sessions.openTerminal", { id: session.id })).result;
      expect(app.terminals.has(terminalId)).toBe(true);
      await c.call("sessions.moveToSpace", { id: session.id, spaceId: other.id });
      expect(app.terminals.has(terminalId)).toBe(false);
      expect((await c.call("sessions.get", { id: session.id })).result.terminalItemId).toBeNull();
      c.close();
    });

    it("a session that has RUN moves too, and carries its checkout: same cwd, on a NEW row in the destination", async () => {
      const { c, sp, other } = await twoSpaces();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => c.eventTypes(session.id).includes("usage"));
      const r = await c.call("sessions.moveToSpace", { id: session.id, spaceId: other.id });
      expect(r.ok).toBe(true);
      expect(r.result.spaceId).toBe(other.id);
      // The point of the whole exercise: the transcript still names the tree it ran in.
      expect(r.result.cwd).toBe(session.cwd);
      expect(r.result.cwd).not.toBe(other.folderPath);
      // A DIFFERENT row from the origin's, in the destination's space, at the same path.
      expect(r.result.environmentId).not.toBe(session.environmentId);
      const envs = (await c.call("environments.list", { spaceId: other.id })).result;
      const adopted = envs.find((e: Any) => e.id === r.result.environmentId);
      expect(adopted.path).toBe(session.cwd);
      // …and it is not a second primary — that index is a per-space singleton naming the space's folder.
      expect(adopted.kind).toBe("checkout");
      c.close();
    });

    it("carrying a checkout REUSES the destination's existing row for that path rather than duplicating it", async () => {
      const { c, sp, other } = await twoSpaces();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => c.eventTypes(session.id).includes("usage"));
      // The destination already knows this checkout (a linked checkout, or an earlier move back).
      app.db.prepare("INSERT INTO environments (id, space_id, path, branch, kind, port_block_start, created_at, updated_at) VALUES (?, ?, ?, NULL, 'checkout', NULL, 1, 1)")
        .run("01ARZ3NDEKTSV4RRFFQ69G5FAW", other.id, session.cwd);
      const r = await c.call("sessions.moveToSpace", { id: session.id, spaceId: other.id });
      expect(r.result.environmentId).toBe("01ARZ3NDEKTSV4RRFFQ69G5FAW");
      expect((await c.call("environments.list", { spaceId: other.id })).result.filter((e: Any) => e.path === session.cwd)).toHaveLength(1);
      c.close();
    });

    it("a started session KEEPS its terminal — the pty's cwd came along, so row and item move with it", async () => {
      const { c, sp, other } = await twoSpaces();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => c.eventTypes(session.id).includes("usage"));
      const { terminalId } = (await c.call("sessions.openTerminal", { id: session.id })).result;
      const r = await c.call("sessions.moveToSpace", { id: session.id, spaceId: other.id });
      expect(app.terminals.has(terminalId)).toBe(true);
      expect(r.result.terminalItemId).not.toBeNull();
      // Ownership, not just bookkeeping: `closeAllInSpace` reaches terminals by their row's space, so
      // a row left behind would have this pty killed with a space the session no longer lives in.
      await c.call("spaces.delete", { id: sp.id });
      expect(app.terminals.has(terminalId)).toBe(true);
      expect((await c.call("sessions.get", { id: session.id })).result.terminalItemId).not.toBeNull();
      c.close();
    });

    it("moving into the space it's already in is a no-op, even after events exist", async () => {
      const { c, sp } = await twoSpaces();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => c.eventTypes(session.id).includes("usage"));
      const r = await c.call("sessions.moveToSpace", { id: session.id, spaceId: sp.id });
      expect(r.ok).toBe(true);
      expect(r.result.spaceId).toBe(sp.id);
      c.close();
    });

    it("NOT_FOUND for an unknown destination space", async () => {
      const { c, sp } = await twoSpaces();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      expect((await c.call("sessions.moveToSpace", { id: session.id, spaceId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })).error.code).toBe("NOT_FOUND");
      c.close();
    });

    it("broadcasts items.changed for both the origin and destination spaces", async () => {
      const { c, sp, other } = await twoSpaces();
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      await c.call("sessions.moveToSpace", { id: session.id, spaceId: other.id });
      const spaceIds = c.events.filter((e) => e.event === "items.changed").map((e) => e.payload.spaceId);
      expect(spaceIds).toContain(sp.id);
      expect(spaceIds).toContain(other.id);
      c.close();
    });
  });

  describe("sessions.keep (the quick chat's Save to)", () => {
    async function quickChat() {
      const booted = await boot(new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "ok" }] }] }));
      const profileId = (await booted.c.call("profiles.list", {})).result[0].id;
      const other = (await booted.c.call("spaces.create", { profileId, name: "Other" })).result;
      const { session } = (await booted.c.call("sessions.create", { spaceId: booted.sp.id, agentKind: "fake", unlisted: true })).result;
      await booted.c.call("sessions.send", { id: session.id, text: "go" });
      await waitFor(() => booted.c.eventTypes(session.id).includes("usage"));
      return { ...booted, other, session };
    }
    const sessionItems = async (c: Any, spaceId: string) =>
      (await c.call("items.list", { spaceId })).result.filter((i: Any) => i.kind === "session");

    it("lists the chat in the space it ran in, under the title it has by then, with its transcript", async () => {
      const { c, sp, session } = await quickChat();
      expect(await sessionItems(c, sp.id)).toEqual([]);
      const title = (await c.call("sessions.get", { id: session.id })).result.title;
      const ran = (await c.call("sessions.events", { id: session.id })).result;
      const r = await c.call("sessions.keep", { id: session.id, spaceId: sp.id });
      expect(r.ok).toBe(true);
      expect(await sessionItems(c, sp.id)).toMatchObject([{ id: r.result.itemId, refId: session.id, title }]);
      expect(c.events.filter((e) => e.event === "items.changed").map((e) => e.payload.spaceId)).toContain(sp.id);
      expect((await c.call("sessions.events", { id: session.id })).result).toEqual(ran);
      expect(ran.map((e: Any) => e.event.type)).toContain("assistant_text");
      c.close();
    });

    it("kept in another space, it is listed there only and still works in the folder it ran in", async () => {
      const { c, sp, other, session } = await quickChat();
      const r = await c.call("sessions.keep", { id: session.id, spaceId: other.id });
      expect(r.result.session.spaceId).toBe(other.id);
      expect(r.result.session.cwd).toBe(session.cwd);
      expect(await sessionItems(c, other.id)).toMatchObject([{ id: r.result.itemId, refId: session.id }]);
      expect(await sessionItems(c, sp.id)).toEqual([]);
      c.close();
    });

    it("keeping it twice moves the one item and makes no second", async () => {
      const { c, sp, other, session } = await quickChat();
      const first = (await c.call("sessions.keep", { id: session.id, spaceId: sp.id })).result;
      const again = (await c.call("sessions.keep", { id: session.id, spaceId: other.id })).result;
      expect(again.itemId).toBe(first.itemId);
      expect(await sessionItems(c, other.id)).toHaveLength(1);
      expect(await sessionItems(c, sp.id)).toEqual([]);
      c.close();
    });

    it("NOT_FOUND for an unknown space, and the chat stays unlisted", async () => {
      const { c, sp, session } = await quickChat();
      expect((await c.call("sessions.keep", { id: session.id, spaceId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })).error.code).toBe("NOT_FOUND");
      expect(await sessionItems(c, sp.id)).toEqual([]);
      c.close();
    });
  });

  it("survives a restart: statuses reset on boot, dangling permission denied, events replayed, a new send resumes with providerSessionId", async () => {
    const started: Array<{ resume?: string | null }> = [];
    const script = [{ on: "go", emit: [{ kind: "tool" as const, name: "Bash", input: { command: "ls" }, needsPermission: true, result: "x" }] }];
    class SpyFake extends FakeAdapter { override start(o: Parameters<FakeAdapter["start"]>[0]) { started.push({ resume: o.resume }); return super.start(o); } }
    const { home, c, sp } = await boot(new SpyFake({ script }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hello" });
    await waitFor(() => c.eventTypes(session.id).includes("usage"));
    // a turn that stops at a permission prompt, then a "crash": close the app while the row says waiting_permission
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => c.eventTypes(session.id).includes("permission_request"));
    expect((await c.call("sessions.get", { id: session.id })).result.status).toBe("waiting_permission");
    const before = (await c.call("sessions.events", { id: session.id })).result;
    const provider = (await c.call("sessions.get", { id: session.id })).result.providerSessionId;
    const req = before.find((s: Any) => s.event.type === "permission_request").event.payload.requestId;
    // the graceful close disposes the adapter (which denies + ends); undo the resulting status writes so boot sees a real crash
    c.close(); await app.close();
    const raw = new (await import("node:sqlite")).DatabaseSync(join(home, "realm.db"));
    raw.prepare("DELETE FROM session_events WHERE session_id = ? AND seq > ?").run(session.id, before.at(-1).seq);
    // a second, concurrent request that also never got an answer
    raw.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, ?, 'permission_request', ?)").run(session.id, Date.now(),
      JSON.stringify({ requestId: "r-extra", toolName: "Read", input: { file_path: "/x" }, title: "Read x?", suggestions: [] }));
    raw.prepare("UPDATE sessions SET status = 'waiting_permission', last_event_seq = ? WHERE id = ?").run(before.at(-1).seq + 1, session.id);
    raw.close();
    app = await createApp({ home, port: 0, adapters: { fake: new SpyFake({ script }) } });
    const c2 = await client(app.port);
    const got = (await c2.call("sessions.get", { id: session.id })).result;
    expect(got.status).toBe("idle"); expect(got.providerSessionId).toBe(provider);
    const replayed = (await c2.call("sessions.events", { id: session.id })).result;
    expect(replayed.slice(0, before.length)).toEqual(before);
    expect(replayed.slice(before.length).map((s: Any) => s.event)).toMatchObject([
      { type: "permission_request", payload: { requestId: "r-extra" } },
      { type: "permission_response", payload: { requestId: req, decision: "deny" } },
      { type: "permission_response", payload: { requestId: "r-extra", decision: "deny" } },
      // …and the terminator for the run the crash left open, so the replayed transcript's clock has
      // an end to stop at instead of running until the next turn settles.
      { type: "status", payload: { status: "idle" } },
    ]);
    expect(got.lastEventSeq).toBe(replayed.at(-1).seq);
    expect(app.sessions.isLive(session.id)).toBe(false);
    expect((await c2.call("sessions.respondPermission", { id: session.id, requestId: req, decision: "allow" })).error.code).toBe("SESSION_NOT_LIVE");
    await c2.call("sessions.send", { id: session.id, text: "again" });
    await waitFor(() => c2.eventTypes(session.id).includes("usage"));
    expect(started.at(-1)?.resume).toBe(provider);
    const after = (await c2.call("sessions.events", { id: session.id, afterSeq: replayed.at(-1).seq })).result;
    expect(after.map((s: Any) => s.event.type)).toContain("user_message");
    expect(after[0].seq).toBeGreaterThan(replayed.at(-1).seq);
    c2.close();
  });

  it("boot: `ended` stays terminal without a providerSessionId, becomes idle with one; error is kept", async () => {
    const { home, c, sp } = await boot(new FakeAdapter({ script: [] }));
    const mk = async () => (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session.id as string;
    const [a, b, e] = [await mk(), await mk(), await mk()];
    app.db.prepare("UPDATE sessions SET status = 'ended' WHERE id = ?").run(a);
    app.db.prepare("UPDATE sessions SET status = 'ended', provider_session_id = 'p-b' WHERE id = ?").run(b);
    app.db.prepare("UPDATE sessions SET status = 'error' WHERE id = ?").run(e);
    c.close(); await app.close();
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }) } });
    const c2 = await client(app.port);
    expect((await c2.call("sessions.get", { id: a })).result.status).toBe("ended");
    expect((await c2.call("sessions.get", { id: b })).result.status).toBe("idle");
    expect((await c2.call("sessions.get", { id: e })).result.status).toBe("error");
    c2.close();
  });
});

describe("the session's terminal side panel (W4)", () => {
  it("is lazy: creating (and using) a session never spawns a pty or a terminal row", async () => {
    const { c, sp } = await boot(new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "ok" }] }] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => c.eventTypes(session.id).includes("usage"));
    expect(session.terminalItemId).toBeNull();
    expect((await c.call("sessions.get", { id: session.id })).result.terminalItemId).toBeNull();
    expect(app.db.prepare("SELECT COUNT(*) AS n FROM terminals").get()).toEqual({ n: 0 });
    c.close();
  });

  it("openTerminal creates it once, at the session's cwd, and is idempotent after that", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const first = (await c.call("sessions.openTerminal", { id: session.id })).result;
    expect(app.terminals.has(first.terminalId)).toBe(true);
    expect((await c.call("sessions.get", { id: session.id })).result.terminalItemId).toBe(first.itemId);
    const row = app.db.prepare("SELECT cwd FROM terminals WHERE id = ?").get(first.terminalId);
    expect(row).toEqual({ cwd: sp.folderPath }); // the session's cwd, not some default
    const second = (await c.call("sessions.openTerminal", { id: session.id })).result;
    expect(second).toEqual(first);
    expect(app.db.prepare("SELECT COUNT(*) AS n FROM terminals").get()).toEqual({ n: 1 });
    c.close();
  });

  it("a command written without a trailing newline is TYPED into the pty and never runs (the install card's contract)", async () => {
    // The one mutant this whole flow must survive: appending "\n" to the pre-typed command would run an
    // installer nobody asked for. `expr` is chosen so the command TEXT and its OUTPUT share no substring —
    // the echo of "expr 40041 + 1" can never be mistaken for the "40042" that only execution prints.
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const { terminalId } = (await c.call("sessions.openTerminal", { id: session.id })).result;
    const out = () => c.events.filter((e) => e.event === "terminal.data" && e.payload.terminalId === terminalId)
      .map((e) => String(e.payload.data)).join("");

    await c.call("terminals.write", { terminalId, data: "expr 40041 + 1" });
    await waitFor(() => out().includes("40041")); // the shell echoed what we typed…
    await new Promise((r) => setTimeout(r, 250));  // …and given a generous beat, still ran nothing
    expect(out()).not.toContain("40042");

    // Proof the assertion above is not vacuous: the same pty, one Return later, does run it.
    await c.call("terminals.write", { terminalId, data: "\n" });
    await waitFor(() => out().includes("40042"));
    c.close();
  });

  it("its item is hidden from items.list and items.listAll — it belongs to the session, not the space", async () => {
    const { c, sp } = await boot();
    const { session, itemId } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const standalone = (await c.call("terminals.create", { spaceId: sp.id })).result;
    const before = (await c.call("items.list", { spaceId: sp.id })).result.map((i: Any) => i.id);
    expect(before).toEqual([itemId, standalone.itemId]);

    const term = (await c.call("sessions.openTerminal", { id: session.id })).result;
    // Both listings skip it; the standalone terminal (same kind, same space) still shows — so this is
    // the session-owned predicate, not "terminals are hidden".
    expect((await c.call("items.list", { spaceId: sp.id })).result.map((i: Any) => i.id)).toEqual([itemId, standalone.itemId]);
    expect((await c.call("items.listAll", {})).result.map((i: Any) => i.id).sort()).toEqual([itemId, standalone.itemId].sort());
    // …while the row itself exists and is findable by the services that own it.
    expect(app.db.prepare("SELECT id FROM items WHERE id = ?").get(term.itemId)).toEqual({ id: term.itemId });
    c.close();
  });

  it("deleting the session kills its pty and its hidden item", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const term = (await c.call("sessions.openTerminal", { id: session.id })).result;
    expect(app.terminals.has(term.terminalId)).toBe(true);

    await c.call("sessions.delete", { id: session.id });
    expect(app.terminals.has(term.terminalId)).toBe(false);
    expect(app.db.prepare("SELECT id FROM items WHERE id = ?").get(term.itemId)).toBeUndefined();
    expect(app.db.prepare("SELECT COUNT(*) AS n FROM terminals").get()).toEqual({ n: 0 });
    c.close();
  });

  it("deleting the space takes session-owned terminals with it", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const term = (await c.call("sessions.openTerminal", { id: session.id })).result;
    await c.call("spaces.delete", { id: sp.id });
    expect(app.terminals.has(term.terminalId)).toBe(false);
    expect(app.db.prepare("SELECT COUNT(*) AS n FROM terminals").get()).toEqual({ n: 0 });
    c.close();
  });

  it("a recorded terminal whose pty died is replaced, not handed back dead", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const first = (await c.call("sessions.openTerminal", { id: session.id })).result;
    await c.call("terminals.close", { terminalId: first.terminalId }); // e.g. the shell exited
    // ON DELETE SET NULL cleared the pointer along with the item.
    expect((await c.call("sessions.get", { id: session.id })).result.terminalItemId).toBeNull();
    const next = (await c.call("sessions.openTerminal", { id: session.id })).result;
    expect(next.terminalId).not.toBe(first.terminalId);
    expect(app.terminals.has(next.terminalId)).toBe(true);
    c.close();
  });

  it("survives a restart: the pty is respawned and the session still points at it", async () => {
    const { home, c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const term = (await c.call("sessions.openTerminal", { id: session.id })).result;
    c.close(); await app.close();

    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [] }) } });
    const c2 = await client(app.port);
    expect(app.terminals.has(term.terminalId)).toBe(true); // restoreAll respawned it
    expect((await c2.call("sessions.get", { id: session.id })).result.terminalItemId).toBe(term.itemId);
    expect((await c2.call("sessions.openTerminal", { id: session.id })).result).toEqual(term); // same trio
    expect((await c2.call("items.list", { spaceId: sp.id })).result.some((i: Any) => i.id === term.itemId)).toBe(false);
    c2.close();
  });
});

describe("environments over rpc", () => {
  it("a space's first session creates its primary environment, and every later one shares it", async () => {
    const { c, sp } = await boot();
    expect((await c.call("environments.list", { spaceId: sp.id })).result).toEqual([]); // nothing until it is needed
    const a = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const b = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    expect(b.environmentId).toBe(a.environmentId); // one checkout, many sessions
    const envs = (await c.call("environments.list", { spaceId: sp.id })).result;
    expect(envs).toMatchObject([{ id: a.environmentId, spaceId: sp.id, path: sp.folderPath, kind: "primary", branch: null, portBlockStart: null }]);
    expect(a.cwd).toBe(sp.folderPath);
    expect((await c.call("environments.get", { id: a.environmentId })).result.path).toBe(sp.folderPath);
    c.close();
  });

  it("a project session gets its own `checkout` environment beside the primary, and shares that", async () => {
    const { c, sp } = await boot();
    const pr = (await c.call("projects.create", { spaceId: sp.id, name: "repo", rootPath: "/tmp" })).result;
    const plain = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const a = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", projectId: pr.id })).result.session;
    const b = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", projectId: pr.id })).result.session;
    expect(a.environmentId).toBe(b.environmentId);
    expect(a.environmentId).not.toBe(plain.environmentId);
    expect(a.cwd).toBe("/tmp");
    const envs = (await c.call("environments.list", { spaceId: sp.id })).result;
    expect(envs.map((e: Any) => [e.kind, e.path])).toEqual([["primary", sp.folderPath], ["checkout", "/tmp"]]);
    c.close();
  });

  it("sessions.create can be pinned to an environment, and refuses one from another space", async () => {
    const { c, sp } = await boot();
    const sp2 = (await c.call("spaces.create", { profileId: (await c.call("profiles.list", {})).result[0].id, name: "T" })).result;
    const mine = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const theirs = (await c.call("sessions.create", { spaceId: sp2.id, agentKind: "fake" })).result.session;
    const pinned = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", environmentId: mine.environmentId })).result.session;
    expect(pinned.environmentId).toBe(mine.environmentId);
    expect((await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", environmentId: theirs.environmentId })).error.code).toBe("ENVIRONMENT_WRONG_SPACE");
    expect((await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", environmentId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })).error.code).toBe("NOT_FOUND");
    c.close();
  });

  it("environments.delete: refused while in use, refused for a primary, and never fires on its own", async () => {
    const { c, sp } = await boot();
    const pr = (await c.call("projects.create", { spaceId: sp.id, name: "repo", rootPath: "/tmp" })).result;
    const keep = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const s = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", projectId: pr.id })).result;
    expect((await c.call("environments.delete", { id: s.session.environmentId })).error.code).toBe("ENVIRONMENT_IN_USE");

    await c.call("sessions.delete", { id: s.session.id });
    // Deleting the last session that used it leaves the checkout alone — that is the policy.
    expect((await c.call("environments.list", { spaceId: sp.id })).result.map((e: Any) => e.path)).toEqual([sp.folderPath, "/tmp"]);
    expect((await c.call("environments.delete", { id: s.session.environmentId })).ok).toBe(true);
    expect((await c.call("environments.list", { spaceId: sp.id })).result.map((e: Any) => e.path)).toEqual([sp.folderPath]);

    const primary = (await c.call("environments.get", { id: keep.environmentId })).result;
    expect(primary.kind).toBe("primary");
    expect((await c.call("environments.delete", { id: primary.id })).error.code).toBe("ENVIRONMENT_PRIMARY");
    expect((await c.call("environments.delete", { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })).error.code).toBe("NOT_FOUND");
    c.close();
  });

  it("cwd follows the environment: the terminal and the agent both land where the environment points", async () => {
    // A script with no permission step: this test tears the app down at the end, and an unanswered
    // permission request would leave the adapter waiting rather than disposing.
    const { c, sp, home } = await boot(new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "ok" }] }], delayMs: 1 }));
    const s = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const moved = join(home, "moved");
    mkdirSync(moved, { recursive: true });
    app.db.prepare("UPDATE environments SET path = ? WHERE id = ?").run(moved, s.environmentId);
    expect((await c.call("sessions.get", { id: s.id })).result.cwd).toBe(moved);
    const term = (await c.call("sessions.openTerminal", { id: s.id })).result;
    expect(app.db.prepare("SELECT cwd FROM terminals WHERE id = ?").get(term.terminalId)).toEqual({ cwd: moved });
    await c.call("sessions.send", { id: s.id, text: "go" });
    await waitFor(() => c.eventTypes(s.id).includes("init"));
    const init = c.events.find((e: Any) => e.event === "session.event" && e.payload.event.type === "init");
    expect(init.payload.event.payload.cwd).toBe(moved); // the adapter was started there, not at the old path
    c.close();
  });
});

/** The port block (Plan 7 W2) must reach the agent's process env, not just the environment row. */
describe("session port blocks", () => {
  class RecordingFake extends FakeAdapter {
    starts: { cwd: string; env?: Record<string, string> }[] = [];
    start(opts: Any) { this.starts.push({ cwd: opts.cwd, env: opts.env }); return super.start(opts); }
  }

  it("starts the agent with the environment's port block in its env", async () => {
    const fake = new RecordingFake({ script: [] });
    const { c, sp } = await boot(fake);
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hello" });
    await waitFor(() => fake.starts.length === 1);
    const env = fake.starts[0]!.env!;
    const block = (app.db.prepare("SELECT port_block_start AS s FROM environments WHERE space_id = ?").get(sp.id) as { s: number }).s;
    expect(block).toBeGreaterThan(0);
    expect(env).toMatchObject({ REALM_PORT_BASE: String(block), PORT: String(block), REALM_PORT_END: String(block + 9), REALM_PORT_COUNT: "10" });
    c.close();
  });

  // MUTANT: allocate per session rather than per environment, and two sessions sharing a checkout
  // fight over the same dev server anyway — which is the whole point of hanging it on the environment.
  it("two sessions in one checkout share a block; a session in another space does not", async () => {
    const fake = new RecordingFake({ script: [] });
    const { c, sp } = await boot(fake);
    const p2 = (await c.call("profiles.create", { name: "X" })).result;
    const sp2 = (await c.call("spaces.create", { profileId: p2.id, name: "T" })).result;
    const a = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const b = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const other = (await c.call("sessions.create", { spaceId: sp2.id, agentKind: "fake" })).result.session;
    for (const s of [a, b, other]) await c.call("sessions.send", { id: s.id, text: "hi" });
    await waitFor(() => fake.starts.length === 3);
    const [ea, eb, eo] = fake.starts.map((s) => s.env!.REALM_PORT_BASE);
    expect(ea).toBe(eb);
    expect(eo).not.toBe(ea);
    c.close();
  });
});

/** W2 left worktree branches reading `realm/session`, `realm/session-2`, because sessions are
 *  created untitled. The first message names the session; the branch follows it here (W3). */
describe("a worktree's branch catches up with its session's first message", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

  async function bootRepoSpace() {
    const { c, sp } = await boot();
    git(sp.folderPath, "init", "-b", "main");
    writeFileSync(join(sp.folderPath, "a.txt"), "one\n");
    git(sp.folderPath, "add", "."); git(sp.folderPath, "commit", "-m", "init");
    return { c, sp };
  }

  it("renames realm/session to the message's slug, and says so", async () => {
    const { c, sp } = await bootRepoSpace();
    const env = (await c.call("environments.createWorktree", { spaceId: sp.id, title: null })).result;
    expect(env.branch).toBe("realm/session");
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", environmentId: env.id })).result;

    await c.call("sessions.send", { id: session.id, text: "Fix the login flow" });
    await waitFor(() => (c.events.filter((e: Any) => e.event === "environments.changed").length > 0));
    await waitFor(async () => (await c.call("environments.get", { id: env.id })).result.branch === "realm/fix-the-login-flow");
    // git agrees, and the worktree is still on it.
    expect(git(env.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("realm/fix-the-login-flow");
    // The directory keeps its old leaf: moving it would pull the cwd out from under a live agent.
    expect((await c.call("sessions.get", { id: session.id })).result.cwd).toBe(env.path);
    c.close();
  });

  it("leaves a branch alone when the session was created with a title", async () => {
    const { c, sp } = await bootRepoSpace();
    const env = (await c.call("environments.createWorktree", { spaceId: sp.id, title: "Refactor ports" })).result;
    expect(env.branch).toBe("realm/refactor-ports");
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", environmentId: env.id })).result;
    await c.call("sessions.send", { id: session.id, text: "actually do something else entirely" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.title === "actually do something else entirely");
    expect((await c.call("environments.get", { id: env.id })).result.branch).toBe("realm/refactor-ports");
    c.close();
  });

  it("does not touch a session running in the space's own checkout", async () => {
    const { c, sp } = await bootRepoSpace();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "Fix the login flow" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.title === "Fix the login flow");
    // The primary checkout is the user's own branch. Nothing here may rename it.
    expect(git(sp.folderPath, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("main");
    c.close();
  });
});

/**
 * Plan 9 W3: the direct MCP passthrough is gone. `ensureLive` now hands every adapter exactly one
 * `realm` gateway entry, regardless of agent kind or what the space has enabled — which servers that
 * entry actually exposes is `mcp/gateway.test.ts`'s job, over real HTTP against a stub upstream. This
 * describes only the session-wiring seam: what the adapter is handed, and that the token dies with the
 * session.
 */
describe("MCP gateway wiring (Plan 9 W3)", () => {
  class McpSpyFake extends FakeAdapter {
    starts: Any[] = [];
    start(opts: Any) { this.starts.push(opts); return super.start(opts); }
  }

  it("hands the adapter exactly one `realm` mcp server — http transport, a Bearer Authorization header", async () => {
    // The named mutant: restore the old `mcpServers: this.d.mcp.configFor(...)` (or `[]`) and this fails.
    const fake = new McpSpyFake({ script: [] });
    const { c, sp } = await boot(fake);
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => fake.starts.length === 1);
    const servers = fake.starts[0]!.mcpServers as Any[];
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({ name: "realm", transport: "http" });
    expect(servers[0].url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(servers[0].headers.Authorization).toMatch(/^Bearer .+/);
    c.close();
  });

  it("never leaks a third-party secret into the adapter's start options — only the realm gateway entry, never the deleted passthrough", async () => {
    // The deleted `mcp/integration.test.ts` "hands the space's enabled servers to the adapter at start"
    // test was the only guard against a gateway-entry-PLUS-passthrough regression (restoring
    // `mcpServers: [gateway.register(...), ...this.d.mcp.configFor(...)]`, say). This is that guard,
    // rewritten for what W3 actually promises: exactly one `realm` entry, and the space's real server
    // definition (name, command, and secret value) nowhere in what the adapter was handed.
    const SENTINEL = "sekrit-do-not-leak-me";
    const fake = new McpSpyFake({ script: [] });
    const { c, sp } = await boot(fake);
    await c.call("mcp.add", { spaceId: sp.id, name: "airtable", transport: "stdio", command: "/usr/bin/node", args: ["/abs/s.mjs"], env: { AIRTABLE_API_KEY: SENTINEL } });
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => fake.starts.length === 1);
    const opts = fake.starts[0]!;
    expect(opts.mcpServers).toHaveLength(1);
    expect(opts.mcpServers[0]).toMatchObject({ name: "realm", transport: "http" });
    expect(JSON.stringify(opts)).not.toContain(SENTINEL);
    expect(JSON.stringify(opts)).not.toContain("airtable");
    c.close();
  });

  it("mints a fresh token per session — two sessions never share one", async () => {
    const fake = new McpSpyFake({ script: [] });
    const { c, sp } = await boot(fake);
    const a = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const b = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    await c.call("sessions.send", { id: a.id, text: "go" });
    await c.call("sessions.send", { id: b.id, text: "go" });
    await waitFor(() => fake.starts.length === 2);
    const [tokenA, tokenB] = fake.starts.map((s) => s.mcpServers[0].headers.Authorization as string);
    expect(tokenA).not.toBe(tokenB);
    c.close();
  });

  it("revokes the session's token on session delete — the old token is refused by the gateway afterward", async () => {
    // "release is called on session close", proven behaviorally: a live gateway request carrying the
    // token this session was handed must 401 once the session is gone, not just stop being referenced.
    const fake = new McpSpyFake({ script: [] });
    const { c, sp } = await boot(fake);
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => fake.starts.length === 1);
    const { url, headers } = fake.starts[0]!.mcpServers[0] as { url: string; headers: Record<string, string> };
    const before = await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}" });
    expect(before.status).not.toBe(401);
    await c.call("sessions.delete", { id: session.id });
    const after = await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}" });
    expect(after.status).toBe(401);
    c.close();
  });

  it("releases the just-minted token when adapter.start throws — no leaked token until the next re-register", async () => {
    // Quality review: `gateway.register` mints a token BEFORE `adapter.start` runs. Without the
    // try/catch this proves, a throwing start() left that token valid with no live session behind it
    // until the next `ensureLive` call happened to re-register (which could be a long time, or never,
    // for a session nobody retries).
    class ThrowingFake extends FakeAdapter {
      starts: Any[] = [];
      start(opts: Any): never { this.starts.push(opts); throw new Error("boom: adapter refused to start"); }
    }
    const throwing = new ThrowingFake({ script: [] });
    const { c, sp } = await boot(throwing);
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const res = await c.call("sessions.send", { id: session.id, text: "go" });
    expect(res.error).toBeTruthy(); // the throw really did propagate, not get swallowed somewhere
    await waitFor(() => throwing.starts.length === 1);
    const { url, headers } = throwing.starts[0]!.mcpServers[0] as { url: string; headers: Record<string, string> };
    const afterThrow = await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}" });
    expect(afterThrow.status).toBe(401);
    c.close();
  });
});

describe("default permission mode for new sessions (Plan 12 W6)", () => {
  it("sessions.create with no permissionMode consumes the stored default — the instant-create seam", async () => {
    const { c, sp } = await boot();
    await c.call("settings.set", { key: DEFAULT_PERMISSION_MODE_KEY, value: "acceptEdits" });
    // No permissionMode in the params — exactly what "+" / ⌘N / the palette send.
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    expect(session.permissionMode).toBe("acceptEdits");
    // The named mutant: the setting read at some other time than create. Changing it re-routes the NEXT
    // create only; the first session keeps the mode it was born with.
    await c.call("settings.set", { key: DEFAULT_PERMISSION_MODE_KEY, value: "bypassPermissions" });
    const next = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    expect(next.permissionMode).toBe("bypassPermissions");
    expect((await c.call("sessions.get", { id: session.id })).result.permissionMode).toBe("acceptEdits");
    c.close();
  });

  it("a caller that names a mode wins over the setting", async () => {
    const { c, sp } = await boot();
    await c.call("settings.set", { key: DEFAULT_PERMISSION_MODE_KEY, value: "bypassPermissions" });
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", permissionMode: "plan" })).result;
    expect(session.permissionMode).toBe("plan"); // the Plan chip's wire value travels verbatim, setting or no setting
    c.close();
  });

  it("writes a seam when the agent could not continue the earlier conversation", async () => {
    // A fake that is handed a resume and refuses it, exactly as Codex does for a thread that is no
    // longer in ~/.codex and ACP does when session/load rejects.
    const { home, c, sp } = await boot(new FakeAdapter({ script: [] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hello" });
    await waitFor(() => c.eventTypes(session.id).includes("usage"));
    const provider = (await c.call("sessions.get", { id: session.id })).result.providerSessionId;
    expect(provider).toBeTruthy();
    c.close(); await app.close();

    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [], resume: "declined" }) } });
    const c2 = await client(app.port);
    await c2.call("sessions.send", { id: session.id, text: "again" });
    await waitFor(() => c2.eventTypes(session.id).includes("context_reset"));
    const evs = (await c2.call("sessions.events", { id: session.id })).result;
    const seam = evs.find((s: Any) => s.event.type === "context_reset").event;
    expect(seam.payload.reason).toBe("declined");
    // The sentence says what is still true before it says what is not.
    expect(seam.payload.note).toContain("Everything above is still here");
    // …and it lands BEFORE the init that prompted it, which is the order a reader wants.
    const seamAt = evs.findIndex((s: Any) => s.event.type === "context_reset");
    const initAt = evs.findIndex((s: Any, i: number) => i > seamAt && s.event.type === "init");
    expect(initAt).toBeGreaterThan(seamAt);
    // The row now holds the NEW conversation's id, never the one the agent just refused.
    expect((await c2.call("sessions.get", { id: session.id })).result.providerSessionId).not.toBe(provider);
    c2.close();
  });

  it("says nothing on a first boot, or when the resume worked", async () => {
    // MUTANT: drop the `providerSessionId === null` guard and every session's FIRST handshake claims
    // it lost a conversation it never had.
    const { home, c, sp } = await boot(new FakeAdapter({ script: [], resume: "declined" }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hello" });
    await waitFor(() => c.eventTypes(session.id).includes("usage"));
    expect(c.eventTypes(session.id)).not.toContain("context_reset");
    const provider = (await c.call("sessions.get", { id: session.id })).result.providerSessionId;
    c.close(); await app.close();

    // …and a resume the agent honoured is not a seam either.
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script: [], resume: "continued" }) } });
    const c2 = await client(app.port);
    await c2.call("sessions.send", { id: session.id, text: "again" });
    await waitFor(() => c2.eventTypes(session.id).includes("usage"));
    expect(c2.eventTypes(session.id)).not.toContain("context_reset");
    expect((await c2.call("sessions.get", { id: session.id })).result.providerSessionId).toBe(provider);
    c2.close();
  });

  it("a draining daemon finishes what is running and starts nothing new", async () => {
    const { c, sp } = await boot(new FakeAdapter({ script: [] }));
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hello" });
    await waitFor(() => c.eventTypes(session.id).includes("usage"));

    expect((await c.call("daemon.drain", {})).result).toEqual({ draining: true, alreadyDraining: false });
    // Said in `daemon.info` too, so a launcher reading the socket rather than the file agrees.
    expect((await c.call("daemon.info", {})).result.state).toBe("draining");
    // A second drain does not restart the clock.
    expect((await c.call("daemon.drain", {})).result.alreadyDraining).toBe(true);

    // The visible half: no new work is accepted.
    expect((await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).error.code).toBe("DAEMON_DRAINING");
    expect((await c.call("runs.create", { spaceId: sp.id, goal: "do a thing", title: "T" })).error.code).toBe("DAEMON_DRAINING");

    // …and the half that actually prevents the crash: a COLD handle is refused for a session that
    // exists but is not currently running. MUTANT: allow it and the agent execs a bundle path
    // `install-local.mjs` has already swapped out from under this process.
    await app.sessions.stopAll();
    expect((await c.call("sessions.send", { id: session.id, text: "again" })).error.code).toBe("DAEMON_DRAINING");
    c.close();
  });

  it("daemon.info counts the terminals running a program, which stopping the daemon would end", async () => {
    // MUTANT: leave the count out, and ⌘Q quits for an update over a running dev server.
    const { c } = await boot();
    expect((await c.call("daemon.info", {})).result.programs).toBe(0);
    const dev = { id: "node", label: "node", mark: "terminal", agent: false };
    vi.spyOn(app.terminals, "programs").mockReturnValue({ t1: dev, t2: dev });
    expect((await c.call("daemon.info", {})).result.programs).toBe(2);
    c.close();
  });

  it("stops the drain's clock when the app closes before the drain does", async () => {
    // MUTANT: leave the interval to the drain's own close, and its next tick reads a closed database.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { c } = await boot();
      expect((await c.call("daemon.drain", {})).result.draining).toBe(true);
      c.close();
      await app.close();
      const counts = vi.spyOn(app.sessions, "statusCounts");
      app = undefined as unknown as App;
      vi.advanceTimersByTime(5_000);
      expect(counts).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts no engine for a message that arrives while the app closes", async () => {
    // A teammate's agent_start hands its goal to the new task while the app is closing: the
    // teammate's engine is stopping, the task's message is still on its way. MUTANT: let that
    // message start an engine and it outlives closeAll, writing to a closed database.
    const fake = new FakeAdapter({ script: [] });
    const start = fake.start.bind(fake);
    let late: Promise<void> | null = null;
    let starts = 0;
    let sendLate = (): Promise<void> => Promise.resolve();
    vi.spyOn(fake, "start").mockImplementation((opts) => {
      starts += 1;
      const h = start(opts);
      return { ...h, dispose: async () => { late = sendLate(); await late.catch(() => {}); await h.dispose(); } };
    });
    const { c, sp } = await boot(fake);
    const teammate = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const task = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    await c.call("sessions.send", { id: teammate.id, text: "hello" });
    await waitFor(() => c.eventTypes(teammate.id).includes("usage"));
    sendLate = () => app.sessions.send(task.id, { text: "the goal", attachments: [] });

    await app.sessions.closeAll();
    await expect(late).rejects.toMatchObject({ code: "DAEMON_CLOSING" });
    expect(starts).toBe(1);
    c.close();
  });
});