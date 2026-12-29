import { DEFAULT_CLOUD_HOST_SPECS, type CloudHost } from "@realm/contracts";
import { expect, it } from "vitest";
import { checkServerUrl } from "../ctl/client";
import type { CloudProvider } from "../cloud/provider";
import { cloudHostTarget, previewHeaders } from "./dial";

const host = (endpoint: CloudHost["endpoint"]): CloudHost => ({
  id: "h1", provider: "gcp", spaceId: null, name: "realm-h1", region: "us-central1", spec: DEFAULT_CLOUD_HOST_SPECS.gcp,
  providerRef: "ref", endpoint, realmVersion: null, lastState: "running", lastStateAt: null, createdAt: 1, updatedAt: 1, account: null, accountId: null,
});

it("dials a host on its tailnet name with its token, and says why when it cannot", () => {
  expect(cloudHostTarget(host({ kind: "tailnet", hostname: "realm-h1.tail.ts.net", port: 8787 }), "h1", "tok"))
    .toEqual({ kind: "url", url: "ws://realm-h1.tail.ts.net:8787", token: "tok", ca: null, allowPlaintext: true });
  expect(() => cloudHostTarget(null, "h1", "tok")).toThrow(/no computer h1/);
  expect(() => cloudHostTarget(host(null), "h1", "tok")).toThrow(/no address yet/);
  expect(() => cloudHostTarget(host({ kind: "tailnet", hostname: "h", port: 1 }), "h1", null)).toThrow(/no access token/);
});

it("dials an ssh-tunnel host on the tunnel's loopback port, which needs no plaintext allowance", () => {
  expect(cloudHostTarget(host({ kind: "ssh-tunnel" }), "h1", "tok", 50123))
    .toEqual({ kind: "url", url: "ws://127.0.0.1:50123", token: "tok", ca: null, allowPlaintext: false });
  expect(() => checkServerUrl("ws://127.0.0.1:50123", false)).not.toThrow();
  expect(() => cloudHostTarget(host({ kind: "ssh-tunnel" }), "h1", "tok")).toThrow(/no SSH tunnel open/);
});

const PREVIEW = { kind: "preview" as const, url: "https://abc.us-pdx-1.preview.bl.run" };
const LOCK = { "X-Blaxel-Preview-Token": "pv-secret" };

it("dials a preview host over wss with Realm's token and the provider's lock, never in the clear", () => {
  expect(cloudHostTarget(host(PREVIEW), "h1", "realm-secret", null, LOCK)).toEqual({
    kind: "url", url: "wss://abc.us-pdx-1.preview.bl.run/", token: "realm-secret", ca: null, allowPlaintext: false, headers: LOCK,
  });
  expect(cloudHostTarget(host({ kind: "preview", url: "wss://abc.preview.bl.run/x" }), "h1", "tok", null, LOCK)).toMatchObject({ url: "wss://abc.preview.bl.run/x" });
});

it("refuses a preview dial missing either token, and says which", () => {
  expect(() => cloudHostTarget(host(PREVIEW), "h1", null, null, LOCK)).toThrow(expect.objectContaining({ code: "HOST_NO_TOKEN" }));
  for (const lock of [null, {}, { "X-Blaxel-Preview-Token": "" }] as (Record<string, string> | null)[]) {
    expect(() => cloudHostTarget(host(PREVIEW), "h1", "tok", null, lock)).toThrow(expect.objectContaining({ code: "HOST_NO_PREVIEW_TOKEN", message: expect.stringMatching(/no preview token for realm-h1/) }));
  }
});

it("sends the lock only to an https or wss preview, and names no token or address when it will not", () => {
  for (const url of ["http://abc.preview.bl.run", "ws://abc.preview.bl.run", "https://user:pw@abc.preview.bl.run", "not a url"]) {
    let thrown: Error | null = null;
    try { cloudHostTarget(host({ kind: "preview", url }), "h1", "realm-secret", null, LOCK); } catch (e) { thrown = e as Error; }
    expect(thrown).toMatchObject({ code: "HOST_UNREACHABLE" });
    expect(thrown!.message).not.toMatch(/realm-secret|pv-secret|abc\.preview|pw/);
  }
});

it("asks the host's own provider and account for the lock on its own ref, and nothing for a host off a preview", async () => {
  const asked: unknown[] = [];
  const provider = { accessHeaders: async (ref: string) => { asked.push(ref); return LOCK; } } as unknown as CloudProvider;
  const providers = { get: (id: string, accountId: string | null) => { asked.push([id, accountId]); return provider; } };
  const reach = (endpoint: CloudHost["endpoint"]) => ({ id: "h1", provider: "blaxel" as const, name: "realm-h1", endpoint, account: "ws", accountId: "acct-1", providerRef: "realm-h1" });
  expect(await previewHeaders(reach(PREVIEW), providers)).toEqual(LOCK);
  expect(asked).toEqual([["blaxel", "acct-1"], "realm-h1"]);
  expect(await previewHeaders(reach({ kind: "tailnet", hostname: "h", port: 1 }), providers)).toBeNull();
  expect(await previewHeaders(null, providers)).toBeNull();
  expect(await previewHeaders(reach(PREVIEW), { get: () => ({}) as CloudProvider })).toBeNull();
  expect(asked).toHaveLength(2);
});
