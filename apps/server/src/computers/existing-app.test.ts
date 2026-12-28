import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";
import { memorySecrets } from "./secrets";
import { sshKeyService } from "./ssh-keys";
import { IDENTITY_CHANGED } from "./setup";
import { ComputerSetupStore } from "../store/computer-setup";

let app: App | null = null;
let silent: { server: Server; sockets: Set<Socket> } | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
  for (const s of silent?.sockets ?? []) s.destroy();
  await new Promise((res) => (silent ? silent.server.close(res) : res(null)));
  silent = null;
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>();
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    pending.set(id, (v) => (v.error ? rej(new Error(`${method}: ${v.error.message}`)) : res(v.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close() };
}

const row = (id: string) => app!.db.prepare("SELECT name, space_id, ssh_json, host_key_fp, setup_state FROM cloud_hosts WHERE id = ?").get(id) as Any;
const rowCount = () => (app!.db.prepare("SELECT COUNT(*) AS n FROM cloud_hosts WHERE driver = 'existing'").get() as { n: number }).n;
const sshKeys = (secrets: ReturnType<typeof memorySecrets>) => [...secrets.items.keys()].filter((k) => k.includes("ssh"));

/** A port that takes a connection and never says anything, so a login to it waits. */
async function silentPort(): Promise<number> {
  const sockets = new Set<Socket>();
  const server = createServer((s) => { sockets.add(s); });
  silent = { server, sockets };
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  return (server.address() as { port: number }).port;
}

function hostKeys(home: string, ...names: string[]): string[] {
  return names.map((n) => {
    execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(home, n)]);
    return readFileSync(join(home, `${n}.pub`), "utf8").trim();
  });
}

async function start(secrets: ReturnType<typeof memorySecrets>) {
  const home = tempDir("realm-existing-app-");
  const user = join(home, "user");
  mkdirSync(join(user, ".ssh"), { recursive: true });
  mkdirSync(join(home, "realm"), { recursive: true });
  app = await createApp({ home: join(home, "realm"), port: 0, userHome: user, computerSecrets: secrets });
  return { home, c: await client(app.port) };
}

/** Adds an unreachable computer the person has and waits for its setup to stop. */
async function addUnreachable(secrets: ReturnType<typeof memorySecrets> | undefined) {
  const home = tempDir("realm-existing-app-");
  const user = join(home, "user");
  mkdirSync(join(user, ".ssh"), { recursive: true });
  mkdirSync(join(home, "realm"), { recursive: true });
  app = await createApp({ home: join(home, "realm"), port: 0, userHome: user, computerSecrets: secrets });
  const c = await client(app.port);
  try {
    execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(home, "hk")]);
    const hostKey = readFileSync(join(home, "hk.pub"), "utf8").trim();
    const added = await c.call("computers.add", { name: "lab", spaceId: null, ssh: { host: "127.0.0.1", port: 1, user: "dev" }, hostKeys: [hostKey] });
    let setup: Any = null;
    await waitFor(async () => (setup = await c.call("computers.setup.get", { id: added.hostId })).state === "failed", { timeout: 20_000 });
    const log = readFileSync(join(home, "realm", "logs", "computers", `${added.hostId}.log`), "utf8");
    const { hosts } = await c.call("hosts.list", {});
    const again = async (spaceId: string | null = null) => {
      const second = await c.call("computers.add", { name: "lab again", spaceId, ssh: { host: "127.0.0.1", port: 1, user: "dev" }, hostKeys: [hostKey] });
      await waitFor(async () => (await c.call("computers.setup.get", { id: second.hostId })).state === "failed", { timeout: 20_000 });
      return { hostId: second.hostId as string, hosts: (await c.call("hosts.list", {})).hosts };
    };
    const remove = async () => {
      await c.call("computers.remove", { id: added.hostId });
      return (await c.call("hosts.list", {})).hosts;
    };
    const space = await c.call("spaces.create", { profileId: (await c.call("profiles.create", { name: "W" })).id, name: "S" });
    const { session } = await c.call("sessions.create", { spaceId: space.id, agentKind: "claude" });
    const moved = await c.call("sessions.setHost", { id: session.id, host: added.hostId, project: null });
    return { home, hostId: added.hostId as string, connect: setup.steps.find((s: Any) => s.step === "connect"), log, hosts, moved, again, remove, spaceId: space.id as string, call: c.call, hostKey };
  } catch (e) {
    c.close();
    throw e;
  }
}

describe("computers.add for a computer the person has", () => {
  it("makes Realm's own key for it in the secret store", async () => {
    const secrets = memorySecrets();
    const { hostId, log } = await addUnreachable(secrets);
    expect(secrets.items.get(sshKeyService(hostId))).toMatch(/BEGIN OPENSSH PRIVATE KEY/);
    expect(log).toContain("added lab: dev@127.0.0.1:1");
  });

  it("lists it among the computers a session can run on, under its driver's name and mark, as not set up", async () => {
    const { hostId, hosts, moved } = await addUnreachable(memorySecrets());
    expect(hosts.find((h: Any) => h.id === hostId)).toMatchObject({ kind: "existing", name: "lab", driver: { name: "A computer you have", logo: "linux" }, available: false, setup: "failed" });
    // A session can be put on it: it is a computer this Mac knows, though Realm did not make it.
    expect(moved.host).toBe(hostId);
  });

  it("sets up a computer whose setup never finished again under its own row and key when it is added again", async () => {
    const secrets = memorySecrets();
    const { hostId, again, spaceId } = await addUnreachable(secrets);
    const key = secrets.items.get(sshKeyService(hostId));
    const second = await again(spaceId);
    expect(second.hostId).toBe(hostId);
    expect(row(hostId).space_id).toBe(spaceId);
    expect(second.hosts.filter((h: Any) => h.kind === "existing")).toMatchObject([{ id: hostId, name: "lab again" }]);
    expect([...secrets.items.keys()].filter((k) => k.includes("ssh"))).toEqual([sshKeyService(hostId)]);
    expect(secrets.items.get(sshKeyService(hostId))).toBe(key);
  });

  it("refuses a computer still being set up, and leaves its row, key, host keys and setup as they were", async () => {
    const secrets = memorySecrets();
    const { home, c } = await start(secrets);
    try {
      const port = await silentPort();
      const [first, other] = hostKeys(home, "hk1", "hk2");
      const space = await c.call("spaces.create", { profileId: (await c.call("profiles.create", { name: "W" })).id, name: "S" });
      const added = await c.call("computers.add", { name: "lab", spaceId: null, ssh: { host: "127.0.0.1", port, user: "dev" }, hostKeys: [first] });
      expect(added.state).toBe("setting-up");
      const before = { row: row(added.hostId), keys: [...secrets.items], pinned: readFileSync(join(home, "realm", "ssh", "known_hosts"), "utf8") };
      await expect(c.call("computers.add", { name: "lab again", spaceId: space.id, ssh: { host: "127.0.0.1", port, user: "dev", alias: "lab-alias" }, hostKeys: [other] }))
        .rejects.toThrow("This computer is already in Realm as lab, and is still being set up.");
      expect({ row: row(added.hostId), keys: [...secrets.items], pinned: readFileSync(join(home, "realm", "ssh", "known_hosts"), "utf8") }).toEqual(before);
      expect(before.row).toMatchObject({ name: "lab", space_id: null, setup_state: "setting-up" });
      expect(rowCount()).toBe(1);
    } finally {
      c.close();
    }
  });

  it("makes one row and one key when the same computer is added twice at once", async () => {
    const secrets = memorySecrets();
    const { home, c } = await start(secrets);
    try {
      const [hostKey] = hostKeys(home, "hk");
      const add = (name: string) => c.call("computers.add", { name, spaceId: null, ssh: { host: "127.0.0.1", port: 1, user: "dev" }, hostKeys: [hostKey] });
      const both = await Promise.allSettled([add("lab"), add("lab twice")]);
      expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: { message: expect.stringContaining("still being set up") } });
      expect([rowCount(), sshKeys(secrets).length]).toEqual([1, 1]);
    } finally {
      c.close();
    }
  });

  it("refuses a computer Realm already runs on, with no second row or key", async () => {
    const secrets = memorySecrets();
    const { hostId, call, hostKey } = await addUnreachable(secrets);
    app!.db.prepare("UPDATE cloud_hosts SET setup_state = 'ready' WHERE id = ?").run(hostId);
    await expect(call("computers.add", { name: "lab again", spaceId: null, ssh: { host: "127.0.0.1", port: 1, user: "dev" }, hostKeys: [hostKey] }))
      .rejects.toThrow("This computer is already in Realm as lab.");
    expect(row(hostId)).toMatchObject({ name: "lab", setup_state: "ready" });
    expect([rowCount(), sshKeys(secrets)]).toEqual([1, [sshKeyService(hostId)]]);
  });

  it("removes a computer whose setup never finished with its key", async () => {
    const secrets = memorySecrets();
    const { hostId, remove } = await addUnreachable(secrets);
    const hosts = await remove();
    expect(hosts.some((h: Any) => h.id === hostId)).toBe(false);
    expect(secrets.items.has(sshKeyService(hostId))).toBe(false);
  });

  it("logs in for Connect with the person's keys, never asking Realm's agent, even with no Keychain", async () => {
    const { connect } = await addUnreachable(undefined);
    expect(connect.state).toBe("failed");
    expect(connect.error).not.toMatch(/SSH key|Keychain|agent/);
  });
});

describe("trusting a computer's new host key", () => {
  /** A computer whose Connect was refused because its host key is not the pinned one. */
  async function refused() {
    const added = await addUnreachable(memorySecrets());
    new ComputerSetupStore(app!.db).step(added.hostId, "connect", { state: "failed", startedAt: 1, endedAt: 2, error: IDENTITY_CHANGED, fix: null });
    return added;
  }

  it("says so on its row and in Edit, and only for that reason", async () => {
    const { hostId, call } = await addUnreachable(memorySecrets());
    expect((await call("hosts.list", {})).hosts.find((h: Any) => h.id === hostId).identityChanged).toBe(false);
    expect((await call("computers.state", { id: hostId, ask: false })).identityChanged).toBe(false);
    new ComputerSetupStore(app!.db).step(hostId, "connect", { state: "failed", startedAt: 1, endedAt: 2, error: IDENTITY_CHANGED, fix: null });
    expect((await call("hosts.list", {})).hosts.find((h: Any) => h.id === hostId).identityChanged).toBe(true);
    expect((await call("computers.state", { id: hostId, ask: false })).identityChanged).toBe(true);
  });

  it("refuses every caller but this Mac's own window, and pins nothing for them", async () => {
    const { hostId, hostKey, home } = await refused();
    const pins = () => readFileSync(join(home, "realm", "ssh", "known_hosts"), "utf8");
    const before = pins();
    for (const principal of ["cli", "token:abc", "phone:abc"]) {
      for (const method of ["computers.hostKey.check", "computers.hostKey.trust"]) {
        await expect(app!.rpc.call(method, { id: hostId, keys: [hostKey] }, { client: null, principal } as Any)).rejects.toThrow(principal === "cli" ? /token cannot call/ : /only this Mac/);
      }
    }
    expect(pins()).toBe(before);
  });

  it("is refused for a computer Realm is not refusing for its key", async () => {
    const { hostId, hostKey, call } = await addUnreachable(memorySecrets());
    await expect(call("computers.hostKey.trust", { id: hostId, keys: [hostKey] })).rejects.toThrow(/not refusing this computer for its host key/);
    await expect(call("computers.hostKey.check", { id: hostId })).rejects.toThrow(/not refusing this computer for its host key/);
  });

  it("pins nothing when the computer shows no key to compare", async () => {
    const { hostId, hostKey, home, call } = await refused();
    const before = readFileSync(join(home, "realm", "ssh", "known_hosts"), "utf8");
    await expect(call("computers.hostKey.trust", { id: hostId, keys: [hostKey] })).rejects.toThrow(/did not show its host key/);
    expect(readFileSync(join(home, "realm", "ssh", "known_hosts"), "utf8")).toBe(before);
  });
});
