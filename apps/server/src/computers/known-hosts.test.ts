import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { KnownHosts } from "./known-hosts";

it("pins each computer's keys under its own alias in a file only this user can read", () => {
  const known = new KnownHosts(join(tempDir("realm-"), "ssh"));
  known.pin("h1", ["ssh-ed25519 AAAAone root@a", "ecdsa-sha2-nistp256 AAAAtwo"]);
  known.pin("h2", ["ssh-ed25519 AAAAthree"]);
  expect(readFileSync(known.file, "utf8")).toBe("realm-h1 ssh-ed25519 AAAAone\nrealm-h1 ecdsa-sha2-nistp256 AAAAtwo\nrealm-h2 ssh-ed25519 AAAAthree\n");
  expect(statSync(known.file).mode & 0o777).toBe(0o600);

  known.pin("h1", ["ssh-ed25519 AAAAnew"]);
  expect(readFileSync(known.file, "utf8")).toBe("realm-h2 ssh-ed25519 AAAAthree\nrealm-h1 ssh-ed25519 AAAAnew\n");
  known.forget("h2");
  expect(readFileSync(known.file, "utf8")).toBe("realm-h1 ssh-ed25519 AAAAnew\n");
  expect([known.pinned("h1"), known.pinned("h2")]).toEqual([true, false]);
  expect(() => known.pin("h3", ["ssh-ed25519"])).toThrow(/not a public key line/);
});

it("reads back the keys pinned for one computer alone, without their alias", () => {
  const known = new KnownHosts(join(tempDir("realm-"), "ssh"));
  expect(known.keys("h1")).toEqual([]);
  known.pin("h1", ["ssh-ed25519 AAAAone root@a", "ecdsa-sha2-nistp256 AAAAtwo"]);
  known.pin("h12", ["ssh-ed25519 AAAAthree"]);
  expect(known.keys("h1")).toEqual(["ssh-ed25519 AAAAone", "ecdsa-sha2-nistp256 AAAAtwo"]);
});
