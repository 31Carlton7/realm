import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionEvent, type StoredSessionEvent } from "@realm/contracts";
import { createAppStore } from "./store";
import { FIRST_PAGE, PAGE_BACK } from "./transcript-paging";
import { fakeApi, item, session } from "./store.test-fakes";
import { emptyTranscript, reduceTranscript, type Block } from "../panes/session/transcript-model";

/**
 * A long session opens on its end and reads further back as the reader goes there (P2 in the perf
 * audit: the biggest session was 48,000 events and 105 MB, every one fetched before the first row).
 *
 * The log here is 3,000 events: a prompt at every seq ending in 01 and an answer at every other —
 * thirty turns of a hundred events each. No turn reports a status, so each is closed by a derived
 * run line when the next prompt arrives — which is what makes the seam between two reads visible.
 */
const said = (blocks: readonly Block[]) => blocks.filter((b) => b.kind === "user" || b.kind === "assistant");
const N = 3000;
const ev = (seq: number): StoredSessionEvent => ({
  seq, sessionId: "se1",
  event: seq % 100 === 1 ? sessionEvent("user_message", { text: `q${seq}`, attachments: [] }, seq) : sessionEvent("assistant_text", { messageId: `m${seq}`, text: `a${seq}` }, seq),
});

function seed(extra: { seenSeq?: number; log?: StoredSessionEvent[] } = {}) {
  const api = fakeApi({
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Long" })] },
    sessions: [session("se1", "s1", { seenSeq: extra.seenSeq ?? 0 })],
    sessionEvents: { se1: extra.log ?? Array.from({ length: N }, (_, i) => ev(i + 1)) },
  });
  return { api, store: createAppStore(api) };
}
const reads = (calls: string[]) => calls.filter((c) => c.startsWith("sessionEvents") || c.startsWith("sessionTail"));

/** The window's frames, run by hand: what an open reads past its first paint waits for one. */
let frames: (() => void)[] = [];
beforeEach(() => { frames = []; vi.stubGlobal("requestAnimationFrame", (go: () => void) => frames.push(go)); });
afterEach(() => { vi.unstubAllGlobals(); });
const paint = async () => {
  for (const go of frames.splice(0)) go();
  await new Promise((r) => setTimeout(r, 5));
};
/** An open, and the rest of its tail read once its first frame has painted. */
const opened = async (store: ReturnType<typeof createAppStore>, id = "se1") => { await store.getState().openSession(id); await paint(); };

describe("opening a long session", () => {
  it("draws the last turn from a small read first, then reads the rest of the tail in front of it once that has painted", async () => {
    const { api, store } = seed(); await store.getState().boot();
    const limits: number[] = [];
    const before = api.sessionEventsBefore, tail = api.sessionTail;
    api.sessionEventsBefore = (id, seq, limit, types) => { if (!types) limits.push(limit); return before(id, seq, limit, types); };
    api.sessionTail = (id, limit, types, carriedLimit) => { limits.push(limit); return tail(id, limit, types, carriedLimit); };
    const drawn: { from: number | undefined; said: number }[] = [];
    const stop = store.subscribe((s, p) => {
      const t = s.transcripts.se1?.t;
      if (t && t !== p.transcripts.se1?.t) drawn.push({ from: t.earlier?.from, said: said(t.blocks).length });
    });
    await store.getState().openSession("se1");
    // THE MUTANT: read the rest of the tail straight after the first fold. That is a 1000-event page,
    // megabytes, asked for while the open's other requests are queued and the end is being laid out.
    // First 2851..3000, kept from the last prompt with at least sixty events after it — and nothing more.
    expect(drawn).toEqual([{ from: 2901, said: 100 }]);
    expect(limits).toEqual([FIRST_PAGE]);
    expect(frames).toHaveLength(1);
    await paint();
    stop();
    // Then 2701..2900 in front of it.
    expect(drawn).toEqual([{ from: 2901, said: 100 }, { from: 2701, said: 300 }]);
    expect(limits).toEqual([FIRST_PAGE, PAGE_BACK]);
    const { t, lastSeq } = store.getState().transcripts.se1!;
    expect(lastSeq).toBe(N);
    // 2701..3000: three hundred events, the first of them a prompt.
    expect(t.blocks[0]).toMatchObject({ kind: "user", text: "q2701", seq: 2701 });
    // THE MUTANT for one round trip: the end and what the prompter carries read as two requests.
    expect(reads(api.calls)).toEqual(["sessionTail:se1", "sessionEventsBefore:se1:2901"]);
  });

  it("still knows what the log last said about the model and the meter, wherever it said it", async () => {
    const log = Array.from({ length: N }, (_, i) => ev(i + 1));
    log[49] = { seq: 50, sessionId: "se1", event: sessionEvent("init", { providerSessionId: "p1", model: "opus", tools: ["Bash"], cwd: "/w" }, 50) };
    log[59] = { seq: 60, sessionId: "se1", event: sessionEvent("usage", { costUsd: 4.2, inputTokens: 10, outputTokens: 20, numTurns: 7 }, 60) };
    log[69] = { seq: 70, sessionId: "se1", event: sessionEvent("summary", { text: "Built the thing.", throughSeq: 69 }, 70) };
    const { store } = seed({ log }); await store.getState().boot();
    await opened(store);
    const { t } = store.getState().transcripts.se1!;
    expect(t.init?.model).toBe("opus");
    expect(t.usage.costUsd).toBe(4.2);
    // The summary is carried too, but the stretch read starts on a prompt the person sent after it,
    // so it no longer describes the session and the end line falls back to the derived one.
    expect(t.summary).toBeNull();
  });

  it("knows when the turn before it settled, for the first turn's checkpoint", async () => {
    const log = Array.from({ length: N }, (_, i) => ev(i + 1));
    for (let seq = 100; seq <= N; seq += 100) log[seq - 1] = { seq, sessionId: "se1", event: sessionEvent("status", { status: "idle" }, seq) };
    const { store } = seed({ log }); await store.getState().boot();
    await opened(store);
    expect(store.getState().transcripts.se1!.t.earlier).toEqual({ from: 2701, settledAt: 2700 });
  });

  it("reads back to the reader's mark, so the rule lands where they stopped", async () => {
    const { store } = seed({ seenSeq: 1500 }); await store.getState().boot();
    await opened(store);
    const { t } = store.getState().transcripts.se1!;
    expect(t.earlier?.from).toBe(1401);
    const rule = t.blocks.findIndex((b) => b.kind === "unseen-mark");
    // Before the answer at 1501, with the turn from 1401 (and its run line) above it.
    expect(t.blocks[rule - 1]).toMatchObject({ kind: "run" });
    expect(t.blocks[rule + 1]).toMatchObject({ kind: "user", seq: 1501 });
    expect(said(t.blocks.slice(0, rule))).toHaveLength(100);
    expect(store.getState().newSinceSeq.se1).toBe(1500);
  });

  it("reads in full only the events it draws, finding the prompt its stretch starts on from the log's outline", async () => {
    const log = Array.from({ length: N }, (_, i) => ev(i + 1));
    for (let seq = 100; seq <= N; seq += 100) log[seq - 1] = { seq, sessionId: "se1", event: sessionEvent("status", { status: "idle" }, seq) };
    // A run that never settled before the prompt the stretch starts on: the turn before settled at 1399.
    log[1398] = { seq: 1399, sessionId: "se1", event: sessionEvent("status", { status: "idle" }, 1399) };
    log[1399] = { seq: 1400, sessionId: "se1", event: sessionEvent("status", { status: "running" }, 1400) };
    const { api, store } = seed({ seenSeq: 1500, log }); await store.getState().boot();
    let read = 0;
    const before = api.sessionEventsBefore, tail = api.sessionTail;
    api.sessionEventsBefore = async (...a) => { const page = await before(...a); read += page.length; return page; };
    api.sessionTail = async (...a) => { const first = await tail(...a); read += first.events.length; return first; };
    await store.getState().openSession("se1");
    // THE MUTANT: read back a PAGE_BACK of whole events at a time, megabytes of tool results from
    // before the prompt, only to find where that prompt is. 1401..3000 is what the first paint draws.
    expect(read).toBe(1600);
    expect(store.getState().transcripts.se1!.t.earlier).toEqual({ from: 1401, settledAt: 1399 });
  });
});

describe("reading further back", () => {
  it("puts the earlier stretch in front, numbered so the blocks on screen keep their keys", async () => {
    const { store } = seed(); await store.getState().boot();
    await opened(store);
    const before = store.getState().transcripts.se1!.t;
    await store.getState().loadEarlierEvents("se1");
    const { t } = store.getState().transcripts.se1!;
    expect(t.earlier?.from).toBe(1701);
    expect(said(t.blocks)).toHaveLength(1300);
    const front = t.blocks.length - before.blocks.length;
    expect(t.base).toBe((before.base ?? 0) - front);
    // The blocks already held are the same blocks, at the same place in the transcript's numbering.
    expect(t.blocks.slice(front)).toEqual(before.blocks);
    expect(t.blocks[front]).toBe(before.blocks[0]);
    // The earlier stretch's last turn is closed as the prompt after it would have closed it.
    expect(t.blocks[front - 1]).toMatchObject({ kind: "run", derived: true });
  });

  it("through the start, is the transcript a single read would have built", async () => {
    const { store } = seed(); await store.getState().boot();
    await opened(store);
    await store.getState().loadEventsThrough("se1", 0);
    const { t } = store.getState().transcripts.se1!;
    expect(t.earlier).toBeUndefined();
    const once = Array.from({ length: N }, (_, i) => ev(i + 1)).reduce((acc, e) => reduceTranscript(acc, e.event, false, e.seq), emptyTranscript());
    expect(t.blocks).toEqual(once.blocks);
  });

  it("keeps what arrived live while it read", async () => {
    const { api, store } = seed(); await store.getState().boot();
    await opened(store);
    const read = store.getState().loadEarlierEvents("se1");
    store.getState().applySessionEvent({ seq: N + 1, sessionId: "se1", ephemeral: false, event: sessionEvent("assistant_text", { messageId: "live", text: "live" }) });
    await read;
    const { t, lastSeq } = store.getState().transcripts.se1!;
    expect(lastSeq).toBe(N + 1);
    expect(t.blocks.at(-1)).toMatchObject({ kind: "assistant", text: "live" });
    expect(t.earlier?.from).toBe(1701);
    expect(reads(api.calls).filter((c) => c === "sessionEventsBefore:se1:2701")).toHaveLength(1);
  });

  it("is one read however many ask at once", async () => {
    const { api, store } = seed(); await store.getState().boot();
    await opened(store);
    await Promise.all([store.getState().loadEarlierEvents("se1"), store.getState().loadEarlierEvents("se1")]);
    expect(reads(api.calls).filter((c) => c === "sessionEventsBefore:se1:2701")).toHaveLength(1);
    expect(store.getState().transcripts.se1!.t.earlier?.from).toBe(1701);
  });

  it("exports the whole conversation, not the stretch on screen", async () => {
    const { store } = seed(); await store.getState().boot();
    await opened(store);
    await store.getState().exportSession("se1");
    expect(store.getState().transcripts.se1!.t.earlier).toBeUndefined();
  });
});

describe("the rest of the tail", () => {
  it("is asked for after the frame the open drew has painted, not in it", async () => {
    const { api, store } = seed(); await store.getState().boot();
    await store.getState().openSession("se1");
    await new Promise((r) => setTimeout(r, 5));
    expect(reads(api.calls)).toEqual(["sessionTail:se1"]);
    for (const go of frames.splice(0)) go();
    expect(reads(api.calls)).toEqual(["sessionTail:se1"]);
    await new Promise((r) => setTimeout(r, 5));
    expect(reads(api.calls)).toEqual(["sessionTail:se1", "sessionEventsBefore:se1:2901"]);
    expect(store.getState().transcripts.se1!.t.earlier?.from).toBe(2701);
  });

  it("is read by the reader scrolling up before the first paint, and the paint then reads nothing more", async () => {
    const { api, store } = seed(); await store.getState().boot();
    await store.getState().openSession("se1");
    await store.getState().loadEarlierEvents("se1");
    // 1901..2900, the thousand events in front of what the open drew.
    expect(store.getState().transcripts.se1!.t.earlier?.from).toBe(1901);
    const n = reads(api.calls).length;
    await paint();
    expect(reads(api.calls)).toHaveLength(n);
    expect(store.getState().transcripts.se1!.t.earlier?.from).toBe(1901);
  });

  it("is not read for a session closed before its first paint", async () => {
    const { api, store } = seed(); await store.getState().boot();
    await store.getState().openSession("se1");
    store.setState({ transcripts: {} });
    await paint();
    expect(reads(api.calls).filter((c) => c === "sessionEventsBefore:se1:2901")).toHaveLength(0);
  });
});

describe("what reads the whole session, opened and asked for before the first paint", () => {
  it("an export waits for every event", async () => {
    const { store } = seed(); await store.getState().boot();
    await store.getState().openSession("se1");
    const saved: string[] = [];
    (window as { realm?: unknown }).realm = { saveText: async ({ text }: { text: string }) => { saved.push(text); return "/x.md"; } };
    try {
      // THE MUTANT: export the store's transcript as it stands — the last hundred events here.
      await store.getState().exportSession("se1");
    } finally { delete (window as { realm?: unknown }).realm; }
    expect(saved[0]).toContain("q1");
    expect(saved[0]).toContain("q2901");
    expect(store.getState().transcripts.se1!.t.earlier).toBeUndefined();
  });

  it("a saved turn further back than the open read is read back to", async () => {
    const { store } = seed(); await store.getState().boot();
    await store.getState().openSession("se1");
    await store.getState().loadEventsThrough("se1", 501);
    expect(store.getState().transcripts.se1!.t.earlier?.from ?? 0).toBeLessThanOrEqual(501);
    await paint();
    expect(store.getState().transcripts.se1!.t.blocks.filter((b) => b.kind === "user" && b.seq === 501)).toHaveLength(1);
  });
});

describe("the harness agents started before the stretch held", () => {
  // A background agent launched in the turn at 1901, which stopped in the held tail (from 2901).
  const at = (seq: number, event: StoredSessionEvent["event"]): StoredSessionEvent => ({ seq, sessionId: "se1", event });
  const log = Array.from({ length: N }, (_, i) => ev(i + 1));
  log[1901] = at(1902, sessionEvent("tool_call", { toolUseId: "a1", name: "Agent", input: { description: "Teams rule engine" }, parentToolUseId: null }, 1902));
  log[1902] = at(1903, sessionEvent("tool_result", { toolUseId: "a1", content: "Async agent launched successfully.", isError: false }, 1903));
  log[1903] = at(1904, sessionEvent("background_task", { toolUseId: "a1", status: "running" }, 1904));
  log[2949] = at(2950, sessionEvent("background_task", { toolUseId: "a1", status: "stopped" }, 2950));
  const agentBlocks = (blocks: readonly Block[]) => blocks.filter((b) => b.kind === "tool");

  it("are read on their own, and give way to the stretch that holds their call once it is read", async () => {
    const { api, store } = seed({ log }); await store.getState().boot();
    await store.getState().openSession("se1");
    await Promise.all([store.getState().loadEarlierAgents("se1"), store.getState().loadEarlierAgents("se1")]);
    expect(api.calls.filter((c) => c.startsWith("sessionHarnessAgents:"))).toEqual(["sessionHarnessAgents:se1:2901"]);
    expect(store.getState().transcripts.se1!.t.earlierAgents).toMatchObject([{ toolUseId: "a1", background: "stopped", endedAt: 2950 }]);
    await store.getState().loadEarlierEvents("se1");
    const { t } = store.getState().transcripts.se1!;
    // Mutant: keep the read-ahead block too — the agent is listed twice.
    expect(t.earlierAgents).toEqual([]);
    // Mutant: keep the stretch's own block — its stop is on the newer side of the seam, so it works forever.
    expect(agentBlocks(t.blocks)).toMatchObject([{ toolUseId: "a1", background: "stopped", endedAt: 2950 }]);
  });

  it("are read again when the held turns moved back while they were read, not joined to the stale read", async () => {
    const early = Array.from({ length: N }, (_, i) => ev(i + 1));
    early[1001] = at(1002, sessionEvent("tool_call", { toolUseId: "a0", name: "Agent", input: { description: "Dig" }, parentToolUseId: null }, 1002));
    const { api, store } = seed({ log: early }); await store.getState().boot();
    await store.getState().openSession("se1");
    api.delays["sessionHarnessAgents:se1"] = 20;
    const stale = store.getState().loadEarlierAgents("se1");
    await store.getState().loadEarlierEvents("se1");
    // Mutant: join any read in flight for the session — this one answers for 2901 and is dropped.
    await Promise.all([stale, store.getState().loadEarlierAgents("se1")]);
    expect(api.calls.filter((c) => c.startsWith("sessionHarnessAgents:"))).toEqual(["sessionHarnessAgents:se1:2901", "sessionHarnessAgents:se1:1901"]);
    expect(store.getState().transcripts.se1!.t.earlierAgents).toMatchObject([{ toolUseId: "a0" }]);
  });
});
