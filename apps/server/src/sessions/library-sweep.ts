import { setImmediate as nextTick } from "node:timers/promises";
import { expandHome, type SessionEvent } from "@realm/contracts";
import type { Db } from "../db/database";
import { encodePayload, parsePayload, type StoredPayload } from "../store/event-payload";
import type { SettingsStore } from "../store/settings";
import { canonicalRealPath, keepOwnMedia, MTIME_SLACK_MS, turnSearchRoots, turnsReach, type Reach, type TurnReach } from "./turn-media";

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
 *  - `otherFolder`: under the cwd or space folder of a session whose turn ran alongside;
 *  - `dataVolume`: listed under `/System/Volumes/Data`, a second name for a real path.
 *
 * It removes them from the event's payload, from the same turn's `turn_deliverables`, and from the
 * Library, after saving the payload and the rows as they were (`undoLibrarySweep` puts them back). It
 * only reads the disk: no file is moved or deleted. Once per home, behind `LIBRARY_SWEEP_KEY`; a run
 * cut short runs again, and finds nothing more in the turns it already did.
 */

export const LIBRARY_SWEEP_KEY = "artifacts.turnFilesSweep";

export type WrongGroup = "indexedElsewhere" | "otherFolder" | "dataVolume";
export type WrongFile = { path: string; group: WrongGroup };
/** One `files_made` event and the files of it the sweep takes out, by path as stored. */
export type WrongTurn = { seq: number; sessionId: string; settledAt: number; listed: number; files: WrongFile[] };

const DATA_VOLUME = "/System/Volumes/Data";
const LIVE: ReadonlySet<unknown> = new Set(["running", "waiting_permission"]);
/** As `turnsAlongside`: the most events of one turn that are read. */
const TURN_EVENTS_MAX = 5000;
/** How long after this turn settled another session's events still count toward its reach. */
const AFTER_SETTLE_MS = 5000;

/** `path` as the stored rows write it: off the Data volume, and `/tmp` and `/var` under `/private`.
 *  A folder gone from disk no longer resolves to that form by itself. */
export function storedForm(path: string): string {
  const p = path.startsWith(DATA_VOLUME + "/") ? path.slice(DATA_VOLUME.length) : path;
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

/**
 * Every stored `files_made` turn with files the sweep would take out, oldest first. Reads only: the
 * database and, for the ownership rules, the paths and mtimes on disk. Yields to the event loop after
 * each turn, and stops when `stopped` says so.
 */
export async function* wrongTurnFiles(db: Db, { home, stopped = () => false }: { home: string; stopped?: () => boolean }): AsyncGenerator<WrongTurn> {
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
  for (const r of db.prepare("SELECT seq, session_id, ts, payload_json FROM session_events WHERE type = 'status' ORDER BY seq").iterate() as Iterable<{ seq: number; session_id: string; ts: number; payload_json: StoredPayload }>) {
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

  // Which sessions index each path in the Library, by its stored form.
  const indexedBy = new Map<string, Set<string>>();
  for (const r of db.prepare("SELECT session_id, path FROM artifacts").iterate() as Iterable<{ session_id: string; path: string }>) {
    const path = storedForm(r.path);
    (indexedBy.get(path) ?? indexedBy.set(path, new Set()).get(path)!).add(r.session_id);
  }

  const eventsUpTo = db.prepare(`SELECT type, ts, payload_json FROM session_events
    WHERE session_id = ? AND seq > ? AND ts <= ? ORDER BY seq LIMIT ${TURN_EVENTS_MAX}`);
  const events = (sessionId: string, afterSeq: number, until: number): SessionEvent[] =>
    (eventsUpTo.all(sessionId, afterSeq, until) as { type: string; ts: number; payload_json: StoredPayload }[])
      .map((e) => ({ type: e.type, ts: e.ts, payload: parsePayload(e.payload_json) ?? {} }) as SessionEvent);
  const lastQuietBefore = (sessionId: string, ts: number) => {
    let seq = 0;
    for (const q of quietOf.get(sessionId) ?? []) if (q.ts < ts && q.seq > seq) seq = q.seq;
    return seq;
  };

  const made = db.prepare("SELECT seq, session_id FROM session_events WHERE type = 'files_made' ORDER BY seq").all() as { seq: number; session_id: string }[];
  const payloadAt = db.prepare("SELECT payload_json FROM session_events WHERE seq = ?");
  for (const { seq, session_id: sessionId } of made) {
    if (stopped()) return;
    await nextTick();
    const s = sessions.get(sessionId);
    const stored = (payloadAt.get(seq) as { payload_json: StoredPayload } | undefined)?.payload_json;
    const payload = parsePayload(stored) as { settledAt?: unknown; files?: unknown } | undefined;
    if (!s || typeof payload?.settledAt !== "number" || !Array.isArray(payload.files)) continue;
    const settledAt = payload.settledAt;
    const listed = (payload.files as { path?: unknown; size?: unknown }[])
      .filter((f): f is { path: string; size: number } => typeof f?.path === "string" && f.path !== "")
      .map((f) => ({ stored: f.path, path: storedForm(f.path), size: typeof f.size === "number" ? f.size : 0 }));
    if (listed.length === 0) continue;

    const own = turnsOf.get(s.id) ?? [];
    const turn = own.find((t) => t.settle === settledAt) ?? own.filter((t) => t.settle <= settledAt).at(-1);
    const startedAt = turn?.start ?? settledAt;
    const turnEvents = events(s.id, turn?.afterSeq ?? 0, settledAt);
    const roots = (await turnSearchRoots({ cwd: s.cwd, spaceFolder: s.spaceFolder, events: turnEvents, home, existing: false }))
      .map((r) => ({ ...r, path: storedForm(r.path) }));
    const { turns: [mine] } = await turnsReach([{ cwd: s.cwd, spaceFolder: s.spaceFolder, events: turnEvents }], home);

    let alongside: Promise<{ reach: Reach; folders: string[] }> | undefined;
    const others = () => alongside ??= (async () => {
      const ids = new Set(turns.filter((t) => t.sessionId !== s.id && t.start <= settledAt && t.settle >= startedAt - MTIME_SLACK_MS).map((t) => t.sessionId));
      const peers = [...ids].flatMap((id) => sessions.get(id) ?? []);
      const reach = await turnsReach(peers.map((o) => ({
        cwd: o.cwd, spaceFolder: o.spaceFolder, events: events(o.id, lastQuietBefore(o.id, startedAt), settledAt + AFTER_SETTLE_MS),
      })), home);
      const folders = await Promise.all(peers.flatMap((o) => [o.cwd, o.spaceFolder].flatMap((f) => (f ? [f] : [])))
        .map(async (f) => storedForm(await canonicalRealPath(expandHome(f, home)))));
      return { reach: { turns: reach.turns.map(storedTurn), printed: reach.printed.map(storedForm) }, folders };
    })();

    const kept = new Set((await keepOwnMedia(listed, roots, storedTurn(mine!), async () => (await others()).reach)).map((f) => f.path));
    const wrong: WrongFile[] = [];
    for (const f of listed) {
      if (kept.has(f.path) || wrong.some((w) => w.path === f.stored)) continue;
      const { folders } = await others();
      const group: WrongGroup | null = [...indexedBy.get(f.path) ?? []].some((id) => id !== s.id) ? "indexedElsewhere"
        : folders.some((d) => within(f.path, d)) ? "otherFolder"
        : f.stored.startsWith(DATA_VOLUME + "/") ? "dataVolume"
        : null;
      if (group) wrong.push({ path: f.stored, group });
    }
    if (wrong.length > 0) yield { seq, sessionId: s.id, settledAt, listed: listed.length, files: wrong };
  }
}

/**
 * Takes `turn`'s wrong files out of its `files_made`, out of the same turn's `turn_deliverables`, and
 * out of the Library, in one transaction, saving each payload and row first. Returns how many event
 * payloads changed and how many Library rows went, the `files_made` ones and the deliverables' apart.
 */
export function removeWrongFiles(db: Db, turn: WrongTurn): { events: number; madeRows: number; deliverableRows: number } {
  const gone = new Set(turn.files.map((f) => f.path));
  const deliverables = (db.prepare("SELECT seq, payload_json FROM session_events WHERE session_id = ? AND type = 'turn_deliverables'")
    .all(turn.sessionId) as { seq: number; payload_json: StoredPayload }[])
    .filter((r) => (parsePayload(r.payload_json) as { settledAt?: unknown } | undefined)?.settledAt === turn.settledAt);
  const made = db.prepare("SELECT seq, payload_json FROM session_events WHERE seq = ?").get(turn.seq) as { seq: number; payload_json: StoredPayload } | undefined;
  const out = { events: 0, madeRows: 0, deliverableRows: 0 };
  db.exec("BEGIN");
  try {
    for (const row of [...(made ? [made] : []), ...deliverables]) {
      const payload = parsePayload(row.payload_json) as { files?: { path?: unknown }[]; totalFiles?: number } | undefined;
      if (!Array.isArray(payload?.files)) continue;
      const files = payload.files.filter((f) => !gone.has(f?.path as string));
      const removed = payload.files.filter((f) => gone.has(f?.path as string)).map((f) => f.path as string);
      if (removed.length === 0) continue;
      db.prepare("INSERT OR IGNORE INTO library_sweep_events (seq, session_id, payload_json) VALUES (?, ?, ?)").run(row.seq, turn.sessionId, row.payload_json);
      const totalFiles = Math.max(files.length, (typeof payload.totalFiles === "number" ? payload.totalFiles : payload.files.length) - removed.length);
      db.prepare("UPDATE session_events SET payload_json = ? WHERE seq = ?").run(encodePayload(JSON.stringify({ ...payload, files, totalFiles })), row.seq);
      out.events++;
      for (const path of new Set(removed)) {
        const id = `${turn.sessionId}:${row.seq}:${path}`;
        db.prepare("INSERT OR IGNORE INTO library_sweep_artifacts SELECT id, session_id, seq, kind, path, name, ext, ts FROM artifacts WHERE id = ?").run(id);
        const rows = Number(db.prepare("DELETE FROM artifacts WHERE id = ?").run(id).changes);
        if (row.seq === turn.seq) out.madeRows += rows; else out.deliverableRows += rows;
      }
    }
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  return out;
}

export type LibrarySweepResult = {
  turns: number; files: number; events: number; madeRows: number; deliverableRows: number;
  groups: Record<WrongGroup, number>; ms: number;
};

/** The sweep, once per home: finds and removes turn by turn, and sets the key only once it finished. */
export async function runLibrarySweep(
  { db, settings, home, stopped = () => false, now = Date.now }: { db: Db; settings: SettingsStore; home: string; stopped?: () => boolean; now?: () => number },
): Promise<LibrarySweepResult | null> {
  if (stopped() || settings.has(LIBRARY_SWEEP_KEY)) return null;
  const began = now();
  const result: LibrarySweepResult = { turns: 0, files: 0, events: 0, madeRows: 0, deliverableRows: 0, groups: { indexedElsewhere: 0, otherFolder: 0, dataVolume: 0 }, ms: 0 };
  for await (const turn of wrongTurnFiles(db, { home, stopped })) {
    const done = removeWrongFiles(db, turn);
    result.turns++;
    result.files += turn.files.length;
    result.events += done.events;
    result.madeRows += done.madeRows;
    result.deliverableRows += done.deliverableRows;
    for (const f of turn.files) result.groups[f.group]++;
  }
  if (stopped()) return null;
  result.ms = now() - began;
  settings.set(LIBRARY_SWEEP_KEY, { doneAt: now(), ...result });
  return result;
}

/** Puts back every payload and Library row the sweep saved, and leaves the key set so it does not run
 *  again. Rows of a session deleted since are skipped. */
export function undoLibrarySweep(db: Db, settings: SettingsStore, now = Date.now): { events: number; rows: number } {
  db.exec("BEGIN");
  try {
    const events = Number(db.prepare(`UPDATE session_events SET payload_json = (SELECT b.payload_json FROM library_sweep_events b WHERE b.seq = session_events.seq)
      WHERE seq IN (SELECT seq FROM library_sweep_events)`).run().changes);
    const rows = Number(db.prepare(`INSERT OR REPLACE INTO artifacts (id, session_id, seq, kind, path, name, ext, ts)
      SELECT id, session_id, seq, kind, path, name, ext, ts FROM library_sweep_artifacts WHERE session_id IN (SELECT id FROM sessions)`).run().changes);
    db.exec("DELETE FROM library_sweep_events; DELETE FROM library_sweep_artifacts;");
    settings.set(LIBRARY_SWEEP_KEY, { ...(settings.get(LIBRARY_SWEEP_KEY) as object | null), undoneAt: now() });
    db.exec("COMMIT");
    return { events, rows };
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}
