import { realpathSync } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import {
  bareToolName, directoriesNamedIn, EDIT_TOOL_NAMES, expandHome, filesNamedIn, isPlayablePath, READ_TOOL_NAMES, REALM_TOOL_CLASSES,
  SHELL_TOOL_NAMES, shellCommandOf, type SessionEvent,
} from "@realm/contracts";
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
  return [h, join(h, "Library"), DATA_VOLUME, "/private/tmp", "/private/var/tmp", "/var/tmp", "/private/var/folders", systemTemp];
}

const within = (path: string, dir: string) => path === dir || path.startsWith(dir === sep ? sep : dir + sep);

/** True for a folder the sweep must never walk: the disk, the home and its Library, the shared temp
 *  folders, and every folder above one of them (`/private`, `/System/Volumes`). Checked on the resolved
 *  path. A folder INSIDE a temp folder is the turn's own business and may be walked. */
export function isRefusedRoot(path: string, home: string): boolean {
  if (path.split(sep).filter(Boolean).length < 2) return true;
  return sharedFolders(home).some((shared) => within(shared, path));
}

/** `path` with `~` expanded and taken against `cwd`; null when it is relative and there is no cwd. */
function absolute(path: string, cwd: string | null, home: string): string | null {
  const expanded = expandHome(path, home);
  if (isAbsolute(expanded)) return resolve(expanded);
  return cwd ? resolve(cwd, expanded) : null;
}

/** Every folder a turn's events name, deduped: `input` from its tool inputs and replies, `output` from
 *  what its tools printed (a `mktemp -d` shows its folder only there). Relative ones are taken against `cwd`. */
function foldersNamed(events: readonly SessionEvent[], cwd: string | null, home: string): { input: Set<string>; output: Set<string> } {
  const input = new Set<string>();
  const output = new Set<string>();
  for (const e of events) {
    const text = e.type === "tool_call" ? JSON.stringify(e.payload.input ?? null)
      : e.type === "assistant_text" ? e.payload.text
        : e.type === "tool_result" ? (typeof e.payload.content === "string" ? e.payload.content : JSON.stringify(e.payload.content ?? null))
          : null;
    if (!text) continue;
    const into = e.type === "tool_result" ? output : input;
    for (const dir of directoriesNamedIn(text)) {
      const path = absolute(dir, cwd, home);
      if (path) into.add(path);
    }
  }
  return { input, output };
}

/** `path` resolved through symlinks (`/tmp` is `/private/tmp`) and off the Data volume's name; as
 *  given when it does not exist. */
export async function canonicalRealPath(path: string): Promise<string> {
  return canonicalPath(await realpath(path).catch(() => resolve(path)));
}

/** How many `realpath` calls run at once when resolving many paths. */
const REALPATH_CONCURRENCY = 16;

/** `canonicalRealPath` of each path, keyed by the path as given. */
async function canonicalRealPaths(paths: Iterable<string>): Promise<Map<string, string>> {
  const todo = [...new Set(paths)];
  const out = new Map<string, string>();
  const worker = async () => {
    for (let path = todo.pop(); path !== undefined; path = todo.pop()) out.set(path, await canonicalRealPath(path));
  };
  await Promise.all(Array.from({ length: Math.min(REALPATH_CONCURRENCY, todo.length) }, worker));
  return out;
}

/** Every file a turn's tool inputs name, absolute but not yet resolved. */
function filesNamed(events: readonly SessionEvent[], cwd: string | null, home: string): string[] {
  const named: string[] = [];
  for (const e of events) {
    if (e.type !== "tool_call") continue;
    for (const file of filesNamedIn(JSON.stringify(e.payload.input ?? null))) {
      const path = absolute(file, cwd, home);
      if (path) named.push(path);
    }
  }
  return named;
}

/** Every file a turn's own tool inputs name (`screencapture -x /tmp/x/1.png`), resolved. */
export async function filesNamedBy(events: readonly SessionEvent[], { cwd, home }: { cwd: string | null; home: string }): Promise<Set<string>> {
  return new Set((await canonicalRealPaths(filesNamed(events, cwd, home))).values());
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
  for (const dir of foldersNamed(events, cwd, home).input) await add(dir, NAMED_ROOT_DEPTH, false);
  const out: SweepRoot[] = [];
  for (const root of [...wanted.values()].sort((a, b) => a.path.length - b.path.length)) {
    if (isRefusedRoot(root.path, home)) continue;
    const s = await stat(root.path).catch(() => null);
    if (s?.isDirectory()) out.push(root);
  }
  return out;
}

export type OtherTurn = { cwd: string | null; spaceFolder: string | null; events: readonly SessionEvent[] };

/** When one tool call that could have written a file ran (`to` is Infinity while it is still running),
 *  whether it was a git checkout, and whether it was a tool Realm cannot say writes or not. */
export type WriteSpan = { from: number; to: number; checkout: boolean; unknown: boolean };

/** ACP's kinds for a call that writes, and for one that only looks: what an agent whose tool names are
 *  sentences says instead. */
const WRITE_KINDS: ReadonlySet<string> = new Set(["edit", "execute", "move"]);
const LOOK_KINDS: ReadonlySet<string> = new Set(["read", "search", "think", "fetch", "switch_mode"]);

/** Codex's image tool, which saves the picture it draws. */
const IMAGE_TOOL = "image_generation";

/** Tools outside Realm's own that only look, on top of `READ_TOOL_NAMES`. */
const LOOK_TOOL_NAMES: ReadonlySet<string> = new Set(["WebSearch", "WebFetch", "TodoWrite", "ToolSearch"]);

/** Realm's own tools that can leave a file on disk, by the name its gateway lists them under: a saved
 *  simulator screenshot, a download, a memory file, a command typed into a terminal, and a click in a
 *  Mac app or Realm's own window (Save, Export, the pane's Screenshot button). The browser and computer
 *  screenshots only hand the picture to the model. */
const REALM_FILE_WRITERS: ReadonlySet<string> = new Set([
  "realm-simulator__simulator_screenshot", "realm-browser__browser_download", "realm-memory__memory_save",
  "realm-memory__memory_write_file", "realm-terminal__terminal_write", "realm-computer__computer_act",
  "realm-computer__computer_do", "realm-app__app_act",
]);

/** A Realm tool's gateway name inside the name an engine reports: Claude's
 *  `mcp__realm__realm-browser__browser_download`, Codex's `realm.realm-browser__browser_download`. */
const REALM_TOOL = /(?:^|__|\.)(realm-[\w-]+__\w+)$/;

/**
 * What a tool call can do to a file on disk: write one, only look, or something Realm cannot say (a
 * tool from another MCP server, a sub-agent, an ACP call of kind `other`). `kind` is ACP's word for
 * the call.
 */
export function toolEffect(name: string, kind: string | undefined, input: unknown): "writes" | "looks" | "unknown" {
  const realm = REALM_TOOL.exec(name)?.[1];
  if (realm !== undefined) {
    if (realm === "realm-simulator__simulator_screenshot") return (input as { save?: unknown } | null)?.save === true ? "writes" : "looks";
    if (REALM_FILE_WRITERS.has(realm)) return "writes";
    return realm in REALM_TOOL_CLASSES ? "looks" : "unknown";
  }
  if (kind) return WRITE_KINDS.has(kind) ? "writes" : LOOK_KINDS.has(kind) ? "looks" : "unknown";
  const tool = bareToolName(name);
  if (EDIT_TOOL_NAMES.has(tool) || SHELL_TOOL_NAMES.has(tool) || tool === IMAGE_TOOL) return "writes";
  return READ_TOOL_NAMES.has(tool) || LOOK_TOOL_NAMES.has(tool) ? "looks" : "unknown";
}

/** A git command, in command position, that puts tracked files in the working tree. `git merge-base`,
 *  `git stash list`, `git restore --staged` and an `echo git pull` change nothing on disk. */
const CHECKOUT = /(?:^|[;&|(\n]|\b(?:then|do))\s*git\s+(?:(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|--[\w-]+)\s+)*(?:worktree\s+add|checkout|switch|clone|pull|merge|rebase|cherry-pick|reset\s+--hard|restore(?![^;&|\n]*--staged)|stash(?!\s+(?:list|show|drop|clear)))(?![\w-])|\bgh\s+pr\s+checkout\b/;

/**
 * The calls in `events` that wrote a file or might have (every call `toolEffect` does not say only
 * looks), as spans, errored or not. A call reported again under the same id (Codex's image tool, once
 * as it starts and once with its path) runs from the first. For the turn being settled (`own`) only a
 * call with its result in counts, since one without has not shown when it stopped. For a turn
 * alongside (`peer`) one still running counts from its start: wrongly giving a peer a file only leaves
 * it off a card, where wrongly taking it puts it on the wrong one.
 */
export function writeSpans(events: readonly SessionEvent[], whose: "own" | "peer"): WriteSpan[] {
  const open = new Map<string, Omit<WriteSpan, "to">>();
  const spans: WriteSpan[] = [];
  for (const e of events) {
    if (e.type === "tool_call") {
      const effect = toolEffect(e.payload.name, e.payload.kind, e.payload.input);
      if (effect === "looks" || open.has(e.payload.toolUseId)) continue;
      const shell = SHELL_TOOL_NAMES.has(bareToolName(e.payload.name)) || e.payload.kind === "execute";
      open.set(e.payload.toolUseId, { from: e.ts, checkout: shell && CHECKOUT.test(shellCommandOf(e.payload.input)), unknown: effect === "unknown" });
    } else if (e.type === "tool_result") {
      const call = open.get(e.payload.toolUseId);
      if (!call) continue;
      open.delete(e.payload.toolUseId);
      spans.push({ ...call, to: e.ts });
    }
  }
  if (whose === "peer") for (const call of open.values()) spans.push({ ...call, to: Infinity });
  return spans;
}

/** One other session's turn: the folders it named (with its cwd and space folder), the files its tool
 *  inputs named, and its `peer` writes. */
export type TurnReach = { named: string[]; files: string[]; writes: WriteSpan[] };

/** What other sessions' turns could have written to: each turn's own `TurnReach`, and `printed`, the
 *  folders only their tools' output showed. */
export type Reach = { turns: TurnReach[]; printed: string[] };

/** The `Reach` of every turn in `turns`. Each folder is resolved once however many turns name it. The
 *  disk and the home themselves say nothing about whose a file is. */
export async function otherTurnsReach(turns: readonly OtherTurn[], home: string): Promise<Reach> {
  const dirs = turns.map((turn) => {
    const named = foldersNamed(turn.events, turn.cwd, home);
    for (const own of [turn.cwd, turn.spaceFolder]) if (own) named.input.add(resolve(expandHome(own, home)));
    return named;
  });
  const files = turns.map((turn) => filesNamed(turn.events, turn.cwd, home));
  const real = await canonicalRealPaths([...dirs.flatMap(({ input, output }) => [...input, ...output]), ...files.flat()]);
  const h = realSync(home);
  const resolved = (paths: Iterable<string>) => [...new Set([...paths].map((dir) => real.get(dir)!))].filter((path) => !within(h, path));
  return {
    turns: turns.map((turn, i) => ({
      named: resolved(dirs[i]!.input), files: files[i]!.map((file) => real.get(file)!), writes: writeSpans(turn.events, "peer"),
    })),
    printed: resolved(dirs.flatMap(({ output }) => [...output])),
  };
}

/** Event times are whole milliseconds and an mtime is not: a file written in the millisecond a call's
 *  result came in is inside that call. */
const runningAt = (s: WriteSpan, mtime: number) => s.from <= Math.floor(mtime) && Math.floor(mtime) <= s.to;
const covers = (spans: readonly WriteSpan[], mtime: number) => spans.some((s) => runningAt(s, mtime));

/**
 * Whose a file is that this turn and the turns in `theirs` reach equally closely: the one turn among
 * them whose write was running at its `mtime`, with no slack, since sessions side by side nearly
 * always have something running within a second of each other. Two such turns, or none, is a tie, and
 * so is any turn running a tool Realm cannot say writes: a tied file is on no turn's card.
 */
export function tieOwner(mtime: number | null, mine: readonly WriteSpan[], theirs: readonly (readonly WriteSpan[])[]): "mine" | "theirs" | "tie" {
  if (mtime === null) return "tie";
  const running = [mine, ...theirs].map((spans) => spans.filter((s) => runningAt(s, mtime)));
  if (running.some((spans) => spans.some((s) => s.unknown))) return "tie";
  const wrote = running.flatMap((spans, i) => (spans.length > 0 ? [i] : []));
  if (wrote.length !== 1) return "tie";
  return wrote[0] === 0 ? "mine" : "theirs";
}

/**
 * Media the sweep found that this turn may call its own. A turn reaches a file through its own cwd or
 * space folder, a folder it named, or by naming the file itself, which is closest of all. A file no
 * other session's turn alongside reaches (`reach`) is this turn's. One another turn reaches more
 * closely is that turn's, and so is one in a folder another turn only printed (an `ls` or `find` of
 * it) when that folder is the closer. One another turn reaches as closely goes to whichever turn
 * `tieOwner` says was writing it (this turn's `ownWrites` against theirs), and a tie is on no card:
 * a picture on another session's card is worse than one on none. And a file written while a turn
 * reaching it ran a git checkout (`git worktree add`, `git switch` and the like) is a tracked file of
 * the repo, not an output.
 */
export async function keepOwnMedia(
  files: readonly MadeFile[], roots: readonly SweepRoot[], namedFiles: ReadonlySet<string>,
  ownWrites: readonly WriteSpan[], reach: () => Promise<Reach>,
): Promise<MadeFile[]> {
  if (files.length === 0) return [];
  const closest = (path: string, dirs: readonly string[]) =>
    Math.max(-1, ...dirs.filter((dir) => within(path, dir)).map((dir) => dir.length));
  const reaches = (path: string, dirs: readonly string[], named: ReadonlySet<string>) => named.has(path) ? Infinity : closest(path, dirs);
  const mineAt = roots.map((r) => r.path);
  const theirs = await reach();
  const theirFiles = theirs.turns.map((t) => new Set(t.files));
  const lost = new Set<string>();
  for (const f of files) {
    const mine = reaches(f.path, mineAt, namedFiles);
    const reaching = theirs.turns.map((t, i) => ({ at: reaches(f.path, t.named, theirFiles[i]!), writes: t.writes })).filter((t) => t.at >= 0);
    const mtime = await stat(f.path).then((s) => s.mtimeMs, () => null);
    const checkedOut = mtime !== null && [ownWrites, ...reaching.map((t) => t.writes)].some((spans) => covers(spans.filter((s) => s.checkout), mtime));
    const theirsCloser = mine < closest(f.path, theirs.printed) || reaching.some((t) => t.at > mine);
    const tied = reaching.filter((t) => t.at === mine).map((t) => t.writes);
    if (checkedOut || theirsCloser || (tied.length > 0 && tieOwner(mtime, ownWrites, tied) !== "mine")) lost.add(f.path);
  }
  return files.filter((f) => !lost.has(f.path));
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
