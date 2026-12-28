import type { Block, PendingPermission, Transcript } from "../panes/session/transcript-model";
import { toolSummary } from "../panes/session/tool-summary";
import { ReplyReader, takeSentences } from "./reply-reader";

/** The least time between two spoken tool statuses: an agent running ten reads in a row is one
 *  "reading" and then quiet, not ten. */
export const TOOL_STATUS_GAP_MS = 6000;

const basename = (p: string): string => p.split("/").filter(Boolean).pop() ?? p;

const errorKey = (b: Extract<Block, { kind: "error" }>): string => `${b.ts}:${b.message}`;

/** What a tool call sounds like, said in passing while the agent works. Null where saying it would
 *  only be noise (planning, or asking: the question is read on its own). */
export function toolStatus(name: string, input: Record<string, unknown>): string | null {
  const str = (k: string) => (typeof input[k] === "string" && (input[k] as string).trim() ? (input[k] as string).trim() : null);
  const at = name.lastIndexOf("__");
  const bare = at < 0 ? name : name.slice(at + 2);
  switch (bare) {
    case "Bash": case "exec_command": {
      const what = str("description");
      return what ? `${what.replace(/\.$/, "")}.` : "Running a command.";
    }
    case "Read": return str("file_path") ? `Reading ${basename(str("file_path")!)}.` : "Reading a file.";
    case "Write": case "Edit": case "MultiEdit": case "NotebookEdit": case "apply_patch": {
      const path = str("file_path") ?? str("notebook_path");
      return path ? `Editing ${basename(path)}.` : "Editing files.";
    }
    case "Grep": case "Glob": return "Searching the code.";
    case "WebFetch": case "WebSearch": case "web_search": return "Looking on the web.";
    case "Task": case "Agent": return "Handing part of this to a sub-agent.";
    case "TodoWrite": case "update_plan": case "AskUserQuestion": case "ui_ask": return null;
    default: {
      const subject = toolSummary(name, input);
      return subject && subject.length <= 60 && !subject.includes("\n") ? `Working on ${subject}.` : "Working.";
    }
  }
}

/** The longest command or path read out whole. Past it only the start is said, and a yes does not allow. */
export const LONGEST_READ_ALOUD = 160;
const START_READ_ALOUD = 80;

const READ_TOOLS = new Set(["Read", "Glob", "Grep", "LS"]);

/** What a permission would do, from the request's own input and never from its title: for Codex the
 *  title is the model's own reason, which need not match the command it wants to run. Null when the
 *  input holds no command, path or address to say. */
function whatItWouldDo(p: PendingPermission): { verb: string; subject: string } | null {
  const str = (k: string): string | null => (typeof p.input[k] === "string" && (p.input[k] as string).trim() ? (p.input[k] as string).trim() : null);
  const command = str("command");
  if (command) {
    const cwd = str("cwd");
    return { verb: "run", subject: cwd ? `${command}, in ${cwd}` : command };
  }
  const path = str("file_path") ?? str("notebook_path") ?? str("path");
  if (path) return { verb: READ_TOOLS.has(bareName(p.toolName)) ? "read" : "change", subject: path };
  const url = str("url");
  return url ? { verb: "open", subject: url } : null;
}

const bareName = (name: string): string => { const at = name.lastIndexOf("__"); return at < 0 ? name : name.slice(at + 2); };

/** Whether a spoken yes may allow this card: only when everything it would do is said in full. Saying
 *  no is always allowed. */
export function canAllowByVoice(p: PendingPermission): boolean {
  const what = whatItWouldDo(p);
  return !!what && what.subject.length <= LONGEST_READ_ALOUD;
}

/** How a permission card is read: what is being asked, and how to answer it. The same text is the
 *  caption in the voice view, so what is heard can also be seen. */
export function permissionPrompt(p: PendingPermission, agentName: string): string {
  if (p.ask) return `${agentName} has a question for you in the chat.`;
  const what = whatItWouldDo(p);
  if (!what) return `${agentName} asks to use ${bareName(p.toolName)}, but I can't tell what it will do. Check the screen, and click Allow or Deny.`;
  if (what.subject.length > LONGEST_READ_ALOUD) {
    return `${agentName} asks to ${what.verb} something long that starts: ${what.subject.slice(0, START_READ_ALOUD)}. Check the screen, and click Allow or Deny.`;
  }
  return `${agentName} asks to ${what.verb}: ${what.subject}. Say yes or no.`;
}

/**
 * Follows a session's transcript from the moment voice mode opened and says what is new: the reply as
 * it streams, a word about the tools it runs, each permission it asks for, and a failure. What
 * `opened` holds was there already and is not read.
 */
export class Narrator {
  private readers = new Map<string, ReplyReader>();
  private seenTools = new Set<string>();
  private readPermissions = new Set<string>();
  private seenErrors = new Set<string>();
  private lastToolAt = -Infinity;

  /** The first block to read, in the transcript's own numbering (`Transcript.base`): earlier turns
   *  loaded in front while voice mode is open do not move it. */
  private from = 0;

  constructor(opened: Transcript, private agentName: string) { this.skipPast(opened); }

  /** Read only what comes after `t`. */
  skipPast(t: Transcript): void {
    // An error or a retry at the end is taken away by whatever follows it, which then has its place.
    let end = t.blocks.length;
    for (; end > 0; end--) {
      const last = t.blocks[end - 1]!;
      if (last.kind === "error") this.seenErrors.add(errorKey(last));
      else if (last.kind !== "retrying") break;
    }
    this.from = end + (t.base ?? 0);
  }

  /** What to say now, in order. `silent` is whether nothing is being said: a tool status is only
   *  worth saying then, since behind other speech it would arrive stale. */
  next(t: Transcript, now: number, silent: boolean): string[] {
    const said: string[] = [];
    for (const b of t.blocks.slice(Math.max(0, this.from - (t.base ?? 0)))) said.push(...this.block(b, now, silent && said.length === 0));
    for (const p of t.pendingPermissions) {
      if (!this.readPermissions.has(p.requestId)) {
        this.readPermissions.add(p.requestId);
        said.push(permissionPrompt(p, this.agentName));
      }
      // One card at a time: a spoken yes answers the card just read, so the next waits its turn.
      if (!p.ask) break;
    }
    return said;
  }

  /** The card a spoken yes or no would answer: the oldest one open, once it has been read out. */
  cardBeingRead(t: Transcript): PendingPermission | null {
    const card = t.pendingPermissions.find((p) => !p.ask);
    return card && this.readPermissions.has(card.requestId) ? card : null;
  }

  private block(b: Block, now: number, silent: boolean): string[] {
    if (b.kind === "assistant") {
      let reader = this.readers.get(b.messageId);
      if (!reader) { reader = new ReplyReader(); this.readers.set(b.messageId, reader); }
      return reader.feed(b.text, !b.streaming);
    }
    if (b.kind === "tool") {
      if (this.seenTools.has(b.toolUseId)) return [];
      this.seenTools.add(b.toolUseId);
      // A sub-agent's own calls are its business; its start was already said.
      if (b.parentToolUseId || b.result !== null || !silent || now - this.lastToolAt < TOOL_STATUS_GAP_MS) return [];
      const status = toolStatus(b.name, b.input);
      if (!status) return [];
      this.lastToolAt = now;
      return [status];
    }
    if (b.kind === "error") {
      if (this.seenErrors.has(errorKey(b))) return [];
      this.seenErrors.add(errorKey(b));
      const first = takeSentences(`${b.message} `).sentences[0] ?? b.message;
      return [`That failed: ${first.length > 160 ? `${first.slice(0, 157)}…` : first}`];
    }
    return [];
  }
}
