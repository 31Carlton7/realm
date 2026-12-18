import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionEvent, type StoredSessionEvent } from "@realm/contracts";
import { createAppStore, TRANSCRIPT_GRACE_MS, TRANSCRIPTS_LET_GO } from "./store";
import { fakeApi, item, session } from "./store.test-fakes";
import type { Block } from "../panes/session/transcript-model";

/**
 * A window lets go of the transcripts nothing shows (the 5.8 GB renderer of the perf review held every
 * session it had opened, live). Against the store as the app drives it: what is dropped, that a
 * dropped one takes no more events, and that opening it again reads every event back.
 */
const N = 1500;
const IDS = Array.from({ length: TRANSCRIPTS_LET_GO + 2 }, (_, i) => `se${i}`);
const ev = (id: string, seq: number): StoredSessionEvent => ({
  seq, sessionId: id,
  event: seq % 100 === 1 ? sessionEvent("user_message", { text: `q${seq}`, attachments: [] }, seq) : sessionEvent("assistant_text", { messageId: `m${seq}`, text: `a${seq}` }, seq),
});
const nextTask = () => new Promise((r) => setTimeout(r, 0));
const said = (blocks: readonly Block[]) => blocks.filter((b) => b.kind === "user" || b.kind === "assistant").length;

let frames: (() => void)[] = [];
beforeEach(() => { frames = []; vi.stubGlobal("requestAnimationFrame", (go: () => void) => frames.push(go)); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function seed() {
  const log = Object.fromEntries(IDS.map((id) => [id, Array.from({ length: N }, (_, i) => ev(id, i + 1))]));
  const api = fakeApi({
    items: { s1: IDS.map((id) => item(`i-${id}`, "s1", { kind: "session", refId: id, title: id })) },
    sessions: IDS.map((id) => session(id, "s1", { lastEventSeq: N })),
    sessionEvents: log,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  return { api, store, log };
}
/** An open the way a pane makes one: held first, then read, then every earlier page read in front. */
async function show(store: Awaited<ReturnType<typeof seed>>["store"], id: string) {
  const release = store.getState().holdTranscripts([id]);
  await store.getState().openSession(id);
  for (const go of frames.splice(0)) go();
  while (store.getState().transcripts[id]?.t.earlier) await store.getState().loadEarlierEvents(id);
  return release;
}

describe("the transcripts a window keeps", () => {
  it("keeps the ones shown, and of those let go only the newest few", async () => {
    const { store } = await seed();
    const releases = [];
    for (const id of IDS) releases.push(await show(store, id));
    expect(Object.keys(store.getState().transcripts).sort()).toEqual([...IDS].sort());
    for (const release of releases) release();
    await nextTask();
    // Let go in order: the first two are past the cap and go at once.
    expect(Object.keys(store.getState().transcripts).sort()).toEqual(IDS.slice(2).sort());
  });

  it("keeps every one of a set held again in the same commit, past the cap or not", async () => {
    const { store } = await seed();
    const release = store.getState().holdTranscripts(IDS);
    for (const id of IDS) await show(store, id).then((r) => r());
    // A component whose ids change: the old set let go, the new one (one more) held, in one commit.
    release();
    const again = store.getState().holdTranscripts([...IDS, "se-new"]);
    await nextTask();
    expect(Object.keys(store.getState().transcripts).sort()).toEqual([...IDS].sort());
    again();
  });

  it("drops one let go once its grace is up, and a dropped one takes no events", async () => {
    const { store } = await seed();
    const release = await show(store, "se0");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    release();
    vi.advanceTimersByTime(TRANSCRIPT_GRACE_MS - 1000);
    expect(store.getState().transcripts.se0).toBeDefined();
    vi.advanceTimersByTime(2000);
    expect(store.getState().transcripts.se0).toBeUndefined();
    store.getState().applySessionEvent({ ...ev("se0", N + 1), ephemeral: false });
    expect(store.getState().transcripts.se0).toBeUndefined();
  });

  it("reads every event back when one dropped is opened again, those it missed included", async () => {
    const { store, log } = await seed();
    const release = await show(store, "se0");
    const before = said(store.getState().transcripts.se0!.t.blocks);
    expect(before).toBe(N);
    // Shown elsewhere meanwhile, so it goes past the cap.
    release();
    for (const id of IDS.slice(1)) (await show(store, id))();
    expect(store.getState().transcripts.se0).toBeUndefined();
    // The agent went on while nothing showed it.
    const more = [ev("se0", N + 1), ev("se0", N + 2)];
    log.se0!.push(...more);
    for (const e of more) store.getState().applySessionEvent({ ...e, ephemeral: false });
    await show(store, "se0");
    const t = store.getState().transcripts.se0!;
    expect(t.lastSeq).toBe(N + 2);
    expect(t.t.earlier).toBeUndefined();
    expect(said(t.t.blocks)).toBe(N + 2);
  });
});
