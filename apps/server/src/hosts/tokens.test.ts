import { chmodSync, statSync, writeFileSync } from "node:fs";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { HostTokens } from "./tokens";

it("keeps each host's token in a file only this user can read, and refuses one others can", () => {
  const tokens = new HostTokens(tempDir("realm-"));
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
