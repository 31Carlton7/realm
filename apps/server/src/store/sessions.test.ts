import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { sessionEvent } from "@realm/contracts";
import { openDatabase } from "../db/database";
import { ProfilesStore } from "./profiles";
import { SpacesStore } from "./spaces";
import { SessionsStore, SessionEventsStore, REPLY_LINE_MAX, READ_MARKS_CAUGHT_UP, replyLine } from "./sessions";
import { SettingsStore } from "./settings";
import { EnvironmentsStore } from "./environments";
import { NotFoundError } from "./rows";

function fresh() {
  const home = tempDir("realm-");
  const db = openDatabase(join(home, "realm.db"));
  const p = new ProfilesStore(db).create({ name: "W", icon: "x", color: "#000" });
  const space = new SpacesStore(db, home).create({ profileId: p.id, name: "S", icon: "f" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  return { db, home, space, env };
}
const input = (spaceId: string, environmentId: string) => ({ spaceId, projectId: null, agentKind: "fake" as const, model: null, effort: null, permissionMode: "default", environmentId, title: "New session" });

describe("SessionsStore + SessionEventsStore", () => {
  it("keeps unfinished imports out of the page and every level of the subagent tree", () => {
    const { db, space, env } = fresh();
    try {
      const sessions = new SessionsStore(db);
      const childOf = (sessionId: string) => sessions.create({
        ...input(space.id, env.id), dispatchedBy: { kind: "agent_run", sessionId },
      });
      const root = sessions.create(input(space.id, env.id));
      const child = childOf(root.id);
      const nested = childOf(child.id);
      const leaf = childOf(nested.id);
      const staged = [childOf(root.id), childOf(child.id), childOf(nested.id)];
      for (const row of staged) db.prepare("UPDATE sessions SET status = 'importing' WHERE id = ?").run(row.id);
      const page = sessions.dispatchedPage(root.id, ["agent_run"], { limit: 1 });
      expect(page.children.map((row) => row.id)).toEqual([child.id]);
      expect(page.total).toBe(1);
      expect(page.nextBefore).toBeNull();
      for (const rows of [page.nested, sessions.dispatchedTree(child.id, ["agent_run"])]) {
        expect(rows.get(child.id)?.map((row) => row.id)).toEqual([nested.id]);
        expect(rows.get(nested.id)?.map((row) => row.id)).toEqual([leaf.id]);
      }
    } finally {
      db.close();
    }
  });

  it("creates a session, appends events with increasing seq, lists after seq, updates status/lastEventSeq", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db); const ev = new SessionEventsStore(db);
    const sess = s.create(input(space.id, env.id));
    expect(sess.status).toBe("idle"); expect(sess.lastEventSeq).toBe(0); expect(sess.providerSessionId).toBeNull();
    const a = ev.append(sess.id, sessionEvent("status", { status: "running" }));
    const b = ev.append(sess.id, sessionEvent("assistant_text", { messageId: "m", text: "hi" }));
    expect(b.seq).toBe(a.seq + 1);
    expect(ev.listAfter(sess.id, a.seq, 100).map((e) => e.seq)).toEqual([b.seq]);
    expect(ev.listAfter(sess.id, 0, 100).map((e) => e.event.type)).toEqual(["status", "assistant_text"]);
    expect(ev.listAfter(sess.id, 0, 1)).toHaveLength(1);
    s.update({ id: sess.id, status: "running", lastEventSeq: b.seq, providerSessionId: "p1" });
    expect(s.get(sess.id)?.status).toBe("running"); expect(s.get(sess.id)?.providerSessionId).toBe("p1");
    expect(s.get(sess.id)?.lastEventSeq).toBe(b.seq);
    expect(s.list(space.id).map((x) => x.id)).toEqual([sess.id]);
    expect(s.listAll()).toHaveLength(1);
  });
  it("keeps the computer a session runs on, this Mac unless it was made for another", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db);
    const here = s.create(input(space.id, env.id));
    const there = s.create({ ...input(space.id, env.id), host: "cloud-1" });
    expect(s.get(here.id)?.host).toBe("local");
    expect(s.listAll().map((x) => [x.id, x.host])).toEqual([[here.id, "local"], [there.id, "cloud-1"]]);
  });
  it("listOfTypes reads only the kinds asked for: the newest page by default, forward from a seq when given", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db); const ev = new SessionEventsStore(db);
    const sess = s.create(input(space.id, env.id));
    const said = (n: number) => ev.append(sess.id, sessionEvent("assistant_text", { messageId: `m${n}`, text: `line ${n}` }));
    const first = said(1);
    ev.append(sess.id, sessionEvent("status", { status: "running" }));
    said(2); said(3);
    ev.append(sess.id, sessionEvent("usage", { costUsd: 0, inputTokens: 1, outputTokens: 1, numTurns: 1 }));
    said(4);
    const texts = (rows: ReturnType<typeof ev.listOfTypes>) => rows.map((e) => (e.event.payload as { text: string }).text);
    // THE MUTANT: ascending without a seq. The default page is then the session's first lines, and a
    // reader asking what a long session is doing gets how it began.
    expect(texts(ev.listOfTypes(sess.id, ["assistant_text"], { limit: 2 }))).toEqual(["line 3", "line 4"]);
    expect(texts(ev.listOfTypes(sess.id, ["assistant_text"], { afterSeq: first.seq, limit: 2 }))).toEqual(["line 2", "line 3"]);
    // The kinds that were not asked for never take a slot of the page.
    expect(ev.listOfTypes(sess.id, ["assistant_text"], { limit: 10 })).toHaveLength(4);
    expect(ev.listOfTypes(sess.id, [], { limit: 10 })).toEqual([]);
  });
  it("listOfTypes stops at throughSeq, reading the range off the type index", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db);
    const sess = s.create(input(space.id, env.id));
    const prepared: string[] = [];
    const spy = new Proxy(db, { get: (t, k) => (k === "prepare" ? (sql: string) => { prepared.push(sql); return t.prepare(sql); } : Reflect.get(t, k)) });
    const ev = new SessionEventsStore(spy);
    const said = (n: number) => ev.append(sess.id, sessionEvent("assistant_text", { messageId: `m${n}`, text: `line ${n}` }));
    const first = said(1);
    said(2);
    const third = said(3);
    said(4);
    prepared.length = 0;
    const texts = ev.listOfTypes(sess.id, ["assistant_text", "tool_call"], { afterSeq: first.seq, throughSeq: third.seq, limit: 10 })
      .map((e) => (e.event.payload as { text: string }).text);
    expect(texts).toEqual(["line 2", "line 3"]);
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${prepared[0]}`).all(...prepared[0]!.split("?").slice(1).map(() => 0)) as { detail: string }[]).map((r) => r.detail).join(" | ");
    expect(plan).toMatch(/session_events_type \(session_id=\? AND type=\? AND seq>\? AND seq<\?\)/);
    expect(plan).not.toMatch(/SCAN session_events\b/);
  });
  it("update patches title/model/effort/permissionMode and delete cascades events", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db); const ev = new SessionEventsStore(db);
    const sess = s.create(input(space.id, env.id));
    ev.append(sess.id, sessionEvent("status", { status: "running" }));
    const u = s.update({ id: sess.id, title: "hello", model: "m1", effort: "high", permissionMode: "plan" });
    expect(u).toMatchObject({ title: "hello", model: "m1", effort: "high", permissionMode: "plan" });
    expect(s.update({ id: sess.id, model: null }).model).toBeNull();
    s.delete(sess.id);
    expect(s.get(sess.id)).toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS c FROM session_events").get()).toEqual({ c: 0 });
    expect(() => s.delete(sess.id)).toThrow(NotFoundError);
    expect(() => s.update({ id: sess.id, title: "x" })).toThrow(NotFoundError);
  });
  it("skips stored events that no longer validate", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db); const ev = new SessionEventsStore(db);
    const sess = s.create(input(space.id, env.id));
    db.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, ?, ?, ?)").run(sess.id, 1, "bogus", "{}");
    ev.append(sess.id, sessionEvent("error", { message: "e" }));
    expect(ev.listAfter(sess.id, 0, 10).map((e) => e.event.type)).toEqual(["error"]);
  });
  it("setLastEventSeq touches only the seq; findDanglingPermissions reports every unanswered request", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db); const ev = new SessionEventsStore(db);
    const sess = s.create(input(space.id, env.id));
    s.setLastEventSeq(sess.id, 42);
    expect(s.get(sess.id)).toMatchObject({ lastEventSeq: 42, status: "idle", title: "New session" });
    expect(ev.findDanglingPermissions(sess.id)).toEqual([]);
    const req = (id: string) => sessionEvent("permission_request", { requestId: id, toolName: "Bash", input: {}, title: "?", suggestions: [] });
    ev.append(sess.id, req("r1"));
    ev.append(sess.id, sessionEvent("permission_response", { requestId: "r1", decision: "allow" }));
    expect(ev.findDanglingPermissions(sess.id)).toEqual([]);
    ev.append(sess.id, req("r2")); ev.append(sess.id, req("r3")); ev.append(sess.id, req("r4"));
    ev.append(sess.id, sessionEvent("permission_response", { requestId: "r3", decision: "deny" }));
    expect(ev.findDanglingPermissions(sess.id)).toEqual(["r2", "r4"]);
    expect(ev.hasType(sess.id, "permission_request")).toBe(true);
    expect(ev.hasType(sess.id, "usage")).toBe(false);
  });
  it("rejects a session for an unknown space", () => {
    const { db, env } = fresh();
    expect(() => new SessionsStore(db).create(input("01ARZ3NDEKTSV4RRFFQ69G5FAV", env.id))).toThrow(NotFoundError);
  });
  it("rejects a session for an unknown environment, and for one belonging to another space", () => {
    const { db, home, space } = fresh();
    const s = new SessionsStore(db); const envs = new EnvironmentsStore(db);
    expect(() => s.create(input(space.id, "01ARZ3NDEKTSV4RRFFQ69G5FAV"))).toThrow(NotFoundError);
    const other = new SpacesStore(db, home).create({ profileId: new ProfilesStore(db).list()[0]!.id, name: "Other", icon: "f" });
    const otherEnv = envs.ensurePrimary(other.id);
    expect(() => s.create(input(space.id, otherEnv.id))).toThrow(/another space/);
  });
  it("cwd comes off the environment: moving the environment moves every session in it", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db);
    const a = s.create(input(space.id, env.id));
    const b = s.create(input(space.id, env.id));
    expect(a.cwd).toBe(env.path); expect(b.environmentId).toBe(env.id);
    db.prepare("UPDATE environments SET path = ? WHERE id = ?").run("/moved", env.id);
    expect(s.get(a.id)!.cwd).toBe("/moved");
    expect(s.list(space.id).map((x) => x.cwd)).toEqual(["/moved", "/moved"]);
  });
  it("moveToSpace re-points space/environment/project together, and rejects the same invariants as create", () => {
    const { db, home, space, env } = fresh();
    const s = new SessionsStore(db); const envs = new EnvironmentsStore(db);
    const other = new SpacesStore(db, home).create({ profileId: new ProfilesStore(db).list()[0]!.id, name: "Other", icon: "f" });
    const otherEnv = envs.ensurePrimary(other.id);
    const sess = s.create({ ...input(space.id, env.id), projectId: null });
    const moved = s.moveToSpace(sess.id, other.id, otherEnv.id, "some-project-id");
    expect(moved.spaceId).toBe(other.id); expect(moved.environmentId).toBe(otherEnv.id);
    expect(moved.projectId).toBe("some-project-id"); expect(moved.cwd).toBe(otherEnv.path);
    expect(() => s.moveToSpace("01ARZ3NDEKTSV4RRFFQ69G5FAV", other.id, otherEnv.id, null)).toThrow(NotFoundError);
    expect(() => s.moveToSpace(sess.id, "01ARZ3NDEKTSV4RRFFQ69G5FAV", otherEnv.id, null)).toThrow(NotFoundError);
    expect(() => s.moveToSpace(sess.id, other.id, "01ARZ3NDEKTSV4RRFFQ69G5FAV", null)).toThrow(NotFoundError);
    expect(() => s.moveToSpace(sess.id, other.id, env.id, null)).toThrow(/another space/);
  });
});

describe("reading a transcript from its end (listBefore)", () => {
  function logOf(n: number) {
    const { db, space, env } = fresh(); const sessions = new SessionsStore(db); const ev = new SessionEventsStore(db);
    const sess = sessions.create(input(space.id, env.id));
    const other = sessions.create(input(space.id, env.id));
    const seqs: number[] = [];
    for (let i = 0; i < n; i++) {
      seqs.push(ev.append(sess.id, i % 3 === 0 ? sessionEvent("user_message", { text: `q${i}`, attachments: [] }) : sessionEvent("assistant_text", { messageId: `m${i}`, text: `a${i}` })).seq);
      // Another session's rows between this one's: a page is counted in THIS session's events.
      ev.append(other.id, sessionEvent("assistant_text", { messageId: "x", text: "x" }));
    }
    return { ev, id: sess.id, seqs };
  }

  it("is the newest page before the seq, oldest first", () => {
    const { ev, id, seqs } = logOf(10);
    expect(ev.listBefore(id, Number.MAX_SAFE_INTEGER, 3).map((e) => e.seq)).toEqual(seqs.slice(7));
    expect(ev.listBefore(id, seqs[7]!, 3).map((e) => e.seq)).toEqual(seqs.slice(4, 7));
  });

  it("is everything there is when fewer than a page are left, and nothing before the first", () => {
    const { ev, id, seqs } = logOf(10);
    expect(ev.listBefore(id, seqs[2]!, 5).map((e) => e.seq)).toEqual(seqs.slice(0, 2));
    expect(ev.listBefore(id, seqs[0]!, 5)).toEqual([]);
  });

  it("keeps only the kinds asked for, counting the page in them", () => {
    const { ev, id, seqs } = logOf(10);
    const prompts = seqs.filter((_, i) => i % 3 === 0);
    expect(ev.listBefore(id, Number.MAX_SAFE_INTEGER, 2, ["user_message"]).map((e) => e.seq)).toEqual(prompts.slice(-2));
    expect(ev.listBefore(id, prompts.at(-1)!, 2, ["user_message"]).map((e) => e.seq)).toEqual(prompts.slice(-3, -1));
    expect(ev.listBefore(id, Number.MAX_SAFE_INTEGER, 2, [])).toEqual([]);
  });
});

it("reads the latest top-level checklist after later activity, including compressed TodoWrite events", () => {
  const { db, space, env } = fresh();
  const session = new SessionsStore(db).create(input(space.id, env.id));
  const events = new SessionEventsStore(db);
  const todo = { content: "Check the fixtures".repeat(150), status: "completed" };
  const todos = [todo, { content: "Run the tests", status: "pending" }];
  events.append(session.id, sessionEvent("tool_call", {
    toolUseId: "todos", name: "TodoWrite", input: { todos }, parentToolUseId: null,
  }, 1));
  events.append(session.id, sessionEvent("tool_call", {
    toolUseId: "nested", name: "TodoWrite", input: { todos: [todo] }, parentToolUseId: "agent",
  }, 2));
  events.append(session.id, sessionEvent("tool_call", {
    toolUseId: "read", name: "Read", input: { file_path: "fixtures.ts" }, parentToolUseId: null,
  }, 3));
  expect(events.latestPlanProgress([session.id]).get(session.id)).toEqual({ seq: 1, done: 1, total: 2 });

  events.append(session.id, sessionEvent("plan", {
    planId: "next", steps: [{ text: "Finish the report", status: "in_progress" }],
  }, 4));
  expect(events.latestPlanProgress([session.id]).get(session.id)).toEqual({ seq: 4, done: 0, total: 1 });

  events.append(session.id, sessionEvent("tool_call", {
    toolUseId: "reset", name: "TodoWrite", input: { todos: [] }, parentToolUseId: null,
  }, 5));
  expect(events.latestPlanProgress([session.id]).get(session.id)).toEqual({ seq: 5, done: 0, total: 0 });

  // A restore that cuts the newest plan off with its turn shows the one before it again.
  events.truncate(session.id, 4);
  expect(events.latestPlanProgress([session.id]).get(session.id)).toEqual({ seq: 4, done: 0, total: 1 });
  events.truncate(session.id, 0);
  expect(events.latestPlanProgress([session.id]).has(session.id)).toBe(false);
});

describe("a session's harness sub-agents (harnessLaunches)", () => {
  // Past `COMPRESS_MIN_BYTES`, so these rows are stored compressed and a call's name is read from
  // `event_tool_names`.
  const long = "x".repeat(2400);
  function lead() {
    const { db, space, env } = fresh(); const sessions = new SessionsStore(db); const ev = new SessionEventsStore(db);
    const sess = sessions.create(input(space.id, env.id));
    const other = sessions.create(input(space.id, env.id));
    const add = (e: Parameters<SessionEventsStore["append"]>[1], id = sess.id) => ev.append(id, e).seq;
    const call = (toolUseId: string, name: string, extra: { parentToolUseId?: string; prompt?: string } = {}) =>
      add(sessionEvent("tool_call", { toolUseId, name, input: { description: toolUseId, prompt: extra.prompt ?? "go" }, parentToolUseId: extra.parentToolUseId ?? null }));
    const result = (toolUseId: string, content = "done") => add(sessionEvent("tool_result", { toolUseId, content, isError: false }));
    const background = (toolUseId: string, status: "running" | "stopped") => add(sessionEvent("background_task", { toolUseId, status }));
    const seqs = {
      blocking: call("blocking", "Task", { prompt: long }),
      read: call("read", "Read"),
      nested: call("nested", "Agent", { parentToolUseId: "blocking" }),
      nestedResult: result("nested"),
      readResult: result("read"),
      blockingResult: result("blocking", long),
      bg: call("bg", "Agent"),
      bgLaunched: result("bg", "Async agent launched successfully"),
      bgRunning: background("bg", "running"),
      flow: call("flow", "Workflow"),
      prompt: add(sessionEvent("user_message", { text: "the held tail starts here", attachments: [] })),
      flowResult: result("flow"),
      bgStopped: background("bg", "stopped"),
      late: call("late", "Agent"),
      lateResult: result("late"),
    };
    // Another session's launch, between this one's rows' seqs.
    add(sessionEvent("tool_call", { toolUseId: "elsewhere", name: "Agent", input: {}, parentToolUseId: null }), other.id);
    return { db, ev, id: sess.id, seqs };
  }

  it("is the session's own launches before the seq, with their results and background events wherever they landed", () => {
    const { ev, id, seqs } = lead();
    expect(ev.harnessLaunches(id, seqs.prompt).map((e) => e.seq)).toEqual([
      seqs.blocking, seqs.blockingResult, seqs.bg, seqs.bgLaunched, seqs.bgRunning, seqs.flow, seqs.flowResult, seqs.bgStopped]);
    expect(ev.harnessLaunches(id, Number.MAX_SAFE_INTEGER).map((e) => e.seq)).toContain(seqs.lateResult);
    expect(ev.harnessLaunches(id, seqs.blocking)).toEqual([]);
  });

  it("reads each kind off the type index", () => {
    const { db, ev, id, seqs } = lead();
    const prepared: string[] = [];
    const spy = new Proxy(db, { get: (t, k) => (k === "prepare" ? (sql: string) => { prepared.push(sql); return t.prepare(sql); } : Reflect.get(t, k)) });
    new SessionEventsStore(spy).harnessLaunches(id, seqs.prompt);
    expect(prepared).toHaveLength(3);
    for (const sql of prepared) {
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...sql.split("?").slice(1).map(() => "[]")) as { detail: string }[]).map((r) => r.detail).join(" | ");
      expect(plan).toMatch(/session_events_type \(session_id=\? AND type=\? AND seq[<>]\?\)/);
      expect(plan).not.toMatch(/SCAN (ev|session_events)\b/);
    }
    expect(ev.harnessLaunches(id, seqs.prompt)).toHaveLength(8);
  });
});

describe("where each session left off", () => {
  it("is the first line of each session's NEWEST reply, in this space only, and null before any", () => {
    // Mutants: the oldest reply (ORDER BY seq ASC), or every space's sessions.
    const { db, home, space, env } = fresh(); const s = new SessionsStore(db); const ev = new SessionEventsStore(db);
    const talked = s.create(input(space.id, env.id));
    const quiet = s.create(input(space.id, env.id));
    ev.append(talked.id, sessionEvent("assistant_text", { messageId: "a", text: "First answer." }));
    ev.append(talked.id, sessionEvent("tool_call", { id: "t", name: "Bash", input: {} } as never));
    ev.append(talked.id, sessionEvent("assistant_text", { messageId: "b", text: "Shipped the two fixes.\n\nDetails follow." }));
    const p2 = new ProfilesStore(db).create({ name: "X", icon: "x", color: "#000" });
    const other = new SpacesStore(db, home).create({ profileId: p2.id, name: "O", icon: "f" });
    const elsewhere = s.create(input(other.id, new EnvironmentsStore(db).ensurePrimary(other.id).id));
    ev.append(elsewhere.id, sessionEvent("assistant_text", { messageId: "c", text: "Not here." }));
    expect(Object.fromEntries(ev.lastReplies(space.id).map((r) => [r.sessionId, r.lastReply])))
      .toEqual({ [talked.id]: "Shipped the two fixes.", [quiet.id]: null });
  });

  it("takes a reply's first line of words, without its markdown, capped", () => {
    // Mutant: the raw first line — "## Summary" or a code fence as the row's words.
    expect(replyLine("\n## **Summary** of `it`\nmore")).toBe("Summary of it");
    expect(replyLine("```ts\nconst x = 1;\n```\n- Fixed the parser")).toBe("Fixed the parser");
    expect(replyLine("   \n  ")).toBeNull();
    const long = replyLine("word ".repeat(80))!;
    expect(long.length).toBe(REPLY_LINE_MAX);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("the one-time read-mark catch-up", () => {
  it("catches an opened session up to its last event, leaves a never-opened one at 0, and runs once per home", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db); const settings = new SettingsStore(db);
    const behind = s.create(input(space.id, env.id));
    const never = s.create(input(space.id, env.id));
    const read = s.create(input(space.id, env.id));
    s.update({ id: behind.id, lastEventSeq: 90 }); s.markSeen(behind.id, 40);
    s.update({ id: never.id, lastEventSeq: 30 });
    s.update({ id: read.id, lastEventSeq: 50 }); s.markSeen(read.id, 50);
    // THE mutant: no catch-up — the first launch of the build that draws the dot opens onto every
    // opened session that had been written past its stamp.
    expect(s.catchUpReadMarksOnce(settings)).toBe(1);
    expect(s.get(behind.id)?.seenSeq).toBe(90);
    expect(s.get(never.id)?.seenSeq).toBe(0);
    expect(s.get(read.id)?.seenSeq).toBe(50);
    expect(settings.get(READ_MARKS_CAUGHT_UP)).toBe(true);
    // Once: a session written past its mark after the upgrade is unread, as it should be.
    s.update({ id: behind.id, lastEventSeq: 120 });
    expect(s.catchUpReadMarksOnce(settings)).toBe(0);
    expect(s.get(behind.id)?.seenSeq).toBe(90);
  });
});

describe("marking a session unread", () => {
  it("puts the mark one event behind the log, never below 1, and leaves a session with under two events alone", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db);
    const long = s.create(input(space.id, env.id));
    s.update({ id: long.id, lastEventSeq: 9 }); s.markSeen(long.id, 9);
    expect(s.markUnread(long.id)).toBe(true);
    expect(s.get(long.id)?.seenSeq).toBe(8);
    // Already there: nothing moved, so nothing is told.
    expect(s.markUnread(long.id)).toBe(false);
    const two = s.create(input(space.id, env.id));
    s.update({ id: two.id, lastEventSeq: 2 }); s.markSeen(two.id, 2);
    expect(s.markUnread(two.id)).toBe(true);
    expect(s.get(two.id)?.seenSeq).toBe(1);
    // THE mutants: no floor would write 0 ("never opened", draws nothing); no guard would mark a
    // one-event session at 0.
    const one = s.create(input(space.id, env.id));
    s.update({ id: one.id, lastEventSeq: 1 }); s.markSeen(one.id, 1);
    expect(s.markUnread(one.id)).toBe(false);
    expect(s.get(one.id)?.seenSeq).toBe(1);
    const empty = s.create(input(space.id, env.id));
    expect(s.markUnread(empty.id)).toBe(false);
    expect(s.get(empty.id)?.seenSeq).toBe(0);
  });

  it("does not loosen markSeen: a stale read after marking unread still cannot move the mark back, a newer one still moves it on", () => {
    const { db, space, env } = fresh(); const s = new SessionsStore(db);
    const row = s.create(input(space.id, env.id));
    s.update({ id: row.id, lastEventSeq: 9 }); s.markSeen(row.id, 9);
    s.markUnread(row.id);
    expect(s.markSeen(row.id, 5)).toBe(false);
    expect(s.get(row.id)?.seenSeq).toBe(8);
    expect(s.markSeen(row.id, 9)).toBe(true);
    expect(s.get(row.id)?.seenSeq).toBe(9);
  });
});
