import { describe, expect, it, afterEach } from "vitest";
import WebSocket from "ws";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { createApp, type App } from "../app";
import { MID_TURN_MODE_KEY } from "@realm/contracts";
import { waitFor } from "../test-utils";

let app: App;
afterEach(async () => { await app?.close(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>(); const events: Any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} (#${id}) timed out`)); }, 5000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const userMessages = (sessionId: string) => events
    .filter((e) => e.event === "session.event" && e.payload.sessionId === sessionId && e.payload.event.type === "user_message")
    .map((e) => e.payload.event.payload.text as string);
  const eventTypes = (sessionId: string) => events.filter((e) => e.event === "session.event" && e.payload.sessionId === sessionId).map((e) => e.payload.event.type as string);
  const queues = (sessionId: string) => events.filter((e) => e.event === "session.queue" && e.payload.sessionId === sessionId).map((e) => e.payload.queued as { id: string; text: string }[]);
  return { call, events, eventTypes, userMessages, queues, close: () => ws.close() };
}

/* One tool call that asks for permission, which is what holds a turn open with no timer in the test:
 * the session sits in `waiting_permission` until the card is answered, and that is a turn in flight.
 *
 * Every message the suite sends gets its own held turn, drained ones included — that is what makes
 * "one message per settle" observable. A script entry the fake cannot match falls through to an
 * instant echo, which would settle on its own and drain the whole queue in one pass. */
const holdsEveryTurn = () => new FakeAdapter({
  script: ["go", "first", "second", "look", "later"].map((on) => ({
    on, emit: [{ kind: "tool" as const, name: "Bash", input: { command: on }, needsPermission: true, result: "x" }],
  })),
});

async function boot(fake = holdsEveryTurn()) {
  const home = tempDir("realm-");
  app = await createApp({ home, port: 0, adapters: { fake } });
  const c = await client(app.port);
  const p = (await c.call("profiles.create", { name: "W" })).result;
  const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
  const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
  return { c, sp, session };
}

/** Start the turn and wait until it is parked on its permission card. */
async function holdTurn(c: Awaited<ReturnType<typeof client>>, id: string) {
  await c.call("sessions.send", { id, text: "go" });
  await waitFor(() => c.eventTypes(id).includes("permission_request"));
}

/** Answer the newest card, which lets the turn holding on it run to its settle. */
async function releaseTurn(c: Awaited<ReturnType<typeof client>>, id: string) {
  const cards = c.events.filter((e) => e.event === "session.event" && e.payload.sessionId === id && e.payload.event.type === "permission_request");
  const req = cards[cards.length - 1]!.payload.event.payload.requestId;
  await c.call("sessions.respondPermission", { id, requestId: req, decision: "allow" });
}

describe("mid-turn prompts", () => {

  it("drains one queued message per settle, oldest first", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });

    await releaseTurn(c, session.id);

    // The settle releases exactly one. The second stays queued behind the turn the first just started.
    await waitFor(() => c.userMessages(session.id).includes("first"));
    expect(c.userMessages(session.id)).toEqual(["go", "first"]);
    const { queued } = (await c.call("sessions.queued", { id: session.id })).result;
    expect(queued.map((q: { text: string }) => q.text)).toEqual(["second"]);
  });

  it("parks the queue when the user stops the turn, rather than starting a fresh one", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "queued" });

    await c.call("sessions.interrupt", { id: session.id });
    await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));

    // Stop has to mean stop: the settle it produced must not release the queue.
    expect(c.userMessages(session.id)).toEqual(["go"]);
    const { queued } = (await c.call("sessions.queued", { id: session.id })).result;
    expect(queued.map((q: { text: string }) => q.text)).toEqual(["queued"]);
    // Another computer's Realm keeps its link while a message waits here, so the queue stays in view.
    expect((await c.call("sessions.holding", { ids: [session.id] })).result.ids).toEqual([session.id]);
    await c.call("sessions.dequeue", { id: session.id, queuedId: queued[0].id });
    expect((await c.call("sessions.holding", { ids: [session.id] })).result.ids).toEqual([]);
  });

  it("names the session to another computer's Realm while its delegated agents have not reported back", async () => {
    const { c, session } = await boot();
    const deferred = (app.sessions as unknown as { d: { deferred: { register(leadId: string, members: { childId: string; title: string; startedAt: number }[], full: boolean): string } } }).d.deferred;
    expect((await c.call("sessions.holding", { ids: [session.id] })).result.ids).toEqual([]);
    // When they finish, their reports start a turn here by themselves.
    deferred.register(session.id, [{ childId: "child-1", title: "Check the tests", startedAt: Date.now() }], false);
    expect((await c.call("sessions.holding", { ids: [session.id] })).result.ids).toEqual([session.id]);
  });

  /* Stop then Enter, faster than the stopped turn settles: the turn is still unwinding, so the new
   * message is queued. What was queued before the Stop stays parked. */
  it("sends a message typed after Stop once the stopped turn settles", async () => {
    class LateSettle extends FakeAdapter {
      override start(opts: Parameters<FakeAdapter["start"]>[0]) {
        const h = super.start(opts);
        return { ...h, interrupt: async () => { setTimeout(() => void h.interrupt(), 50); } };
      }
    }
    const { c, session } = await boot(new LateSettle({
      script: ["go", "typed"].map((on) => ({ on, emit: [{ kind: "tool" as const, name: "Bash", input: { command: on }, needsPermission: true, result: "x" }] })),
    }));
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "queued before" });

    await c.call("sessions.interrupt", { id: session.id });
    await c.call("sessions.send", { id: session.id, text: "typed after" });

    await waitFor(() => c.userMessages(session.id).includes("typed after"));
    expect(c.userMessages(session.id)).toEqual(["go", "typed after"]);
    const { queued } = (await c.call("sessions.queued", { id: session.id })).result;
    expect(queued.map((q: { text: string }) => q.text)).toEqual(["queued before"]);
  });

  it("sends straight through when the setting says steer", async () => {
    const { c, session } = await boot();
    await c.call("settings.set", { key: MID_TURN_MODE_KEY, value: "steer" });
    await holdTurn(c, session.id);

    await c.call("sessions.send", { id: session.id, text: "actually stop and do this" });

    await waitFor(() => c.userMessages(session.id).includes("actually stop and do this"));
    expect((await c.call("sessions.queued", { id: session.id })).result.queued).toEqual([]);
  });

  it("steers on request even while the setting says queue", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);

    await c.call("sessions.send", { id: session.id, text: "now", delivery: "steer" });

    await waitFor(() => c.userMessages(session.id).includes("now"));
  });

  /* Claude's interrupt resolves on the control response, and the cancelled turn settles after it. A
   * steer that sent on the acknowledgement landed its message inside the turn still unwinding, and
   * the late settle left the session idle with the message unanswered — "Send now" read as Stop. */
  it("sends a released message only once the interrupted turn has settled", async () => {
    class LateSettle extends FakeAdapter {
      override start(opts: Parameters<FakeAdapter["start"]>[0]) {
        const h = super.start(opts);
        return { ...h, interrupt: async () => { setTimeout(() => void h.interrupt(), 50); } };
      }
    }
    const { c, session } = await boot(new LateSettle({ script: [{ on: "go", emit: [{ kind: "tool", name: "Bash", input: { command: "go" }, needsPermission: true, result: "x" }] }] }));
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "queued" });
    const { queued } = (await c.call("sessions.queued", { id: session.id })).result;

    await c.call("sessions.releaseQueued", { id: session.id, queuedId: queued[0].id });

    await waitFor(() => c.userMessages(session.id).includes("queued"));
    const mine = c.events.filter((e) => e.event === "session.event" && e.payload.sessionId === session.id).map((e) => e.payload.event);
    const stopped = mine.findIndex((e) => e.type === "status" && e.payload.interrupted === true);
    const sent = mine.findIndex((e) => e.type === "user_message" && e.payload.text === "queued");
    expect(stopped).toBeGreaterThanOrEqual(0);
    expect(sent).toBeGreaterThan(stopped);
  });

  it("queues on request even while the setting says steer", async () => {
    const { c, session } = await boot();
    await c.call("settings.set", { key: MID_TURN_MODE_KEY, value: "steer" });
    await holdTurn(c, session.id);

    await c.call("sessions.send", { id: session.id, text: "later", delivery: "queue" });

    expect(c.userMessages(session.id)).toEqual(["go"]);
    expect((await c.call("sessions.queued", { id: session.id })).result.queued.map((q: { text: string }) => q.text)).toEqual(["later"]);
  });

  it("sends immediately when no turn is in flight, whatever the setting says", async () => {
    const { c, session } = await boot();
    await c.call("settings.set", { key: MID_TURN_MODE_KEY, value: "queue" });

    await c.call("sessions.send", { id: session.id, text: "straight through" });

    await waitFor(() => c.userMessages(session.id).includes("straight through"));
    expect((await c.call("sessions.queued", { id: session.id })).result.queued).toEqual([]);
  });

  it("drops a queued message on dequeue and leaves the rest in order", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    const { queued } = (await c.call("sessions.queued", { id: session.id })).result;

    await c.call("sessions.dequeue", { id: session.id, queuedId: queued[0].id });

    expect((await c.call("sessions.queued", { id: session.id })).result.queued.map((q: { text: string }) => q.text)).toEqual(["second"]);
  });

  it("treats a dequeue of an id the queue no longer holds as a no-op", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "queued" });

    const res = await c.call("sessions.dequeue", { id: session.id, queuedId: "gone" });

    expect(res.result).toEqual({ ok: true });
    expect((await c.call("sessions.queued", { id: session.id })).result.queued).toHaveLength(1);
  });

  it("broadcasts the whole queue on every change", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);

    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    await waitFor(() => c.queues(session.id).length >= 2);

    expect(c.queues(session.id).map((q) => q.map((p) => p.text))).toEqual([["first"], ["first", "second"]]);
  });

  it("keeps a queued message's attachments", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);

    await c.call("sessions.send", { id: session.id, text: "look", attachments: [{ path: "/tmp/shot.png", mime: "image/png" }] });

    const { queued } = (await c.call("sessions.queued", { id: session.id })).result;
    expect(queued[0].attachments).toEqual([{ path: "/tmp/shot.png", mime: "image/png" }]);
  });
});

describe("editing a queued message", () => {
  const texts = (q: { text: string }[]) => q.map((x) => x.text);
  const queued = async (c: Awaited<ReturnType<typeof client>>, id: string) => (await c.call("sessions.queued", { id })).result.queued as { id: string; text: string; held: boolean }[];

  it("replaces the text and keeps the message's place", async () => {
    // THE MUTANT: an edit as remove-and-re-enqueue, which sends the corrected message last.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    const [a] = await queued(c, session.id);

    expect((await c.call("sessions.editQueued", { id: session.id, queuedId: a!.id, text: "first, edited" })).result).toEqual({ edited: true });

    expect(texts(await queued(c, session.id))).toEqual(["first, edited", "second"]);
    await releaseTurn(c, session.id);
    await waitFor(() => c.userMessages(session.id).length === 2);
    expect(c.userMessages(session.id)).toEqual(["go", "first, edited"]);
  });

  it("answers edited:false for a message that already went out, and sends nothing twice", async () => {
    // THE MUTANT: an edit of a gone id that re-sends it, or re-queues it.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    const [a] = await queued(c, session.id);
    await releaseTurn(c, session.id);
    await waitFor(() => c.userMessages(session.id).includes("first"));

    expect((await c.call("sessions.editQueued", { id: session.id, queuedId: a!.id, text: "too late" })).result).toEqual({ edited: false });

    await new Promise((r) => setTimeout(r, 50));
    expect(c.userMessages(session.id)).toEqual(["go", "first"]);
    expect(await queued(c, session.id)).toEqual([]);
  });

  it("does not drain a held head at the settle, and letting go drains it", async () => {
    // THE MUTANTS: a drain that ignores the hold (the old text goes out mid-edit), and a let-go that
    // never pays the drain the settle owed (the message sits until something else settles).
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    const [a] = await queued(c, session.id);
    expect((await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true })).result).toEqual({ ok: true, held: true });

    await releaseTurn(c, session.id);
    await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));
    await new Promise((r) => setTimeout(r, 50));
    expect(c.userMessages(session.id)).toEqual(["go"]);

    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: false });
    await waitFor(() => c.userMessages(session.id).includes("first"));
  });

  it("saving the edit of a held head lets go and sends the edited text", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    const [a] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });
    await releaseTurn(c, session.id);
    await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));

    await c.call("sessions.editQueued", { id: session.id, queuedId: a!.id, text: "later" });

    await waitFor(() => c.userMessages(session.id).includes("later"));
    expect(c.userMessages(session.id)).toEqual(["go", "later"]);
  });

  it("letting go after the user's Stop starts no turn", async () => {
    // THE MUTANT: a let-go that drains whenever the session is idle — the Stop button undone by an edit.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    const [a] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });

    await c.call("sessions.interrupt", { id: session.id });
    await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: false });

    await new Promise((r) => setTimeout(r, 80));
    expect(c.userMessages(session.id)).toEqual(["go"]);
    expect(texts(await queued(c, session.id))).toEqual(["first"]);
  });

  it("a held head blocks the messages behind it", async () => {
    // THE MUTANT: a drain that skips the held message and sends the next one in its place.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    const [a] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });

    await releaseTurn(c, session.id);
    await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));
    await new Promise((r) => setTimeout(r, 50));

    expect(c.userMessages(session.id)).toEqual(["go"]);
    expect(texts(await queued(c, session.id))).toEqual(["first", "second"]);
  });

  it("a goal stands down behind a held message, and the edit goes next", async () => {
    // THE MUTANT: a settle that counts only what the drain actually sends — a held head is not sent,
    // and the goal would slip its continuation in ahead of the message the user is still editing.
    const { c, session } = await boot();
    await c.call("goals.start", { sessionId: session.id, objective: "go", tokenBudget: null });
    await waitFor(() => c.eventTypes(session.id).includes("permission_request"));
    await c.call("sessions.send", { id: session.id, text: "first" });
    const [a] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });

    await releaseTurn(c, session.id);
    await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));
    await new Promise((r) => setTimeout(r, 80));
    expect(c.userMessages(session.id)).toHaveLength(1);

    await c.call("sessions.editQueued", { id: session.id, queuedId: a!.id, text: "later" });
    await waitFor(() => c.userMessages(session.id).includes("later"));
    expect(c.userMessages(session.id)).toHaveLength(2);
  });

  it("lets go of a hold nobody came back to", async () => {
    // THE MUTANT: a hold with no timer — a window closed mid-edit strands the queue for good.
    const { c, session } = await boot();
    app.sessions.queueHoldTtlMs = 60;
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    const [a] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });
    await releaseTurn(c, session.id);

    await waitFor(() => c.userMessages(session.id).includes("first"));
    expect(await queued(c, session.id)).toEqual([]);
  });

  it("drops an element chip whose token the edit took out", async () => {
    // THE MUTANT: the edit keeping the old `elements` — the agent handed a picked element the message
    // no longer mentions.
    const element = { ref: 1, url: "https://example.com", title: "Example", rect: { x: 0, y: 0, w: 10, h: 10 }, selector: "#buy", tag: "button", role: "button", name: "Buy", text: "Buy", html: "<button id=buy>Buy</button>" };
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first @[Buy] and @[Cart]", elements: [{ label: "Buy", element }, { label: "Cart", element: { ...element, name: "Cart" } }] });
    const [a] = await queued(c, session.id);

    await c.call("sessions.editQueued", { id: session.id, queuedId: a!.id, text: "first @[Cart] only" });

    expect(app.sessions.queuedFor(session.id)[0]!.msg.elements!.map((e) => e.label)).toEqual(["Cart"]);
  });

  it("refuses an edit to nothing at all", async () => {
    // THE MUTANT: no guard — an empty message queued that the adapter would be handed.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    const [a] = await queued(c, session.id);

    const res = await c.call("sessions.editQueued", { id: session.id, queuedId: a!.id, text: "" });

    expect(res.ok).toBe(false);
    expect(texts(await queued(c, session.id))).toEqual(["first"]);
  });

  it("dequeue and send-now take the hold with them", async () => {
    // THE MUTANT: a hold left behind on an id that is gone, still marked on the next broadcast and
    // still owed a drain.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "plain" });
    // "plain" is no script line of the fake, so it echoes and settles: the steer's new turn is not
    // left parked on a card while the app closes.
    const [a, b] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });
    await c.call("sessions.dequeue", { id: session.id, queuedId: a!.id });
    expect(await queued(c, session.id)).toEqual([expect.objectContaining({ text: "plain", held: false })]);

    await c.call("sessions.holdQueued", { id: session.id, queuedId: b!.id, held: true });
    await c.call("sessions.releaseQueued", { id: session.id, queuedId: b!.id });
    await waitFor(() => c.userMessages(session.id).includes("plain"));
    expect(c.queues(session.id).at(-1)).toEqual([]);
  });

  it("removing a held head that stopped a drain sends the message behind it", async () => {
    // THE MUTANT: a dequeue that leaves the hold and its owed drain behind — the next message sits
    // until some later settle that may never come.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    const [a] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });
    await releaseTurn(c, session.id);
    await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));

    await c.call("sessions.dequeue", { id: session.id, queuedId: a!.id });

    await waitFor(() => c.userMessages(session.id).includes("second"));
    expect(c.userMessages(session.id)).toEqual(["go", "second"]);
  });

  it("marks the held message on the broadcast, and only that one", async () => {
    // THE MUTANT: `held` left off the wire, so no other window can tell the message is being edited.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    const [, b] = await queued(c, session.id);

    await c.call("sessions.holdQueued", { id: session.id, queuedId: b!.id, held: true });

    await waitFor(() => c.queues(session.id).at(-1)?.some((q: Any) => q.held) === true);
    expect(c.queues(session.id).at(-1)!.map((q: Any) => [q.text, q.held])).toEqual([["first", false], ["second", true]]);
  });

  it("answers held:false for a hold on a message that has already gone", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    expect((await c.call("sessions.holdQueued", { id: session.id, queuedId: "gone", held: true })).result).toEqual({ ok: true, held: false });
  });
});

describe("reordering the queue", () => {
  const queued = async (c: Awaited<ReturnType<typeof client>>, id: string) => (await c.call("sessions.queued", { id })).result.queued as { id: string; text: string; held: boolean }[];
  const texts = async (c: Awaited<ReturnType<typeof client>>, id: string) =>
    (await c.call("sessions.queued", { id })).result.queued.map((q: { text: string }) => q.text);

  it("moves a message in front of another, or to the end, and drains in the new order", async () => {
    // THE MUTANT: a move that reorders the broadcast but not what the drain reads — the list says
    // "second" is next and "first" goes anyway.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    await c.call("sessions.send", { id: session.id, text: "look" });
    const [a, b, l] = await queued(c, session.id);

    await c.call("sessions.moveQueued", { id: session.id, queuedId: b!.id, before: a!.id });
    expect(await texts(c, session.id)).toEqual(["second", "first", "look"]);
    await c.call("sessions.moveQueued", { id: session.id, queuedId: b!.id, before: null });
    expect(await texts(c, session.id)).toEqual(["first", "look", "second"]);
    await c.call("sessions.moveQueued", { id: session.id, queuedId: l!.id, before: a!.id });
    expect(c.queues(session.id).at(-1)!.map((q) => q.text)).toEqual(["look", "first", "second"]);

    await releaseTurn(c, session.id);
    await waitFor(() => c.userMessages(session.id).includes("look"));
    expect(c.userMessages(session.id)).toEqual(["go", "look"]);
  });

  it("treats a move of a message, or in front of one, the queue no longer holds as a no-op", async () => {
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    const [a] = await queued(c, session.id);
    const before = c.queues(session.id).length;

    expect((await c.call("sessions.moveQueued", { id: session.id, queuedId: "gone", before: null })).result).toEqual({ ok: true });
    await c.call("sessions.moveQueued", { id: session.id, queuedId: a!.id, before: "gone" });
    await c.call("sessions.moveQueued", { id: session.id, queuedId: a!.id, before: a!.id });

    expect(await texts(c, session.id)).toEqual(["first", "second"]);
    expect(c.queues(session.id)).toHaveLength(before);
  });

  it("moving a message in front of a held head that stopped a drain sends it", async () => {
    // THE MUTANT: a move that leaves the owed drain unpaid — the new head sits behind an edit that
    // is no longer in its way.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    const [a, b] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });
    await releaseTurn(c, session.id);
    await waitFor(() => c.events.some((e) => e.event === "session.status" && e.payload.sessionId === session.id && e.payload.status === "idle"));

    await c.call("sessions.moveQueued", { id: session.id, queuedId: b!.id, before: a!.id });

    await waitFor(() => c.userMessages(session.id).includes("second"));
    expect(c.userMessages(session.id)).toEqual(["go", "second"]);
    expect(c.queues(session.id).at(-1)!.map((q: Any) => [q.text, q.held])).toEqual([["first", true]]);
  });
});

/**
 * A queued message runs on what the session was set to when it was queued, not on whatever the
 * picker says by the time its turn comes. The engine is watched rather than the row, because the
 * row is what the picker writes too: what matters is that the options reach the engine before the
 * message does.
 */
describe("what a queued message runs on", () => {
  /** The fake, with every option change and every message its engines are handed, in order. */
  const watched = () => {
    const fake = holdsEveryTurn();
    const seen: string[] = [];
    const start = fake.start.bind(fake);
    fake.start = (opts) => {
      const h = start(opts);
      return { ...h,
        setOptions: async (o) => { seen.push(`options ${JSON.stringify(o)}`); await h.setOptions(o); },
        send: async (m) => { seen.push(`send ${m.text}`); await h.send(m); } };
    };
    return { fake, seen };
  };
  const queued = async (c: Awaited<ReturnType<typeof client>>, id: string) =>
    (await c.call("sessions.queued", { id })).result.queued as { id: string; text: string; model?: string | null; effort?: string | null; fastMode?: boolean }[];

  it("keeps the model, level and fast mode each message was queued with", async () => {
    // THE MUTANT: an enqueue that keeps only the text and the files.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large", effort: "high", fastMode: true });
    await c.call("sessions.send", { id: session.id, text: "second" });

    expect((await queued(c, session.id)).map(({ text, model, effort, fastMode }) => ({ text, model, effort, fastMode }))).toEqual([
      { text: "first", model: null, effort: null, fastMode: false },
      { text: "second", model: "fake-large", effort: "high", fastMode: true },
    ]);
  });

  it("puts them back on the session before the turn goes out, after the picker moved", async () => {
    // THE MUTANT: a drain that sends on whatever the session is set to now.
    const { fake, seen } = watched();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large", effort: "high" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small", effort: "low" });
    seen.length = 0;

    await releaseTurn(c, session.id);
    await waitFor(() => seen.includes("send first"));

    expect(seen).toEqual([`options ${JSON.stringify({ model: "fake-large", effort: "high" })}`, "send first"]);
    const row = (await c.call("sessions.get", { id: session.id })).result;
    expect([row.model, row.effort]).toEqual(["fake-large", "high"]);
  });

  it("tells the windows, whose picker would otherwise name the model it moved off", async () => {
    // THE MUTANT: the options put back without a broadcast, so the chip says Sonnet over an Opus turn.
    const { c, sp, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small" });
    const changes = () => c.events.filter((e) => e.event === "items.changed" && e.payload.spaceId === sp.id).length;
    const before = changes();

    await releaseTurn(c, session.id);
    await waitFor(() => c.userMessages(session.id).includes("first"));
    expect(changes()).toBeGreaterThan(before);
  });

  it("changes nothing for a message queued on what the session is still set to", async () => {
    // THE MUTANT: a drain that writes the options whether or not they moved.
    const { fake, seen } = watched();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await c.call("sessions.send", { id: session.id, text: "first" });
    seen.length = 0;

    await releaseTurn(c, session.id);
    await waitFor(() => seen.includes("send first"));
    expect(seen).toEqual(["send first"]);
  });

  it("sends a message released early on what it was queued with too", async () => {
    // THE MUTANT: a Send now that skips the queued options, since it goes out through the steer.
    const { fake, seen } = watched();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, effort: "high" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, effort: "low" });
    const [a] = await queued(c, session.id);
    seen.length = 0;

    await c.call("sessions.releaseQueued", { id: session.id, queuedId: a!.id });
    await waitFor(() => seen.includes("send first"));
    expect(seen).toContain(`options ${JSON.stringify({ effort: "high" })}`);
    expect(seen.indexOf(`options ${JSON.stringify({ effort: "high" })}`)).toBeLessThan(seen.indexOf("send first"));
  });

  it("keeps them through an edit", async () => {
    // THE MUTANT: an edit that rebuilds the queued message from its text.
    const { fake, seen } = watched();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small" });
    const [a] = await queued(c, session.id);
    await c.call("sessions.holdQueued", { id: session.id, queuedId: a!.id, held: true });
    await c.call("sessions.editQueued", { id: session.id, queuedId: a!.id, text: "first, edited" });

    expect((await queued(c, session.id))[0]!.model).toBe("fake-large");
    seen.length = 0;
    await releaseTurn(c, session.id);
    await waitFor(() => seen.includes("send first, edited"));
    expect(seen[0]).toBe(`options ${JSON.stringify({ model: "fake-large" })}`);
  });

  /** Wait for the `n`th permission card, which is the drained message's turn parked on its own. */
  const cards = (c: Awaited<ReturnType<typeof client>>, id: string) => c.eventTypes(id).filter((t) => t === "permission_request").length;
  const row = async (c: Awaited<ReturnType<typeof client>>, id: string) => {
    const s = (await c.call("sessions.get", { id })).result;
    return { model: s.model, effort: s.effort, fastMode: s.fastMode };
  };

  it("says what the running turn went out on, beside the queue", async () => {
    // THE MUTANT: a queue read with no turn, which leaves a row queued after the picker moved blank.
    const { c, session } = await boot();
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large" });
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small" });
    await c.call("sessions.send", { id: session.id, text: "first" });

    expect((await c.call("sessions.queued", { id: session.id })).result.turn).toEqual({ model: "fake-large", effort: null, fastMode: false });
    const pushed = c.events.filter((e) => e.event === "session.queue" && e.payload.sessionId === session.id).at(-1);
    expect(pushed.payload.turn.model).toBe("fake-large");
  });

  it("puts the picker back once the queued message's turn ends", async () => {
    // THE MUTANT: a session left on the queued message's model, so the next typed message goes there.
    const { c, sp, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small", effort: "low" });
    await releaseTurn(c, session.id);
    await waitFor(() => cards(c, session.id) === 2);
    expect(await row(c, session.id)).toEqual({ model: "fake-large", effort: null, fastMode: false });
    const changes = () => c.events.filter((e) => e.event === "items.changed" && e.payload.spaceId === sp.id).length;
    const before = changes();

    await releaseTurn(c, session.id);
    await waitFor(async () => (await row(c, session.id)).model === "fake-small");
    expect(await row(c, session.id)).toEqual({ model: "fake-small", effort: "low", fastMode: false });
    expect(changes()).toBeGreaterThan(before);
  });

  it("leaves a picker moved during that turn where it was moved", async () => {
    // THE MUTANT: a put-back that does not look first, undoing a choice made while the turn ran.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small" });
    await releaseTurn(c, session.id);
    await waitFor(() => cards(c, session.id) === 2);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-medium" });

    await releaseTurn(c, session.id);
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    await new Promise((r) => setTimeout(r, 100));
    expect((await row(c, session.id)).model).toBe("fake-medium");
  });

  it("puts the picker back before the next queued message, which still runs on its own", async () => {
    // THE MUTANT: a put-back after the drain, so the second message's options are undone under it.
    const { fake, seen } = watched();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small", effort: "high" });
    await c.call("sessions.send", { id: session.id, text: "second" });
    await c.call("sessions.setOptions", { id: session.id, effort: "low" });
    await releaseTurn(c, session.id);
    await waitFor(() => cards(c, session.id) === 2);
    seen.length = 0;

    await releaseTurn(c, session.id);
    await waitFor(() => seen.includes("send second"));
    expect(seen).toEqual([
      `options ${JSON.stringify({ model: "fake-small", effort: "low" })}`,
      `options ${JSON.stringify({ effort: "high" })}`,
      "send second",
    ]);
  });

  it("puts the picker back when the person stops the queued message's turn", async () => {
    // THE MUTANT: a put-back only on a turn that ended on its own.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small" });
    await releaseTurn(c, session.id);
    await waitFor(() => cards(c, session.id) === 2);

    await c.call("sessions.interrupt", { id: session.id });
    await waitFor(async () => (await row(c, session.id)).model === "fake-small");
  });

  it("puts the picker back after a message sent early", async () => {
    // THE MUTANT: a Send now whose options outlive its turn, since it went out through the steer.
    const { c, session } = await boot();
    await holdTurn(c, session.id);
    await c.call("sessions.setOptions", { id: session.id, model: "fake-large" });
    await c.call("sessions.send", { id: session.id, text: "first" });
    await c.call("sessions.setOptions", { id: session.id, model: "fake-small" });
    const [a] = await queued(c, session.id);
    await c.call("sessions.releaseQueued", { id: session.id, queuedId: a!.id });
    await waitFor(() => cards(c, session.id) === 2);
    expect((await row(c, session.id)).model).toBe("fake-large");

    await releaseTurn(c, session.id);
    await waitFor(async () => (await row(c, session.id)).model === "fake-small");
  });
});

/**
 * Other agents' messages used to be a turn each, oldest first, with the person's behind them. The
 * person's now go first, and what other agents sent goes as one turn.
 */
describe("the person's messages and other agents'", () => {
  const cto = { sessionId: "s-cto", title: "@cto", teammateId: "t-cto" };
  const design = { sessionId: "s-design", title: "@design", teammateId: "t-design" };
  class Hears extends FakeAdapter {
    readonly sent: string[] = [];
    override start(opts: Parameters<FakeAdapter["start"]>[0]) {
      const h = super.start(opts);
      const send = h.send.bind(h);
      return { ...h, send: (m: Parameters<typeof h.send>[0]) => { this.sent.push(m.text); return send(m); } };
    }
  }
  const hold = (on: string) => ({ on, emit: [{ kind: "tool" as const, name: "Bash", input: { command: on }, needsPermission: true, result: "x" }] });
  const hears = () => new Hears({ script: ["go", "mine", "other agents", "From @"].map(hold) });
  const fromAgent = (id: string, from: typeof cto, words: string) =>
    app.sessions.send(id, { text: `From ${from.title}: ${words}`, attachments: [], from, note: "\n\n[Realm] NOTE" }, "queue");

  it("sends the person's first and on its own, then every agent's in one turn", async () => {
    // THE MUTANTS: queue in arrival order; drain one agent's message per settle.
    const fake = hears();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await fromAgent(session.id, cto, "the build is green");
    await fromAgent(session.id, design, "the icon is ready");
    await c.call("sessions.send", { id: session.id, text: "mine" });
    const { queued } = (await c.call("sessions.queued", { id: session.id })).result;
    expect(queued.map((q: Any) => [q.text, q.from?.title])).toEqual([
      ["mine", undefined], ["From @cto: the build is green", "@cto"], ["From @design: the icon is ready", "@design"],
    ]);
    // Whose messages wait anywhere: what holds an asking session's "done" notification.
    expect([app.sessions.queuedFrom(new Set([cto.sessionId])), app.sessions.queuedFrom(new Set([session.id, "s-other"]))]).toEqual([true, false]);

    await releaseTurn(c, session.id);
    await waitFor(() => fake.sent.length === 2);
    expect(fake.sent[1]).toBe("mine");
    expect(app.sessions.queuedFor(session.id)).toHaveLength(2);
    await waitFor(() => c.eventTypes(session.id).filter((t) => t === "permission_request").length === 2);

    await releaseTurn(c, session.id);
    await waitFor(() => fake.sent.length === 3);
    expect(fake.sent[2]).toContain("2 messages from other agents arrived");
    expect(fake.sent[2]).toContain("the build is green");
    expect(fake.sent[2]).toContain("the icon is ready");
    expect(fake.sent[2]).not.toContain("NOTE");
    expect(app.sessions.queuedFor(session.id)).toEqual([]);
    // The transcript keeps each as it was sent, under its own sender.
    const said = app.sessions.events(session.id, 0, 500).map((e) => e.event).flatMap((e) => (e.type === "user_message" ? [e.payload] : []));
    // Only the first of a batch started the turn. THE MUTANT: leave `joined` off, and the meter counts every one as a wake.
    expect(said.map((m) => [m.text, m.from?.title, m.joined])).toEqual([
      ["go", undefined, undefined], ["mine", undefined, undefined],
      ["From @cto: the build is green", "@cto", undefined], ["From @design: the icon is ready", "@design", true],
    ]);
    expect(app.sessions.personStartedTurn(session.id)).toBe(false);
  });

  it("sends one agent's message alone, with its own note", async () => {
    const fake = hears();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await fromAgent(session.id, cto, "the build is green");
    await releaseTurn(c, session.id);
    await waitFor(() => fake.sent.length === 2);
    expect(fake.sent[1]).toBe("From @cto: the build is green\n\n[Realm] NOTE");
  });

  it("an agent's question steered into a running turn joins it; one into an idle session starts a turn", async () => {
    // THE MUTANT: leave `joined` off the steered one, and the asker takes over the person's turn.
    const { c, session } = await boot(hears());
    await holdTurn(c, session.id);
    await app.sessions.deliverInterjection(session.id, { text: "From @cto: which file?", from: cto }, { interruptFirst: false });
    const idle = (await c.call("sessions.create", { spaceId: app.sessions.get(session.id).spaceId, agentKind: "fake" })).result.session;
    await app.sessions.deliverInterjection(idle.id, { text: "From @cto: which file?", from: cto }, { interruptFirst: false });
    const asked = (id: string) => app.sessions.events(id, 0, 500).map((e) => e.event)
      .flatMap((e) => (e.type === "user_message" && e.payload.from ? [e.payload.joined] : []));
    expect([asked(session.id), asked(idle.id)]).toEqual([[true], [undefined]]);
  });

  it("holds an agent's message being edited, and what is behind it, while the ones ahead go", async () => {
    const fake = hears();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await fromAgent(session.id, cto, "one");
    await fromAgent(session.id, design, "two");
    await fromAgent(session.id, cto, "three");
    await c.call("sessions.holdQueued", { id: session.id, queuedId: app.sessions.queuedFor(session.id)[1]!.prompt.id, held: true });
    await releaseTurn(c, session.id);
    await waitFor(() => fake.sent.length === 2);
    expect(fake.sent[1]).toContain("one");
    expect(app.sessions.queuedFor(session.id).map((w) => w.msg.text)).toEqual(["From @design: two", "From @cto: three"]);
  });

  it("sends one agent's message on its own when the person says Send now", async () => {
    const fake = hears();
    const { c, session } = await boot(fake);
    await holdTurn(c, session.id);
    await fromAgent(session.id, cto, "one");
    await fromAgent(session.id, design, "two");
    await c.call("sessions.releaseQueued", { id: session.id, queuedId: app.sessions.queuedFor(session.id)[1]!.prompt.id });
    await waitFor(() => fake.sent.length === 2);
    expect(fake.sent[1]).toContain("From @design: two");
    expect(app.sessions.queuedFor(session.id).map((w) => w.msg.text)).toEqual(["From @cto: one"]);
  });
});

/** A lead's "done" waits on its ask to a teammate. What ends the ask without the teammate answering it
 *  must reach the notifications through the session service, not only when called directly. */
describe("an asker held on its teammate", () => {
  const leadDone = async (c: Awaited<ReturnType<typeof client>>, lead: string) =>
    (await c.call("notifications.list", { cursor: null, limit: 50 })).result.notifications.some((n: Any) => n.category === "session_done" && n.sessionId === lead);

  /** The lead asks the teammate mid-turn, so the ask waits in its queue; then the lead's own turn
   *  settles, and the lead is held. */
  async function leadAsks() {
    const { c, sp, session: teammate } = await boot();
    const lead = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    await holdTurn(c, teammate.id);
    await holdTurn(c, lead.id);
    await app.sessions.send(teammate.id, { text: "From @lead: which file?", attachments: [], from: { sessionId: lead.id, title: "@lead" } }, "queue");
    await releaseTurn(c, lead.id);
    await waitFor(() => app.sessions.get(lead.id).status === "idle");
    expect(await leadDone(c, lead.id)).toBe(false);
    return { c, lead, teammate };
  }

  it("is told done when the person drops its ask from the teammate's queue", async () => {
    const { c, lead, teammate } = await leadAsks();
    await c.call("sessions.dequeue", { id: teammate.id, queuedId: app.sessions.queuedFor(teammate.id)[0]!.prompt.id });
    await waitFor(() => leadDone(c, lead.id));
  });

  it("is told done when the teammate its ask waits on is deleted", async () => {
    const { c, lead, teammate } = await leadAsks();
    await c.call("sessions.delete", { id: teammate.id });
    await waitFor(() => leadDone(c, lead.id));
  });
});
