import { BlaxelSandboxOptionsSchema, DEFAULT_CLOUD_HOST_SPECS, StoredCloudHostSpecSchema } from "@realm/contracts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it, vi } from "vitest";
import type { CtlError } from "../ctl/errors";
import { BLAXEL_HOME, BLAXEL_REALM_PORT, BlaxelProvider, PROCESS_LOGGING_OFF, blaxelAuth, blaxelWorkspace, onBlaxelLifecycle, SandboxApi, standbyReady, type Bl } from "./blaxel";

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };

/** A Blaxel API that answers from a table keyed by `METHOD path`, and keeps every request it was sent.
 *  An answer that is a number is a bare status; a function is asked each time. */
function fakeBlaxel(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const http = (async (url: string, init: RequestInit) => {
    const call: Call = { method: init.method!, url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(call);
    const path = url.replace(/^https:\/\/[^/]+(\/v0)?/, "");
    const key = `${call.method} ${path}`;
    if (!(key in answers)) throw new Error(`unexpected ${key}`);
    let a = answers[key];
    if (typeof a === "function") a = a();
    if (a instanceof Response) return a;
    if (typeof a === "number") return new Response(a === 404 ? "not found" : "", { status: a });
    return new Response(a === undefined ? "" : JSON.stringify(a), { status: 200 });
  }) as typeof fetch;
  return { http, calls, said: () => calls.map((c) => `${c.method} ${c.url.replace(/^https:\/\/[^/]+(\/v0)?/, "")}`) };
}

const signedIn = async () => ({ workspace: "ws-one", token: "tok" });
const SPEC = DEFAULT_CLOUD_HOST_SPECS.blaxel;
const SANDBOX = { metadata: { name: "realm-h1", url: "https://sbx-realm-h1.us-pdx-1.bl.run" }, spec: { volumes: [{ name: "realm-h1-home" }] }, status: "DEPLOYED" };
const holding = (...envs: { name: string; value?: string; secret?: boolean }[]) => ({ ...SANDBOX, spec: { ...SANDBOX.spec, runtime: { envs } } });
const PREVIEW_URL = "https://abc.us-pdx-1.preview.bl.run";
const noWait = async () => {};
/** A real sandbox read on standby and right after a dial (Dec 29 2026), the fields Realm reads. */
const ASLEEP = { ...SANDBOX, metadata: { ...SANDBOX.metadata, labels: { "made-by": "realm" } }, spec: { ...SANDBOX.spec, runtime: { memory: 4096 } }, status: "DEPLOYED", state: "STANDBY", lastUsedAt: "2026-12-29T16:09:31.000Z" };
const AWAKE = { ...ASLEEP, state: "RUNNING", lastUsedAt: "2026-12-29T16:09:42.000Z" };
/** Blaxel's answer to a volume over the plan's limit, as recorded (Dec 29 2026, host and ids left out). */
const OVER_LIMIT = {
  action: "Change the request to fit the limit named in the message and resend.", code: "REQUEST_EXCEEDS_LIMIT", dispatch_state: "not_dispatched",
  error: "Volume size 10240MB exceeds maximum allowed size", error_code: "REQUEST_EXCEEDS_LIMIT", message: "Volume size 10240MB exceeds maximum allowed size",
  retryable: false, status: 400, status_code: 400,
};
const answering = (status: number, answer: unknown, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(answer), { status, headers });

describe("reading the Blaxel sign-in", () => {
  it("takes BL_API_KEY and BL_WORKSPACE when both are set, and asks bl nothing", async () => {
    const run = vi.fn<Bl>();
    expect(await blaxelAuth(run, { BL_API_KEY: "key", BL_WORKSPACE: "w" })()).toEqual({ workspace: "w", token: "key" });
    expect(run).not.toHaveBeenCalled();
  });

  it("otherwise asks bl for its current workspace and that workspace's token", async () => {
    const run = vi.fn<Bl>(async (args) => args[0] === "workspaces"
      ? "NAME                           CURRENT             \nother                                              \ncharm                          *                   \n"
      : "the-token\n");
    expect(await blaxelAuth(run, { BL_WORKSPACE: "ignored-alone" })()).toEqual({ workspace: "charm", token: "the-token" });
    expect(run.mock.calls).toEqual([[["workspaces"]], [["token", "charm"]]]);
  });

  it("reads the current workspace from bl's config without running bl, and null with no config", () => {
    const home = tempDir("realm-bl-");
    expect(blaxelWorkspace({}, home)).toBeNull();
    mkdirSync(join(home, ".blaxel"));
    writeFileSync(join(home, ".blaxel", "config.yaml"), "context:\n  workspace: charm\nworkspaces:\n- name: other\n  credentials:\n    access_token: x\n");
    expect(blaxelWorkspace({}, home)).toBe("charm");
    expect(blaxelWorkspace({ BL_API_KEY: "k", BL_WORKSPACE: "from-env" }, home)).toBe("from-env");
  });

  it("is null when bl has no current workspace", async () => {
    expect(await blaxelAuth(async () => "NAME   CURRENT\n", {})()).toBeNull();
  });
});

describe("BlaxelProvider", () => {
  it("connects as the signed-in workspace, and says how to sign in when nobody is", async () => {
    expect(await new BlaxelProvider(signedIn, fakeBlaxel({}).http).connect()).toMatchObject({ provider: "blaxel", label: "ws-one" });
    await expect(new BlaxelProvider(async () => null, fakeBlaxel({}).http).connect()).rejects.toThrow(/bl login/);
  });

  it("makes the volume, the sandbox with it as the home, then a private preview on realm serve's port", async () => {
    const b = fakeBlaxel({
      "POST /volumes": {}, "POST /sandboxes": SANDBOX,
      "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } },
    });
    const made = await new BlaxelProvider(signedIn, b.http).create("realm-h1", SPEC);
    expect(made).toEqual({ providerRef: "realm-h1", endpoint: { kind: "preview", url: PREVIEW_URL } });
    expect(b.said()).toEqual(["POST /volumes", "POST /sandboxes", "POST /sandboxes/realm-h1/previews"]);
    expect(b.calls[0]!.body).toEqual({ metadata: { name: "realm-h1-home", labels: { "made-by": "realm" } }, spec: { size: 8 * 1024, region: "us-pdx-1" } });
    expect(b.calls[1]!.body).toMatchObject({
      metadata: { name: "realm-h1", labels: { "made-by": "realm" } },
      spec: {
        region: "us-pdx-1",
        runtime: { image: "blaxel/ts-app:latest", memory: 8192, ports: [{ target: BLAXEL_REALM_PORT, protocol: "HTTP" }] },
        volumes: [{ name: "realm-h1-home", mountPath: BLAXEL_HOME, readOnly: false }],
      },
    });
    expect(b.calls[2]!.body).toEqual({ metadata: { name: "realm" }, spec: { port: BLAXEL_REALM_PORT, public: false } });
    expect(b.calls[0]!.headers).toMatchObject({ authorization: "Bearer tok", "x-blaxel-workspace": "ws-one" });
  });

  it("sets no expiry or idle-delete policy and no variable but Realm's own, so nothing deletes or restarts it behind the user's back", async () => {
    const b = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
    await new BlaxelProvider(signedIn, b.http).create("realm-h1", SPEC);
    const sandbox = b.calls[1]!.body as { spec: Record<string, unknown> & { runtime: Record<string, unknown> } };
    expect(sandbox.spec.lifecycle).toBeUndefined();
    expect(sandbox.spec.runtime).not.toHaveProperty("ttl");
    expect(sandbox.spec.runtime).not.toHaveProperty("expires");
    expect(sandbox.spec.runtime.envs).toEqual([{ name: "SANDBOX_DISABLE_PROCESS_LOGGING", value: "true", secret: false }]);
  });

  it("sends a grace only when the person set one, so Blaxel signals no realm serve that would end on it", async () => {
    const runtime = async (blaxel?: object) => {
      const b = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
      await new BlaxelProvider(signedIn, b.http).create("realm-h1", { ...SPEC, ...(blaxel && { blaxel: BlaxelSandboxOptionsSchema.parse(blaxel) }) });
      return (b.calls[1]!.body as { spec: { runtime: Record<string, unknown> } }).spec.runtime;
    };
    for (const none of [await runtime(), await runtime({ standbyGraceSeconds: 0, terminationGraceSeconds: 0 })]) {
      expect(none).not.toHaveProperty("standbyGracePeriodSeconds");
      expect(none).not.toHaveProperty("terminationGracePeriodSeconds");
    }
    expect(await runtime({ standbyGraceSeconds: 30, terminationGraceSeconds: 300 })).toMatchObject({ standbyGracePeriodSeconds: 30, terminationGracePeriodSeconds: 300 });
  });

  it("always turns Blaxel's process logging off, whatever variables the person adds, and no variable of theirs can drop or change it", async () => {
    const made = async (envs: { name: string; value?: string; secret: boolean }[]) => {
      const b = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
      await new BlaxelProvider(signedIn, b.http).create("realm-h1", { ...SPEC, blaxel: { ...BlaxelSandboxOptionsSchema.parse({}), envs } });
      return (b.calls[1]!.body as { spec: { runtime: { envs: { name: string; value: string }[] } } }).spec.runtime.envs;
    };
    expect(PROCESS_LOGGING_OFF).toEqual({ name: "SANDBOX_DISABLE_PROCESS_LOGGING", value: "true" });
    expect(await made([{ name: "MODE", value: "dev", secret: false }])).toEqual([
      { name: "MODE", value: "dev", secret: false }, { name: "SANDBOX_DISABLE_PROCESS_LOGGING", value: "true", secret: false },
    ]);
    for (const value of ["false", "0", "", undefined]) {
      const envs = await made([{ name: "SANDBOX_DISABLE_PROCESS_LOGGING", value, secret: true }, { name: "MODE", value: "dev", secret: false }]);
      expect(envs.filter((e) => e.name === "SANDBOX_DISABLE_PROCESS_LOGGING")).toEqual([{ name: "SANDBOX_DISABLE_PROCESS_LOGGING", value: "true", secret: false }]);
    }
  });

  it("deletes what it made and goes no further when Blaxel answers that the preview is public", async () => {
    let gone = false;
    const b = fakeBlaxel({
      "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL, public: true } },
      "GET /sandboxes/realm-h1": () => (gone ? 404 : SANDBOX),
      "DELETE /sandboxes/realm-h1": () => { gone = true; return {}; },
      "DELETE /volumes/realm-h1-home": {},
    });
    await expect(new BlaxelProvider(signedIn, b.http, noWait).create("realm-h1", SPEC)).rejects.toMatchObject({ code: "CLOUD_PREVIEW_PUBLIC" });
    expect(b.said()).toContain("DELETE /sandboxes/realm-h1");
    expect(b.said().at(-1)).toBe("DELETE /volumes/realm-h1-home");
    const later = fakeBlaxel({ "GET /sandboxes/realm-h1/previews/realm": { spec: { url: PREVIEW_URL, public: true } } });
    await expect(new BlaxelProvider(signedIn, later.http).endpoint("realm-h1")).rejects.toMatchObject({ code: "CLOUD_PREVIEW_PUBLIC" });
    const priv = fakeBlaxel({ "GET /sandboxes/realm-h1/previews/realm": { spec: { url: PREVIEW_URL, public: false } } });
    expect(await new BlaxelProvider(signedIn, priv.http).endpoint("realm-h1")).toEqual({ kind: "preview", url: PREVIEW_URL });
  });

  it("makes the sandbox with every option the user chose, realm serve's port and label kept", async () => {
    const b = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
    await new BlaxelProvider(signedIn, b.http).create("realm-h1", {
      ...SPEC, region: "eu-lon-1", size: "16384", diskGb: 20,
      blaxel: {
        ...BlaxelSandboxOptionsSchema.parse({}),
        image: "blaxel/py-app:latest", displayName: "Data work", labels: { team: "data", "made-by": "someone" },
        ports: [{ target: 3000, protocol: "HTTP" }, { target: 5432, protocol: "TCP" }],
        envs: [{ name: "MODE", value: "dev", secret: false }, { name: "TOKEN", value: "s3cret", secret: true }],
        maxAge: "7d", idleDelete: "1d", deleteAt: "2027-01-31T08:00:00.000Z", standbyGraceSeconds: 10, terminationGraceSeconds: 20,
      },
    });
    expect(b.calls[0]!.body).toMatchObject({ spec: { size: 20 * 1024, region: "eu-lon-1" } });
    expect(b.calls[1]!.body).toEqual({
      metadata: { name: "realm-h1", displayName: "Data work", labels: { team: "data", "made-by": "realm" } },
      spec: {
        region: "eu-lon-1",
        runtime: {
          image: "blaxel/py-app:latest", memory: 16384, generation: "mk3",
          ports: [
            { name: "realm", target: BLAXEL_REALM_PORT, protocol: "HTTP" },
            { name: "port-3000", target: 3000, protocol: "HTTP" },
            { name: "port-5432", target: 5432, protocol: "TCP" },
          ],
          envs: [{ name: "MODE", value: "dev", secret: false }, { name: "TOKEN", value: "s3cret", secret: true }, { name: "SANDBOX_DISABLE_PROCESS_LOGGING", value: "true", secret: false }],
          standbyGracePeriodSeconds: 10,
          terminationGracePeriodSeconds: 20,
        },
        lifecycle: { expirationPolicies: [
          { type: "ttl-max-age", value: "7d", action: "delete" },
          { type: "ttl-idle", value: "1d", action: "delete" },
          { type: "date", value: "2027-01-31T08:00:00.000Z", action: "delete" },
        ] },
        volumes: [{ name: "realm-h1-home", mountPath: BLAXEL_HOME, readOnly: false }],
      },
    });
  });

  it("sends the whole sandbox from Realm's own spec, since Blaxel's PUT empties any field left out, and reads nothing first", async () => {
    const b = fakeBlaxel({ "PUT /sandboxes/realm-h1": {} });
    const o = { ...BlaxelSandboxOptionsSchema.parse({}), displayName: "Web", labels: { team: "web" }, ports: [{ target: 3000, protocol: "HTTP" as const }], idleDelete: "1h", standbyGraceSeconds: 5 };
    await new BlaxelProvider(signedIn, b.http).update("realm-h1", { ...SPEC, size: "4096", blaxel: o }, SPEC);
    expect(b.said()).toEqual(["PUT /sandboxes/realm-h1"]);
    expect(b.calls[0]!.body).toEqual({
      metadata: { name: "realm-h1", labels: { team: "web", "made-by": "realm" }, displayName: "Web" },
      spec: {
        region: "us-pdx-1",
        runtime: {
          image: "blaxel/ts-app:latest", memory: 4096, generation: "mk3", standbyGracePeriodSeconds: 5,
          ports: [{ name: "realm", target: BLAXEL_REALM_PORT, protocol: "HTTP" }, { name: "port-3000", target: 3000, protocol: "HTTP" }],
        },
        lifecycle: { expirationPolicies: [{ type: "ttl-idle", value: "1h", action: "delete" }] },
        volumes: [{ name: "realm-h1-home", mountPath: BLAXEL_HOME, readOnly: false }],
      },
    });
  });

  it("leaves variables out when none changed, and never copies a read's masked values or Blaxel's own fields", async () => {
    // What Blaxel answers a read with, should anything read it: masked values and its own fields.
    const read = { ...SANDBOX, spec: { ...SANDBOX.spec, region: "us-pdx-1", runtime: {
      image: "blaxel/base-image:latest", resolvedImage: "blaxel/base-image@sha256:abc", enabled: true, ttl: null, expires: null, memory: 2048,
      envs: [{ name: "TOKEN", value: "****", secret: true }], ports: [{ name: "sandbox-api", target: 8080, protocol: "HTTP" }],
    } } };
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": read, "PUT /sandboxes/realm-h1": {} });
    const was = { ...SPEC, blaxel: { ...BlaxelSandboxOptionsSchema.parse({}), envs: [{ name: "TOKEN", secret: true }] } };
    await new BlaxelProvider(signedIn, b.http).update("realm-h1", { ...was, size: "8192", blaxel: { ...was.blaxel, maxAge: "3h" } }, was);
    expect(b.said()).toEqual(["PUT /sandboxes/realm-h1"]);
    const sent = JSON.stringify(b.calls[0]!.body);
    for (const field of ["envs", "TOKEN", "****", "sandbox-api", "8080", "resolvedImage", "enabled", "ttl\"", "expires"]) expect(sent).not.toContain(field);
  });

  const sentEnvs = (b: ReturnType<typeof fakeBlaxel>) => (b.calls.find((c) => c.method === "PUT")!.body as { spec: { runtime: { envs: unknown } } }).spec.runtime.envs;
  const LOGGING = { name: "SANDBOX_DISABLE_PROCESS_LOGGING", value: "true", secret: false };

  it("sends the whole variable list when one changes: kept values as Blaxel's keep mark, new ones with their value, Realm's own last", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": holding({ name: "TOKEN", value: "****", secret: true }, { name: "MODE", value: "****" }, { name: "GONE", value: "****" }, LOGGING), "PUT /sandboxes/realm-h1": {} });
    const opts = BlaxelSandboxOptionsSchema.parse({});
    const was = { ...SPEC, blaxel: { ...opts, envs: [{ name: "TOKEN", secret: true }, { name: "MODE", secret: false }, { name: "GONE", secret: false }] } };
    const envs = [{ name: "TOKEN", secret: true }, { name: "MODE", value: "prod", secret: false }, { name: "NEW", value: "n3w", secret: true }];
    await new BlaxelProvider(signedIn, b.http).update("realm-h1", { ...was, blaxel: { ...opts, envs } }, was);
    expect(b.said()).toEqual(["GET /sandboxes/realm-h1", "PUT /sandboxes/realm-h1"]);
    expect(sentEnvs(b)).toEqual([
      { name: "TOKEN", value: "****", secret: true }, { name: "MODE", value: "prod", secret: false }, { name: "NEW", value: "n3w", secret: true }, LOGGING,
    ]);
  });

  it("keeps a variable set outside Realm, by name and never with a value the read gave", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": holding({ name: "TOKEN", value: "****", secret: true }, { name: "CONSOLE", value: "unmasked", secret: true }, { name: "PLAIN", value: "****" }, LOGGING), "PUT /sandboxes/realm-h1": {} });
    const opts = BlaxelSandboxOptionsSchema.parse({});
    const was = { ...SPEC, blaxel: { ...opts, envs: [{ name: "TOKEN", secret: true }] } };
    await new BlaxelProvider(signedIn, b.http).update("realm-h1", { ...was, blaxel: { ...opts, envs: [{ name: "NEW", value: "n3w", secret: false }] } }, was);
    expect(sentEnvs(b)).toEqual([
      { name: "NEW", value: "n3w", secret: false }, { name: "CONSOLE", value: "****", secret: true }, { name: "PLAIN", value: "****", secret: false }, LOGGING,
    ]);
  });

  it("does not send the keep mark for a variable Blaxel no longer has", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": holding(LOGGING), "PUT /sandboxes/realm-h1": {} });
    const opts = BlaxelSandboxOptionsSchema.parse({});
    const was = { ...SPEC, blaxel: { ...opts, envs: [{ name: "TOKEN", secret: true }] } };
    await new BlaxelProvider(signedIn, b.http).update("realm-h1", { ...was, blaxel: { ...opts, envs: [...was.blaxel.envs, { name: "NEW", value: "n3w", secret: false }] } }, was);
    expect(sentEnvs(b)).toEqual([{ name: "NEW", value: "n3w", secret: false }, LOGGING]);
  });

  it("changes nothing when the names cannot be read", async () => {
    const opts = BlaxelSandboxOptionsSchema.parse({});
    const next = { ...SPEC, blaxel: { ...opts, envs: [{ name: "NEW", value: "n3w", secret: false }] } };
    for (const [answer, why] of [[SANDBOX, /did not say which variables/], [500, /Blaxel refused GET/], [404, /Blaxel has no sandbox realm-h1/]] as const) {
      const b = fakeBlaxel({ "GET /sandboxes/realm-h1": answer });
      await expect(new BlaxelProvider(signedIn, b.http).update("realm-h1", next, SPEC)).rejects.toThrow(why);
      expect(b.said()).toEqual(["GET /sandboxes/realm-h1"]);
    }
  });

  it("sends the list with only Realm's variable when the person removed theirs, and keeps it whatever case a name used", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": holding({ name: "TOKEN", value: "****", secret: true }, LOGGING), "PUT /sandboxes/realm-h1": {} });
    const opts = BlaxelSandboxOptionsSchema.parse({});
    const was = { ...SPEC, blaxel: { ...opts, envs: [{ name: "TOKEN", secret: true }, { name: "sandbox_disable_process_logging", secret: false }] } };
    await new BlaxelProvider(signedIn, b.http).update("realm-h1", { ...was, blaxel: { ...opts, envs: [] } }, was);
    expect(sentEnvs(b)).toEqual([LOGGING]);
  });

  it("leaves Blaxel's answer out of a refused change that carried variable values", async () => {
    const refusing = (async (_url: string, init: RequestInit) => (init.method === "GET" ? Response.json(holding(LOGGING)) : new Response("bad value n3w", { status: 400 }))) as unknown as typeof fetch;
    const opts = BlaxelSandboxOptionsSchema.parse({});
    const next = { ...SPEC, blaxel: { ...opts, envs: [{ name: "NEW", value: "n3w", secret: true }] } };
    const failed = new BlaxelProvider(signedIn, refusing).update("realm-h1", next, SPEC);
    await expect(failed).rejects.toThrow("Blaxel refused PUT /sandboxes/realm-h1: 400");
    await expect(failed).rejects.not.toThrow(/n3w/);
    await expect(new BlaxelProvider(signedIn, refusing).update("realm-h1", { ...SPEC, size: "8192" }, SPEC)).rejects.toThrow(/400 bad value/);
  });


  it("grows the volume with its whole spec in megabytes, and says when Blaxel has no such volume", async () => {
    const b = fakeBlaxel({ "PUT /volumes/realm-h1-home": {} });
    await new BlaxelProvider(signedIn, b.http).growDisk("realm-h1", { ...SPEC, diskGb: 80 });
    expect(b.said()).toEqual(["PUT /volumes/realm-h1-home"]);
    expect(b.calls[0]!.body).toEqual({ metadata: { name: "realm-h1-home", labels: { "made-by": "realm" } }, spec: { size: 80 * 1024, region: "us-pdx-1" } });
    const gone = fakeBlaxel({ "PUT /volumes/realm-h1-home": 404 });
    await expect(new BlaxelProvider(signedIn, gone.http).growDisk("realm-h1", SPEC)).rejects.toThrow("Blaxel has no volume realm-h1-home");
  });

  // Each create option at the place in Blaxel's body its docs give, sent at create and sent again,
  // unchanged, in every PUT, which replaces the whole spec.
  const OPTIONS: [string, object, (body: { metadata: Record<string, unknown>; spec: Record<string, any> }) => unknown, unknown][] = [
    ["external id", { externalId: "run-42" }, (b) => b.metadata.externalId, "run-42"],
    ["record retention", { terminatedRetention: "7d" }, (b) => b.spec.lifecycle?.terminatedRetention, "7d"],
    ["memory for files", { diskPercent: 50 }, (b) => b.spec.runtime.diskPercent, 50],
    ["kernel", { kernel: ["iptables", "tun"] }, (b) => b.spec.runtime.extraArgs, { iptables: "enabled", tun: "enabled" }],
    ["scratch disk", { scratchGb: 20, scratchPath: "/scratch" }, (b) => b.spec.volumes[1], { name: "scratch", mountPath: "/scratch", type: "ephemeral", sizeMb: 20 * 1024 }],
    ["VPC", { network: { vpc: "vpc-a" } }, (b) => b.spec.vpc, "vpc-a"],
    ["subnet", { network: { subnet: "sub-a" } }, (b) => b.spec.network?.subnet, "sub-a"],
    ["egress gateway", { network: { egressGateway: "gw-a", egressMode: "dedicated" } }, (b) => b.spec.network?.egress, { gateway: "gw-a", mode: "dedicated" }],
    ["allowlist", { network: { allowedDomains: ["*.example.com"] } }, (b) => b.spec.network?.proxy?.allowedDomains, ["*.example.com"]],
    ["denylist", { network: { forbiddenDomains: ["bad.example.org"] } }, (b) => b.spec.network?.proxy?.forbiddenDomains, ["bad.example.org"]],
    ["proxy bypass", { network: { bypass: ["*.s3.example.com"] } }, (b) => b.spec.network?.proxy?.bypass, ["*.s3.example.com"]],
    ["proxy routing", { network: { routing: [{ destinations: ["api.example.com"], headers: { "X-Team": "one" }, body: { team: "one" } }] } },
      (b) => b.spec.network?.proxy?.routing, [{ destinations: ["api.example.com"], headers: { "X-Team": "one" }, body: { team: "one" } }]],
    ["firewall", { network: { firewall: ["proxy"] } }, (b) => b.spec.network?.firewall, { rulesets: ["proxy"] }],
  ];

  it.each(OPTIONS)("sends the %s at create and again unchanged in a PUT", async (_what, option, at, expected) => {
    const spec = { ...SPEC, blaxel: BlaxelSandboxOptionsSchema.parse(option) };
    const made = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
    await new BlaxelProvider(signedIn, made.http).create("realm-h1", spec);
    expect(at(made.calls[1]!.body as never)).toEqual(expected);
    const put = fakeBlaxel({ "PUT /sandboxes/realm-h1": {} });
    await new BlaxelProvider(signedIn, put.http).update("realm-h1", { ...spec, blaxel: { ...spec.blaxel, displayName: "Renamed" } }, spec);
    expect(at(put.calls[0]!.body as never)).toEqual(expected);
  });

  it("sends a sandbox made before these options exactly as before: none of their keys, defaults included", async () => {
    const old = StoredCloudHostSpecSchema.parse({ ...SPEC, blaxel: { image: "blaxel/base-image:latest", displayName: null, labels: {}, ports: [], envs: [], maxAge: null, idleDelete: "1h", deleteAt: null } });
    const b = fakeBlaxel({ "PUT /sandboxes/realm-h1": {} });
    await new BlaxelProvider(signedIn, b.http).update("realm-h1", { ...old, size: "4096" }, old);
    expect(b.calls[0]!.body).toEqual({
      metadata: { name: "realm-h1", labels: { "made-by": "realm" } },
      spec: {
        region: "us-pdx-1",
        runtime: { image: "blaxel/base-image:latest", memory: 4096, generation: "mk3", ports: [{ name: "realm", target: BLAXEL_REALM_PORT, protocol: "HTTP" }] },
        lifecycle: { expirationPolicies: [{ type: "ttl-idle", value: "1h", action: "delete" }] },
        volumes: [{ name: "realm-h1-home", mountPath: BLAXEL_HOME, readOnly: false }],
      },
    });
  });

  const WITH_SECRET = { network: { routing: [{ destinations: ["api.example.com"], headers: { Authorization: "Bearer {{SECRET:key-one}}" }, secrets: [{ name: "key-one", value: "s3cr3t-v4lue" }] }] } };

  it("sends a proxy secret's value at create, the one time Realm has it", async () => {
    const made = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
    await new BlaxelProvider(signedIn, made.http).create("realm-h1", { ...SPEC, blaxel: BlaxelSandboxOptionsSchema.parse(WITH_SECRET) });
    expect((made.calls[1]!.body as { spec: { network: unknown } }).spec.network).toEqual({ proxy: { routing: [{
      destinations: ["api.example.com"], headers: { Authorization: "Bearer {{SECRET:key-one}}" }, secrets: { "key-one": "s3cr3t-v4lue" } }] } });
  });

  it("refuses a proxy secret with no value before asking Blaxel anything", async () => {
    const b = fakeBlaxel({});
    const spec = { ...SPEC, blaxel: BlaxelSandboxOptionsSchema.parse({ network: { routing: [{ destinations: ["api.example.com"], secrets: [{ name: "key-one" }] }] } }) };
    await expect(new BlaxelProvider(signedIn, b.http).create("realm-h1", spec)).rejects.toThrow("The proxy secret key-one needs a value");
    expect(b.calls).toEqual([]);
  });

  it("leaves Blaxel's answer, and so the secret, out of a refused create", async () => {
    const echoing = (async (url: string, init: RequestInit) => (String(url).endsWith("/sandboxes") ? new Response(`bad ${init.body as string}`, { status: 400 }) : Response.json({}))) as unknown as typeof fetch;
    const failed = await new BlaxelProvider(signedIn, echoing).create("realm-h1", { ...SPEC, blaxel: BlaxelSandboxOptionsSchema.parse(WITH_SECRET) }).catch((e: Error) => e);
    expect(String((failed as Error).message)).not.toContain("s3cr3t");
  });

  it("changes nothing on a sandbox with proxy secrets, since a PUT replaces the network whose secrets Realm does not keep", async () => {
    const kept = { ...SPEC, blaxel: BlaxelSandboxOptionsSchema.parse({ network: { routing: [{ destinations: ["api.example.com"], secrets: [{ name: "key-one" }] }] } }) };
    const b = fakeBlaxel({});
    await expect(new BlaxelProvider(signedIn, b.http).update("realm-h1", { ...kept, size: "4096" }, kept)).rejects.toThrow("Realm does not keep their values");
    expect(b.calls).toEqual([]);
  });

  it("makes the volume from a template, and grows it with the template still in its spec", async () => {
    const spec = { ...SPEC, blaxel: BlaxelSandboxOptionsSchema.parse({ volumeTemplate: "tools:3" }) };
    const made = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
    await new BlaxelProvider(signedIn, made.http).create("realm-h1", spec);
    expect(made.calls[0]!.body).toEqual({ metadata: { name: "realm-h1-home", labels: { "made-by": "realm" } }, spec: { size: 8 * 1024, region: "us-pdx-1", template: "tools:3" } });
    const grown = fakeBlaxel({ "PUT /volumes/realm-h1-home": {} });
    await new BlaxelProvider(signedIn, grown.http).growDisk("realm-h1", { ...spec, diskGb: 80 });
    expect(grown.calls[0]!.body).toEqual({ metadata: { name: "realm-h1-home", labels: { "made-by": "realm" } }, spec: { size: 80 * 1024, region: "us-pdx-1", template: "tools:3" } });
  });

  it("puts a sandbox in the closest region where Blaxel put its volume, and answers that region", async () => {
    const b = fakeBlaxel({ "POST /volumes": { spec: { region: "eu-fra-1" } }, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
    const made = await new BlaxelProvider(signedIn, b.http).create("realm-h1", { ...SPEC, region: "auto" });
    expect(b.calls[0]!.body).toMatchObject({ spec: { region: "auto" } });
    expect(b.calls[1]!.body).toMatchObject({ spec: { region: "eu-fra-1" } });
    expect(made.region).toBe("eu-fra-1");
    const unsaid = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": { spec: { url: PREVIEW_URL } } });
    const kept = await new BlaxelProvider(signedIn, unsaid.http).create("realm-h1", { ...SPEC, region: "auto" });
    expect(unsaid.calls[1]!.body).toMatchObject({ spec: { region: "auto" } });
    expect(kept).not.toHaveProperty("region");
  });

  it("leaves the lifecycle out when no expiry is set, so the sandbox has none", async () => {
    const b = fakeBlaxel({ "PUT /sandboxes/realm-h1": {} });
    await new BlaxelProvider(signedIn, b.http).update("realm-h1", SPEC, SPEC);
    expect(b.calls[0]!.body).not.toHaveProperty("spec.lifecycle");
  });

  it("says the sandbox is gone rather than putting one back", async () => {
    const b = fakeBlaxel({ "PUT /sandboxes/realm-h1": 404 });
    await expect(new BlaxelProvider(signedIn, b.http).update("realm-h1", SPEC, SPEC)).rejects.toThrow(/no sandbox realm-h1/);
  });

  it("answers yes only once Blaxel says DEPLOYED and the sandbox's own process list answers too", async () => {
    let status = "DEPLOYING";
    let sandboxSays = 200;
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": () => ({ ...SANDBOX, status }), "GET /process": () => (sandboxSays === 200 ? [] : sandboxSays) });
    const p = new BlaxelProvider(signedIn, b.http);
    // The old sandbox still answers for a moment after the PUT.
    expect(await p.answers("realm-h1")).toBe(false);
    status = "FAILED";
    expect(await p.answers("realm-h1")).toBe(false);
    status = "DEPLOYED";
    sandboxSays = 404;
    expect(await p.answers("realm-h1")).toBe(false);
    sandboxSays = 503;
    expect(await p.answers("realm-h1")).toBe(false);
    sandboxSays = 200;
    expect(await p.answers("realm-h1")).toBe(true);
    expect(b.calls.at(-1)).toMatchObject({ url: "https://sbx-realm-h1.us-pdx-1.bl.run/process", headers: { authorization: "Bearer tok", "x-blaxel-workspace": "ws-one" } });
  });

  it("answers no when the sandbox cannot be reached at all", async () => {
    const http = (async (url: string) => {
      if (url.endsWith("/process")) throw new TypeError("fetch failed");
      return new Response(JSON.stringify(SANDBOX), { status: 200 });
    }) as typeof fetch;
    expect(await new BlaxelProvider(signedIn, http).answers("realm-h1")).toBe(false);
  });

  it("deletes the volume again when the sandbox cannot be made", async () => {
    const b = fakeBlaxel({ "POST /volumes": {}, "POST /sandboxes": 400, "DELETE /volumes/realm-h1-home": {} });
    await expect(new BlaxelProvider(signedIn, b.http).create("realm-h1", SPEC)).rejects.toThrow(/Blaxel refused POST \/sandboxes: 400/);
    expect(b.said()).toEqual(["POST /volumes", "POST /sandboxes", "DELETE /volumes/realm-h1-home"]);
  });

  it("deletes the sandbox and the volume when the preview cannot be made", async () => {
    let gone = false;
    const b = fakeBlaxel({
      "POST /volumes": {}, "POST /sandboxes": SANDBOX, "POST /sandboxes/realm-h1/previews": 500,
      "GET /sandboxes/realm-h1": () => (gone ? 404 : SANDBOX),
      "DELETE /sandboxes/realm-h1": () => { gone = true; return {}; },
      "DELETE /volumes/realm-h1-home": {},
    });
    await expect(new BlaxelProvider(signedIn, b.http, noWait).create("realm-h1", SPEC)).rejects.toThrow(/500/);
    expect(b.said()).toContain("DELETE /sandboxes/realm-h1");
    expect(b.said().at(-1)).toBe("DELETE /volumes/realm-h1-home");
  });

  it("has nothing to start or pause: Blaxel puts it on standby and wakes it by itself", async () => {
    const b = fakeBlaxel({});
    const p = new BlaxelProvider(signedIn, b.http);
    await p.start("realm-h1");
    await p.pause("realm-h1");
    expect(p.pauseKind).toBe("standby");
    expect(b.calls).toEqual([]);
  });

  it("destroys the sandbox, waits until it is gone, then deletes its volume", async () => {
    let reads = 0;
    const b = fakeBlaxel({
      "GET /sandboxes/realm-h1": () => (++reads <= 2 ? SANDBOX : 404),
      "DELETE /sandboxes/realm-h1": {},
      "DELETE /volumes/realm-h1-home": {},
    });
    const waited: number[] = [];
    await new BlaxelProvider(signedIn, b.http, async (ms) => { waited.push(ms); }).destroy("realm-h1");
    expect(b.said()).toEqual(["GET /sandboxes/realm-h1", "DELETE /sandboxes/realm-h1", "GET /sandboxes/realm-h1", "GET /sandboxes/realm-h1", "DELETE /volumes/realm-h1-home"]);
    expect(waited).toEqual([2000]);
  });

  it("takes a sandbox Blaxel still answers as TERMINATED for gone, and deletes its volume", async () => {
    let reads = 0;
    const b = fakeBlaxel({
      "GET /sandboxes/realm-h1": () => (++reads === 1 ? SANDBOX : { ...SANDBOX, status: "TERMINATED" }),
      "DELETE /sandboxes/realm-h1": {},
      "DELETE /volumes/realm-h1-home": {},
    });
    const p = new BlaxelProvider(signedIn, b.http, noWait);
    await p.destroy("realm-h1");
    expect(b.said()).toEqual(["GET /sandboxes/realm-h1", "DELETE /sandboxes/realm-h1", "GET /sandboxes/realm-h1", "DELETE /volumes/realm-h1-home"]);
    expect(await p.state("realm-h1")).toBeNull();
  });

  it("still deletes the volume when the sandbox is already gone, and calls an already-deleted volume done", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": 404, "DELETE /volumes/realm-h1-home": 404 });
    await new BlaxelProvider(signedIn, b.http).destroy("realm-h1");
    expect(b.said()).toEqual(["GET /sandboxes/realm-h1", "GET /sandboxes/realm-h1", "DELETE /volumes/realm-h1-home"]);
  });

  it("deletes the volume it made with the sandbox even when the sandbox no longer lists it", async () => {
    let gone = false;
    const b = fakeBlaxel({
      "GET /sandboxes/realm-h1": () => (gone ? 404 : { ...SANDBOX, spec: { volumes: [] } }),
      "DELETE /sandboxes/realm-h1": () => { gone = true; return {}; },
      "DELETE /volumes/realm-h1-home": {},
    });
    await new BlaxelProvider(signedIn, b.http, noWait).destroy("realm-h1");
    expect(b.said().at(-1)).toBe("DELETE /volumes/realm-h1-home");
  });

  it("keeps the volume and says so when the sandbox never goes", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": SANDBOX, "DELETE /sandboxes/realm-h1": {} });
    await expect(new BlaxelProvider(signedIn, b.http, noWait).destroy("realm-h1")).rejects.toThrow(/still deleting/);
    expect(b.said()).not.toContain("DELETE /volumes/realm-h1-home");
  });

  it("reads the sandbox's status, standby as paused, and null once Blaxel has no such sandbox", async () => {
    const status = (s: string, state?: string) => new BlaxelProvider(signedIn, fakeBlaxel({ "GET /sandboxes/realm-h1": { ...SANDBOX, status: s, state } }).http).state("realm-h1");
    expect(await status("DEPLOYED")).toBe("running");
    expect(await status("STANDBY")).toBe("paused");
    // How a real sandbox answers on standby and awake (Dec 29 2026): `status` stays DEPLOYED.
    expect(await status(ASLEEP.status, ASLEEP.state)).toBe("paused");
    expect(await status(AWAKE.status, AWAKE.state)).toBe("running");
    expect(await status("DEPLOYING", "STANDBY")).toBe("creating");
    expect(await status("DEPLOYING")).toBe("creating");
    expect(await status("FAILED")).toBe("failed");
    expect(await status("SOMETHING-NEW")).toBe("unknown");
    expect(await new BlaxelProvider(signedIn, fakeBlaxel({ "GET /sandboxes/realm-h1": 404 }).http).state("realm-h1")).toBeNull();
    await expect(new BlaxelProvider(signedIn, fakeBlaxel({ "GET /sandboxes/realm-h1": 403 }).http).state("realm-h1")).rejects.toThrow(/403/);
  });

  it("answers the preview URL as the endpoint, or null when there is no preview", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1/previews/realm": { spec: { url: PREVIEW_URL } } });
    expect(await new BlaxelProvider(signedIn, b.http).endpoint("realm-h1")).toEqual({ kind: "preview", url: PREVIEW_URL });
    expect(await new BlaxelProvider(signedIn, fakeBlaxel({ "GET /sandboxes/realm-h1/previews/realm": 404 }).http).endpoint("realm-h1")).toBeNull();
  });

  it("makes a preview token that expires when asked", async () => {
    const at = new Date("2026-12-05T12:00:00Z");
    const b = fakeBlaxel({ "POST /sandboxes/realm-h1/previews/realm/tokens": { spec: { token: "pv-tok", expiresAt: at.toISOString() } } });
    expect(await new BlaxelProvider(signedIn, b.http).previewToken("realm-h1", at)).toEqual({ value: "pv-tok", expiresAt: at });
    expect(b.calls[0]!.body).toMatchObject({ spec: { expiresAt: "2026-12-05T12:00:00.000Z" } });
  });

  it("locks each request to the host with a day-long preview token", async () => {
    const b = fakeBlaxel({ "POST /sandboxes/realm-h1/previews/realm/tokens": { spec: { token: "pv-tok" } } });
    expect(await new BlaxelProvider(signedIn, b.http).accessHeaders("realm-h1")).toEqual({ "X-Blaxel-Preview-Token": "pv-tok" });
    const asked = Date.parse((b.calls[0]!.body as { spec: { expiresAt: string } }).spec.expiresAt) - Date.now();
    expect(asked).toBeGreaterThan(86_000_000);
    expect(asked).toBeLessThanOrEqual(86_400_000);
  });

  it("reuses a sandbox's preview token until an hour before it ends, then makes a new one", async () => {
    let now = Date.parse("2026-12-05T12:00:00Z");
    let made = 0;
    const b = fakeBlaxel({ "POST /sandboxes/realm-h1/previews/realm/tokens": () => ({ spec: { token: `pv-${++made}`, expiresAt: new Date(now + 86_400_000).toISOString() } }) });
    const p = new BlaxelProvider(signedIn, b.http, noWait, () => now);
    expect(await p.accessHeaders("realm-h1")).toEqual({ "X-Blaxel-Preview-Token": "pv-1" });
    now += 22 * 3_600_000;
    expect(await p.accessHeaders("realm-h1")).toEqual({ "X-Blaxel-Preview-Token": "pv-1" });
    now += 2 * 3_600_000 - 60_000;
    expect(await p.accessHeaders("realm-h1")).toEqual({ "X-Blaxel-Preview-Token": "pv-2" });
    expect(b.said()).toEqual(["POST /sandboxes/realm-h1/previews/realm/tokens", "POST /sandboxes/realm-h1/previews/realm/tokens"]);
  });

  it("makes a new preview token in place of a kept one the preview refused, though the kept one has hours left", async () => {
    let made = 0;
    const b = fakeBlaxel({ "POST /sandboxes/realm-h1/previews/realm/tokens": () => ({ spec: { token: `pv-${++made}` } }) });
    const p = new BlaxelProvider(signedIn, b.http);
    expect(await p.accessHeaders("realm-h1")).toEqual({ "X-Blaxel-Preview-Token": "pv-1" });
    expect(await p.accessHeaders("realm-h1", true)).toEqual({ "X-Blaxel-Preview-Token": "pv-2" });
    expect(await p.accessHeaders("realm-h1")).toEqual({ "X-Blaxel-Preview-Token": "pv-2" });
    expect(made).toBe(2);
  });

  it("takes the end it asked for when Blaxel answers one it cannot read, so the token is still renewed", async () => {
    let now = Date.parse("2026-12-05T12:00:00Z");
    let made = 0;
    const b = fakeBlaxel({ "POST /sandboxes/realm-h1/previews/realm/tokens": () => ({ spec: { token: `pv-${++made}`, expiresAt: "soon" } }) });
    const p = new BlaxelProvider(signedIn, b.http, noWait, () => now);
    await p.accessHeaders("realm-h1");
    now += 23.5 * 3_600_000;
    expect(await p.accessHeaders("realm-h1")).toEqual({ "X-Blaxel-Preview-Token": "pv-2" });
  });

  it("prices compute by memory per active second, and a paused host by its volume and snapshot", () => {
    const p = new BlaxelProvider(signedIn, fakeBlaxel({}).http);
    expect(p.estimate(SPEC)).toMatchObject({ runningPerHour: 0.3312, pausedPerMonth: 2.56 });
    expect(p.estimate({ ...SPEC, size: "4096" }).runningPerHour).toBe(0.1656);
    expect(() => p.estimate({ ...SPEC, size: "large" })).toThrow(/memory size in MB/);
  });

  it("says in plain words that the plan does not allow a volume that size, and makes nothing else", async () => {
    const b = fakeBlaxel({ "POST /volumes": answering(400, OVER_LIMIT) });
    const failed = await new BlaxelProvider(signedIn, b.http).create("realm-h1", { ...SPEC, diskGb: 10 }).catch((e: CtlError) => e);
    expect(failed).toMatchObject({ code: "CLOUD_OVER_LIMIT" });
    expect((failed as Error).message).toBe("Blaxel's plan does not allow a volume that size (Blaxel says: Volume size 10240MB exceeds maximum allowed size). Pick a smaller volume, or raise the plan's limit in Blaxel.");
    expect(b.said()).toEqual(["POST /volumes"]);
  });

  it("says the same when a volume cannot grow past the plan's limit, and passes any other refusal on", async () => {
    const over = fakeBlaxel({ "PUT /volumes/realm-h1-home": answering(400, { ...OVER_LIMIT, message: "Volume size 9216MB exceeds maximum allowed size" }) });
    await expect(new BlaxelProvider(signedIn, over.http).growDisk("realm-h1", { ...SPEC, diskGb: 9 }))
      .rejects.toThrow(/^Blaxel's plan does not allow a volume that size \(Blaxel says: Volume size 9216MB exceeds/);
    const other = fakeBlaxel({ "PUT /volumes/realm-h1-home": answering(400, { code: "BAD_REQUEST", message: "nope" }) });
    await expect(new BlaxelProvider(signedIn, other.http).growDisk("realm-h1", SPEC)).rejects.toMatchObject({ code: "CLOUD_PROVIDER_FAILED" });
  });

  it("finds a sandbox of that name only when Realm made it, with its preview and its state", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": ASLEEP, "GET /sandboxes/realm-h1/previews/realm": { spec: { url: PREVIEW_URL } } });
    expect(await new BlaxelProvider(signedIn, b.http).findByName("realm-h1")).toEqual({ providerRef: "realm-h1", endpoint: { kind: "preview", url: PREVIEW_URL }, state: "paused" });
    const theirs = fakeBlaxel({ "GET /sandboxes/realm-h1": { ...ASLEEP, metadata: { ...ASLEEP.metadata, labels: { team: "web" } } } });
    expect(await new BlaxelProvider(signedIn, theirs.http).findByName("realm-h1")).toBeNull();
    expect(theirs.said()).toEqual(["GET /sandboxes/realm-h1"]);
    for (const none of [404, { ...ASLEEP, status: "TERMINATED" }]) {
      expect(await new BlaxelProvider(signedIn, fakeBlaxel({ "GET /sandboxes/realm-h1": none }).http).findByName("realm-h1")).toBeNull();
    }
  });

  it("throws when the lookup fails, so a sandbox that bills is never taken for none", async () => {
    for (const status of [401, 500]) {
      await expect(new BlaxelProvider(signedIn, fakeBlaxel({ "GET /sandboxes/realm-h1": status }).http).findByName("realm-h1")).rejects.toThrow(new RegExp(String(status)));
    }
  });

  it("lists Realm's sandboxes and each of its volumes whose sandbox is gone, and nothing of the person's own", async () => {
    const volume = (name: string, attachedTo = "") => ({ metadata: { name }, spec: { region: "us-pdx-1", size: 8 }, state: { attachedTo } });
    const b = fakeBlaxel({
      "GET /sandboxes": [ASLEEP, { ...AWAKE, metadata: { name: "mine", labels: { team: "web" } } }, { ...AWAKE, metadata: { name: "realm-old", labels: { "made-by": "realm" } }, status: "TERMINATED" }],
      "GET /volumes": [volume("realm-h1-home", "sandbox:realm-h1"), volume("realm-h2-home"), volume("realm-old-home"), volume("theirs-home"), volume("data"), volume("realm-h3-home")],
      "GET /volumes/realm-h2-home": { metadata: { name: "realm-h2-home", labels: { "made-by": "realm" } }, spec: { size: 8192 } },
      "GET /volumes/realm-old-home": { metadata: { name: "realm-old-home", labels: { "made-by": "realm" } }, spec: { size: 8192 } },
      "GET /volumes/theirs-home": { metadata: { name: "theirs-home", labels: {} }, spec: { size: 8192 } },
      "GET /volumes/data": { metadata: { name: "data" }, spec: { size: 8192 } },
      "GET /volumes/realm-h3-home": 404,
    });
    expect(await new BlaxelProvider(signedIn, b.http).listMade()).toEqual([
      { kind: "machine", name: "realm-h1", ref: "realm-h1", of: null, perHour: 0.1656, perMonth: null, consoleUrl: null },
      { kind: "volume", name: "realm-h2-home", ref: "realm-h2-home", of: "realm-h2", perHour: null, perMonth: 0.96, consoleUrl: null },
      { kind: "volume", name: "realm-old-home", ref: "realm-old-home", of: "realm-old", perHour: null, perMonth: 0.96, consoleUrl: null },
    ]);
    expect(b.said()).not.toContain("GET /volumes/realm-h1-home");
  });

  it("does not list a volume whose sandbox is still there though Blaxel says it is not attached", async () => {
    const b = fakeBlaxel({ "GET /sandboxes": [ASLEEP], "GET /volumes": [{ metadata: { name: "realm-h1-home" }, state: { attachedTo: "" } }] });
    expect(await new BlaxelProvider(signedIn, b.http).listMade()).toEqual([expect.objectContaining({ kind: "machine", name: "realm-h1" })]);
    expect(b.said()).not.toContain("GET /volumes/realm-h1-home");
  });

  it("follows a list Blaxel answers in pages", async () => {
    const b = fakeBlaxel({
      "GET /sandboxes": { data: [ASLEEP], meta: { hasMore: true, nextCursor: "c/2" } },
      "GET /sandboxes?cursor=c%2F2": { data: [{ ...AWAKE, metadata: { name: "realm-h2", labels: { "made-by": "realm" } } }], meta: { hasMore: false, nextCursor: "" } },
      "GET /volumes": { data: [], meta: { hasMore: false } },
    });
    expect((await new BlaxelProvider(signedIn, b.http).listMade()).map((m) => m.name)).toEqual(["realm-h1", "realm-h2"]);
  });

  it("throws rather than listing less when a list cannot be read", async () => {
    const b = fakeBlaxel({ "GET /sandboxes": [ASLEEP], "GET /volumes": 500 });
    await expect(new BlaxelProvider(signedIn, b.http).listMade()).rejects.toThrow(/500/);
  });

  it("refuses a redirect without following it or saying where it pointed", async () => {
    const asked: RequestInit[] = [];
    const http = (async (_url: string, init: RequestInit) => {
      asked.push(init);
      return new Response("", { status: 307, headers: { location: "https://elsewhere.example/v0/sandboxes/realm-h1" } });
    }) as unknown as typeof fetch;
    const failed = await new BlaxelProvider(signedIn, http).update("realm-h1", { ...SPEC, blaxel: { ...BlaxelSandboxOptionsSchema.parse({}), envs: [{ name: "NEW", value: "n3w", secret: true }] } }, SPEC)
      .catch((e: Error) => e);
    expect((failed as Error).message).toBe("Blaxel answered GET /sandboxes/realm-h1 with a redirect (307), which Realm does not follow");
    expect(asked.every((init) => init.redirect === "manual")).toBe(true);
    expect((failed as Error).message).not.toContain("elsewhere");
  });

  it("does not repeat an answer that is not JSON, which could hold a variable's value", async () => {
    const http = (async () => new Response("B7_ONE=one-real-1 <html>", { status: 200 })) as unknown as typeof fetch;
    const failed = await new BlaxelProvider(signedIn, http).state("realm-h1").catch((e: Error) => e);
    expect((failed as Error).message).toBe("Blaxel answered GET /sandboxes/realm-h1 with something that is not JSON");
  });
});

describe("holding a sandbox awake", () => {
  it("runs a keep-alive sleep with no timeout through the sandbox's own API, with the user's sign-in", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": SANDBOX, "POST /process": {}, "DELETE /process/realm-keep-awake/kill": {} });
    const api = await new BlaxelProvider(signedIn, b.http).sandboxApi("realm-h1");
    await api.holdAwake();
    await api.releaseAwake();
    expect(b.calls[1]).toMatchObject({
      url: "https://sbx-realm-h1.us-pdx-1.bl.run/process",
      headers: { authorization: "Bearer tok", "x-blaxel-workspace": "ws-one" },
      body: { name: "realm-keep-awake", command: "sleep infinity", keepAlive: true, timeout: 0 },
    });
    expect(b.calls[2]!.url).toBe("https://sbx-realm-h1.us-pdx-1.bl.run/process/realm-keep-awake/kill");
  });

  it("calls releasing a keep-alive that is not held done", async () => {
    const b = fakeBlaxel({ "DELETE /process/realm-keep-awake/kill": 404 });
    await new SandboxApi("https://sbx.example", {}, b.http).releaseAwake();
    await expect(new SandboxApi("https://sbx.example", {}, fakeBlaxel({ "DELETE /process/realm-keep-awake/kill": 500 }).http).releaseAwake()).rejects.toThrow(/500/);
  });
});

describe("running commands in a sandbox", () => {
  it("runs them through the sandbox's own process API with the user's sign-in, and says when the sandbox is gone", async () => {
    const b = fakeBlaxel({ "GET /sandboxes/realm-h1": SANDBOX, "POST /process": {} });
    const http = (async (url: string, init: RequestInit) => (url.includes("/wait?") ? Response.json({ status: "completed", exitCode: 0, stdout: "hi", stderr: "" }) : b.http(url, init))) as typeof fetch;
    const shell = await new BlaxelProvider(signedIn, http).exec("realm-h1");
    expect(await shell.run("echo hi")).toEqual({ code: 0, stdout: "hi", stderr: "" });
    expect(b.calls[1]!.body).toMatchObject({ env: { REALM_COMMAND: "echo hi", HOME: BLAXEL_HOME } });
    expect(b.calls[1]).toMatchObject({ url: "https://sbx-realm-h1.us-pdx-1.bl.run/process", headers: { authorization: "Bearer tok", "x-blaxel-workspace": "ws-one" } });
    await expect(new BlaxelProvider(signedIn, fakeBlaxel({ "GET /sandboxes/realm-h1": 404 }).http).exec("realm-h1")).rejects.toMatchObject({ code: "CLOUD_HOST_GONE" });
  });
});

describe("Blaxel's lifecycle signals", () => {
  function fakeProcess() {
    const handlers = new Map<string, () => void>();
    const proc = {
      on: vi.fn((sig: string, fn: () => void) => { handlers.set(sig, fn); return proc; }),
      off: vi.fn((sig: string) => { handlers.delete(sig); return proc; }),
      exit: vi.fn(),
    };
    return { proc, handlers, raise: async (sig: string) => { handlers.get(sig)!(); await new Promise((r) => setTimeout(r, 0)); } };
  }

  it("before standby releases the keep-alive, then flushes, and keeps running", async () => {
    const order: string[] = [];
    const p = fakeProcess();
    onBlaxelLifecycle({ releaseAwake: async () => { order.push("release"); } },
      { beforeStandby: async () => { order.push("standby"); }, beforeDelete: async () => { order.push("delete"); } }, p.proc as never);
    await p.raise("SIGUSR2");
    expect(order).toEqual(["release", "standby"]);
    expect(p.proc.exit).not.toHaveBeenCalled();
  });

  it("before delete releases the keep-alive, flushes and exits, even when the release fails", async () => {
    const order: string[] = [];
    const p = fakeProcess();
    onBlaxelLifecycle({ releaseAwake: async () => { order.push("release"); throw new Error("api down"); } },
      { beforeStandby: async () => {}, beforeDelete: async () => { order.push("delete"); } }, p.proc as never);
    await p.raise("SIGTERM");
    expect(order).toEqual(["release", "delete"]);
    expect(p.proc.exit).toHaveBeenCalledWith(0);
  });

  it("tells Blaxel it is ready for standby once it has flushed, even when the flush failed, so standby does not wait out the grace", async () => {
    for (const flush of [async () => {}, async () => { throw new Error("database is locked"); }]) {
      const order: string[] = [];
      const p = fakeProcess();
      onBlaxelLifecycle({ releaseAwake: async () => { order.push("release"); } },
        { beforeStandby: async () => { order.push("flush"); await flush(); }, beforeDelete: async () => {} }, p.proc as never, async () => { order.push("ready"); });
      await p.raise("SIGUSR2");
      expect(order).toEqual(["release", "flush", "ready"]);
    }
  });

  it("writes done to Blaxel's ready file, and nothing where Blaxel named none", async () => {
    const file = join(tempDir("realm-bl-ready-"), "ready");
    await standbyReady({ BLAXEL_STANDBY_READY_FILE: file });
    expect(readFileSync(file, "utf8")).toBe("done");
    await expect(standbyReady({})).resolves.toBeUndefined();
  });

  it("takes both handlers off again", () => {
    const p = fakeProcess();
    onBlaxelLifecycle({ releaseAwake: async () => {} }, { beforeStandby: async () => {}, beforeDelete: async () => {} }, p.proc as never)();
    expect(p.handlers.size).toBe(0);
  });
});
