import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

let app: App;
afterEach(async () => { await app?.close(); });

async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>(); const events: Any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res) => {
    const id = String(++n);
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, events, close: () => ws.close() };
}

async function boot() {
  app = await createApp({ home: tempDir("realm-home-"), port: 0 });
  const c = await client(app.port);
  const profileId = (await c.call("profiles.list", {})).result[0].id;
  const space = (await c.call("spaces.create", { profileId, name: "Here" })).result;
  const other = (await c.call("spaces.create", { profileId, name: "There" })).result;
  const session = async (spaceId: string) => (await c.call("sessions.create", { spaceId, agentKind: "claude" })).result as { session: { id: string }; itemId: string };
  const item = async (spaceId: string, id: string) => ((await c.call("items.list", { spaceId })).result as Any[]).find((i) => i.id === id);
  return { c, space, other, session, item };
}

describe("session sections", () => {
  it("items.setSection files a row under a trimmed name, clears it with null, and says the space changed", async () => {
    const { c, space, session, item } = await boot();
    const { itemId } = await session(space.id);
    const set = await c.call("items.setSection", { id: itemId, section: "  Reviews  " });
    expect(set.result.section).toBe("Reviews");
    expect((await item(space.id, itemId)).section).toBe("Reviews");
    await waitFor(() => c.events.some((e) => e.event === "items.changed" && e.payload?.spaceId === space.id));

    expect((await c.call("items.setSection", { id: itemId, section: null })).result).not.toHaveProperty("section");
    expect((await item(space.id, itemId)).section).toBeUndefined();
    c.close();
  });

  it("refuses an empty name and one past a teammate group's length", async () => {
    const { c, space, session } = await boot();
    const { itemId } = await session(space.id);
    expect((await c.call("items.setSection", { id: itemId, section: "   " })).error).toBeDefined();
    expect((await c.call("items.setSection", { id: itemId, section: "x".repeat(61) })).error).toBeDefined();
    expect((await c.call("items.setSection", { id: itemId, section: "x".repeat(60) })).result.section).toHaveLength(60);
    c.close();
  });

  it("keeps a row's section while it is pinned and while it is archived", async () => {
    const { c, space, session, item } = await boot();
    const { itemId } = await session(space.id);
    await c.call("items.setSection", { id: itemId, section: "Reviews" });
    await c.call("items.update", { id: itemId, pinned: true });
    expect((await item(space.id, itemId)).section).toBe("Reviews");
    await c.call("items.update", { id: itemId, archived: true });
    expect((await item(space.id, itemId))).toMatchObject({ archived: true, section: "Reviews" });
    c.close();
  });

  it("items.renameSection moves every row of the space under the old name, archived ones too, and no other space's", async () => {
    const { c, space, other, session, item } = await boot();
    const a = await session(space.id);
    const b = await session(space.id);
    const loose = await session(space.id);
    const away = await session(other.id);
    for (const s of [a, b, away]) await c.call("items.setSection", { id: s.itemId, section: "Reviews" });
    await c.call("items.update", { id: b.itemId, archived: true });

    expect((await c.call("items.renameSection", { spaceId: space.id, from: "Reviews", to: " Shipping " })).result).toEqual({ count: 2 });
    expect((await item(space.id, a.itemId)).section).toBe("Shipping");
    expect((await item(space.id, b.itemId)).section).toBe("Shipping");
    expect((await item(space.id, loose.itemId)).section).toBeUndefined();
    expect((await item(other.id, away.itemId)).section).toBe("Reviews");
    c.close();
  });

  it("removing a section sends its sessions back to the plain list and deletes none", async () => {
    const { c, space, session, item } = await boot();
    const a = await session(space.id);
    const b = await session(space.id);
    for (const s of [a, b]) await c.call("items.setSection", { id: s.itemId, section: "Reviews" });

    expect((await c.call("items.renameSection", { spaceId: space.id, from: "Reviews", to: null })).result).toEqual({ count: 2 });
    for (const s of [a, b]) {
      expect((await item(space.id, s.itemId)).section).toBeUndefined();
      expect((await c.call("sessions.get", { id: s.session.id })).result.id).toBe(s.session.id);
    }
    c.close();
  });

  it("a session moved to another space leaves its section behind, unless that space has one of the same name", async () => {
    const { c, space, other, session, item } = await boot();
    const lone = await session(space.id);
    const matched = await session(space.id);
    const resident = await session(other.id);
    await c.call("items.setSection", { id: lone.itemId, section: "Reviews" });
    await c.call("items.setSection", { id: matched.itemId, section: "Shipping" });
    await c.call("items.setSection", { id: resident.itemId, section: "Shipping" });

    expect((await c.call("sessions.moveToSpace", { id: lone.session.id, spaceId: other.id })).error).toBeUndefined();
    expect((await item(other.id, lone.itemId)).section).toBeUndefined();
    expect((await c.call("sessions.moveToSpace", { id: matched.session.id, spaceId: other.id })).error).toBeUndefined();
    expect((await item(other.id, matched.itemId)).section).toBe("Shipping");
    c.close();
  });
});
