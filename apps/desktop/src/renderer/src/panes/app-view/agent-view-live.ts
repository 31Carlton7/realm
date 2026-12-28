import { AGENT_VIEW_LIVE_LIST_MAX, AGENT_VIEW_LIVE_MS, AgentViewLiveAskSchema, liveNumber, liveText, type AgentViewLiveAgents, type AgentViewLiveAgentState, type AgentViewLiveName, type AgentViewLiveSpend, type AgentViewLiveTests, type AgentViewLiveValue } from "@realm/contracts";
import type { AppState } from "../../state/store";
import { childTitle, isLive, subagentState, type SubagentState } from "../agents-tab/subagent-state";
import { sessionSpend } from "../session/session-spend";
import type { Block } from "../session/transcript-model";
import { latestTestRun, type CommandRun } from "./live-tests";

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
  if (!children) return undefined;
  const runs = s.delegatedRuns[sessionId];
  return children.slice(0, AGENT_VIEW_LIVE_LIST_MAX).map((c) => {
    const state = subagentState(c, s.sessionStatus[c.session.id], runs?.find((r) => r.sessionId === c.session.id));
    return { title: liveText(childTitle(c)), state: AGENT_STATE[state], startedAt: liveNumber(c.startedAt) ?? 0,
      endedAt: isLive(state) ? null : liveNumber(c.settledAt) };
  });
}

export function liveSpend(s: AppState, sessionId: string): AgentViewLiveSpend | undefined {
  const usage = s.transcripts[sessionId]?.t.usage;
  if (!usage) return undefined;
  const spend = sessionSpend(usage);
  return { tokens: liveNumber(spend.tokens) ?? 0, costUsd: liveNumber(spend.costUsd), estimated: spend.estimated };
}

const SHELL_TOOLS = new Set(["Bash", "exec_command", "shell", "local_shell"]);

/** A tool block's command line, when it ran one. */
export function commandOf(block: Extract<Block, { kind: "tool" }>): string | null {
  if (!SHELL_TOOLS.has(block.name) && block.toolKind !== "execute") return null;
  const c = block.input.command ?? block.input.cmd;
  if (typeof c === "string") return c;
  if (Array.isArray(c) && c.every((w) => typeof w === "string")) return (c as string[]).join(" ");
  return null;
}

// The last read, by the blocks it was read from: a session's blocks change on every streamed word, but
// a view asks at most once a second, and a second view on the same session shares the read.
let testsRead: { blocks: readonly Block[]; value: AgentViewLiveTests } | null = null;

export function liveTests(s: AppState, sessionId: string): AgentViewLiveTests | undefined {
  const blocks = s.transcripts[sessionId]?.t.blocks;
  if (!blocks) return undefined;
  if (testsRead?.blocks === blocks) return testsRead.value;
  const runs: CommandRun[] = [];
  for (const b of blocks) {
    if (b.kind !== "tool") continue;
    const command = commandOf(b);
    if (command === null) continue;
    runs.push({ command, output: b.result?.content ?? null, isError: b.result?.isError ?? false, startedAt: b.ts, endedAt: b.endedAt ?? null });
  }
  const value = latestTestRun(runs);
  testsRead = { blocks, value };
  return value;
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
export function agentViewLiveFeed(d: { read: (name: AgentViewLiveName) => AgentViewLiveValue | undefined; post: (name: AgentViewLiveName, value: AgentViewLiveValue) => void; ms?: number }) {
  const ms = d.ms ?? AGENT_VIEW_LIVE_MS;
  const asked = new Set<AgentViewLiveName>();
  const sent = new Map<AgentViewLiveName, string>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const tell = (name: AgentViewLiveName) => {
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
      // The value as it stands now, at once: a view drawn again has it on its first frame.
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
