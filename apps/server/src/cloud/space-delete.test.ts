import type { CloudHostSpec } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createApp, type App } from "../app";
import { CloudHostsStore } from "../store/cloud-hosts";

const spec: CloudHostSpec = { provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false };

let app: App;
afterEach(async () => { await app?.close(); });

async function call(method: string, params: unknown): Promise<any> {
  const ws = await new Promise<WebSocket>((res, rej) => {
    const w = new WebSocket(`ws://127.0.0.1:${app.port}`);
    w.once("open", () => res(w)); w.once("error", rej);
  });
  try {
    return await new Promise((res) => {
      ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.id === "1") res(m); });
      ws.send(JSON.stringify({ id: "1", method, params }));
    });
  } finally { ws.close(); }
}

// Carlton's call on #956: a space going away leaves its cloud machines alone until he removes them.
describe("deleting a space or profile keeps its cloud hosts", () => {
  it("keeps the host rows, unlinked from the space, when the space is deleted", async () => {
    app = await createApp({ home: tempDir("realm-home-"), port: 0 });
    const profile = (await call("profiles.create", { name: "W" })).result;
    const space = (await call("spaces.create", { profileId: profile.id, name: "S" })).result;
    const hosts = new CloudHostsStore(app.db);
    hosts.insert({ id: "h1", spaceId: space.id, name: "realm-h1", spec });
    hosts.setCreated("h1", "realm-h1", null, null);
    hosts.setState("h1", "running", 1);

    expect((await call("spaces.delete", { id: space.id })).result).toEqual({ ok: true });
    expect(hosts.list()).toMatchObject([{ id: "h1", spaceId: null, providerRef: "realm-h1", lastState: "running" }]);
  });

  it("keeps them when the whole profile is deleted", async () => {
    app = await createApp({ home: tempDir("realm-home-"), port: 0 });
    const profile = (await call("profiles.create", { name: "W" })).result;
    const space = (await call("spaces.create", { profileId: profile.id, name: "S" })).result;
    const hosts = new CloudHostsStore(app.db);
    hosts.insert({ id: "h1", spaceId: space.id, name: "realm-h1", spec });

    expect((await call("profiles.delete", { id: profile.id })).result).toEqual({ ok: true });
    expect(hosts.list().map((h) => [h.id, h.spaceId])).toEqual([["h1", null]]);
  });
});
