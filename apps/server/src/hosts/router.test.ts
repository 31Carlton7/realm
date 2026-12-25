import { afterEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { sessionEvent, type Session, type SessionEvent, type StoredSessionEvent } from "@realm/contracts";
import { openDatabase, type Db } from "../db/database";
import type { CtlClient } from "../ctl/client";
import { HostSessionsStore } from "../store/host-sessions";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { EnvironmentsStore } from "../store/environments";
import { SessionsStore } from "../store/sessions";
import { waitFor } from "../test-utils";
import { HostRouter, relayedOf, relayedSender } from "./router";

/** One host's realm-server, as much of it as the router talks to. */
class FakeHost {
  events: StoredSessionEvent[] = [];
  calls: { method: string; params: Record<string, unknown> }[] = [];
  clients: { listeners: Set<(e: string, p: unknown) => void>; close: () => void }[] = [];
  /** Live events a test sends while a catch-up read is in flight. */
  duringRead: (() => void) | null = null;
  refuse = false;

  record(type: "error", message: string): StoredSessionEvent {
    const e = { seq: this.events.length + 1, sessionId: "remote-1", event: sessionEvent(type, { message }) };
    this.events.push(e);
    return e;
  }
  broadcast(e: StoredSessionEvent, ephemeral = false): void {
    for (const c of this.clients) for (const l of c.listeners) l("session.event", { ...e, ephemeral });
  }
  dial(): CtlClient {
    if (this.refuse) throw new Error("ECONNREFUSED");
    const listeners = new Set<(e: string, p: unknown) => void>();
    const onClose: (() => void)[] = [];
    const client = { listeners, close: () => { this.clients = this.clients.filter((c) => c !== client); for (const l of onClose) l(); } };
    this.clients.push(client);
    return {
      call: async <T,>(method: string, params: Record<string, unknown> = {}) => {
        this.calls.push({ method, params });
        if (method === "profiles.list") return [{ id: "p1" }] as T;
        if (method === "spaces.create") return { id: "remote-space" } as T;
        if (method === "sessions.create") return { session: { id: "remote-1" } } as T;
        if (method === "sessions.events") {
          const page = this.events.filter((e) => e.seq > (params.afterSeq as number));
          this.duringRead?.(); this.duringRead = null;
          return page as T;
        }
        return { ok: true } as T;
      },
      onEvent: (l) => { listeners.add(l); return () => listeners.delete(l); },
      onClose: (l) => { onClose.push(l); },
      close: () => { this.clients = this.clients.filter((c) => c !== client); },
    };
  }
}

let db: Db;
let router: HostRouter;
afterEach(() => { router?.close(); db?.close(); });

function setup(host: FakeHost, status: Session["status"] = "idle") {
  const home = tempDir("realm-router-");
  db = openDatabase(join(home, "realm.db"));
  const profile = new ProfilesStore(db).create({ name: "W", icon: "user", color: "#000" });
  const space = new SpacesStore(db, home).create({ profileId: profile.id, name: "Space", icon: "cube" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  const made = new SessionsStore(db).create({ spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId: env.id, title: "T", host: "h1" });
  const store = new HostSessionsStore(db);
  const emitted: SessionEvent[] = [];
  const local = { session: { ...made, status } };
  const id = made.id;
  router = new HostRouter({
    store, dial: async () => host.dial(), knows: () => true, session: (sid) => (sid === id ? local.session : null), spaceName: () => "Space",
    emit: (_sid, ev) => { emitted.push(ev); }, retryMs: 10,
  });
  return { id, store, emitted, local };
}

const messages = (evs: SessionEvent[]) => evs.map((e) => (e.payload as { message?: string }).message);

describe("HostRouter", () => {
  it("makes the session on its host in a space named for the local one, then forwards the engine calls", async () => {
    const host = new FakeHost();
    const { id } = setup(host);
    await router.send(id, "hello", [], "auto");
    await router.interrupt(id);
    await router.respondPermission(id, "r1", "allow");
    await router.setOptions(id, { effort: "high" });
    expect(host.calls.filter((c) => c.method !== "sessions.events")).toEqual([
      { method: "profiles.list", params: {} },
      { method: "spaces.create", params: { profileId: "p1", name: "Space" } },
      { method: "sessions.create", params: { spaceId: "remote-space", agentKind: "fake", model: null, effort: null, permissionMode: "default", title: "T" } },
      { method: "sessions.send", params: { id: "remote-1", text: "hello", delivery: "auto" } },
      { method: "sessions.interrupt", params: { id: "remote-1" } },
      { method: "sessions.respondPermission", params: { id: "remote-1", requestId: "r1", decision: "allow", answers: undefined, scope: undefined } },
      { method: "sessions.setOptions", params: { id: "remote-1", effort: "high", model: undefined } },
    ]);
    await expect(router.send(id, "with a file", [{ path: "/a", mime: "text/plain" }], "auto")).rejects.toThrow(/files cannot be sent/);
  });

  it("puts a failed start on the transcript and tries again on the next call", async () => {
    const host = new FakeHost();
    host.refuse = true;
    const { id, emitted } = setup(host);
    await expect(router.send(id, "hello", [], "auto")).rejects.toThrow(/ECONNREFUSED/);
    expect(messages(emitted)[0]).toMatch(/Could not start this session on its computer: ECONNREFUSED/);
    host.refuse = false;
    await router.send(id, "hello", [], "auto");
    expect(host.calls.at(-1)).toMatchObject({ method: "sessions.send" });
  });

  it("mirrors each host event once, in the host's order, holding live events back until the catch-up is read", async () => {
    const host = new FakeHost();
    const { id, store, emitted } = setup(host);
    await router.ready(id);
    const one = host.record("error", "one");
    host.broadcast(one);
    host.broadcast(one); // a repeat is dropped by its seq
    host.broadcast({ ...one, event: sessionEvent("error", { message: "a delta" }) }, true); // ephemeral: passed on, seq untouched
    expect(messages(emitted)).toEqual(["one", "a delta"]);
    expect(store.get(id)!.mirroredSeq).toBe(1);

    // The link drops; the host records two events nobody hears, then a third arrives live during the catch-up read.
    host.clients[0]!.close();
    host.record("error", "two");
    host.record("error", "three");
    host.duringRead = () => host.broadcast(host.record("error", "four"));
    await router.ready(id);
    expect(messages(emitted)).toEqual(["one", "a delta", "two", "three", "four"]);
    expect(store.get(id)!.mirroredSeq).toBe(4);
  });

  it("redials a dropped host while a session on it is mid-turn, and leaves an idle one alone", async () => {
    const host = new FakeHost();
    const { id, local, emitted } = setup(host);
    await router.ready(id);
    host.clients[0]!.close();
    host.record("error", "unheard");
    await new Promise((r) => setTimeout(r, 50));
    expect(host.clients).toHaveLength(0);

    local.session = { ...local.session, status: "running" };
    await router.ready(id);
    host.clients[0]!.close();
    host.record("error", "while away");
    await waitFor(() => host.clients.length === 1);
    await waitFor(() => messages(emitted).includes("while away"));
  });

  it("redials on boot only the hosts with a session the mirror last saw mid-turn", async () => {
    const host = new FakeHost();
    const { id, store, local } = setup(host);
    store.insert({ sessionId: id, hostId: "h1", remoteSpaceId: "remote-space", remoteSessionId: "remote-1" });
    const dial = vi.spyOn(host, "dial");
    router.resume();
    expect(dial).not.toHaveBeenCalled();
    local.session = { ...local.session, status: "waiting_permission" };
    router.resume();
    await waitFor(() => host.clients.length === 1);
  });
});

it("tells the host a sender is blocked on the answer, so the message keeps a turn of its own there", () => {
  // THE MUTANT: leave `awaited` behind, and the host answers it together with everybody else's.
  const from = { sessionId: "s1", title: "@cto" };
  const relayed = relayedOf({ text: "which one?", attachments: [], from, awaited: true });
  expect(relayedSender(relayed!)).toEqual({ from, awaited: true });
  expect(relayedSender({ awaited: true })).toEqual({});
});
