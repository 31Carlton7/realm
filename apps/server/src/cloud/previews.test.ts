import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { CloudPreviewInputSchema, DEFAULT_CLOUD_HOST_SPECS } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { cloudDrivers } from "../computers/drivers";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { BlaxelProvider } from "./blaxel";
import { FakeCloudProvider } from "./fake";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";

function setup() {
  const blaxel = new FakeCloudProvider("blaxel");
  const gcp = new FakeCloudProvider("gcp");
  const aws = new FakeCloudProvider("aws");
  const store = new CloudHostsStore(openDatabase(join(tempDir("realm-previews-"), "realm.db")));
  return { blaxel, gcp, hosts: new CloudHostService(store, new CloudProviders(cloudDrivers({ gcp, blaxel, aws })), () => 7) };
}

const input = (p: Record<string, unknown>) => CloudPreviewInputSchema.parse(p);
const made = (b: FakeCloudProvider) => b.calls.filter((c) => c.startsWith("preview+") || c.startsWith("preview-"));

describe("a sandbox's previews", () => {
  it("lists Realm's own as Realm's, by name and by port", async () => {
    const { blaxel, hosts } = setup();
    const host = await hosts.add("blaxel", null);
    await hosts.previews(host.id);
    blaxel.previews.get(host.providerRef!)!.push({ name: "other", port: 8787, url: null, public: false, expires: null, ttl: null, headerNames: [] });
    const listed = await hosts.previews(host.id);
    expect(listed.map((p) => [p.name, p.realm])).toEqual([["realm", true], ["other", true]]);
  });

  it("makes a private preview of the person's port, and answers header names only", async () => {
    const { blaxel, hosts } = setup();
    const host = await hosts.add("blaxel", null);
    const listed = await hosts.addPreview(host.id, input({ port: 3000, requestHeaders: { Authorization: "Bearer s3cret" } }));
    expect(made(blaxel)).toEqual([`preview+ ${host.providerRef} port-3000 3000`]);
    expect(listed.find((p) => p.port === 3000)).toMatchObject({ name: "port-3000", public: false, headerNames: ["Authorization"], realm: false });
    expect(JSON.stringify(listed)).not.toContain("s3cret");
  });

  it.each([
    [8787, /realm serve/],
    [80, /Blaxel's own/],
    [443, /Blaxel's own/],
    [8080, /Blaxel's own/],
  ])("refuses a preview on port %i, public or private", async (port, said) => {
    const { blaxel, hosts } = setup();
    const host = await hosts.add("blaxel", null);
    for (const pub of [false, true]) {
      await expect(hosts.addPreview(host.id, input({ port, public: pub }))).rejects.toMatchObject({ code: "CLOUD_PREVIEW_RESERVED", message: expect.stringMatching(said) });
    }
    expect(made(blaxel)).toEqual([]);
  });

  it("refuses a second preview on a port Blaxel already lists", async () => {
    const { blaxel, hosts } = setup();
    const host = await hosts.add("blaxel", null);
    await hosts.previews(host.id);
    blaxel.previews.get(host.providerRef!)!.push({ name: "made-elsewhere", port: 3000, url: null, public: false, expires: null, ttl: null, headerNames: [] });
    await expect(hosts.addPreview(host.id, input({ port: 3000 }))).rejects.toMatchObject({ code: "CLOUD_PREVIEW_TAKEN" });
    expect(made(blaxel)).toEqual([]);
  });

  it("refuses to remove Realm's own by its name", async () => {
    const { blaxel, hosts } = setup();
    const host = await hosts.add("blaxel", null);
    await expect(hosts.removePreview(host.id, "realm")).rejects.toMatchObject({ code: "CLOUD_PREVIEW_RESERVED" });
    expect(made(blaxel)).toEqual([]);
  });

  it("refuses to remove a preview Blaxel lists on 8787 or a reserved port, whatever the renderer calls it", async () => {
    const { blaxel, hosts } = setup();
    const host = await hosts.add("blaxel", null);
    await hosts.previews(host.id);
    blaxel.previews.get(host.providerRef!)!.push(
      { name: "port-3000", port: 8787, url: null, public: false, expires: null, ttl: null, headerNames: [] },
      { name: "port-4000", port: 443, url: null, public: false, expires: null, ttl: null, headerNames: [] },
    );
    await expect(hosts.removePreview(host.id, "port-3000")).rejects.toMatchObject({ code: "CLOUD_PREVIEW_RESERVED" });
    await expect(hosts.removePreview(host.id, "port-4000")).rejects.toMatchObject({ code: "CLOUD_PREVIEW_RESERVED" });
    expect(made(blaxel)).toEqual([]);
  });

  it("removes one of the person's previews by the name Blaxel lists", async () => {
    const { blaxel, hosts } = setup();
    const host = await hosts.add("blaxel", null);
    await hosts.addPreview(host.id, input({ port: 3000, public: true }));
    const listed = await hosts.removePreview(host.id, "port-3000");
    expect(made(blaxel)).toEqual([`preview+ ${host.providerRef} port-3000 3000 public`, `preview- ${host.providerRef} port-3000`]);
    expect(listed.map((p) => p.name)).toEqual(["realm"]);
    await expect(hosts.removePreview(host.id, "port-3000")).rejects.toMatchObject({ code: "CLOUD_PREVIEW_GONE" });
  });

  it("says a list Blaxel will not give, and adds nothing then", async () => {
    const { blaxel, hosts } = setup();
    const host = await hosts.add("blaxel", null);
    blaxel.trouble = { previewsUnreadable: true };
    await expect(hosts.previews(host.id)).rejects.toThrow("Blaxel refused GET previews: 503");
    await expect(hosts.addPreview(host.id, input({ port: 3000 }))).rejects.toThrow("503");
    expect(made(blaxel)).toEqual([]);
  });

  it("has no previews on Google Cloud or AWS", async () => {
    const { gcp, hosts } = setup();
    const host = await hosts.add("gcp", null);
    await expect(hosts.previews(host.id)).rejects.toMatchObject({ code: "CLOUD_SPEC_FIXED" });
    await expect(hosts.addPreview(host.id, input({ port: 3000 }))).rejects.toMatchObject({ code: "CLOUD_SPEC_FIXED" });
    expect(gcp.calls.filter((c) => c.startsWith("preview"))).toEqual([]);
    expect(cloudDrivers({}).find((d) => d.id === "gcp")?.capabilities.previews).toBeFalsy();
    expect(cloudDrivers({}).find((d) => d.id === "aws")?.capabilities.previews).toBeFalsy();
    expect(cloudDrivers({}).find((d) => d.id === "blaxel")?.capabilities.previews).toBe(true);
  });
});

describe("a preview's input", () => {
  it("is private by default, and refuses Blaxel's own headers and an expiry given twice", () => {
    expect(input({ port: 3000 }).public).toBe(false);
    expect(CloudPreviewInputSchema.safeParse({ port: 3000, requestHeaders: { "X-Blaxel-Workspace": "x" } }).success).toBe(false);
    expect(CloudPreviewInputSchema.safeParse({ port: 3000, ttl: "24h", expires: "2027-01-01T00:00:00Z" }).success).toBe(false);
    expect(CloudPreviewInputSchema.safeParse({ port: 3000, ttl: "soon" }).success).toBe(false);
    expect(CloudPreviewInputSchema.safeParse({ port: 3000, ttl: "7d", prefixUrl: "my-app" }).success).toBe(true);
  });
});

type Call = { method: string; path: string; body: unknown };

/** Blaxel's preview calls answered from `answer`, with every request kept. */
function blaxelApi(answer: (c: Call) => Response) {
  const calls: Call[] = [];
  const http = (async (url: string, init: RequestInit) => {
    const call = { method: init.method!, path: url.replace(/^https:\/\/[^/]+\/v0/, ""), body: init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(call);
    return answer(call);
  }) as typeof fetch;
  return { calls, provider: new BlaxelProvider(async () => ({ workspace: "ws-one", token: "tok" }), http) };
}

describe("BlaxelProvider previews", () => {
  it("lists previews without their header values", async () => {
    const { provider } = blaxelApi(() => Response.json([
      { metadata: { name: "realm" }, spec: { port: 8787, public: false, url: "https://a.preview.bl.run" } },
      { metadata: { name: "port-3000" }, spec: { port: 3000, public: true, url: "https://b.preview.bl.run", ttl: "24h", requestHeaders: { Authorization: "Bearer s3cret" }, responseHeaders: { Vary: "Origin" } } },
    ]));
    const listed = await provider.listPreviews("realm-h1");
    expect(listed[1]).toEqual({ name: "port-3000", port: 3000, url: "https://b.preview.bl.run", public: true, expires: null, ttl: "24h", headerNames: ["Authorization", "Vary"] });
    expect(JSON.stringify(listed)).not.toContain("s3cret");
  });

  it("sends the preview as Blaxel's create takes it", async () => {
    const { calls, provider } = blaxelApi(() => Response.json({}));
    await provider.addPreview("realm-h1", "port-3000", input({ port: 3000, public: true, prefixUrl: "my-app", ttl: "7d" }));
    expect(calls).toEqual([{ method: "POST", path: "/sandboxes/realm-h1/previews", body: { metadata: { name: "port-3000" }, spec: { port: 3000, public: true, prefixUrl: "my-app", ttl: "7d" } } }]);
  });

  it("passes Blaxel's refusal on in words, with header values masked", async () => {
    const { provider } = blaxelApi(() => new Response(`{"error":"prefix my-app is taken","sent":{"Authorization":"Bearer s3cret"}}`, { status: 409 }));
    const e = await provider.addPreview("realm-h1", "port-3000", input({ port: 3000, prefixUrl: "my-app", requestHeaders: { Authorization: "Bearer s3cret" } })).catch((x: Error) => x);
    expect((e as Error).message).toContain("prefix my-app is taken");
    expect((e as Error).message).not.toContain("s3cret");
  });

  it("masks a header value that holds another, and one JSON escapes", async () => {
    const requestHeaders = { "X-Short": "abc", "X-Long": "abc-tail", "X-Odd": 'q"uote' };
    const { provider } = blaxelApi(() => new Response(JSON.stringify({ sent: requestHeaders }), { status: 409 }));
    const e = await provider.addPreview("realm-h1", "port-3000", input({ port: 3000, requestHeaders })).catch((x: Error) => x);
    expect((e as Error).message).not.toMatch(/abc|tail|uote/);
  });

  it("removes a preview by name, and a preview already gone is fine", async () => {
    const { calls, provider } = blaxelApi(() => new Response("not found", { status: 404 }));
    await provider.removePreview("realm-h1", "port-3000");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["DELETE /sandboxes/realm-h1/previews/port-3000"]);
  });

  it("leaves Realm's own preview token alone", async () => {
    const { calls, provider } = blaxelApi((c) => c.method === "POST" ? Response.json({ spec: { token: "t1", expiresAt: "2099-01-01T00:00:00Z" } }) : Response.json([]));
    await provider.accessHeaders("realm-h1");
    await provider.listPreviews("realm-h1");
    expect(await provider.accessHeaders("realm-h1")).toEqual({ "X-Blaxel-Preview-Token": "t1" });
    expect(calls.filter((c) => c.path.endsWith("/tokens"))).toHaveLength(1);
  });
});
