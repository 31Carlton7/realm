import { beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import {
  addUsageParts, canonicalModelKey, teammateUsageWindow, usageAmount, usageGap, usageIdle, wakesBy,
  type AgentKind, type ModelInfo, type TeammateUsagePart,
} from "@realm/contracts";
import { openDatabase, type Db } from "../db/database";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { SettingsStore } from "../store/settings";
import { deflateEveryPayload } from "../store/event-payload.test-fakes";
import { UsageService } from "./service";
import { wakeText, wakerOf } from "./teammates";

/** What a teammate costs: the same dollars the Usage page would show for its sessions, split into its
 *  chat and its tasks, with who woke it and how much new text that put in front of the model. */

let db: Db; let settings: SettingsStore; let spaceId: string; let listed: number;

const at = (d: number, hour = 12, minute = 0) => new Date(2026, 8, d, hour, minute).getTime();
const NOW = at(15, 18);
const today = teammateUsageWindow(1, NOW);
const month = teammateUsageWindow(30, NOW);

const catalog: ModelInfo[] = [{ key: canonicalModelKey("acme-9"), label: "Acme 9", vendor: "Acme", priceIn: 3, priceOut: 15, context: null, efforts: [], blurb: null }];
const service = () => new UsageService({
  db, settings, codexHome: null, now: () => NOW,
  catalog: { list: async () => { listed += 1; return catalog; } },
  notifications: { budgetCrossed: () => {} },
});

function session(id: string, teammateId: string | null, extra: { home?: boolean; by?: string | null; agentKind?: AgentKind; model?: string | null } = {}) {
  db.prepare(`INSERT INTO sessions (id, space_id, agent_kind, model, permission_mode, status, title, last_event_seq, created_at, updated_at, teammate_id, teammate_home, dispatched_by_session_id, environment_id)
              VALUES (?, ?, ?, ?, 'default', 'idle', ?, 0, 0, 0, ?, ?, ?, 'env')`)
    .run(id, spaceId, extra.agentKind ?? "claude", extra.model === undefined ? "claude-opus-5" : extra.model, id, teammateId, extra.home ? 1 : 0, extra.by ?? null);
}
const event = (sessionId: string, ts: number, type: string, payload: unknown): number =>
  Number(db.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, ?, ?, ?)").run(sessionId, ts, type, JSON.stringify(payload)).lastInsertRowid);
const said = (sessionId: string, ts: number, extra: Record<string, unknown> = {}, text = "hello") => event(sessionId, ts, "user_message", { text, attachments: [], ...extra });
/** A Claude `usage` event: its totals run on for the life of the process, as the CLI's do. */
const usage = (sessionId: string, ts: number, p: { cost: number; input: number; write?: number; read?: number }) =>
  event(sessionId, ts, "usage", { costUsd: p.cost, inputTokens: p.input, outputTokens: 10, numTurns: 1, cacheReadTokens: p.read ?? 0, cacheWriteTokens: p.write ?? 0, cumulativeTokens: true });

beforeEach(() => {
  const home = tempDir("realm-teammate-usage-");
  db = openDatabase(join(home, "realm.db"));
  settings = new SettingsStore(db);
  const profileId = new ProfilesStore(db).create({ name: "P", icon: "x", color: "#000" }).id;
  spaceId = new SpacesStore(db, home).create({ profileId, name: "Alpha", icon: "folder" }).id;
  db.prepare("INSERT INTO environments (id, space_id, path, branch, kind, created_at, updated_at) VALUES ('env', ?, '/tmp/alpha', 'main', 'checkout', 0, 0)").run(spaceId);
  listed = 0;
  session("chat", "scout", { home: true });
});

const one = async (range = today) => (await service().teammates({ ids: ["scout"], ...range }))[0]!;

describe("UsageService.teammates", () => {
  it("costs a teammate's chat and the sessions it started apart, and only in the range", async () => {
    session("task", "scout", { by: "chat" });
    session("mine", null);
    said("chat", at(14)); usage("chat", at(14), { cost: 5, input: 100 });
    said("chat", at(15)); usage("chat", at(15), { cost: 7, input: 160 });
    usage("task", at(15), { cost: 0.5, input: 10 });
    usage("mine", at(15), { cost: 90, input: 10 });
    const u = await one();
    expect([u.chat.costUsd, u.chat.sessions, u.tasks.costUsd, u.tasks.sessions]).toEqual([2, 1, 0.5, 1]);
    const m = await one(month);
    expect([m.chat.costUsd, m.tasks.costUsd]).toEqual([7, 0.5]);
  });

  it("counts a chat it moved off as its chat, not as a task", async () => {
    session("old-chat", "scout");
    usage("old-chat", at(15), { cost: 3, input: 10 });
    const u = await one();
    expect([u.chat.costUsd, u.tasks.sessions]).toEqual([3, 0]);
  });

  it("agrees with the Usage page about the same sessions, however long the chat before the range", async () => {
    session("task", "scout", { by: "chat", agentKind: "codex", model: "gpt-5.6" });
    // Two processes, a repeated total, and far more events than are read from before the range.
    let cost = 0;
    for (let i = 0; i < 90; i++) {
      cost = i === 40 ? 0.1 : cost + 0.1 + (i % 7) / 100;
      const ts = at(12) + i * 3_600_000;
      said("chat", ts);
      usage("chat", ts + 60_000, { cost, input: 50 * ((i < 40 ? i : i - 40) + 1), write: 20 * ((i < 40 ? i : i - 40) + 1) });
      if (i % 9 === 0) usage("chat", ts + 61_000, { cost, input: 50 * ((i < 40 ? i : i - 40) + 1), write: 20 * ((i < 40 ? i : i - 40) + 1) });
      event("task", ts, "usage", { costUsd: 0, inputTokens: 1000 * (i + 1), outputTokens: 100 * (i + 1), numTurns: 1, cacheReadTokens: 400 * (i + 1), cacheWriteTokens: 0 });
    }
    for (const range of [today, teammateUsageWindow(7, NOW), month]) {
      const u = await one(range);
      const page = await service().summary({ ...range, bucket: "day", spaceId: null, profileId: null });
      expect(u.chat.costUsd + u.tasks.costUsd).toBeCloseTo(page.totals.costUsd, 9);
      expect(u.chat.estimatedUsd + u.tasks.estimatedUsd).toBeCloseTo(page.totals.estimatedUsd, 9);
      expect(u.chat.costUsd).toBeGreaterThan(0);
    }
  });

  it("says who woke it, from the marks on each message", async () => {
    said("chat", at(15, 8));
    said("chat", at(15, 9), { from: { sessionId: "x", title: "@cto", teammateId: "cto" } });
    said("chat", at(15, 9), { from: { sessionId: "x", title: "@cto", teammateId: "cto" } });
    said("chat", at(15, 10), { from: { sessionId: "y", title: "a session" } });
    said("chat", at(15, 11), { scheduled: { scheduleId: "s" } });
    said("chat", at(15, 12), { delegation: { kind: "reports" } });
    said("chat", at(15, 13), { delegation: { kind: "follow-up" } });
    said("chat", at(15, 14), { goal: { id: "g" } });
    said("chat", at(15, 15), { from: { sessionId: "chat", title: "Realm" }, board: true });
    said("chat", at(14), {});
    session("task", "scout", { by: "chat" });
    said("task", at(15), { from: { sessionId: "chat", title: "@scout", teammateId: "scout" } });
    const u = await one();
    expect(u.wakes).toEqual({ person: 2, teammate: 2, reports: 1, clock: 1, session: 1, goal: 1, board: 1 });
    expect(wakesBy(u, "you")).toBe("2 by you, 2 by teammates, 1 by sub-agent reports, 1 by its clock, 1 by other sessions, 1 by its goal, 1 by the team board");
  });

  it("counts several messages that shared one turn as one wake, and opens the heavy turn at the first", async () => {
    const from = (handle: string) => ({ from: { sessionId: handle, title: `@${handle}`, teammateId: handle } });
    said("chat", at(15, 8)); usage("chat", at(15, 8, 1), { cost: 1, input: 10 });
    said("chat", at(15, 9)); usage("chat", at(15, 9, 1), { cost: 2, input: 20 });
    const first = said("chat", at(15, 10), from("cto"), "the build is green");
    said("chat", at(15, 10), { ...from("design"), joined: true }, "the icon is ready");
    said("chat", at(15, 10), { ...from("ops"), joined: true }, "the backup finished");
    usage("chat", at(15, 10, 1), { cost: 3, input: 900 });
    const u = await one();
    expect(wakesBy(u, "you")).toBe("2 by you, 1 by teammates");
    expect([u.heavyTurn?.seq, u.heavyTurn?.text]).toEqual([first, "the build is green"]);
  });

  it("reads who sent a message the store has compressed", async () => {
    said("chat", at(15), { scheduled: { scheduleId: "s" } }, "check the inbox ".repeat(400));
    deflateEveryPayload(db);
    expect((await one()).wakes.clock).toBe(1);
  });

  it("counts new text as uncached input and cache writes, not what the cache already held", async () => {
    said("chat", at(15)); usage("chat", at(15), { cost: 1, input: 100, write: 40, read: 9000 });
    const u = await one();
    expect([u.newTokens, u.newTokensPartial]).toEqual([140, false]);
  });

  it("says new text is partial when an event counted only some of its input, and unknown when none did", async () => {
    event("chat", at(15), "usage", { costUsd: 1, inputTokens: 5, outputTokens: 1, numTurns: 1 });
    expect((await one()).newTokensPartial).toBe(true);
    session("rover-chat", "rover", { home: true, agentKind: "acp:cursor", model: null });
    said("rover-chat", at(15));
    const [rover] = await service().teammates({ ids: ["rover"], ...today });
    expect([rover!.newTokens, rover!.chat.unmeasuredSessions, usageAmount(rover!.chat)]).toEqual([null, 1, "not reported"]);
  });

  it("leaves out of new text a Codex event that never said how much of its input was cached", async () => {
    session("rover", "rover", { home: true, agentKind: "codex", model: "acme-9" });
    event("rover", at(15), "usage", { costUsd: 0, inputTokens: 90_000, outputTokens: 1, numTurns: 1 });
    const [rover] = await service().teammates({ ids: ["rover"], ...today });
    expect([rover!.newTokens, rover!.newTokensPartial, usageAmount(rover!.chat)]).toEqual([null, false, "not known"]);
  });

  it("does not bill today for a late copy of a turn from before midnight", async () => {
    usage("chat", at(14, 23, 50), { cost: 1, input: 100 });
    usage("chat", at(14, 23, 59), { cost: 5, input: 500 });
    usage("chat", at(15, 0, 1), { cost: 1, input: 100 });
    expect((await one()).chat.costUsd).toBe(0);
  });

  it("answers in the order asked, with a teammate that did nothing at a known nothing", async () => {
    usage("chat", at(15), { cost: 1, input: 1 });
    const all = await service().teammates({ ids: ["rover", "scout"], ...today });
    expect(all.map((u) => [u.teammateId, usageIdle(u), u.newTokens])).toEqual([["rover", true, 0], ["scout", false, 1]]);
  });

  it("asks for the price list only when some tokens have no dollars", async () => {
    usage("chat", at(15), { cost: 1, input: 1 });
    await one();
    expect(listed).toBe(0);
    session("task", "scout", { by: "chat", agentKind: "codex", model: "acme-9" });
    event("task", at(15), "usage", { costUsd: 0, inputTokens: 1_000_000, outputTokens: 0, numTurns: 1, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect((await one()).tasks).toMatchObject({ costUsd: 3, estimatedUsd: 3, unpricedModels: [] });
    expect(listed).toBe(1);
  });

  it("names a model with no price instead of calling it free", async () => {
    session("task", "scout", { by: "chat", agentKind: "codex", model: "mystery-1" });
    event("task", at(15), "usage", { costUsd: 0, inputTokens: 1000, outputTokens: 0, numTurns: 1, cacheReadTokens: 0, cacheWriteTokens: 0 });
    const { tasks } = await one();
    expect([tasks.unpricedModels, usageAmount(tasks)]).toEqual([["mystery-1"], "not known"]);
  });
});

describe("the turn that dwarfs its day", () => {
  /** Turns on the 15th, one an hour, with the new text each took in. */
  const turns = (...sizes: number[]) => {
    let total = 0;
    return sizes.map((n, i) => {
      const seq = said("chat", at(15, 6 + i), {}, `turn ${i}\nmore`);
      usage("chat", at(15, 6 + i, 5), { cost: i + 1, input: (total += n) });
      return seq;
    });
  };

  it("names the one that took in over half of the day's new text, by the message that started it", async () => {
    const seqs = turns(100, 900, 200);
    expect((await one()).heavyTurn).toEqual({ sessionId: "chat", seq: seqs[1], ts: at(15, 7), by: "person", text: "turn 1", newTokens: 900, dayTokens: 1200 });
  });

  it("says nothing at exactly half, or on a day of two turns", async () => {
    turns(100, 200, 100);
    expect((await one()).heavyTurn).toBeNull();
  });

  it("says nothing on a day of two turns, one of which is always the larger", async () => {
    turns(100, 900);
    expect((await one()).heavyTurn).toBeNull();
  });

  it("measures a turn against its own day, not against the whole range", async () => {
    for (const d of [10, 11, 12, 13]) usage("chat", at(d), { cost: 0.01 * d, input: 50_000 });
    let total = 50_000;
    for (const [i, n] of [100, 900, 200].entries()) { said("chat", at(15, 6 + i), {}, `turn ${i}`); usage("chat", at(15, 6 + i, 5), { cost: i + 1, input: (total += n) }); }
    expect((await one(month)).heavyTurn).toMatchObject({ text: "turn 1", dayTokens: 1200 });
  });

  it("finds the message of a turn that began before the range did", async () => {
    const seq = said("chat", at(14, 23, 59), { scheduled: { scheduleId: "s" } }, "nightly");
    usage("chat", at(15, 0, 30), { cost: 1, input: 5000 });
    said("chat", at(15, 6)); usage("chat", at(15, 6, 5), { cost: 2, input: 5100 });
    said("chat", at(15, 7)); usage("chat", at(15, 7, 5), { cost: 3, input: 5200 });
    expect((await one()).heavyTurn).toMatchObject({ seq, by: "clock", text: "nightly", newTokens: 5000 });
  });
});

describe("what the queries walk", () => {
  it("finds who ran on the range's own indexes, and each session's samples on the session's", async () => {
    const plans: string[] = [];
    const prepare = db.prepare.bind(db);
    const spied = Object.create(db, { prepare: { value: (sql: string) => {
      const args = sql.split("?").length - 1;
      if (/^\s*(SELECT|WITH)/.test(sql)) plans.push((prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array.from({ length: args }, () => "[]")) as { detail: string }[]).map((r) => r.detail).join("\n"));
      return prepare(sql);
    } } }) as Db;
    for (let i = 0; i < 3; i++) { said("chat", at(15, i)); usage("chat", at(15, i, 1), { cost: i + 1, input: 1000 * (i + 1) ** 3 }); }
    const u = await new UsageService({ db: spied, settings, codexHome: null, catalog: { list: async () => [] }, notifications: { budgetCrossed: () => {} } }).teammates({ ids: ["scout"], ...today });
    expect(u[0]!.heavyTurn).not.toBeNull(); // every query ran
    const all = plans.join("\n");
    expect(all).toContain("USING COVERING INDEX session_events_messages (ts>? AND ts<?)");
    expect(all).toContain("USING COVERING INDEX session_events_usage (ts>? AND ts<?)");
    expect(all).toContain("SEARCH sessions USING INDEX sessions_teammate (teammate_id=?)");
    expect(all).toMatch(/SEARCH ev USING INDEX session_events_type \(session_id=\? AND type=\? AND (seq|rowid)>\?\)/);
    expect(all).not.toMatch(/SCAN (session_events|sessions|ev|p|s)\b/);
  });
});

describe("the wording", () => {
  const part = (p: Partial<TeammateUsagePart> = {}): TeammateUsagePart => ({ costUsd: 0, estimatedUsd: 0, sessions: 1, unmeasuredSessions: 0, unpricedModels: [], unsplitTokens: 0, ...p });

  it("calls a cost with a hole in it a floor, and says what is missing", () => {
    const whole = addUsageParts(part({ costUsd: 1.5 }), part({ unmeasuredSessions: 1, unpricedModels: ["m"] }));
    expect(usageAmount(whole)).toBe("$1.50 or more");
    expect(usageGap(whole)).toBe("Not all of it is counted: 1 session ran on an engine that reports no usage; no price is known for m.");
    expect([usageAmount(part({ costUsd: 1.5 })), usageGap(part({ costUsd: 1.5 }))]).toEqual(["$1.50", null]);
  });

  it("reads a range as local days, across the day the clocks change", () => {
    const now = new Date(2026, 10, 3, 9).getTime();
    expect(teammateUsageWindow(7, now)).toEqual({ from: new Date(2026, 9, 28).getTime(), to: now });
    expect(teammateUsageWindow(1, now).from).toBe(new Date(2026, 10, 3).getTime());
  });

  it("names a turn by its first line, and not at all when Realm wrote it", () => {
    expect(wakeText("person", { text: "\n  Ship   it \nnow" })).toBe("Ship it");
    expect(wakeText("reports", { text: "[Realm] done" })).toBeNull();
    expect(wakerOf(undefined)).toBe("person");
  });
});
