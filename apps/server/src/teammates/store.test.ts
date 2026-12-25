import { describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { failureReason, sessionOutcome, teammateIconFromSeed, type OutcomeEvent, type SessionOutcome, type SessionStatus } from "@realm/contracts";
import { openDatabase } from "../db/database";
import { migrations } from "../db/migrations";
import { encodePayload, payloadSql, registerPayloadFunction } from "../store/event-payload";
import { deflateEveryPayload } from "../store/event-payload.test-fakes";
import { SchedulesStore } from "../store/schedules";
import { SLICE_ROWS, TeammatesStore } from "./store";

/** Found by its own text, never by number: at merge it goes last, after whatever lands beside it. */
const TEAMMATES_AT = migrations.findIndex((m) => m.includes("ALTER TABLE team_roles ADD COLUMN handle TEXT"));

/** A home at the migration before teammates, with the roles the owner made in the first Teams. */
function homeWithRoles(): string {
  const path = join(tempDir("realm-teammates-migration-"), "realm.db");
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  registerPayloadFunction(db);
  db.exec("CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
  for (let v = 0; v < TEAMMATES_AT; v++) {
    db.exec(migrations[v]!);
    db.prepare("INSERT INTO schema_version (version, applied_at) VALUES (?, ?)").run(v + 1, 1);
  }
  db.exec("INSERT INTO profiles (id, name, icon, color, sort_order, created_at, updated_at) VALUES ('p', 'P', 'x', '#000', 0, 1, 1)");
  db.exec("INSERT INTO spaces (id, profile_id, name, icon, sort_order, folder_path, created_at, updated_at) VALUES ('versed', 'p', 'Versed', 'f', 0, '/tmp/versed', 1, 1)");
  db.exec("INSERT INTO spaces (id, profile_id, name, icon, sort_order, folder_path, created_at, updated_at) VALUES ('general', 'p', 'General', 'f', 1, '/tmp/general', 1, 1)");
  const role = db.prepare(`INSERT INTO team_roles (id, space_id, name, brief, realmite_json, template, agent_kind, model, effort, permission_mode,
      skills_json, week_budget_usd, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'claude', ?, NULL, ?, '[]', 20, ?, ?, ?)`);
  role.run("R1", "versed", "Creator Manager", "You manage this team's creators.", JSON.stringify({ v: 1, seed: "creator-manager-1586" }), "creator-manager", "sonnet", "default", 0, 10, 10);
  role.run("R2", "versed", "Content Producer", "You make short-form slideshows.", JSON.stringify({ v: 1, seed: "content-producer-32" }), "content-producer", "sonnet", "acceptEdits", 1, 11, 11);
  role.run("R3", "versed", "Viral Video Studier", "You study what went viral.", "{}", null, "claude-opus-5-5", "plan", 2, 12, 12);
  role.run("R4", "general", "Ops", "You keep this team's admin in order.", JSON.stringify({ v: 1, seed: "ops-914" }), "ops", "sonnet", "default", 0, 13, 13);
  // The clocks those roles ran on, as the owner's database holds them: a run per occurrence, each in a
  // new session, on the goal the first Teams wrote from the brief.
  const clock = db.prepare(`INSERT INTO schedules (id, space_id, title, goal, cron, enabled, constraints_json, next_run_at, last_run_at,
      last_run_id, last_skipped_at, new_session_per_run, archive_succeeded, created_at, updated_at, role_id)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, NULL, NULL, 1, 0, 10, 10, ?)`);
  for (const [id, space, role, name, cron, next, last] of CLOCKS) {
    clock.run(id, space, name, goalOf(name), cron, JSON.stringify({ agentKind: "claude", model: "sonnet", permissionMode: "default" }), next, last, role);
  }
  db.close();
  return path;
}

const goalOf = (name: string) => `${name}'s scheduled run. Do what your brief says is due now.\n\nYour brief:\n\nYou do ${name}'s work.`;
const CLOCKS = [
  ["C1", "versed", "R1", "Creator Manager", "0 9 * * 1-5", 1793638800000, 1793376013391],
  ["C2", "versed", "R2", "Content Producer", "0 9 * * 1,4", 1793638800000, 1793289653326],
  ["C4", "general", "R4", "Ops", "0 8 * * 1", 1793635200000, 1793026801373],
] as const;

describe("teammates from the first Teams' roles", () => {
  it("brings every role through as a teammate, with its name, brief and model, and keeps the old columns", () => {
    const db = openDatabase(homeWithRoles());
    const store = new TeammatesStore(db);
    expect(store.backfill()).toBe(4);

    const versed = store.list("versed");
    expect(versed.map((t) => [t.name, t.handle, t.brief, t.model])).toEqual([
      ["Creator Manager", "creator-manager", "You manage this team's creators.", "sonnet"],
      ["Content Producer", "content-producer", "You make short-form slideshows.", "sonnet"],
      ["Viral Video Studier", "viral-video-studier", "You study what went viral.", "claude-opus-5-5"],
    ]);
    expect(store.list("general").map((t) => [t.name, t.handle])).toEqual([["Ops", "ops"]]);
    for (const t of [...versed, ...store.list("general")]) {
      expect(t).toMatchObject({ folder: null, lead: false, group: null, archived: false, homeSessionId: null });
    }
    // Nothing the first Teams wrote is dropped: its own columns still read as they were.
    expect(db.prepare("SELECT template, week_budget_usd FROM team_roles WHERE id = 'R1'").get()).toEqual({ template: "creator-manager", week_budget_usd: 20 });
    db.close();
  });

  it("brings the owner's four through in Full access, the mode their runs went in, whatever their column said", () => {
    const db = openDatabase(homeWithRoles());
    const store = new TeammatesStore(db);
    store.backfill();
    const all = [...store.list("versed"), ...store.list("general")];
    expect(all.map((t) => [t.name, t.permissionMode])).toEqual([
      ["Creator Manager", "bypassPermissions"], ["Content Producer", "bypassPermissions"], ["Viral Video Studier", "bypassPermissions"], ["Ops", "bypassPermissions"],
    ]);
    // A teammate made afterwards keeps its own, however many boots follow.
    const made = store.create({ spaceId: "versed", handle: "new", name: "New", brief: "", icon: { shape: "circle", color: "blue" }, agentKind: "claude",
      model: null, effort: null, permissionMode: "default", folder: null, lead: false, group: null });
    expect(store.backfill()).toBe(0);
    expect(store.get(made.id)!.permissionMode).toBe("default");
    db.close();
  });

  it("rolls each role's icon from its Realmite's seed, or its id with none, and keeps it on every boot", () => {
    const path = homeWithRoles();
    const db = openDatabase(path);
    new TeammatesStore(db).backfill();
    const icons = Object.fromEntries(new TeammatesStore(db).list("versed").map((t) => [t.id, t.icon]));
    expect(icons.R1).toEqual(teammateIconFromSeed("creator-manager-1586"));
    expect(icons.R3).toEqual(teammateIconFromSeed("R3"));
    db.close();

    const again = openDatabase(path);
    expect(new TeammatesStore(again).backfill()).toBe(0);
    expect(Object.fromEntries(new TeammatesStore(again).list("versed").map((t) => [t.id, t.icon]))).toEqual(icons);
    again.close();
  });

  it("keeps each role's clock as its teammate's, with its expression, its switch, its goal and its next time", () => {
    const path = homeWithRoles();
    const raw = new DatabaseSync(path);
    raw.exec("UPDATE team_roles SET archived = 1 WHERE id = 'R2'");
    raw.close();
    const db = openDatabase(path);
    new TeammatesStore(db).backfill();
    const clocks = new SchedulesStore(db);
    for (const [id, , role, name, cron, next, last] of CLOCKS) {
      expect(clocks.forRole(role)).toMatchObject({ id, roleId: role, title: name, cron, enabled: true, goal: goalOf(name), nextRunAt: next, lastRunAt: last });
    }
    // The teammate's page shows it; the Scheduled page does not.
    expect(clocks.list("versed")).toEqual([]);
    // Due, it is claimed like any schedule — but not while its teammate is archived.
    expect(clocks.claimDue(1793638800000 + 1).map((c) => c.schedule.id).sort()).toEqual(["C1", "C4"]);
    expect(clocks.forRole("R2")!.nextRunAt).toBe(1793638800000);
    db.close();
  });

  it("gives two roles of one name in a space handles of their own", () => {
    const path = homeWithRoles();
    const raw = new DatabaseSync(path);
    raw.exec(`INSERT INTO team_roles (id, space_id, name, brief, realmite_json, agent_kind, permission_mode, sort_order, created_at, updated_at)
      VALUES ('R5', 'versed', 'Creator manager', 'Another.', '{}', 'claude', 'default', 3, 20, 20)`);
    raw.close();
    const db = openDatabase(path);
    const store = new TeammatesStore(db);
    store.backfill();
    expect(store.list("versed").map((t) => t.handle)).toEqual(["creator-manager", "content-producer", "viral-video-studier", "creator-manager-2"]);
    db.close();
  });
});

describe("the teammates store", () => {
  function fresh() {
    const db = openDatabase(join(tempDir("realm-teammates-store-"), "realm.db"));
    db.exec("INSERT INTO profiles (id, name, icon, color, sort_order, created_at, updated_at) VALUES ('p', 'P', 'x', '#000', 0, 1, 1)");
    db.exec("INSERT INTO spaces (id, profile_id, name, icon, sort_order, folder_path, created_at, updated_at) VALUES ('s', 'p', 'S', 'f', 0, '/tmp/s', 1, 1)");
    return { db, store: new TeammatesStore(db) };
  }
  const base = { spaceId: "s", brief: "", icon: { shape: "circle" as const, color: "blue" as const }, agentKind: "claude" as const, model: null, effort: null,
    permissionMode: "default" as const, folder: null, lead: false, group: null };

  it("keeps one Lead per space, first in the list", () => {
    const { db, store } = fresh();
    const a = store.create({ ...base, name: "A", handle: "a" });
    const b = store.create({ ...base, name: "B", handle: "b" });
    store.setLead("s", b.id);
    expect(store.list("s").map((t) => [t.handle, t.lead])).toEqual([["b", true], ["a", false]]);
    store.setLead("s", a.id);
    expect(store.list("s").map((t) => [t.handle, t.lead])).toEqual([["a", true], ["b", false]]);
    store.setLead("s", null);
    expect(store.lead("s")).toBeNull();
    db.close();
  });

  it("orders and groups by the person's arrangement, and finds a free handle", () => {
    const { db, store } = fresh();
    const a = store.create({ ...base, name: "A", handle: "a" });
    const b = store.create({ ...base, name: "B", handle: "b" });
    store.reorder("s", [{ id: b.id, group: "Strat" }, { id: a.id, group: null }]);
    expect(store.list("s").map((t) => [t.handle, t.group])).toEqual([["b", "Strat"], ["a", null]]);
    expect(store.freeHandle("s", "a")).toBe("a-2");
    expect(store.freeHandle("s", "a", a.id)).toBe("a");
    db.close();
  });

  it("reads what each finished session produced off its gh commands, and a failure off its last error", async () => {
    const { db, store } = fresh();
    db.exec("INSERT INTO environments (id, space_id, path, branch, kind, created_at, updated_at) VALUES ('e', 's', '/tmp/s', 'main', 'checkout', 1, 1)");
    const session = (id: string, status: string) => db.prepare(`INSERT INTO sessions (id, space_id, project_id, agent_kind, model, effort, permission_mode, status,
        provider_session_id, title, last_event_seq, environment_id, created_at, updated_at) VALUES (?, 's', NULL, 'claude', NULL, NULL, 'default', ?, NULL, ?, 0, 'e', 1, 1)`).run(id, status, id);
    const event = (id: string, type: string, payload: unknown) => db.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, 1, ?, ?)")
      .run(id, type, encodePayload(JSON.stringify(payload)));
    const bash = (id: string, use: string, command: string, out: string, padding = "") => {
      event(id, "tool_call", { toolUseId: use, name: "Bash", input: { command, description: padding }, parentToolUseId: null });
      event(id, "tool_result", { toolUseId: use, content: out, isError: false });
    };
    session("opened", "idle"); session("merged", "ended"); session("broke", "error"); session("quiet", "idle");
    // Long enough to be stored compressed, which a plain LIKE over the column would never match.
    bash("opened", "u1", "gh pr create --fill", "https://github.com/a/b/pull/269", "x".repeat(2400));
    bash("merged", "u2", "gh pr merge 264 --squash", "");
    bash("broke", "u3", "gh pr create --fill", "https://github.com/a/b/pull/12");
    event("broke", "error", { message: "Notarization keychain item missing\nmore" });
    bash("quiet", "u4", "ls", "https://github.com/a/b/pull/7");
    const out = await store.outcomes([{ id: "opened", status: "idle" }, { id: "merged", status: "ended" }, { id: "broke", status: "error" }, { id: "quiet", status: "idle" }]);
    // THE MUTANTS: a compressed log skipped; an errored session credited with its PR; a URL any command printed taken as a PR.
    expect(out.get("opened")).toEqual({ kind: "pr", number: 269, url: "https://github.com/a/b/pull/269", merged: false });
    expect(out.get("merged")).toEqual({ kind: "pr", number: 264, url: null, merged: true });
    expect(out.get("broke")).toEqual({ kind: "failed", reason: "Notarization keychain item missing" });
    expect(out.has("quiet")).toBe(false);
    db.close();
  });
});

const PAYLOAD = payloadSql("payload_json");

/** Every payload inflated while `on` is a list, as `call <id>` or `result <id>`. */
const inflations = vi.hoisted(() => ({ on: null as string[] | null }));
vi.mock("node:zlib", async (original) => {
  const zlib = await original<typeof import("node:zlib")>();
  return {
    ...zlib,
    inflateRawSync: (...args: Parameters<typeof zlib.inflateRawSync>) => {
      const out = zlib.inflateRawSync(...args);
      if (inflations.on) {
        const p = JSON.parse(out.toString("utf8")) as { toolUseId?: string; name?: string };
        inflations.on.push(`${p.name ? "call" : "result"} ${p.toolUseId ?? ""}`);
      }
      return out;
    },
  };
});

describe("a teammate's session outcomes", () => {
  /** `outcomes` as it was before it sought each call's answer: every result of every session matched by id. */
  function outcomesBefore(db: DatabaseSync, sessions: readonly { id: string; status: SessionStatus }[]): Map<string, SessionOutcome> {
    const out = new Map<string, SessionOutcome>();
    const ids = sessions.map((s) => s.id);
    const marks = ids.map(() => "?").join(", ");
    const calls = db.prepare(`SELECT seq, session_id, type, ${PAYLOAD} AS payload_json FROM session_events
      WHERE session_id IN (${marks}) AND type = 'tool_call' AND (${PAYLOAD} LIKE '%gh pr %' OR ${PAYLOAD} LIKE '%gh release create%')
      ORDER BY seq`).all(...ids) as { seq: number; session_id: string; type: "tool_call"; payload_json: string }[];
    const callIds = calls.map((c) => (JSON.parse(c.payload_json) as { toolUseId: string }).toolUseId);
    const results = callIds.length === 0 ? [] : db.prepare(`SELECT seq, session_id, type, ${PAYLOAD} AS payload_json FROM session_events
      WHERE session_id IN (${marks}) AND type = 'tool_result' AND json_extract(${PAYLOAD}, '$.toolUseId') IN (${callIds.map(() => "?").join(", ")})
      ORDER BY seq`).all(...ids, ...callIds) as { seq: number; session_id: string; type: "tool_result"; payload_json: string }[];
    const bySession = new Map<string, OutcomeEvent[]>();
    for (const r of [...calls, ...results].sort((a, b) => a.seq - b.seq)) {
      bySession.set(r.session_id, [...(bySession.get(r.session_id) ?? []), { type: r.type, payload: JSON.parse(r.payload_json) } as OutcomeEvent]);
    }
    const lastError = db.prepare(`SELECT ${PAYLOAD} AS payload_json FROM session_events WHERE session_id = ? AND type = 'error' ORDER BY seq DESC LIMIT 1`);
    for (const s of sessions) {
      if (s.status === "error") {
        const e = lastError.get(s.id) as { payload_json: string } | undefined;
        const message = e ? (JSON.parse(e.payload_json) as { message?: string }).message ?? "" : "";
        out.set(s.id, { kind: "failed", reason: failureReason(message) });
        continue;
      }
      const o = sessionOutcome(bySession.get(s.id) ?? []);
      if (o) out.set(s.id, o);
    }
    return out;
  }

  /** A home with a teammate. Compressed tool calls get their `event_tool_names` row, as every writer gives them. */
  function home() {
    const db = openDatabase(join(tempDir("realm-teammate-outcomes-"), "realm.db"));
    db.exec(`INSERT INTO profiles (id, name, icon, color, sort_order, created_at, updated_at) VALUES ('p', 'P', 'x', '#000', 0, 1, 1);
      INSERT INTO spaces (id, profile_id, name, icon, sort_order, folder_path, created_at, updated_at) VALUES ('s', 'p', 'S', 'f', 0, '/tmp/s', 1, 1);
      INSERT INTO environments (id, space_id, path, branch, kind, created_at, updated_at) VALUES ('e', 's', '/tmp/s', 'main', 'checkout', 1, 1);`);
    const store = new TeammatesStore(db);
    const mate = store.create({ spaceId: "s", name: "A", handle: "a", brief: "", icon: { shape: "circle", color: "blue" }, agentKind: "claude",
      model: null, effort: null, permissionMode: "default", folder: null, lead: false, group: null });
    const session = (id: string, status: SessionStatus) => db.prepare(`INSERT INTO sessions (id, space_id, project_id, agent_kind, model, effort, permission_mode, status,
        provider_session_id, title, last_event_seq, environment_id, teammate_id, created_at, updated_at) VALUES (?, 's', NULL, 'claude', NULL, NULL, 'default', ?, NULL, ?, 0, 'e', ?, 1, 1)`)
      .run(id, status, id, mate.id);
    const event = (id: string, type: string, payload: { name?: string }) => {
      const stored = encodePayload(JSON.stringify(payload));
      const seq = Number(db.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, 1, ?, ?)").run(id, type, stored).lastInsertRowid);
      if (type === "tool_call" && typeof stored !== "string") db.prepare("INSERT INTO event_tool_names (seq, tool) VALUES (?, ?)").run(seq, payload.name!);
    };
    const call = (id: string, use: string, command: string, name = "Bash") =>
      event(id, "tool_call", { toolUseId: use, name, input: { command }, parentToolUseId: null } as { name: string });
    const result = (id: string, use: string, content: string, isError = false) => event(id, "tool_result", { toolUseId: use, content, isError } as object);
    const filler = (n: number, at: string) => {
      for (let i = 0; i < n; i++) {
        const big = i % 3 === 0;
        event(at, "tool_call", { toolUseId: `${at}-f${i}`, name: i % 2 ? "Edit" : "Bash", input: { command: big ? "cat <<EOF\n" + "y".repeat(3000) : "ls" } } as { name: string });
        result(at, `${at}-f${i}`, big ? "z".repeat(4000) : "ok");
      }
    };
    return { db, store, mate, session, event, call, result, filler };
  }

  const pr = (n: number) => `Creating pull request\nhttps://github.com/a/b/pull/${n}\n`;

  /** One session for each way a log can go. */
  function histories() {
    const h = home();
    const { session, call, result, filler, event } = h;
    session("late", "idle"); call("late", "late-1", "gh pr create --fill"); filler(120, "late"); result("late", "late-1", pr(11));
    session("crossed", "idle"); call("crossed", "c-1", "gh pr create -t one"); call("crossed", "c-2", "gh pr create -t two");
    result("crossed", "c-2", pr(22)); result("crossed", "c-1", pr(21));
    session("failed", "idle"); call("failed", "x-1", "gh pr create --fill"); result("failed", "x-1", pr(31), true);
    session("nolink", "idle"); call("nolink", "n-1", "gh pr create --fill"); result("nolink", "n-1", "a pull request already exists");
    session("two", "ended"); call("two", "t-1", "gh pr create -t first"); result("two", "t-1", pr(41)); filler(10, "two");
    call("two", "t-2", "gh pr create -t second"); result("two", "t-2", pr(42));
    session("unanswered", "idle"); call("unanswered", "u-1", "gh pr create --fill"); filler(30, "unanswered");
    session("twice", "idle"); call("twice", "d-1", "gh pr create --fill"); result("twice", "d-1", pr(51)); result("twice", "d-1", pr(51));
    session("release", "idle"); call("release", "r-1", "gh pr merge 61 --squash"); result("release", "r-1", "");
    call("release", "r-2", "gh release create v3.0.11 --notes x" + " ".repeat(2100)); result("release", "r-2", "https://github.com/a/b/releases/tag/v3.0.11");
    session("broke", "error"); call("broke", "b-1", "gh pr create --fill"); result("broke", "b-1", pr(71));
    event("broke", "error", { message: "Turn failed\nwith more" } as object);
    session("merged", "idle"); call("merged", "m-1", "gh pr merge https://github.com/a/b/pull/81 --squash" + " ".repeat(2100)); result("merged", "m-1", "");
    session("mcp", "idle"); call("mcp", "p-1", "gh pr create --fill" + " ".repeat(2100), "mcp__realm__Bash"); result("mcp", "p-1", pr(91));
    session("wrote", "idle"); call("wrote", "w-1", "gh pr create --fill", "Write"); result("wrote", "w-1", pr(99));
    session("quiet", "idle"); filler(20, "quiet");
    const all = ["late", "crossed", "failed", "nolink", "two", "unanswered", "twice", "release", "broke", "merged", "mcp", "wrote", "quiet"]
      .map((id) => ({ id, status: statusOf(h.db, id) }));
    return { ...h, all };
  }
  const statusOf = (db: DatabaseSync, id: string) => (db.prepare("SELECT status FROM sessions WHERE id = ?").get(id) as { status: SessionStatus }).status;

  it("lists the requests a session opened, reading only what it wrote since the last time", async () => {
    const { db, store, session, call, result, filler } = home();
    session("s1", "running");
    call("s1", "a", "gh pr create -t one"); result("s1", "a", pr(1)); filler(10, "s1");
    call("s1", "b", "gh pr create -t two" + " ".repeat(2100));
    // Asked while the second create runs: its answer comes later, and is not missed for that.
    expect(await store.openedPrs("s1", "running")).toEqual(["https://github.com/a/b/pull/1"]);
    result("s1", "b", pr(2)); filler(5, "s1");
    expect(await store.openedPrs("s1", "running")).toEqual(["https://github.com/a/b/pull/1", "https://github.com/a/b/pull/2"]);
    // THE MUTANT: read from the start each time. The first create's row is gone, so only memory has it.
    db.exec("DELETE FROM session_events WHERE session_id = 's1' AND seq <= 2");
    call("s1", "c", "gh pr create -t three"); result("s1", "c", pr(3));
    expect(await store.openedPrs("s1", "idle")).toEqual([1, 2, 3].map((n) => `https://github.com/a/b/pull/${n}`));
    db.close();
  });

  it("reads the same outcome as reading every result did, from plain and compressed logs", async () => {
    for (const deflated of [false, true]) {
      const { db, store, all } = histories();
      // Every row compressed, with no `event_tool_names` row for the calls that were text.
      if (deflated) deflateEveryPayload(db);
      const before = outcomesBefore(db, all);
      expect(Object.fromEntries(await store.outcomes(all))).toEqual(Object.fromEntries(before));
      expect(Object.fromEntries(before)).toEqual({
        late: { kind: "pr", number: 11, url: "https://github.com/a/b/pull/11", merged: false },
        crossed: { kind: "pr", number: 21, url: "https://github.com/a/b/pull/21", merged: false },
        two: { kind: "pr", number: 42, url: "https://github.com/a/b/pull/42", merged: false },
        twice: { kind: "pr", number: 51, url: "https://github.com/a/b/pull/51", merged: false },
        release: { kind: "release", tag: "v3.0.11" },
        broke: { kind: "failed", reason: "Turn failed" },
        merged: { kind: "pr", number: 81, url: "https://github.com/a/b/pull/81", merged: true },
        mcp: { kind: "pr", number: 91, url: "https://github.com/a/b/pull/91", merged: false },
      });
      db.close();
    }
  });

  it("takes a call's first answer where a second for the same call says otherwise", async () => {
    const { db, store, session, call, result } = home();
    session("retried", "idle"); call("retried", "q-1", "gh pr create --fill"); result("retried", "q-1", "HTTP 502", true); result("retried", "q-1", pr(5));
    const s = [{ id: "retried", status: "idle" as const }];
    // The one place the two disagree: reading every result let the later one win.
    expect(outcomesBefore(db, s).get("retried")).toEqual({ kind: "pr", number: 5, url: "https://github.com/a/b/pull/5", merged: false });
    expect((await store.outcomes(s)).has("retried")).toBe(false);
    db.close();
  });

  it("inflates only the gh calls and what lies between each and its answer", async () => {
    const { db, store, all } = histories();
    const inflated: string[] = [];
    inflations.on = inflated;
    await store.outcomes(all);
    // A filler result is inflated only on the way from a gh call to its answer (or to the end, for
    // one never answered), and a filler call only when it is a shell's (an even one).
    // THE MUTANTS: matching every result by id; reading every compressed call's name off its payload.
    const strays = inflated.filter((e) => /-f\d+$/.test(e) && !/^result (late|unanswered)-/.test(e) && !/^call \w+-f\d*[02468]$/.test(e));
    expect(strays).toEqual([]);
    expect(inflated.filter((e) => e.startsWith("result late-f"))).toHaveLength(40);
    // THE MUTANT: nothing remembered.
    inflated.length = 0;
    await store.outcomes(all);
    expect(inflated).toEqual([]);
    inflations.on = null;
    db.close();
  });

  it("reads a session again once it has new events or another status, and forgets a deleted one", async () => {
    const { db, store, session, call, result, event } = home();
    session("s1", "idle"); call("s1", "a-1", "gh pr create --fill"); result("s1", "a-1", pr(1));
    session("s2", "idle"); call("s2", "b-1", "gh pr create --fill"); result("s2", "b-1", pr(2));
    const ask = async () => Object.fromEntries([...await store.outcomes([{ id: "s1", status: statusOf(db, "s1") }, { id: "s2", status: statusOf(db, "s2") }])].map(([k, v]) => [k, v.kind === "pr" ? v.number : v.kind]));
    expect(await ask()).toEqual({ s1: 1, s2: 2 });
    // Another message, and a second pull request.
    event("s1", "user_message", { text: "one more" } as object); call("s1", "a-2", "gh pr create --fill"); result("s1", "a-2", pr(3));
    expect(await ask()).toEqual({ s1: 3, s2: 2 });
    db.prepare("UPDATE sessions SET status = 'error' WHERE id = 's2'").run();
    expect(await ask()).toEqual({ s1: 3, s2: "failed" });
    // A rewind back past the second pull request.
    db.prepare("DELETE FROM session_events WHERE session_id = 's1' AND seq > (SELECT seq FROM session_events WHERE session_id = 's1' AND type = 'tool_result' ORDER BY seq LIMIT 1)").run();
    expect(await ask()).toEqual({ s1: 1, s2: "failed" });
    const remembered = (store as unknown as { remembered: Map<string, unknown> }).remembered;
    expect([...remembered.keys()].sort()).toEqual(["s1", "s2"]);
    db.prepare("DELETE FROM sessions WHERE id = 's2'").run();
    await store.outcomes([{ id: "s1", status: "idle" }]);
    expect([...remembered.keys()]).toEqual(["s1"]);
    db.close();
  });

  /** A session whose gh calls and answers lie several reads apart: one answered far later, one never. */
  function long() {
    const h = home();
    const { session, call, result, filler } = h;
    session("long", "idle");
    filler(SLICE_ROWS + 40, "long"); call("long", "g-1", "gh pr create --fill"); filler(SLICE_ROWS * 2, "long"); result("long", "g-1", pr(7));
    call("long", "g-2", "gh pr view 7"); filler(SLICE_ROWS, "long");
    return { ...h, s: [{ id: "long", status: "idle" as const }] };
  }
  /** Settles `read`, counting the turns of the event loop that went by meanwhile and running `at` on each. */
  async function turnsDuring<T>(read: Promise<T>, at: (turn: number) => void = () => {}): Promise<{ turns: number; value: T }> {
    let done = false;
    const settled = read.finally(() => { done = true; });
    settled.catch(() => {});
    let turns = 0;
    while (!done) {
      await new Promise((r) => setImmediate(r));
      if (!done) at(++turns);
    }
    return { turns, value: await settled };
  }

  it("lets other work run between the slices of a long read, with the same outcome", async () => {
    const { db, store, s } = long();
    const { turns, value } = await turnsDuring(store.outcomes(s));
    expect(Object.fromEntries(value)).toEqual(Object.fromEntries(outcomesBefore(db, s)));
    expect(value.get("long")).toMatchObject({ number: 7 });
    // Calls go by in 3 slices and the results after g-1 in 3 more, then those after g-2 in 2.
    // THE MUTANTS: no turn given back; a session read in one go; an answer sought in one go.
    expect(turns).toBeGreaterThanOrEqual(8);
    db.close();
  });

  it("reads fewer rows at a time while each read is slow", async () => {
    const { db, store, s } = long();
    // A disk where every slice takes 20 ms, twice what one should.
    let at = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (at += 20));
    const { turns, value } = await turnsDuring(store.outcomes(s));
    clock.mockRestore();
    expect(value.get("long")).toMatchObject({ number: 7 });
    // 1066 calls, and 769 results sought through: at 4 rows a slice, hundreds of turns where 256 rows took 8.
    // THE MUTANT: a slice that never shrinks.
    expect(turns).toBeGreaterThan(300);
    db.close();
  });

  it("shares one read between two calls for the same sessions at once", async () => {
    const once: string[] = [];
    const a = histories();
    inflations.on = once;
    await a.store.outcomes(a.all);
    a.db.close();
    const both: string[] = [];
    const b = histories();
    inflations.on = both;
    const [x, y] = await Promise.all([b.store.outcomes(b.all), b.store.outcomes(b.all)]);
    inflations.on = null;
    expect(Object.fromEntries(y)).toEqual(Object.fromEntries(x));
    // THE MUTANT: each call reading for itself.
    expect(both.sort()).toEqual(once.sort());
    b.db.close();
  });

  it("reads again a session that changed while its read waited", async () => {
    const changes: [string, (h: ReturnType<typeof long>) => void, number | string | null][] = [
      ["another PR", (h) => { h.call("long", "g-3", "gh pr create --fill"); h.result("long", "g-3", pr(8)); }, 8],
      ["a rewind", (h) => h.db.prepare("DELETE FROM session_events WHERE session_id = 'long' AND seq >= (SELECT seq FROM session_events WHERE session_id = 'long' AND type = 'tool_call' AND payload_json LIKE '%g-1%')").run(), null],
      ["an error", (h) => { h.db.prepare("UPDATE sessions SET status = 'error' WHERE id = 'long'").run(); h.event("long", "error", { message: "Turn failed" } as object); }, "failed"],
    ];
    for (const [what, change, then] of changes) {
      const h = long();
      await turnsDuring(h.store.outcomes(h.s), (turn) => { if (turn === 2) change(h); });
      const again = await h.store.outcomes([{ id: "long", status: statusOf(h.db, "long") }]);
      const got = again.get("long");
      expect([what, got ? (got.kind === "pr" ? got.number : got.kind) : null]).toEqual([what, then]);
      h.db.close();
    }
  });

  it("gives a call made after the session changed its own read, not the one still waiting", async () => {
    const changes: [string, (h: ReturnType<typeof long>) => void, number | string][] = [
      ["another PR", (h) => { h.call("long", "g-3", "gh pr create --fill"); h.result("long", "g-3", pr(8)); }, 8],
      ["an error", (h) => { h.db.prepare("UPDATE sessions SET status = 'error' WHERE id = 'long'").run(); h.event("long", "error", { message: "Turn failed" } as object); }, "failed"],
    ];
    const shown = (got: SessionOutcome | undefined) => got ? (got.kind === "pr" ? got.number : got.kind) : null;
    for (const [what, change, then] of changes) {
      const h = long();
      const reading = (h.store as unknown as { reading: Map<string, unknown> }).reading;
      let second: Promise<Map<string, SessionOutcome>> | undefined;
      let underWay = false;
      const first = await turnsDuring(h.store.outcomes(h.s), (turn) => {
        if (turn !== 2) return;
        underWay = reading.has("long");
        change(h);
        second = h.store.outcomes([{ id: "long", status: statusOf(h.db, "long") }]);
      });
      expect([what, underWay]).toEqual([what, true]);
      // The first read stops at the newest event it started from, with the status it was given.
      expect([what, shown(first.value.get("long"))]).toEqual([what, 7]);
      // THE MUTANT: joining the read under way whatever the session's status and newest event.
      expect([what, shown((await second!).get("long"))]).toEqual([what, then]);
      h.db.close();
    }
  });

  it("forgets a session deleted while its read waited", async () => {
    const h = long();
    await turnsDuring(h.store.outcomes(h.s), (turn) => {
      if (turn === 2) h.db.exec("DELETE FROM session_events WHERE session_id = 'long'; DELETE FROM sessions WHERE id = 'long'");
    });
    expect((h.store as unknown as { remembered: Map<string, unknown> }).remembered.has("long")).toBe(false);
    h.db.close();
  });

  it("stops a read when the database closes under it, keeping nothing", async () => {
    const { db, store, s } = long();
    const { value } = await turnsDuring(store.outcomes(s), (turn) => { if (turn === 2) db.close(); }).then((x) => ({ value: x.value }), (e: unknown) => ({ value: e }));
    expect(value).toBeInstanceOf(Error);
    const inside = store as unknown as { remembered: Map<string, unknown>; reading: Map<string, unknown> };
    expect(inside.remembered.size + inside.reading.size).toBe(0);
  });

  it("keeps an archived teammate's outcomes, and drops them with its sessions", async () => {
    const { db, store, mate, session, call, result } = home();
    session("s1", "idle"); call("s1", "a-1", "gh pr create --fill"); result("s1", "a-1", pr(1));
    const s = [{ id: "s1", status: "idle" as const }];
    expect((await store.outcomes(s)).get("s1")).toMatchObject({ number: 1 });
    // Archiving a teammate keeps its sessions, and its Computer tab can still list them.
    store.update(mate.id, { archived: true });
    expect((await store.outcomes(s)).get("s1")).toMatchObject({ number: 1 });
    db.prepare("DELETE FROM sessions WHERE teammate_id = ?").run(mate.id);
    expect((await store.outcomes([{ id: "other", status: "idle" }])).size).toBe(0);
    expect((store as unknown as { remembered: Map<string, unknown> }).remembered.has("s1")).toBe(false);
    db.close();
  });
});
