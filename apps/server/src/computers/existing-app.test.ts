import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";
import { memorySecrets } from "./secrets";
import { sshKeyService } from "./ssh-keys";

let app: App | null = null;
afterEach(async () => { await app?.close(); app = null; });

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
    const again = async () => {
      const second = await c.call("computers.add", { name: "lab again", spaceId: null, ssh: { host: "127.0.0.1", port: 1, user: "dev" }, hostKeys: [hostKey] });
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
    return { home, hostId: added.hostId as string, connect: setup.steps.find((s: Any) => s.step === "connect"), log, hosts, moved, again, remove };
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
    const { hostId, again } = await addUnreachable(secrets);
    const key = secrets.items.get(sshKeyService(hostId));
    const second = await again();
    expect(second.hostId).toBe(hostId);
    expect(second.hosts.filter((h: Any) => h.kind === "existing")).toMatchObject([{ id: hostId, name: "lab again" }]);
    expect([...secrets.items.keys()].filter((k) => k.includes("ssh"))).toEqual([sshKeyService(hostId)]);
    expect(secrets.items.get(sshKeyService(hostId))).toBe(key);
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
