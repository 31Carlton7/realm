import { chmodSync, existsSync, statSync, writeFileSync } from "node:fs";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { memorySecrets } from "../computers/secrets";
import { HostTokens, TokenFile, hostTokenService } from "./tokens";

it("keeps each host's token in a file only this user can read, and refuses one others can", () => {
  const tokens = new TokenFile(tempDir("realm-"));
  expect(tokens.get("h1")).toBeNull();
  tokens.set("h1", "one");
  tokens.set("h2", "two");
  expect([tokens.get("h1"), tokens.get("h2")]).toEqual(["one", "two"]);
  expect(statSync(tokens.file).mode & 0o777).toBe(0o600);

  chmodSync(tokens.file, 0o644);
  expect(() => tokens.get("h1")).toThrow(/other users can read it/);
  writeFileSync(tokens.file, "{}", { mode: 0o600 });
  chmodSync(tokens.file, 0o600);
  expect(() => tokens.get("h1")).toThrow(/not a host tokens file/);
});

it("moves a token left in host-tokens.json into the Keychain, and the file is no longer read", async () => {
  const file = new TokenFile(tempDir("realm-"));
  file.set("h1", "one");
  const secrets = memorySecrets();
  await secrets.set(hostTokenService("h2"), "two");
  const tokens = new HostTokens(file, secrets);
  await tokens.load(["h1", "h2", "h3"]);

  expect(secrets.items.get(hostTokenService("h1"))).toBe("one");
  expect(existsSync(file.file)).toBe(false);
  expect([tokens.has("h1"), tokens.has("h2"), tokens.has("h3")]).toEqual([true, true, false]);
  expect([await tokens.get("h1"), await tokens.get("h2"), await tokens.get("h3")]).toEqual(["one", "two", null]);

  await tokens.set("h3", "three");
  expect(secrets.items.get(hostTokenService("h3"))).toBe("three");
  expect(existsSync(file.file)).toBe(false);
});

it("leaves a token in the file when the Keychain refuses it, and still dials with it", async () => {
  const file = new TokenFile(tempDir("realm-"));
  file.set("h1", "one");
  const secrets = { ...memorySecrets(), set: async () => { throw new Error("locked"); } };
  const tokens = new HostTokens(file, secrets);
  await expect(tokens.load(["h1"])).rejects.toThrow(/locked/);
  expect(file.get("h1")).toBe("one");
  expect(tokens.has("h1")).toBe(true);
  expect(await tokens.get("h1")).toBe("one");
});

it("keeps tokens in the file where there is no Keychain", async () => {
  const file = new TokenFile(tempDir("realm-"));
  const tokens = new HostTokens(file, null);
  await tokens.load([]);
  await tokens.set("h1", "one");
  expect(file.get("h1")).toBe("one");
  expect(await tokens.get("h1")).toBe("one");
  expect(tokens.has("h1")).toBe(true);
});

it("moves a file 3.0 wrote on a start any number of releases later", async () => {
  const home = tempDir("realm-");
  const secrets = memorySecrets();
  for (let start = 0; start < 3; start++) await new HostTokens(new TokenFile(home), secrets).load(["h1"]);

  const file = new TokenFile(home);
  writeFileSync(file.file, `${JSON.stringify({ version: 1, tokens: { h1: "one" } }, null, 2)}\n`, { mode: 0o600 });
  const tokens = new HostTokens(file, secrets);
  await tokens.load(["h1"]);
  expect(existsSync(file.file)).toBe(false);
  expect(secrets.items.get(hostTokenService("h1"))).toBe("one");
  expect(await tokens.get("h1")).toBe("one");
});

it("moves a token 3.1 wrote after a downgrade on the next start, and it replaces the Keychain's older one", async () => {
  const home = tempDir("realm-");
  const secrets = memorySecrets();
  const file = new TokenFile(home);
  file.set("h1", "old");
  await new HostTokens(file, secrets).load(["h1"]);
  expect(existsSync(file.file)).toBe(false);

  // Back on 3.1, which reads and writes only the file: the token is made again there.
  file.set("h1", "new");

  const tokens = new HostTokens(new TokenFile(home), secrets);
  await tokens.load(["h1"]);
  expect(existsSync(file.file)).toBe(false);
  expect(secrets.items.get(hostTokenService("h1"))).toBe("new");
  expect(await tokens.get("h1")).toBe("new");
});
