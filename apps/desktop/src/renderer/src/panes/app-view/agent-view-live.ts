import { AGENT_VIEW_LIVE_LIST_MAX, AGENT_VIEW_LIVE_MS, AgentViewLiveAskSchema, liveNumber, liveText, type AgentViewLiveAgents, type AgentViewLiveAgentState, type AgentViewLiveName, type AgentViewLiveSpend, type AgentViewLiveTests, type AgentViewLiveValue } from "@realm/contracts";
import type { AppState } from "../../state/store";
import { agentsTabEntries, childTitle, isLive, subagentState, type SubagentState } from "../agents-tab/subagent-state";
import { harnessAgents } from "../session/DelegatedRuns";
import { sessionSpend } from "../session/session-spend";
import type { Block } from "../session/transcript-model";
import { latestTestRun, testRunValue } from "./live-tests";

const NO_TEST_RUN = latestTestRun([]);

/**
 * What a view the agent wrote can follow about its own session (slice 4): read from what this window
 * already holds, in the words and numbers Realm's own surfaces use. Undefined when this window does
 * not hold it (a session on another computer whose transcript is not loaded here): then nothing is sent.
 */

/** The Agents tab's states, in the six words a view is told. */
const AGENT_STATE: Record<SubagentState, AgentViewLiveAgentState> = {
  held: "waiting", queued: "waiting", working: "running", waiting: "needs you", done: "done",
  failed: "failed", timeout: "failed", stopped: "stopped", cancelled: "stopped",
};

export function liveAgents(s: AppState, sessionId: string): AgentViewLiveAgents | undefined {
  const children = s.subagents[sessionId];
  const t = s.transcripts[sessionId]?.t;
  if (!children && !t) return undefined;
  // The Agents tab's own list: its delegated children and the lead's harness sub-agents, in its order.
  const status = s.sessionStatus[sessionId];
  const leadLive = status === undefined || status === "running" || status === "waiting_permission";
  const own = t ? [...harnessAgents(t.earlierAgents ?? [], false), ...harnessAgents(t.blocks, leadLive)] : [];
  const runs = s.delegatedRuns[sessionId];
  const { ordered, stateOf } = agentsTabEntries(children ?? [], own,
    (c) => subagentState(c, s.sessionStatus[c.session.id], runs?.find((r) => r.sessionId === c.session.id)));
  // Past the cap, the live ones and then the newest stay, still in the tab's order.
  let kept = ordered;
  if (ordered.length > AGENT_VIEW_LIVE_LIST_MAX) {
    const rank = ordered.map((e, i) => ({ i, live: isLive(stateOf(e)), at: e.startedAt }))
      .sort((a, b) => Number(b.live) - Number(a.live) || b.at - a.at).slice(0, AGENT_VIEW_LIVE_LIST_MAX);
    const keep = new Set(rank.map((r) => r.i));
    kept = ordered.filter((_, i) => keep.has(i));
  }
  return kept.map((e) => {
    const state = stateOf(e);
    const title = e.harness ? e.harness.label : childTitle(e.child!);
    const endedAt = isLive(state) ? null : e.harness ? e.harness.endedAt : e.child!.settledAt;
    return { title: liveText(title), state: AGENT_STATE[state], startedAt: liveNumber(e.startedAt) ?? 0, endedAt: liveNumber(endedAt) };
  });
}

export function liveSpend(s: AppState, sessionId: string): AgentViewLiveSpend | undefined {
  const usage = s.transcripts[sessionId]?.t.usage;
  if (!usage) return undefined;
  const spend = sessionSpend(usage);
  return { context: liveNumber(spend.context) ?? 0, output: liveNumber(spend.output) ?? 0, turns: liveNumber(spend.turns) ?? 0, costUsd: liveNumber(spend.costUsd) };
}

const SHELL_TOOLS = new Set(["Bash", "exec_command", "shell", "local_shell"]);
const SHELL = /^(ba|z|da|k)?sh$/;

/** A tool block's command line, when it ran one. Codex's array form `["bash", "-lc", script]` is its script. */
export function commandOf(block: Extract<Block, { kind: "tool" }>): string | null {
  if (!SHELL_TOOLS.has(block.name) && block.toolKind !== "execute") return null;
  const c = block.input.command ?? block.input.cmd;
  if (typeof c === "string") return c;
  if (!Array.isArray(c) || !c.every((w) => typeof w === "string")) return null;
  const words = c as string[];
  if (words.length === 3 && SHELL.test(words[0]!.split("/").at(-1)!) && /^-[a-z]*c[a-z]*$/.test(words[1]!)) return words[2]!;
  // Each word as the shell would have it, so a word with a space or an operator in it stays one word.
  return words.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replaceAll("'", `'\\''`)}'`)).join(" ");
}

// Each command item's reading, by the item: a session's blocks change on every streamed word, and an
// item, once its result is in, is not read again. Held weakly, so a closed session's go with it.
const runRead = new WeakMap<object, { result: unknown; value: AgentViewLiveTests | null }>();

export function liveTests(s: AppState, sessionId: string): AgentViewLiveTests | undefined {
  const blocks = s.transcripts[sessionId]?.t.blocks;
  if (!blocks) return undefined;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i]!;
    if (b.kind !== "tool") continue;
    const known = runRead.get(b);
    if (known && known.result === b.result) { if (known.value) return known.value; continue; }
    const command = commandOf(b);
    const value = command === null ? null : testRunValue({ command, output: b.result?.content ?? null, isError: b.result?.isError ?? false,
      startedAt: b.ts, endedAt: b.endedAt ?? null, background: b.input.run_in_background === true });
    runRead.set(b, { result: b.result, value });
    if (value) return value;
  }
  return NO_TEST_RUN;
}

export function liveValue(s: AppState, sessionId: string, name: AgentViewLiveName): AgentViewLiveValue | undefined {
  return name === "tests" ? liveTests(s, sessionId) : name === "agents" ? liveAgents(s, sessionId) : liveSpend(s, sessionId);
}

/**
 * One view's live values: what it asked for, read and told at most once per `ms`, only when changed,
 * the last one always. While it asks for nothing there is no timer and no read at all; the store is
 * never subscribed to, so a long transcript's every change costs a view nothing. A read runs at most
 * once a second per view, whatever the session does.
 *
 * `ask` takes the view's message unread and holds it to the schema: an unknown name, an extra field or
 * an ask already held does nothing.
 */
export function agentViewLiveFeed(d: { read: (name: AgentViewLiveName) => AgentViewLiveValue | undefined; post: (name: AgentViewLiveName, value: AgentViewLiveValue) => void; ms?: number; now?: () => number }) {
  const ms = d.ms ?? AGENT_VIEW_LIVE_MS;
  const now = d.now ?? Date.now;
  const asked = new Set<AgentViewLiveName>();
  const sent = new Map<AgentViewLiveName, string>();
  // When each name was last read. Kept when a view stops asking, so asking again and again is held to
  // the same one read a second; the timer brings the value the moment that second is up.
  const readAt = new Map<AgentViewLiveName, number>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const tell = (name: AgentViewLiveName) => {
    const at = now();
    if (at - (readAt.get(name) ?? -Infinity) < ms) return;
    readAt.set(name, at);
    const value = d.read(name);
    if (value === undefined) return;
    const json = JSON.stringify(value);
    if (sent.get(name) === json) return;
    sent.set(name, json);
    d.post(name, value);
  };
  const tick = () => { for (const name of asked) tell(name); };
  return {
    ask(message: unknown): void {
      const m = AgentViewLiveAskSchema.safeParse(message);
      if (!m.success) return;
      const { name, on } = m.data;
      if (on === asked.has(name)) return;
      if (!on) {
        asked.delete(name);
        sent.delete(name);
        if (asked.size === 0 && timer !== null) { clearInterval(timer); timer = null; }
        return;
      }
      asked.add(name);
      // The value as it stands now, at once (or when its second is up): a view drawn again has it on its first frame.
      tell(name);
      if (timer === null) timer = setInterval(tick, ms);
    },
    close(): void {
      if (timer !== null) clearInterval(timer);
      timer = null;
      asked.clear();
      sent.clear();
    },
  };
}
export type AgentViewLiveFeed = ReturnType<typeof agentViewLiveFeed>;
