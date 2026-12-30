import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CloudStoredAccountSchema, newId } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { SettingsStore } from "../store/settings";
import { keychainService, type RunFile } from "../cloud-spend/keychain";
import { cloudDrivers, OFFERED_IN_ADD } from "../computers/drivers";
import { browserLogin, CloudAccounts, type Login } from "./accounts";
import { AwsProvider } from "./aws";
import { BlaxelProvider } from "./blaxel";
import { cliEnv, type CliEnvOf } from "./cli-env";
import { DisconnectedAccounts } from "./disconnected";
import { GcpProvider, type Gcloud } from "./gcp";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";
import { CloudService } from "./service";

const SA_KEY = JSON.stringify({ type: "service_account", client_email: "stub-agent-1@stub-project.iam.gserviceaccount.com", private_key: "k", project_id: "stub-project" });

/** The login Keychain, as `security` answers: items by service, exit 44 for one that is not there. */
function keychain() {
  const items = new Map<string, { account: string; secret: string }>();
  const missing = () => Object.assign(new Error("not found"), { code: 44 });
  const run: RunFile = async (_cmd, args, input) => {
    if (args[0] === "-i") {
      const m = /-s "([^"]+)" -a "([^"]+)" -X ([0-9a-f]+)/.exec(input ?? "")!;
      items.set(m[1]!, { account: m[2]!, secret: Buffer.from(m[3]!, "hex").toString("utf8") });
      return { stdout: "" };
    }
    const item = items.get(args[2]!);
    if (args[0] === "delete-generic-password") {
      if (!item) throw missing();
      items.delete(args[2]!);
      return { stdout: "" };
    }
    if (!item) throw missing();
    return { stdout: args.includes("-w") ? `${item.secret}\n` : `"acct"<blob>="${item.account}"\n` };
  };
  return { items, run };
}

type Call = { cli: string; args: string; env: NodeJS.ProcessEnv };

function setup(opts: { awsAccount?: string | null } = {}) {
  const home = tempDir("realm-cloud-accounts-");
  const db = openDatabase(join(home, "realm.db"));
  const settings = new SettingsStore(db);
  const keys = keychain();
  const securityCalls: string[][] = [];
  const security: RunFile = (cmd, args, input) => { securityCalls.push(args); return keys.run(cmd, args, input); };
  const calls: Call[] = [];
  const record = (cli: string) => (envOf: CliEnvOf) => async (args: string[]) => {
    const env = cliEnv(await envOf(), { HOME: "/Users/someone", AWS_PROFILE: "mine", GOOGLE_APPLICATION_CREDENTIALS: "/Users/someone/key.json" });
    calls.push({ cli, args: args.join(" "), env });
    return env;
  };
  const gcloudIn = (envOf: CliEnvOf): Gcloud => async (args) => {
    await record("gcloud")(envOf)(args);
    const said = args.join(" ");
    if (said.startsWith("auth list")) return [{ account: "you@example.com" }];
    return null;
  };
  const awsIn = (envOf: CliEnvOf) => async (args: string[]) => {
    await record("aws")(envOf)(args);
    return { Account: opts.awsAccount === undefined ? "000000000000" : opts.awsAccount };
  };
  const logins: Call[] = [];
  const login: Login = async (cli, args, env) => {
    logins.push({ cli, args: args.join(" "), env });
    if (cli === "bl") {
      mkdirSync(join(env.HOME!, ".blaxel"), { recursive: true });
      writeFileSync(join(env.HOME!, ".blaxel", "config.yaml"), "context:\n  workspace: stub-workspace\n");
    }
  };
  const blaxelCalls: string[] = [];
  const http = (async (url: string, init: RequestInit) => {
    blaxelCalls.push(`${init.method} ${url.replace(/^https:\/\/[^/]+\/v0/, "")} ${(init.headers as Record<string, string>).authorization ?? ""}`);
    return new Response(JSON.stringify(url.endsWith("/previews") ? { spec: { url: "https://h.preview.bl.run" } } : {}), { status: 200 });
  }) as typeof fetch;
  const accounts = new CloudAccounts({ home, settings, keychain: security, login, gcloudIn, awsIn, http, clock: () => 7 });

  const cliCalls: string[] = [];
  const cliGcloud: Gcloud = async (args) => {
    const said = args.join(" ");
    cliCalls.push(said);
    if (said.startsWith("auth list")) return [{ account: "you@example.com" }];
    if (said.startsWith("billing")) return [];
    return null;
  };
  const store = new CloudHostsStore(db);
  const gcp = new GcpProvider(cliGcloud, () => "cli-project");
  const ec2 = new AwsProvider(async () => ({ Account: "000000000000" }));
  const blaxel = new BlaxelProvider(async () => ({ workspace: "stub-workspace", token: "cli-token" }), http);
  const standIns = new Set<string>();
  const cloud = new CloudService({
    gcloud: cliGcloud, aws: async () => ({ Account: "000000000000" }), az: async () => { throw new Error("unexpected az"); }, settings, gcp, ec2, blaxel, blaxelWorkspace: () => "stub-workspace",
    disconnected: new DisconnectedAccounts(settings), accounts, standIn: (p) => standIns.has(p),
    hosts: new CloudHostService(store, new CloudProviders(cloudDrivers({ gcp, aws: ec2, blaxel }, (id) => {
      const a = accounts.get(id);
      return a ? accounts.provider(a) : undefined;
    }))),
  });
  return { home, accounts, keys, securityCalls, calls, logins, cloud, cliCalls, blaxelCalls, store, standIns };
}

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("CloudAccounts", () => {
  it("keeps a Google key in the Keychain and gcloud's config under the Realm home, never the user's own", async () => {
    const { accounts, keys, calls, home } = setup();
    const account = await accounts.add({ provider: "gcp", method: "key", secret: SA_KEY });
    const dir = join(home, "cloud-accounts", account.id);
    expect(account).toMatchObject({ provider: "gcp", name: "stub-agent-1@stub-project.iam.gserviceaccount.com", project: "stub-project", method: "key" });
    expect(keys.items.get(keychainService(`realm-cloud-gcp-${account.id}`, home))).toEqual({ account: account.name, secret: SA_KEY });
    expect(calls).toEqual([{ cli: "gcloud", args: `auth activate-service-account --key-file=${join(dir, "key.json")}`, env: expect.objectContaining({ CLOUDSDK_CONFIG: join(dir, "gcloud") }) }]);
    expect(calls[0]!.env.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();
    // The key file is there only while gcloud reads it.
    expect(existsSync(join(dir, "key.json"))).toBe(false);
  });

  it("hands an AWS key to the aws CLI through the environment, past the user's own profile", async () => {
    const { accounts, calls, home } = setup();
    const account = await accounts.add({ provider: "aws", method: "key", keyId: "AKIASTUB", secret: "stub-secret" });
    const dir = join(home, "cloud-accounts", account.id);
    expect(account.name).toBe("000000000000");
    expect(calls[0]!.env).toMatchObject({
      AWS_ACCESS_KEY_ID: "AKIASTUB", AWS_SECRET_ACCESS_KEY: "stub-secret",
      AWS_SHARED_CREDENTIALS_FILE: join(dir, "aws", "credentials"), AWS_CONFIG_FILE: join(dir, "aws", "config"),
    });
    expect(calls[0]!.env.AWS_PROFILE).toBeUndefined();
  });

  it("leaves nothing behind when a key is refused: no Keychain item, folder or record", async () => {
    const { accounts, keys, home } = setup({ awsAccount: null });
    await expect(accounts.add({ provider: "aws", method: "key", keyId: "AKIASTUB", secret: "bad" })).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT" });
    expect(keys.items.size).toBe(0);
    expect(readdirSync(join(home, "cloud-accounts"))).toEqual([]);
    expect(accounts.list()).toEqual([]);
    await expect(accounts.add({ provider: "gcp", method: "key", secret: "{}" })).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_KEY" });
    expect(keys.items.size).toBe(0);
  });

  it("signs in through each CLI's browser login with the account's own folder as its config", async () => {
    const { accounts, logins, calls, home } = setup();
    const google = await accounts.add({ provider: "gcp", method: "browser", project: "stub-project" });
    const blaxel = await accounts.add({ provider: "blaxel", method: "browser" });
    expect(logins.map((l) => `${l.cli} ${l.args}`)).toEqual(["gcloud auth login --brief", "bl login"]);
    expect(logins[0]!.env.CLOUDSDK_CONFIG).toBe(join(home, "cloud-accounts", google.id, "gcloud"));
    expect(logins[1]!.env.HOME).toBe(join(home, "cloud-accounts", blaxel.id));
    expect(calls.map((c) => c.env.CLOUDSDK_CONFIG)).toEqual([join(home, "cloud-accounts", google.id, "gcloud")]);
    expect([google.name, google.project, blaxel.name]).toEqual(["you@example.com", "stub-project", "stub-workspace"]);
  });

  it.each([
    ["a service account's email", { provider: "gcp", method: "key", secret: JSON.stringify({ type: "service_account", client_email: "stub@example.com\ndelete-keychain stub" }) }],
    ["a service account's email that is not an email", { provider: "gcp", method: "key", secret: JSON.stringify({ type: "service_account", client_email: "stub" }) }],
    ["an access key id", { provider: "aws", method: "key", keyId: "AKIASTUB\ndelete-keychain stub", secret: "s" }],
    ["a Blaxel workspace", { provider: "blaxel", method: "key", keyId: "stub-workspace\ndelete-keychain stub", secret: "s" }],
  ] as const)("refuses %s with a line of its own before any security command runs", async (_what, input) => {
    const { accounts, securityCalls, calls } = setup();
    await expect(accounts.add(input)).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_KEY" });
    expect([securityCalls, calls, accounts.list()]).toEqual([[], [], []]);
  });

  it("reads no stored record whose id is not one Realm makes, so no folder outside its own is deleted", () => {
    const record = { id: newId(), provider: "blaxel", name: "stub-workspace", method: "key", addedAt: 7 };
    expect(CloudStoredAccountSchema.safeParse(record).success).toBe(true);
    for (const id of ["../..", ".", "a/b", record.id.toLowerCase(), `${record.id}\n`]) {
      expect(CloudStoredAccountSchema.safeParse({ ...record, id }).success).toBe(false);
    }
  });

  it("names no folder outside cloud-accounts", () => {
    const { accounts, home } = setup();
    for (const id of ["../..", "..", ".", "", "a/b", "/tmp"]) expect(() => accounts.dir(id)).toThrow(/is stored/);
    expect(accounts.dir("stub")).toBe(join(home, "cloud-accounts", "stub"));
  });

  it("keeps the account's folder, where gcloud copies the key, to the user alone", async () => {
    const { accounts } = setup();
    const account = await accounts.add({ provider: "gcp", method: "key", secret: SA_KEY });
    const mode = () => statSync(accounts.dir(account.id)).mode & 0o777;
    expect(mode()).toBe(0o700);
    chmodSync(accounts.dir(account.id), 0o755);
    await accounts.env(account);
    expect(mode()).toBe(0o700);
  });

  it("takes the user's impersonation and proxy settings out of a Google account's calls", async () => {
    const { accounts } = setup();
    const account = await accounts.add({ provider: "gcp", method: "browser" });
    const theirs = Object.fromEntries(["AUTH_IMPERSONATE_SERVICE_ACCOUNT", "PROXY_TYPE", "PROXY_ADDRESS", "PROXY_PORT", "PROXY_RDNS", "PROXY_USERNAME", "PROXY_PASSWORD"].map((k) => [`CLOUDSDK_${k}`, "mine"]));
    expect(Object.values(cliEnv(await accounts.env(account), theirs))).not.toContain("mine");
  });

  it("refuses a second copy of an account it already stores, and deletes what the copy made", async () => {
    const { accounts, keys } = setup();
    await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "k1" });
    await expect(accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "k2" })).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_EXISTS" });
    expect([...keys.items.values()].map((i) => i.secret)).toEqual(["k1"]);
    expect(accounts.list()).toHaveLength(1);
  });

  it("removing an account deletes its Keychain item and folder, and its default falls back to the CLI", async () => {
    const { accounts, keys, home } = setup();
    const account = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "k1" });
    accounts.setDefault("blaxel", account.id);
    expect(accounts.defaults()).toEqual({ gcp: "cli", aws: "cli", blaxel: account.id, azure: "cli" });
    await accounts.remove(account.id);
    expect(keys.items.size).toBe(0);
    expect(existsSync(join(home, "cloud-accounts", account.id))).toBe(false);
    expect(accounts.defaults().blaxel).toBe("cli");
  });
});

describe("CloudAccounts in a home other than the default", () => {
  it("removing an account deletes only this home's item, and the default home's item under the same id stays", async () => {
    const { accounts, keys, securityCalls, home } = setup();
    const account = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "k1" });
    const own = keychainService(`realm-cloud-blaxel-${account.id}`, home);
    expect(own).not.toBe(`realm-cloud-blaxel-${account.id}`);
    expect([...keys.items.keys()]).toEqual([own]);
    // A copied realm.db keeps its account ids, so the default home has an item under the bare name.
    keys.items.set(`realm-cloud-blaxel-${account.id}`, { account: "stub-workspace", secret: "real" });

    await accounts.remove(account.id);
    expect([...keys.items.keys()]).toEqual([`realm-cloud-blaxel-${account.id}`]);
    expect(securityCalls.filter((c) => c[0] === "delete-generic-password").every((c) => c[2] === own)).toBe(true);
  });

  it("a key added under the bare name before homes had their own names reads as gone, naming this home's item, and the account stays", async () => {
    const { accounts, keys, securityCalls, home } = setup();
    const account = await accounts.add({ provider: "aws", method: "key", keyId: "AKIASTUB", secret: "stub-secret" });
    const own = keychainService(`realm-cloud-aws-${account.id}`, home);
    keys.items.set(`realm-cloud-aws-${account.id}`, keys.items.get(own)!);
    keys.items.delete(own);

    await expect(accounts.env(account)).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT", message: expect.stringContaining(own) });
    expect(accounts.list().map((a) => a.id)).toEqual([account.id]);
    expect(keys.items.has(`realm-cloud-aws-${account.id}`)).toBe(true);
    expect(securityCalls.some((c) => c[0] === "delete-generic-password")).toBe(false);
  });
});

describe("browserLogin", () => {
  const url = "https://accounts.google.com/o/oauth2/auth?client_id=stub";
  const cli = (then: string) => ["-e", `process.stderr.write("Your browser has been opened to visit: ${url}"); ${then}`];

  it.each([
    ["times out", "setInterval(() => {}, 1000)", 2000, "The sign-in timed out before it finished. Try again."],
    ["fails", "process.exit(1)", 30_000, "The sign-in did not finish. Try again."],
  ])("says plainly that the sign-in %s, and leaves the CLI's output to the server log", async (_what, then, timeoutMs, message) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(browserLogin(timeoutMs)(process.execPath, cli(then), process.env)).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT", message });
    expect(log).toHaveBeenCalledWith(expect.stringContaining(url));
    log.mockRestore();
  });
});

describe("CloudService with stored accounts", () => {
  // Add leaves Blaxel out in 3.2; these make sandboxes on purpose, on stored keys.
  beforeEach(() => { vi.spyOn(OFFERED_IN_ADD, "blaxel").mockReturnValue(true); });

  it("makes a machine as the account picked, or as the default, with that account's config and project", async () => {
    const { cloud, accounts, calls, cliCalls, home } = setup();
    const account = await accounts.add({ provider: "gcp", method: "browser", project: "stub-project" });
    calls.length = 0;
    const picked = await cloud.add("gcp", null, undefined, account.id);
    expect(picked.hosts).toMatchObject([{ accountId: account.id, account: "you@example.com" }]);
    expect(calls.map((c) => c.args)).toEqual([
      "auth list --filter=status:ACTIVE",
      "resource-manager org-policies describe compute.requireOsLogin --project=stub-project --effective",
      expect.stringMatching(/^compute instances create realm-\S+ --project=stub-project /),
      expect.stringMatching(/^compute disks add-labels realm-\S+ --project=stub-project /),
    ]);
    expect(calls.every((c) => c.env.CLOUDSDK_CONFIG === join(home, "cloud-accounts", account.id, "gcloud"))).toBe(true);
    expect(cliCalls.some((c) => c.startsWith("compute"))).toBe(false);

    await cloud.add("gcp", null);
    expect(cliCalls.filter((c) => c.startsWith("compute"))).toEqual([expect.stringMatching(/--project=cli-project/), expect.stringMatching(/--project=cli-project/)]);

    const status = await cloud.setDefaultAccount("gcp", account.id);
    expect(status.defaultAccounts.gcp).toBe(account.id);
    expect((await cloud.add("gcp", null)).hosts.filter((h) => h.accountId === account.id)).toHaveLength(2);
  });

  it("drives a stored Blaxel key's sandbox with that key, not the CLI's", async () => {
    const { cloud, accounts, blaxelCalls } = setup();
    const account = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "stub-key" });
    await cloud.add("blaxel", null, undefined, account.id);
    expect(blaxelCalls.length).toBeGreaterThan(0);
    expect(blaxelCalls.every((c) => c.endsWith("Bearer stub-key"))).toBe(true);
  });

  it("gives two stored accounts of one provider a driver each, each with its own key", async () => {
    const { cloud, accounts, blaxelCalls, store } = setup();
    const one = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace-1", secret: "stub-key-1" });
    const two = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace-2", secret: "stub-key-2" });
    const drivers = new CloudProviders(cloudDrivers({}, (id) => accounts.provider(accounts.get(id)!)));
    expect(drivers.get("blaxel", one.id)).not.toBe(drivers.get("blaxel", two.id));
    expect(drivers.get("blaxel", one.id)).toBe(drivers.get("blaxel", one.id));

    await cloud.add("blaxel", null, undefined, one.id);
    expect(blaxelCalls.length).toBeGreaterThan(0);
    expect(blaxelCalls.every((c) => c.endsWith("Bearer stub-key-1"))).toBe(true);
    blaxelCalls.length = 0;
    await cloud.add("blaxel", null, undefined, two.id);
    expect(blaxelCalls.length).toBeGreaterThan(0);
    expect(blaxelCalls.every((c) => c.endsWith("Bearer stub-key-2"))).toBe(true);
    expect(store.list().map((h) => h.accountId)).toEqual([one.id, two.id]);
    expect(cloud.drivers().find((d) => d.id === "blaxel")?.accounts).toEqual([
      { id: null, label: "CLI sign-in" }, { id: one.id, label: "stub-workspace-1" }, { id: two.id, label: "stub-workspace-2" },
    ]);
  });

  it("disconnects a stored account apart from a CLI sign-in with the same name, and hides only its machines", async () => {
    const { cloud, accounts } = setup();
    const account = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "stub-key" });
    await cloud.add("blaxel", null, undefined, account.id);
    await cloud.add("blaxel", null);
    const off = await cloud.disconnect("blaxel", account.id);
    expect(off.hosts.map((h) => h.accountId)).toEqual([null]);
    expect(off.accounts).toMatchObject([{ id: account.id, disconnected: true }]);
    await expect(cloud.add("blaxel", null, undefined, account.id)).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_DISCONNECTED" });
    const back = await cloud.reconnect("blaxel", "stub-workspace", account.id);
    expect(back.hosts).toHaveLength(2);
    expect(back.accounts[0]!.disconnected).toBe(false);
  });

  it("refuses to remove an account that still has a machine, and removes it once the machine is gone", async () => {
    const { cloud, accounts, keys, store } = setup();
    const account = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "stub-key" });
    const [host] = (await cloud.add("blaxel", null, undefined, account.id)).hosts;
    await cloud.disconnect("blaxel", account.id);
    await expect(cloud.removeAccount(account.id)).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_IN_USE" });
    store.delete(host!.id);
    const after = await cloud.removeAccount(account.id);
    expect([after.accounts, after.disconnectedAccounts, keys.items.size]).toEqual([[], [], 0]);
  });

  it("refuses to remove an account while a machine is being added on it, and lets go when the add fails", async () => {
    const { cloud, accounts } = setup();
    const account = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "stub-key" });
    let fail!: (e: Error) => void;
    vi.spyOn(accounts.provider(account), "connect").mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    const adding = cloud.add("blaxel", null, undefined, account.id);
    await expect(cloud.removeAccount(account.id)).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_IN_USE", message: "Wait for the machine being added on stub-workspace to finish." });
    fail(new Error("no capacity"));
    await expect(adding).rejects.toThrow("no capacity");
    expect((await cloud.removeAccount(account.id)).accounts).toEqual([]);
  });

  it("refuses a sandbox on a stored Blaxel key while Add does not offer Blaxel, before the account is looked up", async () => {
    const { cloud, accounts, blaxelCalls } = setup();
    const account = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "stub-key" });
    vi.restoreAllMocks();
    const get = vi.spyOn(accounts, "get");
    await expect(cloud.add("blaxel", null, undefined, account.id)).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    expect([get.mock.calls, blaxelCalls]).toEqual([[], []]);
    expect((await cloud.status()).hosts).toEqual([]);
  });

  it("lets a stand-in make a Blaxel sandbox for the CLI sign-in alone, never on a stored key it does not stand in for", async () => {
    const { cloud, accounts, blaxelCalls, standIns } = setup();
    const account = await accounts.add({ provider: "blaxel", method: "key", keyId: "stub-workspace", secret: "stub-key" });
    vi.restoreAllMocks();
    standIns.add("blaxel");
    await expect(cloud.add("blaxel", null, undefined, account.id)).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    expect(blaxelCalls).toEqual([]);
    expect((await cloud.add("blaxel", null)).hosts).toMatchObject([{ provider: "blaxel", accountId: null }]);
  });

  it("adds no AWS account without REALM_AWS_HOSTS=1", async () => {
    vi.stubEnv("REALM_AWS_HOSTS", undefined);
    const { cloud, keys } = setup();
    await expect(cloud.addAccount({ provider: "aws", method: "key", keyId: "AKIASTUB", secret: "s" })).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    expect(keys.items.size).toBe(0);
  });
});
