import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { keychainService, type RunFile } from "../cloud-spend/keychain";
import { hostTokenService } from "../hosts/tokens";
import { realmHome } from "../paths";
import { keychainSecrets, memorySecrets } from "./secrets";
import { sshKeyService } from "./ssh-keys";

const saved = { HOME: process.env.HOME, REALM_HOME: process.env.REALM_HOME };
let user: string;

beforeEach(() => {
  // The default home is `$HOME/Realm`, so a scratch HOME keeps this file away from the real one.
  user = tempDir("realm-user-");
  process.env.HOME = user;
  delete process.env.REALM_HOME;
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** The `-s` names a store asks `security` for, with no Keychain behind it. */
async function namesUsed(home: string): Promise<string[]> {
  const names: string[] = [];
  const run = async (_cmd: string, args: string[], input?: string) => {
    const i = args.indexOf("-s");
    if (i >= 0) names.push(args[i + 1]!);
    const added = input && /-s "([^"]+)"/.exec(input);
    if (added) names.push(added[1]!);
    return { stdout: "" };
  };
  const secrets = keychainSecrets(home, run);
  await secrets.set(sshKeyService("h1"), "key");
  await secrets.has(hostTokenService("h1"));
  await secrets.get(hostTokenService("h1"));
  return [...new Set(names)];
}

it("keeps the default home's Keychain names however REALM_HOME points at it", async () => {
  const plain = [sshKeyService("h1"), hostTokenService("h1")];
  const unset = realmHome();
  expect(await namesUsed(unset)).toEqual(plain);

  const link = join(user, "realm-link");
  symlinkSync(unset, link);
  for (const value of [unset, `${unset}/`, `${unset}//`, link, `${link}/`]) {
    process.env.REALM_HOME = value;
    expect(await namesUsed(realmHome()), value).toEqual(plain);
  }
});

it("gives every other home its own names, so a scratch home never reaches the real items", async () => {
  realmHome();
  const a = join(user, "scratch-a");
  const b = join(user, "scratch-b");
  mkdirSync(a);
  const nameA = keychainService(sshKeyService("h1"), a);
  const nameB = keychainService(sshKeyService("h1"), b);

  expect(nameA).toMatch(/^realm-ssh-h1-[0-9a-f]{8}$/);
  expect(nameB).toMatch(/^realm-ssh-h1-[0-9a-f]{8}$/);
  expect(nameA).not.toBe(nameB);
  expect(keychainService(sshKeyService("h1"), `${a}/`)).toBe(nameA);
  expect(keychainService(sshKeyService("h1"), `${b}/`)).toBe(nameB);
  expect(await namesUsed(a)).toEqual([nameA, keychainService(hostTokenService("h1"), a)]);
});

/** A Keychain of generic passwords by service name, answering `security` the way it does: exact names, exit 44 when none. */
function fakeKeychain(items: Map<string, string>): RunFile {
  const missing = () => Object.assign(new Error("The specified item could not be found in the keychain."), { code: 44 });
  return async (_cmd, args, input) => {
    if (args[0] === "-i") {
      const m = /-s "([^"]+)" -a "[^"]*" -X ([0-9a-f]+)/.exec(input ?? "")!;
      items.set(m[1]!, Buffer.from(m[2]!, "hex").toString("utf8"));
      return { stdout: "" };
    }
    const service = args[args.indexOf("-s") + 1]!;
    if (!items.has(service)) throw missing();
    if (args[0] === "delete-generic-password") items.delete(service);
    return { stdout: args.includes("-w") ? `${items.get(service)}\n` : `"acct"<blob>="realm"\n` };
  };
}

it("deletes a scratch home's own items by their exact names and leaves the default home's", async () => {
  const home = realmHome();
  const scratch = join(user, "scratch");
  mkdirSync(scratch);
  const items = new Map<string, string>();
  const real = keychainSecrets(home, fakeKeychain(items));
  const mine = keychainSecrets(scratch, fakeKeychain(items));
  for (const store of [real, mine]) {
    await store.set(sshKeyService("h1"), "key");
    await store.set(hostTokenService("h1"), "token");
  }
  await real.set(sshKeyService("h10"), "other key");

  await mine.delete(sshKeyService("h1"));
  await mine.delete(hostTokenService("h1"));
  await mine.delete(hostTokenService("h1"));

  expect([...items.keys()].sort()).toEqual([sshKeyService("h1"), hostTokenService("h1"), sshKeyService("h10")].sort());
  expect(await mine.has(sshKeyService("h1"))).toBe(false);
  expect(await real.get(sshKeyService("h1"))).toBe("key");
  expect(await real.get(hostTokenService("h1"))).toBe("token");
});

it("deletes only the default home's exact name, never a longer one that starts with it", async () => {
  const home = realmHome();
  const scratch = join(user, "scratch");
  mkdirSync(scratch);
  const items = new Map<string, string>();
  const real = keychainSecrets(home, fakeKeychain(items));
  const mine = keychainSecrets(scratch, fakeKeychain(items));
  await real.set(sshKeyService("h1"), "key");
  await real.set(sshKeyService("h10"), "other key");
  await mine.set(sshKeyService("h1"), "scratch key");

  await real.delete(sshKeyService("h1"));

  expect([...items.keys()].sort()).toEqual([keychainService(sshKeyService("h1"), scratch), sshKeyService("h10")].sort());
});

it("deletes from the in-memory store tests use", async () => {
  const secrets = memorySecrets();
  await secrets.set(sshKeyService("h1"), "key");
  await secrets.delete(sshKeyService("h1"));
  expect(await secrets.has(sshKeyService("h1"))).toBe(false);
});
