import { afterEach, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { connect as connectTcp, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { DEFAULT_CLOUD_HOST_SPECS, newId, sessionEvent, type Session, type StoredSessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { connect } from "../ctl/client";
import { runCtl } from "../ctl/commands";
import { waitFor } from "../test-utils";
import { SPOKEN_NOTE } from "../sessions/service";
import { TokenFile } from "./tokens";

const apps: App[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close().catch(() => {}); });

const HOST_SCRIPT = [
  // A lead whose sub-agent puts work on the clock. Ahead of "go", which a delegated agent's prompt
  // ("Accomplish this goal") would match first.
  { on: "[delegate]", emit: [{ kind: "call" as const, tool: "realm-agent__agent_start", input: { goal: "[sub-schedule] the review", constraints: { agentKind: "fake" } } }] },
  { on: "[sub-schedule]", emit: [{ kind: "call" as const, tool: "realm-schedule__schedule_create", input: { title: "Weekly review", goal: "Write the status update.", cron: "0 9 * * 1" } }] },
  { on: "go", emit: [{ kind: "text" as const, text: "ran on the host" }, { kind: "tool" as const, name: "Bash", input: { command: "ls" }, needsPermission: true, result: "listed" }] },
  // Long enough a turn that the test can read whose turn it is while it runs: a closed turn is no one's.
  { on: "[relay]", emit: [{ kind: "echo" as const }, { kind: "text" as const, text: "still working on it", paceMs: 60 }] },
  // An agent that puts work on the clock on the computer it runs on.
  { on: "[schedule]", emit: [{ kind: "call" as const, tool: "realm-schedule__schedule_create", input: { title: "Weekly review", goal: "Write the status update.", cron: "0 9 * * 1" } }] },
  // A job left running after the turn, whose end starts a turn by itself that asks before it runs a command.
  { on: "[later]", emit: [
    { kind: "background" as const, description: "Run the tests", runMs: 1_000, after: [{ kind: "tool" as const, name: "Bash", input: { command: "ls" }, needsPermission: true, result: "listed" }] },
    { kind: "text" as const, text: "running them in the background" },
  ] },
];

/** The other computer: a realm-server on its own home with a remote listener, as `realm serve --listen` boots one. */
async function bootHost(home: string) {
  const app = await createApp({ home, port: 0, token: "daemon-token", adapters: { fake: new FakeAdapter({ script: HOST_SCRIPT }) }, access: { listen: { host: "127.0.0.1", port: 0, tls: null, allowPlaintext: true }, sweepMs: 50 } });
  apps.push(app);
  return app;
}

async function tokenOn(home: string, app: App): Promise<string> {
  writeFileSync(join(home, "daemon.json"), JSON.stringify({ port: app.port, token: "daemon-token" }));
  const out: string[] = [];
  expect(await runCtl(["token", "create", "mac", "--json", "--home", home], { out: (s) => out.push(s), err: () => {}, env: {}, cwd: "/", connect, serve: async () => {} })).toBe(0);
  return JSON.parse(out[0]!).token;
}

function recordHost(mac: App, id: string, port: number): void {
  mac.db.prepare(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, endpoint_json, last_state, created_at, updated_at)
    VALUES (?, 'gcp', 'realm-test', 'us-central1', ?, ?, 'running', 1, 1)
    ON CONFLICT(id) DO UPDATE SET endpoint_json = excluded.endpoint_json`)
    .run(id, JSON.stringify(DEFAULT_CLOUD_HOST_SPECS.gcp), JSON.stringify({ kind: "tailnet", hostname: "127.0.0.1", port }));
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

/** A link to the other home that drops its connections as it shuts, and holds every one made while it
 *  is shut until it opens. */
async function gate(to: number) {
  let shut = true;
  const waiting: Socket[] = [];
  const sockets = new Set<Socket>();
  const pass = (a: Socket) => {
    const b = connectTcp(to, "127.0.0.1");
    for (const s of [a, b]) { sockets.add(s); s.on("error", () => {}); s.on("close", () => { a.destroy(); b.destroy(); sockets.delete(s); }); }
    a.pipe(b); b.pipe(a);
  };
  const server = createServer((a) => { if (shut) { a.pause(); a.on("error", () => {}); waiting.push(a); } else pass(a); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return {
    port: (server.address() as AddressInfo).port,
    held: () => waiting.length,
    open: () => { shut = false; for (const a of waiting.splice(0)) { pass(a); a.resume(); } },
    shut: () => { shut = true; for (const s of sockets) s.destroy(); },
    close: () => new Promise<void>((resolve) => { for (const s of [...sockets, ...waiting]) s.destroy(); server.close(() => resolve()); }),
  };
}

const texts = (events: StoredSessionEvent[]) => events.filter((e) => e.event.type === "user_message").map((e) => (e.event.payload as { text: string }).text);

it("runs a hosted session on the other home and mirrors its events back, resuming after the host restarts", async () => {
  const hostHome = tempDir("realm-host-");
  let host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);

  const macHome = tempDir("realm-mac-");
  // The Mac's own fake would echo; a turn that ran here instead of on the host would show it.
  const bootMac = async () => {
    const app = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) } });
    apps.push(app);
    writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: app.port, token: "mac-token" }));
    return app;
  };
  let mac = await bootMac();
  recordHost(mac, "host1", host.access!.port);
  new TokenFile(macHome).set("host1", token);
  let c = await connect({ kind: "home", home: macHome });
  try {
    const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
    const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "Cloud space" });
    const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: "host1" });
    expect((await c.call<{ hosts: { id: string; available: boolean }[] }>("hosts.list")).hosts.find((h) => h.id === "host1")?.available).toBe(true);

    await c.call("sessions.send", { id: session.id, text: "go" });
    const macEvents = () => mac.sessions.events(session.id, 0, 1000);
    await waitFor(() => macEvents().some((e) => e.event.type === "permission_request"), { timeout: 10_000 });
    expect(JSON.stringify(macEvents())).toContain("ran on the host");

    // The real session is on the host, in a space named for the Mac's.
    const link = mac.db.prepare("SELECT * FROM host_sessions WHERE session_id = ?").get(session.id) as { remote_session_id: string };
    const remoteId = link.remote_session_id;
    expect(host.sessions.get(remoteId).agentKind).toBe("fake");
    expect(texts(host.sessions.events(remoteId, 0, 1000))).toEqual(["go"]);

    // The Mac quits mid-turn. On the next boot the card is still open, not denied as a dead turn's is,
    // because the host still has the turn.
    c.close();
    await mac.close();
    apps.splice(apps.indexOf(mac), 1);
    mac = await bootMac();
    c = await connect({ kind: "home", home: macHome });
    expect(mac.sessions.get(session.id).status).toBe("waiting_permission");
    expect(macEvents().some((e) => e.event.type === "permission_response")).toBe(false);

    // The card is answered on the Mac and reaches the host's agent.
    const request = macEvents().find((e) => e.event.type === "permission_request")!.event.payload as { requestId: string };
    await c.call("sessions.respondPermission", { id: session.id, requestId: request.requestId, decision: "allow" });
    await waitFor(() => JSON.stringify(macEvents()).includes("listed") && mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
    expect(texts(macEvents())).toEqual(["go"]);

    // The host goes away, records an event while the Mac cannot hear it, and comes back on a new port.
    await host.close();
    apps.splice(apps.indexOf(host), 1);
    host = await bootHost(hostHome);
    host.sessions.emitExternal(remoteId, sessionEvent("error", { message: "said while the Mac was away" }));
    recordHost(mac, "host1", host.access!.port);

    await c.call("sessions.send", { id: session.id, text: "go again" });
    await waitFor(() => texts(macEvents()).length === 2 && JSON.stringify(macEvents()).includes("said while the Mac was away"), { timeout: 10_000 });
    await waitFor(() => macEvents().filter((e) => e.event.type === "permission_request").length === 2, { timeout: 10_000 });
    expect(texts(macEvents())).toEqual(["go", "go again"]);
    // Every persisted event on the host is on the Mac once, in the host's order.
    const kinds = (events: StoredSessionEvent[]) => events.map((e) => e.event.type);
    expect(kinds(macEvents())).toEqual(kinds(host.sessions.events(remoteId, 0, 1000)));

    // Messages that are not the person's must not arrive on the host as the person's: they would start
    // a person turn there that the Mac never gave. Only an agent's window drive tells the host's agent it
    // was typed into the prompter; a schedule's run or a delegation brief Realm wrote must not.
    const second = macEvents().filter((e) => e.event.type === "permission_request").at(-1)!.event.payload as { requestId: string };
    await c.call("sessions.respondPermission", { id: session.id, requestId: second.requestId, decision: "allow" });
    await waitFor(() => mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
    const onHost = (text: string) => {
      const events = host.sessions.events(remoteId, 0, 1000).map((e) => e.event);
      const message = events.flatMap((e) => (e.type === "user_message" && e.payload.text === text ? [e.payload] : []))[0];
      const echo = events.flatMap((e) => (e.type === "assistant_text" && String((e.payload as { text?: string }).text ?? "").startsWith(`echo: ${text}`) ? [String((e.payload as { text: string }).text)] : []))[0];
      return message && echo ? { message, echo } : undefined;
    };
    /** Send from the Mac, and read on the host, while its turn runs, whether that turn is the person's. */
    const relay = async (text: string, msg: Partial<Parameters<typeof mac.sessions.send>[1]>) => {
      text = `[relay] ${text}`;
      await mac.sessions.send(session.id, { text, attachments: [], ...msg });
      let person: boolean | undefined;
      await waitFor(() => {
        if (onHost(text) === undefined || host.sessions.get(remoteId).status !== "running") return false;
        person = host.sessions.personStartedTurn(remoteId);
        return true;
      }, { timeout: 10_000 });
      await waitFor(() => host.sessions.get(remoteId).status === "idle", { timeout: 10_000 });
      return { ...onHost(text)!, person: person! };
    };
    const windowNote = "typed it into this session's prompter while driving Realm's window";

    const scheduled = await relay("the nightly check", { scheduled: { task: "Nightly", note: "" } });
    expect(scheduled.person).toBe(false);
    expect(scheduled.message.scheduled?.task).toBe("Nightly");
    expect(scheduled.message.from).toBeUndefined();
    expect(scheduled.echo).not.toContain(windowNote);

    const brief = await relay("a delegation brief", {});
    expect(brief.person).toBe(false);
    expect(brief.message.from).toBeUndefined();
    expect(brief.echo).not.toContain(windowNote);

    const peer = await relay("another session's note", { from: { sessionId: profile.id, title: "Planner" } });
    expect(peer.person).toBe(false);
    expect(peer.message.from).toEqual({ sessionId: profile.id, title: "Planner" });
    expect(peer.echo).not.toContain(windowNote);

    const driven = await relay("typed by a driving agent", { from: { sessionId: profile.id, title: "Driver" }, windowDrive: true });
    expect(driven.person).toBe(false);
    expect(driven.message.from).toEqual({ sessionId: profile.id, title: "Driver" });
    expect(driven.echo).toContain(`"Driver", ${windowNote}`);

    // Said in voice mode on the Mac, it is marked there too, and that agent is told it will be heard.
    const spoken = await relay("said out loud", { byPerson: true, spoken: true });
    expect(spoken.person).toBe(true);
    expect(spoken.message.spoken).toBe(true);
    expect(spoken.echo).toContain(SPOKEN_NOTE);

    // And the person's own message is still the person's over there.
    expect((await relay("the person's own", { byPerson: true })).person).toBe(true);

    // The Mac's mirror, where the person reads it, draws each by who wrote it: the session by name,
    // the run by its task. Waiting for it also lets the mirror settle before the homes close.
    await waitFor(() => macEvents().length === host.sessions.events(remoteId, 0, 1000).length, { timeout: 10_000 });
    const mirrored = (text: string) => macEvents().map((e) => e.event)
      .flatMap((e) => (e.type === "user_message" && e.payload.text === `[relay] ${text}` ? [e.payload] : []))[0]!;
    expect(mirrored("typed by a driving agent").from).toEqual({ sessionId: profile.id, title: "Driver" });
    expect(mirrored("the nightly check").scheduled?.task).toBe("Nightly");
  } finally {
    c.close();
  }
}, 30_000);

it("holds a permission answer and a message while the link is down, and sends each once when it is back", async () => {
  const hostHome = tempDir("realm-host-");
  const host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);
  const macHome = tempDir("realm-mac-");
  const mac = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) } });
  apps.push(mac);
  writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: mac.port, token: "mac-token" }));
  const wire = link(host.access!.port);
  recordHost(mac, "host1", await wire.up());
  new TokenFile(macHome).set("host1", token);
  const c = await connect({ kind: "home", home: macHome });
  try {
    const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
    const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "Cloud space" });
    const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: "host1" });
    await c.call("sessions.send", { id: session.id, text: "go" });
    const macEvents = () => mac.sessions.events(session.id, 0, 1000);
    await waitFor(() => macEvents().some((e) => e.event.type === "permission_request"), { timeout: 10_000 });
    const remoteId = (mac.db.prepare("SELECT remote_session_id FROM host_sessions WHERE session_id = ?").get(session.id) as { remote_session_id: string }).remote_session_id;

    await wire.down();
    const request = macEvents().find((e) => e.event.type === "permission_request")!.event.payload as { requestId: string };
    // Both return at once, and wait on this Mac.
    await c.call("sessions.respondPermission", { id: session.id, requestId: request.requestId, decision: "allow" });
    await c.call("sessions.send", { id: session.id, text: "said while away" });
    const held = () => (mac.db.prepare("SELECT method FROM host_outbox ORDER BY created_at").all() as { method: string }[]).map((r) => r.method);
    expect(held()).toEqual(["sessions.respondPermission", "sessions.send"]);
    expect(host.sessions.get(remoteId).status).toBe("waiting_permission");

    await wire.up();
    await waitFor(() => held().length === 0 && JSON.stringify(macEvents()).includes("listed"), { timeout: 15_000 });
    await waitFor(() => texts(host.sessions.events(remoteId, 0, 1000)).length === 2, { timeout: 10_000 });
    expect(texts(host.sessions.events(remoteId, 0, 1000))).toEqual(["go", "said while away"]);
    expect(host.sessions.events(remoteId, 0, 1000).filter((e) => e.event.type === "permission_response")).toHaveLength(1);
    // The Mac has both replies, so the host forgets both ids; only the ones that name what attach made stay.
    await waitFor(() => (host.db.prepare("SELECT COUNT(*) AS n FROM host_deliveries WHERE method NOT IN ('profiles.create', 'spaces.create', 'sessions.create')").get() as { n: number }).n === 0, { timeout: 10_000 });
    expect((host.db.prepare("SELECT delivery_id FROM host_deliveries ORDER BY delivery_id").all() as { delivery_id: string }[]).map((r) => r.delivery_id))
      .toEqual([`session:${session.id}`, `space:${space.id}`]);
    await waitFor(() => mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
  } finally {
    c.close();
    await wire.down();
  }
}, 30_000);

it("acts once on a call a Mac sends again, keeps its id until the Mac confirms, and forgets a revoked Mac's", async () => {
  const hostHome = tempDir("realm-host-");
  const host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);
  const c = await connect({ kind: "url", url: `ws://127.0.0.1:${host.access!.port}`, token, ca: null, allowPlaintext: false });
  const ids = () => (host.db.prepare("SELECT delivery_id FROM host_deliveries ORDER BY delivery_id").all() as { delivery_id: string }[]).map((r) => r.delivery_id);
  try {
    const profile = await c.call<{ id: string }>("profiles.create", { name: "Realm", deliveryId: "profile:mac" });
    expect(await c.call("profiles.create", { name: "Realm", deliveryId: "profile:mac" })).toEqual(profile);
    const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "S", deliveryId: "space:s1" });
    expect(await c.call("spaces.create", { profileId: profile.id, name: "S", deliveryId: "space:s1" })).toEqual(space);

    // The reply to sessions.create was lost, so the Mac asks again with the same id: still one session.
    const made = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", deliveryId: "session:local-1" });
    const again = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", deliveryId: "session:local-1" });
    expect(again.session.id).toBe(made.session.id);
    expect(host.sessions.list(space.id).map((s) => s.id)).toEqual([made.session.id]);

    // A send delivered once and sent again does nothing the second time, and answers as the first did.
    const deliveryId = newId();
    const first = await c.call("sessions.send", { id: made.session.id, text: "go", deliveryId });
    expect(await c.call("sessions.send", { id: made.session.id, text: "go", deliveryId })).toEqual(first);
    await waitFor(() => host.sessions.get(made.session.id).status === "waiting_permission", { timeout: 10_000 });
    expect(texts(host.sessions.events(made.session.id, 0, 1000))).toEqual(["go"]);

    // Kept until the Mac says it has the reply.
    expect(ids()).toContain(deliveryId);
    await c.call("deliveries.confirm", { ids: [deliveryId] });
    expect(ids()).toEqual(["profile:mac", "session:local-1", "space:s1"]);

    // The Mac is removed: its token is revoked there, and every id it left goes with it.
    expect(await runCtl(["token", "revoke", "mac", "--home", hostHome], { out: () => {}, err: () => {}, env: {}, cwd: "/", connect, serve: async () => {} })).toBe(0);
    await waitFor(() => ids().length === 0, { timeout: 5_000 });
  } finally {
    c.close();
  }
}, 30_000);

it("runs an untouched session on the computer and project picked for it, and keeps it there once it has run", async () => {
  const hostHome = tempDir("realm-host-");
  const host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);
  const hostId = newId();
  const macHome = tempDir("realm-mac-");
  const mac = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) } });
  apps.push(mac);
  writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: mac.port, token: "mac-token" }));
  recordHost(mac, hostId, host.access!.port);
  new TokenFile(macHome).set(hostId, token);

  // A project the computer already has, made there as its own app would.
  const there = await connect({ kind: "url", url: `ws://127.0.0.1:${host.access!.port}`, token, ca: null, allowPlaintext: true });
  const root = tempDir("realm-host-project-");
  const hostSpace = await there.call<{ id: string }>("spaces.create", { profileId: (await there.call<{ id: string }>("profiles.create", { name: "Lab" })).id, name: "Lab" });
  const made = await there.call<{ id: string }>("projects.create", { spaceId: hostSpace.id, name: "web-app", rootPath: root });
  there.close();

  const c = await connect({ kind: "home", home: macHome });
  try {
    const space = await c.call<{ id: string }>("spaces.create", { profileId: (await c.call<{ id: string }>("profiles.create", { name: "W" })).id, name: "Cloud space" });
    const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake" });
    expect(await c.call("computers.version", { id: hostId })).toMatchObject({ fit: "same" });
    const { projects } = await c.call<{ projects: { id: string; path: string }[] }>("computers.projects", { id: hostId });
    expect(projects).toEqual([{ id: made.id, name: "web-app", path: root, environmentId: null }]);
    await expect(c.call("sessions.setHost", { id: session.id, host: newId(), project: null })).rejects.toMatchObject({ code: "HOST_UNAVAILABLE" });

    const moved = await c.call<Session>("sessions.setHost", { id: session.id, host: hostId, project: projects[0] });
    expect(moved).toMatchObject({ host: hostId, hostProject: projects[0] });
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => JSON.stringify(mac.sessions.events(session.id, 0, 1000)).includes("ran on the host"), { timeout: 10_000 });
    const remoteId = (mac.db.prepare("SELECT remote_session_id FROM host_sessions WHERE session_id = ?").get(session.id) as { remote_session_id: string }).remote_session_id;
    expect(host.sessions.get(remoteId)).toMatchObject({ projectId: made.id, cwd: root });

    await expect(c.call("sessions.setHost", { id: session.id, host: "local", project: null })).rejects.toMatchObject({ code: "SESSION_STARTED" });
    // One made on the computer as it was created is made again there once a project is picked for it.
    const other = (await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: hostId })).session;
    await mac.sessions.warm(other.id);
    await c.call("sessions.setHost", { id: other.id, host: hostId, project: projects[0] });
    expect(mac.db.prepare("SELECT 1 FROM host_sessions WHERE session_id = ?").get(other.id)).toBeUndefined();
    // Back on this Mac, an untouched session keeps no project from the computer it left.
    const third = (await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake" })).session;
    await c.call("sessions.setHost", { id: third.id, host: hostId, project: projects[0] });
    expect(await c.call("sessions.setHost", { id: third.id, host: "local", project: projects[0] })).toMatchObject({ host: "local", hostProject: null });
  } finally {
    c.close();
  }
});

it("keeps a session on its computer while it is being made there, and takes a first message that never reached it along when it moves", async () => {
  const hostHome = tempDir("realm-host-");
  const host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);
  const macHome = tempDir("realm-mac-");
  const mac = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) } });
  apps.push(mac);
  writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: mac.port, token: "mac-token" }));
  const held = await gate(host.access!.port);
  const [lab, other] = [newId(), newId()];
  recordHost(mac, lab, held.port);
  recordHost(mac, other, host.access!.port);
  new TokenFile(macHome).set(lab, token);
  new TokenFile(macHome).set(other, token);
  const remoteOf = (id: string) => mac.db.prepare("SELECT host_id, remote_session_id FROM host_sessions WHERE session_id = ?").get(id) as { host_id: string; remote_session_id: string } | undefined;
  const outboxOf = (id: string) => mac.db.prepare("SELECT COUNT(*) AS n FROM host_outbox WHERE session_id = ?").get(id) as { n: number };

  const c = await connect({ kind: "home", home: macHome });
  try {
    const space = await c.call<{ id: string }>("spaces.create", { profileId: (await c.call<{ id: string }>("profiles.create", { name: "W" })).id, name: "Cloud space" });

    // Made on the lab computer as it is created: the chip holds while the link to it is held.
    const made = (await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: lab })).session;
    await waitFor(() => held.held() > 0);
    for (const to of [other, "local"]) {
      await expect(c.call("sessions.setHost", { id: made.id, host: to, project: null })).rejects.toMatchObject({ code: "SESSION_STARTED" });
    }
    held.open();
    await mac.sessions.warm(made.id);
    expect(remoteOf(made.id)?.host_id).toBe(lab);
    expect(mac.sessions.get(made.id).host).toBe(lab);
    // Once made there with nothing sent, it can move, and lets go of what it had on the lab computer.
    expect(await c.call("sessions.setHost", { id: made.id, host: other, project: null })).toMatchObject({ host: other });
    expect(remoteOf(made.id)).toBeUndefined();

    // Made on the lab computer, then the link drops before its first message goes: moving it back to
    // this Mac takes the message along and sends it here, and the lab computer, once back, gets none of it.
    const sent = (await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake" })).session;
    await c.call("sessions.setHost", { id: sent.id, host: lab, project: null });
    await mac.sessions.warm(sent.id);
    const there = remoteOf(sent.id)!.remote_session_id;
    held.shut();
    await c.call("sessions.send", { id: sent.id, text: "go" });
    await waitFor(() => held.held() > 0);
    expect(outboxOf(sent.id).n).toBe(1);
    expect(await c.call("sessions.setHost", { id: sent.id, host: "local", project: null })).toMatchObject({ host: "local" });
    expect(outboxOf(sent.id).n).toBe(0);
    expect(remoteOf(sent.id)).toBeUndefined();
    await waitFor(() => texts(mac.sessions.events(sent.id, 0, 1000)).includes("go"));
    held.open();
    await new Promise((r) => setTimeout(r, 1_000));
    expect(texts(host.sessions.events(there, 0, 1000))).toEqual([]);
    expect(JSON.stringify(mac.sessions.events(sent.id, 0, 1000))).not.toContain("ran on the host");
  } finally {
    c.close();
    await held.close();
  }
}, 30_000);

it("lets the computer's link go once the turn is over, and reading its status does not dial it again", async () => {
  const hostHome = tempDir("realm-host-");
  const host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);
  const macHome = tempDir("realm-mac-");
  const mac = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) }, hostLinkIdleMs: 100 });
  apps.push(mac);
  writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: mac.port, token: "mac-token" }));
  const hostId = newId();
  recordHost(mac, hostId, host.access!.port);
  new TokenFile(macHome).set(hostId, token);
  // Every client the computer sees from here on, as its idle stop counts them.
  let most = 0;
  host.rpc.onClients(() => { most = Math.max(most, host.rpc.clientCount); });
  const c = await connect({ kind: "home", home: macHome });
  try {
    const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
    const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "Cloud space" });
    const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: hostId });
    const macEvents = () => mac.sessions.events(session.id, 0, 1000);
    const echoes = () => macEvents().filter((e) => e.event.type === "assistant_text" && String((e.event.payload as { text?: string }).text).startsWith("echo:")).length;

    await c.call("sessions.send", { id: session.id, text: "[relay] one" });
    await waitFor(() => echoes() === 1 && mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
    expect(most).toBeGreaterThan(0);
    await waitFor(() => host.rpc.clientCount === 0, { timeout: 5_000 });

    // What the Computers page, the machine chip and the Edit window read, again and again.
    most = 0;
    for (let i = 0; i < 3; i++) {
      await c.call("hosts.list");
      await c.call("computers.drivers");
      await c.call("computers.setup.get", { id: hostId });
      await c.call("cloud.status");
      await c.call("computers.state", { id: hostId }).catch(() => {});
      await c.call("sessions.get", { id: session.id }).catch(() => {});
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(most).toBe(0);

    // The next message dials again, goes once, and the link is let go after it.
    await c.call("sessions.send", { id: session.id, text: "[relay] two" });
    await waitFor(() => echoes() === 2 && mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
    expect(texts(macEvents())).toEqual(["[relay] one", "[relay] two"]);
    await waitFor(() => host.rpc.clientCount === 0, { timeout: 5_000 });
  } finally {
    c.close();
  }
}, 30_000);

it("keeps the computer's link while a job the agent left running there can start a turn, and shows that turn's card", async () => {
  const hostHome = tempDir("realm-host-");
  const host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);
  const macHome = tempDir("realm-mac-");
  const mac = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) }, hostLinkIdleMs: 100 });
  apps.push(mac);
  writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: mac.port, token: "mac-token" }));
  const hostId = newId();
  recordHost(mac, hostId, host.access!.port);
  new TokenFile(macHome).set(hostId, token);
  const c = await connect({ kind: "home", home: macHome });
  try {
    const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
    const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "Cloud space" });
    const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: hostId });
    const cards = () => mac.sessions.events(session.id, 0, 1000).filter((e) => e.event.type === "permission_request");

    await c.call("sessions.send", { id: session.id, text: "[later] run the tests" });
    // The card comes from a turn nobody sent, long after the one that started the job went idle.
    await waitFor(() => cards().length === 1 && mac.sessions.get(session.id).status === "waiting_permission", { timeout: 10_000 });
    expect(host.rpc.clientCount).toBeGreaterThan(0);

    const { requestId } = cards()[0]!.event.payload as { requestId: string };
    await c.call("sessions.respondPermission", { id: session.id, requestId, decision: "allow" });
    await waitFor(() => mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
    await waitFor(() => host.rpc.clientCount === 0, { timeout: 5_000 });
  } finally {
    c.close();
  }
}, 30_000);

it("refuses a schedule from a session the Mac made on the computer, across a restart, and makes one for a session made on the computer itself", async () => {
  const hostHome = tempDir("realm-host-");
  let host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);
  const macHome = tempDir("realm-mac-");
  const mac = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) } });
  apps.push(mac);
  writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: mac.port, token: "mac-token" }));
  recordHost(mac, "host1", host.access!.port);
  new TokenFile(macHome).set("host1", token);
  const c = await connect({ kind: "home", home: macHome });
  const results = (events: StoredSessionEvent[]) => events.filter((e) => e.event.type === "tool_result").map((e) => e.event.payload as { content: string; isError: boolean });
  const hostSchedules = () => host.db.prepare("SELECT title FROM schedules").all() as { title: string }[];
  try {
    const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
    const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "Cloud space" });
    const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: "host1" });
    const macEvents = () => mac.sessions.events(session.id, 0, 1000);

    await c.call("sessions.send", { id: session.id, text: "[schedule]" });
    await waitFor(() => results(macEvents()).length === 1 && mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
    expect(results(macEvents())[0]).toMatchObject({ isError: true });
    expect(results(macEvents())[0]!.content).toContain("Ask for it in a session on your Mac instead");
    expect(hostSchedules()).toEqual([]);

    // The computer restarts: the mark is on its session's row, not in its memory.
    await host.close();
    apps.splice(apps.indexOf(host), 1);
    host = await bootHost(hostHome);
    recordHost(mac, "host1", host.access!.port);
    await c.call("sessions.send", { id: session.id, text: "[schedule]" });
    await waitFor(() => results(macEvents()).length === 2 && mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
    expect(results(macEvents())[1]).toMatchObject({ isError: true });
    expect(hostSchedules()).toEqual([]);

    // Someone using the computer's own Realm is not refused.
    writeFileSync(join(hostHome, "daemon.json"), JSON.stringify({ port: host.port, token: "daemon-token" }));
    const own = await connect({ kind: "home", home: hostHome });
    try {
      const hostSpace = (await own.call<{ id: string }[]>("spaces.list"))[0]!;
      const { session: local } = await own.call<{ session: Session }>("sessions.create", { spaceId: hostSpace.id, agentKind: "fake" });
      await own.call("sessions.send", { id: local.id, text: "[schedule]" });
      await waitFor(() => results(host.sessions.events(local.id, 0, 1000)).length === 1, { timeout: 10_000 });
      expect(results(host.sessions.events(local.id, 0, 1000))[0]).toMatchObject({ isError: false });
      expect(hostSchedules()).toEqual([{ title: "Weekly review" }]);
    } finally {
      own.close();
    }
  } finally {
    c.close();
  }
}, 30_000);

it("refuses a schedule from a sub-agent that a session the Mac made on the computer started", async () => {
  const hostHome = tempDir("realm-host-");
  const host = await bootHost(hostHome);
  const token = await tokenOn(hostHome, host);
  const macHome = tempDir("realm-mac-");
  const mac = await createApp({ home: macHome, port: 0, token: "mac-token", adapters: { fake: new FakeAdapter({ script: [] }) } });
  apps.push(mac);
  writeFileSync(join(macHome, "daemon.json"), JSON.stringify({ port: mac.port, token: "mac-token" }));
  recordHost(mac, "host1", host.access!.port);
  new TokenFile(macHome).set("host1", token);
  const c = await connect({ kind: "home", home: macHome });
  const results = (id: string) => host.sessions.events(id, 0, 1000).filter((e) => e.event.type === "tool_result").map((e) => e.event.payload as { content: string; isError: boolean });
  const childOf = (id: string) => host.sessions.listAll().find((s) => s.dispatchedBy?.sessionId === id);
  try {
    const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
    const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "Cloud space" });
    const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: "host1" });
    await c.call("sessions.send", { id: session.id, text: "[delegate]" });
    await waitFor(() => host.sessions.listAll().some((s) => host.sessions.madeThroughLink(s.id)), { timeout: 10_000 });
    const lead = host.sessions.listAll().find((s) => host.sessions.madeThroughLink(s.id))!;
    await waitFor(() => { const child = childOf(lead.id); return !!child && results(child.id).length === 1; }, { timeout: 10_000 });
    const child = childOf(lead.id)!;
    expect(host.sessions.madeThroughLink(child.id)).toBe(true);
    expect(results(child.id)[0]).toMatchObject({ isError: true });
    expect(results(child.id)[0]!.content).toContain("Ask for it in a session on your Mac instead");
    expect(host.db.prepare("SELECT title FROM schedules").all()).toEqual([]);
  } finally {
    c.close();
  }
}, 30_000);
