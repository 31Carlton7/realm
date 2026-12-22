import { lstat, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  artifactTypeOf, bareToolName, documentKindFor, EDIT_TOOL_NAMES, expandHome, extOf, isSecretPath,
  type SessionEvent, type SessionEventPayload, type TurnChanges, type TurnDeliverable, writtenPathOf,
} from "@realm/contracts";
import { TURN_OUTPUT_SKIP_DIRS, type MadeFile } from "./turn-media";

const RANKED_KINDS: TurnDeliverable["kind"][] = [
  "video", "image", "pdf", "html", "document", "code", "audio", "data", "other",
];
const LOCKFILES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "bun.lockb", "go.sum",
]);
const BUILD_DIRS = new Set(["coverage", "target"]);
const DELIVERABLES_MAX = 200;

export function skipDeliverable(path: string): boolean {
  const name = basename(path).toLowerCase();
  return isSecretPath(path) || LOCKFILES.has(name) || name.endsWith(".lock")
    || path.split(sep).some((part) => part.startsWith(".") || TURN_OUTPUT_SKIP_DIRS.has(part) || BUILD_DIRS.has(part));
}

function kindOf(path: string): TurnDeliverable["kind"] {
  const document = documentKindFor(path);
  if (document === "pdf" || document === "html" || document === "video") return document;
  const broad = artifactTypeOf(extOf(basename(path)));
  if (broad !== "other") return broad;
  if (document === "code") return "code";
  return document === "unsupported" ? "other" : "document";
}

/** The files the agent named come first: it knows which output the user asked for. */
export function rankDeliverables(files: TurnDeliverable[]): TurnDeliverable[] {
  return [...files].sort((a, b) => Number(!a.named) - Number(!b.named)
    || RANKED_KINDS.indexOf(a.kind) - RANKED_KINDS.indexOf(b.kind)
    || b.size - a.size || a.path.localeCompare(b.path));
}

function writtenPaths({ name, input, kind, paths }: SessionEventPayload<"tool_call">): string[] {
  const tool = bareToolName(name);
  if (tool === "apply_patch" && Array.isArray(input.changes)) {
    const changes = input.changes as { path?: unknown; kind?: { type?: string; movePath?: unknown } }[];
    return changes.flatMap((change) => {
      if (change?.kind?.type === "delete" || typeof change?.path !== "string") return [];
      return [typeof change.kind?.movePath === "string" ? change.kind.movePath : change.path];
    });
  }
  if (tool === "str_replace_editor" && input.command === "view") return [];
  if (kind !== "edit" && tool !== "image_generation" && !EDIT_TOOL_NAMES.has(tool)) return [];
  const path = writtenPathOf(input);
  return path === null ? paths ?? [] : [path, ...(paths ?? [])];
}

/** One line of a realm-file block as a path, forgiving the list markers, backticks, quotes,
 *  file:// prefix and editor line number agents add to paths out of habit. */
export function namedPath(line: string): string {
  let path = line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, "");
  path = (/^(`+|["'])(.+)\1$/.exec(path)?.[2] ?? /^<(.+)>$/.exec(path)?.[1] ?? path).trim();
  if (/^file:\/\//i.test(path)) {
    try { path = fileURLToPath(path); } catch { return ""; }
  }
  return path.replace(/:\d+(?::\d+)?$/, "");
}

export function namedPaths(text: string): string[] {
  const paths: string[] = [];
  for (const block of text.matchAll(/^ {0,3}```realm-file[ \t]*\r?\n([\s\S]*?)^ {0,3}```[ \t]*\r?$/gm)) {
    for (const line of block[1]!.split(/\r?\n/)) {
      const path = namedPath(line);
      if (path) paths.push(path);
    }
  }
  return paths;
}

type CheckpointChanges = Pick<TurnChanges, "root" | "files">;
type Candidate = { change?: TurnDeliverable["change"]; written?: true; media?: true; named?: true };

/**
 * The files a settled turn made or changed, for its card. A file that only the checkpoint diff's added
 * files or the reply put there is listed only if `keep` (`keepOwnMedia`) gives it to this turn: in a git
 * folder two sessions share, each one's diff shows the other's new files, and a reply can name any file.
 */
export async function turnDeliverables(
  { cwd, spaceFolder, home, events, changes, media, from, to, keep }: {
    cwd: string; spaceFolder: string | null; home: string; events: SessionEvent[];
    changes: CheckpointChanges | null; media: MadeFile[]; from: number; to: number;
    keep: (files: MadeFile[]) => Promise<MadeFile[]>;
  },
): Promise<Omit<SessionEventPayload<"turn_deliverables">, "settledAt" | "startedAfterSeq">> {
  const candidates = new Map<string, Candidate>();
  const add = (base: string, path: string, candidate: Candidate) => {
    if (!path || path.includes("\0")) return;
    const absolute = resolve(base, expandHome(path, home));
    candidates.set(absolute, { ...candidates.get(absolute), ...candidate });
  };

  if (changes) {
    for (const file of changes.files) {
      if (file.status !== "deleted") add(changes.root, file.path, { change: file.status === "added" ? "made" : "changed" });
    }
  }

  const calls = new Map<string, SessionEventPayload<"tool_call">>();
  let finalReply = "";
  for (const event of events) {
    if (event.type === "assistant_text") finalReply = event.payload.text;
    if (event.type === "tool_call") calls.set(event.payload.toolUseId, event.payload);
    if (event.type !== "tool_result") continue;
    const call = calls.get(event.payload.toolUseId);
    calls.delete(event.payload.toolUseId);
    if (!call || event.payload.isError) continue;
    for (const path of writtenPaths(call)) add(cwd, path, { written: true });
  }
  for (const file of media) add(cwd, file.path, { media: true });
  for (const path of namedPaths(finalReply)) add(cwd, path, { named: true });

  const roots = await Promise.all([cwd, spaceFolder].map((path) => path && realpath(path).catch(() => null)));
  const files = new Map<string, TurnDeliverable>();
  const owned = new Set<string>();
  for (const [path, candidate] of candidates) {
    if (skipDeliverable(path)) continue;
    const metadata = await lstat(path).catch(() => null);
    if (!metadata?.isFile()) continue;
    const canonical = await realpath(path).catch(() => null);
    if (!canonical || skipDeliverable(canonical)) continue;
    const existing = files.get(canonical);
    const modifiedDuringTurn = metadata.mtimeMs >= from && metadata.mtimeMs < to + 1;

    // The reply can prioritize files anywhere. It is evidence of a write only inside the workspace.
    if (!candidate.change && !candidate.written && !existing) {
      if (!modifiedDuringTurn || (!candidate.media && !roots.some((root) => {
        if (!root || root === sep || root === home) return false;
        const rel = relative(root, canonical);
        return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
      }))) continue;
    }
    if (candidate.written || candidate.media || candidate.change === "changed") owned.add(canonical);
    const madeDuringTurn = metadata.birthtimeMs >= from && metadata.birthtimeMs < to + 1;
    files.set(canonical, {
      path: canonical,
      kind: kindOf(canonical),
      size: metadata.size,
      change: candidate.change ?? existing?.change ?? (madeDuringTurn ? "made" : "changed"),
      ...(candidate.named || existing?.named ? { named: true } : {}),
    });
  }
  const unowned = [...files.values()].filter((file) => !owned.has(file.path));
  if (unowned.length > 0) {
    const kept = new Set((await keep(unowned.map(({ path, size }) => ({ path, size })))).map((file) => file.path));
    for (const file of unowned) if (!kept.has(file.path)) files.delete(file.path);
  }
  return { files: rankDeliverables([...files.values()]).slice(0, DELIVERABLES_MAX), totalFiles: files.size };
}
