import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "@realm/test-utils";
import { sessionEvent } from "@realm/contracts";
import { openDatabase, type Db } from "../db/database";
import { migrations } from "../db/migrations";
import { ProfilesStore } from "./profiles";
import { SpacesStore } from "./spaces";
import { EnvironmentsStore } from "./environments";
import { ItemsStore } from "./items";
import { SessionEventsStore, SessionsStore } from "./sessions";

function harness(path = join(tempDir("realm-search-index-"), "realm.db")) {
  const db = openDatabase(path);
  const space = new SpacesStore(db, dirname(path)).create({ profileId: new ProfilesStore(db).create({ name: "Work", icon: "u", color: "#000" }).id, name: "Alpha", icon: "f" });
  const environmentId = new EnvironmentsStore(db).ensurePrimary(space.id).id;
  const sessions = new SessionsStore(db);
  const newSession = () => sessions.create({ spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId, title: "A session" });
  return { path, db, space, sessions, events: new SessionEventsStore(db), items: new ItemsStore(db), newSession };
}

type IndexRow = { rowid: number; kind: string; ref: string; seq: number | null };
const indexRows = (db: Db) => db.prepare("SELECT rowid, kind, ref, seq FROM search_index ORDER BY rowid").all() as IndexRow[];
const refRows = (db: Db) => db.prepare("SELECT fts_rowid AS rowid, kind, ref, seq FROM search_refs ORDER BY fts_rowid").all() as IndexRow[];
const hits = (db: Db, word: string) => (db.prepare("SELECT ref FROM search_index WHERE search_index MATCH ? ORDER BY ref").all(word) as { ref: string }[]).map((r) => r.ref);
const say = (text: string) => sessionEvent("user_message", { text, attachments: [] });

describe("search_refs follows search_index", () => {
  it("holds exactly the index's rows after every kind of write, and each removal takes only its own text", () => {
    const h = harness();
    const a = h.newSession(); const b = h.newSession();
    h.events.append(a.id, say("alpha wombat one"));
    const keep = h.events.append(a.id, say("alpha wombat two"));
    h.events.append(a.id, say("alpha wombat three"));
    h.events.append(b.id, say("beta wombat"));
    const tab = h.items.create({ spaceId: h.space.id, kind: "browser", title: "Quokka page", refId: "b1" });
    const other = h.items.create({ spaceId: h.space.id, kind: "browser", title: "Numbat page", refId: "b2" });
    expect(refRows(h.db)).toEqual(indexRows(h.db));
    expect(indexRows(h.db)).toHaveLength(6);

    h.items.update({ id: tab.id, title: "Bilby page" });
    expect(hits(h.db, "quokka")).toEqual([]);
    expect(hits(h.db, "bilby")).toEqual([tab.id]);
    expect(refRows(h.db)).toEqual(indexRows(h.db));

    h.events.truncate(a.id, keep.seq);
    expect(hits(h.db, "three")).toEqual([]);
    expect(hits(h.db, "wombat")).toEqual([a.id, a.id, b.id].sort());
    expect(refRows(h.db)).toEqual(indexRows(h.db));

    h.items.delete(tab.id);
    expect(hits(h.db, "page")).toEqual([other.id]);
    h.sessions.delete(a.id);
    expect(hits(h.db, "wombat")).toEqual([b.id]);
    expect(refRows(h.db)).toEqual(indexRows(h.db));
    expect(indexRows(h.db).map((r) => r.ref).sort()).toEqual([b.id, other.id].sort());

    // FTS5 gives a deleted row's rowid to the next insert. A row left behind in search_refs would
    // point at this new text, and the next removal of its old owner would take it.
    const reused = h.items.create({ spaceId: h.space.id, kind: "browser", title: "Dunnart page", refId: "b3" });
    h.items.update({ id: other.id, title: "Numbat again" });
    expect(hits(h.db, "dunnart")).toEqual([reused.id]);
    expect(refRows(h.db)).toEqual(indexRows(h.db));
    h.db.close();
  });

  it("a home indexed before search_refs existed has it filled on open, so its old rows can be removed", () => {
    const h = harness();
    const s = h.newSession();
    h.events.append(s.id, say("old echidna message"));
    const tab = h.items.create({ spaceId: h.space.id, kind: "browser", title: "Old platypus", refId: "b1" });
    const before = indexRows(h.db);
    // Back to the schema before the migration: no table, and the version it and its successors hold.
    const version = migrations.findIndex((m) => m.includes("CREATE TABLE IF NOT EXISTS search_refs")) + 1;
    expect(version).toBeGreaterThan(0);
    h.db.exec("DROP TABLE search_refs");
    h.db.prepare("DELETE FROM schema_version WHERE version >= ?").run(version);
    h.db.close();

    const db = openDatabase(h.path);
    expect(refRows(db)).toEqual(before);
    new ItemsStore(db).update({ id: tab.id, title: "New platypus" });
    new SessionsStore(db).delete(s.id);
    expect(hits(db, "old")).toEqual([]);
    expect(hits(db, "platypus")).toEqual([tab.id]);
    expect(refRows(db)).toEqual(indexRows(db));
    db.close();
  });
});

describe("one writer of the search index", () => {
  const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
  const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : [];
  });

  // A write that skips search_refs leaves a row no removal can find: the hit stays after a rename or
  // a delete. The migrations create and fill the tables; everything else goes through the store.
  it("only store/search-index.ts and the migrations write search_index or search_refs", () => {
    const writers = sourceFiles(SRC)
      .filter((p) => /(INSERT( OR \w+)? INTO|DELETE FROM|UPDATE) search_(index|refs)\b/.test(readFileSync(p, "utf8")))
      .map((p) => relative(SRC, p))
      .sort();
    expect(writers).toEqual(["db/migrations.ts", "store/search-index.ts"]);
  });
});
