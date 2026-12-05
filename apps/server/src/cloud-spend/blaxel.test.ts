import { describe, expect, it } from "vitest";
import type { Fetch } from "./aws";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blaxelAccountId, blaxelMachines, blaxelSandboxes, blaxelSpend, readBlConfig, readBlaxelKey } from "./blaxel";

const key = { apiKey: "bl_key", workspace: "charm", accountId: "acc-1" };

function recorder(pages: unknown[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    return new Response(JSON.stringify(pages[calls.length - 1]), { status: 200 });
  }) as unknown as Fetch;
  return { fetch, calls };
}

const sandbox = (name: string, status: string, state?: "RUNNING" | "STANDBY") =>
  ({ metadata: { name }, spec: { region: "us-pdx-1" }, status, ...(state ? { state } : {}) });

describe("blaxelMachines", () => {
  it("is up only while DEPLOYED and RUNNING; standby and failures are down; uptime is never claimed", () => {
    const machines = blaxelMachines([
      sandbox("a", "DEPLOYED", "RUNNING"),
      sandbox("b", "DEPLOYED", "STANDBY"),
      sandbox("c", "DEPLOYING"),
      sandbox("d", "FAILED"),
      { metadata: { name: "e", displayName: "Nice name" }, status: "DEPLOYED", state: "RUNNING" as const },
    ]);
    expect(machines.map((m) => [m.id, m.name, m.region, m.state, m.status, m.upSince])).toEqual([
      ["a", "a", "us-pdx-1", "up", "RUNNING", null],
      ["b", "b", "us-pdx-1", "down", "STANDBY", null],
      ["c", "c", "us-pdx-1", "changing", "DEPLOYING", null],
      ["d", "d", "us-pdx-1", "down", "FAILED", null],
      ["e", "Nice name", "", "up", "RUNNING", null],
    ]);
  });
});

describe("blaxelSandboxes", () => {
  it("pages by cursor and sends the workspace with the key", async () => {
    const { fetch, calls } = recorder([
      { data: [sandbox("a", "DEPLOYED", "RUNNING")], meta: { hasMore: true, nextCursor: "c/2" } },
      { data: [sandbox("b", "DEPLOYED", "STANDBY")], meta: { hasMore: false } },
    ]);
    const machines = await blaxelSandboxes({ key, fetch, now: () => 0 });
    expect(machines.map((m) => m.id)).toEqual(["a", "b"]);
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.blaxel.ai/v0/sandboxes?limit=200",
      "https://api.blaxel.ai/v0/sandboxes?limit=200&cursor=c%2F2",
    ]);
    expect(calls[0]!.headers).toMatchObject({ authorization: "Bearer bl_key", "x-blaxel-workspace": "charm" });
  });

  it("takes a bare array as the whole list", async () => {
    const { fetch, calls } = recorder([[sandbox("a", "DEPLOYED", "RUNNING")]]);
    expect((await blaxelSandboxes({ key, fetch, now: () => 0 })).map((m) => m.id)).toEqual(["a"]);
    expect(calls).toHaveLength(1);
  });
});

describe("blaxelSpend", () => {
  it("reads summary.totalCost for the calendar month so far", async () => {
    const now = Date.parse("2026-12-05T10:20:00Z");
    const { fetch, calls } = recorder([{ summary: { totalCost: 7.42 } }]);
    const spend = await blaxelSpend({ key, fetch, now: () => now }, "acc-1");
    expect(spend).toEqual({ amount: 7.42, currency: "USD", periodStart: Date.UTC(2026, 11, 1), asOf: now, source: "Blaxel billing metrics" });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe("/v0/accounts/acc-1/metrics");
    expect(url.searchParams.get("startTime")).toBe("2026-12-01T00:00:00.000Z");
    expect(url.searchParams.get("endTime")).toBe("2026-12-05T11:00:00.000Z");
  });
});

describe("readBlaxelKey", () => {
  const NOWHERE = "/nonexistent/realm-blaxel-test-home";

  it("prefers the environment, then the Keychain item", () => {
    expect(readBlaxelKey({ BL_API_KEY: "k", BL_WORKSPACE: "w" }, { account: "x", comment: null, secret: "s" }, NOWHERE))
      .toEqual({ apiKey: "k", workspace: "w", accountId: null });
    expect(readBlaxelKey({}, { account: "ws", comment: "acc", secret: "s" }, NOWHERE)).toEqual({ apiKey: "s", workspace: "ws", accountId: "acc" });
    expect(readBlaxelKey({}, null, NOWHERE)).toBeNull();
  });

  it("falls back to the bl CLI's sign-in for its current workspace, without writing bl's config", () => {
    const home = mkdtempSync(join(tmpdir(), "realm-bl-home-"));
    try {
      const exp = 1_800_000_000;
      const jwt = `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;
      mkdirSync(join(home, ".blaxel"));
      const config = join(home, ".blaxel", "config.yaml");
      writeFileSync(config, [
        "context:", "  workspace: charm", "workspaces:",
        "- name: other", "  credentials:", "    access_token: wrong-token",
        "- name: charm", "  id: ws-1", "  credentials:", `    access_token: ${jwt}`, "    refresh_token: rt", "    expires_in: 7200",
        "tracking: true", "",
      ].join("\n"));
      const before = { files: readdirSync(join(home, ".blaxel")), mtime: statSync(config).mtimeMs };
      expect(readBlaxelKey({}, null, home)).toEqual({ apiKey: jwt, workspace: "charm", accountId: null, expires: exp * 1000 });
      expect({ files: readdirSync(join(home, ".blaxel")), mtime: statSync(config).mtimeMs }).toEqual(before);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("readBlConfig", () => {
  it("reads quoted values, and is null without a current workspace or its token", () => {
    expect(readBlConfig('context:\n  workspace: "charm"\nworkspaces:\n- name: \'charm\'\n  credentials:\n    access_token: "tok"\n'))
      .toEqual({ workspace: "charm", accessToken: "tok" });
    expect(readBlConfig("workspaces:\n- name: charm\n  credentials:\n    access_token: tok\n")).toBeNull();
    expect(readBlConfig("context:\n  workspace: charm\nworkspaces:\n- name: other\n  credentials:\n    access_token: tok\n")).toBeNull();
  });
});

describe("blaxelAccountId", () => {
  it("is the key's own account id, else the one the workspace belongs to", async () => {
    expect(await blaxelAccountId({ key, fetch: recorder([]).fetch, now: () => 0 })).toBe("acc-1");
    const { fetch, calls } = recorder([{ name: "charm", accountId: "acc-from-workspace" }]);
    expect(await blaxelAccountId({ key: { ...key, accountId: null }, fetch, now: () => 0 })).toBe("acc-from-workspace");
    expect(new URL(calls[0]!.url).pathname).toBe("/v0/workspaces/charm");
  });
});
