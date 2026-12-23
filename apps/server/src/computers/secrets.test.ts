import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { hostTokenService } from "../hosts/tokens";
import { realmHome } from "../paths";
import { keychainSecrets, keychainService } from "./secrets";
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
