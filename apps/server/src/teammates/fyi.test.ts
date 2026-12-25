import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeAdapter } from "@realm/adapters";
import { teammateUsageWindow, type QueuedPrompt } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { FYI_KEPT_MS } from "../sessions/inbox";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { waitFor } from "../test-utils";

/** `team_message` with `kind: "fyi"`: kept for the teammate's next turn, and never the reason for one. */

let app: App | undefined;
afterEach(async () => { vi.restoreAllMocks(); await app?.close(); app = undefined; });

class Hears extends FakeAdapter {
  readonly sent: string[] = [];
  override start(opts: Parameters<FakeAdapter["start"]>[0]) {
    const h = super.start(opts);
    const send = h.send.bind(h);
    return { ...h, send: (m: Parameters<typeof h.send>[0]) => { this.sent.push(m.text); return send(m); } };
  }
}

async function start(home: string) {
  if (app) { const was = app; app = undefined; await was.close(); }
  const fake = new Hears({ script: [
    { on: "hold", emit: [{ kind: "tool", name: "Bash", input: { command: "x" }, needsPermission: true, result: "x" }] },
    { on: "", emit: [{ kind: "text", text: "Done." }] },
  ] });
  app = await createApp({ home, port: 0, adapters: { fake, claude: fake }, agentRun: { fallbackKind: "fake" } });
  return { server: app, fake };
}

async function boot() {
  const home = tempDir("realm-fyi-");
  const { server, fake } = await start(home);
  const profile = new ProfilesStore(server.db).create({ name: "P", icon: "x", color: "#000" });
  const space = new SpacesStore(server.db, home).create({ profileId: profile.id, name: "Widgets", icon: "folder" });
  const make = (name: string) => server.team.create({ spaceId: space.id, name, brief: `You are ${name}.`, agentKind: "fake" });
  const cto = make("CTO"), design = make("Design"), review = make("Review");
  return { home, server, fake, spaceId: space.id, cto, design, review, chat: design.homeSessionId! };
}

const tell = (server: App, from: { homeSessionId: string | null; spaceId: string }, args: Record<string, unknown>) =>
  server.team.teamMessage({ sessionId: from.homeSessionId!, spaceId: from.spaceId } as never, { to: "design", ...args });
const said = (server: App, id: string) => server.sessions.events(id, 0, 500).flatMap(({ event: e }) => (e.type === "user_message" ? [e.payload] : []));
const queued = async (server: App, id: string) => (await server.rpc.call("sessions.queued", { id }) as { queued: QueuedPrompt[] }).queued;
const settled = (server: App, id: string, turns: number) => waitFor(() => server.sessions.get(id).status === "idle"
  && server.sessions.events(id, 0, 500).filter(({ event: e }) => e.type === "assistant_text").length >= turns);

describe("an fyi", () => {
  it("wakes nobody, and is read at the top of the next turn, folded with the others", async () => {
    const { server, fake, cto, review, design, chat } = await boot();
    const heard = vi.fn();
    server.sessions.onMessage(chat, heard);
    const sent = await tell(server, cto, { message: "#12 merged", kind: "fyi" });
    expect(sent.content[0]).toMatchObject({ text: expect.stringContaining("It wakes nobody.") });
    await tell(server, review, { message: "the freeze is over", kind: "fyi" });
    await new Promise((r) => setTimeout(r, 50));
    expect(fake.sent).toEqual([]);
    expect(heard).not.toHaveBeenCalled();
    expect(server.sessions.queuedFor(chat)).toEqual([]);
    expect(await queued(server, chat)).toMatchObject([{ fyi: true, from: { title: "@cto" } }, { fyi: true, from: { title: "@review" } }]);

    await server.team.message(design.id, "what is next?");
    await settled(server, chat, 1);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatch(/^what is next\?/);
    expect(fake.sent[0]).toContain("2 FYIs were left for you");
    expect(fake.sent[0]).toContain("#12 merged");
    expect(fake.sent[0]).toContain("the freeze is over");
    expect(said(server, chat)).toMatchObject([{ text: "what is next?" }, { joined: true, fyi: true }, { joined: true, fyi: true }]);
    expect(await queued(server, chat)).toEqual([]);
    // THE MUTANT: a row left behind, which the next launch would hand over again.
    expect(server.db.prepare("SELECT count(*) AS n FROM queued_messages").get()).toEqual({ n: 0 });

    const [usage] = await server.team.usage({ spaceId: design.spaceId, id: design.id, ...teammateUsageWindow(1, Date.now()) });
    expect(usage!.wakes).toMatchObject({ person: 1, teammate: 0 });

    await server.team.message(design.id, "and then?");
    await settled(server, chat, 2);
    expect(fake.sent[1]).toBe("and then?");
  });

  it("goes with a turn a teammate started too, and leaves the person's turn the person's", async () => {
    const { server, fake, cto, review, design, chat } = await boot();
    await tell(server, review, { message: "main is green", kind: "fyi" });
    await tell(server, cto, { message: "please look at the icon" });
    await settled(server, chat, 1);
    expect(fake.sent[0]).toContain("main is green");
    expect(server.team.turnOrigin(chat)).toBe("a message from @cto");

    await tell(server, review, { message: "main is red", kind: "fyi" });
    await server.team.message(design.id, "hold");
    await waitFor(() => server.sessions.get(chat).status === "waiting_permission");
    expect(fake.sent[1]).toContain("main is red");
    expect(server.sessions.personStartedTurn(chat)).toBe(true);
  });

  it("does not go out on its own when the turn it came during ends", async () => {
    const { server, fake, cto, design, chat } = await boot();
    await server.team.message(design.id, "hold");
    await waitFor(() => server.sessions.get(chat).status === "waiting_permission");
    await tell(server, cto, { message: "#12 merged", kind: "fyi" });
    const ask = server.sessions.events(chat, 0, 500).flatMap(({ event: e }) => (e.type === "permission_request" ? [e.payload.requestId] : []))[0]!;
    await server.rpc.call("sessions.respondPermission", { id: chat, requestId: ask, decision: "allow" });
    await waitFor(() => server.sessions.get(chat).status === "idle");
    await new Promise((r) => setTimeout(r, 50));
    expect(fake.sent).toEqual(["hold"]);
    expect(await queued(server, chat)).toHaveLength(1);
  });

  it("is still waiting after a restart, and goes when the person sends it", async () => {
    const { home, server, cto, chat } = await boot();
    await tell(server, cto, { message: "#12 merged", kind: "fyi" });
    const { server: next, fake } = await start(home);
    await new Promise((r) => setTimeout(r, 50));
    expect(fake.sent).toEqual([]);
    const [left] = await queued(next, chat);
    expect(left).toMatchObject({ fyi: true, text: "From @cto: #12 merged" });
    await next.rpc.call("sessions.releaseQueued", { id: chat, queuedId: left!.id });
    await settled(next, chat, 1);
    expect(fake.sent[0]).toContain("#12 merged");
    expect(await queued(next, chat)).toEqual([]);
    // A turn of its own now, so it is @cto's.
    expect(said(next, chat)[0]).not.toHaveProperty("fyi");
    expect(next.team.turnOrigin(chat)).toBe("a message from @cto");
    expect(next.db.prepare("SELECT count(*) AS n FROM queued_messages").get()).toEqual({ n: 0 });
  });

  it("more than a day old is dropped to a count", async () => {
    const { server, fake, cto, design, chat } = await boot();
    await tell(server, cto, { message: "old news", kind: "fyi" });
    const later = Date.now() + FYI_KEPT_MS + 1_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await server.team.message(design.id, "hello");
    vi.restoreAllMocks();
    await settled(server, chat, 1);
    expect(fake.sent[0]).toContain("1 older FYI was dropped unread");
    expect(fake.sent[0]).not.toContain("old news");
    expect(await queued(server, chat)).toEqual([]);
  });

  it("cannot be waited on", async () => {
    const { server, cto, chat } = await boot();
    const r = await tell(server, cto, { message: "x", kind: "fyi", wait: true });
    expect(r.isError).toBe(true);
    expect(await queued(server, chat)).toEqual([]);
  });
});
