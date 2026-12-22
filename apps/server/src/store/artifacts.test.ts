import { describe, expect, it } from "vitest";
import { mkdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { artifactsFromEvent, LibraryBrowseResultSchema, progressSidecarPath, recordGuideAttempt, emptyGuideProgress, sessionEvent } from "@realm/contracts";
import { openDatabase } from "../db/database";
import { ProfilesStore } from "./profiles";
import { SpacesStore } from "./spaces";
import { SessionsStore, SessionEventsStore } from "./sessions";
import { EnvironmentsStore } from "./environments";
import { SettingsStore } from "./settings";
import { ArtifactsStore, ARTIFACTS_BACKFILL_KEY } from "./artifacts";
import { LibraryFileDetailsIndex } from "./library-file-details";
import { LibraryFilesStore } from "./library-files";
import { deflateEveryPayload } from "./event-payload.test-fakes";

function fresh(withDetails = false) {
  const home = tempDir("realm-");
  const db = openDatabase(join(home, "realm.db"));
  const settings = new SettingsStore(db);
  const p = new ProfilesStore(db).create({ name: "W", icon: "x", color: "#000" });
  const space = new SpacesStore(db, home).create({ profileId: p.id, name: "S", icon: "f" });
  const env = new EnvironmentsStore(db).ensurePrimary(space.id);
  const details = withDetails ? new LibraryFileDetailsIndex(db, () => {}) : undefined;
  const artifacts = new ArtifactsStore(db, settings, details);
  const sessions = new SessionsStore(db);
  const events = new SessionEventsStore(db, artifacts);
  const session = sessions.create({
    spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null,
    permissionMode: "default", environmentId: env.id, title: "New session",
  });
  return { db, home, space, session, sessions, events, artifacts, details, settings, profile: p, env };
}

const write = (path: string) => sessionEvent("tool_call", { toolUseId: `t${path}`, name: "Write", input: { file_path: path }, parentToolUseId: null });

describe("what counts as an artifact", () => {
  it("takes a written file off a tool_call and an attachment off a user_message, and nothing else", () => {
    const at = { sessionId: "s1", spaceId: "sp1", seq: 7, ts: 100 };
    expect(artifactsFromEvent({ ...at, type: "tool_call", payload: { name: "Write", input: { file_path: "/tmp/a/report.md" } } }))
      .toEqual([{ id: "s1:7:/tmp/a/report.md", sessionId: "s1", spaceId: "sp1", kind: "output", path: "/tmp/a/report.md", name: "report.md", ext: "md", ts: 100 }]);
    expect(artifactsFromEvent({ ...at, type: "user_message", payload: { text: "look", attachments: [{ path: "/tmp/shot.PNG", mime: "image/png" }] } }))
      .toEqual([{ id: "s1:7:/tmp/shot.PNG", sessionId: "s1", spaceId: "sp1", kind: "upload", path: "/tmp/shot.PNG", name: "shot.PNG", ext: "png", ts: 100 }]);
    // Every other event carries no file, and the extraction is TOTAL rather than a type switch at
    // the call site — the writer runs it on every append without knowing which types matter.
    expect(artifactsFromEvent({ ...at, type: "assistant_text", payload: { messageId: "m", text: "/tmp/a/report.md" } })).toEqual([]);
    expect(artifactsFromEvent({ ...at, type: "tool_call", payload: { name: "Bash", input: { command: "ls" } } })).toEqual([]);
    // A read is not a write, however file-shaped its input is.
    expect(artifactsFromEvent({ ...at, type: "tool_call", payload: { name: "Read", input: { file_path: "/tmp/a/report.md" } } })).toEqual([]);
  });

  it("unwraps an MCP tool name, so a Write reached through a server is still a Write", () => {
    const rows = artifactsFromEvent({
      sessionId: "s1", spaceId: "sp1", seq: 1, ts: 1, type: "tool_call",
      payload: { name: "mcp__files__Write", input: { path: "/tmp/x.md" } },
    });
    expect(rows.map((a) => a.path)).toEqual(["/tmp/x.md"]);
  });

  it("takes each file a turn left on disk off files_made, as an output", () => {
    const at = { sessionId: "s1", spaceId: "sp1", seq: 9, ts: 200 };
    const rows = artifactsFromEvent({
      ...at, type: "files_made",
      payload: { settledAt: 200, files: [{ path: "/w/decks/v1/01.png", size: 10 }, { path: "/w/decks/clip.MP4", size: 20 }], totalFiles: 2 },
    });
    // THE mutants: no files_made branch (nothing), or one that files them as uploads.
    expect(rows.map((a) => [a.kind, a.name, a.ext])).toEqual([["output", "01.png", "png"], ["output", "clip.MP4", "mp4"]]);
    expect(artifactsFromEvent({ ...at, type: "files_made", payload: { settledAt: 1, files: "no", totalFiles: 0 } })).toEqual([]);
  });

  it("takes Codex's generated image off its saved path, and nothing off a generation that failed", () => {
    const at = { sessionId: "s1", spaceId: "sp1", seq: 3, ts: 1 };
    // THE mutant: image_generation left out of WRITE_TOOL_NAMES.
    expect(artifactsFromEvent({ ...at, type: "tool_call", payload: { name: "image_generation", input: { path: "/g/exec-1.png", prompt: "a logo" } } })
      .map((a) => a.path)).toEqual(["/g/exec-1.png"]);
    expect(artifactsFromEvent({ ...at, type: "tool_call", payload: { name: "image_generation", input: { prompt: "a logo" } } })).toEqual([]);
  });

  it("survives a payload that is not the shape it expects", () => {
    // These rows are replayed from disk by the backfill, where a payload written by an older build
    // is a normal thing to meet. Throwing here would stall the whole index on one bad row.
    const at = { sessionId: "s1", spaceId: "sp1", seq: 1, ts: 1 };
    expect(artifactsFromEvent({ ...at, type: "tool_call", payload: null })).toEqual([]);
    expect(artifactsFromEvent({ ...at, type: "tool_call", payload: { name: "Write" } })).toEqual([]);
    expect(artifactsFromEvent({ ...at, type: "user_message", payload: { attachments: "no" } })).toEqual([]);
    expect(artifactsFromEvent({ ...at, type: "user_message", payload: { attachments: [{ path: "  " }, {}] } })).toEqual([]);
  });
});

describe("ArtifactsStore", () => {
  it("indexes at the one choke point every persisted event passes through", () => {
    const { events, session, artifacts } = fresh();
    events.append(session.id, write("/tmp/a/report.md"));
    events.append(session.id, sessionEvent("assistant_text", { messageId: "m", text: "done" }));
    // THE mutant: index from the session service instead of from `append`. The pump, `emitExternal`
    // and boot's synthetic denials all reach the log by other routes, and each would skip the index.
    expect(artifacts.list({}).map((a) => a.name)).toEqual(["report.md"]);
    expect(artifacts.count(null)).toBe(1);
  });

  it("joins the session's title at READ time, so renaming a session relabels its files", () => {
    const { events, session, sessions, artifacts } = fresh();
    events.append(session.id, write("/tmp/a/report.md"));
    expect(artifacts.list({})[0]!.sessionTitle).toBe("New session");
    sessions.update({ id: session.id, title: "The parser rewrite" });
    // A title copied into the artifact row would have frozen the old one here.
    expect(artifacts.list({})[0]!.sessionTitle).toBe("The parser rewrite");
  });

  it("re-indexing the same event is an upsert, not a duplicate", () => {
    /* The property the backfill depends on: it and the append-time writer both cover the events
       either side of the cursor, and neither knows about the other. */
    const { events, session, artifacts, db } = fresh();
    const stored = events.append(session.id, write("/tmp/a/report.md"));
    artifacts.index(session.id, stored.seq, stored.event.ts, "tool_call", stored.event.payload);
    expect((db.prepare("SELECT COUNT(*) AS n FROM artifacts").get() as { n: number }).n).toBe(1);
  });

  it("pages by keyset, so a page boundary inside one millisecond neither repeats nor drops a row", () => {
    const { events, session, artifacts } = fresh();
    // Three writes at the SAME timestamp — the case an ORDER BY ts alone cannot page through.
    const ts = 1_700_000_000_000;
    for (const name of ["a.md", "b.md", "c.md"]) {
      events.append(session.id, { ...write(`/tmp/${name}`), ts });
    }
    const first = artifacts.list({ limit: 2 });
    expect(first).toHaveLength(2);
    const rest = artifacts.list({ limit: 2, before: { ts: first[1]!.ts, id: first[1]!.id } });
    const seen = [...first, ...rest].map((a) => a.name);
    expect(new Set(seen).size).toBe(3);
    expect(seen).toHaveLength(3);
  });

  it("searches the NAME, treats a wildcard in the query as a literal, and filters by kind and space", () => {
    const { events, session, artifacts, space } = fresh();
    events.append(session.id, write("/tmp/reports/summary.md"));
    events.append(session.id, write("/tmp/notes/100%-done.md"));
    events.append(session.id, sessionEvent("user_message", { text: "here", attachments: [{ path: "/tmp/photo.png", mime: "image/png" }] }));

    // The directory is not searched: someone hunting for summary.md should not also match every
    // file under /tmp/reports.
    expect(artifacts.list({ query: "reports" })).toEqual([]);
    expect(artifacts.list({ query: "summary" }).map((a) => a.name)).toEqual(["summary.md"]);
    /* THE injection mutant: interpolate the needle into LIKE unescaped. The needle here is a bare
       wildcard, so unescaped it matches all three rows; escaped it matches only the one file whose
       name really contains a per-cent sign. ("100%" would NOT catch it — that still only matches
       the same single row either way, which is how this test passed the mutant the first time.) */
    expect(artifacts.list({ query: "%" }).map((a) => a.name)).toEqual(["100%-done.md"]);
    // Same for the single-character wildcard.
    expect(artifacts.list({ query: "_" })).toEqual([]);
    expect(artifacts.list({ kind: "upload" }).map((a) => a.name)).toEqual(["photo.png"]);
    expect(artifacts.list({ spaceId: space.id })).toHaveLength(3);
    expect(artifacts.list({ spaceId: "nope" })).toEqual([]);
    expect(artifacts.count("nope")).toBe(0);
  });

  it("narrows by the type a file reads as — answered by the index, and Other as everything no type claims", () => {
    const { events, session, artifacts } = fresh();
    for (const name of ["shot.PNG", "brief.pdf", "index.ts", "usage.csv", "bundle.zip", "Makefile"]) events.append(session.id, write(`/tmp/${name}`));
    const names = (type: Parameters<typeof artifacts.list>[0]["type"]) => artifacts.list({ type }).map((a) => a.name).sort();
    expect(names("image")).toEqual(["shot.PNG"]);
    expect(names("document")).toEqual(["brief.pdf"]);
    expect(names("code")).toEqual(["index.ts"]);
    expect(names("data")).toEqual(["usage.csv"]);
    /* THE mutants: "other" as an IN over an empty list (nothing, ever), or as no filter at all
       (everything). It is the complement — a file with no extension is other too. */
    expect(names("other")).toEqual(["Makefile", "bundle.zip"]);
    expect(names(null)).toHaveLength(6);
  });

  it("means every space of ONE profile by \"every space\", and counts the same way", () => {
    /* Profiles are separate homes for their spaces (Plan 27). THE mutant: a null spaceId that reads
       the whole table, so a Work window's Library lists what Personal's sessions made, and its
       "nothing here yet" counts them too. */
    const { db, home, events, session, sessions, artifacts, profile } = fresh();
    const other = new ProfilesStore(db).create({ name: "Other", icon: "x", color: "#111" });
    const theirs = new SpacesStore(db, home).create({ profileId: other.id, name: "T", icon: "f" });
    const theirEnv = new EnvironmentsStore(db).ensurePrimary(theirs.id);
    const theirSession = sessions.create({
      spaceId: theirs.id, projectId: null, agentKind: "fake", model: null, effort: null,
      permissionMode: "default", environmentId: theirEnv.id, title: "Theirs",
    });
    events.append(session.id, write("/tmp/mine.md"));
    events.append(theirSession.id, write("/tmp/theirs.md"));
    expect(artifacts.list({ profileId: profile.id }).map((a) => a.name)).toEqual(["mine.md"]);
    expect(artifacts.list({ profileId: other.id }).map((a) => a.name)).toEqual(["theirs.md"]);
    expect(artifacts.count(null, profile.id)).toBe(1);
    // Asked for the whole home, it is the whole home.
    expect(artifacts.list({}).map((a) => a.name).sort()).toEqual(["mine.md", "theirs.md"]);
    expect(artifacts.count(null)).toBe(2);
  });

  it("narrows to one session — the documents pane's \"This session\" — and counts it the same way", () => {
    /* THE mutant: a sessionId the query accepts and never applies, so a brand-new session's pane
       lists every file the space has ever seen as its own. */
    const { events, session, sessions, artifacts, space, env } = fresh();
    const other = sessions.create({
      spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null,
      permissionMode: "default", environmentId: env.id, title: "Other",
    });
    events.append(session.id, write("/tmp/mine.md"));
    events.append(other.id, write("/tmp/theirs.md"));
    expect(artifacts.list({ sessionId: session.id }).map((a) => a.name)).toEqual(["mine.md"]);
    expect(artifacts.list({ sessionId: other.id }).map((a) => a.name)).toEqual(["theirs.md"]);
    expect(artifacts.count(null, null, { sessionId: session.id })).toBe(1);
    expect(artifacts.count(space.id)).toBe(2);
  });

  it("lists a file once per file when asked, at the last time it was touched, and pages over that", () => {
    const { events, session, artifacts } = fresh();
    // report.md written, then plan.md, then report.md edited twice more: four events, two files.
    const at = (path: string, ts: number) => events.append(session.id, { ...write(path), ts });
    at("/tmp/report.md", 100);
    at("/tmp/plan.md", 200);
    at("/tmp/report.md", 300);
    at("/tmp/report.md", 400);
    expect(artifacts.list({}).map((a) => a.name)).toEqual(["report.md", "report.md", "plan.md", "report.md"]);
    /* THE mutant: collapse with GROUP BY and no ordering, which keeps whichever row SQLite meets
       first — the report at 100, sorted under the plan it was edited after. */
    const files = artifacts.list({ perFile: true });
    expect(files.map((a) => [a.name, a.ts])).toEqual([["report.md", 400], ["plan.md", 200]]);
    expect(artifacts.count(null, null, { perFile: true })).toBe(2);
    // A page's total is out of what its search matches, not the whole scope.
    expect(artifacts.count(null, null, { perFile: true, query: "plan" })).toBe(1);
    expect(artifacts.count(null, null, { perFile: true, type: "document", query: "rep" })).toBe(1);
    /* The keyset runs over the collapsed list. THE mutant: the cursor inside the inner query, where
       it cuts the report's newest row off and its row at 300 comes back as the newest — the same
       file on the second page as on the first. */
    const first = artifacts.list({ perFile: true, limit: 1 });
    const rest = artifacts.list({ perFile: true, limit: 1, before: { ts: first[0]!.ts, id: first[0]!.id } });
    expect([...first, ...rest].map((a) => a.name)).toEqual(["report.md", "plan.md"]);
    expect(artifacts.list({ perFile: true, limit: 1, before: { ts: rest[0]!.ts, id: rest[0]!.id } })).toEqual([]);
    const oldest = artifacts.list({ perFile: true, oldestFirst: true, limit: 1 });
    const afterOldest = artifacts.list({ perFile: true, oldestFirst: true, before: { ts: oldest[0]!.ts, id: oldest[0]!.id } });
    expect([...oldest, ...afterOldest].map((a) => [a.name, a.ts])).toEqual([["plan.md", 200], ["report.md", 400]]);
  });

});

describe("the artifacts backfill", () => {
  it("indexes history the append-time writer never saw, and is idempotent across runs", async () => {
    const { db, session, artifacts, settings } = fresh();
    // Events written WITHOUT the index — exactly the state a home upgraded to v25 is in.
    const bare = new SessionEventsStore(db);
    const a = bare.append(session.id, write("/tmp/old/one.md"));
    const b = bare.append(session.id, write("/tmp/old/two.md"));
    expect(artifacts.list({})).toEqual([]);

    settings.set(ARTIFACTS_BACKFILL_KEY, { done: 0, target: b.seq });
    await artifacts.runBackfill(() => false, () => {});
    expect(artifacts.list({}).map((x) => x.name).sort()).toEqual(["one.md", "two.md"]);
    expect(artifacts.readCursor()).toEqual({ done: b.seq, target: b.seq });

    // Running it again does nothing at all: the cursor has caught up, and even if it had not, the
    // deterministic id makes every insert an upsert.
    await artifacts.runBackfill(() => false, () => {});
    expect(artifacts.list({})).toHaveLength(2);
    expect(a.seq).toBeLessThan(b.seq);
  });

  it("indexes a history whose payloads are compressed (v56)", async () => {
    const { db, session, artifacts, settings } = fresh();
    const bare = new SessionEventsStore(db);
    const last = bare.append(session.id, write("/tmp/old/packed.md"));
    deflateEveryPayload(db);
    settings.set(ARTIFACTS_BACKFILL_KEY, { done: 0, target: last.seq });
    await artifacts.runBackfill(() => false, () => {});
    expect(artifacts.list({}).map((x) => x.name)).toEqual(["packed.md"]);
  });

  it("stops when asked, leaving the cursor where the next boot can resume from", async () => {
    const { db, session, artifacts, settings } = fresh();
    const bare = new SessionEventsStore(db);
    const last = bare.append(session.id, write("/tmp/old/one.md"));
    settings.set(ARTIFACTS_BACKFILL_KEY, { done: 0, target: last.seq });
    await artifacts.runBackfill(() => true, () => {});
    expect(artifacts.list({})).toEqual([]);
    expect(artifacts.readCursor()).toEqual({ done: 0, target: last.seq });
  });
});

describe("Library browse", () => {
  it("uses the same searched file membership for sidebar counts, totals, and every sort page", () => {
    const { db, events, session, artifacts, profile, space, home } = fresh();
    const second = new SpacesStore(db, home).create({ profileId: profile.id, name: "Second", icon: "f" });
    const epoch = Date.now();
    for (const [offset, name] of ["beta.pdf", "alpha.pdf", "alpha.pdf", "alpha.png", "unrelated.pdf"].entries()) {
      events.append(session.id, { ...write(`/files/${name}`), ts: epoch + offset });
    }
    events.append(session.id, sessionEvent("user_message", {
      text: "Review", attachments: [{ path: "/files/alpha.pdf", mime: "application/pdf" }],
    }));
    db.prepare("INSERT INTO library_files VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("added", profile.id, "/library/alpha.pdf", "Alpha.pdf", "pdf", 1, "a", epoch);
    expect(artifacts.star({ profileId: profile.id, path: "/files/alpha.pdf", starred: true })).toBe(true);

    const filters = [
      [{ by: "recents" }, "recents", 4],
      [{ by: "sessions" }, "sessions", 2],
      [{ by: "you" }, "you", 2],
      [{ by: "starred" }, "starred", 2],
      [{ by: "kind", kind: "pdf" }, "kind:pdf", 3],
      [{ by: "space", spaceId: space.id }, `space:${space.id}`, 3],
      [{ by: "space", spaceId: second.id }, `space:${second.id}`, 0],
    ] as const;
    for (const [filter, facet, count] of filters) {
      for (const sort of ["modified", "name", "kind"] as const) {
        const params = { profileId: profile.id, query: "ALPHA", filter, sort };
        const first = artifacts.browse({ ...params, limit: 1 });
        const seen = [...first.entries];
        let before = first.next;
        while (before) {
          const page = artifacts.browse({ ...params, limit: 1, before });
          expect(page.total).toBe(count);
          seen.push(...page.entries);
          before = page.next;
        }
        expect(first.counts[facet] ?? 0).toBe(count);
        expect(first.total).toBe(count);
        expect(Object.values(first.days).reduce((sum, day) => sum + day, 0)).toBe(count);
        expect(new Set(seen.map((entry) => `${entry.kind}:${entry.path}`)).size).toBe(count);
        expect(seen.map((entry) => entry.id)).toEqual(artifacts.browse(params).entries.map((entry) => entry.id));
      }
    }

    const made = artifacts.browse({ profileId: profile.id, filter: { by: "sessions" } });
    expect(made.entries.every((entry) => entry.kind === "output" && entry.sessionTitle === "New session")).toBe(true);
    const sorted = (sort: "name" | "kind") => artifacts.browse({ profileId: profile.id, sort }).entries;
    expect(sorted("name").map((entry) => entry.name.toLowerCase())).toEqual(["alpha.pdf", "alpha.pdf", "alpha.pdf", "alpha.png", "beta.pdf", "unrelated.pdf"]);
    expect(sorted("kind").map((entry) => entry.fileKind)).toEqual(["image", "pdf", "pdf", "pdf", "pdf", "pdf"]);
  });

  it("narrows to one session's outputs, leaving out its attachments and every other session", () => {
    const { db, events, session, sessions, artifacts, profile, space, env } = fresh();
    const other = sessions.create({
      spaceId: space.id, projectId: null, agentKind: "fake", model: null, effort: null,
      permissionMode: "default", environmentId: env.id, title: "Other",
    });
    for (const name of ["one.md", "two.png", "three.pdf"]) events.append(session.id, write(`/files/${name}`));
    events.append(session.id, sessionEvent("user_message", { text: "Look", attachments: [{ path: "/files/given.pdf", mime: "application/pdf" }] }));
    events.append(other.id, write("/files/elsewhere.md"));
    db.prepare("INSERT INTO library_files VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("added", profile.id, "/library/mine.pdf", "mine.pdf", "pdf", 1, "a", Date.now());

    const page = artifacts.browse({ profileId: profile.id, filter: { by: "session", sessionId: session.id } });
    expect(page.total).toBe(3);
    expect(page.entries.map((entry) => entry.name).sort()).toEqual(["one.md", "three.pdf", "two.png"]);
    expect(page.entries.every((entry) => entry.sessionId === session.id && entry.kind === "output")).toBe(true);
    expect(artifacts.browse({ profileId: profile.id, filter: { by: "session", sessionId: other.id } }).total).toBe(1);
  });

  it("answers for only the files asked about, from both sources, still dating each from its first write", () => {
    const { db, events, session, artifacts, profile } = fresh();
    events.append(session.id, { ...write("/files/one.md"), ts: 10 });
    events.append(session.id, { ...write("/files/one.md"), ts: 20 });
    events.append(session.id, write("/files/two.md"));
    db.prepare("INSERT INTO library_files VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("added", profile.id, "/library/mine.pdf", "mine.pdf", "pdf", 1, "a", Date.now());

    const page = artifacts.browse({ profileId: profile.id, paths: ["/files/one.md", "/library/mine.pdf"] });
    expect(page.entries.map((entry) => entry.name).sort()).toEqual(["mine.pdf", "one.md"]);
    expect(page.entries.find((entry) => entry.name === "one.md")?.created).toBe(10);
    expect(page.total).toBe(2);
    // Without the paths, the whole Library still counts.
    expect(artifacts.browse({ profileId: profile.id }).total).toBe(3);
  });

  it("keeps a star when the same file is written again and rejects a different profile's file", () => {
    const { db, events, session, artifacts, profile } = fresh();
    const other = new ProfilesStore(db).create({ name: "Other", icon: "x", color: "#000" });
    const path = "/files/report.pdf";
    events.append(session.id, { ...write(path), ts: 100 });
    expect(artifacts.star({ profileId: other.id, path, starred: true })).toBe(false);
    expect(artifacts.star({ profileId: profile.id, path, starred: true })).toBe(true);
    expect(artifacts.star({ profileId: profile.id, path, starred: true })).toBe(true);
    events.append(session.id, { ...write(path), ts: 200 });
    const query = { profileId: profile.id, filter: { by: "starred" } } as const;
    expect(artifacts.browse(query).entries.map(({ ts, starred }) => [ts, starred])).toEqual([[200, true]]);
    expect(artifacts.browse({ ...query, profileId: other.id }).total).toBe(0);
    expect(artifacts.star({ profileId: profile.id, path, starred: false })).toBe(false);
    expect(artifacts.browse(query).total).toBe(0);
  });
});

describe("indexed Library details", () => {
  it("lists cached details without waiting for disk and reindexes on either size or mtime", async () => {
    const { db, home, events, session, artifacts, profile, details } = fresh(true);
    const path = join(home, "results.csv");
    const query = { profileId: profile.id };
    const browse = () => LibraryBrowseResultSchema.parse(artifacts.browse(query)).entries.find((entry) => entry.path === path)?.details;
    const epoch = 1_780_000_000;
    try {
      writeFileSync(path, 'label,score\n"two\nlines",2\n');
      utimesSync(path, epoch, epoch);
      events.append(session.id, write(path));
      expect(browse()).toBeNull();
      await details!.idle();
      const size = statSync(path).size;
      expect(browse()).toEqual({ size, detail: { kind: "rows", count: 2 }, progress: null });

      writeFileSync(path, "another item, all one line");
      expect(statSync(path).size).toBe(size);
      utimesSync(path, epoch, epoch);
      details!.scan(profile.id);
      await details!.idle();
      expect(browse()?.detail).toEqual({ kind: "rows", count: 2 });

      utimesSync(path, epoch + 1, epoch + 1);
      details!.scan(profile.id);
      await details!.idle();
      expect(browse()?.detail).toEqual({ kind: "rows", count: 1 });

      writeFileSync(path, "a,1\nb,2\nc,3");
      utimesSync(path, epoch + 1, epoch + 1);
      details!.scan(profile.id);
      await details!.idle();
      expect(browse()).toEqual({ size: 11, detail: { kind: "rows", count: 3 }, progress: null });

      const files = new LibraryFilesStore(db, home, (file) => details!.enqueue(file));
      const markdown = join(home, "notes.md");
      writeFileSync(markdown, "# Notes");
      await files.add({ profileId: profile.id, paths: [markdown] });
      expect(artifacts.browse({ ...query, filter: { by: "you" } }).entries[0]?.details?.size).toBe(7);
      await details!.idle();
      expect(artifacts.browse({ ...query, filter: { by: "you" } }).entries[0]?.details)
        .toEqual({ size: 7, detail: null, progress: null });
    } finally {
      await details!.close();
      db.close();
    }
  });

  it("reads the guide's actual markup and weights the latest quiz attempt per topic", async () => {
    const { db, home, events, session, artifacts, profile, details } = fresh(true);
    const folder = join(home, "guides");
    mkdirSync(folder);
    const guide = join(folder, "networking.html");
    const cards = join(folder, "review.html");
    const browse = () => artifacts.browse({ profileId: profile.id }).entries.find((entry) => entry.path === guide)?.details;
    try {
      writeFileSync(guide, `<script>const dummy = '<div class="rg-question">';</script>
        <div class="rg-question"></div><section class="rg-quiz">
        <div class="sample rg-question"></div><div class='rg-question'></div></section>`);
      writeFileSync(cards, '<section class="rg-flashcards"><div class="rg-card"></div></section>');
      events.append(session.id, write(guide));
      events.append(session.id, write(cards));
      await details!.idle();
      expect(browse()).toMatchObject({ detail: { kind: "questions", count: 2 }, progress: null });
      expect(artifacts.browse({ profileId: profile.id }).entries.find((entry) => entry.path === cards)?.details?.detail)
        .toEqual({ kind: "cards", count: 1 });

      let progress = recordGuideAttempt(emptyGuideProgress(), "keys", { at: 1, correct: 4, total: 4 });
      progress = recordGuideAttempt(progress, "keys", { at: 2, correct: 1, total: 4 });
      progress = recordGuideAttempt(progress, "limits", { at: 3, correct: 2, total: 2 });
      writeFileSync(progressSidecarPath(guide), JSON.stringify(progress));
      details!.enqueue(guide);
      await details!.idle();
      expect(browse()?.progress).toBe(0.5);
    } finally {
      await details!.close();
      db.close();
    }
  });

  it("marks additions and disk edits since the prior visit across filters, scoped to the profile", async () => {
    const { db, home, events, session, artifacts, profile, details } = fresh(true);
    const other = new ProfilesStore(db).create({ name: "Other", icon: "x", color: "#000" });
    const before = 1_780_000_000_000;
    const paths = ["old.md", "edited.md", "added.md"].map((name) => join(home, name));
    try {
      for (const [i, path] of paths.entries()) {
        writeFileSync(path, "file");
        const modified = (before / 1000) + (i === 1 ? 2 : -2);
        utimesSync(path, modified, modified);
        events.append(session.id, { ...write(path), ts: before + (i === 2 ? 1 : -1) });
      }
      await details!.idle();

      expect(artifacts.open(profile.id, before)).toBeNull();
      const seenSince = artifacts.open(profile.id, before + 3_000);
      expect(seenSince).toBe(before);
      const unread = (cutoff: number | null, query = "") => artifacts.browse({ profileId: profile.id, seenSince: cutoff, query })
        .entries.filter((entry) => entry.isNew).map((entry) => entry.name);
      expect(unread(seenSince)).toEqual(["added.md", "edited.md"]);
      expect(unread(seenSince, "edited")).toEqual(["edited.md"]);
      expect(unread(artifacts.open(profile.id, before + 4_000))).toEqual([]);
      expect(artifacts.open(other.id, before + 4_000)).toBeNull();
    } finally {
      await details!.close();
      db.close();
    }
  });
});
