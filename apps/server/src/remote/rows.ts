import { basename } from "node:path";
import {
  appendDelta, bareToolName, isImageMime, mimeForPath, toolMediaPath, goalTurnLabel, hostMark, moveFailedSentence, normalizeHandle, permissionCommand, realmToolSummary, TEAM_MESSAGE_TOOL, teammateByHandle, teammateWords, writeAccessLine,
  type AskCard, type AskQuestion, type Host, type MoveStep, type PendingMove, type QueuedPrompt, type SessionEvent, type SessionEventType, type StoredSessionEvent, type TabCard,
} from "@realm/contracts";
import { givenAttachmentName } from "@realm/contracts/src/temp-attachments";
import type { PendingMove as PhonePendingMove, QueuedMessage, Row, SessionComputer, TabCard as PhoneTabCard, Todo } from "@realm/remote";
import { parseTodos, questionOf } from "@realm/view";

/**
 * Folds a session's events into the rows a phone draws (PROTOCOL.md §8). Every event kind is named in
 * the switch below with a `never` default, so a kind added to `SessionEventSchema` fails typecheck here
 * until someone decides what the phone shows for it — the phone can never silently drop one.
 *
 * Phase 1's summaries are deliberately small; Phase 2 replaces `summarize` with the desktop's own
 * `toolSummary()`, moved out of the renderer so the two can never disagree.
 */

/** Tools whose card is the request itself — drawing their tool row too would show one thing twice. */
const REQUEST_TOOLS = new Set(["AskUserQuestion", "ExitPlanMode"]);
const DETAIL_LIMIT = 2_000;
/** A plan is read on the phone, not glanced at, so it keeps far more than a tool's detail does. */
const PLAN_LIMIT = 32_000;

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
/** The end of a path, which names its file: the folders at its start are what a short line can lose. */
const clipStart = (s: string, n: number): string => (s.length <= n ? s : `…${s.slice(s.length - n + 1)}`);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const withModel = (what: string, model: string | null): string => (model ? `${what} (${model})` : what);

export function summarize(name: string, input: Record<string, unknown>): string {
  const first = (...keys: string[]) => { for (const k of keys) { const v = str(input[k]); if (v) return v; } return null; };
  const line = (s: string) => clip(s.split("\n")[0]!.trim(), 120);
  const realm = realmToolSummary(name, input);
  if (realm !== null) return realm ? line(realm) : name;
  switch (name) {
    case "Bash": return line(first("command") ?? name);
    case "Read": case "Write": case "Edit": case "MultiEdit": case "NotebookEdit": return clipStart((first("file_path", "notebook_path", "path") ?? name).split("\n")[0]!.trim(), 120);
    case "Grep": case "Glob": return line(first("pattern") ?? name);
    case "WebFetch": return line(first("url") ?? name);
    // A search names its query; Codex's, which also opens pages, may name the page instead.
    case "WebSearch": return line(first("query", "url") ?? name);
    case "Task": case "Agent": return line(withModel(first("description", "prompt") ?? name, str(input.model)));
    case "TodoWrite": return "Updated the to-do list";
    case "Skill": return line(first("skill", "command") ?? name);
    case "exec_command": return line(first("command") ?? name);
    case "apply_patch": {
      const paths = (Array.isArray(input.changes) ? input.changes : []).map((c) => str((c as { path?: unknown } | null)?.path)).filter((p) => p !== null);
      if (paths.length === 0) return name;
      return clipStart(paths[0]!, 120) + (paths.length > 1 ? ` +${paths.length - 1} more` : "");
    }
  }
  const bare = bareToolName(name);
  if (bare === "agent_start" || bare === "agent_run") {
    const constraints = input.constraints as { model?: unknown } | undefined;
    return line(withModel(first("title", "goal") ?? name, str(constraints?.model)));
  }
  for (const v of Object.values(input)) { const s = str(v); if (s) return line(s); }
  return name;
}

/** What a call does to the file it names, as the desktop's line for a running agent says it. */
const FILE_ACTION: Record<string, string> = { Read: "Reading", Write: "Writing", Edit: "Editing", MultiEdit: "Editing", NotebookEdit: "Editing" };

/** What a running session is doing, from its newest call, as the desktop's line for it says: the call's
 *  own account of itself where it gives one (Claude's Bash: "Run the test suite"), a file by its name
 *  with what is being done to it ("Editing HomeView.swift"), else the call's summary. */
export function doingWords(name: string, input: Record<string, unknown>): string {
  const said = str(input.description);
  if (said) return clip(said.split("\n")[0]!.trim(), 120);
  const path = FILE_ACTION[name] ? str(input.file_path) ?? str(input.notebook_path) ?? str(input.path) : null;
  if (path) return `${FILE_ACTION[name]} ${basename(path.split("\n")[0]!.trim())}`;
  return summarize(name, input);
}

/** The longest command or path a request row carries whole; past it the phone only opens the chat. */
const COMMAND_LIMIT = 300;
/** A line break, or any character that could hide or reorder what the row shows. */
const HIDDEN = /[\u0000-\u001f\u007f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;

/**
 * The whole of what allowing a permission runs, for a phone to show over Go ahead: a shell command, or
 * the file a write or read touches, only when it is one short line the row can show in full. Anything
 * else is left out, and the phone then only opens the chat, since `summary` keeps just a first line.
 */
export function wholeCommand(name: string, input: Record<string, unknown>): string | undefined {
  let value: unknown;
  switch (name) {
    case "Bash": case "exec_command": value = input.command; break;
    case "Read": case "Write": case "Edit": case "MultiEdit": case "NotebookEdit": value = input.file_path ?? input.notebook_path ?? input.path; break;
    default: return undefined;
  }
  if (typeof value !== "string") return undefined;
  const command = value.trim();
  return command !== "" && command.length <= COMMAND_LIMIT && !HIDDEN.test(command) ? command : undefined;
}

type RequestRow = Extract<Row, { kind: "request" }>;
type Question = NonNullable<RequestRow["questions"]>[number];
type PlanRow = Extract<Row, { kind: "plan" }>;

/** A yes-or-no question carries no options on its card; the desktop draws Yes and No, and so does
 *  this, so a phone that knows no `confirm` can still answer one. */
const CONFIRM_OPTIONS = [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }];

/** One of the card's questions, in the phone's shape: what Phase 1 sent, and what the card adds. */
function questionRow(q: AskQuestion): Question {
  const options = q.kind === "confirm" && !q.options?.length ? CONFIRM_OPTIONS
    : (q.options ?? []).map((o) => ({ label: o.label, ...(o.description ? { description: o.description } : {}), ...(o.value !== o.label ? { value: o.value } : {}) }));
  return {
    question: q.prompt, header: q.header ?? "", multiSelect: q.kind === "multi", options,
    id: q.id, kind: q.kind, allowOther: q.allowOther === true, secret: q.secret === true,
    ...(q.required ? { required: true } : {}), ...(q.detail ? { detail: q.detail } : {}),
    ...(q.placeholder ? { placeholder: q.placeholder } : {}), ...(q.default !== undefined ? { default: q.default } : {}),
  };
}

/** A tab's card as a phone is told it: the pane, and what it came to, never what was read of it. */
export function phoneTabCard(c: TabCard, home: string | null): PhoneTabCard {
  return {
    itemId: c.itemId, kind: c.kind, title: c.title, ...(c.url ? { url: c.url } : {}), ...(c.path ? { path: c.path } : {}),
    ...(c.cwd ? { cwd: tilde(c.cwd, home) } : {}), ...(c.program ? { program: c.program } : {}),
    bytes: c.bytes, truncated: c.truncated, ...(c.closed ? { closed: true } : {}),
  };
}

/** A message waiting in the Mac's queue, as its user row will read once it goes out: each file named as
 *  the person named it, without the prefix a phone's or a paste's file was written under. */
export function queuedMessage(q: QueuedPrompt, attachmentsDir: string | null): QueuedMessage {
  return {
    id: q.id, text: q.text, at: q.ts, held: q.held,
    attachments: q.attachments.map((a) => ({ path: a.path, name: givenAttachmentName(a.path, attachmentsDir), mime: a.mime })),
  };
}

/** A move waiting behind the turn or under way, its target named as the phone's `session.move` names it. */
export function pendingMove(m: PendingMove | null | undefined): PhonePendingMove | null {
  if (!m) return null;
  const to = m.to.kind === "environment" ? { kind: "checkout" as const, environmentId: m.to.environmentId } : { kind: "worktree" as const };
  return { moveId: m.moveId, to, step: m.step };
}

/** The computer `hostId` names, as the desktop's machine chip names and marks it. One this Mac has no
 *  record of any more is "Another computer", as the chip says. */
export function sessionComputer(hostId: string, hosts: readonly Host[]): SessionComputer {
  const h = hosts.find((x) => x.id === hostId);
  if (h) return { id: h.id, name: h.name, kind: h.kind, driver: h.driver?.name ?? null, mark: hostMark(h) };
  return { id: hostId, name: "Another computer", kind: "unknown", driver: null, mark: "cloud" };
}

/** A path as the Mac's home shortens it. */
export const tilde = (path: string, home: string | null): string => (home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path);

/** What a move's progress row says at each step. */
const MOVE_STEP_LABEL: Record<MoveStep, string> = {
  preflight: "Checking", freeze: "Pausing the agent", snapshot: "Saving a checkpoint",
  place: "Setting up the checkout", boot: "Starting the agent", commit: "Finishing",
};

/** What a projector needs of the session's space's Team to say who a `team_message` went to. */
export type TeamMember = { id: string; handle: string; lead: boolean };

/** Who asks, as the desktop's card names them: the agent, or a server by the name the person gave it. */
const askerOf = (card: AskCard): string => (card.asker.kind === "server" ? `${card.asker.name}'s MCP server` : card.asker.name);

/** A turn's files made, one notice that names the first three. */
function madeRow(settledAt: number, seq: number, files: { path: string; size: number }[], totalFiles: number): Row {
  const names = files.slice(0, 3).map((f) => f.path.split("/").pop()).join(", ");
  const more = totalFiles > 3 ? ", …" : "";
  return { key: `m:${settledAt}`, seq, kind: "notice", text: `Made ${totalFiles} ${totalFiles === 1 ? "file" : "files"}: ${names}${more}`, files: files.map((f) => ({ path: f.path, size: f.size })) };
}

/** The picture a tool call names by path (a `Read` of a screenshot, a generated image), as the
 *  tool row's media. Pictures only: a phone draws these inline, and `session.file` serves a tool's
 *  file only when this names it. */
export function toolCallPicture(name: string, input: Record<string, unknown>): { path: string; mime: string } | null {
  const path = toolMediaPath(name, input);
  const mime = path === null ? "" : mimeForPath(path);
  return path !== null && isImageMime(mime) ? { path, mime } : null;
}

export class SessionProjector {
  /** Insertion order is transcript order; replacing a key keeps its place, which is how a streamed
   *  message or an answered request updates where it stands. */
  private rows = new Map<string, Row>();
  private lastSeq = 0;
  /** The newest plan the agent kept, which a plan's approval carries. */
  private lastPlan: PlanRow | null = null;
  /** The suggested next message, the desktop's way: the newest `prompt_hint`, until a message is sent. */
  private hinted: { text: string; throughSeq: number } | null = null;
  /** The session's space's teammates, which a message to `lead` or `@cto` is resolved against. */
  private team: readonly TeamMember[] = [];
  /** The agent's to-do list as its newest TodoWrite wrote it. */
  private plan: Todo[] = [];
  /** The turns, by `settledAt`, whose `turn_deliverables` row stands: a `files_made` swept for one later
   *  lists only its media, and must not take the row back. */
  private delivered = new Set<number>();

  /** `attachmentsDir` is the Realm home's `tmp/attachments`: a file there was written under a random
   *  prefix, which a row leaves out of its name. `home` is the Mac's home folder, which the paths under
   *  a moved line are shortened against. */
  constructor(private readonly o: { attachmentsDir: string | null; home?: string } = { attachmentsDir: null }) {}

  /** Sets the Team a `team_message` is resolved against, before the history is folded. */
  knowTeam(team: readonly TeamMember[]): void { this.team = team; }

  /** The latest persisted seq seen — what a live event must be newer than to count. */
  get seq(): number { return this.lastSeq; }

  /** The suggested next message, or null. */
  get hint(): string | null { return this.hinted?.text ?? null; }

  /** The agent's to-do list as it stands, as the desktop's strip above the prompter draws it. */
  get todos(): Todo[] { return this.plan; }

  all(): Row[] { return [...this.rows.values()]; }

  /** Applies one event (persisted, or ephemeral with seq -1) and returns the rows it changed. */
  apply(stored: StoredSessionEvent): Row[] {
    const ephemeral = stored.seq < 0;
    if (!ephemeral) {
      if (stored.seq <= this.lastSeq) return [];
      this.lastSeq = stored.seq;
    }
    const seq = this.lastSeq;
    const put = (row: Row): Row[] => { this.rows.set(row.key, row); return [row]; };
    const ev = stored.event as SessionEvent;
    const type: SessionEventType = ev.type;
    switch (ev.type) {
      // Anything sent makes the suggestion about a turn that is no longer the last one. What was sent
      // with it stays on the Mac: the row names each file as the person named it, and `session.file`
      // previews one.
      case "user_message": {
        this.hinted = null;
        // A turn the goal sent itself is the desktop's one attributed line, never a bubble the person
        // would believe they typed; the prompt behind it waits under a tap, as it does there.
        if (ev.payload.delegation?.kind === "reports") return [];
        if (ev.payload.goal) {
          return put({ key: `u:${seq}`, seq, kind: "notice", text: goalTurnLabel(ev.payload.goal), detail: ev.payload.text, goal: ev.payload.goal });
        }
        // The team board's own words, which name it, are a line for the same reason.
        if (ev.payload.board) return put({ key: `u:${seq}`, seq, kind: "notice", text: ev.payload.text });
        const files = ev.payload.attachments.map((a) => ({ path: a.path, name: givenAttachmentName(a.path, this.o.attachmentsDir), mime: a.mime }));
        const teammateId = ev.payload.from?.teammateId;
        const tabs = ev.payload.tabs?.map((t) => phoneTabCard(t, this.o.home ?? null)) ?? [];
        return put({
          key: `u:${seq}`, seq, kind: "user", text: teammateId ? teammateWords(ev.payload.text) : ev.payload.text,
          ...(files.length ? { attachments: files } : {}), ...(tabs.length ? { tabs } : {}), ...(teammateId ? { teammateId } : {}),
          ...(ev.payload.spoken ? { spoken: true as const } : {}),
        });
      }
      case "assistant_delta": {
        const key = `m:${ev.payload.messageId}`;
        const prev = this.rows.get(key);
        const text = appendDelta(prev?.kind === "assistant" && prev.streaming ? prev.text : "", ev.payload.delta, ev.payload.at);
        return put({ key, seq, kind: "assistant", text, streaming: true });
      }
      case "assistant_text": return put({ key: `m:${ev.payload.messageId}`, seq, kind: "assistant", text: ev.payload.text, streaming: false });
      case "thinking": return put({ key: `k:${ev.payload.messageId}`, seq, kind: "thinking", text: ev.payload.text });
      case "tool_call": {
        if (REQUEST_TOOLS.has(ev.payload.name)) return [];
        const { input } = ev.payload;
        // Each TodoWrite restates the whole list; a sub-agent's is its own, not the session's. An
        // empty or unreadable one drops the list rather than reaching back for an older one.
        if (ev.payload.name === "TodoWrite" && !ev.payload.parentToolUseId) this.plan = parseTodos(input) ?? [];
        const to = bareToolName(ev.payload.name) === TEAM_MESSAGE_TOOL && typeof input.to === "string" ? input.to : null;
        const teammate = to === null ? null : teammateByHandle(this.team, to);
        const picture = toolCallPicture(ev.payload.name, input);
        return put({
          key: `t:${ev.payload.toolUseId}`, seq, kind: "tool", name: ev.payload.name, summary: summarize(ev.payload.name, input), state: "running", detail: null,
          ...(picture ? { media: [picture] } : {}),
          ...(to !== null ? { teammate: {
            id: teammate?.id ?? null, handle: teammate?.handle ?? normalizeHandle(to),
            message: teammateWords(typeof input.message === "string" ? input.message : ""),
          } } : {}),
        });
      }
      case "tool_result": {
        const prev = this.rows.get(`t:${ev.payload.toolUseId}`);
        if (prev?.kind !== "tool") return [];
        // A message to a teammate that was refused is drawn as the tool call it was, with its error.
        const { teammate: _sent, ...plain } = prev;
        const images = ev.payload.images ?? [];
        return put({ ...(ev.payload.isError ? plain : prev), seq, state: ev.payload.isError ? "error" : "done", detail: clip(ev.payload.content, DETAIL_LIMIT),
          ...(images.length ? { media: [...prev.media ?? [], ...images] } : {}) });
      }
      case "background_task": return put({ key: `e:${seq}:${ev.payload.toolUseId}`, seq, kind: "notice", text: ev.payload.status === "running" ? "A background task started" : "A background task stopped" });
      case "permission_request": {
        // A question is told apart by Realm's own card, as the desktop tells it (`questionOf`); one
        // Realm declined itself is nobody's to answer.
        const asked = questionOf(ev.payload);
        const card = asked && asked.refused === undefined ? asked : null;
        const { input } = ev.payload;
        // A command is read whole before it is allowed, as a plan is.
        const whole = permissionCommand(ev.payload);
        const summary = whole ? clip(whole, PLAN_LIMIT)
          : ev.payload.writeRoot ? writeAccessLine(ev.payload.writeRoot) : summarize(ev.payload.toolName, input);
        // Today's Go ahead shows only this, so it is withheld when allowing also grants a folder, or the
        // command the summary shows is not the one this reads.
        const short = wholeCommand(ev.payload.toolName, input);
        const command = ev.payload.writeRoot || (whole && short !== whole.trim()) ? undefined : short;
        return put({
          key: `r:${ev.payload.requestId}`, seq, kind: "request", requestId: ev.payload.requestId, tool: ev.payload.toolName, title: ev.payload.title,
          summary, state: "pending", questions: card ? card.questions.map(questionRow) : null,
          ...(command !== undefined ? { command } : {}),
          ...(card ? { asker: askerOf(card), ...(card.message ? { message: card.message } : {}) } : {}),
          ...(ev.payload.toolName === "ExitPlanMode" ? { plan: {
            text: typeof input.plan === "string" ? clip(input.plan, PLAN_LIMIT) : this.lastPlan?.text ?? null,
            steps: this.lastPlan?.steps ?? null,
          } } : {}),
        });
      }
      case "permission_response": {
        const prev = this.rows.get(`r:${ev.payload.requestId}`);
        if (prev?.kind !== "request") return [];
        return put({ ...prev, seq, state: ev.payload.decision === "deny" ? "denied" : "allowed", ...(ev.payload.answers ? { answers: ev.payload.answers } : {}) });
      }
      case "delegation_completed": {
        const count = ev.payload.members.length;
        return put({ key: `dg:${ev.payload.id}`, seq, kind: "notice",
          text: `${count} sub-agent${count === 1 ? "" : "s"} finished`,
          detail: ev.payload.members.map((m) => `${m.title} (${m.outcome})${m.summary ? `\n${m.summary}` : ""}`).join("\n\n") });
      }
      case "error": return put({ key: `e:${seq}`, seq, kind: "error", text: ev.payload.message, hint: ev.payload.fix?.hint ?? ev.payload.fix?.title ?? null });
      case "handoff": return put({ key: `e:${seq}`, seq, kind: "notice", text: `Handed over from ${ev.payload.from} to ${ev.payload.to}` });
      case "compacted": return put({ key: `e:${seq}`, seq, kind: "notice", text: "Context compacted" });
      case "design_edit": return put({ key: `e:${seq}`, seq, kind: "notice", text: `Applied design edit · ${ev.payload.label}` });
      case "context_reset": return put({ key: `e:${seq}`, seq, kind: "notice", text: ev.payload.note || "The agent started a fresh context" });
      // The phone tells the line; its Undo is the desktop's, where the person can see what it undoes.
      case "access_changed": return put({ key: `e:${seq}`, seq, kind: "notice", text: ev.payload.note });
      case "space_made": case "signin_filled": return put({ key: `e:${seq}`, seq, kind: "notice", text: ev.payload.note });
      // A move's progress and how it ended are one row, so the line that said where it had got to
      // becomes the line that says how it went.
      case "moving": return put({ key: `mv:${ev.payload.moveId}`, seq, kind: "notice", text: `Moving · ${MOVE_STEP_LABEL[ev.payload.step]}`, move: "moving" });
      case "moved": {
        const { from, to } = ev.payload;
        return put({
          key: `mv:${ev.payload.moveId}`, seq, kind: "notice", text: ev.payload.note,
          detail: `${tilde(from.cwd, this.o.home ?? null)} → ${tilde(to.cwd, this.o.home ?? null)}`, move: "moved",
        });
      }
      // The note leads with the sentence every surface shows; what follows it, the rollback lines, and
      // the Mac's reason, git's own words often, wait under it for a tap.
      case "move_failed": {
        const { step, reason, note, from } = ev.payload;
        const sentence = moveFailedSentence({ step, from });
        const rest = note.startsWith(sentence) ? note.slice(sentence.length).trim() : "";
        return put({ key: `mv:${ev.payload.moveId}`, seq, kind: "notice", text: sentence, detail: rest ? `${reason}\n${rest}` : reason, move: "failed" });
      }
      case "plan": {
        const row: PlanRow = { key: `p:${ev.payload.planId}`, seq, kind: "plan", text: ev.payload.text ?? null, steps: ev.payload.steps ?? null };
        this.lastPlan = row;
        return put(row);
      }
      // The files a turn changed, in one line; `session.changes` opens them by the checkpoint.
      case "turn_changes": {
        const { files, totalFiles } = ev.payload;
        const names = files.slice(0, 3).map((f) => f.path.split("/").pop()).join(", ");
        const more = totalFiles > 3 ? ", …" : "";
        return put({ key: `c:${ev.payload.checkpointId}`, seq, kind: "notice", text: `Changed ${totalFiles} ${totalFiles === 1 ? "file" : "files"}: ${names}${more}`, checkpointId: ev.payload.checkpointId });
      }
      // The media a turn left behind (screenshots, renders, downloads), one notice per turn. The files
      // stay on the Mac: the row names them, and `session.file` previews one.
      case "files_made":
        if (this.delivered.has(ev.payload.settledAt)) return [];
        return put(madeRow(ev.payload.settledAt, seq, ev.payload.files, ev.payload.totalFiles));
      // Everything the turn made or changed, the desktop's "Made in this turn": a report or a PDF as well
      // as its media, so it takes the place of the turn's `files_made` row.
      case "turn_deliverables":
        if (ev.payload.files.length === 0) return [];
        this.delivered.add(ev.payload.settledAt);
        return put(madeRow(ev.payload.settledAt, seq, ev.payload.files, ev.payload.totalFiles));
      // Forward only, as the desktop's prompter has it: a hint written for an earlier turn can land
      // after a newer one, and the newer one wins. It is no row; `session.hint` carries it.
      case "prompt_hint":
        if (!this.hinted || this.hinted.throughSeq <= ev.payload.throughSeq) this.hinted = { text: ev.payload.text, throughSeq: ev.payload.throughSeq };
        return [];
      // Carried elsewhere, or not drawn on the phone: status travels as `session.status`; usage, init,
      // feedback and the account's rate limits are desktop detail, and so is the summary.
      case "status": case "usage": case "init": case "feedback": case "summary": case "retrying": case "rate_limit":
        return [];
      default: {
        const unhandled: never = ev;
        return put({ key: `e:${seq}:${type}`, seq, kind: "unknown", type: String((unhandled as { type: string }).type) });
      }
    }
  }
}
