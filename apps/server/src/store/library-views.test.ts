import { DatabaseSync } from "node:sqlite";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { agentViewId, libraryViewPath } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { libraryViewsMigration, migrations } from "../db/migrations";
import { AgentViewsStore } from "./agent-views";
import { ArtifactsStore } from "./artifacts";
import { EnvironmentsStore } from "./environments";
import { LibraryFilesStore } from "./library-files";
import { LibraryViewsStore } from "./library-views";
import { ProfilesStore } from "./profiles";
import { SessionsStore } from "./sessions";
import { SettingsStore } from "./settings";
import { SpacesStore } from "./spaces";

const view = "<input id=b type=range><script>realm.save({ n: 1 })</script>";
const viewId = agentViewId("msg_1", 0, view);

function fresh() {
  const home = tempDir("realm-library-views-");
  const db = openDatabase(join(home, "realm.db"));
  const profiles = new ProfilesStore(db);
  const work = profiles.create({ name: "Work", icon: "x", color: "#000" });
  const personal = profiles.create({ name: "Personal", icon: "x", color: "#000" });
  const spaces = new SpacesStore(db, home);
  const sessions = new SessionsStore(db);
  const session = (profileId: string, title: string) => {
    const space = spaces.create({ profileId, name: title, icon: "f" });
    const env = new EnvironmentsStore(db).ensurePrimary(space.id);
    return sessions.create({ spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId: env.id, title });
  };
  const a = session(work.id, "Trip planning");
  const b = session(personal.id, "Groceries");
  const views = new LibraryViewsStore(db);
  const kept = new AgentViewsStore(db);
  const artifacts = new ArtifactsStore(db, new SettingsStore(db));
  const files = new LibraryFilesStore(db, home, undefined, views);
  return { db, home, work, personal, a, b, sessions, views, kept, artifacts, files };
}

describe("views saved to the Library", () => {
  it("adds its table to a hand-written database of the schema before it, and running it again changes nothing", () => {
    const path = join(tempDir("realm-library-views-old-"), "realm.db");
    const old = new DatabaseSync(path);
    old.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL);
      INSERT INTO profiles VALUES ('work', 'Work');
      INSERT INTO sessions VALUES ('a', 'A', 1);
    `);
    old.exec(libraryViewsMigration);
    old.exec("INSERT INTO library_views VALUES ('v1', 'work', 'a', 'm:0:1', 'Tip', '<p>', '{\"own\":1}', 5, 5)");
    old.exec(libraryViewsMigration);
    expect(old.prepare("SELECT id, state_json FROM library_views").all()).toEqual([{ id: "v1", state_json: "{\"own\":1}" }]);
    // A copy goes with its profile.
    old.exec("DELETE FROM profiles WHERE id = 'work'");
    expect(old.prepare("SELECT COUNT(*) AS n FROM library_views").get()).toEqual({ n: 0 });
    old.close();
    expect(migrations).toContain(libraryViewsMigration);
  });

  it("saves a copy with the state as it stood, and saving it again is the same item", () => {
    const { views, a } = fresh();
    const first = views.save({ sessionId: a.id, viewId, title: "Tip", source: view, state: { own: { n: 1 } } })!;
    const again = views.save({ sessionId: a.id, viewId, title: "Tip", source: view, state: { own: { n: 9 } } })!;
    expect(again).toEqual(first);
    expect(first.path).toBe(libraryViewPath(first.id));
    expect(views.state(first.id)).toEqual({ own: { n: 1 } });
    expect(views.find({ sessionId: a.id, viewId })).toEqual(first);
  });

  it("keeps its own state: the reply's and the copy's never change each other", () => {
    const { views, kept, a } = fresh();
    kept.keep({ sessionId: a.id, viewId, title: "Tip", source: view });
    kept.save({ sessionId: a.id, viewId }, { own: "reply" });
    const saved = views.save({ sessionId: a.id, viewId, title: "Tip", source: view, state: kept.get({ sessionId: a.id, viewId })!.state })!;
    expect(views.setState(saved.id, { own: "library" })).toBe(true);
    expect(kept.get({ sessionId: a.id, viewId })!.state).toEqual({ own: "reply" });
    kept.save({ sessionId: a.id, viewId }, { own: "reply again" });
    expect(views.state(saved.id)).toEqual({ own: "library" });
    // Nor does one copy's state reach another's.
    const other = views.save({ sessionId: a.id, viewId: agentViewId("msg_2", 0, view), title: "Other", source: view, state: { own: "other" } })!;
    views.setState(saved.id, { own: "library 2" });
    expect(views.state(other.id)).toEqual({ own: "other" });
    // The same limit as a view in a reply.
    expect(views.setState(saved.id, { own: "x".repeat(20_000) })).toBe(false);
    expect(views.state(saved.id)).toEqual({ own: "library 2" });
  });

  it("is a row, never a file: nothing is written under the home", () => {
    const { views, home, a } = fresh();
    const before = readdirSync(home, { recursive: true });
    views.save({ sessionId: a.id, viewId, title: "Tip", source: view, state: null });
    expect(readdirSync(home, { recursive: true }).filter((f) => !String(f).startsWith("realm.db"))).toEqual(before.filter((f) => !String(f).startsWith("realm.db")));
  });

  it("is listed in its own profile's Library alone, by its title, among the files, and found by search", () => {
    const { views, artifacts, work, personal, a } = fresh();
    const saved = views.save({ sessionId: a.id, viewId, title: "Loan calculator", source: view, state: null })!;
    expect(saved.profileId).toBe(work.id);
    const all = artifacts.browse({ profileId: work.id });
    expect(all.entries.map((e) => [e.kind, e.fileKind, e.name, e.path, e.sessionTitle])).toEqual([["view", "view", "Loan calculator", saved.path, "Trip planning"]]);
    expect(all.counts["kind:view"]).toBe(1);
    expect(artifacts.browse({ profileId: work.id, query: "loan" }).total).toBe(1);
    expect(artifacts.browse({ profileId: work.id, query: "budget" }).total).toBe(0);
    expect(artifacts.browse({ profileId: work.id, filter: { by: "kind", kind: "view" } }).total).toBe(1);
    expect(artifacts.browse({ profileId: work.id, filter: { by: "space", spaceId: all.entries[0]!.spaceId! } }).total).toBe(1);
    expect(artifacts.browse({ profileId: personal.id }).total).toBe(0);
    // The lists that hand what they find to a file opener never see it.
    expect(artifacts.list({ profileId: work.id })).toEqual([]);
    expect(artifacts.star({ profileId: work.id, path: saved.path, starred: true })).toBe(true);
    expect(artifacts.browse({ profileId: work.id, filter: { by: "starred" } }).total).toBe(1);
  });

  it("is never saved into another profile's Library, whatever the caller names", () => {
    const { views, artifacts, personal, b } = fresh();
    const saved = views.save({ sessionId: b.id, viewId, title: "Groceries", source: view, state: null })!;
    expect(saved.profileId).toBe(personal.id);
    expect(views.take("not-a-profile", [saved.id])).toEqual([]);
    expect(artifacts.browse({ profileId: personal.id }).total).toBe(1);
  });

  it("stays, and opens, after its session is deleted", () => {
    const { views, sessions, artifacts, work, a } = fresh();
    const saved = views.save({ sessionId: a.id, viewId, title: "Tip", source: view, state: { own: 3 } })!;
    sessions.delete(a.id);
    expect(views.byRef(saved.id)).toEqual({ ref: saved.id, sessionId: null, viewId: null, title: "Tip", source: view, kept: true, saved: true });
    expect(views.state(saved.id)).toEqual({ own: 3 });
    expect(artifacts.browse({ profileId: work.id }).entries.map((e) => [e.name, e.sessionId, e.sessionTitle])).toEqual([["Tip", null, null]]);
  });

  it("goes the Library's way: removed with no question, and Undo puts it back exactly, state included", async () => {
    const { views, files, artifacts, work, a } = fresh();
    const saved = views.save({ sessionId: a.id, viewId, title: "Tip", source: view, state: { own: 1 } })!;
    views.setState(saved.id, { own: 2 });
    const before = artifacts.browse({ profileId: work.id }).entries;
    const gone = await files.remove({ profileId: work.id, paths: [saved.path] });
    expect(gone.removed.map((e) => [e.kind, e.name])).toEqual([["view", "Tip"]]);
    expect(artifacts.browse({ profileId: work.id }).total).toBe(0);
    expect(views.find({ sessionId: a.id, viewId })).toBeNull();
    const back = await files.restore({ removal: gone.removal! });
    expect(back.restored.map((e) => e.path)).toEqual([saved.path]);
    expect(artifacts.browse({ profileId: work.id }).entries).toEqual(before);
    expect(views.state(saved.id)).toEqual({ own: 2 });
  });

  it("is not taken out of its Library by another profile's remove", async () => {
    const { views, files, personal, a } = fresh();
    const saved = views.save({ sessionId: a.id, viewId, title: "Tip", source: view, state: null })!;
    const r = await files.remove({ profileId: personal.id, paths: [saved.path] });
    expect(r.removal).toBeNull();
    expect(views.byRef(saved.id)).not.toBeNull();
  });
});
