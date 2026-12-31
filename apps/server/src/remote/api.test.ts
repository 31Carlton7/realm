import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { tempDir } from "@realm/test-utils";
import {
  AGENT_MODELS, LOCAL_HOST, MODEL_CATALOG_KEY, PERMISSION_MODES, canonicalModelKey, SELECTABLE_AGENT_KINDS, sessionEvent, sessionListRow, steerNote, type DelegatedChild, type FileDiff, type Goal, type Host, type Item, type MethodName, type PlanLimits,
  type QueuedPrompt, type Run, type Schedule, type Session, type StoredSessionEvent, type Teammate, type TeammateTaskSession,
  type TurnChanges, type UsageSessionRow,
} from "@realm/contracts";
import { HomeSchema, MobileCalls, RECENT_LIMIT, SCREEN_SIDE, SEND_LIMITS, SESSION_OPEN_MAX } from "@realm/remote";
import { needsYou } from "@realm/view";
import { ICON_MAX_BYTES, MobileApi, MobileError, needsYouInput, openingRow } from "./api";
import {
  channel, fakeRpc, item, jpegHeader, machine, machineState, pngHeader, profile, session, simulator, simulatorState, space, type Lists,
} from "./api.test-fakes";
import { DIFF_PAGE_BYTES } from "./changes";
import { SECRET_REFUSAL } from "./documents";
import { PREVIEW_MAX_BYTES, TEXT_HEAD_BYTES, type Downscale } from "./preview";
import { RpcCallError, type RpcPort } from "./rpc-port";
import { CAPTURE_LEFTOVER, clearCaptureLeftovers, FRAME_MAX_BYTES, SCREEN_DEADLINE_MS } from "./screens";

/**
 * mobile.v1's `home.get` against a fake of the desktop's RPC. Needs you is `@realm/view`'s rule; what
 * is the server's own, and so what these hold, is the input it builds for that rule from its lists.
 */

const api = (downscale?: Downscale, realmHome = "/nonexistent") => new MobileApi({ macName: () => "Test Mac", reportsDir: "/nonexistent", realmHome, dev: false, downscale });
const home = async (h: Lists) => HomeSchema.parse(await api().handle(channel(fakeRpc(h)), "home.get", {}));

describe("home.get's Needs you is the sidebar's", () => {
  /** Every case the rule decides, as the desktop's lists would carry it. */
  const lists: Lists = {
    sessions: [
      session("asks", "s1", { status: "waiting_permission", updatedAt: 300, createdAt: 900, activityAt: 900 }),
      session("permits", "s2", { status: "waiting_permission", updatedAt: 100, createdAt: 800, activityAt: 950 }),
      session("lead", "s1", { updatedAt: 5 }),
      session("child-of-listed", "s1", { status: "waiting_permission", updatedAt: 50, dispatchedBy: { kind: "agent_run", sessionId: "lead" } }),
      session("put-away-lead", "s1", { updatedAt: 6 }),
      session("child-of-put-away", "s1", { status: "waiting_permission", updatedAt: 200, dispatchedBy: { kind: "agent_run", sessionId: "put-away-lead" } }),
      session("quick", "s1", { status: "waiting_permission", updatedAt: 10 }),
      session("failed-unread", "s1", { status: "error", lastEventSeq: 9, seenSeq: 4, updatedAt: 700 }),
      session("failed-read", "s1", { status: "error", lastEventSeq: 9, seenSeq: 9, updatedAt: 600 }),
      session("failed-archived", "s2", { status: "error", lastEventSeq: 9, updatedAt: 500 }),
      session("failed-never-opened", "s2", { status: "error", lastEventSeq: 3, updatedAt: 400 }),
      session("running", "s1", { status: "running", updatedAt: 1 }),
    ],
    items: [
      item("asks", "s1", "Asks a question"), item("permits", "s2", "Wants to run a command"), item("lead", "s1", "Lead"),
      item("child-of-listed", "s1", "Child of a listed lead"), item("put-away-lead", "s1", "Put away", { archived: true }),
      item("child-of-put-away", "s1", "Child of a put-away lead"),
      item("failed-unread", "s1", "Failed, unread"), item("failed-read", "s1", "Failed, read"), item("failed-archived", "s2", "Failed, archived", { archived: true }),
      item("failed-never-opened", "s2", "Failed, never opened"), item("running", "s1", "Running"),
    ],
    settings: { "ui.quickChat": { sessionId: "quick", pos: null } },
  };

  it("lists the waiting by how long each has waited, then the failures nobody has read, and nothing else", async () => {
    const h = await home(lists);
    // THE MUTANTS, each a one-line change to the input `needsYouInput` builds:
    //  - `quickChatId: null`              → the quick chat's question is listed;
    //  - `sessionUpdatedAt: …createdAt`   → the order is the order they were made;
    //  - `allItems: []`                   → no failure has a row to be listed by, and every lead is unlisted.
    expect(h.needsYou.map((r) => r.id)).toEqual(["permits", "child-of-put-away", "asks", "failed-never-opened", "failed-unread"]);
    expect(h.needsYou.map((r) => [r.title, r.spaceName, r.status])).toEqual([
      ["Wants to run a command", "Space s2", "waiting"], ["Child of a put-away lead", "Space s1", "waiting"], ["Asks a question", "Space s1", "waiting"],
      ["Failed, never opened", "Space s2", "error"], ["Failed, unread", "Space s1", "error"],
    ]);
  });

  it("is exactly what the sidebar's rule makes of the same lists", async () => {
    const h = await home(lists);
    const all = lists.sessions;
    const expected = needsYou(needsYouInput({ spaces: [space("s1"), space("s2", "p2")], sessions: all, items: lists.items.filter((i) => !i.archived), quickChatId: "quick" }));
    expect(h.needsYou.map((r) => r.id)).toEqual(expected.map((r) => r.session.id));
  });

  it("marks a row as needing you exactly when Needs you lists it", async () => {
    const h = await home(lists);
    const listed = new Set(h.needsYou.map((r) => r.id));
    const rows = h.spaces.flatMap((sp) => sp.sessions);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of [...rows, ...h.needsYou]) expect(r.needsYou, r.id).toBe(listed.has(r.id));
    // The quick chat waits, yet it is no row of Needs you, so it does not say it needs you either.
    expect(rows.find((r) => r.id === "quick")).toBeUndefined();
  });

  it("reads the quick chat's session from its window's setting, and leaves the rest when there is none", async () => {
    const none = await home({ ...lists, settings: {} });
    expect(none.needsYou.map((r) => r.id)).toContain("quick");
    const gone = await home({ ...lists, settings: { "ui.quickChat": { sessionId: null, pos: { x: 1, y: 1 } } } });
    expect(gone.needsYou.map((r) => r.id)).toContain("quick");
  });
});

/** What a call answered, or the mobile.v1 error it refused with. */
async function attempt(a: MobileApi, rpc: RpcPort, method: string, params: unknown): Promise<{ ok: true; result: unknown } | { ok: false; code: string; message: string }> {
  try { return { ok: true, result: await a.handle(channel(rpc), method, params) }; }
  catch (e) { if (e instanceof MobileError) return { ok: false, code: e.code, message: e.message }; throw e; }
}

let seq = 0;
const stored = (sessionId: string, ev: StoredSessionEvent["event"]): StoredSessionEvent => ({ seq: ++seq, sessionId, event: ev });

/** `sessions.events` as the server answers it: one session's own events, of the kinds asked for. */
const eventsOf = (log: StoredSessionEvent[]) => (p: { id: string; types?: string[] }) => {
  if (!log.some((e) => e.sessionId === p.id) && p.id !== "known") throw Object.assign(new Error(`session ${p.id}`), { name: "NotFound" });
  return log.filter((e) => e.sessionId === p.id && (!p.types || p.types.includes(e.event.type)));
};

describe("session.answer", () => {
  it("hands the desktop's answer shape on as it came: several picks as a list, words of your own as they were typed", async () => {
    const answered: unknown[] = [];
    const rpc = fakeRpc({ sessions: [], items: [] }, { "sessions.respondPermission": (p: never) => { answered.push(p); return { ok: true }; } });
    await api().handle(channel(rpc), "session.answer", { id: "s1", requestId: "r1", decision: "allow", answers: { labels: ["bug", "my own"], team: "eng", token: "tok_live_123" } });
    // THE MUTANT: join a list into one string, as the Phase 1 phone did — a multi-select whose options
    // allow nothing of your own then loses every pick (`normalizeAnswers` matches values whole).
    expect(answered).toEqual([{ id: "s1", requestId: "r1", decision: "allow", answers: { labels: ["bug", "my own"], team: "eng", token: "tok_live_123" } }]);
    // An older phone's answer, one label per question, still goes.
    await api().handle(channel(rpc), "session.answer", { id: "s1", requestId: "r2", decision: "allow", answers: { "Which database?": "SQLite" } });
    expect(answered[1]).toMatchObject({ answers: { "Which database?": "SQLite" } });
  });
});

describe("home.get lists sessions as the sidebar does", () => {
  it("lists a sub-agent under nobody but its lead, and a child whose lead is gone as itself", async () => {
    const lists: Lists = {
      sessions: [
        session("lead", "s1", { activityAt: 10 }),
        session("sub-agent", "s1", { activityAt: 30, dispatchedBy: { kind: "agent_run", sessionId: "lead" } }),
        session("orphan", "s1", { activityAt: 20, dispatchedBy: { kind: "agent_run", sessionId: "deleted" } }),
        session("own", "s2", { activityAt: 5 }),
      ],
      items: ["lead", "sub-agent", "orphan"].map((id) => item(id, "s1", id)).concat(["own"].map((id) => item(id, "s2", id))),
    };
    const h = HomeSchema.parse(await api().handle(channel(fakeRpc(lists)), "home.get", {}));
    // THE MUTANTS: list every session with an item (the sub-agent comes back), or drop every dispatched
    // session (the orphan goes with nothing left to reach it by).
    expect(h.spaces.map((sp) => sp.sessions.map((r) => r.id))).toEqual([["orphan", "lead"], ["own"]]);
    expect(h.recent?.map((r) => r.id)).toEqual(["orphan", "lead", "own"]);
  });

  it("says on a lead's row how many sub-agents are its, and which of them has waited longest on you", async () => {
    const lists: Lists = {
      sessions: [
        session("lead", "s1", { activityAt: 10 }),
        session("first", "s1", { status: "waiting_permission", updatedAt: 40, dispatchedBy: { kind: "agent_run", sessionId: "lead" } }),
        session("longest", "s1", { status: "waiting_permission", updatedAt: 20, dispatchedBy: { kind: "browser_agent_run", sessionId: "lead" } }),
        session("working", "s1", { status: "running", updatedAt: 30, dispatchedBy: { kind: "agent_run", sessionId: "lead" } }),
        session("quiet", "s1", { activityAt: 5 }),
        session("orphan", "s1", { activityAt: 3, dispatchedBy: { kind: "agent_run", sessionId: "deleted" } }),
        session("opened-beside", "s1", { activityAt: 2, dispatchedBy: { kind: "session_open", sessionId: "lead" } }),
      ],
      items: ["lead", "first", "longest", "working", "quiet", "orphan", "opened-beside"].map((id) => item(id, "s1", id)),
    };
    const h = HomeSchema.parse(await api().handle(channel(fakeRpc(lists)), "home.get", {}));
    const said = (id: string) => {
      const r = h.spaces[0]!.sessions.find((s) => s.id === id)!;
      return [r.leadId, r.subagents, r.subagentsWaiting, r.subagentWaiting];
    };
    // THE MUTANTS: count every waiting session in the space (the lead's own count grows), take the
    // newest waiter instead of the longest, or give a session opened beside its agent a lead.
    expect(said("lead")).toEqual([undefined, 3, 2, "longest"]);
    expect(said("quiet")).toEqual([undefined, undefined, undefined, undefined]);
    expect(said("orphan")).toEqual(["deleted", undefined, undefined, undefined]);
    expect(said("opened-beside")).toEqual([undefined, undefined, undefined, undefined]);
    // Its sub-agents wait under it, not in Needs you.
    expect(h.needsYou).toEqual([]);
  });

  it("says which rows a schedule started, so a run reads apart from the session it is named like", async () => {
    const lists: Lists = {
      sessions: [
        session("by-hand", "s1", { activityAt: 10 }),
        session("run", "s1", { activityAt: 20, dispatchedBy: { kind: "run", sessionId: null } }),
        session("sub-agent", "s1", { activityAt: 5, dispatchedBy: { kind: "agent_run", sessionId: "gone" } }),
      ],
      items: [item("by-hand", "s1", "Check the build"), item("run", "s1", "Check the build"), item("sub-agent", "s1", "sub-agent")],
    };
    const h = HomeSchema.parse(await api().handle(channel(fakeRpc(lists)), "home.get", {}));
    // THE MUTANTS: mark every dispatched session, or none.
    expect(h.spaces[0]!.sessions.map((r) => [r.id, r.scheduled])).toEqual([["run", true], ["by-hand", undefined], ["sub-agent", undefined]]);
  });
});

it("previews two rows per Home section and pages Work within the chosen space", async () => {
  const sessions = [
    session("failed", "s1", { status: "error", activityAt: 70 }),
    session("waiting", "s1", { status: "waiting_permission", activityAt: 60 }),
    session("waiting-elsewhere", "s2", { status: "waiting_permission", activityAt: 50 }),
    session("result", "s2", { activityAt: 40, lastEventSeq: 2, teammateId: "mira",
      dispatchedBy: { kind: "agent_run", sessionId: "chat" } }),
    session("running", "s1", { status: "running", activityAt: 30 }),
    session("chat", "s2", { activityAt: 20, teammateId: "mira", teammateHome: true }),
    session("read", "s1", { activityAt: 10 }),
  ];
  const rpc = fakeRpc({ sessions, items: sessions.map((s) => item(s.id, s.spaceId, s.id)) });
  const phone = channel(rpc);
  const mobile = api();
  const home = HomeSchema.parse(await mobile.handle(phone, "home.get", {}));
  expect(home.forYou?.map(({ section, count, sessions: rows }) => [section, count, rows.map((r) => r.id)])).toEqual([
    ["needsYou", 3, ["waiting", "waiting-elsewhere"]], ["newResults", 1, ["result"]],
    ["working", 1, ["running"]], ["recent", 1, ["read"]],
  ]);
  const page = async (params: object) => MobileCalls["work.sessions"].result.parse(await mobile.handle(phone, "work.sessions", params));
  expect(await page({ spaceId: "s1", section: "needsYou", limit: 1 })).toMatchObject({ sessions: [{ id: "waiting" }], more: true });
  expect(await page({ spaceId: "s1", section: "needsYou", limit: 1, offset: 1 })).toMatchObject({ sessions: [{ id: "failed" }], more: false });
  expect(await page({ spaceId: "s2", section: "newResults" })).toMatchObject({ sessions: [{ id: "result", teammateId: "mira" }], more: false });
});

describe("session.seen", () => {
  /** A finished turn as the Mac logs it: what was said, the answer, then events that draw no row. */
  const turn = () => [
    stored("read", sessionEvent("user_message", { text: "carry on", attachments: [] })),
    stored("read", sessionEvent("assistant_text", { messageId: "m1", text: "done" })),
    stored("read", sessionEvent("usage", { costUsd: 0.1 } as never)),
    stored("read", sessionEvent("status", { status: "idle" })),
  ];

  const marks = async (log: StoredSessionEvent[], seen: (rows: number[]) => number, open = true) => {
    const marked: number[] = [];
    const rpc = fakeRpc({ sessions: [session("read", "s1", { lastEventSeq: log.at(-1)!.seq })], items: [item("read", "s1", "Read")] }, {
      "sessions.events": eventsOf(log) as never, "sessions.markSeen": (p: never) => { marked.push((p as { seq: number }).seq); return { ok: true }; },
    });
    const ctx = channel(rpc);
    const opened = open ? await api().handle(ctx, "session.open", { id: "read" }) as { rows: { seq: number }[] } : { rows: log.slice(0, 2) };
    await api().handle(ctx, "session.seen", { id: "read", seq: seen(opened.rows.map((r) => r.seq)) });
    return marked;
  };

  it("marks a session read through its last event once the phone has seen its newest row", async () => {
    const log = turn();
    // THE MUTANT: mark only as far as the phone said — the newest ROW — and the turn's usage and status
    // stay unread, so the Mac keeps calling the session unread after it was read on the phone.
    expect(await marks(log, (rows) => Math.max(...rows))).toEqual([log.at(-1)!.seq]);
  });

  it("marks only as far as the phone said when it has not reached the newest row, or does not have it open", async () => {
    const log = turn();
    expect(await marks(log, (rows) => Math.min(...rows))).toEqual([log[0]!.seq]);
    expect(await marks(log, () => log[1]!.seq, false)).toEqual([log[1]!.seq]);
  });
});

describe("session.unread", () => {
  it("asks the Mac to put the session's read mark back, and answers ok", async () => {
    // THE MUTANT: no case for the call, and the phone's "mark as unread" is an unknown method.
    const asked: string[] = [];
    const rpc = fakeRpc({ sessions: [session("read", "s1", { lastEventSeq: 6, seenSeq: 6 })], items: [item("read", "s1", "Read")] },
      { "sessions.markUnread": (p: never) => { asked.push((p as { id: string }).id); return { ok: true }; } });
    expect(await api().handle(channel(rpc), "session.unread", { id: "read" })).toEqual({ ok: true });
    expect(asked).toEqual(["read"]);
  });
});

describe("a home row's unread mark", () => {
  it("waits, as the sidebar's does, until the last sub-agent its session started is done", async () => {
    // A lead that ended its turn while its sub-agent still runs, and the same lead once it is done.
    const lists = (status: Session["status"]): Lists => ({
      sessions: [
        session("lead", "s1", { seenSeq: 3, lastEventSeq: 9 }),
        session("agent", "s1", { status, seenSeq: 0, lastEventSeq: 4, dispatchedBy: { kind: "agent_run", sessionId: "lead" } }),
      ],
      items: [item("lead", "s1", "Lead"), item("agent", "s1", "Agent")],
    });
    const unreadOf = async (status: Session["status"]) => (await home(lists(status))).spaces.flatMap((sp) => sp.sessions).find((r) => r.id === "lead")!.unread;
    expect(await unreadOf("running")).toBe(false);
    expect(await unreadOf("waiting_permission")).toBe(false);
    expect(await unreadOf("idle")).toBe(true);
  });
});

describe("a session row's agent, model and space, as the desktop names them", () => {
  it("names the agent and its model, and reads each space's icon", async () => {
    const h = HomeSchema.parse(await api().handle(channel(fakeRpc({
      spaces: [{ ...space("s1"), icon: "emoji:🌊" }, { ...space("s2"), icon: "code" }, { ...space("s3"), icon: "asset:01JASSET" }],
      sessions: [
        session("opus", "s1", { agentKind: "claude", model: "claude-opus-5-5", activityAt: 3 }),
        session("default", "s1", { agentKind: "claude", model: null, activityAt: 2 }),
        session("luna", "s2", { agentKind: "codex", model: "gpt-6-luna", activityAt: 1 }),
      ],
      items: [item("opus", "s1", "Opus"), item("default", "s1", "Default"), item("luna", "s2", "Luna")],
    }, { "agents.probe": () => [{ kind: "codex", available: true, version: "1", loggedIn: true, reason: null, models: [{ id: "gpt-6-luna", label: "GPT-6 Luna" }] }] })), "home.get", {}));
    const rows = h.spaces.flatMap((sp) => sp.sessions);
    expect(rows.map((r) => [r.id, r.agentName, r.agentMark, r.modelLabel])).toEqual([
      ["opus", "Claude", "claude", "Opus 5.5"], ["default", "Claude", "claude", "Default"], ["luna", "Codex", "openai", "GPT-6 Luna"],
    ]);
    expect(h.spaces.map((sp) => [sp.iconKind, sp.emoji ?? sp.glyph ?? null])).toEqual([["emoji", "🌊"], ["glyph", "code"], ["picture", null]]);
  });

  it("does not wait on a probe that has never answered: the curated names, or the id itself", async () => {
    const never = new Promise<never>(() => {});
    const started = Date.now();
    const h = HomeSchema.parse(await api().handle(channel(fakeRpc({
      sessions: [session("luna", "s1", { agentKind: "codex", model: "gpt-6-luna", activityAt: 2 }), session("opus", "s1", { agentKind: "claude", model: "claude-opus-5-5", activityAt: 1 })],
      items: [item("luna", "s1", "Luna"), item("opus", "s1", "Opus")],
    }, { "agents.probe": () => never })), "home.get", {}));
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(h.spaces[0]!.sessions.map((r) => r.modelLabel)).toEqual(["gpt-6-luna", "Opus 5.5"]);
  });

  it("names an opened session that pinned no model by the model its handshake reported", async () => {
    const log = [stored("ran", sessionEvent("init", { providerSessionId: "p1", model: "claude-opus-5-5[1m]", tools: [], cwd: "/tmp" }))];
    const rpc = fakeRpc({ sessions: [session("ran", "s1", { agentKind: "claude", model: null })], items: [item("ran", "s1", "Ran")] }, { "sessions.events": eventsOf(log) as never });
    const opened = MobileCalls["session.open"].result.parse(await api().handle(channel(rpc), "session.open", { id: "ran" }));
    expect(opened.session.modelLabel).toBe("Opus 5.5");
  });
});

describe("space.icon", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const assets = (dataText: string, mime = "image/png") => () => [{ id: "01JASSET", profileId: "p1", kind: "upload", mime, dataText, prompt: null, createdAt: 0 }];
  const withIcon = (icon: string, more: Partial<Record<MethodName, (p: never) => unknown>>) => fakeRpc({ spaces: [{ ...space("s1"), icon }], sessions: [], items: [] }, more);

  it("sends a space's own picture, and nothing for a glyph or an emoji", async () => {
    const got = await attempt(api(), withIcon("asset:01JASSET", { "iconAssets.list": assets(`data:image/png;base64,${png.toString("base64")}`) }), "space.icon", { id: "s1" });
    expect(got).toEqual({ ok: true, result: { mime: "image/png", data: png.toString("base64") } });
    const svg = await attempt(api(), withIcon("asset:01JASSET", { "iconAssets.list": assets("<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml") }), "space.icon", { id: "s1" });
    expect(svg).toMatchObject({ ok: true, result: { mime: "image/svg+xml", data: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64") } });
    expect(await attempt(api(), withIcon("code", {}), "space.icon", { id: "s1" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(api(), withIcon("asset:01JGONE", { "iconAssets.list": assets("data:image/png;base64,AA==") }), "space.icon", { id: "s1" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("refuses a picture too large for a phone", async () => {
    const big = Buffer.alloc(ICON_MAX_BYTES + 1, 1).toString("base64");
    expect(await attempt(api(), withIcon("asset:01JASSET", { "iconAssets.list": assets(`data:image/png;base64,${big}`) }), "space.icon", { id: "s1" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("session.changes and session.diff", () => {
  const files: TurnChanges["files"] = [
    { path: "src/app.ts", oldPath: null, status: "modified", additions: 2, deletions: 1 },
    { path: "src/new.ts", oldPath: "src/old.ts", status: "renamed", additions: 0, deletions: 0 },
  ];
  const turn: TurnChanges = { checkpointId: "01JCHECKPOINT", settledAt: 5, root: "/repo", afterTree: "a".repeat(40), files, totalFiles: 2 };
  const log = [stored("s1", sessionEvent("turn_changes", turn)), stored("other", sessionEvent("turn_changes", { ...turn, checkpointId: "01JOTHER" }))];
  const patch = (lines: FileDiff["hunks"][number]["lines"]): FileDiff => ({
    path: "src/app.ts", oldPath: null, staged: false, binary: false, truncated: false, truncatedReason: null, additions: 2, deletions: 1,
    hunks: [{ header: "function main()", oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines }],
  });
  const rig = (diff: FileDiff) => {
    const asked: unknown[] = [];
    const rpc = fakeRpc({ sessions: [], items: [] }, { "sessions.events": eventsOf(log) as never, "checkpoints.turnDiff": (p: never) => { asked.push(p); return diff; } });
    return { rpc, asked };
  };

  it("lists the files a turn changed, from that session's own record of it", async () => {
    const { rpc } = rig(patch([]));
    expect(await attempt(api(), rpc, "session.changes", { id: "s1", checkpointId: "01JCHECKPOINT" })).toEqual({ ok: true, result: { checkpointId: "01JCHECKPOINT", files, totalFiles: 2 } });
    // Another session's turn is no turn of this one.
    expect(await attempt(api(), rpc, "session.changes", { id: "s1", checkpointId: "01JOTHER" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("serves a changed file's patch as a unified diff, between the trees the turn recorded", async () => {
    const { rpc, asked } = rig(patch([
      { kind: "context", text: "import x", oldLine: 1, newLine: 1 }, { kind: "del", text: "old()", oldLine: 2, newLine: null },
      { kind: "add", text: "new()", oldLine: null, newLine: 2 }, { kind: "add", text: "more()", oldLine: null, newLine: 3 }, { kind: "meta", text: "No newline at end of file", oldLine: null, newLine: null },
    ]));
    const got = await attempt(api(), rpc, "session.diff", { id: "s1", checkpointId: "01JCHECKPOINT", path: "src/app.ts" });
    expect(got).toMatchObject({ ok: true, result: { path: "src/app.ts", status: "modified", from: 0, next: null, total: 8, lines: [
      "--- a/src/app.ts", "+++ b/src/app.ts", "@@ -1,2 +1,3 @@ function main()", " import x", "-old()", "+new()", "+more()", "\\ No newline at end of file",
    ] } });
    expect(MobileCalls["session.diff"].result.safeParse((got as { result: unknown }).result).success).toBe(true);
    expect(asked).toEqual([{ id: "01JCHECKPOINT", afterTree: turn.afterTree, path: "src/app.ts", oldPath: null }]);
  });

  it("refuses a path the turn did not change, and never asks git about it", async () => {
    const { rpc, asked } = rig(patch([]));
    // THE MUTANT: diff whatever path the phone names — then a phone reads any file in the repository.
    for (const path of ["src/secret.env", "/etc/passwd", "../src/app.ts", "src/old.ts"]) {
      expect(await attempt(api(), rpc, "session.diff", { id: "s1", checkpointId: "01JCHECKPOINT", path }), path).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
    expect(await attempt(api(), rpc, "session.diff", { id: "s1", checkpointId: "01JOTHER", path: "src/app.ts" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(asked).toEqual([]);
  });

  it("pages a long patch so that no answer nears the relay's 1 MiB, and the pages join into the whole", async () => {
    // 4,000 lines of 400 escaped control characters each — 2,400 bytes a line as JSON — and one line
    // far longer than a phone should be sent whole.
    const nasty = "\u0001".repeat(400);
    const lines = Array.from({ length: 4_000 }, (_, i) => ({ kind: "add" as const, text: i === 7 ? "x".repeat(50_000) : `${i}${nasty}`, oldLine: null, newLine: i + 1 }));
    const { rpc } = rig(patch(lines));
    const pages: string[][] = [];
    for (let from: number | null = 0; from !== null;) {
      const got = await attempt(api(), rpc, "session.diff", { id: "s1", checkpointId: "01JCHECKPOINT", path: "src/app.ts", from });
      if (!got.ok) throw new Error(got.message);
      const page = got.result as { lines: string[]; next: number | null; from: number; total: number };
      // THE MUTANT: send the whole patch in one answer — this one would be about 9.6 MB.
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(DIFF_PAGE_BYTES + 4_096);
      expect(page.from).toBe(pages.flat().length);
      pages.push(page.lines);
      from = page.next;
    }
    const all = pages.flat();
    expect(all).toHaveLength(4_003);
    expect(all[10]!.length).toBeLessThan(4_100);
    expect(all[10]).toMatch(/cut at 4000 characters\)$/);
    expect(all.at(-1)).toBe(`+3999${nasty}`);
  });
});

describe("session.file", () => {
  /** A session that made `made`, and a fake downscaler that records what it was asked to read. */
  function rig(made: { path: string; size: number }[], downscale?: Downscale) {
    const log = [stored("s1", sessionEvent("files_made", { settledAt: 1, files: made, totalFiles: made.length }))];
    return { rpc: fakeRpc({ sessions: [], items: [] }, { "sessions.events": eventsOf(log) as never }), a: api(downscale) };
  }

  it("previews only a file the session's turns made, and refuses every other path", async () => {
    const dir = tempDir("realm-made-");
    writeFileSync(join(dir, "made.md"), "# Notes\n");
    writeFileSync(join(dir, "beside.md"), "not made by the turn\n");
    const { rpc, a } = rig([{ path: join(dir, "made.md"), size: 8 }]);
    expect(await attempt(a, rpc, "session.file", { id: "s1", path: join(dir, "made.md") })).toMatchObject({ ok: true, result: { name: "made.md", preview: { kind: "text", text: "# Notes\n", truncated: false } } });
    // THE MUTANT: drop the check against `files_made`, and these are read like any other.
    for (const path of [join(dir, "beside.md"), "/etc/hosts", `${dir}/../${dir.split("/").at(-1)}/made.md`, join(dir, "made.md/..")]) {
      expect(await attempt(a, rpc, "session.file", { id: "s1", path }), path).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
    // Another session's files are not this one's.
    expect(await attempt(a, rpc, "session.file", { id: "other", path: join(dir, "made.md") })).toMatchObject({ ok: false });
  });

  it("opens a report and a PDF the desktop lists under the turn, and still nothing beside them", async () => {
    const dir = tempDir("realm-made-");
    writeFileSync(join(dir, "report.md"), "# Report\n");
    writeFileSync(join(dir, "a.pdf"), "%PDF-1.4\n");
    writeFileSync(join(dir, "beside.md"), "not made by the turn\n");
    const made = (name: string, kind: "document" | "pdf") => ({ path: join(dir, name), kind, size: 9, change: "made" as const });
    const log = [stored("s1", sessionEvent("turn_deliverables", { settledAt: 1, startedAfterSeq: null, files: [made("report.md", "document"), made("a.pdf", "pdf")], totalFiles: 2 }))];
    const rpc = fakeRpc({ sessions: [], items: [] }, { "sessions.events": eventsOf(log) as never });
    // THE MUTANT: check only against `files_made`, and the phone lists the report but cannot open it.
    expect(await attempt(api(), rpc, "session.file", { id: "s1", path: join(dir, "report.md") })).toMatchObject({ ok: true, result: { name: "report.md", preview: { kind: "text", text: "# Report\n" } } });
    expect(await attempt(api(), rpc, "session.fileData", { id: "s1", path: join(dir, "a.pdf") })).toMatchObject({ ok: true, result: { name: "a.pdf", next: null } });
    expect(await attempt(api(), rpc, "session.file", { id: "s1", path: join(dir, "beside.md") })).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("refuses a listed path that has become a link, which could point anywhere", async () => {
    const dir = tempDir("realm-made-");
    writeFileSync(join(dir, "secret.txt"), "the key\n");
    symlinkSync(join(dir, "secret.txt"), join(dir, "shot.png"));
    const { rpc, a } = rig([{ path: join(dir, "shot.png"), size: 10 }], async () => { throw new Error("must not be read"); });
    expect(await attempt(a, rpc, "session.file", { id: "s1", path: join(dir, "shot.png") })).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("sends the head of a long text, cut on a whole character, and says it was cut", async () => {
    const dir = tempDir("realm-made-");
    const body = `${"a".repeat(TEXT_HEAD_BYTES - 1)}é${"b".repeat(5_000)}`;
    writeFileSync(join(dir, "log.txt"), body);
    const { rpc, a } = rig([{ path: join(dir, "log.txt"), size: Buffer.byteLength(body) }]);
    const got = await attempt(a, rpc, "session.file", { id: "s1", path: join(dir, "log.txt") });
    expect(got).toMatchObject({ ok: true, result: { preview: { kind: "text", truncated: true } } });
    const text = ((got as { result: { preview: { text: string } } }).result.preview.text);
    // "é" is two bytes and straddles the cut: it is left out rather than sent half.
    expect(text).toBe("a".repeat(TEXT_HEAD_BYTES - 1));
  });

  it("sends a picture made smaller, at most PREVIEW_MAX_BYTES, and nothing for one that will not get that small", async () => {
    const dir = tempDir("realm-made-");
    writeFileSync(join(dir, "shot.png"), "png bytes");
    const asked: [string, number, number][] = [];
    const small: Downscale = async (path, px, q) => { asked.push([path, px, q]); return Buffer.from("jpeg"); };
    const one = rig([{ path: join(dir, "shot.png"), size: 9 }], small);
    expect(await attempt(one.a, one.rpc, "session.file", { id: "s1", path: join(dir, "shot.png") })).toMatchObject({ ok: true, result: { mime: "image/png", preview: { kind: "image", mime: "image/jpeg", data: Buffer.from("jpeg").toString("base64") } } });
    expect(asked).toEqual([[join(dir, "shot.png"), 1024, 70]]);
    const huge: Downscale = async () => Buffer.alloc(PREVIEW_MAX_BYTES + 1);
    const two = rig([{ path: join(dir, "shot.png"), size: 9 }], huge);
    expect(await attempt(two.a, two.rpc, "session.file", { id: "s1", path: join(dir, "shot.png") })).toMatchObject({ ok: true, result: { preview: { kind: "none" } } });
  });

  it("says a listed file that is gone is gone", async () => {
    const dir = tempDir("realm-made-");
    mkdirSync(join(dir, "sub"));
    const { rpc, a } = rig([{ path: join(dir, "gone.png"), size: 1 }, { path: join(dir, "sub"), size: 1 }]);
    expect(await attempt(a, rpc, "session.file", { id: "s1", path: join(dir, "gone.png") })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(a, rpc, "session.file", { id: "s1", path: join(dir, "sub") })).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });
});

describe("session.file, for the pictures a session's tool rows show", () => {
  const png = (path: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, "png bytes"); return path; };
  const small: Downscale = async () => Buffer.from("jpeg");

  /** A home whose session s1 Read one picture and ran a screenshot tool, s2 Read another, and s1 also
   *  Read a source file and a picture under `.ssh`. */
  function rig() {
    const home = tempDir("realm-home-"), dir = tempDir("realm-shots-");
    const read = png(join(dir, "read.png")), theirs = png(join(dir, "theirs.png")), secret = png(join(dir, ".ssh", "key.png"));
    const shot = png(join(home, "tool-images", "s1", "toolu_2-0.png")), theirShot = png(join(home, "tool-images", "s2", "toolu_9-0.png"));
    writeFileSync(join(dir, "app.ts"), "export {}\n");
    const call = (id: string, name: string, input: Record<string, unknown>) => sessionEvent("tool_call", { toolUseId: id, name, input, parentToolUseId: null });
    const log = [
      stored("s1", call("toolu_1", "Read", { file_path: read })),
      stored("s1", call("toolu_2", "mcp__realm__realm-browser__browser_screenshot", {})),
      stored("s1", sessionEvent("tool_result", { toolUseId: "toolu_2", content: "[image]", isError: false, images: [{ path: shot, mime: "image/png" }] })),
      stored("s1", call("toolu_3", "Read", { file_path: join(dir, "app.ts") })),
      stored("s1", call("toolu_4", "Read", { file_path: secret })),
      stored("s2", call("toolu_8", "Read", { file_path: theirs })),
      stored("s2", sessionEvent("tool_result", { toolUseId: "toolu_9", content: "[image]", isError: false, images: [{ path: theirShot, mime: "image/png" }] })),
    ];
    const rpc = fakeRpc({ sessions: [], items: [] }, { "sessions.events": eventsOf(log) as never });
    return { rpc, a: api(small, home), read, shot, theirs, theirShot, secret, source: join(dir, "app.ts") };
  }

  it("previews a picture this session's tool call named, and one its screenshot tool returned", async () => {
    const { rpc, a, read, shot } = rig();
    // THE MUTANT: leave `toolPicture` out of `mayRead`, and both are refused as files nobody listed.
    for (const path of [read, shot]) {
      expect(await attempt(a, rpc, "session.file", { id: "s1", path }), path).toMatchObject({ ok: true, result: { preview: { kind: "image" } } });
      expect(await attempt(a, rpc, "session.fileData", { id: "s1", path }), path).toMatchObject({ ok: true });
    }
  });

  it("refuses another session's pictures, both named and returned", async () => {
    const { rpc, a, theirs, theirShot } = rig();
    // THE MUTANT: search every session's tool calls, or trust any path under tool-images.
    for (const path of [theirs, theirShot]) {
      expect(await attempt(a, rpc, "session.file", { id: "s1", path }), path).toMatchObject({ ok: false, code: "FORBIDDEN" });
      expect(await attempt(a, rpc, "session.fileData", { id: "s1", path, from: 0 }), path).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
  });

  it("refuses a file a tool named that is not a picture", async () => {
    const { rpc, a, source } = rig();
    // THE MUTANT: allow any path a tool call named, and a Read of source code is a file a phone can fetch.
    expect(await attempt(a, rpc, "session.file", { id: "s1", path: source })).toMatchObject({ ok: false, code: "FORBIDDEN", message: "That file is not one this session made or was sent." });
  });

  it("still refuses a picture a tool named under a secret folder", async () => {
    const { rpc, a, secret } = rig();
    expect(await attempt(a, rpc, "session.file", { id: "s1", path: secret })).toEqual({ ok: false, code: "FORBIDDEN", message: SECRET_REFUSAL });
  });
});

describe("home.get, one profile at a time", () => {
  /** `n` listed sessions in a space, each active an hour after the last from `from`. */
  const many = (n: number, spaceId: string, prefix: string, from: number): { sessions: Session[]; items: Item[] } => {
    const sessions = Array.from({ length: n }, (_, i) => session(`${prefix}${i}`, spaceId, { activityAt: from + i * 3_600_000 }));
    return { sessions, items: sessions.map((s) => item(s.id, spaceId, s.id)) };
  };
  const work = many(45, "s1", "work-", 1_000_000);
  const school = many(3, "s2", "school-", 200_000_000);
  const lists: Lists = {
    profiles: [profile("p1", "Work", "briefcase-01"), profile("p2", "School", "emoji:🎓"), profile("p3", "Personal", "asset:01JASSET")],
    spaces: [space("s1", "p1"), space("s2", "p2"), space("s3", "p3")],
    sessions: [
      ...work.sessions, ...school.sessions,
      session("asks", "s1", { status: "waiting_permission", updatedAt: 10 }), session("permits", "s1", { status: "waiting_permission", updatedAt: 20 }),
      session("failed", "s2", { status: "error", lastEventSeq: 9, updatedAt: 30 }),
      session("put-away", "s1", { activityAt: 999_999_999_999 }), session("quick", "s1", { activityAt: 999_999_999_998 }),
    ],
    items: [...work.items, ...school.items, item("asks", "s1", "Asks"), item("permits", "s1", "Permits"), item("failed", "s2", "Failed"),
      item("put-away", "s1", "Put away", { archived: true })],
    settings: { "ui.quickChat": { sessionId: "quick", pos: null } },
  };
  const get = async (params: unknown) => HomeSchema.parse(await api().handle(channel(fakeRpc(lists)), "home.get", params));

  it("lists every profile in the desktop's order, each with how many Needs you lists in it, its icon read", async () => {
    const h = await get({});
    // THE MUTANT: count Needs you across every profile, and each profile says 3.
    expect(h.profiles?.map((p) => [p.id, p.name, p.needsYou])).toEqual([["p1", "Work", 2], ["p2", "School", 1], ["p3", "Personal", 0]]);
    expect(h.profiles?.map((p) => [p.iconKind, p.glyph ?? p.emoji ?? null])).toEqual([["glyph", "briefcase-01"], ["emoji", "🎓"], ["picture", null]]);
    expect(h.spaces.map((sp) => sp.profileId)).toEqual(["p1", "p2", "p3"]);
  });

  it("gathers recent in the profile asked for, newest first and at most RECENT_LIMIT, and keeps Needs you every profile's", async () => {
    const h = await get({ profileId: "p1" });
    expect(h.profileId).toBe("p1");
    // THE MUTANTS: no cut (45 rows), oldest first, or every profile's sessions in the list.
    expect(h.recent).toHaveLength(RECENT_LIMIT);
    expect(h.recent!.map((r) => r.id)).toEqual(Array.from({ length: RECENT_LIMIT }, (_, i) => `work-${44 - i}`));
    expect(h.needsYou.map((r) => r.id)).toEqual(["asks", "permits", "failed"]);
    // What Home lists of each space is every profile's, as it was: the newest five, and how many more.
    expect(h.spaces.map((sp) => [sp.sessions.map((r) => r.id), sp.more])).toEqual([
      [["work-44", "work-43", "work-42", "work-41", "work-40"], 42], [["school-2", "school-1", "school-0", "failed"], 0], [[], 0],
    ]);
  });

  it("gathers recent from every profile without one, and for a profile the Mac no longer has, and says so", async () => {
    for (const params of [{}, { profileId: "01JGONEPROFILE000000000000" }]) {
      const h = await get(params);
      expect(h.profileId).toBeNull();
      expect(h.recent!.slice(0, 4).map((r) => r.id)).toEqual(["school-2", "school-1", "school-0", "work-44"]);
      // An archived session and the quick chat are no rows, however recent.
      expect(h.recent!.map((r) => r.id)).not.toContain("put-away");
      expect(h.recent!.map((r) => r.id)).not.toContain("quick");
    }
  });

  it("puts on every row when the session was made, and the reasoning level and permissions it was given", async () => {
    const h = HomeSchema.parse(await api().handle(channel(fakeRpc({
      sessions: [session("planning", "s1", { agentKind: "claude", createdAt: 77, effort: "xhigh", permissionMode: "plan" })],
      items: [item("planning", "s1", "Planning")],
    })), "home.get", {}));
    expect(h.recent?.[0]).toMatchObject({ id: "planning", createdAt: 77, effort: "xhigh", permissionMode: "plan" });
    expect(h.spaces[0]!.sessions[0]).toMatchObject({ createdAt: 77, effort: "xhigh", permissionMode: "plan" });
  });

  it("reads every session whole for its rows, where sessions.listAll's list rows carry no options", async () => {
    const rpc = fakeRpc({
      sessions: [session("opus", "s1", { agentKind: "claude", model: "claude-opus-5-5", effort: "high", permissionMode: "acceptEdits", status: "waiting_permission" })],
      items: [item("opus", "s1", "On Opus")],
    });
    const h = HomeSchema.parse(await api().handle(channel(rpc), "home.get", {}));
    for (const row of [h.needsYou[0], h.spaces[0]!.sessions[0], h.recent?.[0]]) {
      expect(row).toMatchObject({ id: "opus", model: "claude-opus-5-5", effort: "high", permissionMode: "acceptEdits" });
    }
    expect(rpc.calls).toContain("sessions.listAllFull");
  });
});

describe("Home's order is the conversation's", () => {
  // `talked` moved last; `tweaked` was given another model since, and `seen` was read since: both rows
  // were written later than `talked`'s, and neither conversation moved.
  const lists: Lists = {
    sessions: [
      session("seen", "s1", { activityAt: 50, updatedAt: 950, lastEventSeq: 4, seenSeq: 4 }),
      session("tweaked", "s1", { activityAt: 100, updatedAt: 900, model: "fake" }),
      session("talked", "s1", { activityAt: 200, updatedAt: 100 }),
    ],
    items: [item("seen", "s1", "Seen"), item("tweaked", "s1", "Tweaked"), item("talked", "s1", "Talked")],
  };

  it("lists a space's few, recent and a space's pages by when each conversation last moved, and says when", async () => {
    const rpc = fakeRpc(lists);
    const h = HomeSchema.parse(await api().handle(channel(rpc), "home.get", {}));
    const page = MobileCalls["space.sessions"].result.parse(await api().handle(channel(rpc), "space.sessions", { id: "s1" }));
    // THE MUTANT: order by `updatedAt`, and a row moves up for having been read or set up again.
    for (const rows of [h.spaces[0]!.sessions, h.recent!, page.sessions]) expect(rows.map((r) => r.id)).toEqual(["talked", "tweaked", "seen"]);
    expect(h.recent!.map((r) => [r.activityAt, r.updatedAt])).toEqual([[200, 100], [100, 900], [50, 950]]);
  });

  it("breaks a tie by the newer session, then by id, whatever order the Mac's lists come in", async () => {
    const tied = (order: string[]) => fakeRpc({
      sessions: order.map((id) => session(id, "s1", { activityAt: 10, createdAt: id === "a" ? 2 : 1 })),
      items: order.map((id) => item(id, "s1", id)),
    });
    for (const order of [["b", "c", "a"], ["a", "c", "b"], ["c", "b", "a"]]) {
      const rpc = tied(order);
      const h = HomeSchema.parse(await api().handle(channel(rpc), "home.get", {}));
      // THE MUTANTS: no tie-break past `activityAt` (the lists' own order), or none past `createdAt`.
      expect(h.recent!.map((r) => r.id), order.join("")).toEqual(["a", "c", "b"]);
      const pages = [];
      for (let offset = 0; offset < 3; offset++) {
        pages.push(...MobileCalls["space.sessions"].result.parse(await api().handle(channel(rpc), "space.sessions", { id: "s1", offset, limit: 1 })).sessions.map((r) => r.id));
      }
      expect(pages).toEqual(["a", "c", "b"]);
    }
  });
});

describe("space.sessions", () => {
  const sessions = Array.from({ length: 7 }, (_, i) => session(`s1-${i}`, "s1", { activityAt: 100 + i }));
  const rpc = fakeRpc({
    sessions: [...sessions, session("archived", "s1", { activityAt: 1_000 }), session("quick", "s1", { activityAt: 999 }), session("elsewhere", "s2", { activityAt: 998 })],
    items: [...sessions.map((s) => item(s.id, "s1", s.id)), item("archived", "s1", "Archived", { archived: true }), item("elsewhere", "s2", "Elsewhere")],
  });
  const page = async (offset: number, limit: number) => {
    const got = await attempt(api(), rpc, "space.sessions", { id: "s1", offset, limit });
    if (!got.ok) throw new Error(got.message);
    return MobileCalls["space.sessions"].result.parse(got.result);
  };

  it("pages a space's listed sessions, newest first, by Home's rule, and says when there are more", async () => {
    const pages = [await page(0, 3), await page(3, 3), await page(6, 3)];
    // THE MUTANT: `more` read without the offset, and the last page says there is more after it.
    expect(pages.map((p) => [p.sessions.map((r) => r.id), p.more])).toEqual([
      [["s1-6", "s1-5", "s1-4"], true], [["s1-3", "s1-2", "s1-1"], true], [["s1-0"], false],
    ]);
    expect(await page(7, 3)).toEqual({ sessions: [], more: false });
  });

  it("refuses a space it does not have, and a page larger than a hundred", async () => {
    expect(await attempt(api(), rpc, "space.sessions", { id: "gone" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(api(), rpc, "space.sessions", { id: "s1", limit: 101 })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
  });
});

const probeRow = (kind: string, extra: Record<string, unknown> = {}) => ({ kind, available: true, version: "1", loggedIn: true, reason: null, models: null, ...extra });

describe("session.options", () => {
  const options = async (s: Session, more: Partial<Record<MethodName, (p: never) => unknown>> = {}, settings: Record<string, unknown> = {}) => {
    const got = await attempt(api(), fakeRpc({ sessions: [s], items: [], settings }, more), "session.options", { id: s.id });
    if (!got.ok) throw new Error(got.message);
    return MobileCalls["session.options"].result.parse(got.result);
  };

  it("offers a Claude session the desktop picker's models, each with the levels Claude Code said it takes, and its modes and rungs", async () => {
    const o = await options(session("opus", "s1", { agentKind: "claude", model: "claude-opus-5-5", effort: "high", permissionMode: "acceptEdits" }), {},
      { "models.efforts": { "claude:claude-haiku-4-5": [] }, "sessions.midTurnMode": "steer" });
    expect(o).toMatchObject({ model: "claude-opus-5-5", modelLabel: "Opus 5.5", effort: "high", permissionMode: "acceptEdits", midTurn: "steer", attachments: SEND_LIMITS });
    // A session given a model cannot be put back on the default, so the default is not offered.
    expect(o.agent.models.map((m) => [m.id, m.label])).toEqual(AGENT_MODELS.claude.map((m) => [m.id, m.label.replace(/^Claude /, "")]));
    const opus = o.agent.models.find((m) => m.id === "claude-opus-5-5")!;
    expect(opus.efforts?.map((e) => e.label)).toEqual(["Low", "Medium", "High", "XHigh", "Max"]);
    expect(opus.defaultEffort).toBe("high");
    expect(o.agent.models.find((m) => m.id === "claude-haiku-4-5")).not.toHaveProperty("efforts");
    expect(o.agent).toMatchObject({ kind: "claude", name: "Claude", mark: "claude", available: true, note: null, efforts: [], steerNote: steerNote("claude") });
    expect(o.agent.defaultEffort).toBeUndefined();
    expect(o.agent.modes.map((m) => m.label)).toEqual(["Build", "Plan", "Ask"]);
    expect(o.agent.permissions).toEqual(PERMISSION_MODES.map(({ id, label }) => ({ id, label })));
  });

  it("leads with the agent's default for a session that pinned no model; the Mac's mid-turn choice is Queue unless it says Steer", async () => {
    const o = await options(session("fresh", "s1", { agentKind: "claude", model: null }));
    // No probe has said which model Claude Code runs by default, so neither names the curated list's first.
    expect(o.agent.models[0]).toMatchObject({ id: null, label: "Default", defaultEffort: "high" });
    expect(o).toMatchObject({ modelLabel: "Default", midTurn: "queue" });
  });

  it("reads an unprobed default's levels off the model DEFAULT_MODEL_LABEL names, not the newest at the list's head", async () => {
    const info = (label: string, efforts: string[]) => ({ key: canonicalModelKey(label), label, vendor: "Anthropic", priceIn: null, priceOut: null, context: null, efforts, blurb: null });
    const rows = [info("Claude Fable 5.2", ["low", "medium"]), info("Claude Fable 5.1", ["low", "high", "max"])];
    const o = await options(session("fresh", "s1", { agentKind: "claude", model: null }), {}, { [MODEL_CATALOG_KEY]: { rows } });
    expect(o.agent.models[0]!.efforts?.map((e) => e.id)).toEqual(["low", "high", "max"]);
  });

  it("names a session that pinned no model by the default its CLI marks, and by the model its handshake reported once it has run", async () => {
    const models = [{ id: "claude-fable-5-1", label: "Claude Fable 5.1" }, { id: "claude-opus-5-5", label: "Claude Opus 5.5", isDefault: true }];
    const probe = { "agents.probe": () => [probeRow("claude", { models })] };
    const fresh = await options(session("fresh", "s1", { agentKind: "claude", model: null }), probe);
    expect(fresh.modelLabel).toBe("Opus 5.5");
    expect(fresh.agent.models[0]).toMatchObject({ id: null, label: "Opus 5.5" });

    const init = (model: string) => ({ "sessions.events": eventsOf([stored("ran", sessionEvent("init", { providerSessionId: "p1", model, tools: [], cwd: "/tmp" }))]) as never });
    const ran = await options(session("ran", "s1", { agentKind: "claude", model: null }), init("claude-sonnet-5-5[1m]"));
    expect(ran.modelLabel).toBe("Sonnet 5.5");
    expect(ran.agent.models[0]).toMatchObject({ id: null, label: "Sonnet 5.5" });
    expect((await options(session("ran", "s1", { agentKind: "claude", model: null }), { ...probe, ...init("claude-sonnet-5-5") })).modelLabel).toBe("Sonnet 5.5");
    // A pinned model is what the next turn runs, whatever an earlier one reported.
    expect((await options(session("ran", "s1", { agentKind: "claude", model: "claude-haiku-4-5" }), init("claude-sonnet-5-5"))).modelLabel).toBe("Haiku 4.5");
  });

  it("reads Codex's models and each one's levels off the Mac's probe, the default's off the model its catalog marks", async () => {
    const models = [
      { id: "gpt-6-astra", label: "GPT-6 Astra", isDefault: true, efforts: ["low", "medium", "high"], defaultEffort: "medium" },
      { id: "gpt-6-luna", label: "GPT-6 Luna", efforts: ["low"], defaultEffort: "low" },
      { id: "gpt-6-plain", label: "GPT-6 Plain" },
    ];
    const o = await options(session("cx", "s1", { agentKind: "codex", model: null }), { "agents.probe": () => [probeRow("codex", { models })] });
    expect(o.agent.models.map((m) => [m.id, m.label, m.efforts?.map((e) => e.id) ?? null, m.defaultEffort ?? null])).toEqual([
      [null, "GPT-6 Astra", ["low", "medium", "high"], "medium"], ["gpt-6-astra", "GPT-6 Astra", ["low", "medium", "high"], "medium"],
      ["gpt-6-luna", "GPT-6 Luna", ["low"], "low"], ["gpt-6-plain", "GPT-6 Plain", null, null],
    ]);
    expect(o.agent.steerNote).toBe(steerNote("codex"));
  });

  it("offers an ACP agent the modes it named and its own reasoning levels, and no rungs, which Realm can't set on it", async () => {
    const init = sessionEvent("init", {
      providerSessionId: "c1", model: "composer-2", tools: [], cwd: "/tmp",
      availableModes: [{ id: "agent", name: "Agent" }, { id: "plan", name: "Plan" }], efforts: [{ id: "fast", label: "Fast" }, { id: "deep", label: "deep" }], defaultEffort: "fast",
    });
    const o = await options(session("cur", "s1", { agentKind: "acp:cursor", model: null }), { "sessions.events": eventsOf([stored("cur", init)]) as never });
    expect(o.agent.modes.map((m) => m.id)).toEqual(["build", "plan"]);
    expect(o.agent.permissions).toEqual([]);
    expect(o.agent.efforts).toEqual([{ id: "fast", label: "Fast" }, { id: "deep", label: "Deep" }]);
    // THE MUTANT: no default, and the phone cannot say which level runs while none is chosen.
    expect(o.agent.defaultEffort).toBe("fast");
    // No catalog names it, so the default is the id its handshake reported.
    expect(o.agent.models).toEqual([{ id: null, label: "composer-2" }]);
  });

  it("offers Claude Ultra only where its handshake says the model can run it, and says Max where it cannot", async () => {
    const init = (model: string, ultra: { ultracodeAvailable?: boolean; ultracodeApplied?: boolean } = {}) =>
      sessionEvent("init", { providerSessionId: "p1", model, tools: [], cwd: "/tmp", ...ultra });
    const opus = (effort: string, ...events: ReturnType<typeof init>[]) =>
      options(session("u", "s1", { agentKind: "claude", model: "claude-opus-5-5", effort }), { "sessions.events": eventsOf(events.map((e) => stored("u", e))) as never });
    const ids = (o: Awaited<ReturnType<typeof opus>>) => o.agent.models.find((m) => m.id === "claude-opus-5-5")!.efforts?.map((e) => e.id);

    expect(ids(await opus("high", init("claude-opus-5-5")))).not.toContain("ultra");
    const offered = await opus("ultra", init("claude-opus-5-5", { ultracodeAvailable: true, ultracodeApplied: false }));
    expect(ids(offered)).toEqual(["low", "medium", "high", "xhigh", "max", "ultra"]);
    // Picked while no engine runs: the last handshake said ultracode was off, and the next turn starts at Ultra.
    expect(offered.effort).toBe("ultra");
    // The answers arrive a round trip after the handshake, and a later handshake on the same model keeps them.
    const kept = await opus("ultra", init("claude-opus-5-5", { ultracodeAvailable: true, ultracodeApplied: true }), init("claude-opus-5-5"));
    expect(ids(kept)).toContain("ultra");
    expect(kept.effort).toBe("ultra");
    // Another model has to earn them again.
    const moved = await opus("ultra", init("claude-opus-5-5", { ultracodeAvailable: true, ultracodeApplied: true }), init("claude-sonnet-5-5"));
    expect(ids(moved)).not.toContain("ultra");
    expect(moved.effort).toBe("max");
  });

  it("offers Codex Ultra where its catalog lists it, and reports it as asked", async () => {
    const models = [{ id: "gpt-6-astra", label: "GPT-6 Astra", isDefault: true, efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], defaultEffort: "low" }];
    const o = await options(session("cx", "s1", { agentKind: "codex", model: "gpt-6-astra", effort: "ultra" }), { "agents.probe": () => [probeRow("codex", { models })] });
    expect(o.agent.models.find((m) => m.id === "gpt-6-astra")!.efforts?.at(-1)).toEqual({ id: "ultra", label: "Ultra" });
    expect(o.effort).toBe("ultra");
  });

  it("answers at once on the curated models while no probe has answered, and asks only the session's agent", async () => {
    const never = new Promise<never>(() => {});
    const asked: unknown[] = [];
    const started = Date.now();
    const o = await options(session("opus", "s1", { agentKind: "claude", model: "claude-opus-5-5" }), {
      "agents.probe": () => never, "agents.probeOne": (p: never) => { asked.push(p); return never; },
    });
    // THE MUTANT: wait on the agent's own probe without a limit, and the sheet never opens.
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(asked).toEqual([{ kind: "claude" }]);
    expect(o.agent.models.map((m) => m.id)).toEqual(AGENT_MODELS.claude.map((m) => m.id));
  });

  it("takes the agent's own probe when the Mac has made none of every agent", async () => {
    const o = await options(session("cx", "s1", { agentKind: "codex", model: "gpt-6-luna" }), {
      "agents.probe": () => new Promise(() => {}), "agents.probeOne": () => probeRow("codex", { models: [{ id: "gpt-6-luna", label: "GPT-6 Luna" }] }),
    });
    expect(o.modelLabel).toBe("GPT-6 Luna");
    expect(o.agent.models.map((m) => m.id)).toEqual(["gpt-6-luna"]);
  });
});

describe("session.configure", () => {
  /** A session the fake's `sessions.setOptions` changes in place, as the server's does, and what it was asked. */
  function rig(s: Session, settings: Record<string, unknown> = {}) {
    const sessions = [s];
    const set: unknown[] = [];
    const rpc = fakeRpc({ sessions, items: [], settings }, {
      "sessions.setOptions": ((p: { id: string } & Record<string, unknown>) => { const { id: _id, ...o } = p; set.push(o); return Object.assign(sessions[0]!, o); }) as never,
    });
    const configure = async (c: Record<string, unknown>) => attempt(api(), rpc, "session.configure", { id: s.id, ...c });
    return { set, configure };
  }

  it("puts Plan and Ask on the permission mode, and Build back on the Mac's default for new sessions", async () => {
    const { set, configure } = rig(session("c", "s1", { agentKind: "claude", permissionMode: "bypassPermissions" }), { "sessions.defaultPermissionMode": "acceptEdits" });
    const planned = await configure({ mode: "plan" });
    expect(planned).toMatchObject({ ok: true, result: { permissionMode: "plan" } });
    await configure({ mode: "ask" });
    await configure({ mode: "build" });
    expect(set).toEqual([{ permissionMode: "plan" }, { permissionMode: "ask" }, { permissionMode: "acceptEdits" }]);
  });

  it("keeps a session's own rung when it is in Build already, and takes a rung chosen without a mode as Build on it", async () => {
    const { set, configure } = rig(session("c", "s1", { agentKind: "claude", permissionMode: "bypassPermissions" }), { "sessions.defaultPermissionMode": "acceptEdits" });
    // THE MUTANT: Build always means the Mac's default, and a session on Full access is quietly lowered.
    await configure({ mode: "build" });
    expect(set).toEqual([]);
    await configure({ mode: "plan" });
    await configure({ permission: "default" });
    expect(set).toEqual([{ permissionMode: "plan" }, { permissionMode: "default" }]);
  });

  it("goes back to Ask each time from Plan when the Mac's default is not a rung", async () => {
    const { set, configure } = rig(session("c", "s1", { agentKind: "claude", permissionMode: "ask" }), { "sessions.defaultPermissionMode": "plan" });
    await configure({ mode: "build" });
    expect(set).toEqual([{ permissionMode: "default" }]);
  });

  it("sets a model and a level together, checking the level against the model chosen with it", async () => {
    const { set, configure } = rig(session("c", "s1", { agentKind: "claude", model: "claude-haiku-4-5" }), { "models.efforts": { "claude:claude-haiku-4-5": [] } });
    expect(await configure({ effort: "max" })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    const both = await configure({ model: "claude-sonnet-5", effort: "max" });
    expect(both).toMatchObject({ ok: true, result: { model: "claude-sonnet-5", modelLabel: "Sonnet 5", effort: "max" } });
    await configure({ effort: null });
    expect(set).toEqual([{ model: "claude-sonnet-5", effort: "max" }, { effort: null }]);
  });

  it("takes Claude Ultra once the handshake says the model can run it", async () => {
    const s = session("c", "s1", { agentKind: "claude", model: "claude-opus-5-5", effort: "high" });
    const set: unknown[] = [];
    const events = (ultracodeAvailable: boolean) => eventsOf([stored("c", sessionEvent("init", { providerSessionId: "p1", model: "claude-opus-5-5", tools: [], cwd: "/tmp", ultracodeAvailable }))]);
    const configure = (ultracodeAvailable: boolean) => attempt(api(), fakeRpc({ sessions: [s], items: [], settings: {} }, {
      "sessions.events": events(ultracodeAvailable) as never,
      "sessions.setOptions": ((p: { id: string } & Record<string, unknown>) => { const { id: _id, ...o } = p; set.push(o); return { ...s, ...o }; }) as never,
    }), "session.configure", { id: s.id, effort: "ultra" });
    expect(await configure(false)).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(await configure(true)).toMatchObject({ ok: true });
    expect(set).toEqual([{ effort: "ultra" }]);
  });

  it("refuses what the agent does not offer, and changes nothing for it", async () => {
    const claude = rig(session("c", "s1", { agentKind: "claude", model: "claude-opus-5-5" }));
    for (const c of [{ model: "gpt-6-astra" }, { model: null }, { effort: "turbo" }, { permission: "sudo" }, { mode: "plan", permission: "default" }]) {
      expect(await claude.configure(c), JSON.stringify(c)).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    }
    const cursor = rig(session("a", "s1", { agentKind: "acp:cursor" }));
    for (const c of [{ permission: "bypassPermissions" }, { mode: "plan" }, { effort: "high" }]) {
      expect(await cursor.configure(c), JSON.stringify(c)).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    }
    expect([...claude.set, ...cursor.set]).toEqual([]);
  });
});

describe("agents.list", () => {
  const list = async (settings: Record<string, unknown>) => {
    const rpc = fakeRpc({ sessions: [], items: [], settings }, { "agents.probe": () => [
      probeRow("claude", { loggedIn: null }), probeRow("codex", { available: false, reason: "not on PATH" }), probeRow("acp:copilot", { loggedIn: false }),
      probeRow("acp:opencode", { efforts: [{ id: "low", label: "low" }, { id: "high", label: "Think hard" }], defaultEffort: "low" }),
      probeRow("acp:goose", { efforts: [{ id: "auto", label: "Auto" }] }),
    ] });
    const got = await attempt(api(), rpc, "agents.list", {});
    if (!got.ok) throw new Error(got.message);
    return MobileCalls["agents.list"].result.parse(got.result);
  };

  it("offers every agent the desktop's new session does, saying which cannot run and why", async () => {
    const l = await list({});
    expect(l.agents.map((a) => a.kind)).toEqual([...SELECTABLE_AGENT_KINDS]);
    expect(l.agents.filter((a) => !a.available).map((a) => [a.kind, a.note])).toEqual([["codex", "not installed"], ["acp:copilot", "signed out"]]);
    // A new session may start on an agent's own default.
    for (const a of l.agents) expect(a.models[0]?.id, a.kind).toBeNull();
    // An agent's own levels come with the one it starts on, where its probe named one.
    const own = (kind: string) => l.agents.find((a) => a.kind === kind)!;
    expect([own("acp:opencode").efforts.map((e) => e.label), own("acp:opencode").defaultEffort]).toEqual([["Low", "Think hard"], "low"]);
    expect([own("acp:goose").efforts.map((e) => e.id), own("acp:goose").defaultEffort]).toEqual([["auto"], null]);
    expect(own("acp:grok")).not.toHaveProperty("defaultEffort");
    expect(l).toMatchObject({ midTurn: "queue", attachments: SEND_LIMITS });
  });

  it("names the agent the desktop's \"+\" would reach for, and Claude when that is none it offers", async () => {
    expect((await list({ "ui.lastAgentKind": "codex" })).defaultAgent).toBe("codex");
    expect((await list({ "ui.lastAgentKind": "fake" })).defaultAgent).toBe("claude");
    expect((await list({})).defaultAgent).toBe("claude");
  });

  it("says what a new teammate starts on, as the desktop's New teammate sheet does", async () => {
    const l = await list({ "ui.lastModels": { claude: "claude-opus-5-5", codex: null, cursor: 7 }, "sessions.defaultPermissionMode": "acceptEdits" });
    // THE MUTANT: a remembered value of another shape handed to the phone as a model.
    expect(l.lastModels).toEqual({ claude: "claude-opus-5-5", codex: null });
    expect(l.teammatePermission).toBe("acceptEdits");
    // Plan is a way of working, not how freely a teammate acts: the sheet starts on Ask each time.
    expect((await list({ "sessions.defaultPermissionMode": "plan" })).teammatePermission).toBe("default");
    expect(await list({})).toMatchObject({ lastModels: {}, teammatePermission: "default" });
  });
});

/** The bytes of a picture of each kind every agent takes, as far as their first bytes go. */
const PICTURE = {
  png: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"),
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
  gif: Buffer.from("GIF89a\x01\x00\x01\x00", "latin1"),
  webp: Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1"),
};
const upload = (name: string, mime: string, bytes: Buffer | string) => ({ name, mime, data: Buffer.from(bytes).toString("base64") });

describe("session.send with files", () => {
  function rig() {
    const home = tempDir("realm-phone-home-");
    const sent: { id: string; text: string; attachments: { path: string; mime: string }[]; delivery: string }[] = [];
    const rpc = fakeRpc({ sessions: [session("s1", "s1")], items: [] }, { "sessions.send": ((p: (typeof sent)[number]) => { sent.push(p); return { ok: true }; }) as never });
    const dir = join(home, "tmp", "attachments");
    const files = () => (existsSync(dir) ? readdirSync(dir) : []);
    return { home, dir, sent, files, send: (params: Record<string, unknown>) => attempt(api(undefined, home), rpc, "session.send", { id: "s1", text: "look", ...params }) };
  }

  it("writes each file where a desktop paste goes, under a name of its own, and sends the session their paths", async () => {
    const r = rig();
    const got = await r.send({ delivery: "steer", attachments: [
      upload("../../Library/LaunchAgents/evil.plist", "application/xml", "<plist/>"), upload("IMG_0042.jpg", "image/jpeg", PICTURE.jpeg),
      upload("Camera", "image/png", PICTURE.png), upload("notes.txt", "text/plain; charset=utf-8", "hello"),
    ] });
    expect(got).toEqual({ ok: true, result: { ok: true } });
    expect(r.sent).toHaveLength(1);
    const { attachments, ...rest } = r.sent[0]!;
    expect(rest).toEqual({ id: "s1", text: "look", delivery: "steer" });
    // THE MUTANT: write the name the phone gave, and `../..` puts a file in LaunchAgents.
    expect(attachments.map((a) => [dirname(a.path), basename(a.path).replace(/^[0-9a-f]{12}-/, ""), a.mime])).toEqual([
      [r.dir, "evil.plist", "application/xml"], [r.dir, "IMG_0042.jpg", "image/jpeg"], [r.dir, "Camera.png", "image/png"], [r.dir, "notes.txt", "text/plain"],
    ]);
    for (const a of attachments) expect(basename(a.path)).toMatch(/^[0-9a-f]{12}-/);
    expect(readFileSync(attachments[1]!.path)).toEqual(PICTURE.jpeg);
    expect(readFileSync(attachments[3]!.path, "utf8")).toBe("hello");
    expect(r.files()).toHaveLength(4);
    expect(existsSync(join(r.home, "Library"))).toBe(false);
  });

  it("hands on words said aloud on the phone as voice mode's, and typed words as typed", async () => {
    const r = rig();
    await r.send({ text: "what changed today", spoken: true });
    await r.send({ text: "typed" });
    expect(r.sent[0]).toMatchObject({ text: "what changed today", spoken: true });
    expect(r.sent[1]).not.toHaveProperty("spoken");
    expect(await r.send({ text: "x", spoken: false })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
  });

  it("sends files with no words, and refuses a message with neither", async () => {
    const r = rig();
    expect(await r.send({ text: "", attachments: [] })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(r.sent).toEqual([]);
    expect(await r.send({ text: "", attachments: [upload("shot.gif", "image/gif", PICTURE.gif)] })).toMatchObject({ ok: true });
    expect(r.sent[0]).toMatchObject({ text: "", attachments: [{ mime: "image/gif" }] });
  });

  it("takes a file of the most the Mac takes, and refuses more — one file, or all of them together — before writing any", async () => {
    const r = rig();
    const big = (n: number) => Buffer.alloc(n, 7);
    const rest = SEND_LIMITS.maxTotalBytes - SEND_LIMITS.maxBytes;
    expect(await r.send({ attachments: [upload("exactly.bin", "application/octet-stream", big(SEND_LIMITS.maxBytes))] })).toMatchObject({ ok: true });
    expect(await r.send({ attachments: [upload("most.bin", "application/octet-stream", big(SEND_LIMITS.maxBytes)), upload("rest.bin", "application/octet-stream", big(rest))] }))
      .toMatchObject({ ok: true });
    const before = r.files().length;
    for (const attachments of [
      [upload("over.bin", "application/octet-stream", big(SEND_LIMITS.maxBytes + 1))],
      [upload("half.bin", "application/octet-stream", big(6 * 1024 * 1024)), upload("other-half.bin", "application/octet-stream", big(6 * 1024 * 1024))],
      // One byte over in all, which only the files' real sizes show: their base64 alone reads a byte or two under.
      [upload("most.bin", "application/octet-stream", big(SEND_LIMITS.maxBytes)), upload("rest.bin", "application/octet-stream", big(rest + 1))],
      Array.from({ length: SEND_LIMITS.maxCount + 1 }, (_, i) => upload(`${i}.txt`, "text/plain", "x")),
    ]) {
      expect(await r.send({ attachments }), `${attachments.length} files`).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    }
    expect(r.files().length).toBe(before);
    expect(r.sent).toHaveLength(2);
  });

  it("takes only base64 exactly as it encodes", async () => {
    const r = rig();
    // Short of its padding, spaced, wrapped, the URL-safe alphabet, and loose bits a decoder would drop.
    for (const data of ["aGVsbG8", "aGVs bG8=", "aGVsbG8=\n", "-_8=", "QR=="]) {
      expect(await r.send({ attachments: [{ name: "a.txt", mime: "text/plain", data }] }), JSON.stringify(data)).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    }
    expect(r.files()).toEqual([]);
    expect(r.sent).toEqual([]);
  });

  it("takes a picture only as one of the four kinds every agent takes inline, and only when it is one", async () => {
    const r = rig();
    for (const u of [upload("IMG.heic", "image/heic", "heic"), upload("shot.png", "image/png", PICTURE.jpeg), upload("vector.svg", "image/svg+xml", "<svg/>"),
      upload("x", "not a type", "x")]) {
      expect(await r.send({ attachments: [u] }), u.name).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    }
    expect(r.files()).toEqual([]);
    expect(await r.send({ attachments: [upload("a.gif", "image/gif", PICTURE.gif), upload("b.webp", "image/webp", PICTURE.webp)] })).toMatchObject({ ok: true });
  });

  it("writes nothing through an attachments folder that is a link to somewhere else", async () => {
    const r = rig();
    const elsewhere = tempDir("realm-elsewhere-");
    mkdirSync(join(r.home, "tmp"));
    symlinkSync(elsewhere, r.dir);
    expect(await r.send({ attachments: [upload("notes.txt", "text/plain", "hello")] })).toMatchObject({ ok: false, code: "INTERNAL" });
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(r.sent).toEqual([]);
  });

  it("sweeps what a day has left in the folder, as a paste does", async () => {
    const r = rig();
    mkdirSync(r.dir, { recursive: true });
    const old = join(r.dir, "aaaaaaaaaaaa-yesterday.png");
    writeFileSync(old, "old");
    const dayAgo = (Date.now() - 25 * 60 * 60 * 1000) / 1000;
    utimesSync(old, dayAgo, dayAgo);
    await r.send({ attachments: [upload("today.txt", "text/plain", "new")] });
    await vi.waitFor(() => expect(existsSync(old)).toBe(false));
    expect(r.files()).toHaveLength(1);
  });
});

describe("session.create, on what the phone chose", () => {
  function rig(settings: Record<string, unknown> = {}) {
    const home = tempDir("realm-phone-home-");
    const created: unknown[] = [];
    const sent: unknown[] = [];
    const rpc = fakeRpc({ sessions: [], items: [], settings }, {
      "sessions.create": ((p: { spaceId: string; agentKind: Session["agentKind"] }) => { created.push(p); return { session: session("new", p.spaceId, { agentKind: p.agentKind }), itemId: "i-new" }; }) as never,
      "sessions.send": ((p: unknown) => { sent.push(p); return { ok: true }; }) as never,
    });
    return { home, created, sent, create: (params: Record<string, unknown>) => attempt(api(undefined, home), rpc, "session.create", { spaceId: "s1", ...params }) };
  }
  const made = (o: Record<string, unknown>) => ({ spaceId: "s1", model: null, effort: null, permissionMode: null, ...o });

  it("makes the session on the model, level, mode and rung chosen, then sends its first message with its files", async () => {
    const r = rig();
    const got = await r.create({ agent: "claude", text: "", model: "claude-sonnet-5", effort: "max", permission: "bypassPermissions", attachments: [upload("shot.png", "image/png", PICTURE.png)] });
    expect(got).toEqual({ ok: true, result: { id: "new" } });
    expect(r.created).toEqual([made({ agentKind: "claude", model: "claude-sonnet-5", effort: "max", permissionMode: "bypassPermissions" })]);
    expect(r.sent).toEqual([{ id: "new", text: "", attachments: [{ path: expect.stringMatching(/\/tmp\/attachments\/[0-9a-f]{12}-shot\.png$/), mime: "image/png" }] }]);
  });

  it("sends a first message said aloud as voice mode's", async () => {
    const r = rig();
    await r.create({ agent: "claude", text: "plan the trip", spoken: true });
    expect(r.sent).toEqual([{ id: "new", text: "plan the trip", attachments: [], spoken: true }]);
  });

  it("starts Plan and Ask as their modes, and leaves the rest to the Mac's own defaults", async () => {
    const r = rig({ "sessions.defaultPermissionMode": "acceptEdits" });
    await r.create({ agent: "codex", text: "plan it", mode: "plan" });
    await r.create({ agent: "claude", text: "hello" });
    await r.create({ agent: "claude", text: "hello", mode: "build" });
    expect(r.created).toEqual([made({ agentKind: "codex", permissionMode: "plan" }), made({ agentKind: "claude" }), made({ agentKind: "claude" })]);
  });

  it("makes nothing when a choice, a file or the message is refused", async () => {
    const r = rig();
    for (const params of [
      { agent: "claude", text: "hi", model: "gpt-6-astra" }, { agent: "acp:cursor", text: "hi", permission: "bypassPermissions" },
      { agent: "claude", text: "hi", attachments: [upload("IMG.heic", "image/heic", "heic")] }, { agent: "claude", text: "" }, { agent: "nobody", text: "hi" },
    ]) {
      expect(await r.create(params), JSON.stringify(params)).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    }
    expect(r.created).toEqual([]);
    expect(r.sent).toEqual([]);
  });

  it("makes nothing when its files cannot be written", async () => {
    const r = rig();
    mkdirSync(join(r.home, "tmp"));
    symlinkSync(tempDir("realm-elsewhere-"), join(r.home, "tmp", "attachments"));
    // THE MUTANT: make the session first, and a phone that tries again leaves an empty one each time.
    expect(await r.create({ agent: "claude", text: "look", attachments: [upload("shot.png", "image/png", PICTURE.png)] })).toMatchObject({ ok: false, code: "INTERNAL" });
    expect(r.created).toEqual([]);
  });
});

describe("session.file, for a file sent with a message", () => {
  it("names a file sent from a phone or pasted as it was given, without the prefix it was written under", async () => {
    const home = tempDir("realm-sent-home-");
    const dir = join(home, "tmp", "attachments");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "3f9a1c2b4d5e-brief.md"), "# Brief\n");
    const elsewhere = tempDir("realm-sent-");
    writeFileSync(join(elsewhere, "0123456789ab-notes.md"), "# Notes\n");
    const sent = [join(dir, "3f9a1c2b4d5e-brief.md"), join(elsewhere, "0123456789ab-notes.md")];
    const log = [stored("s1", sessionEvent("user_message", { text: "read these", attachments: sent.map((path) => ({ path, mime: "text/markdown" })) }))];
    const rpc = fakeRpc({ sessions: [], items: [] }, { "sessions.events": eventsOf(log) as never });
    expect(await attempt(api(undefined, home), rpc, "session.file", { id: "s1", path: sent[0]! })).toMatchObject({ ok: true, result: { path: sent[0], name: "brief.md" } });
    // A file the person picked keeps its own name, whatever it looks like.
    expect(await attempt(api(undefined, home), rpc, "session.file", { id: "s1", path: sent[1]! })).toMatchObject({ ok: true, result: { name: "0123456789ab-notes.md" } });
  });

  it("previews a file a message to this session carried, and still nothing beside it", async () => {
    const dir = tempDir("realm-sent-");
    writeFileSync(join(dir, "brief.md"), "# Brief\n");
    writeFileSync(join(dir, "beside.md"), "not sent\n");
    const log = [stored("s1", sessionEvent("user_message", { text: "read this", attachments: [{ path: join(dir, "brief.md"), mime: "text/markdown" }] }))];
    const rpc = fakeRpc({ sessions: [], items: [] }, { "sessions.events": eventsOf(log) as never });
    // THE MUTANT: read only `files_made`, and a photo the phone sent cannot be shown in its own bubble.
    expect(await attempt(api(), rpc, "session.file", { id: "s1", path: join(dir, "brief.md") })).toMatchObject({ ok: true, result: { name: "brief.md", preview: { kind: "text", text: "# Brief\n" } } });
    expect(await attempt(api(), rpc, "session.file", { id: "s1", path: join(dir, "beside.md") })).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("sends no file that holds a secret, though a message on the Mac carried it", async () => {
    const dir = tempDir("realm-sent-");
    mkdirSync(join(dir, ".ssh"));
    writeFileSync(join(dir, ".ssh", "id_ed25519"), "-----BEGIN OPENSSH PRIVATE KEY-----\n");
    writeFileSync(join(dir, ".env"), "API_KEY=1\n");
    const keys = [join(dir, ".ssh", "id_ed25519"), join(dir, ".env")];
    const log = [stored("s1", sessionEvent("user_message", { text: "why does this fail?", attachments: keys.map((path) => ({ path, mime: "text/plain" })) }))];
    const rpc = fakeRpc({ sessions: [], items: [] }, { "sessions.events": eventsOf(log) as never });
    for (const path of keys) expect(await attempt(api(), rpc, "session.file", { id: "s1", path }), path).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });
});

/** Every call the fake answered, with what it was asked, for the calls a phone's action becomes. */
function recorded(h: Lists, more: Partial<Record<MethodName, (p: never) => unknown>> = {}) {
  const asked: [string, unknown][] = [];
  const wrapped = Object.fromEntries(Object.entries(more).map(([m, fn]) => [m, (p: never) => { asked.push([m, p]); return fn(p); }]));
  return { rpc: fakeRpc(h, wrapped), asked };
}

describe("session.update", () => {
  /** A space's own list, archived rows and all, and a change to one that every list then carries. */
  function rig(items: Item[]) {
    return recorded({ sessions: [session("s1", "s1", { title: "Its own title" }), session("bare", "s1")], items }, {
      "items.list": ((p: { spaceId: string }) => items.filter((it) => it.spaceId === p.spaceId)) as never,
      "items.update": ((p: { id: string } & Partial<Item>) => {
        const at = items.findIndex((it) => it.id === p.id);
        items[at] = { ...items[at]!, ...p };
        return items[at];
      }) as never,
    });
  }

  it("renames and pins the session's own row, as the sidebar does, and answers the row as it now is", async () => {
    const { rpc, asked } = rig([item("s1", "s1", "Theme column")]);
    const got = await attempt(api(), rpc, "session.update", { id: "s1", title: "  Theme column, v2 ", pinned: true });
    expect(got).toMatchObject({ ok: true, result: { session: { id: "s1", title: "Theme column, v2", pinned: true } } });
    // Only what was asked changes: a pin alone leaves the name, and nothing is archived.
    expect(asked).toEqual([["items.list", { spaceId: "s1" }], ["items.update", { id: "i-s1", title: "Theme column, v2", pinned: true }]]);
    await attempt(api(), rpc, "session.update", { id: "s1", pinned: false });
    expect(asked.at(-1)).toEqual(["items.update", { id: "i-s1", pinned: false }]);
  });

  it("answers no row once it is archived, and finds an archived row to take it back", async () => {
    const { rpc, asked } = rig([item("s1", "s1", "Theme column")]);
    expect(await attempt(api(), rpc, "session.update", { id: "s1", archived: true })).toEqual({ ok: true, result: { session: null } });
    expect(asked.at(-1)).toEqual(["items.update", { id: "i-s1", archived: true }]);
    // THE MUTANT: look the row up in `items.listAll`, which leaves archived rows out — then a row put
    // away from the phone can never be taken back from it.
    expect(await attempt(api(), rpc, "session.update", { id: "s1", archived: false })).toMatchObject({ ok: true, result: { session: { id: "s1", title: "Theme column" } } });
  });

  it("refuses a session it does not have, one with no row, and a name of nothing, changing nothing", async () => {
    const { rpc, asked } = rig([item("s1", "s1", "Theme column")]);
    expect(await attempt(api(), rpc, "session.update", { id: "gone", pinned: true })).toMatchObject({ ok: false });
    expect(await attempt(api(), rpc, "session.update", { id: "bare", pinned: true })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(api(), rpc, "session.update", { id: "s1", title: "   " })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(asked.filter(([m]) => m === "items.update")).toEqual([]);
  });

  it("says on every row whether it is pinned", async () => {
    const h = await home({
      sessions: [session("pinned", "s1", { activityAt: 2 }), session("loose", "s1", { activityAt: 1 })],
      items: [item("pinned", "s1", "Pinned", { pinned: true }), item("loose", "s1", "Loose")],
    });
    // THE MUTANT: `pinned: false` on every row, and Home's Pinned is always empty.
    expect(h.spaces[0]!.sessions.map((r) => [r.id, r.pinned])).toEqual([["pinned", true], ["loose", false]]);
    expect(h.recent?.map((r) => r.pinned)).toEqual([true, false]);
  });
});

describe("the queue", () => {
  const home = tempDir("realm-queue-home-");
  const sent = join(home, "tmp", "attachments", "5e6f7a8b9c0d-sketch.png");
  mkdirSync(dirname(sent), { recursive: true });
  writeFileSync(sent, "png");
  const waiting: QueuedPrompt[] = [
    { id: "q1", text: "Then rename the column", attachments: [], ts: 10, held: true },
    { id: "q2", text: "", attachments: [{ path: sent, mime: "image/png" }], ts: 20, held: false },
  ];
  const lists = (queued: QueuedPrompt[] = waiting): Lists => ({ sessions: [session("s1", "s1")], items: [item("s1", "s1", "Theme column")], queued: { s1: queued } });

  it("is read with the session and on its own, each file named as its row will name it, as of when it was queued", async () => {
    const rpc = fakeRpc(lists());
    const expected = [
      { id: "q1", text: "Then rename the column", attachments: [], at: 10, held: true },
      { id: "q2", text: "", attachments: [{ path: sent, name: "sketch.png", mime: "image/png" }], at: 20, held: false },
    ];
    expect(await attempt(api(undefined, home), rpc, "session.queue", { id: "s1" })).toEqual({ ok: true, result: { queued: expected, move: null } });
    expect(await attempt(api(undefined, home), rpc, "session.open", { id: "s1" })).toMatchObject({ ok: true, result: { queued: expected } });
  });

  it("sends now, removes, holds and edits a message by the desktop's own calls, keeping an edited message's files", async () => {
    const { rpc, asked } = recorded(lists(), {
      "sessions.releaseQueued": (() => ({ ok: true })) as never, "sessions.dequeue": (() => ({ ok: true })) as never,
      "sessions.holdQueued": ((p: { held: boolean }) => ({ ok: true, held: p.held })) as never, "sessions.editQueued": (() => ({ edited: true })) as never,
    });
    for (const [method, params] of [
      ["session.sendQueuedNow", { id: "s1", queuedId: "q1" }], ["session.removeQueued", { id: "s1", queuedId: "q2" }],
      ["session.holdQueued", { id: "s1", queuedId: "q1", held: true }], ["session.editQueued", { id: "s1", queuedId: "q2", text: "Use this sketch" }],
    ] as const) expect(await attempt(api(), rpc, method, params), method).toEqual({ ok: true, result: { ok: true } });
    // THE MUTANT: hand the edit `attachments: []`, and a message queued with a photo loses it.
    expect(asked).toEqual([
      ["sessions.releaseQueued", { id: "s1", queuedId: "q1" }], ["sessions.dequeue", { id: "s1", queuedId: "q2" }],
      ["sessions.holdQueued", { id: "s1", queuedId: "q1", held: true }], ["sessions.editQueued", { id: "s1", queuedId: "q2", text: "Use this sketch" }],
    ]);
  });

  it("says a message is gone when a hold or an edit comes after it went out, and lets go of a hold quietly", async () => {
    const rpc = fakeRpc(lists(), {
      "sessions.holdQueued": (() => ({ ok: true, held: false })) as never, "sessions.editQueued": (() => ({ edited: false })) as never,
    });
    // THE MUTANT: answer `{ok: true}` to a hold the Mac could not take, and the phone opens an editor on
    // a message that has already been sent.
    expect(await attempt(api(), rpc, "session.holdQueued", { id: "s1", queuedId: "q1", held: true })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(api(), rpc, "session.holdQueued", { id: "s1", queuedId: "q1", held: false })).toEqual({ ok: true, result: { ok: true } });
    expect(await attempt(api(), rpc, "session.editQueued", { id: "s1", queuedId: "q1", text: "too late" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("takes an edit down to no words only for a message that still carries a file", async () => {
    const { rpc, asked } = recorded(lists(), { "sessions.editQueued": (() => ({ edited: true })) as never });
    expect(await attempt(api(), rpc, "session.editQueued", { id: "s1", queuedId: "q1", text: "" })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(await attempt(api(), rpc, "session.editQueued", { id: "s1", queuedId: "q2", text: "" })).toEqual({ ok: true, result: { ok: true } });
    expect(asked).toEqual([["sessions.editQueued", { id: "s1", queuedId: "q2", text: "" }]]);
  });

  it("lets session.file preview a file a waiting message carries, and not once it has gone", async () => {
    // THE MUTANT: leave the queue out of what `session.file` may read, and a queued photo has no picture.
    expect(await attempt(api(undefined, home), fakeRpc(lists()), "session.file", { id: "s1", path: sent })).toMatchObject({ ok: true, result: { name: "sketch.png" } });
    expect(await attempt(api(undefined, home), fakeRpc(lists([])), "session.file", { id: "s1", path: sent })).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });
});

describe("session.subagents", () => {
  const lead = { sessionId: "lead", kind: "agent_run" } as const;
  const child = (id: string, extra: Partial<DelegatedChild>, s: Partial<Session> = {}): DelegatedChild => ({
    session: session(id, "s1", { dispatchedBy: lead, title: `${id} (task)`, updatedAt: 900, ...s }),
    goal: `Do ${id}`, startedAt: 100, settledAt: null, outcome: null, report: null, activity: null, ...extra,
  });
  const children = [
    child("working", { startedAt: 500 }, { status: "running" }),
    child("asking", { startedAt: 400 }, { status: "waiting_permission" }),
    child("finished", { startedAt: 300, settledAt: 350, outcome: "done", report: "Done it." }),
    child("cut-short", { startedAt: 200, settledAt: 250, outcome: "interrupted", note: "Stopped when the session that started it was stopped." }),
    // A reviewer keeps no record: it finished when it last spoke, and its report says it did.
    child("reviewer", { startedAt: 150, report: "Looks right.", activity: sessionEvent("assistant_text", { messageId: "m", text: "Looks right." }, 180) }),
    // Started and not yet on its first turn: its run is in flight.
    child("starting", { startedAt: 600 }),
    child("in-line", { startedAt: 50 }),
  ];
  const asked: unknown[] = [];
  const rpc = fakeRpc({ sessions: [session("lead", "s1")], items: [item("lead", "s1", "Lead"), item("finished", "s1", "Write the migration")] }, {
    "delegation.children": ((p: { sessionId: string }) => { asked.push(p); return { children: p.sessionId === "lead" ? children : [], dismissed: [] }; }) as never,
    "delegation.running": (() => ({ running: [{ sessionId: "starting", startedAt: 600, detached: true, owned: true }, { sessionId: "working", startedAt: 500, detached: true, owned: true },
      { sessionId: "in-line", startedAt: 50, detached: true, owned: true, place: 2 }] })) as never,
  });

  it("lists a lead's sub-agents newest first, each ended one with how it ended in the Agents tab's word", async () => {
    const got = await attempt(api(), rpc, "session.subagents", { id: "lead" });
    if (!got.ok) throw new Error(got.message);
    const { subagents } = MobileCalls["session.subagents"].result.parse(got.result);
    // THE MUTANTS: the outcome as `agent_run` recorded it ("interrupted"), and the reviewer, which kept
    // none, would have no word at all; read without the runs in flight, the one starting is "stopped".
    expect(subagents.map((s) => [s.session.id, s.outcome, s.settledAt])).toEqual([
      ["starting", null, null], ["working", null, null], ["asking", null, null], ["finished", "done", 350],
      ["cut-short", "cancelled", 250], ["reviewer", "done", 180], ["in-line", null, null],
    ]);
    // One waiting for the Mac carries its place; the others have none to carry.
    expect(subagents.filter((s) => "place" in s).map((s) => [s.session.id, s.place])).toEqual([["in-line", 2]]);
    expect(subagents.find((s) => s.session.id === "cut-short")).toMatchObject({ note: "Stopped when the session that started it was stopped.", report: null });
    // Each is its own session's row, by the name its sidebar row has.
    expect(subagents.find((s) => s.session.id === "finished")).toMatchObject({ goal: "Do finished", report: "Done it.", session: { title: "Write the migration", status: "idle" } });
    expect(subagents.find((s) => s.session.id === "asking")?.session.status).toBe("waiting");
  });

  it("asks for every one, not the newest page: the phone lists them all and has no cursor", async () => {
    asked.length = 0;
    await attempt(api(), rpc, "session.subagents", { id: "lead" });
    expect(asked).toEqual([{ sessionId: "lead", limit: null }]);
  });

  it("refuses a session the Mac does not have", async () => {
    expect(await attempt(api(), rpc, "session.subagents", { id: "nobody" })).toMatchObject({ ok: false });
  });
});

describe("session.info", () => {
  const home = homedir();
  const totals = (extra: Record<string, number> = {}) => ({
    costUsd: 0, reportedUsd: 0, estimatedUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, turns: 0, sessions: 1, unmeasuredSessions: 0, runtimeMs: 0, ...extra,
  });
  function rig(rows: { id: string; totals: ReturnType<typeof totals> }[], log: StoredSessionEvent[] = [], branch: string | null = "theme-mode") {
    const asked: unknown[] = [];
    const rpc = fakeRpc({ sessions: [session("s1", "sp1", { environmentId: "e1", createdAt: 500 })], items: [] }, {
      "environments.get": ((p: { id: string }) => ({ id: p.id, spaceId: "sp1", path: join(home, "Code", "app-theme"), branch, kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 })) as never,
      "usage.summary": ((p: unknown) => { asked.push(p); return { sessions: rows }; }) as never,
      ...(log.length > 0 ? { "sessions.events": eventsOf(log) as never } : {}),
    });
    return { rpc, asked };
  }
  const info = async (rpc: RpcPort) => {
    const got = await attempt(api(), rpc, "session.info", { id: "s1" });
    if (!got.ok) throw new Error(got.message);
    return MobileCalls["session.info"].result.parse(got.result);
  };

  it("says which Mac and checkout the session runs in, the folder under ~, and the branch only once git was asked", async () => {
    expect((await info(rig([]).rpc)).runsOn).toEqual({ machine: "Test Mac", computer: { id: "local", name: "Test Mac", kind: "mac", driver: null, mark: "apple" }, checkout: "worktree", folder: "~/Code/app-theme", branch: "theme-mode" });
    expect((await info(rig([], [], null).rpc)).runsOn?.branch).toBeNull();
  });

  it("counts its cost and tokens over its whole life in its space, cached input with the rest, and says when part is an estimate", async () => {
    const { rpc, asked } = rig([
      { id: "other", totals: totals({ costUsd: 99, inputTokens: 1 }) },
      { id: "s1", totals: totals({ costUsd: 3.5, estimatedUsd: 0.5, inputTokens: 1_000, cacheReadTokens: 20_000, cacheWriteTokens: 300, outputTokens: 4_000, turns: 6 }) },
    ]);
    // THE MUTANTS: another session's row, input without the cache, or the estimate left unsaid.
    expect((await info(rpc)).usage).toEqual({ costUsd: 3.5, estimated: true, inputTokens: 21_300, outputTokens: 4_000, turns: 6 });
    expect(asked).toEqual([expect.objectContaining({ from: 500, spaceId: "sp1" })]);
  });

  it("says nothing of usage for an engine that reports none, or before anything was reported", async () => {
    expect((await info(rig([{ id: "s1", totals: totals({ costUsd: 0, unmeasuredSessions: 1 }) }]).rpc)).usage).toBeUndefined();
    expect((await info(rig([{ id: "s1", totals: totals({ costUsd: 1, unmeasuredSessions: 1 }) }]).rpc)).usage).toBeUndefined();
    expect((await info(rig([{ id: "s1", totals: totals() }]).rpc)).usage).toBeUndefined();
    expect((await info(rig([]).rpc)).usage).toBeUndefined();
  });

  it("lists the files it made and was sent, newest first, each once, and never one that holds a secret", async () => {
    const log = [
      stored("s1", sessionEvent("files_made", { settledAt: 1, files: [{ path: "/w/shot.png", size: 2_048 }, { path: "/w/notes.md", size: 10 }], totalFiles: 2 }, 100)),
      stored("s1", sessionEvent("user_message", { text: "use these", attachments: [{ path: "/w/brief.pdf", mime: "application/pdf" }, { path: "/w/.env", mime: "text/plain" }] }, 200)),
      stored("s1", sessionEvent("files_made", { settledAt: 2, files: [{ path: "/w/shot.png", size: 4_096 }], totalFiles: 1 }, 300)),
    ];
    const { files } = await info(rig([], log).rpc);
    // THE MUTANTS: oldest first, a file named twice, or the key sent along to the phone.
    expect(files).toEqual([
      { path: "/w/shot.png", name: "shot.png", size: 4_096, sent: false, at: 300 },
      { path: "/w/brief.pdf", name: "brief.pdf", size: null, sent: true, at: 200 },
      { path: "/w/notes.md", name: "notes.md", size: 10, sent: false, at: 100 },
    ]);
  });

  it("lists a report and a PDF a turn made, which the desktop shows under it, not only its pictures", async () => {
    const made = (path: string, kind: "document" | "pdf" | "image") => ({ path, kind, size: 512, change: "made" as const });
    const log = [
      stored("s1", sessionEvent("files_made", { settledAt: 1, files: [{ path: "/w/shot.png", size: 512 }], totalFiles: 1 }, 100)),
      stored("s1", sessionEvent("turn_deliverables", { settledAt: 1, startedAfterSeq: null, files: [made("/w/report.md", "document"), made("/w/a.pdf", "pdf"), made("/w/shot.png", "image")], totalFiles: 3 }, 101)),
    ];
    const { files } = await info(rig([], log).rpc);
    // THE MUTANT: read only `files_made`, and the sheet's Files list has the picture alone.
    expect(files?.map((f) => f.name).sort()).toEqual(["a.pdf", "report.md", "shot.png"]);
  });

  it("refuses a session the Mac does not have", async () => {
    expect(await attempt(api(), rig([]).rpc, "session.info", { id: "nobody" })).toMatchObject({ ok: false });
  });
});

describe("the computer a session runs on", () => {
  const hosts: Host[] = [
    { id: LOCAL_HOST, kind: "mac", driver: null, name: "This Mac", machine: "Test Mac · M4", region: null, state: null, pauseKind: null, available: true, setup: null },
    { id: "h-linux", kind: "existing", driver: { name: "A computer you have", logo: "linux" }, name: "build-box", machine: null, region: null, state: "running", pauseKind: "stop", available: true, setup: "ready" },
    { id: "h-gcp", kind: "gcp", driver: { name: "Google Cloud", logo: "googleCloud" }, name: "gcp-small", machine: null, region: "us-central1", state: "running", pauseKind: "stop", available: true, setup: "ready" },
  ];
  const sessions = [
    session("on-mac", "s1", { environmentId: "e1", activityAt: 3 }),
    session("on-linux", "s1", { host: "h-linux", hostProject: { id: "pr1", name: "app", path: "/home/me/app", environmentId: null }, activityAt: 2 }),
    session("on-gcp", "s1", { host: "h-gcp", activityAt: 1 }),
    session("on-gone", "s1", { host: "h-deleted", activityAt: 0 }),
  ];
  const lists: Lists = { sessions, items: sessions.map((s) => item(s.id, "s1", s.id)) };
  const rpc = () => fakeRpc(lists, {
    "hosts.list": (() => ({ hosts })) as never,
    "environments.get": ((p: { id: string }) => ({ id: p.id, spaceId: "s1", path: join(homedir(), "Code", "app"), branch: "main", kind: "primary", portBlockStart: null, createdAt: 0, updatedAt: 0 })) as never,
    "usage.summary": (() => ({ sessions: [] })) as never,
  });
  const rows = async () => {
    const h = HomeSchema.parse(await api().handle(channel(rpc()), "home.get", {}));
    return new Map(h.spaces.flatMap((sp) => sp.sessions).map((r) => [r.id, r.computer]));
  };
  const info = async (id: string) => {
    const got = await attempt(api(), rpc(), "session.info", { id });
    if (!got.ok) throw new Error(got.message);
    return MobileCalls["session.info"].result.parse(got.result).runsOn;
  };

  it("names another computer on the row, by its name and driver's mark, and nothing on a Mac row", async () => {
    const by = await rows();
    // THE MUTANTS: every row marked, the Mac's name on a remote row, or a mark of the phone's own.
    expect(by.get("on-mac")).toBeUndefined();
    expect(by.get("on-linux")).toEqual({ id: "h-linux", name: "build-box", kind: "existing", driver: "A computer you have", mark: "linux" });
    expect(by.get("on-gcp")).toEqual({ id: "h-gcp", name: "gcp-small", kind: "gcp", driver: "Google Cloud", mark: "googleCloud" });
    expect(by.get("on-gone")).toEqual({ id: "h-deleted", name: "Another computer", kind: "unknown", driver: null, mark: "cloud" });
  });

  it("reads the computers only when a session runs on one, or Home counts them", async () => {
    const mac = fakeRpc({ sessions: [session("on-mac", "s1")], items: [item("on-mac", "s1", "Mac")] });
    await api().handle(channel(mac), "space.sessions", { id: "s1" });
    expect(mac.calls).not.toContain("hosts.list");
    await api().handle(channel(mac), "home.get", {});
    expect(mac.calls.filter((c) => c === "hosts.list")).toHaveLength(1);
  });

  it("counts the Mac and each computer that is running, and says nothing when it cannot read them", async () => {
    const off: Host = { ...hosts[2]!, id: "h-off", name: "gcp-off", state: "paused" };
    const count = async (more: Parameters<typeof fakeRpc>[1]) =>
      HomeSchema.parse(await api().handle(channel(fakeRpc({ sessions: [session("on-mac", "s1")], items: [item("on-mac", "s1", "Mac")] }, more)), "home.get", {})).computersOn;
    // THE MUTANTS: the Mac left out, a paused computer counted, or a count made up when the list failed.
    expect(await count({ "hosts.list": (() => ({ hosts: [...hosts, off] })) as never })).toBe(3);
    expect(await count({ "hosts.list": (() => ({ hosts: [hosts[0]!] })) as never })).toBe(1);
    expect(await count({})).toBeUndefined();
  });

  it("says a Mac session runs on the Mac, in its checkout under ~", async () => {
    expect(await info("on-mac")).toEqual({
      machine: "Test Mac", computer: { id: LOCAL_HOST, name: "Test Mac", kind: "mac", driver: null, mark: "apple" }, checkout: "primary", folder: "~/Code/app", branch: "main",
    });
  });

  it("says a remote session runs on its computer, in its project's path there, never the Mac's folder", async () => {
    // THE MUTANTS: the Mac's name, the Mac's checkout, or the Mac's branch for a session elsewhere.
    expect(await info("on-linux")).toEqual({
      machine: "build-box", computer: { id: "h-linux", name: "build-box", kind: "existing", driver: "A computer you have", mark: "linux" }, checkout: "primary", folder: "/home/me/app", branch: null,
    });
    expect(await info("on-gcp")).toMatchObject({ machine: "gcp-small", computer: { kind: "gcp", mark: "googleCloud" }, folder: "Realm's own folder", branch: null });
  });
});

describe("teammates.list and teammate.chat", () => {
  const teammate = (id: string, spaceId: string, extra: Partial<Teammate> = {}): Teammate => ({
    id, spaceId, handle: id, name: `${id} (name)`, brief: `What ${id} does`, icon: { shape: "circle", color: "blue" }, agentKind: "claude", model: null, effort: null,
    permissionMode: "default", folder: "/tmp", lead: false, group: null, sortOrder: 0, archived: false, homeSessionId: null, compactWindow: null, schedule: null, createdAt: 0, updatedAt: 0,
    state: "idle", stateSince: null, unread: false, liveTask: null, taskSessions: [], ...extra,
  } as Teammate);
  const none = { sessions: [], items: [] };
  const team: Record<string, Teammate[]> = {
    s1: [teammate("cto", "s1", { lead: true, homeSessionId: "cto-chat" }), teammate("designer", "s1")],
    s2: [teammate("tutor", "s2", { brief: "Explains CSCI 270" })],
  };

  it("names every space's teammates, space by space in each Team list's order, and only what a phone shows", async () => {
    const { rpc, asked } = recorded(none, { "teammates.list": ((p: { spaceId: string }) => team[p.spaceId] ?? []) as never });
    const got = await attempt(api(), rpc, "teammates.list", {});
    if (!got.ok) throw new Error(got.message);
    const { teammates } = MobileCalls["teammates.list"].result.parse(got.result);
    const drawn = { icon: { shape: "circle", color: "blue" }, state: "idle", stateSince: null, unread: false, activity: null, activityAt: null, agentKind: "claude", model: null, effort: null, permissionMode: "default", group: null, archived: false };
    expect(teammates).toEqual([
      { id: "cto", spaceId: "s1", name: "cto (name)", handle: "cto", brief: "What cto does", lead: true, chatId: "cto-chat", ...drawn },
      { id: "designer", spaceId: "s1", name: "designer (name)", handle: "designer", brief: "What designer does", lead: false, chatId: null, ...drawn },
      { id: "tutor", spaceId: "s2", name: "tutor (name)", handle: "tutor", brief: "Explains CSCI 270", lead: false, chatId: null, ...drawn },
    ]);
    // THE MUTANT: archived teammates asked for too, and one the person put away is offered a share.
    expect(asked).toEqual([["teammates.list", { spaceId: "s1", archived: false }], ["teammates.list", { spaceId: "s2", archived: false }]]);
  });

  it("says what each one is doing: the session it works in now by its task, else the newest it started, else nothing", async () => {
    const task = (id: string, title: string, state: TeammateTaskSession["state"], updatedAt: number): TeammateTaskSession =>
      ({ id, title, teammateId: "cto", parentId: null, state, updatedAt, unread: false });
    const old = task("t-old", "cto - sqlite search", "idle", 100);
    const space: Record<string, Teammate[]> = { s1: [
      teammate("cto", "s1", { state: "working", stateSince: 50, taskSessions: [task("t-new", "Review the plan", "idle", 300), task("t-live", "cto - migrate the schema", "working", 200), old] }),
      teammate("designer", "s1", { handle: "designer", taskSessions: [task("d1", "designer - icons", "idle", 400)] }),
      teammate("tutor", "s1", { state: "needs-you", unread: true, taskSessions: [old] }),
    ] };
    const { rpc } = recorded(none, { "teammates.list": ((p: { spaceId: string }) => space[p.spaceId] ?? []) as never });
    const got = await attempt(api(), rpc, "teammates.list", {});
    if (!got.ok) throw new Error(got.message);
    const { teammates } = MobileCalls["teammates.list"].result.parse(got.result);
    // THE MUTANTS: the newest session when an older one is the live one, the "cto - " left on, and an
    // old task said of a teammate busy in its own chat.
    expect(teammates.map((t) => [t.state, t.activity, t.activityAt])).toEqual([["working", "migrate the schema", 200], ["idle", "icons", 400], ["needs-you", null, null]]);
    expect(teammates[0]).toMatchObject({ stateSince: 50 });
    expect(teammates[2]).toMatchObject({ unread: true });
  });

  it("saves the Edit sheet as the Mac's own edit does, and answers with the teammate as the list names it", async () => {
    const { rpc, asked } = recorded(none, {
      "teammates.update": ((p: { id: string; name: string }) => teammate(p.id, "s1", { name: p.name, icon: { shape: "cloud", color: "pink" }, permissionMode: "acceptEdits", model: "gpt-5.5", agentKind: "codex" })) as never,
    });
    const edit = { id: "designer", name: "Design lead", icon: { shape: "cloud", color: "pink" }, agentKind: "codex", model: "gpt-5.5", effort: null, permissionMode: "acceptEdits", lead: false };
    const got = await attempt(api(), rpc, "teammate.update", edit);
    if (!got.ok) throw new Error(got.message);
    expect(asked).toEqual([["teammates.update", edit]]);
    expect(MobileCalls["teammate.update"].result.parse(got.result).teammate).toMatchObject({ id: "designer", name: "Design lead", icon: { shape: "cloud", color: "pink" }, agentKind: "codex", model: "gpt-5.5", permissionMode: "acceptEdits" });
  });

  it("offers only the three rungs the desktop's sheet does, and says when the teammate is gone", async () => {
    const { rpc, asked } = recorded(none, { "teammates.update": (() => { throw new RpcCallError("NOT_FOUND", "teammate nobody not found"); }) as never });
    // THE MUTANT: Plan, a way of working, offered as how freely a teammate may act.
    expect(await attempt(api(), rpc, "teammate.update", { id: "designer", permissionMode: "plan" })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(await attempt(api(), rpc, "teammate.update", { id: "designer", name: "  " })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(await attempt(api(), rpc, "teammate.update", { id: "designer", icon: { shape: "star", color: "blue" } })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(await attempt(api(), rpc, "teammate.update", { id: "designer", agentKind: "clippy" })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(asked).toEqual([]);
    expect(await attempt(api(), rpc, "teammate.update", { id: "nobody", name: "Who" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("lists the teammates put away when asked for them, and only then", async () => {
    const put = { s1: [teammate("old", "s1", { archived: true, group: "Strat" })] } as Record<string, Teammate[]>;
    const { rpc, asked } = recorded(none, { "teammates.list": ((p: { spaceId: string; archived: boolean }) => (p.archived ? put[p.spaceId] ?? [] : [])) as never });
    const got = await attempt(api(), rpc, "teammates.list", { archived: true });
    if (!got.ok) throw new Error(got.message);
    expect(MobileCalls["teammates.list"].result.parse(got.result).teammates).toMatchObject([{ id: "old", archived: true, group: "Strat" }]);
    expect(asked).toEqual([["teammates.list", { spaceId: "s1", archived: true }], ["teammates.list", { spaceId: "s2", archived: true }]]);
  });

  it("makes a teammate as the Mac's New teammate sheet does, its handle from the name when the phone sent none", async () => {
    const { rpc, asked } = recorded(none, {
      "teammates.create": ((p: { spaceId: string; name: string; handle?: string }) => teammate(p.handle ?? "researcher", p.spaceId, { name: p.name, homeSessionId: "r-chat" })) as never,
    });
    const sheet = { spaceId: "s1", name: "Researcher", brief: "Reads the papers", icon: { shape: "drop", color: "teal" }, agentKind: "codex", model: "gpt-5.5", permissionMode: "acceptEdits" };
    const got = await attempt(api(), rpc, "teammate.create", sheet);
    if (!got.ok) throw new Error(got.message);
    // THE MUTANT: a handle invented on the way, where the Mac makes one from the name and keeps it unique.
    expect(asked).toEqual([["teammates.create", { ...sheet, effort: null, lead: false }]]);
    expect(MobileCalls["teammate.create"].result.parse(got.result).teammate).toMatchObject({ id: "researcher", name: "Researcher", chatId: "r-chat" });
    await attempt(api(), rpc, "teammate.create", { ...sheet, handle: "papers", lead: true });
    expect(asked[1]).toEqual(["teammates.create", { ...sheet, handle: "papers", effort: null, lead: true }]);
  });

  it("refuses a handle as the desktop does, in its words, and one another teammate has", async () => {
    const { rpc, asked } = recorded(none, { "teammates.create": (() => { throw new RpcCallError("TEAMMATE_HANDLE_TAKEN", "@cto is already a teammate here"); }) as never });
    const sheet = { spaceId: "s1", name: "CTO", agentKind: "claude", permissionMode: "default" };
    expect(await attempt(api(), rpc, "teammate.create", { ...sheet, handle: "Big CTO" }))
      .toEqual({ ok: false, code: "INVALID_PARAMS", message: "handle: a handle is lowercase letters, digits and dashes" });
    expect(await attempt(api(), rpc, "teammate.create", { ...sheet, permissionMode: "plan" })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(await attempt(api(), rpc, "teammate.create", { ...sheet, icon: { shape: "star", color: "blue" } })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(asked).toEqual([]);
    expect(await attempt(api(), rpc, "teammate.create", { ...sheet, handle: "cto" })).toEqual({ ok: false, code: "INVALID_PARAMS", message: "@cto is already a teammate here" });
  });

  it("puts a teammate away and brings it back, answering with it as the list names it", async () => {
    const { rpc, asked } = recorded(none, { "teammates.archive": ((p: { id: string; archived: boolean }) => teammate(p.id, "s1", { archived: p.archived })) as never });
    const away = await attempt(api(), rpc, "teammate.archive", { id: "designer" });
    if (!away.ok) throw new Error(away.message);
    expect(MobileCalls["teammate.archive"].result.parse(away.result).teammate).toMatchObject({ id: "designer", archived: true });
    await attempt(api(), rpc, "teammate.archive", { id: "designer", archived: false });
    expect(asked).toEqual([["teammates.archive", { id: "designer", archived: true }], ["teammates.archive", { id: "designer", archived: false }]]);
  });

  it("makes the Lead with the desktop's own call, answering the space's Team, and refuses an archived one", async () => {
    const { rpc, asked } = recorded(none, {
      "teammates.setLead": ((p: { spaceId: string; id: string | null }) => team[p.spaceId]!.map((t) => ({ ...t, lead: t.id === p.id }))) as never,
    });
    const got = await attempt(api(), rpc, "teammates.setLead", { spaceId: "s1", id: "designer" });
    if (!got.ok) throw new Error(got.message);
    expect(MobileCalls["teammates.setLead"].result.parse(got.result).teammates.map((t) => [t.id, t.lead])).toEqual([["cto", false], ["designer", true]]);
    await attempt(api(), rpc, "teammates.setLead", { spaceId: "s1", id: null });
    expect(asked).toEqual([["teammates.setLead", { spaceId: "s1", id: "designer" }], ["teammates.setLead", { spaceId: "s1", id: null }]]);
    const archived = recorded(none, { "teammates.setLead": (() => { throw new RpcCallError("TEAMMATE_ARCHIVED", "Old is archived; bring it back before making it the Lead"); }) as never });
    expect(await attempt(api(), archived.rpc, "teammates.setLead", { spaceId: "s1", id: "old" }))
      .toEqual({ ok: false, code: "FORBIDDEN", message: "Old is archived; bring it back before making it the Lead" });
  });

  it("puts a space's Team in the order the phone dragged it to, sections and all", async () => {
    const { rpc, asked } = recorded(none, { "teammates.reorder": ((p: { spaceId: string }) => team[p.spaceId]!) as never });
    const order = { spaceId: "s1", order: [{ id: "designer", group: null }, { id: "cto", group: "Strat" }] };
    const got = await attempt(api(), rpc, "teammates.reorder", order);
    if (!got.ok) throw new Error(got.message);
    expect(asked).toEqual([["teammates.reorder", order]]);
    expect(MobileCalls["teammates.reorder"].result.parse(got.result).teammates.map((t) => t.id)).toEqual(["cto", "designer"]);
  });

  it("names the teammate a message in a transcript went to, the Lead by `lead`, from the session's own space", async () => {
    const log = [
      stored("s1", sessionEvent("tool_call", { toolUseId: "t1", name: "mcp__realm__realm-team__team_message", input: { to: "lead", message: "From @designer: The icons are in" }, parentToolUseId: null })),
      stored("s1", sessionEvent("tool_call", { toolUseId: "t2", name: "team_message", input: { to: "@nobody", message: "Hello?" }, parentToolUseId: null })),
    ];
    const { rpc, asked } = recorded({ sessions: [session("s1", "s1")], items: [] }, {
      "teammates.list": ((p: { spaceId: string }) => team[p.spaceId] ?? []) as never,
      "sessions.events": eventsOf(log) as never,
    });
    const got = await attempt(api(), rpc, "session.open", { id: "s1" });
    if (!got.ok) throw new Error(got.message);
    const { rows } = MobileCalls["session.open"].result.parse(got.result);
    expect(rows.map((r) => (r.kind === "tool" ? r.teammate : null))).toEqual([
      { id: "cto", handle: "cto", message: "The icons are in" },
      { id: null, handle: "nobody", message: "Hello?" },
    ]);
    // THE MUTANT: archived teammates counted, and a message to one put away is drawn as going to it.
    expect(asked.filter(([m]) => m === "teammates.list")).toEqual([["teammates.list", { spaceId: "s1", archived: false }]]);
  });

  it("answers a teammate's chat with its home session, which the Mac makes when it has none", async () => {
    const { rpc, asked } = recorded(none, { "teammates.home": ((p: { id: string }) => ({ sessionId: `${p.id}-chat` })) as never });
    expect(await attempt(api(), rpc, "teammate.chat", { id: "designer" })).toEqual({ ok: true, result: { id: "designer-chat" } });
    expect(asked).toEqual([["teammates.home", { id: "designer" }]]);
  });

  it("refuses the chat of a teammate that is archived or gone", async () => {
    const archived = recorded(none, { "teammates.home": (() => { throw new RpcCallError("TEAMMATE_ARCHIVED", "designer (name) is archived"); }) as never });
    expect(await attempt(api(), archived.rpc, "teammate.chat", { id: "designer" })).toEqual({ ok: false, code: "FORBIDDEN", message: "designer (name) is archived" });
    const gone = recorded(none, { "teammates.home": (() => { throw new RpcCallError("NOT_FOUND", "teammate nobody not found"); }) as never });
    expect(await attempt(api(), gone.rpc, "teammate.chat", { id: "nobody" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("usage.get", () => {
  const plan = (agentKind: string, extra: Partial<PlanLimits> = {}): PlanLimits =>
    ({ agentKind, subscriptionType: null, organization: null, windows: [], alert: "none", alertWindow: null, unavailable: null, detail: null, ts: 0, ...extra });
  const later = Date.now() + 86_400_000;
  const limits = [
    plan("acp:cursor", { unavailable: "unsupported" }),
    plan("codex", { unavailable: "unreadable", detail: "the app-server closed" }),
    plan("claude", { subscriptionType: "max", alert: "exceeded", alertWindow: "five_hour", ts: 123, windows: [
      { id: "seven_day", label: "Weekly", utilization: 40, resetsAt: later },
      { id: "five_hour", label: "5-hour", utilization: 104, resetsAt: later },
      { id: "seven_day_opus", label: "Opus weekly", utilization: 90, resetsAt: Date.now() - 1_000 },
      { id: "model:Fable", label: "Fable weekly", utilization: null, resetsAt: null },
    ] }),
    plan("acp:gemini"),
    plan("fake", { windows: [{ id: "five_hour", label: "5-hour", utilization: 5, resetsAt: later }] }),
  ];
  const row = (id: string, costUsd: number, title = "Session"): UsageSessionRow => ({
    id, title, spaceId: "s1", spaceName: "Space s1", agentKind: "claude", model: null, createdAt: 0, updatedAt: 0,
    totals: { costUsd, reportedUsd: costUsd, estimatedUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, turns: 1, sessions: 1, unmeasuredSessions: 0, runtimeMs: 0 },
  });
  const month = {
    sessions: [row("a", 1), row("b", 7), row("c", 0), row("d", 3, "Its own title"), row("e", 5), row("f", 2), row("g", 4)],
    budget: { budget: { monthlyUsd: 50, thresholds: [0.5, 0.8, 1], includeEstimated: true }, monthSpendUsd: 22, monthStart: 0, projectedUsd: null },
  };
  const rig = () => recorded({ sessions: [], items: [item("b", "s1", "The heavy one"), item("d", "s1", "Renamed")] }, {
    "limits.get": (() => ({ limits })) as never, "usage.summary": (() => month) as never,
  });

  it("draws each agent a person can run as the Usage page does: fullest window first, no figure it cannot stand behind", async () => {
    const got = await attempt(api(), rig().rpc, "usage.get", {});
    if (!got.ok) throw new Error(got.message);
    const usage = MobileCalls["usage.get"].result.parse(got.result);
    // Those that report first, then those that cannot; the scripted agent no person runs is left out.
    expect(usage.limits.map((l) => l.agent)).toEqual(["claude", "codex", "acp:cursor", "acp:gemini"]);
    const claude = usage.limits[0]!;
    expect(claude).toMatchObject({ agentName: "Claude", agentMark: "claude", plan: "max", at: 123, alert: "5-hour limit reached", unavailable: null });
    // The window the warning is about, for the phone to draw in its tone as the page does.
    expect(claude).toMatchObject({ alertLevel: "exceeded", alertWindow: "five_hour" });
    expect(usage.limits[1]).toMatchObject({ alertLevel: null, alertWindow: null });
    // THE MUTANT: drop the reset check, and a window that has started again shows the 90% it no longer has.
    expect(claude.windows.map((w) => [w.id, w.usedPercent])).toEqual([["five_hour", 100], ["seven_day_opus", null], ["seven_day", 40], ["model:Fable", null]]);
    // An agent with nothing to draw says why, in the page's sentence — one that reports and has not
    // been heard from yet included.
    expect(usage.limits.slice(1).map((l) => [l.alert, l.unavailable])).toEqual([
      [null, "Codex could not be asked for its plan limits. (the app-server closed)"],
      [null, "Cursor does not report plan limits."],
      [null, "Run a Gemini session and its plan limits will appear here."],
    ]);
  });

  it("says a warning the provider gave without naming a window, and drops one whose window has reset", async () => {
    const at = (alertWindow: string | null, resetsAt: number) => recorded({ sessions: [], items: [] }, {
      "limits.get": (() => ({ limits: [plan("claude", { alert: "approaching", alertWindow, windows: [{ id: "seven_day", label: "Weekly", utilization: 81, resetsAt }] })] })) as never,
      "usage.summary": (() => month) as never,
    });
    const alertOf = async (alertWindow: string | null, resetsAt: number) =>
      MobileCalls["usage.get"].result.parse(((await attempt(api(), at(alertWindow, resetsAt).rpc, "usage.get", {})) as { result: unknown }).result).limits[0]!.alert;
    expect(await alertOf(null, later)).toBe("Limit nearly reached");
    expect(await alertOf("seven_day", later)).toBe("Weekly limit nearly reached");
    expect(await alertOf("seven_day", Date.now() - 1_000)).toBeNull();
    // Named or not, the level travels with the words; a window the provider did not name is every window.
    const toneOf = async (alertWindow: string | null, resetsAt: number) => {
      const limits = MobileCalls["usage.get"].result.parse(((await attempt(api(), at(alertWindow, resetsAt).rpc, "usage.get", {})) as { result: unknown }).result).limits[0]!;
      return [limits.alertLevel, limits.alertWindow];
    };
    expect(await toneOf(null, later)).toEqual(["approaching", null]);
    expect(await toneOf("seven_day", later)).toEqual(["approaching", "seven_day"]);
    expect(await toneOf("seven_day", Date.now() - 1_000)).toEqual([null, null]);
  });

  it("counts this calendar month on the Mac's clock, against its budget, with its five heaviest sessions by their rows' names", async () => {
    const { rpc, asked } = rig();
    const before = Date.now();
    const got = await attempt(api(), rpc, "usage.get", {});
    if (!got.ok) throw new Error(got.message);
    const { spend } = MobileCalls["usage.get"].result.parse(got.result);
    const first = new Date(before);
    // THE MUTANT: the last thirty days for "this month", and the meter reads a different sum from the Mac's.
    const [, range] = asked.find(([m]) => m === "usage.summary") as [string, { from: number; to: number }];
    expect(range.from).toBe(new Date(first.getFullYear(), first.getMonth(), 1).getTime());
    expect(range.to).toBeGreaterThanOrEqual(before);
    expect(spend.monthToDate).toBe(22);
    expect(spend.budget).toBe(50);
    expect(spend.topSessions.map((s) => [s.id, s.title, s.cost])).toEqual([
      ["b", "The heavy one", 7], ["e", "Session", 5], ["g", "Session", 4], ["d", "Renamed", 3], ["f", "Session", 2],
    ]);
  });

  it("says there is no budget when the Mac has none set", async () => {
    const rpc = fakeRpc({ sessions: [], items: [] }, {
      "limits.get": (() => ({ limits: [] })) as never,
      "usage.summary": (() => ({ ...month, sessions: [], budget: { ...month.budget, budget: { ...month.budget.budget, monthlyUsd: null } } })) as never,
    });
    expect(await attempt(api(), rpc, "usage.get", {})).toMatchObject({ ok: true, result: { limits: [], spend: { budget: null, topSessions: [] } } });
  });
});

describe("Review", () => {
  // Review went with the first Teams. The phone's Review screen still asks, and is answered as an empty
  // Review rather than with an error it would have to explain.
  it("lists nothing, and finds no review a phone still holds", async () => {
    const rpc = fakeRpc({ sessions: [], items: [] });
    const got = await attempt(api(), rpc, "reviews.list", {});
    if (!got.ok) throw new Error(got.message);
    expect(MobileCalls["reviews.list"].result.parse(got.result)).toEqual({ reviews: [] });
    expect(await attempt(api(), rpc, "review.get", { id: "r1" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(api(), rpc, "review.decide", { id: "r1", decision: "approve" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(api(), rpc, "review.file", { id: "r1", path: "/tmp/a.png" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("Scheduled", () => {
  const schedule = (id: string, spaceId: string, cron: string, extra: Partial<Schedule> = {}): Schedule => ({
    id, spaceId, title: id, goal: id, cron, enabled: true, constraints: null, nextRunAt: null, lastRunAt: null, lastRunId: null, lastSkippedAt: null,
    newSessionPerRun: true, archiveSucceeded: false, roleId: null, permissionMode: "bypassPermissions", createdBySession: null, createdAt: 0, updatedAt: 0, ...extra,
  });
  const run = (id: string, state: Run["state"], sessionId: string | null): Run => ({
    id, spaceId: "s1", title: id, goal: id, agentKind: "claude", environmentId: null, constraints: null, dedupeKey: null, state, attempt: 1, maxAttempts: 1, sessionId,
    scheduleId: null, roleId: null, wokeOn: null, costUsd: null, deadlineAt: null, result: null, error: null, createdAt: 0, startedAt: 0, settledAt: null, updatedAt: 0,
  });
  const tasks: Record<string, Schedule[]> = {
    s1: [
      schedule("later", "s1", "0 16 * * 5", { nextRunAt: 3_000, lastRunId: "never-read", lastRunAt: 50 }),
      schedule("paused", "s1", "0 9 * * 1-5", { enabled: false, nextRunAt: 1_000, lastRunId: "failed", lastRunAt: 40, createdAt: 5 }),
    ],
    s2: [
      schedule("sooner", "s2", "15 * * * *", { nextRunAt: 2_000, lastRunId: "read", lastRunAt: 60 }),
      schedule("deleted-run", "s2", "0 9 1 * *", { lastRunId: "gone", lastRunAt: 30, createdAt: 9 }),
      schedule("asks", "s2", "0 8 * * *", { nextRunAt: 2_500, lastRunId: "blocked", lastRunAt: 70 }),
    ],
  };
  const runs: Record<string, Run> = {
    "never-read": run("never-read", "succeeded", "run-1"), read: run("read", "succeeded", "run-2"), failed: run("failed", "failed", null),
    blocked: run("blocked", "blocked", "run-3"), now: run("now", "queued", null),
  };
  const rig = () => recorded({
    sessions: [session("run-1", "s1", { lastEventSeq: 9, seenSeq: 0 }), session("run-2", "s2", { lastEventSeq: 9, seenSeq: 9 }), session("run-3", "s2", { lastEventSeq: 4, seenSeq: 2 })],
    items: [],
  }, {
    "schedules.list": ((p: { spaceId: string }) => tasks[p.spaceId] ?? []) as never,
    "teammates.list": (() => []) as never,
    "runs.get": ((p: { id: string }) => (runs[p.id] ? { run: runs[p.id], attempts: [] } : null)) as never,
    "schedules.runNow": ((p: { id: string }) => {
      if (p.id === "busy") throw new RpcCallError("SCHEDULE_BUSY", "this task continues one session, and its last run is still going");
      return { ...tasks.s1![0]!, lastRunId: "now", lastRunAt: 100 };
    }) as never,
  });

  it("lists every space's tasks in the Scheduled page's order, in its words, with how each last run went", async () => {
    const got = await attempt(api(), rig().rpc, "schedules.list", {});
    if (!got.ok) throw new Error(got.message);
    const { tasks: listed } = MobileCalls["schedules.list"].result.parse(got.result);
    // What runs next first; then what is paused or has nothing left to run, the newest of those first.
    expect(listed.map((t) => [t.id, t.spaceName, t.when])).toEqual([
      ["sooner", "Space s2", "Every hour at :15"], ["asks", "Space s2", "Every day at 8:00 AM"], ["later", "Space s1", "Fridays at 4:00 PM"],
      ["deleted-run", "Space s2", "The 1st of every month at 9:00 AM"], ["paused", "Space s1", "Weekdays at 9:00 AM"],
    ]);
    // THE MUTANT: the sidebar's unread rule, which reads a session nobody ever opened as read — and a
    // run a clock started while nobody looked has no dot.
    expect(Object.fromEntries(listed.map((t) => [t.id, t.lastRun]))).toEqual({
      sooner: { state: "Finished", sessionId: "run-2", unread: false, error: null },
      asks: { state: "Needs you", sessionId: "run-3", unread: true, error: null },
      later: { state: "Finished", sessionId: "run-1", unread: true, error: null },
      // A run deleted since is no run to say anything of.
      "deleted-run": null,
      paused: { state: "Failed", sessionId: null, unread: false, error: null },
    });
    expect(listed.find((t) => t.id === "paused")).toMatchObject({ enabled: false, nextRunAt: 1_000, lastRunAt: 40 });
  });

  it("runs a task now as the desktop's Run now does, and answers with the run it started", async () => {
    const { rpc, asked } = rig();
    expect(await attempt(api(), rpc, "schedules.runNow", { id: "later" })).toEqual({ ok: true, result: { task: {
      id: "later", spaceId: "s1", spaceName: "Space s1", title: "later", when: "Fridays at 4:00 PM", enabled: true, nextRunAt: 3_000, lastRunAt: 100,
      lastRun: { state: "Starting", sessionId: null, unread: false, error: null },
      goal: "later", cron: "0 16 * * 5", cadence: { repeat: "weekly", weekday: 5, hour: 16, minute: 0 },
      agentKind: "claude", model: null, effort: null, newSessionPerRun: true, archiveSucceeded: false, lastSkippedAt: null, teammateId: null,
    } } });
    expect(asked.filter(([m]) => m === "schedules.runNow")).toEqual([["schedules.runNow", { id: "later" }]]);
    // A task whose last run is still going says why it will not start another, in the Mac's words.
    expect(await attempt(api(), rpc, "schedules.runNow", { id: "busy" })).toMatchObject({ ok: false, code: "FORBIDDEN", message: expect.stringContaining("still going") });
  });
});

describe("session.screens and session.screen", () => {
  /** Space s1 holds a phone, an emulator, a renamed simulator, this Mac's TextEdit, a Mac at an address
   *  connected, one still connecting and a guest that is off; s2 holds one simulator of its own. */
  const sims = [
    simulator("sim-pro", "s1", "iPhone 17 Pro"),
    simulator("sim-pixel", "s1", "Pixel 9", { platform: "android" }),
    simulator("sim-phone", "s1", "Carlton's iPhone", { physical: true }),
    simulator("sim-renamed", "s1", "Simulator"),
    simulator("sim-other", "s2", "iPad Air"),
  ];
  const simStates = [simulatorState("sim-pro", "running"), simulatorState("sim-pixel", "off"), simulatorState("sim-phone", "running"),
    simulatorState("sim-renamed", "serving"), simulatorState("sim-other", "running")];
  const machines = [machine("m-textedit", "s1", "TextEdit", "mac"), machine("m-mini", "s1", "Mac mini", "vnc"), machine("m-studio", "s1", "Studio", "vnc"),
    machine("m-debian", "s1", "Debian", "qemu")];
  const machineStates = [machineState("m-textedit", "running"), machineState("m-mini", "running"), machineState("m-studio", "booting"), machineState("m-debian", "off")];
  const items = [item("sim-renamed", "s1", "Checkout flow", { kind: "simulator" }), item("m-textedit", "s1", "TextEdit", { kind: "machine" })];

  function rig(o: { capture?: (p: { simulatorId: string }) => unknown; machineCapture?: (p: { machineId: string }) => unknown } = {}) {
    return recorded({ sessions: [session("in-s1", "s1"), session("in-s2", "s2")], items: [] }, {
      "simulators.list": ((p: { spaceId: string }) => ({ simulators: sims.filter((x) => x.spaceId === p.spaceId), states: simStates })) as never,
      "machines.list": ((p: { spaceId: string }) => ({ machines: machines.filter((x) => x.spaceId === p.spaceId), states: machineStates })) as never,
      "items.list": ((p: { spaceId: string }) => items.filter((it) => it.spaceId === p.spaceId)) as never,
      "simulators.capture": (o.capture ?? (() => ({ data: pngHeader(1206, 2622).toString("base64"), mimeType: "image/png", width: 1206, height: 2622 }))) as never,
      // A machine's frame: a JPEG, at a size the machine reports that is not the picture's.
      "machines.capture": (o.machineCapture ?? (() => ({ data: jpegHeader(1600, 1000).toString("base64"), mimeType: "image/jpeg", width: 800, height: 500 }))) as never,
    });
  }
  /** A downscaler that records what it was asked, and what it found at the path it was given, then
   *  answers with a JPEG the size `sips -Z` would make of a 1206 by 2622 screen. */
  function shrinking(answer?: (side: number) => Buffer) {
    const asked: { path: string; side: number; quality: number; read: Buffer }[] = [];
    const downscale: Downscale = async (path, side, quality) => {
      asked.push({ path, side, quality, read: readFileSync(path) });
      return answer?.(side) ?? jpegHeader(Math.round(side * 1206 / 2622), side);
    };
    return { asked, downscale };
  }
  const captures = (asked: [string, unknown][]) => asked.filter(([m]) => m.endsWith(".capture"));

  it("lists every simulator and machine in the session's space but a Mac app, live ones first, then by name, each said in words", async () => {
    const got = await attempt(api(), rig().rpc, "session.screens", { id: "in-s1" });
    if (!got.ok) throw new Error(got.message);
    const { screens } = MobileCalls["session.screens"].result.parse(got.result);
    // This Mac's TextEdit is started, but a phone is not shown a Mac app in 2.6.1 (`phoneMayWatch`).
    // THE MUTANT: list every machine in the space.
    expect(screens.map((s) => s.id)).not.toContain("m-textedit");
    expect(screens).toEqual([
      { id: "sim-phone", kind: "simulator", name: "Carlton's iPhone", detail: "Your iPhone", live: true },
      { id: "sim-pro", kind: "simulator", name: "iPhone 17 Pro", detail: "iOS Simulator", live: true },
      { id: "m-mini", kind: "machine", name: "Mac mini", detail: "Remote screen", live: true },
      // Renamed in the sidebar: the pane is called what its row is called. Serving is not yet a picture.
      { id: "sim-renamed", kind: "simulator", name: "Checkout flow", detail: "iOS Simulator", live: false },
      { id: "m-debian", kind: "machine", name: "Debian", detail: "Virtual machine", live: false },
      { id: "sim-pixel", kind: "simulator", name: "Pixel 9", detail: "Android emulator", live: false },
      // Still connecting: nothing has arrived from it yet.
      { id: "m-studio", kind: "machine", name: "Studio", detail: "Remote screen", live: false },
    ]);
    // Another space's session sees that space's, and a space with none answers none.
    expect(await attempt(api(), rig().rpc, "session.screens", { id: "in-s2" })).toEqual({ ok: true, result: { screens: [
      { id: "sim-other", kind: "simulator", name: "iPad Air", detail: "iOS Simulator", live: true },
    ] } });
  });

  it("pictures a live screen as a JPEG no longer than the side asked for, from a capture kept outside the space's folder and gone after", async () => {
    const { rpc, asked } = rig();
    const small = shrinking();
    const before = Date.now();
    const got = await attempt(api(small.downscale), rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator", maxSide: 1000 });
    expect(got).toEqual({ ok: true, result: { mime: "image/jpeg", data: jpegHeader(460, 1000).toString("base64"), width: 460, height: 1000, capturedAt: expect.any(Number) } });
    expect(MobileCalls["session.screen"].result.safeParse((got as { result: unknown }).result).success).toBe(true);
    expect((got as { result: { capturedAt: number } }).result.capturedAt).toBeGreaterThanOrEqual(before);
    expect(captures(asked)).toEqual([["simulators.capture", { simulatorId: "sim-pro" }]]);
    // The capture itself, written where nobody looks for `sips` to read, at the quality a frame is made at.
    expect(small.asked.map(({ side, quality }) => [side, quality])).toEqual([[1000, 65]]);
    const { path, read } = small.asked[0]!;
    expect(read.equals(pngHeader(1206, 2622))).toBe(true);
    expect(path.startsWith(tmpdir())).toBe(true);
    expect(path.endsWith(".png")).toBe(true);
    // THE MUTANT: leave the capture behind. A frame every second or two would fill the folder.
    expect(existsSync(dirname(path))).toBe(false);
    // …and one a server left there when it stopped part way is one its next start clears.
    expect(CAPTURE_LEFTOVER.test(basename(dirname(path)))).toBe(true);

    // A machine's frame may be a JPEG, read as one; its size is the frame's, never the one the machine reported.
    const mac = shrinking(() => jpegHeader(1000, 625));
    expect(await attempt(api(mac.downscale), rig().rpc, "session.screen", { id: "in-s1", screenId: "m-mini", kind: "machine" }))
      .toMatchObject({ ok: true, result: { width: 1000, height: 625 } });
    expect(mac.asked[0]!.path.endsWith(".jpg")).toBe(true);
  });

  it("brings the side asked for inside SCREEN_SIDE, and makes a heavy frame again, smaller, at most twice", async () => {
    const sides = async (maxSide?: number) => {
      const small = shrinking();
      await attempt(api(small.downscale), rig().rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator", ...(maxSide === undefined ? {} : { maxSide }) });
      return small.asked.map((a) => a.side);
    };
    expect(await sides()).toEqual([SCREEN_SIDE.default]);
    expect(await sides(100)).toEqual([SCREEN_SIDE.min]);
    expect(await sides(5_000)).toEqual([SCREEN_SIDE.max]);
    expect(await sides(-1)).toEqual([SCREEN_SIDE.min]);
    expect(await sides(777.4)).toEqual([777]);

    const heavy = shrinking((side) => side === 1000 ? Buffer.concat([jpegHeader(460, 1000), Buffer.alloc(FRAME_MAX_BYTES)]) : jpegHeader(322, 700));
    expect(await attempt(api(heavy.downscale), rig().rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator" }))
      .toMatchObject({ ok: true, result: { width: 322, height: 700 } });
    expect(heavy.asked.map(({ side, quality }) => [side, quality])).toEqual([[1000, 65], [700, 50]]);

    // Heavy still at seven tenths: once more at half, plainer.
    const heavier = shrinking((side) => side > 500 ? Buffer.concat([jpegHeader(Math.round(side * 0.46), side), Buffer.alloc(FRAME_MAX_BYTES)]) : jpegHeader(230, 500));
    expect(await attempt(api(heavier.downscale), rig().rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator" }))
      .toMatchObject({ ok: true, result: { width: 230, height: 500 } });
    expect(heavier.asked.map(({ side, quality }) => [side, quality])).toEqual([[1000, 65], [700, 50], [500, 40]]);
    // Heavier than FRAME_MAX_BYTES even then, it is not sent. THE MUTANT: send the last encode whatever it
    // weighs — "bounded on every side" would then be bounded on all but one.
    const noisy = shrinking((side) => Buffer.concat([jpegHeader(Math.round(side * 0.46), side), Buffer.alloc(FRAME_MAX_BYTES)]));
    expect(await attempt(api(noisy.downscale), rig().rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator" }))
      .toEqual({ ok: false, code: "INTERNAL", message: "That screen is too detailed to send to a phone, even made small." });
    expect(noisy.asked).toHaveLength(3);
  });

  it("refuses a screen of another space as one it does not have, and one that is not live in words, capturing neither", async () => {
    const { rpc, asked } = rig();
    const small = shrinking();
    const a = api(small.downscale);
    // THE MUTANT: capture by the id the phone names, whatever space it is in.
    expect(await attempt(a, rpc, "session.screen", { id: "in-s1", screenId: "sim-other", kind: "simulator" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(a, rpc, "session.screen", { id: "in-s1", screenId: "m-textedit", kind: "simulator" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(a, rpc, "session.screen", { id: "in-s1", screenId: "sim-pixel", kind: "simulator" })).toEqual({ ok: false, code: "FORBIDDEN", message: "Pixel 9 is not running on the Mac." });
    expect(await attempt(a, rpc, "session.screen", { id: "in-s1", screenId: "m-studio", kind: "machine" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    // A Mac app, though started, is refused as one that is not live: each frame of one would be a whole
    // snapshot on the helper an agent acts through. THE MUTANT: picture it because it is running.
    expect(await attempt(a, rpc, "session.screen", { id: "in-s1", screenId: "m-textedit", kind: "machine" }))
      .toEqual({ ok: false, code: "FORBIDDEN", message: "TextEdit is an app on the Mac, and Realm does not show a Mac app's screen on a phone." });
    // …and in another space's session it is not found, as one that never was.
    expect(await attempt(a, rpc, "session.screen", { id: "in-s2", screenId: "m-textedit", kind: "machine" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(captures(asked)).toEqual([]);
    expect(small.asked).toEqual([]);
  });

  it("says why a live screen could not be captured just now, in the Mac's words, as a failure worth asking again", async () => {
    // THE MUTANT: FORBIDDEN, as a screen that is not live is refused — a phone takes that as gone for
    // good, and stops watching a device whose runner missed one answer.
    const stalled = rig({ capture: () => { throw new RpcCallError("UNAVAILABLE", "the device's runner is not answering"); } });
    expect(await attempt(api(shrinking().downscale), stalled.rpc, "session.screen", { id: "in-s1", screenId: "sim-phone", kind: "simulator" }))
      .toEqual({ ok: false, code: "INTERNAL", message: "the device's runner is not answering" });
    // Not even the Mac's NOT_FOUND for the capture: the screen is listed and live, so it is a capture that failed.
    const driverless = rig({ machineCapture: () => { throw new RpcCallError("NOT_FOUND", "that machine has nothing to capture"); } });
    expect(await attempt(api(shrinking().downscale), driverless.rpc, "session.screen", { id: "in-s1", screenId: "m-mini", kind: "machine" }))
      .toEqual({ ok: false, code: "INTERNAL", message: "that machine has nothing to capture" });
    const empty = rig({ machineCapture: () => ({ data: null, mimeType: "image/jpeg", width: 0, height: 0 }) });
    expect(await attempt(api(shrinking().downscale), empty.rpc, "session.screen", { id: "in-s1", screenId: "m-mini", kind: "machine" }))
      .toEqual({ ok: false, code: "INTERNAL", message: "Mac mini had nothing on screen to show." });
    // Bytes that are no picture are not handed to `sips`, and a frame that comes back no JPEG is not sent.
    const garbled = rig({ capture: () => ({ data: Buffer.from("not a picture").toString("base64"), mimeType: "image/png", width: 0, height: 0 }) });
    const untouched = shrinking();
    expect(await attempt(api(untouched.downscale), garbled.rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator" })).toMatchObject({ ok: false, code: "INTERNAL" });
    expect(untouched.asked).toEqual([]);
    expect(await attempt(api(shrinking(() => Buffer.from("jpeg")).downscale), rig().rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator" }))
      .toMatchObject({ ok: false, code: "INTERNAL" });
  });

  it("takes one capture of a screen at a time, for every call that comes while it is taken: the viewer's, the session card's, another phone's", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const png = { data: pngHeader(1206, 2622).toString("base64"), mimeType: "image/png", width: 1206, height: 2622 };
    const phone = rig({ capture: async () => { await held; return png; } });
    const another = rig({ capture: async () => { await held; return png; } });
    const small = shrinking();
    const a = api(small.downscale);
    const ask = (rpc: RpcPort, maxSide: number) => attempt(a, rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator", maxSide });
    const asking = [ask(phone.rpc, 1000), ask(phone.rpc, 320), ask(another.rpc, 1000)];
    // Every call has come to the capture before it answers.
    await new Promise((resolve) => setImmediate(resolve));
    release();
    const frames = await Promise.all(asking);
    // THE MUTANT: no guard — the gateway answers a phone's calls as they come, so each took a capture of its own.
    expect([...captures(phone.asked), ...captures(another.asked)]).toEqual([["simulators.capture", { simulatorId: "sim-pro" }]]);
    // Each made at the side it asked for, from the one capture, taken at one moment.
    expect(frames.map((f) => f.ok && (f.result as { height: number }).height)).toEqual([1000, 320, 1000]);
    expect(new Set(frames.map((f) => (f as { result: { capturedAt: number } }).result.capturedAt)).size).toBe(1);
    // Once it is taken the screen is let go, and the next call takes a new one.
    expect(await ask(another.rpc, 1000)).toMatchObject({ ok: true });
    expect(captures(another.asked)).toHaveLength(1);
  });

  it("gives up on a capture after SCREEN_DEADLINE_MS, inside a phone's 15 s, as a failure worth asking again, and lets the screen go", async () => {
    vi.useFakeTimers();
    try {
      let taken = 0;
      const png = { data: pngHeader(1206, 2622).toString("base64"), mimeType: "image/png", width: 1206, height: 2622 };
      // A device whose first capture never answers.
      const { rpc, asked } = rig({ capture: () => (taken++ === 0 ? new Promise(() => {}) : png) });
      const a = api(shrinking().downscale);
      const ask = () => attempt(a, rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator" });
      let answered = false;
      const first = ask().finally(() => { answered = true; });
      const joined = ask();
      await vi.advanceTimersByTimeAsync(SCREEN_DEADLINE_MS - 1);
      expect(answered).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await first).toEqual({ ok: false, code: "INTERNAL", message: "The Mac could not take a picture of iPhone 17 Pro in time." });
      expect(await joined).toEqual({ ok: false, code: "INTERNAL", message: "The Mac could not take a picture of iPhone 17 Pro in time." });
      expect(SCREEN_DEADLINE_MS).toBeLessThan(15_000);
      // THE MUTANT: hold the screen until its capture answers — one that never does would hold it for good,
      // and every call after would wait on it until the phone gave up.
      expect(await ask()).toMatchObject({ ok: true, result: { height: 1000 } });
      expect(captures(asked)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers within SCREEN_DEADLINE_MS though the capture came and its frame did not", async () => {
    vi.useFakeTimers();
    try {
      let release!: () => void;
      const stuck = new Promise<void>((resolve) => { release = resolve; });
      const written: string[] = [];
      // `sips` stuck on the capture, as one under load can be for half a minute.
      const downscale: Downscale = async (path, side) => { written.push(path); await stuck; return jpegHeader(Math.round(side * 1206 / 2622), side); };
      const asking = attempt(api(downscale), rig().rpc, "session.screen", { id: "in-s1", screenId: "sim-pro", kind: "simulator" });
      await vi.advanceTimersByTimeAsync(SCREEN_DEADLINE_MS);
      // THE MUTANT: a deadline on the capture alone — the phone would wait out its own 15 s instead.
      expect(await asking).toEqual({ ok: false, code: "INTERNAL", message: "The Mac could not take a picture of iPhone 17 Pro in time." });
      // The capture it was made from is still removed, once `sips` lets go of it.
      release();
      await vi.waitFor(() => expect(existsSync(dirname(written[0]!))).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what a picture of a screen leaves in the temporary folder", () => {
  it("is cleared as the server starts, once it is older than any still being made, and nothing else is", async () => {
    const dir = tempDir("realm-tmp-");
    const now = Date.now();
    const HOUR = 3_600_000;
    const left = (name: string, age: number, folder = false): string => {
      const path = join(dir, name);
      if (folder) { mkdirSync(path); writeFileSync(join(path, "capture.png"), "a picture"); } else writeFileSync(path, "a picture");
      utimesSync(path, new Date(now - age), new Date(now - age));
      return path;
    };
    const stale = [
      // A simulator's PNG as 2.6.0 named it, and as it is named now.
      left("realm-simulator-01JSIMULATOR00000000000001-1790000000000.png", HOUR),
      left("realm-simulator-01JSIMULATOR00000000000001-6f1c2a4e-9b0d-4f3a-8e2b-1c5d7a9e3f60.png", HOUR),
      left("realm-screen-w22hRq", HOUR, true),
      left("realm-preview-Ab3dE9", HOUR, true),
    ];
    const kept = [
      // One being made just now, by a server running beside this one.
      left("realm-screen-q9ZrT2", 30_000, true),
      // A live check's pictures, kept on purpose, and what is not a picture's at all.
      left("realm-simulator-agent-tools-tap.png", HOUR),
      left("realm-simulator-pick", HOUR, true),
      left("realm-checkpoint-Xy12Ab", HOUR, true),
      left("serve-sim", HOUR, true),
    ];
    await clearCaptureLeftovers(dir, now);
    // THE MUTANT: clear nothing — a frame cut off by a crash is up to three full-size files that stay for good.
    expect(stale.filter((path) => existsSync(path))).toEqual([]);
    // THE MUTANT: clear by the prefix alone, or whatever its age.
    expect(kept.filter((path) => !existsSync(path))).toEqual([]);
    // As the real server starts, and only there: no test's server clears the Mac's own temporary folder.
    expect(readFileSync(join(__dirname, "../main.ts"), "utf8")).toContain("void clearCaptureLeftovers();");
  });
});

describe("moving a session from the phone", () => {
  const ENV = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const WORKTREE = "01JWORKTREE000000000000000";
  const user = homedir();
  const options = {
    from: { machine: null, environmentId: ENV, cwd: join(user, "realm"), branch: "main", kind: "primary" as const },
    machineName: "Mac mini",
    busy: true, blocked: null, pending: false, conversation: "native" as const, changedFiles: 3, leftBehind: ["the terminal", ".env"], stops: ["a background task"],
    environments: [{ environmentId: WORKTREE, path: join(user, "Realm/worktrees/x/feat-theme"), branch: "feat/theme", kind: "worktree" }],
    worktree: { available: true, reason: null },
  };

  it("names the Mac, the checkout it is in and every other one as the Mac's home shortens them", async () => {
    const rpc = fakeRpc({ sessions: [session("a", "s1")], items: [] }, {
      "sessions.moveOptions": (() => options) as never,
    });
    const answer = MobileCalls["session.moveOptions"].result.parse(await api().handle(channel(rpc), "session.moveOptions", { id: "a" }));
    // THE MUTANT: the gateway's own name for the Mac, or a second read for the checkout's kind.
    expect(rpc.calls).toEqual(["sessions.moveOptions"]);
    expect(answer).toEqual({
      mac: "Mac mini",
      from: { environmentId: ENV, path: "~/realm", branch: "main", kind: "primary" },
      busy: true, blocked: null, pending: false, conversation: "native", changedFiles: 3, leftBehind: ["the terminal", ".env"], stops: ["a background task"],
      checkouts: [{ environmentId: WORKTREE, path: "~/Realm/worktrees/x/feat-theme", branch: "feat/theme", kind: "worktree" }],
      worktree: { available: true, reason: null },
    });
  });

  it("asks the desktop for the move it shows, leaving the checkout it came from as it was, and answers with the session's row", async () => {
    const asked: unknown[] = [];
    const sessions = [session("a", "s1")];
    const rpc = fakeRpc({ sessions, items: [item("a", "s1", "Theme")] }, {
      "sessions.move": ((p: unknown) => { asked.push(p); return sessions[0]; }) as never,
    });
    const moved = await api().handle(channel(rpc), "session.move", { id: "a", to: { kind: "worktree" }, when: "after-turn" });
    await api().handle(channel(rpc), "session.move", { id: "a", to: { kind: "checkout", environmentId: WORKTREE } });
    expect(asked).toEqual([
      { id: "a", to: { kind: "worktree" }, keepSourceChanges: true, when: "after-turn" },
      { id: "a", to: { kind: "environment", environmentId: WORKTREE }, keepSourceChanges: true, when: "now" },
    ]);
    expect(MobileCalls["session.move"].result.parse(moved).session).toMatchObject({ id: "a", title: "Theme", status: "idle" });
  });

  it("refuses in the Mac's own words, and fails as any other call does for what is not a refusal", async () => {
    const refusing = (code: string, message: string) => fakeRpc({ sessions: [session("a", "s1")], items: [] }, {
      "sessions.move": (() => { throw new RpcCallError(code, message); }) as never,
    });
    const teammate = "This session cannot move: a teammate's chat stays where its teammate works.";
    expect(await attempt(api(), refusing("SESSION_MOVE_REFUSED", teammate), "session.move", { id: "a", to: { kind: "worktree" } }))
      .toEqual({ ok: false, code: "FORBIDDEN", message: teammate });
    expect(await attempt(api(), refusing("ENVIRONMENT_BUSY", "another session is working in that checkout"), "session.move", { id: "a", to: { kind: "worktree" } }))
      .toMatchObject({ ok: false, code: "FORBIDDEN" });
    const work = "its agent is still running a background task, which moving would stop";
    expect(await attempt(api(), refusing("MOVE_STOPS_WORK", work), "session.move", { id: "a", to: { kind: "worktree" }, when: "after-turn" }))
      .toEqual({ ok: false, code: "FORBIDDEN", message: work });
    expect(await attempt(api(), refusing("NOT_FOUND", "no session a"), "session.move", { id: "a", to: { kind: "worktree" } }))
      .toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await attempt(api(), refusing("SESSION_MOVE_REFUSED", "x"), "session.move", { id: "a", to: { kind: "server" } }))
      .toMatchObject({ ok: false, code: "INVALID_PARAMS" });
  });

  it("says a session being moved is running, as a phone from before moves waits on, and that it is moving", async () => {
    const h = await home({ sessions: [session("a", "s1", { status: "moving" }), session("b", "s1")], items: [item("a", "s1", "A"), item("b", "s1", "B")] });
    const rows = h.spaces.flatMap((s) => s.sessions);
    expect(rows.find((r) => r.id === "a")).toMatchObject({ status: "running", moving: true });
    expect(rows.find((r) => r.id === "b")).not.toHaveProperty("moving");
  });

  it("reads a move waiting behind the turn with the queue, its target named as the phone names it", async () => {
    const waiting = { moveId: "m", to: { kind: "environment" as const, environmentId: WORKTREE }, step: null };
    const rpc = fakeRpc({ sessions: [session("a", "s1")], items: [] }, { "sessions.queued": (() => ({ queued: [], move: waiting })) as never });
    expect(MobileCalls["session.queue"].result.parse(await api().handle(channel(rpc), "session.queue", { id: "a" })))
      .toEqual({ queued: [], move: { moveId: "m", to: { kind: "checkout", environmentId: WORKTREE }, step: null } });
    const none = fakeRpc({ sessions: [session("a", "s1")], items: [] });
    expect(await api().handle(channel(none), "session.queue", { id: "a" })).toEqual({ queued: [], move: null });
  });

  it("opens a session mid-move on the one progress row its stored steps draw, and the move beside it", async () => {
    const underWay = { moveId: "m", to: { kind: "worktree" as const }, step: "place" as const };
    const log = [stored("a", sessionEvent("moving", { moveId: "m", step: "preflight" })), stored("a", sessionEvent("moving", { moveId: "m", step: "place" }))];
    const rpc = fakeRpc({ sessions: [session("a", "s1", { status: "moving" })], items: [item("a", "s1", "A")] }, {
      "sessions.queued": (() => ({ queued: [], move: underWay })) as never,
      "sessions.events": eventsOf(log) as never,
      "agents.probe": (() => []) as never,
    });
    const opened = MobileCalls["session.open"].result.parse(await api().handle(channel(rpc), "session.open", { id: "a" }));
    expect(opened.move).toEqual({ moveId: "m", to: { kind: "worktree" }, step: "place" });
    // THE MUTANT: a second row drawn from the move's step, and the phone shows the move under way twice.
    expect(opened.rows).toMatchObject([{ key: "mv:m", kind: "notice", move: "moving", text: "Moving · Setting up the checkout" }]);
    expect(opened.rows).toHaveLength(1);
    const queued = fakeRpc({ sessions: [session("a", "s1")], items: [item("a", "s1", "A")] }, {
      "sessions.queued": (() => ({ queued: [], move: { ...underWay, step: null } })) as never,
      "agents.probe": (() => []) as never,
    });
    const waiting = MobileCalls["session.open"].result.parse(await api().handle(channel(queued), "session.open", { id: "a" }));
    expect(waiting).toMatchObject({ rows: [], move: { step: null } });
  });

  it("cancels a move as the desktop does", async () => {
    const rpc = fakeRpc({ sessions: [session("a", "s1")], items: [] }, { "sessions.cancelMove": (() => ({ cancelled: true })) as never });
    expect(await api().handle(channel(rpc), "session.cancelMove", { id: "a" })).toEqual({ cancelled: true });
  });
});

describe("the composer's / and @ lists", () => {
  const skill = (id: string, extra: { enabled?: boolean; valid?: boolean } = {}) =>
    ({ id, name: id === "mac" ? "Mac" : `${id} skill`, description: `What ${id} does`, path: `/skills/${id}/SKILL.md`, enabled: true, valid: true, ...extra });
  const command = (name: string, extra: { valid?: boolean; shadowedBy?: string | null; argumentHint?: string | null } = {}) =>
    ({ name, description: `Run ${name}`, argumentHint: null, path: `/commands/${name}.md`, valid: true, reason: null, shadowedBy: null, ...extra });
  function rig(agentKind: Session["agentKind"] = "claude") {
    const sent: Record<string, unknown>[] = [];
    const asked: Record<string, unknown>[] = [];
    const rpc = fakeRpc({ sessions: [session("s1", "sp1", { agentKind, cwd: "/Users/me/realm/" })], items: [] }, {
      "skills.list": (() => ({ root: "/skills", skills: [skill("review"), skill("off", { enabled: false }), skill("broken", { valid: false }), skill("mac", { enabled: false })] })) as never,
      "commands.list": (() => ({ root: "/commands", commands: [command("ship", { argumentHint: "<what>" }), command("lint"), command("bad", { valid: false }), command("old", { shadowedBy: "/x.md" })] })) as never,
      "commands.expand": ((p: Record<string, unknown>) => { asked.push(p); return { command: command("ship"), text: "Ship the docs and $2", missing: ["$2"] }; }) as never,
      "mentions.files": ((p: Record<string, unknown>) => { asked.push(p); return { hits: [{ path: "src/auth.ts", score: 9, marks: [] }, { path: ".env", score: 8, marks: [] }], truncated: false, source: "git" }; }) as never,
      "goals.start": ((p: Record<string, unknown>) => { asked.push(p); return { goal: {} }; }) as never,
      "sessions.send": ((p: Record<string, unknown>) => { sent.push(p); return { ok: true }; }) as never,
    });
    return { rpc, sent, asked, call: (method: string, params: Record<string, unknown>) => attempt(api(), rpc, method, { id: "s1", ...params }) };
  }

  it("lists the runnable commands and the skills the agent can be handed, with the mac skill on or off", async () => {
    const r = rig();
    const got = await r.call("session.composer", {});
    expect(got).toEqual({ ok: true, result: {
      commands: [{ name: "ship", description: "Run ship", argumentHint: "<what>" }, { name: "lint", description: "Run lint", argumentHint: null }],
      skills: [{ id: "review", name: "review skill", description: "What review does" }, { id: "mac", name: "Mac", description: "What mac does" }],
    } });
    expect(MobileCalls["session.composer"].result.safeParse((got as { result: unknown }).result).success).toBe(true);
  });

  it("offers an agent that is not given Realm's skills only the mac skill", async () => {
    const got = await rig("acp:cursor").call("session.composer", {});
    expect((got as { result: { skills: { id: string }[] } }).result.skills.map((k) => k.id)).toEqual(["mac"]);
  });

  it("names the folder's files where they are, and never one that holds a secret", async () => {
    const r = rig();
    expect(await r.call("session.mentionFiles", { query: "au" })).toEqual({ ok: true, result: { files: [{ path: "/Users/me/realm/src/auth.ts", rel: "src/auth.ts" }] } });
    expect(r.asked).toEqual([{ sessionId: "s1", query: "au" }]);
  });

  it("fills in a command in the session's space, leaving what the args did not reach", async () => {
    const r = rig();
    expect(await r.call("session.expandCommand", { name: "ship", args: "the docs" })).toEqual({ ok: true, result: { text: "Ship the docs and $2", missing: ["$2"] } });
    // With the checkout, whose .claude/commands are among the commands it can run.
    expect(r.asked).toEqual([{ spaceId: "sp1", name: "ship", args: "the docs", cwd: "/Users/me/realm/" }]);
  });

  it("starts a goal on its objective, and refuses one with no words", async () => {
    const r = rig();
    expect(await r.call("session.goal", { objective: "  ship the release notes " })).toEqual({ ok: true, result: { ok: true } });
    expect(r.asked).toEqual([{ sessionId: "s1", objective: "ship the release notes", tokenBudget: null }]);
    expect(await r.call("session.goal", { objective: "   " })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
  });

  it("sends a teammate, a file and a skill as the desktop's prompter does, and drops a ref whose token was deleted", async () => {
    const r = rig();
    const text = "@[designer] look at @[auth.ts] with @review, not me@review.dev";
    const got = await r.call("session.send", { text, mentionRefs: [
      { kind: "role", label: "designer", roleId: "t1" }, { kind: "file", label: "auth.ts", path: "/Users/me/realm/src/auth.ts" },
      { kind: "role", label: "cto", roleId: "t2" },
    ] });
    expect(got).toEqual({ ok: true, result: { ok: true } });
    expect(r.sent).toEqual([{ id: "s1", text, attachments: [], delivery: "auto", mentions: ["review"],
      mentionRefs: [{ kind: "role", label: "designer", roleId: "t1" }, { kind: "file", label: "auth.ts", path: "/Users/me/realm/src/auth.ts" }] }]);
  });

  it("sends words with no @ as they always went, without reading the skills", async () => {
    const r = rig();
    await r.call("session.send", { text: "plain words" });
    expect(r.sent).toEqual([{ id: "s1", text: "plain words", attachments: [], delivery: "auto" }]);
    expect(r.rpc.calls).not.toContain("skills.list");
  });

  it("refuses a file outside the session's folder, or one that holds a secret, and sends nothing", async () => {
    const r = rig();
    for (const path of ["/etc/passwd", "/Users/me/realm/../.ssh/id_ed25519", "/Users/me/realm/.env"]) {
      expect(await r.call("session.send", { text: "@[x] read it", mentionRefs: [{ kind: "file", label: "x", path }] }), path).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    }
    expect(r.sent).toEqual([]);
  });
});

describe("the @ list's tabs from the phone", () => {
  const phone = () => new MobileApi({ macName: () => "Test Mac", reportsDir: "/nonexistent", realmHome: "/nonexistent", dev: false, userHome: "/Users/me" });

  function rig() {
    const sent: Record<string, unknown>[] = [];
    const asked: [string, Record<string, unknown>][] = [];
    const rpc = fakeRpc({ sessions: [session("s1", "sp1")], items: [] }, {
      "tabs.list": ((p: Record<string, unknown>) => { asked.push(["tabs.list", p]); return { tabs: [
        { itemId: "b1", kind: "browser", title: "Sign in", favicon: "data:image/png;base64,AAAA", url: "https://example.com/login" },
        { itemId: "d1", kind: "documents", title: "notes.md", favicon: "", path: "/Users/me/realm/notes.md" },
        { itemId: "t1", kind: "terminal", title: "zsh", favicon: "", cwd: "/Users/me/code/realm", program: "claude" },
        { itemId: "t2", kind: "terminal", title: "zsh", favicon: "", cwd: "/tmp/elsewhere" },
      ] }; }) as never,
      // The read behind a preview has the page's text and its fields; a card says only what it came to.
      "tabs.preview": ((p: Record<string, unknown>) => { asked.push(["tabs.preview", p]); return {
        itemId: "b1", kind: "browser", title: "Sign in", url: "https://example.com/login", bytes: 812, truncated: false,
        text: "Password: hunter2", fields: [{ label: "Password", value: "hunter2", hidden: false }],
      }; }) as never,
      "sessions.send": ((p: Record<string, unknown>) => { sent.push(p); return { ok: true }; }) as never,
    });
    return { sent, asked, call: (method: string, params: Record<string, unknown>) => attempt(phone(), rpc, method, { id: "s1", ...params }) };
  }

  it("lists the space's panes in its order, by kind, title and address, without their page icons", async () => {
    const r = rig();
    const got = await r.call("session.tabs", {});
    expect(got).toEqual({ ok: true, result: { tabs: [
      { itemId: "b1", kind: "browser", title: "Sign in", url: "https://example.com/login" },
      { itemId: "d1", kind: "documents", title: "notes.md", path: "/Users/me/realm/notes.md" },
      { itemId: "t1", kind: "terminal", title: "zsh", cwd: "~/code/realm", program: "claude" },
      { itemId: "t2", kind: "terminal", title: "zsh", cwd: "/tmp/elsewhere" },
    ] } });
    expect(r.asked).toEqual([["tabs.list", { sessionId: "s1" }]]);
    expect(MobileCalls["session.tabs"].result.safeParse((got as { result: unknown }).result).success).toBe(true);
  });

  it("previews a card by its size alone: nothing read of the page reaches the phone", async () => {
    const r = rig();
    const tab = { itemId: "b1", kind: "browser", title: "Sign in" };
    const got = await r.call("session.tabPreview", { tab });
    expect(got).toEqual({ ok: true, result: { itemId: "b1", kind: "browser", title: "Sign in", url: "https://example.com/login", bytes: 812, truncated: false } });
    expect(JSON.stringify(got)).not.toContain("hunter2");
    expect(r.asked).toEqual([["tabs.preview", { sessionId: "s1", tab }]]);
  });

  it("says where a previewed terminal runs, from the phone's ~", async () => {
    const rpc = fakeRpc({ sessions: [session("s1", "sp1")], items: [] }, {
      "tabs.preview": (() => ({ itemId: "t1", kind: "terminal", title: "zsh", cwd: "/Users/me/code/realm", program: "claude", bytes: 12, truncated: false })) as never,
    });
    const got = await attempt(phone(), rpc, "session.tabPreview", { id: "s1", tab: { itemId: "t1", kind: "terminal", title: "zsh" } });
    expect(got).toEqual({ ok: true, result: { itemId: "t1", kind: "terminal", title: "zsh", cwd: "~/code/realm", program: "claude", bytes: 12, truncated: false } });
  });

  it("sends the cards with the words, and a message of tabs alone", async () => {
    const r = rig();
    const tabs = [{ itemId: "b1", kind: "browser", title: "Sign in" }];
    expect(await r.call("session.send", { text: "what is this page?", tabs })).toEqual({ ok: true, result: { ok: true } });
    expect(await r.call("session.send", { text: "", tabs })).toEqual({ ok: true, result: { ok: true } });
    expect(r.sent).toEqual([
      { id: "s1", text: "what is this page?", attachments: [], delivery: "auto", tabs },
      { id: "s1", text: "", attachments: [], delivery: "auto", tabs },
    ]);
    expect(await r.call("session.send", { text: "", tabs: [] })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
    expect(await r.call("session.send", { text: "x", tabs: Array.from({ length: 9 }, (_, i) => ({ ...tabs[0], itemId: `b${i}` })) })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
  });
});

describe("a session's goal from the phone", () => {
  const goal = (sessionId: string, status: Goal["status"], extra: Partial<Goal> = {}): Goal =>
    ({ sessionId, objective: `Finish ${sessionId}`, status, tokenBudget: null, tokensUsed: 0, turns: 1, note: null, startedAt: 1, updatedAt: 2, ...extra });
  function rig(goals: Goal[]) {
    const asked: [string, Record<string, unknown>][] = [];
    const hold = (method: string, answer: (p: Record<string, unknown>) => unknown) => ((p: Record<string, unknown>) => { asked.push([method, p]); return answer(p); }) as never;
    const rpc = fakeRpc({ sessions: [session("a", "s1"), session("b", "s1"), session("c", "s1")], items: [item("a", "s1", "A"), item("b", "s1", "B"), item("c", "s1", "C")], goals }, {
      "goals.set": hold("goals.set", (p) => ({ goal: { ...goal(p.sessionId as string, p.status as Goal["status"]), note: p.note } })),
      "goals.resume": hold("goals.resume", (p) => {
        if (p.sessionId === "c") throw new RpcCallError("INVALID_ARGUMENT", "that goal is already running");
        return { goal: goal(p.sessionId as string, "active") };
      }),
      "goals.clear": hold("goals.clear", () => ({ ok: true })),
    });
    return { asked, call: (method: string, params: Record<string, unknown>) => attempt(api(), rpc, method, params) };
  }

  it("names each row's goal on Home, and none on a session pursuing nothing", async () => {
    const r = rig([goal("a", "active"), goal("b", "blocked", { note: "No design file." })]);
    const got = await r.call("home.get", {});
    const rows = HomeSchema.parse((got as { result: unknown }).result).spaces[0]!.sessions;
    expect(Object.fromEntries(rows.map((s) => [s.id, s.goal ?? null]))).toEqual({
      a: { status: "active", objective: "Finish a" }, b: { status: "blocked", objective: "Finish b" }, c: null,
    });
  });

  it("opens a session with its goal, and with none", async () => {
    const r = rig([goal("a", "budget_limited", { tokenBudget: 1_000, tokensUsed: 1_000, note: "Budget spent." })]);
    const opened = MobileCalls["session.open"].result.parse(((await r.call("session.open", { id: "a" })) as { result: unknown }).result);
    expect(opened.goal).toEqual({ objective: "Finish a", status: "budget_limited", turns: 1, tokensUsed: 1_000, tokenBudget: 1_000, note: "Budget spent.", startedAt: 1, updatedAt: 2 });
    expect(opened.session.goal).toEqual({ status: "budget_limited", objective: "Finish a" });
    expect(opened.todos).toEqual([]);
    const none = MobileCalls["session.open"].result.parse(((await r.call("session.open", { id: "b" })) as { result: unknown }).result);
    expect(none.goal).toBeNull();
  });

  it("pauses, marks done, resumes and drops as the desktop's strip does, in its words", async () => {
    const r = rig([goal("a", "active")]);
    expect(await r.call("session.goalControl", { id: "a", action: "pause" })).toMatchObject({ ok: true, result: { goal: { status: "paused", note: "You paused it." } } });
    expect(await r.call("session.goalControl", { id: "a", action: "done" })).toMatchObject({ ok: true, result: { goal: { status: "complete", note: "Marked done by you." } } });
    expect(await r.call("session.goalControl", { id: "b", action: "resume" })).toMatchObject({ ok: true, result: { goal: { status: "active" } } });
    expect(await r.call("session.goalControl", { id: "a", action: "drop" })).toEqual({ ok: true, result: { goal: null } });
    expect(r.asked).toEqual([
      ["goals.set", { sessionId: "a", status: "paused", note: "You paused it." }],
      ["goals.set", { sessionId: "a", status: "complete", note: "Marked done by you." }],
      ["goals.resume", { sessionId: "b" }],
      ["goals.clear", { sessionId: "a" }],
    ]);
  });

  it("refuses a resume the Mac refuses, in the Mac's words, and an action it does not know", async () => {
    const r = rig([goal("c", "active")]);
    expect(await r.call("session.goalControl", { id: "c", action: "resume" })).toEqual({ ok: false, code: "FORBIDDEN", message: "that goal is already running" });
    expect(await r.call("session.goalControl", { id: "c", action: "edit" })).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
  });
});

describe("search.query", () => {
  const snip = (before: string, match: string) => [{ text: before, match: false }, { text: match, match: true }];
  const lists = (): Lists => ({
    sessions: [session("a", "s1"), session("b", "s1"), session("c", "s2"), session("gone", "s1")],
    items: [item("a", "s1", "Pelican migration"), item("b", "s1", "Notes"), item("c", "s2", "Pelican deck")],
  });
  /** The desktop's `search.query`, per profile: p1 found "a" by its title and in "b" and "a" by what was
   *  said; p2 found "c" by what was said; and a hit on a session the Mac no longer lists. */
  const desktop = (asked: unknown[]) => (p: never) => {
    const { profileId } = p as { profileId: string };
    asked.push(p);
    const none = { items: [], sessions: [], skills: [], memory: [] };
    if (profileId === "p2") return { ...none, sessions: [{ sessionId: "c", spaceId: "s2", title: "Pelican deck", seq: 40, snippet: snip("the ", "pelican") }] };
    return {
      ...none,
      items: [{ itemId: "i-a", spaceId: "s1", itemKind: "session", title: "Pelican migration", snippet: snip("", "Pelican") },
              { itemId: "i-x", spaceId: "s1", itemKind: "browser", title: "Pelican docs", snippet: snip("", "Pelican") }],
      sessions: [{ sessionId: "b", spaceId: "s1", title: "Notes", seq: 7, snippet: snip("a ", "pelican") },
                 { sessionId: "a", spaceId: "s1", title: "Pelican migration", seq: 3, snippet: snip("move the ", "pelican") },
                 { sessionId: "missing", spaceId: "s1", title: "?", seq: 1, snippet: snip("", "pelican") }],
    };
  };
  const search = async (params: Record<string, unknown>) => {
    const asked: unknown[] = [];
    const result = MobileCalls["search.query"].result.parse(
      await api().handle(channel(fakeRpc(lists(), { "search.query": desktop(asked) as never })), "search.query", params));
    return { hits: result.hits, asked };
  };

  it("lists title matches first, then sessions where something said matched, each session once with its best message", async () => {
    const { hits } = await search({ query: "pelican", profileId: "p1" });
    expect(hits.map((h) => h.session.id)).toEqual(["a", "b"]);
    expect(hits[0]!.title).toEqual(snip("", "Pelican"));
    expect(hits[0]!.message).toEqual({ seq: 3, snippet: snip("move the ", "pelican") });
    expect(hits[1]!.title).toBeNull();
    expect(hits[1]!.message?.seq).toBe(7);
    // A hit carries the row Home would draw: its space and its agent.
    expect(hits[1]!.session).toMatchObject({ spaceName: "Space s1", agentMark: expect.any(String) });
  });

  it("asks the desktop in the profile named, and in every profile, in their order, where none is or the Mac has no such one", async () => {
    expect((await search({ query: "pelican", profileId: "p2" })).hits.map((h) => h.session.id)).toEqual(["c"]);
    const every = await search({ query: "pelican" });
    expect(every.hits.map((h) => h.session.id)).toEqual(["a", "b", "c"]);
    expect(every.asked.map((p) => (p as { profileId: string }).profileId)).toEqual(["p1", "p2"]);
    expect((await search({ query: "pelican", profileId: "nope" })).asked).toHaveLength(2);
  });

  it("hands the desktop the query as typed, trimmed, at the most hits a group can have", async () => {
    const { asked } = await search({ query: "  pelican  ", profileId: "p1" });
    expect(asked).toEqual([{ profileId: "p1", query: "pelican", limit: 20 }]);
  });

  it("refuses a query of nothing but spaces", async () => {
    await expect(api().handle(channel(fakeRpc(lists())), "search.query", { query: "   " })).rejects.toMatchObject({ code: "INVALID_PARAMS" });
  });
});

describe("session.open's from", () => {
  const rows = (seqs: number[]) => seqs.map((seq) => ({ seq }));

  it("starts at the newest rows without it, and reaches back to the row of that seq with it", () => {
    const log = rows([1, 2, 3, 4, 5, 6]);
    expect(openingRow(log, 2)).toBe(4);
    expect(openingRow(log, 2, 2)).toBe(1);
    // Already among the newest: the newest rows, as without it.
    expect(openingRow(log, 2, 6)).toBe(4);
    // Past every row: the newest rows.
    expect(openingRow(log, 2, 99)).toBe(4);
  });

  it("finds the row of that seq even after an earlier row took a later seq", () => {
    // The first row is a tool call whose result came last; the match is the third.
    expect(openingRow(rows([9, 2, 3, 4, 5]), 1, 3)).toBe(2);
    // A seq no row has now: the first with a later one, at or before where it stood.
    expect(openingRow(rows([1, 4, 6, 8]), 1, 5)).toBe(2);
  });

  it("never answers with more than the most rows an opening holds", () => {
    const log = rows(Array.from({ length: SESSION_OPEN_MAX + 500 }, (_, i) => i + 1));
    expect(openingRow(log, 200, 1)).toBe(500);
  });

  it("is what session.open answers with", async () => {
    const log = Array.from({ length: 6 }, (_, i) => stored("long", sessionEvent("user_message", { text: `message ${i}`, attachments: [] })));
    const rpc = fakeRpc({ sessions: [session("long", "s1")], items: [item("long", "s1", "Long")] }, { "sessions.events": eventsOf(log) as never });
    const opened = MobileCalls["session.open"].result.parse(await api().handle(channel(rpc), "session.open", { id: "long", limit: 2, from: log[1]!.seq }));
    expect(opened.rows.map((r) => r.seq)).toEqual(log.slice(1).map((e) => e.seq));
    expect(opened.hasMore).toBe(true);
  });
});

describe("what a running row says on Home", () => {
  const sessions = [
    session("busy", "s1", { status: "running", environmentId: "e-wt", lastEventSeq: 9, activityAt: 3 }),
    session("started", "s1", { status: "running", environmentId: "e-plain", lastEventSeq: 4, activityAt: 2 }),
    session("resting", "s1", { environmentId: "e-wt", lastEventSeq: 7, seenSeq: 7, activityAt: 1 }),
  ];
  const log: Record<string, StoredSessionEvent[]> = {
    busy: [
      { seq: 5, sessionId: "busy", event: sessionEvent("user_message", { text: "fix the flaky test", attachments: [] }) },
      { seq: 8, sessionId: "busy", event: sessionEvent("tool_call", { toolUseId: "t1", name: "Edit", input: { file_path: "/Users/me/realm/apps/ios/Realm/Views/HomeView.swift", old_string: "a", new_string: "b" }, parentToolUseId: null }) },
    ],
    // A new prompt after its last call: this turn has made no call yet.
    started: [
      { seq: 2, sessionId: "started", event: sessionEvent("tool_call", { toolUseId: "t0", name: "Bash", input: { command: "ls" }, parentToolUseId: null }) },
      { seq: 4, sessionId: "started", event: sessionEvent("user_message", { text: "and now the docs", attachments: [] }) },
    ],
    resting: [{ seq: 6, sessionId: "resting", event: sessionEvent("tool_call", { toolUseId: "t2", name: "Bash", input: { command: "ls" }, parentToolUseId: null }) }],
  };
  const rpc = () => fakeRpc({ sessions, items: sessions.map((s) => item(s.id, "s1", s.id)) }, {
    "hosts.list": (() => ({ hosts: [] })) as never,
    "sessions.events": ((p: { id: string; beforeSeq?: number; limit: number; types?: string[] }) => (log[p.id] ?? [])
      .filter((e) => (p.beforeSeq === undefined || e.seq < p.beforeSeq) && (!p.types || p.types.includes(e.event.type))).slice(-p.limit)) as never,
    "environments.get": ((p: { id: string }) => ({ id: p.id, spaceId: "s1", path: "/Users/me/realm", branch: p.id === "e-wt" ? "billing-queue" : null, kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 })) as never,
    "sessions.listAll": (() => sessions.map((s) => ({ ...sessionListRow(s), ...(s.id === "busy" ? { progress: { seq: 8, done: 31, total: 48 } } : {}) }))) as never,
  });
  const rows = async () => {
    const home = HomeSchema.parse(await api().handle(channel(rpc()), "home.get", {}));
    return new Map(home.recent!.map((r) => [r.id, r]));
  };

  it("carries what it is doing, its branch and how far its checklist has got", async () => {
    const busy = (await rows()).get("busy")!;
    // THE MUTANTS: the file's whole path, the first call of the session, the branch of another checkout, or no count.
    expect(busy).toMatchObject({ doing: "Editing HomeView.swift", branch: "billing-queue", progress: { done: 31, total: 48 } });
  });

  it("says nothing it does not have: no call yet this turn, no branch, a session at rest", async () => {
    const by = await rows();
    expect(by.get("started")).not.toHaveProperty("doing");
    expect(by.get("started")).not.toHaveProperty("branch");
    expect(by.get("started")).not.toHaveProperty("progress");
    for (const key of ["doing", "branch", "progress"]) expect(by.get("resting")).not.toHaveProperty(key);
  });

  it("still lists Home when the Mac cannot say what a running session is doing", async () => {
    const bare = fakeRpc({ sessions, items: sessions.map((s) => item(s.id, "s1", s.id)) });
    const home = HomeSchema.parse(await api().handle(channel(bare), "home.get", {}));
    expect(home.recent!.find((r) => r.id === "busy")).not.toHaveProperty("branch");
  });
});

describe("computers.list", () => {
  const hosts: Host[] = [
    { id: "h-linux", kind: "existing", driver: { name: "A computer you have", logo: "linux" }, name: "build-box", machine: null, region: null, state: "running", pauseKind: "stop", available: true, setup: "ready" },
    { id: LOCAL_HOST, kind: "mac", driver: null, name: "This Mac", machine: "Test Mac · M4", region: null, state: null, pauseKind: null, available: true, setup: null },
    { id: "h-gcp", kind: "gcp", driver: { name: "Google Cloud", logo: "googleCloud" }, name: "gcp-small", machine: null, region: "us-central1", state: "paused", pauseKind: "stop", available: false, setup: "failed" },
  ];
  const sessions = [
    session("mac-working", "s1", { status: "running", activityAt: 2 }),
    session("mac-asking", "s1", { status: "waiting_permission", activityAt: 3 }),
    session("mac-resting", "s1", { activityAt: 4 }),
    session("mac-sub", "s1", { status: "running", activityAt: 5, dispatchedBy: { kind: "agent_run", sessionId: "mac-working" } }),
    session("linux-working", "s1", { status: "running", host: "h-linux", activityAt: 1 }),
  ];
  const list = async (more: Parameters<typeof fakeRpc>[1] = {}) => {
    const got = await api().handle(channel(fakeRpc({ sessions, items: sessions.map((s) => item(s.id, "s1", `${s.id} row`)) }, {
      // What a later `hosts.list` might carry beside a computer: none of it is the phone's.
      "hosts.list": (() => ({ hosts: hosts.map((h) => ({ ...h, endpoint: "10.0.0.7:22", token: "tok_live_123", account: "me@example.com" })) })) as never,
      ...more,
    })), "computers.list", {});
    return MobileCalls["computers.list"].result.parse(got).computers;
  };

  it("lists this Mac first, then the desktop's computers in its order, each on or off in its words", async () => {
    const computers = await list();
    // THE MUTANTS: the desktop's order kept with the Mac in the middle, a paused computer said to be on,
    // or the desktop's line rewritten.
    expect(computers.map((c) => c.id)).toEqual([LOCAL_HOST, "h-linux", "h-gcp"]);
    expect(computers.map((c) => c.on)).toEqual([true, true, false]);
    expect(computers[0]).toMatchObject({ name: "This Mac", kind: "mac", driver: null, mark: "apple", line: "Test Mac · M4" });
    expect(computers[2]).toMatchObject({ driver: "Google Cloud", mark: "googleCloud", line: "Google Cloud · us-central1 · Paused, starts on send", note: "Not set up" });
    expect(computers[1]).not.toHaveProperty("note");
  });

  it("puts each working or waiting session on its computer, newest first, and no sub-agent or resting one", async () => {
    const computers = await list();
    // THE MUTANTS: a session on every computer, a waiting one left out, a sub-agent listed, or the order turned.
    expect(computers[0]!.sessions.map((s) => [s.id, s.status])).toEqual([["mac-asking", "waiting"], ["mac-working", "running"]]);
    expect(computers[1]!.sessions).toEqual([{ id: "linux-working", title: "linux-working row", spaceName: "Space s1", status: "running" }]);
    expect(computers[2]!.sessions).toEqual([]);
  });

  it("sends nothing of a computer but what the page shows", async () => {
    const computers = await list();
    // THE MUTANT: the host spread whole, with its address, token and account.
    for (const c of computers) expect(Object.keys(c).sort()).toEqual(["driver", "id", "kind", "line", "mark", "name", "on", "sessions", ...("note" in c ? ["note"] : [])].sort());
    expect(JSON.stringify(computers)).not.toMatch(/10\.0\.0\.7|tok_live|example\.com|available|setup|region|state/);
  });
});
