import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { DEFAULT_CLOUD_HOST_SPECS, sessionEvent, type Session, type SessionEvent, type StoredSessionEvent } from "@realm/contracts";
import { openDatabase, type Db } from "../db/database";
import { CtlError, type CtlClient } from "../ctl/client";
import { HostOutboxStore } from "../store/host-outbox";
import { HostSessionsStore } from "../store/host-sessions";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { EnvironmentsStore } from "../store/environments";
import { SessionsStore } from "../store/sessions";
import { waitFor } from "../test-utils";
import { FakeCloudProvider } from "../cloud/fake";
import { HostRouter, type HostRouterDeps } from "./router";
import { RpcError } from "../store/rows";
import { signInCommand } from "../computers/clone";
import { droppedLine } from "./relayed-terminal";

/** One host's realm-server, as much of it as the router talks to. */
class FakeHost {
  events: StoredSessionEvent[] = [];
  calls: { method: string; params: Record<string, unknown> }[] = [];
  clients: { listeners: Set<(e: string, p: unknown) => void>; close: () => void }[] = [];
  /** Live events a test sends while a catch-up read is in flight. */
  duringRead: (() => void) | null = null;
  refuse = false;
  /** Each dial waits for this before it answers. */
  dialing: Promise<void> = Promise.resolve();
  /** `system.info.protocol`: 2 keeps delivery ids, 1 is a Realm from before them. */
  protocol = 2;
  /** `system.info.features`: this build's by default; undefined is a Realm from before them. */
  features: string[] | undefined = ["spoken"];
  /** The next call to this method reaches the host, then the link drops before the reply. */
  dropOn: string | null = null;
  /** Every call to this method reaches the host, then the link drops before the reply. */
  dropEvery: string | null = null;
  /** This method's calls are refused by the host, as a card that is already closed is. */
  refuseMethod: string | null = null;
  /** Each `files.put` waits for this before it answers. */
  putting: Promise<void> = Promise.resolve();
  /** The host's projects, by the space they are in. */
  projects: Record<string, { id: string; name: string; rootPath: string }[]> = {};
  /** The code `projects.clone` is refused with, as git's failure there is. */
  cloneRefusal: string | null = null;
  /** Each `spaces.list` waits for this before it answers. */
  listing: Promise<void> = Promise.resolve();
  /** Each `sessions.send` waits for this before it answers. */
  sending: Promise<void> = Promise.resolve();
  /** Each `sessions.create` waits for this before it answers. */
  creating: Promise<void> = Promise.resolve();
  /** The sessions `sessions.holding` names: ones with a background job or a schedule running there. */
  holding: string[] = [];
  /** Links ever dialled. */
  dials = 0;
  /** Each `delegation.child` waits for this before it answers. */
  readingChild: Promise<void> = Promise.resolve();

  record(type: "error", message: string): StoredSessionEvent {
    return this.recordEvent(sessionEvent(type, { message }));
  }
  recordEvent(event: SessionEvent): StoredSessionEvent {
    const e = { seq: this.events.length + 1, sessionId: "remote-1", event };
    this.events.push(e);
    return e;
  }
  broadcast(e: StoredSessionEvent, ephemeral = false): void {
    for (const c of this.clients) for (const l of c.listeners) l("session.event", { ...e, ephemeral });
  }
  announce(event: string, payload: unknown): void {
    for (const c of this.clients) for (const l of c.listeners) l(event, payload);
  }
  dial(): CtlClient {
    if (this.refuse) throw new Error("ECONNREFUSED");
    this.dials++;
    const listeners = new Set<(e: string, p: unknown) => void>();
    const onClose: (() => void)[] = [];
    let open = true;
    const client = { listeners, close: () => { open = false; this.clients = this.clients.filter((c) => c !== client); for (const l of onClose) l(); } };
    this.clients.push(client);
    return {
      call: async <T,>(method: string, params: Record<string, unknown> = {}) => {
        if (!open) throw new CtlError("NOT_CONNECTED", "the connection to the Realm server is closed");
        this.calls.push({ method, params });
        if (method === "files.put") await this.putting;
        if (method === "spaces.list") await this.listing;
        if (method === "sessions.send") await this.sending;
        if (method === "sessions.create") await this.creating;
        if (method === "delegation.child") await this.readingChild;
        // A link closed under a call fails it, as a closed socket fails what it was waiting on.
        if (!open) throw new CtlError("DISCONNECTED", "the Realm server closed the connection");
        if (method === this.dropOn || method === this.dropEvery) { this.dropOn = null; client.close(); throw new CtlError("DISCONNECTED", "the Realm server closed the connection"); }
        if (method === this.refuseMethod) throw new CtlError("SESSION_NOT_LIVE", "the request is stale");
        if (method === "system.info") return { protocol: this.protocol, ...(this.features ? { features: this.features } : {}) } as T;
        if (method === "files.put") return { path: `/host/attachments/${String(params.name)}` } as T;
        if (method === "profiles.list") return [{ id: "p1" }] as T;
        if (method === "spaces.create") return { id: "remote-space" } as T;
        if (method === "spaces.list") return Object.keys(this.projects).map((id) => ({ id })) as T;
        if (method === "projects.list") return this.projects[params.spaceId as string] as T;
        if (method === "sessions.create") return { session: { id: "remote-1" } } as T;
        if (method === "sessions.children") return { sessions: [] } as T;
        if (method === "delegation.child") return { child: { goal: "list the files", outcome: "done" } } as T;
        if (method === "sessions.holding") return { ids: (params.ids as string[]).filter((i) => this.holding.includes(i)) } as T;
        if (method === "projects.clone") {
          if (this.cloneRefusal) throw new CtlError(this.cloneRefusal, "acme/private-app needs a sign-in to clone");
          return { id: "cloned", name: "web-app", rootPath: "/home/realm/realm/web-app" } as T;
        }
        if (method === "terminals.create") return { terminalId: "far-term", itemId: "far-item" } as T;
        if (method === "agents.probe") return [{ kind: "fake", available: true, loggedIn: null }, { kind: "claude", available: true, loggedIn: true }] as T;
        if (method === "sessions.events") {
          const page = this.events.filter((e) => e.seq > (params.afterSeq as number));
          this.duringRead?.(); this.duringRead = null;
          return page as T;
        }
        return { ok: true } as T;
      },
      onEvent: (l) => { listeners.add(l); return () => listeners.delete(l); },
      onClose: (l) => { onClose.push(l); },
      close: () => { open = false; this.clients = this.clients.filter((c) => c !== client); },
    };
  }
}

let db: Db;
let router: HostRouter;
afterEach(() => { router?.close(); if (db?.isOpen) db.close(); });

function setup(host: FakeHost, status: Session["status"] = "idle", more: Partial<HostRouterDeps> = {}) {
  const home = tempDir("realm-router-");
  db = openDatabase(join(home, "realm.db"));
  const profile = new ProfilesStore(db).create({ name: "W", icon: "user", color: "#000" });
  const space = new SpacesStore(db, home).create({ profileId: profile.id, name: "Space", icon: "cube" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  const made = new SessionsStore(db).create({ spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId: env.id, title: "T", host: "h1" });
  const store = new HostSessionsStore(db);
  const outbox = new HostOutboxStore(db);
  const emitted: SessionEvent[] = [];
  const local = { session: { ...made, status } };
  const id = made.id;
  router = new HostRouter({
    store, outbox, dial: async () => { await host.dialing; return host.dial(); }, knows: () => true, session: (sid) => (sid === id ? local.session : null), spaceName: () => "Space",
    children: () => [], adopt: () => { throw new Error("this host has no sub-agents"); }, relay: () => {}, delegationChanged: () => {},
    hostName: () => "Lab box", retryMs: 10, interruptWaitMs: 30, maxFileBytes: 8,
    // The mirror row takes the host's status as the real one does.
    emit: (_sid, ev) => { emitted.push(ev); if (ev.type === "status") local.session = { ...local.session, status: ev.payload.status }; },
    restoreOptions: (_sid, o) => { local.session = { ...local.session, ...o }; },
    ...more,
  });
  return { id, store, outbox, emitted, local };
}

const messages = (evs: SessionEvent[]) => evs.map((e) => (e.payload as { message?: string }).message);
/** The engine calls the host was sent, without the reads and confirmations around them. */
const engineCalls = (host: FakeHost) => host.calls.filter((c) => c.method.startsWith("sessions.") && !["sessions.events", "sessions.create", "sessions.holding", "sessions.children"].includes(c.method));
const sent = (outbox: HostOutboxStore, id: string) => () => outbox.first(id) === null;

describe("HostRouter", () => {
  it("makes the session on its host in a space named for the local one, then forwards the engine calls in order, each with its own delivery id", async () => {
    const host = new FakeHost();
    const { id, outbox } = setup(host);
    await router.send(id, "hello", [], "auto");
    await router.interrupt(id);
    await router.respondPermission(id, "r1", "allow");
    await router.setOptions(id, { effort: "high" });
    await waitFor(sent(outbox, id));
    expect(host.calls.filter((c) => !["sessions.events", "system.info", "deliveries.confirm"].includes(c.method)).map((c) => c.method)).toEqual([
      "profiles.list", "spaces.create", "sessions.create", "sessions.send", "sessions.interrupt", "sessions.respondPermission", "sessions.setOptions",
    ]);
    // Each call carries a fresh id, and each id the Mac has a reply for is handed back on the next call.
    const [spaceCall, createCall] = host.calls.filter((c) => c.method === "spaces.create" || c.method === "sessions.create");
    expect(spaceCall!.params).toMatchObject({ profileId: "p1", name: "Space", deliveryId: expect.stringMatching(/^space:/) });
    expect(createCall!.params).toEqual({ spaceId: "remote-space", agentKind: "fake", model: null, effort: null, permissionMode: "default", title: "T", projectId: null, environmentId: null, deliveryId: `session:${id}` });
    const [send, stop, answer, options] = engineCalls(host);
    expect(send!.params).toMatchObject({ id: "remote-1", text: "hello", delivery: "auto", attachments: [] });
    expect(stop!.params).toMatchObject({ id: "remote-1", confirmedDeliveries: [send!.params.deliveryId] });
    expect(answer!.params).toMatchObject({ id: "remote-1", requestId: "r1", decision: "allow", confirmedDeliveries: [stop!.params.deliveryId] });
    expect(options!.params).toMatchObject({ id: "remote-1", effort: "high", confirmedDeliveries: [answer!.params.deliveryId] });
    expect(new Set([send, stop, answer, options].map((c) => c!.params.deliveryId)).size).toBe(4);
    await waitFor(() => host.calls.at(-1)?.method === "deliveries.confirm");
    expect(host.calls.at(-1)!.params).toEqual({ ids: [options!.params.deliveryId] });
  });

  it("makes the session in the project picked on its host, by that host's ids", async () => {
    const host = new FakeHost();
    const { id, outbox, local } = setup(host);
    local.session = { ...local.session, hostProject: { id: "proj-1", name: "web-app", path: "/home/realm/web-app", environmentId: "env-9" } };
    await router.send(id, "hello", [], "auto");
    await waitFor(sent(outbox, id));
    expect(host.calls.find((c) => c.method === "sessions.create")?.params).toMatchObject({ projectId: "proj-1", environmentId: "env-9", deliveryId: `session:${id}:proj-1:env-9` });
  });

  it("forgets the session made on a host before it ran, and makes it again with its next call", async () => {
    const host = new FakeHost();
    const { id, outbox, store, local } = setup(host);
    await router.ready(id);
    router.forget(id);
    expect(store.get(id)).toBeNull();
    local.session = { ...local.session, hostProject: { id: "proj-2", name: "api", path: "/srv/api", environmentId: null } };
    await router.send(id, "hello", [], "auto");
    await waitFor(sent(outbox, id));
    const creates = host.calls.filter((c) => c.method === "sessions.create").map((c) => c.params);
    expect(creates).toMatchObject([{ projectId: null, deliveryId: `session:${id}` }, { projectId: "proj-2", environmentId: null, deliveryId: `session:${id}:proj-2:` }]);
  });

  it("mirrors nothing once closed, from a link still open or a dial that answers late", async () => {
    const host = new FakeHost();
    const { id, emitted } = setup(host);
    await router.ready(id);
    router.close();
    host.broadcast(host.record("error", "after close"));
    expect(messages(emitted)).not.toContain("after close");
    db.close();

    const late = new FakeHost();
    const second = setup(late);
    const ready = router.ready(second.id);
    router.close();
    await expect(ready).rejects.toMatchObject({ code: "HOST_ROUTER_CLOSED" });
    expect(late.clients).toEqual([]);
  });

  it("lets a link's close land after the router and the database are closed", async () => {
    const host = new FakeHost();
    const { id } = setup(host);
    await router.ready(id);
    const link = host.clients[0]!;
    router.close();
    db.close();
    expect(() => link.close()).not.toThrow();
  });

  it("lists a host's projects in every space there, one per folder", async () => {
    const host = new FakeHost();
    host.projects = {
      s1: [{ id: "a", name: "web-app", rootPath: "/home/realm/web-app" }],
      s2: [{ id: "b", name: "web-app", rootPath: "/home/realm/web-app" }, { id: "c", name: "api", rootPath: "/srv/api" }],
    };
    setup(host);
    expect(await router.projects("h1")).toEqual([
      { id: "a", name: "web-app", path: "/home/realm/web-app", environmentId: null },
      { id: "c", name: "api", path: "/srv/api", environmentId: null },
    ]);
  });

  it("clones a repo on a host into the space there that holds this space's sessions, making it once", async () => {
    const host = new FakeHost();
    const { id, local } = setup(host);
    const spaceId = local.session.spaceId;
    expect(await router.clone("h1", spaceId, "https://github.com/acme/web-app.git", "feature")).toEqual({ id: "cloned", name: "web-app", path: "/home/realm/realm/web-app", environmentId: null });
    expect(host.calls.find((c) => c.method === "projects.clone")?.params).toEqual({ spaceId: "remote-space", url: "https://github.com/acme/web-app.git", branch: "feature" });
    expect(host.calls.find((c) => c.method === "spaces.create")?.params).toMatchObject({ deliveryId: `space:${spaceId}` });
    // Once a session there holds the space, a clone goes to it with no new space asked for.
    await router.ready(id);
    host.calls = [];
    await router.clone("h1", spaceId, "https://github.com/acme/api.git");
    expect(host.calls.map((c) => c.method)).toEqual(["projects.clone"]);
    expect(host.calls[0]!.params).toEqual({ spaceId: "remote-space", url: "https://github.com/acme/api.git" });
  });

  it("keeps the host's code when it refuses a clone, so a sign-in can be offered", async () => {
    const host = new FakeHost();
    host.cloneRefusal = "GIT_AUTH";
    const { local } = setup(host);
    const refused = router.clone("h1", local.session.spaceId, "https://github.com/acme/private-app.git");
    await expect(refused).rejects.toMatchObject({ code: "GIT_AUTH", message: expect.stringContaining("needs a sign-in") });
    // A host's code arrives as a LinkError, which reaches the window as INTERNAL unless it is an RpcError.
    await expect(refused).rejects.toBeInstanceOf(RpcError);
  });

  it("answers Claude and Codex on a host, and a CLI it has not got as not there", async () => {
    setup(new FakeHost());
    expect(await router.agents("h1")).toEqual([
      { kind: "claude", available: true, loggedIn: true },
      { kind: "codex", available: false, loggedIn: null },
    ]);
  });

  it("holds a call while its host cannot be reached, says so, and sends it once the host is back", async () => {
    const host = new FakeHost();
    host.refuse = true;
    const { id, outbox, emitted } = setup(host);
    await router.send(id, "hello", [], "auto");
    await waitFor(() => messages(emitted).length > 0);
    expect(messages(emitted)[0]).toMatch(/Could not start this session on its computer: ECONNREFUSED/);
    expect(outbox.first(id)).toMatchObject({ method: "sessions.send", params: { text: "hello" } });
    host.refuse = false;
    await waitFor(sent(outbox, id));
    expect(engineCalls(host).map((c) => c.params.text)).toEqual(["hello"]);
  });

  describe("a computer its provider says is stopped", () => {
    /** h1 as a Google Cloud VM that stopped itself when idle: its address answers nothing. */
    function stoppedHost() {
      const host = new FakeHost();
      host.refuse = true;
      const provider = new FakeCloudProvider("gcp");
      const ref = provider.leave("lab-box", DEFAULT_CLOUD_HOST_SPECS.gcp);
      provider.idle(ref);
      const changed: string[] = [];
      let removed = false;
      const tries = { dials: 0 };
      const ctx = setup(host, "idle", {
        dial: async () => { tries.dials++; return host.dial(); },
        stopped: async () => (await provider.state(ref)) === "paused",
        exists: () => !removed,
        heldChanged: (sid) => changed.push(sid),
      });
      const start = async () => { await provider.start(ref); host.refuse = false; router.started("h1"); };
      return { ...ctx, host, provider, changed, tries, start, remove: () => { removed = true; router.removed("h1"); } };
    }

    it("holds a message sent to it, says it is stopped, and never starts it", async () => {
      const { id, outbox, host, provider, tries } = stoppedHost();
      await router.send(id, "train the model", [], "auto");
      await waitFor(() => router.heldOf(id)?.stopped === true);
      expect(router.heldOf(id)).toMatchObject({ hostId: "h1", stopped: true, sends: [{ text: "train the model" }] });
      expect(outbox.first(id)).toMatchObject({ method: "sessions.send", params: { text: "train the model" } });
      // Asked again on the retry timer, never dialled while it stays stopped, even for another
      // message, and never started.
      const dials = tries.dials;
      await router.send(id, "and evaluate it", [], "auto");
      await new Promise((r) => setTimeout(r, 100));
      expect(router.heldOf(id)?.sends.map((h) => h.text)).toEqual(["train the model", "and evaluate it"]);
      expect(provider.calls.filter((c) => c.startsWith("state")).length).toBeGreaterThan(1);
      expect(provider.calls.some((c) => c.startsWith("start"))).toBe(false);
      expect(tries.dials).toBe(dials);
      expect(engineCalls(host)).toEqual([]);
    });

    it("says nothing is stopped about a running computer it cannot reach", async () => {
      const host = new FakeHost();
      host.refuse = true;
      const { id } = setup(host, "idle", { stopped: async () => false });
      await router.send(id, "hello", [], "auto");
      await new Promise((r) => setTimeout(r, 50));
      expect(router.heldOf(id)).toMatchObject({ stopped: false, sends: [{ text: "hello" }] });
    });

    it("sends what it holds exactly once after Start, in the order it was sent", async () => {
      const { id, outbox, host, start, changed } = stoppedHost();
      await router.send(id, "first", [], "auto");
      await router.send(id, "second", [], "auto");
      await waitFor(() => router.heldOf(id)?.stopped === true);
      await start();
      await waitFor(sent(outbox, id));
      await new Promise((r) => setTimeout(r, 100));
      expect(engineCalls(host).map((c) => c.params.text)).toEqual(["first", "second"]);
      expect(router.heldOf(id)).toMatchObject({ stopped: false, sends: [] });
      expect(changed).toContain(id);
    });

    it("drops what it holds once it is removed, with a note, and sends it nowhere", async () => {
      const { id, outbox, host, emitted, remove } = stoppedHost();
      await router.send(id, "train the model", [], "auto");
      await waitFor(() => router.heldOf(id)?.stopped === true);
      remove();
      await waitFor(sent(outbox, id));
      expect(messages(emitted)).toContain('Not sent: Lab box was removed. "train the model"');
      host.refuse = false;
      await new Promise((r) => setTimeout(r, 100));
      expect(engineCalls(host)).toEqual([]);
    });

    it("marks a long dropped message as cut, and leaves a short one whole", async () => {
      const long = "x".repeat(80);
      const { id, outbox, emitted, remove } = stoppedHost();
      await router.send(id, `${long}tail`, [], "auto");
      await waitFor(() => router.heldOf(id)?.stopped === true);
      remove();
      await waitFor(sent(outbox, id));
      expect(messages(emitted)).toContain(`Not sent: Lab box was removed. "${long}…"`);
    });

    it("does not add an ellipsis to a message of exactly 80 characters", async () => {
      const exact = "y".repeat(80);
      const { id, outbox, emitted, remove } = stoppedHost();
      await router.send(id, exact, [], "auto");
      await waitFor(() => router.heldOf(id)?.stopped === true);
      remove();
      await waitFor(sent(outbox, id));
      expect(messages(emitted)).toContain(`Not sent: Lab box was removed. "${exact}"`);
    });

    it("drops on boot what was held for a computer removed before this fix", async () => {
      const host = new FakeHost();
      host.refuse = true;
      const { id, outbox, emitted } = setup(host, "idle", { exists: () => false });
      outbox.add(id, "sessions.send", { text: "left behind", delivery: "auto" });
      router.resume();
      await waitFor(sent(outbox, id));
      expect(messages(emitted)).toContain('Not sent: Lab box was removed. "left behind"');
      expect(host.dials).toBe(0);
    });
  });

  it("gives back the calls held for a host they never reached, and sends them nowhere after", async () => {
    const host = new FakeHost();
    host.refuse = true;
    const { id, outbox, emitted } = setup(host);
    await router.send(id, "hello", [], "auto");
    await waitFor(() => messages(emitted).length > 0);
    expect(router.takeBack(id)?.map((h) => h.params.text)).toEqual(["hello"]);
    expect(outbox.first(id)).toBeNull();
    host.refuse = false;
    await new Promise((r) => setTimeout(r, 50));
    expect(engineCalls(host)).toEqual([]);
  });

  it("keeps a held call that may have reached its host", async () => {
    const host = new FakeHost();
    const { id, outbox } = setup(host);
    await router.ready(id);
    host.dropEvery = "sessions.send";
    await router.send(id, "hello", [], "auto");
    await waitFor(() => engineCalls(host).length > 0);
    expect(router.takeBack(id)).toBeNull();
    expect(outbox.first(id)).toMatchObject({ params: { text: "hello" } });
    host.dropEvery = null;
    await waitFor(sent(outbox, id));
  });

  it("sends nothing to the host a drain was still dialing when its calls were taken back", async () => {
    const host = new FakeHost();
    const { id } = setup(host);
    await router.ready(id);
    let answer = () => {};
    host.dialing = new Promise((r) => { answer = r; });
    host.clients[0]!.close();
    await router.send(id, "hello", [], "auto");
    expect(router.takeBack(id)?.map((h) => h.params.text)).toEqual(["hello"]);
    router.forget(id);
    answer();
    await waitFor(() => host.clients.length > 0);
    await new Promise((r) => setTimeout(r, 50));
    expect(engineCalls(host)).toEqual([]);
  });

  it.each([["goes up", null], ["is refused", "files.put"]])("sends nothing to the old host, nor a note, when a message is taken back while its file %s", async (_, refuse) => {
    const host = new FakeHost();
    host.refuseMethod = refuse;
    const { id, emitted } = setup(host);
    const file = join(tempDir("realm-router-file-"), "notes.txt");
    writeFileSync(file, "hi");
    await router.ready(id);
    let answer = () => {};
    host.putting = new Promise((r) => { answer = r; });
    await router.send(id, "read this", [{ path: file, mime: "text/plain" }], "auto");
    await waitFor(() => host.calls.some((c) => c.method === "files.put"));
    expect(router.takeBack(id)?.map((h) => h.params.text)).toEqual(["read this"]);
    router.forget(id);
    answer();
    await new Promise((r) => setTimeout(r, 50));
    expect(engineCalls(host)).toEqual([]);
    expect(messages(emitted)).toEqual([]);
  });

  it("keeps a call held before Realm started, which it cannot tell went or not", () => {
    const { id, outbox } = setup(new FakeHost());
    outbox.put({ id: "before", sessionId: id, method: "sessions.send", params: { text: "hello" }, deliveryId: "d1", createdAt: Date.now() - 60_000 });
    expect(router.takeBack(id)).toBeNull();
    expect(outbox.first(id)?.id).toBe("before");
  });

  it("sends a call again, with the same delivery id, when the link drops before its reply", async () => {
    const host = new FakeHost();
    const { id, outbox } = setup(host);
    await router.ready(id);
    host.dropOn = "sessions.send";
    await router.send(id, "hello", [], "auto");
    await waitFor(sent(outbox, id));
    const sends = engineCalls(host);
    expect(sends.map((c) => c.params.text)).toEqual(["hello", "hello"]);
    expect(sends[1]!.params.deliveryId).toBe(sends[0]!.params.deliveryId);
  });

  it("never sends a call again to a host too old to keep delivery ids, unless it never left", async () => {
    const host = new FakeHost();
    host.protocol = 1;
    const { id, outbox, emitted } = setup(host);
    await router.ready(id);
    // Reached the host, then the link dropped: it may have run, so it is not sent again.
    host.dropOn = "sessions.send";
    await router.send(id, "maybe ran", [], "auto");
    await waitFor(() => messages(emitted).some((m) => m?.startsWith("May not have sent")));
    expect(messages(emitted).at(-1)).toBe(`May not have sent "maybe ran": the link to Lab box dropped as it went, and Realm on Lab box is too old to send it again safely. Send it again if it did not arrive, and update Realm on it.`);
    expect(outbox.first(id)).toBeNull();
    // Held while the link was already down: it never left, so it goes once the host is back.
    host.refuse = true;
    await router.send(id, "never left", [], "auto");
    host.refuse = false;
    await waitFor(sent(outbox, id));
    expect(engineCalls(host).map((c) => c.params.text)).toEqual(["maybe ran", "never left"]);
    expect(engineCalls(host).every((c) => c.params.deliveryId === undefined)).toBe(true);
    expect(host.calls.some((c) => c.method === "deliveries.confirm")).toBe(false);
    // Files need a host that takes them.
    await router.send(id, "with a file", [{ path: "/a", mime: "text/plain" }], "auto");
    await waitFor(() => messages(emitted).at(-1) === "Lab box refused it: Update Realm on Lab box to send files to it");
  });

  it("puts a message's files on the host first, and sends their paths there", async () => {
    const host = new FakeHost();
    const { id, outbox } = setup(host);
    const file = join(tempDir("realm-router-file-"), "notes.txt");
    writeFileSync(file, "hi");
    await router.send(id, "read this", [{ path: file, mime: "text/plain" }], "auto");
    await waitFor(sent(outbox, id));
    expect(host.calls.find((c) => c.method === "files.put")!.params).toEqual({ name: "notes.txt", mime: "text/plain", data: Buffer.from("hi").toString("base64") });
    expect(engineCalls(host)[0]!.params.attachments).toEqual([{ path: "/host/attachments/notes.txt", mime: "text/plain" }]);
  });

  it("sends a message without a file too large to send, or whose link keeps dropping as it goes, and says so", async () => {
    const host = new FakeHost();
    const { id, outbox, emitted } = setup(host);
    const dir = tempDir("realm-router-file-");
    const big = join(dir, "big.bin");
    writeFileSync(big, "123456789");
    await router.send(id, "too big", [{ path: big, mime: "application/octet-stream" }], "auto");
    await waitFor(sent(outbox, id));
    expect(host.calls.some((c) => c.method === "files.put")).toBe(false);
    expect(engineCalls(host)[0]!.params).toMatchObject({ text: "too big", attachments: [] });
    expect(messages(emitted)).toEqual(["Sent without big.bin: it is larger than the 1 MB Realm sends to Lab box in one file."]);

    // A slow or failing uplink gets a few tries, each without a copy left from the one before, then the text goes alone.
    const slow = join(dir, "slow.txt");
    writeFileSync(slow, "hi");
    host.dropEvery = "files.put";
    await router.send(id, "slow link", [{ path: slow, mime: "text/plain" }], "auto");
    await waitFor(() => engineCalls(host).length === 2);
    expect(host.calls.filter((c) => c.method === "files.put")).toHaveLength(3);
    expect(engineCalls(host)[1]!.params).toMatchObject({ text: "slow link", attachments: [] });
    expect(messages(emitted).at(-1)).toBe("Sent without slow.txt: the link to Lab box dropped 3 times while it went.");
    expect(outbox.first(id)).toBeNull();
  });

  it("keeps a message whose file cannot be read on this Mac, and sends its text without that file", async () => {
    const host = new FakeHost();
    const { id, outbox, emitted } = setup(host);
    const dir = tempDir("realm-router-file-");
    const folder = join(dir, "folder");
    mkdirSync(folder);
    const kept = join(dir, "kept.txt");
    writeFileSync(kept, "hi");
    await router.send(id, "keep me", [{ path: folder, mime: "text/plain" }, { path: join(dir, "swept.png"), mime: "image/png" }, { path: kept, mime: "text/plain" }], "auto");
    await waitFor(sent(outbox, id));
    expect(engineCalls(host).map((c) => c.params)).toMatchObject([{ text: "keep me", attachments: [{ path: "/host/attachments/kept.txt", mime: "text/plain" }] }]);
    expect(messages(emitted)).toEqual([
      "Sent without folder: it is a folder on this Mac, and only files can be sent.",
      "Sent without swept.png: Realm could not read it on this Mac (ENOENT).",
    ]);
  });

  it("puts the old options back on the row when the host refuses the change, or may not have had it", async () => {
    const host = new FakeHost();
    const { id, outbox, emitted, local } = setup(host);
    await router.ready(id);
    // Held while the link is down, so the row has moved, as the service moves it, before the host answers.
    const change = async (o: Parameters<HostRouter["setOptions"]>[1], row: Partial<Session>) => {
      host.refuse = true;
      host.clients[0]?.close();
      await router.setOptions(id, o);
      local.session = { ...local.session, ...row };
      host.refuse = false;
      await waitFor(sent(outbox, id));
    };
    host.refuseMethod = "sessions.setOptions";
    await change({ effort: "high", permissionMode: "plan" }, { effort: "high", permissionMode: "plan" });
    expect(local.session).toMatchObject({ effort: null, permissionMode: "default" });
    expect(messages(emitted).at(-1)).toBe("Lab box refused the change to this session's options, so it keeps the ones it had: the request is stale");

    // An option the person has changed again since is theirs, and stays.
    await change({ effort: "high", model: "m2" }, { effort: "low", model: "m2" });
    expect(local.session).toMatchObject({ effort: "low", model: null });

    // An older host that may not have had it: the row goes back too.
    host.refuseMethod = null;
    host.protocol = 1;
    host.dropOn = "sessions.setOptions";
    await change({ fastMode: true }, { fastMode: true });
    await waitFor(() => messages(emitted).at(-1)?.startsWith("May not have sent the change to this session's options") === true);
    expect(local.session.fastMode).toBe(false);
  });

  it("sends a held Stop only to the turn it was pressed in", async () => {
    const host = new FakeHost();
    const { id, outbox, local } = setup(host);
    await router.ready(id);
    host.broadcast(host.recordEvent(sessionEvent("status", { status: "running" })));
    expect(local.session.status).toBe("running");
    const stopWhileDown = async (onHost: () => void) => {
      host.refuse = true;
      host.clients[0]?.close();
      await router.interrupt(id);
      onHost();
      host.refuse = false;
      await waitFor(sent(outbox, id));
    };
    // The same turn still runs when the link is back: the Stop goes.
    await stopWhileDown(() => {});
    expect(engineCalls(host).map((c) => c.method)).toEqual(["sessions.interrupt"]);
    expect(engineCalls(host)[0]!.params.local).toBeUndefined();
    // That turn ended and the next began while the Mac could not hear it: the next one is not stopped.
    await stopWhileDown(() => {
      host.recordEvent(sessionEvent("status", { status: "idle" }));
      host.recordEvent(sessionEvent("status", { status: "running" }));
    });
    expect(local.session.status).toBe("running");
    expect(engineCalls(host).map((c) => c.method)).toEqual(["sessions.interrupt"]);
  });

  it("drops an answer the host refuses with a note, and a held Stop once no turn is running", async () => {
    const host = new FakeHost();
    const { id, outbox, emitted, local } = setup(host, "running");
    await router.ready(id);
    host.refuseMethod = "sessions.respondPermission";
    await router.respondPermission(id, "r1", "allow");
    await waitFor(sent(outbox, id));
    expect(messages(emitted).at(-1)).toBe("Your answer was not used: that card was already closed on Lab box (the request is stale).");

    // Stop pressed while the link is down: it waits, and says so after a while.
    host.refuse = true;
    host.clients[0]!.close();
    await router.interrupt(id);
    await waitFor(() => messages(emitted).at(-1) === "Could not reach Lab box to stop the turn. Realm will stop it when Lab box is back.");
    // The turn ended while the Mac could not hear it: the Stop is for a turn that is over.
    local.session = { ...local.session, status: "idle" };
    host.refuse = false;
    await router.ready(id);
    await waitFor(sent(outbox, id));
    expect(engineCalls(host).map((c) => c.method)).toEqual(["sessions.respondPermission"]);
  });

  it("still stops the sub-agents there with a Stop whose turn is over, on a host that lists them, and says so once it goes", async () => {
    const host = new FakeHost();
    host.protocol = 3;
    const { id, outbox, emitted, local } = setup(host, "running");
    await router.ready(id);
    host.refuse = true;
    host.clients[0]!.close();
    await router.interrupt(id);
    await waitFor(() => messages(emitted).at(-1) === "Could not reach Lab box to stop the turn. Realm will stop it when Lab box is back.");
    local.session = { ...local.session, status: "idle" };
    host.refuse = false;
    await router.ready(id);
    await waitFor(sent(outbox, id));
    expect(engineCalls(host).map((c) => c.params)).toEqual([expect.objectContaining({ id: "remote-1", subAgents: "only" })]);
    expect(engineCalls(host)[0]!.params.local).toBeUndefined();
    expect(messages(emitted).at(-1)).toBe("Lab box is back, and Realm stopped its sub-agents.");

    // A Stop for a turn still running stops it and its sub-agents, and one that went at once says nothing more.
    local.session = { ...local.session, status: "running" };
    const said = emitted.length;
    await router.interrupt(id);
    await waitFor(sent(outbox, id));
    expect(engineCalls(host).at(-1)!.params).toMatchObject({ subAgents: "too" });
    await new Promise((r) => setTimeout(r, 60));
    expect(emitted.length).toBe(said);
  });

  it("sends Stop all as a Stop for the sub-agents alone while the lead's turn runs, and nothing to a host that cannot", async () => {
    const host = new FakeHost();
    host.protocol = 3;
    const { id, outbox } = setup(host, "running");
    await router.ready(id);
    await router.interrupt(id, "only");
    await waitFor(sent(outbox, id));
    expect(engineCalls(host).map((c) => c.params)).toEqual([expect.objectContaining({ id: "remote-1", subAgents: "only", subAgentsOlderThanMs: expect.any(Number) })]);

    host.protocol = 1;
    host.clients[0]!.close();
    await router.ready(id);
    await router.interrupt(id, "only");
    await waitFor(sent(outbox, id));
    expect(engineCalls(host)).toHaveLength(1);
  });

  it("keeps the note a held Stop was waiting with, so a restarted Mac still says when it went", async () => {
    const host = new FakeHost();
    host.protocol = 3;
    const { id, outbox, emitted } = setup(host);
    await router.ready(id);
    host.refuse = true;
    host.clients[0]!.close();
    await router.interrupt(id);
    await waitFor(() => messages(emitted).at(-1) === "Could not reach Lab box to stop its sub-agents. Realm will stop them when Lab box is back.");
    expect((outbox.first(id)!.params.local as { told?: boolean }).told).toBe(true);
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

  describe("letting a link go", () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    it("closes the link once the turn has ended and nothing is held, and keeps it while the turn runs", async () => {
      const host = new FakeHost();
      const { id, outbox } = setup(host, "idle", { idleLinkMs: 40 });
      await router.send(id, "hello", [], "auto");
      await waitFor(sent(outbox, id));
      host.broadcast(host.recordEvent(sessionEvent("status", { status: "running" })));
      await sleep(200);
      expect(host.clients).toHaveLength(1);

      host.broadcast(host.recordEvent(sessionEvent("status", { status: "idle" })));
      await waitFor(() => host.clients.length === 0);
      // Nothing dials it again on its own.
      await sleep(200);
      expect(host.dials).toBe(1);
    });

    it("keeps the link while a permission card waits on the person", async () => {
      const host = new FakeHost();
      const { id } = setup(host, "waiting_permission", { idleLinkMs: 40 });
      await router.ready(id);
      await sleep(200);
      expect(host.clients).toHaveLength(1);
    });

    it("keeps the link while the agent there has a background job running, and lets it go once the job ends", async () => {
      const host = new FakeHost();
      const { id, outbox } = setup(host, "idle", { idleLinkMs: 40 });
      await router.send(id, "run the tests in the background", [], "auto");
      await waitFor(sent(outbox, id));
      host.holding = ["remote-1"];
      await sleep(250);
      expect(host.clients).toHaveLength(1);

      // The job ends, and the turn it starts by itself waits on a permission card: still held.
      host.broadcast(host.recordEvent(sessionEvent("status", { status: "waiting_permission" })));
      host.holding = [];
      await sleep(250);
      expect(host.clients).toHaveLength(1);

      host.broadcast(host.recordEvent(sessionEvent("status", { status: "idle" })));
      await waitFor(() => host.clients.length === 0);
      expect(host.dials).toBe(1);
    });

    it("shows the card of a background job that ends after more than a minute idle, on the link it kept", async () => {
      vi.useFakeTimers();
      try {
        const host = new FakeHost();
        const { id, outbox, emitted, local } = setup(host);
        await router.send(id, "run the tests in the background", [], "auto");
        await vi.advanceTimersByTimeAsync(100);
        expect(outbox.first(id)).toBeNull();
        host.holding = ["remote-1"];
        // The turn has ended, and the job runs on past three of the router's one-minute waits.
        await vi.advanceTimersByTimeAsync(3 * 60_000 + 5_000);
        expect(host.clients).toHaveLength(1);

        host.holding = [];
        host.broadcast(host.recordEvent(sessionEvent("status", { status: "waiting_permission" })));
        host.broadcast(host.recordEvent(sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "rm -rf dist" }, title: "Allow Bash?", suggestions: [] })));
        await vi.advanceTimersByTimeAsync(0);
        expect(emitted.filter((e) => e.type === "permission_request")).toHaveLength(1);
        expect(local.session.status).toBe("waiting_permission");
        expect(host.dials).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the link to a host that does not know sessions.holding, as it did before", async () => {
      const host = new FakeHost();
      host.refuseMethod = "sessions.holding";
      const { id } = setup(host, "idle", { idleLinkMs: 30 });
      await router.ready(id);
      await sleep(200);
      expect(host.clients).toHaveLength(1);
    });

    it("keeps the link while the session is being made there, longer than the wait", async () => {
      const host = new FakeHost();
      let made!: () => void;
      host.creating = new Promise((r) => { made = r; });
      const { id } = setup(host, "idle", { idleLinkMs: 30 });
      const row = router.ready(id);
      await sleep(150);
      expect(host.clients).toHaveLength(1);
      made();
      expect((await row).remoteSessionId).toBe("remote-1");
      await waitFor(() => host.clients.length === 0);
      expect(host.dials).toBe(1);
    });

    it("keeps the link while a held call waits to go, and closes it once it has gone", async () => {
      const host = new FakeHost();
      let open!: () => void;
      host.putting = new Promise((r) => { open = r; });
      const home = tempDir("realm-router-file-");
      const file = join(home, "a.txt");
      writeFileSync(file, "hi");
      const { id, outbox } = setup(host, "idle", { idleLinkMs: 40 });
      await router.send(id, "with a file", [{ path: file, mime: "text/plain" }], "auto");
      await sleep(200);
      expect(host.clients).toHaveLength(1);
      expect(outbox.first(id)).not.toBeNull();
      open();
      await waitFor(sent(outbox, id));
      await waitFor(() => host.clients.length === 0);
    });

    it("keeps the link while a call to an older host is going, which is out of the outbox by then", async () => {
      const host = new FakeHost();
      host.protocol = 1;
      let answer!: () => void;
      host.sending = new Promise((r) => { answer = r; });
      const { id, outbox, emitted } = setup(host, "idle", { idleLinkMs: 30 });
      await router.send(id, "hello", [], "auto");
      await waitFor(() => engineCalls(host).some((c) => c.method === "sessions.send"));
      expect(outbox.first(id)).toBeNull();
      await sleep(150);
      answer();
      await waitFor(() => host.clients.length === 0);
      expect(messages(emitted).filter((m) => m?.startsWith("May not have sent"))).toEqual([]);
    });

    it("waits again from each use of an open link", async () => {
      const host = new FakeHost();
      const { id } = setup(host, "idle", { idleLinkMs: 300 });
      await router.ready(id);
      await sleep(200);
      await router.ready(id);
      await sleep(200);
      expect(host.clients).toHaveLength(1);
      await waitFor(() => host.clients.length === 0);
      expect(host.dials).toBe(1);
    });

    it("keeps the link while a call such as projects is on it, longer than the wait", async () => {
      const host = new FakeHost();
      host.projects = { s1: [{ id: "p1", name: "web", rootPath: "/home/realm/web" }] };
      let answer!: () => void;
      host.listing = new Promise((r) => { answer = r; });
      setup(host, "idle", { idleLinkMs: 30 });
      const projects = router.projects("h1");
      await sleep(150);
      answer();
      expect(await projects).toEqual([{ id: "p1", name: "web", path: "/home/realm/web", environmentId: null }]);
      await waitFor(() => host.clients.length === 0);
    });

    it("keeps the link while it reads how a sub-agent ended, after the turn that ended it", async () => {
      const host = new FakeHost();
      host.protocol = 3;
      let answer!: () => void;
      host.readingChild = new Promise((r) => { answer = r; });
      const relayed: { id: string; outcome: string | null }[] = [];
      let child: Session | null = null;
      const { id, store } = setup(host, "idle", { idleLinkMs: 30, children: () => (child ? [child] : []), relay: (sid, c) => relayed.push({ id: sid, outcome: c.outcome }) });
      await router.ready(id);
      const lead = new SessionsStore(db).get(id)!;
      child = new SessionsStore(db).create({ spaceId: lead.spaceId, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId: lead.environmentId, title: "Child", host: "h1" });
      store.insert({ sessionId: child.id, hostId: "h1", remoteSpaceId: "remote-space", remoteSessionId: "remote-child" });

      // Every turn there has ended, so only the read keeps the link past the wait.
      host.announce("delegation.changed", { sessionId: "remote-1", running: [], childId: "remote-child" });
      await sleep(150);
      expect(host.clients).toHaveLength(1);
      answer();
      await waitFor(() => relayed.length === 1);
      expect(relayed).toEqual([{ id: child.id, outcome: "done" }]);
      await waitFor(() => host.clients.length === 0);
    });

    it("sends a message held just as the link closes once, on a link dialled again, after catching up", async () => {
      const host = new FakeHost();
      let sendNow = false;
      let local: { id: string } | null = null;
      const { id, outbox, emitted } = setup(host, "idle", {
        idleLinkMs: 30,
        log: (line) => {
          // The send lands in the same tick the router decides to close the link.
          if (sendNow && line.includes("link closed")) { sendNow = false; void router.send(local!.id, "right after", [], "auto"); }
        },
      });
      local = { id };
      await router.send(id, "first", [], "auto");
      await waitFor(sent(outbox, id));
      host.record("error", "said while no link was open");
      sendNow = true;
      await waitFor(() => host.dials === 2);
      await waitFor(sent(outbox, id));
      expect(engineCalls(host).filter((c) => c.method === "sessions.send").map((c) => c.params.text)).toEqual(["first", "right after"]);
      expect(messages(emitted)).toContain("said while no link was open");
      await waitFor(() => host.clients.length === 0);
    });
  });

  describe("a message said in voice mode", () => {
    const noted = (emitted: SessionEvent[]) => messages(emitted).filter((m) => m?.includes("not told you spoke"));

    it("goes to a computer that knows the mark with it, and nothing is said", async () => {
      const host = new FakeHost();
      const { id, outbox, emitted } = setup(host);
      await router.send(id, "what changed", [], "auto", undefined, true);
      await waitFor(sent(outbox, id));
      expect(engineCalls(host)[0]!.params).toMatchObject({ text: "what changed", spoken: true });
      expect(noted(emitted)).toEqual([]);
    });

    it("goes to an older computer without the mark, and the transcript says once how to fix it", async () => {
      const host = new FakeHost();
      host.features = undefined;
      const { id, outbox, emitted } = setup(host);
      await router.send(id, "what changed", [], "auto", undefined, true);
      await router.send(id, "and why", [], "auto", undefined, true);
      await router.send(id, "typed", [], "auto");
      await waitFor(sent(outbox, id));
      expect(engineCalls(host).map((c) => c.params.text)).toEqual(["what changed", "and why", "typed"]);
      for (const c of engineCalls(host)) expect(c.params).not.toHaveProperty("spoken");
      expect(noted(emitted)).toEqual(["Realm on Lab box is older, so its agent is not told you spoke or that its reply is read aloud. Update Realm on Lab box to fix that."]);
    });

    it("never says so for typed words, even to an older computer", async () => {
      const host = new FakeHost();
      host.features = ["something-else"];
      const { id, outbox, emitted } = setup(host);
      await router.send(id, "typed", [], "auto");
      await waitFor(sent(outbox, id));
      expect(noted(emitted)).toEqual([]);
    });

    it("is listed as spoken while it waits for a computer that cannot be reached", async () => {
      const host = new FakeHost();
      host.refuse = true;
      const { id } = setup(host, "idle", { stopped: async () => false });
      await router.send(id, "said", [], "auto", undefined, true);
      await router.send(id, "typed", [], "auto");
      await new Promise((r) => setTimeout(r, 50));
      expect(router.heldOf(id)?.sends.map(({ text, spoken }) => ({ text, spoken }))).toEqual([{ text: "said", spoken: true }, { text: "typed", spoken: undefined }]);
    });
  });

  describe("signIn", () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const size = { cols: 100, rows: 30 };

    it("starts only the sign-in command, in a space named for the local one", async () => {
      const host = new FakeHost();
      setup(host);
      await router.signIn("h1", "local-space", "claude", size);
      const create = host.calls.find((c) => c.method === "terminals.create");
      expect(create!.params).toEqual({ spaceId: "remote-space", ...size, command: signInCommand("claude") });
    });

    it("refuses anything but a sign-in it knows, before dialling", async () => {
      const host = new FakeHost();
      setup(host);
      await expect(router.signIn("h1", "local-space", "rm -rf ~" as never, size)).rejects.toThrow();
      expect(host.dials).toBe(0);
      expect(host.calls.some((c) => c.method === "terminals.create")).toBe(false);
    });

    it("keeps the link while the sign-in runs, and lets it go once the pane closes", async () => {
      const host = new FakeHost();
      setup(host, "idle", { idleLinkMs: 30 });
      const term = await router.signIn("h1", "local-space", "codex", size);
      await sleep(150);
      expect(host.clients).toHaveLength(1);
      term.kill();
      await waitFor(() => host.clients.length === 0);
      expect(host.calls.at(-1)).toMatchObject({ method: "terminals.close", params: { terminalId: "far-term" } });
    });

    it("ends the pane with a plain line when the link drops, and writes none of the sign-in to the log", async () => {
      const host = new FakeHost();
      const log: string[] = [];
      setup(host, "idle", { log: (line) => log.push(line) });
      const term = await router.signIn("h1", "local-space", "claude", size);
      const out: string[] = [];
      const exits: number[] = [];
      term.onData((d) => out.push(d));
      term.onExit((e) => exits.push(e.exitCode));
      host.announce("terminal.data", { terminalId: "far-term", data: "Paste this code: SECRET-CODE-42" });
      host.clients[0]!.close();
      await waitFor(() => exits.length === 1);
      expect(out.join("")).toBe(`Paste this code: SECRET-CODE-42${droppedLine("Lab box")}`);
      expect(log.join("\n")).not.toContain("SECRET-CODE-42");
    });
  });
});
