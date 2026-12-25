import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { sessionEvent } from "@realm/contracts";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { EnvironmentsStore } from "../store/environments";
import { blobCount, deflateEveryPayload } from "../store/event-payload.test-fakes";
import { ProfilesStore } from "../store/profiles";
import { SessionEventsStore, SessionsStore } from "../store/sessions";
import { SpacesStore } from "../store/spaces";

const LAST_REPLY = migrations.findIndex((m) => m.includes("ADD COLUMN last_reply"));

/** A home whose sessions have replied, taken back to the build before `last_reply`: the column
 *  dropped and its two migrations not yet applied. */
function previousHome() {
  const home = tempDir("realm-last-reply-");
  const path = join(home, "realm.db");
  const db = openDatabase(path);
  const p = new ProfilesStore(db).create({ name: "W", icon: "x", color: "#000" });
  const space = new SpacesStore(db, home).create({ profileId: p.id, name: "S", icon: "f" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  const sessions = new SessionsStore(db); const events = new SessionEventsStore(db);
  const make = () => sessions.create({ spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null, permissionMode: "default", environmentId: env.id, title: "S" }).id;
  const say = (id: string, text: string) => events.append(id, sessionEvent("assistant_text", { messageId: "m", text }));
  const [short, long, blank, quiet] = [make(), make(), make(), make()];
  say(short, "An older answer.");
  say(short, "## Shipped the **two** fixes\n\nDetails follow.");
  events.append(short, sessionEvent("status", { status: "idle" }));
  // Long enough to be stored compressed.
  say(long, `\`\`\`ts\nconst x = 1;\n\`\`\`\n- Fixed the parser\n${"and the rest of it ".repeat(300)}`);
  say(blank, "Said something.");
  say(blank, "  \n"); // the newest reply has no words: the line is null, not the one before it
  events.append(quiet, sessionEvent("user_message", { text: "hello?", attachments: [] }));
  expect(blobCount(db)).toBe(1);
  db.close();

  const before = new DatabaseSync(path);
  before.exec("ALTER TABLE sessions DROP COLUMN last_reply");
  before.prepare("DELETE FROM schema_version WHERE version > ?").run(LAST_REPLY);
  before.close();
  return { path, space: space.id, short, long, blank, quiet };
}

it("backfills each session's newest reply line, compressed or not, exactly as append writes it", () => {
  expect(LAST_REPLY).toBeGreaterThan(0);
  const home = previousHome();
  const expected = { [home.short]: "Shipped the two fixes", [home.long]: "Fixed the parser", [home.blank]: null, [home.quiet]: null };
  const read = (db: DatabaseSync) => Object.fromEntries(new SessionEventsStore(db).lastReplies(home.space).map((r) => [r.sessionId, r.lastReply]));
  const db = openDatabase(home.path);
  try {
    expect(read(db)).toEqual(expected);
  } finally {
    db.close();
  }
  // The same home with every reply compressed (as the compactor leaves an old one) backfills the same.
  const again = new DatabaseSync(home.path);
  deflateEveryPayload(again);
  again.exec("ALTER TABLE sessions DROP COLUMN last_reply");
  again.prepare("DELETE FROM schema_version WHERE version > ?").run(LAST_REPLY);
  again.close();
  const reopened = openDatabase(home.path);
  try {
    expect(read(reopened)).toEqual(expected);
  } finally {
    reopened.close();
  }
});
