import { existsSync, mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { openDatabase, type Db } from "../db/database";
import { ArtifactsStore } from "../store/artifacts";
import { encodePayload, parsePayload, type StoredPayload } from "../store/event-payload";
import { ProfilesStore } from "../store/profiles";
import { SettingsStore } from "../store/settings";
import { SpacesStore } from "../store/spaces";
import { createSweepBackups, LIBRARY_SWEEP_KEY, removeWrongFiles, runLibrarySweep, storedForm, undoLibrarySweep, wrongTurnFiles, type WrongGroup } from "./library-sweep";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const T = Date.UTC(2026, 10, 20, 12);
const ALL: WrongGroup[] = ["indexedElsewhere", "otherFolder", "dataVolume"];
let db: Db;
let databasePath: string;
let settings: SettingsStore;
let artifacts: ArtifactsStore;
let home: string;
let work: string;

/**
 * Two sessions in two spaces whose turns overlapped, written by hand as a build before #1263 left
 * them: the first turn's `files_made` (stored compressed) and its deliverables card list its own
 * render, a screenshot in the other session's checkout, a file the other session wrote itself, a
 * file by its real name and by its second name under the Data volume, and a file in a folder both turns
 * named (a tie).
 */
type Extra = { path: string; mtime: number; theirsWrote?: boolean };

/** `extra` files are listed by the turn too, on disk with `mtime`, and written by the other session's
 *  Write (so it indexes them and was writing them) when `theirsWrote`. `secondNameOnly` lists the Data
 *  volume's file by its second name alone. */
function seed(
  { theirsCwd = join(work, "theirs"), lastRows = false, secondNameOnly = false, filler = 0, ownCalls = [], earlierCalls = [], extra = [], theirsMade = [] }:
  { theirsCwd?: string; lastRows?: boolean; secondNameOnly?: boolean; filler?: number; ownCalls?: string[]; earlierCalls?: string[]; extra?: Extra[]; theirsMade?: string[] } = {},
) {
  const profileId = new ProfilesStore(db).create({ name: "P", icon: "x", color: "#000" }).id;
  const spaces = new SpacesStore(db, home);
  const session = (name: string, cwd: string) => {
    const space = spaces.create({ profileId, name, icon: "folder" });
    db.prepare("UPDATE spaces SET folder_path = ? WHERE id = ?").run(join(work, `${name}-space`), space.id);
    db.prepare("INSERT INTO environments (id, space_id, path, branch, kind, created_at, updated_at) VALUES (?, ?, ?, 'main', 'checkout', 0, 0)")
      .run(`env-${name}`, space.id, cwd);
    db.prepare(`INSERT INTO sessions (id, space_id, project_id, agent_kind, model, effort, permission_mode, status, provider_session_id, title, last_event_seq, environment_id, created_at, updated_at)
      VALUES (?, ?, NULL, 'claude', NULL, NULL, 'default', 'idle', NULL, ?, 0, ?, 0, 0)`).run(name, space.id, name, `env-${name}`);
  };
  session("mine", join(work, "mine"));
  session("theirs", theirsCwd);
  const append = (sessionId: string, ts: number, type: string, payload: unknown, stored: StoredPayload = JSON.stringify(payload)) => {
    const seq = Number(db.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, ?, ?, ?)").run(sessionId, ts, type, stored).lastInsertRowid);
    artifacts.index(sessionId, seq, ts, type, payload);
    return seq;
  };
  const shared = join(work, "shared");
  const bash = (sessionId: string, at: number, command: string) => {
    append(sessionId, at, "tool_call", { toolUseId: `t${at}`, name: "Bash", input: { command }, parentToolUseId: null });
    append(sessionId, at + 100, "tool_result", { toolUseId: `t${at}`, content: "", isError: false });
  };

  append("theirs", T + 500, "status", { status: "running" });
  for (let i = 0; i < filler; i++) append("theirs", T + 550, "assistant_text", { text: "…" });
  bash("theirs", T + 600, `ls ${shared}`);
  append("theirs", T + 800, "tool_call", { toolUseId: "w1", name: "Write", input: { file_path: join(shared, "theirs-wrote.png"), content: "" }, parentToolUseId: null });
  extra.forEach(({ path, mtime, theirsWrote }, i) => {
    if (theirsWrote) append("theirs", Math.min(T + 850, mtime - 10), "tool_call", { toolUseId: `x${i}`, name: "Write", input: { file_path: path, content: "" }, parentToolUseId: null });
  });
  append("theirs", T + 9_000, "status", { status: "idle" });
  if (theirsMade.length > 0) append("theirs", T + 9_000, "files_made", { settledAt: T + 9_000, files: theirsMade.map((path) => ({ path, size: 3 })), totalFiles: theirsMade.length });

  // An earlier turn of mine, settled before this one began.
  earlierCalls.forEach((command, i) => bash("mine", T - 4_000 + i * 200, command));
  append("mine", T - 2_000, "files_made", { settledAt: T - 2_000, files: [], totalFiles: 0 });
  append("mine", T - 1_000, "user_message", { text: "render it", attachments: [] });
  append("mine", T, "status", { status: "running" });
  bash("mine", T + 1_000, `cd ${shared} && node render.mjs`);
  ownCalls.forEach((command, i) => bash("mine", T + 2_000 + i * 200, command));
  append("mine", T + 10_000, "status", { status: "idle" });
  const listed = {
    own: join(work, "mine/out/own.png"),
    ownAlsoTheirs: join(work, "mine/out/also-indexed.png"),
    theirFolder: join(work, "theirs/shot.png"),
    theirWrite: join(shared, "theirs-wrote.png"),
    realName: join(shared, "second-name.png"),
    dataVolume: `/System/Volumes/Data${join(shared, "second-name.png")}`,
    tie: join(shared, "tie.png"),
  };
  const files = Object.values(listed).filter((p) => !secondNameOnly || p !== listed.realName);
  const made = { settledAt: T + 10_000, files: [...files, ...extra.map((x) => x.path)].map((path) => ({ path, size: 3 })), totalFiles: files.length + 2 };
  const madeSeq = append("mine", T + 10_000, "files_made", made, encodePayload(JSON.stringify(made), 0));
  const card = {
    settledAt: T + 10_000, startedAfterSeq: null, totalFiles: 3,
    files: [listed.own, listed.theirFolder, listed.tie].map((path) => ({ path, kind: "image", size: 3, change: "made" })),
  };
  const cardSeq = append("mine", T + 10_001, "turn_deliverables", card);
  // The other session indexed this one of mine too (a Read it attached): mine still, by its own folder.
  append("theirs", T + 9_500, "user_message", { text: "look", attachments: [{ path: listed.ownAlsoTheirs }] });
  // A later turn of mine attached the two files only mine indexed, so the turn's rows are not their last.
  if (!lastRows) append("mine", T + 20_000, "user_message", { text: "again", attachments: [{ path: listed.theirFolder }, { path: storedForm(listed.dataVolume) }] });
  for (const { path, mtime } of [listed.own, listed.theirFolder].map((path) => ({ path, mtime: T + 5_000 })).concat(extra)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "png");
    utimesSync(path, mtime / 1000, mtime / 1000);
  }
  return { listed, madeSeq, cardSeq };
}

const payload = (seq: number): Any => parsePayload((db.prepare("SELECT payload_json FROM session_events WHERE seq = ?").get(seq) as { payload_json: StoredPayload }).payload_json);
const rowsOf = (seq: number) => (db.prepare("SELECT path FROM artifacts WHERE seq = ? ORDER BY path").all(seq) as { path: string }[]).map((r) => r.path);
const dump = () => ({
  events: db.prepare("SELECT seq, session_id, ts, type, typeof(payload_json) AS t, hex(payload_json) AS h FROM session_events ORDER BY seq").all(),
  artifacts: db.prepare("SELECT * FROM artifacts ORDER BY id").all(),
});
const found = async () => { const out = []; for await (const t of wrongTurnFiles(db, { home, groups: ALL })) out.push(t); return out; };

beforeEach(() => {
  databasePath = join(tempDir("realm-library-sweep-"), "realm.db");
  db = openDatabase(databasePath);
  settings = new SettingsStore(db);
  artifacts = new ArtifactsStore(db, settings);
  home = realpathSync(tempDir("realm-library-sweep-home-"));
  work = realpathSync(tempDir("realm-library-sweep-work-"));
});

describe("the #1271 Library sweep", () => {
  it("finds only the files that are clearly another session's, and leaves its own and the ties alone", async () => {
    const { listed, madeSeq } = seed();
    const turns = await found();
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ seq: madeSeq, sessionId: "mine", settledAt: T + 10_000 });
    expect(turns[0]!.files).toEqual(expect.arrayContaining([
      { path: listed.theirFolder, group: "otherFolder" },
      { path: listed.theirWrite, group: "indexedElsewhere" },
      { path: listed.dataVolume, group: "dataVolume" },
    ]));
    // THE mutants: classing a file the turn keeps (indexed elsewhere too, but in its own folder), or
    // a tie, which the rules drop but nothing proves is another session's.
    expect(turns[0]!.files).toHaveLength(3);
  });

  it("leaves a file under a folder the turn shares with a peer, and still finds one under the peer's own folder", async () => {
    // Both sessions run in one checkout: its files are ties, whoever's turn ran alongside.
    const { madeSeq: seq } = seed({ theirsCwd: join(work, "mine") });
    const peerOnly = join(work, "theirs-space/shot.png");
    mkdirSync(dirname(peerOnly), { recursive: true });
    writeFileSync(peerOnly, "png");
    utimesSync(peerOnly, (T + 5_000) / 1000, (T + 5_000) / 1000);
    const made = payload(seq);
    db.prepare("UPDATE session_events SET payload_json = ? WHERE seq = ?")
      .run(JSON.stringify({ ...made, files: [...made.files, { path: peerOnly, size: 3 }] }), seq);
    const files = (await found()).flatMap((t) => t.files);
    expect(files).toContainEqual({ path: peerOnly, group: "otherFolder" });
    expect(files.map((f) => f.path)).not.toContain(join(work, "mine/out/own.png"));
    expect(files.filter((f) => f.group === "otherFolder")).toHaveLength(1);
  });

  it("leaves the files under a peer's folder that holds the turn's own, ties and its own cwd's files alike", async () => {
    // The other session ran in the folder above this one's checkout, as a space linked to a parent folder.
    const { listed, madeSeq } = seed({ theirsCwd: work });
    // THE mutants: no filter on the peer's folders, or one that drops only a folder equal to the turn's.
    expect(await runLibrarySweep({ db, settings, home })).toMatchObject({ files: 1, groups: { otherFolder: 0, dataVolume: 1 } });
    expect(payload(madeSeq).files.map((f: Any) => f.path)).toEqual(Object.values(listed).filter((p) => p !== listed.dataVolume));
  });

  it("leaves the files under the home of a peer started there", async () => {
    const inHome = join(home, "Desktop/shot.png");
    const { madeSeq } = seed({ theirsCwd: home, extra: [{ path: inHome, mtime: T + 5_000 }] });
    // THE mutant: a peer folder dropped only when it holds the turn's own, so the whole home is the peer's.
    expect((await found()).flatMap((t) => t.files).map((f) => f.path)).not.toContain(inHome);
    expect(payload(madeSeq).files.map((f: Any) => f.path)).toContain(inHome);
  });

  it("weighs a file listed only by its second name like any other path", async () => {
    const { listed, madeSeq } = seed({ secondNameOnly: true });
    // Under the other session's checkout, and named only by its second name: it still goes, as that.
    const theirs = `/System/Volumes/Data${join(work, "theirs/other.png")}`;
    const made = payload(madeSeq);
    db.prepare("UPDATE session_events SET payload_json = ? WHERE seq = ?")
      .run(JSON.stringify({ ...made, files: [...made.files, { path: theirs, size: 3 }] }), madeSeq);
    const files = (await found()).flatMap((t) => t.files);
    expect(files).toContainEqual({ path: theirs, group: "otherFolder" });
    // A tie listed only by its second name stays: THE mutant takes every second name out by its name.
    expect(files.map((f) => f.path)).not.toContain(listed.dataVolume);
    await runLibrarySweep({ db, settings, home });
    expect(payload(madeSeq).files.map((f: Any) => f.path)).toContain(listed.dataVolume);
  });

  it("keeps a file its own turn's Bash named, though another session indexed it", async () => {
    const theirWrite = join(work, "shared/theirs-wrote.png");
    // The second name of a file stays a second name, named or not.
    seed({ ownCalls: [`screencapture -x ${theirWrite}`, `open ${join(work, "shared/second-name.png")}`] });
    const result = await runLibrarySweep({ db, settings, home, groups: ALL });
    expect(result).toMatchObject({ files: 2, namedByOwnCall: 1, groups: { indexedElsewhere: 0, otherFolder: 1, dataVolume: 1 } });
  });

  it("takes a second name out on the first run, though another session listed the file and the turn named it", async () => {
    // The other session's turn listed the file too, and loses its row to the sweep: a second run no
    // longer sees it indexed elsewhere, so the second name has to be gone after the first.
    const secondName = join(work, "shared/second-name.png");
    const { listed, madeSeq } = seed({ ownCalls: [`open ${secondName}`], theirsMade: [secondName] });
    const first = await runLibrarySweep({ db, settings, home, groups: ALL });
    expect(payload(madeSeq).files.map((f: Any) => f.path)).not.toContain(listed.dataVolume);
    expect(first).toMatchObject({ groups: { dataVolume: 1 } });
    db.prepare("DELETE FROM settings WHERE key = ?").run(LIBRARY_SWEEP_KEY);
    expect(await found()).toEqual([]);
  });

  it("keeps a file its own turn wrote into another session's folder", async () => {
    const theirFolder = join(work, "theirs/shot.png");
    seed({ ownCalls: [`screencapture "${theirFolder}"`] });
    const files = (await found()).flatMap((t) => t.files);
    expect(files.map((f) => f.path)).not.toContain(theirFolder);
    expect(files).toHaveLength(2);
  });

  describe("a file changed while the turn wrote into its folder", () => {
    // Each file below the other session was writing at its mtime, so the ownership rules give it away.
    const swept = async (opts: Parameters<typeof seed>[0], mtimeOf?: (path: string) => Promise<number | null>) => {
      seed(opts);
      const kept: Any[] = [];
      const files = [];
      for await (const t of wrongTurnFiles(db, { home, groups: ALL, mtimeOf, onKept: (f, why) => kept.push({ ...f, why }) })) files.push(...t.files);
      return { kept, files };
    };

    it("stays when a script of the turn wrote it into its default output folder, the turn's cwd", async () => {
      const path = join(work, "mine/renders/a.png");
      const { kept, files } = await swept({ ownCalls: ["python3 tools/render.py"], extra: [{ path, mtime: T + 5_000, theirsWrote: true }] });
      expect(kept).toEqual([{ path, group: "indexedElsewhere", why: "folderWrite" }]);
      expect(files.map((f) => f.path)).not.toContain(path);
    });

    it("stays when the turn rendered by a pattern into its folder", async () => {
      const path = join(work, "frames/f0001.png");
      const { kept } = await swept({ ownCalls: [`ffmpeg -i in.mp4 '${join(work, "frames")}/f%04d.png'`], extra: [{ path, mtime: T + 5_000, theirsWrote: true }] });
      expect(kept).toEqual([{ path, group: "indexedElsewhere", why: "folderWrite" }]);
    });

    it("stays when a loop over a variable wrote it into another session's folder, and goes when it changed outside the turn", async () => {
      const loop = join(work, "theirs/loop");
      const inTurn = join(loop, "shot-2.png");
      const late = join(loop, "late.png");
      const early = join(loop, "early.png");
      const { kept, files } = await swept({
        ownCalls: [`D=${loop}; for i in 1 2; do screencapture -x "$D/shot-$i.png"; done`],
        extra: [{ path: inTurn, mtime: T + 5_000 }, { path: late, mtime: T + 60_000 }, { path: early, mtime: T - 60_000, theirsWrote: true }],
      });
      expect(kept).toEqual([{ path: inTurn, group: "otherFolder", why: "folderWrite" }]);
      expect(files).toContainEqual(expect.objectContaining({ path: late, group: "otherFolder" }));
      expect(files).toContainEqual(expect.objectContaining({ path: early, group: "indexedElsewhere" }));
      // A folder beside the one the loop named is not its: the other session's own screenshot still goes.
      expect(files).toContainEqual({ path: join(work, "theirs/shot.png"), group: "otherFolder" });
    });

    it("goes when the turn ran no call that could write", async () => {
      const path = join(work, "mine/renders/a.png");
      seed({ extra: [{ path, mtime: T + 5_000, theirsWrote: true }] });
      // Only the turn's one Bash, as a look: the cwd is no longer a folder it wrote in.
      db.prepare("UPDATE session_events SET payload_json = ? WHERE session_id = 'mine' AND type = 'tool_call'")
        .run(JSON.stringify({ toolUseId: `t${T + 1_000}`, name: "Bash", input: { command: "ls" }, parentToolUseId: null }));
      expect((await found()).flatMap((t) => t.files)).toContainEqual({ path, group: "indexedElsewhere" });
    });

    it("reads mtimes through the one it is given", async () => {
      const loop = join(work, "theirs/loop");
      const late = join(loop, "late.png");
      const { kept } = await swept(
        { ownCalls: [`D=${loop}; for i in 1 2; do screencapture -x "$D/shot-$i.png"; done`], extra: [{ path: late, mtime: T + 60_000 }] },
        async (path) => (path === late ? T + 5_000 : null),
      );
      expect(kept).toEqual([{ path: late, group: "otherFolder", why: "folderWrite" }]);
    });

    it("reads the mtime at the path the turn listed, not its stored form", async () => {
      // On Linux `/tmp` is not `/private/tmp`: only the listed form is on disk there.
      const loop = `/tmp/${basename(work)}`;
      const listed = `${loop}/shot-1.png`;
      try {
        const { kept } = await swept(
          { ownCalls: [`D=${loop}; for i in 1 2; do screencapture -x "$D/shot-$i.png"; done`], extra: [{ path: listed, mtime: T + 5_000, theirsWrote: true }] },
          async (path) => (path === listed ? T + 5_000 : null),
        );
        expect(kept).toEqual([{ path: listed, group: "indexedElsewhere", why: "folderWrite" }]);
      } finally {
        rmSync(loop, { recursive: true, force: true });
      }
    });

    it("gives the ownership rules the mtime at the listed path too", async () => {
      // Its own call wrote it while it ran, so the rules give it to the turn: never a candidate at all.
      const theirs = `/tmp/${basename(work)}-theirs`;
      const listed = `${theirs}/mine-shot.png`;
      try {
        const { kept, files } = await swept(
          { theirsCwd: theirs, ownCalls: [`screencapture -x ${listed}`], extra: [{ path: listed, mtime: T + 2_050 }] },
          async (path) => (path === listed ? T + 2_050 : null),
        );
        expect(kept).toEqual([]);
        expect(files.map((f) => f.path)).not.toContain(listed);
      } finally {
        rmSync(theirs, { recursive: true, force: true });
      }
    });

    it("gives the ownership rules the mtimes it is given too", async () => {
      const read: string[] = [];
      await swept({}, async (path) => { read.push(path); return null; });
      expect(read).toContain(join(work, "mine/out/own.png"));
    });

    it("takes nothing from a cwd that is the home", async () => {
      const path = join(home, "renders/a.png");
      seed({ ownCalls: ["python3 tools/render.py"], extra: [{ path, mtime: T + 5_000, theirsWrote: true }] });
      db.prepare("UPDATE environments SET path = ? WHERE id = 'env-mine'").run(home);
      expect((await found()).flatMap((t) => t.files)).toContainEqual(expect.objectContaining({ path, group: "indexedElsewhere" }));
    });

    it("counts them apart from the files the turn named", async () => {
      const path = join(work, "mine/renders/a.png");
      const theirWrite = join(work, "shared/theirs-wrote.png");
      // Named and, on disk, in a folder the turn's render ran in too: counted once, as named.
      seed({ ownCalls: [`screencapture -x ${theirWrite}`], extra: [{ path, mtime: T + 5_000, theirsWrote: true }, { path: theirWrite, mtime: T + 5_000 }] });
      expect(await runLibrarySweep({ db, settings, home, groups: ALL })).toMatchObject({ files: 2, namedByOwnCall: 1, folderWrite: 1 });
    });
  });

  it("takes out only the groups it is given: the Data volume's second names alone touch nothing else", async () => {
    const { listed, madeSeq } = seed();
    const before = dump();
    const result = await runLibrarySweep({ db, settings, home, groups: ["dataVolume"] });
    expect(result).toMatchObject({ turns: 1, files: 1, events: 1, madeRows: 1, deliverableRows: 0, groups: { indexedElsewhere: 0, otherFolder: 0, dataVolume: 1 } });
    expect(payload(madeSeq).files.map((f: Any) => f.path)).toEqual(Object.values(listed).filter((p) => p !== listed.dataVolume));
    const after = dump();
    // Its deliverables card, which does not list the second name, and every other row stay as they were.
    expect(after.events.filter((e: Any, i) => e.h !== (before.events[i] as Any).h).map((e: Any) => e.seq)).toEqual([madeSeq]);
    expect((before.artifacts as Any[]).filter((r) => !(after.artifacts as Any[]).some((a) => a.id === r.id)).map((r) => r.path)).toEqual([listed.dataVolume]);
    expect(settings.get(LIBRARY_SWEEP_KEY)).toMatchObject({ removed: ["dataVolume"] });
  });

  it("leaves the files another session indexed alone unless told to take them", async () => {
    const { listed, madeSeq } = seed();
    expect(await runLibrarySweep({ db, settings, home })).toMatchObject({ files: 2, groups: { indexedElsewhere: 0, otherFolder: 1, dataVolume: 1 } });
    expect(payload(madeSeq).files.map((f: Any) => f.path)).toContain(listed.theirWrite);
    expect(settings.get(LIBRARY_SWEEP_KEY)).toMatchObject({ removed: ["otherFolder", "dataVolume"] });
  });

  it("counts only the tool calls since the session's last turn settled", async () => {
    // Named in the turn before: that says nothing about this one.
    const theirWrite = join(work, "shared/theirs-wrote.png");
    seed({ earlierCalls: [`screencapture -x ${theirWrite}`] });
    expect((await found()).flatMap((t) => t.files)).toContainEqual({ path: theirWrite, group: "indexedElsewhere" });
  });

  it("reads a turn's events past the first page", async () => {
    // The other session's Write comes after more events than one page holds.
    const { listed } = seed({ filler: 1200 });
    expect((await found())[0]!.files).toContainEqual({ path: listed.theirWrite, group: "indexedElsewhere" });
  });

  it("finds a turn stored past the first span of events it looks through", async () => {
    const { madeSeq } = seed({ filler: 5200 });
    expect(madeSeq).toBeGreaterThan(5000);
    expect((await found()).map((t) => t.seq)).toEqual([madeSeq]);
  });

  it("keeps a wrong row that is its file's last in the Library, and counts it", async () => {
    const { listed, madeSeq, cardSeq } = seed({ lastRows: true });
    const before = dump();
    const result = await runLibrarySweep({ db, settings, home, groups: ALL });
    expect(result).toMatchObject({ files: 3, madeRows: 2, deliverableRows: 1, keptLastRow: 1 });
    // Out of the turn's lists all the same.
    expect(payload(madeSeq).files.map((f: Any) => f.path)).toEqual([listed.own, listed.ownAlsoTheirs, listed.realName, listed.tie]);
    expect(payload(cardSeq).files.map((f: Any) => f.path)).toEqual([listed.own, listed.tie]);
    // THE mutant: deleting every wrong row, so a file the Library held only here could no longer be found.
    // The second name's row goes: its real name's row still finds the file.
    expect(rowsOf(madeSeq)).toEqual([listed.ownAlsoTheirs, listed.own, listed.realName, listed.theirFolder, listed.tie].sort());
    // One row each is enough: the card's second row of the file in the other checkout still goes.
    expect(rowsOf(cardSeq)).toEqual([listed.own, listed.tie].sort());
    undoLibrarySweep(db, settings);
    expect(dump()).toEqual(before);
  });

  it("takes them out of the turn's files, its deliverables card and the Library, and never off the disk", async () => {
    const { listed, madeSeq, cardSeq } = seed();
    const result = await runLibrarySweep({ db, settings, home, groups: ALL });
    expect(result).toMatchObject({ turns: 1, files: 3, events: 2, madeRows: 3, deliverableRows: 1, groups: { indexedElsewhere: 1, otherFolder: 1, dataVolume: 1 } });
    expect(payload(madeSeq)).toEqual({ settledAt: T + 10_000, files: [listed.own, listed.ownAlsoTheirs, listed.realName, listed.tie].map((path) => ({ path, size: 3 })), totalFiles: 6 });
    expect(payload(cardSeq)).toMatchObject({ totalFiles: 2, files: [{ path: listed.own }, { path: listed.tie }] });
    expect(rowsOf(madeSeq)).toEqual([listed.ownAlsoTheirs, listed.own, listed.realName, listed.tie].sort());
    expect(rowsOf(cardSeq)).toEqual([listed.own, listed.tie].sort());
    // The other session's own row for the file it wrote stays.
    expect((db.prepare("SELECT COUNT(*) AS n FROM artifacts WHERE session_id = 'theirs' AND path = ?").get(listed.theirWrite) as { n: number }).n).toBe(1);
    expect(existsSync(listed.own) && existsSync(listed.theirFolder)).toBe(true);
    expect(settings.get(LIBRARY_SWEEP_KEY)).toMatchObject({ files: 3 });
  });

  it("undoes exactly, and runs once per home", async () => {
    seed();
    const before = dump();
    await runLibrarySweep({ db, settings, home, groups: ALL });
    expect(dump()).not.toEqual(before);
    // THE mutant: no key guard, so every boot replays the whole history again.
    expect(await runLibrarySweep({ db, settings, home, groups: ALL })).toBeNull();
    expect(undoLibrarySweep(db, settings)).toEqual({ events: 2, rows: 4 });
    expect(dump()).toEqual(before);
    expect(db.prepare("SELECT COUNT(*) AS n FROM library_sweep_events").get()).toEqual({ n: 0 });
    expect(await runLibrarySweep({ db, settings, home, groups: ALL })).toBeNull();
  });

  it("finds nothing more on a second run, and keeps the first backup when a cut-short run is resumed", async () => {
    const { madeSeq } = seed();
    const original = db.prepare("SELECT hex(payload_json) AS h FROM session_events WHERE seq = ?").get(madeSeq);
    await runLibrarySweep({ db, settings, home, groups: ALL });
    db.prepare("DELETE FROM settings WHERE key = ?").run(LIBRARY_SWEEP_KEY);
    const after = dump();
    expect(await runLibrarySweep({ db, settings, home, groups: ALL })).toMatchObject({ turns: 0, files: 0, events: 0 });
    expect(dump()).toEqual(after);
    expect(db.prepare("SELECT hex(payload_json) AS h FROM library_sweep_events WHERE seq = ?").get(madeSeq)).toEqual(original);
  });

  it("takes a turn's rows out before its payloads, so a run that dies in between finds the turn again", async () => {
    const { madeSeq } = seed();
    const before = dump();
    const [turn] = await found();
    let breaths = 0;
    // The app dies right before the payloads are written: their rows are gone, the turn still lists them.
    await expect(removeWrongFiles(db, turn!, async () => { if (++breaths === 2) throw new Error("quit"); })).rejects.toThrow("quit");
    expect(payload(madeSeq).files).toHaveLength(7);
    expect(rowsOf(madeSeq)).toHaveLength(4);
    expect(await runLibrarySweep({ db, settings, home, groups: ALL })).toMatchObject({ turns: 1, files: 3, events: 2 });
    expect(payload(madeSeq).files).toHaveLength(4);
    undoLibrarySweep(db, settings);
    expect(dump()).toEqual(before);
  });

  it("takes a turn's rows out a few hundred at a time, with a turn for the event loop between", async () => {
    seed();
    const paths = Array.from({ length: 1200 }, (_, i) => join(work, `theirs/many/${i}.png`));
    const made = { settledAt: T + 30_000, files: paths.map((path) => ({ path, size: 3 })), totalFiles: paths.length };
    const seq = Number(db.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES ('mine', ?, 'files_made', ?)").run(T + 30_000, JSON.stringify(made)).lastInsertRowid);
    artifacts.index("mine", seq, T + 30_000, "files_made", made);
    let breaths = 0;
    const done = await removeWrongFiles(db, { seq, sessionId: "mine", settledAt: T + 30_000, cards: [], files: paths.map((path) => ({ path, group: "otherFolder" })) }, async () => { breaths++; });
    expect(done).toEqual({ events: 1, madeRows: 1200, deliverableRows: 0 });
    // Three batches, then the payload.
    expect(breaths).toBe(4);
    expect(payload(seq).files).toEqual([]);
  });

  it.each([500, 1204])("resumes after shutdown with %i rows committed and restores the original data", async (committed) => {
    const paths = Array.from({ length: 1200 }, (_, i) => join(work, `theirs/many/${i}.png`));
    seed({ extra: paths.map((path) => ({ path, mtime: T + 5000 })), theirsMade: paths });
    const before = dump();
    createSweepBackups(db);
    const backupRows = () => db.prepare("SELECT COUNT(*) AS n FROM library_sweep_artifacts").get()?.n;
    expect(await runLibrarySweep({ db, settings, home, groups: ALL, stopped: () => backupRows() === committed })).toBeNull();

    db.close();
    db = openDatabase(databasePath);
    settings = new SettingsStore(db);
    expect(backupRows()).toBe(committed);
    expect(settings.has(LIBRARY_SWEEP_KEY)).toBe(false);
    expect(dump().events).toEqual(before.events);
    expect(dump().artifacts).toHaveLength(before.artifacts.length - committed);

    expect(await runLibrarySweep({ db, settings, home, groups: ALL })).toMatchObject({ turns: 1, events: 2 });
    expect(dump().artifacts).toHaveLength(before.artifacts.length - 1204);
    expect(await runLibrarySweep({ db, settings, home, groups: ALL })).toBeNull();
    expect(undoLibrarySweep(db, settings)).toEqual({ events: 2, rows: 1204 });
    expect(dump()).toEqual(before);
    expect(backupRows()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM library_sweep_events").get()).toEqual({ n: 0 });
    db.close();
  });

  it("stops when the app closes, without setting the key", async () => {
    seed();
    expect(await runLibrarySweep({ db, settings, home, groups: ALL, stopped: () => true })).toBeNull();
    expect(settings.has(LIBRARY_SWEEP_KEY)).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'library_sweep_events'").get()).toEqual({ n: 0 });
  });

  it("reads a path in the form the rows store it", () => {
    expect(storedForm("/System/Volumes/Data/Users/x/a.png")).toBe("/Users/x/a.png");
    expect(storedForm("/tmp/run/a.png")).toBe("/private/tmp/run/a.png");
    expect(storedForm("/var/folders/a.png")).toBe("/private/var/folders/a.png");
    expect(storedForm("/variants/a.png")).toBe("/variants/a.png");
  });
});
