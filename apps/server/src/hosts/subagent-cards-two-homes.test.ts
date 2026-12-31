// Sub-agents a hosted session starts on its computer, seen from the Mac. Two homes as in
// router-two-homes.test.ts: the fake agent plays the lead on the computer, calling agent_start,
// agent_run, agent_review or browser_agent_run through its real gateway there, and the child.
import { afterEach, expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import { connect as connectTcp, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, fakeStandIn, type FakeScript } from "@realm/adapters";
import { DEFAULT_CLOUD_HOST_SPECS, newId, type DelegatedChild, type Session, type SessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { connect, type CtlClient } from "../ctl/client";
import { runCtl } from "../ctl/commands";
import { waitFor } from "../test-utils";
import { TokenFile } from "./tokens";

const apps: App[] = [];
const clients: CtlClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const a of apps.splice(0)) await a.close().catch(() => {});
});

const PERM: FakeScript[number]["emit"] = [{ kind: "tool", name: "Bash", input: { command: "ls" }, needsPermission: true, result: "listed" }, { kind: "text", text: "FINAL: listed" }];
const HOST_SCRIPT: FakeScript = [
  // Leads. agent_start returns at once and the lead's turn ends; the others block the lead's turn.
  { on: "start-perm", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "CHILDPERM list the files", title: "Perm child" } }] },
  { on: "start-ask", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "CHILDASK pick a database", title: "Ask child" } }] },
  { on: "run-perm", emit: [{ kind: "call", tool: "realm-agent__agent_run", input: { goal: "CHILDPERM list the files", title: "Perm child" } }] },
  { on: "run-ask", emit: [{ kind: "call", tool: "realm-agent__agent_run", input: { goal: "CHILDASK pick a database", title: "Ask child" } }] },
  { on: "review-perm", emit: [{ kind: "call", tool: "realm-agent__agent_review", input: {}, argsFromMessage: true }] },
  { on: "browser-perm", emit: [{ kind: "call", tool: "realm-agent__browser_agent_run", input: { goal: "CHILDPERM read the page" } }] },
  // Children.
  { on: "CHILDPERM", emit: PERM },
  { on: "You are a review agent", emit: PERM },
  { on: "CHILDASK", emit: [{ kind: "call", tool: "realm-ui__ui_ask", input: { questions: [{ id: "db", prompt: "Which database?", kind: "choice", options: [{ label: "Postgres" }, { label: "SQLite" }] }] } }, { kind: "text", text: "FINAL: chose" }] },
];

async function computer() {
  const home = tempDir("realm-host-");
  const host = await createApp({ home, port: 0, token: "daemon-token", adapters: { fake: new FakeAdapter({ script: HOST_SCRIPT }), claude: fakeStandIn(new FakeAdapter({ script: HOST_SCRIPT }), "claude", []) }, access: { listen: { host: "127.0.0.1", port: 0, tls: null, allowPlaintext: true }, sweepMs: 50 } });
  apps.push(host);
  writeFileSync(join(home, "daemon.json"), JSON.stringify({ port: host.port, token: "daemon-token" }));
  const out: string[] = [];
  expect(await runCtl(["token", "create", "mac", "--json", "--home", home], { out: (s) => out.push(s), err: () => {}, env: {}, cwd: "/", connect, serve: async () => {} })).toBe(0);
  return { host, home, token: JSON.parse(out[0]!).token as string };
}

/** The link between the two homes, which a test can cut and put back on the same port. */
function link(to: number) {
  const sockets = new Set<Socket>();
  let server: Server | null = null;
  let port = 0;
  const up = () => new Promise<number>((resolve) => {
    server = createServer((a) => {
      const b = connectTcp(to, "127.0.0.1");
      for (const s of [a, b]) { sockets.add(s); s.on("error", () => {}); s.on("close", () => { a.destroy(); b.destroy(); sockets.delete(s); }); }
      a.pipe(b); b.pipe(a);
    });
    server.listen(port, "127.0.0.1", () => { port = (server!.address() as AddressInfo).port; resolve(port); });
  });
  const down = () => new Promise<void>((resolve) => {
    for (const s of sockets) s.destroy();
    server ? server.close(() => resolve()) : resolve();
    server = null;
  });
  return { up, down };
}
const wires: ReturnType<typeof link>[] = [];
afterEach(async () => { for (const w of wires.splice(0)) await w.down(); });

async function rig(opts: { hostProtocol?: number; wire?: boolean } = {}) {
  const { host, token } = await computer();
  const wire = link(host.access!.port);
  wires.push(wire);
  const port = opts.wire ? await wire.up() : host.access!.port;
  if (opts.hostProtocol !== undefined) {
    const info = await host.rpc.call("system.info", {}) as Record<string, unknown>;
    host.rpc.register("system.info", z.unknown(), async () => ({ ...info, protocol: opts.hostProtocol }));
  }
  const macHome = tempDir("realm-mac-");
  const mac = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) }, hostLinkIdleMs: 100 });
  apps.push(mac);
  writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: mac.port, token: "mac-token" }));
  const hostId = newId();
  mac.db.prepare(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, endpoint_json, last_state, created_at, updated_at)
    VALUES (?, 'gcp', 'realm-test', 'us-central1', ?, ?, 'running', 1, 1)`)
    .run(hostId, JSON.stringify(DEFAULT_CLOUD_HOST_SPECS.gcp), JSON.stringify({ kind: "tailnet", hostname: "127.0.0.1", port }));
  new TokenFile(macHome).set(hostId, token);
  const c = await connect({ kind: "home", home: macHome });
  clients.push(c);
  const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
  const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "Cloud space" });
  const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: hostId });
  const lead = session.id;
  await waitFor(() => remoteOf(mac, lead) !== null, { timeout: 10_000 });
  const remoteLead = remoteOf(mac, lead)!;
  return { host, mac, c, lead, remoteLead, hostId, wire };
}

function remoteOf(mac: App, sessionId: string): string | null {
  return (mac.db.prepare("SELECT remote_session_id FROM host_sessions WHERE session_id = ?").get(sessionId) as { remote_session_id: string } | undefined)?.remote_session_id ?? null;
}

const childOn = (app: App, leadId: string) => app.sessions.listAll().find((s) => s.dispatchedBy?.sessionId === leadId);
const eventsOf = (app: App, id: string): SessionEvent[] => app.sessions.events(id, 0, 1000).map((e) => e.event);
const cardOf = (app: App, id: string) => eventsOf(app, id).find((e): e is Extract<SessionEvent, { type: "permission_request" }> => e.type === "permission_request");
/** The lead's child on the Mac waits on a card, and the card has come. The computer says the status a
 *  moment before the card, and a child adopted as it begins gets both live, one after the other. */
const askingOn = (mac: App, leadId: string): boolean => {
  const child = childOn(mac, leadId);
  return child?.status === "waiting_permission" && !!cardOf(mac, child.id);
};
const notes = (app: App, id: string) => eventsOf(app, id).flatMap((e) => (e.type === "error" ? [e.payload.message] : []));

const CASES = [
  { shape: "start", what: "perm", tool: "agent_start" },
  { shape: "start", what: "ask", tool: "agent_start" },
  { shape: "run", what: "perm", tool: "agent_run" },
  { shape: "run", what: "ask", tool: "agent_run" },
  { shape: "review", what: "perm", tool: "agent_review" },
  { shape: "browser", what: "perm", tool: "browser_agent_run" },
] as const;

for (const { shape, what, tool } of CASES) {
  it(`${tool} on the computer: the child's ${what === "perm" ? "permission card" : "question"} shows on the Mac and is answered from there`, async () => {
    const { host, mac, c, lead, remoteLead, hostId } = await rig();
    const text = shape === "review" ? `review-perm ${JSON.stringify({ environmentId: host.sessions.get(remoteLead).environmentId })}` : `${shape}-${what}`;
    await c.call("sessions.send", { id: lead, text });
    await waitFor(() => childOn(host, remoteLead)?.status === "waiting_permission", { timeout: 15_000 });
    const remoteChild = childOn(host, remoteLead)!;

    // The Mac has the child as a hosted session of the lead's, standing at the same card.
    await waitFor(() => askingOn(mac, lead), { timeout: 10_000 });
    const child = childOn(mac, lead)!;
    expect(child).toMatchObject({ host: hostId, dispatchedBy: { sessionId: lead, kind: remoteChild.dispatchedBy!.kind }, title: remoteChild.title });
    expect(remoteOf(mac, child.id)).toBe(remoteChild.id);
    const card = cardOf(mac, child.id)!;
    expect(card.payload.requestId).toBe(cardOf(host, remoteChild.id)!.payload.requestId);
    if (what === "ask") expect(card.payload.ask?.questions[0]?.prompt).toBe("Which database?");
    expect(mac.sessions.statusCounts().needsYou).toBe(1);
    expect(cardOf(mac, lead)).toBeUndefined();

    // The waiting child keeps the link past the Mac's 100 ms idle wait, and the computer counts it.
    await new Promise((r) => setTimeout(r, 600));
    expect(host.rpc.clientCount).toBeGreaterThan(0);
    expect(await host.sessions.holding([remoteLead])).toEqual([remoteLead]);

    // The lead's id is refused, not taken and lost.
    const answers = what === "ask" ? { answers: { db: "Postgres" } } : {};
    await expect(c.call("sessions.respondPermission", { id: lead, requestId: card.payload.requestId, decision: "allow", ...answers }))
      .rejects.toThrow(/sub-agent .* answer it on that session/);
    expect(host.sessions.get(remoteChild.id).status).toBe("waiting_permission");

    // The child's own id reaches it on the computer, and its finish comes back to the Mac.
    await c.call("sessions.respondPermission", { id: child.id, requestId: card.payload.requestId, decision: "allow", ...answers });
    await waitFor(() => eventsOf(mac, child.id).some((e) => e.type === "assistant_text" && e.payload.text.includes("FINAL")), { timeout: 10_000 });
    expect(mac.sessions.statusCounts().needsYou).toBe(0);
    // Nothing left to hold the link: it is let go.
    await waitFor(() => host.rpc.clientCount === 0, { timeout: 10_000 });
  }, 40_000);
}

it("adopts only its own sessions' children: another Mac's session there, and the computer's own, stay there", async () => {
  const { host, mac, c, lead, remoteLead } = await rig();
  await c.call("sessions.send", { id: lead, text: "run-perm" });
  await waitFor(() => askingOn(mac, lead), { timeout: 15_000 });

  // A session there this Mac did not make, and one that session started, each raising a card.
  const spaceId = host.sessions.get(remoteLead).spaceId;
  const other = host.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title: "Another Mac's lead" }).session;
  const otherChild = host.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title: "Another Mac's child", dispatchedBy: { sessionId: other.id, kind: "agent_run" } }).session;
  await host.sessions.send(other.id, { text: "CHILDPERM", attachments: [] });
  await host.sessions.send(otherChild.id, { text: "CHILDPERM", attachments: [] });
  await waitFor(() => host.sessions.get(otherChild.id).status === "waiting_permission" && host.sessions.get(other.id).status === "waiting_permission", { timeout: 10_000 });

  await new Promise((r) => setTimeout(r, 800));
  expect(mac.sessions.listAll().map((s) => s.title).sort()).toEqual([mac.sessions.get(lead).title, "Perm child"].sort());
  expect(mac.sessions.statusCounts().needsYou).toBe(1);
}, 40_000);

const OLD_MAC_LINE = "Update Realm on your Mac";

it("a sub-agent's own sub-agent shows on the Mac under it, and nothing tells an up-to-date Mac to update", async () => {
  const { host, mac, c, lead, remoteLead } = await rig();
  await c.call("sessions.send", { id: lead, text: "start-perm" });
  await waitFor(() => askingOn(mac, lead), { timeout: 15_000 });
  const child = childOn(mac, lead)!;
  const remoteChild = childOn(host, remoteLead)!;

  const spaceId = host.sessions.get(remoteLead).spaceId;
  const grandchild = host.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title: "Grandchild", dispatchedBy: { sessionId: remoteChild.id, kind: "agent_run" } }).session;
  await host.sessions.send(grandchild.id, { text: "CHILDPERM", attachments: [] });
  await waitFor(() => childOn(mac, child.id)?.status === "waiting_permission", { timeout: 10_000 });
  expect(cardOf(mac, childOn(mac, child.id)!.id)?.payload.requestId).toBe(cardOf(host, grandchild.id)!.payload.requestId);

  for (const id of [remoteLead, remoteChild.id]) expect(notes(host, id).filter((m) => m.includes(OLD_MAC_LINE))).toEqual([]);
  for (const id of [lead, child.id]) expect(notes(mac, id).filter((m) => m.includes(OLD_MAC_LINE))).toEqual([]);
}, 40_000);

it("a card a child raised while the link was down shows after the next dial", async () => {
  const { host, mac, c, lead, remoteLead } = await rig();
  // Nothing holds the new session's link, so the Mac lets it go.
  await waitFor(() => host.rpc.clientCount === 0, { timeout: 10_000 });

  const spaceId = host.sessions.get(remoteLead).spaceId;
  const child = host.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title: "Offline child", dispatchedBy: { sessionId: remoteLead, kind: "agent_run" } }).session;
  await host.sessions.send(child.id, { text: "CHILDPERM", attachments: [] });
  await waitFor(() => host.sessions.get(child.id).status === "waiting_permission", { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 300));
  expect(childOn(mac, lead)).toBeUndefined();

  // Any call dials again.
  await c.call("sessions.send", { id: lead, text: "hello" });
  await waitFor(() => askingOn(mac, lead), { timeout: 10_000 });
  expect(cardOf(mac, childOn(mac, lead)!.id)?.payload.requestId).toBe(cardOf(host, child.id)!.payload.requestId);
}, 40_000);

it("a child that ends while the link is down shows how it ended on the Mac once the computer is back", async () => {
  const { host, mac, c, lead, remoteLead, wire } = await rig({ wire: true });
  await c.call("sessions.send", { id: lead, text: "start-perm" });
  await waitFor(() => askingOn(mac, lead), { timeout: 15_000 });
  const child = childOn(mac, lead)!;
  const remoteChild = childOn(host, remoteLead)!;
  const listed = async () => (await c.call<{ children: DelegatedChild[] }>("delegation.children", { sessionId: lead })).children;
  expect((await listed())[0]?.outcome).toBeNull();

  await wire.down();
  host.sessions.respondPermission(remoteChild.id, cardOf(host, remoteChild.id)!.payload.requestId, "allow");
  await waitFor(() => host.sessions.get(remoteChild.id).status === "idle", { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 300));
  expect((await listed())[0]?.outcome).toBeNull();

  await wire.up();
  await c.call("sessions.send", { id: lead, text: "hello" });
  await waitFor(async () => (await listed())[0]?.outcome === "done", { timeout: 10_000 });
  expect((await listed())[0]).toMatchObject({ session: { id: child.id }, report: "FINAL: listed" });
  expect((await c.call<{ running: unknown[] }>("delegation.running", { sessionId: lead })).running).toEqual([]);
}, 40_000);

it("Stop on a lead whose turn is over stops its children on the computer too", async () => {
  const { host, mac, c, lead, remoteLead } = await rig();
  await c.call("sessions.send", { id: lead, text: "start-perm" });
  await waitFor(() => askingOn(mac, lead), { timeout: 15_000 });
  await waitFor(() => mac.sessions.get(lead).status === "idle", { timeout: 10_000 });

  await c.call("sessions.interrupt", { id: lead });
  await waitFor(() => childOn(host, remoteLead)?.status !== "waiting_permission", { timeout: 10_000 });
  await waitFor(() => childOn(mac, lead)?.status !== "waiting_permission", { timeout: 10_000 });
  expect(mac.sessions.statusCounts().needsYou).toBe(0);
}, 40_000);

it("a computer too old for sub-agent cards says so on the lead, and adopts nothing", async () => {
  const { host, mac, c, lead, remoteLead } = await rig({ hostProtocol: 2 });
  await c.call("sessions.send", { id: lead, text: "run-perm" });
  await waitFor(() => childOn(host, remoteLead)?.status === "waiting_permission", { timeout: 15_000 });
  await waitFor(() => notes(mac, lead).some((m) => m.includes("needs a Realm update before its sub-agents can ask you anything")), { timeout: 10_000 });
  expect(childOn(mac, lead)).toBeUndefined();
  expect(notes(mac, lead).filter((m) => m.includes("needs a Realm update")).length).toBe(1);
}, 40_000);

it("a Mac too old for sub-agent cards is told on the lead's transcript, by the computer", async () => {
  const { host, home } = await computer();
  // An older Mac: it makes and reads its session there, and never asks for its sub-agents.
  const out: string[] = [];
  expect(await runCtl(["token", "create", "old-mac", "--json", "--home", home], { out: (s) => out.push(s), err: () => {}, env: {}, cwd: "/", connect, serve: async () => {} })).toBe(0);
  const old = await connect({ kind: "url", url: `ws://127.0.0.1:${host.access!.port}`, token: JSON.parse(out[0]!).token, ca: null, allowPlaintext: true });
  clients.push(old);
  const profile = await old.call<{ id: string }>("profiles.create", { name: "W" });
  const space = await old.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "Old" });
  const { session } = await old.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake" });
  await old.call("sessions.events", { id: session.id, afterSeq: 0 });
  // `onEvent` is where an error marks a delivery failed and counts towards stopping a goal.
  const pumped = vi.spyOn(host.sessions as unknown as { onEvent: (id: string, ev: SessionEvent) => void }, "onEvent");
  await old.call("sessions.send", { id: session.id, text: "start-perm" });

  await waitFor(() => childOn(host, session.id)?.status === "waiting_permission", { timeout: 15_000 });
  await waitFor(() => notes(host, session.id).some((m) => m.includes("Update Realm on your Mac")), { timeout: 5_000 });
  expect(notes(host, session.id).find((m) => m.includes("Update Realm on your Mac"))).toBe('Sub-agent "Perm child" is waiting for an answer on this computer. Update Realm on your Mac to see and answer it there.');
  // A note, not a failure: it never went down the error path.
  expect(pumped.mock.calls.filter(([id, ev]) => id === session.id && ev.type === "error")).toEqual([]);
  // And it holds that Mac's link, which is how the line reaches it.
  expect(await host.sessions.holding([session.id])).toEqual([session.id]);
}, 40_000);

it("a remote client reading the computer's own session is not a Mac: its sub-agent's card writes nothing on it", async () => {
  const { host, home } = await computer();
  const out: string[] = [];
  expect(await runCtl(["token", "create", "laptop", "--json", "--home", home], { out: (s) => out.push(s), err: () => {}, env: {}, cwd: "/", connect, serve: async () => {} })).toBe(0);
  const remote = await connect({ kind: "url", url: `ws://127.0.0.1:${host.access!.port}`, token: JSON.parse(out[0]!).token, ca: null, allowPlaintext: true });
  clients.push(remote);
  const profile = await host.rpc.call("profiles.create", { name: "W" }) as { id: string };
  const space = await host.rpc.call("spaces.create", { profileId: profile.id, name: "Own" }) as { id: string };
  const own = host.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title: "The computer's own" }).session;
  await remote.call("sessions.events", { id: own.id, afterSeq: 0 });

  const child = host.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title: "Its child", dispatchedBy: { sessionId: own.id, kind: "agent_run" } }).session;
  await host.sessions.send(child.id, { text: "CHILDPERM", attachments: [] });
  await waitFor(() => host.sessions.get(child.id).status === "waiting_permission", { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 200));
  expect(notes(host, own.id).filter((m) => m.includes(OLD_MAC_LINE))).toEqual([]);
}, 40_000);

const waiting = (app: App, id: string) => app.sessions.get(id).status === "waiting_permission";
const startChild = async (host: App, parentId: string, title: string) => {
  const child = host.sessions.create({ spaceId: host.sessions.get(parentId).spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title, dispatchedBy: { sessionId: parentId, kind: "agent_run" } }).session;
  await host.sessions.send(child.id, { text: "CHILDPERM", attachments: [] });
  await waitFor(() => waiting(host, child.id), { timeout: 10_000 });
  return child;
};

it("Stop on the lead reaches each sub-agent under it on the computer, one this Mac never adopted and its own sub-agent too", async () => {
  const { host, mac, c, lead, remoteLead } = await rig();
  // This Mac is told of no sub-agent, so none is adopted before the Stop.
  host.rpc.register("sessions.children", z.unknown(), async () => ({ sessions: [] }));
  await waitFor(() => host.rpc.clientCount === 0, { timeout: 10_000 });
  const child = await startChild(host, remoteLead, "Started while away");
  const grandchild = await startChild(host, child.id, "Its own sub-agent");

  await c.call("sessions.send", { id: lead, text: "hello" });
  await waitFor(() => mac.sessions.get(lead).status === "idle" && host.sessions.get(remoteLead).status === "idle", { timeout: 10_000 });
  expect(childOn(mac, lead)).toBeUndefined();

  await c.call("sessions.interrupt", { id: lead });
  await waitFor(() => !waiting(host, child.id) && !waiting(host, grandchild.id), { timeout: 10_000 });
}, 40_000);

it("Stop all from the Mac stops the sub-agents on the computer and leaves the lead waiting on them at work", async () => {
  const { host, mac, c, lead, remoteLead } = await rig();
  await c.call("sessions.send", { id: lead, text: "run-perm" });
  await waitFor(() => askingOn(mac, lead), { timeout: 15_000 });
  const remoteChild = childOn(host, remoteLead)!;

  await c.call("sessions.interrupt", { id: lead, subAgents: "only" });
  await waitFor(() => !waiting(host, remoteChild.id), { timeout: 10_000 });
  // agent_run hands back the stopped sub-agent and the lead's turn ends on its own, never interrupted.
  await waitFor(() => host.sessions.get(remoteLead).status === "idle", { timeout: 10_000 });
  expect(eventsOf(host, remoteLead).filter((e) => e.type === "status" && e.payload.interrupted)).toEqual([]);
}, 40_000);

it("a Stop pressed while the link is down waits, and stops the sub-agents once the computer is back", async () => {
  const { host, mac, c, lead, remoteLead, wire } = await rig({ wire: true });
  await c.call("sessions.send", { id: lead, text: "start-perm" });
  await waitFor(() => childOn(mac, lead)?.status === "waiting_permission", { timeout: 15_000 });
  await waitFor(() => mac.sessions.get(lead).status === "idle", { timeout: 10_000 });
  const remoteChild = childOn(host, remoteLead)!;
  const grandchild = await startChild(host, remoteChild.id, "Its own sub-agent");

  await wire.down();
  await c.call("sessions.interrupt", { id: lead });
  const held = () => (mac.db.prepare("SELECT method FROM host_outbox").all() as { method: string }[]).map((r) => r.method);
  expect(held()).toEqual(["sessions.interrupt"]);
  await new Promise((r) => setTimeout(r, 300));
  expect(waiting(host, remoteChild.id) && waiting(host, grandchild.id)).toBe(true);

  await wire.up();
  await waitFor(() => held().length === 0 && !waiting(host, remoteChild.id) && !waiting(host, grandchild.id), { timeout: 15_000 });
}, 40_000);

it("a Stop held while the link is down stops only the sub-agents at work when it was pressed, not one started since", async () => {
  const { host, c, lead, remoteLead, wire } = await rig({ wire: true });
  const before = await startChild(host, remoteLead, "At work at the press");

  await wire.down();
  await c.call("sessions.interrupt", { id: lead });
  await new Promise((r) => setTimeout(r, 300));
  // The lead there wakes while the link is down and starts another.
  const since = await startChild(host, remoteLead, "Started since");

  await wire.up();
  await waitFor(() => !waiting(host, before.id), { timeout: 15_000 });
  await new Promise((r) => setTimeout(r, 300));
  expect(waiting(host, since.id)).toBe(true);
}, 40_000);

it("connecting adopts only the sub-agents still at work: one that has ended gets no row and no Library item", async () => {
  const { host, mac, c, lead, remoteLead } = await rig();
  await waitFor(() => host.rpc.clientCount === 0, { timeout: 10_000 });
  const spaceId = host.sessions.get(remoteLead).spaceId;
  for (const title of ["Ended one", "Ended two", "Ended three"]) {
    const done = host.sessions.create({ spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title, dispatchedBy: { sessionId: remoteLead, kind: "agent_run" } }).session;
    host.db.prepare("UPDATE sessions SET status = 'ended' WHERE id = ?").run(done.id);
  }
  await startChild(host, remoteLead, "Still at work");

  await c.call("sessions.send", { id: lead, text: "hello" });
  await waitFor(() => childOn(mac, lead)?.status === "waiting_permission", { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 300));
  expect(mac.sessions.listAll().filter((s) => s.dispatchedBy?.sessionId === lead).map((s) => s.title)).toEqual(["Still at work"]);
  const library = (mac.db.prepare("SELECT title FROM items WHERE kind = 'session'").all() as { title: string }[]).map((r) => r.title);
  expect(library.filter((t) => t.startsWith("Ended"))).toEqual([]);
  expect(library).toContain("Still at work");
}, 40_000);

it("on the computer, a Stop for the sub-agents alone leaves the lead's own turn, and a sub-agent the person started, at work", async () => {
  const { host } = await computer();
  const profile = await host.rpc.call("profiles.create", { name: "W" }) as { id: string };
  const space = await host.rpc.call("spaces.create", { profileId: profile.id, name: "Own" }) as { id: string };
  const lead = host.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title: "Lead" }).session;
  await host.sessions.send(lead.id, { text: "CHILDPERM", attachments: [] });
  await waitFor(() => waiting(host, lead.id), { timeout: 10_000 });
  const agents = await startChild(host, lead.id, "The agent's");
  const started = await host.agentRuns.startChild({ sessionId: lead.id, spaceId: space.id }, { goal: "CHILDPERM list the files", title: "The person's" }, { byPerson: true });
  if (!started.ok) throw new Error(started.message);
  await waitFor(() => waiting(host, started.childId), { timeout: 10_000 });

  await host.sessions.interrupt(lead.id, { subAgents: "only" });
  await waitFor(() => !waiting(host, agents.id), { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 300));
  expect(waiting(host, lead.id)).toBe(true);
  expect(waiting(host, started.childId)).toBe(true);
}, 40_000);

for (const subAgents of ["too", "only"] as const) {
  it(`on the computer, a Stop for the sub-agents ${subAgents === "too" ? "and the lead" : "alone"} leaves a sub-agent the person is chatting with at work`, async () => {
    const { host } = await computer();
    const profile = await host.rpc.call("profiles.create", { name: "W" }) as { id: string };
    const space = await host.rpc.call("spaces.create", { profileId: profile.id, name: "Own" }) as { id: string };
    const lead = host.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: null, title: "Lead" }).session;
    const agents = await startChild(host, lead.id, "The agent's");
    // The lead's work for this one is done, and then the person opens it and chats with it.
    const chat = await startChild(host, lead.id, "Finished, then the person's");
    host.sessions.respondPermission(chat.id, cardOf(host, chat.id)!.payload.requestId, "allow");
    await waitFor(() => host.sessions.get(chat.id).status === "idle", { timeout: 10_000 });
    await host.sessions.send(chat.id, { text: "CHILDPERM", attachments: [], byPerson: true });
    await waitFor(() => waiting(host, chat.id), { timeout: 10_000 });

    await host.sessions.interrupt(lead.id, { subAgents });
    await waitFor(() => !waiting(host, agents.id), { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 300));
    expect(waiting(host, chat.id)).toBe(true);
  }, 40_000);
}

it("the Mac's Agents tab says what a child there was asked, where it stands and how it ended, as the computer's does", async () => {
  const { host, mac, c, lead, remoteLead } = await rig();
  const changed: { sessionId: string; running: { sessionId: string }[]; childId?: string }[] = [];
  mac.rpc.onBroadcast((event, payload) => { if (event === "delegation.changed") changed.push(payload as (typeof changed)[number]); });
  await c.call("sessions.send", { id: lead, text: "start-perm" });
  await waitFor(() => askingOn(mac, lead), { timeout: 15_000 });
  const child = childOn(mac, lead)!;

  // Adopting it is announced as a local child's start is, so the lead's tab and row read it.
  await waitFor(() => changed.some((p) => p.sessionId === lead && p.childId === child.id), { timeout: 5_000 });
  const listed = async () => (await c.call<{ children: DelegatedChild[] }>("delegation.children", { sessionId: lead })).children;
  const waiting = (await listed())[0]!;
  expect(waiting).toMatchObject({ session: { id: child.id }, goal: "CHILDPERM list the files", outcome: null, settledAt: null });
  expect(waiting.budgetMs).toBeGreaterThan(0);
  expect(waiting.working).not.toBeNull();
  await waitFor(async () => (await c.call<{ running: { sessionId: string }[] }>("delegation.running", { sessionId: lead })).running.some((r) => r.sessionId === child.id), { timeout: 5_000 });

  const card = cardOf(mac, child.id)!;
  await c.call("sessions.respondPermission", { id: child.id, requestId: card.payload.requestId, decision: "allow" });
  await waitFor(async () => (await listed())[0]?.outcome === "done", { timeout: 10_000 });
  const done = (await listed())[0]!;
  expect(done.settledAt).not.toBeNull();
  expect(done.report).toBe("FINAL: listed");
  const { child: one } = await c.call<{ child: DelegatedChild | null }>("delegation.child", { sessionId: lead, childId: child.id });
  expect(one?.outcome).toBe("done");
  expect(changed.some((p) => p.sessionId === lead && p.childId === child.id && p.running.length === 0)).toBe(true);
  expect((await c.call<{ running: unknown[] }>("delegation.running", { sessionId: lead })).running).toEqual([]);
}, 40_000);
