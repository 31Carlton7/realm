import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { SettingsStore } from "../store/settings";
import { DISCONNECTED_ACCOUNTS_KEY, DisconnectedAccounts } from "./disconnected";

const settings = () => new SettingsStore(openDatabase(join(tempDir("realm-disconnected-"), "realm.db")));

it("keeps one record per provider and account, apart from every other account", () => {
  const s = settings();
  const accounts = new DisconnectedAccounts(s, () => 5);
  accounts.add("gcp", "dev@example.com");
  accounts.add("gcp", "dev@example.com");
  accounts.add("blaxel", "dev@example.com");
  expect(s.get(DISCONNECTED_ACCOUNTS_KEY)).toEqual([
    { provider: "gcp", account: "dev@example.com", disconnectedAt: 5 },
    { provider: "blaxel", account: "dev@example.com", disconnectedAt: 5 },
  ]);
  expect(accounts.has("gcp", "other@example.com")).toBe(false);
  expect(accounts.has("aws", "dev@example.com")).toBe(false);
  expect(accounts.has("gcp", null)).toBe(false);

  accounts.remove("gcp", "dev@example.com");
  expect(accounts.list()).toEqual([{ provider: "blaxel", account: "dev@example.com", disconnectedAt: 5 }]);
});

it("reads past a record someone broke by hand rather than failing", () => {
  const s = settings();
  s.set(DISCONNECTED_ACCOUNTS_KEY, [{ provider: "gcp" }, "x", { provider: "aws", account: "000000000000", disconnectedAt: 1 }]);
  expect(new DisconnectedAccounts(s).list()).toEqual([{ provider: "aws", account: "000000000000", disconnectedAt: 1 }]);
  s.set(DISCONNECTED_ACCOUNTS_KEY, "nonsense");
  expect(new DisconnectedAccounts(s).list()).toEqual([]);
});
