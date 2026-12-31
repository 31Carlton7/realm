import { realpathSync } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setImmediate } from "node:timers/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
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
/** How long before a call's `tool_call` stamp a file it saved can still be dated: a file's mtime can run
 *  up to a millisecond behind the clock the event was stamped from (Linux's coarse filesystem clock). */
export const CALL_START_SLACK_MS = 2;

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

/** `directoriesNamedIn(text)`, absolute. */
function directoriesIn(text: string, cwd: string | null, home: string): string[] {
  return directoriesNamedIn(text).flatMap((dir) => absolute(dir, cwd, home) ?? []);
}

/** Gives the event loop a turn once a few milliseconds of work have gone by since the last one: a
 *  turn's events can hold long tool output, and reading thousands of them takes far longer than a frame. */
export function paced(): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < 5) return;
    await setImmediate();
    since = performance.now();
  };
}

/** Every folder a turn's events name, deduped: `input` from its tool inputs and replies, `said` from its
 *  replies alone, each with when a reply first named it, `output` from what its tools printed (a
 *  `mktemp -d` shows its folder only there). Relative ones are taken against `cwd`. */
async function foldersNamed(events: readonly SessionEvent[], cwd: string | null, home: string): Promise<{ input: Set<string>; said: Map<string, number>; output: Set<string> }> {
  const input = new Set<string>();
  const said = new Map<string, number>();
  const output = new Set<string>();
  const pause = paced();
  for (const e of events) {
    await pause();
    if (e.type === "tool_call") for (const dir of directoriesIn(JSON.stringify(e.payload.input ?? null), cwd, home)) input.add(dir);
    else if (e.type === "assistant_text") for (const dir of directoriesIn(e.payload.text, cwd, home)) { input.add(dir); said.set(dir, Math.min(said.get(dir) ?? e.ts, e.ts)); }
    else if (e.type === "tool_result") {
      const text = typeof e.payload.content === "string" ? e.payload.content : JSON.stringify(e.payload.content ?? null);
      for (const dir of directoriesIn(text, cwd, home)) output.add(dir);
    }
  }
  return { input, said, output };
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
async function filesNamed(events: readonly SessionEvent[], cwd: string | null, home: string): Promise<string[]> {
  const named: string[] = [];
  const pause = paced();
  for (const e of events) {
    await pause();
    if (e.type !== "tool_call") continue;
    for (const file of filesNamedIn(JSON.stringify(e.payload.input ?? null))) {
      const path = absolute(file, cwd, home);
      if (path) named.push(path);
    }
  }
  return named;
}

/**
 * The folders the turn could have left files in: its cwd and its space's folder (`own`), then every
 * directory its tool calls and replies named. Resolved, refused where they must be, and existing
 * unless `existing` is false (a replay of an old turn, whose folders may be gone since).
 *
 * `events` are the turn's own: every `tool_call`'s input (as JSON, which covers a Bash `command`, a
 * `cd X`, a `D=~/x` and a `cwd` field alike) and every `assistant_text` is read for directories. A
 * relative one is taken against the cwd. Ancestors come first, so a folder already covered by one
 * above it is read once (see `sweepTurnMedia`).
 */
export async function turnSearchRoots(
  { cwd, spaceFolder, events, home, existing = true }:
  { cwd: string | null; spaceFolder: string | null; events: readonly SessionEvent[]; home: string; existing?: boolean },
): Promise<SweepRoot[]> {
  const wanted = new Map<string, SweepRoot>();
  const add = async (raw: string, depth: number, own: boolean) => {
    const path = await canonicalRealPath(raw);
    const seen = wanted.get(path);
    wanted.set(path, { path, depth: Math.max(seen?.depth ?? 0, depth), own: own || (seen?.own ?? false) });
  };
  for (const folder of [cwd, spaceFolder]) if (folder) await add(expandHome(folder, home), OWN_ROOT_DEPTH, true);
  for (const dir of (await foldersNamed(events, cwd, home)).input) await add(dir, NAMED_ROOT_DEPTH, false);
  const out: SweepRoot[] = [];
  for (const root of [...wanted.values()].sort((a, b) => a.path.length - b.path.length)) {
    if (isRefusedRoot(root.path, home)) continue;
    if (!existing || (await stat(root.path).catch(() => null))?.isDirectory()) out.push(root);
  }
  return out;
}

export type OtherTurn = { cwd: string | null; spaceFolder: string | null; events: readonly SessionEvent[] };

/** The only events `turnsReach` looks at: the calls, what they printed, and the replies. A turn read
 *  for its reach needs nothing else from the log. */
export const REACH_EVENT_TYPES = ["tool_call", "tool_result", "assistant_text"] as const satisfies readonly SessionEvent["type"][];

/** When one tool call that could have written a file ran (`to` is Infinity while it is still running),
 *  whether it was a git checkout, whether it was a tool Realm cannot say writes or not, and the files and
 *  folders its input named, as written. */
export type WriteSpan = { from: number; to: number; checkout: boolean; unknown: boolean; files: string[]; dirs: string[] };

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

/** Programs that only look at a file or list a folder. */
const LOOK_PROGRAMS: ReadonlySet<string> = new Set([
  "file", "ls", "cat", "head", "tail", "stat", "open", "mdls", "identify", "wc", "du", "less", "more", "grep", "rg",
  "ffprobe", "mediainfo", "exiftool", "sips", "find",
]);

/** What `open` can be handed that runs rather than shows: Finder opens a `.command`, `.sh` or `.tool`
 *  file in Terminal, which runs it, and an `.app` is a program. */
const OPEN_RUNS = /\.(?:command|sh|tool|app)\/?$/i;

/** Whether a shell command is made only of programs that look (`file x.png`, `ls | head`, `cd d && stat x`),
 *  with no redirect to a file, no command substitution, and no flag that makes a looker write or run
 *  something (a `sips` edit, an `exiftool` tag write, `find -exec`, `rg --pre`, `less -o`, `open` of a
 *  script): a looker that names a picture is a looker. Anything else keeps the command a possible writer. */
export function onlyLooks(command: string): boolean {
  const unredirected = command.replace(/\b\d?>&\d\b/g, "");
  if (/[<>`]|\$\(/.test(unredirected)) return false;
  const parts = unredirected.split(/&&|\|\||[;&|\n]/).map((part) => part.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((part) => {
    const [program, ...words] = part.split(/\s+/);
    const args = words.map((word) => word.replace(/^["']|["']$/g, ""));
    if (program === "cd") return true;
    if (!LOOK_PROGRAMS.has(program!)) return false;
    if (program === "sips") return args.includes("-g") || args.includes("--getProperty");
    if (program === "exiftool") return !args.some((a) => a.includes("=") || /^-(?:overwrite_original\w*|o|w[+!]?|tagsfromfile|geotag)$/i.test(a));
    if (program === "find") return !args.some((a) => /^-(?:exec|execdir|delete|ok|okdir|fls|fprint\w*)$/.test(a));
    if (program === "rg") return !args.some((a) => /^--pre(?:=|$)/.test(a));
    if (program === "less") return !args.some((a) => /^-\w*o|^--log-file/i.test(a));
    if (program === "open") return !args.some((a) => OPEN_RUNS.test(a));
    return true;
  });
}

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
  const tool = bareToolName(name);
  const shell = SHELL_TOOL_NAMES.has(tool) || kind === "execute";
  if (shell && onlyLooks(shellCommandOf(input as Record<string, unknown>))) return "looks";
  if (kind) return WRITE_KINDS.has(kind) ? "writes" : LOOK_KINDS.has(kind) ? "looks" : "unknown";
  if (EDIT_TOOL_NAMES.has(tool) || shell || tool === IMAGE_TOOL) return "writes";
  return READ_TOOL_NAMES.has(tool) || LOOK_TOOL_NAMES.has(tool) ? "looks" : "unknown";
}

/** A git command, in command position, that puts tracked files in the working tree. `git merge-base`,
 *  `git stash list`, `git restore --staged` and an `echo git pull` change nothing on disk. */
const CHECKOUT = /(?:^|[;&|(\n]|\b(?:then|do))\s*git\s+(?:(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|--[\w-]+)\s+)*(?:worktree\s+add|checkout|switch|clone|pull|merge|rebase|cherry-pick|reset\s+--hard|restore(?![^;&|\n]*--staged)|stash(?!\s+(?:list|show|drop|clear)))(?![\w-])|\bgh\s+pr\s+checkout\b/;

/**
 * The calls in `events` that wrote a file or might have (every call `toolEffect` does not say only
 * looks), as spans, errored or not. A call reported again under the same id (Codex's image tool, once
 * as it starts and once with its path) runs from the first. A call still running (or never finished)
 * runs to Infinity from its start: wrongly giving a peer a file only leaves it off a card, where
 * wrongly taking it puts it on the wrong one.
 */
export function writeSpans(events: readonly SessionEvent[]): WriteSpan[] {
  const open = new Map<string, Omit<WriteSpan, "to">>();
  const spans: WriteSpan[] = [];
  for (const e of events) {
    if (e.type === "tool_call") {
      const effect = toolEffect(e.payload.name, e.payload.kind, e.payload.input);
      if (effect === "looks" || open.has(e.payload.toolUseId)) continue;
      const input = JSON.stringify(e.payload.input ?? null);
      const shell = SHELL_TOOL_NAMES.has(bareToolName(e.payload.name)) || e.payload.kind === "execute";
      open.set(e.payload.toolUseId, {
        from: e.ts, checkout: shell && CHECKOUT.test(shellCommandOf(e.payload.input)), unknown: effect === "unknown",
        files: filesNamedIn(input), dirs: directoriesNamedIn(input),
      });
    } else if (e.type === "tool_result") {
      const call = open.get(e.payload.toolUseId);
      if (!call) continue;
      open.delete(e.payload.toolUseId);
      spans.push({ ...call, to: e.ts });
    }
  }
  for (const call of open.values()) spans.push({ ...call, to: Infinity });
  return spans;
}

/** A folder a turn's replies named, and when they first named it. */
export type SaidFolder = { dir: string; at: number };

/** One turn, resolved: its cwd and space folder (`own`), the folders its replies named (`said`), every
 *  folder it named (`named`, the others included), the files its tool inputs named, and its writes, with
 *  the files and folders each call named resolved too. */
export type TurnReach = { own: string[]; said: SaidFolder[]; named: string[]; files: string[]; writes: WriteSpan[] };

/** What a set of turns could have written to: each turn's own `TurnReach`, and `printed`, the folders
 *  only their tools' output showed. */
export type Reach = { turns: TurnReach[]; printed: string[] };

/** The `Reach` of every turn in `turns`. Each path is resolved once however many turns name it. The
 *  disk and the home themselves say nothing about whose a file is. */
export async function turnsReach(turns: readonly OtherTurn[], home: string): Promise<Reach> {
  const read = [];
  for (const [i, turn] of turns.entries()) {
    // A turn thousands of events long takes milliseconds to read: the server answers in between.
    if (i > 0) await setImmediate();
    const own = [turn.cwd, turn.spaceFolder].flatMap((folder) => (folder ? [resolve(expandHome(folder, home))] : []));
    const writes = writeSpans(turn.events).map((span) => ({
      ...span,
      files: span.files.flatMap((file) => absolute(file, turn.cwd, home) ?? []),
      dirs: span.dirs.flatMap((dir) => absolute(dir, turn.cwd, home) ?? []),
    }));
    read.push({ own, writes, files: await filesNamed(turn.events, turn.cwd, home), ...await foldersNamed(turn.events, turn.cwd, home) });
  }
  const real = await canonicalRealPaths(read.flatMap((t) => [
    ...t.own, ...t.input, ...t.output, ...t.files, ...t.writes.flatMap((span) => [...span.files, ...span.dirs]),
  ]));
  const h = realSync(home);
  const resolved = (paths: Iterable<string>) => [...new Set([...paths].map((dir) => real.get(dir)!))].filter((path) => !within(h, path));
  const resolvedSaid = (said: Map<string, number>) => {
    const first = new Map<string, number>();
    for (const [dir, at] of said) { const path = real.get(dir)!; first.set(path, Math.min(first.get(path) ?? at, at)); }
    return [...first].filter(([dir]) => !within(h, dir)).map(([dir, at]) => ({ dir, at }));
  };
  return {
    turns: read.map((t) => ({
      own: resolved(t.own), said: resolvedSaid(t.said), named: resolved([...t.own, ...t.input]), files: t.files.map((file) => real.get(file)!),
      writes: t.writes.map((span) => ({ ...span, files: span.files.map((file) => real.get(file)!), dirs: resolved(span.dirs) })),
    })),
    printed: resolved(read.flatMap((t) => [...t.output])),
  };
}

/**
 * Media the sweep found that this turn (`mine`) may call its own.
 *
 * A turn is writing a file when one of its write-capable calls was running at the file's mtime and
 * reaches it: by naming the file itself, closest of all, or through a folder that call named, the
 * turn's own cwd or space folder, or a folder its replies named before the mtime. A turn whose only way
 * to the file is such a reply can tie a writer reaching it through a call or its own folder, never beat
 * it: a reply can name a folder another session writes into. The mtime is rounded down, since event
 * times are whole milliseconds, and the only slack is CALL_START_SLACK_MS before a call's start (#1307):
 * sessions side by side nearly always have something running within a second of each other. For this
 * turn only its finished calls count. A call that did not reach the file (a test run elsewhere, a Read
 * of it after the fact) makes no turn its
 * writer, so a turn that only looked (a Read, an `ls`, a `file x.png`) never takes a file a writer
 * reaches, however closely it named it.
 *
 * When some turn reaching the file was writing it, only the writers are in the running, the closest
 * wins, and two as close is a tie, which is on no card: a picture on another session's card is worse
 * than one on none. When none was, every turn reaching it ranks by the folders it named and the files
 * it named (each at the file's own folder), and so does a folder another turn only printed (an `ls` or
 * `find` of it) when it is the closer; but a turn none of whose own calls reaching the file
 * (`mine.writes`, unfinished ones too) was running then keeps a file outside its own folders only when
 * no turn alongside was running anything. When another turn reaches the file, a turn running a tool
 * Realm cannot say writes or not (`unknown`) at that moment, that did not name the file, leaves it on
 * no card; a turn no other reaches keeps it. And a file written while a turn reaching it ran a git
 * checkout (`git worktree add`, `git switch` and the like) is a tracked file of the repo, not an output.
 *
 * `mtimeOf` reads a file's mtime, rounded down, or null when it is gone; only a replay passes its own.
 */
export async function keepOwnMedia(
  files: readonly MadeFile[], roots: readonly SweepRoot[], mine: TurnReach, reach: () => Promise<Reach>, mtimeOf: MtimeOf = mtimeOnDisk,
): Promise<MadeFile[]> {
  if (files.length === 0) return [];
  const ownWrites = mine.writes.filter((s) => s.to !== Infinity);
  const closest = (path: string, dirs: readonly string[]) =>
    Math.max(-1, ...dirs.filter((dir) => within(path, dir)).map((dir) => dir.length));
  const mineAt = roots.map((r) => r.path);
  const ownAt = roots.filter((r) => r.own).map((r) => r.path);
  const theirs = await reach();
  const lost = new Set<string>();
  for (const f of files) {
    const mtime = await mtimeOf(f.path);
    const running = (spans: readonly WriteSpan[]) => (mtime === null ? [] : spans.filter((s) => s.from - CALL_START_SLACK_MS <= mtime && mtime <= s.to));
    const writing = (spans: readonly WriteSpan[], own: readonly string[], said: readonly SaidFolder[]) => {
      const calls = running(spans);
      if (calls.some((s) => s.files.includes(f.path))) return { writes: Infinity, byReplyOnly: false };
      if (calls.length === 0) return { writes: -1, byReplyOnly: false };
      const reached = closest(f.path, [...own, ...calls.flatMap((s) => s.dirs)]);
      const told = closest(f.path, said.filter((s) => s.at < mtime!).map((s) => s.dir));
      return { writes: Math.max(reached, told), byReplyOnly: reached < 0 && told >= 0 };
    };
    const looking = (dirs: readonly string[], named: readonly string[]) =>
      (named.includes(f.path) ? Math.max(closest(f.path, dirs), dirname(f.path).length) : closest(f.path, dirs));
    const me = { looks: looking(mineAt, mine.files), ...writing(ownWrites, ownAt, mine.said), spans: ownWrites };
    const reaching = theirs.turns.map((t) => ({ looks: looking(t.named, t.files), ...writing(t.writes, t.own, t.said), spans: t.writes }))
      .filter((t) => t.looks >= 0);
    const checkedOut = [me, ...reaching].some((t) => running(t.spans).some((s) => s.checkout));
    const unsure = reaching.length > 0 && [me, ...reaching].some((t) => running(t.spans).some((s) => s.unknown && !s.files.includes(f.path)));
    const writers = [me, ...reaching].filter((t) => t.writes >= 0);
    const unclaimedIsMine = writing(mine.writes, ownAt, mine.said).writes >= 0 || closest(f.path, ownAt) >= 0 || !theirs.turns.some((t) => running(t.writes).length > 0);
    const outranked = me.byReplyOnly && writers.some((t) => !t.byReplyOnly);
    const candidates = writers.length > 0 ? writers.filter((t) => t !== me || !outranked) : unclaimedIsMine ? [me, ...reaching] : [];
    const rank = (t: typeof me) => (writers.length > 0 ? t.writes : t.looks);
    const printedCloser = writers.length === 0 && me.looks < closest(f.path, theirs.printed);
    const asClose = printedCloser || candidates.some((t) => t !== me && rank(t) >= rank(me));
    if (checkedOut || unsure || !candidates.includes(me) || asClose) lost.add(f.path);
  }
  return files.filter((f) => !lost.has(f.path));
}

export type MadeFile = { path: string; size: number };

export type MtimeOf = (path: string) => Promise<number | null>;
export const mtimeOnDisk: MtimeOf = (path) => stat(path).then((s) => Math.floor(s.mtimeMs), () => null);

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
