import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";
import { memorySecrets } from "../computers/secrets";
import { sshKeyService } from "../computers/ssh-keys";
import { CtlError } from "../ctl/errors";
import type { Gcloud } from "./gcp";

let app: App | null = null;
afterEach(async () => { await app?.close(); app = null; vi.unstubAllEnvs(); });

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

describe("adding a Google Cloud machine", () => {
  it("makes it with the computer's own key in ssh-keys, then sets it up", async () => {
    const calls: string[][] = [];
    // A gcloud that makes the VM and then cannot find it, so Wait ends at once and nothing here dials out.
    const gcloud: Gcloud = async (args) => {
      calls.push(args);
      const said = args.join(" ");
      if (said.startsWith("auth list")) return [{ account: "someone@example.com", status: "ACTIVE" }];
      if (said.startsWith("compute instances describe")) {
        throw new CtlError("CLOUD_PROVIDER_FAILED", "ERROR: (gcloud.compute.instances.describe) The resource 'projects/realm-hosts/zones/us-central1-a/instances/x' was not found");
      }
      return null;
    };
    const secrets = memorySecrets();
    app = await createApp({ home: tempDir("realm-gcp-app-"), port: 0, gcloud, computerSecrets: secrets });
    const c = await client(app.port);
    try {
      await c.call("cloud.gcp.choose", { billingAccount: "000000-AAAAAA-000000", project: "realm-hosts" });
      const { hosts } = await c.call("cloud.hosts.add", { provider: "gcp", spaceId: null });
      const hostId = hosts[0].id as string;
      let setup: Any = null;
      await waitFor(async () => (setup = await c.call("computers.setup.get", { id: hostId })).state === "failed", { timeout: 10_000 });

      expect(secrets.items.has(sshKeyService(hostId))).toBe(true);
      const create = calls.find((a) => a.slice(0, 3).join(" ") === "compute instances create")!;
      expect(create.find((a) => a.startsWith("--metadata="))).toMatch(
        new RegExp(`^--metadata=enable-oslogin=FALSE,enable-guest-attributes=TRUE,block-project-ssh-keys=TRUE,ssh-keys=realm:ssh-ed25519 \\S+ realm-${hostId}$`));
      expect(setup.steps.map((s: Any) => [s.step, s.state])).toEqual([
        ["create", "done"], ["wait", "failed"], ["connect", "waiting"], ["install", "waiting"], ["claude", "waiting"],
        ["packages", "waiting"], ["start", "waiting"], ["token", "waiting"], ["check", "waiting"],
      ]);
      expect(setup.steps[1].error).toMatch(/no such machine/);
    } finally {
      c.close();
    }
  });

  it("opens Remove on one whose setup failed with gcloud signed out, and keeps its row, saying what to run", async () => {
    let signedIn = true;
    const deletes: string[] = [];
    const gcloud: Gcloud = async (args) => {
      const said = args.join(" ");
      if (said.startsWith("auth list")) return signedIn ? [{ account: "someone@example.com", status: "ACTIVE" }] : [];
      if (said.startsWith("compute instances delete")) deletes.push(said);
      if (said.startsWith("compute instances describe")) {
        throw new CtlError("CLOUD_PROVIDER_FAILED", signedIn ? "ERROR: (gcloud.compute.instances.describe) The resource 'x' was not found" : "ERROR: (gcloud.compute.instances.describe) You do not currently have an active account selected.");
      }
      return null;
    };
    app = await createApp({ home: tempDir("realm-gcp-app-"), port: 0, gcloud, computerSecrets: memorySecrets() });
    const c = await client(app.port);
    try {
      await c.call("cloud.gcp.choose", { billingAccount: "000000-AAAAAA-000000", project: "realm-hosts" });
      const hostId = (await c.call("cloud.hosts.add", { provider: "gcp", spaceId: null })).hosts[0].id as string;
      await waitFor(async () => (await c.call("computers.setup.get", { id: hostId })).state === "failed", { timeout: 10_000 });
      signedIn = false;

      await expect(c.call("computers.state", { id: hostId })).rejects.toThrow(/active account/);
      expect(await c.call("computers.state", { id: hostId, ask: false })).toMatchObject({ status: null, removes: [{ what: "machine" }, { what: "disk" }, { what: "key" }] });
      await expect(c.call("computers.remove", { id: hostId })).rejects.toThrow(/could not delete realm-\S+, so it stays here and may still be billing\. Not signed in to Google Cloud\. Run gcloud auth login\. Then remove it again\./);
      expect(deletes).toEqual([]);
      expect((await c.call("cloud.status", {})).hosts).toMatchObject([{ id: hostId, lastState: expect.not.stringMatching(/destroying/), removeUnfinished: null }]);
    } finally {
      c.close();
    }
  });
});

describe("REALM_FAKE_CLOUD", () => {
  const signedInGcloud = (calls: string[]): Gcloud => async (args) => {
    calls.push(args.join(" "));
    return args[0] === "auth" ? [{ account: "someone@example.com", status: "ACTIVE" }] : null;
  };
  const noBlaxel = { auth: async () => null, workspace: () => null, http: (() => { throw new Error("no network here"); }) as typeof fetch };

  it("is ignored by a server not booted as a harness: Add goes to the real provider", async () => {
    vi.stubEnv("REALM_FAKE_CLOUD", "gcp,blaxel");
    vi.stubEnv("REALM_ENABLE_FAKE_AGENT", "");
    const calls: string[] = [];
    app = await createApp({ home: tempDir("realm-gcp-app-"), port: 0, gcloud: signedInGcloud(calls), blaxel: noBlaxel });
    const c = await client(app.port);
    try {
      await c.call("cloud.gcp.choose", { billingAccount: "000000-AAAAAA-000000", project: "realm-hosts" });
      await c.call("cloud.hosts.add", { provider: "gcp", spaceId: null });
      expect(calls.some((said) => said.startsWith("compute instances create"))).toBe(true);
      await expect(c.call("cloud.hosts.add", { provider: "blaxel", spaceId: null })).rejects.toThrow(/cannot run hosts on blaxel/);
    } finally {
      c.close();
    }
  });

  it("stands a provider in for a live check, which makes nothing at the real one", async () => {
    vi.stubEnv("REALM_FAKE_CLOUD", "gcp");
    vi.stubEnv("REALM_ENABLE_FAKE_AGENT", "1");
    const calls: string[] = [];
    app = await createApp({ home: tempDir("realm-gcp-app-"), port: 0, gcloud: signedInGcloud(calls), blaxel: noBlaxel });
    const c = await client(app.port);
    try {
      await c.call("cloud.gcp.choose", { billingAccount: "000000-AAAAAA-000000", project: "realm-hosts" });
      const { hosts } = await c.call("cloud.hosts.add", { provider: "gcp", spaceId: null });
      expect(hosts).toHaveLength(1);
      expect(calls.filter((said) => said.startsWith("compute"))).toEqual([]);
    } finally {
      c.close();
    }
  });
});
