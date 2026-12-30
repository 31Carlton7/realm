import type { SessionEvent } from "@realm/contracts";
import { rpc } from "../../../rpc/client";

/** Tools that write a file the path in their input names. An ACP agent's call says so by its kind. */
const WRITING_TOOLS: ReadonlySet<string> = new Set(["Edit", "MultiEdit", "Write"]);

/** How long after an agent's write call a change to the file on disk is still taken as that write:
 *  a call can wait for the person to allow it. */
export const AGENT_WRITE_MS = 120_000;

/** Whether `event` is an agent's call to write the file at the absolute path `file`. */
export function writesFile(event: SessionEvent, file: string): boolean {
  if (event.type !== "tool_call") return false;
  const { name, input, kind, paths } = event.payload;
  if (kind === "edit") return paths?.includes(file) ?? false;
  if (!WRITING_TOOLS.has(name)) return false;
  return input.file_path === file || input.path === file;
}

/**
 * When an agent last asked to write `file`, as session events arrive. Only a call that names the file
 * by its whole path counts, so a change from git, another editor or an agent that named it some other
 * way is never taken for the agent's.
 */
export function watchAgentWrites(file: string): { wroteLately: (now?: number) => boolean; stop: () => void } {
  let at = -Infinity;
  const stop = rpc().on("session.event", (ev) => { if (writesFile(ev.event, file)) at = Date.now(); });
  return { wroteLately: (now = Date.now()) => now - at <= AGENT_WRITE_MS, stop };
}
