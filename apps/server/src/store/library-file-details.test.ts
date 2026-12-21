import { afterEach, describe, expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { sessionEvent } from "@realm/contracts";
import { openDatabase, type Db } from "../db/database";
import { ProfilesStore } from "./profiles";
import { SpacesStore } from "./spaces";
import { SessionsStore, SessionEventsStore } from "./sessions";
import { EnvironmentsStore } from "./environments";
import { SettingsStore } from "./settings";
import { ArtifactsStore } from "./artifacts";
import { LibraryFileDetailsIndex } from "./library-file-details";

const FILES = 400;

/** A profile whose sessions wrote FILES files that have no details yet, and an index over it whose
 *  announcements are counted. Only setTimeout is faked: the 300 ms notice is driven by hand while the
 *  sweep's own disk reads run for real. */
function home() {
  const dir = tempDir("realm-");
  const db = openDatabase(join(dir, "realm.db"));
  const profile = new ProfilesStore(db).create({ name: "W", icon: "x", color: "#000" });
  const space = new SpacesStore(db, dir).create({ profileId: profile.id, name: "S", icon: "f" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  const session = new SessionsStore(db).create({
    spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null,
    permissionMode: "default", environmentId: env.id, title: "New session",
  });
  const events = new SessionEventsStore(db, new ArtifactsStore(db, new SettingsStore(db)));
  const write = (path: string) => {
    writeFileSync(path, "a,1\nb,2");
    events.append(session.id, sessionEvent("tool_call", { toolUseId: `t${path}`, name: "Write", input: { file_path: path }, parentToolUseId: null }));
  };
  for (let i = 0; i < FILES; i++) write(join(dir, `f${i}.csv`));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const announced = vi.fn();
  const details = new LibraryFileDetailsIndex(db, announced);
  return { dir, db, profile, details, announced, write };
}

const indexed = (db: Db) => (db.prepare("SELECT COUNT(*) AS n FROM library_file_details").get() as { n: number }).n;
const until = async (done: () => boolean) => { while (!done()) await new Promise((r) => setImmediate(r)); };

afterEach(() => { vi.useRealTimers(); });

describe("the Library's file details", () => {
  it("announces a whole sweep once, when it ends, however long it runs (#1214)", async () => {
    const { db, profile, details, announced } = home();
    try {
      details.scan(profile.id);
      await until(() => indexed(db) >= 8);
      // THE mutant: announcing 300 ms after the sweep's first change, so a sweep longer than that
      // sends a broadcast every 300 ms, and every open Documents home browses the Library again.
      vi.advanceTimersByTime(300);
      expect(indexed(db)).toBeLessThan(FILES);
      expect(announced).not.toHaveBeenCalled();
      await details.idle();
      expect(indexed(db)).toBe(FILES);
      vi.advanceTimersByTime(300);
      expect(announced).toHaveBeenCalledTimes(1);
    } finally {
      await details.close();
      db.close();
    }
  });

  it("checks a file just written ahead of a sweep, and announces it without waiting for the sweep", async () => {
    const { dir, db, profile, details, announced, write } = home();
    try {
      details.scan(profile.id);
      await until(() => indexed(db) >= 8);
      const fresh = join(dir, "fresh.csv");
      write(fresh);
      details.enqueue(fresh);
      const has = () => db.prepare("SELECT 1 FROM library_file_details WHERE path = ?").get(fresh) !== undefined;
      // THE mutant: one queue, so the file just written waits behind every file of the sweep.
      await until(() => has() || indexed(db) > FILES);
      expect(indexed(db)).toBeLessThan(FILES);
      vi.advanceTimersByTime(300);
      expect(announced).toHaveBeenCalledTimes(1);
      await details.idle();
      vi.advanceTimersByTime(300);
      expect(announced).toHaveBeenCalledTimes(2);
    } finally {
      await details.close();
      db.close();
    }
  });
});
