import { constants } from "node:fs";
import { copyFile, lstat, mkdir, realpath, rename, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { BOARD_SUFFIX, BoardSchema, USER_IMPORT, isSecretPath, type Board } from "@realm/contracts";
import { readIfExists, writeAtomic, type ReadResult } from "../documents/files";
import { RpcError } from "../store/rows";

export const BOARD_JSON = "board.json";
export const COMMENTS_JSON = "comments.json";
export const TOKENS_JSON = "tokens.json";
export const BIN = ".bin";

/** A path in the board as board.json names it, with forward slashes on every platform. */
export const inBoard = (dir: string, abs: string): string => relative(dir, abs).split(sep).join("/");

const within = (root: string, path: string): boolean => path.startsWith(root + sep);

/**
 * The board a caller named, as its real folder: a `.board` directory inside one of the space's folders,
 * with links resolved before the check, so the folder checked is the folder used. `name` is how events
 * name it: relative to the space's own folder when it is in there, the real path otherwise.
 */
export async function boardFolder(primary: string, folders: readonly string[], board: string): Promise<{ dir: string; name: string }> {
  if (board.includes("\0")) throw new RpcError("BAD_PATH", "a board path cannot contain a NUL");
  const abs = isAbsolute(board) ? board : resolve(primary, board);
  if (!basename(abs).endsWith(BOARD_SUFFIX)) throw new RpcError("BAD_PATH", `not a board: ${board}`);
  const dir = await realpath(abs).catch(() => null);
  if (!dir || !(await stat(dir)).isDirectory()) throw new RpcError("NOT_FOUND", `no board at ${board}`);
  const roots = await Promise.all(folders.map((f) => realpath(f).catch(() => null)));
  if (!roots.some((r) => r && within(r, dir))) throw new RpcError("BAD_PATH", `${board} is not in this space's folders`);
  const home = await realpath(primary).catch(() => null);
  return { dir, name: home && within(home, dir) ? inBoard(home, dir) : dir };
}

/** The ids of the board's libraries that must never be stored in the board folder. */
export const userImportIds = (doc: Board): Set<string> =>
  new Set(doc.libraries.filter((l) => l.license.scope === USER_IMPORT).map((l) => l.id));

/**
 * Why a `file` from board.json may not be used, or null when its shape is fine. board.json is written by
 * agents, git and other people too, so every name in it is checked before it is read or written.
 */
export function badCardPath(rel: string, userImport: ReadonlySet<string>): string | null {
  if (!rel || rel.includes("\0")) return "an empty name or a NUL";
  if (isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || rel.includes("\\")) return "not relative to the board";
  // Lower-cased: on a Mac's disk `Libraries/` and `libraries/` are one folder.
  const parts = rel.toLowerCase().split("/");
  if (parts.some((p) => p === ".." || p === "." || p === "")) return "a `..`, `.` or empty part";
  if (parts[0] === BIN) return "inside the bin";
  if (parts.length === 1 && [BOARD_JSON, COMMENTS_JSON, TOKENS_JSON].includes(parts[0]!)) return "one of the board's own files";
  if (isSecretPath(rel)) return "a file that holds a secret";
  if (parts[0] === "libraries" && parts[1] && userImport.has(parts[1])) return `in library ${parts[1]}, which is licensed for this Mac only and never stored in a board`;
  return null;
}

/**
 * A card's file as an absolute path inside the board, links resolved. A file that is not there yet is
 * checked by its folder, created first, so a link to outside the board on the way is caught too.
 */
export async function cardPath(dir: string, rel: string, userImport: ReadonlySet<string>, o: { create?: boolean } = {}): Promise<string> {
  const why = badCardPath(rel, userImport);
  if (why) throw new RpcError("BAD_PATH", `card file ${JSON.stringify(rel)} is ${why}`);
  const abs = join(dir, rel);
  const real = await realpath(abs).catch(() => null);
  if (real) {
    return checked(dir, real, rel, userImport);
  }
  if ((await lstat(abs).catch(() => null))?.isSymbolicLink()) throw new RpcError("BAD_PATH", `card file ${rel} is a link to nothing`);
  if (o.create) {
    let up = dirname(abs);
    let at = await realpath(up).catch(() => null);
    while (!at && up !== dir) at = await realpath((up = dirname(up))).catch(() => null);
    // Before mkdir, which would follow a linked folder and make the rest of the path wherever it leads.
    if (at && at !== dir && !within(dir, at)) throw new RpcError("BAD_PATH", `card file ${rel} leads out of the board`);
    await mkdir(dirname(abs), { recursive: true });
  }
  const parent = await realpath(dirname(abs)).catch(() => null);
  if (!parent) throw new RpcError("NOT_FOUND", `card file ${rel} is not there`);
  return checked(dir, join(parent, basename(abs)), rel, userImport);
}

/** The rules again on where the name really leads: a link in the board may point at another part of it. */
function checked(dir: string, real: string, rel: string, userImport: ReadonlySet<string>): string {
  if (!within(dir, real)) throw new RpcError("BAD_PATH", `card file ${rel} leads out of the board`);
  const why = badCardPath(inBoard(dir, real), userImport);
  if (why) throw new RpcError("BAD_PATH", `card file ${rel} leads to a file that is ${why}`);
  return real;
}

/**
 * The path of board.json, comments.json or tokens.json, refused when a link or anything but a file has
 * the name. A board comes from git and from other people, and through a link Realm would show or
 * rewrite whatever file of this Mac it leads to.
 */
async function ownFile(dir: string, name: string): Promise<string> {
  const abs = join(dir, name);
  const st = await lstat(abs).catch(() => null);
  if (st?.isSymbolicLink()) throw new RpcError("BAD_PATH", `${name} is a link, which Realm does not follow`);
  if (st && !st.isFile()) throw new RpcError("BAD_PATH", `${name} is not a file`);
  return abs;
}

/** `null` when the board has no file by that name. */
export const readOwn = async (dir: string, name: string): Promise<ReadResult | null> => readIfExists(await ownFile(dir, name));
export const writeOwn = async (dir: string, name: string, text: string): Promise<void> => writeAtomic(await ownFile(dir, name), text);

/** Why a board.json cannot be used, with its line when JSON.parse gave a position. */
export type Broken = { file: string; line: number | null; message: string };

export function parseBoard(text: string): { doc: Board } | { broken: Broken } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) {
    const message = (e as Error).message;
    // V8 names a line for most mistakes, and none for a file that stops short, which is its last line.
    const line = /line (\d+)/.exec(message)?.[1];
    const ended = /end of JSON input/.test(message) ? text.trimEnd().split("\n").length : null;
    return { broken: { file: BOARD_JSON, message, line: line ? Number(line) : ended } };
  }
  const parsed = BoardSchema.safeParse(raw);
  if (parsed.success) return { doc: parsed.data };
  const issue = parsed.error.issues[0]!;
  return { broken: { file: BOARD_JSON, line: null, message: `${issue.path.join(".") || "board"}: ${issue.message}` } };
}

export function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

/** Pretty-printed with two spaces, as the format says, so git shows a change to one card as a few lines. */
export const boardText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** `name`, or `name-2`, `name-3`… before its extension: the first that nothing in `dir` is called. */
async function freeName(dir: string, name: string): Promise<string> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? name : `${stem}-${i}${ext}`;
    if (!(await lstat(join(dir, candidate)).catch(() => null))) return candidate;
  }
}

/**
 * Move a removed card's file into `.bin/`, under a new name when the bin already has one by that name.
 * Answers with its path in the board. Nothing is unlinked: the file is renamed, under the board's lock.
 */
export async function moveToBin(dir: string, abs: string): Promise<string> {
  const bin = join(dir, BIN);
  await mkdir(bin, { recursive: true });
  if ((await realpath(bin)) !== bin) throw new RpcError("BAD_PATH", "the board's .bin leads out of the board");
  const name = await freeName(bin, basename(abs));
  await rename(abs, join(bin, name));
  return `${BIN}/${name}`;
}

/** Put a file back from the bin at `rel`, or beside it under a new name when something took its place. */
export async function moveFromBin(dir: string, binRel: string, rel: string, userImport: ReadonlySet<string>): Promise<string> {
  const from = await realpath(join(dir, binRel)).catch(() => null);
  if (!from || !within(join(dir, BIN), from)) throw new RpcError("NOT_FOUND", `${binRel} is no longer in the bin`);
  const target = await cardPath(dir, rel, userImport, { create: true });
  const name = await freeName(dirname(target), basename(target));
  await rename(from, join(dirname(target), name));
  return inBoard(dir, join(dirname(target), name));
}

/**
 * Keep a broken board.json as `board.json.broken`, or `board.json-2.broken`… when an earlier one is
 * there. The copy is exclusive, so an earlier broken file is never written over.
 */
export async function keepBroken(dir: string): Promise<string> {
  const from = await ownFile(dir, BOARD_JSON);
  for (let i = 1; ; i++) {
    const name = i === 1 ? `${BOARD_JSON}.broken` : `${BOARD_JSON}-${i}.broken`;
    try {
      await copyFile(from, join(dir, name), constants.COPYFILE_EXCL);
      return name;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}
