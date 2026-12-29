import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { sessionEvent, type SessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { REACH_EVENT_TYPES } from "./turn-media";
import { waitFor } from "../test-utils";

/**
 * A settle that finds a picture reads the turns of the sessions beside it one session at a time, and
 * the server answers requests in between (`turnsAlongside`). Whatever happens in those gaps, the
 * picture lands on the card it would have landed on had nothing happened.
 */
let app: App;
afterEach(async () => { await app?.close(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>();
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} (#${id}) timed out`)); }, 10_000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close() };
}

const script: { on: string; emit: Any[] }[] = [
  // The maker: a render into the space's folder, held on its card while the test writes the picture.
  { on: "render", emit: [{ kind: "tool", name: "Bash", input: { command: "node render.mjs" }, needsPermission: true, result: "ok" }] },
  // Beside it, waiting to read a file: live, and writing nothing.
  { on: "read", emit: [{ kind: "tool", name: "Read", input: { file_path: "notes.md" }, needsPermission: true, result: "ok" }] },
  // Beside it, with a render of its own into the same folder still open.
  { on: "busy", emit: [{ kind: "tool", name: "Bash", input: { command: "node render.mjs" }, needsPermission: true, result: "ok" }] },
];

type Check = {
  /** How many sessions the check has read before this one. */
  read: number;
  maker: string; peers: string[]; mtime: number;
  c: Awaited<ReturnType<typeof client>>;
  /** Log an event on a session the way the server does (`persist`). */
  log: (id: string, ev: SessionEvent) => void;
  /** A session's open tool call. */
  openCall: (id: string) => string;
};

async function parked(c: Awaited<ReturnType<typeof client>>, id: string, text: string): Promise<Any> {
  await c.call("sessions.send", { id, text });
  let request: Any;
  await waitFor(async () => (request = (await c.call("sessions.events", { id })).result.find((e: Any) => e.event.type === "permission_request")) != null);
  return request;
}

/**
 * The maker renders chart.png into the space's folder while `peers` ("read" or "busy") wait beside it.
 * `during` runs each time the check is about to read a session's events, after it has settled which
 * sessions those are. Returns what is on the maker's card and the settle its files_made belongs to.
 */
async function settle(peers: string[], during?: (check: Check) => void) {
  app = await createApp({ home: tempDir("realm-along-home-"), port: 0, userHome: tempDir("realm-along-user-"), adapters: { fake: new FakeAdapter({ script, delayMs: 5 }) } });
  const c = await client(app.port);
  const profile = (await c.call("profiles.create", { name: "W" })).result;
  const space = (await c.call("spaces.create", { profileId: profile.id, name: "Realm" })).result;
  const create = async (): Promise<string> => (await c.call("sessions.create", { spaceId: space.id, agentKind: "fake" })).result.session.id;
  const maker = await create();
  const ids: string[] = [];
  for (const text of peers) {
    const id = await create();
    await parked(c, id, text);
    ids.push(id);
  }
  const request = await parked(c, maker, "render");
  const picture = join(space.folderPath, "chart.png");
  writeFileSync(picture, "png");
  const mtime = Math.floor(statSync(picture).mtimeMs);

  const service = app.sessions as Any;
  const store = service.d.events;
  const readTypes = store.listOfTypes.bind(store);
  let read = 0;
  store.listOfTypes = (id: string, types: readonly SessionEvent["type"][], opts: unknown) => {
    if (types === REACH_EVENT_TYPES) {
      during?.({
        read, maker, peers: ids, mtime, c,
        log: (to, ev) => service.persist(to, ev),
        openCall: (of) => store.listAfter(of, 0, 1000).filter((e: Any) => e.event.type === "tool_call").at(-1).event.payload.toolUseId,
      });
      read++;
    }
    return readTypes(id, types, opts);
  };
  await c.call("sessions.respondPermission", { id: maker, requestId: request.event.payload.requestId, decision: "allow" });
  await waitFor(async () => (await c.call("sessions.get", { id: maker })).result.status === "idle");
  await service.measuring.get(maker);
  const events: Any[] = (await c.call("sessions.events", { id: maker })).result;
  c.close();
  const made = events.filter((e) => e.event.type === "files_made");
  // The render turn's settle: its last idle before any message after it.
  const next = events.filter((e) => e.event.type === "user_message")[1];
  const settled = events.filter((e) => e.event.type === "status" && e.event.payload.status === "idle" && (!next || e.seq < next.seq)).at(-1);
  return {
    card: made.flatMap((e) => e.event.payload.files.map((f: Any) => basename(f.path))),
    turns: made.map((e) => e.event.payload.settledAt),
    settledAt: settled.event.ts,
    reads: read,
  };
}

const lateRender = (mtime: number) =>
  sessionEvent("tool_call", { toolUseId: "late", name: "Bash", input: { command: "node render.mjs" }, parentToolUseId: null }, mtime - 1);

describe("the turns alongside a settle", () => {
  it("leave the maker its picture when nothing interrupts the check", async () => {
    const { card, reads } = await settle(["read", "read"]);
    expect(reads).toBe(2);
    expect(card).toEqual(["chart.png"]);
  });

  it("take it off the card when one of them has a render into the same folder open", async () => {
    const { card } = await settle(["read", "busy"]);
    expect(card).toEqual([]);
  });

  it("leave the card as it was when another session logs a render during the check", async () => {
    // Stamped before the picture, the way an agent's own clock can stamp a call that reaches Realm late:
    // read with the rest, it would tie with the maker for the picture, as the open render above does.
    const { card } = await settle(["read", "read"], ({ read, peers, mtime, log }) => {
      if (read === 0) for (const id of peers) log(id, lateRender(mtime));
    });
    expect(card).toEqual(["chart.png"]);
  });

  it("leave the card as it was when the maker starts its next turn during the check, and on the turn that made it", async () => {
    const { card, turns, settledAt } = await settle(["read", "read"], ({ read, maker, mtime, log }) => {
      if (read > 0) return;
      log(maker, sessionEvent("user_message", { text: "render again", attachments: [] }));
      log(maker, sessionEvent("status", { status: "running" }));
      log(maker, lateRender(mtime));
    });
    expect(card).toEqual(["chart.png"]);
    expect(turns).toEqual([settledAt]);
  });

  it("leave the card as it was when another session settles during the check", async () => {
    // The open render ends, stamped before the picture: read with the rest, it would no longer be
    // running when the picture was written, and the picture would go back on the maker's card.
    const { card } = await settle(["read", "busy"], ({ read, peers, mtime, log, openCall }) => {
      if (read > 0) return;
      log(peers[1]!, sessionEvent("tool_result", { toolUseId: openCall(peers[1]!), content: "ok", isError: false }, mtime - 1));
      log(peers[1]!, sessionEvent("status", { status: "idle" }));
    });
    expect(card).toEqual([]);
  });

  it("are read with the event loop turning between one session and the next", async () => {
    // A macrotask queued during the first read runs before the sweep's own yield for the second one
    // does, and only if the sweep yielded at all. Unlike a request over the socket, it does not wait
    // on the runner's speed.
    let turned = false;
    let turnedBeforeSecondRead = false;
    await settle(["read", "read"], ({ read }) => {
      if (read === 0) setImmediate(() => { turned = true; });
      else if (read === 1) turnedBeforeSecondRead = turned;
    });
    expect(turnedBeforeSecondRead).toBe(true);
  });
});
