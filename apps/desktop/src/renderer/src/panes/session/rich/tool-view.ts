import { isPlayablePath } from "@realm/contracts";
import { parseTodos, type Todo } from "@realm/view";
import { fileDiffsFor, isUnifiedDiff, parseUnifiedDiff, type FileDiff } from "./diff";
import { mcpParts, statedExit } from "../tool-summary";

/** What a tool call's input and result should be DRAWN as, rather than dumped as JSON and text.
 *
 *  A tool card's two wells are the transcript's most-read surface and its least designed one: an
 *  Edit's payload is the change the agent is about to make, a TodoWrite's is a plan, a Bash result
 *  is a terminal. Rendering all three as `JSON.stringify(…, 2)` makes the reader do the parsing.
 *
 *  Two rules hold everywhere in here:
 *  - A view is only claimed when the payload actually supports it. Every parser returns null on
 *    anything it does not fully understand, and null means "show the raw well" — a half-parsed view
 *    silently drops content, and the reader cannot tell what is missing.
 *  - Nothing is inferred that the payload does not state. No guessed line numbers, no guessed exit
 *    codes, no "probably a file list".
 */

export { parseTodos, type Todo };
export type Match = { line: number | null; text: string };
export type MatchGroup = { path: string; matches: Match[] };

export type ToolInputView =
  | { kind: "diff"; files: FileDiff[] }
  | { kind: "todos"; todos: Todo[] }
  | { kind: "command"; command: string; cwd: string | null; description: string | null }
  | { kind: "request"; url: string | null; query: string | null; prompt: string | null }
  | { kind: "upload"; host: string; element: string; files: UploadFile[] };

/** One file a `browser_upload` is about to send. `path` is present only for a file resolved OUTSIDE
 *  the space's folder — the server puts it there precisely so the card can quote it, because that is
 *  the case the user has to actually see rather than skim. */
export type UploadFile = { name: string; size: string; path: string | null };

export type ToolResultView =
  | { kind: "diff"; files: FileDiff[] }
  | { kind: "terminal"; output: string; exitCode: number | null }
  | { kind: "code"; path: string; text: string; firstLine: number | null }
  | { kind: "matches"; groups: MatchGroup[]; note: string | null };

const str = (o: Record<string, unknown>, k: string): string | null => (typeof o[k] === "string" && (o[k] as string).length > 0 ? (o[k] as string) : null);

const DIFF_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit", "apply_patch"]);
const COMMAND_TOOLS = new Set(["Bash", "exec_command"]);

/**
 * The files a `browser_upload` names, or null if the payload is not the shape the browser provider
 * sends. Null means the card falls back to the raw JSON, which is the right failure here: an upload
 * is the one permission where "which files" IS the question, and a half-drawn list would hide a file
 * the user is being asked to send.
 */
export function parseUploadFiles(input: Record<string, unknown>): UploadFile[] | null {
  const raw = input["files"];
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: UploadFile[] = [];
  for (const f of raw) {
    if (!f || typeof f !== "object") return null;
    const bag = f as Record<string, unknown>;
    const name = str(bag, "name");
    if (name === null) return null;
    out.push({ name, size: str(bag, "size") ?? "", path: str(bag, "path") });
  }
  return out;
}

export function toolInputView(name: string, input: Record<string, unknown>): ToolInputView | null {
  if (DIFF_TOOLS.has(name)) {
    const files = fileDiffsFor(name, input);
    return files ? { kind: "diff", files } : null;
  }
  if (COMMAND_TOOLS.has(name)) {
    const command = str(input, "command");
    return command ? { kind: "command", command, cwd: str(input, "cwd"), description: str(input, "description") } : null;
  }
  if (name === "TodoWrite") {
    const todos = parseTodos(input);
    return todos ? { kind: "todos", todos } : null;
  }
  if (name === "browser_upload") {
    const files = parseUploadFiles(input);
    return files ? { kind: "upload", host: str(input, "origin") ?? "", element: str(input, "element") ?? "", files } : null;
  }
  if (name === "WebFetch" || name === "WebSearch" || name === "webSearch") {
    const url = str(input, "url"), query = str(input, "query");
    return url || query ? { kind: "request", url, query, prompt: str(input, "prompt") } : null;
  }
  return null;
}

/** A trailing `[exit N]` line, which is how the Codex mapper records a non-zero exit — the only
 *  place an exit code appears in a result at all. Claude's Bash result carries none, and this
 *  returns null there rather than assuming success. */
export function splitExitCode(output: string): { output: string; exitCode: number | null } {
  const m = /\n?\[exit (\d+)\]\s*$/.exec(output);
  if (!m) return { output, exitCode: null };
  return { output: output.slice(0, m.index), exitCode: Number(m[1]) };
}

/** `cat -n`-style numbering, which is exactly how Read returns a file: right-aligned number, a tab,
 *  the line. Returns the stripped text and the first line's real number — so a `Read` with an offset
 *  keeps the file's own numbering instead of restarting at 1.
 *
 *  Requires EVERY non-empty line to carry a number: one unnumbered line means this is not a numbered
 *  listing (an error message, a truncation notice), and stripping a prefix off the rest would
 *  silently mangle it. */
export function stripLineNumbers(text: string): { text: string; firstLine: number } | null {
  const lines = text.split("\n");
  if (lines.length === 0) return null;
  const out: string[] = [];
  let first = 0, seen = 0, prev = 0;
  for (const line of lines) {
    if (line === "" && out.length > 0) { out.push(""); continue; }
    const m = /^\s{0,9}(\d+)\t([\s\S]*)$/.exec(line);
    if (!m) return null;
    const n = Number(m[1]);
    // Numbers must actually count up by one. A file of tab-separated numbers would otherwise be
    // mistaken for a listing and lose its first column.
    if (seen === 0) first = n; else if (n !== prev + 1) return null;
    prev = n; seen++;
    out.push(m[2]!);
  }
  return seen === 0 ? null : { text: out.join("\n"), firstLine: first };
}

/** `path:line:text` / `path-line-text` / bare-path result lines, grouped by file — the three shapes
 *  Grep's output modes and Glob produce. Returns null unless the WHOLE result parses: a partial
 *  parse would drop the lines it did not understand, which for a search result is the one thing
 *  that must not happen. */
export function parseMatches(text: string): { groups: MatchGroup[]; note: string | null } | null {
  const lines = text.split("\n").filter((l, i, all) => l !== "" || i < all.length - 1);
  if (lines.length === 0) return null;
  let note: string | null = null;
  const groups: MatchGroup[] = [];
  const byPath = new Map<string, MatchGroup>();
  const push = (path: string, match: Match | null) => {
    let g = byPath.get(path);
    if (!g) { g = { path, matches: [] }; byPath.set(path, g); groups.push(g); }
    if (match) g.matches.push(match);
  };
  for (const [i, line] of lines.entries()) {
    // Grep prefaces content mode with "Found N files" and closes truncated output with a notice;
    // both are ABOUT the result rather than part of it, so they become the view's note.
    if (i === 0 && /^Found \d+ (file|match|line)/.test(line)) { note = line; continue; }
    if (/^(\.\.\.|\(Results are truncated|Showing first )/.test(line)) { note = note ? `${note} · ${line}` : line; continue; }
    if (line === "") continue;
    const withLine = /^(\/[^:]*?|[A-Za-z]:[^:]*?|[^:\s][^:]*?):(\d+):([\s\S]*)$/.exec(line);
    if (withLine) { push(withLine[1]!, { line: Number(withLine[2]), text: withLine[3]! }); continue; }
    // A bare path: absolute, or relative with a separator or an extension. Anything else is prose
    // and disqualifies the whole parse.
    if (/^([/~]|[A-Za-z]:[\\/])\S*$/.test(line) || /^[\w.@-]+(?:[\\/][\w.@ -]+)+$/.test(line)) { push(line, null); continue; }
    return null;
  }
  return groups.length ? { groups, note } : null;
}

/** How much a settled search found, for its row: lines matched, or files where only names came back. */
export function resultCount(b: PanelCall): string | null {
  if ((b.name !== "Grep" && b.name !== "Glob") || !b.result || b.result.isError || b.result.content.length >= DRAW_LIMIT) return null;
  const found = parseMatches(b.result.content);
  if (!found) return null;
  const lines = found.groups.reduce((n, g) => n + g.matches.length, 0);
  const [n, word] = lines ? [lines, "result"] : [found.groups.length, "file"];
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** From this size on, a result stays in ToolCard's raw well and keeps its "Show all (N KB)"
 *  expander (A-M2) rather than being drawn. The drawn views all bound their own HEIGHT, but a
 *  half-megabyte result is thousands of DOM nodes whichever shape they are in, and an agent that
 *  cats a bundle must not be able to wedge the transcript by doing it inside a tool Realm draws. */
export const DRAW_LIMIT = 50 * 1024;

export function toolResultView(name: string, input: Record<string, unknown>, content: string, isError: boolean): ToolResultView | null {
  if (isError || content === "" || content.length >= DRAW_LIMIT) return null;
  // A diff printed into ANY result is a diff — `git diff` and `git show` in a Bash result are how
  // most changes actually reach the transcript, and they deserve the same card an Edit gets.
  if (isUnifiedDiff(content)) {
    const files = parseUnifiedDiff(content);
    if (files.length) return { kind: "diff", files };
  }
  if (COMMAND_TOOLS.has(name)) return { kind: "terminal", ...splitExitCode(content) };
  if (name === "Read") {
    const path = str(input, "file_path") ?? "";
    const numbered = stripLineNumbers(content);
    return numbered
      ? { kind: "code", path, text: numbered.text, firstLine: numbered.firstLine }
      : { kind: "code", path, text: content, firstLine: null };
  }
  if (name === "Grep" || name === "Glob") {
    const matches = parseMatches(content);
    if (matches) return { kind: "matches", ...matches };
  }
  return null;
}

const MEDIA_PATH_TOOLS = new Set(["Read", "Write", "view_image", "read_file"]);

/** A file a tool call names that Realm can actually SHOW. `Read`-ing a screenshot and then seeing
 *  the raw well say `file_path: "/tmp/s1.png"` is the transcript at its least useful: the agent
 *  looked at a picture, and the reader is told its name. Only the input is used — a `Read` result
 *  for an image is a base64 block or a stub, never something worth drawing twice. */
export function toolMediaPath(name: string, input: Record<string, unknown>): string | null {
  if (!MEDIA_PATH_TOOLS.has(name)) return null;
  const path = str(input, "file_path") ?? str(input, "path") ?? str(input, "notebook_path");
  return path && isPlayablePath(path) ? path : null;
}

/** What a tool call is in the middle of MAKING, while it is still running.
 *
 *  This drives the generating canvas: a quiet box of roughly the right shape, wearing the kind's
 *  glyph, captioned with what is being made. It is worth having because encoding a video is the
 *  rare tool call that takes minutes, and a spinner that says `Bash` for four of them tells the
 *  reader nothing about the thing they are waiting for.
 *
 *  Recognition is by the command's PRODUCER, never by guesswork about intent: `ffmpeg` writes video
 *  (an image only when explicitly asked for a single frame), the ImageMagick and macOS converters
 *  write images, and a tool whose own name is about generating pictures generates pictures.
 *  `ffprobe` and friends inspect and are deliberately absent — nothing is being made. */
export type MediaWork = { kind: "image" | "video"; label: string; detail: string | null; aspect: string };

/** Command words that WRITE media. The value is what they write by default. */
const PRODUCERS: Record<string, "image" | "video"> = {
  ffmpeg: "video", avconv: "video", "HandBrakeCLI": "video",
  magick: "image", convert: "image", sips: "image", "rsvg-convert": "image", "qlmanage": "image",
};
/** Tool names that mean an image or a video is being generated — an MCP server's own, whatever it
 *  is called. Matched on the whole name, so an `Edit` or a `Read` can never fall in here. */
const GENERATOR_TOOL = /(?:^|[_.\-:])(?:generate_?(?:image|video)|image_?gen\w*|video_?gen\w*|text_to_(?:image|video)|imagine|dall_?e\d*|flux|sora|veo|midjourney|stable_?diffusion)(?:$|[_.\-:])/i;

/** A `WIDTHxHEIGHT` or `scale=W:H` pair stated in the command, so the placeholder is the shape of
 *  the thing coming rather than a default square. Both sides must be three digits or more — a
 *  timestamp (`14:03`) and a CRF are not dimensions, and a placeholder in the wrong shape is worse
 *  than an honest square. */
export function aspectIn(text: string): string | null {
  const m = /\b(\d{3,5})[x:](\d{3,5})\b/.exec(text);
  if (!m) return null;
  const w = Number(m[1]), h = Number(m[2]);
  // A wildly lopsided pair is a pair of numbers that happened to be adjacent, not a frame size.
  const ratio = w / h;
  return ratio > 0.1 && ratio < 10 ? `${w} / ${h}` : null;
}

/** The first command word of each `;`/`&&`/`|`-separated segment — where a producer's name has to
 *  appear for it to BE the command rather than a word inside an argument. `ls ffmpeg-notes.txt`
 *  must not read as an encode. */
function commandWords(command: string): string[] {
  return command
    .split(/[;|&\n]+|\$\(|`/)
    .map((seg) => /^\s*(?:\w+=\S*\s+)*(?:sudo\s+|env\s+|time\s+|nice\s+)?([\w.\/-]+)/.exec(seg)?.[1] ?? "")
    .map((word) => word.slice(word.lastIndexOf("/") + 1))
    .filter(Boolean);
}

export function mediaWorkFor(name: string, input: Record<string, unknown>): MediaWork | null {
  if (GENERATOR_TOOL.test(name)) {
    const prompt = str(input, "prompt") ?? str(input, "text") ?? str(input, "description");
    const kind = /video|sora|veo/i.test(name) ? "video" : "image";
    return { kind, label: `Generating ${kind}`, detail: prompt, aspect: aspectIn(JSON.stringify(input)) ?? (kind === "video" ? "16 / 9" : "1 / 1") };
  }
  if (!COMMAND_TOOLS.has(name)) return null;
  const command = str(input, "command");
  if (!command) return null;
  const producer = commandWords(command).map((w) => PRODUCERS[w]).find(Boolean);
  if (!producer) return null;
  // `ffmpeg -frames:v 1 out.png` is a frame grab, not an encode — the same binary, a different
  // artefact, and the placeholder should be the shape of what actually lands.
  const kind = producer === "video" && /-frames:v\s+1\b|-vframes\s+1\b/.test(command) ? "image" : producer;
  return {
    kind,
    label: kind === "video" ? "Encoding video" : "Rendering image",
    detail: str(input, "description"),
    aspect: aspectIn(command) ?? (kind === "video" ? "16 / 9" : "1 / 1"),
  };
}

/** One argument of an MCP call, as its panel lists it. `code` marks a value that is an identifier or a
 *  number — set in mono — against prose, which is not; `nested` is an object or a list, said as JSON
 *  because a two-column list cannot hold a tree. */
export type ToolArg = { key: string; value: string; form: "code" | "prose" | "json" };

/** What an opened call's body draws: one panel for the KIND of act, the way a fenced block is one
 *  panel for its code. Null where Realm has no better drawing than the two raw wells — and also where
 *  a payload is past `DRAW_LIMIT`, so the wells' own clamp and "Show all" stay the one way to read it. */
export type ToolPanel =
  | { kind: "run"; command: string; cwd: string | null; output: string | null; diff: FileDiff[] | null; exitCode: number | null; error: boolean }
  | { kind: "diff"; files: FileDiff[]; error: string | null }
  | { kind: "read"; path: string; text: string; firstLine: number | null; error: string | null }
  | { kind: "media"; path: string; error: string | null }
  | { kind: "search"; pattern: string; where: string | null; groups: MatchGroup[]; note: string | null }
  | { kind: "fetch"; url: string | null; query: string | null; prompt: string | null; result: string | null; error: boolean }
  | { kind: "mcp"; server: string; tool: string; args: ToolArg[]; argsText: string; result: string | null; json: boolean; error: boolean }
  | { kind: "todos"; todos: Todo[] };

type PanelCall = { name: string; input: Record<string, unknown>; toolKind?: string; result: { content: string; isError: boolean; patch?: string } | null };

const IDENT = /^[\w.:/@#~+-]+$/;

/** An MCP call's arguments as a list of key and value, in the order the agent wrote them. */
export function toolArgs(input: Record<string, unknown>): ToolArg[] {
  return Object.entries(input).map(([key, v]) => {
    // A short list of plain values reads as the list it is; anything deeper falls back to JSON.
    if (Array.isArray(v) && v.every((x) => typeof x === "string" || typeof x === "number" || typeof x === "boolean"))
      return { key, value: v.join(", "), form: "prose" };
    if (v !== null && typeof v === "object") return { key, value: JSON.stringify(v, null, 2), form: "json" };
    const value = String(v);
    return { key, value, form: typeof v === "string" && !IDENT.test(v) ? "prose" : "code" };
  });
}

export function toolPanel(b: PanelCall): ToolPanel | null {
  const content = b.result?.content ?? null;
  // Past the draw limit, everything is the wells: their clamp is the one bounded way to show it.
  if (content !== null && content.length >= DRAW_LIMIT) return null;
  const error = b.result?.isError ? content || "(empty)" : null;
  const media = toolMediaPath(b.name, b.input);
  if (media) return { kind: "media", path: media, error };
  if (COMMAND_TOOLS.has(b.name) || b.toolKind === "execute") {
    const command = str(b.input, "command") ?? (Array.isArray(b.input["command"]) ? (b.input["command"] as unknown[]).join(" ") : null);
    if (!command) return null;
    const stated = content === null ? null : statedExit(content);
    // A command that came back without an error exited 0, unless it was only sent to the background.
    const exitCode = stated?.code ?? (content !== null && !b.result?.isError && b.input["run_in_background"] !== true ? 0 : null);
    const output = stated?.rest ?? content;
    // `git diff` and `git show` are how most changes reach a transcript, and they deserve the diff an
    // Edit gets rather than a column of + and − in a terminal.
    const diff = output !== null && !b.result?.isError && isUnifiedDiff(output) ? parseUnifiedDiff(output) : null;
    return { kind: "run", command, cwd: str(b.input, "cwd") ?? str(b.input, "workdir"), output, diff: diff?.length ? diff : null,
      exitCode, error: b.result?.isError ?? false };
  }
  if (DIFF_TOOLS.has(b.name)) {
    const patched = b.result?.patch ? parseUnifiedDiff(b.result.patch) : [];
    const files = patched.length ? patched : fileDiffsFor(b.name, b.input);
    return files ? { kind: "diff", files, error } : null;
  }
  // An ACP agent's edit carries its diff in the result rather than in its input.
  if (b.toolKind && (b.toolKind === "edit" || b.toolKind === "delete" || b.toolKind === "move") && content && !error && isUnifiedDiff(content)) {
    const files = parseUnifiedDiff(content);
    return files.length ? { kind: "diff", files, error: null } : null;
  }
  if (b.name === "Read") {
    const path = str(b.input, "file_path") ?? "";
    if (content === null || error) return error ? { kind: "read", path, text: "", firstLine: null, error } : null;
    const numbered = stripLineNumbers(content);
    return { kind: "read", path, text: numbered?.text ?? content, firstLine: numbered?.firstLine ?? null, error: null };
  }
  if (b.name === "Grep" || b.name === "Glob") {
    const pattern = str(b.input, "pattern") ?? "";
    const matches = content && !error ? parseMatches(content) : null;
    return matches ? { kind: "search", pattern, where: str(b.input, "path"), ...matches } : null;
  }
  if (b.name === "WebFetch" || b.name === "WebSearch" || b.name === "web_search" || b.name === "webSearch") {
    const url = str(b.input, "url"), query = str(b.input, "query");
    return url || query ? { kind: "fetch", url, query, prompt: str(b.input, "prompt"), result: content, error: b.result?.isError ?? false } : null;
  }
  if (b.name === "TodoWrite") {
    const todos = parseTodos(b.input);
    return todos ? { kind: "todos", todos } : null;
  }
  const mcp = mcpParts(b.name);
  if (mcp) {
    let json = false, result = content;
    if (content !== null) { try { const parsed: unknown = JSON.parse(content); if (parsed !== null && typeof parsed === "object") { result = JSON.stringify(parsed, null, 2); json = true; } } catch { /* prose */ } }
    return { kind: "mcp", ...mcp, args: toolArgs(b.input), argsText: JSON.stringify(b.input, null, 2), result, json, error: b.result?.isError ?? false };
  }
  return null;
}
