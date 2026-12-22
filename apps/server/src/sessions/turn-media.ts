import { realpathSync } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import { directoriesNamedIn, expandHome, isPlayablePath, type SessionEvent } from "@realm/contracts";
import { HIDDEN_DIRS } from "../documents/paths";

/**
 * Finding the pictures and movies a turn left on disk, for `files_made`.
 *
 * No agent writes an image with a write tool. A picture is the side effect of a shell command, a
 * render script or the clipboard saved through osascript, and it often lands in a folder that is not
 * the session's checkout (the deck that prompted this was made by a Realm-space session into the
 * Versed space's folder). So the turn's settle looks: at the session's cwd, its space's folder, and
 * every directory the turn's tool calls and replies named, for media modified while the turn ran.
 *
 * Bounded everywhere, because it runs on every settle of a turn that called a tool: shallow walks,
 * a cap on entries and on time, and a floor under which a root is refused outright (the Realm space
 * has an environment at `/`).
 */

/** How deep the walk goes under the session's own folders, and under a folder the turn only named. */
export const OWN_ROOT_DEPTH = 4;
export const NAMED_ROOT_DEPTH = 3;
/** Directory entries one sweep reads in total, across every root, and how long it may take. */
export const SWEEP_MAX_ENTRIES = 20_000;
export const SWEEP_DEADLINE_MS = 1_500;
/** Slack on both ends of the turn's window: a file's mtime and the event's ts come off different clocks
 *  (the filesystem's and the server's), and a render that finishes as the settle lands is still the turn's. */
export const MTIME_SLACK_MS = 2_000;

/** Folders a fetch or a build fills, on top of the file picker's own list. */
export const TURN_OUTPUT_SKIP_DIRS: ReadonlySet<string> = new Set([...HIDDEN_DIRS, "Pods", "DerivedData", "build"]);

/** `own` marks the session's cwd and space folder, as against a folder the turn only named. */
export type SweepRoot = { path: string; depth: number; own?: boolean };

/** The Data volume's own name for every path on it. `realpath` keeps it as given, so a folder named
 *  through it would never match the same folder named the short way. */
const DATA_VOLUME = "/System/Volumes/Data";

/** `path` without the Data volume's prefix: `/System/Volumes/Data/private/tmp` is `/private/tmp`. */
function canonicalPath(path: string): string {
  if (path === DATA_VOLUME) return sep;
  return path.startsWith(DATA_VOLUME + sep) ? path.slice(DATA_VOLUME.length) : path;
}

const realSync = (path: string) => { try { return canonicalPath(realpathSync(path)); } catch { return resolve(path); } };
let systemTemp: string | undefined;
/** Folders every process on the Mac writes into, none of them any one session's. */
function sharedFolders(home: string): string[] {
  systemTemp ??= realSync(tmpdir());
  const h = realSync(home);
  return [h, join(h, "Library"), DATA_VOLUME, "/private/tmp", "/private/var/tmp", "/private/var/folders", systemTemp];
}

const within = (path: string, dir: string) => path === dir || path.startsWith(dir === sep ? sep : dir + sep);

/** True for a folder the sweep must never walk: the disk, the home and its Library, the shared temp
 *  folders, and every folder above one of them (`/private`, `/System/Volumes`). Checked on the resolved
 *  path. A folder INSIDE a temp folder is the turn's own business and may be walked. */
export function isRefusedRoot(path: string, home: string): boolean {
  if (path.split(sep).filter(Boolean).length < 2) return true;
  return sharedFolders(home).some((shared) => within(shared, path));
}

/** Every folder a turn's events name: tool inputs, replies and, with `results`, what its tools printed
 *  (a `mktemp -d` shows its folder only there). Relative ones are taken against `cwd`. */
function foldersNamed(events: readonly SessionEvent[], { cwd, home, results }: { cwd: string | null; home: string; results: boolean }): string[] {
  const out: string[] = [];
  for (const e of events) {
    const text = e.type === "tool_call" ? JSON.stringify(e.payload.input ?? null)
      : e.type === "assistant_text" ? e.payload.text
        : e.type === "tool_result" && results ? (typeof e.payload.content === "string" ? e.payload.content : JSON.stringify(e.payload.content ?? null))
          : null;
    if (!text) continue;
    for (const dir of directoriesNamedIn(text)) {
      const expanded = expandHome(dir, home);
      if (isAbsolute(expanded)) out.push(resolve(expanded));
      else if (cwd) out.push(resolve(cwd, expanded));
    }
  }
  return out;
}

/** `path` resolved through symlinks (`/tmp` is `/private/tmp`) and off the Data volume's name; as
 *  given when it does not exist. */
export async function canonicalRealPath(path: string): Promise<string> {
  return canonicalPath(await realpath(path).catch(() => resolve(path)));
}

/**
 * The folders the turn could have left files in: its cwd and its space's folder (`own`), then every
 * directory its tool calls and replies named. Resolved, refused where they must be, and existing.
 *
 * `events` are the turn's own: every `tool_call`'s input (as JSON, which covers a Bash `command`, a
 * `cd X`, a `D=~/x` and a `cwd` field alike) and every `assistant_text` is read for directories. A
 * relative one is taken against the cwd. Ancestors come first, so a folder already covered by one
 * above it is read once (see `sweepTurnMedia`).
 */
export async function turnSearchRoots(
  { cwd, spaceFolder, events, home }: { cwd: string | null; spaceFolder: string | null; events: readonly SessionEvent[]; home: string },
): Promise<SweepRoot[]> {
  const wanted = new Map<string, SweepRoot>();
  const add = async (raw: string, depth: number, own: boolean) => {
    const path = await canonicalRealPath(raw);
    const seen = wanted.get(path);
    wanted.set(path, { path, depth: Math.max(seen?.depth ?? 0, depth), own: own || (seen?.own ?? false) });
  };
  for (const folder of [cwd, spaceFolder]) if (folder) await add(expandHome(folder, home), OWN_ROOT_DEPTH, true);
  for (const dir of foldersNamed(events, { cwd, home, results: false })) await add(dir, NAMED_ROOT_DEPTH, false);
  const out: SweepRoot[] = [];
  for (const root of [...wanted.values()].sort((a, b) => a.path.length - b.path.length)) {
    if (isRefusedRoot(root.path, home)) continue;
    const s = await stat(root.path).catch(() => null);
    if (s?.isDirectory()) out.push(root);
  }
  return out;
}

export type OtherTurn = { cwd: string | null; spaceFolder: string | null; events: readonly SessionEvent[] };

/** What other sessions' turns could have written to: their cwd, their space's folder and every folder
 *  their turn named, printed or replied with. The disk and the home themselves say nothing about whose a file is. */
export async function otherTurnsReach(turns: readonly OtherTurn[], home: string): Promise<string[]> {
  const reach = new Set<string>();
  const h = realSync(home);
  for (const turn of turns) {
    const named = foldersNamed(turn.events, { cwd: turn.cwd, home, results: true });
    for (const raw of [turn.cwd, turn.spaceFolder, ...named]) {
      if (!raw) continue;
      const path = await canonicalRealPath(expandHome(raw, home));
      if (!within(h, path)) reach.add(path);
    }
  }
  return [...reach];
}

/**
 * Media the sweep found that this turn may call its own. A file under the turn's own cwd or space
 * folder is kept. One it reached only through a folder it NAMED is kept only when no other session's
 * turn alongside it (`otherTurnsReach`) named a folder holding it as closely: a turn that named the
 * screenshots' own folder made them, not one that listed a parent. A tie is dropped, since two sessions
 * in one folder cannot tell their renders apart and a missing card is better than another space's pictures.
 */
export function keepOwnMedia(files: readonly MadeFile[], roots: readonly SweepRoot[], reach: readonly string[]): MadeFile[] {
  const closest = (path: string, dirs: readonly string[]) =>
    Math.max(-1, ...dirs.filter((dir) => within(path, dir)).map((dir) => dir.length));
  const own = roots.filter((r) => r.own).map((r) => r.path);
  const named = roots.filter((r) => !r.own).map((r) => r.path);
  return files.filter((f) => closest(f.path, own) >= 0 || closest(f.path, named) > closest(f.path, reach));
}

export type MadeFile = { path: string; size: number };

/**
 * Media files under `roots` whose mtime falls inside `[from, to]` (with MTIME_SLACK_MS either side),
 * newest first, at most `max` of them; `total` is how many there were.
 *
 * Never follows a directory symlink (`lstat`), never enters a hidden folder or one a build fills, and
 * reads each directory once however many roots reach it. Stops early, keeping what it found, when the
 * entry or time budget runs out.
 */
export async function sweepTurnMedia(
  roots: readonly SweepRoot[],
  { from, to, max, now = Date.now }: { from: number; to: number; max: number; now?: () => number },
): Promise<{ files: MadeFile[]; total: number }> {
  const lo = from - MTIME_SLACK_MS;
  const hi = to + MTIME_SLACK_MS;
  const deadline = now() + SWEEP_DEADLINE_MS;
  const seen = new Set<string>();
  const found = new Map<string, { size: number; mtime: number }>();
  let entries = 0;
  const spent = () => entries >= SWEEP_MAX_ENTRIES || now() > deadline;

  const walk = async (dir: string, depthLeft: number): Promise<void> => {
    if (seen.has(dir) || spent()) return;
    seen.add(dir);
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (spent()) return;
      entries++;
      if (name.startsWith(".") || TURN_OUTPUT_SKIP_DIRS.has(name)) continue;
      const path = join(dir, name);
      const s = await lstat(path).catch(() => null);
      if (!s) continue;
      if (s.isDirectory()) { if (depthLeft > 0) await walk(path, depthLeft - 1); continue; }
      if (!s.isFile() || !isPlayablePath(name)) continue;
      if (s.mtimeMs >= lo && s.mtimeMs <= hi) found.set(path, { size: s.size, mtime: s.mtimeMs });
    }
  };
  for (const root of roots) await walk(root.path, root.depth);

  const files = [...found].sort(([, a], [, b]) => b.mtime - a.mtime)
    .slice(0, max).map(([path, f]) => ({ path, size: f.size }));
  return { files, total: found.size };
}
