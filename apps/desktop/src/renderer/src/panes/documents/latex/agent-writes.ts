import type { SessionEvent } from "@realm/contracts";
import { rpc } from "../../../rpc/client";

/** Tools that write a file the path in their input names. An ACP agent's call says so by its kind. */
const WRITING_TOOLS: ReadonlySet<string> = new Set(["Edit", "MultiEdit", "Write"]);

/** How long after an agent's write call a change to the file on disk is still taken as that write:
 *  a call can wait for the person to allow it. */
export const AGENT_WRITE_MS = 120_000;

/** `named` as a whole path: as it is when it starts with "/", else under `cwd`. Null when it is
 *  relative and the session's folder is not known, since then it could be any file of that name. */
export function wholePath(named: string, cwd: string | undefined): string | null {
  if (named.startsWith("/")) return normalized(named);
  return cwd?.startsWith("/") ? normalized(`${cwd}/${named}`) : null;
}

function normalized(p: string): string {
  const parts: string[] = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop(); else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** The paths a Codex `apply_patch` writes: each change's own, and where an update moves its file to. */
function patchPaths(changes: unknown): string[] {
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((c: { path?: unknown; kind?: { move_path?: unknown } }) =>
    [c?.path, c?.kind?.move_path].filter((p): p is string => typeof p === "string"));
}

/**
 * Whether `event` is an agent's call to write the file at the absolute path `file`. A relative path in
 * the call is read under `cwd`, the folder the agent works in.
 */
export function writesFile(event: SessionEvent, file: string, cwd?: string): boolean {
  if (event.type !== "tool_call") return false;
  const { name, input, kind, paths } = event.payload;
  const named = (p: unknown) => typeof p === "string" && wholePath(p, cwd) === file;
  if (kind === "edit") return paths?.some(named) ?? false;
  if (name === "apply_patch") return patchPaths(input.changes).some(named);
  if (!WRITING_TOOLS.has(name)) return false;
  return named(input.file_path) || named(input.path);
}

/**
 * When an agent last asked to write `file`, as session events arrive. Only a call that names the file,
 * by its whole path or by one under the session's own folder (`cwdOf`), counts, so a change from git,
 * another editor or a shell command is never taken for the agent's.
 */
export function watchAgentWrites(file: string, cwdOf: (sessionId: string) => string | undefined = () => undefined): { wroteLately: (now?: number) => boolean; stop: () => void } {
  let at = -Infinity;
  const stop = rpc().on("session.event", (ev) => { if (writesFile(ev.event, file, cwdOf(ev.sessionId))) at = Date.now(); });
  return { wroteLately: (now = Date.now()) => now - at <= AGENT_WRITE_MS, stop };
}
