import { setImmediate as nextTick } from "node:timers/promises";
import { expandHome, type SessionEvent } from "@realm/contracts";
import type { Db } from "../db/database";
import { encodePayload, parsePayload, type StoredPayload } from "../store/event-payload";
import type { SettingsStore } from "../store/settings";
import { canonicalRealPath, keepOwnMedia, MTIME_SLACK_MS, mtimeOnDisk, paced, turnSearchRoots, turnsReach, type MtimeOf, type Reach, type TurnReach } from "./turn-media";

/**
 * The one-time sweep of #1271: before #1263, a turn's `files_made` (and the deliverables card and
 * Library rows built from it) could list files another session made. This takes back out only the
 * files that are clearly another session's, and leaves every file whose owner is a tie alone.
 *
 * Each stored `files_made` turn is replayed through today's ownership rules (`keepOwnMedia`): its
 * window and events from its session's `status` events, the folders it named whether or not they are
 * still on disk, and every turn of another session that overlapped it. Of the files the rules would
 * not give this turn, it removes the ones that are also:
 *  - `indexedElsewhere`: in another session's Library rows, under the same path;
 *  - `otherFolder`: under the cwd or space folder of a session whose turn ran alongside, unless that
 *    folder is this turn's own, holds it, or is the home or above it (a tie there);
 *  - `dataVolume`: listed under `/System/Volumes/Data`, a second name for a path the turn also lists.
 *
 * It removes them from the event's payload, from the same turn's `turn_deliverables`, and from the
 * Library, after saving the payload and the rows as they were (`undoLibrarySweep` puts them back). A
 * file whose only Library rows are this turn's keeps one of them, so every file stays findable. A file
 * of the first two groups stays, whoever else indexed it or owns its folder, when the turn may well have
 * made it: one of the turn's own tool calls named it (a Bash `screencapture X`, a Write), or it was
 * changed while the turn ran and a call of the turn that could write ran in or named its folder or one
 * above it (a script's default output folder, a render by pattern, a loop over a variable). Only the
 * groups in `groups` are taken out, so each can be shipped or held on its own. It only reads the disk:
 * no file is moved or deleted. It reads the database a page at a time and gives the event loop a turn
 * every few milliseconds. Once per home, behind `LIBRARY_SWEEP_KEY`; a run cut short runs again, and
 * finds nothing more in the turns it already did.
 */

export const LIBRARY_SWEEP_KEY = "artifacts.turnFilesSweep";

export type WrongGroup = "indexedElsewhere" | "otherFolder" | "dataVolume";
/** The groups a run takes out unless told otherwise. Not `indexedElsewhere`: in a hand-read sample of a
 *  real home, 7 of 30 were the turn's own, copied or rendered into a folder it wrote in and changed again
 *  since, which the mtime cannot show. */
export const LIBRARY_SWEEP_GROUPS: readonly WrongGroup[] = ["otherFolder", "dataVolume"];
/** Why a file of a group the rules would take out stays: its turn named it, or wrote into its folder. */
export type KeptWhy = "namedByOwnCall" | "folderWrite";
/** A file the sweep takes out of a turn, by path as stored; `keptRow` is the id of the turn's Library
 *  row it leaves, when that row is the file's last. */
export type WrongFile = { path: string; group: WrongGroup; keptRow?: string };
/** One `files_made` event, the same turn's `turn_deliverables` events, and the files the sweep takes out. */
export type WrongTurn = { seq: number; sessionId: string; settledAt: number; cards: number[]; files: WrongFile[] };

const DATA_VOLUME = "/System/Volumes/Data";
const onDataVolume = (path: string) => path.startsWith(DATA_VOLUME + "/");
const LIVE: ReadonlySet<unknown> = new Set(["running", "waiting_permission"]);
/** As `turnsAlongside`: the most events of one turn that are read. */
const TURN_EVENTS_MAX = 5000;
/** How long after this turn settled another session's events still count toward its reach. */
const AFTER_SETTLE_MS = 5000;
/** Rows read per page of a scan, and events looked through per query of a scan by type, which no index
 *  serves (a page of one rare type could otherwise read most of the table in one call). Each is one
 *  synchronous read: on a home of long tool output, 500 rows or 5,000 events held the server 100–180 ms. */
const PAGE = 125;
const SPAN = 1250;

/** `path` as the stored rows write it: off the Data volume, and `/tmp` and `/var` under `/private`.
 *  A folder gone from disk no longer resolves to that form by itself. */
export function storedForm(path: string): string {
  const p = onDataVolume(path) ? path.slice(DATA_VOLUME.length) : path;
  return /^\/(?:tmp|var)(?:\/|$)/.test(p) ? `/private${p}` : p;
}

const within = (path: string, dir: string) => path === dir || path.startsWith(dir === "/" ? "/" : `${dir}/`);

const storedTurn = (t: TurnReach): TurnReach => ({
  own: t.own.map(storedForm),
  said: t.said.map((s) => ({ ...s, dir: storedForm(s.dir) })),
  named: t.named.map(storedForm),
  files: t.files.map(storedForm),
  writes: t.writes.map((w) => ({ ...w, files: w.files.map(storedForm), dirs: w.dirs.map(storedForm) })),
});

type Session = { id: string; cwd: string | null; spaceFolder: string | null };
type Turn = { sessionId: string; start: number; afterSeq: number; settle: number };

/** Every row of `sql`, a page at a time: it takes `args`, then the key to start after, then a limit. */
async function* paged<R>(db: Db, sql: string, key: (r: R) => number, breathe: () => Promise<void>, args: unknown[] = [], start = 0): AsyncGenerator<R> {
  const page = db.prepare(sql);
  for (let after = start; ;) {
    await breathe();
    const rows = page.all(...(args as never[]), after, PAGE) as R[];
    for (const r of rows) {
      yield r;
      await breathe();
    }
    if (rows.length < PAGE) return;
    after = key(rows.at(-1)!);
  }
}

/** Every event of `type`, oldest first, `SPAN` events looked through per query. */
async function* ofType<R>(db: Db, type: string, columns: string, breathe: () => Promise<void>): AsyncGenerator<R> {
  const last = (db.prepare("SELECT MAX(seq) AS seq FROM session_events").get() as { seq: number | null }).seq ?? 0;
  const span = db.prepare(`SELECT ${columns} FROM session_events WHERE seq > ? AND seq <= ? AND type = ? ORDER BY seq`);
  for (let after = 0; after < last; after += SPAN) {
    await breathe();
    for (const r of span.all(after, after + SPAN, type) as R[]) {
      yield r;
      await breathe();
    }
  }
}

/** The forms a tool call's input may write `path` in, each as it reads inside JSON. */
function namesOf(path: string, home: string): string[] {
  const p = storedForm(path);
  const forms = new Set([path, p, p.replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, "")]);
  for (const f of [...forms]) if (within(f, home)) forms.add(`~${f.slice(home.length)}`);
  return [...forms].map((f) => JSON.stringify(f).slice(1, -1));
}

/**
 * Every stored `files_made` turn with files the sweep would take out, oldest first. Reads only: the
 * database and, for the ownership rules, the paths and mtimes on disk. Yields to the event loop after
 * each turn, and stops when `stopped` says so.
 */
export async function* wrongTurnFiles(
  db: Db,
  { home, stopped = () => false, onKept, groups = LIBRARY_SWEEP_GROUPS, mtimeOf = mtimeOnDisk }:
  { home: string; stopped?: () => boolean; onKept?: (file: WrongFile, why: KeptWhy) => void; groups?: readonly WrongGroup[]; mtimeOf?: MtimeOf },
): AsyncGenerator<WrongTurn> {
  const breathe = paced();
  const sessions = new Map<string, Session>();
  for (const r of db.prepare(`SELECT s.id, e.path AS cwd, sp.folder_path AS space_folder FROM sessions s
    LEFT JOIN environments e ON e.id = s.environment_id LEFT JOIN spaces sp ON sp.id = s.space_id`).all() as { id: string; cwd: string | null; space_folder: string | null }[]) {
    sessions.set(r.id, { id: r.id, cwd: r.cwd, spaceFolder: r.space_folder });
  }

  // Each session's turns from its status events, and every quiet status (the last one before a turn
  // began is where another session's reach is read from, as `turnsAlongside` does).
  const turns: Turn[] = [];
  const turnsOf = new Map<string, Turn[]>();
  const quietOf = new Map<string, { ts: number; seq: number }[]>();
  const open = new Map<string, { ts: number; afterSeq: number }>();
  type Status = { seq: number; session_id: string; ts: number; payload_json: StoredPayload };
  for await (const r of ofType<Status>(db, "status", "seq, session_id, ts, payload_json", breathe)) {
    if (stopped()) return;
    const live = LIVE.has((parsePayload(r.payload_json) as { status?: unknown } | undefined)?.status);
    const quiet = quietOf.get(r.session_id) ?? quietOf.set(r.session_id, []).get(r.session_id)!;
    const began = open.get(r.session_id);
    if (live && !began) open.set(r.session_id, { ts: r.ts, afterSeq: quiet.at(-1)?.seq ?? 0 });
    if (!live && began) {
      const turn = { sessionId: r.session_id, start: began.ts, afterSeq: began.afterSeq, settle: r.ts };
      turns.push(turn);
      (turnsOf.get(r.session_id) ?? turnsOf.set(r.session_id, []).get(r.session_id)!).push(turn);
      open.delete(r.session_id);
    }
    if (!live) quiet.push({ ts: r.ts, seq: r.seq });
  }

  // Which sessions index each path in the Library, by its stored form, as the sweep began; and the
  // Library rows each path has now, which the sweep keeps up to date as it takes rows out.
  const indexedBy = new Map<string, Set<string>>();
  const rowsAt = new Map<string, Set<string>>();
  type Row = { k: number; id: string; session_id: string; path: string };
  for await (const r of paged<Row>(db, "SELECT rowid AS k, id, session_id, path FROM artifacts WHERE rowid > ? ORDER BY rowid LIMIT ?", (r) => r.k, breathe)) {
    if (stopped()) return;
    const path = storedForm(r.path);
    (indexedBy.get(path) ?? indexedBy.set(path, new Set()).get(path)!).add(r.session_id);
    (rowsAt.get(path) ?? rowsAt.set(path, new Set()).get(path)!).add(r.id);
  }

  // Each turn's deliverables cards, by session and settle time.
  const cardsOf = new Map<string, number[]>();
  type Card = { seq: number; session_id: string; payload_json: StoredPayload };
  for await (const r of ofType<Card>(db, "turn_deliverables", "seq, session_id, payload_json", breathe)) {
    if (stopped()) return;
    const settledAt = (parsePayload(r.payload_json) as { settledAt?: unknown } | undefined)?.settledAt;
    if (typeof settledAt !== "number") continue;
    const key = `${r.session_id}:${settledAt}`;
    (cardsOf.get(key) ?? cardsOf.set(key, []).get(key)!).push(r.seq);
  }

  // A session's events after `afterSeq` stamped up to `until`. Filtering on the stamp in SQL would scan
  // the rest of a long session in one call; events are appended in time order, so a whole page stamped
  // past `until` ends it.
  type Event = { seq: number; type: string; ts: number; payload_json: StoredPayload };
  const events = async (sessionId: string, afterSeq: number, until: number): Promise<SessionEvent[]> => {
    const out: SessionEvent[] = [];
    let late = 0;
    for await (const e of paged<Event>(db, "SELECT seq, type, ts, payload_json FROM session_events WHERE session_id = ? AND seq > ? ORDER BY seq LIMIT ?", (e) => e.seq, breathe, [sessionId], afterSeq)) {
      if (e.ts > until) {
        if (++late === PAGE) break;
        continue;
      }
      late = 0;
      out.push({ type: e.type, ts: e.ts, payload: parsePayload(e.payload_json) ?? {} } as SessionEvent);
      if (out.length === TURN_EVENTS_MAX) break;
    }
    return out;
  };
  // The inputs of a session's tool calls stamped in (`since`, `until`]. Turns come in order, so each
  // read starts where the session's last one stopped short of a call stamped past its turn.
  type Call = { seq: number; ts: number; payload_json: StoredPayload };
  const callsFrom = new Map<string, number>();
  const callInputs = async (sessionId: string, since: number, until: number): Promise<string[]> => {
    const out: string[] = [];
    let read = callsFrom.get(sessionId) ?? 0;
    let firstLate: number | undefined;
    let late = 0;
    for await (const c of paged<Call>(db, "SELECT seq, ts, payload_json FROM session_events WHERE session_id = ? AND type = 'tool_call' AND seq > ? ORDER BY seq LIMIT ?",
      (c) => c.seq, breathe, [sessionId], read)) {
      read = c.seq;
      if (c.ts > until) {
        firstLate ??= c.seq;
        if (++late === PAGE) break;
        continue;
      }
      late = 0;
      if (c.ts > since) out.push(JSON.stringify((parsePayload(c.payload_json) as { input?: unknown } | undefined)?.input ?? null));
    }
    callsFrom.set(sessionId, firstLate === undefined ? read : firstLate - 1);
    return out;
  };
  const settledBefore = new Map<string, number>();

  const lastQuietBefore = (sessionId: string, ts: number) => {
    let seq = 0;
    for (const q of quietOf.get(sessionId) ?? []) if (q.ts < ts && q.seq > seq) seq = q.seq;
    return seq;
  };

  type Made = { seq: number; session_id: string; payload_json: StoredPayload };
  for await (const { seq, session_id: sessionId, payload_json: stored } of ofType<Made>(db, "files_made", "seq, session_id, payload_json", breathe)) {
    if (stopped()) return;
    await nextTick();
    const s = sessions.get(sessionId);
    const payload = parsePayload(stored) as { settledAt?: unknown; files?: unknown } | undefined;
    if (!s || typeof payload?.settledAt !== "number" || !Array.isArray(payload.files)) continue;
    const settledAt = payload.settledAt;
    const since = settledBefore.get(s.id) ?? -Infinity;
    settledBefore.set(s.id, settledAt);
    const listed = (payload.files as { path?: unknown; size?: unknown }[])
      .filter((f): f is { path: string; size: number } => typeof f?.path === "string" && f.path !== "")
      .map((f) => ({ stored: f.path, path: storedForm(f.path), size: typeof f.size === "number" ? f.size : 0 }));
    if (listed.length === 0) continue;
    const listedByRealName = new Set(listed.filter((f) => !onDataVolume(f.stored)).map((f) => f.path));

    const own = turnsOf.get(s.id) ?? [];
    const turn = own.find((t) => t.settle === settledAt) ?? own.filter((t) => t.settle <= settledAt).at(-1);
    const startedAt = turn?.start ?? settledAt;
    const turnEvents = await events(s.id, turn?.afterSeq ?? 0, settledAt);
    const roots = (await turnSearchRoots({ cwd: s.cwd, spaceFolder: s.spaceFolder, events: turnEvents, home, existing: false }))
      .map((r) => ({ ...r, path: storedForm(r.path) }));
    const { turns: [mine] } = await turnsReach([{ cwd: s.cwd, spaceFolder: s.spaceFolder, events: turnEvents }], home);

    const folderOf = async (f: string) => storedForm(await canonicalRealPath(expandHome(f, home)));
    // A peer in this turn's own checkout or space folder, or in one above it, is a tie there, not proof
    // of another owner; so is a peer in the home or above it, whose folder holds everyone's files.
    const ownFolders = await Promise.all([s.cwd, s.spaceFolder].flatMap((f) => (f ? [f] : [])).map(folderOf));
    const sharedFolder = (d: string) => within(storedForm(home), d) || ownFolders.some((own) => within(own, d));
    let alongside: Promise<{ reach: Reach; folders: string[] }> | undefined;
    const others = () => alongside ??= (async () => {
      const ids = new Set(turns.filter((t) => t.sessionId !== s.id && t.start <= settledAt && t.settle >= startedAt - MTIME_SLACK_MS).map((t) => t.sessionId));
      const peers = [...ids].flatMap((id) => sessions.get(id) ?? []);
      const peerTurns = [];
      for (const o of peers) {
        peerTurns.push({ cwd: o.cwd, spaceFolder: o.spaceFolder, events: await events(o.id, lastQuietBefore(o.id, startedAt), settledAt + AFTER_SETTLE_MS) });
      }
      const reach = await turnsReach(peerTurns, home);
      const folders = (await Promise.all(peers.flatMap((o) => [o.cwd, o.spaceFolder].flatMap((f) => (f ? [f] : []))).map(folderOf)))
        .filter((d) => !sharedFolder(d));
      return { reach: { turns: reach.turns.map(storedTurn), printed: reach.printed.map(storedForm) }, folders };
    })();

    let calls: Promise<string[]> | undefined;
    const named = async (path: string) => {
      const inputs = await (calls ??= callInputs(s.id, since, settledAt));
      const names = namesOf(path, home);
      return inputs.some((input) => names.some((n) => input.includes(n)));
    };

    // Where the turn's calls that could write ran or pointed: its cwd, unless that is the home or above
    // it, and every folder they named (`turnsReach` already drops the home and above).
    const ownTurn = storedTurn(mine!);
    const cwd = s.cwd ? await folderOf(s.cwd) : null;
    const wroteIn = ownTurn.writes.length === 0 ? [] : [
      ...(cwd && !within(storedForm(home), cwd) ? [cwd] : []),
      ...ownTurn.writes.flatMap((w) => w.dirs),
    ];
    // Mtimes are read at the path as listed: the stored form's `/private/tmp` is only macOS's.
    const listedAt = new Map(listed.map((f) => [f.path, f.stored]));
    const mtimeAt = (path: string) => mtimeOf(listedAt.get(path) ?? path);
    const wroteInFolder = async (path: string) => {
      if (!wroteIn.some((d) => within(path, d))) return false;
      const mtime = await mtimeAt(path);
      return mtime !== null && mtime >= startedAt - MTIME_SLACK_MS && mtime <= settledAt + MTIME_SLACK_MS;
    };

    const kept = new Set((await keepOwnMedia(listed, roots, ownTurn, async () => (await others()).reach, mtimeAt)).map((f) => f.path));
    const wrong: WrongFile[] = [];
    const seen = new Set<string>();
    for (const f of listed) {
      if (kept.has(f.path) || seen.has(f.stored)) continue;
      seen.add(f.stored);
      // Once the turn's calls are read every await below is already settled, and each file is a search
      // through all their inputs.
      await breathe();
      const { folders } = await others();
      // A second name the turn also lists by its real name goes whoever else indexed the file: once this
      // run takes out the other session's row, a later run would find it under `dataVolume` anyway. A
      // file listed only by its second name is weighed like any other.
      const group: WrongGroup | null = onDataVolume(f.stored) && listedByRealName.has(f.path) ? "dataVolume"
        : [...indexedBy.get(f.path) ?? []].some((id) => id !== s.id) ? "indexedElsewhere"
        : folders.some((d) => within(f.path, d)) ? "otherFolder"
        : null;
      if (!group || !groups.includes(group)) continue;
      const why: KeptWhy | null = group === "dataVolume" ? null
        : await named(f.stored) ? "namedByOwnCall"
        : await wroteInFolder(f.path) ? "folderWrite"
        : null;
      if (why) onKept?.({ path: f.stored, group }, why);
      else wrong.push({ path: f.stored, group });
    }
    if (wrong.length === 0) continue;
    const cards = cardsOf.get(`${s.id}:${settledAt}`) ?? [];
    for (const w of wrong) {
      const rows = rowsAt.get(storedForm(w.path));
      const mine = [seq, ...cards].map((at) => `${s.id}:${at}:${w.path}`).filter((id) => rows?.has(id));
      for (const id of mine) rows!.delete(id);
      if (rows?.size === 0 && mine.length > 0) {
        w.keptRow = mine[0];
        rows.add(mine[0]!);
      }
    }
    yield { seq, sessionId: s.id, settledAt, cards, files: wrong };
  }
}

/**
 * What the sweep took away, kept so it can be put back exactly: each event's payload as it was stored
 * (text or compressed, so no type on the column), and each Library row as it stood. No foreign keys, so
 * a backup outlives a session deleted after it, and an undo skips that session. Made here rather than
 * by a migration: the sweep ships on the 3.0.x line too, where a migration would take the position 3.1
 * gives another one.
 */
export function createSweepBackups(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS library_sweep_events (seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL, payload_json NOT NULL);
    CREATE TABLE IF NOT EXISTS library_sweep_artifacts (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL,
      path TEXT NOT NULL, name TEXT NOT NULL, ext TEXT NOT NULL, ts INTEGER NOT NULL);
  `);
}

/** Library rows deleted per transaction: a turn can list thousands of files, and deleting all of their
 *  rows in one held a synthetic home's server 190 ms. */
const ROWS_PER_COMMIT = 500;

function inTransaction<T>(db: Db, work: () => T): T {
  db.exec("BEGIN");
  try {
    const out = work();
    db.exec("COMMIT");
    return out;
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

type Listing = { seq: number; stored: StoredPayload; payload: { files: { path?: unknown }[]; totalFiles?: number }; files: unknown[]; removed: string[] };

/**
 * Takes `turn`'s wrong files out of the Library but for each `keptRow`, then out of its `files_made` and
 * the same turn's `turn_deliverables`, saving each row and payload first. The rows go a few hundred per
 * transaction with a turn for the event loop between, and the payloads last, in one: a run cut short
 * before them finds the turn again. Returns how many event payloads changed and how many Library rows
 * went, the `files_made` ones and the deliverables' apart.
 */
export async function removeWrongFiles(
  db: Db, turn: WrongTurn, breathe = paced(), stopped = () => false,
): Promise<{ events: number; madeRows: number; deliverableRows: number } | null> {
  if (stopped()) return null;
  const gone = new Set(turn.files.map((f) => f.path));
  const kept = new Set(turn.files.flatMap((f) => f.keptRow ?? []));
  const at = db.prepare("SELECT seq, payload_json FROM session_events WHERE seq = ?");
  const listings = (): Listing[] => [turn.seq, ...turn.cards].flatMap((seq) => {
    const row = at.get(seq) as { seq: number; payload_json: StoredPayload } | undefined;
    const payload = row && parsePayload(row.payload_json) as Listing["payload"] | undefined;
    if (!row || !Array.isArray(payload?.files)) return [];
    const removed = payload.files.filter((f) => gone.has(f?.path as string)).map((f) => f.path as string);
    return removed.length === 0 ? [] : [{ seq, stored: row.payload_json, payload, files: payload.files.filter((f) => !gone.has(f?.path as string)), removed }];
  });
  const out = { events: 0, madeRows: 0, deliverableRows: 0 };
  createSweepBackups(db);
  const saveRow = db.prepare("INSERT OR IGNORE INTO library_sweep_artifacts SELECT id, session_id, seq, kind, path, name, ext, ts FROM artifacts WHERE id = ?");
  const deleteRow = db.prepare("DELETE FROM artifacts WHERE id = ?");
  const ids = listings().flatMap(({ seq, removed }) => [...new Set(removed)].map((path) => ({ id: `${turn.sessionId}:${seq}:${path}`, made: seq === turn.seq })))
    .filter(({ id }) => !kept.has(id));
  for (let i = 0; i < ids.length; i += ROWS_PER_COMMIT) {
    await breathe();
    if (stopped()) return null;
    inTransaction(db, () => {
      for (const { id, made } of ids.slice(i, i + ROWS_PER_COMMIT)) {
        saveRow.run(id);
        const rows = Number(deleteRow.run(id).changes);
        if (made) out.madeRows += rows; else out.deliverableRows += rows;
      }
    });
  }
  await breathe();
  if (stopped()) return null;
  const saveEvent = db.prepare("INSERT OR IGNORE INTO library_sweep_events (seq, session_id, payload_json) VALUES (?, ?, ?)");
  const setEvent = db.prepare("UPDATE session_events SET payload_json = ? WHERE seq = ?");
  inTransaction(db, () => {
    for (const { seq, stored, payload, files, removed } of listings()) {
      saveEvent.run(seq, turn.sessionId, stored);
      const totalFiles = Math.max(files.length, (typeof payload.totalFiles === "number" ? payload.totalFiles : payload.files.length) - removed.length);
      setEvent.run(encodePayload(JSON.stringify({ ...payload, files, totalFiles })), seq);
      out.events++;
    }
  });
  return out;
}

/** `keptLastRow` counts the wrong rows left because each was its file's last Library row; `namedByOwnCall`
 *  and `folderWrite` the files left in a turn because its own tool calls named them, or wrote into their
 *  folder while they changed. */
export type LibrarySweepResult = {
  turns: number; files: number; events: number; madeRows: number; deliverableRows: number; keptLastRow: number;
  namedByOwnCall: number; folderWrite: number; groups: Record<WrongGroup, number>; ms: number;
};

/** The sweep, once per home: finds and removes turn by turn, and sets the key only once it finished. */
export async function runLibrarySweep(
  { db, settings, home, stopped = () => false, now = Date.now, groups = LIBRARY_SWEEP_GROUPS, mtimeOf }:
  { db: Db; settings: SettingsStore; home: string; stopped?: () => boolean; now?: () => number; groups?: readonly WrongGroup[]; mtimeOf?: MtimeOf },
): Promise<LibrarySweepResult | null> {
  if (stopped() || settings.has(LIBRARY_SWEEP_KEY)) return null;
  const began = now();
  const result: LibrarySweepResult = {
    turns: 0, files: 0, events: 0, madeRows: 0, deliverableRows: 0, keptLastRow: 0, namedByOwnCall: 0, folderWrite: 0,
    groups: { indexedElsewhere: 0, otherFolder: 0, dataVolume: 0 }, ms: 0,
  };
  for await (const turn of wrongTurnFiles(db, { home, stopped, groups, mtimeOf, onKept: (_, why) => result[why]++ })) {
    const done = await removeWrongFiles(db, turn, undefined, stopped);
    if (!done) return null;
    result.turns++;
    result.files += turn.files.length;
    result.events += done.events;
    result.madeRows += done.madeRows;
    result.deliverableRows += done.deliverableRows;
    for (const f of turn.files) {
      result.groups[f.group]++;
      if (f.keptRow) result.keptLastRow++;
    }
  }
  if (stopped()) return null;
  result.ms = now() - began;
  settings.set(LIBRARY_SWEEP_KEY, { doneAt: now(), removed: groups, ...result });
  return result;
}

/** Puts back every payload and Library row the sweep saved, and leaves the key set so it does not run
 *  again. Rows of a session deleted since are skipped. */
export function undoLibrarySweep(db: Db, settings: SettingsStore, now = Date.now): { events: number; rows: number } {
  createSweepBackups(db);
  return inTransaction(db, () => {
    const events = Number(db.prepare(`UPDATE session_events SET payload_json = (SELECT b.payload_json FROM library_sweep_events b WHERE b.seq = session_events.seq)
      WHERE seq IN (SELECT seq FROM library_sweep_events)`).run().changes);
    const rows = Number(db.prepare(`INSERT OR REPLACE INTO artifacts (id, session_id, seq, kind, path, name, ext, ts)
      SELECT id, session_id, seq, kind, path, name, ext, ts FROM library_sweep_artifacts WHERE session_id IN (SELECT id FROM sessions)`).run().changes);
    db.exec("DELETE FROM library_sweep_events; DELETE FROM library_sweep_artifacts;");
    settings.set(LIBRARY_SWEEP_KEY, { ...(settings.get(LIBRARY_SWEEP_KEY) as object | null), undoneAt: now() });
    return { events, rows };
  });
}
