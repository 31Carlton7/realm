import { afterEach, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { DEFAULT_CLOUD_HOST_SPECS, sessionEvent, type Session, type StoredSessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { connect } from "../ctl/client";
import { runCtl } from "../ctl/commands";
import { waitFor } from "../test-utils";
import { HostTokens } from "./tokens";

const apps: App[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close().catch(() => {}); });

const HOST_SCRIPT = [
  { on: "go", emit: [{ kind: "text" as const, text: "ran on the host" }, { kind: "tool" as const, name: "Bash", input: { command: "ls" }, needsPermission: true, result: "listed" }] },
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
  new HostTokens(macHome).set("host1", token);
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

    // A message that is not the person's — here another session's — must not arrive on the host as the
    // person's: it would start a person turn there that the Mac never gave.
    const second = macEvents().filter((e) => e.event.type === "permission_request").at(-1)!.event.payload as { requestId: string };
    await c.call("sessions.respondPermission", { id: session.id, requestId: second.requestId, decision: "allow" });
    await waitFor(() => mac.sessions.get(session.id).status === "idle", { timeout: 10_000 });
    await mac.sessions.send(session.id, { text: "go, said another session", attachments: [], from: { sessionId: profile.id, title: "Driver" } });
    const said = () => host.sessions.events(remoteId, 0, 1000).map((e) => e.event)
      .flatMap((e) => (e.type === "user_message" && e.payload.text === "go, said another session" ? [e.payload] : []))[0];
    await waitFor(() => said() !== undefined, { timeout: 10_000 });
    expect(said()!.from?.sessionId).toBe(profile.id);
    expect(host.sessions.personStartedTurn(remoteId)).toBe(false);
  } finally {
    c.close();
  }
}, 30_000);
