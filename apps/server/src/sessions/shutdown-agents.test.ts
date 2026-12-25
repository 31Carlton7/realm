import { AgentChildren, AsyncQueue, type AgentAdapter, type AgentHandle, type ProbeResult, type StartOptions } from "@realm/adapters";
import { sessionEvent, type SessionEvent } from "@realm/contracts";
import { FakeChild, tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";

/**
 * Shutdown ends every agent before anything else, mid-turn. An agent ending that way must look, after
 * the next launch, exactly as a full quit leaves it today: no error, nothing new started, and what was
 * queued sent once. The agents here are fake children: nothing in this file starts or signals a process.
 */

/** An agent whose CLI is a `FakeChild` kept in `children`. Its child exiting reads as a crash mid-turn,
 *  the way a real adapter reports a CLI that died under it. */
class ChildAgent implements AgentAdapter {
  readonly kind = "fake" as const;
  readonly sent: string[] = [];
  readonly kids: FakeChild[] = [];
  constructor(private readonly children: AgentChildren, private readonly obeys: NodeJS.Signals[] = ["SIGTERM", "SIGKILL"]) {}
  async probe(): Promise<ProbeResult> { return { kind: this.kind, available: true, version: "fake", loggedIn: true, reason: null }; }
  start(opts: StartOptions): AgentHandle {
    const q = new AsyncQueue<SessionEvent>();
    const child = new FakeChild(5000 + this.kids.length, this.obeys);
    this.kids.push(child);
    this.children.keep(child);
    child.once("exit", () => {
      q.push(sessionEvent("error", { message: "agent process ended unexpectedly" }));
      q.push(sessionEvent("status", { status: "error" }));
      q.push(sessionEvent("status", { status: "ended" }));
      q.close();
    });
    q.push(sessionEvent("init", { providerSessionId: opts.resume ?? `p-${this.kids.length}`, model: "fake", tools: [], cwd: opts.cwd }));
    q.push(sessionEvent("status", { status: "idle" }));
    return {
      events: q,
      send: async (m) => {
        this.sent.push(m.text);
        q.push(sessionEvent("status", { status: "running" }));
        // "go" is a turn that is still working when the quit comes; anything else answers and settles.
        if (m.text === "go") { q.push(sessionEvent("assistant_text", { messageId: "m-go", text: "working on it" })); return; }
        q.push(sessionEvent("assistant_text", { messageId: `m-${this.sent.length}`, text: "done" }));
        q.push(sessionEvent("status", { status: "idle" }));
      },
      respondPermission: () => {},
      interrupt: async () => { q.push(sessionEvent("status", { status: "idle" })); },
      setOptions: async () => {},
      dispose: async () => { child.exit(0); q.close(); },
    };
  }
}

let app: App | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

async function start(home: string, obeys?: NodeJS.Signals[]) {
  const children = new AgentChildren();
  const agent = new ChildAgent(children, obeys);
  app = await createApp({ home, port: 0, adapters: { fake: agent }, agentChildren: children });
  return { server: app, agent, children };
}

async function quit() { const was = app!; app = undefined; await was.close(); }

/** A session in the middle of a turn, with a message from another agent queued behind it. */
async function midTurn(obeys?: NodeJS.Signals[]) {
  const home = tempDir("realm-shutdown-agents-");
  const { server, agent, children } = await start(home, obeys);
  const profile = await server.rpc.call("profiles.create", { name: "Work" }) as { id: string };
  const space = await server.rpc.call("spaces.create", { profileId: profile.id, name: "Work" }) as { id: string };
  const { session } = await server.rpc.call("sessions.create", { spaceId: space.id, agentKind: "fake" }) as { session: { id: string } };
  await server.rpc.call("sessions.send", { id: session.id, text: "go" });
  await waitFor(() => server.sessions.get(session.id).status === "running");
  await server.sessions.send(session.id, { text: "From @cto: the build is green", attachments: [], from: { sessionId: "s-cto", title: "@cto", teammateId: "t-cto" } }, "queue");
  return { home, server, agent, children, id: session.id };
}

const types = (server: App, id: string) => server.sessions.events(id, 0, 500).map(({ event }) => event.type);
const said = (server: App, id: string) => server.sessions.events(id, 0, 500).flatMap(({ event: e }) => (e.type === "user_message" ? [e.payload.text] : []));
const queuedRows = (server: App) => (server.db.prepare("SELECT count(*) AS n FROM queued_messages").get() as { n: number }).n;

describe("ending agents at shutdown", () => {
  it("ends the agent with SIGTERM before the rest of shutdown, and records no error for it", async () => {
    // MUTANT: set the closing state after the SIGTERM instead of before, and the exit is logged as a
    // crash: an error line in the chat and the row in `error`.
    const { home, agent, id } = await midTurn();
    await quit();
    expect(agent.kids.map((k) => k.signals)).toEqual([["SIGTERM"]]);

    const { server } = await start(home);
    expect(types(server, id)).not.toContain("error");
    expect(server.sessions.events(id, 0, 500).some(({ event: e }) => e.type === "status" && e.payload.status === "error")).toBe(false);
    expect(server.sessions.get(id).status).toBe("idle");
  });

  it("SIGKILLs an agent that ignores SIGTERM, and still records nothing", async () => {
    const { home, agent, id } = await midTurn(["SIGKILL"]);
    await quit();
    expect(agent.kids[0]!.signals).toEqual(["SIGTERM", "SIGKILL"]);
    const { server } = await start(home);
    expect(types(server, id)).not.toContain("error");
  });

  it("starts nothing while the agents end: the queued message stays saved and no engine starts again", async () => {
    // MUTANT: drop the closing state, and the turn "ending" sends the queued message to a fresh engine
    // that outlives the quit.
    const { server, agent, children, id } = await midTurn();
    expect(queuedRows(server)).toBe(1);
    const other = server.sessions.get(id);
    const { session: idle } = await server.rpc.call("sessions.create", { spaceId: other.spaceId, agentKind: "fake" }) as { session: { id: string } };
    const closing = quit();
    // A first message to a session with no engine yet, while the agent is being ended: refused, and no
    // child is started for it.
    const refused = await server.sessions.send(idle.id, { text: "late", attachments: [] }).then(() => null, (e: Error) => e.message);
    await closing;
    expect(refused).toMatch(/shutting down/);
    expect({ sent: agent.sent, started: agent.kids.length, kept: children.size }).toEqual({ sent: ["go"], started: 1, kept: 0 });
  });

  it("after the next launch, the queued message goes out once and the interrupted turn is not sent again", async () => {
    // MUTANTS: unqueue on the turn's end at shutdown (the message is lost); send it at shutdown and
    // again from the saved row (it goes twice).
    const { home, id } = await midTurn();
    await quit();
    const { server, agent } = await start(home);
    await waitFor(() => agent.sent.length === 1);
    await waitFor(() => server.sessions.get(id).status === "idle");
    await new Promise((r) => setTimeout(r, 100));
    expect(agent.sent).toHaveLength(1);
    expect(agent.sent[0]).toContain("the build is green");
    expect(said(server, id)).toEqual(["go", "From @cto: the build is green"]);
    expect(queuedRows(server)).toBe(0);
  });
});

describe("closing twice", () => {
  it("ends the agents once when a second close arrives while the first is still waiting on them", async () => {
    // MUTANT: drop closeApp's guard and the second close ends the agents and closes the database again.
    const { server, children, agent } = await midTurn(["SIGKILL"]);
    const end = vi.spyOn(children, "end");
    app = undefined;
    const first = server.close();
    const second = server.close();
    await Promise.all([first, second]);
    expect({ ends: end.mock.calls.length, signals: agent.kids[0]!.signals }).toEqual({ ends: 1, signals: ["SIGTERM", "SIGKILL"] });
  }, 20_000);
});
