import { HARNESS_AGENT_TOOLS, TEAM_MESSAGE_TOOL, bareToolName, normalizeHandle } from "@realm/contracts";
import { blockKey, type Block } from "./transcript-model";
import { clip, editStat, editTarget, readTarget, resultEditStat, toolSummary, toolVerb, type EditStat } from "./tool-summary";

export type ToolBlock = Extract<Block, { kind: "tool" }>;

/** The calls that start a Realm sub-agent, drawn as that sub-agent's own line (DelegationLine). A
 *  refused call is an ordinary card, whose Error well is the only place the refusal's words show. */
const SPAWNS = new Set(["agent_start", "agent_run"]);
export const isDelegationLine = (b: ToolBlock): boolean => SPAWNS.has(bareToolName(b.name)) && !b.result?.isError;
/** The call that collects them, drawn as a line of its own too (DelegationWait). */
export const isDelegationWait = (b: ToolBlock): boolean => bareToolName(b.name) === "agent_wait" && !b.result?.isError;

/** A message to a teammate, drawn as that teammate (TeammateCallLine). A refused one stays a card for
 *  the same reason a refused delegation does. */
export const isTeammateCall = (b: ToolBlock): boolean => bareToolName(b.name) === TEAM_MESSAGE_TOOL && !b.result?.isError;

/** The newest message to each teammate in these blocks. Only that one says what the teammate is doing
 *  now; an earlier one has been answered or overtaken, and calling it "Working" would be the
 *  teammate's later work told about an older ask. */
export function newestTeammateCalls(blocks: readonly Block[]): string[] {
  const newest = new Map<string, string>();
  for (const b of blocks) {
    if (b.kind !== "tool" || !isTeammateCall(b) || typeof b.input.to !== "string") continue;
    newest.set(normalizeHandle(b.input.to), b.toolUseId);
  }
  return [...newest.values()];
}

/** Tool names that spawn sub-agents inside the harness (`HARNESS_AGENT_TOOLS`). */
export const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(HARNESS_AGENT_TOOLS);
/** A call that started one of the session's OWN in-harness sub-agents, drawn as that sub-agent's
 *  line (AgentLaunchLine). One a sub-agent made inside itself is its business, and stays a card. */
export const isHarnessLaunch = (b: ToolBlock): boolean => SUBAGENT_TOOLS.has(b.name) && b.parentToolUseId === undefined;

/** Calls that never fold into a run. A fan-out is two starts and a wait in a row, or three
 *  background agents launched together — a run by the rule below — and a run collapses to
 *  "Worked for 8s" once it settles, which hid the one thing a reader of a delegation wants to see:
 *  each sub-agent, and how it ended. A call that drew a view is the same case: the view is what the
 *  call was for, and a ledger line is no place to keep it. */
export const standsAlone = (b: ToolBlock): boolean => isDelegationLine(b) || isDelegationWait(b) || isTeammateCall(b) || isHarnessLaunch(b) || b.view !== undefined;

const VIEWER_GROUP_VERBS = new Set(["Read", "Search", "Find files", "Search web"]);

/** §2.8: "the agent's work is a quiet ledger" — a run of consecutive tool calls collapses to one
 *  summary line ("18 tools · 5 files · 2 commands · 6m 12s") that expands into its steps.
 *
 *  Runs shorter than this stay inline. §5 says "group consecutive tools" without naming a floor;
 *  two consecutive calls already read as a run, so only a lone tool call stays inline. */
export const GROUP_MIN = 2;

/** Tools whose summary is the path they touched. Kept here rather than imported from tool-summary's
 *  switch so that widening one does not silently widen the other. */
const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "apply_patch"]);

/** A tool call together with the calls a sub-agent made underneath it.
 *
 *  A sub-agent's calls arrive INTERLEAVED with the parent's own — the harness runs them
 *  concurrently and the transcript is one stream in arrival order — so nothing about position
 *  separates them. The only thing that does is `parentToolUseId`, which is why this is a tree built
 *  from ids rather than another fold over runs. */
export type ToolNode = { key: string; block: ToolBlock; nested: ToolNode[] };

/** The shape `flattenRun` walks — `ToolNode` before the renderer marks it, `ToolStep` after. */
type ToolTree = { block: ToolBlock; nested: readonly ToolTree[] };

/** Every call a run made, the sub-agents' included, in tree order.
 *
 *  The collapsed ledger counts what the RUN did. A sub-agent's calls stopped being top-level when
 *  they were nested under the Task that spawned them, and leaving them out would have the one line
 *  the reader sees under-report the work it claims to summarize. */
export function flattenRun(nodes: readonly ToolTree[]): ToolBlock[] {
  return nodes.flatMap((n) => [n.block, ...flattenRun(n.nested)]);
}

/** A `ToolNode` marked with §6's enter flag, which only the renderer can decide. */
export type ToolStep = { key: string; block: ToolBlock; enter: boolean; nested: readonly ToolStep[] };

/** Whether two runs draw the same: `withEnter` builds new steps each render, over the same blocks. */
export const sameSteps = (a: readonly ToolStep[], b: readonly ToolStep[]): boolean =>
  a === b || (a.length === b.length && a.every((s, i) => {
    const t = b[i]!;
    return s.key === t.key && s.block === t.block && s.enter === t.enter && sameSteps(s.nested, t.nested);
  }));

/** One array, shared by every childless node. `withEnter` runs on each render, and handing each of
 *  a 300-call transcript its own fresh `[]` would fail ToolCard's memo on all of them. */
const NO_STEPS: readonly ToolStep[] = [];

export type TranscriptItem =
  /** `nested` is empty for everything but a tool call whose sub-agent did some work of its own.
   *  Readonly because every childless entry is handed the SAME empty array — see `NO_NESTED`. */
  | { kind: "block"; key: string; block: Block; nested: readonly ToolNode[] }
  | { kind: "group"; key: string; steps: ToolNode[] };

const NO_NESTED: readonly ToolNode[] = [];

/** Blocks in render order: sub-agent calls hung off the call that spawned them, and runs of
 *  GROUP_MIN+ consecutive tool calls among what is left folded into one group.
 *
 *  Every item — grouped, nested or neither — keeps the key it would have had ungrouped, so a run
 *  crossing the threshold neither remounts its cards nor re-triggers their enter animation.
 *
 *  Lifting a sub-agent's calls out of the top level closes the gaps they left, so a parent's own
 *  calls that were only separated by its child's now group as the one run they always were. */
export function groupTranscript(blocks: readonly Block[], base = 0, viewer = false): TranscriptItem[] {
  const inline = (block: ToolBlock) => standsAlone(block) || (viewer && !VIEWER_GROUP_VERBS.has(toolVerb(block.name, block.toolKind)));
  const { top } = buildToolTree(blocks, base);
  const out: TranscriptItem[] = [];
  let i = 0;
  while (i < top.length) {
    const e = top[i]!;
    if (!e.node || inline(e.node.block)) { out.push({ kind: "block", key: e.key, block: e.block, nested: e.node?.nested ?? NO_NESTED }); i++; continue; }
    const steps: ToolNode[] = [];
    for (let n = top[i]?.node; n && !inline(n.block); n = top[i]?.node) { steps.push(n); i++; }
    // Keyed on the run's first tool: a run only ever grows at its tail, so the group keeps its
    // identity — and the user's expand/collapse choice — as more tools land in it.
    if (steps.length >= GROUP_MIN) out.push({ kind: "group", key: `group:${steps[0]!.key}`, steps });
    else for (const s of steps) out.push({ kind: "block", key: s.key, block: s.block, nested: s.nested });
  }
  return out;
}

type DelegationStartRow = { key: string; block: ToolBlock; nested: readonly ToolNode[] };
type DelegationStarts = { kind: "delegation-starts"; key: string; count: number; rows: DelegationStartRow[] };

export function groupDelegationStarts(items: readonly TranscriptItem[]): (TranscriptItem | DelegationStarts)[] {
  const grouped: (TranscriptItem | DelegationStarts)[] = [];
  for (let i = 0; i < items.length;) {
    const start = items[i++]!;
    if (start.kind !== "block" || start.block.kind !== "tool" || !isStart(start.block)) {
      grouped.push(start);
      continue;
    }
    const rows: DelegationStartRow[] = [{ ...start, block: start.block }];
    for (let next = items[i]; next?.kind === "block" && next.block.kind === "tool" && isStart(next.block); next = items[++i]) {
      rows.push({ ...next, block: next.block });
    }
    const count = rows.length;
    if (count === 1) {
      grouped.push(start);
      continue;
    }
    const wait = items[i];
    if (wait?.kind === "block" && wait.block.kind === "tool" && isDelegationWait(wait.block)) {
      rows.push({ ...wait, block: wait.block });
      i++;
    }
    grouped.push({ kind: "delegation-starts", key: start.key, count, rows });
  }
  return grouped;
}

/** A sub-agent's own start: a Realm one (`agent_start`, `agent_run`) or one the session's harness
 *  launched (`Task`), in whatever state it is in. */
function isStart(block: ToolBlock): boolean {
  return isDelegationLine(block) || isHarnessLaunch(block);
}

/**
 * One tool call and everything a sub-agent did under it, by the call's own id.
 *
 * What the sub-agent drawer reads: a `Task`/`Agent`/`Workflow` call IS its sub-agent, and the calls
 * nested beneath it are that agent's whole visible working — there is no session, no transcript row
 * and no other trace of it anywhere.
 *
 * Built by the SAME pass `groupTranscript` uses rather than a second walk of its own. The nesting
 * rules here are not obvious (arrival order is what makes a cycle unrepresentable, and an unresolved
 * parent leaves its call at the top level), and two readers of them would eventually disagree about
 * which agent a call belonged to.
 */
export function findToolNode(blocks: readonly Block[], toolUseId: string): ToolNode | null {
  return buildToolTree(blocks).nodes.get(toolUseId) ?? null;
}

/**
 * Blocks as a forest: every call with its sub-agents' calls hung off it, in arrival order.
 *
 * Only calls ALREADY seen are candidate parents — the map is written after the lookup, one pass, in
 * arrival order. That is true of every real transcript (a sub-agent cannot act before the call that
 * spawned it) and it is also what makes a cycle unrepresentable: a malformed pair of ids would
 * otherwise nest into each other, vanish from the render, and recurse until the stack went.
 */
function buildToolTree(blocks: readonly Block[], base = 0): {
  /** `node` is null for everything that is not a tool call, and IS the node otherwise — carried
   *  rather than rebuilt so a card's `nested` keeps its identity across renders. */
  top: { key: string; block: Block; node: ToolNode | null }[];
  nodes: Map<string, ToolNode>;
} {
  const nodes = new Map<string, ToolNode>();
  const top: { key: string; block: Block; node: ToolNode | null }[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    // `base` is where `blocks` starts in the whole transcript: a window onto a long one keeps every
    // key the full transcript would give it, so drawing further back remounts nothing.
    if (b.kind !== "tool") { top.push({ key: blockKey(b, base + i), block: b, node: null }); continue; }
    const parent = b.parentToolUseId === undefined ? undefined : nodes.get(b.parentToolUseId);
    const node: ToolNode = { key: blockKey(b, base + i), block: b, nested: [] };
    nodes.set(b.toolUseId, node);
    // A parent this transcript does not hold leaves the call where it is. An id Realm cannot resolve
    // is still work the agent did, and hiding it would lose the call rather than nest it.
    if (parent) parent.nested.push(node); else top.push({ key: node.key, block: b, node });
  }
  return { top, nodes };
}

/** Marks a tool tree with the enter flags the transcript's tracker just decided (transcript-enter).
 *  Recursive because a sub-agent's cards animate in on arrival exactly as the agent's own do. */
export function withEnter(nodes: readonly ToolNode[], isEntering: (key: string) => boolean): readonly ToolStep[] {
  if (nodes.length === 0) return NO_STEPS;
  return nodes.map((n) => ({ key: n.key, block: n.block, enter: isEntering(n.key), nested: withEnter(n.nested, isEntering) }));
}

export type ToolRunSummary = {
  tools: number; files: number; commands: number; durationMs: number;
  /** What the run did, by kind of act: the head names the work, not only how long it took. */
  reads: number; edits: number; searches: number;
  /** The run's edits, summed off the same diffs each row counts. */
  add: number; del: number;
  /** Calls whose result was an error. The one count the head may never drop. */
  failed: number;
  /** Calls Full access allowed after the agent's CLI asked (`ranUnasked`), and how many were commands. */
  unasked: number; unaskedCommands: number;
  /** The call still in flight, as its row says it ("Run pnpm test"), or null once nothing is. */
  liveStep: string | null;
};

/** Each settled call's counts, by the block object itself: a settled block keeps its identity across
 *  renders, so a run's head re-derives no diff behind a streaming answer. */
const STATS = new WeakMap<ToolBlock, EditStat | null>();
const statOf = (b: ToolBlock): EditStat | null => {
  if (STATS.has(b)) return STATS.get(b)!;
  const s = resultEditStat(b) ?? editStat(b.name, b.input);
  STATS.set(b, s);
  return s;
};

/** A call as its row names it, in one line: the verb, then the file's name or the object. */
const stepLine = (b: ToolBlock): string => {
  const path = editTarget(b)?.path ?? readTarget(b);
  const object = path ? path.slice(path.lastIndexOf("/") + 1) : clip(toolSummary(b.name, b.input), 60);
  const verb = toolVerb(b.name, b.toolKind);
  const doing = verb === "Run" ? "Running" : verb;
  return object ? `${doing} ${object}` : doing;
};

/** Counts behind the collapsed line. `files` is distinct paths — an agent reading the same file four
 *  times edited one file, and saying "4 files" would be a lie. */
export function summarizeToolRun(blocks: readonly ToolBlock[]): ToolRunSummary {
  const files = new Set<string>();
  let commands = 0, reads = 0, edits = 0, searches = 0, add = 0, del = 0, failed = 0, unasked = 0, unaskedCommands = 0;
  let live: ToolBlock | null = null;
  for (const b of blocks) {
    if (FILE_TOOLS.has(b.name)) { const p = toolSummary(b.name, b.input); if (p) files.add(p); }
    const verb = toolVerb(b.name, b.toolKind);
    if (verb === "Run") commands++;
    else if (verb === "Read") reads++;
    else if (verb === "Edit" || verb === "Write") {
      edits++;
      const s = statOf(b);
      if (s) { add += s.add; del += s.del; }
    } else if (verb === "Search" || verb === "Find files" || verb === "Search web") searches++;
    if (b.result?.isError) failed++;
    else if (b.ranUnasked) { unasked++; if (verb === "Run") unaskedCommands++; }
    if (!b.result) live = b;
  }
  // The span is min→max rather than first→last: a sub-agent's calls are counted in here and they
  // ran CONCURRENTLY with the parent's, so the last call in tree order is not the last to happen.
  let lo = Infinity, hi = -Infinity;
  for (const b of blocks) { lo = Math.min(lo, b.ts); hi = Math.max(hi, b.ts); }
  return { tools: blocks.length, files: files.size, commands, durationMs: blocks.length ? Math.max(0, hi - lo) : 0,
    reads, edits, searches, add, del, failed, unasked, unaskedCommands, liveStep: live ? stepLine(live) : null };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : word.endsWith("h") ? "es" : "s"}`;

/** The settled head's work, as parts in reading order — "4 reads", "2 edits", "3 commands" — with
 *  the zero ones dropped. The edits' +/− and the failures are drawn beside these by the head itself,
 *  because one is coloured and the other may never be cut. */
export function runWork(s: ToolRunSummary): { reads: string | null; edits: string | null; searches: string | null; commands: string | null; unasked: string | null } {
  // Said after the commands when every call it counts is one, and as its own part otherwise.
  const unasked = s.unasked ? `${s.unasked} ran without asking` : null;
  const onCommands = unasked !== null && s.unaskedCommands === s.unasked;
  return {
    reads: s.reads ? plural(s.reads, "read") : null,
    edits: s.edits ? plural(s.edits, "edit") : null,
    searches: s.searches ? plural(s.searches, "search") : null,
    commands: s.commands ? plural(s.commands, "command") + (onCommands ? `, ${unasked}` : "") : null,
    unasked: onCommands ? null : unasked,
  };
}

/** The `Worked for <this>` half of the collapsed ledger row (Ara refresh §4): "<1s", "42s",
 *  "6m 12s", "1h 4m". A settled sub-second run says "<1s" rather than the lie "0s". Seconds drop
 *  past the hour: at that length they are noise, and "124m 3s" is arithmetic the reader should not
 *  have to do. Shared with the per-run line the transcript settles on (Transcript's `run` block),
 *  whose finish time is `timestamps.ts`'s. */
export function formatDuration(ms: number): string {
  const secs = Math.round(ms / 1000);
  if (secs < 1) return "<1s";
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return `${Math.floor(secs / 3600)}h ${Math.floor(secs / 60) % 60}m`;
}

/** One call's own time on its row and under its output. Calls are mostly seconds, where the tenth is
 *  what tells two of them apart: "0.4s", "3.2s", then "14s" and the run's own clock. */
export function formatCallDuration(ms: number): string {
  return ms < 9_950 ? `${(Math.max(ms, 100) / 1000).toFixed(1)}s` : formatDuration(ms);
}

/** "18 tools · 5 files · 2 commands · 6m 12s" — zero-valued parts drop out entirely. */
export function formatToolRun(s: Pick<ToolRunSummary, "tools" | "files" | "commands" | "durationMs">): string {
  const parts = [plural(s.tools, "tool")];
  if (s.files > 0) parts.push(plural(s.files, "file"));
  if (s.commands > 0) parts.push(plural(s.commands, "command"));
  // The row's own clock, so a run past the hour reads "1h 4m" in the tooltip as it does on the row.
  if (Math.round(s.durationMs / 1000) > 0) parts.push(formatDuration(s.durationMs));
  return parts.join(" · ");
}
