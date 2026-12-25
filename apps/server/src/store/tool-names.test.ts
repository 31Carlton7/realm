import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { sessionEvent, type SessionEvent } from "@realm/contracts";
import { openDatabase, type Db } from "../db/database";
import { UsageService } from "../usage/service";
import { ProfilesStore } from "./profiles";
import { SpacesStore } from "./spaces";
import { EnvironmentsStore } from "./environments";
import { SettingsStore } from "./settings";
import { SessionsStore, SessionEventsStore } from "./sessions";
import { TOOL_NAME_SEQ_WINDOW, ToolNameBackfill, toolNamesComplete } from "./tool-names";

const T0 = Date.UTC(2026, 10, 1);

function fresh() {
  const home = tempDir("realm-tool-names-");
  const path = join(home, "realm.db");
  const db = openDatabase(path);
  const p = new ProfilesStore(db).create({ name: "W", icon: "x", color: "#000" });
  const space = new SpacesStore(db, home).create({ profileId: p.id, name: "S", icon: "f" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  const sessions = new SessionsStore(db);
  const make = (title: string) => sessions.create({ spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId: env.id, title });
  return { db, path, space, sessions, a: make("A"), b: make("B"), events: new SessionEventsStore(db) };
}

/** A log with everything the name rows are read for: plain and compressed calls, skills under both
 *  field names, harness launches (one of them a sub-agent's own), their results and background
 *  tasks, and the other two event types the Usage page counts. Longer than one backfill batch. */
function fill(db: Db, events: SessionEventsStore, a: string, b: string): void {
  let ts = T0;
  db.exec("BEGIN"); // one commit for the whole log
  const add = (id: string, e: SessionEvent) => events.append(id, { ...e, ts: (ts += 60_000) });
  const call = (id: string, toolUseId: string, name: string, input: Record<string, unknown>, parentToolUseId: string | null = null) =>
    add(id, sessionEvent("tool_call", { toolUseId, name, input, parentToolUseId }));
  for (let i = 0; i < TOOL_NAME_SEQ_WINDOW + 400; i++) {
    const id = i % 3 === 0 ? b : a;
    if (i % 5 === 0) add(id, sessionEvent("user_message", { text: `ask ${i}`, attachments: [] }));
    else if (i % 97 === 0) add(id, sessionEvent("error", { message: "boom" }));
    else if (i % 41 === 0) call(id, `s${i}`, "Skill", i % 2 ? { skill: "deslop" } : { command: "humanizer" });
    else if (i % 53 === 0) call(id, `w${i}`, "Write", { path: "/x", content: `line ${i}\n`.repeat(400) });
    else if (i % 61 === 0) {
      call(id, `g${i}`, i % 2 ? "Agent" : "Task", { prompt: "go" }, i % 122 === 0 ? "outer" : null);
      add(id, sessionEvent("background_task", { toolUseId: `g${i}`, status: "running" }));
      add(id, sessionEvent("tool_result", { toolUseId: `g${i}`, content: "started", isError: false }));
    } else call(id, `t${i}`, i % 2 ? "Bash" : "Read", { command: `echo ${i}` });
  }
  db.exec("COMMIT");
}

/** The database as a build before the name rows covered every call left it: rows for compressed
 *  calls only, without session or time, and the whole log still to backfill. Reopened, because
 *  `toolNamesComplete` remembers a finished database. */
function asOldHome(db: Db, path: string): Db {
  db.exec(`DELETE FROM event_tool_names WHERE seq IN (SELECT seq FROM session_events WHERE typeof(payload_json) = 'text');
    UPDATE event_tool_names SET session_id = NULL, ts = NULL;
    UPDATE event_tool_names_backfill SET done = 0, target = (SELECT MAX(seq) FROM session_events);`);
  db.close();
  return openDatabase(path);
}

async function answers(db: Db, spaceId: string, a: string, b: string) {
  const usage = new UsageService({ db, settings: new SettingsStore(db), catalog: { list: async () => [] }, codexHome: null, now: () => T0 + 40 * 86_400_000 });
  const range = { from: T0, to: T0 + 86_400_000, bucket: "day" as const, profileId: null };
  const records = usage.records();
  const events = new SessionEventsStore(db);
  return {
    all: (await usage.summary({ ...range, spaceId: null })).activity,
    space: (await usage.summary({ ...range, spaceId })).activity,
    skills: records.skills, tools: records.tools,
    launches: [events.harnessLaunches(a, 2 ** 40), events.harnessLaunches(b, 2 ** 40), events.harnessLaunches(a, 1500)],
  };
}

const inStep = (db: Db) => db.prepare(`
  SELECT (SELECT COUNT(*) FROM session_events WHERE type = 'tool_call') AS calls,
         (SELECT COUNT(*) FROM event_tool_names tn JOIN session_events ev ON ev.seq = tn.seq
           WHERE ev.type = 'tool_call' AND tn.session_id = ev.session_id AND tn.ts = ev.ts) AS named,
         (SELECT COUNT(*) FROM event_tool_names) AS rows`).get() as { calls: number; named: number; rows: number };

describe("tool-name rows", () => {
  it("answers the same from payloads, part-way through the backfill, after a restart, and from the rows alone", async () => {
    const f = fresh();
    fill(f.db, f.events, f.a.id, f.b.id);
    expect(toolNamesComplete(f.db)).toBe(true);
    const whole = await answers(f.db, f.space.id, f.a.id, f.b.id);
    expect(whole.all.toolCalls).toBeGreaterThan(400);
    expect(whole.skills.map((s) => s.name).sort()).toEqual(["deslop", "humanizer"]);
    expect(whole.launches[0]!.length).toBeGreaterThan(10);

    const old = asOldHome(f.db, f.path);
    expect(toolNamesComplete(old)).toBe(false);
    expect(await answers(old, f.space.id, f.a.id, f.b.id)).toEqual(whole);

    // One batch, then the server is killed: the next run finds the cursor and the rows together.
    expect(new ToolNameBackfill({ db: old }).step().finished).toBe(false);
    expect(toolNamesComplete(old)).toBe(false);
    expect(await answers(old, f.space.id, f.a.id, f.b.id)).toEqual(whole);
    old.close();

    const again = openDatabase(f.path);
    await new ToolNameBackfill({ db: again, pauseMs: 0, log: () => {} }).run();
    expect(toolNamesComplete(again)).toBe(true);
    const step = inStep(again);
    expect(step.named).toBe(step.calls);
    expect(step.rows).toBe(step.calls);
    expect(await answers(again, f.space.id, f.a.id, f.b.id)).toEqual(whole);
    expect(new ToolNameBackfill({ db: again }).step()).toEqual({ rows: 0, finished: true });
  });

  it("loses a call's row with the call: a rewind, then a deleted session", () => {
    const f = fresh();
    fill(f.db, f.events, f.a.id, f.b.id);
    f.events.truncate(f.a.id, 1000);
    expect(f.events.harnessLaunches(f.a.id, 2 ** 40).every((e) => e.seq <= 1000)).toBe(true);
    let step = inStep(f.db);
    expect(step).toEqual({ calls: step.calls, named: step.calls, rows: step.calls });
    f.sessions.delete(f.b.id);
    step = inStep(f.db);
    expect(step).toEqual({ calls: step.calls, named: step.calls, rows: step.calls });
    expect(step.calls).toBeGreaterThan(0);
  });
});
