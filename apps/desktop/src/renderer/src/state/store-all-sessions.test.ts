import { describe, expect, it } from "vitest";
import { waitFor } from "@testing-library/react";
import { SessionListRowSchema, sessionEvent } from "@realm/contracts";
import { emptyTranscript } from "../panes/session/transcript-model";
import { isUnread } from "./attention";
import { createAppStore, sessionCounts } from "./store";
import { fakeApi, item, session, space, type FakeData } from "./store.test-fakes";

const boot = async (overrides: FakeData = {}) => {
  const api = fakeApi(overrides);
  const store = createAppStore(api);
  await store.getState().boot();
  return { api, store };
};

/** A session in a space that is not the current one, in `sessions` once that space is read, and one
 *  in another profile's space, which `sessions` never holds. */
const elsewhere = () => ({
  spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework"), space("s3", "p2", "Thesis")],
  items: { s1: [item("i1", "s1", { title: "Terminal" })], s2: [item("i2", "s2", { kind: "session", refId: "se2", title: "Port the picker" })],
    s3: [item("i3", "s3", { kind: "session", refId: "se3", title: "Draft chapter two" })] },
  sessions: [session("se2", "s2", { title: "Port the picker", status: "running", seenSeq: 4, lastEventSeq: 4 }), session("se3", "s3", { title: "Draft chapter two" })],
});

describe("allSessions — a row for every session, in every profile", () => {
  it("is seeded at boot from the same list that seeds the cross-space maps", async () => {
    const { store } = await boot(elsewhere());
    // Another space of the profile is a row here before the window has read it…
    expect(store.getState().sessions["se2"]).toBeUndefined();
    expect(store.getState().allSessions["se2"]).toMatchObject({ spaceId: "s2" });
    // …and is held as fully as the current one once it has.
    await store.getState().selectSpace("s2");
    expect(store.getState().sessions["se2"]).toMatchObject({ spaceId: "s2" });
    // …another profile's is not, and is still a row here.
    expect(store.getState().sessions["se3"]).toBeUndefined();
    expect(store.getState().allSessions["se2"]).toMatchObject({ title: "Port the picker", spaceId: "s2" });
    expect(store.getState().allSessions["se3"]).toMatchObject({ title: "Draft chapter two", spaceId: "s3" });
  });

  it("holds list rows, and reads a session whole when it opens", async () => {
    const { api, store } = await boot({ ...elsewhere(), sessions: [...elsewhere().sessions.slice(0, 1),
      session("se3", "s3", { title: "Draft chapter two", model: "fake-xl", permissionMode: "plan", cwd: "/thesis" })] });
    // `sessions.listAll` answers list rows: a session's options and checkout are not in them.
    expect(Object.keys(store.getState().allSessions["se3"]!).sort()).toEqual(Object.keys(SessionListRowSchema.shape).filter((k) => k !== "progress").sort());
    await store.getState().openSession("se3");
    expect(api.calls).toContain("getSession:se3");
    expect(store.getState().sessions["se3"]).toMatchObject({ model: "fake-xl", permissionMode: "plan", cwd: "/thesis" });
  });

  it("loadSession reads a session held only as a list row once, and answers a held one as it is", async () => {
    const { api, store } = await boot({ ...elsewhere(), sessions: [...elsewhere().sessions.slice(0, 1), session("se3", "s3", { model: "fake-xl" })] });
    expect(await store.getState().loadSession("se3")).toMatchObject({ id: "se3", model: "fake-xl" });
    expect(store.getState().sessions["se3"]).toMatchObject({ model: "fake-xl" });
    expect(await store.getState().loadSession("se3")).toBe(store.getState().sessions["se3"]);
    expect(api.calls.filter((c) => c === "getSession:se3")).toHaveLength(1);
    expect(await store.getState().loadSession("nope")).toBeNull();
  });

  it("a message sent to a session held only as a list row remembers the model it went on", async () => {
    const { store } = await boot({ ...elsewhere(), sessions: [...elsewhere().sessions.slice(0, 1), session("se3", "s3", { agentKind: "claude", model: "claude-opus-5-5" })] });
    await store.getState().sendMessage("se3", "Go on");
    await waitFor(() => expect(store.getState().lastModels).toEqual({ claude: "claude-opus-5-5" }));
  });

  it("a persisted event in another room moves its log on, so a finished turn reads as unread there", async () => {
    /* THE MUTANT: leave `lastEventSeq` where the last list put it. The row then says the session was
       read to the end for as long as nothing re-lists it — and nothing does, for a room you are not
       in — so a turn that finished while you were elsewhere never wears the ring. */
    const { store } = await boot(elsewhere());
    expect(isUnread(store.getState().allSessions["se2"]!)).toBe(false);
    store.getState().applySessionEvent({ seq: 5, sessionId: "se2", ephemeral: false, event: sessionEvent("assistant_text", { messageId: "m", text: "done" }, 1) });
    expect(store.getState().allSessions["se2"]!.lastEventSeq).toBe(5);
    expect(isUnread(store.getState().allSessions["se2"]!)).toBe(true);
  });

  it("an event that leaves a row reading the same leaves the rows the sidebar derives from untouched", async () => {
    /* THE MUTANT: write every event's seq into the rows. The sidebar derives from those maps, so each
       event of each working agent re-derived every row of every space (perf review, renderer #2). */
    const { store } = await boot(elsewhere());
    await store.getState().selectSpace("s2");
    const at = (seq: number) => store.getState().applySessionEvent({ seq, sessionId: "se2", ephemeral: false, event: sessionEvent("assistant_text", { messageId: "m", text: "done" }, 1) });
    at(5); // read to 4, written to 5: unread now, and the rows say so
    expect(isUnread(store.getState().allSessions["se2"]!)).toBe(true);
    const { sessions, allSessions } = store.getState();
    for (let seq = 6; seq < 50; seq++) at(seq);
    expect(store.getState().sessions).toBe(sessions);
    expect(store.getState().allSessions).toBe(allSessions);
    expect(sessionCounts(store.getState(), "se2")).toEqual({ last: 49, seen: 4 });
  });

  it("an ephemeral delta is not the log growing, and an old seq does not move it back", async () => {
    const { store } = await boot(elsewhere());
    store.getState().applySessionEvent({ seq: -1, sessionId: "se2", ephemeral: true, event: sessionEvent("assistant_delta", { messageId: "m", delta: "do" }, 1) });
    store.getState().applySessionEvent({ seq: 2, sessionId: "se2", ephemeral: false, event: sessionEvent("assistant_text", { messageId: "m", text: "done" }, 1) });
    expect(store.getState().allSessions["se2"]!.lastEventSeq).toBe(4);
  });

  it("the room you are in moves its own row on too, so its list and the cross-room rows agree", async () => {
    const { store } = await boot({
      items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Fix the build" })] },
      sessions: [session("se1", "s1", { seenSeq: 3, lastEventSeq: 3 })],
    });
    let writes = 0; store.subscribe(() => writes++);
    store.getState().applySessionEvent({ seq: 4, sessionId: "se1", ephemeral: false, event: sessionEvent("assistant_text", { messageId: "m", text: "done" }, 1) });
    expect(store.getState().sessions["se1"]!.lastEventSeq).toBe(4);
    expect(store.getState().allSessions["se1"]!.lastEventSeq).toBe(4);
    // One write for the event, however many rows it moved — the activity fold's rule.
    expect(writes).toBe(1);
  });

  it("a row the server answers a write with lands here too", async () => {
    const { store } = await boot(elsewhere());
    await store.getState().selectSpace("s2");
    await store.getState().setSessionOptions("se2", { model: "fake-xl" });
    expect(store.getState().allSessions["se2"]).toMatchObject({ model: "fake-xl" });
  });

  it("the optimistic read mark lands here too, and moves nothing but the mark", async () => {
    const { store } = await boot(elsewhere());
    await store.getState().selectSpace("s2");
    await store.getState().openSession("se2");
    store.setState({ transcripts: { ...store.getState().transcripts, se2: { ...store.getState().transcripts["se2"]!, lastSeq: 9 } } });
    // The fake hands the store its own row objects and its `markSessionSeen` marks them in place, so
    // this copy is detached first — otherwise it would read 9 whether or not the store wrote it.
    store.setState({ allSessions: { ...store.getState().allSessions, se2: { ...store.getState().allSessions["se2"]! } } });
    // The live status has moved on since the row was listed; reading must not write the row's back.
    store.getState().applySessionStatus("se2", "waiting_permission");
    store.setState({ sessions: { ...store.getState().sessions, se2: { ...store.getState().sessions["se2"]!, status: "running" } } });
    await store.getState().markSessionSeen("se2");
    // The exact mark is in `sessionSeq`; the rows move only when what they show does (read, here, already).
    expect(sessionCounts(store.getState(), "se2").seen).toBe(9);
    expect(isUnread(store.getState().allSessions["se2"]!)).toBe(false);
    expect(store.getState().sessionStatus["se2"]).toBe("waiting_permission");
  });

  it("selecting another profile's session reads it, though only `allSessions` holds its row", async () => {
    // THE MUTANT: `markSessionSeen` reading `sessions` alone. It returned before marking anything,
    // so the row's ring stayed on after it was opened.
    const { api, store } = await boot({ ...elsewhere(), sessions: [session("se3", "s3", { seenSeq: 2, lastEventSeq: 6 })] });
    store.setState({ transcripts: { ...store.getState().transcripts, se3: { lastSeq: 6, t: emptyTranscript() } } });
    expect(isUnread(store.getState().allSessions["se3"]!)).toBe(true);
    await store.getState().markSessionSeen("se3");
    expect(isUnread(store.getState().allSessions["se3"]!)).toBe(false);
    expect(api.calls).toContain("markSessionSeen:se3@6");
  });

  it("a read made in another window or on the phone takes the ring off here too", async () => {
    // THE MUTANT: no `session.seen` handler. The row kept its ring until something re-listed it.
    const { store } = await boot(elsewhere());
    await store.getState().selectSpace("s2");
    store.getState().applySessionEvent({ seq: 7, sessionId: "se2", ephemeral: false, event: sessionEvent("assistant_text", { messageId: "m", text: "done" }, 1) });
    expect(isUnread(store.getState().allSessions["se2"]!)).toBe(true);
    let writes = 0; store.subscribe(() => writes++);
    store.getState().applySessionSeen({ sessionId: "se2", seenSeq: 7 });
    expect(isUnread(store.getState().allSessions["se2"]!)).toBe(false);
    expect(isUnread(store.getState().sessions["se2"]!)).toBe(false);
    // An older mark arriving late moves nothing back, and writes nothing.
    store.getState().applySessionSeen({ sessionId: "se2", seenSeq: 5 });
    expect(store.getState().allSessions["se2"]!.seenSeq).toBe(7);
    expect(writes).toBe(1);
  });
});

