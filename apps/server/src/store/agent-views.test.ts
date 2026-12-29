import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { AGENT_VIEW_STATE_MAX, AGENT_VIEWS_PER_SESSION, ItemSchema, agentViewId } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { migrations } from "../db/migrations";
import { AgentViewsStore } from "./agent-views";

const AGENT_VIEWS = migrations.findIndex((m) => m.includes("CREATE TABLE IF NOT EXISTS agent_views"));

/** A database as it stood before agent views, by hand: the sessions table and nothing of this slice. */
function previous(): string {
  const path = join(tempDir("realm-agent-views-"), "realm.db");
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (${AGENT_VIEWS}, 100);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO sessions VALUES ('a', 'A', 1), ('b', 'B', 2);
    CREATE TABLE items (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, sort_order INTEGER NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0, ref_id TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
  `);
  old.close();
  return path;
}

const view = "<input id=b type=range>";
const one = agentViewId("msg_1", 0, view);

describe("views the agent wrote that Realm keeps", () => {
  it("adds its table to the previous schema, and running it again changes nothing", () => {
    const db = openDatabase(previous());
    const store = new AgentViewsStore(db);
    const ref = store.keep({ sessionId: "a", viewId: one, title: "Tip", source: view });
    expect(store.save({ sessionId: "a", viewId: one }, { controls: { b: "7" } })).toBe(true);
    db.exec(migrations[AGENT_VIEWS]!);
    expect(store.get({ sessionId: "a", viewId: one })).toEqual({ ref, title: "Tip", source: view, state: { controls: { b: "7" } } });
    db.close();
  });

  it("keeps two identical views in one message apart", () => {
    const store = new AgentViewsStore(openDatabase(previous()));
    const second = agentViewId("msg_1", 1, view);
    expect(second).not.toBe(one);
    for (const viewId of [one, second]) store.keep({ sessionId: "a", viewId, title: "Tip", source: view });
    store.save({ sessionId: "a", viewId: one }, { controls: { b: "1" } });
    store.save({ sessionId: "a", viewId: second }, { controls: { b: "2" } });
    expect(store.get({ sessionId: "a", viewId: one })?.state).toEqual({ controls: { b: "1" } });
    expect(store.get({ sessionId: "a", viewId: second })?.state).toEqual({ controls: { b: "2" } });
  });

  it("never hands one session's state to another's view, even a fork's with the same message", () => {
    const store = new AgentViewsStore(openDatabase(previous()));
    store.keep({ sessionId: "a", viewId: one, title: "Tip", source: view });
    store.save({ sessionId: "a", viewId: one }, { own: { secret: 1 } });
    expect(store.get({ sessionId: "b", viewId: one })).toBeNull();
    // A save named for the other session writes nothing at all.
    expect(store.save({ sessionId: "b", viewId: one }, { own: 2 })).toBe(false);
    expect(store.get({ sessionId: "a", viewId: one })?.state).toEqual({ own: { secret: 1 } });
  });

  it("refuses a state over the limit and keeps the last good one", () => {
    const store = new AgentViewsStore(openDatabase(previous()));
    store.keep({ sessionId: "a", viewId: one, title: "Tip", source: view });
    store.save({ sessionId: "a", viewId: one }, { own: "ok" });
    expect(store.save({ sessionId: "a", viewId: one }, { own: "x".repeat(AGENT_VIEW_STATE_MAX) })).toBe(false);
    expect(store.get({ sessionId: "a", viewId: one })?.state).toEqual({ own: "ok" });
  });

  it("clears on Start over, and the view stays kept", () => {
    const store = new AgentViewsStore(openDatabase(previous()));
    store.keep({ sessionId: "a", viewId: one, title: "Tip", source: view });
    store.save({ sessionId: "a", viewId: one }, { own: 1 });
    store.clear({ sessionId: "a", viewId: one });
    expect(store.get({ sessionId: "a", viewId: one })).toMatchObject({ title: "Tip", source: view, state: null });
  });

  it("clears only the session it names, not another's view with the same id", () => {
    const store = new AgentViewsStore(openDatabase(previous()));
    for (const sessionId of ["a", "b"]) {
      store.keep({ sessionId, viewId: one, title: "Tip", source: view });
      store.save({ sessionId, viewId: one }, { own: sessionId });
    }
    // THE MUTANT: drop session_id from clear's WHERE, and a fork's Start over wipes the other session's state.
    store.clear({ sessionId: "a", viewId: one });
    expect(store.get({ sessionId: "a", viewId: one })?.state).toBeNull();
    expect(store.get({ sessionId: "b", viewId: one })?.state).toEqual({ own: "b" });
  });

  it("gives each kept view a ref an item can carry, the same on every keep", () => {
    const store = new AgentViewsStore(openDatabase(previous()));
    const ref = store.keep({ sessionId: "a", viewId: one, title: "Tip", source: view });
    expect(store.keep({ sessionId: "a", viewId: one, title: "Tip", source: view })).toBe(ref);
    expect(store.keep({ sessionId: "b", viewId: one, title: "Tip", source: view })).not.toBe(ref);
    // An older window or phone parses every item with this schema; a refId it refuses breaks its list.
    expect(ItemSchema.shape.refId.safeParse(ref).success).toBe(true);
    expect(store.byRef(ref)).toEqual({ ref, sessionId: "a", viewId: one, title: "Tip", source: view, kept: false });
    expect(store.byRef("01ARZ3NDEKTSV4RRFFQ69G5FAV")).toBeNull();
  });

  it("goes with its session", () => {
    const db = openDatabase(previous());
    const store = new AgentViewsStore(db);
    store.keep({ sessionId: "a", viewId: one, title: "Tip", source: view });
    store.keep({ sessionId: "b", viewId: one, title: "Tip", source: view });
    db.exec("DELETE FROM sessions WHERE id = 'a'");
    expect(store.get({ sessionId: "a", viewId: one })).toBeNull();
    expect(store.get({ sessionId: "b", viewId: one })).not.toBeNull();
  });

  it("holds a session to its bound, the least recently touched going first", () => {
    const db = openDatabase(previous());
    const store = new AgentViewsStore(db);
    for (let i = 0; i <= AGENT_VIEWS_PER_SESSION; i++) store.keep({ sessionId: "a", viewId: `v${i}`, title: "T", source: view });
    expect(db.prepare("SELECT count(*) AS n FROM agent_views WHERE session_id = 'a'").get()).toEqual({ n: AGENT_VIEWS_PER_SESSION });
    expect(store.get({ sessionId: "a", viewId: "v0" })).toBeNull();
    expect(store.get({ sessionId: "a", viewId: `v${AGENT_VIEWS_PER_SESSION}` })).not.toBeNull();
  });

  it("keeps a view whose tab is open past the bound, and lets an untabbed one go in its place", () => {
    const db = openDatabase(previous());
    const store = new AgentViewsStore(db);
    const tabbed = store.keep({ sessionId: "a", viewId: "v0", title: "T", source: view });
    db.prepare("INSERT INTO items (id, space_id, kind, title, sort_order, ref_id, created_at, updated_at) VALUES ('i1', 'sp', 'app-view', 'T', 0, ?, 1, 1)").run(tabbed);
    for (let i = 1; i <= AGENT_VIEWS_PER_SESSION; i++) store.keep({ sessionId: "a", viewId: `v${i}`, title: "T", source: view });
    // THE MUTANT: trim by age alone, and the open tab's row goes, leaving its pane with nothing to draw.
    expect(store.get({ sessionId: "a", viewId: "v0" })?.ref).toBe(tabbed);
    expect(store.get({ sessionId: "a", viewId: "v1" })).toBeNull();
    expect(db.prepare("SELECT count(*) AS n FROM agent_views WHERE session_id = 'a'").get()).toEqual({ n: AGENT_VIEWS_PER_SESSION });
  });
});
