import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeAdapter } from "@realm/adapters";
import type { QueuedPrompt } from "@realm/contracts";
import { sweepTempAttachments, tempAttachmentDir } from "@realm/contracts/src/temp-attachments";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, type App } from "../app";
import { CheckpointService } from "../checkpoints/service";
import { waitFor } from "../test-utils";
import type { SendMessage } from "./service";

/** The queue across a restart: what other agents sent goes out, what the person queued waits for them. */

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
const hears = () => new Hears({ script: ["go", "again"].map((on) => (
  { on, emit: [{ kind: "tool" as const, name: "Bash", input: { command: on }, needsPermission: true, result: "x" }] })) });

async function start(home: string) {
  if (app) { const was = app; app = undefined; await was.close(); }
  const fake = hears();
  app = await createApp({ home, port: 0, adapters: { fake } });
  return { server: app, fake };
}

async function boot() {
  const home = tempDir("realm-queue-restart-");
  const { server, fake } = await start(home);
  const profile = await server.rpc.call("profiles.create", { name: "Work" }) as { id: string };
  const space = await server.rpc.call("spaces.create", { profileId: profile.id, name: "Work" }) as { id: string };
  const { session } = await server.rpc.call("sessions.create", { spaceId: space.id, agentKind: "fake" }) as { session: { id: string } };
  await server.rpc.call("sessions.send", { id: session.id, text: "go" });
  await waitFor(() => server.sessions.get(session.id).status === "waiting_permission");
  return { home, server, fake, id: session.id };
}

const cto = { sessionId: "s-cto", title: "@cto", teammateId: "t-cto" };
const design = { sessionId: "s-design", title: "@design", teammateId: "t-design" };
const fromAgent = (server: App, id: string, from: typeof cto, words: string, extra: Partial<SendMessage> = {}) =>
  server.sessions.send(id, { text: `From ${from.title}: ${words}`, attachments: [], from, ...extra }, "queue");
const mine = (server: App, id: string, text: string) => server.rpc.call("sessions.send", { id, text, delivery: "queue" });
const queued = async (server: App, id: string) => (await server.rpc.call("sessions.queued", { id }) as { queued: QueuedPrompt[] }).queued;
const said = (server: App, id: string) => server.sessions.events(id, 0, 500).flatMap(({ event: e }) => (e.type === "user_message" ? [e.payload.text] : []));
const rows = (server: App) => (server.db.prepare("SELECT count(*) AS n FROM queued_messages").get() as { n: number }).n;
const idle = (server: App, id: string) => waitFor(() => server.sessions.get(id).status === "idle");

describe("after a restart", () => {
  it("other agents' messages go out by themselves in one turn, and the person's wait for them", async () => {
    // THE MUTANTS: a queue kept only in memory; one that sends the person's words too.
    const { home, server, id } = await boot();
    await fromAgent(server, id, cto, "the build is green");
    await fromAgent(server, id, design, "the icon is ready");
    await mine(server, id, "then ship it");

    const { server: next, fake } = await start(home);
    await waitFor(() => fake.sent.length === 1);
    expect(fake.sent[0]).toContain("2 messages from other agents");
    await idle(next, id);
    expect(said(next, id)).toEqual(["go", "From @cto: the build is green", "From @design: the icon is ready"]);
    expect(await queued(next, id)).toMatchObject([{ text: "then ship it", restored: true }]);
    expect(rows(next)).toBe(1);

    // It is out of the way of everything that asks what is next.
    expect(next.sessions.queuedFor(id)).toEqual([]);
    expect(next.sessions.idleEngines()).toEqual([id]);
    await next.rpc.call("sessions.send", { id, text: "something new" });
    await waitFor(() => fake.sent.length === 2);
    await idle(next, id);
    expect(fake.sent[1]).toBe("something new");
    expect(await queued(next, id)).toHaveLength(1);
  });

  it("the person's goes when they send it, and is gone when they remove it, for good", async () => {
    const { home, server, id } = await boot();
    await mine(server, id, "one");
    await mine(server, id, "two");
    const { server: next, fake } = await start(home);
    const [one, two] = await queued(next, id);
    await next.rpc.call("sessions.releaseQueued", { id, queuedId: one!.id });
    await waitFor(() => fake.sent.length === 1);
    expect(fake.sent).toEqual(["one"]);
    expect(rows(next)).toBe(1);
    await next.rpc.call("sessions.dequeue", { id, queuedId: two!.id });
    const { server: third } = await start(home);
    expect(await queued(third, id)).toEqual([]);
    expect(said(third, id)).toEqual(["go", "one"]);
  });

  it("keeps the order and an edit made before it, and everything a message carries", async () => {
    // THE MUTANT: save on queueing only, and the edit and the order come back as they were.
    const { home, server, id } = await boot();
    const full: SendMessage = {
      text: "look at @[Button] with @helper", attachments: [{ path: "/tmp/a.png", mime: "image/png" }], byPerson: true, mentions: ["helper"],
      elements: [{ label: "Button" }] as never, mentionRefs: [{ kind: "file", label: "notes.md", path: "/tmp/notes.md" }] as never,
      sessionRefs: [{ sessionId: "s2", title: "Other" }] as never, permissionMode: "plan" as never,
      tabs: { cards: [{ title: "Docs" }], context: "TAB TEXT", images: [{ path: "/tmp/tab.png", mime: "image/png" }] } as never,
    };
    // Straight onto the queue: preparing it would read the panes, which this home does not have.
    (server.sessions as unknown as { enqueue(id: string, msg: SendMessage): void }).enqueue(id, full);
    await mine(server, id, "second");
    await mine(server, id, "third");
    const before = await queued(server, id);
    await server.rpc.call("sessions.editQueued", { id, queuedId: before[1]!.id, text: "second, edited" });
    await server.rpc.call("sessions.moveQueued", { id, queuedId: before[2]!.id, before: before[0]!.id });

    const { server: next } = await start(home);
    expect((await queued(next, id)).map((q) => q.text)).toEqual(["third", full.text, "second, edited"]);
    const back = (next.sessions as unknown as { queued: Map<string, { msg: SendMessage }[]> }).queued.get(id)![1]!.msg;
    expect(back).toMatchObject(full);
  });

  it("does not say a sender is waiting when its wait ended with the server", async () => {
    // THE MUTANT: the row comes back as it was, awaited, with "your final message goes back to it".
    const { home, server, id } = await boot();
    await fromAgent(server, id, cto, "which one?", { awaited: true, note: "\n\n[Realm] @cto is waiting for your answer" });
    const { fake } = await start(home);
    await waitFor(() => fake.sent.length === 1);
    expect(fake.sent[0]).toContain("which one?");
    expect(fake.sent[0]).toContain("no longer waiting");
    expect(fake.sent[0]).not.toContain("@cto is waiting for your answer");
  });

  it("keeps what was queued before the queues came back, after them and once", async () => {
    // THE MUTANTS: a restore that replaces the queue in memory; one that adds the saved message to itself.
    const { server, id } = await boot();
    await mine(server, id, "saved");
    const sessions = server.sessions as unknown as { enqueue(id: string, msg: SendMessage): void };
    sessions.enqueue(id, { text: "Realm's own, never saved", attachments: [] });
    expect(rows(server)).toBe(1);
    server.sessions.restoreQueues();
    expect((await queued(server, id)).map((q) => q.text)).toEqual(["saved", "Realm's own, never saved"]);
  });

  it("does not bring back a goal's turn, which starts again by itself", async () => {
    const { home, server, id } = await boot();
    await server.sessions.send(id, { text: "Continue toward the goal.", attachments: [], goal: "continuation" }, "queue");
    expect(server.sessions.queuedFor(id)).toHaveLength(1);
    const { server: next } = await start(home);
    expect(await queued(next, id)).toEqual([]);
  });
});

describe("a crash between saving a message and delivering it", () => {
  it("sends it after the restart, once", async () => {
    // THE MUTANT: remove the row when the message leaves the queue, before the transcript has it.
    const { server, fake, id } = await boot();
    await fromAgent(server, id, cto, "the build is green");
    // The turn has taken the message and is held at its checkpoint, before anything is recorded.
    const checkpoint = vi.spyOn(CheckpointService.prototype, "captureTurn").mockImplementationOnce(() => new Promise(() => {}));
    const card = server.sessions.events(id, 0, 500).flatMap(({ event: e }) => (e.type === "permission_request" ? [e.payload.requestId] : [])).at(-1);
    await server.rpc.call("sessions.respondPermission", { id, requestId: card, decision: "allow" });
    await waitFor(() => checkpoint.mock.calls.length === 1);
    expect(server.sessions.queuedFor(id)).toEqual([]);
    expect(rows(server)).toBe(1);
    // The disk as a crash here would leave it.
    const crashed = tempDir("realm-queue-crash-");
    server.db.exec(`VACUUM INTO '${join(crashed, "realm.db")}'`);
    expect(fake.sent).toEqual(["go"]);

    const { server: next, fake: heard } = await start(crashed);
    await waitFor(() => heard.sent.length === 1);
    await idle(next, id);
    expect(said(next, id)).toEqual(["go", "From @cto: the build is green"]);
    expect(rows(next)).toBe(0);
    const { server: third, fake: silent } = await start(crashed);
    expect(await queued(third, id)).toEqual([]);
    expect(silent.sent).toEqual([]);
  });

  it("does not send again what a running turn has read", async () => {
    // THE MUTANT: `readFromAgents` records the message and leaves its row.
    const { home, server, id } = await boot();
    await fromAgent(server, id, cto, "the build is green");
    expect(server.sessions.readFromAgents(id)).toHaveLength(1);
    expect(rows(server)).toBe(0);
    const { fake } = await start(home);
    expect(fake.sent).toEqual([]);
  });

  it("keeps a message whose Send now failed", async () => {
    const { home, server, id } = await boot();
    await mine(server, id, "then ship it");
    const { server: next } = await start(home);
    vi.spyOn(CheckpointService.prototype, "captureTurn").mockRejectedValueOnce(new Error("no disk"));
    const [q] = await queued(next, id);
    await expect(next.rpc.call("sessions.releaseQueued", { id, queuedId: q!.id })).rejects.toThrow("no disk");
    expect(await queued(next, id)).toEqual([q]);
  });

  it("puts a message back in the tray when its turn fails before it starts", async () => {
    // THE MUTANT: swallow the failure, as before, and the message is gone from the screen.
    const { server, id } = await boot();
    await mine(server, id, "then ship it");
    vi.spyOn(CheckpointService.prototype, "captureTurn").mockRejectedValueOnce(new Error("no disk"));
    const [q] = await queued(server, id);
    const card = server.sessions.events(id, 0, 500).flatMap(({ event: e }) => (e.type === "permission_request" ? [e.payload.requestId] : [])).at(-1);
    await server.rpc.call("sessions.respondPermission", { id, requestId: card, decision: "allow" });
    await idle(server, id);
    await waitFor(async () => (await queued(server, id)).length === 1);
    expect((await queued(server, id))[0]!.id).toBe(q!.id);
    expect(said(server, id)).toEqual(["go"]);
  });
});

it("a waiting message's pasted file outlives the day the folder keeps one, and only while it waits", async () => {
  const { home, server, id } = await boot();
  const dir = tempAttachmentDir(home);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "0123456789ab-shot.png");
  writeFileSync(path, "x");
  await server.rpc.call("sessions.send", { id, text: "look", attachments: [{ path, mime: "image/png" }], delivery: "queue" });
  const days = (n: number) => Date.now() + n * 24 * 60 * 60 * 1000;
  await waitFor(() => statSync(path).mtimeMs > days(1));
  expect(await sweepTempAttachments(dir, undefined, days(3))).toEqual([]);
  await server.rpc.call("sessions.dequeue", { id, queuedId: (await queued(server, id))[0]!.id });
  await waitFor(() => statSync(path).mtimeMs <= Date.now());
  expect(await sweepTempAttachments(dir, undefined, days(3))).toEqual(["0123456789ab-shot.png"]);
});
