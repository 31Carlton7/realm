import { describe, expect, it } from "vitest";
import { decodeSecret, readKeychainItem, type RunFile } from "./keychain";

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
