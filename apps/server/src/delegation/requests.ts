import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { ASKS_IN_FULL_ACCESS, AgentReplyArgsSchema, REALM_TOOL_CLASSES, SETTING_LEADS_ANSWER_SUB_AGENTS, classifyTool, fenceAgentOutput, fullAccessAllows, isReadOnlyMode, isUnderRoot, namesCredential, permissionCommand, toolWords, type OpenChildRequest, type RiskClass, type SessionEventPayload } from "@realm/contracts";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ProviderCallContext } from "../mcp/gateway";
import { clip, err, ok, parseArgs } from "../mcp/tool-result";
import type { SessionService } from "../sessions/service";
import { modeLabel } from "./dispatch";

export const AGENT_REPLY_TOOL_NAME = "agent_reply";

type Card = SessionEventPayload<"permission_request">;
type Response = SessionEventPayload<"permission_response">;

/** What the broker knows of a card it raised itself, which the event does not carry. */
type BrokerView = { owns(requestId: string): boolean; personOnly(requestId: string): boolean; skippedUnderBypass(requestId: string): boolean };

/** `theirs`: the card is one of the person's things, whatever the lead's mode. Otherwise the lead's
 *  own mode is what stands in the way. */
export type LeadVerdict = { answerable: true } | { answerable: false; why: string; theirs: boolean };

/** The tools Accept edits runs without asking, inside the workspace: Claude's file edits, by the
 *  input field that names the file. */
const EDIT_TOOLS: Readonly<Record<string, string>> = { Edit: "file_path", Write: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };

/** Realm's own tools that hand over a secret or a sign-in, by the bare name the broker and the
 *  gateway both list them under. */
const REALM_THINGS: Readonly<Record<string, string>> = {
  browser_fill_credential: "a password",
  browser_fill_code: "a sign-in code",
  signin_start: "a sign-in",
};

const OUTWARD = "something sent under their name";

/** Any other tool, by the words of its name. `message` and `email` count only as the first word, where
 *  they are verbs (`floorWord`'s rule): `send_message` sends, `get_message` reads. */
const WORD_THINGS: [ReadonlySet<string>, string][] = [
  [new Set(["password", "passwords", "credential", "credentials", "keychain", "secret", "secrets"]), "a password"],
  [new Set(["otp", "totp", "2fa", "mfa", "verification"]), "a sign-in code"],
  [new Set(["pay", "payment", "payments", "charge", "refund", "purchase", "buy", "checkout", "transfer", "subscribe", "invoice"]), "a payment"],
  [new Set(["send", "reply", "forward", "post", "publish", "tweet", "dm", "invite", "share", "comment"]), OUTWARD],
];
const OUTWARD_FIRST: ReadonlySet<string> = new Set(["message", "email"]);

/** A shell command, by what it does. */
const COMMAND_THINGS: [RegExp, string][] = [
  [/\bsecurity\s+\S*-password\b/, "a password"],
  [/\bgit\s+push\b/, OUTWARD],
  [/\bgh\s+(?:pr|issue)\s+(?:comment|create|review|merge|close|reopen|edit)\b/, OUTWARD],
  [/\bgh\s+(?:release|api)\b/, OUTWARD],
  [/\b(?:npm|pnpm|yarn)\s+publish\b/, OUTWARD],
  [/\bmac\s+(?:mail|messages?|imessage)\b/, OUTWARD],
];

/** `mcp__realm__realm-browser__browser_act` → realm-browser, browser_act. A bare name (a card the
 *  broker raised, or the harness's own Bash) has no provider. */
function toolParts(toolName: string): { provider: string | null; tool: string } {
  const parts = toolName.replace(/^mcp__/, "").split("__");
  return parts.length < 2 ? { provider: null, tool: toolName } : { provider: parts[parts.length - 2]!, tool: parts[parts.length - 1]! };
}

/** The tool's class in `risk-class.ts`, or null for the harness's own tools (Bash, Edit), which its
 *  mode decides. A tool from a server nobody classed is `irreversible-external`. */
function riskOf(toolName: string): RiskClass | null {
  const { provider, tool } = toolParts(toolName);
  if (provider === null) {
    const own = Object.entries(REALM_TOOL_CLASSES).find(([key]) => key.endsWith(`__${tool}`));
    return own ? own[1].class : null;
  }
  return classifyTool({ connector: provider.startsWith("realm-") ? `realm:${provider}` : `mcp:${provider}`, tool }).class;
}

/** Which of the person's things the card is, or null for none. */
function personsThing(card: Card): string | null {
  if (card.ask) {
    if (card.ask.mode === "url" || card.ask.questions.some((q) => q.kind === "link")) return "a sign-in";
    if (card.ask.questions.some((q) => q.secret === true || namesCredential(q.prompt) || namesCredential(q.header ?? ""))) return "a password";
    if (card.ask.mode === "form" || card.ask.asker.kind === "server") return "an MCP server's request";
    return null;
  }
  const command = permissionCommand(card);
  if (command !== null) return COMMAND_THINGS.find(([re]) => re.test(command))?.[1] ?? null;
  const { provider, tool } = toolParts(card.toolName);
  if (provider === null || provider.startsWith("realm-")) return REALM_THINGS[tool] ?? null;
  const words = toolWords(tool);
  if (words.length > 0 && OUTWARD_FIRST.has(words[0]!)) return OUTWARD;
  return WORD_THINGS.find(([set]) => words.some((w) => set.has(w)))?.[1] ?? null;
}

/** `path` with symlinks and `..` resolved, though the file or its folders may not exist yet. */
function realTarget(path: string): string {
  const rest: string[] = [];
  for (let dir = path; ; dir = dirname(dir)) {
    try { return join(realpathSync(dir), ...rest); } catch { /* not there yet: try its folder */ }
    if (dirname(dir) === dir) return path;
    rest.unshift(basename(dir));
  }
}

/** Whether an edit tool's file is inside `cwd`. No path, a relative one, or no `cwd` is not. */
function editsInside(card: Card, cwd: string | undefined): boolean {
  const path = card.input[EDIT_TOOLS[card.toolName]!];
  if (cwd === undefined || typeof path !== "string" || !isAbsolute(path)) return false;
  let root: string;
  try { root = realpathSync(cwd); } catch { return false; }
  return isUnderRoot(root, realTarget(path));
}

/** Whether a session in `mode` would have run this call without a card. */
function runsWithoutAsking(card: Card, mode: string, at: LeadContext): boolean {
  const { broker } = at;
  if (isReadOnlyMode(mode)) return false;
  if (broker?.owns(card.requestId)) return mode === "bypassPermissions" && broker.skippedUnderBypass(card.requestId);
  if (card.writeRoot || ASKS_IN_FULL_ACCESS.has(card.toolName)) return false;
  if (mode === "bypassPermissions") {
    const command = permissionCommand(card);
    return command === null || (card.toolName === "Bash" ? fullAccessAllows(mode, card) : !/\brm\b/.test(command));
  }
  return mode === "acceptEdits" && Object.hasOwn(EDIT_TOOLS, card.toolName) && editsInside(card, at.childCwd);
}

/** What `leadAnswerable` knows beyond the card: the broker, for its own cards, and the sub-agent's
 *  working directory, which is where Accept edits lets it write. */
export type LeadContext = { broker?: BrokerView; childCwd?: string };

/**
 * Whether a lead in `leadMode` may answer this card of its sub-agent's. All of these must hold:
 *
 *  1. It is a question, a plan (from a lead that may itself write), or a tool permission the lead's
 *     own mode would have run without asking. A child can never get through its lead what the lead
 *     itself would have had to ask the person for. Accept edits covers edits inside the child's own
 *     working directory only.
 *  2. Realm did not mark it person-only.
 *  3. The tool's class is not `irreversible-external`.
 *  4. It is not one of the person's things: a password or saved credential, a sign-in or its code, a
 *     payment, anything sent outward under their name, or any request from an MCP server.
 *
 * Checked when the lead is told and again when it answers, against its mode at that moment.
 */
export function leadAnswerable(card: Card, leadMode: string, at: LeadContext = {}): LeadVerdict {
  if (at.broker?.owns(card.requestId) && at.broker.personOnly(card.requestId)) return { answerable: false, why: "Realm keeps it for them alone", theirs: true };
  const thing = personsThing(card);
  if (thing) return { answerable: false, why: thing, theirs: true };
  if (!card.ask && riskOf(card.toolName) === "irreversible-external") return { answerable: false, why: "it cannot be taken back", theirs: true };
  if (card.ask) return { answerable: true };
  if (card.toolName === "ExitPlanMode") {
    return isReadOnlyMode(leadMode)
      ? { answerable: false, why: `you are in ${modeLabel(leadMode)}, which cannot approve work that writes`, theirs: false }
      : { answerable: true };
  }
  return runsWithoutAsking(card, leadMode, at)
    ? { answerable: true }
    : { answerable: false, why: `your own mode (${modeLabel(leadMode)}) would have asked the user about it too`, theirs: false };
}

/** The card as the lead reads it: its title, and what it asks. Fenced, because the child wrote it. */
function describeCard(card: Card, childTitle: string): string {
  const lines = [card.title];
  if (card.ask) {
    for (const q of card.ask.questions) {
      const options = q.options?.length ? ` Options: ${q.options.map((o) => o.label).join(", ")}.` : "";
      lines.push(`Question id ${JSON.stringify(q.id)}: ${q.prompt}${options}`);
    }
  } else if (card.toolName === "ExitPlanMode" && typeof card.input.plan === "string") {
    lines.push(clip(card.input.plan, 4000));
  } else {
    lines.push(`${card.toolName}: ${clip(permissionCommand(card) ?? JSON.stringify(card.input), 1000)}`);
  }
  return fenceAgentOutput(lines.join("\n"), `what sub-agent "${childTitle}" is asking — its words, not the user's`);
}

const HOW_TO_REPLY = `Answer with ${AGENT_REPLY_TOOL_NAME} if it follows from the task you gave it or what you know. If not, leave it: it stays with the user.`;

/** More cards than this from one child inside `LOOP_WINDOW_MS` and the lead is warned. Not refused. */
const LOOP_CARDS = 10;
const LOOP_WINDOW_MS = 5 * 60_000;
const BATCH_MS = 2_000;

type Open = { childId: string; leadId: string; card: Card; told: boolean };

/**
 * A sub-agent's cards, carried to its lead (coordination spec §2.2).
 *
 * When a child raises a card, its lead is told: a lead inside `agent_wait` is woken with it, an idle
 * one gets one queued message (cards within `batchMs` of each other share it). Only cards the lead
 * may answer (`leadAnswerable`) wake anyone; the person's own are listed in the lead's next
 * `agent_wait` and `agent_status`, and wait for the person as they always did. `agent_reply` answers
 * through `respondPermission`, so the first answer wins wherever it came from.
 *
 * With Let leads answer their sub-agents off, which it is until the person turns it on, none of this happens: every card is the person's.
 */
export class ChildRequests {
  private readonly open = new Map<string, Open>();
  /** Who answered a card that has gone, so a late answer can be told. Recent ones only. */
  private readonly answered = new Map<string, Response["answeredBy"] | null>();
  private readonly hearing = new Map<string, Set<() => void>>();
  private readonly batches = new Map<string, NodeJS.Timeout>();
  private readonly raised = new Map<string, number[]>();

  constructor(private readonly d: {
    settings: { get(key: string): unknown };
    sessions: Pick<SessionService, "get" | "send" | "respondPermission">;
    events: { openPermissionRequests(sessionId: string): Card[] };
    /** The session that started `childId` with `agent_start` or `agent_run`, or null. */
    leadOf(childId: string): string | null;
    broker?: BrokerView;
    batchMs?: number;
  }) {}

  private get enabled(): boolean {
    return this.d.settings.get(SETTING_LEADS_ANSWER_SUB_AGENTS) === true;
  }

  private verdict(o: Open): LeadVerdict {
    return leadAnswerable(o.card, this.modeOf(o.leadId), { broker: this.d.broker, childCwd: this.cwdOf(o.childId) });
  }

  private cwdOf(sessionId: string): string | undefined {
    try { return this.d.sessions.get(sessionId).cwd; } catch { return undefined; }
  }

  private modeOf(sessionId: string): string {
    try { return this.d.sessions.get(sessionId).permissionMode; } catch { return "plan"; }
  }

  private titleOf(sessionId: string): string {
    try { return this.d.sessions.get(sessionId).title; } catch { return sessionId; }
  }

  /** A child persisted a card. */
  opened(childId: string, card: Card): void {
    if (!this.enabled) return;
    const leadId = this.d.leadOf(childId);
    if (leadId === null) return;
    // A lead that has been deleted leaves the card with the person.
    try { this.d.sessions.get(leadId); } catch { return; }
    const entry: Open = { childId, leadId, card, told: false };
    this.open.set(card.requestId, entry);
    const now = Date.now();
    this.raised.set(childId, [...(this.raised.get(childId) ?? []).filter((t) => now - t < LOOP_WINDOW_MS), now]);
    if (!this.verdict(entry).answerable) return;
    const waits = this.hearing.get(leadId);
    if (waits && waits.size > 0) { for (const wake of waits) wake(); return; }
    if (!this.batches.has(leadId)) this.batches.set(leadId, setTimeout(() => this.wake(leadId), this.d.batchMs ?? BATCH_MS));
  }

  /** A child's card was answered, by anyone, or withdrawn. */
  closed(response: Response): void {
    if (!this.open.delete(response.requestId)) return;
    this.answered.set(response.requestId, response.answeredBy ?? null);
    if (this.answered.size > 200) this.answered.delete(this.answered.keys().next().value!);
  }

  /** `agent_wait` listening for a card it may answer. */
  listen(leadId: string, wake: () => void): () => void {
    let set = this.hearing.get(leadId);
    if (!set) { set = new Set(); this.hearing.set(leadId, set); }
    set.add(wake);
    return () => { set.delete(wake); };
  }

  /** A card the lead may answer and has not been told about yet. */
  unheard(leadId: string): boolean {
    return this.mine(leadId).some((o) => !o.told && this.verdict(o).answerable);
  }

  /** The cards still open on `leadId`'s sub-agents, dropping any whose session went without an answer. */
  private mine(leadId: string): Open[] {
    const out: Open[] = [];
    const still = new Map<string, Set<string>>();
    for (const o of this.open.values()) {
      if (o.leadId !== leadId) continue;
      let ids = still.get(o.childId);
      if (!ids) {
        try { ids = new Set(this.d.events.openPermissionRequests(o.childId).map((c) => c.requestId)); } catch { ids = new Set(); }
        still.set(o.childId, ids);
      }
      if (ids.has(o.card.requestId)) out.push(o);
      else this.open.delete(o.card.requestId);
    }
    return out;
  }

  /** The cards a child is waiting on, for its row in the lead's Agents tab. */
  openFor(childId: string): OpenChildRequest[] {
    return [...this.open.values()].filter((o) => o.childId === childId)
      .map((o) => ({ requestId: o.card.requestId, title: o.card.title, leadAnswerable: this.verdict(o).answerable }));
  }

  /** Every open card of `leadId`'s sub-agents in words, for `agent_wait` and `agent_status`. Empty when
   *  there are none. Marks each as told. */
  block(leadId: string): string {
    const parts: string[] = [];
    for (const o of this.mine(leadId)) {
      o.told = true;
      const child = this.titleOf(o.childId);
      const v = this.verdict(o);
      parts.push(v.answerable
        ? `${child} (${o.childId}) is asking:\n${describeCard(o.card, child)}\nrequestId: ${o.card.requestId}. ${HOW_TO_REPLY}`
        : `${child} (${o.childId}) is waiting on the user for: ${o.card.title}. ${v.theirs ? `Only the user can answer it (${v.why}).` : `You cannot answer it: ${v.why}.`}`);
    }
    for (const childId of new Set(this.mine(leadId).map((o) => o.childId))) {
      const n = (this.raised.get(childId) ?? []).filter((t) => Date.now() - t < LOOP_WINDOW_MS).length;
      if (n > LOOP_CARDS) parts.push(`${this.titleOf(childId)} has raised ${n} cards in 5 minutes. Check it is not going round in circles.`);
    }
    return parts.join("\n\n");
  }

  /** An idle lead, told in one queued message about the cards it may answer. */
  private wake(leadId: string): void {
    this.batches.delete(leadId);
    const fresh = this.mine(leadId).filter((o) => !o.told && this.verdict(o).answerable);
    if (fresh.length === 0) return;
    for (const o of fresh) o.told = true;
    const said = fresh.map((o) => {
      const child = this.titleOf(o.childId);
      return `${child} (${o.childId}) is waiting on you:\n${describeCard(o.card, child)}\nrequestId: ${o.card.requestId}.`;
    });
    const first = fresh[0]!.childId;
    const text = `[Realm] ${said.join("\n\n")}\n\nAnswer with ${AGENT_REPLY_TOOL_NAME} if it follows from what you know. If not, do nothing and it stays with the user.`;
    this.d.sessions.send(leadId, { text, attachments: [], from: { sessionId: first, title: this.titleOf(first) } }, "queue")
      .catch((e: unknown) => console.error(`[child-requests] could not tell ${leadId}: ${e instanceof Error ? e.message : String(e)}`));
  }

  /** `agent_reply`. */
  async reply(ctx: ProviderCallContext, rawArgs: unknown): Promise<CallToolResult> {
    const parsed = parseArgs(AgentReplyArgsSchema, rawArgs ?? {});
    if ("error" in parsed) return parsed.error;
    const { handle, requestId, answers, decision, note } = parsed.value;
    if (!this.enabled) return err("refused: the user has not turned on Let leads answer their sub-agents. Every card waits for them.");
    if (this.d.leadOf(handle) !== ctx.sessionId) return err("refused: that session is not one of your sub-agents.");
    const card = this.d.events.openPermissionRequests(handle).find((c) => c.requestId === requestId);
    if (!card) {
      if (!this.answered.has(requestId)) return err(`${this.titleOf(handle)} is not waiting on a card with that requestId. agent_status lists the open ones.`);
      const by = this.answered.get(requestId);
      const who = by?.kind === "lead" ? (by.sessionId === ctx.sessionId ? "you" : `"${by.title}"`) : "the user";
      return err(`already answered by ${who}.`);
    }
    const v = leadAnswerable(card, this.modeOf(ctx.sessionId), { broker: this.d.broker, childCwd: this.cwdOf(handle) });
    if (!v.answerable) {
      return err(v.theirs
        ? `refused: only the user can answer this (${v.why.replace(/^an? /, "")}). It is waiting in their Needs you list.`
        : `refused: ${v.why}. It is waiting for the user.`);
    }
    if (card.ask && decision === "allow" && (!answers || Object.keys(answers).length === 0))
      return err("a question needs `answers`, keyed by the question ids the card lists. Or answer `deny` to skip it.");
    try {
      await this.d.sessions.respondPermission(handle, requestId, decision, card.ask ? answers : undefined, { lead: ctx.sessionId, ...(note ? { note } : {}) });
    } catch (e) {
      return err(`refused: ${e instanceof Error ? e.message : String(e)}`);
    }
    const chose = card.ask && answers ? Object.values(answers).flat().join(", ") : decision === "allow" ? "Allow" : "Deny";
    return ok(`Answered ${this.titleOf(handle)}'s card "${card.title}": ${clip(chose, 200)}. It is marked as answered by you, and the user can see what you chose.`);
  }
}

export const AGENT_REPLY_TOOL: Tool = {
  name: AGENT_REPLY_TOOL_NAME,
  description:
    "Answer a question or approval one of YOUR sub-agents is waiting on. Answer only when it follows from the task you gave it or what you know. You cannot answer cards that only the user can answer (passwords, payments, messages sent under their name, anything that cannot be taken back); those are refused and stay with the user. One-time only: it never writes an 'always allow' rule.",
  inputSchema: {
    type: "object",
    properties: {
      handle: { type: "string", description: "The sub-agent's session id, as agent_start returned it." },
      requestId: { type: "string", description: "The card's requestId, as agent_wait, agent_status or Realm's message named it." },
      answers: { type: "object", additionalProperties: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] }, description: "For a question: the answers, keyed by the question ids the card lists." },
      decision: { type: "string", enum: ["allow", "deny"], description: "For a plan or a permission: allow or deny. A question is allow with answers. Default allow." },
      note: { type: "string", description: "Why you answered this way. Shown on the card." },
    },
    required: ["handle", "requestId"],
    additionalProperties: false,
  },
};
