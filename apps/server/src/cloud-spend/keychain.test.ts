import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addKeychainItem, cloudAccountKeychainService, decodeSecret, deleteKeychainItem, hasKeychainItem, keychainService, readKeychainItem, type RunFile } from "./keychain";

describe("keychainService", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  /** A scratch HOME, so the default home is `<scratch>/Realm` and never the real one. */
  const scratchHome = () => {
    const home = tempDir("realm-keychain-home-");
    vi.stubEnv("HOME", home);
    return home;
  };

  it("keeps today's bare names in the default home, for cloud spend and stored accounts", () => {
    const home = scratchHome();
    mkdirSync(join(home, "Realm"));
    expect(keychainService("realm-cloud-gcp", join(home, "Realm"))).toBe("realm-cloud-gcp");
    expect(keychainService(cloudAccountKeychainService("blaxel", "acct1"), join(home, "Realm"))).toBe("realm-cloud-blaxel-acct1");
  });

  it("counts the default home reached through a symlink as the default home", () => {
    const home = scratchHome();
    mkdirSync(join(home, "Realm"));
    symlinkSync(join(home, "Realm"), join(home, "realm-link"));
    expect(keychainService("realm-cloud-aws", join(home, "realm-link"))).toBe("realm-cloud-aws");
  });

  it("counts the default home with a trailing slash as the default home, whether or not the folder is there", () => {
    const home = scratchHome();
    expect(keychainService("realm-cloud-aws", `${join(home, "Realm")}/`)).toBe("realm-cloud-aws");
    mkdirSync(join(home, "Realm"));
    expect(keychainService("realm-cloud-aws", `${join(home, "Realm")}//`)).toBe("realm-cloud-aws");
  });

  it("gives two other homes two names for both stores, neither of them the default's", () => {
    const home = scratchHome();
    const a = join(home, "scratch-a");
    const b = join(home, "scratch-b");
    for (const service of ["realm-cloud-gcp", cloudAccountKeychainService("gcp", "acct1")]) {
      const [na, nb] = [keychainService(service, a), keychainService(service, b)];
      expect(na).toMatch(new RegExp(`^${service}-[0-9a-f]{8}$`));
      expect(nb).toMatch(new RegExp(`^${service}-[0-9a-f]{8}$`));
      expect(na).not.toBe(nb);
      expect(keychainService(service, `${a}/`)).toBe(na);
    }
  });
});

describe("decodeSecret", () => {
  it("decodes the bare hex `security -w` prints for a multi-line secret", () => {
    const json = "{\n  \"type\": \"service_account\"\n}";
    expect(decodeSecret(`${Buffer.from(json, "utf8").toString("hex")}\n`)).toBe(json);
  });

  it("leaves a plain secret alone, even one that happens to be hex", () => {
    expect(decodeSecret("wJalrXUtnFEMI/K7MDENG\n")).toBe("wJalrXUtnFEMI/K7MDENG");
    // "deadbeef" decodes to bytes that are not text, and "6162" to "ab", which `security` would have printed as is.
    expect(decodeSecret("deadbeef\n")).toBe("deadbeef");
    expect(decodeSecret("6162\n")).toBe("6162");
  });
});

const ATTRS = `keychain: "/Users/x/Library/Keychains/login.keychain-db"
class: "genp"
attributes:
    "acct"<blob>="charm-workspace"
    "icmt"<blob>="acc-123"
    "svce"<blob>="realm-cloud-blaxel"
`;

describe("readKeychainItem", () => {
  it("reads account, comment and secret with find-generic-password, and nothing that writes", async () => {
    const calls: string[][] = [];
    const run: RunFile = async (cmd, args) => {
      calls.push([cmd, ...args]);
      return { stdout: args.includes("-w") ? "bl_secret\n" : ATTRS };
    };
    expect(await readKeychainItem("realm-cloud-blaxel", run)).toEqual({ account: "charm-workspace", comment: "acc-123", secret: "bl_secret" });
    expect(calls).toEqual([
      ["/usr/bin/security", "find-generic-password", "-s", "realm-cloud-blaxel"],
      ["/usr/bin/security", "find-generic-password", "-s", "realm-cloud-blaxel", "-w"],
    ]);
  });

  it("is null when there is no item", async () => {
    const run: RunFile = async () => { throw Object.assign(new Error("The specified item could not be found"), { code: 44 }); };
    expect(await readKeychainItem("realm-cloud-aws", run)).toBeNull();
  });
});

const notFound = () => Object.assign(new Error("The specified item could not be found in the keychain."), { code: 44 });

describe("hasKeychainItem", () => {
  it("asks for the attributes only, never the secret", async () => {
    const calls: string[][] = [];
    const run: RunFile = async (_cmd, args) => { calls.push(args); return { stdout: ATTRS }; };
    expect(await hasKeychainItem("realm-cloud-gcp", run)).toBe(true);
    expect(calls).toEqual([["find-generic-password", "-s", "realm-cloud-gcp"]]);
    expect(await hasKeychainItem("realm-cloud-gcp", async () => { throw notFound(); })).toBe(false);
  });
});

describe("deleteKeychainItem", () => {
  it("deletes under the one service name until none is left", async () => {
    let left = 2;
    const calls: string[][] = [];
    const run: RunFile = async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (left === 0) throw notFound();
      left--;
      return { stdout: "" };
    };
    await deleteKeychainItem("realm-cloud-blaxel", run);
    expect(left).toBe(0);
    expect(calls).toEqual(Array(3).fill(["/usr/bin/security", "delete-generic-password", "-s", "realm-cloud-blaxel"]));
  });

  it("throws any failure other than no such item", async () => {
    const run: RunFile = async () => { throw Object.assign(new Error("User interaction is not allowed."), { code: 36 }); };
    await expect(deleteKeychainItem("realm-cloud-aws", run)).rejects.toThrow(/User interaction/);
  });

  it("stops rather than loop forever on an item that will not go", async () => {
    await expect(deleteKeychainItem("realm-cloud-aws", async () => ({ stdout: "" }))).rejects.toThrow(/Keychain Access/);
  });
});

describe("addKeychainItem", () => {
  it("sends the secret as hex on stdin, never on the command line", async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const secret = "{\"private_key\": \"a \\\"b\\\"\"}\nline two";
    await addKeychainItem("realm-cloud-gcp-acct1", "you@example.com", secret, async (_cmd, args, input) => { calls.push({ args, input }); return { stdout: "" }; });
    expect(calls).toEqual([{ args: ["-i"], input: `add-generic-password -U -s "realm-cloud-gcp-acct1" -a "you@example.com" -X ${Buffer.from(secret).toString("hex")}\n` }]);
  });

  it.each(["\n", "\r", "\0", "\x7f"])("refuses a name holding %j and runs no security command", async (bad) => {
    const calls: string[][] = [];
    const run: RunFile = async (_cmd, args) => { calls.push(args); return { stdout: "" }; };
    await expect(addKeychainItem("realm-cloud-gcp-acct1", `stub${bad}delete-keychain`, "s", run)).rejects.toThrow(/control characters/);
    await expect(addKeychainItem(`realm-cloud-gcp${bad}`, "stub@example.com", "s", run)).rejects.toThrow(/control characters/);
    expect(calls).toEqual([]);
  });
});
