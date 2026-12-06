import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { agentLabel, type AgentKind } from "@realm/contracts";
import { claudeExecutable } from "@realm/adapters";
import { agentBin } from "../cli/bins";
import { resolveInstall } from "../cli/provenance";
import { shellQuote } from "../ctl/commands";
import { RpcError } from "../store/rows";

/**
 * The command line that shows one session in its agent's own TUI (Native terminal).
 *
 * Claude resumes by id (`--resume`), and a session that has never run starts under an id Realm picks
 * (`--session-id`), so the conversation the TUI begins is the one Realm resumes afterwards. Codex
 * resumes a thread it already has (`codex resume <id>`) and cannot be told an id up front, so a Codex
 * session needs one turn from the chat first. The ACP engines have no resume a person can type, and
 * the fake engine has no TUI at all.
 */
export type TuiLaunch = {
  command: string;
  /** Set when the TUI starts a conversation Realm had no id for: the session takes this id, and gives
   *  it back on close if the TUI never wrote a turn under it. */
  claimedId: string | null;
};

export async function tuiLaunch(s: { agentKind: AgentKind; providerSessionId: string | null }, env: NodeJS.ProcessEnv, face?: "light" | "dark"): Promise<TuiLaunch> {
  if (s.agentKind === "claude") {
    const file = await claudeExecutable({ env });
    if (!file) throw notInstalled(s.agentKind);
    const unset = PARENT_SESSION_MARKERS.filter((k) => env[k] !== undefined).flatMap((k) => ["-u", k]);
    // Claude's ANSI themes draw in the terminal's sixteen colours, which Realm sets from its own
    // theme. Passed as flag settings, which layer over the user's for this process and are never written.
    const theme = face ? ["--settings", JSON.stringify({ theme: `${face}-ansi` })] : [];
    const line = (args: string[]) => [...(unset.length ? ["env", ...unset] : []), file, ...theme, ...args].map(shellQuote).join(" ");
    if (s.providerSessionId) return { command: line(["--resume", s.providerSessionId]), claimedId: null };
    const id = randomUUID();
    return { command: line(["--session-id", id]), claimedId: id };
  }
  if (s.agentKind === "codex") {
    if (!s.providerSessionId) throw new RpcError("BAD_REQUEST", "Send this Codex session one message in Chat view first, then switch to Native terminal.");
    const bin = agentBin("codex", env);
    const found = await resolveInstall(bin, env);
    if (!found) throw notInstalled(s.agentKind);
    return { command: [found.path, "resume", s.providerSessionId].map(shellQuote).join(" "), claimedId: null };
  }
  throw new RpcError("BAD_REQUEST", `Native terminal isn't available for ${agentLabel(s.agentKind)} sessions yet.`);
}

/**
 * What a Claude Code session sets for the processes under it. A Realm started from inside one (a dev
 * build an agent runs) hands them to every shell, and a TUI that inherits them takes itself for that
 * session's child: it stops saving its transcript, so nothing it does would reach Realm's next resume.
 */
const PARENT_SESSION_MARKERS = [
  "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_CHILD_NOTES_DIR", "CLAUDE_CODE_MESSAGING_SOCKET", "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_EXECPATH", "CLAUDE_PID",
] as const;

const notInstalled = (kind: AgentKind) =>
  new RpcError("CLI_NOT_INSTALLED", `${agentLabel(kind)} isn't on this Mac, so there is no terminal app to show.`);

/**
 * Whether Claude wrote a transcript for `id` under `cwd` — where `--resume` looks first, in the config
 * folder the session's account uses. A TUI quit before its first prompt writes none, and an id with no
 * transcript behind it is one Realm's next resume would fail on.
 */
export function claudeTranscriptExists(id: string, cwd: string, env: NodeJS.ProcessEnv): boolean {
  const configDir = env.CLAUDE_CONFIG_DIR?.trim() || join(env.HOME ?? homedir(), ".claude");
  let real = cwd;
  try { real = realpathSync(cwd); } catch { /* a cwd that is gone keeps its own spelling */ }
  return existsSync(join(configDir, "projects", real.replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`));
}
