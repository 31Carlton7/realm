import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import {
  AGENT_MODELS, AGENT_SUPPORTS_ASK_MODE, AGENT_SUPPORTS_PERMISSION_MODES, AGENT_SUPPORTS_PLAN_MODE, ASK_PERMISSION_MODE, DEFAULT_MODEL_LABEL,
  HANDOFF_CONTEXT_MAX, PERMISSION_MODES, PLAN_PERMISSION_MODE, agentModelName, carriedTranscript, factLines, handoffContextKey, momentInputValue,
  sessionEvent, sessionFacts, type AgentKind, type Session, type SessionEvent, type SessionEventPayload,
} from "@realm/contracts";
import type { HandoffNotesInput, ProbeResult } from "@realm/adapters";
import type { SessionsStore, SessionEventsStore } from "../store/sessions";
import type { SettingsStore } from "../store/settings";
import { transcriptForSummary } from "./summary";

/** Where a switch's hand-off notes are kept: `handoffs/<sessionId>/handoff-<n>.md`, one per switch,
 *  under Realm's home beside its other folders of its own. Named for what they are, because the name
 *  is what a Documents tab shows. */
export const handoffsRoot = (home: string): string => join(home, "handoffs");

/** How much of the end of the conversation a hand-off note quotes as it was written: the last few
 *  turns, which are what the next agent is most likely to be asked about first. */
const LAST_TURNS = 3;
const LAST_TURNS_MAX = 12_000;

export type HandOverDeps = {
  sessions: SessionsStore;
  settings: SettingsStore;
  /** Tear down the live adapter, so the next start is the new agent's. */
  stop: (sessionId: string) => Promise<void>;
  /** Put an event on the session's transcript, down the path the pump uses. */
  emit: (sessionId: string, ev: SessionEvent) => void;
};

/**
 * Move a session onto another agent IN PLACE — failover's handoff and a switch the person asked for
 * are this one move, carrying different words.
 *
 * It answers every clause of the objection `sessions.setAgent` raises once a session has run:
 *
 *  - the `providerSessionId` is CLEARED, so nothing resumes a thread the new agent never had;
 *  - `model` and `effort` are the new agent's, because model ids are per-kind and asking Codex for
 *    `claude-opus-5` is a lie the adapter would have to invent an answer to;
 *  - the conversation so far is carried as TEXT, in the context the next start reads
 *    (`handoffContextKey`), because no adapter can import another vendor's conversation;
 *  - and a `handoff` event is persisted, so the transcript states where the voice changed.
 *
 * Order matters and is load-bearing: the adapter is stopped BEFORE the row is rewritten (a live handle
 * outliving its own `agentKind` would keep pumping the old agent's events into a session that now
 * claims to be another one), and the context is written BEFORE the row moves, because `ensureLive`
 * reads both and must never see one without the other. `stillWanted` is asked once the stop has
 * settled, since the world moves while it runs. Answers whether the move happened.
 */
export async function handOver(d: HandOverDeps, session: Session, move: {
  to: AgentKind; model: string | null; effort: string | null;
  /** Left as they are when absent. */
  permissionMode?: string; accountId?: string | null;
  /** Built once the old adapter is down, so it reads every event that adapter wrote. */
  context: () => string;
  event: SessionEventPayload<"handoff">;
}, stillWanted: () => boolean = () => true): Promise<boolean> {
  await d.stop(session.id);
  if (!stillWanted()) return false;
  d.settings.set(handoffContextKey(session.id), move.context());
  d.sessions.update({
    id: session.id, agentKind: move.to, providerSessionId: null, model: move.model, effort: move.effort,
    ...(move.permissionMode !== undefined ? { permissionMode: move.permissionMode } : {}),
    ...(move.accountId !== undefined ? { accountId: move.accountId } : {}),
  });
  d.emit(session.id, sessionEvent("handoff", move.event));
  return true;
}

/**
 * A session's model by the name the picker gives it: the probe's live catalog first, Realm's curated
 * list after, the bare id where neither knows it, and the agent's own default where nothing is pinned
 * — "Claude Opus 5.5", "Codex GPT-5.6".
 */
export function modelNameOf(kind: AgentKind, model: string | null, probes: readonly ProbeResult[]): string {
  const live = probes.find((p) => p.kind === kind)?.models ?? [];
  const list: readonly { id: string; label: string }[] = live.length > 0 ? live : AGENT_MODELS[kind];
  const found = model !== null ? list.find((m) => m.id === model) : live.find((m) => m.isDefault);
  return agentModelName(kind, found?.label ?? model ?? DEFAULT_MODEL_LABEL[kind]);
}

/**
 * The permission mode a session keeps through a switch: its own where the new agent can be put in it,
 * and otherwise `fallback`, the mode a new session on that agent starts in — a fork's answer, for the
 * fork's reason: each harness names its own modes.
 */
export function modeAfterSwitch(to: AgentKind, mode: string, fallback: string): string {
  const keeps = mode === PLAN_PERMISSION_MODE ? AGENT_SUPPORTS_PLAN_MODE[to]
    : mode === ASK_PERMISSION_MODE ? AGENT_SUPPORTS_ASK_MODE[to]
    : AGENT_SUPPORTS_PERMISSION_MODES[to] && PERMISSION_MODES.some((m) => m.id === mode);
  return keeps ? mode : fallback;
}

export type HandoffNotesGenerator = (input: HandoffNotesInput, opts?: { signal?: AbortSignal }) => Promise<string>;

/** How long a switch waits for the model to write its note before the note carries the conversation
 *  verbatim instead. A message sent after the switch waits for the note, so this is how long it can
 *  wait: a note over a long session takes well under a minute, and one that has not landed in 90 s is
 *  a call that is stuck, not one that is nearly done. */
export const HANDOFF_NOTE_TIMEOUT_MS = 90_000;

/** What a reserved note says while it is written (`reserve`), and the mark the next start looks for. */
const STILL_WRITING = "The hand-off note for this switch is still being written.";
/** What it says once it is clear it never will be: Realm quit mid-note, or the write itself failed.
 *  Either way the incoming agent was handed the conversation verbatim (`handOver`'s context). */
const NOT_WRITTEN = "This hand-off note was not finished, so the new agent was handed the conversation as written instead.";

/**
 * The hand-off note a switch writes: what the incoming agent is handed, and a file the person can
 * open from the transcript's line.
 *
 * Its judgement — the ask, the decisions, what changed and where, what is open, where things stand —
 * is written on the frontier model (`generateHandoffNotes`). Its facts are Realm's own and never the
 * model's: the files edited, counted off the log, and the last turns quoted as they were written.
 *
 * When that call cannot be made (no generator in a harness, no Claude on the machine) or fails, the
 * note carries the conversation verbatim instead, capped as a failover handoff's is. Never a cheaper
 * model: an account of the work the next agent acts on is the last place to save on one.
 */
export class HandoffNotes {
  constructor(private d: {
    home: string;
    events: SessionEventsStore;
    /** Omitted on any build that must not make a billed call — tests, live checks. */
    generate?: HandoffNotesGenerator;
    /** Whether the machine can run one, asked before the call so a Mac with no Claude CLI pays nothing. */
    available?: () => boolean | Promise<boolean>;
    onError?: (line: string) => void;
    now?: () => number;
    /** `HANDOFF_NOTE_TIMEOUT_MS` unless a test shortens it. */
    timeoutMs?: number;
  }) {}

  /** Write the note for a switch from `from` to `to` (models by name) — or, for a move, from one
   *  working directory to another — and say where it is. */
  async write(session: Session, sides: { from: string; to: string }, how: "switched" | "moved" = "switched", at?: string): Promise<{ path: string; notes: string }> {
    const now = this.d.now?.() ?? Date.now();
    const events = this.d.events.listAfter(session.id, 0, 20_000);
    const facts = sessionFacts(events.map((e) => e.event));
    const turns = this.d.events.transcript(session.id, now);
    const written = await this.summarize({
      title: session.title, asked: facts.asked, transcript: transcriptForSummary(events), facts: factLines(facts), ...sides,
    });
    const files = facts.edited.map((p) => `- \`${inside(session.cwd, p)}\``);
    const when = momentInputValue(now).replace("T", " ");
    const head = how === "moved"
      ? `Moved from \`${sides.from}\` to \`${sides.to}\` on ${when}.`
      : `Switched from ${sides.from} to ${sides.to} on ${when}, in \`${session.cwd}\`.`;
    let sections: string[];
    if (written) {
      const last = carriedTranscript(turns.slice(lastIndexOfNth(turns, "user", LAST_TURNS) ?? 0), LAST_TURNS_MAX);
      sections = [
        head, written,
        ...(files.length > 0 ? [`## Files edited\n\n${files.join("\n")}`] : []),
        ...(turns.length > 0 ? [`## Last turns\n\n${last.fence}text\n${last.body}\n${last.fence}`] : []),
      ];
    } else {
      const all = carriedTranscript(turns, HANDOFF_CONTEXT_MAX);
      sections = [
        `${head} No summary was written, so the conversation is carried as written${all.truncated ? `, from its newest ${HANDOFF_CONTEXT_MAX.toLocaleString("en-US")} characters` : ""}.`,
        ...(files.length > 0 ? [`## Files edited\n\n${files.join("\n")}`] : []),
        ...(turns.length > 0 ? [`## Conversation\n\n${all.fence}text\n${all.body}\n${all.fence}`] : []),
      ];
    }
    const notes = [`# ${session.title}`, ...sections].join("\n\n") + "\n";
    const path = at ?? await this.nextPath(session.id);
    await writeFile(path, notes);
    return { path, notes };
  }

  /** Claim the session's next note before it is written, so the transcript's line can point at it
   *  while the model is still writing. The file is there from the start, saying so, so the link is
   *  never dead and the next switch never takes its number, even if the app quits mid-note. */
  async reserve(session: Session): Promise<string> {
    const path = await this.nextPath(session.id);
    await writeFile(path, `# ${session.title}\n\n${STILL_WRITING}\n`, { flag: "wx" });
    return path;
  }

  /** A reserved note whose `write` threw: it says so, rather than "still being written" for good. */
  async abandon(path: string): Promise<void> {
    const text = await readFile(path, "utf8").catch(() => null);
    // The placeholder alone, so a written note that quotes the sentence is left as it is.
    if (text && /^# [^\n]*\n\n$/.test(text.slice(0, -(STILL_WRITING.length + 1))) && text.endsWith(`${STILL_WRITING}\n`)) {
      await writeFile(path, text.replace(STILL_WRITING, NOT_WRITTEN));
    }
  }

  /** Run on start, before any switch can reserve a note: a note still "being written" is one the last
   *  run quit in the middle of, and nothing is writing it now. */
  async sweep(): Promise<void> {
    const root = handoffsRoot(this.d.home);
    const sessions = await readdir(root).catch(() => [] as string[]);
    for (const id of sessions) {
      const files = await readdir(join(root, id)).catch(() => [] as string[]);
      for (const f of files) if (/^handoff-\d+\.md$/.test(f)) await this.abandon(join(root, id, f));
    }
  }

  private async nextPath(sessionId: string): Promise<string> {
    const dir = join(handoffsRoot(this.d.home), sessionId);
    await mkdir(dir, { recursive: true });
    const n = (await readdir(dir)).filter((f) => /^handoff-\d+\.md$/.test(f)).length + 1;
    return join(dir, `handoff-${n}.md`);
  }

  /** A deleted session's notes go with it: they describe a conversation nobody can open any more. */
  async release(sessionId: string): Promise<void> {
    await rm(join(handoffsRoot(this.d.home), sessionId), { recursive: true, force: true });
  }

  private async summarize(input: HandoffNotesInput): Promise<string | null> {
    if (!this.d.generate) return null;
    if (this.d.available) {
      let ok = false;
      try { ok = await this.d.available(); } catch { ok = false; }
      if (!ok) return null;
    }
    // Bounded, because a message sent after the switch waits for this note: a call that hangs would
    // hold it with nothing on screen to say why. A late note is dropped and its call stopped.
    const ms = this.d.timeoutMs ?? HANDOFF_NOTE_TIMEOUT_MS;
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { abort.abort(); reject(new Error(`timed out after ${ms / 1000} s`)); }, ms);
    });
    try {
      return await Promise.race([this.d.generate(input, { signal: abort.signal }), late]);
    } catch (e) {
      this.d.onError?.(`[handoff] ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Where the `n`th-from-last turn of `role` starts, or null when there are fewer than `n`. */
function lastIndexOfNth(turns: readonly { role: string }[], role: string, n: number): number | null {
  let seen = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i]!.role === role && ++seen === n) return i;
  }
  return null;
}

/** A path as the checkout names it, where it is in the checkout. */
function inside(cwd: string, path: string): string {
  if (!isAbsolute(path)) return path;
  const r = relative(cwd, path);
  return r && !r.startsWith("..") && !isAbsolute(r) ? r : path;
}
