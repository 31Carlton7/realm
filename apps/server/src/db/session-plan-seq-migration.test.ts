import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { sessionEvent } from "@realm/contracts";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { EnvironmentsStore } from "../store/environments";
import { ProfilesStore } from "../store/profiles";
import { SessionEventsStore, SessionsStore } from "../store/sessions";
import { SpacesStore } from "../store/spaces";

const PLAN_SEQ = migrations.findIndex((m) => m.includes("ADD COLUMN plan_seq"));

/** A home whose sessions have plans in their logs, taken back to the build before `plan_seq`: the
 *  column dropped and the migration not yet applied. */
function previousHome() {
  const home = tempDir("realm-plan-seq-");
  const path = join(home, "realm.db");
  const db = openDatabase(path);
  const p = new ProfilesStore(db).create({ name: "W", icon: "x", color: "#000" });
  const space = new SpacesStore(db, home).create({ profileId: p.id, name: "S", icon: "f" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  const sessions = new SessionsStore(db); const events = new SessionEventsStore(db);
  const make = () => sessions.create({ spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId: env.id, title: "S" }).id;
  const [todo, plan, none] = [make(), make(), make()];
  const call = (id: string, toolUseId: string, name: string, todos: unknown[], parentToolUseId: string | null = null) =>
    events.append(id, sessionEvent("tool_call", { toolUseId, name, input: { todos }, parentToolUseId })).seq;
  // Long enough to be stored compressed, so its name comes from `event_tool_names`.
  const long = { content: "Check the fixtures ".repeat(200), status: "completed" };
  const todoSeq = call(todo, "a", "TodoWrite", [long, { content: "Ship", status: "pending" }]);
  call(todo, "b", "TodoWrite", [long], "agent"); // a sub-agent's own list is not the session's
  call(todo, "c", "Read", []);
  call(plan, "d", "TodoWrite", [{ content: "Old", status: "pending" }]);
  const planSeq = events.append(plan, sessionEvent("plan", { planId: "p", steps: [{ text: "Write", status: "in_progress" }] })).seq;
  call(none, "e", "Bash", []);
  db.close();

  const before = new DatabaseSync(path);
  before.exec("ALTER TABLE sessions DROP COLUMN plan_seq");
  before.prepare("DELETE FROM schema_version WHERE version > ?").run(PLAN_SEQ);
  before.close();
  return { path, todo, plan, none, todoSeq, planSeq };
}

it("backfills each session's newest top-level plan, compressed or not, so progress reads it at once", () => {
  expect(PLAN_SEQ).toBeGreaterThan(0);
  const home = previousHome();
  const db = openDatabase(home.path);
  try {
    const seqs = db.prepare("SELECT id, plan_seq FROM sessions").all() as { id: string; plan_seq: number }[];
    const of = (id: string) => seqs.find((r) => r.id === id)?.plan_seq;
    expect([of(home.todo), of(home.plan), of(home.none)]).toEqual([home.todoSeq, home.planSeq, 0]);
    const progress = new SessionEventsStore(db).latestPlanProgress([home.todo, home.plan, home.none]);
    expect(progress.get(home.todo)).toEqual({ seq: home.todoSeq, done: 1, total: 2 });
    expect(progress.get(home.plan)).toEqual({ seq: home.planSeq, done: 0, total: 1 });
    expect(progress.has(home.none)).toBe(false);
  } finally {
    db.close();
  }
});
